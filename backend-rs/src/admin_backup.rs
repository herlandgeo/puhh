//! `GET /api/admin/backup` — ZIP berisi:
//! - `csv/<tabel>.csv`: SEMUA baris tiap tabel public (dibaca per bagian, tidak dibatasi jumlah),
//! - `sipuhh_dump_<YYYYMMDD>.sql` (`pg_dump --data-only`) bila `pg_dump` bisa dijalankan,
//! - `LAPORAN_BACKUP.txt`: jumlah baris per tabel, tabel yang gagal/dilewati, dan ada-tidaknya dump.
//!
//! Nilai sel = `str(v)` Python, sama dengan Flask (lihat `admin_query::teks_py`).
//! Pemulihan penuh = dump SQL; CSV adalah salinan data per tabel.

use crate::admin_query::csv_bagian;
use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, hari_ini};
use crate::py::galat_500;
use axum::{
    extract::State,
    http::header,
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use futures::TryStreamExt;
use sqlx::postgres::PgRow;
use std::io::Write;
use std::time::Duration;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/admin/backup", get(cadangkan))
}

/// Tabel yang sengaja tak dicadangkan (arsip lama, `LARGE_TABLE_LIMIT` = 0 di versi Flask).
const DILEWATI: &[&str] = &["t_lhc_backup"];
/// Baris per bagian yang dibaca dari basis data (memori tetap kecil walau tabel besar).
const BAGIAN: usize = 2000;

#[derive(Default)]
struct Laporan {
    tabel: Vec<(String, i64)>,
    dilewati: Vec<String>,
    gagal: Vec<(String, String)>,
    dump: bool,
}

/// Isi `LAPORAN_BACKUP.txt`. Fungsi murni supaya bisa diuji.
fn laporan_teks(lap: &Laporan, waktu: &str) -> String {
    let mut o = format!("Laporan backup PUHH&IN\r\nDibuat: {waktu}\r\n\r\n");
    let total: i64 = lap.tabel.iter().map(|(_, n)| n).sum();
    o.push_str(&format!("Tabel dicadangkan ({} tabel, {total} baris):\r\n", lap.tabel.len()));
    for (t, n) in &lap.tabel {
        o.push_str(&format!("  {t}: {n} baris\r\n"));
    }
    if !lap.dilewati.is_empty() {
        o.push_str(&format!("\r\nTabel dilewati (sengaja): {}\r\n", lap.dilewati.join(", ")));
    }
    if !lap.gagal.is_empty() {
        o.push_str("\r\nTabel GAGAL dan TIDAK ada di ZIP ini:\r\n");
        for (t, why) in &lap.gagal {
            o.push_str(&format!("  {t}: {why}\r\n"));
        }
    }
    o.push_str(if lap.dump {
        "\r\nSQL dump: ADA (sipuhh_dump_*.sql) — pemulihan lengkap bisa memakai berkas ini.\r\n"
    } else {
        "\r\nSQL dump: TIDAK ADA. ZIP ini berisi data CSV saja. Untuk cadangan lengkap \
         gunakan scripts/backup_db.py (pg_dump di kontainer).\r\n"
    });
    o
}

async fn cadangkan(u: AuthUser, State(s): State<AppState>) -> Result<Response, ApiError> {
    // berisi hash sandi & rahasia semua akun: matriks hak akses (operator pun bisa dicentang) tak cukup
    u.butuh_role("superadmin")?;
    let nama_tabel: Vec<String> = sqlx::query_scalar(
        "SELECT table_name::text FROM information_schema.tables
         WHERE table_schema='public' AND table_type='BASE TABLE'
         ORDER BY table_name",
    )
    .fetch_all(&s.pool)
    .await
    .map_err(db::galat_db)?;

    let hari = hari_ini().format("%Y%m%d").to_string();
    let waktu = crate::db::sekarang_wita().format("%Y-%m-%d %H:%M:%S").to_string();
    let dump = pg_dump().await;
    let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let mut lap = Laporan { dump: dump.is_some(), ..Default::default() };
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    for t in nama_tabel {
        if DILEWATI.contains(&t.as_str()) {
            lap.dilewati.push(t);
            continue;
        }
        match tulis_tabel(&mut z, &mut c, &t, opsi).await {
            Ok(n) => lap.tabel.push((t, n)),
            Err(e) => {
                eprintln!("Backup: tabel {t} gagal: {e}");
                lap.gagal.push((t, e.to_string()));
            }
        }
    }
    drop(c);
    let galat = |e: zip::result::ZipError| {
        eprintln!("Backup ZIP gagal: {e}");
        galat_500()
    };
    if let Some(d) = dump {
        z.start_file(format!("sipuhh_dump_{hari}.sql"), opsi).map_err(galat)?;
        z.write_all(&d).map_err(|e| {
            eprintln!("Backup ZIP gagal: {e}");
            galat_500()
        })?;
    }
    z.start_file("LAPORAN_BACKUP.txt", opsi).map_err(galat)?;
    z.write_all(laporan_teks(&lap, &waktu).as_bytes()).map_err(|e| {
        eprintln!("Backup ZIP gagal: {e}");
        galat_500()
    })?;
    let isi = z.finish().map_err(galat)?.into_inner();
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&format!("backup_sipuhh_{hari}.zip"))),
        ],
        isi,
    )
        .into_response())
}

/// Tulis satu tabel ke ZIP per bagian. Tabel kosong tidak menghasilkan berkas. Mengembalikan jumlah baris.
async fn tulis_tabel(
    z: &mut zip::ZipWriter<std::io::Cursor<Vec<u8>>>,
    c: &mut sqlx::pool::PoolConnection<sqlx::Postgres>,
    tabel: &str,
    opsi: zip::write::SimpleFileOptions,
) -> Result<i64, Box<dyn std::error::Error + Send + Sync>> {
    let sql = format!("SELECT * FROM \"{}\"", tabel.replace('"', "\"\""));
    let mut aliran = sqlx::query(&sql).persistent(false).fetch(&mut **c);
    let mut buf: Vec<PgRow> = Vec::with_capacity(BAGIAN);
    let mut n: i64 = 0;
    let mut mulai = false;
    while let Some(r) = aliran.try_next().await? {
        buf.push(r);
        n += 1;
        if buf.len() == BAGIAN {
            tulis_bagian(z, tabel, opsi, &mut buf, &mut mulai)?;
        }
    }
    tulis_bagian(z, tabel, opsi, &mut buf, &mut mulai)?;
    Ok(n)
}

fn tulis_bagian(
    z: &mut zip::ZipWriter<std::io::Cursor<Vec<u8>>>,
    tabel: &str,
    opsi: zip::write::SimpleFileOptions,
    buf: &mut Vec<PgRow>,
    mulai: &mut bool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    if buf.is_empty() {
        return Ok(());
    }
    if !*mulai {
        z.start_file(format!("csv/{tabel}.csv"), opsi)?;
    }
    z.write_all(csv_bagian(buf, !*mulai).as_bytes())?;
    *mulai = true;
    buf.clear();
    Ok(())
}

/// `unquote()` Python (UTF-8, `%` tak sah dibiarkan).
fn unquote(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Bagian `urlparse` yang dipakai Flask: (username, password, hostname, port, dbname).
struct UrlDb {
    user: String,
    pass: String,
    host: String,
    port: u16,
    db: String,
}

fn urai_url(url: &str) -> Option<UrlDb> {
    let sisa = url.split_once("://")?.1;
    let akhir_netloc = sisa.find(['/', '?', '#']).unwrap_or(sisa.len());
    let (netloc, ekor) = sisa.split_at(akhir_netloc);
    let path = ekor.split(['?', '#']).next().unwrap_or("");
    let (info, hostport) = match netloc.rsplit_once('@') {
        Some((i, h)) => (Some(i), h),
        None => (None, netloc),
    };
    let (user, pass) = match info {
        Some(i) => match i.split_once(':') {
            Some((u, p)) => (u, p),
            None => (i, ""),
        },
        None => ("", ""),
    };
    let (host, port) = if let Some(r) = hostport.strip_prefix('[') {
        let (h, p) = r.split_once(']')?;
        (h, p.strip_prefix(':').unwrap_or(""))
    } else {
        match hostport.rsplit_once(':') {
            Some((h, p)) => (h, p),
            None => (hostport, ""),
        }
    };
    Some(UrlDb {
        user: unquote(user),
        pass: unquote(pass),
        host: host.to_lowercase(),
        port: if port.is_empty() { 5432 } else { port.parse().ok().filter(|p| *p != 0).unwrap_or(5432) },
        db: path.trim_start_matches('/').to_string(),
    })
}

/// `pg_dump --data-only` (PGSSLMODE=require, batas 240 dtk). Gagal → `None` (ZIP tanpa dump).
async fn pg_dump() -> Option<Vec<u8>> {
    let url = std::env::var("DATABASE_URL").ok().filter(|u| !u.is_empty())?;
    let Some(p) = urai_url(&url) else {
        eprintln!("pg_dump tidak bisa dijalankan: DATABASE_URL tak terbaca");
        return None;
    };
    let anak = tokio::process::Command::new("pg_dump")
        .args([
            format!("--host={}", p.host),
            format!("--port={}", p.port),
            format!("--username={}", p.user),
            format!("--dbname={}", p.db),
            "--no-password".into(),
            "--data-only".into(),
            "--no-privileges".into(),
            "--no-owner".into(),
        ])
        .env("PGPASSWORD", &p.pass)
        .env("PGSSLMODE", "require")
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    match tokio::time::timeout(Duration::from_secs(240), anak).await {
        Ok(Ok(o)) if o.status.success() && !o.stdout.is_empty() => Some(o.stdout),
        Ok(Ok(o)) => {
            let galat = String::from_utf8_lossy(&o.stderr[..o.stderr.len().min(300)]).into_owned();
            eprintln!("pg_dump gagal (kode {:?}), ZIP backup tanpa dump SQL: {galat}", o.status.code());
            None
        }
        Ok(Err(e)) => {
            eprintln!("pg_dump tidak bisa dijalankan, ZIP backup tanpa dump SQL: {e}");
            None
        }
        Err(_) => {
            eprintln!("pg_dump melewati 240 detik, ZIP backup tanpa dump SQL");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_seperti_urlparse() {
        let u = urai_url("postgresql://post%40gres:p%40ss:w@Aws-0.Pooler.com:6543/postgres?sslmode=require").unwrap();
        assert_eq!((u.user.as_str(), u.pass.as_str()), ("post@gres", "p@ss:w"));
        assert_eq!((u.host.as_str(), u.port, u.db.as_str()), ("aws-0.pooler.com", 6543, "postgres"));
        let u = urai_url("postgresql://x@localhost/db").unwrap();
        assert_eq!((u.pass.as_str(), u.port, u.db.as_str()), ("", 5432, "db"));
        assert_eq!(unquote("a%2"), "a%2");
        assert_eq!(unquote("%zz%41"), "%zzA");
    }

    #[test]
    fn laporan_menyebut_tabel_gagal_dan_dump() {
        let lap = Laporan {
            tabel: vec![("t_lhc".into(), 224311), ("audit_log".into(), 51113)],
            dilewati: vec!["t_lhc_backup".into()],
            gagal: vec![("rahasia".into(), "permission denied".into())],
            dump: false,
        };
        let t = laporan_teks(&lap, "2026-11-16 10:00:00");
        assert!(t.contains("t_lhc: 224311 baris") && t.contains("audit_log: 51113 baris"));
        assert!(t.contains("(2 tabel, 275424 baris)"));
        assert!(t.contains("GAGAL") && t.contains("rahasia: permission denied"));
        assert!(t.contains("t_lhc_backup") && t.contains("TIDAK ADA"));
        let ada = Laporan { dump: true, ..Default::default() };
        assert!(laporan_teks(&ada, "x").contains("SQL dump: ADA"));
    }
}

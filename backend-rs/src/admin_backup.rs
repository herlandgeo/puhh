//! `GET /api/admin/backup` — padanan `backup_data` di `routes/admin.py`: ZIP berisi
//! `csv/<tabel>.csv` per tabel public (berisi data), `sipuhh_data_<YYYYMMDD>.db` (SQLite, semua
//! kolom TEXT) dan, bila `pg_dump` bisa dijalankan, `sipuhh_dump_<YYYYMMDD>.sql` (--data-only).
//! Nilai sel = `str(v)` Python, sama dengan Flask (lihat `admin_query::teks_py`).

use crate::admin_query::{csv_teks, nama_kolom, teks_py};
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
use sqlx::postgres::PgRow;
use std::io::Write;
use std::time::Duration;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/admin/backup", get(cadangkan))
}

const BATAS_BAWAAN: i64 = 50000;

/// `LARGE_TABLE_LIMIT`: 0 = dilewati.
fn batas(tabel: &str) -> i64 {
    match tabel {
        "t_lhc" => 10000,
        "t_lhc_backup" => 0,
        "audit_log" => 5000,
        _ => BATAS_BAWAAN,
    }
}

struct Tabel {
    nama: String,
    kolom: Vec<String>,
    csv: String,
    baris: Vec<Vec<Option<String>>>,
}

async fn cadangkan(u: AuthUser, State(s): State<AppState>) -> Result<Response, ApiError> {
    u.butuh_izin(&s.pool, "backup_database").await?;
    let nama_tabel: Vec<String> = sqlx::query_scalar(
        "SELECT table_name::text FROM information_schema.tables
         WHERE table_schema='public' AND table_type='BASE TABLE'
         ORDER BY table_name",
    )
    .fetch_all(&s.pool)
    .await
    .map_err(db::galat_db)?;

    let mut data = Vec::new();
    {
        let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
        for t in nama_tabel {
            let n = batas(&t);
            if n == 0 {
                continue;
            }
            let sql = format!("SELECT * FROM \"{}\" LIMIT {n}", t.replace('"', "\"\""));
            let rows: Vec<PgRow> = match sqlx::query(&sql).persistent(false).fetch_all(&mut *c).await {
                Ok(r) => r,
                Err(e) => {
                    eprintln!("Backup: tabel {t} dilewati: {e}");
                    continue;
                }
            };
            let Some(pertama) = rows.first() else { continue };
            let kol = nama_kolom(pertama);
            data.push(Tabel {
                kolom: kol.iter().map(|(k, _)| k.clone()).collect(),
                csv: csv_teks(&rows),
                baris: rows.iter().map(|r| teks_py(r, &kol)).collect(),
                nama: t,
            });
        }
    }

    let hari = hari_ini().format("%Y%m%d").to_string();
    let dump = pg_dump().await;
    let h = hari.clone();
    let isi = tokio::task::spawn_blocking(move || susun_zip(&data, &h, dump.as_deref()))
        .await
        .map_err(|_| galat_500())?
        .map_err(|e| {
            eprintln!("Backup ZIP gagal: {e}");
            galat_500()
        })?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&format!("backup_sipuhh_{hari}.zip"))),
        ],
        isi,
    )
        .into_response())
}

fn susun_zip(data: &[Tabel], hari: &str, dump: Option<&[u8]>) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for t in data {
            z.start_file(format!("csv/{}.csv", t.nama), opsi)?;
            z.write_all(t.csv.as_bytes())?;
        }
        match sqlite(data) {
            Ok(db) => {
                z.start_file(format!("sipuhh_data_{hari}.db"), opsi)?;
                z.write_all(&db)?;
            }
            Err(e) => eprintln!("SQLite backup gagal: {e}"),
        }
        if let Some(d) = dump {
            z.start_file(format!("sipuhh_dump_{hari}.sql"), opsi)?;
            z.write_all(d)?;
        }
        z.finish()?;
    }
    Ok(buf.into_inner())
}

/// SQLite di memori: tiap tabel = kolom TEXT semua, nilai `str(v)` / NULL.
fn sqlite(data: &[Tabel]) -> rusqlite::Result<Vec<u8>> {
    let mut sc = rusqlite::Connection::open_in_memory()?;
    let tx = sc.transaction()?;
    for t in data {
        let kutip = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
        let defs = t.kolom.iter().map(|c| format!("{} TEXT", kutip(c))).collect::<Vec<_>>().join(", ");
        tx.execute(&format!("CREATE TABLE {} ({defs})", kutip(&t.nama)), [])?;
        let tanda = vec!["?"; t.kolom.len()].join(", ");
        let mut st = tx.prepare(&format!("INSERT INTO {} VALUES ({tanda})", kutip(&t.nama)))?;
        for b in &t.baris {
            st.execute(rusqlite::params_from_iter(b.iter()))?;
        }
    }
    tx.commit()?;
    Ok(sc.serialize(rusqlite::DatabaseName::Main)?.to_vec())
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
    fn sqlite_berisi() {
        let t = Tabel { nama: "t".into(), kolom: vec!["a".into(), "b".into()], csv: String::new(), baris: vec![vec![Some("1".into()), None]] };
        let b = sqlite(&[t]).unwrap();
        assert!(b.starts_with(b"SQLite format 3\0"));
    }
}

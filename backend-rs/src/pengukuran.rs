//! `/api/pengukuran/*` JSON — padanan `routes/pengukuran.py` (tahap 1: daftar, opsi, hapus,
//! set-tpn, cari/hapus massal).
//!
//! Tetap di Flask: `template`, `upload`, `export` (Excel), `rekap`, `buku-ukur/*`.
//! Audit mengikuti `utils/audit_helper.audit_log`: data lama `default=str` (NUMERIC dan tanggal
//! sebagai teks Python `str()`), galat audit ditelan dan tidak menggagalkan hapus.

use crate::aktivitas::ip_klien;
use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, galat_500, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, net::SocketAddr};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/pengukuran", get(daftar))
        .route("/api/pengukuran/options", get(opsi))
        .route("/api/pengukuran/rekap", get(rekap))
        .route("/api/pengukuran/set-tpn", put(set_tpn))
        .route("/api/pengukuran/cari-bulk", post(cari_bulk))
        .route("/api/pengukuran/hapus-bulk", delete(hapus_bulk))
        .route("/api/pengukuran/hapus-blok", delete(hapus_blok))
        .route("/api/pengukuran/{id}", delete(hapus_satu))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

fn berhasil(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

fn salah(pesan: &str) -> Hasil {
    berhasil(StatusCode::BAD_REQUEST, json!({ "error": pesan }))
}

/// Iterasi `x or []` seperti Python: kosong/hilang → []; list → unsur; teks → karakternya.
fn daftar_item(v: Option<&Value>) -> Result<Vec<Value>, ApiError> {
    Ok(match v {
        None => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(t)) => t.chars().map(|c| Value::String(c.to_string())).collect(),
        Some(v) if !benar(Some(v)) => vec![],
        Some(_) => return Err(galat_500()),
    })
}

/// `[str(x).strip() for x in lst if str(x).strip()]`.
fn teks_bersih(items: &[Value]) -> Vec<String> {
    items
        .iter()
        .map(|v| str_py(v).trim().to_string())
        .filter(|t| !t.is_empty())
        .collect()
}

/// Ambil kolom `k` dari setiap baris daftar sebagai larik.
fn kolom(rows: &Value, k: &str) -> Value {
    Value::Array(
        rows.as_array()
            .map(|a| a.iter().map(|r| r.get(k).cloned().unwrap_or(Value::Null)).collect())
            .unwrap_or_default(),
    )
}

// ── daftar & opsi ──────────────────────────────────────────

/// Filter bersama daftar dan rekap: blok, kelompok, diameter, kontraktor, TPn, tanggal.
fn saring_dasar(a: &HashMap<String, String>, p: &mut Param, w: &mut Vec<String>) {
    let blok = arg(a, "blok");
    let kelompok = arg(a, "kelompok");
    let kel_d = arg(a, "kel_diam");
    let kontraktor = arg(a, "kontraktor");
    let tgl_dari = arg(a, "tgl_dari").trim();
    let tgl_sampai = arg(a, "tgl_sampai").trim();
    if !blok.is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(kelompok)));
    }
    if !kel_d.is_empty() {
        w.push(format!("kelompok_diameter={}", p.ikat_str(kel_d)));
    }
    if !kontraktor.is_empty() {
        w.push(format!("COALESCE(TRIM(kontraktor),'')={}", p.ikat_str(kontraktor)));
    }
    let tpn = arg(a, "tpn");
    if tpn == "-" {
        // "-" = belum ada TPn
        w.push("COALESCE(TRIM(kode_tpn),'')=''".to_string());
    } else if !tpn.is_empty() {
        w.push(format!("kode_tpn={}", p.ikat_str(tpn)));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("tanggal_pengukuran>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        w.push(format!("tanggal_pengukuran<={}::date", p.ikat_str(tgl_sampai)));
    }
}

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, 200);
    let search = arg(&a, "q").trim();
    let belum_lhp = matches!(arg(&a, "belum_lhp"), "1" | "true" | "True");
    let belum_buku = matches!(arg(&a, "belum_buku_ukur"), "1" | "true" | "True");

    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    saring_dasar(&a, &mut p, &mut w);
    if belum_lhp {
        w.push("COALESCE(status_lhp,'BELUM_LHP') <> 'SUDAH_LHP'".to_string());
    }
    if belum_buku {
        w.push("id_kayu NOT IN (SELECT id_batang FROM t_buku_ukur WHERE id_batang IS NOT NULL)".to_string());
    }
    if !search.is_empty() {
        let n = p.ikat(Some(format!("%{search}%")));
        w.push(format!("(jenis ILIKE {n} OR petak ILIKE {n} OR id_kayu ILIKE {n} OR kode_blok ILIKE {n})"));
    }
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };

    let sql_n = format!("SELECT COUNT(*) AS n FROM t_lhc_pengukuran {wstr}");
    let mut p2 = Param(p.0.clone());
    let lim = p2.ikat(Some(per_page.to_string()));
    let off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT * FROM t_lhc_pengukuran {wstr}
         ORDER BY tanggal_pengukuran DESC NULLS LAST, id DESC
         LIMIT {lim}::bigint OFFSET {off}::bigint"
    );
    let (total_rows, rows) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_n)),
        db::daftar(&s.pool, p2.kueri(&sql_rows))
    )?;
    let total = total_rows.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    berhasil(
        StatusCode::OK,
        json!({ "data": rows, "total": total, "page": page, "per_page": per_page, "total_pages": total_pages }),
    )
}

async fn opsi(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let bloks = db::daftar(
        &s.pool,
        sqlx::query("SELECT DISTINCT kode_blok FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL ORDER BY kode_blok"),
    )
    .await?;
    let konts = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT DISTINCT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor
             FROM t_lhc_pengukuran ORDER BY 1",
        ),
    )
    .await?;
    let tahuns = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT DISTINCT EXTRACT(YEAR FROM tanggal_pengukuran)::int AS tahun
             FROM t_lhc_pengukuran WHERE tanggal_pengukuran IS NOT NULL
             ORDER BY tahun DESC",
        ),
    )
    .await?;
    let tpn = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT kode_tpn, nama_tpn, kode_blok, petak FROM m_tpn
             WHERE COALESCE(status,'Aktif')='Aktif' ORDER BY kode_tpn",
        ),
    )
    .await?;
    berhasil(
        StatusCode::OK,
        json!({
            "blok": kolom(&bloks, "kode_blok"),
            "kontraktor": kolom(&konts, "kontraktor"),
            "tahun": kolom(&tahuns, "tahun"),
            "tpn": tpn,
        }),
    )
}

// ── tulis ──────────────────────────────────────────────────

/// Hapus satu baris + jejak audit (`audit_log` helper: galat audit hanya dicatat).
async fn hapus_satu(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let lama = sqlx::query("SELECT * FROM t_lhc_pengukuran WHERE id=$1")
        .bind(id)
        .fetch_optional(&mut *c)
        .await
        .map_err(db::galat_db)?;
    let Some(lama) = lama else {
        return berhasil(StatusCode::NOT_FOUND, json!({ "error": "Data tidak ditemukan" }));
    };
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc_pengukuran WHERE id=$1").bind(id)).await?;
    let uid: Option<i32> = u.0.sub.parse().ok();
    if let Err(e) = sqlx::query(
        "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
         VALUES('t_lhc_pengukuran', $1, 'DELETE', $2::jsonb, NULL, $3, $4)",
    )
    .bind(id.to_string())
    .bind(Value::Object(db::baris_ke_json_str_py(&lama)).to_string())
    .bind(uid)
    .bind(ip_klien(&headers, Some(addr)))
    .execute(&mut *c)
    .await
    {
        eprintln!("Gagal menulis audit_log: {e}");
    }
    berhasil(StatusCode::OK, json!({ "ok": true }))
}

async fn set_tpn(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    // int(x) untuk x yang `str(x).strip().isdigit()`; selain itu diabaikan
    let mut ids: Vec<i64> = Vec::new();
    for v in daftar_item(d.get("ids"))? {
        let t = str_py(&v).trim().to_string();
        if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) {
            ids.push(t.parse::<i64>().map_err(|_| galat_500())?);
        }
    }
    let kode = strip_atau_kosong(d.get("kode_tpn"))?;
    let kode = if kode.is_empty() { None } else { Some(kode) };
    if ids.is_empty() {
        return salah("Tidak ada baris yang dipilih");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if let Some(k) = &kode {
        let m = db::satu(&mut c, sqlx::query("SELECT kode_tpn FROM m_tpn WHERE kode_tpn=$1").bind(k)).await?;
        if m.is_none() {
            return salah(&format!("TPn '{k}' tidak ada di master"));
        }
    }

    let mut p = Param::default();
    let n_kode = p.ikat(kode.clone());
    let ph: Vec<String> = ids.iter().map(|i| format!("{}::int", p.ikat(Some(i.to_string())))).collect();
    let sql_upd = format!("UPDATE t_lhc_pengukuran SET kode_tpn={n_kode} WHERE id IN ({})", ph.join(","));
    let n = db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true, "diubah": n, "kode_tpn": kode }))
}

/// Pembaca `id_list` yang dipakai cari-bulk dan hapus-bulk, dengan batas 1..=500.
fn id_list_dari(d: &Map<String, Value>) -> Result<Vec<String>, ApiError> {
    let ids = teks_bersih(&daftar_item(d.get("id_list"))?);
    Ok(ids)
}

async fn cari_bulk(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = id_list_dari(&d)?;
    if ids.is_empty() {
        return salah("id_list wajib diisi");
    }
    if ids.len() > 500 {
        return salah("Maksimal 500 ID per request");
    }
    let lower: Vec<String> = ids.iter().map(|x| x.to_lowercase()).collect();
    let mut p = Param::default();
    let ph: Vec<String> = lower.iter().map(|x| p.ikat_str(x)).collect();
    let sql_q = format!(
        "SELECT id_kayu, tanggal_pengukuran, kode_blok, petak, jenis, kelompok_jenis, volume_m3,
                kelompok_diameter, status_lhp
         FROM t_lhc_pengukuran
         WHERE LOWER(TRIM(id_kayu)) IN ({})",
        ph.join(",")
    );
    let rows = db::daftar(&s.pool, p.kueri(&sql_q)).await?;
    let ditemukan: std::collections::HashSet<String> = rows
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|r| r.get("id_kayu").and_then(Value::as_str).map(|x| x.to_lowercase()))
                .collect()
        })
        .unwrap_or_default();
    let not_found: Vec<&String> = ids.iter().filter(|x| !ditemukan.contains(&x.to_lowercase())).collect();
    berhasil(StatusCode::OK, json!({ "found": rows, "not_found": not_found }))
}

async fn hapus_bulk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = id_list_dari(&d)?;
    if ids.is_empty() {
        return salah("id_list wajib diisi");
    }
    if ids.len() > 500 {
        return salah("Maksimal 500 ID per request");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let ph: Vec<String> = ids.iter().map(|x| p.ikat_str(&x.to_lowercase())).collect();
    let sql_del = format!("DELETE FROM t_lhc_pengukuran WHERE LOWER(TRIM(id_kayu)) IN ({})", ph.join(","));
    db::jalankan(&mut c, p.kueri(&sql_del)).await?;
    // terhapus = jumlah ID yang dikirim (bukan rowcount), seperti Flask
    berhasil(StatusCode::OK, json!({ "ok": true, "terhapus": ids.len() }))
}

async fn hapus_blok(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    if !benar(d.get("kode_blok")) {
        return salah("kode_blok wajib");
    }
    let blok = str_py(d.get("kode_blok").unwrap());
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::satu(
        &mut c,
        sqlx::query("SELECT COUNT(*) AS n FROM t_lhc_pengukuran WHERE kode_blok=$1").bind(&blok),
    )
    .await?
    .and_then(|r| r.get("n").and_then(Value::as_i64))
    .unwrap_or(0);
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_lhc_pengukuran WHERE kode_blok=$1").bind(&blok)).await?;
    berhasil(StatusCode::OK, json!({ "ok": true, "pesan": format!("{n} data dihapus") }))
}

// ── rekap ──────────────────────────────────────────────────

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    saring_dasar(&a, &mut p, &mut w);
    let wstr = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let w_bulan = if w.is_empty() {
        "WHERE tanggal_pengukuran IS NOT NULL".to_string()
    } else {
        format!("{wstr} AND tanggal_pengukuran IS NOT NULL")
    };

    let sql_summary = format!(
        "SELECT COUNT(*) AS total_batang, COALESCE(SUM(volume_m3),0) AS total_volume,
                COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter,
                COALESCE(AVG(panjang_m),0) AS avg_panjang,
                COUNT(DISTINCT kode_blok) AS jumlah_blok, COUNT(DISTINCT jenis) AS jumlah_jenis,
                COUNT(*) FILTER (WHERE kelompok_jenis='Meranti') AS meranti_batang,
                COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='Meranti'),0) AS meranti_volume,
                COUNT(*) FILTER (WHERE kelompok_jenis='RC') AS rc_batang,
                COALESCE(SUM(volume_m3) FILTER (WHERE kelompok_jenis='RC'),0) AS rc_volume
         FROM t_lhc_pengukuran {wstr}"
    );
    let sql_kelompok = format!(
        "SELECT kelompok_jenis, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                COALESCE(AVG(diameter_rata_cm),0) AS avg_diameter
         FROM t_lhc_pengukuran {wstr}
         GROUP BY kelompok_jenis ORDER BY kelompok_jenis"
    );
    let sql_kel_diam = format!(
        "SELECT kelompok_diameter, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY kelompok_diameter
         ORDER BY CASE kelompok_diameter
             WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3
             WHEN '40-49 cm' THEN 4 WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END"
    );
    let sql_blok = format!(
        "SELECT kode_blok, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume,
                COUNT(DISTINCT jenis) AS jenis
         FROM t_lhc_pengukuran {wstr} GROUP BY kode_blok ORDER BY batang DESC LIMIT 20"
    );
    let sql_jenis = format!(
        "SELECT jenis, kelompok_jenis, COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY jenis, kelompok_jenis ORDER BY batang DESC LIMIT 15"
    );
    let sql_bulan = format!(
        "SELECT TO_CHAR(tanggal_pengukuran, 'YYYY-MM') AS bulan,
                TO_CHAR(tanggal_pengukuran, 'Mon YYYY') AS bulan_label,
                COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {w_bulan}
         GROUP BY TO_CHAR(tanggal_pengukuran,'YYYY-MM'), TO_CHAR(tanggal_pengukuran,'Mon YYYY')
         ORDER BY bulan DESC"
    );
    let sql_kontraktor = format!(
        "SELECT COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COUNT(*) AS batang, COALESCE(SUM(volume_m3),0) AS volume
         FROM t_lhc_pengukuran {wstr}
         GROUP BY COALESCE(NULLIF(TRIM(kontraktor),''), '(Tidak dicatat)')
         ORDER BY batang DESC"
    );

    let (summary, per_kelompok, kel_diam, per_blok, per_jenis, per_bulan, per_kontraktor) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_summary)),
        db::daftar(&s.pool, p.kueri(&sql_kelompok)),
        db::daftar(&s.pool, p.kueri(&sql_kel_diam)),
        db::daftar(&s.pool, p.kueri(&sql_blok)),
        db::daftar(&s.pool, p.kueri(&sql_jenis)),
        db::daftar(&s.pool, p.kueri(&sql_bulan)),
        db::daftar(&s.pool, p.kueri(&sql_kontraktor)),
    )?;
    berhasil(
        StatusCode::OK,
        json!({
            "summary": summary.first().cloned().map(Value::Object).unwrap_or(Value::Null),
            "per_kelompok": per_kelompok,
            "kel_diam": kel_diam,
            "per_blok": per_blok,
            "per_jenis": per_jenis,
            "per_bulan": per_bulan,
            "per_kontraktor": per_kontraktor,
        }),
    )
}

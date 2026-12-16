//! `/api/audit/*` — padanan `routes/audit.py` (bagian JSON).
//! `/api/audit/export` (Excel) diunduh lewat `ekspor_xlsx::audit_xlsx`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/audit", get(list_audit))
        .route("/api/audit/{id}", get(detail_audit))
        // Flask `<int:log_id>` tak cocok dengan "export": rute statis ini mendahului {id}
        .route("/api/audit/export", get(export))
        .route("/api/audit/tables", get(list_tables))
        .route("/api/audit/stats", get(audit_stats))
        .route("/api/audit/riwayat", get(riwayat_dokumen))
}

type Hasil = Result<Json<Value>, ApiError>;
type Q = Query<HashMap<String, String>>;
const IZIN: &str = "lihat_audit";

/// `request.args.get(k)` yang tidak kosong (`if tabel:`).
fn arg<'a>(p: &'a HashMap<String, String>, k: &str) -> Option<&'a str> {
    p.get(k).map(String::as_str).filter(|s| !s.is_empty())
}

/// Penyaring panel kiri Audit Log, SATU untuk daftar dan statistik.
fn saring_audit(a: &HashMap<String, String>, p: &mut Param) -> String {
    let mut w = Vec::new();
    if let Some(v) = arg(a, "tabel") {
        w.push(format!("a.tabel = {}", p.ikat_str(v)));
    }
    if let Some(v) = arg(a, "aksi") {
        w.push(format!("a.aksi = {}", p.ikat_str(v)));
    }
    if let Some(v) = arg(a, "user_id") {
        w.push(format!("a.user_id = {}::int", p.ikat_str(v)));
    }
    if let Some(v) = arg(a, "record_id") {
        w.push(format!("a.record_id = {}", p.ikat_str(v)));
    }
    if let Some(v) = arg(a, "q") {
        let pola = format!("%{v}%");
        let (x, y) = (p.ikat_str(&pola), p.ikat_str(&pola));
        w.push(format!("(a.record_id ILIKE {x} OR a.tabel ILIKE {y})"));
    }
    if let Some(v) = arg(a, "tgl_dari") {
        w.push(format!("a.created_at >= {}::timestamptz", p.ikat_str(v)));
    }
    if let Some(v) = arg(a, "tgl_sampai") {
        w.push(format!("a.created_at < ({}::date + INTERVAL '1 day')", p.ikat_str(v)));
    }
    if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) }
}

async fn list_audit(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_izin(&s.pool, IZIN).await?;
    // int() gagal pada salah satu → keduanya kembali ke bawaan, seperti Flask
    let angka = |k: &str, b: i64| a.get(k).map(|v| v.trim().parse::<i64>()).unwrap_or(Ok(b));
    let (page, per_page) = match (angka("page", 1), angka("per_page", 50)) {
        (Ok(p), Ok(n)) => (p.max(1), n.clamp(1, 200)),
        _ => (1, 50),
    };
    let mut p = Param::default();
    let where_sql = saring_audit(&a, &mut p);

    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let sql_n = format!("SELECT COUNT(*) AS n FROM audit_log a {where_sql}");
    let total = db::satu(&mut c, p.kueri(&sql_n)).await?.and_then(|r| r["n"].as_i64()).unwrap_or(0);

    let lim = p.ikat(Some(per_page.to_string()));
    let off = p.ikat(Some(((page - 1) * per_page).to_string()));
    let sql = format!(
        "SELECT a.id, a.tabel, a.record_id, a.aksi,
               a.user_id, u.nama AS user_nama, u.username,
               a.ip_address, a.created_at
        FROM audit_log a
        LEFT JOIN m_user u ON u.id = a.user_id
        {where_sql}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT {lim}::bigint OFFSET {off}::bigint"
    );
    let rows = db::semua_di(&mut c, p.kueri(&sql)).await?;
    let halaman = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    Ok(Json(json!({
        "data": rows, "total": total, "page": page, "per_page": per_page, "total_pages": halaman,
    })))
}

async fn detail_audit(u: AuthUser, State(s): State<AppState>, Path(id): Path<i64>) -> Hasil {
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "SELECT a.*, u.nama AS user_nama, u.username
             FROM audit_log a LEFT JOIN m_user u ON u.id = a.user_id
             WHERE a.id = $1",
        )
        .bind(id),
    )
    .await?;
    match r {
        Some(r) => Ok(Json(Value::Object(r))),
        None => Err(ApiError::new(StatusCode::NOT_FOUND, "Audit log tidak ditemukan")),
    }
}

async fn list_tables(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_izin(&s.pool, IZIN).await?;
    let q = sqlx::query("SELECT tabel, COUNT(*) AS jumlah FROM audit_log GROUP BY tabel ORDER BY tabel");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn audit_stats(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_izin(&s.pool, IZIN).await?;
    // ringkasan ikut penyaring panel kiri (sama dengan daftar)
    let mut p = Param::default();
    let where_sql = saring_audit(&a, &mut p);
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let sql = format!(
            "SELECT
                COUNT(*) FILTER(WHERE (created_at AT TIME ZONE 'Asia/Makassar')::date = (NOW() AT TIME ZONE 'Asia/Makassar')::date)                AS hari_ini,
                COUNT(*) FILTER(WHERE (created_at AT TIME ZONE 'Asia/Makassar')::date >= (NOW() AT TIME ZONE 'Asia/Makassar')::date - 7)    AS minggu_ini,
                COUNT(*) FILTER(WHERE aksi='INSERT')                                      AS total_insert,
                COUNT(*) FILTER(WHERE aksi='UPDATE')                                      AS total_update,
                COUNT(*) FILTER(WHERE aksi='DELETE')                                      AS total_delete,
                COUNT(*)                                                                   AS total
             FROM audit_log a {where_sql}");
    let r = db::satu(&mut c, p.kueri(&sql)).await?;
    Ok(Json(r.map(Value::Object).unwrap_or(Value::Null)))
}

// ── Riwayat perubahan satu dokumen ─────────────────────────

/// nama tabel → label yang dikenal pengguna
fn label_tabel(t: &str) -> Option<&'static str> {
    Some(match t {
        "t_lhp_batang" => "Batang LHP",
        "t_penjualan" => "Penjualan (SKSHHK)",
        "t_berita_acara" => "Berita Acara",
        "t_ba_detail" => "Rincian Berita Acara",
        "t_bucking" => "Bucking",
        "t_lhc" => "LHC",
        "t_lhc_pengukuran" => "Pengukuran",
        "t_penarikan_kayu" => "Penarikan",
        "t_stapel_meter" => "Stapel Meter",
        "t_penjualan_stapel" => "Penjualan Stapel",
        "t_produksi" => "Produksi Olahan",
        "t_penjualan_olahan" => "Penjualan Olahan",
        "t_laporan_harian" => "Catatan Harian",
        _ => return None,
    })
}

/// `a == b` Python atas nilai hasil json.loads: 1 dan 1.0 dianggap sama.
fn sama(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| sama(p, q)),
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| sama(v, w)))
        }
        _ => a == b,
    }
}

/// `_bandingkan`: kolom yang benar-benar berubah, urut nama kolom.
fn bandingkan(lama: &Value, baru: &Value) -> Vec<Value> {
    let kosong = Map::new();
    let l = lama.as_object().unwrap_or(&kosong);
    let b = baru.as_object().unwrap_or(&kosong);
    let kolom: BTreeSet<&String> = l.keys().chain(b.keys()).collect();
    kolom
        .into_iter()
        .filter(|k| !matches!(k.as_str(), "updated_at" | "created_at" | "created_by"))
        .filter_map(|k| {
            let a = l.get(k).unwrap_or(&Value::Null);
            let c = b.get(k).unwrap_or(&Value::Null);
            (!sama(a, c)).then(|| json!({ "kolom": k, "lama": a, "baru": c }))
        })
        .collect()
}

/// Sengaja TANPA izin `lihat_audit`: riwayat satu dokumen yang sedang dibuka pengguna.
async fn riwayat_dokumen(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let tabel = a.get("tabel").map(|v| v.trim()).unwrap_or_default().to_string();
    let record_id = a.get("record_id").map(|v| v.trim()).unwrap_or_default().to_string();
    if tabel.is_empty() || record_id.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Parameter tabel dan record_id wajib diisi"));
    }
    if label_tabel(&tabel).is_none() && !tabel.starts_with("t_") && !tabel.starts_with("m_") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Nama tabel tidak dikenal"));
    }
    // tanpa izin audit: hanya dokumen yang layarnya punya tombol Riwayat, dan modulnya boleh dibuka
    let modul = match tabel.as_str() {
        "t_lhp_batang" | "t_bucking" => Some("lhp"),
        "t_lhc_pengukuran" => Some("pengukuran"),
        "t_penjualan" => Some("penjualan"),
        _ => None,
    };
    match modul {
        Some(m) if crate::akses::boleh(&s.pool, &u, m).await? => {}
        Some(_) => return Err(ApiError::new(StatusCode::FORBIDDEN, "Akses ke modul ini dibatasi superadmin.")),
        None => u.butuh_izin(&s.pool, IZIN).await?,
    }
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let rows = db::semua_di(
        &mut c,
        sqlx::query(
            "SELECT a.id, a.aksi, a.data_lama, a.data_baru, a.created_at, a.ip_address,
                    COALESCE(u.nama, u.username, '—') AS oleh
             FROM audit_log a LEFT JOIN m_user u ON u.id = a.user_id
             WHERE a.tabel = $1 AND a.record_id = $2
             ORDER BY a.id DESC LIMIT 200",
        )
        .bind(&tabel)
        .bind(&record_id),
    )
    .await?;
    let riwayat: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r["id"], "aksi": r["aksi"], "oleh": r["oleh"], "waktu": r["created_at"],
                "ip": r["ip_address"], "perubahan": bandingkan(&r["data_lama"], &r["data_baru"]),
                "data_lama": r["data_lama"],
            })
        })
        .collect();
    Ok(Json(json!({
        "tabel": tabel,
        "label": label_tabel(&tabel).unwrap_or(&tabel),
        "record_id": record_id,
        "jumlah": riwayat.len(),
        "riwayat": riwayat,
    })))
}


/// `GET /api/audit/export`: Excel audit log (maks. 5000 baris, terbaru dulu).
async fn export(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    use axum::response::IntoResponse;
    u.butuh_izin(&s.pool, IZIN).await?;
    let mut p = Param::default();
    let mut w = Vec::new();
    if let Some(v) = arg(&a, "tabel") {
        w.push(format!("a.tabel = {}", p.ikat_str(v)));
    }
    if let Some(v) = arg(&a, "aksi") {
        w.push(format!("a.aksi = {}", p.ikat_str(v)));
    }
    if let Some(v) = arg(&a, "q") {
        let pola = format!("%{v}%");
        let (x, y) = (p.ikat_str(&pola), p.ikat_str(&pola));
        w.push(format!("(a.record_id ILIKE {x} OR a.tabel ILIKE {y})"));
    }
    if let Some(v) = arg(&a, "tgl_dari") {
        w.push(format!("a.created_at >= {}::timestamptz", p.ikat_str(v)));
    }
    if let Some(v) = arg(&a, "tgl_sampai") {
        w.push(format!("a.created_at < ({}::date + INTERVAL '1 day')", p.ikat_str(v)));
    }
    let where_sql = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let rows = db::semua(
        &s.pool,
        p.kueri(&format!(
            "SELECT a.id, TO_CHAR(a.created_at AT TIME ZONE 'Asia/Makassar', 'DD/MM/YYYY HH24:MI:SS') AS waktu, u.username,
                    u.nama AS user_nama, a.tabel, a.record_id, a.aksi, a.ip_address
             FROM audit_log a LEFT JOIN m_user u ON u.id = a.user_id
             {where_sql} ORDER BY a.created_at DESC LIMIT 5000"
        )),
    )
    .await?;
    let bytes = crate::ekspor_xlsx::audit_xlsx(&rows).map_err(|e| {
        eprintln!("Galat Excel audit: {e}");
        crate::py::galat_500()
    })?;
    let nama = format!("PUHH_Audit_Log_{}.xlsx", crate::industri::hari_ini().format("%Y%m%d"));
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, crate::industri_xlsx::MIME_XLSX.to_string()),
            (axum::http::header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

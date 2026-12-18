//! `/api/master/*` — padanan `routes/master.py`, bagian BACA (GET JSON).
//!
//! Tulisan (POST/PUT/DELETE) ada di `master_tulis.rs`; templat/unggah Excel di `master_unggah.rs`.
//!
//! SQL disalin dari Flask apa adanya — termasuk `::float` — karena tipe kolom menentukan
//! bentuk JSON (string vs angka) yang dipakai frontend.

use crate::auth::AppState;
use crate::db::{self, Baris};
use crate::guard::{ApiError, AuthUser};
use crate::urutan::sql_urut_blok;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::get,
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/master/pembeli", get(list_pembeli))
        .route("/api/master/blok", get(list_blok))
        .route("/api/master/jenis", get(list_jenis))
        .route("/api/master/tarif-psdh", get(list_tarif_psdh))
        .route("/api/master/luas-petak", get(list_luas_petak))
        .route("/api/master/tpk", get(list_tpk))
        .route("/api/master/tpn", get(list_tpn))
        .route("/api/master/kontraktor", get(list_kontraktor))
        .route("/api/master/dropdown", get(dropdown_semua))
        .route("/api/master/blok-terpakai", get(blok_terpakai))
        .route("/api/master/petugas", get(list_petugas))
        .route("/api/master/lhc-petak", get(lhc_blok_petak))
        .route("/api/master/rencana-operasional", get(list_rencana_op))
}

type Hasil = Result<Json<Value>, ApiError>;
type Param = Query<HashMap<String, String>>;

/// `int(request.args.get(k))` — kosong/tidak ada = None.
fn param_int(p: &HashMap<String, String>, k: &str) -> Result<Option<i32>, ApiError> {
    match p.get(k).map(|s| s.trim()) {
        None | Some("") => Ok(None),
        Some(s) => s
            .parse()
            .map(Some)
            .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, &format!("Parameter {k} harus angka"))),
    }
}

async fn list_pembeli(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_pembeli ORDER BY nama_pembeli");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_blok(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    // Satu kueri agregat, bukan dua kueri per blok (tiap kueri ke Supabase ±0,5–2,5 dtk).
    let sql = format!(
        "SELECT b.*,
               COALESCE(p.pohon_lhc, 0)  AS pohon_lhc,
               COALESCE(l.lhc_total, 0)  AS lhc_total,
               COALESCE(l.lhc_belum, 0)  AS lhc_belum,
               COALESCE(l.lhc_sudah, 0)  AS lhc_sudah,
               COALESCE(h.lhp_total, 0)  AS lhp_total,
               COALESCE(h.lhp_volume, 0) AS lhp_volume
        FROM m_blok_rkt b
        LEFT JOIN (SELECT kode_blok, COUNT(*) AS pohon_lhc FROM t_lhc GROUP BY kode_blok) p
               ON p.kode_blok = b.kode_blok
        LEFT JOIN (
            SELECT kode_blok,
                   COUNT(*)                                          AS lhc_total,
                   COUNT(*) FILTER (WHERE status_lhp='BELUM_LHP')    AS lhc_belum,
                   COUNT(*) FILTER (WHERE status_lhp='SUDAH_LHP')    AS lhc_sudah
            FROM t_lhc_pengukuran GROUP BY kode_blok
        ) l ON l.kode_blok = b.kode_blok
        LEFT JOIN (
            SELECT kode_blok,
                   COUNT(*)                   AS lhp_total,
                   COALESCE(SUM(volume_m3),0) AS lhp_volume
            FROM t_lhp_batang WHERE status_baris <> 'VOID' GROUP BY kode_blok
        ) h ON h.kode_blok = b.kode_blok
        ORDER BY {}",
        sql_urut_blok("b.kode_blok", Some("b.tahun_rkt"))
    );
    Ok(Json(db::daftar(&s.pool, sqlx::query(&sql)).await?))
}

async fn list_jenis(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_jenis_kayu ORDER BY kelompok, nama_jenis");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_tarif_psdh(_u: AuthUser, State(s): State<AppState>, Query(p): Param) -> Hasil {
    let tahun = param_int(&p, "tahun")?;
    let saring = if tahun.is_some() { "t.tahun_berlaku=$1" } else { "1=1" };
    let sql = format!(
        "SELECT t.id, t.kode_jenis, j.nama_jenis, j.kelompok,
               t.sortimen, t.tahun_berlaku,
               t.psdh_rp::float AS psdh_rp, t.dr_nilai::float AS dr_nilai,
               t.dr_mata_uang, t.kurs_usd::float AS kurs_usd, t.keterangan, t.updated_at
        FROM m_tarif_psdh_dr t
        JOIN m_jenis_kayu j ON j.kode_jenis=t.kode_jenis
        WHERE {saring}
        ORDER BY j.kelompok, j.nama_jenis, t.tahun_berlaku DESC,
                 CASE t.sortimen WHEN 'KB' THEN 1 WHEN 'KBS' THEN 2 ELSE 3 END"
    );
    let mut q = sqlx::query(&sql);
    if let Some(t) = tahun {
        q = q.bind(t);
    }
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_luas_petak(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query(
        "SELECT id, kode_blok, petak, luas_rencana_ha::float AS luas_rencana_ha,
                keterangan, updated_at
         FROM m_luas_petak ORDER BY kode_blok, petak",
    );
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_tpk(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_tpk ORDER BY jenis_tpk, kode_tpk");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_tpn(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_tpn ORDER BY kode_tpn");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn list_kontraktor(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let q = sqlx::query("SELECT * FROM m_kontraktor ORDER BY nama_kontraktor");
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn dropdown_semua(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    // Flask menjalankan enam kueri berurutan; di sini serentak (hasil sama, satu kali tunggu).
    let blok = format!(
        "SELECT kode_blok AS value, nama_blok AS label FROM m_blok_rkt WHERE status='Aktif' ORDER BY {}",
        sql_urut_blok("kode_blok", Some("tahun_rkt"))
    );
    let p = &s.pool;
    let mut h = db::banyak(&s.pool, &[(&blok, &db::Param::default()), ("SELECT kode_jenis AS value, nama_jenis AS label, kelompok FROM m_jenis_kayu WHERE status='Aktif' ORDER BY kelompok, nama_jenis", &db::Param::default()), ("SELECT kode_tpk AS value, nama_tpk AS label, jenis_tpk FROM m_tpk WHERE status='Aktif' ORDER BY jenis_tpk, kode_tpk", &db::Param::default()), ("SELECT kode_pembeli AS value, nama_pembeli AS label FROM m_pembeli WHERE status='Aktif' ORDER BY nama_pembeli", &db::Param::default()), ("SELECT kode_kontraktor AS value, nama_kontraktor AS label FROM m_kontraktor WHERE status='Aktif' ORDER BY nama_kontraktor", &db::Param::default()), ("SELECT id AS value, nama AS label, no_reg FROM m_petugas WHERE jenis='ganisph' AND status='Aktif' ORDER BY nama", &db::Param::default())]).await?.into_iter();
    let (blok, jenis, tpk, pembeli, kontraktor, ganisph) = (db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()), db::jadi_daftar(h.next().unwrap_or_default()));
    Ok(Json(json!({
        "blok": blok, "jenis": jenis, "tpk": tpk,
        "pembeli": pembeli, "kontraktor": kontraktor, "ganisph": ganisph,
    })))
}

async fn blok_terpakai(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    // kode_blok yang benar-benar dipakai di data (LHP + pengukuran), untuk filter.
    // UNION sudah membuang duplikat; DISTINCT di sini dulu membuat ORDER BY ekspresi gagal.
    let sql = format!(
        "SELECT kode_blok FROM (
            SELECT kode_blok FROM t_lhp_batang     WHERE kode_blok IS NOT NULL AND status_baris <> 'VOID'
            UNION
            SELECT kode_blok FROM t_lhc_pengukuran WHERE kode_blok IS NOT NULL
        ) x ORDER BY {}",
        sql_urut_blok("kode_blok", None)
    );
    let rows = db::semua(&s.pool, sqlx::query(&sql)).await?;
    Ok(Json(Value::Array(rows.into_iter().map(|mut r| r.remove("kode_blok").unwrap_or(Value::Null)).collect())))
}

async fn list_petugas(_u: AuthUser, State(s): State<AppState>, Query(p): Param) -> Hasil {
    let jenis = p.get("jenis").cloned().unwrap_or_default();
    let q = if jenis.is_empty() {
        sqlx::query("SELECT * FROM m_petugas ORDER BY jenis, nama")
    } else {
        sqlx::query("SELECT * FROM m_petugas WHERE jenis=$1 ORDER BY jenis, nama").bind(jenis)
    };
    Ok(Json(db::daftar(&s.pool, q).await?))
}

async fn lhc_blok_petak(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    // Distinct blok + petak dari data LHC (dropdown Rencana Operasional).
    let rows: Vec<Baris> = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT DISTINCT kode_blok, id_petak AS petak
             FROM t_lhc
             WHERE kode_blok IS NOT NULL AND id_petak IS NOT NULL AND TRIM(id_petak) <> ''
             ORDER BY kode_blok, id_petak",
        ),
    )
    .await?;
    // BTreeMap = sorted(blok.keys()) di Python (urutan titik kode, sama dengan urutan byte UTF-8).
    let mut per_blok: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for mut r in rows {
        let kode = r.remove("kode_blok").and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
        per_blok.entry(kode).or_default().push(r.remove("petak").unwrap_or(Value::Null));
    }
    let blok: Vec<Value> = per_blok.keys().cloned().map(Value::String).collect();
    let petak: Map<String, Value> = per_blok.into_iter().map(|(k, v)| (k, Value::Array(v))).collect();
    Ok(Json(json!({ "blok": blok, "petak_by_blok": petak })))
}

async fn list_rencana_op(_u: AuthUser, State(s): State<AppState>, Query(p): Param) -> Hasil {
    let tahun = param_int(&p, "tahun")?;
    let saring = if tahun.is_some() { "r.tahun=$1" } else { "1=1" };
    let sql = format!(
        "SELECT r.id, r.tahun, r.kode_blok, r.petak, r.bulan_penebangan, r.bulan_pengukuran,
               r.bulan_lhp, r.luas_ha::float AS luas_ha, r.pohon,
               r.volume_m3::float AS volume_m3, r.kode_kontraktor,
               k.nama_kontraktor, r.keterangan
        FROM m_rencana_operasional r
        LEFT JOIN m_kontraktor k ON k.kode_kontraktor = r.kode_kontraktor
        WHERE {saring}
        ORDER BY r.tahun DESC, r.kode_blok, r.petak"
    );
    let mut q = sqlx::query(&sql);
    if let Some(t) = tahun {
        q = q.bind(t);
    }
    Ok(Json(db::daftar(&s.pool, q).await?))
}

//! `GET /api/notifikasi` — isi lonceng di bar judul (selain peringatan Kontrak/PO yang tetap dari
//! `/customer/po-alerts`). SATU kueri (basis data jauh: tiap perjalanan 0,5–2,5 dtk).
//!
//! Isi:
//!   * `menunggu` (superadmin) — pengajuan plugin (mis. Data Ukur → Pengukuran) yang belum diputus;
//!   * `diputus` (pengaju) — pengajuan miliknya yang disetujui/ditolak 14 hari terakhir;
//!   * `ukur_lama` (operator+) — batang Pengukuran > 30 hari belum masuk LHP;
//!   * `lhp_tanpa_tarif` (operator+) — No. LHP yang belum punya tarif PSDH/DR (estimasi kosong);
//!   * `kontraktor_asing` (operator+) — nama kontraktor di Pengukuran yang tidak ada di master
//!     (penulisan beda huruf sudah diseragamkan trigger 0061; yang tersisa = belum didaftarkan).

use crate::auth::AppState;
use crate::db;
use crate::guard::{role_level, ApiError, AuthUser};
use axum::{extract::State, response::{IntoResponse, Response}, routing::get, Json, Router};
use serde_json::{json, Value};

type Hasil = Result<Response, ApiError>;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/notifikasi", get(notifikasi))
}

const SQL: &str = "
SELECT
  (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
     SELECT p.id, p.no_pengajuan, p.status, p.jumlah, p.volume::float8 AS volume, p.diajukan_nama,
            p.diajukan_pada, p.plugin_id, COALESCE(a.nama, p.plugin_id) AS plugin_nama, p.tujuan
       FROM t_plugin_pengajuan p LEFT JOIN m_plugin_app a ON a.id = p.plugin_id
      WHERE $1::bool AND p.status IN ('diajukan','ditinjau')
      ORDER BY p.diajukan_pada DESC LIMIT 20) x) AS menunggu,
  (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
     SELECT p.id, p.no_pengajuan, p.status, p.jumlah, p.volume::float8 AS volume, p.diputus_pada,
            p.plugin_id, COALESCE(a.nama, p.plugin_id) AS plugin_nama, p.catatan
       FROM t_plugin_pengajuan p LEFT JOIN m_plugin_app a ON a.id = p.plugin_id
      WHERE p.diajukan_oleh = NULLIF($2, '')::int AND p.status IN ('disetujui','ditolak')
        AND p.diputus_pada > NOW() - INTERVAL '14 days'
      ORDER BY p.diputus_pada DESC LIMIT 20) x) AS diputus,
  CASE WHEN $3::bool THEN (SELECT COUNT(*) FROM t_lhc_pengukuran
     WHERE status_lhp = 'BELUM_LHP' AND tanggal_pengukuran < CURRENT_DATE - 30)::int END AS ukur_lama,
  CASE WHEN $3::bool THEN (SELECT COUNT(DISTINCT b.no_lhp) FROM t_lhp_batang b
     WHERE b.status_baris <> 'VOID' AND COALESCE(b.no_lhp, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM t_tarif_psdh_lhp t WHERE t.no_lhp = b.no_lhp))::int END AS lhp_tanpa_tarif,
  CASE WHEN $3::bool THEN (SELECT COALESCE(json_agg(k ORDER BY k), '[]'::json) FROM (
     SELECT DISTINCT p.kontraktor AS k FROM t_lhc_pengukuran p
      WHERE btrim(COALESCE(p.kontraktor, '')) <> ''
        AND NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = p.kontraktor)) z) END AS kontraktor_asing";

async fn notifikasi(u: AuthUser, State(s): State<AppState>) -> Hasil {
    let role = u.0.role.clone().unwrap_or_default();
    let sa = role == "superadmin";
    let operator = role_level(&role) >= role_level("operator");
    // tabel pengajuan dibuat bila belum ada (DB lama tanpa migrasi 0060)
    crate::plugin_app::pastikan_tabel(&s.pool).await?;
    crate::plugin_host::pastikan_tabel(&s.pool).await?;
    let r: (Value, Value, Option<i32>, Option<i32>, Option<Value>) = sqlx::query_as(SQL)
        .bind(sa)
        .bind(u.uid())
        .bind(operator)
        .persistent(false)
        .fetch_one(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok(Json(json!({
        "menunggu": r.0, "diputus": r.1, "ukur_lama": r.2, "lhp_tanpa_tarif": r.3,
        "kontraktor_asing": r.4.unwrap_or(json!([])),
    }))
    .into_response())
}

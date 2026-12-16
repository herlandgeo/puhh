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
    Router::new().route("/api/notifikasi", get(notifikasi)).route("/api/tugas", get(tugas))
}

/// Antrean kerja untuk beranda ruang kerja (`config/bagian.ts` memilih mana yang tampil per bagian).
const SQL_TUGAS: &str = "
WITH ukur AS (
  SELECT p.status_lhp = 'BELUM_LHP' AS belum_lhp,
         EXISTS (SELECT 1 FROM t_buku_ukur b WHERE UPPER(b.id_batang) = UPPER(p.id_kayu)) AS ada_bu,
         EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = p.id_kayu)
           OR EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_barcode = p.id_barcode) AS diklaim
    FROM t_lhc_pengukuran p),
-- tanggal berakhir efektif = yang terakhir dari PO dan perpanjangannya (sama dengan po_alerts)
po AS (SELECT akhir - (NOW() AT TIME ZONE 'Asia/Makassar')::date AS hari FROM (
        SELECT GREATEST(po.tgl_berakhir, (SELECT MAX(pp.tgl_berakhir) FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id)) AS akhir
          FROM m_customer_po po WHERE po.status = 'Aktif') x
        WHERE akhir IS NOT NULL)
SELECT json_build_object(
  'petak_belum_ukur', (SELECT COUNT(*) FROM (SELECT 1 FROM t_lhc l
      LEFT JOIN (SELECT DISTINCT regexp_replace(id_barcode, '[.][0-9]+$', '') AS induk FROM t_lhc_pengukuran) p ON p.induk = l.id_barcode
      GROUP BY l.kode_blok, l.id_petak HAVING COUNT(p.induk) = 0) x),
  'belum_buku_ukur', (SELECT COUNT(*) FROM ukur WHERE belum_lhp AND NOT ada_bu),
  'belum_klaim', (SELECT COUNT(*) FROM ukur WHERE NOT diklaim),
  'siap_lhp', (SELECT COUNT(*) FROM ukur WHERE belum_lhp AND ada_bu),
  'lhp_tanpa_tarif', (SELECT COUNT(DISTINCT b.no_lhp) FROM t_lhp_batang b
      WHERE b.status_baris <> 'VOID' AND COALESCE(b.no_lhp, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM t_tarif_psdh_lhp t WHERE t.no_lhp = b.no_lhp)),
  'lhp_belum_bayar', (SELECT COUNT(DISTINCT b.no_lhp) FROM t_lhp_batang b
      WHERE b.status_baris <> 'VOID' AND COALESCE(b.no_lhp, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM t_dr_psdh d WHERE d.id_barcode_ref = b.id_barcode AND COALESCE(d.ntpn_psdh, '') <> '')),
  'po_segera_berakhir', (SELECT COUNT(*) FROM po WHERE hari BETWEEN 0 AND 30),
  'po_lewat', (SELECT COUNT(*) FROM po WHERE hari < 0),
  'persetujuan', (SELECT COUNT(*) FROM t_persetujuan WHERE status IN ('menunggu','ditinjau')))";

async fn tugas(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    crate::skema_tambahan::pastikan(&s.pool).await;
    let (v,): (Value,) = sqlx::query_as(SQL_TUGAS).persistent(false).fetch_one(&s.pool).await.map_err(db::galat_db)?;
    Ok(Json(v).into_response())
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
        AND p.diputus_oleh IS DISTINCT FROM p.diajukan_oleh  -- diputus sendiri: tak perlu dikabari
      ORDER BY p.diputus_pada DESC LIMIT 20) x) AS diputus,
  CASE WHEN $3::bool THEN (SELECT COUNT(*) FROM t_lhc_pengukuran
     WHERE status_lhp = 'BELUM_LHP' AND tanggal_pengukuran < (NOW() AT TIME ZONE 'Asia/Makassar')::date - 30)::int END AS ukur_lama,
  CASE WHEN $3::bool THEN (SELECT COUNT(DISTINCT b.no_lhp) FROM t_lhp_batang b
     WHERE b.status_baris <> 'VOID' AND COALESCE(b.no_lhp, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM t_tarif_psdh_lhp t WHERE t.no_lhp = b.no_lhp))::int END AS lhp_tanpa_tarif,
  CASE WHEN $3::bool THEN (SELECT COALESCE(json_agg(k ORDER BY k), '[]'::json) FROM (
     SELECT DISTINCT p.kontraktor AS k FROM t_lhc_pengukuran p
      WHERE btrim(COALESCE(p.kontraktor, '')) <> ''
        AND NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = p.kontraktor)) z) END AS kontraktor_asing,
  (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
     SELECT t.id, t.modul, t.ringkasan, t.status, t.diajukan_nama, t.diajukan_pada
       FROM t_persetujuan t LEFT JOIN m_persetujuan_alur a ON a.modul = t.modul
      WHERE t.status IN ('menunggu','ditinjau','gagal')
        AND t.diajukan_oleh IS DISTINCT FROM NULLIF($2, '')::int
        AND ($4::bool OR t.diajukan_role IS DISTINCT FROM 'admin' OR t.modul = 'industri')
        AND ($4::bool
             OR (t.status = 'menunggu' AND cardinality(a.peninjau) > 0 AND NULLIF($2, '')::int = ANY(a.peninjau))
             OR ((t.status <> 'menunggu' OR cardinality(a.peninjau) = 0) AND NULLIF($2, '')::int = ANY(a.penyetuju)))
      ORDER BY t.diajukan_pada DESC LIMIT 30) x) AS setuju_tugas,
  (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
     SELECT t.id, t.modul, t.ringkasan, t.status, t.diputus_nama, t.diputus_pada, t.catatan
       FROM t_persetujuan t
      WHERE t.diajukan_oleh = NULLIF($2, '')::int AND t.status IN ('disetujui','ditolak','gagal')
        AND t.diputus_pada > NOW() - INTERVAL '14 days'
        AND t.diputus_oleh IS DISTINCT FROM t.diajukan_oleh
      ORDER BY t.diputus_pada DESC LIMIT 20) x) AS setuju_diputus";

async fn notifikasi(u: AuthUser, State(s): State<AppState>) -> Hasil {
    let role = u.0.role.clone().unwrap_or_default();
    let sa = role == "superadmin";
    // peninjau/penyetuju pengajuan plugin (Master → Alur Persetujuan) ikut melihat antrean plugin
    let (t, st) = crate::persetujuan::peran(&s.pool, &u, "plugin").await.unwrap_or((sa, sa));
    crate::skema_tambahan::pastikan(&s.pool).await;
    let operator = role_level(&role) >= role_level("operator");
    // tabel pengajuan dibuat bila belum ada (DB lama tanpa migrasi 0060)
    crate::plugin_app::pastikan_tabel(&s.pool).await?;
    crate::plugin_host::pastikan_tabel(&s.pool).await?;
    let r: (Value, Value, Option<i32>, Option<i32>, Option<Value>, Value, Value) = sqlx::query_as(SQL)
        .bind(sa || t || st)
        .bind(u.uid())
        .bind(operator)
        .bind(sa)
        .persistent(false)
        .fetch_one(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok(Json(json!({
        "menunggu": r.0, "diputus": r.1, "ukur_lama": r.2, "lhp_tanpa_tarif": r.3,
        "kontraktor_asing": r.4.unwrap_or(json!([])),
        "setuju_tugas": r.5, "setuju_diputus": r.6,
    }))
    .into_response())
}

//! `GET /api/laporan/rencana-realisasi?tahun=` — Rencana Operasional (master `m_rencana_operasional`,
//! per blok × petak) dan potensi LHC dibandingkan dengan realisasi Pengukuran, LHP, Penjualan, dan Stok.
//! SATU kueri. Realisasi = seluruh waktu untuk blok yang direncanakan tahun itu (blok RKT = batasnya).
//! Petak dicocokkan tanpa beda huruf/spasi; petak ber-realisasi yang tak ada di rencana tetap dikirim
//! (`di_rencana=false`). Penjualan & stok potongan bucking dihitung ke blok/petak batang induknya.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::Value;
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/rencana-realisasi", get(rencana_realisasi))
}

const SQL: &str = "
WITH ro AS (
  SELECT UPPER(TRIM(kode_blok)) AS blok, UPPER(TRIM(petak)) AS petak, SUM(pohon)::float8 AS ro_pohon,
         SUM(volume_m3)::float8 AS ro_vol, SUM(luas_ha)::float8 AS ro_luas,
         MIN(bulan_penebangan) AS bln_tebang, MIN(bulan_pengukuran) AS bln_ukur, MIN(bulan_lhp) AS bln_lhp
    FROM m_rencana_operasional WHERE tahun = $1 GROUP BY 1, 2),
blok AS (SELECT DISTINCT blok FROM ro),
uk AS (
  SELECT UPPER(TRIM(kode_blok)) AS blok, UPPER(TRIM(COALESCE(petak, ''))) AS petak, COUNT(*)::float8 AS ukur_btg,
         SUM(volume_m3)::float8 AS ukur_vol
    FROM t_lhc_pengukuran WHERE UPPER(TRIM(kode_blok)) IN (SELECT blok FROM blok) GROUP BY 1, 2),
lb AS (SELECT id_kayu, UPPER(TRIM(kode_blok)) AS blok, UPPER(TRIM(COALESCE(petak, ''))) AS petak, volume_m3, status_baris
    FROM t_lhp_batang WHERE status_baris <> 'VOID' AND UPPER(TRIM(kode_blok)) IN (SELECT blok FROM blok)),
lhp AS (SELECT blok, petak, COUNT(*)::float8 AS lhp_btg, SUM(volume_m3)::float8 AS lhp_vol FROM lb GROUP BY 1, 2),
jual AS (
  SELECT lb.blok, lb.petak, SUM(p.volume_jual)::float8 AS jual_vol
    FROM t_penjualan p
    LEFT JOIN t_bucking b ON p.is_bucking AND b.id_potongan = p.id_kayu
    JOIN lb ON lb.id_kayu = CASE WHEN p.is_bucking THEN b.id_batang_induk ELSE p.id_kayu END
   GROUP BY 1, 2),
stok AS (
  SELECT blok, petak, SUM(v)::float8 AS stok_vol FROM (
    SELECT blok, petak, volume_m3 AS v FROM lb WHERE status_baris = 'AKTIF'
    UNION ALL
    SELECT lb.blok, lb.petak, b.volume_m3 FROM t_bucking b JOIN lb ON lb.id_kayu = b.id_batang_induk
     WHERE b.status = 'AKTIF') s GROUP BY 1, 2),
susut AS (
  SELECT blok, petak, SUM(s)::float8 AS susut_vol, json_agg(id_kayu ORDER BY id_kayu) FILTER (WHERE s <> 0) AS susut_ids
    FROM (SELECT lb.blok, lb.petak, lb.id_kayu,
                 lb.volume_m3 - COALESCE((SELECT SUM(b.volume_m3) FROM t_bucking b WHERE b.id_batang_induk = lb.id_kayu), 0) AS s
            FROM lb WHERE lb.status_baris = 'DIBUCKING') x GROUP BY 1, 2),
afkir AS (
  SELECT blok, petak, SUM(v)::float8 AS afkir_vol FROM (
    SELECT blok, petak, volume_m3 AS v FROM lb WHERE status_baris = 'AFKIR'
    UNION ALL
    SELECT lb.blok, lb.petak, b.volume_m3 FROM t_bucking b JOIN lb ON lb.id_kayu = b.id_batang_induk
     WHERE b.status::text = 'AFKIR') s GROUP BY 1, 2),
lhc AS (
  SELECT UPPER(TRIM(kode_blok)) AS blok, COUNT(*)::float8 AS lhc_pohon, SUM(volume_m3)::float8 AS lhc_vol
    FROM t_lhc WHERE UPPER(TRIM(kode_blok)) IN (SELECT blok FROM blok) GROUP BY 1),
kunci AS (SELECT blok, petak FROM ro UNION SELECT blok, petak FROM uk UNION SELECT blok, petak FROM lhp),
petak AS (
  SELECT k.blok, k.petak, ro.blok IS NOT NULL AS di_rencana, ro.ro_pohon, ro.ro_vol, ro.ro_luas,
         ro.bln_tebang, ro.bln_ukur, ro.bln_lhp, uk.ukur_btg, uk.ukur_vol, lhp.lhp_btg, lhp.lhp_vol,
         jual.jual_vol, stok.stok_vol, susut.susut_vol, susut.susut_ids, afkir.afkir_vol
    FROM kunci k
    LEFT JOIN ro USING (blok, petak) LEFT JOIN uk USING (blok, petak) LEFT JOIN lhp USING (blok, petak)
    LEFT JOIN jual USING (blok, petak) LEFT JOIN stok USING (blok, petak)
    LEFT JOIN susut USING (blok, petak) LEFT JOIN afkir USING (blok, petak))
SELECT json_build_object(
  'tahun_ada', (SELECT COALESCE(json_agg(t ORDER BY t DESC), '[]') FROM (SELECT DISTINCT tahun AS t FROM m_rencana_operasional) x),
  'blok', (SELECT COALESCE(json_agg(x ORDER BY x.blok), '[]') FROM (
    SELECT p.blok, SUM(ro_pohon) AS ro_pohon, SUM(ro_vol) AS ro_vol, SUM(ro_luas) AS ro_luas,
           COUNT(*) FILTER (WHERE di_rencana) AS ro_petak,
           COUNT(*) FILTER (WHERE di_rencana AND COALESCE(ukur_btg, 0) > 0) AS petak_diukur,
           MAX(lhc.lhc_pohon) AS lhc_pohon, MAX(lhc.lhc_vol) AS lhc_vol,
           SUM(ukur_btg) AS ukur_btg, SUM(ukur_vol) AS ukur_vol, SUM(lhp_btg) AS lhp_btg, SUM(lhp_vol) AS lhp_vol,
           SUM(jual_vol) AS jual_vol, SUM(stok_vol) AS stok_vol, SUM(susut_vol) AS susut_vol, SUM(afkir_vol) AS afkir_vol
      FROM petak p LEFT JOIN lhc USING (blok) GROUP BY p.blok) x),
  'petak', (SELECT COALESCE(json_agg(p ORDER BY p.blok, NOT p.di_rencana, p.petak), '[]') FROM petak p))";

async fn rencana_realisasi(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    let tahun: i32 = match a.get("tahun").map(|t| t.trim()).filter(|t| !t.is_empty()) {
        None => crate::db::hari_ini_wita().format("%Y").to_string().parse().unwrap_or(2026),
        Some(t) => t.parse().map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Tahun tidak sah"))?,
    };
    let (v,): (Value,) = sqlx::query_as(SQL).bind(tahun).persistent(false).fetch_one(&s.pool).await.map_err(db::galat_db)?;
    Ok(Json(v).into_response())
}

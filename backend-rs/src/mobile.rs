//! `/api/mobile/*` — padanan `routes/mobile.py` (aplikasi Android SIPUHH Lapangan).

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/mobile/batang-cache", get(batang_cache))
        .route("/api/mobile/beranda", get(beranda))
}

type Hasil = Result<Response, ApiError>;

/// Daftar ramping batang LHP yang masih bisa di-bucking (AKTIF/DIBUCKING) + potongan aktif,
/// untuk cache offline di HP.
async fn batang_cache(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = db::daftar(
        &s.pool,
        sqlx::query(
            "SELECT id_kayu, id_barcode, kelompok_jenis, jenis,
                    diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                    panjang_m, volume_m3, kode_blok, no_lhp, status_baris::text,
                    NULL::text AS id_induk, FALSE AS terjual
             FROM t_lhp_batang
             WHERE status_baris IN ('AKTIF', 'DIBUCKING')

             UNION ALL

             SELECT bk.id_potongan AS id_kayu, bk.id_barcode_potongan AS id_barcode,
                    lb.kelompok_jenis, lb.jenis,
                    bk.diameter_pangkal_cm, bk.diameter_ujung_cm, bk.diameter_rata_cm,
                    bk.panjang_m, bk.volume_m3, lb.kode_blok, lb.no_lhp,
                    'POTONGAN'::text AS status_baris,
                    bk.id_batang_induk AS id_induk,
                    EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = bk.id_potongan AND p.is_bucking) AS terjual
             FROM t_bucking bk
             JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE bk.status = 'AKTIF'

             ORDER BY id_kayu",
        ),
    )
    .await?;
    let n = rows.as_array().map_or(0, Vec::len);
    Ok((StatusCode::OK, Json(json!({ "count": n, "batang": rows }))).into_response())
}

/// Ringkasan layar Beranda HP: satu kueri (basis data jauh, tiap perjalanan mahal).
async fn beranda(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let r = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT
               (SELECT COUNT(*) FROM t_lhp_batang WHERE status_baris = 'AKTIF')
                 + (SELECT COUNT(*) FROM t_bucking b WHERE b.status = 'AKTIF' AND NOT EXISTS (
                      SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)) AS stok_batang,
               (SELECT COALESCE(SUM(volume_m3), 0)::float FROM t_lhp_batang WHERE status_baris = 'AKTIF')
                 + (SELECT COALESCE(SUM(b.volume_m3), 0)::float FROM t_bucking b WHERE b.status = 'AKTIF' AND NOT EXISTS (
                      SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)) AS stok_volume,
               (SELECT COUNT(*) FROM t_lhp_batang WHERE status_baris = 'DIBUCKING') AS dibucking_batang,
               (SELECT COUNT(*) FROM t_bucking WHERE tanggal_bucking = (NOW() AT TIME ZONE 'Asia/Makassar')::date) AS bucking_hari_ini,
               (SELECT COUNT(DISTINCT no_skshhk) FROM t_penjualan WHERE tanggal_skshhk = (NOW() AT TIME ZONE 'Asia/Makassar')::date) AS skshhk_hari_ini,
               (SELECT COALESCE(SUM(volume_jual), 0)::float FROM t_penjualan WHERE tanggal_skshhk = (NOW() AT TIME ZONE 'Asia/Makassar')::date) AS jual_hari_ini,
               (SELECT COALESCE(SUM(volume_jual), 0)::float FROM t_penjualan
                  WHERE tanggal_skshhk >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Makassar')::date)) AS jual_bulan_ini,
               (SELECT COUNT(DISTINCT no_skshhk) FROM t_penjualan
                  WHERE tanggal_skshhk >= DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Makassar')::date)) AS skshhk_bulan_ini,
               (SELECT COALESCE(json_agg(t ORDER BY t.tgl), '[]'::json) FROM (
                  SELECT tanggal_skshhk::text AS tgl, SUM(volume_jual)::float AS vol
                  FROM t_penjualan WHERE tanggal_skshhk >= (NOW() AT TIME ZONE 'Asia/Makassar')::date - 6 GROUP BY 1) t) AS trend7,
               (SELECT COALESCE(json_agg(k ORDER BY k.kelompok), '[]'::json) FROM (
                  SELECT COALESCE(kelompok_jenis, '-') AS kelompok, COUNT(*) AS batang, SUM(volume_m3)::float AS vol FROM (
                    SELECT kelompok_jenis, volume_m3 FROM t_lhp_batang WHERE status_baris = 'AKTIF'
                    UNION ALL
                    SELECT lb.kelompok_jenis, b.volume_m3 FROM t_bucking b JOIN t_lhp_batang lb ON lb.id_kayu = b.id_batang_induk
                     WHERE b.status = 'AKTIF' AND NOT EXISTS (
                       SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)) s
                  GROUP BY 1) k) AS stok_kelompok,
               -- SKSHHK bulan ini + 7 hari terakhir (batang grafik bisa diklik walau melewati awal bulan)
               (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
                  SELECT no_skshhk, MAX(pembeli) AS pembeli, SUM(volume_jual)::float AS vol,
                         COUNT(*) AS batang, MAX(tanggal_skshhk)::text AS tgl
                  FROM t_penjualan WHERE no_skshhk IS NOT NULL AND tanggal_skshhk >= LEAST(
                      DATE_TRUNC('month', (NOW() AT TIME ZONE 'Asia/Makassar')::date)::date,
                      (NOW() AT TIME ZONE 'Asia/Makassar')::date - 6)
                  GROUP BY no_skshhk ORDER BY MAX(tanggal_skshhk) DESC, no_skshhk DESC LIMIT 500) x) AS terbaru",
        ),
    )
    .await?;
    let baris = r.into_iter().next().map(Value::Object).unwrap_or_else(|| json!({}));
    Ok((StatusCode::OK, Json(baris)).into_response())
}

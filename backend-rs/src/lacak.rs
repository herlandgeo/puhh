//! `GET /api/lacak-kayu?q=` — riwayat satu kayu dari LHC (pohon) → Pengukuran → Buku Ukur →
//! Klaim penarikan → LHP → Bucking → Penjualan / Afkir → Produksi industri, plus PSDH/DR & scan.
//! SATU kueri (basis data jauh). `q` = ID batang, barcode (boleh berakhiran `.NN`), ID potongan,
//! atau barcode pohon LHC; pencocokan tepat (tanpa LIKE), tak peka huruf besar/kecil.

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
    Router::new().route("/api/lacak-kayu", get(lacak))
}

/// Barcode pohon (tanpa akhiran `.NN`), huruf besar.
fn dasar(kol: &str) -> String {
    format!("UPPER(regexp_replace(COALESCE({kol}, ''), '[.][0-9]+$', ''))")
}

fn sql() -> String {
    format!(
        "
WITH q AS (SELECT UPPER(TRIM($1)) AS v),
pot AS (SELECT b.id_batang_induk FROM t_bucking b, q
         WHERE UPPER(b.id_potongan) = q.v OR UPPER(b.id_barcode_potongan) = q.v),
dasar AS (
  SELECT {bc} AS bc FROM t_lhp_batang, q
   WHERE UPPER(id_kayu) = q.v OR UPPER(id_barcode) = q.v OR id_kayu IN (SELECT id_batang_induk FROM pot)
  UNION SELECT {bc} FROM t_lhc_pengukuran, q WHERE UPPER(id_kayu) = q.v OR UPPER(id_barcode) = q.v
  UNION SELECT {bc} FROM t_klaim_penarikan, q WHERE UPPER(id_kayu) = q.v OR UPPER(id_barcode) = q.v
  UNION SELECT UPPER(id_barcode) FROM t_lhc, q WHERE UPPER(id_barcode) = {qv}),
bc AS (SELECT DISTINCT bc FROM dasar WHERE bc <> ''),
batang AS (SELECT l.* FROM t_lhp_batang l, q
   WHERE UPPER(l.id_kayu) = q.v OR l.id_kayu IN (SELECT id_batang_induk FROM pot) OR {bc_l} IN (SELECT bc FROM bc)),
ukur AS (SELECT p.* FROM t_lhc_pengukuran p, q
   WHERE UPPER(p.id_kayu) = q.v OR p.id_kayu IN (SELECT id_kayu FROM batang) OR {bc_p} IN (SELECT bc FROM bc)),
ids AS (SELECT id_kayu AS k FROM batang UNION SELECT id_kayu FROM ukur),
potong AS (SELECT * FROM t_bucking WHERE id_batang_induk IN (SELECT k FROM ids)),
semua AS (SELECT k FROM ids UNION SELECT id_potongan FROM potong)
SELECT json_build_object(
 'lhc', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode, no_pohon, jenis,
           diameter_cm, tinggi_m, volume_m3, koordinat_x, koordinat_y
      FROM t_lhc WHERE UPPER(id_barcode) IN (SELECT bc FROM bc)) x),
 'pengukuran', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak, kode_tpn, jenis, panjang_m,
           diameter_rata_cm, volume_m3, kontraktor, status_lhp FROM ukur) x),
 'buku_ukur', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, id_batang, no_buku_ukur, tanggal, status FROM t_buku_ukur
     WHERE UPPER(id_batang) IN (SELECT UPPER(k) FROM ids)) x),
 'klaim', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, id_kayu, id_barcode, tanggal_klaim, periode_klaim, kontraktor, no_tagihan, volume_m3
      FROM t_klaim_penarikan WHERE id_kayu IN (SELECT k FROM ids) OR {bc} IN (SELECT bc FROM bc)) x),
 'lhp', (SELECT COALESCE(json_agg(x ORDER BY x.id_kayu), '[]') FROM (
    SELECT id_kayu, id_barcode, no_lhp, tanggal_lhp, kode_blok, petak, jenis, kelompok_jenis, sortimen,
           panjang_m, diameter_rata_cm, volume_m3, status_baris, tpk_hutan, tpk_tujuan, kontraktor FROM batang) x),
 'bucking', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, id_batang_induk, id_potongan, id_barcode_potongan, tanggal_bucking, panjang_m,
           diameter_rata_cm, volume_m3, status FROM potong) x),
 'penjualan', (SELECT COALESCE(json_agg(x ORDER BY x.tanggal_skshhk, x.id), '[]') FROM (
    SELECT id, id_kayu, is_bucking, no_skshhk, no_dkb, tanggal_skshhk, pembeli, tujuan_skshhk,
           volume_jual, po_perjanjian FROM t_penjualan WHERE id_kayu IN (SELECT k FROM semua)) x),
 'afkir', (SELECT COALESCE(json_agg(x ORDER BY x.tanggal, x.id), '[]') FROM (
    SELECT a.id, a.id_kayu, a.volume_m3, d.jenis_dokumen, d.no_dokumen, d.tanggal, d.alasan
      FROM t_afkir_kb_batang a JOIN t_afkir_kb d ON d.id = a.afkir_id
     WHERE a.id_kayu IN (SELECT k FROM semua)) x),
 'produksi', (SELECT COALESCE(json_agg(x ORDER BY x.tanggal, x.id), '[]') FROM (
    SELECT b.id, b.id_kayu, b.volume_m3, b.industri_nama, p.tanggal, p.jenis_produksi
      FROM t_produksi_bahan b JOIN t_produksi p ON p.id = b.produksi_id
     WHERE b.id_kayu IN (SELECT k FROM semua)) x),
 'psdh', (SELECT COALESCE(json_agg(x ORDER BY x.id), '[]') FROM (
    SELECT id, id_barcode_ref, nomor_elhp, ntpn_psdh, tanggal_psdh, ntpn_dr, tanggal_dr
      FROM t_dr_psdh WHERE id_barcode_ref IN (SELECT id_barcode FROM batang)) x),
 'scan', (SELECT COALESCE(json_agg(x ORDER BY x.scan_at, x.id), '[]') FROM (
    SELECT id, id_kayu, aksi, kode_tpk, no_skshhk, petugas, scan_at FROM t_scan_log
     WHERE UPPER(id_kayu) IN (SELECT UPPER(k) FROM semua)) x))",
        bc = dasar("id_barcode"),
        qv = dasar("q.v"),
        bc_l = dasar("l.id_barcode"),
        bc_p = dasar("p.id_barcode"),
    )
}

async fn lacak(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    let q = a.get("q").map(|x| x.trim()).unwrap_or("");
    if q.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Isi ID batang atau barcode"));
    }
    if q.len() > 100 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "ID terlalu panjang"));
    }
    crate::skema_tambahan::pastikan(&s.pool).await;
    let (v,): (Value,) = sqlx::query_as(&sql()).bind(q).persistent(false).fetch_one(&s.pool).await.map_err(db::galat_db)?;
    Ok(Json(v).into_response())
}

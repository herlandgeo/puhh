//! Layanan plugin `kayu` (baca saja): cari batang/pohon menurut ID batang atau barcode di
//! Pengukuran (`t_lhc_pengukuran`) dan LHC (`t_lhc`), mis. untuk mengisi label barcode.
//! Barcode dicocokkan juga tanpa akhiran potongan `.NN` (barcode pohon → semua batangnya).
use crate::auth::AppState;
use crate::db;
use crate::guard::ApiError;
use axum::http::StatusCode;
use serde_json::{json, Value};

const MAKS_ID: usize = 500;

/// Satu perjalanan ke basis data: satu pindaian per tabel; `IN (SELECT …)` = subplan ber-hash (500 ID tetap cepat).
const SQL: &str = r"
WITH q AS (SELECT DISTINCT UPPER(TRIM(x)) AS v FROM jsonb_array_elements_text($1::jsonb) x WHERE TRIM(x) <> '')
SELECT 'pengukuran' AS sumber, p.id_kayu, p.id_barcode, p.kode_blok, p.petak, p.no_pohon, p.jenis, p.kelompok_jenis,
       p.diameter_rata_cm::float8 AS diameter, p.panjang_m::float8 AS panjang, p.volume_m3::float8 AS volume,
       TO_CHAR(p.tanggal_pengukuran, 'DD/MM/YYYY') AS tanggal
  FROM t_lhc_pengukuran p
 WHERE UPPER(p.id_kayu) IN (SELECT v FROM q) OR UPPER(p.id_barcode) IN (SELECT v FROM q)
    OR regexp_replace(UPPER(p.id_barcode), '\.\d+$', '') IN (SELECT v FROM q)
UNION ALL
SELECT 'lhc', NULL, l.id_barcode, l.kode_blok, l.id_petak, l.no_pohon, l.jenis, l.kelompok_jenis,
       l.diameter_cm::float8, NULL, l.volume_m3::float8, TO_CHAR(l.tanggal_lhc, 'DD/MM/YYYY')
  FROM t_lhc l
 WHERE UPPER(l.id_barcode) IN (SELECT v FROM q)
 ORDER BY 3, 1 DESC
 LIMIT 5000";

fn daftar_id(arg: &Value) -> Result<Vec<String>, ApiError> {
    let ids: Vec<String> = match arg.get("ids") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect(),
        _ => Vec::new(),
    };
    if ids.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Isi minimal satu ID batang atau barcode"));
    }
    if ids.len() > MAKS_ID {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maks. {MAKS_ID} ID sekali cari")));
    }
    Ok(ids)
}

pub async fn panggil(s: &AppState, metode: &str, arg: &Value) -> Result<Value, ApiError> {
    match metode {
        "kayu.cari" => {
            let ids = daftar_id(arg)?;
            let baris = db::semua(&s.pool, sqlx::query(SQL).bind(json!(ids).to_string())).await?;
            Ok(json!(baris))
        }
        _ => Err(ApiError::new(StatusCode::NOT_FOUND, &format!("Metode '{metode}' tidak dikenal"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kayu_daftar_id_dibersihkan_dan_dibatasi() {
        assert_eq!(daftar_id(&json!({ "ids": [" A1 ", "", 5, "B2"] })).unwrap(), vec!["A1", "B2"]);
        assert!(daftar_id(&json!({})).is_err());
        assert!(daftar_id(&json!({ "ids": vec!["X"; MAKS_ID + 1] })).is_err());
    }
}

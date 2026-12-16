//! Layanan plugin `kayu` (baca saja): cari batang/pohon menurut ID batang atau barcode di
//! Pengukuran (`t_lhc_pengukuran`) dan LHC (`t_lhc`), mis. untuk mengisi label barcode.
//! Barcode dicocokkan juga tanpa akhiran potongan `.NN` (barcode pohon → semua batangnya).
//! Offline: `kayu.sinkron` menyalin kolom yang sama ke SQLite perangkat (`host.sqlite`, tabel `kayu`);
//! `kayu.cari` memakai salinan itu bila PostgreSQL tak terjangkau. `kayu.qr` tak butuh basis data.
use crate::auth::AppState;
use crate::db;
use crate::guard::ApiError;
use axum::http::StatusCode;
use crate::plugin_host::{galat_sqlite, lokal, meta};
use rusqlite::params;
use serde_json::{json, Value};

const MAKS_ID: usize = 500;
const MAKS_QR: usize = 80;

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
            if crate::plugin_host::online(s).await.is_err() {
                return cari_lokal(&ids);
            }
            match db::semua(&s.pool, sqlx::query(SQL).bind(json!(ids).to_string())).await {
                Ok(baris) => Ok(json!(baris)),
                Err(_) => {
                    crate::plugin_host::tandai_offline();
                    cari_lokal(&ids)
                }
            }
        }
        "kayu.sinkron" => sinkron(s).await,
        "kayu.status" => {
            let c = lokal()?;
            skema(&c)?;
            let n: i64 = c.query_row("SELECT COUNT(*) FROM kayu", [], |r| r.get(0)).map_err(galat_sqlite)?;
            Ok(json!({ "jumlah": n, "waktu": meta(&c, "kayu_sinkron"), "offline": crate::plugin_host::sedang_offline() }))
        }
        // Gambar QR untuk pratinjau label (kode QR asli dicetak printer dari ZPL).
        "kayu.qr" => {
            use base64::Engine;
            let teks = daftar_id(arg)?;
            if teks.len() > MAKS_QR {
                return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maks. {MAKS_QR} QR sekali minta")));
            }
            let png = |t: &str| crate::qr::qr_png(t).map(|b| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b)));
            Ok(json!(teks.iter().map(|t| png(t)).collect::<Vec<_>>()))
        }
        _ => Err(ApiError::new(StatusCode::NOT_FOUND, &format!("Metode '{metode}' tidak dikenal"))),
    }
}

const KOL: &str = "sumber, id_kayu, id_barcode, kode_blok, petak, no_pohon, jenis, kelompok_jenis, diameter, panjang, volume, tanggal";

/// Skema salinan (dibuat saat pertama dipakai); `uk/ub/ud` = ID batang, barcode, barcode pohon (huruf besar).
fn skema(c: &rusqlite::Connection) -> Result<(), ApiError> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS kayu (sumber TEXT, id_kayu TEXT, id_barcode TEXT, kode_blok TEXT, petak TEXT, no_pohon TEXT,
            jenis TEXT, kelompok_jenis TEXT, diameter REAL, panjang REAL, volume REAL, tanggal TEXT, uk TEXT, ub TEXT, ud TEXT);
         CREATE INDEX IF NOT EXISTS kayu_uk ON kayu(uk); CREATE INDEX IF NOT EXISTS kayu_ub ON kayu(ub);
         CREATE INDEX IF NOT EXISTS kayu_ud ON kayu(ud);",
    )
    .map_err(galat_sqlite)
}

/// Barcode pohon: huruf besar, akhiran potongan `.NN` dibuang.
fn dasar(b: &str) -> String {
    let b = b.trim().to_uppercase();
    match b.rsplit_once('.') {
        Some((d, n)) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => d.to_string(),
        _ => b,
    }
}

fn cari_lokal(ids: &[String]) -> Result<Value, ApiError> {
    let c = lokal()?;
    skema(&c)?;
    let n: i64 = c.query_row("SELECT COUNT(*) FROM kayu", [], |r| r.get(0)).map_err(galat_sqlite)?;
    if n == 0 {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Offline dan belum ada salinan data di laptop ini. Saat online, tekan Sinkron untuk offline.",
        ));
    }
    let mut st = c
        .prepare(&format!(
            "SELECT {KOL} FROM kayu WHERE (sumber='pengukuran' AND (uk=?1 OR ub=?1 OR ud=?1)) OR (sumber='lhc' AND ub=?1)"
        ))
        .map_err(galat_sqlite)?;
    let mut hasil = Vec::new();
    for id in ids {
        let rows = st
            .query_map(params![id.trim().to_uppercase()], |r| {
                Ok(json!({ "sumber": r.get::<_, String>(0)?, "id_kayu": r.get::<_, Option<String>>(1)?,
                    "id_barcode": r.get::<_, Option<String>>(2)?, "kode_blok": r.get::<_, Option<String>>(3)?,
                    "petak": r.get::<_, Option<String>>(4)?, "no_pohon": r.get::<_, Option<String>>(5)?,
                    "jenis": r.get::<_, Option<String>>(6)?, "kelompok_jenis": r.get::<_, Option<String>>(7)?,
                    "diameter": r.get::<_, Option<f64>>(8)?, "panjang": r.get::<_, Option<f64>>(9)?,
                    "volume": r.get::<_, Option<f64>>(10)?, "tanggal": r.get::<_, Option<String>>(11)? }))
            })
            .map_err(galat_sqlite)?;
        for r in rows {
            hasil.push(r.map_err(galat_sqlite)?);
        }
    }
    Ok(json!(hasil))
}

type Baris = (
    String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>,
    Option<String>, Option<f64>, Option<f64>, Option<f64>, Option<String>,
);

/// Salin seluruh Pengukuran + LHC (kolom label saja) ke SQLite perangkat, mengganti salinan lama.
async fn sinkron(s: &AppState) -> Result<Value, ApiError> {
    crate::plugin_host::online(s).await?;
    let rows: Vec<Baris> = sqlx::query_as(
        "SELECT 'pengukuran', id_kayu, id_barcode, kode_blok, petak, no_pohon, jenis, kelompok_jenis, diameter_rata_cm::float8,
                panjang_m::float8, volume_m3::float8, TO_CHAR(tanggal_pengukuran, 'DD/MM/YYYY') FROM t_lhc_pengukuran
         UNION ALL
         SELECT 'lhc', NULL, id_barcode, kode_blok, id_petak, no_pohon, jenis, kelompok_jenis, diameter_cm::float8,
                NULL, volume_m3::float8, TO_CHAR(tanggal_lhc, 'DD/MM/YYYY') FROM t_lhc WHERE id_barcode IS NOT NULL",
    )
    .persistent(false)
    .fetch_all(&s.pool)
    .await
    .map_err(db::galat_db)?;
    let mut c = lokal()?;
    skema(&c)?;
    let tx = c.transaction().map_err(galat_sqlite)?;
    tx.execute("DELETE FROM kayu", []).map_err(galat_sqlite)?;
    {
        let mut st = tx
            .prepare(&format!("INSERT INTO kayu ({KOL}, uk, ub, ud) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)"))
            .map_err(galat_sqlite)?;
        for r in &rows {
            st.execute(params![
                r.0, r.1, r.2, r.3, r.4, r.5, r.6, r.7, r.8, r.9, r.10, r.11,
                r.1.as_deref().map(|k| k.trim().to_uppercase()),
                r.2.as_deref().map(|b| b.trim().to_uppercase()),
                r.2.as_deref().map(dasar)
            ])
            .map_err(galat_sqlite)?;
        }
    }
    let waktu = crate::db::sekarang_wita().format("%d/%m/%Y %H:%M").to_string();
    tx.execute("INSERT OR REPLACE INTO meta VALUES ('kayu_sinkron', ?1)", params![waktu]).map_err(galat_sqlite)?;
    tx.commit().map_err(galat_sqlite)?;
    Ok(json!({ "jumlah": rows.len(), "waktu": waktu }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kayu_daftar_id_dibersihkan_dan_dibatasi() {
        assert_eq!(daftar_id(&json!({ "ids": [" A1 ", "", 5, "B2"] })).unwrap(), vec!["A1", "B2"]);
        assert!(daftar_id(&json!({})).is_err());
        assert!(daftar_id(&json!({ "ids": vec!["X"; MAKS_ID + 1] })).is_err());
        assert_eq!(dasar(" 1907a.02 "), "1907A");
        assert_eq!(dasar("1907A"), "1907A");
    }
}

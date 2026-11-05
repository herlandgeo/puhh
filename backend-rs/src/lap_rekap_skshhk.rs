//! `GET /api/laporan/rekap-skshhk/{no}/download` — padanan `download_rekap_skshhk` di
//! `routes/laporan.py` + `render_rekap_skshhk` (`services/template_renderer.py`).
//! Bila templat `templates/rekap/Rekap_SKSHHK.docx` ada, templat diisi mesin docxtpl
//! (`docxtpl.rs`); selain itu dokumen dibangun dari kode (`docx_tulis::rekap_skshhk`).

use crate::auth::AppState;
use crate::docxtpl::{ambil_atau, atau, benar_py, angka_py, vol_py};
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::py::str_py;
use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde_json::{json, Map, Value};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/rekap-skshhk/{no}/download", get(unduh))
}

/// `_DEFAULT_CONTENT_REKAP_SKSHHK`.
const KONTEN: [(&str, &str); 11] = [
    ("judul", "REKAP PENJUALAN KAYU BULAT"),
    ("sub_judul", "Berdasarkan SKSHHK:"),
    ("col_no", "No."),
    ("col_barcode", "No. Barcode"),
    ("col_jenis", "Jenis"),
    ("col_panjang", "Panjang (m)"),
    ("col_dp", "Dp (cm)"),
    ("col_du", "Du (cm)"),
    ("col_dr", "Dr (cm)"),
    ("col_vol", "Volume (m³)"),
    ("col_ket", "Keterangan"),
];

/// `_tgl_text`: "2026-04-10" → "10 April 2026"; gagal → teks aslinya ("-" bila kosong).
fn tgl_text(t: &str) -> String {
    match chrono::NaiveDate::parse_from_str(t.get(..10).unwrap_or(t), "%Y-%m-%d") {
        Ok(_) => crate::docx_tulis::tgl_indo(t),
        Err(_) => if t.is_empty() { "-".into() } else { t.to_string() },
    }
}

/// Konteks `render_rekap_skshhk`.
async fn konteks(s: &AppState, no: &str, rows: &[Map<String, Value>], tanggal: &str, no_dkb: Value) -> Value {
    let batang: Vec<Value> = rows
        .iter()
        .enumerate()
        .map(|(i, b)| {
            let id = if benar_py(b.get("id_barcode")) { b["id_barcode"].clone() } else { ambil_atau(b, "id_kayu", "-") };
            json!({
                "no": i + 1,
                "id_barcode": id,
                "jenis": ambil_atau(b, "jenis", "-"),
                "panjang_m": angka_py(b.get("panjang_m")),
                "dp": angka_py(atau(b.get("diameter_pangkal_cm"), b.get("diameter_rata_cm"))),
                "du": angka_py(atau(b.get("diameter_ujung_cm"), b.get("diameter_rata_cm"))),
                "dr": angka_py(b.get("diameter_rata_cm")),
                "volume": vol_py(b.get("volume_m3"), 2),
            })
        })
        .collect();
    let total: f64 = rows.iter().map(|b| crate::docxtpl::float_py(b.get("volume_m3")).filter(|_| benar_py(b.get("volume_m3"))).unwrap_or(0.0)).sum();
    let mut ctx = Map::new();
    ctx.insert("no_skshhk".into(), json!(no));
    ctx.insert("pembeli".into(), rows[0].get("pembeli").cloned().unwrap_or(Value::Null));
    ctx.insert("tanggal".into(), json!(tgl_text(tanggal)));
    ctx.insert("no_dkb".into(), no_dkb);
    ctx.insert("total_batang".into(), json!(batang.len()));
    ctx.insert("total_volume".into(), json!(vol_py(Some(&json!(total)), 2)));
    ctx.insert("batang".into(), Value::Array(batang));
    for (k, v) in crate::bap::muat_isi(s, "content_rekap_skshhk", &KONTEN).await {
        ctx.insert(k, json!(v));
    }
    Value::Object(ctx)
}

/// Konteks templat Rekap SKSHHK untuk satu SKSHHK (pratinjau uji templat); None = tak ada.
pub async fn konteks_unduh(s: &AppState, no: &str) -> Result<Option<Value>, ApiError> {
    let rows = crate::email::batang_skshhk(s, no).await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let tanggal = match rows[0].get("tanggal_skshhk") {
        Some(Value::String(t)) => t.clone(),
        Some(v) => str_py(v),
        None => "None".into(),
    };
    let dkb = rows[0].get("no_dkb").cloned().unwrap_or(Value::Null);
    Ok(Some(konteks(s, no, &rows, &tanggal, dkb).await))
}

/// Nama variabel konteks Rekap SKSHHK.
pub fn kunci_konteks() -> std::collections::BTreeSet<String> {
    let mut k: std::collections::BTreeSet<String> =
        ["no_skshhk", "pembeli", "tanggal", "no_dkb", "total_batang", "total_volume", "batang"].iter().map(|x| x.to_string()).collect();
    k.extend(KONTEN.iter().map(|(a, _)| a.to_string()));
    k
}

/// Dokumen Rekap SKSHHK (`render_rekap_skshhk`): templat terunggah bila ada, selain itu dari kode.
/// `no_dkb` = nilai konteks templat (download: apa adanya; email: `or ""`), `dkb_teks` = untuk dokumen kode.
pub async fn buat(s: &AppState, no: &str, rows: &[Map<String, Value>], no_dkb: Value, dkb_teks: &str) -> Result<Vec<u8>, ApiError> {
    let teks = |k: &str| match rows[0].get(k) {
        Some(Value::String(t)) => t.clone(),
        Some(v) => str_py(v),
        None => "None".into(),
    };
    let templat = crate::tmpl::dir_templat().join("rekap/Rekap_SKSHHK.docx");
    if templat.exists() {
        let bytes = std::fs::read(&templat).map_err(|_| crate::py::galat_500())?;
        let ctx = konteks(s, no, rows, &teks("tanggal_skshhk"), no_dkb).await;
        return crate::docxtpl::render(&bytes, &ctx).map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal mengisi templat Rekap SKSHHK: {e}")));
    }
    crate::docx_tulis::rekap_skshhk(no, &teks("pembeli"), &teks("tanggal_skshhk"), dkb_teks, rows)
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Path(no): Path<String>) -> Result<Response, ApiError> {
    let rows = crate::email::batang_skshhk(&s, &no).await?;
    if rows.is_empty() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan"));
    }
    // str(None) di Flask untuk no_dkb/tanggal kosong
    let teks = |k: &str| match rows[0].get(k) {
        Some(Value::String(t)) => t.clone(),
        Some(v) => str_py(v),
        None => "None".into(),
    };
    let isi = buat(&s, &no, &rows, rows[0].get("no_dkb").cloned().unwrap_or(Value::Null), &teks("no_dkb")).await?;
    let nama = format!("Rekap_{}.docx", no.replace('/', "_"));
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&nama)),
        ],
        isi,
    )
        .into_response())
}

//! `/api/template/files/{nama}/generate`, `/read-html`, `/upload-html` — padanan
//! `generate_template`, `read_html`, `upload_html` (`routes/template.py`).
//!
//! - **generate**: templat bawaan disematkan ke biner (`assets/templat_bawaan/`, dibangkitkan dari
//!   generator Python oleh `tests/gen_templat_bawaan.py`) — hasilnya byte demi byte sama dengan
//!   `services/template_generator.py`.
//! - **read-html**: .docx → HTML untuk editor TipTap (`docx_html::ke_html`, padanan mammoth).
//! - **upload-html**: HTML editor → .docx (`docx_html::dari_html`). Bukan tiruan htmldocx: htmldocx
//!   mengukur tabel dari baris pertama saja dan gagal `IndexError` pada sel colspan/rowspan (templat
//!   BAP selalu gagal disimpan), serta membuang kop/pengaturan halaman. Di sini isi badan dokumen
//!   diganti, sedangkan gaya, header/footer, dan pengaturan halaman templat lama dipertahankan.

use crate::auth::AppState;
use crate::docx_html;
use crate::guard::{ApiError, AuthUser};
use crate::py::{benar, Badan};
use crate::template::{bulat1, cari_berkas, jalur, nama_berkas};
use axum::{
    extract::{DefaultBodyLimit, Path},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};

type Hasil = Result<Response, ApiError>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/template/files/{nama}/generate", post(bangkitkan))
        .route("/api/template/files/{nama}/read-html", get(baca_html))
        .route("/api/template/files/{nama}/upload-html", post(simpan_html).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

fn galat(st: StatusCode, msg: &str) -> Hasil {
    Ok((st, Json(json!({ "error": msg }))).into_response())
}

/// Templat bawaan per `generator` (`MANAGED_FILES[...]["generator"]`).
fn templat_bawaan(generator: &str) -> Option<&'static [u8]> {
    Some(match generator {
        "bap_bastk" => include_bytes!("../assets/templat_bawaan/bap_bastk.docx"),
        "bap_bapb" => include_bytes!("../assets/templat_bawaan/bap_bapb.docx"),
        "rekap_skshhk" => include_bytes!("../assets/templat_bawaan/rekap_skshhk.docx"),
        "rekap_penjualan" => include_bytes!("../assets/templat_bawaan/rekap_penjualan.xlsx"),
        "lampiran_bapb" => include_bytes!("../assets/templat_bawaan/lampiran_bapb.xlsx"),
        _ => return None,
    })
}

/// Tulis berkas templat lalu jawab `{ok, key, nama, ukuran_kb, pesan}`.
fn tulis(key: &str, target: &std::path::Path, isi: &[u8], pesan: String) -> Hasil {
    if let Some(induk) = target.parent() {
        std::fs::create_dir_all(induk).map_err(|_| crate::py::galat_500())?;
    }
    std::fs::write(target, isi).map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal menyimpan templat: {e}")))?;
    let ukuran = std::fs::metadata(target).map(|m| m.len()).unwrap_or(isi.len() as u64);
    Ok(Json(json!({
        "ok": true,
        "key": key,
        "nama": nama_berkas(key),
        "ukuran_kb": bulat1(ukuran as f64 / 1024.0),
        "pesan": pesan,
    }))
    .into_response())
}

async fn bangkitkan(u: AuthUser, Path(nama): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else {
        return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal");
    };
    if b.mode != "hybrid" {
        return galat(StatusCode::BAD_REQUEST, &format!("Berkas '{}' tidak bisa dibuat otomatis (mode: {})", b.key, b.mode));
    }
    let Some(gen) = b.generator else {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada generator untuk berkas ini");
    };
    let target = jalur(b);
    if target.exists() && !benar(d.get("overwrite")) {
        return Ok((
            StatusCode::CONFLICT,
            Json(json!({ "error": "Berkas template sudah ada. Kirim {\"overwrite\": true} untuk menimpa.", "ada": true })),
        )
            .into_response());
    }
    let Some(isi) = templat_bawaan(gen) else {
        return galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Generator '{gen}' tidak ditemukan"));
    };
    crate::template_bantu::simpan_riwayat(b.key, u.0.username.as_deref().unwrap_or(""));
    let nama_f = nama_berkas(b.key);
    tulis(b.key, &target, isi, format!("Template dasar '{nama_f}' berhasil di-generate. Silakan download, edit, lalu upload kembali."))
}

async fn baca_html(_u: AuthUser, Path(nama): Path<String>) -> Hasil {
    let Some(b) = cari_berkas(&nama) else {
        return galat(StatusCode::NOT_FOUND, "Kunci berkas tidak dikenal");
    };
    if b.tipe != "docx" {
        return galat(StatusCode::BAD_REQUEST, "Endpoint ini hanya untuk template .docx");
    }
    let target = jalur(b);
    if !target.exists() {
        return Ok(Json(json!({ "ada": false, "html": "" })).into_response());
    }
    let isi = std::fs::read(&target).map_err(|_| crate::py::galat_500())?;
    match docx_html::ke_html(&isi) {
        Ok(html) => Ok(Json(json!({ "ada": true, "html": html })).into_response()),
        Err(e) => galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membaca template: {e}")),
    }
}

async fn simpan_html(u: AuthUser, Path(nama): Path<String>, req: axum::extract::Request) -> Hasil {
    u.butuh_role("superadmin")?;
    // badan (sampai 50 MB) baru diurai setelah role lolos
    let Badan(d) = <Badan as axum::extract::FromRequest<()>>::from_request(req, &()).await?;
    let Some(b) = cari_berkas(&nama) else {
        return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal");
    };
    if b.tipe != "docx" {
        return galat(StatusCode::BAD_REQUEST, "Endpoint ini hanya untuk template .docx");
    }
    if b.mode != "hybrid" {
        return galat(StatusCode::BAD_REQUEST, "Mode berkas ini tidak mendukung editor HTML");
    }
    let html = match d.get("html") {
        Some(Value::String(s)) => s.trim().to_string(),
        _ => String::new(),
    };
    if html.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Konten HTML tidak boleh kosong");
    }
    let target = jalur(b);
    // templat lama (bila ada & terbaca) jadi dasar: gaya, header/footer, pengaturan halaman tetap
    let dasar = std::fs::read(&target).ok();
    let isi = match docx_html::dari_html(&html, dasar.as_deref()) {
        Ok(v) => v,
        Err(e) => return galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal konversi HTML ke DOCX: {e}")),
    };
    crate::template_bantu::simpan_riwayat(b.key, u.0.username.as_deref().unwrap_or(""));
    let nama_f = nama_berkas(b.key);
    tulis(b.key, &target, &isi, format!("Template '{nama_f}' berhasil disimpan dari editor"))
}

//! Penyaji frontend (React SPA) tanpa Flask — padanan `serve_react` di `app.py`.
//!
//! Dipakai sebagai fallback router bila `FLASK_URL` tidak diset (aplikasi desktop & container
//! tanpa Flask): berkas yang ada di `dir_dist()` dikirim apa adanya, jalur lain → `index.html`
//! (React Router). Jalur `/api/...` yang tidak dikenal → 404 JSON (Flask mengirim index.html).

use axum::{
    body::Body,
    extract::Request,
    http::{header, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use std::path::{Component, Path};

fn jenis(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("webmanifest") => "application/manifest+json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("txt") => "text/plain; charset=utf-8",
        Some("map") => "application/json",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn kirim(p: &Path, kepala: bool) -> Option<Response> {
    let isi = std::fs::read(p).ok()?;
    // aset ber-hash Vite boleh disimpan lama; sisanya (index.html, sw.js, manifest) selalu dicek ulang
    let simpan = if p.components().any(|c| c.as_os_str() == "assets") { "public, max-age=31536000, immutable" } else { "no-cache" };
    let badan = if kepala { Body::empty() } else { Body::from(isi) };
    Some(([(header::CONTENT_TYPE, jenis(p)), (header::CACHE_CONTROL, simpan)], badan).into_response())
}

pub async fn layani(req: Request) -> Response {
    let jalur = req.uri().path().to_string();
    if jalur == "/api" || jalur.starts_with("/api/") {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "Endpoint tidak ditemukan" }))).into_response();
    }
    let kepala = req.method() == Method::HEAD;
    if req.method() != Method::GET && !kepala {
        return (StatusCode::METHOD_NOT_ALLOWED, Json(json!({ "error": "Metode tidak diizinkan" }))).into_response();
    }
    let dist = crate::lokasi::dir_dist();
    let rel = jalur.trim_start_matches('/');
    let rel = percent_decode(rel);
    let aman = Path::new(&rel).components().all(|c| matches!(c, Component::Normal(_)));
    if aman && !rel.is_empty() {
        let p = dist.join(&rel);
        if p.is_file() {
            if let Some(r) = kirim(&p, kepala) {
                return r;
            }
        }
    }
    match kirim(&dist.join("index.html"), kepala) {
        Some(mut r) => {
            if noindex_untuk(&jalur) {
                r.headers_mut().insert("x-robots-tag", HeaderValue::from_static("noindex, nofollow"));
            }
            r
        }
        None => Json(json!({ "status": "SIPUHH v2 Backend", "frontend": "belum di-build" })).into_response(),
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Halaman login tidak masuk indeks mesin pencari. `robots.txt` mengizinkan crawl ke `/login`
/// supaya header ini terbaca (crawl yang diblokir tidak pernah melihat `noindex`).
pub fn noindex_untuk(jalur: &str) -> bool {
    jalur.trim_end_matches('/') == "/login"
}

#[cfg(test)]
mod tests {
    use super::noindex_untuk;

    #[test]
    fn hanya_login_yang_noindex() {
        assert!(noindex_untuk("/login"));
        assert!(noindex_untuk("/login/"));
        assert!(!noindex_untuk("/"));
        assert!(!noindex_untuk("/dashboard"));
    }
}

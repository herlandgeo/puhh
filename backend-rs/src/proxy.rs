//! Proxy cadangan: rute yang belum diporting diteruskan apa adanya ke Flask.
//!
//! Rust menjadi pintu depan (Vite/nginx menunjuk ke sini). Permintaan yang tidak
//! cocok dengan rute Rust — atau cocok jalurnya tapi metodenya belum diporting —
//! dikirim ke `FLASK_URL` dengan header, cookie, dan badan utuh; jawabannya
//! (termasuk beberapa `Set-Cookie` dan unduhan besar) dialirkan balik tanpa diubah.

use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, HeaderName, StatusCode},
    response::{IntoResponse, Response},
};
use std::{net::SocketAddr, sync::Arc};

#[derive(Clone)]
pub struct Proxy {
    pub klien: reqwest::Client,
    pub flask_url: String,
}

impl Proxy {
    pub fn baru(flask_url: String) -> Self {
        let klien = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .expect("klien HTTP");
        Self { klien, flask_url: flask_url.trim_end_matches('/').to_string() }
    }
}

/// `MAX_CONTENT_LENGTH` Flask = 50 MB.
const BATAS_BADAN: usize = 50 * 1024 * 1024;

fn hop_by_hop(n: &HeaderName) -> bool {
    matches!(
        n.as_str(),
        "connection" | "keep-alive" | "proxy-authenticate" | "proxy-authorization" | "te"
            | "trailer" | "transfer-encoding" | "upgrade" | "host" | "content-length"
    )
}

fn salin_header(dari: &HeaderMap, ke: &mut HeaderMap) {
    for (n, v) in dari.iter() {
        if !hop_by_hop(n) {
            ke.append(n.clone(), v.clone());
        }
    }
}

pub async fn teruskan(
    State(px): State<Arc<Proxy>>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let (parts, body) = req.into_parts();
    let jalur = parts.uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    let url = format!("{}{}", px.flask_url, jalur);

    let badan = match to_bytes(body, BATAS_BADAN).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, "Berkas terlalu besar").into_response(),
    };

    let mut h = HeaderMap::new();
    salin_header(&parts.headers, &mut h);
    // Flask membaca IP klien dari X-Forwarded-For (audit_helper.get_client_ip).
    if !h.contains_key("x-forwarded-for") {
        if let Ok(v) = alamat.ip().to_string().parse() {
            h.insert("x-forwarded-for", v);
        }
    }
    if let Some(host) = parts.headers.get(header::HOST) {
        h.insert("x-forwarded-host", host.clone());
    }

    let jawab = match px
        .klien
        .request(parts.method.clone(), &url)
        .headers(h)
        .body(badan)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("proxy ke Flask gagal ({url}): {e}");
            return (
                StatusCode::BAD_GATEWAY,
                axum::Json(serde_json::json!({ "error": "Backend Flask tidak dapat dihubungi" })),
            )
                .into_response();
        }
    };

    let mut res = Response::builder()
        .status(jawab.status())
        .extension(crate::aktivitas::Diteruskan); // Flask sudah mencatat aktivitasnya sendiri
    if let Some(hm) = res.headers_mut() {
        salin_header(jawab.headers(), hm);
    }
    res.body(Body::from_stream(jawab.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

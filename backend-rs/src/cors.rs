//! CORS untuk `/api/*` — padanan `CORS(app, resources={r"/api/*": …}, supports_credentials=True)`
//! di `app.py`. Origin yang diizinkan = `CORS_ORIGINS` (dipisah koma; bawaan
//! `http://localhost:3000`) + origin WebView Tauri (app HP/desktop) yang selalu diizinkan.
//! Dibutuhkan app HP yang memanggil backend publik (HF Space) dari origin lain.

use axum::{
    body::Body,
    extract::Request,
    http::{header, HeaderValue, Method, Response, StatusCode},
    middleware::Next,
};
use std::sync::OnceLock;

const TAURI: [&str; 3] = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];
const METODE: &str = "DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT";

fn diizinkan() -> &'static Vec<String> {
    static V: OnceLock<Vec<String>> = OnceLock::new();
    V.get_or_init(|| {
        let mut v: Vec<String> = std::env::var("CORS_ORIGINS")
            .unwrap_or_else(|_| "http://localhost:3000".into())
            .split(',')
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .collect();
        v.extend(TAURI.iter().map(|s| s.to_string()));
        v
    })
}

fn tambah(res: &mut Response<Body>, origin: &HeaderValue) {
    let h = res.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    h.insert(header::ACCESS_CONTROL_ALLOW_CREDENTIALS, HeaderValue::from_static("true"));
    h.append(header::VARY, HeaderValue::from_static("Origin"));
}

pub async fn lapisan(req: Request, next: Next) -> Response<Body> {
    let api = req.uri().path().starts_with("/api/");
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .filter(|o| o.to_str().is_ok_and(|s| diizinkan().iter().any(|d| d == s)))
        .cloned();
    if !api {
        return next.run(req).await;
    }
    // preflight: dijawab di sini, sebelum penjaga auth
    if req.method() == Method::OPTIONS && req.headers().contains_key(header::ACCESS_CONTROL_REQUEST_METHOD) {
        let mut res = Response::builder().status(StatusCode::OK).body(Body::empty()).unwrap();
        if let Some(o) = &origin {
            tambah(&mut res, o);
            if let Some(minta) = req.headers().get(header::ACCESS_CONTROL_REQUEST_HEADERS) {
                res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_HEADERS, minta.clone());
            }
            res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static(METODE));
        }
        return res;
    }
    let mut res = next.run(req).await;
    if let Some(o) = &origin {
        tambah(&mut res, o);
    }
    res
}

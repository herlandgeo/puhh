//! Padanan `@jwt_required()` / `@jwt_required(refresh=True)` + `role_required`,
//! `edit_required`, `industri_required`, dan guard global `_guard_industri`.
//!
//! Urutan sama dengan Flask (`JWT_TOKEN_LOCATION = ["headers", "cookies"]`):
//! header `Authorization: Bearer` dulu, baru cookie. Token dari cookie pada
//! method tulis wajib lolos double-submit CSRF (`X-CSRF-TOKEN` == klaim `csrf`).

use crate::config::Config;
use crate::jwt::{decode_token, Claims, JwtError, TokenKind};
use axum::{
    extract::{FromRef, FromRequestParts, Request, State},
    middleware::Next,
    http::{header, request::Parts, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use axum_extra::extract::CookieJar;
use serde_json::json;
use std::sync::Arc;

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub body: serde_json::Value,
}

impl ApiError {
    pub fn new(status: StatusCode, msg: &str) -> Self {
        Self { status, body: json!({ "error": msg }) }
    }
    fn with_detail(status: StatusCode, msg: &str, detail: &str) -> Self {
        Self { status, body: json!({ "error": msg, "detail": detail }) }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let putus = self.body.get("db_putus").and_then(|v| v.as_bool()).unwrap_or(false);
        let mut r = (self.status, Json(self.body)).into_response();
        if putus {
            r.headers_mut().insert(crate::db::HEADER_PUTUS, axum::http::HeaderValue::from_static("1"));
        }
        r
    }
}

/// Teks pesan identik dengan handler di `app.py`.
fn dari_jwt(e: JwtError) -> ApiError {
    match e {
        JwtError::Expired => ApiError::new(
            StatusCode::UNAUTHORIZED,
            "Token kedaluwarsa, silakan login ulang",
        ),
        JwtError::WrongType => ApiError::with_detail(
            StatusCode::UNAUTHORIZED,
            "Token tidak valid",
            "Only refresh tokens are allowed",
        ),
        JwtError::Invalid(d) => {
            ApiError::with_detail(StatusCode::UNAUTHORIZED, "Token tidak valid", &d)
        }
    }
}

fn tak_ada(detail: &str) -> ApiError {
    ApiError::with_detail(StatusCode::UNAUTHORIZED, "Token tidak ada", detail)
}

fn method_tulis(m: &Method) -> bool {
    matches!(*m, Method::POST | Method::PUT | Method::PATCH | Method::DELETE)
}

pub(crate) fn autentikasi(parts: &Parts, cfg: &Config, kind: TokenKind) -> Result<Claims, ApiError> {
    // 1) header Authorization
    if let Some(h) = parts.headers.get(header::AUTHORIZATION) {
        let h = h.to_str().unwrap_or_default();
        let token = h
            .strip_prefix("Bearer ")
            .ok_or_else(|| {
                ApiError::with_detail(
                    StatusCode::UNAUTHORIZED,
                    "Token tidak valid",
                    "Bad Authorization header. Expected 'Authorization: Bearer <JWT>'",
                )
            })?;
        return decode_token(cfg, token.trim(), kind).map_err(dari_jwt);
    }

    // 2) cookie (+ CSRF untuk method tulis)
    let nama_cookie = match kind {
        TokenKind::Access => "access_token_cookie",
        TokenKind::Refresh => "refresh_token_cookie",
    };
    let jar = CookieJar::from_headers(&parts.headers);
    let Some(c) = jar.get(nama_cookie) else {
        // Teks flask-jwt-extended untuk JWT_TOKEN_LOCATION = ["headers", "cookies"].
        return Err(tak_ada(&format!(
            "Missing JWT in headers or cookies (Missing Authorization Header; Missing cookie \"{nama_cookie}\")"
        )));
    };
    let claims = decode_token(cfg, c.value(), kind).map_err(dari_jwt)?;

    if cfg.csrf_protect && method_tulis(&parts.method) {
        let kirim = parts
            .headers
            .get("X-CSRF-TOKEN")
            .and_then(|v| v.to_str().ok())
            // CSRFError ditangani flask-jwt-extended lewat unauthorized_loader -> "Token tidak ada".
            .ok_or_else(|| tak_ada("Missing CSRF token"))?;
        if claims.csrf.as_deref() != Some(kirim) {
            return Err(tak_ada("CSRF double submit tokens do not match"));
        }
    }
    Ok(claims)
}

/// Access token valid (`@jwt_required()`).
pub struct AuthUser(pub Claims);
/// Refresh token valid (`@jwt_required(refresh=True)`).
pub struct RefreshUser(pub Claims);

impl<S> FromRequestParts<S> for AuthUser
where
    Arc<Config>: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let cfg = Arc::<Config>::from_ref(state);
        let mut c = autentikasi(parts, &cfg, TokenKind::Access)?;
        c.diputar = parts.extensions.get::<crate::persetujuan::Diputar>().is_some();
        Ok(AuthUser(c))
    }
}

impl<S> FromRequestParts<S> for RefreshUser
where
    Arc<Config>: FromRef<S>,
    S: Send + Sync,
{
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let cfg = Arc::<Config>::from_ref(state);
        autentikasi(parts, &cfg, TokenKind::Refresh).map(RefreshUser)
    }
}

/// `ROLE_LEVEL` dari `utils/auth_helper.py`. `industri` sengaja tidak ada → level 0.
pub fn role_level(role: &str) -> u8 {
    match role {
        // monitor = viewer + baca audit log & daftar user; level 1 → tak bisa input/ubah/hapus
        "viewer" | "monitor" => 1,
        "operator" => 2,
        "admin" => 3,
        "superadmin" => 4,
        _ => 0,
    }
}

impl AuthUser {
    /// Padanan `role_required(min_role)`.
    pub fn butuh_role(&self, min_role: &str) -> Result<(), ApiError> {
        let role = self.0.role.as_deref().unwrap_or("viewer");
        if role_level(role) < role_level(min_role) || role_level(min_role) == 0 {
            return Err(ApiError {
                status: StatusCode::FORBIDDEN,
                body: json!({
                    "error": format!("Akses ditolak. Butuh role minimal: {min_role}"),
                    "role_anda": role,
                }),
            });
        }
        Ok(())
    }
}

impl AuthUser {
    /// Padanan `edit_required()`: admin diblokir, minimal operator. Pengecualian: pemutaran pengajuan
    /// admin yang sudah disetujui superadmin (`diputar`), supaya ubah/hapus admin bisa masuk.
    pub fn butuh_edit(&self) -> Result<(), ApiError> {
        let role = self.0.role.as_deref().unwrap_or("viewer");
        let tolak = |msg: &str| ApiError {
            status: StatusCode::FORBIDDEN,
            body: json!({ "error": msg, "role_anda": role }),
        };
        if role == "admin" && !self.0.diputar {
            return Err(tolak("Admin tidak diizinkan mengubah atau menghapus data"));
        }
        if role_level(role) < role_level("operator") {
            return Err(tolak("Butuh minimal role operator"));
        }
        Ok(())
    }

    /// Padanan `industri_required()`: hanya `industri` dan `superadmin`.
    /// `industri_required()`: akun industri & superadmin selalu boleh; role lain hanya bila diberi
    /// izin `portal_industri` di matriks Hak Akses (`m_role_permission`).
    pub async fn butuh_industri(&self, pool: &sqlx::PgPool) -> Result<(), ApiError> {
        match self.0.role.as_deref().unwrap_or("") {
            "industri" | "superadmin" => Ok(()),
            _ if self.butuh_izin(pool, PORTAL_INDUSTRI).await.is_ok() => Ok(()),
            _ => Err(ApiError::new(StatusCode::FORBIDDEN, "Khusus akun industri")),
        }
    }
}

/// Kunci izin matriks Hak Akses untuk membuka Portal Industri (migrasi 0056).
pub const PORTAL_INDUSTRI: &str = "portal_industri";

/// `_INDUSTRI_ALLOWED` di `app.py`.
const INDUSTRI_BOLEH: [&str; 6] =
    ["/api/industri", "/api/auth", "/api/health", "/api/version", "/api/update-check", "/api/preview"];

/// True bila akun `role` tidak boleh mengakses `path` (guard global industri).
pub fn industri_diblokir(path: &str, role: Option<&str>) -> bool {
    path.starts_with("/api/")
        && !INDUSTRI_BOLEH.iter().any(|p| path.starts_with(p))
        && role == Some("industri")
}

/// Middleware padanan `_guard_industri`. Token tak ada/invalid dilepas begitu saja,
/// biar extractor `AuthUser` di rute yang menolaknya.
pub async fn guard_industri(
    State(cfg): State<Arc<Config>>,
    req: Request,
    next: Next,
) -> Response {
    let (parts, body) = req.into_parts();
    let role = autentikasi(&parts, &cfg, TokenKind::Access).ok().and_then(|c| c.role);
    if industri_diblokir(parts.uri.path(), role.as_deref()) {
        return ApiError::new(StatusCode::FORBIDDEN, "Akses ditolak untuk akun industri")
            .into_response();
    }
    if industri_tulis_diblokir(parts.uri.path(), &parts.method, role.as_deref()) {
        return ApiError::new(StatusCode::FORBIDDEN, "Akun monitor hanya dapat melihat Portal Industri")
            .into_response();
    }
    next.run(Request::from_parts(parts, body)).await
}

/// Rute POST di Portal Industri yang sebenarnya hanya membaca (lookup & pratinjau unggahan).
const INDUSTRI_POST_BACA: [&str; 2] = ["/api/industri/bahan-baku/resolve", "/api/industri/produksi/baca-hasil"];

/// Monitor boleh membuka Portal Industri tapi tidak menulis: selain GET/HEAD dan POST baca-saja, ditolak.
pub fn industri_tulis_diblokir(path: &str, metode: &Method, role: Option<&str>) -> bool {
    role == Some("monitor")
        && path.starts_with("/api/industri")
        && method_tulis(metode)
        && !INDUSTRI_POST_BACA.contains(&path)
}

#[cfg(test)]
mod uji_monitor_industri {
    use super::*;

    #[test]
    fn monitor_hanya_baca_di_portal() {
        let m = |s: &str| Method::from_bytes(s.as_bytes()).unwrap();
        assert!(!industri_tulis_diblokir("/api/industri/rekap", &Method::GET, Some("monitor")));
        assert!(!industri_tulis_diblokir("/api/industri/bahan-baku/resolve", &Method::POST, Some("monitor")));
        assert!(industri_tulis_diblokir("/api/industri/produksi", &Method::POST, Some("monitor")));
        assert!(industri_tulis_diblokir("/api/industri/produksi/3", &m("DELETE"), Some("monitor")));
        assert!(!industri_tulis_diblokir("/api/industri/produksi", &Method::POST, Some("operator")));
        assert!(!industri_tulis_diblokir("/api/penjualan", &Method::POST, Some("monitor")));
    }
}

#[cfg(test)]
mod uji_edit_diputar {
    use super::*;
    use crate::jwt::Claims;

    fn akun(role: &str, diputar: bool) -> AuthUser {
        AuthUser(Claims {
            fresh: false,
            iat: 0,
            jti: String::new(),
            kind: "access".into(),
            sub: "1".into(),
            nbf: 0,
            csrf: None,
            exp: u64::MAX,
            username: Some("u".into()),
            nama: Some("u".into()),
            role: Some(role.into()),
            diputar,
        })
    }

    #[test]
    fn admin_hanya_lolos_saat_diputar_setelah_disetujui() {
        assert!(akun("admin", false).butuh_edit().is_err());
        assert!(akun("admin", true).butuh_edit().is_ok());
        assert!(akun("operator", false).butuh_edit().is_ok());
        assert!(akun("viewer", true).butuh_edit().is_err());
    }
}

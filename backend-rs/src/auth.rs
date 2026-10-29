//! `/api/auth/*` — padanan `routes/auth.py` (bagian login/refresh/logout/me).
//!
//! Belum dipindah: quick-login/remember-token, manajemen user, ganti password.

use crate::config::Config;
use crate::guard::{ApiError, AuthUser, RefreshUser};
use crate::jwt::{issue, Identity, TokenKind};
use axum::{
    extract::{ConnectInfo, FromRef, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub cfg: Arc<Config>,
    pub limiter: Arc<Limiter>,
    pub proxy: Arc<crate::proxy::Proxy>,
}

impl FromRef<AppState> for Arc<crate::proxy::Proxy> {
    fn from_ref(s: &AppState) -> Self {
        s.proxy.clone()
    }
}

impl FromRef<AppState> for Arc<Config> {
    fn from_ref(s: &AppState) -> Self {
        s.cfg.clone()
    }
}

/// Pembatas laju per IP di memori ("10 per 5 minutes" seperti `extensions.limiter`).
pub struct Limiter(Mutex<HashMap<IpAddr, Vec<Instant>>>);

impl Limiter {
    pub fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
    /// true = boleh lanjut.
    pub fn izinkan(&self, ip: IpAddr, maks: usize, jendela: Duration) -> bool {
        let mut m = self.0.lock().unwrap();
        let sekarang = Instant::now();
        let hit = m.entry(ip).or_default();
        hit.retain(|t| sekarang.duration_since(*t) < jendela);
        if hit.len() >= maks {
            return false;
        }
        hit.push(sekarang);
        true
    }
}

impl Default for Limiter {
    fn default() -> Self {
        Self::new()
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/auth/login", post(login))
        .route("/api/auth/refresh", post(refresh))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/me", get(me))
}

// ── cookie ─────────────────────────────────────────────────

fn samesite(s: &str) -> SameSite {
    match s.to_ascii_lowercase().as_str() {
        "strict" => SameSite::Strict,
        "none" => SameSite::None,
        _ => SameSite::Lax,
    }
}

fn cookie(cfg: &Config, nama: &'static str, nilai: String, http_only: bool) -> Cookie<'static> {
    Cookie::build((nama, nilai))
        .path("/")
        .http_only(http_only)
        .secure(cfg.cookie_secure)
        .same_site(samesite(&cfg.cookie_samesite))
        .build()
}

/// `set_access_cookies`: cookie token (HttpOnly) + cookie CSRF (terbaca JS).
fn pasang_access(cfg: &Config, jar: CookieJar, token: String, csrf: Option<String>) -> CookieJar {
    let jar = jar.add(cookie(cfg, "access_token_cookie", token, true));
    match csrf {
        Some(c) => jar.add(cookie(cfg, "csrf_access_token", c, false)),
        None => jar,
    }
}

fn pasang_refresh(cfg: &Config, jar: CookieJar, token: String, csrf: Option<String>) -> CookieJar {
    let jar = jar.add(cookie(cfg, "refresh_token_cookie", token, true));
    match csrf {
        Some(c) => jar.add(cookie(cfg, "csrf_refresh_token", c, false)),
        None => jar,
    }
}

// ── izin (m_role_permission) ───────────────────────────────

/// Padanan `utils.permission.user_permissions`. Nama kolom dari whitelist, bukan input user.
pub async fn user_permissions(pool: &PgPool, role: &str) -> Result<Vec<String>, sqlx::Error> {
    let sql = match role {
        "superadmin" => "SELECT feature_key FROM m_role_permission",
        "viewer" => "SELECT feature_key FROM m_role_permission WHERE viewer = TRUE",
        "operator" => "SELECT feature_key FROM m_role_permission WHERE operator = TRUE",
        "admin" => "SELECT feature_key FROM m_role_permission WHERE admin_role = TRUE",
        _ => return Ok(vec![]), // di luar matrix (mis. 'industri')
    };
    let mut keys: Vec<String> = sqlx::query(sql)
        .fetch_all(pool)
        .await?
        .iter()
        .map(|r| r.get::<String, _>("feature_key"))
        .collect();
    keys.sort();
    Ok(keys)
}

fn galat_db(e: impl std::fmt::Display) -> ApiError {
    eprintln!("galat DB: {e}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Kesalahan server")
}

// ── handler ────────────────────────────────────────────────

async fn login(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    jar: CookieJar,
    Json(body): Json<Value>,
) -> Result<Response, ApiError> {
    if !st.limiter.izinkan(addr.ip(), 10, Duration::from_secs(300)) {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Terlalu banyak percobaan login. Coba lagi dalam 5 menit.",
        ));
    }

    let username = body["username"].as_str().unwrap_or("").trim().to_lowercase();
    let password = body["password"].as_str().unwrap_or("").to_string();
    if username.is_empty() || password.is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "Username dan password wajib diisi",
        ));
    }

    let row = sqlx::query(
        "SELECT id, username, nama, jabatan, role::text AS role, password_hash \
         FROM m_user WHERE username = $1 AND status = 'Aktif'",
    )
    .bind(&username)
    .fetch_optional(&st.pool)
    .await
    .map_err(galat_db)?;

    // bcrypt sengaja berat → jangan di thread async.
    let hash = row.as_ref().map(|r| r.get::<String, _>("password_hash"));
    let cocok = match hash {
        Some(h) => tokio::task::spawn_blocking(move || bcrypt::verify(password, &h).unwrap_or(false))
            .await
            .unwrap_or(false),
        None => false,
    };
    let Some(row) = row.filter(|_| cocok) else {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "Username atau password salah",
        ));
    };

    let id: i32 = row.get("id");
    let uname: String = row.get("username");
    let nama: String = row.get("nama");
    let jabatan: Option<String> = row.get("jabatan");
    let role: String = row.get("role");
    let who = Identity { user_id: id as i64, username: &uname, nama: &nama, role: &role };

    let (access, ac) = issue(&st.cfg, TokenKind::Access, &who, true);
    let (refresh, rc) = issue(&st.cfg, TokenKind::Refresh, &who, true);

    sqlx::query("UPDATE m_user SET last_login = NOW() WHERE id = $1")
        .bind(id)
        .execute(&st.pool)
        .await
        .map_err(galat_db)?;

    let permissions = user_permissions(&st.pool, &role).await.map_err(galat_db)?;

    let jar = pasang_access(&st.cfg, jar, access.clone(), ac.csrf);
    let jar = pasang_refresh(&st.cfg, jar, refresh, rc.csrf);
    let body = json!({
        "ok": true,
        "access_token": access,
        "user": {
            "id": id, "username": uname, "nama": nama, "jabatan": jabatan,
            "role": role, "permissions": permissions,
        },
        // TODO: remember-token / quick-login belum dipindah
        "remember": null,
    });
    Ok((jar, Json(body)).into_response())
}

async fn refresh(
    State(st): State<AppState>,
    RefreshUser(c): RefreshUser,
    jar: CookieJar,
) -> Result<Response, ApiError> {
    let id: i64 = c.sub.parse().map_err(|_| {
        ApiError::new(StatusCode::UNAUTHORIZED, "Token tidak valid")
    })?;
    let who = Identity {
        user_id: id,
        username: c.username.as_deref().unwrap_or(""),
        nama: c.nama.as_deref().unwrap_or(""),
        role: c.role.as_deref().unwrap_or("viewer"),
    };
    let (access, ac) = issue(&st.cfg, TokenKind::Access, &who, true);
    let jar = pasang_access(&st.cfg, jar, access.clone(), ac.csrf);
    Ok((jar, Json(json!({ "ok": true, "access_token": access }))).into_response())
}

async fn logout(State(st): State<AppState>, jar: CookieJar) -> Response {
    // unset_jwt_cookies: kosongkan keempat cookie.
    let mut jar = jar;
    for nama in [
        "access_token_cookie",
        "refresh_token_cookie",
        "csrf_access_token",
        "csrf_refresh_token",
    ] {
        let mut c = cookie(&st.cfg, nama, String::new(), false);
        c.make_removal();
        jar = jar.add(c);
    }
    (jar, Json(json!({ "ok": true, "pesan": "Logout berhasil" }))).into_response()
}

async fn me(State(st): State<AppState>, AuthUser(c): AuthUser) -> Result<Response, ApiError> {
    let id: i32 = c
        .sub
        .parse()
        .map_err(|_| ApiError::new(StatusCode::UNAUTHORIZED, "Token tidak valid"))?;
    let row = sqlx::query(
        "SELECT id, username, nama, jabatan, no_hp, role::text AS role, status::text AS status, \
                last_login::text AS last_login \
         FROM m_user WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&st.pool)
    .await
    .map_err(galat_db)?;
    let Some(r) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "User tidak ditemukan"));
    };
    let role: String = r.get("role");
    let permissions = user_permissions(&st.pool, &role).await.unwrap_or_default();
    Ok(Json(json!({
        "id": r.get::<i32, _>("id"),
        "username": r.get::<String, _>("username"),
        "nama": r.get::<String, _>("nama"),
        "jabatan": r.get::<Option<String>, _>("jabatan"),
        "no_hp": r.get::<Option<String>, _>("no_hp"),
        "role": role,
        "status": r.get::<String, _>("status"),
        "last_login": r.get::<Option<String>, _>("last_login"),
        "permissions": permissions,
    }))
    .into_response())
}

//! `/api/auth/*` — padanan `routes/auth.py` (bagian login/refresh/logout/me).
//!
//! Juga quick-login + token perangkat (`t_remember_token`, pola selector/validator).
//! Manajemen user ada di `user.rs`.

use crate::aktivitas::ip_pembatas;
use crate::config::Config;
use crate::guard::{ApiError, AuthUser, RefreshUser};
use crate::py::Badan;
use crate::jwt::{issue, Identity, TokenKind};
use axum::{
    extract::{ConnectInfo, FromRef, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use serde_json::{json, Map, Value};
use sqlx::{PgConnection, PgPool, Row};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub cfg: Arc<Config>,
    pub limiter: Arc<Limiter>,
}

impl FromRef<AppState> for Arc<Config> {
    fn from_ref(s: &AppState) -> Self {
        s.cfg.clone()
    }
}

/// Pembatas laju per IP per rute di memori (seperti `extensions.limiter` + `@limiter.limit`).
pub struct Limiter(Mutex<HashMap<(String, &'static str), Vec<Instant>>>);

impl Limiter {
    pub fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }
    /// true = boleh lanjut.
    pub fn izinkan(&self, rute: &'static str, kunci: impl ToString, maks: usize, jendela: Duration) -> bool {
        self.periksa(rute, kunci.to_string(), maks, jendela, true)
    }
    /// Seperti `izinkan` tanpa menambah hitungan (dipakai bersama `izinkan` saat percobaan gagal).
    pub fn masih(&self, rute: &'static str, kunci: impl ToString, maks: usize, jendela: Duration) -> bool {
        self.periksa(rute, kunci.to_string(), maks, jendela, false)
    }
    fn periksa(&self, rute: &'static str, kunci: String, maks: usize, jendela: Duration, catat: bool) -> bool {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let sekarang = Instant::now();
        // buang kunci yang semua catatannya sudah lewat jendela (tanpa ini peta tumbuh terus)
        if m.len() > 1024 {
            m.retain(|_, v| v.last().is_some_and(|t| sekarang.duration_since(*t) < jendela));
        }
        let hit = m.entry((kunci, rute)).or_default();
        hit.retain(|t| sekarang.duration_since(*t) < jendela);
        if hit.len() >= maks {
            return false;
        }
        if catat {
            hit.push(sekarang);
        }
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
        .route("/api/auth/quick-login", post(quick_login))
        .route("/api/auth/forget-device", post(forget_device))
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
        "monitor" => "SELECT feature_key FROM m_role_permission WHERE monitor = TRUE",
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

// ── token perangkat (remember) ─────────────────────────────

const REMEMBER_HARI: i32 = 90;

/// `hashlib.sha256(validator.encode()).hexdigest()`.
fn hash_validator(v: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(v.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `secrets.token_urlsafe(32)`: 32 byte acak, base64url tanpa '='.
fn validator_baru() -> String {
    use base64::Engine;
    use rand::RngCore;
    let mut b = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut b);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// `secrets.token_hex(16)`.
fn selector_baru() -> String {
    use rand::RngCore;
    let mut b = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `hmac.compare_digest` untuk teks.
fn sama_waktu_tetap(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// `_issue_remember`: token perangkat baru; validator hanya dikirim sekali ke klien.
async fn terbitkan_remember(c: &mut PgConnection, user_id: i32, device: &str) -> Result<Value, sqlx::Error> {
    let (sel, val) = (selector_baru(), validator_baru());
    let device: String = device.chars().take(200).collect();
    sqlx::query(
        "INSERT INTO t_remember_token (user_id, selector, validator_hash, device, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + make_interval(days => $5))",
    )
    .bind(user_id)
    .bind(&sel)
    .bind(hash_validator(&val))
    .bind(device)
    .bind(REMEMBER_HARI)
    .execute(c)
    .await?;
    Ok(json!({ "selector": sel, "validator": val }))
}

/// Akun aktif + `_user_payload` (dengan izin) + bahan token.
struct Akun {
    id: i32,
    username: String,
    nama: String,
    role: String,
    payload: Value,
}

const SQL_AKUN: &str = "SELECT id, username, nama, jabatan, role::text AS role, password_hash, to_jsonb(m_user)->>'bagian' AS bagian FROM m_user";

/// Baris akun → Akun. Mengambil koneksi dari pool: pemanggil tidak boleh sedang memegang koneksi.
async fn jadi_akun(st: &AppState, r: Option<sqlx::postgres::PgRow>) -> Result<Option<Akun>, ApiError> {
    let Some(r) = r else { return Ok(None) };
    let id: i32 = r.get("id");
    let username: String = r.get("username");
    let nama: String = r.get("nama");
    let jabatan: Option<String> = r.get("jabatan");
    let role: String = r.get("role");
    let permissions = user_permissions(&st.pool, &role).await.map_err(galat_db)?;
    let plugins = crate::plugin_app::plugin_user(&st.pool, &id.to_string(), &role).await;
    let payload = json!({
        "id": id, "username": username, "nama": nama, "jabatan": jabatan,
        "role": role, "permissions": permissions, "plugins": plugins,
        "bagian": r.get::<Option<String>, _>("bagian"),
    });
    Ok(Some(Akun { id, username, nama, role, payload }))
}

/// Token access + refresh, cookie, dan `last_login`.
async fn mulai_sesi(st: &AppState, c: &mut PgConnection, jar: CookieJar, a: &Akun) -> Result<(CookieJar, String), ApiError> {
    let who = Identity { user_id: a.id as i64, username: &a.username, nama: &a.nama, role: &a.role };
    let (access, ac) = issue(&st.cfg, TokenKind::Access, &who, true);
    let (refresh, rc) = issue(&st.cfg, TokenKind::Refresh, &who, true);
    sqlx::query("UPDATE m_user SET last_login = NOW() WHERE id = $1")
        .bind(a.id)
        .execute(c)
        .await
        .map_err(galat_db)?;
    let jar = pasang_access(&st.cfg, jar, access.clone(), ac.csrf);
    let jar = pasang_refresh(&st.cfg, jar, refresh, rc.csrf);
    Ok((jar, access))
}

/// `(d.get(k) or "")` sebagai teks; nilai "benar" bukan teks → Flask AttributeError (500).
fn teks_badan<'a>(d: &'a Map<String, Value>, k: &str) -> Result<&'a str, ApiError> {
    match d.get(k) {
        v if !crate::py::benar(v) => Ok(""),
        Some(Value::String(t)) => Ok(t),
        _ => Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Kesalahan server")),
    }
}

// ── handler ────────────────────────────────────────────────

async fn login(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Badan(d): Badan,
) -> Result<Response, ApiError> {
    // Batas per IP longgar: di belakang proxy tanpa SIPUHH_PROXY semua pengguna tampak satu IP, dan batas
    // ketat membuat siapa pun bisa mengunci login semua orang. Penebakan sandi dibatasi per akun di bawah.
    if !st.limiter.izinkan("login", ip_pembatas(&headers, addr), 100, Duration::from_secs(300)) {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Terlalu banyak percobaan login. Coba lagi dalam 5 menit.",
        ));
    }

    let username = teks_badan(&d, "username")?.trim().to_lowercase();
    // password bukan teks → check_password gagal di dalam try → dianggap salah (None)
    let password = match d.get("password") {
        v if !crate::py::benar(v) => Some(String::new()),
        Some(Value::String(t)) => Some(t.clone()),
        _ => None,
    };
    if username.is_empty() || password.as_deref() == Some("") {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Username dan password wajib diisi"));
    }
    let kunci_akun: String = username.chars().take(100).collect();
    if !st.limiter.masih("login-akun", &kunci_akun, 10, Duration::from_secs(300)) {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Terlalu banyak percobaan login. Coba lagi dalam 5 menit.",
        ));
    }

    // Jangan memegang koneksi selama bcrypt / kueri izin: pool hanya 3, login serentak saling mengunci.
    let row = sqlx::query(&format!("{SQL_AKUN} WHERE username = $1 AND status = 'Aktif'"))
        .bind(&username)
        .fetch_optional(&st.pool)
        .await
        .map_err(galat_db)?;

    // bcrypt sengaja berat → jangan di thread async.
    let cocok = match (&row, password) {
        (Some(r), Some(pw)) => {
            let h = r.get::<Option<String>, _>("password_hash").unwrap_or_default();
            tokio::task::spawn_blocking(move || bcrypt::verify(pw, &h).unwrap_or(false)).await.unwrap_or(false)
        }
        // akun tak dikenal: tetap bayar biaya bcrypt supaya waktu jawaban tidak membocorkan nama akun
        (None, Some(pw)) => tokio::task::spawn_blocking(move || {
            let _ = bcrypt::verify(pw, &HASH_PALSU);
            false
        })
        .await
        .unwrap_or(false),
        _ => false,
    };
    let Some(akun) = jadi_akun(&st, row.filter(|_| cocok)).await? else {
        st.limiter.izinkan("login-akun", &kunci_akun, 10, Duration::from_secs(300));
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Username atau password salah"));
    };

    // Tanpa token: sipuhh.user_id dikosongkan (koneksi pool bisa membawa milik pemakai lain).
    let mut c = crate::db::koneksi_tulis(&st.pool, "").await?;
    let (jar, access) = mulai_sesi(&st, &mut c, jar, &akun).await?;
    let device = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("");
    // Gagal membuat token perangkat tidak menggagalkan login (Flask: remember = None).
    let remember = match terbitkan_remember(&mut c, akun.id, device).await {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Gagal membuat remember token: {e}");
            Value::Null
        }
    };
    let body = json!({ "ok": true, "access_token": access, "user": akun.payload, "remember": remember });
    Ok((jar, Json(body)).into_response())
}

/// Hash bcrypt cadangan (cost sama dengan akun asli), dihitung sekali saat pertama dibutuhkan.
static HASH_PALSU: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| bcrypt::hash("tidak-dipakai", 12).unwrap_or_default());

/// Tukar token perangkat (selector + validator) dengan sesi JWT, tanpa password.
async fn quick_login(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Badan(d): Badan,
) -> Result<Response, ApiError> {
    if !st.limiter.izinkan("quick-login", ip_pembatas(&headers, addr), 100, Duration::from_secs(300)) {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak percobaan. Coba lagi dalam 5 menit."));
    }
    let selector = teks_badan(&d, "selector")?.trim().to_string();
    let validator = teks_badan(&d, "validator")?.to_string();
    if selector.is_empty() || validator.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Token perangkat tidak lengkap"));
    }
    let tolak = |m: &str| Err(ApiError::new(StatusCode::UNAUTHORIZED, m));

    let row = sqlx::query(
        "SELECT t.id, t.user_id, t.validator_hash, (t.expires_at <= NOW()) AS kadaluarsa
         FROM t_remember_token t WHERE t.selector=$1",
    )
    .bind(&selector)
    .fetch_optional(&st.pool)
    .await
    .map_err(galat_db)?;
    let Some(row) = row else { return tolak("Sesi tersimpan tidak valid") };
    let tid: i32 = row.get("id");
    let hash: Option<String> = row.get("validator_hash");
    if !hash.is_some_and(|h| sama_waktu_tetap(&h, &hash_validator(&validator))) {
        return tolak("Sesi tersimpan tidak valid");
    }
    let hapus = "DELETE FROM t_remember_token WHERE id=$1";
    if row.get::<Option<bool>, _>("kadaluarsa").unwrap_or(false) {
        let mut c = crate::db::koneksi_tulis(&st.pool, "").await?;
        sqlx::query(hapus).bind(tid).execute(&mut *c).await.map_err(galat_db)?;
        return tolak("Sesi tersimpan sudah berakhir");
    }
    let uid: Option<i32> = row.get("user_id");
    let row = sqlx::query(&format!("{SQL_AKUN} WHERE id = $1 AND status = 'Aktif'"))
        .bind(uid)
        .fetch_optional(&st.pool)
        .await
        .map_err(galat_db)?;
    let Some(akun) = jadi_akun(&st, row).await? else {
        let mut c = crate::db::koneksi_tulis(&st.pool, "").await?;
        sqlx::query(hapus).bind(tid).execute(&mut *c).await.map_err(galat_db)?;
        return tolak("Akun tidak aktif");
    };

    let mut c = crate::db::koneksi_tulis(&st.pool, "").await?;
    let (jar, access) = mulai_sesi(&st, &mut c, jar, &akun).await?;
    // Rotasi validator tiap dipakai + perpanjang masa berlaku (sliding).
    let baru = validator_baru();
    sqlx::query(
        "UPDATE t_remember_token SET validator_hash=$1, last_used=NOW(),
                expires_at = NOW() + make_interval(days => $2)
         WHERE id=$3",
    )
    .bind(hash_validator(&baru))
    .bind(REMEMBER_HARI)
    .bind(tid)
    .execute(&mut *c)
    .await
    .map_err(galat_db)?;
    let body = json!({
        "ok": true, "access_token": access, "user": akun.payload,
        "remember": { "selector": selector, "validator": baru },
    });
    Ok((jar, Json(body)).into_response())
}

/// Cabut token perangkat (tombol ✕ pada daftar akun tersimpan).
async fn forget_device(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Badan(d): Badan,
) -> Result<Response, ApiError> {
    if !st.limiter.izinkan("forget-device", ip_pembatas(&headers, addr), 60, Duration::from_secs(300)) {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak percobaan. Coba lagi dalam 5 menit."));
    }
    let selector = teks_badan(&d, "selector")?.trim().to_string();
    if !selector.is_empty() {
        let mut c = crate::db::koneksi_tulis(&st.pool, "").await?;
        sqlx::query("DELETE FROM t_remember_token WHERE selector=$1")
            .bind(selector)
            .execute(&mut *c)
            .await
            .map_err(galat_db)?;
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn refresh(
    State(st): State<AppState>,
    RefreshUser(c): RefreshUser,
    jar: CookieJar,
) -> Result<Response, ApiError> {
    let id: i64 = c.sub.parse().map_err(|_| {
        ApiError::new(StatusCode::UNAUTHORIZED, "Token tidak valid")
    })?;
    // Klaim refresh berumur 30 hari: status, role, dan nama diambil ulang dari m_user.
    let kueri = || sqlx::query_as::<_, (String, String, String, i64)>(
        "SELECT username, nama, role::text, COALESCE(EXTRACT(EPOCH FROM sesi_sejak), 0)::bigint
           FROM m_user WHERE id = $1 AND status = 'Aktif'",
    )
    .bind(id)
    .persistent(false)
    .fetch_optional(&st.pool);
    let batas = Duration::from_secs(8);
    let mut hasil = tokio::time::timeout(batas, kueri()).await.unwrap_or(Err(sqlx::Error::PoolTimedOut));
    // kolom sesi_sejak belum ada (basis data belum dimigrasi)
    if hasil.as_ref().err().and_then(|e| e.as_database_error()).and_then(|d| d.code()).as_deref() == Some("42703") {
        crate::skema_tambahan::pastikan(&st.pool).await;
        hasil = tokio::time::timeout(batas, kueri()).await.unwrap_or(Err(sqlx::Error::PoolTimedOut));
    }
    let (username, nama, role) = match hasil {
        // sandi diganti setelah token refresh ini terbit
        Ok(Some(a)) if crate::akses::sesi_dicabut(c.iat, a.3) => {
            return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Sesi sudah dicabut, silakan login ulang"))
        }
        Ok(Some((u, n, r, _))) => (u, n, r),
        Ok(None) => return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Akun tidak aktif")),
        // shortcut: desktop tanpa jaringan (plugin lapangan) tetap memakai klaim lama, jadi pencabutan akun
        // baru berlaku saat refresh online; hapus bila sidecar tak lagi memegang kunci JWT (audit kelompok D).
        Err(e) if crate::db::galat_koneksi(&e) && crate::sistem::desktop() => (
            c.username.clone().unwrap_or_default(),
            c.nama.clone().unwrap_or_default(),
            c.role.clone().unwrap_or_else(|| "viewer".into()),
        ),
        Err(e) => return Err(crate::db::galat_db(e)),
    };
    let who = Identity { user_id: id, username: &username, nama: &nama, role: &role };
    let (access, ac) = issue(&st.cfg, TokenKind::Access, &who, true);
    let jar = pasang_access(&st.cfg, jar, access.clone(), ac.csrf);
    Ok((jar, Json(json!({ "ok": true, "access_token": access }))).into_response())
}

async fn logout(State(st): State<AppState>, jar: CookieJar) -> Response {
    // unset_jwt_cookies: kosongkan keempat cookie.
    let mut jar = jar;
    // Persis set_cookie(nama, "", expires=0, httponly=...) milik flask-jwt-extended:
    // Expires 1970 tanpa Max-Age; cookie token HttpOnly, cookie CSRF tidak.
    for (nama, http_only) in [
        ("access_token_cookie", true),
        ("refresh_token_cookie", true),
        ("csrf_access_token", false),
        ("csrf_refresh_token", false),
    ] {
        let mut c = cookie(&st.cfg, nama, String::new(), http_only);
        c.set_expires(time::OffsetDateTime::UNIX_EPOCH);
        jar = jar.add(c);
    }
    (jar, Json(json!({ "ok": true, "pesan": "Logout berhasil" }))).into_response()
}

/// Satu perjalanan ke basis data: akun + izin + plugin (dulu 3–6 kueri berurutan; /auth/me menahan
/// layar pertama). Bila tabel plugin belum ada (DB lama) → jalur lama yang membuatnya.
const SQL_ME: &str = "
SELECT u.id, u.username, u.nama, u.jabatan, u.no_hp, u.role, u.status, u.last_login, to_jsonb(u)->>'bagian' AS bagian,
       ARRAY(SELECT p.feature_key FROM m_role_permission p
              WHERE CASE u.role::text WHEN 'superadmin' THEN TRUE WHEN 'viewer' THEN p.viewer
                                      WHEN 'monitor' THEN p.monitor
                                      WHEN 'operator' THEN p.operator WHEN 'admin' THEN p.admin_role ELSE FALSE END
              ORDER BY p.feature_key COLLATE \"C\")::text[] AS _izin,
       ARRAY(SELECT a.id FROM m_plugin_app a
              WHERE u.role::text = 'superadmin'
                 OR EXISTS (SELECT 1 FROM m_plugin_akses k WHERE k.plugin_id = a.id AND k.user_id = u.id)
              ORDER BY a.nama)::text[] AS _plugin
  FROM m_user u WHERE u.id = $1";

async fn me(State(st): State<AppState>, AuthUser(c): AuthUser) -> Result<Response, ApiError> {
    let id: i32 = c
        .sub
        .parse()
        .map_err(|_| ApiError::new(StatusCode::UNAUTHORIZED, "Token tidak valid"))?;
    match sqlx::query(SQL_ME).bind(id).persistent(false).fetch_optional(&st.pool).await {
        Ok(Some(r)) => {
            let mut user = crate::db::baris_ke_json(&r);
            let izin = user.remove("_izin").unwrap_or(json!([]));
            let plugin = user.remove("_plugin").unwrap_or(json!([]));
            user.insert("permissions".into(), izin);
            user.insert("plugins".into(), plugin);
            // null = tanpa pembatasan; daftar = hanya modul ini (akses.rs)
            let batas = crate::akses::akses_user(&st.pool, id).await?;
            user.insert("akses_modul".into(), batas.map_or(Value::Null, |s| json!(s.into_iter().collect::<Vec<_>>())));
            return Ok(Json(Value::Object(user)).into_response());
        }
        Ok(None) => return Err(ApiError::new(StatusCode::NOT_FOUND, "User tidak ditemukan")),
        // 42P01 = tabel plugin belum ada → jalur lama di bawah (membuat tabelnya)
        Err(e) if e.as_database_error().and_then(|d| d.code()).as_deref() == Some("42P01") => {}
        Err(e) => return Err(crate::db::galat_db(e)),
    }
    let row = sqlx::query(
        "SELECT id, username, nama, jabatan, no_hp, role, status, last_login FROM m_user WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&st.pool)
    .await
    .map_err(crate::db::galat_db)?;
    let Some(r) = row else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "User tidak ditemukan"));
    };
    // baris_ke_json: last_login TIMESTAMPTZ → http_date seperti jsonify Flask
    let mut user = crate::db::baris_ke_json(&r);
    let role = user.get("role").and_then(Value::as_str).unwrap_or("").to_string();
    let permissions = user_permissions(&st.pool, &role).await.unwrap_or_default();
    user.insert("permissions".into(), json!(permissions));
    user.insert("plugins".into(), json!(crate::plugin_app::plugin_user(&st.pool, &id.to_string(), &role).await));
    Ok(Json(Value::Object(user)).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_perangkat_sama_bentuk_dengan_python() {
        // hashlib.sha256(b"abc").hexdigest()
        assert_eq!(hash_validator("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(selector_baru().len(), 32); // secrets.token_hex(16)
        let v = validator_baru();
        assert_eq!(v.len(), 43); // secrets.token_urlsafe(32)
        assert!(v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert!(sama_waktu_tetap("ab", "ab") && !sama_waktu_tetap("ab", "ac") && !sama_waktu_tetap("a", "ab"));
    }
}

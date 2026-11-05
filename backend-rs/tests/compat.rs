//! Kompatibilitas dengan backend Flask: token, bcrypt, cookie+CSRF, role.
//! Tanpa DB. Fixture Python: `python tests/gen_py_fixtures.py`.

use axum::{
    body::Body,
    extract::FromRef,
    http::{header, Request, StatusCode},
    routing::{get, post},
    Router,
};
use http_body_util::BodyExt;
use serde_json::Value;
use sipuhh_rs::{
    config::Config,
    guard::{AuthUser, RefreshUser},
    jwt::{decode_token, issue, Identity, JwtError, TokenKind},
};
use std::{fs, sync::Arc};
use tower::ServiceExt;

fn fixture() -> Value {
    let p = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/py_compat.json");
    let s = fs::read_to_string(p).expect("jalankan dulu: python tests/gen_py_fixtures.py");
    serde_json::from_str(&s).unwrap()
}

fn cfg_dari(fx: &Value) -> Config {
    Config::for_test(fx["secret"].as_str().unwrap())
}

// ── Python → Rust ──────────────────────────────────────────

#[test]
fn token_flask_dibaca_rust() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let c = decode_token(&cfg, fx["access_token"].as_str().unwrap(), TokenKind::Access).unwrap();
    assert_eq!(c.sub, "7");
    assert_eq!(c.kind, "access");
    assert_eq!(c.role.as_deref(), Some("operator"));
    assert_eq!(c.username.as_deref(), Some("herlan"));
    assert!(c.csrf.is_some(), "Flask menyisipkan klaim csrf");

    let r = decode_token(&cfg, fx["refresh_token"].as_str().unwrap(), TokenKind::Refresh).unwrap();
    assert_eq!(r.kind, "refresh");
}

#[test]
fn jenis_token_salah_ditolak() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let e = decode_token(&cfg, fx["refresh_token"].as_str().unwrap(), TokenKind::Access);
    assert_eq!(e.unwrap_err(), JwtError::WrongType);
}

#[test]
fn token_kedaluwarsa_ditolak() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let e = decode_token(&cfg, fx["expired_token"].as_str().unwrap(), TokenKind::Access);
    assert_eq!(e.unwrap_err(), JwtError::Expired);
}

#[test]
fn rahasia_salah_ditolak() {
    let fx = fixture();
    let cfg = Config::for_test("rahasia-lain-rahasia-lain-rahasia-lain");
    let e = decode_token(&cfg, fx["access_token"].as_str().unwrap(), TokenKind::Access);
    assert!(matches!(e, Err(JwtError::Invalid(_))));
}

#[test]
fn bcrypt_python_diverifikasi_rust() {
    let fx = fixture();
    let h = fx["bcrypt_hash"].as_str().unwrap();
    assert!(bcrypt::verify("rahasia123", h).unwrap());
    assert!(!bcrypt::verify("salah", h).unwrap());
}

// ── Rust → Python (tulis fixture, diperiksa verify_rust_tokens.py) ──

#[test]
fn tulis_token_rust_untuk_python() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let who = Identity { user_id: 7, username: "herlan", nama: "Herlan", role: "operator" };
    let (access, _) = issue(&cfg, TokenKind::Access, &who, true);
    let (refresh, _) = issue(&cfg, TokenKind::Refresh, &who, true);
    let hash = bcrypt::hash("rahasia123", 12).unwrap();
    let out = serde_json::json!({
        "secret": fx["secret"], "access_token": access, "refresh_token": refresh,
        "password": "rahasia123", "bcrypt_hash": hash,
    });
    let p = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/rust_compat.json");
    fs::write(p, serde_json::to_string_pretty(&out).unwrap()).unwrap();
}

// ── Extractor: header / cookie / CSRF / role ──────────────

#[derive(Clone)]
struct TS {
    cfg: Arc<Config>,
}
impl FromRef<TS> for Arc<Config> {
    fn from_ref(s: &TS) -> Self {
        s.cfg.clone()
    }
}

fn app(cfg: Config) -> Router {
    async fn lindung(AuthUser(c): AuthUser) -> String {
        c.sub
    }
    async fn tulis(AuthUser(c): AuthUser) -> String {
        c.sub
    }
    async fn khusus_admin(u: AuthUser) -> Result<String, sipuhh_rs::guard::ApiError> {
        u.butuh_role("admin")?;
        Ok("ok".into())
    }
    async fn ubah(u: AuthUser) -> Result<String, sipuhh_rs::guard::ApiError> {
        u.butuh_edit()?;
        Ok("ok".into())
    }
    async fn industri(u: AuthUser) -> Result<String, sipuhh_rs::guard::ApiError> {
        // industri & superadmin lolos tanpa DB; role lain bertanya ke matriks izin — DB tak
        // terjangkau di uji ini, jadi harus tertolak (fail closed), bukan 500.
        let pool = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(std::time::Duration::from_secs(2))
            .connect_lazy("postgres://uji@127.0.0.1:1/uji")
            .unwrap();
        u.butuh_industri(&pool).await?;
        Ok("ok".into())
    }
    async fn segarkan(RefreshUser(c): RefreshUser) -> String {
        c.sub
    }
    Router::new()
        .route("/lindung", get(lindung))
        .route("/tulis", post(tulis))
        .route("/admin", get(khusus_admin))
        .route("/ubah", post(ubah))
        .route("/industri", get(industri))
        .route("/segarkan", post(segarkan))
        .with_state(TS { cfg: Arc::new(cfg) })
}

async fn kirim(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.unwrap();
    let st = res.status();
    let b = res.into_body().collect().await.unwrap().to_bytes();
    (st, serde_json::from_slice(&b).unwrap_or(Value::String(String::from_utf8_lossy(&b).into())))
}

fn csrf_dari(token: &str, cfg: &Config) -> String {
    decode_token(cfg, token, TokenKind::Access).unwrap().csrf.unwrap()
}

#[tokio::test]
async fn tanpa_token_401() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let (st, body) = kirim(&a, Request::get("/lindung").body(Body::empty()).unwrap()).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"], "Token tidak ada");
}

#[tokio::test]
async fn bearer_diterima_tanpa_csrf_walau_post() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let req = Request::post("/tulis")
        .header(header::AUTHORIZATION, format!("Bearer {}", fx["access_token"].as_str().unwrap()))
        .body(Body::empty())
        .unwrap();
    let (st, body) = kirim(&a, req).await;
    assert_eq!(st, StatusCode::OK);
    // handler membalas teks "7"; helper kirim() membacanya sebagai JSON → angka 7
    assert_eq!(body, Value::from(7));
}

#[tokio::test]
async fn cookie_get_tanpa_csrf_ok() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let req = Request::get("/lindung")
        .header(header::COOKIE, format!("access_token_cookie={}", fx["access_token"].as_str().unwrap()))
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, req).await.0, StatusCode::OK);
}

#[tokio::test]
async fn cookie_post_wajib_csrf() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let tok = fx["access_token"].as_str().unwrap().to_string();
    let a = app(cfg.clone());

    let tanpa = Request::post("/tulis")
        .header(header::COOKIE, format!("access_token_cookie={tok}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, tanpa).await.0, StatusCode::UNAUTHORIZED);

    let salah = Request::post("/tulis")
        .header(header::COOKIE, format!("access_token_cookie={tok}"))
        .header("X-CSRF-TOKEN", "bukan-csrf-yang-benar")
        .body(Body::empty())
        .unwrap();
    let (st, b) = kirim(&a, salah).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    // flask-jwt-extended: CSRFError -> unauthorized_loader
    assert_eq!(b["error"], "Token tidak ada");
    assert_eq!(b["detail"], "CSRF double submit tokens do not match");

    let benar = Request::post("/tulis")
        .header(header::COOKIE, format!("access_token_cookie={tok}"))
        .header("X-CSRF-TOKEN", csrf_dari(&tok, &cfg))
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, benar).await.0, StatusCode::OK);
}

#[tokio::test]
async fn refresh_token_tidak_boleh_untuk_rute_access() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let req = Request::get("/lindung")
        .header(header::AUTHORIZATION, format!("Bearer {}", fx["refresh_token"].as_str().unwrap()))
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, req).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn kedaluwarsa_pesan_sama_dengan_flask() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let req = Request::get("/lindung")
        .header(header::AUTHORIZATION, format!("Bearer {}", fx["expired_token"].as_str().unwrap()))
        .body(Body::empty())
        .unwrap();
    let (st, body) = kirim(&a, req).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"], "Token kedaluwarsa, silakan login ulang");
}

#[tokio::test]
async fn role_operator_ditolak_di_rute_admin_403() {
    let fx = fixture();
    let a = app(cfg_dari(&fx));
    let req = Request::get("/admin")
        .header(header::AUTHORIZATION, format!("Bearer {}", fx["access_token"].as_str().unwrap()))
        .body(Body::empty())
        .unwrap();
    let (st, body) = kirim(&a, req).await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(body["role_anda"], "operator");
}

#[tokio::test]
async fn role_industri_selalu_ditolak() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let who = Identity { user_id: 9, username: "industri", nama: "Industri", role: "industri" };
    let (tok, _) = issue(&cfg, TokenKind::Access, &who, false);
    let a = app(cfg);
    let req = Request::get("/admin")
        .header(header::AUTHORIZATION, format!("Bearer {tok}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, req).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn refresh_cookie_dipakai_rute_refresh_dengan_csrf() {
    let fx = fixture();
    let cfg = cfg_dari(&fx);
    let tok = fx["refresh_token"].as_str().unwrap().to_string();
    let csrf = decode_token(&cfg, &tok, TokenKind::Refresh).unwrap().csrf.unwrap();
    let a = app(cfg);
    let req = Request::post("/segarkan")
        .header(header::COOKIE, format!("refresh_token_cookie={tok}"))
        .header("X-CSRF-TOKEN", csrf)
        .body(Body::empty())
        .unwrap();
    assert_eq!(kirim(&a, req).await.0, StatusCode::OK);
}

fn bearer_role(cfg: &Config, role: &'static str) -> String {
    let who = Identity { user_id: 5, username: "u", nama: "U", role };
    let (tok, _) = issue(cfg, TokenKind::Access, &who, false);
    format!("Bearer {tok}")
}

async fn status_dengan_role(path: &str, post_: bool, role: &'static str) -> (StatusCode, Value) {
    let cfg = cfg_dari(&fixture());
    let h = bearer_role(&cfg, role);
    let a = app(cfg);
    let b = if post_ { Request::post(path) } else { Request::get(path) };
    kirim(&a, b.header(header::AUTHORIZATION, h).body(Body::empty()).unwrap()).await
}

#[tokio::test]
async fn edit_required_admin_diblokir_operator_dan_superadmin_lolos() {
    let (st, body) = status_dengan_role("/ubah", true, "admin").await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "Admin tidak diizinkan mengubah atau menghapus data");
    assert_eq!(status_dengan_role("/ubah", true, "operator").await.0, StatusCode::OK);
    assert_eq!(status_dengan_role("/ubah", true, "superadmin").await.0, StatusCode::OK);
    let (st, body) = status_dengan_role("/ubah", true, "viewer").await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "Butuh minimal role operator");
    assert_eq!(status_dengan_role("/ubah", true, "industri").await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn industri_required_industri_superadmin_atau_izin() {
    assert_eq!(status_dengan_role("/industri", false, "industri").await.0, StatusCode::OK);
    assert_eq!(status_dengan_role("/industri", false, "superadmin").await.0, StatusCode::OK);
    let (st, body) = status_dengan_role("/industri", false, "operator").await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "Khusus akun industri");
}

#[test]
fn guard_global_industri_sama_dengan_flask() {
    use sipuhh_rs::guard::industri_diblokir as blok;
    assert!(blok("/api/lhp", Some("industri")));
    assert!(blok("/api/penjualan/1", Some("industri")));
    assert!(!blok("/api/industri/summary", Some("industri")));
    assert!(!blok("/api/auth/me", Some("industri")));
    assert!(!blok("/api/health", Some("industri")));
    assert!(!blok("/api/version", Some("industri")));
    assert!(!blok("/api/preview/x", Some("industri")));
    assert!(!blok("/api/lhp", Some("operator")));
    assert!(!blok("/api/lhp", None));
    assert!(!blok("/assets/app.js", Some("industri")));
}

//! Token JWT yang bentuknya sama dengan Flask-JWT-Extended 4.x (HS256).
//!
//! Klaim: fresh, iat, jti, type, sub (string), nbf, exp, csrf (hanya bila
//! dikirim lewat cookie) + klaim tambahan username/nama/role. Token yang
//! dibuat Flask dapat dibaca di sini dan sebaliknya, jadi sesi lama tetap sah
//! selama migrasi bertahap.

use crate::config::Config;
use jsonwebtoken::{
    decode, encode, errors::ErrorKind, Algorithm, DecodingKey, EncodingKey, Header, Validation,
};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenKind {
    Access,
    Refresh,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TokenKind::Access => "access",
            TokenKind::Refresh => "refresh",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Claims {
    #[serde(default)]
    pub fresh: bool,
    pub iat: u64,
    pub jti: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub sub: String,
    #[serde(default)]
    pub nbf: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub csrf: Option<String>,
    pub exp: u64,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub nama: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    /// Hanya di memori: `true` bila permintaan ini pemutaran pengajuan yang sudah disetujui
    /// (lihat persetujuan::putar). Tak pernah ditulis ke token, jadi klien tak bisa memalsukannya.
    #[serde(skip)]
    pub diputar: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum JwtError {
    Expired,
    WrongType,
    Invalid(String),
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub struct Identity<'a> {
    pub user_id: i64,
    pub username: &'a str,
    pub nama: &'a str,
    pub role: &'a str,
}

/// Buat token. `with_csrf` = true bila token juga dikirim sebagai cookie.
pub fn issue(cfg: &Config, kind: TokenKind, who: &Identity, with_csrf: bool) -> (String, Claims) {
    let iat = now();
    let ttl = match kind {
        TokenKind::Access => cfg.access_ttl_secs,
        TokenKind::Refresh => cfg.refresh_ttl_secs,
    };
    let claims = Claims {
        fresh: false,
        iat,
        jti: uuid::Uuid::new_v4().to_string(),
        kind: kind.as_str().into(),
        sub: who.user_id.to_string(),
        nbf: iat,
        csrf: with_csrf.then(random_csrf),
        exp: iat + ttl,
        username: Some(who.username.into()),
        nama: Some(who.nama.into()),
        role: Some(who.role.into()),
        diputar: false,
    };
    let token = encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(cfg.jwt_secret.as_bytes()),
    )
    .expect("encode HS256 tidak boleh gagal");
    (token, claims)
}

pub fn decode_token(cfg: &Config, token: &str, expect: TokenKind) -> Result<Claims, JwtError> {
    let mut v = Validation::new(Algorithm::HS256);
    v.validate_nbf = true;
    v.validate_aud = false;
    v.leeway = 0;
    let data = decode::<Claims>(token, &DecodingKey::from_secret(cfg.jwt_secret.as_bytes()), &v)
        .map_err(|e| match e.kind() {
            ErrorKind::ExpiredSignature => JwtError::Expired,
            _ => JwtError::Invalid(e.to_string()),
        })?;
    if data.claims.kind != expect.as_str() {
        return Err(JwtError::WrongType);
    }
    Ok(data.claims)
}

fn random_csrf() -> String {
    uuid::Uuid::new_v4().to_string()
}

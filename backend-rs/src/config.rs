//! Konfigurasi dari env — nama variabel sama dengan backend Flask (`app.py`).

#[derive(Clone, Debug)]
pub struct Config {
    pub jwt_secret: String,
    pub cookie_secure: bool,
    pub cookie_samesite: String,
    pub csrf_protect: bool,
    pub access_ttl_secs: u64,
    pub refresh_ttl_secs: u64,
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let jwt_secret = std::env::var("JWT_SECRET_KEY").unwrap_or_default();
        if jwt_secret.is_empty() {
            return Err("JWT_SECRET_KEY wajib di-set di .env — jangan pakai default!".into());
        }
        Ok(Self {
            jwt_secret,
            cookie_secure: flag("JWT_COOKIE_SECURE", false),
            cookie_samesite: std::env::var("JWT_COOKIE_SAMESITE").unwrap_or_else(|_| "Lax".into()),
            csrf_protect: flag("JWT_CSRF_PROTECT", true),
            access_ttl_secs: 8 * 3600,
            refresh_ttl_secs: 30 * 24 * 3600,
        })
    }

    /// Untuk uji: tanpa env.
    pub fn for_test(secret: &str) -> Self {
        Self {
            jwt_secret: secret.into(),
            cookie_secure: false,
            cookie_samesite: "Lax".into(),
            csrf_protect: true,
            access_ttl_secs: 8 * 3600,
            refresh_ttl_secs: 30 * 24 * 3600,
        }
    }
}

fn flag(name: &str, default: bool) -> bool {
    match std::env::var(name) {
        Ok(v) => v.eq_ignore_ascii_case("true"),
        Err(_) => default,
    }
}

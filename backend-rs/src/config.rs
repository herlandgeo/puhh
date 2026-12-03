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

/// Kunci JWT milik instalasi ini (`jwt.key` di folder data), dibuat saat pertama dijalankan. Folder tak
/// bisa ditulis → kunci sementara: sesi berakhir saat aplikasi ditutup.
pub fn kunci_jwt_lokal(dir: &std::path::Path) -> String {
    use rand::RngCore;
    let berkas = dir.join("jwt.key");
    if let Ok(k) = std::fs::read_to_string(&berkas) {
        if k.trim().len() >= 64 {
            return k.trim().to_string();
        }
    }
    let mut b = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut b);
    let k: String = b.iter().map(|x| format!("{x:02x}")).collect();
    if let Err(e) = std::fs::create_dir_all(dir).and_then(|_| std::fs::write(&berkas, &k)) {
        eprintln!("kunci JWT lokal tak tersimpan: {e}");
    }
    k
}

#[cfg(test)]
mod tests {
    #[test]
    fn kunci_jwt_lokal_tetap_dan_acak() {
        let d = |n: &str| std::env::temp_dir().join(format!("sipuhh-jwt-{}-{n}", std::process::id()));
        let (a, b) = (d("a"), d("b"));
        let k = super::kunci_jwt_lokal(&a);
        assert_eq!(k.len(), 64);
        assert_eq!(k, super::kunci_jwt_lokal(&a));
        assert_ne!(k, super::kunci_jwt_lokal(&b));
        // berkas rusak/terpotong diganti, tidak dipakai sebagai kunci lemah
        std::fs::write(a.join("jwt.key"), "x").unwrap();
        assert_eq!(super::kunci_jwt_lokal(&a).len(), 64);
        let _ = (std::fs::remove_dir_all(a), std::fs::remove_dir_all(b));
    }
}

fn flag(name: &str, default: bool) -> bool {
    match std::env::var(name) {
        Ok(v) => v.eq_ignore_ascii_case("true"),
        Err(_) => default,
    }
}

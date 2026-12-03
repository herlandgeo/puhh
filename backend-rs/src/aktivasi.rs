//! Aktivasi perangkat desktop. Installer tidak membawa kunci basis data: saat pertama dibuka (atau
//! setelah sandi Supabase diganti) sidecar menyajikan satu formulir di port aplikasi, pemilik akun
//! Supabase mengetik sandinya, sambungan diuji, lalu `DATABASE_URL` disimpan di folder data pengguna
//! Windows (`%APPDATA%\com.itci.puhh\backend\sipuhh.env`, hanya bisa dibaca pengguna itu).
//! Paling banyak `BATAS_COBA` kali salah per pembukaan aplikasi, supaya pooler Supabase tidak
//! memblokir semua sambungan (ECIRCUITBREAKER).
use axum::{extract::State, response::Html, routing::get, Form, Router};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::oneshot;

pub const BATAS_COBA: u32 = 3;

/// URL basis data TANPA sandi (`postgresql://user@host:5432/db?sslmode=require`), disematkan saat
/// build rilis lewat env `SIPUHH_DB_TANPA_SANDI`. Kosong = formulir juga meminta URL lengkap.
const TEMPLAT: Option<&str> = option_env!("SIPUHH_DB_TANPA_SANDI");

pub fn berkas() -> std::path::PathBuf {
    crate::lokasi::dir_data().join("sipuhh.env")
}

/// Penanda "Reset aktivasi" (Pengaturan, superadmin): pembukaan berikutnya selalu meminta aktivasi,
/// apa pun `sipuhh.env` yang ada (berkas di ProgramData/Program Files tak bisa dihapus tanpa hak admin).
/// Dihapus setelah aktivasi berhasil.
pub fn penanda_ulang() -> std::path::PathBuf {
    crate::lokasi::dir_data().join("aktivasi_ulang")
}

/// `postgresql://user@host…` + sandi → `postgresql://user:<sandi ter-encode>@host…`.
pub fn susun_url(templat: &str, sandi: &str) -> Option<String> {
    let (skema, sisa) = templat.trim().split_once("://")?;
    let (user, host) = sisa.split_once('@')?;
    if user.is_empty() || user.contains(':') || host.is_empty() {
        return None;
    }
    let enc: String = sandi
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    Some(format!("{skema}://{user}:{enc}@{host}"))
}

/// Perlu aktivasi? `Some(alasan)` bila belum ada URL atau sandinya DITOLAK server (28P01).
/// Galat lain (offline, blokir sementara) = jalan terus seperti biasa, supaya mode offline tetap ada.
pub async fn perlu(url: Option<&str>) -> Option<&'static str> {
    if penanda_ulang().exists() {
        return Some("Aktivasi diulang. Masukkan data basis data.");
    }
    let Some(url) = url.filter(|u| !u.trim().is_empty()) else {
        return Some("Komputer ini belum diaktifkan.");
    };
    use sqlx::Connection;
    match tokio::time::timeout(Duration::from_secs(10), sqlx::PgConnection::connect(url)).await {
        Ok(Err(sqlx::Error::Database(e))) if e.code().as_deref() == Some("28P01") => {
            Some("Sandi basis data sudah diganti. Masukkan sandi yang baru.")
        }
        Ok(Ok(c)) => {
            let _ = c.close().await;
            None
        }
        _ => None,
    }
}

struct Keadaan {
    alasan: &'static str,
    coba: u32,
    kirim: Option<oneshot::Sender<String>>,
}
type Bersama = Arc<Mutex<Keadaan>>;

#[derive(serde::Deserialize)]
struct Isian {
    sandi: String,
    #[serde(default)]
    url: String,
}

/// Sajikan formulir aktivasi di `addr` sampai berhasil; kembalikan `DATABASE_URL` yang sudah diuji
/// dan disimpan. Port dilepas sebelum kembali, jadi server utama bisa langsung memakainya.
pub async fn jalankan(addr: SocketAddr, alasan: &'static str) -> String {
    let (kirim, terima) = oneshot::channel();
    let st: Bersama = Arc::new(Mutex::new(Keadaan { alasan, coba: 0, kirim: Some(kirim) }));
    let app = Router::new()
        .route("/aktivasi", get(halaman).post(simpan))
        .fallback(get(halaman))
        .with_state(st);
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind port aktivasi");
    println!("mode aktivasi di http://{addr}");
    let (henti, tunggu_henti) = oneshot::channel::<()>();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = tunggu_henti.await;
            })
            .await;
    });
    let url = terima.await.expect("aktivasi berhenti");
    let _ = henti.send(());
    let _ = server.await;
    url
}

async fn halaman(State(st): State<Bersama>) -> Html<String> {
    let (alasan, coba) = {
        let k = st.lock().unwrap_or_else(|e| e.into_inner());
        (k.alasan, k.coba)
    };
    Html(formulir(alasan, None, coba))
}

async fn simpan(State(st): State<Bersama>, Form(isi): Form<Isian>) -> Html<String> {
    let (alasan, coba) = {
        let k = st.lock().unwrap_or_else(|e| e.into_inner());
        (k.alasan, k.coba)
    };
    if coba >= BATAS_COBA {
        return Html(formulir(alasan, None, coba));
    }
    let templat = TEMPLAT.map(str::to_string).unwrap_or(isi.url);
    let Some(url) = susun_url(&templat, &isi.sandi).filter(|_| !isi.sandi.is_empty()) else {
        return Html(formulir(alasan, Some("Isian belum lengkap atau alamat basis data tidak dikenali."), coba));
    };
    use sqlx::Connection;
    let hasil = tokio::time::timeout(Duration::from_secs(15), sqlx::PgConnection::connect(&url)).await;
    let galat = match hasil {
        Ok(Ok(c)) => {
            let _ = c.close().await;
            None
        }
        Ok(Err(sqlx::Error::Database(e))) if e.code().as_deref() == Some("28P01") => Some("Sandi salah.".to_string()),
        Ok(Err(e)) => Some(format!("Gagal tersambung: {}", ringkas(&e.to_string()))),
        Err(_) => Some("Gagal tersambung: waktu habis. Periksa internet.".to_string()),
    };
    if let Some(g) = galat {
        let mut k = st.lock().unwrap_or_else(|e| e.into_inner());
        k.coba += 1;
        return Html(formulir(alasan, Some(&g), k.coba));
    }
    let tulis = std::fs::create_dir_all(crate::lokasi::dir_data())
        .and_then(|_| std::fs::write(berkas(), format!("DATABASE_URL={url}\nJWT_COOKIE_SECURE=false\n")));
    if let Err(e) = tulis {
        return Html(formulir(alasan, Some(&format!("Sandi benar, tetapi gagal menyimpan: {e}")), coba));
    }
    let _ = std::fs::remove_file(penanda_ulang());
    if let Some(k) = st.lock().unwrap_or_else(|e| e.into_inner()).kirim.take() {
        let _ = k.send(url);
    }
    Html(halaman_html(
        "<h2>Aktivasi berhasil</h2><p>Aplikasi sedang dimulai…</p><script>setTimeout(function(){location.href='/'},2500)</script>",
    ))
}

/// Pesan galat tanpa alamat/sandi (URL tak pernah ditampilkan).
fn ringkas(s: &str) -> String {
    let s = s.split("://").next().unwrap_or(s);
    s.chars().take(180).collect()
}

fn formulir(alasan: &str, galat: Option<&str>, coba: u32) -> String {
    use crate::pratinjau_docx::esc;
    if coba >= BATAS_COBA {
        return halaman_html(&format!(
            "<h2>Aktivasi dikunci</h2><p>Sudah {BATAS_COBA} kali gagal. Tutup aplikasi, pastikan sandinya benar, lalu buka lagi.</p>"
        ));
    }
    let pesan = galat.map(|g| format!("<p class=g>{} (sisa {} kali)</p>", esc(g), BATAS_COBA - coba)).unwrap_or_default();
    let kolom_url = if TEMPLAT.is_none() {
        "<label>Alamat basis data tanpa sandi<input name=url required placeholder=\"postgresql://user@host:5432/postgres?sslmode=require\"></label>"
    } else {
        ""
    };
    halaman_html(&format!(
        "<h2>Aktivasi perangkat</h2><p>{}</p><p class=k>Hanya untuk pemilik akun basis data (Supabase). Sandi diuji lalu disimpan di akun Windows ini saja.</p>{pesan}\
         <form method=post action=/aktivasi>{kolom_url}<label>Sandi basis data<input name=sandi type=password required autofocus autocomplete=off></label><button>Aktifkan</button></form>",
        esc(alasan)
    ))
}

fn halaman_html(isi: &str) -> String {
    format!(
        "<!doctype html><html lang=id><head><meta charset=utf-8><title>PUHH&amp;IN</title><style>\
         body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,sans-serif;background:#eef1f5;color:#1e293b}}\
         main{{background:#fff;border:1px solid #d9e0e8;border-radius:6px;padding:28px 32px;width:420px}}\
         h2{{margin:0 0 8px;color:#1e3a5f}}.k{{font-size:13px;color:#64748b}}.g{{color:#b91c1c}}\
         label{{display:block;margin:14px 0 4px;font-size:13px}}input{{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:7px 9px;border:1px solid #cbd5e1;border-radius:5px}}\
         button{{margin-top:16px;width:100%;padding:8px;border:0;border-radius:5px;background:#1e3a5f;color:#fff;cursor:pointer}}\
         </style></head><body><main>{isi}</main></body></html>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn susun_url_menyisipkan_sandi_ter_encode() {
        let t = "postgresql://postgres.abc@host.pooler.supabase.com:5432/postgres?sslmode=require";
        assert_eq!(
            susun_url(t, "Ab#1@x/9").unwrap(),
            "postgresql://postgres.abc:Ab%231%40x%2F9@host.pooler.supabase.com:5432/postgres?sslmode=require"
        );
        assert!(susun_url("postgresql://u:sudah@host/db", "x").is_none());
        assert!(susun_url("bukan-url", "x").is_none());
    }

    #[test]
    fn ringkas_membuang_url() {
        assert!(!ringkas("error connecting to postgresql://u:rahasia@h").contains("rahasia"));
    }
}

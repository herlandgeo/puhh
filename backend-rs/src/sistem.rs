//! Rute sistem di `app.py`: `/api/ping`, `/api/health`, `/api/health/rinci`, `/api/version`,
//! `/api/status`, dan `/api/update-check` (cek rilis GitHub dari server).

use crate::auth::AppState;
use crate::db;
use crate::guard::AuthUser;
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub const APP_VERSION: &str = "3.0.17";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/ping", get(ping))
        .route("/api/health", get(health))
        .route("/api/health/rinci", get(health_rinci))
        .route("/api/version", get(versi))
        .route("/api/status", get(status))
        .route("/api/update-check", get(update_check))
        .route("/api/sistem/buka-tautan", axum::routing::post(buka_tautan))
        .route("/api/sistem/buka-berkas", axum::routing::post(buka_berkas))
        .route("/api/sistem/unduh-pembaruan", get(unduh_pembaruan))
        .route("/api/sistem/aktivasi", get(aktivasi_info).post(reset_aktivasi))
}

/// Desktop saja (web → 404, tombol Reset aktivasi disembunyikan).
async fn aktivasi_info(_u: AuthUser) -> Response {
    if !desktop() {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Hanya untuk aplikasi desktop" }));
    }
    jawab(StatusCode::OK, json!({ "desktop": true, "diulang": crate::aktivasi::penanda_ulang().exists() }))
}

/// Reset aktivasi komputer ini: pembukaan berikutnya meminta alamat/sandi basis data lagi
/// (`aktivasi::perlu`). Superadmin saja: setelah ini aplikasi tak bisa dipakai tanpa sandi.
async fn reset_aktivasi(u: AuthUser) -> Response {
    if !desktop() {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Hanya untuk aplikasi desktop" }));
    }
    if let Err(e) = u.butuh_role("superadmin") {
        return e.into_response();
    }
    let p = crate::aktivasi::penanda_ulang();
    match p.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::write(&p, b"1")) {
        Ok(()) => jawab(StatusCode::OK, json!({ "ok": true })),
        Err(e) => jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": format!("Gagal menyimpan penanda: {e}") })),
    }
}

/// Berjalan sebagai sidecar desktop Tauri.
pub fn desktop() -> bool {
    std::env::var("SIPUHH_PARENT_PID").is_ok_and(|v| !v.trim().is_empty())
}

/// Aplikasi desktop: buka tautan https di peramban bawaan Windows. WebView Tauri mengabaikan
/// `target="_blank"` dan halaman (dimuat dari 127.0.0.1) tak punya akses API Tauri, jadi sidecar —
/// yang berjalan di komputer pengguna sendiri — yang membukanya. Hanya aktif bila backend dijalankan
/// sebagai sidecar desktop (`SIPUHH_PARENT_PID`); di server (HF/container) → 404 dan peramban
/// membuka tautannya sendiri (`window.open`).
async fn buka_tautan(_u: AuthUser, Json(b): Json<Value>) -> Response {
    if !desktop() {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Hanya untuk aplikasi desktop" }));
    }
    let url = b.get("url").and_then(Value::as_str).unwrap_or("").trim();
    if !tautan_aman(url) {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Tautan harus https://" }));
    }
    match buka_di_peramban(url) {
        Ok(()) => jawab(StatusCode::OK, json!({ "ok": true })),
        Err(e) => jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": format!("Gagal membuka peramban: {e}") })),
    }
}

/// Pratinjau dari plugin (mis. HTML Pemasaran, PDF) dibuka di peramban pemakai. WebView desktop tak
/// membuka blob lewat \`window.open\`, jadi berkasnya disimpan di folder data lalu dibuka penangan
/// berkas sistem. Hanya desktop (\`SIPUHH_PARENT_PID\`), seperti \`buka_tautan\`; di web → 404.
async fn buka_berkas(_u: AuthUser, Json(b): Json<Value>) -> Response {
    use base64::Engine as _;
    if !desktop() {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Hanya untuk aplikasi desktop" }));
    }
    let Some(ext) = ekstensi_pratinjau(b.get("tipe").and_then(Value::as_str).unwrap_or("")) else {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Jenis berkas tidak didukung" }));
    };
    let isi: Vec<u8> = match (b.get("teks").and_then(Value::as_str), b.get("base64").and_then(Value::as_str)) {
        (Some(t), _) => t.as_bytes().to_vec(),
        (None, Some(x)) => match base64::engine::general_purpose::STANDARD.decode(x) {
            Ok(v) => v,
            Err(_) => return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Isi berkas tidak valid" })),
        },
        _ => return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Isi berkas kosong" })),
    };
    if isi.is_empty() || isi.len() > 30 * 1024 * 1024 {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Ukuran berkas tidak valid" }));
    }
    let dir = crate::lokasi::dir_data().join("pratinjau");
    let milidetik = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = dir.join(format!("pratinjau-{milidetik}.{ext}"));
    if let Err(e) = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&path, &isi)) {
        return jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": format!("Gagal menyimpan pratinjau: {e}") }));
    }
    match buka_di_peramban(&path.to_string_lossy()) {
        Ok(()) => jawab(StatusCode::OK, json!({ "ok": true })),
        Err(e) => jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": format!("Gagal membuka pratinjau: {e}") })),
    }
}

/// Jenis berkas pratinjau yang boleh dibuka (tipe MIME → ekstensi).
fn ekstensi_pratinjau(tipe: &str) -> Option<&'static str> {
    match tipe.split(';').next().unwrap_or("").trim() {
        "text/html" => Some("html"),
        "application/pdf" => Some("pdf"),
        _ => None,
    }
}

/// Hanya https tanpa spasi/tanda kutip/karakter kendali (tak bisa menjadi perintah atau berkas lokal).
fn tautan_aman(url: &str) -> bool {
    url.len() <= 2048
        && url.starts_with("https://")
        && url.len() > "https://".len()
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"' || c == '\'' || c == '`')
}

#[cfg(target_os = "windows")]
fn buka_di_peramban(url: &str) -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // rundll32 url.dll: tanpa cmd.exe, jadi '&' di URL tidak ditafsirkan sebagai pemisah perintah.
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
}

#[cfg(not(target_os = "windows"))]
fn buka_di_peramban(url: &str) -> std::io::Result<()> {
    std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }).arg(url).spawn().map(|_| ())
}

#[cfg(test)]
mod uji_tautan {
    use super::tautan_aman;
    #[test]
    fn installer_berkunci_ditolak() {
        for t in ["v3.0.6", "3.0.5", "v3.0.3_", "", "rilis"] {
            assert!(super::memuat_kunci(t), "{t}");
        }
        assert!(!super::memuat_kunci("v3.0.7") && !super::memuat_kunci("v3.1.0") && !super::memuat_kunci("v4.0.0"));
    }

    #[test]
    fn hanya_https_bersih() {
        assert!(tautan_aman("https://github.com/o/r/releases/download/v3.0.3/PUHH&IN_3.0.3_x64-setup.exe"));
        assert!(!tautan_aman("http://contoh.com"));
        assert!(!tautan_aman("file:///C:/Windows/system32/calc.exe"));
        assert!(!tautan_aman("https://a.com\" & calc"));
        assert!(!tautan_aman("https://"));
    }
}

#[cfg(test)]
mod uji_pemasang {
    use super::{cari_aset, AKHIRAN_PEMASANG};
    use serde_json::{json, Value};
    #[test]
    fn pilih_pemasang_bukan_apk() {
        let rel = json!({ "assets": [
            { "name": "app.apk", "url": "a" },
            { "name": "PUHH.IN_3.0.5_x64-setup.exe", "url": "b" },
        ] });
        assert_eq!(cari_aset(&rel, AKHIRAN_PEMASANG).and_then(|a| a.get("url")).and_then(Value::as_str), Some("b"));
        assert!(cari_aset(&json!({ "assets": [] }), AKHIRAN_PEMASANG).is_none());
    }
}

fn jawab(status: StatusCode, v: Value) -> Response {
    (status, Json(v)).into_response()
}

/// `round(x, 1)` Python.
fn bulat1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

/// Terakhir kali basis data menjawab. Rute ini publik: tanpa singgahan, siapa pun bisa menghabiskan pool.
static SEHAT: Mutex<Option<std::time::Instant>> = Mutex::new(None);

fn baru_saja_sehat() -> bool {
    SEHAT.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() < Duration::from_secs(5))
}

/// Publik: hanya status, tanpa angka usaha (jumlah batang/penjualan) dan tanpa nama berkas.
/// Pemantauan cukup tahu server & basis data hidup; rincian hanya lewat jalur berotentikasi.
async fn ping(State(s): State<AppState>) -> Response {
    if baru_saja_sehat() {
        return jawab(StatusCode::OK, json!({ "status": "ok", "db": "PostgreSQL", "version": "3.0" }));
    }
    match db::semua(&s.pool, sqlx::query("SELECT 1 AS ok")).await {
        Ok(_) => {
            *SEHAT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
            jawab(StatusCode::OK, json!({ "status": "ok", "db": "PostgreSQL", "version": "3.0" }))
        }
        Err(e) => {
            eprintln!("ping gagal: {e:?}");
            jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "status": "error" }))
        }
    }
}

async fn health(State(s): State<AppState>) -> Response {
    if baru_saja_sehat() {
        let ts = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S%.6f+00:00").to_string();
        return jawab(StatusCode::OK, json!({ "status": "ok", "db": "connected", "ts": ts }));
    }
    match sqlx::query("SELECT NOW() AS ts").fetch_one(&s.pool).await {
        Ok(row) => {
            use sqlx::Row;
            let ts: chrono::DateTime<chrono::Utc> = row.get("ts");
            *SEHAT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
            let ts = ts.format("%Y-%m-%d %H:%M:%S%.6f+00:00").to_string();
            jawab(StatusCode::OK, json!({ "status": "ok", "db": "connected", "ts": ts }))
        }
        Err(e) => {
            eprintln!("health gagal: {e}");
            jawab(StatusCode::SERVICE_UNAVAILABLE, json!({ "status": "error", "db": "gagal" }))
        }
    }
}

/// Berkas `*.sql.gz` terbaru lebih dulu di `dasar` dan `dasar/sipuhh`.
fn berkas_backup(dasar: &str) -> Vec<(std::path::PathBuf, SystemTime, u64)> {
    let mut semua = Vec::new();
    for dir in [std::path::PathBuf::from(dasar), std::path::Path::new(dasar).join("sipuhh")] {
        let Ok(isi) = std::fs::read_dir(&dir) else { continue };
        for e in isi.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("gz") && p.to_string_lossy().ends_with(".sql.gz") {
                if let Ok(m) = e.metadata() {
                    semua.push((p, m.modified().unwrap_or(UNIX_EPOCH), m.len()));
                }
            }
        }
    }
    semua.sort_by(|a, b| b.1.cmp(&a.1));
    semua
}

/// Rincian kesehatan: hanya untuk pengguna yang sudah login (tidak lagi publik).
async fn health_rinci(_u: AuthUser, State(s): State<AppState>) -> Response {
    let mut hasil = json!({ "status": "ok", "waktu": crate::db::sekarang_wita().format("%Y-%m-%dT%H:%M:%S").to_string() });

    match db::semua(&s.pool, sqlx::query("SELECT 1 AS ok")).await {
        Ok(_) => hasil["basis_data"] = json!({ "status": "ok" }),
        Err(e) => {
            hasil["status"] = json!("gangguan");
            let pesan: String = format!("{e:?}").chars().take(200).collect();
            hasil["basis_data"] = json!({ "status": "gagal", "pesan": pesan });
        }
    }

    // backup dianggap basi bila berkas terbarunya lebih tua dari 36 jam
    let dasar = std::env::var("BACKUP_DIR").unwrap_or_else(|_| "/backup".to_string());
    let berkas = berkas_backup(&dasar);
    if let Some((_, waktu, _)) = berkas.first() {
        let umur_jam = SystemTime::now().duration_since(*waktu).map(|d| d.as_secs_f64()).unwrap_or(0.0) / 3600.0;
        hasil["backup"] = json!({
            "status": if umur_jam <= 36.0 { "ok" } else { "basi" },
            "umur_jam": bulat1(umur_jam),
            "jumlah_tersimpan": berkas.len(),
        });
        if umur_jam > 36.0 {
            hasil["status"] = json!("gangguan");
        }
    } else {
        hasil["backup"] = json!({ "status": "kosong" });
        hasil["status"] = json!("gangguan");
    }

    let kode = if hasil["status"] == "ok" { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    jawab(kode, hasil)
}

/// Publik: tidak memuat repo/token GitHub.
async fn versi() -> Response {
    jawab(StatusCode::OK, json!({ "app": "PUHH&IN", "version": APP_VERSION, "company": "PT. ITCI Kartika Utama" }))
}

/// Ringan: dipakai frontend untuk deteksi online/offline.
async fn status() -> Response {
    jawab(StatusCode::OK, json!({ "online": true, "ts": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6f").to_string() }))
}

// ── cek pembaruan (GitHub Releases) ────────────────────────

const UPDATE_TTL: f64 = 6.0 * 3600.0;

static CACHE_UPDATE: OnceLock<Mutex<(f64, Option<Value>)>> = OnceLock::new();

fn sekarang() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

/// `_angka_versi`: "v3.0.1-beta" → (3, 0, 1); bagian tanpa angka = 0.
fn angka_versi(v: &str) -> (u32, u32, u32) {
    let mut h = [0u32; 3];
    for (i, b) in v.trim_start_matches(['v', 'V']).split('.').take(3).enumerate() {
        let digit: String = b.chars().filter(|c| c.is_ascii_digit()).collect();
        h[i] = digit.parse().unwrap_or(0);
    }
    (h[0], h[1], h[2])
}

/// "owner/repo" dari URL GitHub atau bentuk pendek; kosong bila tidak dikenali.
fn nama_repo(cfg: &str) -> String {
    let bersih = cfg.replace(".git", "");
    if let Some(i) = bersih.find("github.com/") {
        let sisa = &bersih[i + "github.com/".len()..];
        let mut bagian = sisa.split('/');
        if let (Some(a), Some(b)) = (bagian.next(), bagian.next()) {
            if !a.is_empty() && !b.is_empty() {
                return format!("{a}/{b}");
            }
        }
    }
    let ok = cfg.matches('/').count() == 1
        && !cfg.chars().any(char::is_whitespace)
        && cfg.split('/').all(|x| !x.is_empty());
    if ok { cfg.to_string() } else { String::new() }
}

/// Rilis terbaru dari GitHub + token (bila diisi). `None` = repo belum diisi di Pengaturan.
async fn ambil_rilis(s: &AppState) -> Result<Option<(Value, Option<String>)>, String> {
    let rows = db::semua(&s.pool, sqlx::query("SELECT key, value FROM t_app_config WHERE key IN ('github_repo','github_token')"))
        .await
        .map_err(|e| format!("{e:?}"))?;
    let cfg: HashMap<String, String> = rows
        .iter()
        .map(|r| {
            (
                r.get("key").and_then(Value::as_str).unwrap_or("").to_string(),
                r.get("value").and_then(Value::as_str).unwrap_or("").trim().to_string(),
            )
        })
        .collect();
    let repo = nama_repo(cfg.get("github_repo").map_or("", String::as_str));
    if repo.is_empty() {
        return Ok(None);
    }
    let token = cfg.get("github_token").filter(|t| !t.is_empty()).cloned();
    let klien = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let mut req = klien
        .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "PUHH-IN");
    if let Some(t) = &token {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let rel: Value = serde_json::from_slice(&resp.bytes().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(Some((rel, token)))
}

/// Aset pertama rilis yang namanya berakhiran salah satu `akhiran`.
fn cari_aset<'a>(rel: &'a Value, akhiran: &[&str]) -> Option<&'a Value> {
    rel.get("assets").and_then(Value::as_array)?.iter().find(|a| {
        let n = a.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase();
        akhiran.iter().any(|x| n.ends_with(x))
    })
}

const AKHIRAN_PEMASANG: &[&str] = &["-setup.exe", ".msi"];
/// Tautan unduhan lewat server (bukan GitHub): repo privat tak bisa diunduh peramban tanpa login.
const UNDUH_PEMASANG: &str = "/api/sistem/unduh-pembaruan";

async fn cari_rilis_terbaru(s: &AppState) -> Result<Option<Value>, String> {
    let Some((rel, _)) = ambil_rilis(s).await? else { return Ok(None) };
    let tag = rel.get("tag_name").and_then(Value::as_str).unwrap_or("");
    let nama = rel.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or(tag);
    let catatan: String = rel.get("body").and_then(Value::as_str).unwrap_or("").chars().take(600).collect();
    Ok(Some(json!({
        "versi": tag.trim_start_matches(['v', 'V']),
        "nama": nama,
        "url": rel.get("html_url"),
        "catatan": catatan,
        "unduh_windows": cari_aset(&rel, AKHIRAN_PEMASANG).map(|_| UNDUH_PEMASANG),
        "unduh_android": cari_aset(&rel, &[".apk"]).and_then(|a| a.get("browser_download_url")).cloned(),
    })))
}

/// Unduh berkas aset dari API GitHub (`url` aset, bukan `browser_download_url`) dengan token.
async fn unduh_aset(api_url: &str, token: Option<&str>) -> Result<Vec<u8>, String> {
    let klien = reqwest::Client::builder().timeout(Duration::from_secs(120)).build().map_err(|e| e.to_string())?;
    let mut req = klien
        .get(api_url)
        .header("Accept", "application/octet-stream")
        .header("User-Agent", "PUHH-IN");
    if let Some(t) = token {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    Ok(resp.bytes().await.map_err(|e| e.to_string())?.to_vec())
}

/// Installer sampai 3.0.6 memuat kunci basis data & JWT: jangan pernah dibagikan lewat server.
/// Versi yang tak terbaca (0.0.0) ikut ditolak.
fn memuat_kunci(tag: &str) -> bool {
    angka_versi(tag) <= (3, 0, 6)
}

/// Berkas pemasang rilis terbaru, diteruskan server ke pengguna yang sudah login.
/// Token GitHub tetap di server; peramban tidak pernah menerimanya.
async fn unduh_pembaruan(_u: AuthUser, State(s): State<AppState>) -> Response {
    let (rel, token) = match ambil_rilis(&s).await {
        Ok(Some(x)) => x,
        Ok(None) => return jawab(StatusCode::NOT_FOUND, json!({ "error": "Repo GitHub belum diisi di Pengaturan → Update Otomatis" })),
        Err(e) => {
            eprintln!("unduh-pembaruan gagal: {e}");
            return jawab(StatusCode::BAD_GATEWAY, json!({ "error": alasan_gagal(&e) }));
        }
    };
    if memuat_kunci(rel.get("tag_name").and_then(Value::as_str).unwrap_or("")) {
        return jawab(StatusCode::FORBIDDEN, json!({ "error": "Rilis ini tidak dibagikan lagi karena alasan keamanan. Hubungi administrator." }));
    }
    let Some(aset) = cari_aset(&rel, AKHIRAN_PEMASANG) else {
        return jawab(StatusCode::NOT_FOUND, json!({ "error": "Rilis terbaru belum melampirkan berkas pemasang" }));
    };
    let (Some(api_url), Some(nama)) = (aset.get("url").and_then(Value::as_str), aset.get("name").and_then(Value::as_str)) else {
        return jawab(StatusCode::BAD_GATEWAY, json!({ "error": "Data aset rilis tidak lengkap" }));
    };
    let isi = match unduh_aset(api_url, token.as_deref()).await {
        Ok(isi) => isi,
        Err(e) => {
            eprintln!("unduh-pembaruan gagal: {e}");
            return jawab(StatusCode::BAD_GATEWAY, json!({ "error": alasan_gagal(&e) }));
        }
    };
    let nama: String = nama.chars().filter(|c| c.is_ascii() && !c.is_control() && *c != '"').collect();
    (
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{nama}\"")),
        ],
        isi,
    )
        .into_response()
}

/// Ada versi lebih baru di GitHub Releases? Hasil disimpan 6 jam di memori server.
async fn update_check(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Response {
    let tembolok = CACHE_UPDATE.get_or_init(|| Mutex::new((0.0, None)));
    let (ts, ada) = {
        let g = tembolok.lock().unwrap();
        (g.0, g.1.clone())
    };
    let skrg = sekarang();
    let segar = a.get("segar").is_some_and(|v| v == "1");
    // Alasan gagal hanya dikirim pada cek manual (`segar=1`, tombol di Pengaturan).
    let mut galat: Option<String> = None;
    let data = if ada.is_none() || skrg - ts > UPDATE_TTL || segar {
        let baru = match cari_rilis_terbaru(&s).await {
            Ok(Some(v)) => v,
            Ok(None) => {
                galat = Some("Repo GitHub belum diisi di Pengaturan → Update Otomatis".into());
                json!({})
            }
            Err(e) => {
                eprintln!("update-check gagal: {e}");
                galat = Some(alasan_gagal(&e));
                ada.unwrap_or_else(|| json!({}))
            }
        };
        *tembolok.lock().unwrap() = (skrg, Some(baru.clone()));
        baru
    } else {
        ada.unwrap_or_else(|| json!({}))
    };
    let versi = data.get("versi").and_then(Value::as_str).unwrap_or("");
    let ada_baru = !versi.is_empty() && angka_versi(versi) > angka_versi(APP_VERSION);
    let mut jawaban = json!({ "terpasang": APP_VERSION, "ada_pembaruan": ada_baru });
    if data.as_object().is_some_and(|o| !o.is_empty()) {
        jawaban["terbaru"] = data;
    }
    if let Some(g) = galat.filter(|_| segar) {
        jawaban["galat"] = json!(g);
    }
    jawab(StatusCode::OK, jawaban)
}

/// Pesan galat GitHub yang bisa dipahami pengguna.
fn alasan_gagal(e: &str) -> String {
    if e.contains("HTTP 404") {
        "Repo tidak ditemukan atau belum ada rilis yang diterbitkan (Draft/Pre-release tidak dihitung). Repo privat butuh token.".into()
    } else if e.contains("HTTP 401") {
        "Token GitHub tidak valid atau kedaluwarsa".into()
    } else if e.contains("HTTP 403") {
        "Akses GitHub ditolak atau batas permintaan API tercapai - coba lagi nanti".into()
    } else {
        format!("Gagal menghubungi GitHub: {e}")
    }
}

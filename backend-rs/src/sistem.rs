//! Rute sistem di `app.py`: `/api/ping`, `/api/health`, `/api/health/rinci`, `/api/version`,
//! `/api/status`, dan `/api/update-check` (cek rilis GitHub dari server).

use crate::auth::AppState;
use crate::db;
use crate::guard::AuthUser;
use axum::{
    extract::{Query, State},
    http::StatusCode,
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

pub const APP_VERSION: &str = "3.0.2";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/ping", get(ping))
        .route("/api/health", get(health))
        .route("/api/health/rinci", get(health_rinci))
        .route("/api/version", get(versi))
        .route("/api/status", get(status))
        .route("/api/update-check", get(update_check))
}

fn jawab(status: StatusCode, v: Value) -> Response {
    (status, Json(v)).into_response()
}

/// `round(x, 1)` Python.
fn bulat1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

async fn ping(State(s): State<AppState>) -> Response {
    match db::semua(&s.pool, sqlx::query("SELECT COUNT(*) AS n FROM t_lhp_batang")).await {
        Ok(r) => {
            let n = r.first().and_then(|m| m.get("n")).cloned().unwrap_or(Value::Null);
            jawab(StatusCode::OK, json!({ "status": "ok", "db": "PostgreSQL", "total_batang": n, "version": "3.0" }))
        }
        Err(e) => jawab(StatusCode::INTERNAL_SERVER_ERROR, json!({ "status": "error", "detail": format!("{e:?}") })),
    }
}

async fn health(State(s): State<AppState>) -> Response {
    let hasil = sqlx::query("SELECT NOW() AS ts, COUNT(*) AS batang FROM t_lhp_batang").fetch_one(&s.pool).await;
    match hasil {
        Ok(row) => {
            use sqlx::Row;
            let ts: chrono::DateTime<chrono::Utc> = row.get("ts");
            let batang: i64 = row.get("batang");
            // str(datetime) Python: spasi sebagai pemisah, mikrodetik, zona +00:00
            let ts = ts.format("%Y-%m-%d %H:%M:%S%.6f+00:00").to_string();
            let induk = std::env::var("SIPUHH_INDUK_DIAWASI").ok();
            jawab(StatusCode::OK, json!({ "status": "ok", "db": "connected", "batang": batang, "ts": ts, "induk_diawasi": induk }))
        }
        Err(e) => jawab(StatusCode::SERVICE_UNAVAILABLE, json!({ "status": "error", "db": e.to_string() })),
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

async fn health_rinci(State(s): State<AppState>) -> Response {
    let mut hasil = json!({ "status": "ok", "waktu": chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string() });

    let r = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT (SELECT COUNT(*) FROM t_lhp_batang) AS batang, (SELECT COUNT(*) FROM t_penjualan) AS penjualan,
                    (SELECT MAX(tanggal_skshhk)::text FROM t_penjualan) AS jual_terakhir",
        ),
    )
    .await;
    match r {
        Ok(rows) => {
            let m = rows.first().cloned().unwrap_or_default();
            hasil["basis_data"] = json!({
                "status": "ok",
                "batang": m.get("batang"),
                "penjualan": m.get("penjualan"),
                "penjualan_terakhir": m.get("jual_terakhir").and_then(Value::as_str).unwrap_or(""),
            });
        }
        Err(e) => {
            hasil["status"] = json!("gangguan");
            let pesan: String = format!("{e:?}").chars().take(200).collect();
            hasil["basis_data"] = json!({ "status": "gagal", "pesan": pesan });
        }
    }

    // backup dianggap basi bila berkas terbarunya lebih tua dari 36 jam
    let dasar = std::env::var("BACKUP_DIR").unwrap_or_else(|_| "/backup".to_string());
    let berkas = berkas_backup(&dasar);
    if let Some((jalur, waktu, ukuran)) = berkas.first() {
        let umur_jam = SystemTime::now().duration_since(*waktu).map(|d| d.as_secs_f64()).unwrap_or(0.0) / 3600.0;
        hasil["backup"] = json!({
            "status": if umur_jam <= 36.0 { "ok" } else { "basi" },
            "berkas": jalur.file_name().and_then(|n| n.to_str()).unwrap_or(""),
            "umur_jam": bulat1(umur_jam),
            "ukuran_mb": bulat1(*ukuran as f64 / 1048576.0),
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
    jawab(StatusCode::OK, json!({ "app": "SIPUHH", "version": APP_VERSION, "company": "PT. ITCI Kartika Utama" }))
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

async fn cari_rilis_terbaru(s: &AppState) -> Result<Option<Value>, String> {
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
    let klien = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().map_err(|e| e.to_string())?;
    let mut req = klien
        .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "PUHH-IN");
    if let Some(t) = cfg.get("github_token").filter(|t| !t.is_empty()) {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let rel: Value = serde_json::from_slice(&resp.bytes().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let aset = rel.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
    let cari = |akhiran: &[&str]| -> Option<String> {
        aset.iter()
            .find(|a| {
                let n = a.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase();
                akhiran.iter().any(|x| n.ends_with(x))
            })
            .and_then(|a| a.get("browser_download_url").and_then(Value::as_str).map(String::from))
    };
    let tag = rel.get("tag_name").and_then(Value::as_str).unwrap_or("");
    let nama = rel.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or(tag);
    let catatan: String = rel.get("body").and_then(Value::as_str).unwrap_or("").chars().take(600).collect();
    Ok(Some(json!({
        "versi": tag.trim_start_matches(['v', 'V']),
        "nama": nama,
        "url": rel.get("html_url"),
        "catatan": catatan,
        "unduh_windows": cari(&["-setup.exe", ".msi"]),
        "unduh_android": cari(&[".apk"]),
    })))
}

/// Ada versi lebih baru di GitHub Releases? Hasil disimpan 6 jam di memori server.
async fn update_check(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Response {
    let tembolok = CACHE_UPDATE.get_or_init(|| Mutex::new((0.0, None)));
    let (ts, ada) = {
        let g = tembolok.lock().unwrap();
        (g.0, g.1.clone())
    };
    let skrg = sekarang();
    let data = if ada.is_none() || skrg - ts > UPDATE_TTL || a.get("segar").is_some_and(|v| v == "1") {
        let baru = match cari_rilis_terbaru(&s).await {
            Ok(v) => v.unwrap_or_else(|| json!({})),
            Err(e) => {
                eprintln!("update-check gagal: {e}");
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
    jawab(StatusCode::OK, jawaban)
}

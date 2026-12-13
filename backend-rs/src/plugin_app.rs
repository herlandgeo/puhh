//! Plugin aplikasi = berkas paket `.puhhplugin` (ZIP) yang dipasang superadmin dari layar
//! Pengaturan → Plugin Aplikasi, lalu hanya tampil untuk user yang DIBERI IZIN.
//!
//! Isi paket:
//!   * `manifest.json` — `{id, nama, versi, pembuat?, deskripsi?, layanan:[…]}`;
//!   * `index.html`    — SATU berkas mandiri (JS/CSS di dalamnya, hasil build TypeScript).
//!
//! Plugin TIDAK membawa kode server. Halamannya dijalankan di iframe `sandbox` (asal-usul buram,
//! tanpa akses token/cookie) dengan CSP `connect-src 'none'`, sehingga satu-satunya jalan ke data
//! adalah layanan bawaan aplikasi (`plugin_host.rs`) lewat `postMessage`, dan hanya layanan yang
//! tercantum di `manifest.layanan` (ditampilkan ke superadmin sebelum memasang).
//!
//! Paket disimpan di PostgreSQL (`m_plugin_app.paket`) supaya semua komputer mendapatkannya; salinan
//! halaman disimpan di folder data (`plugins/<id>.json`) agar plugin tetap bisa dibuka offline.
//!
//! Endpoint:
//! - `GET    /api/plugin-app`                      — daftar terpasang (+ `boleh` untuk user ini)
//! - `POST   /api/plugin-app/unggah[?uji=1|izin_semua=1]` — superadmin; `uji=1` hanya membaca & memeriksa paket,
//!   `izin_semua=1` = semua user Aktif (selain industri) langsung diberi izin
//! - `DELETE /api/plugin-app/{id}`                 — superadmin (copot; izin user ikut terhapus)
//! - `GET/PUT /api/plugin-app/{id}/akses`          — superadmin; PUT {user_ids:[…]}
//! - `GET    /api/plugin-app/{id}/halaman`         — user berizin: {manifest, html} (CSP disisipkan)

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::py::Badan;
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/plugin-app", get(daftar))
        .route("/api/plugin-app/unggah", post(unggah).layer(DefaultBodyLimit::max(MAKS_PAKET + 64 * 1024)))
        .route("/api/plugin-app/{id}", delete(copot))
        .route("/api/plugin-app/{id}/akses", get(akses_baca).put(akses_simpan))
        .route("/api/plugin-app/{id}/halaman", get(halaman))
}

type Hasil = Result<Response, ApiError>;

const MAKS_PAKET: usize = 15 * 1024 * 1024;

/// Layanan bawaan yang boleh diminta plugin (lihat `plugin_host.rs`).
pub const LAYANAN: [(&str, &str); 8] = [
    ("pemasaran", "Pemasaran: stok kayu ≥ 40 cm, buyers & kontrak, laporan penjualan; input kontrak & harga diajukan lewat persetujuan"),
    ("penyimpanan", "Menyimpan data plugin di perangkat (SQLite, bisa offline)"),
    ("lhc", "Membaca LHC: sinkron per blok (online) lalu cari/ambil pohon dari salinan di perangkat"),
    ("master", "Membaca master jenis kayu, TPn, dan blok"),
    ("pengajuan:pengukuran", "Mengajukan data ke Pengukuran — baru masuk setelah direview & disetujui superadmin"),
    ("info", "Membaca nama & role pengguna yang sedang masuk"),
    ("kayu", "Membaca batang Pengukuran & pohon LHC menurut ID batang atau barcode (online)"),
    ("printer", "Mengirim ZPL ke printer Zebra lewat Browser Print di laptop ini (aplikasi desktop saja)"),
];

pub fn nama_layanan(k: &str) -> Option<&'static str> {
    LAYANAN.iter().find(|(x, _)| *x == k).map(|(_, d)| *d)
}

static SIAP: AtomicBool = AtomicBool::new(false);

pub const SQL_TABEL: [&str; 3] = [
    // Versi awal (plugin tertanam, 2026-11-11) membuat m_plugin_app tanpa kolom paket. Tabel itu
    // diperbarui: barisnya dibuang (tidak punya paket, izinnya ikut terhapus) lalu kolom ditambah.
    "DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'm_plugin_app')
          AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = current_schema() AND table_name = 'm_plugin_app' AND column_name = 'paket') THEN
         DELETE FROM m_plugin_app;
         ALTER TABLE m_plugin_app
           ADD COLUMN nama VARCHAR(120) NOT NULL,
           ADD COLUMN versi VARCHAR(30) NOT NULL,
           ADD COLUMN manifest JSONB NOT NULL,
           ADD COLUMN paket BYTEA NOT NULL,
           ADD COLUMN ukuran INTEGER NOT NULL,
           ADD COLUMN IF NOT EXISTS diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW();
       END IF;
     END $$",
    "CREATE TABLE IF NOT EXISTS m_plugin_app (
        id VARCHAR(40) PRIMARY KEY,
        nama VARCHAR(120) NOT NULL,
        versi VARCHAR(30) NOT NULL,
        manifest JSONB NOT NULL,
        paket BYTEA NOT NULL,
        ukuran INTEGER NOT NULL,
        dipasang_oleh INTEGER,
        dipasang_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "CREATE TABLE IF NOT EXISTS m_plugin_akses (
        plugin_id VARCHAR(40) NOT NULL REFERENCES m_plugin_app(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES m_user(id) ON DELETE CASCADE,
        diberi_oleh INTEGER,
        diberi_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (plugin_id, user_id))",
];

/// Tabel dibuat bila belum ada (sama dengan migrasi 0060).
pub async fn pastikan_tabel(pool: &PgPool) -> Result<(), ApiError> {
    if SIAP.load(Ordering::Relaxed) || crate::db::skema_dikelola_server() {
        return Ok(());
    }
    for sql in SQL_TABEL {
        sqlx::query(sql).persistent(false).execute(pool).await.map_err(db::galat_db)?;
    }
    SIAP.store(true, Ordering::Relaxed);
    Ok(())
}

// ── paket ────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct Paket {
    pub manifest: Value,
    pub id: String,
    pub nama: String,
    pub versi: String,
    pub layanan: Vec<String>,
    pub html: String,
    /// `ikon.svg` / `ikon.png` dalam paket sebagai data URI (≤ 200 KB)
    pub ikon: Option<String>,
}

fn id_sah(s: &str) -> bool {
    (2..=40).contains(&s.len()) && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !s.starts_with('-')
}

/// Baca & periksa paket ZIP. Galat = pesan untuk superadmin.
pub fn baca_paket(isi: &[u8]) -> Result<Paket, String> {
    if isi.len() > MAKS_PAKET {
        return Err("Paket lebih dari 15 MB".into());
    }
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(isi)).map_err(|_| "Berkas bukan paket plugin (.puhhplugin / ZIP)".to_string())?;
    let mut ambil = |nama: &str| -> Result<Option<Vec<u8>>, String> {
        match z.by_name(nama) {
            Ok(mut f) => {
                if f.size() > MAKS_PAKET as u64 {
                    return Err(format!("{nama} terlalu besar"));
                }
                let mut b = Vec::new();
                f.by_ref().take(MAKS_PAKET as u64 + 1).read_to_end(&mut b).map_err(|e| e.to_string())?;
                Ok(Some(b))
            }
            Err(_) => Ok(None),
        }
    };
    let mf = ambil("manifest.json")?.ok_or("Paket tidak memuat manifest.json")?;
    let html = ambil("index.html")?.ok_or("Paket tidak memuat index.html")?;
    let manifest: Value = serde_json::from_slice(&mf).map_err(|e| format!("manifest.json bukan JSON yang sah: {e}"))?;
    let t = |k: &str| manifest.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    let id = t("id");
    if !id_sah(&id) {
        return Err("manifest.id wajib: huruf kecil/angka/-, 2–40 karakter".into());
    }
    let nama = t("nama");
    if nama.is_empty() || nama.chars().count() > 120 {
        return Err("manifest.nama wajib (maks. 120 karakter)".into());
    }
    let versi = t("versi");
    if versi.is_empty() || versi.len() > 30 {
        return Err("manifest.versi wajib (mis. 1.0.0)".into());
    }
    let layanan: Vec<String> = manifest
        .get("layanan")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_default();
    if let Some(x) = layanan.iter().find(|l| nama_layanan(l).is_none()) {
        return Err(format!("Layanan '{x}' tidak dikenal. Yang tersedia: {}", LAYANAN.map(|l| l.0).join(", ")));
    }
    let html = String::from_utf8(html).map_err(|_| "index.html harus UTF-8".to_string())?;
    let mut ikon = None;
    for (berkas, mime) in [("ikon.svg", "image/svg+xml"), ("ikon.png", "image/png")] {
        if let Some(b) = ambil(berkas)? {
            if b.len() > 200 * 1024 {
                return Err(format!("{berkas} maks. 200 KB"));
            }
            use base64::Engine;
            ikon = Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&b)));
            break;
        }
    }
    Ok(Paket { manifest, id, nama, versi, layanan, html, ikon })
}

/// CSP disisipkan di byte pertama (mencari `<head` bisa dikelabui komentar): tanpa jaringan sama sekali, skrip/gaya hanya dari dalam berkas.
pub fn sisipkan_csp(html: &str) -> String {
    const META: &str = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; \
style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; \
form-action 'none'; base-uri 'none'\">";
    format!("<!doctype html>{META}{}", html.trim_start_matches('\u{feff}'))
}

// ── cache lokal (offline) ────────────────────────────────────

fn file_cache(id: &str) -> std::path::PathBuf {
    crate::lokasi::dir_data().join("plugins").join(format!("{id}.json"))
}

fn tulis_cache(p: &Paket) {
    let f = file_cache(&p.id);
    if let Some(d) = f.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let _ = std::fs::write(f, json!({ "manifest": p.manifest, "versi": p.versi, "html": p.html }).to_string());
}

/// Manifest dari cache lokal (dipakai `plugin_host` saat offline).
pub fn manifest_cache(id: &str) -> Option<Value> {
    let v: Value = serde_json::from_slice(&std::fs::read(file_cache(id)).ok()?).ok()?;
    v.get("manifest").cloned()
}

// ── izin ─────────────────────────────────────────────────────

/// Plugin yang boleh dipakai user: superadmin = semua yang terpasang; lainnya = terpasang + berizin.
pub async fn plugin_user(pool: &PgPool, uid: &str, role: &str) -> Vec<String> {
    plugin_user_hasil(pool, uid, role).await.unwrap_or_default()
}

pub async fn plugin_user_hasil(pool: &PgPool, uid: &str, role: &str) -> Result<Vec<String>, ApiError> {
    pastikan_tabel(pool).await?;
    let q = if role == "superadmin" {
        sqlx::query_scalar::<_, String>("SELECT id FROM m_plugin_app ORDER BY nama")
    } else {
        sqlx::query_scalar::<_, String>(
            "SELECT a.id FROM m_plugin_app a JOIN m_plugin_akses k ON k.plugin_id = a.id
             WHERE k.user_id = NULLIF($1, '')::int ORDER BY a.nama",
        )
        .bind(uid.to_string())
    };
    q.persistent(false).fetch_all(pool).await.map_err(db::galat_db)
}

// ── endpoint ─────────────────────────────────────────────────

fn ringkas_layanan(l: &[String]) -> Vec<Value> {
    l.iter().map(|k| json!({ "kunci": k, "keterangan": nama_layanan(k) })).collect()
}

/// Versi salinan lokal sebuah plugin (None = belum terpasang di perangkat ini).
fn versi_cache(id: &str) -> Option<String> {
    let v: Value = serde_json::from_slice(&std::fs::read(file_cache(id)).ok()?).ok()?;
    v.get("versi").and_then(Value::as_str).map(String::from)
}

/// Semua plugin yang terpasang di perangkat ini (salinan lokal).
fn daftar_cache() -> Vec<Value> {
    let dir = crate::lokasi::dir_data().join("plugins");
    let mut v: Vec<Value> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice::<Value>(&std::fs::read(e.path()).ok()?).ok())
        .filter(|v| v.get("manifest").is_some())
        .collect();
    v.sort_by(|a, b| a["manifest"]["nama"].as_str().cmp(&b["manifest"]["nama"].as_str()));
    v
}

/// Pasang (salin) ke perangkat ini plugin yang belum ada / versinya lama. Dijalankan di latar
/// belakang setelah daftar dikirim, jadi layar tidak menunggu unduhan paket.
async fn sinkron_ke_perangkat(pool: PgPool, perlu: Vec<String>) {
    for id in perlu {
        let paket: Result<Option<Vec<u8>>, _> = sqlx::query_scalar("SELECT paket FROM m_plugin_app WHERE id = $1")
            .bind(&id)
            .persistent(false)
            .fetch_optional(&pool)
            .await;
        if let Ok(Some(b)) = paket {
            if let Ok(p) = baca_paket(&b) {
                tulis_cache(&p);
            }
        }
    }
}

/// Daftar dari salinan lokal saat basis data tidak terjangkau.
fn daftar_offline(u: &AuthUser) -> Response {
    let sa = u.0.role.as_deref() == Some("superadmin");
    let boleh = crate::plugin_host::izin_tersimpan(&u.uid());
    let v: Vec<Value> = daftar_cache()
        .into_iter()
        .filter_map(|c| {
            let m = &c["manifest"];
            let id = m.get("id")?.as_str()?.to_string();
            let ok = boleh.contains(&id);
            if !(sa || ok) {
                return None;
            }
            let layanan: Vec<String> =
                m.get("layanan").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
            Some(json!({
                "id": id, "nama": m.get("nama"), "versi": c.get("versi"), "pembuat": m.get("pembuat"), "deskripsi": m.get("deskripsi"),
                "ikon": m.get("ikon"), "layanan": ringkas_layanan(&layanan), "boleh": ok || sa, "di_perangkat": true,
            }))
        })
        .collect();
    Json(json!({ "plugins": v, "offline": true, "layanan_tersedia": LAYANAN.map(|(k, d)| json!({"kunci": k, "keterangan": d})) })).into_response()
}

async fn daftar(u: AuthUser, State(s): State<AppState>) -> Hasil {
    if crate::plugin_host::sedang_offline() {
        return Ok(daftar_offline(&u));
    }
    let online = async {
        pastikan_tabel(&s.pool).await?;
        let boleh = plugin_user_hasil(&s.pool, &u.uid(), u.0.role.as_deref().unwrap_or("")).await?;
        let rows: Vec<(String, String, String, Value, i32, Option<String>, Option<String>, i64)> = sqlx::query_as(
            "SELECT a.id, a.nama, a.versi, a.manifest, a.ukuran, a.dipasang_pada::text, a.diperbarui_pada::text,
                    (SELECT COUNT(*) FROM m_plugin_akses k WHERE k.plugin_id = a.id)
             FROM m_plugin_app a ORDER BY a.nama",
        )
        .persistent(false)
        .fetch_all(&s.pool)
        .await
        .map_err(db::galat_db)?;
        Ok::<_, ApiError>((boleh, rows))
    };
    let (boleh, rows) = match tokio::time::timeout(std::time::Duration::from_secs(8), online).await {
        Ok(Ok(x)) => x,
        // basis data tidak terjangkau → tetap tampilkan plugin yang terpasang di perangkat ini
        _ => {
            crate::plugin_host::tandai_offline();
            return Ok(daftar_offline(&u));
        }
    };
    let sa = u.0.role.as_deref() == Some("superadmin");
    let terpasang: Vec<String> = rows.iter().map(|r| r.0.clone()).collect();
    crate::plugin_host::simpan_izin_semua(&u.uid(), &terpasang, &boleh);
    // plugin berizin yang belum / versi lama di perangkat → dipasang otomatis di latar belakang
    let perlu: Vec<String> =
        rows.iter().filter(|r| (sa || boleh.contains(&r.0)) && versi_cache(&r.0).as_deref() != Some(r.2.as_str())).map(|r| r.0.clone()).collect();
    let sedang_dipasang = perlu.clone();
    if !perlu.is_empty() {
        tokio::spawn(sinkron_ke_perangkat(s.pool.clone(), perlu));
    }
    // salinan lokal plugin yang sudah dicopot di server dibuang
    for c in daftar_cache() {
        if let Some(id) = c["manifest"]["id"].as_str() {
            if !terpasang.iter().any(|t| t == id) {
                let _ = std::fs::remove_file(file_cache(id));
            }
        }
    }
    let v: Vec<Value> = rows
        .into_iter()
        .filter(|r| sa || boleh.contains(&r.0))
        .map(|(id, nama, versi, m, ukuran, dipasang, diperbarui, n)| {
            let layanan: Vec<String> =
                m.get("layanan").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
            json!({
                "id": id, "nama": nama, "versi": versi, "pembuat": m.get("pembuat"), "deskripsi": m.get("deskripsi"), "ikon": m.get("ikon"),
                "layanan": ringkas_layanan(&layanan), "ukuran": ukuran, "dipasang_pada": dipasang, "diperbarui_pada": diperbarui,
                "jumlah_user": if sa { Some(n) } else { None }, "boleh": boleh.contains(&id),
                "di_perangkat": !sedang_dipasang.contains(&id),
            })
        })
        .collect();
    Ok(Json(json!({ "plugins": v, "layanan_tersedia": LAYANAN.map(|(k, d)| json!({"kunci": k, "keterangan": d})) })).into_response())
}

async fn versi_terpasang(s: &AppState, id: &str) -> Result<Option<String>, ApiError> {
    sqlx::query_scalar("SELECT versi FROM m_plugin_app WHERE id = $1")
        .bind(id)
        .persistent(false)
        .fetch_optional(&s.pool)
        .await
        .map_err(db::galat_db)
}

fn ringkas_paket(p: &Paket, ukuran: usize, lama: Option<String>) -> Value {
    json!({
        "id": p.id, "nama": p.nama, "versi": p.versi, "pembuat": p.manifest.get("pembuat"), "deskripsi": p.manifest.get("deskripsi"),
        "layanan": ringkas_layanan(&p.layanan), "ukuran": ukuran, "versi_terpasang": lama, "ikon": p.ikon,
    })
}

async fn unggah(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>, mut mp: Multipart) -> Hasil {
    u.butuh_role("superadmin")?;
    pastikan_tabel(&s.pool).await?;
    let mut isi: Option<Vec<u8>> = None;
    while let Ok(Some(f)) = mp.next_field().await {
        if f.name() == Some("file") {
            isi = Some(f.bytes().await.map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Gagal membaca berkas"))?.to_vec());
        }
    }
    let isi = isi.ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Pilih berkas paket plugin"))?;
    if a.get("uji").map(String::as_str) == Some("1") {
        let p = baca_paket(&isi).map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, &e))?;
        let lama = versi_terpasang(&s, &p.id).await?;
        return Ok(Json(json!({ "ok": true, "uji": true, "paket": ringkas_paket(&p, isi.len(), lama) })).into_response());
    }
    pasang_isi(&s, &u, &isi, a.get("izin_semua").map(String::as_str) == Some("1")).await
}

/// Tulis paket ke `m_plugin_app` (baru/perbarui). `izin_semua` = semua user Aktif (selain industri) diberi izin.
async fn pasang_isi(s: &AppState, u: &AuthUser, isi: &[u8], izin_semua: bool) -> Hasil {
    let p = baca_paket(isi).map_err(|e| ApiError::new(StatusCode::BAD_REQUEST, &e))?;
    let lama = versi_terpasang(s, &p.id).await?;
    let ringkas = ringkas_paket(&p, isi.len(), lama.clone());
    // ikon disimpan di manifest supaya daftar plugin tidak perlu membuka paketnya
    let mut manifest_simpan = p.manifest.clone();
    if let (Some(ik), Some(m)) = (&p.ikon, manifest_simpan.as_object_mut()) {
        m.insert("ikon".into(), json!(ik));
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "INSERT INTO m_plugin_app (id, nama, versi, manifest, paket, ukuran, dipasang_oleh)
             VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, '')::int)
             ON CONFLICT (id) DO UPDATE SET nama=$2, versi=$3, manifest=$4, paket=$5, ukuran=$6, diperbarui_pada=NOW()",
        )
        .bind(&p.id)
        .bind(&p.nama)
        .bind(&p.versi)
        .bind(&manifest_simpan)
        .bind(isi)
        .bind(isi.len() as i32)
        .bind(u.uid()),
    )
    .await?;
    let mut diberi = 0;
    if izin_semua {
        diberi = db::jalankan(
            &mut c,
            sqlx::query(
                "INSERT INTO m_plugin_akses (plugin_id, user_id, diberi_oleh)
                 SELECT $1, id, NULLIF($2, '')::int FROM m_user
                 WHERE status::text = 'Aktif' AND role::text NOT IN ('industri', 'superadmin')
                 ON CONFLICT DO NOTHING",
            )
            .bind(&p.id)
            .bind(u.uid()),
        )
        .await?;
    }
    tulis_cache(&p);
    if p.layanan.iter().any(|l| l.starts_with("pengajuan:")) {
        crate::plugin_host::pastikan_tabel(&s.pool).await?;
    }
    Ok(Json(json!({ "ok": true, "paket": ringkas, "diperbarui": lama.is_some(), "user_diberi_izin": diberi })).into_response())
}

async fn copot(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    u.butuh_role("superadmin")?;
    pastikan_tabel(&s.pool).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(&mut c, sqlx::query("DELETE FROM m_plugin_app WHERE id = $1").bind(&id)).await?;
    if n == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Plugin tidak ditemukan"));
    }
    let _ = std::fs::remove_file(file_cache(&id));
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn akses_baca(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    u.butuh_role("superadmin")?;
    pastikan_tabel(&s.pool).await?;
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT u.id, u.username, u.nama, u.role::text AS role, u.status::text AS status,
                    (k.user_id IS NOT NULL) AS berizin
             FROM m_user u LEFT JOIN m_plugin_akses k ON k.user_id = u.id AND k.plugin_id = $1
             WHERE u.role::text <> 'industri'
             ORDER BY (k.user_id IS NULL), u.nama",
        )
        .bind(&id),
    )
    .await?;
    Ok(Json(json!({ "users": rows })).into_response())
}

async fn akses_simpan(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    pastikan_tabel(&s.pool).await?;
    let ids: Vec<i32> = d
        .get("user_ids")
        .and_then(Value::as_array)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "user_ids wajib berupa daftar"))?
        .iter()
        .filter_map(|v| v.as_i64().or_else(|| v.as_str().and_then(|t| t.parse().ok())))
        .map(|v| v as i32)
        .collect();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let ada: Option<String> = sqlx::query_scalar("SELECT id FROM m_plugin_app WHERE id = $1")
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    if ada.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Plugin tidak ditemukan"));
    }
    sqlx::query("DELETE FROM m_plugin_akses WHERE plugin_id = $1 AND NOT (user_id = ANY($2))")
        .bind(&id)
        .bind(&ids)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    sqlx::query(
        "INSERT INTO m_plugin_akses (plugin_id, user_id, diberi_oleh)
         SELECT $1, u.id, NULLIF($3, '')::int FROM m_user u WHERE u.id = ANY($2) AND u.role::text <> 'industri'
         ON CONFLICT DO NOTHING",
    )
    .bind(&id)
    .bind(&ids)
    .bind(u.uid())
    .execute(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "jumlah": ids.len() })).into_response())
}

/// Halaman plugin untuk user berizin. Online: dari PostgreSQL (cache lokal diperbarui);
/// offline: dari cache lokal bila izin user tersimpan (`plugin_host::izin`).
async fn halaman(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    crate::plugin_host::izin(&u, &s, &id).await?;
    let dari_db: Option<Vec<u8>> = if crate::plugin_host::sedang_offline() {
        None
    } else {
        match tokio::time::timeout(
            std::time::Duration::from_secs(8),
            sqlx::query_scalar::<_, Vec<u8>>("SELECT paket FROM m_plugin_app WHERE id = $1").bind(&id).persistent(false).fetch_optional(&s.pool),
        )
        .await
        {
            Ok(Ok(Some(b))) => Some(b),
            Ok(Ok(None)) => return Err(ApiError::new(StatusCode::NOT_FOUND, "Plugin tidak ditemukan")),
            _ => None,
        }
    };
    let (manifest, html, offline) = match dari_db {
        Some(b) => {
            let p = baca_paket(&b).map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
            tulis_cache(&p);
            (p.manifest, p.html, false)
        }
        None => {
            let v: Value = std::fs::read(file_cache(&id))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Plugin belum pernah dibuka di perangkat ini dan server tidak terjangkau."))?;
            (v["manifest"].clone(), v["html"].as_str().unwrap_or("").to_string(), true)
        }
    };
    Ok(Json(json!({ "manifest": manifest, "html": sisipkan_csp(&html), "offline": offline })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip(berkas: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            for (n, isi) in berkas {
                z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
                z.write_all(isi.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn paket_diperiksa() {
        let mf = r#"{"id":"data-ukur","nama":"Data Ukur","versi":"1.0.0","layanan":["lhc","penyimpanan"]}"#;
        let p = baca_paket(&zip(&[("manifest.json", mf), ("index.html", "<html><head></head><body>x</body></html>")])).unwrap();
        assert_eq!((p.id.as_str(), p.layanan.len()), ("data-ukur", 2));
        assert!(baca_paket(b"bukan zip").is_err());
        assert!(baca_paket(&zip(&[("manifest.json", mf)])).is_err());
        let jahat = r#"{"id":"x-y","nama":"X","versi":"1","layanan":["hapus_semua"]}"#;
        assert!(baca_paket(&zip(&[("manifest.json", jahat), ("index.html", "x")])).unwrap_err().contains("tidak dikenal"));
        let id_salah = r#"{"id":"../etc","nama":"X","versi":"1","layanan":[]}"#;
        assert!(baca_paket(&zip(&[("manifest.json", id_salah), ("index.html", "x")])).is_err());
    }

    #[test]
    fn csp_paling_awal() {
        let h = sisipkan_csp("<html><HEAD lang=\"id\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src *\"></head></html>");
        let i_kita = h.find("connect-src 'none'").unwrap();
        let i_mereka = h.find("default-src *").unwrap();
        assert!(i_kita < i_mereka);
        for x in ["<p>tanpa head</p>", "<!--<head>--><script>fetch(1)</script>", "<!doctype html><html><head></head></html>"] {
            assert!(sisipkan_csp(x).starts_with("<!doctype html><meta http-equiv=\"Content-Security-Policy\""));
        }
    }
}

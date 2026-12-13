//! Layanan bawaan untuk plugin aplikasi (`plugin_app.rs`). Plugin berjalan di iframe ter-sandbox dan
//! memanggil layanan ini lewat `postMessage` → halaman induk → `POST /api/plugin-host/{id}/{metode}`.
//! Setiap metode hanya boleh dipakai bila layanannya tercantum di `manifest.layanan` plugin itu.
//!
//! Penyimpanan LOKAL = SQLite `{folder data}/plugins/host.sqlite` (desktop: di perangkat), jadi
//! plugin tetap bekerja offline: salinan LHC/master (Sinkron LHC, online), dokumen plugin per user
//! (`penyimpanan.*`), dan cache izin (≤ 30 hari). Bila PostgreSQL gagal dijangkau, 30 dtk berikutnya
//! langsung dianggap offline (`GAGAL_PADA`) supaya tiap panggilan tidak menunggu batas waktu.
//!
//! Layanan & metode:
//!   info         : info.pengguna, info.status
//!   penyimpanan  : penyimpanan.daftar {koleksi}, .ambil {koleksi,id}, .simpan {koleksi,id?,data}, .hapus {koleksi,id}
//!   lhc          : lhc.blok (online), lhc.sinkron {blok:[…]} (online), lhc.cari {cari?,blok?,petak?,jenis?,kelas?,batas?},
//!                  lhc.ambil {barcode}, lhc.pilihan (daftar blok/petak/jenis di salinan)
//!   master       : master.jenis, master.tpn, master.kontraktor (dari salinan sinkron)
//!   pengajuan:X  : pengajuan.kirim {tujuan:X, baris:[{…}], ref:[…]}, pengajuan.daftar, pengajuan.ambil {id}, pengajuan.tarik {id}
//!
//! Pengajuan tidak pernah menulis ke tabel utama. Superadmin (layar Review Pengajuan) memeriksa →
//! `ditinjau` (validasi sama persis dengan unggah Pengukuran, tanpa menulis) → menyetujui (ditulis
//! lewat `unggah_pengukuran::proses`) atau menolak dengan catatan.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::plugin_app;
use crate::py::Badan;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/plugin-host/{id}/{metode}", post(panggil))
        .route("/api/plugin-pengajuan", get(review_daftar))
        .route("/api/plugin-pengajuan/{id}", get(review_detail))
        .route("/api/plugin-pengajuan/{id}/periksa", post(periksa))
        .route("/api/plugin-pengajuan/{id}/setujui", post(setujui))
        .route("/api/plugin-pengajuan/{id}/tolak", post(tolak))
        .route("/api/plugin-pengajuan/{id}/kembalikan", post(kembalikan))
}

type Hasil = Result<Response, ApiError>;

fn salah(msg: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, msg)
}

fn tak_terjangkau() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "Server basis data tidak terjangkau (offline). Langkah ini butuh koneksi; data di perangkat tetap tersimpan.",
    )
}

/// Tujuan pengajuan yang dikenal: kunci baris yang diterima (sama dengan kolom templat unggahnya).
const TUJUAN_PENGUKURAN: &str = "pengukuran";
/// Total isi penyimpanan satu plugin untuk satu pengguna (lihat `penyimpanan.simpan`).
const MAKS_PENYIMPANAN_BYTE: i64 = 100 * 1024 * 1024;

// ── SQLite lokal ─────────────────────────────────────────────

pub(crate) fn lokal() -> Result<std::sync::MutexGuard<'static, Connection>, ApiError> {
    static K: OnceLock<Result<Mutex<Connection>, String>> = OnceLock::new();
    let k = K.get_or_init(|| {
        let dir = crate::lokasi::dir_data().join("plugins");
        std::fs::create_dir_all(&dir).map_err(|e| format!("folder plugins: {e}"))?;
        let c = Connection::open(dir.join("host.sqlite")).map_err(|e| e.to_string())?;
        c.execute_batch(SKEMA_LOKAL).map_err(|e| e.to_string())?;
        // kolom status pemakaian pohon (ditambahkan 2026-11-12; berkas lama diperbarui)
        for kol in ["pakai_ukur TEXT", "pakai_lhp TEXT"] {
            let _ = c.execute(&format!("ALTER TABLE lhc ADD COLUMN {kol}"), []);
        }
        Ok(Mutex::new(c))
    });
    match k {
        Ok(m) => Ok(m.lock().unwrap_or_else(|e| e.into_inner())),
        Err(e) => Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Penyimpanan lokal plugin gagal dibuka: {e}"))),
    }
}

const SKEMA_LOKAL: &str = "
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS lhc (
    id_barcode TEXT PRIMARY KEY, kode_blok TEXT, petak TEXT, no_pohon TEXT, jenis TEXT,
    kelompok_jenis TEXT, diameter REAL, volume REAL, pakai_ukur TEXT, pakai_lhp TEXT);
CREATE INDEX IF NOT EXISTS lhc_blok_petak ON lhc(kode_blok, petak, no_pohon);
CREATE TABLE IF NOT EXISTS jenis (nama TEXT PRIMARY KEY, kelompok TEXT);
CREATE TABLE IF NOT EXISTS tpn (kode TEXT PRIMARY KEY, nama TEXT);
CREATE TABLE IF NOT EXISTS kontraktor (nama TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS meta (kunci TEXT PRIMARY KEY, nilai TEXT);
CREATE TABLE IF NOT EXISTS izin (user_id TEXT NOT NULL, plugin_id TEXT NOT NULL, boleh INTEGER NOT NULL, waktu TEXT NOT NULL,
    PRIMARY KEY (user_id, plugin_id));
CREATE TABLE IF NOT EXISTS dok (
    plugin_id TEXT NOT NULL, user_id TEXT NOT NULL, koleksi TEXT NOT NULL, id TEXT NOT NULL,
    data TEXT NOT NULL, diubah TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (plugin_id, user_id, koleksi, id));
CREATE TABLE IF NOT EXISTS dok_ukuran (
    plugin_id TEXT NOT NULL, user_id TEXT NOT NULL, bytes INTEGER NOT NULL,
    PRIMARY KEY (plugin_id, user_id));
";

pub(crate) fn galat_sqlite(e: rusqlite::Error) -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Penyimpanan lokal: {e}"))
}

// ── penyimpanan dokumen: batas total byte per plugin + pengguna ──
// `daftar` memuat semua dokumen sekaligus, jadi total byte yang dibatasi (bukan jumlah).
// Total dijaga di `dok_ukuran` supaya tiap simpan tak memindai semua dokumen. Baris penghitung
// belum ada → dihitung sekali dari `dok`. Penulisan dokumen dan penghitung selalu satu transaksi.

/// Total byte dokumen plugin+pengguna sebelum penulisan.
fn ukuran_terpakai(c: &Connection, plugin: &str, uid: &str) -> Result<i64, ApiError> {
    c.query_row(
        "SELECT COALESCE((SELECT bytes FROM dok_ukuran WHERE plugin_id=?1 AND user_id=?2),
                         (SELECT COALESCE(SUM(length(CAST(data AS BLOB))),0) FROM dok WHERE plugin_id=?1 AND user_id=?2))",
        params![plugin, uid],
        |r| r.get(0),
    )
    .map_err(galat_sqlite)
}

/// Ukuran satu dokumen (0 bila belum ada).
fn ukuran_dok(c: &Connection, plugin: &str, uid: &str, k: &str, id: &str) -> Result<i64, ApiError> {
    c.query_row(
        "SELECT COALESCE((SELECT length(CAST(data AS BLOB)) FROM dok WHERE plugin_id=?1 AND user_id=?2 AND koleksi=?3 AND id=?4), 0)",
        params![plugin, uid, k, id],
        |r| r.get(0),
    )
    .map_err(galat_sqlite)
}

fn set_ukuran(c: &Connection, plugin: &str, uid: &str, bytes: i64) -> Result<(), ApiError> {
    c.execute(
        "INSERT INTO dok_ukuran (plugin_id, user_id, bytes) VALUES (?1,?2,?3)
         ON CONFLICT(plugin_id, user_id) DO UPDATE SET bytes=?3",
        params![plugin, uid, bytes],
    )
    .map(|_| ())
    .map_err(galat_sqlite)
}

fn simpan_dok(c: &mut Connection, plugin: &str, uid: &str, k: &str, id: &str, isi: &str, batas: i64) -> Result<(), ApiError> {
    let tx = c.transaction().map_err(galat_sqlite)?;
    // dokumen yang sama (koleksi + id) diganti, jadi ukuran lamanya dikurangkan dulu
    let baru = ukuran_terpakai(&tx, plugin, uid)? - ukuran_dok(&tx, plugin, uid, k, id)? + isi.len() as i64;
    if baru > batas {
        return Err(salah("Penyimpanan plugin penuh (maks. 100 MB per plugin dan pengguna)"));
    }
    tx.execute(
        "INSERT INTO dok (plugin_id, user_id, koleksi, id, data) VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(plugin_id, user_id, koleksi, id) DO UPDATE SET data=?5, diubah=datetime('now')",
        params![plugin, uid, k, id, isi],
    )
    .map_err(galat_sqlite)?;
    set_ukuran(&tx, plugin, uid, baru)?;
    tx.commit().map_err(galat_sqlite)
}

fn hapus_dok(c: &mut Connection, plugin: &str, uid: &str, k: &str, id: &str) -> Result<usize, ApiError> {
    let tx = c.transaction().map_err(galat_sqlite)?;
    let sisa = ukuran_terpakai(&tx, plugin, uid)? - ukuran_dok(&tx, plugin, uid, k, id)?;
    let n = tx
        .execute("DELETE FROM dok WHERE plugin_id=?1 AND user_id=?2 AND koleksi=?3 AND id=?4", params![plugin, uid, k, id])
        .map_err(galat_sqlite)?;
    set_ukuran(&tx, plugin, uid, sisa)?;
    tx.commit().map_err(galat_sqlite)?;
    Ok(n)
}

pub(crate) fn meta(c: &Connection, k: &str) -> Option<String> {
    c.query_row("SELECT nilai FROM meta WHERE kunci=?1", [k], |r| r.get(0)).optional().ok().flatten()
}

// ── online / offline ─────────────────────────────────────────

static GAGAL_PADA: AtomicU64 = AtomicU64::new(0);

fn detik() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// PostgreSQL gagal dijangkau dalam 30 dtk terakhir.
pub fn sedang_offline() -> bool {
    detik().saturating_sub(GAGAL_PADA.load(Ordering::Relaxed)) < 30
}

pub(crate) fn tandai_offline() {
    GAGAL_PADA.store(detik(), Ordering::Relaxed);
}

/// Simpan izin user untuk semua plugin terpasang sekaligus (dipanggil daftar plugin saat online),
/// supaya plugin yang belum pernah dibuka pun bisa dipakai offline.
pub fn simpan_izin_semua(uid: &str, terpasang: &[String], boleh: &[String]) {
    let Ok(c) = lokal() else { return };
    for p in terpasang {
        let _ = c.execute(
            "INSERT INTO izin(user_id, plugin_id, boleh, waktu) VALUES (?1, ?2, ?3, datetime('now'))
             ON CONFLICT(user_id, plugin_id) DO UPDATE SET boleh=?3, waktu=datetime('now')",
            params![uid, p, boleh.contains(p) as i64],
        );
    }
    // plugin yang sudah dicopot di server tidak lagi boleh dibuka dari salinan lokal
    let mut daftar: Vec<String> = terpasang.iter().map(|p| format!("'{}'", p.replace('\'', "''"))).collect();
    if daftar.is_empty() {
        daftar.push("''".into());
    }
    let _ = c.execute(
        &format!("UPDATE izin SET boleh=0 WHERE user_id=?1 AND plugin_id NOT IN ({})", daftar.join(",")),
        params![uid],
    );
}

/// Plugin yang boleh dipakai user menurut izin tersimpan (≤ 30 hari) — dipakai saat offline.
pub fn izin_tersimpan(uid: &str) -> Vec<String> {
    let Ok(c) = lokal() else { return vec![] };
    let Ok(mut st) = c.prepare("SELECT plugin_id FROM izin WHERE user_id=?1 AND boleh=1 AND waktu >= datetime('now','-30 days')") else {
        return vec![];
    };
    st.query_map(params![uid], |r| r.get::<_, String>(0)).map(|it| it.filter_map(Result::ok).collect()).unwrap_or_default()
}

pub(crate) async fn online(s: &AppState) -> Result<(), ApiError> {
    if sedang_offline() {
        return Err(tak_terjangkau());
    }
    match tokio::time::timeout(Duration::from_secs(5), sqlx::query("SELECT 1").persistent(false).execute(&s.pool)).await {
        Ok(Ok(_)) => Ok(()),
        _ => {
            tandai_offline();
            Err(tak_terjangkau())
        }
    }
}

/// Izin plugin: diperiksa ke PostgreSQL (batas 5 dtk) lalu disimpan di SQLite; offline → izin
/// tersimpan yang berumur ≤ 30 hari.
pub async fn izin(u: &AuthUser, s: &AppState, plugin: &str) -> Result<(), ApiError> {
    let uid = u.uid();
    let role = u.0.role.clone().unwrap_or_default();
    let cek = if sedang_offline() {
        None
    } else {
        Some(tokio::time::timeout(Duration::from_secs(5), plugin_app::plugin_user_hasil(&s.pool, &uid, &role)).await)
    };
    let c = lokal()?;
    match cek {
        Some(Ok(Ok(daftar))) => {
            let boleh = daftar.iter().any(|p| p == plugin);
            // yang ditolak hanya memperbarui baris yang sudah ada (id sembarang tak menambah baris)
            let sql = if boleh {
                "INSERT INTO izin(user_id, plugin_id, boleh, waktu) VALUES (?1, ?2, ?3, datetime('now'))
                 ON CONFLICT(user_id, plugin_id) DO UPDATE SET boleh=?3, waktu=datetime('now')"
            } else {
                "UPDATE izin SET boleh=?3, waktu=datetime('now') WHERE user_id=?1 AND plugin_id=?2"
            };
            let _ = c.execute(sql, params![uid, plugin, boleh as i64]);
            if boleh {
                Ok(())
            } else {
                Err(ApiError::new(StatusCode::FORBIDDEN, "Plugin belum dipasang atau Anda belum diberi izin memakainya."))
            }
        }
        lain => {
            if lain.is_some() {
                tandai_offline();
            }
            // izin tersimpan hanya untuk perangkat pengguna sendiri; di server bersama, basis data lambat
            // tidak boleh menghidupkan lagi izin yang sudah dicabut
            if !crate::sistem::desktop() {
                return Err(tak_terjangkau());
            }
            let simpan: Option<i64> = c
                .query_row(
                    "SELECT boleh FROM izin WHERE user_id=?1 AND plugin_id=?2 AND waktu >= datetime('now','-30 days')",
                    params![uid, plugin],
                    |r| r.get(0),
                )
                .optional()
                .map_err(galat_sqlite)?;
            match simpan {
                Some(1) => Ok(()),
                Some(_) => Err(ApiError::new(StatusCode::FORBIDDEN, "Anda belum diberi izin memakai plugin ini.")),
                None => Err(tak_terjangkau()),
            }
        }
    }
}

/// Layanan yang diminta manifest plugin (cache lokal; bila belum ada, dari PostgreSQL).
async fn layanan_plugin(s: &AppState, plugin: &str) -> Result<Vec<String>, ApiError> {
    let m = match plugin_app::manifest_cache(plugin) {
        Some(m) => m,
        None => {
            online(s).await?;
            sqlx::query_scalar::<_, Value>("SELECT manifest FROM m_plugin_app WHERE id = $1")
                .bind(plugin)
                .persistent(false)
                .fetch_optional(&s.pool)
                .await
                .map_err(db::galat_db)?
                .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Plugin tidak ditemukan"))?
        }
    };
    Ok(m.get("layanan").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default())
}

// ── PostgreSQL: pengajuan ────────────────────────────────────

static SIAP: AtomicBool = AtomicBool::new(false);

pub const SQL_TABEL: [&str; 3] = [
    "CREATE TABLE IF NOT EXISTS t_plugin_pengajuan (
        id SERIAL PRIMARY KEY,
        plugin_id VARCHAR(40) NOT NULL,
        tujuan VARCHAR(40) NOT NULL,
        no_pengajuan VARCHAR(40) NOT NULL UNIQUE,
        status VARCHAR(12) NOT NULL DEFAULT 'diajukan'
            CHECK (status IN ('diajukan','ditinjau','diproses','disetujui','ditolak')),
        jumlah INTEGER NOT NULL DEFAULT 0,
        volume NUMERIC(14,2) NOT NULL DEFAULT 0,
        diajukan_oleh INTEGER, diajukan_nama VARCHAR(150),
        diajukan_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ditinjau_oleh INTEGER, ditinjau_pada TIMESTAMPTZ,
        diputus_oleh INTEGER, diputus_pada TIMESTAMPTZ,
        catatan TEXT,
        hasil JSONB)",
    "CREATE TABLE IF NOT EXISTS t_plugin_pengajuan_baris (
        id SERIAL PRIMARY KEY,
        pengajuan_id INTEGER NOT NULL REFERENCES t_plugin_pengajuan(id) ON DELETE CASCADE,
        urut INTEGER NOT NULL,
        ref_id VARCHAR(100),
        data JSONB NOT NULL)",
    "CREATE INDEX IF NOT EXISTS t_plugin_pengajuan_baris_pj ON t_plugin_pengajuan_baris(pengajuan_id)",
];

pub async fn pastikan_tabel(pool: &sqlx::PgPool) -> Result<(), ApiError> {
    if SIAP.load(Ordering::Relaxed) || crate::db::skema_dikelola_server() {
        return Ok(());
    }
    for sql in SQL_TABEL {
        sqlx::query(sql).persistent(false).execute(pool).await.map_err(db::galat_db)?;
    }
    SIAP.store(true, Ordering::Relaxed);
    Ok(())
}

// ── RPC dari plugin ──────────────────────────────────────────

fn teks(a: &Value, k: &str) -> String {
    match a.get(k) {
        Some(Value::String(t)) => t.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn koleksi_sah(k: &str) -> Result<(), ApiError> {
    if k.is_empty() || k.len() > 40 || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(salah("koleksi wajib: huruf/angka/_/-, maks. 40 karakter"));
    }
    Ok(())
}

/// Body: {arg: {...}} — hasil: {ok:true, data:…}
async fn panggil(u: AuthUser, State(s): State<AppState>, Path((plugin, metode)): Path<(String, String)>, Badan(d): Badan) -> Hasil {
    izin(&u, &s, &plugin).await?;
    let layanan = layanan_plugin(&s, &plugin).await?;
    let arg = d.get("arg").cloned().unwrap_or(json!({}));
    let butuh = match metode.split('.').next().unwrap_or("") {
        "pengajuan" => format!("pengajuan:{}", teks(&arg, "tujuan").if_empty(TUJUAN_PENGUKURAN)),
        x => x.to_string(),
    };
    let boleh = layanan.iter().any(|l| *l == butuh)
        || (metode.starts_with("pengajuan.") && metode != "pengajuan.kirim" && layanan.iter().any(|l| l.starts_with("pengajuan:")));
    if !boleh {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            &format!("Plugin tidak meminta layanan '{butuh}' di manifest-nya, jadi metode '{metode}' ditolak."),
        ));
    }
    let uid = u.uid();
    let data = match metode.as_str() {
        "info.pengguna" => json!({ "id": uid, "nama": u.0.nama, "role": u.0.role }),
        "info.status" => {
            let terhubung = online(&s).await.is_ok();
            let c = lokal()?;
            json!({
                "online": terhubung,
                "lhc": c.query_row("SELECT COUNT(*) FROM lhc", [], |r| r.get::<_, i64>(0)).unwrap_or(0),
                "lhc_belum": c.query_row("SELECT COUNT(*) FROM lhc WHERE COALESCE(pakai_ukur, '') = '' AND COALESCE(pakai_lhp, '') = ''", [], |r| r.get::<_, i64>(0)).unwrap_or(0),
                "sinkron_terakhir": meta(&c, "sinkron_waktu"),
                "blok": meta(&c, "sinkron_blok").and_then(|b| serde_json::from_str::<Value>(&b).ok()).unwrap_or(json!([])),
            })
        }
        // daftar memuat semua dokumen sekaligus; `MAKS_PENYIMPANAN_BYTE` membatasi totalnya
        "penyimpanan.daftar" => {
            let k = teks(&arg, "koleksi");
            koleksi_sah(&k)?;
            let c = lokal()?;
            let mut st = c
                .prepare("SELECT id, data, diubah FROM dok WHERE plugin_id=?1 AND user_id=?2 AND koleksi=?3 ORDER BY diubah DESC LIMIT 20000")
                .map_err(galat_sqlite)?;
            let v: Vec<Value> = st
                .query_map(params![plugin, uid, k], |r| {
                    let data: String = r.get(1)?;
                    Ok(json!({ "id": r.get::<_, String>(0)?, "data": serde_json::from_str::<Value>(&data).unwrap_or(Value::Null), "diubah": r.get::<_, String>(2)? }))
                })
                .map_err(galat_sqlite)?
                .filter_map(Result::ok)
                .collect();
            json!(v)
        }
        "penyimpanan.ambil" => {
            let (k, id) = (teks(&arg, "koleksi"), teks(&arg, "id"));
            koleksi_sah(&k)?;
            let c = lokal()?;
            let d: Option<String> = c
                .query_row("SELECT data FROM dok WHERE plugin_id=?1 AND user_id=?2 AND koleksi=?3 AND id=?4", params![plugin, uid, k, id], |r| r.get(0))
                .optional()
                .map_err(galat_sqlite)?;
            d.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
        }
        "penyimpanan.simpan" => {
            let k = teks(&arg, "koleksi");
            koleksi_sah(&k)?;
            let id = Some(teks(&arg, "id")).filter(|t| !t.is_empty()).unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
            if id.len() > 100 {
                return Err(salah("id dokumen maks. 100 karakter"));
            }
            let isi = arg.get("data").cloned().unwrap_or(Value::Null).to_string();
            if isi.len() > 256 * 1024 {
                return Err(salah("Satu dokumen maks. 256 KB"));
            }
            let mut c = lokal()?;
            simpan_dok(&mut c, &plugin, &uid, &k, &id, &isi, MAKS_PENYIMPANAN_BYTE)?;
            json!({ "id": id })
        }
        "penyimpanan.hapus" => {
            let (k, id) = (teks(&arg, "koleksi"), teks(&arg, "id"));
            koleksi_sah(&k)?;
            let mut c = lokal()?;
            let n = hapus_dok(&mut c, &plugin, &uid, &k, &id)?;
            json!({ "dihapus": n })
        }
        "lhc.blok" => {
            online(&s).await?;
            json!(db::semua(
                &s.pool,
                sqlx::query(
                    "SELECT kode_blok, COUNT(*) AS pohon, MAX(tahun_rkt) AS tahun FROM t_lhc
                     WHERE kode_blok IS NOT NULL AND id_barcode IS NOT NULL
                     GROUP BY kode_blok ORDER BY MAX(tahun_rkt) DESC NULLS LAST, kode_blok",
                ),
            )
            .await?)
        }
        "lhc.sinkron" => sinkron(&s, &arg).await?,
        "lhc.cari" => cari_lhc(&arg)?,
        "lhc.ambil" => {
            let dasar = crate::unggah::buang_akhiran_angka(&teks(&arg, "barcode").replace('+', "")).to_uppercase();
            let c = lokal()?;
            c.query_row(
                &format!("SELECT {KOL_POHON} FROM lhc WHERE UPPER(id_barcode)=?1"),
                [dasar],
                pohon_json,
            )
            .optional()
            .map_err(galat_sqlite)?
            .unwrap_or(Value::Null)
        }
        "lhc.pilihan" => pilihan_lhc()?,
        "master.jenis" | "master.tpn" | "master.kontraktor" => {
            let sql = match metode.as_str() {
                "master.jenis" => "SELECT nama, kelompok FROM jenis ORDER BY nama",
                "master.tpn" => "SELECT kode, nama FROM tpn ORDER BY kode",
                _ => "SELECT nama, NULL FROM kontraktor ORDER BY nama",
            };
            let c = lokal()?;
            let mut st = c.prepare(sql).map_err(galat_sqlite)?;
            let v: Vec<Value> = st
                .query_map([], |r| Ok(json!([r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?])))
                .map_err(galat_sqlite)?
                .filter_map(Result::ok)
                .collect();
            json!(v)
        }
        "pengajuan.kirim" => kirim(&s, &u, &plugin, &arg).await?,
        "pengajuan.daftar" => {
            online(&s).await?;
            pastikan_tabel(&s.pool).await?;
            let rows = db::semua(
                &s.pool,
                sqlx::query(
                    "SELECT p.id, p.no_pengajuan, p.tujuan, p.status, p.jumlah, p.volume, p.diajukan_pada, p.ditinjau_pada,
                            p.diputus_pada, p.catatan, p.hasil->>'pesan' AS hasil_pesan,
                            (SELECT json_agg(b.ref_id ORDER BY b.urut) FROM t_plugin_pengajuan_baris b WHERE b.pengajuan_id = p.id) AS ref
                     FROM t_plugin_pengajuan p
                     WHERE p.plugin_id = $1 AND p.diajukan_oleh = NULLIF($2, '')::int
                     ORDER BY p.diajukan_pada DESC LIMIT 300",
                )
                .bind(&plugin)
                .bind(&uid),
            )
            .await?;
            json!(rows)
        }
        // detail satu pengajuan milik pengaju sendiri (baris = salinan saat diajukan, tetap ada setelah diputus)
        "pengajuan.ambil" => {
            online(&s).await?;
            let id = arg.get("id").and_then(Value::as_i64).ok_or_else(|| salah("id pengajuan wajib"))? as i32;
            let (kepala, baris) = muat(&s, id).await?;
            let ambil = |k: &str| kepala.get(k).cloned().unwrap_or(Value::Null);
            let milik = ambil("diajukan_oleh").as_i64().map(|v| v.to_string()).as_deref() == Some(uid.as_str());
            if !milik || kepala.get("plugin_id").and_then(Value::as_str) != Some(plugin.as_str()) {
                return Err(ApiError::new(StatusCode::NOT_FOUND, "Pengajuan tidak ditemukan"));
            }
            json!({
                "pengajuan": {
                    "id": ambil("id"), "no_pengajuan": ambil("no_pengajuan"), "tujuan": ambil("tujuan"), "status": ambil("status"),
                    "jumlah": ambil("jumlah"), "volume": ambil("volume"), "diajukan_pada": ambil("diajukan_pada"),
                    "ditinjau_pada": ambil("ditinjau_pada"), "diputus_pada": ambil("diputus_pada"), "catatan": ambil("catatan"),
                    "hasil_pesan": ambil("hasil").get("pesan").cloned().unwrap_or(Value::Null),
                },
                "baris": baris,
            })
        }
        "pengajuan.tarik" => {
            online(&s).await?;
            let id = arg.get("id").and_then(Value::as_i64).ok_or_else(|| salah("id pengajuan wajib"))? as i32;
            let mut c = db::koneksi_tulis(&s.pool, &uid).await?;
            let n = db::jalankan(
                &mut c,
                sqlx::query(
                    "DELETE FROM t_plugin_pengajuan WHERE id = $1 AND plugin_id = $2 AND diajukan_oleh = NULLIF($3, '')::int
                       AND status IN ('diajukan','ditinjau')",
                )
                .bind(id)
                .bind(&plugin)
                .bind(&uid),
            )
            .await?;
            if n == 0 {
                return Err(salah("Pengajuan tidak ditemukan atau sudah diputus"));
            }
            json!({ "ditarik": true })
        }
        // layanan Pemasaran (pemasaran.rs): stok ≥ 40 cm, baca data lewat akun pengguna, tulisan diajukan
        "pemasaran.stok" => crate::pemasaran::stok(&s, &arg).await?,
        "pemasaran.mutasi" => crate::pemasaran::mutasi(&s, &arg).await?,
        "pemasaran.baca" => crate::pemasaran::baca(&s, &u, &arg).await?,
        "pemasaran.ajukan" => crate::pemasaran::ajukan(&s, &u, &arg).await?,
        "pemasaran.unduh" => crate::pemasaran::unduh(&s, &u, &arg).await?,
        "pemasaran.pdf" => crate::pemasaran::pdf(&s, &arg).await?,
        "kayu.cari" | "kayu.qr" | "kayu.sinkron" | "kayu.status" => crate::plugin_kayu::panggil(&s, &metode, &arg).await?,
        "printer.daftar" | "printer.kirim" | "printer.baca" => crate::plugin_printer::panggil(&metode, &arg).await?,
        _ => return Err(ApiError::new(StatusCode::NOT_FOUND, &format!("Metode '{metode}' tidak dikenal"))),
    };
    Ok(Json(json!({ "ok": true, "data": data })).into_response())
}

trait KosongJadi {
    fn if_empty(self, lain: &str) -> String;
}
impl KosongJadi for String {
    fn if_empty(self, lain: &str) -> String {
        if self.is_empty() { lain.to_string() } else { self }
    }
}

/// Kolom pohon dari salinan LHC (urutan = `pohon_json`).
const KOL_POHON: &str = "id_barcode, kode_blok, petak, no_pohon, jenis, kelompok_jenis, diameter, volume, pakai_ukur, pakai_lhp";

/// Pohon + status pemakaian saat sinkron: `pakai_ukur`/`pakai_lhp` = daftar barcode batang (dengan
/// akhiran potongan) yang sudah ada di Pengukuran / LHP; keduanya kosong = belum digunakan.
fn pohon_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let ukur: Option<String> = r.get(8)?;
    let lhp: Option<String> = r.get(9)?;
    let status = if lhp.as_deref().is_some_and(|t| !t.is_empty()) {
        "lhp"
    } else if ukur.as_deref().is_some_and(|t| !t.is_empty()) {
        "pengukuran"
    } else {
        "belum"
    };
    Ok(json!({
        "id_barcode": r.get::<_, String>(0)?, "kode_blok": r.get::<_, Option<String>>(1)?, "petak": r.get::<_, Option<String>>(2)?,
        "no_pohon": r.get::<_, Option<String>>(3)?, "jenis": r.get::<_, Option<String>>(4)?,
        "kelompok_jenis": r.get::<_, Option<String>>(5)?, "diameter": r.get::<_, Option<f64>>(6)?, "volume": r.get::<_, Option<f64>>(7)?,
        "pakai_ukur": ukur, "pakai_lhp": lhp, "status_pakai": status,
    }))
}

/// Kelas diameter LHC: "10" = 10–19 cm … "50" = 50–59 cm, "60" = ≥ 60 cm.
fn rentang_kelas(k: &str) -> Option<(f64, f64)> {
    match k {
        "10" => Some((0.0, 20.0)),
        "20" => Some((20.0, 30.0)),
        "30" => Some((30.0, 40.0)),
        "40" => Some((40.0, 50.0)),
        "50" => Some((50.0, 60.0)),
        "60" => Some((60.0, 1e9)),
        _ => None,
    }
}

fn cari_lhc(a: &Value) -> Result<Value, ApiError> {
    let cari = teks(a, "cari").to_uppercase();
    let petak = teks(a, "petak").to_uppercase();
    let blok = teks(a, "blok");
    let jenis = teks(a, "jenis").to_uppercase();
    let (d_min, d_maks) = rentang_kelas(&teks(a, "kelas")).unwrap_or((-1.0, 1e12));
    // pakai: '' semua · 'belum' belum di Pengukuran/LHP · 'sudah' sudah di salah satunya
    let pakai = teks(a, "pakai");
    if cari.is_empty() && petak.is_empty() && blok.is_empty() && jenis.is_empty() {
        return Ok(json!([]));
    }
    let batas = a.get("batas").and_then(Value::as_i64).unwrap_or(100).clamp(1, 500);
    let c = lokal()?;
    let mut st = c
        .prepare(&format!(
            "SELECT {KOL_POHON} FROM lhc
             WHERE (?1 = '' OR UPPER(id_barcode) LIKE '%' || ?1 || '%' OR UPPER(no_pohon) = ?1)
               AND (?2 = '' OR UPPER(petak) = ?2) AND (?3 = '' OR kode_blok = ?3) AND (?4 = '' OR UPPER(jenis) = ?4)
               AND COALESCE(diameter, 0) >= ?5 AND COALESCE(diameter, 0) < ?6
               AND (?8 = '' OR (?8 = 'belum') = (COALESCE(pakai_ukur, '') = '' AND COALESCE(pakai_lhp, '') = ''))
             ORDER BY (UPPER(id_barcode) = ?1) DESC, kode_blok, petak, CAST(no_pohon AS INTEGER) LIMIT ?7"
        ))
        .map_err(galat_sqlite)?;
    let v: Vec<Value> = st
        .query_map(params![cari, petak, blok, jenis, d_min, d_maks, batas, pakai], pohon_json)
        .map_err(galat_sqlite)?
        .filter_map(Result::ok)
        .collect();
    Ok(json!(v))
}

/// Isi daftar pilihan pencarian pohon dari salinan LHC: blok, petak per blok, jenis.
fn pilihan_lhc() -> Result<Value, ApiError> {
    let c = lokal()?;
    let daftar = |sql: &str| -> Result<Vec<Value>, ApiError> {
        let mut st = c.prepare(sql).map_err(galat_sqlite)?;
        let v = st
            .query_map([], |r| Ok(json!([r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?])))
            .map_err(galat_sqlite)?
            .filter_map(Result::ok)
            .collect();
        Ok(v)
    };
    Ok(json!({
        "blok": daftar("SELECT DISTINCT kode_blok, NULL FROM lhc WHERE kode_blok IS NOT NULL ORDER BY 1")?,
        "petak": daftar("SELECT DISTINCT kode_blok, petak FROM lhc WHERE petak IS NOT NULL ORDER BY 1, 2")?,
        "jenis": daftar("SELECT DISTINCT jenis, kelompok_jenis FROM lhc WHERE jenis IS NOT NULL ORDER BY 1")?,
    }))
}

/// LHC blok terpilih + master jenis & TPn → SQLite (LHC blok lain diganti).
async fn sinkron(s: &AppState, a: &Value) -> Result<Value, ApiError> {
    online(s).await?;
    let blok: Vec<String> = a
        .get("blok")
        .and_then(Value::as_array)
        .map(|x| x.iter().filter_map(Value::as_str).map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect())
        .unwrap_or_default();
    if blok.is_empty() {
        return Err(salah("Pilih minimal satu blok"));
    }
    type BarisLhc = (
        String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<f64>, Option<f64>,
        Option<String>, Option<String>,
    );
    // pemakaian dicocokkan dengan barcode pohon (akhiran potongan .NN dibuang), seperti laporan Pemanenan
    let lhc: Vec<BarisLhc> = sqlx::query_as(
        "WITH l AS (SELECT TRIM(id_barcode) AS bc, kode_blok, id_petak, no_pohon::text AS no_pohon, jenis, kelompok_jenis,
                           diameter_cm::float8 AS d, volume_m3::float8 AS v
                    FROM t_lhc WHERE kode_blok = ANY($1) AND id_barcode IS NOT NULL AND TRIM(id_barcode) <> ''),
              u AS (SELECT regexp_replace(TRIM(p.id_barcode), '\\.\\d+$', '') AS bc, string_agg(TRIM(p.id_barcode), ', ' ORDER BY p.id_barcode) AS daftar
                    FROM t_lhc_pengukuran p WHERE p.kode_blok = ANY($1) AND p.id_barcode IS NOT NULL GROUP BY 1),
              h AS (SELECT regexp_replace(TRIM(b.id_barcode), '\\.\\d+$', '') AS bc, string_agg(TRIM(b.id_barcode), ', ' ORDER BY b.id_barcode) AS daftar
                    FROM t_lhp_batang b WHERE b.kode_blok = ANY($1) AND b.id_barcode IS NOT NULL AND b.status_baris <> 'VOID' GROUP BY 1)
         SELECT l.bc, l.kode_blok, l.id_petak, l.no_pohon, l.jenis, l.kelompok_jenis, l.d, l.v, u.daftar, h.daftar
         FROM l LEFT JOIN u ON u.bc = l.bc LEFT JOIN h ON h.bc = l.bc",
    )
    .bind(&blok)
    .persistent(false)
    .fetch_all(&s.pool)
    .await
    .map_err(db::galat_db)?;
    let jenis: Vec<(String, String)> = sqlx::query_as("SELECT nama_jenis, kelompok FROM m_jenis_kayu WHERE status='Aktif'")
        .persistent(false)
        .fetch_all(&s.pool)
        .await
        .map_err(db::galat_db)?;
    let tpn: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT kode_tpn, nama_tpn FROM m_tpn").persistent(false).fetch_all(&s.pool).await.unwrap_or_default();
    let kontraktor: Vec<String> =
        sqlx::query_scalar("SELECT nama_kontraktor FROM m_kontraktor WHERE COALESCE(status::text, 'Aktif') = 'Aktif' ORDER BY 1")
            .persistent(false)
            .fetch_all(&s.pool)
            .await
            .unwrap_or_default();
    let mut c = lokal()?;
    let tx = c.transaction().map_err(galat_sqlite)?;
    tx.execute("DELETE FROM lhc", []).map_err(galat_sqlite)?;
    {
        let mut st = tx.prepare(&format!("INSERT OR REPLACE INTO lhc ({KOL_POHON}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)")).map_err(galat_sqlite)?;
        for r in &lhc {
            st.execute(params![r.0, r.1, r.2, r.3, r.4, r.5, r.6, r.7, r.8, r.9]).map_err(galat_sqlite)?;
        }
    }
    tx.execute("DELETE FROM jenis", []).map_err(galat_sqlite)?;
    for (n, k) in &jenis {
        tx.execute("INSERT OR REPLACE INTO jenis VALUES (?1,?2)", params![n, k]).map_err(galat_sqlite)?;
    }
    tx.execute("DELETE FROM tpn", []).map_err(galat_sqlite)?;
    for (k, n) in &tpn {
        tx.execute("INSERT OR REPLACE INTO tpn VALUES (?1,?2)", params![k, n]).map_err(galat_sqlite)?;
    }
    tx.execute("DELETE FROM kontraktor", []).map_err(galat_sqlite)?;
    for n in &kontraktor {
        tx.execute("INSERT OR REPLACE INTO kontraktor VALUES (?1)", params![n]).map_err(galat_sqlite)?;
    }
    for (k, v) in [("sinkron_waktu", chrono::Local::now().format("%Y-%m-%d %H:%M").to_string()), ("sinkron_blok", json!(blok).to_string())] {
        tx.execute("INSERT OR REPLACE INTO meta VALUES (?1,?2)", params![k, v]).map_err(galat_sqlite)?;
    }
    tx.commit().map_err(galat_sqlite)?;
    let belum = lhc.iter().filter(|r| r.8.is_none() && r.9.is_none()).count();
    Ok(json!({ "lhc": lhc.len(), "belum": belum, "jenis": jenis.len(), "tpn": tpn.len(), "kontraktor": kontraktor.len() }))
}

/// Baris pengajuan ke Pengukuran: objek berkunci kolom templat unggah Pengukuran
/// (`id_batang, tanggal_pengukuran, blok_rkt, petak, kode_tpn, jenis, id_barcode, no_pohon, panjang,
/// diameter_pangkal, diameter_ujung, diameter_rata, volume, keterangan, kontraktor, gr, pct_gr, vol_gr`).
fn baris_pengukuran(b: &Value) -> Result<Vec<String>, String> {
    let obj = b.as_object().ok_or("tiap baris harus objek")?;
    if let Some(k) = obj.keys().find(|k| !crate::unggah_pengukuran::KEYS.contains(&k.as_str())) {
        return Err(format!("kolom '{k}' tidak dikenal untuk tujuan pengukuran"));
    }
    Ok(crate::unggah_pengukuran::KEYS
        .iter()
        .map(|k| match obj.get(*k) {
            Some(Value::String(t)) => t.trim().chars().take(300).collect(),
            Some(Value::Number(n)) => n.to_string(),
            _ => String::new(),
        })
        .collect())
}

async fn kirim(s: &AppState, u: &AuthUser, plugin: &str, a: &Value) -> Result<Value, ApiError> {
    online(s).await?;
    pastikan_tabel(&s.pool).await?;
    let tujuan = teks(a, "tujuan").if_empty(TUJUAN_PENGUKURAN);
    if tujuan != TUJUAN_PENGUKURAN {
        return Err(salah(&format!("Tujuan pengajuan '{tujuan}' tidak dikenal")));
    }
    let baris = a.get("baris").and_then(Value::as_array).cloned().unwrap_or_default();
    if baris.is_empty() || baris.len() > 5000 {
        return Err(salah("Pengajuan wajib berisi 1–5000 baris"));
    }
    for (i, b) in baris.iter().enumerate() {
        baris_pengukuran(b).map_err(|e| salah(&format!("baris {}: {e}", i + 1)))?;
    }
    let refs: Vec<Option<String>> = (0..baris.len())
        .map(|i| a.get("ref").and_then(|r| r.get(i)).map(|v| match v { Value::String(t) => t.clone(), x => x.to_string() }))
        .collect();
    let volume: f64 = baris
        .iter()
        .filter_map(|b| match &b["volume"] { Value::Number(n) => n.as_f64(), Value::String(t) => t.replace(',', ".").parse().ok(), _ => None })
        .sum();
    let uid = u.uid();
    let mut tx = db::transaksi(&s.pool, &uid).await?;
    // nomor dari yang terbesar hari ini (bukan jumlah baris: menarik pengajuan membuat nomor bentrok)
    let hari = chrono::Utc::now().format("%Y%m%d").to_string();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('sipuhh_plugin_nomor'))").execute(&mut *tx).await.map_err(db::galat_db)?;
    let urut: i64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(substring(no_pengajuan from '-([0-9]{1,9})$')::bigint), 0) + 1 FROM t_plugin_pengajuan WHERE split_part(no_pengajuan, '-', 2) = $1",
    )
    .bind(&hari)
    .fetch_one(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    let awalan: String = plugin.split('-').filter_map(|w| w.chars().next()).collect::<String>().to_uppercase();
    let no = format!("{}-{}-{:04}", if awalan.is_empty() { "PL".into() } else { awalan }, hari, urut);
    let pid: i32 = sqlx::query_scalar(
        "INSERT INTO t_plugin_pengajuan (plugin_id, tujuan, no_pengajuan, jumlah, volume, diajukan_oleh, diajukan_nama)
         VALUES ($1, $2, $3, $4, ROUND($5::numeric, 2), NULLIF($6, '')::int, $7) RETURNING id",
    )
    .bind(plugin)
    .bind(&tujuan)
    .bind(&no)
    .bind(baris.len() as i32)
    .bind(volume)
    .bind(&uid)
    .bind(u.0.nama.clone().unwrap_or_default())
    .fetch_one(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    // satu pernyataan: 5000 perjalanan ke basis data jauh menahan satu dari tiga koneksi
    sqlx::query(
        "INSERT INTO t_plugin_pengajuan_baris (pengajuan_id, urut, ref_id, data)
         SELECT $1, n::int, x->>'r', x->'d' FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(x, n)",
    )
    .bind(pid)
    .bind(json!(baris.iter().zip(&refs).map(|(d, r)| json!({ "r": r, "d": d })).collect::<Vec<_>>()).to_string())
    .persistent(false)
    .execute(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    tx.commit().await.map_err(db::galat_db)?;
    Ok(json!({ "id": pid, "no_pengajuan": no, "jumlah": baris.len() }))
}

// ── review (peninjau / penyetuju modul `plugin` di Master → Alur Persetujuan; superadmin selalu) ──

async fn butuh_peran(s: &AppState, u: &AuthUser, tinjau: bool, setuju: bool) -> Result<(), ApiError> {
    let (t, st) = crate::persetujuan::peran(&s.pool, u, "plugin").await?;
    if (tinjau && t) || (setuju && st) {
        return Ok(());
    }
    Err(ApiError::new(StatusCode::FORBIDDEN, "Anda bukan peninjau/penyetuju pengajuan plugin"))
}


async fn review_daftar(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    butuh_peran(&s, &u, true, true).await?;
    pastikan_tabel(&s.pool).await?;
    let st = a.get("status").cloned().unwrap_or_default();
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT p.id, p.plugin_id, a.nama AS plugin_nama, p.tujuan, p.no_pengajuan, p.status, p.jumlah, p.volume,
                    p.diajukan_nama, p.diajukan_pada, p.ditinjau_pada, p.diputus_pada, p.catatan, p.hasil->>'pesan' AS hasil_pesan,
                    COALESCE(ut.nama, ut.username) AS ditinjau_nama, COALESCE(ud.nama, ud.username) AS diputus_nama
             FROM t_plugin_pengajuan p LEFT JOIN m_plugin_app a ON a.id = p.plugin_id
             LEFT JOIN m_user ut ON ut.id = p.ditinjau_oleh LEFT JOIN m_user ud ON ud.id = p.diputus_oleh
             WHERE ($1 = '' OR p.status = $1 OR ($1 = 'terbuka' AND p.status IN ('diajukan','ditinjau')))
             ORDER BY (p.status IN ('diajukan','ditinjau')) DESC, p.diajukan_pada DESC LIMIT 500",
        )
        .bind(st),
    )
    .await?;
    Ok(Json(json!({ "pengajuan": rows })).into_response())
}

async fn muat(s: &AppState, id: i32) -> Result<(Map<String, Value>, Vec<Value>), ApiError> {
    pastikan_tabel(&s.pool).await?;
    let kepala = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT p.id, p.plugin_id, a.nama AS plugin_nama, p.tujuan, p.no_pengajuan, p.status, p.jumlah, p.volume,
                    p.diajukan_oleh, p.diajukan_nama, p.diajukan_pada, p.ditinjau_pada, p.diputus_pada, p.catatan, p.hasil,
                    COALESCE(ut.nama, ut.username) AS ditinjau_nama, COALESCE(ud.nama, ud.username) AS diputus_nama
             FROM t_plugin_pengajuan p LEFT JOIN m_plugin_app a ON a.id = p.plugin_id
             LEFT JOIN m_user ut ON ut.id = p.ditinjau_oleh LEFT JOIN m_user ud ON ud.id = p.diputus_oleh
             WHERE p.id = $1",
        )
        .bind(id),
    )
    .await?
    .into_iter()
    .next()
    .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Pengajuan tidak ditemukan"))?;
    let baris: Vec<Value> = sqlx::query_scalar("SELECT data FROM t_plugin_pengajuan_baris WHERE pengajuan_id = $1 ORDER BY urut")
        .bind(id)
        .persistent(false)
        .fetch_all(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok((kepala, baris))
}

/// Rincian pengajuan: peninjau/penyetuju, superadmin, monitor (riwayat), dan pengaju sendiri.
/// `boleh_tindak` hanya untuk peninjau/penyetuju; yang lain melihat saja (cek pemakaian tidak dikirim).
async fn review_detail(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let (kepala, baris) = muat(&s, id).await?;
    let (t, st) = crate::persetujuan::peran(&s.pool, &u, "plugin").await?;
    let pemilik = kepala.get("diajukan_oleh").and_then(Value::as_i64).map(|v| v.to_string()).as_deref() == Some(u.uid().as_str());
    if !(t || st || pemilik || u.role() == "monitor") {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Anda tidak berhak melihat pengajuan ini"));
    }
    // cek pemakaian hanya berarti sebelum diputus: pengajuan yang sudah disetujui pasti "bentrok" dengan dirinya sendiri
    let terbuka = matches!(kepala.get("status").and_then(Value::as_str), Some("diajukan" | "ditinjau"));
    let cek = if (t || st) && terbuka { cek_pemakaian(&s, &baris).await? } else { Vec::new() };
    Ok(Json(json!({ "pengajuan": kepala, "baris": baris, "cek": cek, "kolom": crate::unggah_pengukuran::KEYS, "boleh_tindak": t || st })).into_response())
}

/// Status pemakaian tiap baris pengajuan, LANGSUNG dari basis data (salinan di perangkat pengaju
/// bisa sudah usang): barcode batang yang sama persis sudah ada (pasti bentrok: id_barcode unik),
/// pohon yang sama sudah punya batang lain di Pengukuran / LHP, dan No. Batang yang sudah dipakai.
async fn cek_pemakaian(s: &AppState, baris: &[Value]) -> Result<Vec<Value>, ApiError> {
    let t = |b: &Value, k: &str| b.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    let bc: Vec<String> = baris.iter().map(|b| t(b, "id_barcode")).collect();
    let pohon: Vec<String> = bc.iter().map(|x| crate::unggah::buang_akhiran_angka(x)).collect();
    let idk: Vec<String> = baris.iter().map(|b| t(b, "id_batang")).collect();
    // (asal, id_barcode, id_kayu, blok, petak): blok & petak hanya terisi untuk Pengukuran
    type Pakai = (String, String, String, String, String);
    let rows: Vec<Pakai> = sqlx::query_as(
        "SELECT 'ukur', TRIM(id_barcode), id_kayu, TRIM(COALESCE(kode_blok,'')), TRIM(COALESCE(petak,'')) FROM t_lhc_pengukuran
           WHERE regexp_replace(TRIM(id_barcode), '\\.\\d+$', '') = ANY($1) OR id_kayu = ANY($2)
         UNION ALL
         SELECT 'lhp', TRIM(id_barcode), id_kayu, '', '' FROM t_lhp_batang
           WHERE status_baris <> 'VOID' AND regexp_replace(TRIM(id_barcode), '\\.\\d+$', '') = ANY($1)",
    )
    .bind(&pohon)
    .bind(&idk)
    .persistent(false)
    .fetch_all(&s.pool)
    .await
    .map_err(db::galat_db)?;
    // jenis harus PERSIS sama dengan Master > Jenis Kayu (huruf besar/kecil ikut dicek)
    let master_jenis: Vec<String> = sqlx::query_scalar("SELECT nama_jenis FROM m_jenis_kayu WHERE status='Aktif'")
        .persistent(false)
        .fetch_all(&s.pool)
        .await
        .map_err(db::galat_db)?;
    Ok((0..baris.len())
        .map(|i| {
            let jenis = t(&baris[i], "jenis");
            let jenis_salah = !master_jenis.iter().any(|m| m.trim() == jenis);
            let jenis_saran = master_jenis.iter().find(|m| m.trim().eq_ignore_ascii_case(&jenis)).map(|m| m.trim().to_string());
            let dasar = &pohon[i];
            let pada = |asal: &str| -> Vec<String> {
                rows.iter()
                    .filter(|r| r.0 == asal && !dasar.is_empty() && crate::unggah::buang_akhiran_angka(&r.1).eq_ignore_ascii_case(dasar))
                    .map(|r| format!("{} ({})", r.1, r.2))
                    .collect()
            };
            let (ukur, lhp) = (pada("ukur"), pada("lhp"));
            let baris_sama = rows.iter().find(|r| !bc[i].is_empty() && r.1.eq_ignore_ascii_case(&bc[i]));
            let baris_id = rows.iter().find(|r| r.0 == "ukur" && !idk[i].is_empty() && r.2.eq_ignore_ascii_case(&idk[i]));
            let (sama, id_dipakai) = (baris_sama.is_some(), baris_id.is_some());
            // lokasi data yang sudah ada, untuk pesan bentrok (barcode dulu, lalu No. Batang)
            let lokasi = baris_sama.or(baris_id).map(|r| if r.0 == "ukur" { format!("Pengukuran blok {} petak {}", r.3, r.4) } else { "LHP".to_string() });
            let status = if sama || id_dipakai { "bentrok" } else if !lhp.is_empty() { "lhp" } else if !ukur.is_empty() { "pengukuran" } else { "belum" };
            json!({ "status": status, "barcode_sama": sama, "id_batang_dipakai": id_dipakai, "lokasi": lokasi, "pengukuran": ukur, "lhp": lhp,
                    "jenis_salah": jenis_salah, "jenis_saran": jenis_saran })
        })
        .collect())
}

/// Pemeriksaan lengkap: aturan unggah Pengukuran (`proses(uji)`) DITAMBAH bentrok barcode batang /
/// No. Batang dengan data yang sudah ada. Unggah lama menghitung barcode ganda sebagai "duplikat"
/// lalu melewatinya diam-diam (id_barcode unik), jadi bentrok wajib menggagalkan pemeriksaan.
async fn periksa_lengkap(s: &AppState, u: &AuthUser, baris: &[Value]) -> Result<(StatusCode, Value), ApiError> {
    let (kode, mut hasil) = ke_pengukuran(s, u, baris, true).await?;
    let cek = cek_pemakaian(s, baris).await?;
    let bentrok: Vec<Value> = baris
        .iter()
        .zip(&cek)
        .filter(|(_, c)| c["status"] == "bentrok" || c["jenis_salah"] == true)
        .map(|(b, c)| {
            let mut err = Vec::new();
            if c["status"] == "bentrok" {
                let lok = c["lokasi"].as_str().unwrap_or("Pengukuran/LHP");
                let alasan = if c["barcode_sama"] == true { format!("barcode batang sudah ada di {lok}") } else { format!("No. Batang sudah ada di {lok}") };
                err.push(format!("{} ({})", alasan, b.get("id_barcode").and_then(Value::as_str).unwrap_or("")));
            }
            if c["jenis_salah"] == true {
                let jenis = b.get("jenis").and_then(Value::as_str).unwrap_or("").trim();
                err.push(match c["jenis_saran"].as_str() {
                    Some(m) => format!("Jenis \"{jenis}\" tidak sama dengan master (huruf besar/kecil) — seharusnya \"{m}\""),
                    None => format!("Jenis \"{jenis}\" tidak ada di Master > Jenis Kayu"),
                });
            }
            json!({ "id_batang": b.get("id_batang"), "error": err })
        })
        .collect();
    if !bentrok.is_empty() {
        if let Some(m) = hasil.as_object_mut() {
            m.insert("ok".into(), json!(false));
            m.insert("error".into(), json!(format!("{} baris bentrok dengan data yang sudah ada / jenis tidak sesuai master", bentrok.len())));
            let mut d = m.get("detail_error").and_then(Value::as_array).cloned().unwrap_or_default();
            d.extend(bentrok);
            m.insert("detail_error".into(), json!(d));
        }
    }
    Ok((kode, hasil))
}

/// Jalankan `unggah_pengukuran::proses` atas baris pengajuan (`uji` = hanya memeriksa).
async fn ke_pengukuran(s: &AppState, u: &AuthUser, baris: &[Value], uji: bool) -> Result<(StatusCode, Value), ApiError> {
    let judul = crate::unggah_pengukuran::judul_templat();
    let mut mentah = Vec::new();
    for b in baris {
        let v = baris_pengukuran(b).map_err(|e| salah(&e))?;
        mentah.push(crate::unggah_pengukuran::baris_teks(&judul, v));
    }
    let r = crate::unggah_pengukuran::proses(s, u, judul, mentah, uji).await?;
    let st = r.status();
    let badan = axum::body::to_bytes(r.into_body(), 4 * 1024 * 1024).await.unwrap_or_default();
    Ok((st, serde_json::from_slice(&badan).unwrap_or(Value::Null)))
}

/// Aturan sama dengan alur persetujuan: pengajuan sendiri tak bisa diperiksa/disetujui sendiri, dan
/// pengajuan admin hanya diputus superadmin.
async fn bukan_milik_sendiri(s: &AppState, u: &AuthUser, kepala: &db::Baris) -> Result<(), ApiError> {
    if u.role() == "superadmin" {
        return Ok(());
    }
    let oleh = kepala.get("diajukan_oleh").and_then(Value::as_i64);
    if oleh.map(|v| v.to_string()).as_deref() == Some(u.uid().as_str()) {
        return Err(salah("Pengajuan sendiri tidak bisa diperiksa atau disetujui sendiri"));
    }
    let role: Option<String> = sqlx::query_scalar("SELECT role::text FROM m_user WHERE id=$1")
        .bind(oleh.unwrap_or(0) as i32)
        .persistent(false)
        .fetch_optional(&s.pool)
        .await
        .map_err(db::galat_db)?;
    if crate::persetujuan::admin_khusus_sa(role.as_deref(), "plugin") {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Pengajuan admin hanya diputus superadmin"));
    }
    Ok(())
}

async fn periksa(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    // penyetuju juga boleh memeriksa ulang (Setujui mensyaratkan status ditinjau)
    butuh_peran(&s, &u, true, true).await?;
    let (kepala, baris) = muat(&s, id).await?;
    bukan_milik_sendiri(&s, &u, &kepala).await?;
    let (kode, hasil) = periksa_lengkap(&s, &u, &baris).await?;
    if kepala.get("status").and_then(Value::as_str) == Some("diajukan") {
        let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
        db::jalankan(
            &mut c,
            sqlx::query(
                "UPDATE t_plugin_pengajuan SET status='ditinjau', ditinjau_oleh=NULLIF($2, '')::int, ditinjau_pada=NOW()
                 WHERE id=$1 AND status='diajukan'",
            )
            .bind(id)
            .bind(u.uid()),
        )
        .await?;
    }
    Ok(Json(json!({ "http": kode.as_u16(), "periksa": hasil })).into_response())
}

async fn setujui(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    butuh_peran(&s, &u, false, true).await?;
    let (kepala, baris) = muat(&s, id).await?;
    bukan_milik_sendiri(&s, &u, &kepala).await?;
    match kepala.get("status").and_then(Value::as_str).unwrap_or("") {
        "ditinjau" => {}
        "diajukan" => return Err(salah("Periksa (review) pengajuan ini dulu sebelum menyetujui")),
        st => return Err(salah(&format!("Pengajuan sudah {st}"))),
    }
    let (kode, uji) = periksa_lengkap(&s, &u, &baris).await?;
    if kode != StatusCode::OK || uji["ok"] != true {
        return Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": "Pengajuan belum lolos pemeriksaan — tolak dengan catatan agar pengaju memperbaikinya.", "periksa": uji })),
        )
            .into_response());
    }
    // klaim dulu: dua penyetuju yang menekan bersamaan tidak menulis dua kali
    let klaim = sqlx::query("UPDATE t_plugin_pengajuan SET status='diproses', diputus_pada=NOW() WHERE id=$1 AND status='ditinjau'")
        .bind(id)
        .execute(&s.pool)
        .await
        .map_err(db::galat_db)?;
    if klaim.rows_affected() == 0 {
        return Err(salah("Pengajuan sedang/sudah diproses penyetuju lain"));
    }
    let (kode, mut hasil) = match ke_pengukuran(&s, &u, &baris, false).await {
        Ok(x) => x,
        Err(e) => {
            lepas_klaim(&s, id).await;
            return Err(e);
        }
    };
    if kode != StatusCode::OK {
        lepas_klaim(&s, id).await;
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(json!({ "error": "Gagal menulis ke Pengukuran", "hasil": hasil }))).into_response());
    }
    // catat id baris yang ditulis: "kembalikan ke draf" hanya menghapus baris ini, bukan baris lain ber-barcode sama
    let (bc, kayu) = kunci_baris(&baris);
    let ids: Vec<i64> = sqlx::query_scalar(SQL_ID_PENGAJUAN)
        .bind(&bc).bind(&kayu).persistent(false).fetch_all(&s.pool).await.map_err(db::galat_db)?;
    if !hasil.is_object() {
        hasil = json!({ "hasil": hasil });
    }
    hasil["id_pengukuran"] = json!(ids);
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query("UPDATE t_plugin_pengajuan SET status='disetujui', diputus_oleh=NULLIF($2, '')::int, diputus_pada=NOW(), hasil=$3 WHERE id=$1")
            .bind(id)
            .bind(u.uid())
            .bind(&hasil),
    )
    .await?;
    Ok(Json(json!({ "ok": true, "hasil": hasil })).into_response())
}

/// Pasangan (barcode, id batang) baris pengajuan; dipakai `SQL_ID_PENGAJUAN`.
fn kunci_baris(baris: &[Value]) -> (Vec<String>, Vec<String>) {
    let t = |b: &Value, k: &str| b.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    baris
        .iter()
        .map(|b| (t(b, "id_barcode"), t(b, "id_batang").to_lowercase()))
        .filter(|(bc, k)| !bc.is_empty() && !k.is_empty())
        .unzip()
}

/// Id Pengukuran yang barcode DAN id batangnya sama dengan baris pengajuan ($1 barcode, $2 id batang huruf kecil).
const SQL_ID_PENGAJUAN: &str = "SELECT p.id::bigint FROM t_lhc_pengukuran p
     JOIN unnest($1::text[], $2::text[]) AS a(bc, kayu) ON TRIM(p.id_barcode) = a.bc AND LOWER(TRIM(p.id_kayu)) = a.kayu";

/// Kembalikan pengajuan dari 'diproses' ke 'ditinjau' bila penulisan gagal (bisa dicoba lagi).
async fn lepas_klaim(s: &AppState, id: i32) {
    let _ = sqlx::query("UPDATE t_plugin_pengajuan SET status='ditinjau', diputus_pada=NULL WHERE id=$1 AND status='diproses'")
        .bind(id)
        .execute(&s.pool)
        .await;
}

/// Saat server mulai: pengajuan yang tertinggal 'diproses' > 15 menit dikembalikan ke 'ditinjau'
/// (yang lebih baru mungkin sedang ditulis server lain yang berbagi DB).
/// Penulisan Pengukuran melewati baris kembar, jadi mengulang penyetujuan tidak menggandakan data.
pub async fn pulihkan_macet(pool: &sqlx::PgPool) {
    if let Err(e) = sqlx::query(
        "UPDATE t_plugin_pengajuan SET status='ditinjau', diputus_pada=NULL
          WHERE status='diproses' AND (diputus_pada IS NULL OR diputus_pada < NOW() - interval '15 minutes')",
    )
        .execute(pool)
        .await
    {
        eprintln!("plugin: gagal memulihkan pengajuan macet: {e}");
    }
}

async fn tolak(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    butuh_peran(&s, &u, true, true).await?;
    pastikan_tabel(&s.pool).await?;
    let catatan = d.get("catatan").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if catatan.is_empty() {
        return Err(salah("Tulis alasan penolakan supaya pengaju tahu yang harus diperbaiki"));
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = db::jalankan(
        &mut c,
        sqlx::query(
            "UPDATE t_plugin_pengajuan SET status='ditolak', diputus_oleh=NULLIF($2, '')::int, diputus_pada=NOW(), catatan=$3
             WHERE id=$1 AND status IN ('diajukan','ditinjau')",
        )
        .bind(id)
        .bind(u.uid())
        .bind(catatan.chars().take(2000).collect::<String>()),
    )
    .await?;
    if n == 0 {
        return Err(salah("Pengajuan sudah diputus"));
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// Superadmin: pengajuan yang sudah disetujui (salah input) dikembalikan ke pengaju sebagai draf.
/// Batang yang ditulisnya dihapus dari Pengukuran (supaya pengajuan perbaikan tidak bentrok), lalu status
/// menjadi 'ditolak' + `hasil.dikembalikan` — plugin membaca 'ditolak' sebagai "kembali draf + catatan".
/// Ditolak bila batangnya sudah dipakai LHP / Buku Ukur / Klaim (data turunan harus dibereskan dulu).
async fn kembalikan(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    if u.role() != "superadmin" {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Hanya superadmin yang bisa mengembalikan pengajuan yang sudah disetujui"));
    }
    let catatan = d.get("catatan").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if catatan.is_empty() {
        return Err(salah("Tulis alasan pengembalian supaya pengaju tahu yang harus diperbaiki"));
    }
    let (kepala, baris) = muat(&s, id).await?;
    if kepala.get("status").and_then(Value::as_str) != Some("disetujui") {
        return Err(salah("Hanya pengajuan yang sudah disetujui yang bisa dikembalikan ke draf"));
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    // kunci baris pengajuan: dua klik bersamaan tidak menghapus dua kali
    let st: Option<String> = sqlx::query_scalar("SELECT status FROM t_plugin_pengajuan WHERE id=$1 FOR UPDATE")
        .bind(id).fetch_optional(&mut *tx).await.map_err(db::galat_db)?;
    if st.as_deref() != Some("disetujui") {
        return Err(salah("Pengajuan sudah berubah status — muat ulang"));
    }
    // hanya baris yang ditulis pengajuan ini: id tercatat saat disetujui; pengajuan lama → barcode DAN id batang harus cocok
    let tercatat: Option<Vec<i64>> = kepala
        .get("hasil")
        .and_then(|h| h.get("id_pengukuran"))
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    let ids: Vec<i64> = match tercatat {
        Some(v) => sqlx::query_scalar("SELECT id::bigint FROM t_lhc_pengukuran WHERE id = ANY($1::bigint[])")
            .bind(&v).persistent(false).fetch_all(&mut *tx).await.map_err(db::galat_db)?,
        None => {
            let (bc, kayu) = kunci_baris(&baris);
            sqlx::query_scalar(SQL_ID_PENGAJUAN).bind(&bc).bind(&kayu).persistent(false).fetch_all(&mut *tx).await.map_err(db::galat_db)?
        }
    };
    let dipakai: Vec<String> = sqlx::query_scalar(
        "SELECT p.id_kayu || ' (' || CONCAT_WS(', ',
                CASE WHEN EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.status_baris <> 'VOID' AND (l.id_kayu = p.id_kayu OR TRIM(l.id_barcode) = TRIM(p.id_barcode))) THEN 'LHP' END,
                CASE WHEN EXISTS (SELECT 1 FROM t_buku_ukur b WHERE LOWER(b.id_batang) = LOWER(p.id_kayu)) THEN 'Buku Ukur' END,
                CASE WHEN EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = p.id_kayu OR TRIM(k.id_barcode) = TRIM(p.id_barcode)) THEN 'Klaim' END) || ')'
           FROM t_lhc_pengukuran p
          WHERE p.id = ANY($1::bigint[])
            AND (EXISTS (SELECT 1 FROM t_lhp_batang l WHERE l.status_baris <> 'VOID' AND (l.id_kayu = p.id_kayu OR TRIM(l.id_barcode) = TRIM(p.id_barcode)))
              OR EXISTS (SELECT 1 FROM t_buku_ukur b WHERE LOWER(b.id_batang) = LOWER(p.id_kayu))
              OR EXISTS (SELECT 1 FROM t_klaim_penarikan k WHERE k.id_kayu = p.id_kayu OR TRIM(k.id_barcode) = TRIM(p.id_barcode)))
          ORDER BY 1",
    )
    .bind(&ids).persistent(false).fetch_all(&mut *tx).await.map_err(db::galat_db)?;
    if !dipakai.is_empty() {
        return Err(ApiError::new(StatusCode::CONFLICT, &format!(
            "{} batang sudah dipakai data lanjutan, hapus dulu dari sana: {}",
            dipakai.len(), dipakai.iter().take(20).cloned().collect::<Vec<_>>().join("; "))));
    }
    let terhapus = sqlx::query("DELETE FROM t_lhc_pengukuran WHERE id = ANY($1::bigint[])")
        .bind(&ids).persistent(false).execute(&mut *tx).await.map_err(db::galat_db)?.rows_affected();
    let pesan = format!("Dikembalikan ke draf oleh superadmin; {terhapus} batang dihapus dari Pengukuran");
    sqlx::query(
        "UPDATE t_plugin_pengajuan SET status='ditolak', diputus_oleh=NULLIF($2, '')::int, diputus_pada=NOW(), catatan=$3,
                hasil = COALESCE(hasil, '{}'::jsonb) || jsonb_build_object('dikembalikan', true, 'pesan', $4::text)
          WHERE id=$1",
    )
    .bind(id).bind(u.uid()).bind(format!("Dikembalikan ke draf: {}", catatan.chars().take(1900).collect::<String>())).bind(&pesan)
    .execute(&mut *tx).await.map_err(db::galat_db)?;
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "terhapus": terhapus, "pesan": pesan })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baris_pengukuran_hanya_kolom_templat() {
        let v = baris_pengukuran(&json!({"id_batang": "C1", "panjang": 8.5, "volume": "2,42"})).unwrap();
        assert_eq!(v.len(), crate::unggah_pengukuran::KEYS.len());
        // indeks mengikuti KEYS (petak_lapangan di 4 menggeser panjang → 9, volume → 13)
        assert_eq!((v[0].as_str(), v[9].as_str(), v[13].as_str()), ("C1", "8.5", "2,42"));
        assert!(baris_pengukuran(&json!({"id_batang": "C1", "status_lhp": "SUDAH_LHP"})).is_err());
        assert!(baris_pengukuran(&json!(["x"])).is_err());
    }

    #[test]
    fn kelas_diameter_lhc() {
        assert_eq!(rentang_kelas("10"), Some((0.0, 20.0)));
        assert_eq!(rentang_kelas("60").map(|r| r.0), Some(60.0));
        assert_eq!(rentang_kelas(""), None);
    }

    #[test]
    fn koleksi_dibatasi() {
        assert!(koleksi_sah("ukur").is_ok());
        assert!(koleksi_sah("../x").is_err() && koleksi_sah("").is_err());
    }
}

#[cfg(test)]
mod uji_penyimpanan {
    use super::*;

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SKEMA_LOKAL).unwrap();
        c
    }

    #[test]
    fn total_ikut_simpan_dan_hapus() {
        let mut c = db();
        simpan_dok(&mut c, "p", "1", "k", "a", "12345", 1000).unwrap();
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 5);
        // dokumen yang sama diganti: ukuran lama dikurangkan
        simpan_dok(&mut c, "p", "1", "k", "a", "123", 1000).unwrap();
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 3);
        assert_eq!(hapus_dok(&mut c, "p", "1", "k", "a").unwrap(), 1);
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 0);
    }

    #[test]
    fn koleksi_beda_dengan_id_sama_tidak_saling_menimpa() {
        let mut c = db();
        simpan_dok(&mut c, "p", "1", "k1", "a", "12345", 1000).unwrap();
        simpan_dok(&mut c, "p", "1", "k2", "a", "12345", 1000).unwrap();
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 10);
        // penghitung ikut terhitung bila baris penghitung belum ada (data sebelum perubahan ini)
        c.execute("DELETE FROM dok_ukuran", []).unwrap();
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 10);
    }

    #[test]
    fn tolak_bila_melewati_batas_dan_pengguna_lain_tak_terpengaruh() {
        let mut c = db();
        simpan_dok(&mut c, "p", "1", "k", "a", "12345", 10).unwrap();
        assert!(simpan_dok(&mut c, "p", "1", "k", "b", "123456", 10).is_err());
        assert_eq!(ukuran_terpakai(&c, "p", "1").unwrap(), 5);
        assert_eq!(ukuran_terpakai(&c, "p", "2").unwrap(), 0);
    }
}

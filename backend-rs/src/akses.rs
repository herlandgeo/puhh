//! Pembatasan akses per user. User dengan `m_user.akses_terbatas` hanya boleh membuka modul yang
//! dicentang superadmin (`m_user_modul`), termasuk plugin `plugin:<id>`. Pembatasan ini ADALAH
//! tambahan: matriks role (Hak Akses) tetap berlaku, jadi keduanya harus lolos. User biasa
//! (`akses_terbatas = false`) dan superadmin tidak terpengaruh.
//! Bagian (`m_user.bagian` → `m_bagian`): user tanpa batasan sendiri mengikuti batasan bagiannya.

use crate::auth::AppState;
use crate::db;
use crate::guard::{autentikasi, ApiError, AuthUser};
use crate::jwt::TokenKind;
use axum::{
    extract::{Path, Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// (kunci, nama tampilan, awalan jalur API). Jalur dicocokkan per segmen (`/api/lhp` juga `/api/lhp/3`).
pub const MODUL: &[(&str, &str, &[&str])] = &[
    ("dashboard", "Dashboard", &["/api/dashboard", "/api/mobile/beranda"]),
    ("lhc", "LHC", &["/api/lhc"]),
    ("pengukuran", "Pengukuran", &["/api/pengukuran"]),
    ("lhp", "LHP & Stok (termasuk bucking & DKDS)", &["/api/lhp", "/api/bucking", "/api/afkir-kb", "/api/mobile/batang-cache", "/api/lacak-kayu"]),
    ("stapel", "Stapel Meter", &["/api/stapel-meter"]),
    ("penarikan", "Penarikan Kayu", &["/api/penarikan"]),
    ("penjualan", "Penjualan", &["/api/penjualan"]),
    ("qr", "QR & Scan", &["/api/qr"]),
    ("laporan", "Laporan", &["/api/laporan", "/api/laporan-harian"]),
    ("peta", "Monitoring Spasial", &["/api/gis"]),
    ("persetujuan", "Persetujuan", &["/api/persetujuan"]),
    ("industri", "Portal Industri", &["/api/industri"]),
    ("pembeli", "Pembeli (customer & kontrak)", &["/api/customer"]),
    ("master", "Master Data", &["/api/master"]),
    ("pengguna", "Manajemen User", &["/api/auth/user", "/api/auth/users", "/api/auth/online"]),
    ("audit", "Audit Log", &["/api/audit"]),
    ("pengaturan", "Pengaturan Sistem", &["/api/admin", "/api/template", "/api/asisten"]),
];

const TTL: Duration = Duration::from_secs(20);

/// Keadaan akun terkini di basis data (token akses sendiri berlaku 8 jam).
#[derive(Clone)]
struct Keadaan {
    aktif: bool,
    role: String,
    /// Token yang terbit sebelum saat ini (detik epoch) tidak berlaku; diisi saat ganti sandi.
    sesi_sejak: i64,
    batas: Option<HashSet<String>>,
}

type Cache = HashMap<i32, (Instant, Option<Keadaan>)>;
static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

/// Selisih jam antar-komputer yang ditoleransi (jam desktop vs server lain).
pub const TOLERANSI_JAM: i64 = 300;

/// Token terbit (`iat`) sebelum sesi dicabut?
pub fn sesi_dicabut(iat: u64, sesi_sejak: i64) -> bool {
    (iat as i64) + TOLERANSI_JAM < sesi_sejak
}

fn ada_di(path: &str, p: &str) -> bool {
    path == p || path.starts_with(&format!("{p}/"))
}

/// Kunci modul untuk sebuah jalur API; `None` = tidak dibatasi (mis. sesi, notifikasi).
pub fn modul_path(path: &str) -> Option<String> {
    if let Some(rest) = path.strip_prefix("/api/plugin-host/") {
        let id = rest.split('/').next().unwrap_or("");
        return (!id.is_empty()).then(|| format!("plugin:{id}"));
    }
    MODUL
        .iter()
        .find(|(_, _, awalan)| awalan.iter().any(|p| ada_di(path, p)))
        .map(|(k, _, _)| (*k).to_string())
}

/// `None` = tanpa pembatasan. `Some(set)` = hanya kunci dalam `set` yang boleh.
pub fn diizinkan(batas: Option<&HashSet<String>>, kunci: &str) -> bool {
    match batas {
        None => true,
        Some(s) => s.contains(kunci),
    }
}

/// Panggil setelah status, role, sandi, atau batas akses user berubah.
pub fn buang_cache(uid: i32) {
    if let Ok(mut c) = CACHE.lock() {
        if let Some(m) = c.as_mut() {
            m.remove(&uid);
        }
    }
}

/// Batas akses user, dari cache 20 detik bila masih segar.
pub async fn akses_user(pool: &sqlx::PgPool, uid: i32) -> Result<Option<HashSet<String>>, ApiError> {
    Ok(keadaan(pool, uid).await?.and_then(|k| k.batas))
}

/// Modul `kunci` boleh dibuka user ini? (untuk handler yang melayani data beberapa modul sekaligus)
pub async fn boleh(pool: &sqlx::PgPool, u: &AuthUser, kunci: &str) -> Result<bool, ApiError> {
    if u.role() == "superadmin" {
        return Ok(true);
    }
    let Ok(uid) = u.0.sub.parse::<i32>() else { return Ok(false) };
    Ok(diizinkan(akses_user(pool, uid).await?.as_ref(), kunci))
}

/// Batasan milik user didahulukan; selain itu batasan bagiannya.
const SQL_KEADAAN: &str = "
SELECT u.akses_terbatas OR COALESCE(b.terbatas, FALSE),
       CASE WHEN u.akses_terbatas THEN ARRAY(SELECT modul FROM m_user_modul WHERE user_id = u.id)
            ELSE COALESCE(b.modul, '{}') END,
       u.status::text, u.role::text, COALESCE(EXTRACT(EPOCH FROM u.sesi_sejak), 0)::bigint
  FROM m_user u LEFT JOIN m_bagian b ON b.nama = u.bagian WHERE u.id = $1";

const SQL_KEADAAN_LAMA: &str = "
SELECT u.akses_terbatas, ARRAY(SELECT modul FROM m_user_modul WHERE user_id = u.id), u.status::text, u.role::text,
       COALESCE(EXTRACT(EPOCH FROM u.sesi_sejak), 0)::bigint
  FROM m_user u WHERE u.id = $1";

async fn keadaan(pool: &sqlx::PgPool, uid: i32) -> Result<Option<Keadaan>, ApiError> {
    if let Ok(c) = CACHE.lock() {
        if let Some((t, v)) = c.as_ref().and_then(|m| m.get(&uid)) {
            if t.elapsed() < TTL {
                return Ok(v.clone());
            }
        }
    }
    let kueri = |sql: &'static str| sqlx::query_as::<_, (bool, Vec<String>, String, String, i64)>(sql)
        .bind(uid)
        .persistent(false)
        .fetch_optional(pool);
    // skema dipasang hanya bila kolomnya belum ada (42703): ALTER TABLE bisa lama menunggu tabel yang
    // sedang dipakai, dan jalur ini dilewati setiap permintaan. 42501 (tanpa hak baca m_bagian) TIDAK
    // jatuh ke kueri lama: itu membuang batasan bagian diam-diam; galatnya menolak modul (gagal tertutup).
    let belum_ada = |e: &sqlx::Error| matches!(e.as_database_error().and_then(|d| d.code()).as_deref(), Some("42703" | "42P01"));
    let baris = match kueri(SQL_KEADAAN).await {
        Err(e) if belum_ada(&e) => {
            crate::skema_tambahan::pastikan(pool).await;
            match kueri(SQL_KEADAAN).await {
                // akun desktop terbatas tak bisa memasang skema: tanpa bagian sampai server diperbarui
                Err(e) if belum_ada(&e) => kueri(SQL_KEADAAN_LAMA).await,
                r => r,
            }
        }
        r => r,
    }
    .map_err(db::galat_db)?;
    let hasil = baris.map(|(terbatas, modul, status, role, sesi_sejak)| Keadaan {
        aktif: status == "Aktif",
        // superadmin tak pernah dibatasi, juga lewat bagiannya (kalau tidak, menu User/Master hilang dari /auth/me)
        batas: (terbatas && role != "superadmin").then(|| modul.into_iter().collect::<HashSet<String>>()),
        role,
        sesi_sejak,
    });
    if let Ok(mut c) = CACHE.lock() {
        c.get_or_insert_with(HashMap::new).insert(uid, (Instant::now(), hasil.clone()));
    }
    Ok(hasil)
}

/// Middleware: pengguna terbatas yang membuka modul di luar daftarnya ditolak (403).
pub async fn guard_akses(State(s): State<AppState>, req: Request, next: Next) -> Response {
    let (parts, body) = req.into_parts();
    let claims = match autentikasi(&parts, &s.cfg, TokenKind::Access) {
        Ok(c) => c,
        // tanpa token yang valid, handler yang menolak seperti biasa
        Err(_) => return next.run(Request::from_parts(parts, body)).await,
    };
    let Ok(uid) = claims.sub.parse::<i32>() else {
        return ApiError::new(StatusCode::UNAUTHORIZED, "Token tidak valid").into_response();
    };
    let path = parts.uri.path().to_string();
    // denyut & layanan lokal tak perlu menunggu basis data (akunnya diperiksa di permintaan lain)
    if matches!(path.as_str(), "/api/auth/ping" | "/api/auth/logout") || path.starts_with("/api/sistem/buka-") {
        return next.run(Request::from_parts(parts, body)).await;
    }
    let superadmin = claims.role.as_deref() == Some("superadmin");
    let kunci = modul_path(&path).filter(|_| !superadmin);
    match keadaan(&s.pool, uid).await {
        Ok(k) => {
            // akun dinonaktifkan/dihapus, role berubah, atau sandi diganti: 401 → peramban memperbarui
            // token (role baru) atau kembali ke login. Tanpa ini token lama berlaku sampai 8 jam.
            let sah = k.as_ref().is_some_and(|k| {
                k.aktif && Some(k.role.as_str()) == claims.role.as_deref() && !sesi_dicabut(claims.iat, k.sesi_sejak)
            });
            if !sah {
                return ApiError::new(StatusCode::UNAUTHORIZED, "Sesi sudah tidak berlaku, silakan login ulang").into_response();
            }
            match kunci {
                Some(x) if !diizinkan(k.and_then(|k| k.batas).as_ref(), &x) => {
                    ApiError::new(StatusCode::FORBIDDEN, "Akses ke modul ini dibatasi superadmin.").into_response()
                }
                _ => {
                    // matriks Hak Akses; pemutaran pengajuan sudah diputus penyetuju
                    if parts.extensions.get::<crate::persetujuan::Diputar>().is_none() {
                        let role = claims.role.as_deref().unwrap_or("");
                        if let Err(e) = crate::izin::periksa_jalur(&s.pool, role, &parts.method, &path).await {
                            return e.into_response();
                        }
                    }
                    next.run(Request::from_parts(parts, body)).await
                }
            }
        }
        // desktop tanpa jaringan: plugin punya izin tersimpannya sendiri (plugin_host::izin)
        Err(_) if crate::sistem::desktop() && (path.starts_with("/api/plugin-host/") || path.starts_with("/api/plugin-app")) => {
            next.run(Request::from_parts(parts, body)).await
        }
        Err(e) if kunci.is_some() => e.into_response(),
        // jalur tanpa modul tetap jalan bila basis data tersendat (handlernya melapor sendiri)
        Err(_) => next.run(Request::from_parts(parts, body)).await,
    }
}

/// Daftar modul yang boleh dicentang untuk user: modul inti + plugin terpasang.
async fn pilihan(pool: &sqlx::PgPool) -> Result<Vec<Value>, ApiError> {
    let mut out: Vec<Value> = MODUL.iter().map(|(k, n, _)| json!({ "kunci": k, "nama": n })).collect();
    let plugin = db::semua(pool, sqlx::query("SELECT id, nama FROM m_plugin_app ORDER BY nama")).await?;
    for p in plugin {
        let id = p.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let nama = p.get("nama").and_then(Value::as_str).unwrap_or("").to_string();
        out.push(json!({ "kunci": format!("plugin:{id}"), "nama": format!("Plugin: {nama}") }));
    }
    Ok(out)
}

async fn baca(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let baris: Option<(bool, Option<String>, Vec<String>)> = sqlx::query_as(
        // to_jsonb: DB yang belum punya kolom bagian (akun desktop tak bisa memasang skema) tetap terbaca
        "SELECT akses_terbatas, to_jsonb(m_user)->>'bagian', ARRAY(SELECT modul FROM m_user_modul WHERE user_id = m_user.id)
           FROM m_user WHERE id = $1",
    )
        .bind(id)
        .fetch_optional(&s.pool)
        .await
        .map_err(db::galat_db)?;
    let Some((terbatas, bagian, modul)) = baris else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "User tidak ditemukan"));
    };
    // tabel m_bagian belum ada = belum ada bagian
    let daftar = db::semua(&s.pool, sqlx::query("SELECT nama FROM m_bagian ORDER BY nama")).await.unwrap_or_default();
    let daftar: Vec<&Value> = daftar.iter().filter_map(|r| r.get("nama")).collect();
    Ok(Json(json!({ "terbatas": terbatas, "modul": modul, "bagian": bagian, "daftar_bagian": daftar,
                    "pilihan": pilihan(&s.pool).await? })).into_response())
}

async fn simpan(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Json(d): Json<Value>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let role: Option<(String,)> = sqlx::query_as("SELECT role::text FROM m_user WHERE id = $1")
        .bind(id)
        .fetch_optional(&s.pool)
        .await
        .map_err(db::galat_db)?;
    let Some((role,)) = role else {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "User tidak ditemukan"));
    };
    if role == "superadmin" {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Akses superadmin tidak bisa dibatasi"));
    }
    let terbatas = d.get("terbatas").and_then(Value::as_bool).unwrap_or(false);
    let pilih = modul_sah(&s.pool, &d).await?;
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    sqlx::query("UPDATE m_user SET akses_terbatas = $2 WHERE id = $1")
        .bind(id)
        .bind(terbatas)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    sqlx::query("DELETE FROM m_user_modul WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let ada_bagian: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'm_user' AND column_name = 'bagian')",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    if let Some(b) = d.get("bagian").filter(|_| ada_bagian) {
        sqlx::query("UPDATE m_user SET bagian = $2 WHERE id = $1")
            .bind(id)
            .bind(b.as_str().filter(|x| !x.is_empty()))
            .execute(&mut *tx)
            .await
            .map_err(db::galat_db)?;
    }
    for k in &pilih {
        sqlx::query("INSERT INTO m_user_modul (user_id, modul) VALUES ($1, $2)")
            .bind(id)
            .bind(k)
            .execute(&mut *tx)
            .await
            .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    buang_cache(id);
    Ok(Json(json!({ "ok": true, "terbatas": terbatas, "modul": pilih })).into_response())
}

/// Daftar `modul` pada badan permintaan; kunci yang tidak dikenal ditolak.
async fn modul_sah(pool: &sqlx::PgPool, d: &Value) -> Result<Vec<String>, ApiError> {
    let pilih: Vec<String> = d["modul"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let sah: HashSet<String> = pilihan(pool).await?.iter().filter_map(|x| x["kunci"].as_str().map(String::from)).collect();
    match pilih.iter().find(|k| !sah.contains(*k)) {
        Some(x) => Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Modul tidak dikenal: {x}"))),
        None => Ok(pilih),
    }
}

async fn daftar_bagian(u: AuthUser, State(s): State<AppState>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let bagian = db::daftar(&s.pool, sqlx::query(
        "SELECT nama, terbatas, modul, (SELECT COUNT(*) FROM m_user x WHERE x.bagian = b.nama)::int AS jumlah_user
           FROM m_bagian b ORDER BY nama")).await?;
    Ok(Json(json!({ "bagian": bagian, "pilihan": pilihan(&s.pool).await? })).into_response())
}

/// Tambah bagian baru atau ubah batasannya.
async fn simpan_bagian(u: AuthUser, State(s): State<AppState>, Json(d): Json<Value>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let nama = d["nama"].as_str().unwrap_or("").trim();
    if nama.is_empty() || nama.len() > 60 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Nama bagian wajib diisi (maks. 60 huruf)"));
    }
    let pilih = modul_sah(&s.pool, &d).await?;
    if d["terbatas"].as_bool().unwrap_or(false) && pilih.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Bagian yang dibatasi harus boleh membuka minimal satu modul"));
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    sqlx::query(
        "INSERT INTO m_bagian (nama, terbatas, modul) VALUES ($1, $2, $3)
         ON CONFLICT (nama) DO UPDATE SET terbatas = EXCLUDED.terbatas, modul = EXCLUDED.modul",
    )
    .bind(nama)
    .bind(d["terbatas"].as_bool().unwrap_or(false))
    .bind(&pilih)
    .execute(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    tx.commit().await.map_err(db::galat_db)?;
    // batasan berlaku untuk banyak user sekaligus
    if let Ok(mut c) = CACHE.lock() {
        *c = None;
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

fn nama_bagian(v: &Value) -> Result<String, ApiError> {
    let nama = v.as_str().unwrap_or("").trim();
    if nama.is_empty() || nama.chars().count() > 60 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Nama bagian wajib diisi (maks. 60 huruf)"));
    }
    Ok(nama.to_string())
}

fn buang_semua_cache() {
    if let Ok(mut c) = CACHE.lock() {
        *c = None;
    }
}

/// Master → Bagian: tambah tanpa batasan (batasan diatur di User → Hak Akses).
async fn tambah_bagian(u: AuthUser, State(s): State<AppState>, Json(d): Json<Value>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let nama = nama_bagian(&d["nama"])?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = sqlx::query("INSERT INTO m_bagian (nama) VALUES ($1) ON CONFLICT (nama) DO NOTHING")
        .bind(&nama)
        .execute(&mut *c)
        .await
        .map_err(db::galat_db)?
        .rows_affected();
    if n == 0 {
        return Err(ApiError::new(StatusCode::CONFLICT, "Bagian sudah ada"));
    }
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "nama": nama }))).into_response())
}

/// Ganti nama; `m_user.bagian` ikut lewat FK `ON UPDATE CASCADE`.
async fn ganti_nama_bagian(u: AuthUser, State(s): State<AppState>, Path(lama): Path<String>, Json(d): Json<Value>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let baru = nama_bagian(&d["nama"])?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = sqlx::query("UPDATE m_bagian SET nama = $2 WHERE nama = $1")
        .bind(&lama)
        .bind(&baru)
        .execute(&mut *c)
        .await
        .map_err(|e| match e.as_database_error().and_then(|x| x.code()).as_deref() {
            Some("23505") => ApiError::new(StatusCode::CONFLICT, "Bagian dengan nama itu sudah ada"),
            _ => db::galat_db(e),
        })?
        .rows_affected();
    if n == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Bagian tidak ditemukan"));
    }
    buang_semua_cache();
    Ok(Json(json!({ "ok": true, "nama": baru })).into_response())
}

/// Hapus; user anggotanya menjadi tanpa bagian (FK `ON DELETE SET NULL`).
async fn hapus_bagian(u: AuthUser, State(s): State<AppState>, Path(nama): Path<String>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = sqlx::query("DELETE FROM m_bagian WHERE nama = $1")
        .bind(&nama)
        .execute(&mut *c)
        .await
        .map_err(db::galat_db)?
        .rows_affected();
    if n == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Bagian tidak ditemukan"));
    }
    buang_semua_cache();
    Ok(Json(json!({ "ok": true })).into_response())
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/user/{id}/akses", get(baca).put(simpan))
        .route("/api/bagian", get(daftar_bagian).put(simpan_bagian).post(tambah_bagian))
        .route("/api/bagian/{nama}", axum::routing::patch(ganti_nama_bagian).delete(hapus_bagian))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jalur_dipetakan_ke_modul() {
        assert_eq!(modul_path("/api/penjualan/12"), Some("penjualan".into()));
        assert_eq!(modul_path("/api/afkir-kb"), Some("lhp".into()));
        assert_eq!(modul_path("/api/laporan-harian/catatan"), Some("laporan".into()));
        assert_eq!(modul_path("/api/laporan/psdh"), Some("laporan".into()));
        assert_eq!(modul_path("/api/auth/user/3"), Some("pengguna".into()));
        assert_eq!(modul_path("/api/plugin-host/pemasaran/pemasaran.stok"), Some("plugin:pemasaran".into()));
        // tidak dibatasi
        assert_eq!(modul_path("/api/auth/refresh"), None);
        assert_eq!(modul_path("/api/notifikasi"), None);
        assert_eq!(modul_path("/api/penjualanx"), None);
    }

    #[test]
    fn terbatas_hanya_kunci_yang_dicentang() {
        let batas: HashSet<String> = ["plugin:pemasaran".to_string()].into_iter().collect();
        assert!(diizinkan(None, "penjualan"));
        assert!(diizinkan(Some(&batas), "plugin:pemasaran"));
        assert!(!diizinkan(Some(&batas), "penjualan"));
        assert!(!diizinkan(Some(&HashSet::new()), "dashboard"));
    }
}

//! Alur persetujuan input data (migrasi 0064).
//!
//! Superadmin menentukan per modul (Master → Alur Persetujuan): aktif atau tidak, siapa PENINJAU
//! (review) dan siapa PENYETUJU (approval). Bila aktif, setiap permintaan tulis (POST/PUT/PATCH/
//! DELETE) ke rute modul itu oleh selain superadmin TIDAK dijalankan: middleware `tahan` menyimpan
//! metode, jalur, jenis isi, dan badan mentahnya (JSON maupun unggahan berkas) ke `t_persetujuan`
//! lalu menjawab 202 `{menunggu_persetujuan: true}`.
//!
//! Alur: menunggu → (peninjau: Tinjau) ditinjau → (penyetuju: Setujui) disetujui / (Tolak) ditolak.
//! Tanpa peninjau, penyetuju bisa langsung menyetujui. Saat disetujui, permintaan aslinya DIPUTAR
//! ULANG lewat router aplikasi sebagai pengaju (token akses baru atas namanya), sehingga validasi,
//! trigger audit, dan aturan stok tetap sama persis dengan input langsung. Bila handler menolak,
//! status menjadi `gagal` (bisa dicoba lagi atau ditolak). Setiap langkah dicatat di `riwayat`.
//!
//! Modul `plugin` tidak lewat middleware: pengajuan plugin sudah punya antreannya sendiri
//! (`plugin_host.rs`); alurnya hanya menentukan siapa yang boleh memeriksa & memutus.

use crate::auth::AppState;
use crate::db;
use crate::guard::{autentikasi, role_level, ApiError, AuthUser};
use crate::jwt::{self, Identity, TokenKind};
use crate::py::Badan;
use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, Path, Query, Request, State},
    http::{header, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tower::ServiceExt;

type Hasil = Result<Response, ApiError>;

/// (kunci, nama tampilan, keterangan cakupan)
pub const MODUL: &[(&str, &str, &str)] = &[
    ("lhc", "LHC", "Hapus/unggah LHC"),
    ("pengukuran", "Pengukuran", "Buku ukur, unggah, set TPn, hapus"),
    ("lhp", "LHP & Stok", "LHP, bucking, unggah LHP, DKDS / Afkir kayu bulat"),
    ("stapel", "Stapel Meter", "Pengukuran stapel, LHP stapel, penjualan stapel"),
    ("penarikan", "Penarikan Kayu", "Penarikan, tidak diukur, klaim, unggah"),
    ("plugin", "Plugin", "Pengajuan dari plugin aplikasi (mis. Data Ukur)"),
    ("sipashut", "Laporan: SIPASHUT, Luasan Petak, Kegiatan Harian", "Lapor per batang, realisasi luasan petak, catatan kegiatan harian"),
    ("psdh", "Laporan: PSDH/DR", "Tarif PSDH/DR per No. LHP & stapel, billing/NTPN, unggah tarif Excel"),
    ("master", "Master Data", "Semua tab Master Data"),
    ("industri", "Portal Industri", "Input, ubah & hapus data Portal Industri (produksi, penjualan, DKDS, dokumen). Pengajuan admin diputus peninjau/penyetuju di sini"),
    ("pemasaran", "Pemasaran", "Kontrak buyers & harga kayu dari plugin Pemasaran (buyers baru, PO/kontrak, harga per kelompok). Diputus penyetuju yang ditentukan, mis. Manager Pemasaran"),
];

/// Izin matriks yang wajib dipegang role selain superadmin/industri untuk menulis ke Portal Industri.
const IZIN_INDUSTRI_TULIS: &str = "portal_industri_tulis";

/// Pengajuan admin diputus superadmin saja, kecuali modul Portal Industri (yang diputus
/// peninjau/penyetuju yang ditentukan di Alur Persetujuan).
pub fn admin_khusus_sa(diajukan_role: Option<&str>, modul: &str) -> bool {
    diajukan_role == Some("admin") && modul != "industri" && modul != "pemasaran"
}

/// Modul sebuah jalur API (None = tidak lewat alur persetujuan).
pub fn modul_jalur(path: &str) -> Option<&'static str> {
    let ada = |p: &str| path == p || path.starts_with(&format!("{p}/"));
    if ada("/api/lhc") || ada("/api/gis/save-koordinat") {
        Some("lhc")
    } else if ada("/api/pengukuran") {
        Some("pengukuran")
    } else if ada("/api/lhp") || ada("/api/bucking") || ada("/api/afkir-kb") {
        Some("lhp")
    } else if ada("/api/stapel-meter") {
        Some("stapel")
    } else if ada("/api/penarikan") {
        Some("penarikan")
    } else if ada("/api/laporan/psdh") {
        // dulu tak bermodul: input operator langsung tertulis tanpa persetujuan (hanya admin yang ditahan)
        Some("psdh")
    } else if ada("/api/laporan/sipashut/lapor") || ada("/api/laporan/sipashut/luas-petak") || ada("/api/laporan-harian") {
        Some("sipashut")
    } else if ada("/api/master") {
        Some("master")
    } else if ada("/api/industri") {
        Some("industri")
    } else if ada("/api/customer") {
        Some("pemasaran")
    } else {
        None
    }
}

/// POST yang hanya membaca (pencarian/resolusi), tidak ditahan.
const BACA_SAJA: &[&str] = &[
    "/api/pengukuran/buku-ukur/lookup",
    "/api/pengukuran/cari-bulk",
    "/api/lhp/cari-bulk",
    "/api/penarikan/klaim/resolve",
    "/api/laporan/sipashut/lapor/resolve",
    "/api/afkir-kb/resolve",
];

/// `?uji=1` hanya dihormati handler unggah Pengukuran (pratinjau tanpa tulis). Flag lain
/// tak dibaca handler mana pun, jadi tak boleh melewati persetujuan.
fn hanya_uji(path: &str, query: Option<&str>) -> bool {
    matches!(path, "/api/pengukuran/upload" | "/api/laporan/psdh/tarif-lhp/upload" | "/api/laporan/psdh/tarif-lhp")
        // dekoder yang SAMA dengan handler: `uji=1&uji=0` / `%75ji=0` terbaca sama di keduanya
        && format!("/?{}", query.unwrap_or(""))
            .parse::<axum::http::Uri>()
            .ok()
            .and_then(|u| Query::<HashMap<String, String>>::try_from_uri(&u).ok())
            .is_some_and(|Query(q)| q.get("uji").is_some_and(|v| nilai_uji(v)))
}

/// Satu aturan `uji` untuk middleware DAN handler: beda aturan = celah lewati persetujuan.
pub fn nilai_uji(v: &str) -> bool {
    matches!(v, "1" | "true")
}

/// Pengajuan belum diputus terbanyak per pengguna.
const MAKS_TERBUKA: usize = 300;

/// Penanda permintaan yang sedang diputar ulang setelah disetujui (melewati `tahan`).
#[derive(Clone, Copy)]
pub(crate) struct Diputar;

/// Pseudo-modul untuk input admin di luar modul alur (penjualan, customer, BAP, GIS, dll.).
pub const MODUL_ADMIN: &str = "admin";
/// Modul kontrak buyers & harga dari plugin Pemasaran (lihat pemasaran.rs).
pub const MODUL_PEMASARAN: &str = "pemasaran";

/// Jalur yang TIDAK ditahan untuk admin: sesi/akun, persetujuan itu sendiri, konfigurasi sistem,
/// plugin, dan asisten. Manajemen user tetap diatur matriks hak akses (superadmin), bukan persetujuan.
const ADMIN_LEWAT: &[&str] = &[
    "/api/auth", "/api/persetujuan", "/api/notifikasi", "/api/update-check", "/api/sistem", "/api/admin",
    "/api/asisten", "/api/plugin-host", "/api/plugin-pengajuan", "/api/plugin-app",
];
/// Akhiran POST yang hanya membaca (pencarian, pratinjau, uji kirim) dan tak pernah ditahan.
const ADMIN_BACA_AKHIR: &[&str] = &[
    "/resolve", "/lookup", "/cari-bulk", "/baca-hasil", "/ringkas-volume", "/periksa", "/pratinjau-uji",
    "/test", "/models",
];

fn ada_di(path: &str, p: &str) -> bool {
    path == p || path.starts_with(&format!("{p}/"))
}

/// POST yang sebenarnya hanya membaca (pencarian, pratinjau, uji kirim): tak pernah ditahan.
fn baca_saja(path: &str) -> bool {
    ADMIN_BACA_AKHIR.iter().any(|s| path.ends_with(s))
}

/// Tulisan admin yang harus menunggu persetujuan.
fn admin_ditahan(path: &str) -> bool {
    path.starts_with("/api/") && !ADMIN_LEWAT.iter().any(|p| ada_di(path, p)) && !baca_saja(path)
}

// ── kunci data yang sedang diajukan ──────────────────────────

/// Kolom penanda sasaran, urut dari yang paling spesifik; yang pertama ada dipakai.
const KUNCI_SASARAN: &[&str] = &["id_kayu", "id_barcode", "id_potongan", "no_lhp", "no_skshhk", "no_dokumen"];
/// Penanda sasaran dari `badan_json` (hanya objek) tanpa memuat badan besar.
const KUNCI_SQL: &str = "CASE WHEN jsonb_typeof(t.badan_json) = 'object' THEN jsonb_strip_nulls(jsonb_build_object(
    'id_kayu', t.badan_json->>'id_kayu', 'id_barcode', t.badan_json->>'id_barcode', 'id_potongan', t.badan_json->>'id_potongan',
    'no_lhp', t.badan_json->>'no_lhp', 'no_skshhk', t.badan_json->>'no_skshhk', 'no_dokumen', t.badan_json->>'no_dokumen')) END";
const STATUS_TERBUKA: &str = "t.status IN ('menunggu','ditinjau','gagal','diproses')";

/// Sasaran sebuah tulisan: `K:<penanda>=<nilai>` dari isi, dan `P:<jalur>` bila jalurnya memuat id
/// (mis. PUT/DELETE `/api/lhp/12`). Dua tulisan bersasaran sama dalam satu modul = data yang sama.
/// Bentuk baku jalur: persen didekode, id `05`/`+5` = `5`, tanpa beda huruf. Handler menerima semua
/// bentuk itu, jadi tanpa ini kunci data bisa dilewati dengan menulis id secara lain.
fn jalur_baku(path: &str) -> String {
    path.split('/')
        .map(|s| {
            let d = crate::pratinjau::unquote(s);
            let d = d.trim();
            d.parse::<i64>().map(|n| n.to_string()).unwrap_or_else(|_| d.to_lowercase())
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn sasaran(metode: &str, jalur: &str, d: Option<&Map<String, Value>>) -> Vec<String> {
    let path = jalur_baku(jalur.split('?').next().unwrap_or(jalur));
    let mut k = Vec::new();
    if metode != "POST" && path.split('/').skip(3).any(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())) {
        k.push(format!("P:{path}"));
    }
    if let Some(o) = d {
        let teks = |v: &Value| match v {
            Value::String(x) if !x.trim().is_empty() => Some(x.trim().to_string()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        };
        if let Some((key, v)) = KUNCI_SASARAN.iter().find_map(|key| o.get(*key).and_then(teks).map(|v| (key, v))) {
            k.push(format!("K:{key}={v}"));
        }
    }
    k
}

pub(crate) struct Terbuka {
    id: i32,
    modul: String,
    oleh: Option<i32>,
    nama: String,
    kunci: Vec<String>,
}

type CacheTerbuka = Option<(Instant, std::sync::Arc<Vec<Terbuka>>)>;
static TERBUKA: Mutex<CacheTerbuka> = Mutex::new(None);

fn buang_terbuka() {
    if let Ok(mut c) = TERBUKA.lock() {
        *c = None;
    }
}

/// Pengajuan yang belum diputus (singgahan 10 dtk, dibuang saat pengajuan dicatat/diputus di proses ini).
async fn terbuka_semua(pool: &sqlx::PgPool) -> Result<std::sync::Arc<Vec<Terbuka>>, ApiError> {
    if let Ok(c) = TERBUKA.lock() {
        if let Some((t, v)) = c.as_ref() {
            if t.elapsed() < Duration::from_secs(10) {
                return Ok(v.clone());
            }
        }
    }
    crate::skema_tambahan::pastikan(pool).await;
    type R = (i32, String, String, String, Option<Value>, Option<i32>, Option<String>);
    let rows: Vec<R> = sqlx::query_as(&format!(
        "SELECT t.id, t.modul, t.metode, t.jalur, {KUNCI_SQL}, t.diajukan_oleh, t.diajukan_nama FROM t_persetujuan t WHERE {STATUS_TERBUKA}"
    ))
    .persistent(false)
    .fetch_all(pool)
    .await
    .map_err(db::galat_db)?;
    let v = std::sync::Arc::new(
        rows.into_iter()
            .map(|(id, modul, metode, jalur, kunci, oleh, nama)| Terbuka {
                id,
                modul,
                oleh,
                nama: nama.unwrap_or_default(),
                kunci: sasaran(&metode, &jalur, kunci.as_ref().and_then(Value::as_object)),
            })
            .collect::<Vec<_>>(),
    );
    if let Ok(mut c) = TERBUKA.lock() {
        *c = Some((Instant::now(), v.clone()));
    }
    Ok(v)
}

/// GET `/api/persetujuan/terbuka?awalan=/api/laporan/psdh`: pengajuan yang belum diputus untuk jalur
/// berawalan itu, terlihat SEMUA pengguna (status "menunggu persetujuan" di layar data). Tanpa badan.
async fn terbuka(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    crate::skema_tambahan::pastikan(&s.pool).await;
    let awalan = a.get("awalan").cloned().unwrap_or_default();
    if !awalan.starts_with("/api/") {
        return Err(salah("awalan wajib, mis. /api/laporan/psdh"));
    }
    let rows = db::semua(
        &s.pool,
        sqlx::query(&format!(
            "SELECT t.id, t.modul, t.ringkasan, t.metode, split_part(t.jalur, '?', 1) AS jalur, t.status,
                    t.diajukan_oleh, t.diajukan_nama, t.diajukan_pada, {KUNCI_SQL} AS kunci,
                    (t.diajukan_oleh IS NOT DISTINCT FROM $2) AS milik
               FROM t_persetujuan t
              WHERE {STATUS_TERBUKA} AND left(t.jalur, length($1)) = $1
              ORDER BY t.diajukan_pada DESC LIMIT 500"
        ))
        .bind(&awalan)
        .bind(uid_angka(&u)),
    )
    .await?;
    Ok(Json(json!({ "data": rows, "superadmin": u.role() == "superadmin" })).into_response())
}

static ROUTER: OnceLock<Router> = OnceLock::new();

/// Dipanggil `main` dengan router lengkap (beserta seluruh lapisannya) untuk pemutaran ulang.
pub fn pasang_router(r: Router) {
    let _ = ROUTER.set(r);
}

// ── konfigurasi alur ─────────────────────────────────────────

#[derive(Clone, Default, Debug)]
pub struct Alur {
    pub aktif: bool,
    pub peninjau: Vec<i32>,
    pub penyetuju: Vec<i32>,
}

type Cache = Option<(Instant, HashMap<String, Alur>)>;
static CACHE: Mutex<Cache> = Mutex::new(None);

fn buang_cache() {
    if let Ok(mut c) = CACHE.lock() {
        *c = None;
    }
}

pub async fn semua_alur(pool: &sqlx::PgPool) -> Result<HashMap<String, Alur>, ApiError> {
    if let Ok(c) = CACHE.lock() {
        if let Some((t, m)) = c.as_ref() {
            if t.elapsed() < Duration::from_secs(20) {
                return Ok(m.clone());
            }
        }
    }
    crate::skema_tambahan::pastikan(pool).await;
    let rows: Vec<(String, bool, Vec<i32>, Vec<i32>)> =
        sqlx::query_as("SELECT modul, aktif, peninjau, penyetuju FROM m_persetujuan_alur")
            .persistent(false)
            .fetch_all(pool)
            .await
            .map_err(db::galat_db)?;
    let m: HashMap<String, Alur> = rows
        .into_iter()
        .map(|(k, aktif, peninjau, penyetuju)| (k, Alur { aktif, peninjau, penyetuju }))
        .collect();
    if let Ok(mut c) = CACHE.lock() {
        *c = Some((Instant::now(), m.clone()));
    }
    Ok(m)
}

fn uid_angka(u: &AuthUser) -> Option<i32> {
    u.uid().parse().ok()
}

/// (boleh meninjau, boleh menyetujui) modul ini. Superadmin selalu keduanya.
pub async fn peran(pool: &sqlx::PgPool, u: &AuthUser, modul: &str) -> Result<(bool, bool), ApiError> {
    if u.role() == "superadmin" {
        return Ok((true, true));
    }
    let Some(id) = uid_angka(u) else { return Ok((false, false)) };
    let a = semua_alur(pool).await?.remove(modul).unwrap_or_default();
    Ok((a.peninjau.contains(&id), a.penyetuju.contains(&id)))
}

/// `peran` untuk satu pengajuan: input admin hanya boleh ditinjau/disetujui superadmin,
/// apa pun daftar peninjau/penyetuju modulnya.
async fn peran_pengajuan(pool: &sqlx::PgPool, u: &AuthUser, b: &Baris) -> Result<(bool, bool), ApiError> {
    if admin_khusus_sa(b.diajukan_role.as_deref(), &b.modul) {
        let sa = u.role() == "superadmin";
        return Ok((sa, sa));
    }
    peran(pool, u, &b.modul).await
}

// ── middleware ───────────────────────────────────────────────

fn tulis(m: &Method) -> bool {
    matches!(*m, Method::POST | Method::PUT | Method::PATCH | Method::DELETE)
}

fn galat(status: StatusCode, msg: &str) -> Response {
    ApiError::new(status, msg).into_response()
}

pub async fn tahan(State(s): State<AppState>, req: Request, next: Next) -> Response {
    if !tulis(req.method()) || req.extensions().get::<Diputar>().is_some() {
        return next.run(req).await;
    }
    let path = req.uri().path().to_string();
    if BACA_SAJA.contains(&path.as_str()) || hanya_uji(&path, req.uri().query()) {
        return next.run(req).await;
    }
    let (parts, body) = req.into_parts();
    let claims = match autentikasi(&parts, &s.cfg, TokenKind::Access) {
        Ok(c) => c,
        Err(_) => return next.run(Request::from_parts(parts, body)).await,
    };
    let role = claims.role.clone().unwrap_or_default();
    // tulis Portal Industri oleh role selain superadmin/industri wajib izin matriks (sebelum cabang di bawah)
    if ada_di(&path, "/api/industri") && !matches!(role.as_str(), "superadmin" | "industri") && !baca_saja(&path) {
        if AuthUser(claims.clone()).butuh_izin(&s.pool, IZIN_INDUSTRI_TULIS).await.is_err() {
            return galat(StatusCode::FORBIDDEN, "Akun ini tidak diizinkan mengubah data Portal Industri");
        }
    }
    // ubah/hapus massal SIPASHUT tanpa izin: tolak sekarang, jangan ditahan (pasti gagal saat disetujui)
    if path.starts_with("/api/laporan/sipashut/") && path.ends_with("/massal") && role != "superadmin"
        && AuthUser(claims.clone()).butuh_izin(&s.pool, "sipashut_massal").await.is_err()
    {
        return galat(StatusCode::FORBIDDEN, "Akun ini tidak diizinkan mengubah/menghapus massal SIPASHUT");
    }
    // superadmin langsung; role tanpa hak tulis dibiarkan ditolak handler-nya seperti biasa, kecuali
    // viewer/monitor yang diberi izin tulis Portal Industri: mereka ikut alur seperti operator
    // ... dan akun industri sendiri (level 0)
    let tulis_portal = ada_di(&path, "/api/industri") && (role_level(&role) > 0 || role == "industri");
    if role == "superadmin" || (role_level(&role) < role_level("operator") && !tulis_portal) {
        return next.run(Request::from_parts(parts, body)).await;
    }
    // data yang sedang menunggu persetujuan pengajuan orang lain terkunci sampai diputus
    let mut body = body;
    if admin_ditahan(&path) {
        let modul_k = modul_jalur(&path).unwrap_or(MODUL_ADMIN);
        let uid: Option<i32> = claims.sub.parse().ok();
        let daftar = match terbuka_semua(&s.pool).await {
            Ok(d) => d,
            Err(e) => return e.into_response(),
        };
        let calon: Vec<&Terbuka> = daftar.iter().filter(|t| t.modul == modul_k && t.oleh != uid).collect();
        if !calon.is_empty() {
            let b = match to_bytes(body, 60 * 1024 * 1024).await {
                Ok(b) => b,
                Err(_) => return galat(StatusCode::PAYLOAD_TOO_LARGE, "Berkas terlalu besar"),
            };
            // Content-Type tidak dipercaya: handler membaca JSON apa pun jenis yang ditulis pengirim
            let d: Option<Value> = serde_json::from_slice(&b).ok();
            let k = sasaran(parts.method.as_str(), &path, d.as_ref().and_then(Value::as_object));
            if let Some(t) = calon.iter().find(|t| t.kunci.iter().any(|x| k.contains(x))) {
                return galat(
                    StatusCode::CONFLICT,
                    &format!(
                        "Data ini sedang menunggu persetujuan (pengajuan No. {} oleh {}). Terkunci sampai disetujui atau ditolak.",
                        t.id, t.nama
                    ),
                );
            }
            body = Body::from(b);
        }
    }
    // admin: SEMUA tulis ditahan (alur aktif atau tidak); hanya superadmin yang memutusnya
    let admin = role == "admin";
    let modul = if admin {
        if !admin_ditahan(&path) {
            return next.run(Request::from_parts(parts, body)).await;
        }
        modul_jalur(&path).unwrap_or(MODUL_ADMIN)
    } else {
        match modul_jalur(&path).filter(|_| !baca_saja(&path)) {
            Some(m) => m,
            None => return next.run(Request::from_parts(parts, body)).await,
        }
    };
    let aktif = if admin {
        true
    } else {
        match semua_alur(&s.pool).await {
            Ok(m) => m.get(modul).map(|a| a.aktif).unwrap_or(false),
            // jangan lepas tanpa persetujuan saat daftar alur tak terbaca (DB tersendat)
            Err(e) => return e.into_response(),
        }
    };
    if !aktif {
        return next.run(Request::from_parts(parts, body)).await;
    }
    // satu pengguna tak boleh menumpuk pengajuan (badannya disimpan di basis data)
    match terbuka_semua(&s.pool).await {
        Ok(d) => {
            let uid: Option<i32> = claims.sub.parse().ok();
            if d.iter().filter(|t| t.oleh.is_some() && t.oleh == uid).count() >= MAKS_TERBUKA {
                return galat(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak pengajuan Anda yang belum diputus. Tunggu diputus atau batalkan sebagian.");
            }
        }
        Err(e) => return e.into_response(),
    }
    let badan = match to_bytes(body, 60 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return galat(StatusCode::PAYLOAD_TOO_LARGE, "Berkas terlalu besar"),
    };
    let ct = parts.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(String::from);
    let jalur = parts.uri.path_and_query().map(|p| p.as_str().to_string()).unwrap_or(path.clone());
    // yang dilihat penyetuju harus sama dengan yang dijalankan handler: JSON dibaca apa pun Content-Type-nya
    let json_badan: Option<Value> = serde_json::from_slice(&badan).ok();
    if json_badan.is_some() && badan.len() > 4 * 1024 * 1024 {
        return galat(StatusCode::PAYLOAD_TOO_LARGE, "Data terlalu besar untuk diajukan. Pecah menjadi beberapa pengajuan.");
    }
    let bagian = bagian_berkas(&badan, ct.as_deref().unwrap_or(""));
    if bagian.len() > 1 {
        return galat(StatusCode::BAD_REQUEST, "Ajukan satu berkas saja per pengajuan");
    }
    // cuplikan isi berkas disimpan sejak diajukan: badan mentah dihapus saat diputus, rincian riwayat tetap terbaca
    let cuplikan = match bagian.first() {
        Some((n, isi)) => {
            let (n, isi) = (n.clone(), isi.clone());
            tokio::task::spawn_blocking(move || crate::unggah_pengukuran::pratinjau_berkas(&n, &isi)).await.ok().flatten()
        }
        None => None,
    };
    let berkas = bagian.into_iter().next().map(|x| x.0);
    let ringkasan = ringkas(&parts.method, &path, json_badan.as_ref(), berkas.as_deref());
    let uid: Option<i32> = claims.sub.parse().ok();
    let nama = claims.nama.clone().or(claims.username.clone()).unwrap_or_default();
    let r = catat(
        &s.pool,
        Catatan {
            modul: modul.to_string(),
            ringkasan: ringkasan.clone(),
            metode: parts.method.as_str().to_string(),
            jalur: jalur.clone(),
            content_type: ct.clone(),
            badan: badan.to_vec(),
            badan_json: json_badan.clone().map(samarkan).or_else(|| cuplikan.map(|c| json!({ ISI_BERKAS: c }))),
            berkas: berkas.clone(),
            diajukan_oleh: uid,
            diajukan_nama: nama.clone(),
            diajukan_role: role.clone(),
        },
    )
    .await;
    match r {
        Ok(id) => (
            StatusCode::ACCEPTED,
            Json(json!({
                "ok": true,
                "menunggu_persetujuan": true,
                "id_persetujuan": id,
                "pesan": format!(
                    "Dikirim untuk persetujuan (No. {id}). Data masuk setelah disetujui{}.",
                    if admin { " superadmin" } else { "" }
                ),
            })),
        )
            .into_response(),
        Err(e) => db::galat_db(e).into_response(),
    }
}

/// Kunci di `badan_json` untuk cuplikan isi berkas unggahan (multipart tidak punya badan JSON).
const ISI_BERKAS: &str = "_isi_berkas";

/// Rahasia tidak disimpan terbaca di `badan_json` (hanya untuk ditampilkan; pemutaran memakai `badan`).
fn samarkan(v: Value) -> Value {
    match v {
        Value::Object(o) => Value::Object(
            o.into_iter()
                .map(|(k, v)| {
                    let kecil = k.to_lowercase();
                    let rahasia = ["password", "smtp_pass", "token", "secret", "api_key"].iter().any(|r| kecil.contains(r));
                    let v = if rahasia && !v.is_null() { json!("••••••") } else { samarkan(v) };
                    (k, v)
                })
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.into_iter().map(samarkan).collect()),
        v => v,
    }
}

/// Bagian berkas (nama, isi) di badan multipart, menurut kepala tiap bagian — bukan mencari
/// `filename=` di seluruh badan, yang bisa dipalsukan lewat isian teks sebelum berkasnya.
fn bagian_berkas(badan: &[u8], ct: &str) -> Vec<(String, Vec<u8>)> {
    fn cari(h: &[u8], n: &[u8]) -> Option<usize> {
        h.windows(n.len()).position(|w| w == n)
    }
    let kecil = ct.to_ascii_lowercase();
    let Some(i) = kecil.find("boundary=").filter(|_| kecil.trim_start().starts_with("multipart/")) else { return vec![] };
    let batas = ct[i + 9..].split(';').next().unwrap_or("").trim().trim_matches('"');
    if batas.is_empty() {
        return vec![];
    }
    let pemisah = format!("\r\n--{batas}").into_bytes();
    let mut out = Vec::new();
    // bagian pertama tak diawali CRLF
    let mut sisa = match cari(badan, &pemisah[2..]) {
        Some(p) => &badan[p + pemisah.len() - 2..],
        None => return out,
    };
    while let Some(h) = cari(sisa, b"\r\n\r\n") {
        if sisa.starts_with(b"--") {
            break;
        }
        let kepala = String::from_utf8_lossy(&sisa[..h]).into_owned();
        let isi = &sisa[h + 4..];
        let akhir = cari(isi, &pemisah).unwrap_or(isi.len());
        if kepala.to_lowercase().contains("filename") {
            let nama = kepala
                .find("filename=\"")
                .and_then(|i| kepala[i + 10..].find('"').map(|j| kepala[i + 10..i + 10 + j].to_string()))
                .unwrap_or_else(|| "berkas".into());
            out.push((nama, isi[..akhir].to_vec()));
        }
        if akhir + pemisah.len() > isi.len() {
            break;
        }
        sisa = &isi[akhir + pemisah.len()..];
    }
    out
}

const PENANDA: &[&str] = &[
    "id_kayu", "id_barcode", "no_lhp", "no_dokumen", "kode_blok", "blok_rkt", "petak", "tanggal", "kode_tpk", "kode_tpn",
    "nama", "nama_jenis", "kode_jenis", "nama_kontraktor", "nama_petugas", "no_pengajuan",
];

pub fn ringkas(m: &Method, path: &str, d: Option<&Value>, berkas: Option<&str>) -> String {
    let aksi = match *m {
        Method::POST if berkas.is_some() => "Unggah",
        Method::POST => "Tambah",
        Method::PUT | Method::PATCH => "Ubah",
        Method::DELETE => "Hapus",
        _ => "Ubah",
    };
    let objek = path.trim_start_matches("/api/").replace('/', " › ");
    let mut s = format!("{aksi} {objek}");
    if let Some(f) = berkas {
        s.push_str(&format!(" — berkas {f}"));
    }
    let obj = match d {
        Some(Value::Object(o)) => Some(o.clone()),
        Some(Value::Array(a)) => {
            s.push_str(&format!(" — {} baris", a.len()));
            a.first().and_then(Value::as_object).cloned()
        }
        _ => None,
    };
    if let Some(o) = obj {
        for (k, v) in &o {
            if let Value::Array(a) = v {
                if a.len() > 1 {
                    s.push_str(&format!(" — {k}: {} item", a.len()));
                }
            }
        }
        let tanda: Vec<String> = PENANDA
            .iter()
            .filter_map(|k| {
                o.get(*k).and_then(|v| match v {
                    Value::String(x) if !x.trim().is_empty() => Some(format!("{k}={}", x.trim())),
                    Value::Number(n) => Some(format!("{k}={n}")),
                    _ => None,
                })
            })
            .take(4)
            .collect();
        if !tanda.is_empty() {
            s.push_str(&format!(" ({})", tanda.join(", ")));
        }
    }
    s.chars().take(400).collect()
}

// ── rute ─────────────────────────────────────────────────────

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/persetujuan", get(daftar))
        .route("/api/persetujuan/peran", get(peran_saya))
        .route("/api/persetujuan/terbuka", get(terbuka))
        .route("/api/persetujuan/alur", get(alur_baca).put(alur_simpan))
        .route("/api/persetujuan/{id}", get(detail))
        .route("/api/persetujuan/{id}/tinjau", post(tinjau))
        .route("/api/persetujuan/{id}/setujui", post(setujui))
        .route("/api/persetujuan/{id}/tolak", post(tolak))
        .route("/api/persetujuan/{id}/batal", post(batal))
}

fn salah(m: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, m)
}

async fn peran_saya(u: AuthUser, State(s): State<AppState>) -> Hasil {
    let alur = semua_alur(&s.pool).await?;
    let sa = u.role() == "superadmin";
    let id = uid_angka(&u);
    let mut tinjau = Vec::new();
    let mut setuju = Vec::new();
    for (k, _, _) in MODUL {
        let a = alur.get(*k).cloned().unwrap_or_default();
        if sa || id.is_some_and(|i| a.peninjau.contains(&i)) {
            tinjau.push(*k);
        }
        if sa || id.is_some_and(|i| a.penyetuju.contains(&i)) {
            setuju.push(*k);
        }
    }
    let aktif: Vec<&str> = MODUL.iter().filter(|m| alur.get(m.0).is_some_and(|a| a.aktif)).map(|m| m.0).collect();
    Ok(Json(json!({ "superadmin": sa, "tinjau": tinjau, "setuju": setuju, "aktif": aktif })).into_response())
}

const KOLOM: &str = "t.id, t.modul, t.ringkasan, t.metode, t.jalur, t.berkas, t.status, t.diajukan_oleh, t.diajukan_nama,
    t.diajukan_pada, t.ditinjau_nama, t.ditinjau_pada, t.diputus_nama, t.diputus_pada, t.catatan, t.hasil_status";

async fn daftar(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    crate::skema_tambahan::pastikan(&s.pool).await;
    let alur = semua_alur(&s.pool).await?;
    let sa = u.role() == "superadmin";
    // monitor melihat seluruh riwayat (tanpa tindakan), seperti superadmin
    let pantau = sa || u.role() == "monitor";
    let id = uid_angka(&u).unwrap_or(-1);
    // modul yang boleh dilihat sebagai peninjau/penyetuju
    let mut tinjau: Vec<String> = Vec::new();
    let mut setuju: Vec<String> = Vec::new();
    let mut tanpa_peninjau: Vec<String> = Vec::new();
    for (k, _, _) in MODUL {
        let x = alur.get(*k).cloned().unwrap_or_default();
        if sa || x.peninjau.contains(&id) {
            tinjau.push(k.to_string());
        }
        if sa || x.penyetuju.contains(&id) {
            setuju.push(k.to_string());
        }
        if x.peninjau.is_empty() {
            tanpa_peninjau.push(k.to_string());
        }
    }
    // input admin (penjualan & customer) hanya diputus superadmin
    if sa {
        tinjau.push(MODUL_ADMIN.into());
        setuju.push(MODUL_ADMIN.into());
    }
    let lingkup = a.get("lingkup").map(String::as_str).unwrap_or("tugas");
    let status = a.get("status").cloned().unwrap_or_default();
    let modul = a.get("modul").cloned().unwrap_or_default();
    let cari = a.get("cari").map(|c| c.trim().to_lowercase()).unwrap_or_default();
    let syarat = match lingkup {
        // menunggu tindakan saya
        "tugas" => "((t.status = 'menunggu' AND t.modul = ANY($2) AND NOT (t.modul = ANY($4)))
                     OR (t.status IN ('ditinjau','gagal') AND t.modul = ANY($3))
                     OR (t.status = 'menunggu' AND t.modul = ANY($4) AND t.modul = ANY($3)))
                    AND ($8 OR t.diajukan_oleh IS DISTINCT FROM $1)",
        "saya" => "t.diajukan_oleh = $1",
        // riwayat: semua yang boleh saya lihat (modul saya + pengajuan saya)
        _ if pantau => "TRUE",
        _ => "(t.modul = ANY($2) OR t.modul = ANY($3) OR t.diajukan_oleh = $1)",
    };
    let sql = format!(
        "SELECT {KOLOM}, octet_length(t.badan) AS ukuran,
                EXTRACT(EPOCH FROM GREATEST(t.diajukan_pada, t.ditinjau_pada, t.diputus_pada))::float8 AS urut FROM t_persetujuan t
         WHERE {syarat}
           AND ($5 = '' OR t.status = $5 OR ($5 = 'terbuka' AND t.status IN ('menunggu','ditinjau','gagal'))
                OR ($5 = 'selesai' AND t.status IN ('disetujui','ditolak','dibatalkan')))
           AND ($6 = '' OR t.modul = $6)
           AND ($8 OR t.diajukan_role IS DISTINCT FROM 'admin' OR t.modul = 'industri' OR t.diajukan_oleh = $1)
           AND ($7 = '' OR LOWER(t.ringkasan || ' ' || COALESCE(t.diajukan_nama,'') || ' ' || t.id::text) LIKE '%' || $7 || '%')
         ORDER BY urut DESC, t.id DESC LIMIT 500"
    );
    let mut rows = db::semua(
        &s.pool,
        sqlx::query(&sql).bind(id).bind(&tinjau).bind(&setuju).bind(&tanpa_peninjau).bind(&status).bind(&modul).bind(&cari).bind(pantau),
    )
    .await?;
    // pengajuan plugin (Data Ukur) yang sudah diputus tetap tampil di riwayat & pengajuan saya
    if lingkup == "riwayat" || lingkup == "saya" {
        crate::plugin_host::pastikan_tabel(&s.pool).await?;
        let (t, st) = crate::persetujuan::peran(&s.pool, &u, "plugin").await.unwrap_or((false, false));
        let lihat_semua = lingkup == "riwayat" && (pantau || t || st);
        rows.extend(db::semua(
            &s.pool,
            sqlx::query(SQL_PLUGIN).bind(lihat_semua).bind(id).bind(&status).bind(&modul).bind(&cari),
        )
        .await?);
        // terbaru dulu menurut perubahan terakhir; `diajukan_pada` berbentuk "Fri, 05 Dec …" jadi tak bisa diurut sebagai teks
        let k = |r: &Map<String, Value>| r["urut"].as_f64().unwrap_or(0.0);
        rows.sort_by(|x, y| k(y).total_cmp(&k(x)));
        rows.truncate(500);
    }
    Ok(Json(json!({ "data": rows, "modul": modul_json() })).into_response())
}

/// Pengajuan plugin, dipetakan ke kolom `KOLOM` (modul = 'plugin'; status 'diajukan' → 'menunggu').
/// Tanpa `$1` (lihat semua) hanya milik pengaju sendiri. Filter status/modul/cari sama dengan daftar utama.
const SQL_PLUGIN: &str = "
SELECT * FROM (
  SELECT p.id, 'plugin' AS modul,
         p.no_pengajuan || ' · ' || COALESCE(a.nama, p.plugin_id) || ' → ' || p.tujuan || ' · ' || p.jumlah::text || ' baris' AS ringkasan,
         'plugin' AS metode, 'plugin' AS jalur, NULL::text AS berkas,
         CASE p.status WHEN 'diajukan' THEN 'menunggu' ELSE p.status END AS status,
         p.diajukan_oleh, p.diajukan_nama, p.diajukan_pada,
         NULL::text AS ditinjau_nama, p.ditinjau_pada, NULL::text AS diputus_nama, p.diputus_pada,
         p.catatan, NULL::int AS hasil_status, NULL::bigint AS ukuran,
         EXTRACT(EPOCH FROM GREATEST(p.diajukan_pada, p.ditinjau_pada, p.diputus_pada))::float8 AS urut
    FROM t_plugin_pengajuan p LEFT JOIN m_plugin_app a ON a.id = p.plugin_id
   WHERE ($1::bool OR p.diajukan_oleh = $2::int)
) t
WHERE ($3 = '' OR t.status = $3 OR ($3 = 'terbuka' AND t.status IN ('menunggu','ditinjau','diproses','gagal'))
       OR ($3 = 'selesai' AND t.status IN ('disetujui','ditolak','dibatalkan')))
  AND ($4 = '' OR $4 = 'plugin')
  AND ($5 = '' OR LOWER(t.ringkasan || ' ' || COALESCE(t.diajukan_nama,'') || ' ' || t.id::text) LIKE '%' || $5 || '%')
ORDER BY t.urut DESC LIMIT 500";

fn modul_json() -> Value {
    let mut v: Vec<Value> = MODUL.iter().map(|(k, n, c)| json!({ "kunci": k, "nama": n, "cakupan": c })).collect();
    v.push(json!({
        "kunci": MODUL_ADMIN,
        "nama": "Input Admin",
        "cakupan": "Input admin di luar modul lain (penjualan, customer, BAP, GIS, laporan, QR, dll.); selalu disetujui superadmin",
    }));
    json!(v)
}

struct Baris {
    modul: String,
    status: String,
    diajukan_oleh: Option<i32>,
    metode: String,
    jalur: String,
    content_type: Option<String>,
    badan: Vec<u8>,
    diajukan_role: Option<String>,
}

async fn muat(s: &AppState, id: i32) -> Result<Baris, ApiError> {
    crate::skema_tambahan::pastikan(&s.pool).await;
    type R = (String, String, Option<i32>, String, String, Option<String>, Option<Vec<u8>>, Option<String>);
    let r: Option<R> = sqlx::query_as(
        "SELECT modul, status, diajukan_oleh, metode, jalur, content_type, badan, diajukan_role FROM t_persetujuan WHERE id=$1",
    )
    .bind(id)
    .persistent(false)
    .fetch_optional(&s.pool)
    .await
    .map_err(db::galat_db)?;
    let r = r.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Pengajuan tidak ditemukan"))?;
    Ok(Baris {
        modul: r.0,
        status: r.1,
        diajukan_oleh: r.2,
        metode: r.3,
        jalur: r.4,
        content_type: r.5,
        badan: r.6.unwrap_or_default(),
        diajukan_role: r.7,
    })
}

async fn detail(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let mut b = muat(&s, id).await?;
    let (t, st) = peran_pengajuan(&s.pool, &u, &b).await?;
    let milik = b.diajukan_oleh.is_some() && b.diajukan_oleh == uid_angka(&u);
    // monitor & superadmin melihat seluruh riwayat (daftar), jadi rinciannya juga boleh dibaca
    if !(t || st || milik || u.role() == "monitor") {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Bukan peninjau/penyetuju modul ini"));
    }
    // telaah tanpa tulis (`?uji=1`) atas data yang ditahan, selama belum diputuskan
    let telaah = if matches!(b.status.as_str(), "menunggu" | "ditinjau" | "gagal") { telaah(&s, &b).await } else { None };
    // unggahan Excel/CSV ditahan sebagai multipart: tampilkan isinya, bukan hanya nama berkas
    let isi_berkas = match b.content_type.clone() {
        Some(ct) if ct.starts_with("multipart/") => {
            let badan = std::mem::take(&mut b.badan);
            tokio::task::spawn_blocking(move || {
                bagian_berkas(&badan, &ct).into_iter().next().and_then(|(nama, bytes)| crate::unggah_pengukuran::pratinjau_berkas(&nama, &bytes))
            })
            .await
            .ok()
            .flatten()
        }
        _ => None,
    };
    let rows = db::semua(
        &s.pool,
        sqlx::query(&format!("SELECT {KOLOM}, t.content_type, t.badan_json, t.hasil, t.riwayat, octet_length(t.badan) AS ukuran FROM t_persetujuan t WHERE t.id=$1"))
            .bind(id),
    )
    .await?;
    let mut data = rows.into_iter().next();
    let mut isi_berkas = isi_berkas;
    let mut telaah = telaah;
    if let Some(Value::Object(bj)) = data.as_mut().and_then(|d| d.get_mut("badan_json")) {
        if let Some(c) = bj.remove(ISI_BERKAS) {
            isi_berkas = isi_berkas.or(Some(c));
        }
        if let Some(c) = bj.remove(TELAAH) {
            telaah = telaah.or(Some(c));
        }
    }
    if let Some(d) = data.as_mut() {
        if d.get("badan_json").is_some_and(|v| v.as_object().is_some_and(|o| o.is_empty())) {
            d.insert("badan_json".into(), Value::Null);
        }
    }
    let alur = semua_alur(&s.pool).await?.remove(&b.modul).unwrap_or_default();
    Ok(Json(json!({
        "data": data,
        "isi_berkas": isi_berkas,
        "telaah": telaah,
        "boleh_tinjau": t && b.status == "menunggu" && !alur.peninjau.is_empty(),
        "boleh_setuju": st && (b.status == "ditinjau" || b.status == "gagal" || (b.status == "menunggu" && (alur.peninjau.is_empty() || u.role() == "superadmin"))),
        "boleh_tolak": (t || st) && matches!(b.status.as_str(), "menunggu" | "ditinjau" | "gagal"),
        "boleh_batal": milik && matches!(b.status.as_str(), "menunggu" | "ditinjau" | "gagal"),
        "perlu_tinjau": !alur.peninjau.is_empty(),
        "milik_sendiri": milik,
    }))
    .into_response())
}

fn nama(u: &AuthUser) -> String {
    u.0.nama.clone().or(u.0.username.clone()).unwrap_or_default()
}

fn catatan(d: &Map<String, Value>) -> String {
    d.get("catatan").and_then(Value::as_str).map(str::trim).unwrap_or("").chars().take(2000).collect()
}

const RIWAYAT: &str = "riwayat = riwayat || jsonb_build_array(jsonb_build_object('waktu', NOW(), 'aksi', $2::text, 'oleh', $3::text, 'catatan', NULLIF($4::text, '')))";

async fn tinjau(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    let b = muat(&s, id).await?;
    let (t, _) = peran_pengajuan(&s.pool, &u, &b).await?;
    if !t {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Anda bukan peninjau modul ini"));
    }
    if b.status != "menunggu" {
        return Err(salah(&format!("Pengajuan sudah {}", b.status)));
    }
    if b.diajukan_oleh.is_some() && b.diajukan_oleh == uid_angka(&u) && u.role() != "superadmin" {
        return Err(salah("Pengajuan sendiri tidak bisa ditinjau sendiri"));
    }
    sqlx::query(&format!(
        "UPDATE t_persetujuan SET status='ditinjau', ditinjau_oleh=$5, ditinjau_nama=$3, ditinjau_pada=NOW(), {RIWAYAT}
         WHERE id=$1 AND status='menunggu'"
    ))
    .bind(id)
    .bind("ditinjau")
    .bind(nama(&u))
    .bind(catatan(&d))
    .bind(uid_angka(&u))
    .persistent(false)
    .execute(&s.pool)
    .await
    .map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn tolak(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    let b = muat(&s, id).await?;
    let (t, st) = peran_pengajuan(&s.pool, &u, &b).await?;
    if !(t || st) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Anda bukan peninjau/penyetuju modul ini"));
    }
    let c = catatan(&d);
    if c.is_empty() {
        return Err(salah("Tulis alasan penolakan supaya pengaju tahu yang harus diperbaiki"));
    }
    simpan_telaah(&s, &b, id).await;
    let n = sqlx::query(&format!(
        "UPDATE t_persetujuan SET status='ditolak', diputus_oleh=$5, diputus_nama=$3, diputus_pada=NOW(), catatan=$4, badan=NULL, {RIWAYAT}
         WHERE id=$1 AND status IN ('menunggu','ditinjau','gagal')"
    ))
    .bind(id)
    .bind("ditolak")
    .bind(nama(&u))
    .bind(&c)
    .bind(uid_angka(&u))
    .persistent(false)
    .execute(&s.pool)
    .await
    .map_err(db::galat_db)?
    .rows_affected();
    if n == 0 {
        return Err(salah("Pengajuan sudah diputus"));
    }
    buang_terbuka();
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn batal(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    let b = muat(&s, id).await?;
    if b.diajukan_oleh.is_none() || b.diajukan_oleh != uid_angka(&u) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Hanya pengaju yang bisa membatalkan"));
    }
    let n = sqlx::query(&format!(
        "UPDATE t_persetujuan SET status='dibatalkan', diputus_pada=NOW(), badan=NULL, {RIWAYAT}
         WHERE id=$1 AND status IN ('menunggu','ditinjau','gagal')"
    ))
    .bind(id)
    .bind("dibatalkan")
    .bind(nama(&u))
    .bind("")
    .persistent(false)
    .execute(&s.pool)
    .await
    .map_err(db::galat_db)?
    .rows_affected();
    if n == 0 {
        return Err(salah("Pengajuan sudah diputus"));
    }
    buang_terbuka();
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn setujui(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    let b = muat(&s, id).await?;
    let (_, st) = peran_pengajuan(&s.pool, &u, &b).await?;
    if !st {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Anda bukan penyetuju modul ini"));
    }
    let sa = u.role() == "superadmin";
    if b.diajukan_oleh.is_some() && b.diajukan_oleh == uid_angka(&u) && !sa {
        return Err(salah("Pengajuan sendiri tidak bisa disetujui sendiri"));
    }
    let alur = semua_alur(&s.pool).await?.remove(&b.modul).unwrap_or_default();
    match b.status.as_str() {
        "ditinjau" | "gagal" => {}
        // macet (server pemutar mati) boleh diambil alih; yang masih baru ditolak oleh UPDATE di bawah
        "diproses" => {}
        "menunggu" if alur.peninjau.is_empty() || sa => {}
        "menunggu" => return Err(salah("Pengajuan ini perlu ditinjau (review) dulu oleh peninjau")),
        st => return Err(salah(&format!("Pengajuan sudah {st}"))),
    }
    // kunci: tandai sedang diproses supaya dua penyetuju tidak memutar ulang bersamaan
    // 'diproses' hanya sementara: 'disetujui' ditulis setelah data benar-benar masuk (lihat putar)
    let n = sqlx::query("UPDATE t_persetujuan SET status='diproses', diputus_pada=NOW()
          WHERE id=$1 AND status=$2 AND (status <> 'diproses' OR diputus_pada IS NULL OR diputus_pada < NOW() - interval '15 minutes')",
    )
        .bind(id)
        .bind(&b.status)
        .persistent(false)
        .execute(&s.pool)
        .await
        .map_err(db::galat_db)?
        .rows_affected();
    if n == 0 {
        return Err(salah("Pengajuan sedang/sudah diproses penyetuju lain"));
    }
    simpan_telaah(&s, &b, id).await;
    let (kode, hasil) = match putar(&s, &b).await {
        Ok(x) => x,
        Err(m) => (500, json!({ "error": m })),
    };
    let ok = (200..300).contains(&kode);
    let aksi = if ok { "disetujui" } else { "gagal" };
    sqlx::query(&format!(
        "UPDATE t_persetujuan SET status=$6, diputus_oleh=$5, diputus_nama=$3, diputus_pada=NOW(),
                hasil_status=$7, hasil=$8, catatan=COALESCE(NULLIF($4,''), catatan),
                badan=CASE WHEN $6 = 'disetujui' THEN NULL ELSE badan END, {RIWAYAT}
         WHERE id=$1"
    ))
    .bind(id)
    .bind(aksi)
    .bind(nama(&u))
    .bind(catatan(&d))
    .bind(uid_angka(&u))
    .bind(aksi)
    .bind(kode as i32)
    .bind(&hasil)
    .persistent(false)
    .execute(&s.pool)
    .await
    .map_err(db::galat_db)?;
    buang_terbuka();
    if ok {
        Ok(Json(json!({ "ok": true, "http": kode, "hasil": hasil })).into_response())
    } else {
        let pesan = hasil.get("error").and_then(Value::as_str).unwrap_or("Data ditolak oleh pemeriksaan");
        Ok((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": format!("Gagal dimasukkan: {pesan}"), "http": kode, "hasil": hasil })),
        )
            .into_response())
    }
}

/// Jalur yang punya pemeriksaan `?uji=1` tanpa tulis; hasilnya jadi bahan review di layar persetujuan.
const BISA_DITELAAH: &[&str] = &["/api/laporan/psdh/tarif-lhp", "/api/laporan/psdh/tarif-lhp/upload", "/api/pengukuran/upload"];

/// Kunci di `badan_json` untuk salinan telaah saat diputus (telaah langsung butuh badan mentah yang lalu dihapus).
const TELAAH: &str = "_telaah";

/// Simpan telaah (mis. review tarif PSDH/DR) tepat sebelum diputus supaya rincian riwayat tetap menampilkannya.
async fn simpan_telaah(s: &AppState, b: &Baris, id: i32) {
    simpan_isi_berkas(s, b, id).await;
    let Some(t) = telaah(s, b).await else { return };
    let _ = sqlx::query(
        "UPDATE t_persetujuan SET badan_json = CASE WHEN badan_json IS NULL THEN jsonb_build_object($2::text, $3::jsonb)
                WHEN jsonb_typeof(badan_json) = 'object' THEN badan_json || jsonb_build_object($2::text, $3::jsonb)
                ELSE badan_json END WHERE id = $1",
    )
    .bind(id)
    .bind(TELAAH)
    .bind(t)
    .persistent(false)
    .execute(&s.pool)
    .await;
}

/// Pengajuan dari server/desktop versi lama tak membawa `_isi_berkas`: susun dari badan mentah tepat sebelum
/// diputus (badan lalu dihapus), supaya rincian per baris tetap terbaca. Cuplikan yang sudah ada tidak ditimpa.
async fn simpan_isi_berkas(s: &AppState, b: &Baris, id: i32) {
    let Some(ct) = b.content_type.clone().filter(|c| c.starts_with("multipart/")) else { return };
    let badan = b.badan.clone();
    let isi = tokio::task::spawn_blocking(move || {
        bagian_berkas(&badan, &ct).into_iter().next().and_then(|(n, x)| crate::unggah_pengukuran::pratinjau_berkas(&n, &x))
    })
    .await
    .ok()
    .flatten();
    let Some(isi) = isi else { return };
    let _ = sqlx::query(
        "UPDATE t_persetujuan SET badan_json = CASE WHEN badan_json IS NULL THEN jsonb_build_object($2::text, $3::jsonb)
                WHEN jsonb_typeof(badan_json) = 'object' THEN jsonb_build_object($2::text, $3::jsonb) || badan_json
                ELSE badan_json END WHERE id = $1",
    )
    .bind(id)
    .bind(ISI_BERKAS)
    .bind(isi)
    .persistent(false)
    .execute(&s.pool)
    .await;
}

async fn telaah(s: &AppState, b: &Baris) -> Option<Value> {
    let (dasar, query) = b.jalur.split_once('?').unwrap_or((b.jalur.as_str(), ""));
    if !BISA_DITELAAH.contains(&dasar) {
        return None;
    }
    let jalur = if query.is_empty() { format!("{dasar}?uji=1") } else { format!("{dasar}?{query}&uji=1") };
    match putar_ke(s, b, &jalur).await {
        Ok((200, v)) => Some(v),
        // galat per baris (unggah Pengukuran) ikut dibawa supaya layar persetujuan bisa menandai barisnya
        Ok((_, v)) => Some(json!({ "galat": v.get("error").cloned().unwrap_or(v.clone()), "detail_error": v.get("detail_error").cloned() })),
        Err(e) => Some(json!({ "galat": e })),
    }
}

/// Putar ulang permintaan asli sebagai pengaju.
async fn putar(s: &AppState, b: &Baris) -> Result<(u16, Value), String> {
    putar_ke(s, b, &b.jalur).await
}

async fn putar_ke(s: &AppState, b: &Baris, jalur: &str) -> Result<(u16, Value), String> {
    let router = ROUTER.get().ok_or("router belum siap")?.clone();
    let uid = b.diajukan_oleh.ok_or("pengaju tidak dikenal")?;
    let akun: Option<(String, Option<String>, String, String)> =
        sqlx::query_as("SELECT username, nama, role::text, status::text FROM m_user WHERE id=$1")
            .bind(uid)
            .persistent(false)
            .fetch_optional(&s.pool)
            .await
            .map_err(|e| e.to_string())?;
    let (username, nm, role, status) = akun.ok_or("akun pengaju sudah dihapus")?;
    if status != "Aktif" {
        return Err("akun pengaju tidak aktif".into());
    }
    let nm = nm.unwrap_or_else(|| username.clone());
    let (token, _) = jwt::issue(&s.cfg, TokenKind::Access, &Identity { user_id: uid as i64, username: &username, nama: &nm, role: &role }, false);
    let metode = Method::from_bytes(b.metode.as_bytes()).map_err(|e| e.to_string())?;
    let mut rb = Request::builder().method(metode).uri(jalur).header(header::AUTHORIZATION, format!("Bearer {token}"));
    if let Some(ct) = &b.content_type {
        rb = rb.header(header::CONTENT_TYPE, ct);
    }
    let mut req = rb.body(Body::from(b.badan.clone())).map_err(|e| e.to_string())?;
    req.extensions_mut().insert(Diputar);
    req.extensions_mut().insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 0))));
    let res = router.oneshot(req).await.map_err(|e| e.to_string())?;
    let kode = res.status().as_u16();
    let isi = to_bytes(res.into_body(), 8 * 1024 * 1024).await.unwrap_or_default();
    let v = serde_json::from_slice::<Value>(&isi)
        .unwrap_or_else(|_| json!({ "teks": String::from_utf8_lossy(&isi[..isi.len().min(2000)]) }));
    Ok((kode, v))
}

/// Saat server mulai: pengajuan yang tertinggal 'diproses' (server berhenti di tengah pemutaran)
/// dikembalikan ke 'gagal' supaya bisa disetujui ulang. Pemutaran yang sudah sempat menulis
/// data tidak akan terulang dobel: penjualan ditolak indeks unik, Pengukuran melewati baris kembar.
/// Hanya yang > 15 menit: yang lebih baru mungkin sedang diputar server LAIN (HF/desktop berbagi DB).
pub async fn pulihkan_macet(pool: &sqlx::PgPool) {
    let r = sqlx::query(
        "UPDATE t_persetujuan SET status='gagal', hasil_status=500,
                catatan='Server berhenti saat diproses; silakan setujui ulang'
         WHERE status='diproses' AND (diputus_pada IS NULL OR diputus_pada < NOW() - interval '15 minutes')",
    )
    .execute(pool)
    .await;
    match r {
        Ok(n) if n.rows_affected() > 0 => eprintln!("persetujuan: {} pengajuan macet dikembalikan ke gagal", n.rows_affected()),
        Err(e) => eprintln!("persetujuan: gagal memulihkan pengajuan macet: {e}"),
        _ => {}
    }
}

// ── konfigurasi (superadmin) ─────────────────────────────────

async fn alur_baca(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("superadmin")?;
    let alur = semua_alur(&s.pool).await?;
    let users = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT id, username, nama, role::text AS role FROM m_user
             WHERE status::text = 'Aktif' AND role::text <> 'industri' ORDER BY nama, username",
        ),
    )
    .await?;
    let data: Vec<Value> = MODUL
        .iter()
        .map(|(k, n, c)| {
            let a = alur.get(*k).cloned().unwrap_or_default();
            json!({ "modul": k, "nama": n, "cakupan": c, "aktif": a.aktif, "peninjau": a.peninjau, "penyetuju": a.penyetuju })
        })
        .collect();
    Ok(Json(json!({ "data": data, "users": users })).into_response())
}

async fn alur_simpan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let daftar = d.get("data").and_then(Value::as_array).cloned().unwrap_or_default();
    let ids = |v: Option<&Value>| -> Vec<i32> {
        let mut x: Vec<i32> = v
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|i| i.as_i64().or_else(|| i.as_str().and_then(|t| t.parse().ok()))).map(|i| i as i32).collect())
            .unwrap_or_default();
        x.sort();
        x.dedup();
        x
    };
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    for a in &daftar {
        let Some(k) = a.get("modul").and_then(Value::as_str) else { continue };
        if !MODUL.iter().any(|m| m.0 == k) {
            return Err(salah(&format!("Modul tidak dikenal: {k}")));
        }
        let aktif = a.get("aktif").and_then(Value::as_bool).unwrap_or(false);
        let (pen, set) = (ids(a.get("peninjau")), ids(a.get("penyetuju")));
        if aktif && set.is_empty() {
            let nm = MODUL.iter().find(|m| m.0 == k).map(|m| m.1).unwrap_or(k);
            return Err(salah(&format!("{nm}: pilih minimal satu penyetuju sebelum mengaktifkan alur")));
        }
        sqlx::query(
            "INSERT INTO m_persetujuan_alur (modul, aktif, peninjau, penyetuju, diubah_oleh, diubah_pada)
             VALUES ($1,$2,$3,$4,$5,NOW())
             ON CONFLICT (modul) DO UPDATE SET aktif=EXCLUDED.aktif, peninjau=EXCLUDED.peninjau,
                 penyetuju=EXCLUDED.penyetuju, diubah_oleh=EXCLUDED.diubah_oleh, diubah_pada=NOW()",
        )
        .bind(k)
        .bind(aktif)
        .bind(&pen)
        .bind(&set)
        .bind(uid_angka(&u))
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    buang_cache();
    Ok(Json(json!({ "ok": true })).into_response())
}

/// Satu pengajuan yang dicatat ke `t_persetujuan` (dipakai middleware `tahan` dan plugin Pemasaran).
pub struct Catatan {
    pub modul: String,
    pub ringkasan: String,
    pub metode: String,
    pub jalur: String,
    pub content_type: Option<String>,
    pub badan: Vec<u8>,
    pub badan_json: Option<Value>,
    pub berkas: Option<String>,
    pub diajukan_oleh: Option<i32>,
    pub diajukan_nama: String,
    pub diajukan_role: String,
}

/// Simpan pengajuan dengan status `menunggu` dan kembalikan id-nya.
pub async fn catat(pool: &sqlx::PgPool, c: Catatan) -> Result<i32, sqlx::Error> {
    let (id,): (i32,) = sqlx::query_as(
        "INSERT INTO t_persetujuan (modul, ringkasan, metode, jalur, content_type, badan, badan_json, berkas,
                                    diajukan_oleh, diajukan_nama, riwayat, diajukan_role)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
                 jsonb_build_array(jsonb_build_object('waktu', NOW(), 'aksi', 'diajukan', 'oleh', $10::text)), $11)
         RETURNING id",
    )
    .bind(c.modul)
    .bind(c.ringkasan)
    .bind(c.metode)
    .bind(c.jalur)
    .bind(c.content_type)
    .bind(c.badan)
    .bind(c.badan_json)
    .bind(c.berkas)
    .bind(c.diajukan_oleh)
    .bind(c.diajukan_nama)
    .bind(c.diajukan_role)
    .persistent(false)
    .fetch_one(pool)
    .await?;
    buang_terbuka();
    Ok(id)
}

/// Jalankan permintaan sebagai akun `c` lewat router aplikasi (tanpa melewati `tahan` untuk tulisan —
/// pemanggil memastikan jalurnya boleh). Hasil: (status, content-type, badan mentah).
pub async fn ambil_sebagai(
    s: &AppState,
    c: &crate::jwt::Claims,
    metode: Method,
    jalur: &str,
    ct: Option<&str>,
    badan: Vec<u8>,
) -> Result<(u16, String, Vec<u8>), String> {
    let router = ROUTER.get().ok_or("router belum siap")?.clone();
    let uid: i64 = c.sub.parse().map_err(|_| "akun tidak dikenal".to_string())?;
    let username = c.username.clone().unwrap_or_default();
    let nama = c.nama.clone().unwrap_or_else(|| username.clone());
    let role = c.role.clone().unwrap_or_default();
    let (token, _) = jwt::issue(&s.cfg, TokenKind::Access, &Identity { user_id: uid, username: &username, nama: &nama, role: &role }, false);
    let mut rb = Request::builder().method(metode).uri(jalur).header(header::AUTHORIZATION, format!("Bearer {token}"));
    if let Some(ct) = ct {
        rb = rb.header(header::CONTENT_TYPE, ct);
    }
    let mut req = rb.body(Body::from(badan)).map_err(|e| e.to_string())?;
    req.extensions_mut().insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 0))));
    let res = router.oneshot(req).await.map_err(|e| e.to_string())?;
    let kode = res.status().as_u16();
    let tipe = res.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let isi = to_bytes(res.into_body(), 25 * 1024 * 1024).await.map_err(|e| e.to_string())?;
    Ok((kode, tipe, isi.to_vec()))
}

/// Seperti `ambil_sebagai`, tetapi jawaban dibaca sebagai JSON (teks biasa dibungkus `{teks}`).
pub async fn kirim_sebagai(
    s: &AppState,
    c: &crate::jwt::Claims,
    metode: Method,
    jalur: &str,
    ct: Option<&str>,
    badan: Vec<u8>,
) -> Result<(u16, Value), String> {
    let (kode, _, isi) = ambil_sebagai(s, c, metode, jalur, ct, badan).await?;
    let v = serde_json::from_slice::<Value>(&isi)
        .unwrap_or_else(|_| json!({ "teks": String::from_utf8_lossy(&isi[..isi.len().min(2000)]) }));
    Ok((kode, v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn berkas_dari_badan_multipart() {
        let badan = b"--XX\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.csv\"\r\nContent-Type: text/csv\r\n\r\nno;nama\r\n1;x\r\n--XX--\r\n";
        let (nama, isi) = bagian_berkas(badan, "multipart/form-data; boundary=XX").remove(0);
        assert_eq!(nama, "a.csv");
        assert_eq!(isi, b"no;nama\r\n1;x");
        assert!(bagian_berkas(b"tanpa berkas", "multipart/form-data; boundary=XX").is_empty());
    }

    #[test]
    fn persetujuan_modul_jalur() {
        assert_eq!(modul_jalur("/api/lhc/upload"), Some("lhc"));
        assert_eq!(modul_jalur("/api/lhcx"), None);
        assert_eq!(modul_jalur("/api/bucking/12"), Some("lhp"));
        assert_eq!(modul_jalur("/api/afkir-kb"), Some("lhp"));
        assert_eq!(modul_jalur("/api/laporan/sipashut/lapor/A1"), Some("sipashut"));
        assert_eq!(modul_jalur("/api/laporan/sipashut/download"), None);
        assert_eq!(modul_jalur("/api/laporan/psdh/tarif-lhp"), Some("psdh"));
        assert_eq!(modul_jalur("/api/laporan/psdh/input-lhp"), Some("psdh"));
        assert_eq!(modul_jalur("/api/laporan/psdh/stapel"), Some("psdh"));
        assert_eq!(modul_jalur("/api/laporan/psdhx"), None);
        assert_eq!(modul_jalur("/api/laporan-harian/catatan"), Some("sipashut"));
        assert_eq!(modul_jalur("/api/master/dokumen-iso"), Some("master"));
        assert_eq!(modul_jalur("/api/penjualan"), None);
        assert_eq!(modul_jalur("/api/persetujuan/1/setujui"), None);
    }

    #[test]
    fn admin_ditahan_semua_tulis_kecuali_baca_dan_sistem() {
        // tulisan data ditahan (termasuk yang di luar modul alur)
        assert!(admin_ditahan("/api/penjualan/upload"));
        assert!(admin_ditahan("/api/customer/3/po"));
        assert!(admin_ditahan("/api/laporan/ba-stok-opname"));
        assert!(admin_ditahan("/api/gis/layers/4"));
        assert!(admin_ditahan("/api/penjualanx"));
        // baca saja, sesi, persetujuan, sistem: tidak ditahan
        assert!(!admin_ditahan("/api/qr/ringkas-volume"));
        assert!(!admin_ditahan("/api/pengukuran/buku-ukur/lookup"));
        assert!(!admin_ditahan("/api/template/files/bap/periksa"));
        assert!(!admin_ditahan("/api/auth/refresh"));
        assert!(!admin_ditahan("/api/persetujuan/3/setujui"));
        assert!(!admin_ditahan("/api/sistem/buka-tautan"));
        assert!(!admin_ditahan("/api/plugin-host/x/info"));
    }

    #[test]
    fn unggah_excel_ikut_persetujuan_admin() {
        // setiap unggahan berkas admin ditahan; hanya pratinjau ?uji=1 yang lewat (tanpa tulis)
        for p in [
            "/api/lhc/upload",
            "/api/lhp/upload",
            "/api/pengukuran/upload",
            "/api/bucking/upload",
            "/api/penarikan/upload",
            "/api/penarikan/tidak-diukur/upload",
            "/api/penjualan/upload",
            "/api/stapel-meter/upload",
            "/api/master/tarif-psdh/upload",
            "/api/master/tpn/upload",
            "/api/master/rencana-operasional/upload",
            "/api/laporan/psdh/tarif-lhp/upload",
        ] {
            assert!(admin_ditahan(p), "{p} harus ditahan");
        }
        assert!(hanya_uji("/api/laporan/psdh/tarif-lhp/upload", Some("uji=1")));
        assert!(!hanya_uji("/api/laporan/psdh/tarif-lhp/upload", None));
    }

    #[test]
    fn portal_industri_modul_dan_pengajuan_admin() {
        assert_eq!(modul_jalur("/api/industri/produksi/3"), Some("industri"));
        assert_eq!(modul_jalur("/api/industri/produksi/baca-hasil"), Some("industri"));
        assert!(admin_ditahan("/api/industri/dkds"));
        // pengajuan admin di Portal Industri diputus peninjau/penyetuju yang ditentukan, modul lain superadmin
        assert!(!admin_khusus_sa(Some("admin"), "industri"));
        assert!(admin_khusus_sa(Some("admin"), "lhc"));
        assert!(!admin_khusus_sa(Some("operator"), "lhc"));
        assert!(!admin_khusus_sa(None, "lhc"));
    }

    #[test]
    fn berkas_multipart_dari_kepala_bagian() {
        let ct = "multipart/form-data; boundary=XX";
        let satu = "--XX\r\nContent-Disposition: form-data; name=\"catatan\"\r\n\r\nfilename=\"palsu.xlsx\"\r\n\r\nA\r\n--XX\r\nContent-Disposition: form-data; name=\"file\"; filename=\"asli.xlsx\"\r\n\r\nISI\r\n--XX--\r\n";
        assert_eq!(bagian_berkas(satu.as_bytes(), ct), vec![("asli.xlsx".to_string(), b"ISI".to_vec())]);
        let dua = satu.replace("name=\"catatan\"", "name=\"x\"; filename=\"a.xlsx\"");
        assert_eq!(bagian_berkas(dua.as_bytes(), ct).len(), 2);
        assert!(bagian_berkas(b"{}", "application/json").is_empty());
        assert_eq!(samarkan(json!({"a": [{"smtp_pass": "x"}], "no_lhp": "L1"})), json!({"a": [{"smtp_pass": "••••••"}], "no_lhp": "L1"}));
    }

    #[test]
    fn kunci_jalur_tak_bisa_ditulis_lain() {
        let a = sasaran("PUT", "/api/penjualan/5", None);
        for x in ["/api/penjualan/05", "/api/penjualan/%35", "/api/penjualan/+5", "/api/penjualan/5?x=1"] {
            assert_eq!(sasaran("PUT", x, None), a, "{x}");
        }
        assert_ne!(sasaran("PUT", "/api/penjualan/6", None), a);
    }

    #[test]
    fn persetujuan_uji_dilewati() {
        let p = "/api/pengukuran/upload";
        assert!(hanya_uji(p, Some("uji=1")));
        assert!(hanya_uji(p, Some("a=b&uji=true")));
        assert!(!hanya_uji(p, Some("uji=0")));
        // kunci ganda / tersandi: handler memakai nilai terakhir, middleware wajib sama
        assert!(!hanya_uji(p, Some("uji=1&uji=0")));
        assert!(!hanya_uji(p, Some("uji=1&%75ji=0")));
        assert!(!hanya_uji(p, Some("uji=1&uji=")));
        // nilai yang tak dianggap uji oleh handler tak boleh dilepas
        assert!(!hanya_uji(p, Some("uji=ya")));
        assert!(!hanya_uji(p, Some("uji=2")));
        assert!(!hanya_uji(p, None));
        // flag lain atau rute lain tak boleh melewati persetujuan
        assert!(!hanya_uji(p, Some("cek=1")));
        assert!(!hanya_uji("/api/lhc", Some("uji=1")));
        assert!(hanya_uji("/api/laporan/psdh/tarif-lhp/upload", Some("uji=1")));
        assert!(!hanya_uji("/api/laporan/psdh/tarif-lhp/upload", None));
        assert!(!hanya_uji("/api/lhc", Some("preview=1&dry_run=1")));
        // telaah input tarif per LHP (PUT ?uji=1) tanpa tulis; tanpa uji tetap ditahan
        assert!(hanya_uji("/api/laporan/psdh/tarif-lhp", Some("uji=1")));
        assert!(!hanya_uji("/api/laporan/psdh/tarif-lhp", None));
    }

    #[test]
    fn persetujuan_sasaran_kunci() {
        let o = |v: Value| v.as_object().unwrap().clone();
        // tarif & billing PSDH satu LHP: sasaran sama walau jalurnya beda
        let a = sasaran("PUT", "/api/laporan/psdh/tarif-lhp", Some(&o(json!({"no_lhp": " L-1 ", "tarif": []}))));
        let b = sasaran("POST", "/api/laporan/psdh/input-lhp", Some(&o(json!({"no_lhp": "L-1"}))));
        assert_eq!(a, vec!["K:no_lhp=L-1".to_string()]);
        assert_eq!(a, b);
        // LHP lain tidak terkunci; jalur tanpa id tidak menjadi sasaran sendiri
        assert_ne!(a, sasaran("PUT", "/api/laporan/psdh/tarif-lhp", Some(&o(json!({"no_lhp": "L-2"})))));
        // penanda paling spesifik dipakai; ubah/hapus ber-id memakai jalurnya
        assert_eq!(sasaran("PUT", "/api/lhp/12", Some(&o(json!({"id_kayu": "A1", "no_lhp": "L"})))), vec!["P:/api/lhp/12", "K:id_kayu=A1"]);
        assert_eq!(sasaran("DELETE", "/api/lhp/12", None), vec!["P:/api/lhp/12"]);
        assert!(sasaran("POST", "/api/lhp/upload", None).is_empty());
    }

    #[test]
    fn persetujuan_ringkasan() {
        let d = json!({ "no_lhp": "LHP-1", "items": [1, 2, 3] });
        let r = ringkas(&Method::POST, "/api/lhp", Some(&d), None);
        assert!(r.starts_with("Tambah lhp"));
        assert!(r.contains("no_lhp=LHP-1"));
        assert!(r.contains("items: 3 item"));
    }
}

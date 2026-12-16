//! `POST /api/pengukuran/upload` — padanan `routes/pengukuran.py::upload_csv`.
//!
//! Alur dan pesan galat mengikuti Flask apa adanya: xlsx (sheet aktif) atau csv, validasi per
//! baris, pencocokan dengan pohon di LHC (satu saja tidak cocok = seluruh unggahan dibatalkan),
//! TPn harus ada di master, lalu sisipan per baris (`ON CONFLICT (id_kayu) DO NOTHING`).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{bulat2, float_py, galat_500, repr_float};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/pengukuran/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

type Hasil = Result<Response, ApiError>;

fn jawab(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

// ── kolom ──────────────────────────────────────────────────

pub(crate) const KEYS: [&str; 19] = [
    "id_batang", "tanggal_pengukuran", "blok_rkt", "petak", "petak_lapangan", "kode_tpn", "jenis", "id_barcode", "no_pohon", "panjang",
    "diameter_pangkal", "diameter_ujung", "diameter_rata", "volume", "keterangan", "kontraktor", "gr", "pct_gr", "vol_gr",
];
const LABELS: [&str; 19] = [
    "ID Batang", "Tanggal Pengukuran", "Blok RKT", "Petak", "Petak Lapangan", "TPn", "Jenis", "ID Barcode", "Nomor Pohon", "Panjang (m)",
    "Diameter Pangkal (cm)", "Diameter Ujung (cm)", "Diameter Rata-Rata (cm)", "Volume (m³)", "Keterangan", "Kontraktor",
    "GR (m³)", "Persen GR (%)", "Volume GR (m³)",
];
const WAJIB: [&str; 11] = [
    "id_batang", "tanggal_pengukuran", "blok_rkt", "petak", "jenis", "id_barcode", "no_pohon", "panjang", "diameter_pangkal",
    "diameter_ujung", "diameter_rata",
];

fn label(k: &str) -> &'static str {
    KEYS.iter().position(|x| *x == k).map_or("", |i| LABELS[i])
}

/// `ALIAS` Flask: variasi nama kolom → kunci baku.
fn alias(k: &str) -> Option<&'static str> {
    Some(match k {
        "id batang" | "id_kayu" | "id kayu" => "id_batang",
        "tanggal" | "tgl" | "tgl pengukuran" | "tanggal pengukuran" => "tanggal_pengukuran",
        "blok" | "blok rkt" | "kode blok" | "kode_blok" => "blok_rkt",
        "jenis kayu" => "jenis",
        "id barcode" | "barcode" | "id_barcode" => "id_barcode",
        "nomor pohon" | "no pohon" | "no_pohon" => "no_pohon",
        "panjang (m)" | "panjang m" => "panjang",
        "diameter pangkal (cm)" | "diameter pangkal" | "d pangkal" | "d.pangkal" => "diameter_pangkal",
        "diameter ujung (cm)" | "diameter ujung" | "d ujung" | "d.ujung" => "diameter_ujung",
        "diameter rata-rata (cm)" | "diameter rata rata (cm)" | "diameter rata-rata" | "diameter rata rata" | "diameter rata"
        | "d rata" | "d.rata" => "diameter_rata",
        "volume (m³)" | "volume m3" | "volume m³" | "vol" | "volume_m3" => "volume",
        "kontraktor pelaksana" | "nama kontraktor" | "nama_kontraktor" | "contractor" => "kontraktor",
        "gr" | "gr (m³)" | "gr m3" | "gr m³" => "gr",
        "persen gr" | "persen gr (%)" | "% gr" | "pct gr" | "pct_gr" => "pct_gr",
        "volume gr" | "volume gr (m³)" | "vol gr" | "vol gr m3" | "vol_gr" => "vol_gr",
        "tpn" | "kode tpn" | "kode_tpn" | "tempat pengumpulan" | "tpn (kode)" | "nama tpn" => "kode_tpn",
        _ => return None,
    })
}

fn norm_key(raw: &str) -> String {
    let bawah = raw.trim().to_lowercase();
    match alias(&bawah) {
        Some(k) => k.to_string(),
        None => bawah
            .replace([' ', '-'], "_")
            .replace(['(', ')'], "")
            .replace('³', "3")
            .trim_matches('_')
            .to_string(),
    }
}

// ── Python: repr(str) dan angka ────────────────────────────

/// `repr(str)` Python: tanda petik tunggal (ganda bila ada ' tanpa "), dengan escape standar.
pub fn repr_str(s: &str) -> String {
    let ada_tunggal = s.contains('\'');
    let ada_ganda = s.contains('"');
    let kutip = if ada_tunggal && !ada_ganda { '"' } else { '\'' };
    let mut o = String::new();
    o.push(kutip);
    for c in s.chars() {
        match c {
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if c == kutip => {
                o.push('\\');
                o.push(c);
            }
            c if (c as u32) < 0x20 || c as u32 == 0x7f => o.push_str(&format!("\\x{:02x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push(kutip);
    o
}

/// `repr()` nilai mentah sel tanggal (hanya dipakai pada pesan "Tanggal format salah").
fn repr_sel(v: &Sel) -> String {
    match v {
        Sel::Kosong => "None".to_string(),
        Sel::Teks(s) => repr_str(s),
        Sel::Int(i) => i.to_string(),
        Sel::Float(f) => repr_float(*f),
        Sel::Bool(true) => "True".to_string(),
        Sel::Bool(false) => "False".to_string(),
        Sel::Tgl(t) => format!("datetime.datetime({}, {}, {}, {}, {})", t.format("%Y"), t.format("%-m"), t.format("%-d"), t.format("%-H"), t.format("%-M")),
    }
}

/// `round(x, 4)` Python.
fn bulat4(x: f64) -> f64 {
    format!("{x:.4}").parse().unwrap_or(x)
}

/// `float(teks.replace(",", "."))` Python; None bila Python melempar ValueError.
fn float_koma(teks: &str) -> Option<f64> {
    float_py(Some(&Value::String(teks.replace(',', "."))))
}

/// Volume SNI (Brereton): V = 0,7854 × D² × P / 10.000, D = diameter rata (rounddown 2 desimal),
/// hasil dibulatkan 2 desimal SETENGAH-KE-ATAS. Dihitung dengan bilangan bulat supaya persis sama
/// dengan `Decimal` Python (D dalam persen cm, P dalam per-10.000 m).
fn hitung_vol(panjang: f64, d_rata: f64) -> f64 {
    let k = (d_rata * 100.0).floor() as i128; // D = k / 100
    let m = (panjang * 1e4).round() as i128; // P = m / 10^4
    if k < 0 || m < 0 {
        return 0.0;
    }
    let pembilang = 7854 * k * k * m; // V = pembilang / 10^16
    let sen = (pembilang + 5 * 10i128.pow(13)) / 10i128.pow(14);
    sen as f64 / 100.0
}

fn kel_diameter(d: f64) -> &'static str {
    if d < 20.0 {
        "10-19 cm"
    } else if d < 30.0 {
        "20-29 cm"
    } else if d < 40.0 {
        "30-39 cm"
    } else if d < 50.0 {
        "40-49 cm"
    } else if d < 60.0 {
        "50-59 cm"
    } else {
        "60 cm Up"
    }
}

fn detect_kontraktor(id_kayu: &str) -> &'static str {
    if id_kayu.trim().to_uppercase().starts_with('L') {
        "PT Lubrisindo Jaya Gemilang"
    } else {
        "PT Esindo Rizky Buana"
    }
}

/// `detect_kelompok`: dari master jenis (nama persis, lalu sebagian), selain itu kata kunci Meranti.
fn detect_kelompok(jenis: &str, peta: &[(String, String)]) -> String {
    if jenis.is_empty() {
        return "RC".to_string();
    }
    let key = jenis.trim().to_lowercase();
    if let Some((_, kel)) = peta.iter().find(|(n, _)| *n == key) {
        return kel.clone();
    }
    for (nama, kel) in peta {
        if key.contains(nama.as_str()) || nama.contains(key.as_str()) {
            return kel.clone();
        }
    }
    const MERANTI: [&str; 12] = [
        "meranti", "bangkirai", "kapur", "keruing", "kulim", "kenuar", "jelutung", "merawan", "mersawa", "nyatoh", "palapi", "resak",
    ];
    if MERANTI.iter().any(|kw| key.contains(kw)) {
        return "Meranti".to_string();
    }
    "RC".to_string()
}

/// `_norm_teks`: spasi dirapatkan, huruf besar.
fn norm_teks(v: &str) -> String {
    v.split_whitespace().collect::<Vec<_>>().join(" ").to_uppercase()
}

/// `petak_cocok`: sama, atau salah satunya turunan (akhiran huruf/pemisah, bukan angka).
fn petak_cocok(a: &str, b: &str) -> bool {
    let (a, b) = (norm_teks(a), norm_teks(b));
    if a == b {
        return true;
    }
    let (pendek, panjang) = if a.chars().count() <= b.chars().count() { (&a, &b) } else { (&b, &a) };
    if pendek.is_empty() || !panjang.starts_with(pendek.as_str()) {
        return false;
    }
    !panjang.chars().nth(pendek.chars().count()).is_some_and(|c| c.is_ascii_digit())
}

struct PohonLhc {
    blok: String,
    petak: String,
    no_pohon: String,
    jenis: String,
}

struct Isian<'a> {
    blok: &'a str,
    petak: &'a str,
    jenis: &'a str,
    no_pohon: &'a str,
}

/// `cocokkan_lhc`: [(kolom, pesan)] untuk tiap perbedaan; kosong = cocok.
fn cocokkan_lhc(i: &Isian, l: &PohonLhc) -> Vec<(&'static str, String)> {
    let mut beda = Vec::new();
    if !i.blok.is_empty() && !l.blok.is_empty() && norm_teks(i.blok) != norm_teks(&l.blok) {
        beda.push(("Blok", format!("Blok '{}' tidak cocok dengan blok LHC '{}'", i.blok, l.blok)));
    }
    if !i.petak.is_empty() && !l.petak.is_empty() && !petak_cocok(i.petak, &l.petak) {
        beda.push((
            "Petak",
            format!("Petak '{}' tidak cocok dengan petak LHC '{}' (anak petak boleh, asal induknya sama)", i.petak, l.petak),
        ));
    }
    if !i.jenis.is_empty() && !l.jenis.is_empty() && norm_teks(i.jenis) != norm_teks(&l.jenis) {
        beda.push(("Jenis", format!("Jenis '{}' tidak cocok dengan jenis LHC '{}'", i.jenis, l.jenis)));
    }
    let (p, q) = (i.no_pohon.trim(), l.no_pohon.trim());
    if !p.is_empty() && !q.is_empty() {
        let mut sama = p == q;
        if !sama {
            sama = match (float_py(Some(&Value::String(p.into()))), float_py(Some(&Value::String(q.into())))) {
                (Some(a), Some(b)) if a.is_finite() && b.is_finite() => a.trunc() == b.trunc(),
                _ => false,
            };
        }
        if !sama {
            beda.push(("No. Pohon", format!("No. Pohon '{p}' tidak cocok dengan No. Pohon LHC '{q}'")));
        }
    }
    beda
}

// ── pembacaan berkas ───────────────────────────────────────

/// Satu baris mentah: pasangan (judul, nilai) berurutan seperti `dict(zip(headers, vals))`.
pub(crate) struct Mentah {
    pasangan: Vec<(String, Sel)>,
    /// baris CSV punya kolom lebih banyak dari judul (Flask: AttributeError → 500)
    ekstra: bool,
}

fn buat_dict(judul: &[String], nilai: Vec<Sel>) -> Vec<(String, Sel)> {
    let mut d: Vec<(String, Sel)> = Vec::new();
    let mut letak: HashMap<&str, usize> = HashMap::new();
    for (h, v) in judul.iter().zip(nilai) {
        match letak.get(h.as_str()) {
            Some(i) => d[*i].1 = v,
            None => {
                letak.insert(h, d.len());
                d.push((h.clone(), v));
            }
        }
    }
    d
}

enum Baca {
    Galat(Value, StatusCode),
    Ok { judul: Vec<String>, baris: Vec<Mentah> },
}

fn galat_400(pesan: &str) -> Baca {
    Baca::Galat(json!({ "error": pesan }), StatusCode::BAD_REQUEST)
}

fn baca_excel(bytes: &[u8]) -> Baca {
    let lembar = match buka_aktif(bytes) {
        Ok(l) => l,
        Err(e) => return galat_400(&format!("Gagal membaca Excel: {e}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let nilai_baris = |r: u32| -> Vec<Sel> { (1..=lebar).map(|c| lembar.sel(r, c)).collect() };

    // baris header: yang pertama memuat teks dengan kunci dikenal
    let mut judul: Vec<String> = Vec::new();
    let mut baris_header = 0u32;
    for r in 1..=tinggi {
        let v: Vec<String> = nilai_baris(r).iter().map(|s| s.teks_strip()).collect();
        if v.iter().any(|t| !t.is_empty() && KEYS.contains(&norm_key(t).as_str())) {
            judul = v;
            baris_header = r;
            break;
        }
    }
    if judul.is_empty() {
        return galat_400("Tidak ditemukan baris header di berkas Excel. Gunakan template yang disediakan.");
    }
    let mut baris = Vec::new();
    for r in (baris_header + 1)..=tinggi {
        let v = nilai_baris(r);
        if v.iter().all(|s| matches!(s, Sel::Kosong) || s.py_str().trim().is_empty()) {
            continue;
        }
        baris.push(Mentah { pasangan: buat_dict(&judul, v), ekstra: false });
    }
    Baca::Ok { judul, baris }
}

fn baca_csv(bytes: &[u8]) -> Baca {
    // utf-8-sig, utf-8, lalu latin-1 (selalu berhasil)
    let isi: String = match String::from_utf8(bytes.to_vec()) {
        Ok(s) => s.strip_prefix('\u{feff}').map(String::from).unwrap_or(s),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    };
    let baris_pertama = isi.split('\n').next().unwrap_or("");
    let pemisah = if baris_pertama.matches(';').count() > baris_pertama.matches(',').count() { b';' } else { b',' };
    // baris pertama kosong → csv.reader menghasilkan [] → fieldnames kosong
    if isi.starts_with('\n') || isi.starts_with('\r') || isi.is_empty() {
        return galat_400("Berkas CSV kosong");
    }
    let mut pembaca = csv::ReaderBuilder::new().delimiter(pemisah).has_headers(false).flexible(true).from_reader(isi.as_bytes());
    let mut rekaman = pembaca.records();
    let judul: Vec<String> = match rekaman.next() {
        Some(Ok(r)) => r.iter().map(String::from).collect(),
        _ => return galat_400("Berkas CSV kosong"),
    };
    let mut baris = Vec::new();
    for r in rekaman.flatten() {
        let ekstra = r.len() > judul.len();
        let nilai: Vec<Sel> = (0..judul.len()).map(|i| r.get(i).map_or(Sel::Kosong, |t| Sel::Teks(t.to_string()))).collect();
        baris.push(Mentah { pasangan: buat_dict(&judul, nilai), ekstra });
    }
    Baca::Ok { judul, baris }
}

// ── hasil validasi ─────────────────────────────────────────

struct BarisOk {
    id_kayu: String,
    id_barcode: Option<String>,
    tanggal: String,
    kode_blok: String,
    petak: String,
    petak_lapangan: Option<String>,
    jenis: String,
    kelompok_jenis: String,
    no_pohon: String,
    panjang: f64,
    d_pangkal: f64,
    d_ujung: f64,
    d_rata: f64,
    volume: f64,
    kelompok_diameter: &'static str,
    keterangan: Option<String>,
    kontraktor: String,
    kode_tpn: Option<String>,
    gr: Option<f64>,
    pct_gr: Option<f64>,
    vol_gr: Option<f64>,
}

/// `str(e)` psycopg2 untuk galat basis data: pesan utama, lalu DETAIL/HINT bila ada.
fn teks_galat_psycopg(e: &sqlx::Error) -> String {
    use sqlx::postgres::PgDatabaseError;
    if let Some(d) = e.as_database_error().and_then(|d| d.try_downcast_ref::<PgDatabaseError>()) {
        let mut s = format!("{}\n", d.message());
        if let Some(x) = d.detail() {
            s.push_str(&format!("DETAIL:  {x}\n"));
        }
        if let Some(x) = d.hint() {
            s.push_str(&format!("HINT:  {x}\n"));
        }
        return s;
    }
    e.to_string()
}

// ── endpoint ───────────────────────────────────────────────

async fn unggah(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    // `?uji=1` dilepas alur persetujuan (persetujuan::hanya_uji), jadi WAJIB benar-benar tanpa tulis
    let uji = crate::persetujuan::nilai_uji(a.get("uji").map(String::as_str).unwrap_or(""));

    // field `file` (nama berkas boleh kosong: itu "Format file tidak didukung", bukan "tidak ditemukan")
    let mut berkas: Option<(String, Vec<u8>)> = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && berkas.is_none() {
            let Some(nama) = f.file_name().map(String::from) else {
                let _ = f.bytes().await;
                continue;
            };
            let data = f.bytes().await.map_err(|_| galat_500())?;
            berkas = Some((nama, data.to_vec()));
        }
    }
    let Some((nama, bytes)) = berkas else {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Berkas tidak ditemukan" }));
    };
    let nama = nama.to_lowercase();

    let bacaan = if nama.ends_with(".xlsx") || nama.ends_with(".xls") {
        baca_excel(&bytes)
    } else if nama.ends_with(".csv") {
        baca_csv(&bytes)
    } else {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Format berkas tidak didukung. Gunakan .xlsx atau .csv" }));
    };
    let (judul, mentah) = match bacaan {
        Baca::Galat(v, st) => return jawab(st, v),
        Baca::Ok { judul, baris } => (judul, baris),
    };
    proses(&s, &u, judul, mentah, uji).await
}

/// Satu baris teks berjudul (dipakai plugin Data Ukur saat pengajuan disetujui).
pub(crate) fn baris_teks(judul: &[String], nilai: Vec<String>) -> Mentah {
    let sel = nilai.into_iter().map(|t| if t.is_empty() { Sel::Kosong } else { Sel::Teks(t) }).collect();
    Mentah { pasangan: buat_dict(judul, sel), ekstra: false }
}

/// Pratinjau isi berkas unggahan untuk layar persetujuan: judul kolom + baris teks (maks 500 baris).
/// `None` bila bukan Excel/CSV yang terbaca.
/// Galat per baris yang dikirim balik: sebanyak baris pratinjau (`pratinjau_berkas`), cukup untuk menandai semuanya.
const BATAS_GALAT: usize = 500;

pub(crate) fn pratinjau_berkas(nama: &str, bytes: &[u8]) -> Option<Value> {
    let nama = nama.to_lowercase();
    let bacaan = if nama.ends_with(".xlsx") || nama.ends_with(".xls") {
        baca_excel(bytes)
    } else if nama.ends_with(".csv") {
        baca_csv(bytes)
    } else {
        return None;
    };
    let Baca::Ok { judul, baris } = bacaan else { return None };
    let total = baris.len();
    let isi: Vec<Vec<String>> = baris
        .iter()
        .take(BATAS_GALAT)
        .map(|m| {
            judul
                .iter()
                .map(|h| m.pasangan.iter().find(|(k, _)| k == h).map(|(_, s)| s.teks()).unwrap_or_default())
                .collect()
        })
        .collect();
    Some(json!({ "judul": judul, "baris": isi, "total": total }))
}

/// Judul kolom templat (dipakai bersama `baris_teks`).
pub(crate) fn judul_templat() -> Vec<String> {
    LABELS.iter().map(|l| l.to_string()).collect()
}

/// Validasi + simpan baris pengukuran. `uji = true`: hanya memeriksa (aturan sama persis) dan
/// mengembalikan `{ok, uji, valid, gagal, detail_error, id_sudah_ada}` tanpa menulis apa pun.
pub(crate) async fn proses(s: &AppState, u: &AuthUser, judul: Vec<String>, mentah: Vec<Mentah>, uji: bool) -> Hasil {
    if mentah.is_empty() {
        return jawab(StatusCode::BAD_REQUEST, json!({ "error": "Berkas tidak mengandung data (hanya header)" }));
    }

    // header wajib
    let kunci_ada: BTreeSet<String> = judul.iter().map(|h| norm_key(h)).collect();
    let hilang: Vec<&str> = WAJIB.iter().filter(|k| !kunci_ada.contains(**k)).copied().collect();
    if !hilang.is_empty() {
        let label_hilang: Vec<&str> = hilang.iter().map(|k| label(k)).collect();
        return jawab(
            StatusCode::BAD_REQUEST,
            json!({
                "error": format!("Kolom wajib tidak ditemukan: {}", label_hilang.join(", ")),
                "tip": "Pastikan menggunakan template yang didownload dari sistem",
            }),
        );
    }

    // pohon di LHC (barcode huruf besar → isian pertama); hanya barcode yang ada di berkas, bukan seluruh t_lhc
    let bc_berkas: Vec<String> = mentah
        .iter()
        .flat_map(|m| m.pasangan.iter())
        .filter(|(k, _)| norm_key(k) == "id_barcode")
        .map(|(_, v)| crate::unggah::buang_akhiran_angka(v.py_str().trim()).to_uppercase())
        .filter(|b| !b.is_empty())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let mut lhc: HashMap<String, PohonLhc> = HashMap::new();
    for r in db::semua(
        &s.pool,
        sqlx::query(
            "SELECT TRIM(id_barcode) AS bc, TRIM(COALESCE(kode_blok,'')) AS blok, TRIM(COALESCE(id_petak,'')) AS petak,
                    COALESCE(no_pohon::text,'') AS no_pohon, TRIM(COALESCE(jenis,'')) AS jenis
             FROM t_lhc WHERE id_barcode IS NOT NULL AND UPPER(TRIM(id_barcode)) = ANY($1)",
        )
        .bind(&bc_berkas),
    )
    .await?
    {
        let t = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        lhc.entry(t("bc").to_uppercase()).or_insert(PohonLhc { blok: t("blok"), petak: t("petak"), no_pohon: t("no_pohon"), jenis: t("jenis") });
    }
    // master jenis (urutan kueri dipertahankan: pencarian sebagian memakai yang pertama cocok)
    let peta_jenis: Vec<(String, String)> = db::semua(&s.pool, sqlx::query("SELECT LOWER(nama_jenis) AS nama, kelompok FROM m_jenis_kayu WHERE status='Aktif'"))
        .await?
        .iter()
        .map(|r| {
            (
                r.get("nama").and_then(Value::as_str).unwrap_or("").to_string(),
                r.get("kelompok").and_then(Value::as_str).unwrap_or("").to_string(),
            )
        })
        .collect();

    let mut baris_ok: Vec<BarisOk> = Vec::new();
    let mut baris_err: Vec<Value> = Vec::new();
    let mut bc_err: Vec<(u32, String, String, Vec<&'static str>, String)> = Vec::new(); // baris, id_batang, barcode, kolom, error

    for (n, mt) in mentah.iter().enumerate() {
        let i = n as u32 + 2;
        if mt.ekstra {
            return Err(galat_500());
        }
        // normalisasi kunci: tanggal tetap mentah, selainnya jadi teks
        let mut baris: HashMap<String, Sel> = HashMap::new();
        for (k, v) in &mt.pasangan {
            let nk = norm_key(k);
            if nk == "tanggal_pengukuran" {
                baris.insert(nk, v.clone());
            } else {
                let t = if matches!(v, Sel::Kosong) { String::new() } else { v.py_str().trim().to_string() };
                baris.insert(nk, Sel::Teks(t));
            }
        }
        let get = |k: &str| -> String {
            match baris.get(k) {
                Some(Sel::Teks(t)) => t.clone(),
                Some(Sel::Kosong) | None => String::new(),
                Some(x) => x.py_str(),
            }
        };
        let tgl_mentah = baris.get("tanggal_pengukuran").cloned().unwrap_or(Sel::Kosong);

        // baris yang benar-benar kosong dilewati
        let ada_isi = WAJIB.iter().any(|k| if *k == "tanggal_pengukuran" { tgl_mentah.benar() } else { !get(k).is_empty() });
        if !ada_isi {
            continue;
        }

        let mut errs: Vec<String> = Vec::new();
        for k in WAJIB {
            let kosong = if k == "tanggal_pengukuran" {
                matches!(tgl_mentah, Sel::Kosong) || tgl_mentah.py_str().trim().is_empty()
            } else {
                get(k).trim().is_empty()
            };
            if kosong {
                errs.push(format!("'{}' kosong", label(k)));
            }
        }

        let parse_num = |k: &str, nama: &str| -> (Option<f64>, Option<String>) {
            let v = get(k);
            if v.is_empty() {
                return (None, Some(format!("'{nama}' kosong")));
            }
            match float_koma(&v) {
                Some(x) if x <= 0.0 => (None, Some(format!("'{nama}' harus > 0"))),
                Some(x) => (Some(bulat4(x)), None),
                None => (None, Some(format!("'{nama}' bukan angka (isi: {})", repr_str(&v)))),
            }
        };
        let (panjang, e1) = parse_num("panjang", "Panjang");
        let (d_pangkal, e2) = parse_num("diameter_pangkal", "Diameter Pangkal");
        let (d_ujung, e3) = parse_num("diameter_ujung", "Diameter Ujung");
        let (d_rata, e4) = parse_num("diameter_rata", "Diameter Rata-Rata");
        for e in [e1, e2, e3, e4].into_iter().flatten() {
            if !errs.contains(&e) {
                errs.push(e);
            }
        }
        if let (Some(p), Some(u)) = (d_pangkal, d_ujung) {
            if p < u {
                errs.push(format!("Diameter pangkal ({} cm) lebih kecil dari diameter ujung ({} cm) - tidak valid", repr_float(p), repr_float(u)));
            }
        }

        // tanggal
        let tgl = crate::pengukuran::parse_tgl_sel(&tgl_mentah);
        if tgl_mentah.benar() && tgl.is_none() {
            errs.push(format!("Tanggal format salah ({}), gunakan YYYY-MM-DD", repr_sel(&tgl_mentah)));
        }

        // cocokkan dengan pohon di LHC
        let bc_raw = get("id_barcode").trim().to_string();
        let bc_base = {
            let b = crate::unggah::buang_akhiran_angka(&bc_raw);
            if bc_raw.is_empty() { String::new() } else { b }
        };
        let beda: Vec<(&'static str, String)> = if bc_raw.is_empty() {
            vec![("ID Barcode", "ID Barcode kosong".to_string())]
        } else if let Some(l) = lhc.get(&bc_base.to_uppercase()) {
            cocokkan_lhc(&Isian { blok: &get("blok_rkt"), petak: &get("petak"), jenis: &get("jenis"), no_pohon: &get("no_pohon") }, l)
        } else {
            vec![("ID Barcode", format!("ID Barcode '{bc_raw}' tidak terdaftar di LHC"))]
        };
        if !beda.is_empty() {
            for (_, pesan) in &beda {
                if !errs.contains(pesan) {
                    errs.push(pesan.clone());
                }
            }
            let id_batang = get("id_batang");
            bc_err.push((
                i,
                if id_batang.is_empty() { "?".to_string() } else { id_batang },
                if bc_raw.is_empty() { "(kosong)".to_string() } else { bc_raw.clone() },
                beda.iter().map(|(k, _)| *k).collect(),
                beda.iter().map(|(_, p)| p.as_str()).collect::<Vec<_>>().join("; "),
            ));
        }

        if !errs.is_empty() {
            let id_batang = get("id_batang");
            baris_err.push(json!({ "baris": i, "id_batang": if id_batang.is_empty() { "?".to_string() } else { id_batang }, "error": errs }));
            continue;
        }

        // volume otomatis bila kosong atau tidak terbaca
        let (panjang, d_pangkal, d_ujung, d_rata) = (panjang.unwrap_or(0.0), d_pangkal.unwrap_or(0.0), d_ujung.unwrap_or(0.0), d_rata.unwrap_or(0.0));
        let vol_raw = get("volume");
        let volume = if vol_raw.is_empty() {
            hitung_vol(panjang, d_rata)
        } else {
            float_koma(&vol_raw).map(bulat2).unwrap_or_else(|| hitung_vol(panjang, d_rata))
        };
        let opsi_gr = |k: &str| -> Option<f64> {
            let v = get(k);
            if v.is_empty() {
                return None;
            }
            float_koma(&v).filter(|x| *x >= 0.0).map(bulat4)
        };
        let gr = opsi_gr("gr");
        let pct_gr = opsi_gr("pct_gr");
        let vol_gr = opsi_gr("vol_gr").or_else(|| match pct_gr {
            Some(p) if volume != 0.0 => Some(bulat2(volume * p / 100.0)),
            _ => None,
        });

        let jenis = get("jenis");
        let id_batang = get("id_batang");
        let kontraktor = {
            let k = get("kontraktor");
            if k.is_empty() { detect_kontraktor(&id_batang).to_string() } else { k }
        };
        let atau_none = |t: String| if t.is_empty() { None } else { Some(t) };
        baris_ok.push(BarisOk {
            id_kayu: id_batang,
            id_barcode: atau_none(get("id_barcode")),
            tanggal: tgl.unwrap_or_default(),
            kode_blok: get("blok_rkt"),
            petak: get("petak"),
            petak_lapangan: atau_none(get("petak_lapangan").trim().to_string()),
            kelompok_jenis: detect_kelompok(&jenis, &peta_jenis),
            jenis,
            no_pohon: get("no_pohon"),
            panjang,
            d_pangkal,
            d_ujung,
            d_rata,
            volume,
            kelompok_diameter: kel_diameter(d_rata),
            keterangan: atau_none(get("keterangan")),
            kontraktor,
            kode_tpn: atau_none(get("kode_tpn").trim().to_string()),
            gr,
            pct_gr,
            vol_gr,
        });
    }

    // TPn harus terdaftar di master (kode ataupun nama)
    let tpn_dipakai: BTreeSet<String> = baris_ok.iter().filter_map(|r| r.kode_tpn.as_ref()).map(|t| t.trim().to_string()).collect();
    if !tpn_dipakai.is_empty() {
        let master = db::semua(&s.pool, sqlx::query("SELECT kode_tpn, nama_tpn FROM m_tpn")).await?;
        let mut peta: HashMap<String, String> = HashMap::new();
        for m in &master {
            let kode = m.get("kode_tpn").and_then(Value::as_str).unwrap_or("").to_string();
            peta.insert(kode.trim().to_lowercase(), kode.clone());
            if let Some(nama) = m.get("nama_tpn").and_then(Value::as_str).filter(|n| !n.is_empty()) {
                peta.insert(nama.trim().to_lowercase(), kode.clone());
            }
        }
        let asing: Vec<&String> = tpn_dipakai.iter().filter(|t| !peta.contains_key(&t.to_lowercase())).collect();
        if !asing.is_empty() {
            let contoh: Vec<&str> = asing.iter().take(10).map(|t| t.as_str()).collect();
            let sisa = if asing.len() > 10 { format!(" (+{} lainnya)", asing.len() - 10) } else { String::new() };
            return jawab(
                StatusCode::UNPROCESSABLE_ENTITY,
                json!({
                    "error": format!("TPn tidak terdaftar di master: {}{}", contoh.join(", "), sisa),
                    "tip": "Tambahkan TPn lewat Master > TPn, atau kosongkan kolom TPn.",
                }),
            );
        }
        for r in baris_ok.iter_mut() {
            if let Some(t) = &r.kode_tpn {
                r.kode_tpn = peta.get(&t.trim().to_lowercase()).cloned();
            }
        }
    }

    // barcode/isian tidak cocok dengan LHC = batalkan SELURUH unggahan
    if !bc_err.is_empty() {
        let tak_dikenal: BTreeSet<&String> = bc_err.iter().filter(|b| b.4.contains("tidak terdaftar") || b.2 == "(kosong)").map(|b| &b.2).collect();
        let contoh: Vec<String> = bc_err.iter().take(3).map(|b| format!("baris {}: {}", b.0, b.4)).collect();
        let mut per_kolom: Map<String, Value> = Map::new();
        for b in &bc_err {
            for k in &b.3 {
                let n = per_kolom.get(*k).and_then(Value::as_i64).unwrap_or(0) + 1;
                per_kolom.insert(k.to_string(), json!(n));
            }
        }
        // batas = baris yang ditampilkan `pratinjau_berkas` di layar persetujuan; total tetap dilaporkan
        let detail: Vec<Value> = bc_err
            .iter()
            .take(BATAS_GALAT)
            .map(|b| json!({ "baris": b.0, "id_batang": b.1, "id_barcode": b.2, "kolom": b.3, "error": [b.4] }))
            .collect();
        return jawab(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({
                "error": format!(
                    "Upload dibatalkan: {} baris tidak cocok dengan data LHC. {}{}. Tidak ada data yang disimpan.",
                    bc_err.len(),
                    contoh.join("; "),
                    if bc_err.len() > 3 { " …" } else { "" }
                ),
                "tip": "Setiap baris harus merujuk pohon yang sama di LHC: ID Barcode terdaftar, serta Blok, Petak, Jenis, dan Nomor Pohon sama. Anak petak (mis. 'B05A' untuk LHC 'B05') boleh asal induknya sama; akhiran angka dianggap petak lain.",
                "total_error": bc_err.len(),
                "ringkas_kolom": per_kolom,
                "detail_error": detail,
                "barcode_tidak_dikenal": tak_dikenal.iter().take(50).collect::<Vec<_>>(),
            }),
        );
    }

    if baris_ok.is_empty() {
        return jawab(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({
                "error": "Tidak ada data valid yang bisa diimport",
                "total_error": baris_err.len(),
                "detail_error": baris_err.iter().take(BATAS_GALAT).collect::<Vec<_>>(),
            }),
        );
    }

    if uji {
        let ids: Vec<String> = baris_ok.iter().map(|r| r.id_kayu.clone()).collect();
        let ada: Vec<String> = db::semua(&s.pool, sqlx::query("SELECT id_kayu FROM t_lhc_pengukuran WHERE id_kayu = ANY($1)").bind(&ids))
            .await?
            .iter()
            .filter_map(|r| r.get("id_kayu").and_then(Value::as_str).map(String::from))
            .collect();
        return jawab(
            StatusCode::OK,
            json!({ "ok": baris_err.is_empty() && ada.is_empty(), "uji": true, "valid": baris_ok.len(), "gagal": baris_err.len(),
                    "detail_error": baris_err.iter().take(BATAS_GALAT).collect::<Vec<_>>(), "id_sudah_ada": ada }),
        );
    }

    // Sisipan berkelompok: satu perjalanan per ≤1000 baris (DB jauh: per baris = menit → frontend timeout
    // padahal data tetap masuk). ON CONFLICT tanpa target ikut melewati id_barcode ganda; yang dilewati
    // dihitung duplikat lewat rows_affected. Kelompok yang galat diulang per baris supaya galatnya terperinci.
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let (mut berhasil, mut duplikat) = (0i64, 0i64);
    for kelompok in baris_ok.chunks(1000) {
        let mut p = Param::default();
        let nilai: Vec<String> = kelompok.iter().map(|r| nilai_baris(&mut p, r)).collect();
        let sql_k = format!("{SQL_SISIP}{} ON CONFLICT DO NOTHING", nilai.join(","));
        if let Ok(h) = p.kueri(&sql_k).execute(&mut *c).await {
            let masuk = h.rows_affected() as i64;
            berhasil += masuk;
            duplikat += kelompok.len() as i64 - masuk;
            continue;
        }
        for r in kelompok {
            let mut p = Param::default();
            let sql_i = format!("{SQL_SISIP}{} ON CONFLICT DO NOTHING", nilai_baris(&mut p, r));
            match p.kueri(&sql_i).execute(&mut *c).await {
                Ok(h) if h.rows_affected() == 0 => duplikat += 1,
                Ok(_) => berhasil += 1,
                Err(e) => {
                    let teks = teks_galat_psycopg(&e);
                    let kecil = teks.to_lowercase();
                    if kecil.contains("unique") || kecil.contains("duplicate") {
                        duplikat += 1;
                    } else {
                        // pesan mentah PostgreSQL (DETAIL/HINT) hanya ke log
                        baris_err.push(json!({ "baris": "-", "id_batang": r.id_kayu, "error": [crate::galat::ramah_sqlx(&e)] }));
                    }
                }
            }
        }
    }

    let gagal = baris_err.len();
    let mut pesan = format!("{berhasil} data berhasil diimport");
    if duplikat > 0 {
        pesan.push_str(&format!(", {duplikat} duplikat dilewati"));
    }
    if gagal > 0 {
        pesan.push_str(&format!(", {gagal} baris gagal"));
    }
    jawab(
        StatusCode::OK,
        json!({
            "ok": true,
            "berhasil": berhasil,
            "duplikat": duplikat,
            "gagal": gagal,
            "total_baris": baris_ok.len() + gagal,
            "detail_error": baris_err.iter().take(20).collect::<Vec<_>>(),
            "pesan": pesan,
        }),
    )
}

const SQL_SISIP: &str = "INSERT INTO t_lhc_pengukuran
   (id_kayu, id_barcode, tanggal_pengukuran, kode_blok, petak, petak_lapangan, jenis, kelompok_jenis, no_pohon,
    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, kelompok_diameter, keterangan,
    kontraktor, gr, pct_gr, vol_gr, kode_tpn) VALUES ";

/// Satu `( … )` VALUES untuk sebuah baris (parameter diikat ke `p`; 21 per baris, 1000 baris < batas 65535).
fn nilai_baris(p: &mut Param, r: &BarisOk) -> String {
    let angka = |p: &mut Param, v: f64| format!("{}::numeric", p.ikat(Some(repr_float(v))));
    let opsi = |p: &mut Param, v: Option<f64>| format!("{}::numeric", p.ikat(v.map(repr_float)));
    format!(
        "({}, {}, {}::date, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {})",
        p.ikat(Some(r.id_kayu.clone())),
        p.ikat(r.id_barcode.clone()),
        p.ikat(Some(r.tanggal.clone())),
        p.ikat(Some(r.kode_blok.clone())),
        p.ikat(Some(r.petak.clone())),
        p.ikat(r.petak_lapangan.clone()),
        p.ikat(Some(r.jenis.clone())),
        p.ikat(Some(r.kelompok_jenis.clone())),
        p.ikat(Some(r.no_pohon.clone())),
        angka(p, r.panjang),
        angka(p, r.d_pangkal),
        angka(p, r.d_ujung),
        angka(p, r.d_rata),
        angka(p, r.volume),
        p.ikat(Some(r.kelompok_diameter.to_string())),
        p.ikat(r.keterangan.clone()),
        p.ikat(Some(r.kontraktor.clone())),
        opsi(p, r.gr),
        opsi(p, r.pct_gr),
        opsi(p, r.vol_gr),
        p.ikat(r.kode_tpn.clone()),
    )
}

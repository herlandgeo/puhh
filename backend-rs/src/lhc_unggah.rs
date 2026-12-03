//! `GET /api/lhc/template` dan `POST /api/lhc/upload` — padanan `routes/lhc.py`
//! (`download_template`, `upload_lhc`): templat Excel dan impor LHC dari xlsx/csv.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, bulat, cd_lampiran, galat, jawab, Hasil};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{float_py, galat_500, repr_float};
use crate::unggah::{buka_aktif, parse_tgl as parse_tgl_pola, Sel};
use crate::unggah_pengukuran::repr_str;
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use rust_xlsxwriter::{ExcelDateTime, FormatAlign, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhc/template", get(templat))
        .route("/api/lhc/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
}

// ── definisi kolom ──────────────────────────────────────────

/// (kunci, label, contoh 1, contoh 2, opsional)
const COLUMNS: [(&str, &str, &str, &str, bool); 14] = [
    ("no_dokumen", "No. Dokumen LHC", "LHC-2025-001", "LHC-2025-001", true),
    ("tanggal_lhc", "Tanggal LHC", "2025-01-10", "2025-01-10", true),
    ("tahun_rkt", "Tahun", "2025", "2025", true),
    ("kode_blok", "Blok", "THPB-KUKAR-RKT 2026", "THPB-KUKAR-RKT 2026", false),
    ("id_petak", "ID Petak", "001", "002", false),
    ("id_barcode", "ID Barcode", "BC-LHC-001", "BC-LHC-002", true),
    ("no_pohon", "Nomor Pohon", "101", "201", false),
    ("jenis", "Jenis", "Meranti Merah", "Bangkirai", false),
    ("diameter_cm", "Diameter Cm", "48.5", "62.0", false),
    ("tinggi_m", "Tinggi M", "22.0", "28.5", false),
    ("volume_m3", "Volume M3", "", "", true),
    ("faktor_eksploitasi", "Faktor Exploitasi", "0.700", "0.700", true),
    ("koordinat_x", "Koordinat X", "117.123456", "117.234567", true),
    ("koordinat_y", "Koordinat Y", "0.123456", "0.234567", true),
];

fn kunci_dikenal(k: &str) -> bool {
    COLUMNS.iter().any(|c| c.0 == k)
}

fn wajib() -> impl Iterator<Item = &'static str> {
    COLUMNS.iter().filter(|c| !c.4).map(|c| c.0)
}

fn label(k: &str) -> &'static str {
    COLUMNS.iter().find(|c| c.0 == k).map_or("", |c| c.1)
}

fn alias(k: &str) -> Option<&'static str> {
    Some(match k {
        "no dokumen lhc" | "no. dokumen lhc" | "no dokumen" | "nomor dokumen" | "no_dokumen_lhc" => "no_dokumen",
        "tanggal lhc" | "tanggal" | "tgl" | "tgl lhc" => "tanggal_lhc",
        "tahun rkt" | "tahun" | "year" => "tahun_rkt",
        "blok rkt" | "blok" | "kode blok" | "kode_blok" => "kode_blok",
        "id petak" | "id_petak" | "petak" | "no petak" => "id_petak",
        "id barcode" | "id_barcode" | "barcode" | "kode barcode" => "id_barcode",
        "nomor pohon" | "no pohon" | "no. pohon" | "no_pohon" => "no_pohon",
        "jenis kayu" | "jenis" | "species" => "jenis",
        "diameter cm" | "diameter (cm)" | "diameter" | "d (cm)" | "dbh" => "diameter_cm",
        "tinggi m" | "tinggi (m)" | "tinggi" | "t (m)" | "height" => "tinggi_m",
        "volume m3" | "volume (m³)" | "volume m³" | "volume" | "vol" | "volume_m3" => "volume_m3",
        "faktor exploitasi" | "faktor eksploitasi" | "faktor_eksploitasi" | "fe" | "e" => "faktor_eksploitasi",
        "koordinat x" | "koordinat_x" | "x" | "long" | "longitude" | "easting" | "bujur" => "koordinat_x",
        "koordinat y" | "koordinat_y" | "y" | "lat" | "latitude" | "northing" | "lintang" => "koordinat_y",
        _ => return None,
    })
}

/// `norm_key(raw)`.
fn norm_key(raw: &str) -> String {
    let rendah = raw.trim().to_lowercase();
    if let Some(a) = alias(&rendah) {
        return a.to_string();
    }
    let bersih = rendah
        .replace(['(', ')'], "")
        .replace('³', "3")
        .replace('/', "_")
        .replace(' ', "_")
        .replace('-', "_")
        .replace('.', "");
    let bersih = bersih.trim_matches('_').to_string();
    alias(&bersih).map(String::from).unwrap_or(bersih)
}

// ── templat ─────────────────────────────────────────────────

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel LHC: {e}");
    galat_500()
}

async fn templat(_u: AuthUser) -> Hasil {
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Data LHC").map_err(e)?;
    margin_bawaan(ws);
    const TEAL: u32 = 0x0D7A6E;
    const GARIS: u32 = 0xCBD5E1;
    let n = COLUMNS.len() as u16;
    let tgl_kol = COLUMNS.iter().position(|c| c.0 == "tanggal_lhc").unwrap() as u16;
    let vol_kol = COLUMNS.iter().position(|c| c.0 == "volume_m3").unwrap() as u16;

    gabung(
        ws, 0, 0, 0, n - 1,
        V::T("TEMPLATE DATA LHC (Laporan Hasil Cruising) - PT. ITCI Kartika Utama"),
        &F::new("DIN Light", 12.0).tebal().warna(TEAL).rata(FormatAlign::Center).bungkus(),
    )
    .map_err(e)?;
    ws.set_row_height(0, 28).map_err(e)?;
    gabung(
        ws, 1, 0, 1, n - 1,
        V::T("Isi data mulai baris 5 · Kolom HIJAU wajib diisi · Kolom KUNING opsional · Volume dihitung otomatis jika kosong"),
        &F::new("DIN Light", 9.0).miring().warna(0x6B7280).rata(FormatAlign::Center).bungkus(),
    )
    .map_err(e)?;
    ws.set_row_height(1, 16).map_err(e)?;
    ws.set_row_height(2, 5).map_err(e)?;

    ws.set_row_height(3, 38).map_err(e)?;
    let hdr = F::new("DIN Light", 11.0).tebal().warna(0xFFFFFF).latar(TEAL).rata(FormatAlign::Center).bungkus().garis_warna(GARIS).bawah_sedang(TEAL);
    for (ci, c) in COLUMNS.iter().enumerate() {
        tulis(ws, 3, ci as u16, V::T(c.1), &hdr).map_err(e)?;
    }

    // contoh baris 5-6
    let cth = F::new("DIN Light", 10.0).warna(0x374151).latar(0xF8FFFE).rata(FormatAlign::Left).garis_warna(GARIS);
    for (ri, ex) in [(4u32, 2usize), (5, 3)] {
        ws.set_row_height(ri, 18).map_err(e)?;
        for (ci, c) in COLUMNS.iter().enumerate() {
            let val = if ex == 2 { c.2 } else { c.3 };
            let ci = ci as u16;
            let g = if ci == tgl_kol {
                cth.clone().angka("DD/MM/YYYY")
            } else if ci == vol_kol {
                cth.clone().angka("0.00")
            } else {
                cth.clone()
            };
            if ci == tgl_kol && !val.is_empty() {
                let tgl = crate::industri::tgl_iso(val).unwrap();
                use chrono::Datelike;
                let dt = ExcelDateTime::from_ymd(tgl.year() as u16, tgl.month() as u8, tgl.day() as u8).map_err(e)?;
                ws.write_datetime_with_format(ri, ci, &dt, &g.format()).map_err(e)?;
            } else if val.is_empty() {
                tulis(ws, ri, ci, V::K, &g).map_err(e)?;
            } else {
                tulis(ws, ri, ci, V::T(val), &g).map_err(e)?;
            }
        }
    }

    // area isian 50 baris
    for ri in 6..56u32 {
        ws.set_row_height(ri, 18).map_err(e)?;
        for (ci, c) in COLUMNS.iter().enumerate() {
            let mut g = F::new("DIN Light", 10.0).latar(if c.4 { 0xFFF8E7 } else { 0xE8F8F6 }).rata(FormatAlign::Left).garis_warna(GARIS);
            if ci as u16 == tgl_kol {
                g = g.angka("DD/MM/YYYY");
            }
            if ci as u16 == vol_kol {
                g = g.angka("0.00");
            }
            tulis(ws, ri, ci as u16, V::K, &g).map_err(e)?;
        }
    }
    for (i, w) in [18.0, 15.0, 8.0, 26.0, 10.0, 15.0, 13.0, 22.0, 13.0, 11.0, 12.0, 16.0, 14.0, 14.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(4, 0).map_err(e)?;

    let ws2 = wb.add_worksheet();
    ws2.set_name("Petunjuk").map_err(e)?;
    margin_bawaan(ws2);
    ws2.set_column_width(0, 78).map_err(e)?;
    let petunjuk: [(&str, bool, &str); 24] = [
        ("PETUNJUK PENGISIAN DATA LHC", true, "0D7A6E"),
        ("LHC = Laporan Hasil Cruising, inventarisasi pohon berdiri di hutan (sebelum penebangan)", false, "374151"),
        ("", false, ""),
        ("Urutan Kolom:", true, "0D7A6E"),
        ("1.  No. Dokumen LHC   - Nomor dokumen resmi LHC [OPSIONAL]", false, ""),
        ("2.  Tanggal LHC       - Klik sel untuk date picker [OPSIONAL]", false, ""),
        ("3.  Tahun             - Tahun RKT, contoh: 2025 [OPSIONAL]", false, ""),
        ("4.  Blok              - Kode blok RKT [WAJIB]", false, ""),
        ("5.  ID Petak          - Nomor/kode petak [WAJIB]", false, ""),
        ("6.  ID Barcode        - Nomor barcode pohon [OPSIONAL]", false, ""),
        ("7.  Nomor Pohon       - Nomor urut pohon di lapangan [WAJIB]", false, ""),
        ("8.  Jenis             - Nama jenis kayu [WAJIB]", false, ""),
        ("9.  Diameter Cm       - Diameter batang (DBH) dalam cm [WAJIB]", false, ""),
        ("10. Tinggi M          - Tinggi pohon dalam meter [WAJIB]", false, ""),
        ("11. Volume M3         - Kosongkan, dihitung otomatis: V = ¼πD²T × FE [OPSIONAL]", false, ""),
        ("12. Faktor Exploitasi - Default 0.700, ubah jika berbeda [OPSIONAL]", false, ""),
        ("13. Koordinat X       - Longitude/Easting pohon (decimal degrees) [OPSIONAL]", false, ""),
        ("14. Koordinat Y       - Latitude/Northing pohon (decimal degrees) [OPSIONAL]", false, ""),
        ("", false, ""),
        ("Auto-generate setelah upload:", true, "1D4ED8"),
        ("• Kelompok Jenis      - Meranti / RC (deteksi otomatis dari nama jenis)", false, ""),
        ("• Kelompok Diameter   - 10-19 cm / 20-29 cm / 30-39 cm / 40-49 cm / 50-59 cm / 60 cm Up", false, ""),
        ("• Sortimen            - KB / KBK / KBS (dari diameter)", false, ""),
        ("• Volume              - V = ¼ × π × D² × T × Faktor Eksploitasi", false, ""),
    ];
    for (ri, (teks, tebal, warna)) in petunjuk.iter().enumerate() {
        let w = u32::from_str_radix(if warna.is_empty() { "374151" } else { warna }, 16).unwrap();
        let mut g = F::new("DIN Light", 10.0).warna(w);
        if *tebal {
            g = g.tebal();
        }
        tulis(ws2, ri as u32, 0, V::T(teks), &g).map_err(e)?;
        ws2.set_row_height(ri as u32, 16).map_err(e)?;
    }
    let bytes = simpan(wb).map_err(e)?;
    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran("PUHH_Template_LHC.xlsx")),
        ],
        bytes,
    )
        .into_response())
}

// ── pembacaan berkas ────────────────────────────────────────

struct Mentah {
    pasangan: Vec<(String, Sel)>,
    ekstra: bool,
}

fn buat_dict(judul: &[String], nilai: Vec<Sel>) -> Vec<(String, Sel)> {
    let mut d: Vec<(String, Sel)> = Vec::new();
    for (h, v) in judul.iter().zip(nilai) {
        match d.iter_mut().find(|(k, _)| k == h) {
            Some((_, lama)) => *lama = v,
            None => d.push((h.clone(), v)),
        }
    }
    d
}

enum Baca {
    Salah(Value, StatusCode),
    Ok { judul: Vec<String>, baris: Vec<Mentah> },
}

fn salah_400(pesan: &str) -> Baca {
    Baca::Salah(json!({ "error": pesan }), StatusCode::BAD_REQUEST)
}

fn kosong_baris(v: &[Sel]) -> bool {
    v.iter().all(|s| matches!(s, Sel::Kosong) || s.py_str().trim().is_empty())
}

fn baca_excel(bytes: &[u8]) -> Baca {
    let lembar = match buka_aktif(bytes) {
        Ok(l) => l,
        Err(e) => return salah_400(&format!("Gagal membaca Excel: {e}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let nilai_baris = |r: u32| -> Vec<Sel> { (1..=lebar).map(|c| lembar.sel(r, c)).collect() };
    let teks_sel = |s: &Sel| s.teks_strip();
    let mut judul: Vec<String> = Vec::new();
    let mut baris_header = 0u32;
    for r in 1..=tinggi {
        let v: Vec<String> = nilai_baris(r).iter().map(teks_sel).collect();
        if v.iter().any(|t| !t.is_empty() && kunci_dikenal(&norm_key(t))) {
            judul = v;
            baris_header = r;
            break;
        }
    }
    if judul.is_empty() {
        return salah_400("Header tidak ditemukan. Gunakan template yang disediakan.");
    }
    let mut baris = Vec::new();
    for r in (baris_header + 1)..=tinggi {
        let v = nilai_baris(r);
        if kosong_baris(&v) {
            continue;
        }
        baris.push(Mentah { pasangan: buat_dict(&judul, v), ekstra: false });
    }
    Baca::Ok { judul, baris }
}

fn baca_csv(bytes: &[u8]) -> Baca {
    let isi: String = match String::from_utf8(bytes.to_vec()) {
        Ok(s) => s.strip_prefix('\u{feff}').map(String::from).unwrap_or(s),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    };
    let baris_pertama = isi.split('\n').next().unwrap_or("");
    let pemisah = if baris_pertama.matches(';').count() > baris_pertama.matches(',').count() { b';' } else { b',' };
    if isi.starts_with('\n') || isi.starts_with('\r') || isi.is_empty() {
        return Baca::Salah(json!({ "error": "Berkas kosong" }), StatusCode::BAD_REQUEST);
    }
    let mut pembaca = csv::ReaderBuilder::new().delimiter(pemisah).has_headers(false).flexible(true).from_reader(isi.as_bytes());
    let mut rekaman = pembaca.records();
    let judul: Vec<String> = match rekaman.next() {
        Some(Ok(r)) => r.iter().map(String::from).collect(),
        _ => return Baca::Salah(json!({ "error": "Berkas kosong" }), StatusCode::BAD_REQUEST),
    };
    let mut baris = Vec::new();
    for r in rekaman.flatten() {
        let ekstra = r.len() > judul.len();
        let nilai: Vec<Sel> = (0..judul.len()).map(|i| r.get(i).map_or(Sel::Kosong, |t| Sel::Teks(t.to_string()))).collect();
        baris.push(Mentah { pasangan: buat_dict(&judul, nilai), ekstra });
    }
    Baca::Ok { judul, baris }
}

// ── konversi gaya Python ────────────────────────────────────

/// `parse_tgl(s)` LHC → "YYYY-MM-DD" atau None.
fn parse_tgl(v: &Sel) -> Option<String> {
    use chrono::{Duration, NaiveDate};
    let serial = |hari: i64| -> Option<String> {
        let dasar = NaiveDate::from_ymd_opt(1899, 12, 30)?;
        dasar.checked_add_signed(Duration::try_days(hari)?).map(|d| d.format("%Y-%m-%d").to_string())
    };
    match v {
        Sel::Kosong => None,
        Sel::Teks(s) if s.is_empty() => None,
        Sel::Tgl(t) => Some(t.format("%Y-%m-%d").to_string()),
        Sel::Int(i) => serial(*i),
        Sel::Float(f) if f.is_finite() => serial(f.trunc() as i64),
        Sel::Float(_) => None,
        Sel::Bool(b) => serial(*b as i64),
        Sel::Teks(s) => {
            let t = s.trim();
            if t.is_empty() || matches!(t.to_lowercase().as_str(), "none" | "nat" | "-" | "nan") {
                return None;
            }
            for (pemisah, urutan) in [('-', "ymd"), ('/', "dmy"), ('-', "dmy"), ('/', "ymd"), ('.', "dmy")] {
                if let Some(d) = parse_tgl_pola(t, pemisah, urutan) {
                    return Some(d.format("%Y-%m-%d").to_string());
                }
            }
            None
        }
    }
}

fn bulat_n(x: f64, n: usize) -> f64 {
    bulat(x, n)
}

/// `get_jenis_map` + `detect_kelompok`.
fn detect_kelompok(j: &str, peta: &[(String, String)]) -> String {
    if j.is_empty() {
        return "RC".into();
    }
    let key = j.trim().to_lowercase();
    if let Some((_, kel)) = peta.iter().find(|(n, _)| *n == key) {
        return kel.clone();
    }
    for (nama, kel) in peta {
        if key.contains(nama.as_str()) || nama.contains(&key) {
            return kel.clone();
        }
    }
    for kw in ["meranti", "bangkirai", "kapur", "keruing", "kulim", "kenuar", "jelutung", "merawan", "mersawa", "nyatoh", "palapi", "resak"] {
        if key.contains(kw) {
            return "Meranti".into();
        }
    }
    "RC".into()
}

fn kel_diameter(d: f64) -> &'static str {
    if d < 20.0 { "10-19 cm" } else if d < 30.0 { "20-29 cm" } else if d < 40.0 { "30-39 cm" }
    else if d < 50.0 { "40-49 cm" } else if d < 60.0 { "50-59 cm" } else { "60 cm Up" }
}

fn detect_sortimen(d: f64) -> &'static str {
    if d < 10.0 { "Kayu Bakar" } else if d < 20.0 { "KBK" } else if d < 30.0 { "KBS" } else { "KB" }
}

/// `hitung_vol`: V = ¼πD²T·FE, dibulatkan 2 desimal.
fn hitung_vol(d: f64, t: f64, fe: f64) -> f64 {
    let r = (d / 100.0) / 2.0;
    bulat_n(std::f64::consts::PI * r * r * t * fe, 2)
}

struct BarisOk {
    no_dokumen: Option<String>,
    tanggal: Option<String>,
    tahun: Option<String>,
    blok: String,
    petak: Option<String>,
    barcode: Option<String>,
    no_pohon: String,
    jenis: String,
    kelompok: String,
    d_cm: f64,
    t_m: f64,
    volume: f64,
    fe: f64,
    kel_diam: &'static str,
    sortimen: &'static str,
    x: Option<f64>,
    y: Option<f64>,
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let nama = f.file_name().map(String::from).unwrap_or_default();
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if !nama.is_empty() {
                hasil = Some((nama, data.to_vec()));
            }
        }
    }
    Ok(hasil)
}

async fn unggah(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let Some((nama, bytes)) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    let nama = nama.to_lowercase();
    let bacaan = if nama.ends_with(".xlsx") || nama.ends_with(".xls") {
        baca_excel(&bytes)
    } else if nama.ends_with(".csv") {
        baca_csv(&bytes)
    } else {
        return galat(StatusCode::BAD_REQUEST, "Format tidak didukung. Gunakan .xlsx atau .csv");
    };
    let (judul, mentah) = match bacaan {
        Baca::Salah(v, st) => return jawab(st, v),
        Baca::Ok { judul, baris } => (judul, baris),
    };
    if mentah.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak mengandung data");
    }

    let hmap: HashMap<&str, String> = judul.iter().map(|h| (h.as_str(), norm_key(h))).collect();
    let dipetakan: std::collections::HashSet<&String> = hmap.values().collect();
    let kurang: Vec<&str> = wajib().filter(|k| !dipetakan.contains(&k.to_string())).map(label).collect();
    if !kurang.is_empty() {
        return jawab(
            StatusCode::BAD_REQUEST,
            json!({ "error": format!("Kolom wajib tidak ditemukan: {}", kurang.join(", ")), "tip": "Gunakan template yang didownload dari sistem" }),
        );
    }

    // peta jenis → kelompok (tanpa urutan khusus, seperti Flask), dibaca ulang tiap unggahan
    let peta: Vec<(String, String)> = baris(
        &s,
        &Param::default(),
        "SELECT LOWER(nama_jenis) AS nama, kelompok FROM m_jenis_kayu WHERE status='Aktif'",
    )
    .await?
    .iter()
    .map(|r| (r.get("nama").and_then(Value::as_str).unwrap_or("").to_string(), r.get("kelompok").and_then(Value::as_str).unwrap_or("").to_string()))
    .collect();

    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    let mut rows_ok: Vec<BarisOk> = Vec::new();
    let mut rows_err: Vec<Value> = Vec::new();

    for (i, raw) in mentah.iter().enumerate() {
        let i = i + 2;
        if raw.ekstra {
            return Err(galat_500());
        }
        let mut row: HashMap<String, Sel> = HashMap::new();
        for (orig_k, v) in &raw.pasangan {
            let nk = hmap.get(orig_k.as_str()).cloned().unwrap_or_else(|| norm_key(orig_k));
            let nilai = if nk == "tanggal_lhc" {
                v.clone()
            } else {
                Sel::Teks(if matches!(v, Sel::Kosong) { String::new() } else { v.py_str().trim().to_string() })
            };
            row.insert(nk, nilai);
        }
        let teks = |k: &str| -> String {
            match row.get(k) {
                None | Some(Sel::Kosong) => String::new(),
                Some(Sel::Teks(t)) => t.clone(),
                Some(x) => x.py_str(),
            }
        };
        if !wajib().any(|k| !teks(k).trim().is_empty()) {
            continue;
        }
        let barcode_val = teks("id_barcode").trim().to_string();
        if barcode_val == "BC-LHC-001" || barcode_val == "BC-LHC-002" {
            continue;
        }

        let mut errs: Vec<String> = Vec::new();
        for k in wajib() {
            if teks(k).trim().is_empty() {
                errs.push(format!("'{}' kosong", label(k)));
            }
        }
        let parse_num = |k: &str, lbl: &str, perlu: bool| -> (Option<f64>, Option<String>) {
            let v = teks(k).trim().replace(',', ".");
            if v.is_empty() {
                return if perlu { (None, Some(format!("'{lbl}' kosong"))) } else { (None, None) };
            }
            match float_py(Some(&Value::String(v.clone()))) {
                Some(n) => {
                    if n <= 0.0 && perlu {
                        (None, Some(format!("'{lbl}' harus > 0")))
                    } else {
                        (Some(bulat_n(n, 4)), None)
                    }
                }
                None => (None, Some(format!("'{lbl}' bukan angka ({})", repr_str(&v)))),
            }
        };
        let (d_cm, e1) = parse_num("diameter_cm", "Diameter Cm", true);
        let (t_m, e2) = parse_num("tinggi_m", "Tinggi M", true);
        let (fe, _) = parse_num("faktor_eksploitasi", "Faktor Exploitasi", false);
        let fe = fe.unwrap_or(0.7);
        errs.extend([e1, e2].into_iter().flatten());

        let tgl_mentah = row.get("tanggal_lhc").cloned().unwrap_or(Sel::Kosong);
        let tgl = parse_tgl(&tgl_mentah);
        if tgl_mentah.benar() && tgl.is_none() {
            errs.push("Tanggal format salah".to_string());
        }
        if !errs.is_empty() {
            let no_pohon = { let t = teks("no_pohon"); if t.is_empty() { "?".to_string() } else { t } };
            rows_err.push(json!({ "baris": i, "no_pohon": no_pohon, "error": errs }));
            continue;
        }
        let (d_cm, t_m) = (d_cm.unwrap(), t_m.unwrap());

        let koordinat = |k: &str| -> Option<f64> {
            let v = teks(k).trim().replace(',', ".");
            if v.is_empty() {
                return None;
            }
            float_py(Some(&Value::String(v))).map(|n| bulat_n(n, 6))
        };
        let (cx, cy) = (koordinat("koordinat_x").filter(|n| *n != 0.0), koordinat("koordinat_y").filter(|n| *n != 0.0));

        let vol_raw = teks("volume_m3").trim().to_string();
        let volume = if vol_raw.is_empty() {
            hitung_vol(d_cm, t_m, fe)
        } else {
            match float_py(Some(&Value::String(vol_raw.replace(',', ".")))) {
                Some(n) => bulat_n(n, 2),
                None => hitung_vol(d_cm, t_m, fe),
            }
        };
        let jenis = teks("jenis");
        let opsi = |k: &str| -> Option<String> { let t = teks(k); if t.is_empty() { None } else { Some(t) } };
        rows_ok.push(BarisOk {
            no_dokumen: opsi("no_dokumen"),
            tanggal: tgl,
            tahun: opsi("tahun_rkt"),
            blok: teks("kode_blok"),
            petak: opsi("id_petak"),
            barcode: opsi("id_barcode"),
            no_pohon: teks("no_pohon"),
            kelompok: detect_kelompok(&jenis, &peta),
            jenis,
            d_cm,
            t_m,
            volume,
            fe,
            kel_diam: kel_diameter(d_cm),
            sortimen: detect_sortimen(d_cm),
            x: cx,
            y: cy,
        });
    }

    if rows_ok.is_empty() {
        return jawab(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({ "error": "Tidak ada data valid", "total_error": rows_err.len(), "detail_error": rows_err.iter().take(10).collect::<Vec<_>>() }),
        );
    }

    // duplikat id_barcode di dalam file
    let mut ada: HashMap<&str, usize> = HashMap::new();
    let mut dup_file: Vec<Value> = Vec::new();
    for (idx, r) in rows_ok.iter().enumerate() {
        if let Some(bc) = r.barcode.as_deref() {
            match ada.get(bc) {
                Some(awal) => dup_file.push(json!({
                    "baris": idx + 2, "no_pohon": r.no_pohon, "id_barcode": bc,
                    "error": [format!("ID Barcode '{bc}' duplikat dengan baris {}", awal + 2)],
                })),
                None => {
                    ada.insert(bc, idx);
                }
            }
        }
    }
    if !dup_file.is_empty() {
        return jawab(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({
                "error": format!("{} ID Barcode duplikat dalam berkas", dup_file.len()),
                "detail_error": dup_file.iter().take(20).collect::<Vec<_>>(),
                "berhasil": 0, "gagal": dup_file.len(), "total_baris": rows_ok.len(), "ok": false,
            }),
        );
    }

    // duplikat terhadap basis data
    let barcodes: Vec<&str> = rows_ok.iter().filter_map(|r| r.barcode.as_deref()).collect();
    if !barcodes.is_empty() {
        let mut p = Param::default();
        let ph: Vec<String> = barcodes.iter().map(|b| p.ikat_str(b)).collect();
        let ada_db: std::collections::HashSet<String> =
            baris(&s, &p, &format!("SELECT id_barcode FROM t_lhc WHERE id_barcode IN ({})", ph.join(",")))
                .await?
                .iter()
                .filter_map(|r| r.get("id_barcode").and_then(Value::as_str).map(String::from))
                .collect();
        if !ada_db.is_empty() {
            let dup_db: Vec<Value> = rows_ok
                .iter()
                .filter(|r| r.barcode.as_ref().is_some_and(|b| ada_db.contains(b)))
                .map(|r| json!({
                    "no_pohon": r.no_pohon, "id_barcode": r.barcode,
                    "error": [format!("ID Barcode '{}' sudah ada di database", r.barcode.as_deref().unwrap_or(""))],
                }))
                .collect();
            return jawab(
                StatusCode::UNPROCESSABLE_ENTITY,
                json!({
                    "error": format!("{} ID Barcode sudah ada di database", dup_db.len()),
                    "detail_error": dup_db.iter().take(20).collect::<Vec<_>>(),
                    "berhasil": 0, "gagal": dup_db.len(), "total_baris": rows_ok.len(), "ok": false,
                }),
            );
        }
    }

    // sisipan massal dalam satu transaksi
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    for r in &rows_ok {
        let mut p = Param::default();
        let v = [
            p.ikat(r.no_dokumen.clone()),
            p.ikat(r.tanggal.clone()),
            p.ikat(r.tahun.clone()),
            p.ikat_str(&r.blok),
            p.ikat(r.petak.clone()),
            p.ikat(r.barcode.clone()),
            p.ikat_str(&r.no_pohon),
            p.ikat_str(&r.jenis),
            p.ikat_str(&r.kelompok),
            p.ikat_str(&repr_float(r.d_cm)),
            p.ikat_str(&repr_float(r.t_m)),
            p.ikat_str(&repr_float(r.volume)),
            p.ikat_str(&repr_float(r.fe)),
            p.ikat_str(r.kel_diam),
            p.ikat_str(r.sortimen),
            p.ikat(r.x.map(repr_float)),
            p.ikat(r.y.map(repr_float)),
            p.ikat_str(&uid.to_string()),
        ];
        let sql = format!(
            "INSERT INTO t_lhc
               (no_dokumen, tanggal_lhc, tahun_rkt, kode_blok, id_petak, id_barcode, no_pohon, jenis, kelompok_jenis,
                diameter_cm, tinggi_m, volume_m3, faktor_eksploitasi, kelompok_diameter, sortimen, koordinat_x,
                koordinat_y, created_by)
             VALUES ({}, {}::date, {}, {}, {}, {}, {}, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}, {},
                     {}::numeric, {}::numeric, {}::int)",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15], v[16], v[17]
        );
        if let Err(e) = p.kueri(&sql).execute(&mut *tx).await {
            let pesan = e.to_string();
            if pesan.contains("does not exist") {
                return jawab(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    json!({ "error": "Struktur tabel belum diperbarui. Minta admin menjalankan migrasi basis data.", "ok": false }),
                );
            }
            return jawab(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({ "error": format!("Gagal menyimpan data LHC. {}", crate::galat::ramah_sqlx(&e)), "ok": false }),
            );
        }
    }
    tx.commit().await.map_err(db::galat_db)?;
    let inserted = rows_ok.len();
    let mut pesan = format!("{inserted} data LHC berhasil diimport");
    if !rows_err.is_empty() {
        pesan.push_str(&format!(", {} baris gagal validasi", rows_err.len()));
    }
    jawab(
        StatusCode::OK,
        json!({
            "ok": true, "berhasil": inserted, "gagal": rows_err.len(), "total_baris": rows_ok.len() + rows_err.len(),
            "detail_error": rows_err.iter().take(20).collect::<Vec<_>>(), "pesan": pesan,
        }),
    )
}

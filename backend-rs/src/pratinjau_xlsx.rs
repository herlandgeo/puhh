//! .xlsx → `<section class="kertas">` HTML per area cetak — padanan `xlsx_ke_html` di
//! `services/cetak_html_service.py`. Berkas dibaca dengan semantik openpyxl
//! (`load_workbook(data_only=False)`): rumus = teks "=...", tanggal dari format angka, gaya dari
//! cellXfs, lebar kolom dari `<col>` (rentang min..max diterapkan ke semua kolomnya).
//! Rumus dihitung oleh `hitung_rumus` (SUM, SUMIF(S), COUNTIF, ROUND, SUBTOTAL 9, aritmetika).
//!
//! Beda yang disengaja dengan Flask: gambar dalam drawing yang tak terbaca openpyxl
//! ("DrawingML support is incomplete") tetap ditampilkan.

use crate::dashboard::round_py;
use crate::pratinjau_docx::{baca_zip, css_aman, esc, float_py, pf, Galat, EMU_MM, PT_MM};
use base64::Engine;
use chrono::{Datelike, NaiveDate, NaiveDateTime, Timelike};
use regex::Regex;
use roxmltree::{Document, Node};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const NS_MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_XDR: &str = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";

fn kertas(id: Option<i64>) -> (f64, f64) {
    match id.unwrap_or(9) {
        8 => (297.0, 420.0),
        1 => (215.9, 279.4),
        5 => (215.9, 355.6),
        11 => (148.0, 210.0),
        _ => (210.0, 297.0),
    }
}

/// `BUILTIN_FORMATS` openpyxl.
fn format_bawaan(id: i64) -> Option<&'static str> {
    Some(match id {
        0 => "General",
        1 => "0",
        2 => "0.00",
        3 => "#,##0",
        4 => "#,##0.00",
        5 => "\"$\"#,##0_);(\"$\"#,##0)",
        6 => "\"$\"#,##0_);[Red](\"$\"#,##0)",
        7 => "\"$\"#,##0.00_);(\"$\"#,##0.00)",
        8 => "\"$\"#,##0.00_);[Red](\"$\"#,##0.00)",
        9 => "0%",
        10 => "0.00%",
        11 => "0.00E+00",
        12 => "# ?/?",
        13 => "# ??/??",
        14 => "mm-dd-yy",
        15 => "d-mmm-yy",
        16 => "d-mmm",
        17 => "mmm-yy",
        18 => "h:mm AM/PM",
        19 => "h:mm:ss AM/PM",
        20 => "h:mm",
        21 => "h:mm:ss",
        22 => "m/d/yy h:mm",
        37 => "#,##0_);(#,##0)",
        38 => "#,##0_);[Red](#,##0)",
        39 => "#,##0.00_);(#,##0.00)",
        40 => "#,##0.00_);[Red](#,##0.00)",
        41 => "_(* #,##0_);_(* \\(#,##0\\);_(* \"-\"_);_(@_)",
        42 => "_(\"$\"* #,##0_);_(\"$\"* \\(#,##0\\);_(\"$\"* \"-\"_);_(@_)",
        43 => "_(* #,##0.00_);_(* \\(#,##0.00\\);_(* \"-\"??_);_(@_)",
        44 => "_(\"$\"* #,##0.00_)_(\"$\"* \\(#,##0.00\\)_(\"$\"* \"-\"??_)_(@_)",
        45 => "mm:ss",
        46 => "[h]:mm:ss",
        47 => "mmss.0",
        48 => "##0.0E+0",
        49 => "@",
        _ => return None,
    })
}

/// `is_date_format(fmt)`: bagian pertama, buang literal "..." dan [..] (kecuali [h]/[m]/[s]),
/// lalu cari d/m/h/y/s yang tidak didahului `_` atau `\`.
fn format_tanggal(fmt: Option<&str>) -> bool {
    let Some(f) = fmt else { return false };
    let f = f.split(';').next().unwrap_or("");
    static STRIP: OnceLock<Regex> = OnceLock::new();
    let re = STRIP.get_or_init(|| Regex::new(r#"".*?"|\[[^\]]*\]"#).unwrap());
    // [h]/[hh]/[m]/[mm]/[s]/[ss] dipertahankan (pengecualian lookahead openpyxl)
    let f = re.replace_all(f, |c: &regex::Captures| {
        let s = &c[0];
        if matches!(s, "[h]" | "[hh]" | "[m]" | "[mm]" | "[s]" | "[ss]") { s.to_string() } else { String::new() }
    });
    let ch: Vec<char> = f.chars().collect();
    (0..ch.len()).any(|i| "dmhysDMHYS".contains(ch[i]) && (i == 0 || (ch[i - 1] != '_' && ch[i - 1] != '\\')))
}

fn format_durasi(fmt: Option<&str>) -> bool {
    let Some(f) = fmt else { return false };
    let f = f.split(';').next().unwrap_or("");
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[hh?\](:mm(:ss(\.0*)?)?)?|\[mm?\](:ss(\.0*)?)?|\[ss?\](\.0*)?").unwrap()).is_match(f)
}

// ── model sel & gaya ────────────────────────────────────────

#[derive(Clone, Debug)]
enum Nilai {
    Kosong,
    Teks(String),
    /// isi `<f>` ("=..."); hanya ini yang dihitung — teks biasa berawalan '=' adalah masukan pengguna
    Rumus(String),
    /// angka + apakah int Python
    Angka(f64, bool),
    Bool(bool),
    /// teks `str(v)` untuk datetime/time/timedelta
    Waktu(String),
}

#[derive(Clone, Default)]
struct Font {
    nama: Option<String>,
    ukuran: Option<f64>,
    tebal: bool,
    miring: bool,
    garis_bawah: bool,
    warna: Option<String>,
}

#[derive(Clone, Default)]
struct Rata {
    h: Option<String>,
    v: Option<String>,
    wrap: bool,
}

#[derive(Clone, Default)]
struct Gaya {
    font: Font,
    isi_padat: bool,
    isi_warna: Option<String>,
    garis: [Option<String>; 4], // top, left, bottom, right
    rata: Rata,
    fmt: String,
}

struct Sel {
    nilai: Nilai,
    gaya: usize,
    /// Hasil tersimpan sel rumus (`t`, `<v>`): dipakai bila penghitung pratinjau tak mengenal rumusnya
    /// (IF, COUNTA, rujukan antar-lembar, …). "0" diabaikan: rust_xlsxwriter menulis `<v>0</v>` untuk
    /// rumus tanpa hasil, sehingga sel seperti itu tetap kosong seperti sebelumnya. Rumus yang merujuk
    /// berkas luar (`[1]…`) tidak diberi cadangan.
    simpan: Option<(String, String)>,
}

struct Anchor {
    dari: Option<(i64, i64, i64, i64)>, // col, colOff, row, rowOff
    ke: Option<(i64, i64, i64, i64)>,
    ext: Option<(i64, i64)>,
    jenis: String,
    data: Vec<u8>,
}

struct Lembar {
    judul: String,
    sel: HashMap<(i64, i64), Sel>,
    gabung: Vec<(i64, i64, i64, i64)>, // r1 c1 r2 c2
    kolom: HashMap<i64, (Option<f64>, bool)>, // lebar, tersembunyi
    baris: HashMap<i64, (Option<f64>, bool)>,
    tinggi_baku: f64,
    kertas: Option<i64>,
    orientasi: Option<String>,
    skala: Option<f64>,
    fit_lebar: Option<i64>,
    fit_halaman: bool,
    margin: (f64, f64, f64, f64), // kiri kanan atas bawah (inci)
    area: Vec<(i64, i64, i64, i64)>, // kol1 bar1 kol2 bar2
    judul_baris: Option<(i64, i64)>,
    gambar: Vec<Anchor>,
    /// garis sel kiri-atas rentang gabung setelah `MergedCellRange._get_borders` openpyxl
    garis_gabung: HashMap<(i64, i64), [Option<String>; 4]>,
}

/// Gaya bawaan untuk sel yang belum ada (StyleArray nol): font/fill/border indeks 0, General.
const GAYA_KOSONG: usize = usize::MAX;

struct Buku {
    gaya: Vec<Gaya>,
    gaya_nol: Gaya,
    tanggal: HashSet<usize>,
    durasi: HashSet<usize>,
    lembar: Vec<Lembar>,
}

fn el<'a, 'i>(n: Node<'a, 'i>, nama: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.is_element() && c.tag_name().name() == nama)
}

fn els<'a, 'i>(n: Node<'a, 'i>, nama: &'a str) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    n.children().filter(move |c| c.is_element() && c.tag_name().name() == nama)
}

fn benar(v: Option<&str>) -> bool {
    matches!(v, Some("1") | Some("true"))
}

fn bool_val(n: Node, bawaan: bool) -> bool {
    match n.attribute("val") {
        None => bawaan,
        Some(v) => matches!(v, "1" | "true"),
    }
}

/// Teks rich/plain (`Text.content`): `<t>` langsung + `<r><t>`.
fn teks_rich(n: Node) -> String {
    let mut o = String::new();
    if let Some(t) = el(n, "t") {
        o.push_str(t.text().unwrap_or(""));
    }
    for r in els(n, "r") {
        if let Some(t) = el(r, "t") {
            o.push_str(t.text().unwrap_or(""));
        }
    }
    o
}

/// rgb warna openpyxl: hanya atribut `rgb` 8 heksa; tanpa atribut apa pun = hitam bawaan.
fn warna(n: Option<Node>) -> Option<String> {
    let n = n?;
    if let Some(rgb) = n.attribute("rgb") {
        return (rgb.len() == 8 && rgb.bytes().all(|c| c.is_ascii_hexdigit())).then(|| format!("#{}", &rgb[2..]));
    }
    if n.attribute("theme").is_some() || n.attribute("indexed").is_some() {
        return None;
    }
    Some("#000000".into())
}

fn jalur_rel(dasar: &str, target: &str) -> String {
    if let Some(x) = target.strip_prefix('/') {
        return x.to_string();
    }
    let mut bagian: Vec<&str> = dasar.split('/').collect();
    for p in target.split('/') {
        match p {
            ".." => {
                bagian.pop();
            }
            "." | "" => {}
            x => bagian.push(x),
        }
    }
    bagian.join("/")
}

fn rels(berkas: &HashMap<String, Vec<u8>>, part: &str) -> HashMap<String, (String, String)> {
    let mut out = HashMap::new();
    let (dir, nama) = part.rsplit_once('/').unwrap_or(("", part));
    let p = format!("{dir}/_rels/{nama}.rels");
    let Some(b) = berkas.get(&p) else { return out };
    let Ok(t) = std::str::from_utf8(b) else { return out };
    let Ok(d) = Document::parse(t) else { return out };
    for r in d.root_element().children().filter(|n| n.is_element()) {
        out.insert(
            r.attribute("Id").unwrap_or("").to_string(),
            (r.attribute("Type").unwrap_or("").to_string(), jalur_rel(dir, r.attribute("Target").unwrap_or(""))),
        );
    }
    out
}

fn kol_ke_angka(h: &str) -> i64 {
    h.bytes().fold(0, |a, b| a * 26 + (b.to_ascii_uppercase() - b'A' + 1) as i64)
}

pub fn angka_ke_kol(mut c: i64) -> String {
    let mut s = String::new();
    while c > 0 {
        let r = (c - 1) % 26;
        s.insert(0, (b'A' + r as u8) as char);
        c = (c - 1) / 26;
    }
    s
}

fn koordinat(r: &str) -> Option<(i64, i64)> {
    let i = r.find(|c: char| c.is_ascii_digit())?;
    let (h, a) = r.split_at(i);
    let h = h.trim_start_matches('$').trim_end_matches('$');
    Some((a.parse().ok()?, kol_ke_angka(h)))
}

// ── tanggal (from_excel) ────────────────────────────────────

/// `round()` Python ke bilangan bulat (setengah → genap).
fn round_genap(x: f64) -> f64 {
    let r = x.round();
    if (x - x.trunc()).abs() == 0.5 { 2.0 * (x / 2.0).round() } else { r }
}

fn teks_waktu(t: chrono::NaiveTime) -> String {
    let us = t.nanosecond() / 1000;
    if us != 0 { format!("{}.{us:06}", t.format("%H:%M:%S")) } else { t.format("%H:%M:%S").to_string() }
}

fn dari_excel(v: f64, durasi: bool) -> Option<String> {
    if durasi {
        // timedelta(days=v), dibulatkan ke milidetik bila ada mikrodetik
        let total_us = (v * 86400.0 * 1e6).round() as i64;
        let mut detik = total_us.div_euclid(1_000_000);
        let mut us = total_us.rem_euclid(1_000_000);
        if us != 0 {
            let ms = round_genap(us as f64 / 1000.0) as i64;
            us = ms * 1000;
            if us >= 1_000_000 {
                detik += 1;
                us -= 1_000_000;
            }
        }
        let hari = detik.div_euclid(86400);
        let sisa = detik.rem_euclid(86400);
        let jam = format!("{}:{:02}:{:02}", sisa / 3600, sisa % 3600 / 60, sisa % 60);
        let jam = if us != 0 { format!("{jam}.{us:06}") } else { jam };
        return Some(if hari != 0 { format!("{hari} day{}, {jam}", if hari.abs() != 1 { "s" } else { "" }) } else { jam });
    }
    let hari = v.floor();
    let pecahan = v - hari;
    let ms = round_genap(pecahan * 86400.0 * 1000.0) as i64;
    if (0.0..1.0).contains(&v) && ms < 86_400_000 {
        let t = chrono::NaiveTime::from_num_seconds_from_midnight_opt((ms / 1000) as u32, ((ms % 1000) * 1_000_000) as u32)?;
        return Some(teks_waktu(t));
    }
    let mut hari = hari as i64;
    if v > 0.0 && v < 60.0 {
        hari += 1;
    }
    let epoch = NaiveDate::from_ymd_opt(1899, 12, 30)?.and_hms_opt(0, 0, 0)?;
    let dt: NaiveDateTime = epoch.checked_add_signed(chrono::Duration::days(hari))?.checked_add_signed(chrono::Duration::milliseconds(ms))?;
    let _ = dt.year();
    Some(format!("{} {}", dt.date().format("%Y-%m-%d"), teks_waktu(dt.time())))
}

// ── pembacaan buku kerja ────────────────────────────────────

fn baca_gaya(berkas: &HashMap<String, Vec<u8>>, path: Option<&str>) -> Result<(Vec<Gaya>, Gaya, HashSet<usize>, HashSet<usize>), Galat> {
    let mut fonts = Vec::new();
    let mut fills: Vec<(bool, Option<String>)> = Vec::new();
    let mut borders: Vec<[Option<String>; 4]> = Vec::new();
    let mut custom: HashMap<i64, String> = HashMap::new();
    let mut gaya = Vec::new();
    let mut tanggal = HashSet::new();
    let mut durasi = HashSet::new();
    let teks = match path.and_then(|p| berkas.get(p)) {
        Some(b) => String::from_utf8(b.clone()).map_err(|e| e.to_string())?,
        None => String::new(),
    };
    if !teks.is_empty() {
        let d = Document::parse(&teks).map_err(|e| e.to_string())?;
        let akar = d.root_element();
        if let Some(nf) = el(akar, "numFmts") {
            for n in els(nf, "numFmt") {
                if let (Some(id), Some(code)) = (n.attribute("numFmtId").and_then(|x| x.parse().ok()), n.attribute("formatCode")) {
                    custom.insert(id, code.to_string());
                }
            }
        }
        if let Some(fs) = el(akar, "fonts") {
            for f in els(fs, "font") {
                fonts.push(Font {
                    nama: el(f, "name").and_then(|n| n.attribute("val")).map(String::from),
                    ukuran: el(f, "sz").and_then(|n| n.attribute("val")).and_then(float_py),
                    tebal: el(f, "b").map(|n| bool_val(n, true)).unwrap_or(false),
                    miring: el(f, "i").map(|n| bool_val(n, true)).unwrap_or(false),
                    garis_bawah: el(f, "u").map(|n| n.attribute("val").unwrap_or("single") != "none").unwrap_or(false),
                    warna: warna(el(f, "color")),
                });
            }
        }
        if let Some(fs) = el(akar, "fills") {
            for f in els(fs, "fill") {
                let pf_ = el(f, "patternFill");
                let padat = pf_.and_then(|p| p.attribute("patternType")) == Some("solid");
                // fgColor tak ada → Color() bawaan openpyxl = hitam
                fills.push((padat, pf_.map(|p| match el(p, "fgColor") { None => Some("#000000".to_string()), n => warna(n) }).unwrap_or(None)));
            }
        }
        if let Some(bs) = el(akar, "borders") {
            for b in els(bs, "border") {
                let sisi = |n: &str| el(b, n).and_then(|x| x.attribute("style")).map(String::from);
                borders.push([sisi("top"), sisi("left"), sisi("bottom"), sisi("right")]);
            }
        }
        if let Some(xs) = el(akar, "cellXfs") {
            for (idx, x) in els(xs, "xf").enumerate() {
                let id = |k: &str| x.attribute(k).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
                let nf: i64 = x.attribute("numFmtId").and_then(|v| v.parse().ok()).unwrap_or(0);
                let (fmt_cek, fmt) = match custom.get(&nf) {
                    Some(c) => (Some(c.clone()), c.clone()),
                    None => (format_bawaan(nf).map(String::from), format_bawaan(nf).unwrap_or("General").to_string()),
                };
                if format_tanggal(fmt_cek.as_deref()) {
                    tanggal.insert(idx);
                }
                if format_durasi(fmt_cek.as_deref()) {
                    durasi.insert(idx);
                }
                let al = el(x, "alignment");
                let (padat, isi_w) = fills.get(id("fillId")).cloned().unwrap_or((false, None));
                gaya.push(Gaya {
                    font: fonts.get(id("fontId")).cloned().unwrap_or_default(),
                    isi_padat: padat,
                    isi_warna: isi_w,
                    garis: borders.get(id("borderId")).cloned().unwrap_or_default(),
                    rata: Rata {
                        h: al.and_then(|a| a.attribute("horizontal")).map(String::from),
                        v: al.and_then(|a| a.attribute("vertical")).map(String::from),
                        wrap: al.map(|a| benar(a.attribute("wrapText"))).unwrap_or(false),
                    },
                    fmt,
                });
            }
        }
    }
    let (padat, isi_w) = fills.first().cloned().unwrap_or((false, None));
    let nol = Gaya {
        font: fonts.first().cloned().unwrap_or_default(),
        isi_padat: padat,
        isi_warna: isi_w,
        garis: borders.first().cloned().unwrap_or_default(),
        rata: Rata::default(),
        fmt: "General".into(),
    };
    Ok((gaya, nol, tanggal, durasi))
}

/// Geser rujukan sel relatif pada rumus bersama (Translator openpyxl, versi sederhana).
fn geser_rumus(f: &str, dr: i64, dc: i64) -> String {
    let ch: Vec<char> = f.chars().collect();
    let mut o = String::new();
    let mut i = 0;
    while i < ch.len() {
        let c = ch[i];
        if c == '"' {
            let j = (i + 1..ch.len()).find(|&j| ch[j] == '"').map(|j| j + 1).unwrap_or(ch.len());
            o.extend(&ch[i..j]);
            i = j;
            continue;
        }
        let awal_kata = i == 0 || !(ch[i - 1].is_alphanumeric() || ch[i - 1] == '_' || ch[i - 1] == '.');
        if awal_kata && (c == '$' || c.is_ascii_uppercase()) {
            let mut j = i;
            let abs_c = ch[j] == '$';
            if abs_c {
                j += 1;
            }
            let hk = j;
            while j < ch.len() && ch[j].is_ascii_uppercase() {
                j += 1;
            }
            let huruf: String = ch[hk..j].iter().collect();
            let abs_r = j < ch.len() && ch[j] == '$';
            if abs_r {
                j += 1;
            }
            let ak = j;
            while j < ch.len() && ch[j].is_ascii_digit() {
                j += 1;
            }
            let angka: String = ch[ak..j].iter().collect();
            let lanjut = j < ch.len() && (ch[j].is_alphanumeric() || ch[j] == '_' || ch[j] == '(');
            if (1..=3).contains(&huruf.len()) && !angka.is_empty() && !lanjut {
                let kol = if abs_c { kol_ke_angka(&huruf) } else { kol_ke_angka(&huruf) + dc };
                let bar: i64 = angka.parse::<i64>().unwrap_or(0) + if abs_r { 0 } else { dr };
                o.push_str(&format!("{}{}{}{}", if abs_c { "$" } else { "" }, angka_ke_kol(kol), if abs_r { "$" } else { "" }, bar));
                i = j;
                continue;
            }
        }
        o.push(c);
        i += 1;
    }
    o
}

fn baca_lembar(berkas: &HashMap<String, Vec<u8>>, path: &str, judul: &str, berbagi: &[String], tanggal: &HashSet<usize>, durasi: &HashSet<usize>) -> Result<Lembar, Galat> {
    let teks = String::from_utf8(berkas.get(path).ok_or_else(|| format!("KeyError: {path}"))?.clone()).map_err(|e| e.to_string())?;
    let d = Document::parse(&teks).map_err(|e| e.to_string())?;
    let akar = d.root_element();
    let mut lb = Lembar {
        judul: judul.into(),
        sel: HashMap::new(),
        gabung: vec![],
        kolom: HashMap::new(),
        baris: HashMap::new(),
        tinggi_baku: 15.0,
        kertas: None,
        orientasi: None,
        skala: None,
        fit_lebar: None,
        fit_halaman: false,
        margin: (0.75, 0.75, 1.0, 1.0),
        area: vec![],
        judul_baris: None,
        gambar: vec![],
        garis_gabung: HashMap::new(),
    };
    if let Some(sp) = el(akar, "sheetPr").and_then(|s| el(s, "pageSetUpPr")) {
        lb.fit_halaman = benar(sp.attribute("fitToPage"));
    }
    if let Some(sf) = el(akar, "sheetFormatPr") {
        if let Some(h) = sf.attribute("defaultRowHeight").and_then(float_py) {
            lb.tinggi_baku = h;
        }
    }
    if let Some(cols) = el(akar, "cols") {
        for c in els(cols, "col") {
            let mn: i64 = c.attribute("min").and_then(|x| x.parse().ok()).unwrap_or(0);
            let mx: i64 = c.attribute("max").and_then(|x| x.parse().ok()).unwrap_or(mn);
            let lebar = Some(c.attribute("width").and_then(float_py).unwrap_or(13.0));
            let sembunyi = benar(c.attribute("hidden"));
            for i in mn..=mx.max(mn) {
                lb.kolom.insert(i, (lebar, sembunyi));
            }
        }
    }
    let mut rumus_bersama: HashMap<String, (String, i64, i64)> = HashMap::new();
    if let Some(data) = el(akar, "sheetData") {
        let mut bar = 0i64;
        for row in els(data, "row") {
            bar = row.attribute("r").and_then(|r| r.parse::<f64>().ok()).map(|x| x as i64).unwrap_or(bar + 1);
            let ht = row.attribute("ht").and_then(float_py);
            let hid = benar(row.attribute("hidden"));
            if ht.is_some() || hid {
                lb.baris.insert(bar, (ht, hid));
            }
            let mut kol = 0i64;
            for c in els(row, "c") {
                let (r, k) = match c.attribute("r").and_then(koordinat) {
                    Some(x) => x,
                    None => (bar, kol + 1),
                };
                kol = k;
                let t = c.attribute("t").unwrap_or("n");
                let s: usize = c.attribute("s").and_then(|x| x.parse().ok()).unwrap_or(0);
                let v = el(c, "v").and_then(|v| v.text()).filter(|x| !x.is_empty());
                // rujukan ke berkas luar ('[1]Sheet'!A1) tak bisa dipercaya: hasil tersimpannya basi
                let luar = el(c, "f").and_then(|f| f.text()).is_some_and(|f| f.contains('['));
                let simpan = el(c, "f").and(v).filter(|x| *x != "0" && !luar).map(|x| (t.to_string(), x.to_string()));
                let nilai = if let Some(f) = el(c, "f") {
                    let mut teks_f = format!("={}", f.text().unwrap_or(""));
                    if f.attribute("t") == Some("shared") {
                        let si = f.attribute("si").unwrap_or("").to_string();
                        if let Some((asal, r0, c0)) = rumus_bersama.get(&si) {
                            teks_f = geser_rumus(asal, r - r0, k - c0);
                        } else if teks_f != "=" {
                            rumus_bersama.insert(si, (teks_f.clone(), r, k));
                        }
                    }
                    if f.attribute("t") == Some("array") {
                        Nilai::Waktu(String::new()) // ArrayFormula: bukan str/angka
                    } else {
                        Nilai::Rumus(teks_f)
                    }
                } else if t == "inlineStr" {
                    match el(c, "is") {
                        Some(is) => Nilai::Teks(teks_rich(is)),
                        None => Nilai::Kosong,
                    }
                } else if let Some(v) = v {
                    match t {
                        "s" => Nilai::Teks(v.parse::<usize>().ok().and_then(|i| berbagi.get(i).cloned()).unwrap_or_default()),
                        "b" => Nilai::Bool(v.trim() != "0"),
                        "str" | "e" => Nilai::Teks(v.to_string()),
                        "d" => Nilai::Waktu(v.replace('T', " ")),
                        _ => {
                            let int = !(v.contains('.') || v.contains('E') || v.contains('e'));
                            // _cast_number: int("-0") = 0 (tanda nol hilang), float("-0.0") = -0.0
                            let x = if int {
                                v.trim().parse::<i128>().map(|n| n as f64).ok().or_else(|| float_py(v).map(|f| f + 0.0))
                            } else {
                                float_py(v)
                            }
                            .ok_or_else(|| format!("angka sel {v}"))?;
                            if tanggal.contains(&s) {
                                match dari_excel(x, durasi.contains(&s)) {
                                    Some(w) => Nilai::Waktu(w),
                                    None => Nilai::Teks("#VALUE!".into()),
                                }
                            } else {
                                Nilai::Angka(x, int)
                            }
                        }
                    }
                } else {
                    Nilai::Kosong
                };
                lb.sel.insert((r, k), Sel { nilai, gaya: s, simpan });
            }
        }
    }
    if let Some(mc) = el(akar, "mergeCells") {
        for m in els(mc, "mergeCell") {
            if let Some((a, b)) = m.attribute("ref").and_then(|r| r.split_once(':')) {
                if let (Some((r1, c1)), Some((r2, c2))) = (koordinat(a), koordinat(b)) {
                    lb.gabung.push((r1, c1, r2, c2));
                }
            }
        }
    }
    if let Some(pm) = el(akar, "pageMargins") {
        let g = |k: &str, d: f64| pm.attribute(k).and_then(float_py).unwrap_or(d);
        lb.margin = (g("left", 0.75), g("right", 0.75), g("top", 1.0), g("bottom", 1.0));
    }
    if let Some(ps) = el(akar, "pageSetup") {
        lb.kertas = ps.attribute("paperSize").and_then(|x| x.parse().ok());
        lb.orientasi = ps.attribute("orientation").map(String::from);
        lb.skala = ps.attribute("scale").and_then(float_py);
        lb.fit_lebar = ps.attribute("fitToWidth").and_then(|x| x.parse().ok());
    }
    // gambar: absolute + oneCell + twoCell (urutan _blip_rels openpyxl)
    if let Some(rid) = el(akar, "drawing").and_then(|dw| dw.attribute((NS_R, "id"))) {
        let rel = rels(berkas, path);
        if let Some((_, dpath)) = rel.get(rid) {
            if let Some(dt) = berkas.get(dpath).and_then(|b| String::from_utf8(b.clone()).ok()) {
                if let Ok(dd) = Document::parse(&dt) {
                    let drel = rels(berkas, dpath);
                    let wsdr = dd.root_element();
                    let anchor_semua: Vec<Node> = ["absoluteAnchor", "oneCellAnchor", "twoCellAnchor"]
                        .iter()
                        .flat_map(|n| wsdr.children().filter(move |c| c.is_element() && c.tag_name().name() == *n && c.tag_name().namespace() == Some(NS_XDR)))
                        .collect();
                    for an in anchor_semua {
                        let pic = el(an, "pic").or_else(|| el(an, "grpSp").and_then(|g| el(g, "pic")));
                        let Some(pic) = pic else { continue };
                        let Some(embed) = el(pic, "blipFill").and_then(|b| el(b, "blip")).and_then(|b| b.attribute((NS_R, "embed"))) else { continue };
                        let Some((tipe, ipath)) = drel.get(embed) else { continue };
                        if !tipe.ends_with("/image") {
                            continue;
                        }
                        let Some(data) = berkas.get(ipath) else { continue };
                        let jenis = if data.starts_with(b"\x89PNG") {
                            "png"
                        } else if data.starts_with(&[0xFF, 0xD8]) {
                            "jpeg"
                        } else if data.starts_with(b"GIF8") {
                            "gif"
                        } else {
                            continue;
                        };
                        let penanda = |n: Option<Node>| -> Option<(i64, i64, i64, i64)> {
                            let n = n?;
                            let a = |k: &str| el(n, k).and_then(|x| x.text()).and_then(|t| t.trim().parse::<i64>().ok()).unwrap_or(0);
                            Some((a("col"), a("colOff"), a("row"), a("rowOff")))
                        };
                        // ext hanya milik oneCellAnchor/absoluteAnchor (anak xdr:ext)
                        let ext = if an.tag_name().name() == "twoCellAnchor" { None } else { el(an, "ext") };
                        lb.gambar.push(Anchor {
                            dari: penanda(el(an, "from")),
                            ke: penanda(el(an, "to")),
                            ext: ext.map(|e| {
                                (e.attribute("cx").and_then(|x| x.parse().ok()).unwrap_or(0), e.attribute("cy").and_then(|x| x.parse().ok()).unwrap_or(0))
                            }),
                            jenis: jenis.into(),
                            data: data.clone(),
                        });
                    }
                }
            }
        }
    }
    let _ = NS_MAIN;
    Ok(lb)
}

fn baca_buku(blob: &[u8]) -> Result<Buku, Galat> {
    let (berkas, _) = baca_zip(blob)?;
    let wb_teks = String::from_utf8(berkas.get("xl/workbook.xml").ok_or("KeyError: xl/workbook.xml")?.clone()).map_err(|e| e.to_string())?;
    let wb = Document::parse(&wb_teks).map_err(|e| e.to_string())?;
    let wrels = rels(&berkas, "xl/workbook.xml");
    let mut path_gaya = None;
    let mut path_ss = None;
    for (tipe, p) in wrels.values() {
        if tipe.ends_with("/styles") {
            path_gaya = Some(p.clone());
        } else if tipe.ends_with("/sharedStrings") {
            path_ss = Some(p.clone());
        }
    }
    let (gaya, gaya_nol, tanggal, durasi) = baca_gaya(&berkas, path_gaya.as_deref())?;
    let mut berbagi = Vec::new();
    if let Some(b) = path_ss.as_ref().and_then(|p| berkas.get(p)) {
        let t = String::from_utf8(b.clone()).map_err(|e| e.to_string())?;
        let d = Document::parse(&t).map_err(|e| e.to_string())?;
        for si in els(d.root_element(), "si") {
            berbagi.push(teks_rich(si));
        }
    }
    // _sheets (termasuk chartsheet) untuk localSheetId
    let akar = wb.root_element();
    let mut semua: Vec<(String, Option<String>)> = Vec::new();
    if let Some(sh) = el(akar, "sheets") {
        for s in els(sh, "sheet") {
            let nama = s.attribute("name").unwrap_or("").to_string();
            let rid = s.attribute((NS_R, "id")).unwrap_or("");
            let path = wrels.get(rid).filter(|(t, _)| t.ends_with("/worksheet")).map(|(_, p)| p.clone());
            semua.push((nama, path));
        }
    }
    let mut nama_terdefinisi: HashMap<usize, Vec<(String, String)>> = HashMap::new();
    if let Some(dn) = el(akar, "definedNames") {
        for d in els(dn, "definedName") {
            if let Some(i) = d.attribute("localSheetId").and_then(|x| x.parse::<usize>().ok()) {
                nama_terdefinisi.entry(i).or_default().push((d.attribute("name").unwrap_or("").to_string(), d.text().unwrap_or("").to_string()));
            }
        }
    }
    static RE_AREA: OnceLock<Regex> = OnceLock::new();
    let re_area = RE_AREA.get_or_init(|| Regex::new(r"\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)").unwrap());
    static RE_JUDUL: OnceLock<Regex> = OnceLock::new();
    let re_judul = RE_JUDUL.get_or_init(|| Regex::new(r"(?:^|[!,])\$?(\d+):\$?(\d+)").unwrap());
    let mut lembar: Vec<Lembar> = Vec::new();
    for (i, (nama, path)) in semua.iter().enumerate() {
        let Some(path) = path else { continue };
        let mut lb = baca_lembar(&berkas, path, nama, &berbagi, &tanggal, &durasi)?;
        for (n, v) in nama_terdefinisi.get(&i).map(|x| x.as_slice()).unwrap_or(&[]) {
            if n == "_xlnm.Print_Area" {
                for bagian in v.split(',') {
                    if let Some(m) = re_area.captures(bagian) {
                        lb.area.push((kol_ke_angka(&m[1]), m[2].parse().unwrap_or(1), kol_ke_angka(&m[3]), m[4].parse().unwrap_or(1)));
                    }
                }
                // MultiCellRange.sorted(): (min_col, min_row, max_col, max_row)
                lb.area.sort();
            } else if n == "_xlnm.Print_Titles" {
                if let Some(m) = re_judul.captures(v) {
                    lb.judul_baris = Some((m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0)));
                }
            }
        }
        lembar.push(lb);
    }
    // bind_merged_cells: per rentang (urut berkas) sel kiri-atas mendapat garis kanan/bawah sel
    // kanan-bawah bila miliknya kosong (`border + Border(right, bottom)`), lalu sel lain dalam
    // rentang diganti MergedCell (nilai hilang, tak terbaca rumus).
    for lb in lembar.iter_mut() {
        for (r1, c1, r2, c2) in lb.gabung.clone() {
            let garis_dari = |lb: &Lembar, r: i64, c: i64| -> [Option<String>; 4] {
                if let Some(g) = lb.garis_gabung.get(&(r, c)) {
                    return g.clone();
                }
                match lb.sel.get(&(r, c)) {
                    Some(x) => gaya.get(x.gaya).map(|g| g.garis.clone()).unwrap_or_else(|| gaya_nol.garis.clone()),
                    None => gaya_nol.garis.clone(),
                }
            };
            let mut awal = garis_dari(lb, r1, c1);
            if lb.sel.contains_key(&(r2, c2)) || lb.garis_gabung.contains_key(&(r2, c2)) {
                let akhir = garis_dari(lb, r2, c2);
                if awal[3].is_none() {
                    awal[3] = akhir[3].clone();
                }
                if awal[2].is_none() {
                    awal[2] = akhir[2].clone();
                }
            }
            lb.garis_gabung.insert((r1, c1), awal);
            for r in r1..=r2 {
                for c in c1..=c2 {
                    if (r, c) != (r1, c1) {
                        lb.sel.remove(&(r, c));
                    }
                }
            }
        }
    }
    Ok(Buku { gaya, gaya_nol, tanggal, durasi, lembar })
}

// ── rumus ───────────────────────────────────────────────────

/// Sel terbanyak dalam satu rentang rumus pratinjau.
const MAKS_RENTANG: i64 = 1_048_576;
/// Tanda kurung/tanda unari bertingkat terbanyak (pengurai rekursif, tumpukan terbatas).
const MAKS_TINGKAT: u32 = 64;

struct Hitung<'a> {
    lb: &'a Lembar,
    memo: HashMap<(i64, i64), f64>,
}

static RE_SEL: OnceLock<Regex> = OnceLock::new();
fn re_sel() -> &'static Regex {
    RE_SEL.get_or_init(|| Regex::new(r"\$?([A-Z]{1,3})\$?(\d+)").unwrap())
}

fn penuh(re: &Regex, s: &str) -> Option<(String, i64)> {
    let m = re.captures(s)?;
    if m.get(0)?.as_str().len() != s.len() || m.get(0)?.start() != 0 {
        return None;
    }
    Some((m[1].to_string(), m[2].parse().ok()?))
}

impl<'a> Hitung<'a> {
    fn nilai_mentah(&self, r: i64, c: i64) -> Option<&Nilai> {
        self.lb.sel.get(&(r, c)).map(|s| &s.nilai)
    }

    fn nilai_sel(&mut self, rf: &str, dalam: u32) -> f64 {
        let Some((kol, bar)) = penuh(re_sel(), rf) else { return 0.0 };
        let kunci = (bar, kol_ke_angka(&kol));
        if let Some(v) = self.memo.get(&kunci) {
            return *v;
        }
        self.memo.insert(kunci, 0.0);
        let hasil = match self.nilai_mentah(kunci.0, kunci.1).cloned() {
            Some(Nilai::Rumus(t)) => match self.hitung(&t, dalam + 1) {
                Some(x) => x,
                // rumus yang tak dikenal penghitung (COUNTA, IF, …): pakai hasil tersimpannya
                None => self.lb.sel.get(&kunci).and_then(|s| s.simpan.as_ref()).and_then(|(_, v)| float_py(v)).unwrap_or(0.0),
            },
            Some(Nilai::Angka(x, _)) => x,
            _ => 0.0,
        };
        self.memo.insert(kunci, hasil);
        hasil
    }

    /// `None` = rentang melebihi batas: rumusnya jatuh ke hasil tersimpan.
    fn daftar_sel(bagian: &str) -> Option<Vec<String>> {
        if let Some((a1, sisa)) = bagian.split_once(':') {
            let a2 = sisa.split(':').next().unwrap_or("");
            let (Some((k1, b1)), Some((k2, b2))) = (penuh(re_sel(), a1), penuh(re_sel(), a2)) else { return Some(vec![]) };
            let sisi = |a: i64, b: i64| b.saturating_sub(a).saturating_add(1).max(0);
            if sisi(kol_ke_angka(&k1), kol_ke_angka(&k2)).saturating_mul(sisi(b1, b2)) > MAKS_RENTANG {
                return None;
            }
            let mut o = Vec::new();
            for kol in kol_ke_angka(&k1)..=kol_ke_angka(&k2) {
                for bar in b1..=b2 {
                    o.push(format!("{}{}", angka_ke_kol(kol), bar));
                }
            }
            return Some(o);
        }
        Some(if penuh(re_sel(), bagian).is_some() { vec![bagian.to_string()] } else { vec![] })
    }

    fn jumlah(&mut self, teks: &str, dalam: u32) -> Option<f64> {
        let mut total = 0.0;
        for bagian in teks.split(',') {
            let sel = Self::daftar_sel(bagian)?;
            if !sel.is_empty() {
                // total += sum(...): subtotal rentang dihitung sendiri dulu
                let mut sub = 0.0;
                for a in sel {
                    sub += self.nilai_sel(&a, dalam);
                }
                total += sub;
            } else if let Some(x) = float_py(bagian) {
                total += x;
            }
        }
        Some(total)
    }

    fn teks_sel(&self, rf: &str) -> String {
        let Some((kol, bar)) = penuh(re_sel(), rf) else { return rf.trim_matches('"').trim().to_lowercase() };
        match self.nilai_mentah(bar, kol_ke_angka(&kol)) {
            None | Some(Nilai::Kosong) => String::new(),
            Some(Nilai::Teks(t)) | Some(Nilai::Rumus(t)) | Some(Nilai::Waktu(t)) => t.trim().to_lowercase(),
            Some(Nilai::Angka(x, int)) => (if *int { format!("{}", *x as i128) } else { pf(*x) }).to_lowercase(),
            Some(Nilai::Bool(b)) => (if *b { "true" } else { "false" }).into(),
        }
    }

    fn jumlah_bersyarat(&mut self, nama: &str, isi: &str, dalam: u32) -> Option<f64> {
        let arg: Vec<&str> = isi.split(',').collect();
        // kriteria perbandingan/sambungan ("<="&5) tak dihitung di sini: jatuh ke hasil tersimpan
        if arg.iter().any(|a| a.contains('&') || a.trim_start_matches('"').starts_with(['<', '>', '='])) {
            return None;
        }
        if nama == "SUMIFS" && arg.len() >= 5 && arg.len() % 2 == 1 {
            let sel_jumlah = Self::daftar_sel(arg[0])?;
            let mut pasangan = Vec::new();
            let mut k = 1;
            while k < arg.len() {
                let sel_s = Self::daftar_sel(arg[k])?;
                if sel_s.len() != sel_jumlah.len() {
                    return None;
                }
                pasangan.push((sel_s, self.teks_sel(arg[k + 1])));
                k += 2;
            }
            let mut total = 0.0;
            for i in 0..sel_jumlah.len() {
                if pasangan.iter().all(|(s, cari)| self.teks_sel(&s[i]) == *cari) {
                    total += self.nilai_sel(&sel_jumlah[i], dalam);
                }
            }
            return Some(total);
        }
        let (r_jumlah, r_syarat, syarat) = if nama == "SUMIFS" && arg.len() >= 3 {
            (arg[0], arg[1], arg[2])
        } else if (nama == "SUMIF" || nama == "COUNTIF") && arg.len() >= 2 {
            (if arg.len() > 2 { arg[2] } else { arg[0] }, arg[0], arg[1])
        } else {
            return None;
        };
        let (sel_jumlah, sel_syarat) = (Self::daftar_sel(r_jumlah)?, Self::daftar_sel(r_syarat)?);
        if sel_syarat.is_empty() || (nama != "COUNTIF" && sel_jumlah.len() != sel_syarat.len()) {
            return None;
        }
        let cari = self.teks_sel(syarat);
        let mut total = 0.0;
        for (i, a) in sel_syarat.iter().enumerate() {
            if self.teks_sel(a) != cari {
                continue;
            }
            total += if nama == "COUNTIF" { 1.0 } else { self.nilai_sel(&sel_jumlah[i], dalam) };
        }
        Some(total)
    }

    /// `_hitung_rumus(ws, rumus, memo, dalam)`.
    fn hitung(&mut self, rumus: &str, dalam: u32) -> Option<f64> {
        if dalam > 12 {
            return None;
        }
        let mut f = rumus.trim_start_matches('=').replace(' ', "").replace('$', "");
        if f.is_empty() {
            return None;
        }
        static TAK: OnceLock<Regex> = OnceLock::new();
        if TAK.get_or_init(|| Regex::new(r"(?i)\b(IF|IFS|VLOOKUP|INDEX|MATCH|TEXT|CONCATENATE)\(").unwrap()).is_match(&f) {
            return None;
        }
        static SUB: OnceLock<Regex> = OnceLock::new();
        f = SUB.get_or_init(|| Regex::new(r"(?i)SUBTOTAL\((?:9|109),").unwrap()).replace_all(&f, "SUM(").into_owned();
        static FN: OnceLock<Regex> = OnceLock::new();
        let pola = FN.get_or_init(|| Regex::new(r"(?i)(SUMIFS|SUMIF|COUNTIF|SUM|ROUND)\(([^()]*)\)").unwrap());
        let mut batas = 0;
        loop {
            let Some(m) = pola.captures(&f) else { break };
            if batas > 30 {
                break;
            }
            batas += 1;
            let nama = m[1].to_uppercase();
            let isi = m[2].to_string();
            let (a, b) = (m.get(0).unwrap().start(), m.get(0).unwrap().end());
            let hasil = match nama.as_str() {
                "SUM" => self.jumlah(&isi, dalam)?,
                "SUMIFS" | "SUMIF" | "COUNTIF" => self.jumlah_bersyarat(&nama, &isi, dalam)?,
                _ => {
                    let (x, n) = match isi.rsplit_once(',') {
                        Some((x, n)) => (x.to_string(), Some(n.to_string())),
                        None => (isi.clone(), None),
                    };
                    let angka = self.hitung(&format!("={x}"), dalam + 1).filter(|v| *v != 0.0).unwrap_or(0.0);
                    match n {
                        Some(n) => {
                            let d: i32 = n.trim().parse().ok()?;
                            bulat_py(angka, d)
                        }
                        None => round_genap(angka),
                    }
                }
            };
            f = format!("{}{}{}", &f[..a], pf(hasil), &f[b..]);
        }
        // rujukan sel → angkanya
        let re = re_sel();
        let mut o = String::new();
        let mut akhir = 0;
        let cocok: Vec<(usize, usize, String)> = re.find_iter(&f).map(|m| (m.start(), m.end(), m.as_str().to_string())).collect();
        for (s, e, t) in cocok {
            o.push_str(&f[akhir..s]);
            o.push_str(&pf(self.nilai_sel(&t, dalam)));
            akhir = e;
        }
        o.push_str(&f[akhir..]);
        let f = o;
        if f.is_empty() || !f.chars().all(|c| "0123456789eE+-*/(). ".contains(c)) {
            return None;
        }
        Ekspresi::baru(&f).nilai()
    }
}

/// `round(x, n)` Python untuk float.
fn bulat_py(x: f64, n: i32) -> f64 {
    if n >= 0 {
        round_py(x, n as usize)
    } else {
        let p = 10f64.powi(-n);
        round_genap(x / p) * p
    }
}

/// Evaluasi ekspresi aritmetika seperti `eval()` Python atas teks yang sudah disaring
/// (angka, + - * / ** //, kurung). Galat (sintaks, bagi nol) → None.
struct Ekspresi {
    t: Vec<char>,
    i: usize,
    tingkat: u32,
}

impl Ekspresi {
    fn baru(s: &str) -> Ekspresi {
        Ekspresi { t: s.chars().filter(|c| *c != ' ').collect(), i: 0, tingkat: 0 }
    }
    fn nilai(mut self) -> Option<f64> {
        let v = self.jumlah()?;
        (self.i == self.t.len()).then_some(v)
    }
    fn lihat(&self, s: &str) -> bool {
        let c: Vec<char> = s.chars().collect();
        self.t.get(self.i..self.i + c.len()) == Some(&c[..])
    }
    fn jumlah(&mut self) -> Option<f64> {
        let mut v = self.kali()?;
        loop {
            if self.lihat("+") {
                self.i += 1;
                v += self.kali()?;
            } else if self.lihat("-") {
                self.i += 1;
                v -= self.kali()?;
            } else {
                return Some(v);
            }
        }
    }
    fn kali(&mut self) -> Option<f64> {
        let mut v = self.unari()?;
        loop {
            if self.lihat("**") {
                return Some(v);
            } else if self.lihat("//") {
                self.i += 2;
                let b = self.unari()?;
                if b == 0.0 {
                    return None;
                }
                v = (v / b).floor();
            } else if self.lihat("*") {
                self.i += 1;
                v *= self.unari()?;
            } else if self.lihat("/") {
                self.i += 1;
                let b = self.unari()?;
                if b == 0.0 {
                    return None;
                }
                v /= b;
            } else {
                return Some(v);
            }
        }
    }
    /// Semua rekursi pengurai (kurung, unari, pangkat) melewati fungsi ini.
    fn unari(&mut self) -> Option<f64> {
        self.tingkat += 1;
        if self.tingkat > MAKS_TINGKAT {
            return None;
        }
        let v = self.unari_isi();
        self.tingkat -= 1;
        v
    }
    fn unari_isi(&mut self) -> Option<f64> {
        if self.lihat("-") {
            self.i += 1;
            return Some(-self.unari()?);
        }
        if self.lihat("+") {
            self.i += 1;
            return self.unari();
        }
        self.pangkat()
    }
    fn pangkat(&mut self) -> Option<f64> {
        let a = self.atom()?;
        if self.lihat("**") {
            self.i += 2;
            let b = self.unari()?;
            let r = a.powf(b);
            if !r.is_finite() && a.is_finite() && b.is_finite() {
                return None;
            }
            return Some(r);
        }
        Some(a)
    }
    fn atom(&mut self) -> Option<f64> {
        if self.lihat("(") {
            self.i += 1;
            let v = self.jumlah()?;
            if !self.lihat(")") {
                return None;
            }
            self.i += 1;
            return Some(v);
        }
        let mulai = self.i;
        while self.i < self.t.len() && (self.t[self.i].is_ascii_digit() || self.t[self.i] == '.') {
            self.i += 1;
        }
        let mantisa: String = self.t[mulai..self.i].iter().collect();
        if mantisa.is_empty() || mantisa == "." || mantisa.matches('.').count() > 1 {
            return None;
        }
        let mut teks = mantisa.clone();
        if self.i < self.t.len() && (self.t[self.i] == 'e' || self.t[self.i] == 'E') {
            let mut j = self.i + 1;
            if j < self.t.len() && (self.t[j] == '+' || self.t[j] == '-') {
                j += 1;
            }
            let k = j;
            while j < self.t.len() && self.t[j].is_ascii_digit() {
                j += 1;
            }
            if j == k {
                return None;
            }
            teks.extend(&self.t[self.i..j]);
            self.i = j;
        } else if !mantisa.contains('.') && mantisa.len() > 1 && mantisa.starts_with('0') && mantisa.chars().any(|c| c != '0') {
            return None; // Python: leading zeros in decimal integer literals are not permitted
        }
        if self.i < self.t.len() && (self.t[self.i] == '(' || self.t[self.i].is_ascii_digit() || self.t[self.i] == '.') {
            return None;
        }
        teks.parse().ok()
    }
}

// ── tampilan sel ────────────────────────────────────────────

/// `f"{v:,.{d}f}"` lalu titik/koma ditukar (format Indonesia).
fn angka_id(v: f64, d: usize) -> String {
    if !v.is_finite() {
        return if v.is_nan() { "nan".into() } else if v > 0.0 { "inf".into() } else { "-inf".into() };
    }
    let t = format!("{:.*}", d, v.abs());
    let (bulat, pecah) = match t.split_once('.') {
        Some((a, b)) => (a.to_string(), Some(b.to_string())),
        None => (t.clone(), None),
    };
    let mut g = String::new();
    for (i, c) in bulat.chars().enumerate() {
        if i > 0 && (bulat.len() - i) % 3 == 0 {
            g.push('.');
        }
        g.push(c);
    }
    if let Some(p) = pecah {
        g.push(',');
        g.push_str(&p);
    }
    if v.is_sign_negative() && (v != 0.0 || format!("{v}").starts_with('-')) { format!("-{g}") } else { g }
}

static RE_DESIMAL: OnceLock<Regex> = OnceLock::new();

/// `_nilai_sel(cell, ws, memo)`.
fn teks_tampil(n: &Nilai, gaya: &Gaya, h: &mut Hitung, simpan: Option<&(String, String)>) -> String {
    let (v, int) = match n {
        Nilai::Kosong => return String::new(),
        Nilai::Rumus(t) => match h.hitung(t, 0) {
            Some(x) => (x, false),
            None => match simpan {
                Some((t, v)) if t == "str" || t == "e" => return v.clone(),
                Some((t, v)) if t == "b" => return if v.trim() != "0" { "YA" } else { "TIDAK" }.into(),
                Some((_, v)) => match float_py(v) {
                    Some(x) => (x, false),
                    None => return String::new(),
                },
                None => return String::new(),
            },
        },
        Nilai::Teks(t) => return if gaya.fmt == ";;;" { String::new() } else { t.clone() },
        Nilai::Bool(b) => return if *b { "YA" } else { "TIDAK" }.into(),
        Nilai::Waktu(t) => return t.clone(),
        Nilai::Angka(x, i) => (*x, *i),
    };
    let fmt = gaya.fmt.as_str();
    if v == 0.0 && (fmt.contains("\"-\"") || fmt.contains("_-") || fmt.matches(';').count() >= 2) {
        return "-".into();
    }
    if matches!(fmt, "General" | "@" | "") {
        let pecahan = !int && v.is_finite() && v - v.floor() != 0.0;
        return angka_id(v, if pecahan { 2 } else { 0 });
    }
    let re = RE_DESIMAL.get_or_init(|| Regex::new(r"0\.(0+)").unwrap());
    let d = re.captures(fmt).map(|m| m[1].len()).unwrap_or(0);
    angka_id(v, d)
}

fn angka_kanan(n: &Nilai) -> bool {
    matches!(n, Nilai::Angka(..) | Nilai::Bool(_))
}

/// `_gaya_sel(cell, skala)`.
fn css_sel(g: &Gaya, garis: &[Option<String>; 4], n: &Nilai, skala: f64) -> String {
    let mut o: Vec<String> = Vec::new();
    let f = &g.font;
    if let Some(nm) = f.nama.as_ref().filter(|x| !x.is_empty()) {
        o.push(format!("font-family:'{}',sans-serif", css_aman(nm)));
    }
    if let Some(sz) = f.ukuran.filter(|x| *x != 0.0) {
        o.push(format!("font-size:{}pt", pf(round_py(sz * skala, 2))));
    }
    if f.tebal {
        o.push("font-weight:700".into());
    }
    if f.miring {
        o.push("font-style:italic".into());
    }
    if f.garis_bawah {
        o.push("text-decoration:underline".into());
    }
    if let Some(c) = f.warna.as_ref().filter(|c| c.as_str() != "#000000") {
        o.push(format!("color:{c}"));
    }
    if g.isi_padat {
        if let Some(c) = g.isi_warna.as_ref().filter(|c| c.to_uppercase() != "#FFFFFF") {
            o.push(format!("background:{c}"));
        }
    }
    match g.rata.h.as_deref() {
        Some(h @ ("center" | "right" | "left" | "justify")) => o.push(format!("text-align:{h}")),
        _ if angka_kanan(n) => o.push("text-align:right".into()),
        _ => {}
    }
    if let Some(v) = g.rata.v.as_deref() {
        let css = match v {
            "center" => Some("middle"),
            "top" => Some("top"),
            "bottom" => Some("bottom"),
            _ => None,
        };
        if let Some(c) = css {
            o.push(format!("vertical-align:{c}"));
        }
    }
    if g.rata.wrap {
        o.push("white-space:pre-wrap".into());
    }
    for (i, sisi) in ["top", "left", "bottom", "right"].iter().enumerate() {
        if let Some(st) = garis[i].as_ref().filter(|s| !s.is_empty()) {
            let tebal = if matches!(st.as_str(), "medium" | "thick" | "double") { 2 } else { 1 };
            o.push(format!("border-{sisi}:{tebal}px solid #000"));
        }
    }
    o.join(";")
}

/// `xlsx_ke_html(blob, judul)`.
pub fn xlsx_ke_html(blob: &[u8], _judul: &str) -> Result<String, Galat> {
    let buku = baca_buku(blob)?;
    let mut keluar = String::new();
    for lb in &buku.lembar {
        let gaya_sel = |r: i64, c: i64| -> &Gaya {
            match lb.sel.get(&(r, c)) {
                Some(s) => buku.gaya.get(s.gaya).unwrap_or(&buku.gaya_nol),
                None => &buku.gaya_nol,
            }
        };
        let _ = GAYA_KOSONG;
        let _ = (&buku.tanggal, &buku.durasi);
        let (mut lebar_mm, mut tinggi_mm) = kertas(lb.kertas);
        if lb.orientasi.as_deref().unwrap_or("portrait") == "landscape" {
            std::mem::swap(&mut lebar_mm, &mut tinggi_mm);
        }
        let m = |x: f64, d: f64| round_py((if x != 0.0 { x } else { d }) * 25.4, 2);
        let (m_kiri, m_kanan, m_atas, m_bawah) = (m(lb.margin.0, 0.3), m(lb.margin.1, 0.3), m(lb.margin.2, 0.4), m(lb.margin.3, 0.4));
        let (kepala_dari, kepala_sampai) = lb.judul_baris.unwrap_or((0, 0));
        // sel gabung
        let mut span: HashMap<(i64, i64), (i64, i64)> = HashMap::new();
        let mut lewati: HashSet<(i64, i64)> = HashSet::new();
        for (r1, c1, r2, c2) in &lb.gabung {
            span.insert((*r1, *c1), (r2 - r1 + 1, c2 - c1 + 1));
            for r in *r1..=*r2 {
                for c in *c1..=*c2 {
                    if (r, c) != (*r1, *c1) {
                        lewati.insert((r, c));
                    }
                }
            }
        }
        let mut h = Hitung { lb, memo: HashMap::new() };
        // area cetak; seluruh lembar bila tak diatur (max_row/max_column ikut sel gabung)
        let area = if lb.area.is_empty() {
            let mut mr = 1i64;
            let mut mc = 1i64;
            for (r, c) in lb.sel.keys() {
                mr = mr.max(*r);
                mc = mc.max(*c);
            }
            for (_, _, r2, c2) in &lb.gabung {
                mr = mr.max(*r2);
                mc = mc.max(*c2);
            }
            vec![(1, 1, mc, mr)]
        } else {
            lb.area.clone()
        };
        for (kol1, bar1, kol2, bar2) in area {
            let mut lebar_kol: Vec<f64> = Vec::new();
            for c in kol1..=kol2 {
                match lb.kolom.get(&c) {
                    Some((_, true)) => lebar_kol.push(0.0),
                    d => {
                        let lbr = d.and_then(|x| x.0).filter(|w| *w != 0.0).unwrap_or(8.43);
                        lebar_kol.push(round_py((lbr * 7.0 + 5.0) * 25.4 / 96.0, 2));
                    }
                }
            }
            let mut total_mm: f64 = lebar_kol.iter().sum();
            if total_mm == 0.0 {
                total_mm = 1.0;
            }
            let area_cetak = lebar_mm - m_kiri - m_kanan;
            let mut skala = 1.0;
            if lb.fit_halaman && lb.fit_lebar.is_some_and(|x| x != 0) && total_mm > area_cetak {
                skala = area_cetak / total_mm;
            } else if let Some(s) = lb.skala.filter(|s| *s != 0.0) {
                skala = s / 100.0;
            }
            if total_mm * skala > area_cetak {
                skala = area_cetak / total_mm;
            }
            let lebar_kol: Vec<f64> = lebar_kol.iter().map(|w| round_py(w * skala, 2)).collect();
            let total_mm = round_py(total_mm * skala, 2);
            let colgroup: String = lebar_kol.iter().map(|w| format!("<col style=\"width:{}mm\">", pf(*w))).collect();
            let tinggi_baris = |r: i64| -> f64 {
                lb.baris.get(&r).and_then(|x| x.0).filter(|x| *x != 0.0).unwrap_or(if lb.tinggi_baku != 0.0 { lb.tinggi_baku } else { 15.0 })
            };
            let (mut baris, mut baris_kepala, mut baris_kop) = (String::new(), String::new(), String::new());
            for r in bar1..=bar2 {
                if lb.baris.get(&r).is_some_and(|x| x.1) {
                    continue;
                }
                let tinggi = format!("height:{}mm", pf(round_py(tinggi_baris(r) * PT_MM * skala, 2)));
                let mut sel = String::new();
                for c in kol1..=kol2 {
                    if lewati.contains(&(r, c)) {
                        continue;
                    }
                    let kosong_nilai = Nilai::Kosong;
                    let nilai = lb.sel.get(&(r, c)).map(|s| &s.nilai).unwrap_or(&kosong_nilai);
                    let g = gaya_sel(r, c);
                    let (rs, cs) = span.get(&(r, c)).copied().unwrap_or((1, 1));
                    let mut atr = String::new();
                    if rs > 1 {
                        atr.push_str(&format!(" rowspan=\"{rs}\""));
                    }
                    if cs > 1 {
                        atr.push_str(&format!(" colspan=\"{cs}\""));
                    }
                    let teks = esc(&teks_tampil(nilai, g, &mut h, lb.sel.get(&(r, c)).and_then(|s| s.simpan.as_ref()))).replace('\n', "<br>");
                    let garis = lb.garis_gabung.get(&(r, c)).unwrap_or(&g.garis);
                    let mut css = css_sel(g, garis, nilai, skala);
                    let isi_sel = if teks.is_empty() { "&nbsp;".to_string() } else { teks.clone() };
                    if !teks.is_empty() && !g.rata.wrap {
                        let rata = g.rata.h.as_deref().unwrap_or("");
                        let angka = matches!(nilai, Nilai::Angka(..));
                        let kosong = |kol: i64| -> bool {
                            1 <= kol && kol <= kol2 && !lewati.contains(&(r, kol))
                                && match lb.sel.get(&(r, kol)).map(|s| &s.nilai) {
                                    None | Some(Nilai::Kosong) => true,
                                    Some(Nilai::Teks(t)) => t.is_empty(),
                                    _ => false,
                                }
                        };
                        let ruang_kanan = kosong(c + cs);
                        let ruang_kiri = kosong(c - 1) && (rata == "center" || rata == "right");
                        if angka {
                            css.push_str(";white-space:nowrap;overflow:hidden");
                        } else if ruang_kanan || ruang_kiri {
                            css.push_str(";white-space:nowrap;overflow:visible");
                        } else {
                            css.push_str(";white-space:normal;overflow-wrap:anywhere");
                        }
                    }
                    sel.push_str(&format!("<td{atr} style=\"{css}\">{isi_sel}</td>"));
                }
                let tr = format!("<tr style=\"{tinggi}\">{sel}</tr>");
                if kepala_sampai != 0 && kepala_dari <= r && r <= kepala_sampai {
                    baris_kepala.push_str(&tr);
                } else if kepala_sampai != 0 && r < kepala_dari {
                    baris_kop.push_str(&tr);
                } else {
                    baris.push_str(&tr);
                }
            }
            // gambar sesuai jangkar selnya
            let titik = |p: (i64, i64, i64, i64)| -> (f64, f64) {
                let (col, col_off, row, row_off) = p;
                let mut x = 0.0;
                for c in kol1..=col {
                    let i = c - kol1;
                    if i >= 0 && (i as usize) < lebar_kol.len() {
                        x += lebar_kol[i as usize];
                    }
                }
                let mut y = 0.0;
                for r in bar1..=row {
                    y += tinggi_baris(r) * PT_MM * skala;
                }
                x += col_off as f64 * EMU_MM * skala;
                y += row_off as f64 * EMU_MM * skala;
                (x, y)
            };
            let mut gambar = String::new();
            for img in &lb.gambar {
                if let Some(d) = img.dari {
                    if !(bar1 - 1 <= d.2 && d.2 <= bar2) {
                        continue;
                    }
                }
                let (kiri, atas) = img.dari.map(titik).unwrap_or((0.0, 0.0));
                let (lbr, tgi) = if let Some(ke) = img.ke {
                    let (kanan, bawah) = titik(ke);
                    (round_py(kanan - kiri, 1), round_py(bawah - atas, 1))
                } else if let Some((cx, cy)) = img.ext.filter(|e| e.0 != 0) {
                    (round_py(cx as f64 * EMU_MM * skala, 1), round_py(cy as f64 * EMU_MM * skala, 1))
                } else {
                    (round_py(100.0 * 25.4 / 96.0 * skala, 1), round_py(100.0 * 25.4 / 96.0 * skala, 1))
                };
                if lbr <= 0.0 || tgi <= 0.0 {
                    continue;
                }
                gambar.push_str(&format!(
                    "<img src=\"data:image/{};base64,{}\" style=\"position:absolute;left:{}mm;top:{}mm;width:{}mm;height:{}mm\">",
                    img.jenis,
                    base64::engine::general_purpose::STANDARD.encode(&img.data),
                    pf(round_py(kiri, 1)),
                    pf(round_py(atas, 1)),
                    pf(lbr),
                    pf(tgi)
                ));
            }
            let kop = if baris_kop.is_empty() {
                String::new()
            } else {
                format!(
                    "<table class=\"xl kop\" style=\"table-layout:fixed;border-collapse:collapse;width:{}mm\"><colgroup>{colgroup}</colgroup><tbody>{baris_kop}</tbody></table>",
                    pf(total_mm)
                )
            };
            let thead = if baris_kepala.is_empty() { String::new() } else { format!("<thead>{baris_kepala}</thead>") };
            keluar.push_str(&format!(
                "\n    <section class=\"kertas\" style=\"width:{}mm;min-height:{}mm;\n             padding:{}mm {}mm {}mm {}mm\" data-judul=\"{}\">\n      <div class=\"isi\" style=\"position:relative\">\n        {gambar}\n        {kop}\n        <table class=\"xl\" style=\"table-layout:fixed;border-collapse:collapse;width:{}mm\">\n          <colgroup>{colgroup}</colgroup>\n          {thead}\n          <tbody>{baris}</tbody>\n        </table>\n      </div>\n    </section>",
                pf(lebar_mm),
                pf(tinggi_mm),
                pf(m_atas),
                pf(m_kanan),
                pf(m_bawah),
                pf(m_kiri),
                esc(&lb.judul),
                pf(total_mm),
            ));
        }
    }
    Ok(keluar)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_dan_ekspresi() {
        assert!(format_tanggal(Some("dd/mm/yyyy")));
        assert!(!format_tanggal(Some("#,##0.00")));
        assert!(!format_tanggal(Some("\"Tgl\" 0")));
        assert!(format_tanggal(Some("[h]:mm")));
        assert!(!format_tanggal(Some("[Red]0.00")));
        assert_eq!(Ekspresi::baru("1.0+2*3").nilai(), Some(7.0));
        assert_eq!(Ekspresi::baru("-(2.0-5)/2").nilai(), Some(1.5));
        assert_eq!(Ekspresi::baru("1.0--2.0").nilai(), Some(3.0));
        assert_eq!(Ekspresi::baru("1/0").nilai(), None);
        assert_eq!(Ekspresi::baru("2**3").nilai(), Some(8.0));
        assert_eq!(Ekspresi::baru("0.0(2)").nilai(), None);
        assert_eq!(Ekspresi::baru("007").nilai(), None);
        // rekursi & rentang dibatasi (dulu: tumpukan meluap / memori habis)
        for awal in ["(", "-", "2**"] {
            assert_eq!(Ekspresi::baru(&format!("{}1", awal.repeat(200_000))).nilai(), None);
        }
        assert_eq!(Ekspresi::baru(&format!("{}1{}", "(".repeat(40), ")".repeat(40))).nilai(), Some(1.0));
        assert_eq!(Hitung::daftar_sel("A1:ZZZ99999999"), None);
        assert_eq!(Hitung::daftar_sel("A1:B9223372036854775807"), None);
        assert_eq!(Hitung::daftar_sel("A1:B2").unwrap().len(), 4);
        assert_eq!(angka_id(1234567.891, 2), "1.234.567,89");
        assert_eq!(angka_id(-0.5, 0), "-0");
        assert_eq!(geser_rumus("=SUM(A1:B2)+$C$3+D$4", 2, 1), "=SUM(B3:C4)+$C$3+E$4");
        assert_eq!(dari_excel(45000.5, false).unwrap(), "2023-03-15 12:00:00");
        assert_eq!(dari_excel(0.25, false).unwrap(), "06:00:00");
    }

    #[test]
    fn teks_berawalan_sama_dengan_bukan_rumus() {
        let mut wb = rust_xlsxwriter::Workbook::new();
        let ws = wb.add_worksheet();
        ws.write_string(0, 0, "=1111+1111").unwrap();
        ws.write_string(1, 0, "=SUM(A1:ZZZ99999999)").unwrap();
        ws.write_formula(2, 0, "=3333+3333").unwrap();
        let h = xlsx_ke_html(&wb.save_to_buffer().unwrap(), "").unwrap();
        assert!(h.contains("=1111+1111") && h.contains("=SUM(A1:ZZZ99999999)") && h.contains("6.666"));
    }

    #[test]
    fn sumifs_kriteria_perbandingan_pakai_hasil_tersimpan() {
        use rust_xlsxwriter::Formula;
        let mut wb = rust_xlsxwriter::Workbook::new();
        let ws = wb.add_worksheet();
        for (c, n) in [(0u16, 1.0), (1, 2.0)] {
            ws.write_number(0, c, n).unwrap();
            ws.write_number(1, c, 4321.0).unwrap();
        }
        ws.write_formula(2, 0, Formula::new("=SUMIFS(A2:B2,A1:B1,\"<=\"&2)").set_result("8642")).unwrap();
        let h = xlsx_ke_html(&wb.save_to_buffer().unwrap(), "").unwrap();
        assert!(h.contains("8.642"), "kolom s.d bulan ini kosong di pratinjau");
    }
}

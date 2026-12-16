//! Unduhan Excel Portal Industri dengan rust_xlsxwriter — padanan:
//! `routes/industri.py` (DKB SKSHHK, templat set ukuran), `services/dkds_service.py` (DKDS, LMKO),
//! dan `services/industri_form_service.py` (formulir ITCI.FRM.IND.01.09.00 & 01.07.00).
//!
//! Perhitungan memakai RUMUS Excel (`=SUM(..)`, `=COUNT(..)`), bukan angka mati.

use crate::industri::{f, t, Baris};
use rust_xlsxwriter::{
    Color, Format, FormatAlign, FormatBorder, FormatUnderline, Formula, Image, Workbook, Worksheet, XlsxError,
};
use serde_json::Value;
use std::path::PathBuf;

pub use crate::laporan_xlsx::MIME_XLSX;

const NAVY: u32 = 0x1E3A5F;
const TOT: u32 = 0xE0F2F1;
const FV: &str = "#,##0.0000";
const FT: &str = "#,##0.00";

const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober",
    "November", "Desember",
];

/// Margin cetak bawaan openpyxl.
pub fn margin_bawaan(ws: &mut Worksheet) {
    ws.set_margins(0.75, 0.75, 1.0, 1.0, 0.5, 0.5);
}

/// Gaya satu sel (padanan `_c`/`_sel` Python): rata tengah vertikal selalu.
#[derive(Clone)]
pub struct F {
    font: &'static str,
    ukuran: f64,
    tebal: bool,
    miring: bool,
    bawah: bool,
    garis: bool,
    rata: Option<FormatAlign>,
    bungkus: bool,
    angka: Option<&'static str>,
    latar: Option<u32>,
    warna: Option<u32>,
    garis_warna: Option<u32>,
    bawah_sedang: Option<u32>,
    indent: u8,
    atas_sedang: bool,
    sisi: Option<(bool, bool, bool, bool)>,
    /// Gaya laporan seragam (lihat `seragam`): header biru, total kuning, tanpa pita baris.
    lap: bool,
}

impl F {
    pub fn new(font: &'static str, ukuran: f64) -> F {
        F { font, ukuran, tebal: false, miring: false, bawah: false, garis: false, rata: None, bungkus: false, angka: None, latar: None, warna: None, garis_warna: None, bawah_sedang: None, indent: 0, atas_sedang: false, sisi: None, lap: false }
    }
    /// Seperti `new`, tetapi warna disesuaikan ke gaya laporan seragam (acuan: Klaim Penarikan & SIPASHUT):
    /// header 8FAADC berteks hitam, total FFF2CC, tanpa pita baris, font DIN Light.
    pub fn lap(font: &'static str, ukuran: f64) -> F {
        let mut f = F::new(font, ukuran);
        f.lap = true;
        f
    }
    pub fn tebal(mut self) -> F {
        self.tebal = true;
        self
    }
    pub fn miring(mut self) -> F {
        self.miring = true;
        self
    }
    pub fn bawah(mut self) -> F {
        self.bawah = true;
        self
    }
    pub fn garis(mut self) -> F {
        self.garis = true;
        self
    }
    pub fn rata(mut self, r: FormatAlign) -> F {
        self.rata = Some(r);
        self
    }
    pub fn bungkus(mut self) -> F {
        self.bungkus = true;
        self
    }
    pub fn angka(mut self, a: &'static str) -> F {
        self.angka = Some(a);
        self
    }
    pub fn latar(mut self, w: u32) -> F {
        self.latar = Some(w);
        self
    }
    pub fn warna(mut self, w: u32) -> F {
        self.warna = Some(w);
        self
    }
    pub fn garis_warna(mut self, w: u32) -> F {
        self.garis = true;
        self.garis_warna = Some(w);
        self
    }
    /// Indentasi teks (butuh rata kiri/kanan).
    pub fn indent(mut self, n: u8) -> F {
        self.indent = n;
        self
    }
    /// Garis atas sedang hitam.
    pub fn atas_sedang(mut self) -> F {
        self.atas_sedang = true;
        self
    }
    /// Garis tipis hanya pada sisi tertentu (kiri, kanan, atas, bawah).
    pub fn sisi(mut self, kiri: bool, kanan: bool, atas: bool, bawah: bool) -> F {
        self.sisi = Some((kiri, kanan, atas, bawah));
        self
    }
    /// Garis bawah sedang berwarna (judul kolom templat); garis tipis pada sisi lain.
    pub fn bawah_sedang(mut self, w: u32) -> F {
        self.bawah_sedang = Some(w);
        self
    }
    pub fn format(&self) -> Format {
        let (font, latar, warna) = if self.lap { seragam(self.font, self.latar, self.warna) } else { (self.font, self.latar, self.warna) };
        let mut x = Format::new().set_font_name(font).set_font_size(self.ukuran);
        if self.tebal {
            x = x.set_bold();
        }
        if self.miring {
            x = x.set_italic();
        }
        if self.bawah {
            x = x.set_underline(FormatUnderline::Single);
        }
        if let Some(r) = self.rata {
            x = x.set_align(r);
        }
        x = x.set_align(FormatAlign::VerticalCenter);
        if self.bungkus {
            x = x.set_text_wrap();
        }
        if let Some(a) = self.angka {
            x = x.set_num_format(a);
        }
        if let Some(w) = latar {
            x = x.set_background_color(Color::RGB(w));
        }
        if let Some(w) = warna {
            x = x.set_font_color(Color::RGB(w));
        }
        if self.garis {
            x = x.set_border(FormatBorder::Thin);
            if let Some(w) = self.garis_warna {
                x = x.set_border_color(Color::RGB(w));
            }
        }
        if let Some((k, r, a, b)) = self.sisi {
            if k {
                x = x.set_border_left(FormatBorder::Thin);
            }
            if r {
                x = x.set_border_right(FormatBorder::Thin);
            }
            if a {
                x = x.set_border_top(FormatBorder::Thin);
            }
            if b {
                x = x.set_border_bottom(FormatBorder::Thin);
            }
        }
        if self.atas_sedang {
            x = x.set_border_top(FormatBorder::Medium);
        }
        if self.indent > 0 {
            x = x.set_indent(self.indent);
        }
        if let Some(w) = self.bawah_sedang {
            x = x.set_border_bottom(FormatBorder::Medium).set_border_bottom_color(Color::RGB(w));
        }
        x
    }
}

/// Warna gaya laporan seragam. Header gelap berteks putih → biru 8FAADC berteks hitam; total teal/hijau
/// muda → kuning FFF2CC; pita baris selang-seling dibuang; teks berwarna biru tua/teal → hitam.
fn seragam(font: &'static str, latar: Option<u32>, warna: Option<u32>) -> (&'static str, Option<u32>, Option<u32>) {
    const HEADER: u32 = 0x8FAADC;
    const TOTAL: u32 = 0xFFF2CC;
    let gelap = |w: u32| 0.299 * f64::from(w >> 16 & 0xFF) + 0.587 * f64::from(w >> 8 & 0xFF) + 0.114 * f64::from(w & 0xFF) < 140.0;
    let font = if font == "Calibri" { "DIN Light" } else { font };
    let (mut l, mut w) = (latar, warna);
    if let (Some(fl), Some(0xFFFFFF)) = (l, w) {
        if gelap(fl) {
            l = Some(HEADER);
            w = Some(0x000000);
        }
    }
    match l {
        Some(0xE0F2F1 | 0xE8F8F6) => l = Some(TOTAL),
        Some(0xF4F8FC | 0xE8F0FE | 0xF5F7FA | 0xF0FDF9) => l = None,
        _ => {}
    }
    if let Some(0x1E3A5F | 0x1A3A5C | 0x0A3D62 | 0x2D5F8A | 0x0D7A6E | 0x0A7566 | 0x2D6A9F) = w {
        w = Some(0x000000);
    }
    (font, l, w)
}

/// Isi sel: teks, angka, rumus, atau kosong (hanya gaya).
pub enum V<'a> {
    T(&'a str),
    N(f64),
    R(&'a str),
    /// Rumus beserta hasil tersimpannya: Excel tetap menghitung ulang, tetapi penampil yang tidak
    /// menghitung (pratinjau, pratinjau berkas di HP/surel) langsung menampilkan angka yang benar.
    RN(&'a str, f64),
    /// Rumus dengan hasil tersimpan berupa teks (mis. "" untuk persen yang pembaginya nol).
    RT(&'a str, &'a str),
    K,
}

pub fn tulis(ws: &mut Worksheet, r: u32, c: u16, v: V, g: &F) -> Result<(), XlsxError> {
    let fm = g.format();
    match v {
        V::T(s) if s.is_empty() => ws.write_blank(r, c, &fm).map(|_| ()),
        V::T(s) => ws.write_string_with_format(r, c, s, &fm).map(|_| ()),
        V::N(n) => ws.write_number_with_format(r, c, n, &fm).map(|_| ()),
        V::R(rumus) => ws.write_formula_with_format(r, c, rumus, &fm).map(|_| ()),
        V::RN(rumus, n) => ws.write_formula_with_format(r, c, Formula::new(rumus).set_result(hasil_rumus(n)), &fm).map(|_| ()),
        V::RT(rumus, hasil) => ws.write_formula_with_format(r, c, Formula::new(rumus).set_result(hasil), &fm).map(|_| ()),
        V::K => ws.write_blank(r, c, &fm).map(|_| ()),
    }
}

/// Teks hasil tersimpan sebuah rumus (dibulatkan 6 desimal supaya tidak membawa galat biner).
pub fn hasil_rumus(n: f64) -> String {
    let x = (n * 1e6).round() / 1e6;
    if x == 0.0 { "0".to_string() } else { format!("{x}") }
}

/// Huruf kolom Excel dari indeks 0 (0 → A, 26 → AA).
pub fn kol(c: u16) -> String {
    let mut n = c as u32 + 1;
    let mut s = String::new();
    while n > 0 {
        s.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

/// Alamat sel Excel dari baris/kolom 0-based (0,0 → A1).
pub fn alamat(r: u32, c: u16) -> String {
    format!("{}{}", kol(c), r + 1)
}

/// Gabung sel lalu isi sel kiri-atasnya (seluruh sel gabungan mengikuti gaya `g`).
pub fn gabung(ws: &mut Worksheet, r1: u32, c1: u16, r2: u32, c2: u16, v: V, g: &F) -> Result<(), XlsxError> {
    ws.merge_range(r1, c1, r2, c2, "", &g.format())?;
    tulis(ws, r1, c1, v, g)
}

/// `gabung` yang juga menerima rentang satu sel (merge_range satu sel = galat).
pub fn gabung_aman(ws: &mut Worksheet, r1: u32, c1: u16, r2: u32, c2: u16, v: V, g: &F) -> Result<(), XlsxError> {
    if r1 == r2 && c1 == c2 {
        tulis(ws, r1, c1, v, g)
    } else {
        gabung(ws, r1, c1, r2, c2, v, g)
    }
}

/// Baris kop berisi judul di TENGAH halaman + No. Register Dokumen ISO di kolom `reg_awal..=akhir`.
/// Rentang judul simetris terhadap lebar kolom (`dokumen_iso::rentang_tengah`); sel kosong di kiri dan
/// di antara judul–register diberi gaya `kosong` (mis. latar navy pada DKB).
#[allow(clippy::too_many_arguments)]
pub fn kop_judul_register(
    ws: &mut Worksheet, r: u32, lebar: &[f64], reg_awal: u16, akhir: u16,
    judul: &str, g_judul: &F, no_reg: &str, g_reg: &F, kosong: Option<&F>,
) -> Result<(), XlsxError> {
    let (s, e) = crate::dokumen_iso::rentang_tengah(&lebar[..=akhir as usize], reg_awal as usize, 34.0);
    let (s, e) = (s as u16, e as u16);
    if let Some(k) = kosong {
        if s > 0 {
            gabung_aman(ws, r, 0, r, s - 1, V::K, k)?;
        }
        if e + 1 < reg_awal {
            gabung_aman(ws, r, e + 1, r, reg_awal - 1, V::K, k)?;
        }
    }
    gabung_aman(ws, r, s, r, e, V::T(judul), g_judul)?;
    gabung_aman(ws, r, reg_awal, r, akhir, V::T(no_reg), g_reg)
}

pub fn simpan(mut wb: Workbook) -> Result<Vec<u8>, XlsxError> {
    wb.save_to_buffer()
}

/// `_tgl_id`: 2026-10-13 → "13 Oktober 2026"; teks tak terbaca dibiarkan.
pub fn tgl_id(d: Option<&str>) -> String {
    let Some(d) = d.filter(|x| !x.is_empty()) else { return String::new() };
    let awal: String = d.chars().take(10).collect();
    match crate::industri::tgl_iso(&awal) {
        Some(x) => {
            use chrono::Datelike;
            format!("{} {} {}", x.day(), BULAN_ID[x.month() as usize], x.year())
        }
        None => d.to_string(),
    }
}

/// Python `round(x)` (seri → genap).
fn bulat_genap(x: f64) -> f64 {
    x.round_ties_even()
}

// ═══ DKB SKSHHK ══════════════════════════════════════════════

/// `_build_skshhk_excel`: daftar kayu satu SKSHHK; total berupa rumus SUM.
pub fn dkb_xlsx(no_skshhk: &str, rows: &[Baris]) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Daftar Kayu")?;
    margin_bawaan(ws);
    let info = rows.first();
    let hal = |k: &str| info.and_then(|r| t(r, k)).filter(|x| !x.is_empty()).unwrap_or("-").to_string();

    tulis(ws, 0, 0, V::T("DAFTAR KAYU MASUK INDUSTRI"), &F::new("DIN Light", 12.0).tebal().warna(NAVY))?;
    tulis(ws, 1, 0, V::T(crate::industri::INDUSTRI_NAMA), &F::new("DIN Light", 10.0))?;
    tulis(
        ws,
        2,
        0,
        V::T(&format!(
            "No. SKSHHK: {no_skshhk}   |   No. DKB: {}   |   Tanggal: {}",
            hal("no_dkb"),
            info.and_then(|r| r.get("tanggal_skshhk")).map(tgl_atau_iso).filter(|x| !x.is_empty()).unwrap_or_else(|| "-".into())
        )),
        &F::new("DIN Light", 9.0).miring().warna(0x666666),
    )?;

    let judul = ["No", "ID Kayu", "Jenis", "Kelompok", "Sortimen", "Blok/Petak", "Panjang (m)", "Diameter (cm)", "Volume (m³)"];
    let hdr = F::new("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(NAVY).rata(FormatAlign::Center).bungkus().garis_warna(0xC0C0C0);
    for (i, h) in judul.iter().enumerate() {
        tulis(ws, 4, i as u16, V::T(h), &hdr)?;
    }
    let isi = F::new("DIN Light", 9.0).garis_warna(0xC0C0C0);
    let isi_angka = F::new("DIN Light", 9.0).garis_warna(0xC0C0C0).angka(FT).rata(FormatAlign::Right);
    for (i, r) in rows.iter().enumerate() {
        let rn = 5 + i as u32;
        let vol = crate::industri::bulat(angka_baris(r, "volume_jual").unwrap_or(0.0), 4);
        tulis(ws, rn, 0, V::N((i + 1) as f64), &isi)?;
        tulis(ws, rn, 1, V::T(t(r, "id_kayu").unwrap_or("")), &isi)?;
        for (k, kol) in [("jenis", 2u16), ("kelompok_jenis", 3), ("sortimen", 4), ("kode_blok", 5)] {
            tulis(ws, rn, kol, V::T(t(r, k).filter(|x| !x.is_empty()).unwrap_or("-")), &isi)?;
        }
        for (k, kol) in [("panjang_m", 6u16), ("diameter_rata_cm", 7)] {
            match angka_baris(r, k) {
                Some(n) => tulis(ws, rn, kol, V::N(n), &isi_angka)?,
                None => tulis(ws, rn, kol, V::K, &isi_angka)?,
            }
        }
        tulis(ws, rn, 8, V::N(vol), &isi_angka)?;
    }
    let tr = 5 + rows.len() as u32;
    gabung(ws, tr, 0, tr, 7, V::T("TOTAL"), &F::new("DIN Light", 11.0).tebal())?;
    let total = F::new("DIN Light", 11.0).tebal().angka(FT).latar(TOT);
    if rows.is_empty() {
        tulis(ws, tr, 8, V::N(0.0), &total)?;
    } else {
        tulis(ws, tr, 8, V::R(&format!("=SUM(I6:I{})", 5 + rows.len())), &total)?;
    }
    for (i, w) in [5.0, 16.0, 16.0, 12.0, 10.0, 16.0, 11.0, 13.0, 13.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    simpan(wb)
}

/// Nilai kolom sebagai angka (NUMERIC datang sebagai teks, float sebagai angka).
fn angka_baris(r: &Baris, k: &str) -> Option<f64> {
    match r.get(k)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// Tanggal baris (teks HTTP atau ISO) sebagai `str(date)` ISO.
fn tgl_atau_iso(v: &Value) -> String {
    match v {
        Value::String(s) => {
            if let Ok(d) = chrono::NaiveDateTime::parse_from_str(s, "%a, %d %b %Y %H:%M:%S GMT") {
                d.format("%Y-%m-%d").to_string()
            } else {
                s.clone()
            }
        }
        Value::Null => String::new(),
        x => crate::py::str_py(x),
    }
}

// ═══ templat set ukuran hasil produksi ═══════════════════════

type KolomHasil = (&'static str, &'static str, V<'static>);

fn kolom_hasil(jenis: &str) -> Vec<KolomHasil> {
    if jenis == "gergajian" {
        vec![
            ("no_po_ko", "No. Po.KO", V::T("Po-KO/001")),
            ("kelompok_jenis", "Kelompok", V::T("Meranti")),
            ("jenis_kayu", "Jenis Kayu", V::T("Meranti Merah")),
            ("tebal_cm", "Tebal (cm)", V::N(3.0)),
            ("lebar_cm", "Lebar (cm)", V::N(20.0)),
            ("panjang_m", "Panjang (m)", V::N(4.0)),
            ("jumlah_keping", "Keping", V::N(50.0)),
            ("keterangan", "Keterangan", V::T("Contoh, hapus baris ini")),
        ]
    } else {
        vec![
            ("no_po_ko", "No. Po.KO", V::T("Po-KO/001")),
            ("volume_olahan_m3", "Volume (m3)", V::N(12.5)),
            ("berat_ton", "Berat (ton)", V::N(8.4)),
            ("keterangan", "Keterangan", V::T("Contoh, hapus baris ini")),
        ]
    }
}

/// Judul kolom (kunci, label) per jenis, untuk pembaca berkas.
pub fn judul_hasil(jenis: &str) -> Vec<(&'static str, &'static str)> {
    kolom_hasil(jenis).into_iter().map(|(k, l, _)| (k, l)).collect()
}

pub fn templat_hasil_xlsx(jenis: &str) -> Result<Vec<u8>, XlsxError> {
    let kolom = kolom_hasil(jenis);
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Set Ukuran")?;
    margin_bawaan(ws);
    let hdr = F::new("DIN Light", 11.0).tebal().warna(0xFFFFFF).latar(0x0D7A6E).rata(FormatAlign::Center).bungkus().garis_warna(0xCBD5E1);
    let isi = F::new("DIN Light", 10.0).miring().warna(0x6B7280).latar(0xE8F8F6).garis_warna(0xCBD5E1);
    for (i, (_, judul, contoh)) in kolom.iter().enumerate() {
        let i = i as u16;
        tulis(ws, 0, i, V::T(judul), &hdr)?;
        match contoh {
            V::T(s) => tulis(ws, 1, i, V::T(s), &isi)?,
            V::N(n) => tulis(ws, 1, i, V::N(*n), &isi)?,
            _ => {}
        }
        ws.set_column_width(i, (judul.chars().count() as f64 + 6.0).max(14.0))?;
    }
    ws.set_row_height(0, 28)?;
    ws.set_freeze_panes(1, 0)?;

    let ws2 = wb.add_worksheet();
    ws2.set_name("Petunjuk")?;
    margin_bawaan(ws2);
    ws2.set_column_width(0, 24)?;
    ws2.set_column_width(1, 82)?;
    let petunjuk: Vec<(&str, &str)> = if jenis == "gergajian" {
        vec![
            ("PETUNJUK PENGISIAN", ""),
            ("", ""),
            ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
            ("Satu baris", "Satu set ukuran. Boleh berapa pun banyaknya."),
            ("No. Po.KO", "Nomor Po kayu olahan, diisi per set ukuran karena satu kali"),
            ("", "produksi bisa memenuhi lebih dari satu PO. Boleh dikosongkan."),
            ("Kelompok", "Meranti, RC (Rimba Campuran), atau KI (Kayu Indah)."),
            ("Volume", "Tidak perlu diisi; dihitung otomatis dari tebal x lebar x panjang x keping."),
            ("Angka", "Pakai titik atau koma sebagai desimal, keduanya diterima."),
            ("Setelah diunggah", "Isinya masuk ke daftar set ukuran di layar untuk diperiksa dulu,"),
            ("", "baru disimpan lewat tombol Simpan Produksi."),
        ]
    } else {
        vec![
            ("PETUNJUK PENGISIAN", ""),
            ("", ""),
            ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
            ("Satu baris", "Satu set hasil. Volume wajib diisi, berat boleh dikosongkan."),
            ("Angka", "Pakai titik atau koma sebagai desimal, keduanya diterima."),
            ("Setelah diunggah", "Isinya masuk ke daftar di layar untuk diperiksa dulu,"),
            ("", "baru disimpan lewat tombol Simpan Produksi."),
        ]
    };
    for (i, (a, b)) in petunjuk.iter().enumerate() {
        let r = i as u32;
        let ga = F::new("DIN Light", if i == 0 { 11.0 } else { 10.0 }).tebal();
        tulis(ws2, r, 0, V::T(a), &ga)?;
        tulis(ws2, r, 1, V::T(b), &F::new("DIN Light", 10.0))?;
    }
    simpan(wb)
}

// ═══ DKDS & mutasi kayu olahan ═══════════════════════════════

fn jenis_label(j: &str) -> String {
    crate::industri_dok::jenis_label(j)
}

/// `build_dkds_xlsx`: kop, identitas, rincian item, TOTAL berumus.
pub fn dkds_xlsx(head: &Baris, items: &[Baris]) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("DKDS")?;
    margin_bawaan(ws);
    ws.set_screen_gridlines(false);
    const NC: u16 = 10;
    let font = "DIN Light";
    // jenis_dokumen AFKIR (migrasi 0064): kayu olahan afkir dicatat lewat dokumen yang sama
    let afkir = t(head, "jenis_dokumen") == Some("AFKIR");
    let judul = if afkir { "DAFTAR KAYU OLAHAN AFKIR" } else { "DAFTAR KAYU DALAM SKSHHK (DKDS) - KAYU OLAHAN" };
    gabung(ws, 0, 0, 0, NC - 1, V::T(judul), &F::new(font, 12.0).tebal().rata(FormatAlign::Center).warna(NAVY))?;
    gabung(ws, 1, 0, 1, NC - 1, V::T(crate::industri::INDUSTRI_NAMA), &F::new(font, 10.0).rata(FormatAlign::Center))?;

    let ambil = |k: &str| t(head, k).filter(|x| !x.is_empty()).map(String::from);
    let angkut: Vec<String> = ["alat_angkut", "jenis_kendaraan", "identitas_alat_angkut"].iter().filter_map(|k| ambil(k)).collect();
    let angkut = angkut.join(" / ");
    let tgl = head.get("tanggal").map(tgl_atau_iso).filter(|x| !x.is_empty()).unwrap_or_else(|| "-".into());
    let info: Vec<(&str, String)> = vec![
        (if afkir { "No. Dokumen" } else { "No. DKDS" }, ambil("no_dkds").unwrap_or_else(|| "-".into())),
        ("Tanggal", tgl),
        ("No. SKSHHK", ambil("no_skshhk").unwrap_or_else(|| "-".into())),
        ("Penerima", ambil("penerima").unwrap_or_else(|| "-".into())),
        ("Tujuan", ambil("tujuan").unwrap_or_else(|| "-".into())),
        ("Alat Angkut", if angkut.is_empty() { "-".into() } else { angkut }),
        ("Pengemudi", ambil("nama_driver").unwrap_or_else(|| "-".into())),
    ];
    let mut r: u32 = 3;
    for (k, v) in &info {
        tulis(ws, r, 0, V::T(k), &F::new(font, 9.0).tebal())?;
        tulis(ws, r, 2, V::T(&format!(": {v}")), &F::new(font, 9.0))?;
        r += 1;
    }
    r += 1;
    let head_row = ["No", "Jenis Produk", "Kelompok Jenis", "Jenis Kayu", "Tebal (cm)", "Lebar (cm)", "Panjang (m)", "Jml Keping", "Volume (m3)", "Berat (ton)"];
    let hdr = F::new(font, 9.0).tebal().rata(FormatAlign::Center).latar(NAVY).warna(0xFFFFFF).bungkus().garis_warna(0x000000);
    for (i, h) in head_row.iter().enumerate() {
        tulis(ws, r, i as u16, V::T(h), &hdr)?;
    }
    ws.set_row_height(r, 30)?;
    r += 1;
    let first = r;
    let b = F::new(font, 9.0).garis_warna(0x000000);
    for (i, x) in items.iter().enumerate() {
        tulis(ws, r, 0, V::N((i + 1) as f64), &b.clone().rata(FormatAlign::Center))?;
        let jp = t(x, "jenis_produksi").unwrap_or("");
        tulis(ws, r, 1, V::T(&jenis_label(jp)), &b)?;
        tulis(ws, r, 2, V::T(t(x, "kelompok_jenis").filter(|v| !v.is_empty()).unwrap_or("-")), &b)?;
        tulis(ws, r, 3, V::T(t(x, "jenis_kayu").filter(|v| !v.is_empty()).unwrap_or("-")), &b)?;
        let an = b.clone().rata(FormatAlign::Right).angka(FT);
        for (k, kol) in [("tebal_cm", 4u16), ("lebar_cm", 5), ("panjang_m", 6)] {
            match angka_baris(x, k) {
                Some(n) => tulis(ws, r, kol, V::N(n), &an)?,
                None => tulis(ws, r, kol, V::K, &an)?,
            }
        }
        let ai = b.clone().rata(FormatAlign::Right).angka("#,##0");
        match x.get("jumlah_keping").and_then(Value::as_i64) {
            Some(n) => tulis(ws, r, 7, V::N(n as f64), &ai)?,
            None => tulis(ws, r, 7, V::K, &ai)?,
        }
        tulis(ws, r, 8, V::N(angka_baris(x, "volume_m3").unwrap_or(0.0)), &b.clone().rata(FormatAlign::Right).angka(FV))?;
        match angka_baris(x, "berat_ton") {
            Some(n) => tulis(ws, r, 9, V::N(n), &an)?,
            None => tulis(ws, r, 9, V::K, &an)?,
        }
        r += 1;
    }
    let tot = F::new(font, 9.0).tebal().latar(TOT).garis_warna(0x000000);
    tulis(ws, r, 0, V::T("TOTAL"), &tot.clone().rata(FormatAlign::Center))?;
    // sel pengisi mengikuti bawaan `_c` Python: ukuran 10, tidak tebal
    let isi_tot = F::new(font, 10.0).latar(TOT).garis_warna(0x000000);
    for kol in 1..=6u16 {
        tulis(ws, r, kol, V::K, &isi_tot)?;
    }
    for (kol, fmt) in [(7u16, "#,##0"), (8, FV), (9, FT)] {
        let huruf = (b'A' + kol as u8) as char;
        let g = tot.clone().rata(FormatAlign::Right).angka(fmt);
        if r > first {
            tulis(ws, r, kol, V::R(&format!("=SUM({huruf}{}:{huruf}{})", first + 1, r)), &g)?;
        } else {
            tulis(ws, r, kol, V::N(0.0), &g)?;
        }
    }
    r += 3;
    tulis(ws, r, 7, V::T("Dibuat Oleh,"), &F::new(font, 9.0).rata(FormatAlign::Center))?;
    tulis(ws, r + 4, 7, V::T("( ______________________ )"), &F::new(font, 9.0).rata(FormatAlign::Center))?;
    for (i, w) in [5.0, 18.0, 15.0, 16.0, 11.0, 11.0, 12.0, 11.0, 14.0, 12.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    simpan(wb)
}

/// `build_mutasi_xlsx`: LMKO bulanan (saldo akhir = rumus awal + masuk − keluar).
pub fn mutasi_xlsx(data: &Value) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Mutasi Kayu Olahan")?;
    margin_bawaan(ws);
    ws.set_screen_gridlines(false);
    const NC: u16 = 8;
    let font = "DIN Light";
    let bulan = data.get("bulan").and_then(Value::as_i64).unwrap_or(1).clamp(1, 12) as usize;
    let tahun = data.get("tahun").and_then(Value::as_i64).unwrap_or(0);
    gabung(ws, 0, 0, 0, NC - 1, V::T("LAPORAN MUTASI KAYU OLAHAN (LMKO)"), &F::new(font, 12.0).tebal().rata(FormatAlign::Center).warna(NAVY))?;
    gabung(
        ws,
        1,
        0,
        1,
        NC - 1,
        V::T(&format!("{} - Periode {} {}", crate::industri::INDUSTRI_NAMA, BULAN_ID[bulan], tahun)),
        &F::new(font, 10.0).rata(FormatAlign::Center),
    )?;
    let hdr = F::new(font, 9.0).tebal().rata(FormatAlign::Center).latar(NAVY).warna(0xFFFFFF).bungkus().garis_warna(0x000000);
    let head = [
        "No", "Jenis Produk", "Kelompok Jenis", "Saldo Awal (m3)", "Penambahan / Produksi (m3)",
        "Pengurangan / DKDS (m3)", "Saldo Akhir (m3)", "Jml DKDS",
    ];
    let mut r: u32 = 3;
    for (i, h) in head.iter().enumerate() {
        tulis(ws, r, i as u16, V::T(h), &hdr)?;
    }
    ws.set_row_height(r, 30)?;
    r += 1;
    let first = r;
    let rows = data.get("rows").and_then(Value::as_array).cloned().unwrap_or_default();
    let b = F::new(font, 9.0).garis_warna(0x000000);
    let an = b.clone().rata(FormatAlign::Right).angka(FV);
    for (i, x) in rows.iter().enumerate() {
        let x = x.as_object().cloned().unwrap_or_default();
        tulis(ws, r, 0, V::N((i + 1) as f64), &b.clone().rata(FormatAlign::Center))?;
        tulis(ws, r, 1, V::T(t(&x, "jenis_label").unwrap_or("")), &b)?;
        tulis(ws, r, 2, V::T(t(&x, "kelompok").unwrap_or("")), &b)?;
        tulis(ws, r, 3, V::N(f(&x, "saldo_awal")), &an)?;
        tulis(ws, r, 4, V::N(f(&x, "masuk")), &an)?;
        tulis(ws, r, 5, V::N(f(&x, "keluar")), &an)?;
        let rn = r + 1;
        tulis(ws, r, 6, V::R(&format!("=D{rn}+E{rn}-F{rn}")), &an.clone().tebal())?;
        tulis(ws, r, 7, V::N(x.get("n_dkds").and_then(Value::as_f64).unwrap_or(0.0)), &b.clone().rata(FormatAlign::Right).angka("#,##0"))?;
        r += 1;
    }
    let tot = F::new(font, 9.0).tebal().latar(TOT).garis_warna(0x000000);
    tulis(ws, r, 0, V::T("TOTAL"), &tot.clone().rata(FormatAlign::Center))?;
    let isi_tot = F::new(font, 10.0).latar(TOT).garis_warna(0x000000);
    for kol in 1..=2u16 {
        tulis(ws, r, kol, V::K, &isi_tot)?;
    }
    for kol in 3..=7u16 {
        let huruf = (b'A' + kol as u8) as char;
        let g = tot.clone().rata(FormatAlign::Right).angka(if kol < 7 { FV } else { "#,##0" });
        if r > first {
            tulis(ws, r, kol, V::R(&format!("=SUM({huruf}{}:{huruf}{})", first + 1, r)), &g)?;
        } else {
            tulis(ws, r, kol, V::N(0.0), &g)?;
        }
    }
    for (i, w) in [5.0, 20.0, 16.0, 16.0, 20.0, 20.0, 16.0, 11.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    simpan(wb)
}

// ═══ formulir cetak ══════════════════════════════════════════

fn logo_lengkap() -> PathBuf {
    crate::lokasi::dir_assets().join("logo_itci_lengkap.png")
}

/// Gambar yang tampil tepat `lebar_px` × `tinggi_px` pada 96 dpi (rust_xlsxwriter menskalakan
/// ukuran dengan DPI berkas: dikompensasi). `None` = berkas hilang/tak terbaca (mis. pointer LFS di
/// CI): logo & tanda tangan hanya hiasan, jadi laporan tetap dibuat tanpa gambar.
pub(crate) fn gambar(p: &std::path::Path, lebar_px: u32, tinggi_px: u32) -> Option<Image> {
    if !p.exists() {
        return None;
    }
    let Ok(dasar) = Image::new(p) else {
        eprintln!("Gambar tidak terbaca, laporan tanpa gambar: {}", p.display());
        return None;
    };
    let (dw, dh) = (dasar.width_dpi(), dasar.height_dpi());
    Some(dasar.set_width((lebar_px as f64 * dw / 96.0).round() as u32).set_height((tinggi_px as f64 * dh / 96.0).round() as u32))
}

/// Logo tampil tepat `lebar_px` × `tinggi_px` (96 dpi), digeser `gx`/`gy` piksel dari pojok sel.
pub(crate) fn pasang_logo(ws: &mut Worksheet, baris: u32, kol: u16, lebar_px: u32, tinggi_px: u32, gx: u32, gy: u32) -> Result<(), XlsxError> {
    if let Some(img) = gambar(&logo_lengkap(), lebar_px, tinggi_px) {
        ws.insert_image_with_offset(baris, kol, &img, gx, gy)?;
    }
    Ok(())
}

fn teks_atau_kosong(v: Option<&str>) -> V<'_> {
    match v.filter(|x| !x.is_empty()) {
        Some(s) => V::T(s),
        None => V::K,
    }
}

fn halaman(jumlah: usize, per: usize) -> usize {
    if jumlah == 0 { 1 } else { (jumlah + per - 1) / per }
}

fn atur_cetak(ws: &mut Worksheet, akhir_baris: u32, awal_kol: u16, akhir_kol: u16, awal_baris: u32) -> Result<(), XlsxError> {
    ws.set_print_area(awal_baris, awal_kol, akhir_baris, akhir_kol)?;
    ws.set_portrait();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    Ok(())
}

/// Baris laporan harian: nomor kayu, jenis, keterangan.
pub struct BarisKb {
    pub nomor_kayu: String,
    pub jenis: String,
    pub keterangan: String,
}

const P_BARIS_DATA: usize = 38;
const P_PER_HALAMAN: usize = P_BARIS_DATA * 2;

/// `buat_penggunaan_kb_xlsx`: ITCI.FRM.IND.01.09.00.
pub fn penggunaan_kb_xlsx(
    tanggal: &str,
    rows: &[BarisKb],
    ganis: Option<&Baris>,
    judul_tambahan: &str,
    iso: &crate::dokumen_iso::Dok,
) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Penggunaan BB")?;
    margin_bawaan(ws);
    for (i, w) in [2.14, 6.43, 15.0, 19.0, 21.57, 2.71, 2.14, 6.43, 15.0, 19.0, 21.57, 2.71].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let dl = F::new("DIN Light", 11.0);
    let tgl = tgl_id(Some(tanggal));
    let nama_ganis = ganis.and_then(|g| t(g, "nama")).filter(|x| !x.is_empty()).unwrap_or("Nama GANISPH").to_string();
    let no_reg = ganis.and_then(|g| t(g, "no_reg")).filter(|x| !x.is_empty()).unwrap_or(".....................").to_string();
    let jabatan_ganis = ganis.and_then(|g| t(g, "jabatan")).filter(|x| !x.is_empty()).unwrap_or("GANISPH PKB").to_string();

    let total = rows.len();
    let hal = halaman(total, P_PER_HALAMAN);
    let dua_kolom = total > P_BARIS_DATA;
    let per_kolom = if total == 0 { 1 } else if !dua_kolom { total } else { P_BARIS_DATA };
    let pangkal: Vec<u16> = if dua_kolom { vec![1, 7] } else { vec![1] };
    let per_halaman = per_kolom * pangkal.len();
    let blok = (8 + per_kolom + 8) as u32;

    let mut baris_akhir = 0u32;
    let mut breaks: Vec<u32> = Vec::new();
    for h in 0..hal {
        let o = h as u32 * blok;
        if !iso.no_register.is_empty() {
            tulis(ws, o, if dua_kolom { 10 } else { 4 }, V::T(&iso.no_register), &dl.clone().rata(FormatAlign::Right))?;
        }
        pasang_logo(ws, o, 1, 196, 76, 0, 4)?;

        let tabel_awal = o + 8; // baris 0-based dari Excel o+9
        let tabel_akhir = tabel_awal + per_kolom as u32 - 1;
        let ttd_jabatan = tabel_akhir + 2;
        let ttd_nama = tabel_akhir + 7;

        for &pk in &pangkal {
            let mut judul = "LAPORAN HARIAN PENGGUNAAN KAYU BULAT".to_string();
            if !judul_tambahan.is_empty() {
                judul.push_str(" - ");
                judul.push_str(judul_tambahan);
            }
            gabung(ws, o + 4, pk, o + 4, pk + 3, V::T(&judul), &F::new("DIN", 11.0).tebal().rata(FormatAlign::Center))?;
            tulis(ws, o + 6, pk, V::T(&format!("Tanggal : {tgl}")), &dl)?;
            ws.set_row_height(o + 7, 20.45)?;
            for (ki, teks) in ["No.", "Nomor Kayu", "Jenis Kayu", "Keterangan"].iter().enumerate() {
                tulis(ws, o + 7, pk + ki as u16, V::T(teks), &F::new("DIN", 11.0).tebal().rata(FormatAlign::Center).garis())?;
            }
            tulis(ws, ttd_jabatan, pk + 3, V::T(&jabatan_ganis), &F::new("DIN", 11.0).tebal().rata(FormatAlign::Center))?;
            tulis(ws, ttd_nama, pk + 3, V::T(&nama_ganis), &dl.clone().rata(FormatAlign::Center).bawah())?;
            tulis(ws, ttd_nama + 1, pk + 3, V::T(&format!("No. Reg. {no_reg}")), &dl.clone().rata(FormatAlign::Center))?;
        }

        let awal = h * per_halaman;
        for i in 0..per_halaman {
            let kiri = i < per_kolom;
            let pk: u16 = if kiri { 1 } else { 7 };
            if !dua_kolom && !kiri {
                break;
            }
            let baris = tabel_awal + (if kiri { i } else { i - per_kolom }) as u32;
            ws.set_row_height(baris, 22.15)?;
            let idx = awal + i;
            let r = rows.get(idx);
            let tb = dl.clone().tebal().rata(FormatAlign::Center).garis();
            match r {
                Some(_) => tulis(ws, baris, pk, V::N((idx + 1) as f64), &tb)?,
                None => tulis(ws, baris, pk, V::K, &tb)?,
            }
            let isi_t = |ws: &mut Worksheet, kol: u16, v: Option<&str>, g: &F| -> Result<(), XlsxError> {
                match v.filter(|x| !x.is_empty()) {
                    Some(s) => tulis(ws, baris, kol, V::T(s), g),
                    None => tulis(ws, baris, kol, V::K, g),
                }
            };
            isi_t(ws, pk + 1, r.map(|x| x.nomor_kayu.as_str()), &tb)?;
            isi_t(ws, pk + 2, r.map(|x| x.jenis.as_str()), &dl.clone().rata(FormatAlign::Center).garis())?;
            isi_t(ws, pk + 3, r.map(|x| x.keterangan.as_str()), &dl.clone().rata(FormatAlign::Left).garis())?;
        }
        baris_akhir = ttd_nama + 1;
        if h + 1 < hal {
            breaks.push(o + blok);
        }
    }
    if !breaks.is_empty() {
        ws.set_page_breaks(&breaks)?;
    }
    atur_cetak(ws, baris_akhir, 0, if dua_kolom { 11 } else { 5 }, 0)?;
    simpan(wb)
}

/// Info kop daftar kayu diterima.
pub struct InfoTerima {
    pub no_skshhk: String,
    pub tanggal_skshhk: Option<String>,
    pub lokasi: String,
    pub nomor_ba: String,
    pub tanggal_ba: Option<String>,
    pub pengirim: String,
}

/// Baris kayu diterima.
pub struct BarisTerima {
    pub jenis: String,
    pub kelompok: String,
    pub id_barcode: String,
    pub panjang_m: Option<f64>,
    pub diameter: Option<f64>,
    pub volume_m3: Option<f64>,
    pub keterangan: String,
}

const D_BARIS_BLOK: u32 = 67;
const D_BARIS_DATA: usize = 45;

/// `buat_kayu_diterima_xlsx`: ITCI.FRM.IND.01.07.00.
pub fn kayu_diterima_xlsx(
    info: &InfoTerima,
    rows: &[BarisTerima],
    ganis: Option<&Baris>,
    staff_nama: Option<&str>,
    staff_jabatan: Option<&str>,
    staff_reg: Option<&str>,
    iso: &crate::dokumen_iso::Dok,
) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Daftar Kayu Terima")?;
    margin_bawaan(ws);
    for (i, w) in [3.33, 1.0, 8.89, 15.33, 3.33, 20.0, 19.11, 17.66, 16.66, 15.66, 6.33, 3.66, 8.0, 24.55].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let dl = F::new("DIN Light", 11.0);
    let nama_ganis = ganis.and_then(|g| t(g, "nama")).filter(|x| !x.is_empty()).unwrap_or("Nama GANISPH").to_string();
    let no_reg = ganis.and_then(|g| t(g, "no_reg")).filter(|x| !x.is_empty()).unwrap_or(".....................").to_string();
    let pengirim = if info.pengirim.is_empty() { "CV. / PT ........................".to_string() } else { info.pengirim.clone() };
    let staff = staff_nama.filter(|x| !x.is_empty()).unwrap_or("Nama").to_string();
    let jabatan_staff = staff_jabatan.filter(|x| !x.is_empty()).unwrap_or("Staff Lapangan").to_string();
    let jabatan_ganis = ganis.and_then(|g| t(g, "jabatan")).filter(|x| !x.is_empty()).unwrap_or("GANISPH PKB").to_string();

    let total = rows.len();
    let hal = halaman(total, D_BARIS_DATA);
    let grand_vol: f64 = rows.iter().map(|r| r.volume_m3.unwrap_or(0.0)).sum();
    let garis = dl.clone().garis();
    let mut breaks: Vec<u32> = Vec::new();

    for h in 0..hal {
        let o = h as u32 * D_BARIS_BLOK; // offset baris; baris Excel = o + n → indeks 0-based o + n - 1
        ws.set_row_height(o + 1, 22)?;
        ws.set_row_height(o + 2, 22)?;
        ws.set_row_height(o + 3, 20.4)?;
        ws.set_row_height(o + 4, 20.4)?;

        gabung(ws, o + 1, 2, o + 4, 5, V::K, &garis)?;
        pasang_logo(ws, o + 1, 2, 225, 87, 10, 11)?;

        gabung(ws, o + 1, 6, o + 2, 9, V::T("PT ITCI KARTIKA UTAMA"), &F::new("DIN", 14.0).tebal().rata(FormatAlign::Center).garis())?;
        gabung(ws, o + 3, 6, o + 3, 9, V::T("DAFTAR KAYU DITERIMA DAN DIPERIKSA"), &F::new("DIN", 12.0).tebal().rata(FormatAlign::Center).garis())?;
        let nomor = if info.nomor_ba.is_empty() { "...........................".to_string() } else { info.nomor_ba.clone() };
        let tgl_ba = {
            let x = tgl_id(info.tanggal_ba.as_deref());
            if x.is_empty() { "..........................".to_string() } else { x }
        };
        gabung(ws, o + 4, 6, o + 4, 9, V::T(&format!("Nomor : {nomor}          Tanggal : {tgl_ba}")), &dl.clone().rata(FormatAlign::Center).garis())?;

        // kop ISO dari Master → Dokumen ISO (revisi angka tetap ditulis sebagai angka)
        let terbit = iso.tgl_terbit.map(crate::dokumen_iso::tgl_panjang).unwrap_or_default();
        let tgl_revisi = iso.tgl_revisi.map(crate::dokumen_iso::tgl_panjang).unwrap_or_default();
        let revisi = match iso.revisi.as_deref() {
            Some(r) if r.parse::<f64>().is_ok() && !r.starts_with('0') || r == "0" => V::N(r.parse::<f64>().unwrap_or(0.0)),
            Some(r) => V::T(r),
            None => V::T(""),
        };
        let kop_kanan: [(&str, V); 4] = [
            ("Nomor", V::T(&iso.no_register)),
            ("Tanggal Terbit", V::T(&terbit)),
            ("Revisi", revisi),
            ("Tanggal Revisi", V::T(&tgl_revisi)),
        ];
        for (i, (label, nilai)) in kop_kanan.into_iter().enumerate() {
            let r = o + 1 + i as u32;
            gabung(ws, r, 10, r, 12, V::T(label), &dl.clone().rata(FormatAlign::Left).garis())?;
            tulis(ws, r, 13, nilai, &dl.clone().rata(FormatAlign::Left).garis())?;
        }

        // keterangan dokumen
        gabung(ws, o + 6, 2, o + 6, 3, V::T("Nomor & Tgl SKSKB"), &dl.clone().rata(FormatAlign::Left))?;
        tulis(ws, o + 6, 4, V::T(":"), &dl.clone().rata(FormatAlign::Center))?;
        let sk = if info.no_skshhk.is_empty() { "-".to_string() } else { info.no_skshhk.clone() };
        let tgl_sk = tgl_id(info.tanggal_skshhk.as_deref());
        tulis(ws, o + 6, 5, V::T(&format!("{sk}{}", if tgl_sk.is_empty() { String::new() } else { format!("  /  {tgl_sk}") })), &dl.clone().rata(FormatAlign::Left))?;
        gabung(ws, o + 7, 2, o + 7, 3, V::T("Lokasi Pemeriksaan"), &dl.clone().rata(FormatAlign::Left))?;
        tulis(ws, o + 7, 4, V::T(":"), &dl.clone().rata(FormatAlign::Center))?;
        tulis(ws, o + 7, 5, V::T(if info.lokasi.is_empty() { "-" } else { &info.lokasi }), &dl.clone().rata(FormatAlign::Left))?;
        if hal > 1 {
            tulis(ws, o + 7, 13, V::T(&format!("Halaman {} dari {hal}", h + 1)), &dl.clone().rata(FormatAlign::Right))?;
        }

        // kepala tabel (baris 10-11)
        ws.set_row_height(o + 9, 21.0)?;
        ws.set_row_height(o + 10, 27.6)?;
        let hdr = dl.clone().rata(FormatAlign::Center).garis();
        let hdrw = hdr.clone().bungkus();
        gabung(ws, o + 9, 2, o + 10, 2, V::T("No"), &hdr)?;
        gabung(ws, o + 9, 3, o + 10, 4, V::T("Jenis Kayu"), &hdrw)?;
        gabung(ws, o + 9, 5, o + 10, 5, V::T("Kelompok Jenis"), &hdrw)?;
        gabung(ws, o + 9, 6, o + 10, 7, V::T("Nomor Batang\n(Id Barcode)"), &hdrw)?;
        gabung(ws, o + 9, 8, o + 9, 12, V::T("Berdasarkan Fisik Diterima"), &hdr)?;
        tulis(ws, o + 10, 8, V::T("Panjang\n(M)"), &hdrw)?;
        tulis(ws, o + 10, 9, V::T("Diameter\n(Cm)"), &hdrw)?;
        gabung(ws, o + 10, 10, o + 10, 12, V::T("Volume\n(M3)"), &hdrw)?;
        gabung(ws, o + 9, 13, o + 10, 13, V::T("Keterangan"), &hdrw)?;

        // isi tabel
        let awal = h * D_BARIS_DATA;
        for i in 0..D_BARIS_DATA {
            let baris = o + 11 + i as u32;
            let idx = awal + i;
            let r = rows.get(idx);
            let c = dl.clone().rata(FormatAlign::Center).garis();
            match r {
                Some(_) => tulis(ws, baris, 2, V::N((idx + 1) as f64), &c)?,
                None => tulis(ws, baris, 2, V::K, &c)?,
            }
            gabung(ws, baris, 3, baris, 4, teks_atau_kosong(r.map(|x| x.jenis.as_str())), &c)?;
            tulis(ws, baris, 5, match r { Some(x) => V::T(nama_kelompok(&x.kelompok)), None => V::K }, &c)?;
            gabung(ws, baris, 6, baris, 7, teks_atau_kosong(r.map(|x| x.id_barcode.as_str())), &c)?;
            match r.and_then(|x| x.panjang_m) {
                Some(n) => tulis(ws, baris, 8, V::N(n), &c.clone().angka("0.00"))?,
                None => tulis(ws, baris, 8, V::K, &c.clone().angka("0.00"))?,
            }
            match r.and_then(|x| x.diameter) {
                Some(n) => tulis(ws, baris, 9, V::N(bulat_genap(n)), &c.clone().angka("0"))?,
                None => tulis(ws, baris, 9, V::K, &c.clone().angka("0"))?,
            }
            match r.and_then(|x| x.volume_m3) {
                Some(n) => gabung(ws, baris, 10, baris, 12, V::N(crate::py::bulat2(n)), &c.clone().angka("0.00"))?,
                None => gabung(ws, baris, 10, baris, 12, V::K, &c.clone().angka("0.00"))?,
            }
            let ket = dl.clone().rata(FormatAlign::Left).garis();
            match r.map(|x| x.keterangan.as_str()).filter(|x| !x.is_empty()) {
                Some(s) => tulis(ws, baris, 13, V::T(s), &ket)?,
                None => tulis(ws, baris, 13, V::K, &ket)?,
            }
        }

        // baris Jumlah (rumus SUM / COUNT atas baris data halaman ini)
        let jr = o + 56;
        let (b1, b2) = (o + 12, o + 56); // baris Excel data pertama & terakhir
        gabung(ws, jr, 2, jr, 4, V::T(if hal == 1 { "Jumlah" } else { "Jumlah halaman ini" }), &hdr)?;
        tulis(ws, jr, 5, V::K, &hdr)?;
        gabung(ws, jr, 6, jr, 7, V::R(&format!("=COUNT(C{b1}:C{b2})&\" batang\"")), &hdr)?;
        tulis(ws, jr, 8, V::K, &hdr)?;
        tulis(ws, jr, 9, V::K, &hdr)?;
        gabung(ws, jr, 10, jr, 12, V::R(&format!("=SUM(K{b1}:K{b2})")), &hdr.clone().tebal().angka("0.00"))?;
        let ket_jml = if hal > 1 && h + 1 == hal {
            Some(format!("Jumlah seluruhnya: {} m³ / {} batang", format!("{:.2}", grand_vol).replace('.', ","), total))
        } else {
            None
        };
        match ket_jml {
            Some(s) => tulis(ws, jr, 13, V::T(&s), &dl.clone().rata(FormatAlign::Left).garis())?,
            None => tulis(ws, jr, 13, V::K, &dl.clone().rata(FormatAlign::Left).garis())?,
        }

        // tanda tangan
        let tebal_c = dl.clone().tebal().rata(FormatAlign::Center);
        tulis(ws, o + 59, 5, V::T(&pengirim), &tebal_c)?;
        tulis(ws, o + 59, 9, V::T("PT ITCI Kartika Utama"), &tebal_c)?;
        tulis(ws, o + 60, 5, V::T(&jabatan_staff), &dl.clone().rata(FormatAlign::Center))?;
        tulis(ws, o + 60, 9, V::T(&jabatan_ganis), &dl.clone().rata(FormatAlign::Center))?;
        tulis(ws, o + 65, 5, V::T(&staff), &dl.clone().rata(FormatAlign::Center).bawah())?;
        tulis(ws, o + 65, 9, V::T(&nama_ganis), &dl.clone().rata(FormatAlign::Center).bawah())?;
        tulis(ws, o + 66, 9, V::T(&format!("No. Reg. {no_reg}")), &dl.clone().rata(FormatAlign::Center))?;
        if let Some(reg) = staff_reg.filter(|x| !x.is_empty()) {
            tulis(ws, o + 66, 5, V::T(&format!("No. Reg. {reg}")), &dl.clone().rata(FormatAlign::Center))?;
        }
        if h + 1 < hal {
            breaks.push(o + D_BARIS_BLOK);
        }
    }
    if !breaks.is_empty() {
        ws.set_page_breaks(&breaks)?;
    }
    atur_cetak(ws, hal as u32 * D_BARIS_BLOK - 1, 2, 13, 1)?;
    simpan(wb)
}

/// `nama_kelompok`: kode kelompok → nama yang dicetak.
pub fn nama_kelompok(k: &str) -> &str {
    match k.trim() {
        "" => "-",
        "RC" => "Rimba Campuran",
        "KI" => "Kayu Indah",
        "MR" | "Meranti" => "Meranti",
        x => x,
    }
}

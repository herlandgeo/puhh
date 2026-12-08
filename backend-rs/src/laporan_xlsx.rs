//! Unduhan Excel dengan rust_xlsxwriter, padanan `services/klaim_excel_service.py`.
//!
//! Layout, format angka, dan pengaturan cetak mengikuti layanan Flask. Nomor urut dan
//! baris Total tetap RUMUS Excel (`=1+A6`, `=SUM(..)`, `=COUNT(..)`), bukan angka mati.
//! Baris dan kolom di sini memakai nomor 1-based seperti Excel, supaya rumus mudah dicek.

use crate::py::bulat2;
use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Image, Workbook, Worksheet, XlsxError};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::PathBuf;

pub const MIME_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const FONT: &str = "DIN Light";
const FMT_INT: &str = "_-* #,##0_-;\\-* #,##0_-;_-* \"-\"_-;_-@_-";
const FMT_VOL: &str = "_-* #,##0.00_-;\\-* #,##0.00_-;_-* \"-\"??_-;_-@_-";
const C_HEADER: u32 = 0x8FAADC;
const C_TOTAL: u32 = 0xFFF2CC;
const C_ABU: u32 = 0x666666;
const PERUSAHAAN: &str = "PT ITCI KARTIKA UTAMA";
pub const JUDUL_KLAIM: &str = "DAFTAR KAYU BULAT";
pub const JUDUL_BELUM_KLAIM: &str = "DAFTAR KAYU BELUM KLAIM PEMBAYARAN PENARIKAN";

// baris (1-based): kop logo, judul, keterangan, judul kolom, data
const R_LOGO: u32 = 1;
const R_JUDUL: u32 = 2;
const R_INFO: u32 = 3;
const R_HDR: u32 = 5;
const R_DATA: u32 = 6;

/// No · Blok/Petak · ID Barcode · No. Pohon · Jenis · Volume (m³) · Keterangan
const KOLOM: [(&str, f64); 7] = [
    ("No", 12.0),
    ("Blok / Petak", 30.0),
    ("ID Barcode", 30.0),
    ("No. Pohon", 11.0),
    ("Jenis", 20.0),
    ("Volume (m³)", 13.0),
    ("Keterangan", 34.0),
];

/// Logo 2,22 × 2,22 cm pada 96 dpi (sama dengan `round(cm * 96 / 2.54)` Python): 84 px.
const LOGO_LEBAR: u32 = 84;
const LOGO_TINGGI: u32 = 84;

pub(crate) fn logo_path() -> PathBuf {
    crate::lokasi::dir_assets().join("logo_itci.png")
}

/// Gaya satu sel: ukuran, tebal, perataan, format angka, isi latar, dan garis.
#[derive(Clone, Copy)]
struct Gaya {
    ukuran: f64,
    tebal: bool,
    rata: Option<FormatAlign>,
    angka: Option<&'static str>,
    latar: Option<u32>,
    bungkus: bool,
    garis: bool,
    warna: Option<u32>,
    miring: bool,
}

impl Gaya {
    fn new(ukuran: f64) -> Gaya {
        Gaya { ukuran, tebal: false, rata: None, angka: None, latar: None, bungkus: false, garis: true, warna: None, miring: false }
    }
    fn tebal(mut self) -> Gaya {
        self.tebal = true;
        self
    }
    fn rata(mut self, r: FormatAlign) -> Gaya {
        self.rata = Some(r);
        self
    }
    fn angka(mut self, f: &'static str) -> Gaya {
        self.angka = Some(f);
        self
    }
    fn latar(mut self, w: u32) -> Gaya {
        self.latar = Some(w);
        self
    }
    fn bungkus(mut self) -> Gaya {
        self.bungkus = true;
        self
    }
    fn tanpa_garis(mut self) -> Gaya {
        self.garis = false;
        self
    }
    fn warna(mut self, w: u32) -> Gaya {
        self.warna = Some(w);
        self
    }
    fn miring(mut self) -> Gaya {
        self.miring = true;
        self
    }

    fn format(self) -> Format {
        let mut f = Format::new().set_font_name(FONT).set_font_size(self.ukuran);
        if self.tebal {
            f = f.set_bold();
        }
        if self.miring {
            f = f.set_italic();
        }
        if let Some(r) = self.rata {
            f = f.set_align(r);
        }
        // sel teks di tabel dan kop rata tengah secara vertikal, seperti `_c` Python
        f = f.set_align(FormatAlign::VerticalCenter);
        if self.bungkus {
            f = f.set_text_wrap();
        }
        if let Some(a) = self.angka {
            f = f.set_num_format(a);
        }
        if let Some(w) = self.latar {
            f = f.set_background_color(Color::RGB(w));
        }
        if let Some(w) = self.warna {
            f = f.set_font_color(Color::RGB(w));
        }
        if self.garis {
            f = f
                .set_border(FormatBorder::Thin)
                .set_border_color(Color::Black);
        }
        f
    }
}

fn teks_baris(x: &Map<String, Value>, k: &str) -> String {
    x.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}

/// `_nama_sheet`: nama tab dari blok & petak, tanpa karakter terlarang, maks 31, unik.
pub fn nama_sheet(blok: &str, petak: &str, dipakai: &mut HashSet<String>) -> String {
    let gabung: Vec<&str> = [blok, petak].into_iter().filter(|s| !s.is_empty()).collect();
    let mut dasar = if gabung.is_empty() { "Tanpa Petak".to_string() } else { gabung.join(" ") };
    dasar = dasar
        .chars()
        .map(|c| if "[]:*?/\\".contains(c) { '-' } else { c })
        .take(31)
        .collect();
    let mut nama = dasar.clone();
    let mut n = 2;
    while dipakai.contains(&nama.to_lowercase()) {
        let akhiran = format!(" ({n})");
        let potong: String = dasar.chars().take(31 - akhiran.chars().count()).collect();
        nama = format!("{potong}{akhiran}");
        n += 1;
    }
    dipakai.insert(nama.to_lowercase());
    nama
}

/// Logo di sel A1, tampil tepat LOGO_LEBAR x LOGO_TINGGI piksel (2,22 cm pada 96 dpi).
/// rust_xlsxwriter menskalakan ukuran logis dengan DPI gambar (96/dpi): dikompensasi.
pub(crate) fn pasang_logo(ws: &mut Worksheet) -> Result<(), XlsxError> {
    let logo = logo_path();
    if !logo.exists() {
        return Ok(()); // seperti Flask: logo hilang tidak menggagalkan laporan
    }
    let dasar = Image::new(&logo)?;
    let (dpi_w, dpi_h) = (dasar.width_dpi(), dasar.height_dpi());
    let img = dasar
        .set_width((LOGO_LEBAR as f64 * dpi_w / 96.0).round() as u32)
        .set_height((LOGO_TINGGI as f64 * dpi_h / 96.0).round() as u32);
    ws.insert_image(0, 0, &img)?;
    Ok(())
}

/// `_tulis_sheet`: satu sheet = satu petak (atau sheet kosong bila tanpa data).
fn tulis_sheet(ws: &mut Worksheet, rows: &[&Map<String, Value>], info: &str, judul: &str, tgl: &str) -> Result<(), XlsxError> {
    ws.set_screen_gridlines(false);

    // ── kop ──────────────────────────────────────────────
    pasang_logo(ws)?;
    ws.set_row_height(R_LOGO - 1, 64)?;
    ws.merge_range(R_LOGO - 1, 1, R_LOGO - 1, 4, PERUSAHAAN, &Gaya::new(12.0).tebal().rata(FormatAlign::Left).tanpa_garis().format())?;

    ws.merge_range(R_JUDUL - 1, 0, R_JUDUL - 1, 6, judul, &Gaya::new(10.0).tebal().rata(FormatAlign::Center).tanpa_garis().format())?;

    let mut keterangan = format!("Dicetak: {tgl}");
    if !info.is_empty() {
        keterangan.push_str(&format!("  |  Filter: {info}"));
    }
    ws.merge_range(R_INFO - 1, 0, R_INFO - 1, 6, &keterangan, &Gaya::new(8.0).rata(FormatAlign::Center).warna(C_ABU).tanpa_garis().format())?;

    // ── judul kolom ──────────────────────────────────────
    ws.set_row_height(R_HDR - 1, 26)?;
    for (i, (teks, lebar)) in KOLOM.iter().enumerate() {
        let f = Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(C_HEADER).format();
        ws.write_string_with_format(R_HDR - 1, i as u16, *teks, &f)?;
        ws.set_column_width(i as u16, *lebar)?;
    }

    // ── isi: nomor urut dan kolom angka per baris ─────────
    let mut r = R_DATA;
    for (i, x) in rows.iter().enumerate() {
        let r0 = r - 1;
        let kiri = Gaya::new(9.0).rata(FormatAlign::Right);
        if i == 0 {
            ws.write_number_with_format(r0, 0, 1.0, &kiri.format())?;
        } else {
            ws.write_formula_with_format(r0, 0, format!("=1+A{}", r - 1).as_str(), &kiri.format())?;
        }

        let blok_petak: Vec<String> = [teks_baris(x, "kode_blok"), teks_baris(x, "petak")]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect();
        let blok_petak = if blok_petak.is_empty() { "-".to_string() } else { blok_petak.join(" / ") };
        ws.write_string_with_format(r0, 1, &blok_petak, &Gaya::new(9.0).format())?;

        let id = {
            let b = teks_baris(x, "id_barcode");
            if b.is_empty() { teks_baris(x, "id_kayu") } else { b }
        };
        ws.write_string_with_format(r0, 2, &id, &Gaya::new(9.0).format())?;

        match x.get("no_pohon") {
            Some(Value::Number(n)) => {
                let v = n.as_f64().unwrap_or(0.0);
                ws.write_number_with_format(r0, 3, v, &Gaya::new(9.0).rata(FormatAlign::Right).angka(FMT_INT).format())?;
            }
            Some(Value::String(t)) if !t.is_empty() => {
                ws.write_string_with_format(r0, 3, t, &Gaya::new(9.0).rata(FormatAlign::Right).angka(FMT_INT).format())?;
            }
            _ => {
                ws.write_blank(r0, 3, &Gaya::new(9.0).rata(FormatAlign::Right).angka(FMT_INT).format())?;
            }
        }

        let jenis = teks_baris(x, "jenis");
        ws.write_string_with_format(r0, 4, &jenis, &Gaya::new(9.0).format())?;

        let volume = bulat2(x.get("volume_m3").and_then(Value::as_f64).unwrap_or(0.0));
        ws.write_number_with_format(r0, 5, volume, &Gaya::new(9.0).rata(FormatAlign::Right).angka(FMT_VOL).format())?;

        let ket = teks_baris(x, "keterangan");
        if ket.is_empty() {
            ws.write_blank(r0, 6, &Gaya::new(9.0).format())?;
        } else {
            ws.write_string_with_format(r0, 6, &ket, &Gaya::new(9.0).format())?;
        }
        r += 1;
    }

    // ── baris total: rumus COUNT dan SUM ─────────────────
    let awal = R_DATA;
    let akhir = r - 1;
    let total = Gaya::new(9.0).tebal().latar(C_TOTAL);
    let r0 = r - 1;
    ws.write_string_with_format(r0, 0, "Total", &total.rata(FormatAlign::Center).format())?;
    for col in [1u16, 2, 4, 6] {
        // sel kosong di baris Total memakai ukuran bawaan `_c` Python (10), bukan 9
        ws.write_blank(r0, col, &Gaya::new(10.0).tebal().latar(C_TOTAL).format())?;
    }
    let kanan = Gaya::new(9.0).tebal().rata(FormatAlign::Right).latar(C_TOTAL);
    if rows.is_empty() {
        ws.write_number_with_format(r0, 3, 0.0, &kanan.angka(FMT_INT).format())?;
        ws.write_number_with_format(r0, 5, 0.0, &kanan.angka(FMT_VOL).format())?;
    } else {
        ws.write_formula_with_format(r0, 3, format!("=COUNT(D{awal}:D{akhir})").as_str(), &kanan.angka(FMT_INT).format())?;
        ws.write_formula_with_format(r0, 5, format!("=SUM(F{awal}:F{akhir})").as_str(), &kanan.angka(FMT_VOL).format())?;
    }

    // ── tampilan & cetak (setara `cetak_penuh` + freeze panes) ─
    ws.set_freeze_panes(R_DATA - 1, 0)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, r0, 6)?;
    ws.set_repeat_rows(R_HDR - 1, R_HDR - 1)?;
    Ok(())
}

/// Buku kerja klaim: satu sheet per (blok, petak) dalam urutan kemunculan data.
pub fn klaim_xlsx(rows: &[Map<String, Value>], info: &str, judul: &str, tgl: &str) -> Result<Vec<u8>, XlsxError> {
    let mut urut: Vec<((String, String), Vec<&Map<String, Value>>)> = Vec::new();
    for x in rows {
        let kunci = (teks_baris(x, "kode_blok"), teks_baris(x, "petak"));
        match urut.iter_mut().find(|(k, _)| *k == kunci) {
            Some((_, isi)) => isi.push(x),
            None => urut.push((kunci, vec![x])),
        }
    }

    let mut wb = Workbook::new();
    let mut dipakai = HashSet::new();
    if urut.is_empty() {
        let ws = wb.add_worksheet();
        ws.set_name("Klaim Penarikan")?;
        tulis_sheet(ws, &[], info, judul, tgl)?;
    } else {
        for ((blok, petak), isi) in &urut {
            let ws = wb.add_worksheet();
            ws.set_name(nama_sheet(blok, petak, &mut dipakai))?;
            tulis_sheet(ws, isi, info, judul, tgl)?;
        }
    }
    wb.save_to_buffer()
}

// ── rekap penarikan & pengukuran (`services/penarikan_rekap_service.py`) ─────

const REKAP_LEBAR: [f64; 10] = [12.0, 11.0, 13.0, 13.0, 14.0, 13.0, 30.0, 16.0, 14.0, 14.0];
const REKAP_JUDUL: &str = "REKAPITULASI PENARIKAN DAN PENGUKURAN KAYU BULAT";
const KOTA: &str = "Kenangan";
const C_PENARIKAN: u32 = 0xFFF2CC;
const BLN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
// baris (1-based): logo, judul, judul kolom 1 dan 2, data
const RK_LOGO: u32 = 1;
const RK_JUDUL: u32 = 2;
const RK_H1: u32 = 5;
const RK_H2: u32 = 6;
const RK_DATA: u32 = 7;
const RK_NCOL: u16 = 10;

/// `nama_periode`: "2026-07" → "Juli 2026"; bentuk lain dikembalikan apa adanya.
pub fn nama_periode(periode: &str) -> String {
    let bagian: Vec<&str> = periode.split('-').collect();
    if bagian.len() == 2 {
        if let Ok(b) = bagian[1].trim().parse::<usize>() {
            if b < BLN_ID.len() {
                return format!("{} {}", BLN_ID[b], bagian[0]);
            }
        }
    }
    if periode.is_empty() { "-".to_string() } else { periode.to_string() }
}

/// `_nama_sheet`: nama tab aman (tanpa karakter terlarang, maks 31, unik dengan akhiran `-n`).
fn nama_sheet_rekap(teks: &str, dipakai: &mut HashSet<String>) -> String {
    let mut nama: String = teks.chars().map(|c| if "[]:*?/\\".contains(c) { '-' } else { c }).collect();
    nama = nama.trim().chars().take(31).collect();
    if nama.is_empty() {
        nama = "Rekap".to_string();
    }
    let asli = nama.clone();
    let mut n = 2;
    while dipakai.contains(&nama.to_lowercase()) {
        let sfx = format!("-{n}");
        let potong: String = asli.chars().take(31 - sfx.chars().count()).collect();
        nama = format!("{potong}{sfx}");
        n += 1;
    }
    dipakai.insert(nama.to_lowercase());
    nama
}

fn angka_baris(x: &Map<String, Value>, k: &str) -> Option<f64> {
    x.get(k).and_then(Value::as_f64)
}

/// Judul kolom bertingkat: gabungan sel dengan gaya judul penuh.
fn sel_header(ws: &mut Worksheet, r1: u32, c1: u16, r2: u32, c2: u16, teks: &str, fill: u32) -> Result<(), XlsxError> {
    let f = Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(fill).format();
    if r1 == r2 && c1 == c2 {
        ws.write_string_with_format(r1 - 1, c1 - 1, teks, &f)?;
    } else {
        ws.merge_range(r1 - 1, c1 - 1, r2 - 1, c2 - 1, teks, &f)?;
    }
    Ok(())
}

/// Satu sheet rekap: kop, judul kolom, satu baris per petak, total (SUM), catatan, tanda tangan.
fn tulis_rekap(
    ws: &mut Worksheet,
    periode: &str,
    kode_blok: &str,
    rows: &[&Map<String, Value>],
    dibuat: &Map<String, Value>,
    diperiksa: &Map<String, Value>,
    info: &str,
    tgl_ind: &str,
) -> Result<(), XlsxError> {
    // ── kop ──────────────────────────────────────────────
    pasang_logo(ws)?;
    ws.set_row_height(RK_LOGO - 1, 64)?;
    ws.merge_range(RK_LOGO - 1, 1, RK_LOGO - 1, 5, PERUSAHAAN, &Gaya::new(12.0).tebal().rata(FormatAlign::Left).tanpa_garis().format())?;
    ws.merge_range(RK_JUDUL - 1, 0, RK_JUDUL - 1, RK_NCOL - 1, REKAP_JUDUL, &Gaya::new(10.0).tebal().rata(FormatAlign::Center).tanpa_garis().format())?;
    ws.merge_range(
        RK_JUDUL,
        0,
        RK_JUDUL,
        RK_NCOL - 1,
        &format!("Periode klaim {}  |  {}", nama_periode(periode), kode_blok),
        &Gaya::new(9.0).tebal().rata(FormatAlign::Center).tanpa_garis().format(),
    )?;
    if !info.is_empty() {
        ws.merge_range(
            RK_JUDUL + 1,
            0,
            RK_JUDUL + 1,
            RK_NCOL - 1,
            &format!("Filter: {info}"),
            &Gaya::new(8.0).rata(FormatAlign::Center).tanpa_garis().format(),
        )?;
    }

    // ── judul kolom ──────────────────────────────────────
    ws.set_row_height(RK_H1 - 1, 30)?;
    sel_header(ws, RK_H1, 1, RK_H2, 1, "NO", C_HEADER)?;
    sel_header(ws, RK_H1, 2, RK_H2, 2, "PETAK", C_HEADER)?;
    sel_header(ws, RK_H1, 3, RK_H1, 6, "DIKLAIM", C_HEADER)?;
    for (kol, teks) in [(3u16, "(Pohon)"), (4, "(Batang)"), (5, "(Volume m³)"), (6, "Bucking\n(Batang)")] {
        ws.write_string_with_format(RK_H2 - 1, kol - 1, teks, &Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(C_HEADER).format())?;
    }
    sel_header(ws, RK_H1, 7, RK_H2, 7, "KONTRAKTOR", C_HEADER)?;
    let fp = Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(C_PENARIKAN).format();
    ws.write_string_with_format(RK_H1 - 1, 7, "LAPORAN PENARIKAN", &fp)?;
    ws.write_string_with_format(RK_H2 - 1, 7, "(Pohon)", &fp)?;
    sel_header(ws, RK_H1, 9, RK_H2, 9, "KLAIM S.D. PERIODE (Pohon)", C_HEADER)?;
    sel_header(ws, RK_H1, 10, RK_H2, 10, "SELISIH (Pohon)", C_HEADER)?;

    // ── isi: satu baris per petak ────────────────────────
    let kanan = |ang: &'static str| Gaya::new(9.0).rata(FormatAlign::Right).angka(ang);
    let mut r = RK_DATA;
    for (i, x) in rows.iter().enumerate() {
        let r0 = r - 1;
        if i == 0 {
            ws.write_number_with_format(r0, 0, 1.0, &Gaya::new(9.0).rata(FormatAlign::Right).format())?;
        } else {
            ws.write_formula_with_format(r0, 0, format!("=1+A{}", r - 1).as_str(), &Gaya::new(9.0).rata(FormatAlign::Right).format())?;
        }
        ws.write_string_with_format(r0, 1, &teks_baris(x, "petak"), &Gaya::new(9.0).format())?;
        // `x.get(k) or None`: nol dan kosong ditulis sebagai sel kosong
        let angka_atau_kosong = |ws: &mut Worksheet, kol: u16, v: Option<f64>, fmt: &'static str| -> Result<(), XlsxError> {
            match v.filter(|n| *n != 0.0) {
                Some(n) => ws.write_number_with_format(r0, kol, n, &kanan(fmt).format()).map(|_| ()),
                None => ws.write_blank(r0, kol, &kanan(fmt).format()).map(|_| ()),
            }
        };
        angka_atau_kosong(ws, 2, angka_baris(x, "klaim_pohon"), FMT_INT)?;
        angka_atau_kosong(ws, 3, angka_baris(x, "klaim_batang"), FMT_INT)?;
        angka_atau_kosong(ws, 4, angka_baris(x, "klaim_volume").map(bulat2), FMT_VOL)?;
        angka_atau_kosong(ws, 5, angka_baris(x, "bucking_batang"), FMT_INT)?;
        let ktr = teks_baris(x, "kontraktor");
        if ktr.is_empty() {
            ws.write_blank(r0, 6, &Gaya::new(9.0).format())?;
        } else {
            ws.write_string_with_format(r0, 6, &ktr, &Gaya::new(9.0).format())?;
        }
        // Laporan Penarikan: nilai apa adanya (nol tetap tertulis), kosong bila belum diinput
        let tarik = angka_baris(x, "tarik_pohon");
        let f_tarik = kanan(FMT_INT).latar(C_PENARIKAN).format();
        match tarik {
            Some(n) => ws.write_number_with_format(r0, 7, n, &f_tarik)?,
            None => ws.write_blank(r0, 7, &f_tarik)?,
        };
        // kumulatif (nilai) = penarikan - selisih; selisih dihitung rumus dari dua kolom ini
        let selisih = angka_baris(x, "selisih_pohon");
        match (tarik, selisih) {
            (Some(t), Some(s)) => ws.write_number_with_format(r0, 8, t - s, &kanan(FMT_INT).format())?,
            _ => ws.write_blank(r0, 8, &kanan(FMT_INT).format())?,
        };
        ws.write_formula_with_format(r0, 9, format!("=IF(H{r}=\"\",\"\",H{r}-I{r})").as_str(), &kanan(FMT_INT).format())?;
        r += 1;
    }

    // ── baris total: SUM tiap kolom angka ────────────────
    let (awal, akhir) = (RK_DATA, r - 1);
    let rt0 = r - 1;
    ws.merge_range(rt0, 0, rt0, 1, "Total", &Gaya::new(9.0).tebal().rata(FormatAlign::Center).format())?;
    for (kol, fmt, warna) in [
        (3u16, FMT_INT, None),
        (4, FMT_INT, None),
        (5, FMT_VOL, None),
        (6, FMT_INT, None),
        (8, FMT_INT, Some(C_PENARIKAN)),
        (9, FMT_INT, None),
        (10, FMT_INT, None),
    ] {
        let huruf = (b'A' + (kol - 1) as u8) as char;
        let mut g = Gaya::new(9.0).tebal().rata(FormatAlign::Right).angka(fmt);
        if let Some(w) = warna {
            g = g.latar(w);
        }
        if rows.is_empty() {
            ws.write_number_with_format(rt0, kol - 1, 0.0, &g.format())?;
        } else {
            ws.write_formula_with_format(rt0, kol - 1, format!("=SUM({huruf}{awal}:{huruf}{akhir})").as_str(), &g.format())?;
        }
    }
    ws.write_blank(rt0, 6, &Gaya::new(10.0).tebal().format())?;

    // ── catatan ──────────────────────────────────────────
    let mut r = r + 2;
    for teks in [
        "Hanya batang yang sudah diklaim pembayarannya pada periode ini. Pohon dihitung sekali walau dibucking menjadi beberapa batang.",
        "Selisih = Laporan Penarikan - pohon yang sudah diklaim sampai periode ini (kumulatif); kosong bila data penarikan petak belum diinput.",
    ] {
        ws.merge_range(r - 1, 0, r - 1, RK_NCOL - 1, teks, &Gaya::new(8.0).warna(C_ABU).tanpa_garis().format())?;
        r += 1;
    }

    // ── tanda tangan ─────────────────────────────────────
    let t = r + 1;
    let tengah = |ukuran: f64| Gaya::new(ukuran).rata(FormatAlign::Center).tanpa_garis().format();
    ws.write_string_with_format(t - 1, 2, &format!("{KOTA}, {tgl_ind}"), &tengah(9.0))?;
    ws.write_string_with_format(t, 2, "Dibuat Oleh,", &tengah(9.0))?;
    ws.write_string_with_format(t, 6, "Diperiksa Oleh,", &tengah(9.0))?;
    ws.write_string_with_format(t + 1, 2, &teks_baris(dibuat, "jabatan"), &tengah(9.0))?;
    ws.write_string_with_format(t + 1, 6, &teks_baris(diperiksa, "jabatan"), &tengah(9.0))?;
    // nama di baris (T+6, 1-based) = indeks 0-based t+5; No. Register satu baris di bawahnya
    let r_nama = t + 5;
    let mut baris_akhir = r_nama;
    for (kol, org) in [(2u16, dibuat), (6u16, diperiksa)] {
        ws.write_string_with_format(
            r_nama,
            kol,
            &teks_baris(org, "nama"),
            &Gaya::new(9.0).tebal().rata(FormatAlign::Center).tanpa_garis().format(),
        )?;
        let reg = teks_baris(org, "no_reg");
        if !reg.is_empty() {
            ws.write_string_with_format(r_nama + 1, kol, &format!("No. Register : {reg}"), &tengah(8.0))?;
            baris_akhir = r_nama + 1;
        }
    }

    // ── tampilan & cetak ─────────────────────────────────
    for (i, lebar) in REKAP_LEBAR.iter().enumerate() {
        ws.set_column_width(i as u16, *lebar)?;
    }
    ws.set_screen_gridlines(false);
    ws.set_freeze_panes(RK_DATA - 1, 2)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, baris_akhir, RK_NCOL - 1)?;
    ws.set_repeat_rows(RK_H1 - 1, RK_H2 - 1)?;
    Ok(())
}

/// Buku kerja rekap: satu sheet per (periode klaim, blok), urut sesuai data.
pub fn rekap_xlsx(
    rows: &[Map<String, Value>],
    dibuat: &Map<String, Value>,
    diperiksa: &Map<String, Value>,
    info: &str,
    tgl_ind: &str,
) -> Result<Vec<u8>, XlsxError> {
    let mut urut: Vec<((String, String), Vec<&Map<String, Value>>)> = Vec::new();
    for x in rows {
        let periode = match teks_baris(x, "periode") {
            t if t.is_empty() => "-".to_string(),
            t => t,
        };
        let blok = match teks_baris(x, "kode_blok") {
            t if t.is_empty() => "(Tanpa blok)".to_string(),
            t => t,
        };
        let kunci = (periode, blok);
        match urut.iter_mut().find(|(k, _)| *k == kunci) {
            Some((_, isi)) => isi.push(x),
            None => urut.push((kunci, vec![x])),
        }
    }

    let mut wb = Workbook::new();
    let mut dipakai = HashSet::new();
    if urut.is_empty() {
        let ws = wb.add_worksheet();
        ws.set_name("Rekap")?;
        tulis_rekap(ws, "-", "-", &[], dibuat, diperiksa, info, tgl_ind)?;
    } else {
        for ((periode, blok), isi) in &urut {
            let ws = wb.add_worksheet();
            ws.set_name(nama_sheet_rekap(&format!("{periode} {blok}"), &mut dipakai))?;
            tulis_rekap(ws, periode, blok, isi, dibuat, diperiksa, info, tgl_ind)?;
        }
    }
    wb.save_to_buffer()
}

/// "5 Februari 2026" (hari tanpa nol di depan), seperti `_tgl_indonesia`.
pub fn tgl_indonesia(d: chrono::NaiveDate) -> String {
    use chrono::Datelike;
    format!("{} {} {}", d.day(), BLN_ID[d.month() as usize], d.year())
}

// ── neraca petak (`services/neraca_excel_service.py`) ────────────────────────

const NR_JUDUL: &str = "NERACA PETAK - RENCANA, LHC, PENARIKAN & PENGUKURAN";
const NR_RENCANA: u32 = 0xFFF2CC;
const NR_LHC: u32 = 0xDDEBF7;
const NR_PENARIKAN: u32 = 0xFCE4D6;
const NR_PENGUKURAN: u32 = 0xC6E0B4;
const NR_SELISIH: u32 = 0xF2F2F2;
const FMT_PST: &str = "0.0%";
const NR_NCOL: u16 = 19;

/// (judul kelompok, judul kolom, kunci data, lebar, format, warna)
struct Kol {
    grup: &'static str,
    judul: &'static str,
    kunci: Option<&'static str>,
    lebar: f64,
    fmt: Option<&'static str>,
    warna: Option<u32>,
}

const fn kol(grup: &'static str, judul: &'static str, kunci: Option<&'static str>, lebar: f64, fmt: Option<&'static str>, warna: Option<u32>) -> Kol {
    Kol { grup, judul, kunci, lebar, fmt, warna }
}

const KOLOM_NR: [Kol; 19] = [
    kol("", "NO", None, 6.0, None, None),
    kol("", "PETAK", Some("petak"), 11.0, None, None),
    kol("RENCANA OPERASIONAL", "Luas (ha)", Some("luas_ha"), 10.0, Some(FMT_VOL), Some(NR_RENCANA)),
    kol("RENCANA OPERASIONAL", "Pohon", Some("ren_pohon"), 9.0, Some(FMT_INT), Some(NR_RENCANA)),
    kol("RENCANA OPERASIONAL", "Volume", Some("ren_vol"), 11.0, Some(FMT_VOL), Some(NR_RENCANA)),
    kol("LHC (per barcode)", "Pohon", Some("lhc_pohon"), 9.0, Some(FMT_INT), Some(NR_LHC)),
    kol("LHC (per barcode)", "Volume", Some("lhc_vol"), 11.0, Some(FMT_VOL), Some(NR_LHC)),
    kol("LAPANGAN", "Tebang", Some("tebang_pohon"), 9.0, Some(FMT_INT), Some(NR_PENARIKAN)),
    kol("LAPANGAN", "Tarik", Some("tarik_pohon"), 9.0, Some(FMT_INT), Some(NR_PENARIKAN)),
    kol("HASIL PENGUKURAN", "Batang", Some("ukur_batang"), 9.0, Some(FMT_INT), Some(NR_PENGUKURAN)),
    kol("HASIL PENGUKURAN", "Pohon", Some("ukur_pohon"), 9.0, Some(FMT_INT), Some(NR_PENGUKURAN)),
    kol("HASIL PENGUKURAN", "Potongan", Some("potongan"), 10.0, Some(FMT_INT), Some(NR_PENGUKURAN)),
    kol("HASIL PENGUKURAN", "Volume", Some("ukur_vol"), 11.0, Some(FMT_VOL), Some(NR_PENGUKURAN)),
    kol("", "TIDAK\nDIUKUR", Some("tdk_pohon"), 9.0, Some(FMT_INT), Some(NR_PENGUKURAN)),
    kol("SELISIH", "Lapangan", None, 10.0, Some(FMT_INT), Some(NR_SELISIH)),
    kol("SELISIH", "Tebang", None, 9.0, Some(FMT_INT), Some(NR_SELISIH)),
    kol("SELISIH", "Rencana", None, 9.0, Some(FMT_INT), Some(NR_SELISIH)),
    kol("SELISIH", "% Volume", None, 10.0, Some(FMT_PST), Some(NR_SELISIH)),
    kol("", "STATUS", Some("status"), 14.0, None, None),
];

fn warna_status(status: &str) -> Option<u32> {
    match status {
        "OK" => Some(0xC6EFCE),
        "PERIKSA" => Some(0xFFEB9C),
        "LEBIH" => Some(0xFFC7CE),
        "DATA KURANG" => Some(0xE7E6E6),
        "BELUM MULAI" => Some(0xDDEBF7),
        _ => None,
    }
}

/// Huruf kolom Excel dari nomor 1-based (A..Z cukup untuk 19 kolom).
fn huruf(c: u16) -> char {
    (b'A' + (c - 1) as u8) as char
}

/// Buku kerja neraca: satu sheet "Neraca Petak". Kolom selisih dan total adalah rumus.
pub fn neraca_xlsx(rows: &[Map<String, Value>], info: &str, tgl: &str) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Neraca Petak")?;
    ws.set_screen_gridlines(false);

    // ── kop ──────────────────────────────────────────────
    // logo 2,22 cm menutupi kolom A dan meluber ke B, jadi nama perusahaan mulai kolom C
    pasang_logo(ws)?;
    ws.set_row_height(0, 64)?;
    ws.merge_range(0, 2, 0, 6, PERUSAHAAN, &Gaya::new(12.0).tebal().tanpa_garis().format())?;
    ws.merge_range(1, 0, 1, NR_NCOL - 1, NR_JUDUL, &Gaya::new(10.0).tebal().rata(FormatAlign::Center).tanpa_garis().format())?;
    let mut ket = format!("Dicetak: {tgl}");
    if !info.is_empty() {
        ket.push_str(&format!("  |  {info}"));
    }
    ws.merge_range(2, 0, 2, NR_NCOL - 1, &ket, &Gaya::new(8.0).rata(FormatAlign::Center).warna(C_ABU).tanpa_garis().format())?;

    // ── judul kolom: kelompok digabung mendatar, kolom tanpa kelompok menurun ──
    const H1: u32 = 5;
    const H2: u32 = 6;
    const DATA: u32 = 7;
    ws.set_row_height(H1 - 1, 26)?;
    ws.set_row_height(H2 - 1, 24)?;
    let hdr = Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(C_HEADER).format();
    let mut i: u16 = 1;
    while i <= NR_NCOL {
        let k = &KOLOM_NR[(i - 1) as usize];
        if k.grup.is_empty() {
            ws.merge_range(H1 - 1, i - 1, H2 - 1, i - 1, k.judul, &hdr)?;
            i += 1;
            continue;
        }
        let mut j = i;
        while j < NR_NCOL && KOLOM_NR[j as usize].grup == k.grup {
            j += 1;
        }
        if j > i {
            ws.merge_range(H1 - 1, i - 1, H1 - 1, j - 1, k.grup, &hdr)?;
        } else {
            ws.write_string_with_format(H1 - 1, i - 1, k.grup, &hdr)?;
        }
        for c in i..=j {
            let kk = &KOLOM_NR[(c - 1) as usize];
            let f = Gaya::new(9.0).tebal().rata(FormatAlign::Center).bungkus().latar(kk.warna.unwrap_or(C_HEADER)).format();
            ws.write_string_with_format(H2 - 1, c - 1, kk.judul, &f)?;
        }
        i = j + 1;
    }
    for (c, k) in KOLOM_NR.iter().enumerate() {
        ws.set_column_width(c as u16, k.lebar)?;
    }

    // ── isi: satu baris per petak ────────────────────────
    let mut r = DATA;
    for (idx, x) in rows.iter().enumerate() {
        let r0 = r - 1;
        let no = Gaya::new(9.0).rata(FormatAlign::Right).format();
        if idx == 0 {
            ws.write_number_with_format(r0, 0, 1.0, &no)?;
        } else {
            ws.write_formula_with_format(r0, 0, format!("=1+A{}", r - 1).as_str(), &no)?;
        }
        for c in 2..=NR_NCOL {
            let k = &KOLOM_NR[(c - 1) as usize];
            let Some(kunci) = k.kunci else { continue };
            match kunci {
                "status" => {
                    let st = x.get("status").and_then(Value::as_str);
                    let mut g = Gaya::new(9.0).tebal().rata(FormatAlign::Center);
                    if let Some(w) = st.and_then(warna_status) {
                        g = g.latar(w);
                    }
                    match st {
                        Some(t) => ws.write_string_with_format(r0, c - 1, t, &g.format())?,
                        None => ws.write_blank(r0, c - 1, &g.format())?,
                    };
                }
                "petak" => {
                    ws.write_string_with_format(r0, c - 1, &teks_baris(x, "petak"), &Gaya::new(9.0).format())?;
                }
                _ => {
                    // nol pada kolom angka dibiarkan kosong supaya baris yang belum ada datanya
                    // tidak terbaca sebagai benar-benar nol
                    let mut g = Gaya::new(9.0).rata(FormatAlign::Right).angka(k.fmt.unwrap_or(FMT_INT));
                    if let Some(w) = k.warna {
                        g = g.latar(w);
                    }
                    match x.get(kunci).and_then(Value::as_f64).filter(|n| *n != 0.0) {
                        Some(n) => ws.write_number_with_format(r0, c - 1, n, &g.format())?,
                        None => ws.write_blank(r0, c - 1, &g.format())?,
                    };
                }
            }
        }
        // kolom selisih sebagai rumus; kosong bila pembandingnya belum ada
        let sel = |ang: &'static str| Gaya::new(9.0).rata(FormatAlign::Right).angka(ang).latar(NR_SELISIH).format();
        ws.write_formula_with_format(r0, 14, format!("=IF(I{r}=\"\",\"\",I{r}-K{r}-N{r})").as_str(), &sel(FMT_INT))?;
        ws.write_formula_with_format(r0, 15, format!("=IF(OR(I{r}=\"\",H{r}=\"\"),\"\",I{r}-H{r})").as_str(), &sel(FMT_INT))?;
        ws.write_formula_with_format(r0, 16, format!("=IF(OR(I{r}=\"\",D{r}=\"\"),\"\",I{r}-D{r})").as_str(), &sel(FMT_INT))?;
        ws.write_formula_with_format(r0, 17, format!("=IF(E{r}=\"\",\"\",M{r}/E{r})").as_str(), &sel(FMT_PST))?;
        r += 1;
    }

    // ── baris total ──────────────────────────────────────
    let (awal, akhir) = (DATA, r - 1);
    let rt0 = r - 1;
    ws.merge_range(rt0, 0, rt0, 1, "Total", &Gaya::new(9.0).tebal().rata(FormatAlign::Center).format())?;
    for c in 3..=14u16 {
        let k = &KOLOM_NR[(c - 1) as usize];
        let mut g = Gaya::new(9.0).tebal().rata(FormatAlign::Right).angka(k.fmt.unwrap_or(FMT_INT));
        if let Some(w) = k.warna {
            g = g.latar(w);
        }
        if rows.is_empty() {
            ws.write_number_with_format(rt0, c - 1, 0.0, &g.format())?;
        } else {
            let h = huruf(c);
            ws.write_formula_with_format(rt0, c - 1, format!("=SUM({h}{awal}:{h}{akhir})").as_str(), &g.format())?;
        }
    }
    let tsel = |ang: &'static str| Gaya::new(9.0).tebal().rata(FormatAlign::Right).angka(ang).latar(NR_SELISIH).format();
    if rows.is_empty() {
        for (col, ang) in [(14u16, FMT_INT), (15, FMT_INT), (16, FMT_INT), (17, FMT_PST)] {
            ws.write_number_with_format(rt0, col, 0.0, &tsel(ang))?;
        }
    } else {
        ws.write_formula_with_format(rt0, 14, format!("=I{r}-K{r}-N{r}").as_str(), &tsel(FMT_INT))?;
        ws.write_formula_with_format(rt0, 15, format!("=I{r}-H{r}").as_str(), &tsel(FMT_INT))?;
        ws.write_formula_with_format(rt0, 16, format!("=I{r}-D{r}").as_str(), &tsel(FMT_INT))?;
        ws.write_formula_with_format(rt0, 17, format!("=IF(E{r}=0,\"\",M{r}/E{r})").as_str(), &tsel(FMT_PST))?;
    }
    ws.write_blank(rt0, 18, &Gaya::new(10.0).tebal().format())?;

    // ── keterangan ───────────────────────────────────────
    let mut r = r + 2;
    for teks in [
        "Pohon pada Hasil Pengukuran dihitung dari ID Barcode induk yang unik, bukan jumlah batang: satu pohon yang dibucking menjadi beberapa batang.",
        "LHC dicocokkan lewat ID Barcode lalu diikat ke petak data pengukuran, karena LHC tidak memakai anak petak.",
        "Rencana diambil dari Rencana Operasional tahun terpilih. Petak yang rencananya belum ada bertanda DATA KURANG.",
        "Selisih Lapangan = Tarik - Pohon ukur - Tidak diukur. Angka positif berarti ada pohon ditarik yang belum berkas.",
    ] {
        ws.merge_range(r - 1, 0, r - 1, NR_NCOL - 1, teks, &Gaya::new(8.0).warna(C_ABU).tanpa_garis().format())?;
        r += 1;
    }

    // ── tampilan & cetak ─────────────────────────────────
    ws.set_freeze_panes(DATA - 1, 2)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, r - 2, NR_NCOL - 1)?;
    ws.set_repeat_rows(H1 - 1, H2 - 1)?;
    wb.save_to_buffer()
}

// ── ekspor pengukuran (`routes/pengukuran.py::export_pengukuran`) ────────────

const FMT_ANGKA2: &str = "#,##0.00;-#,##0.00;\"-\"";
const PG_HEADER: u32 = 0x8FAADC;
const PG_TURQUOISE: u32 = 0x000000;
const PG_TOTAL: u32 = 0xFFF2CC;
const PG_NCOL: u16 = 21;

/// (judul kolom, lebar)
const KOLOM_PG: [(&str, f64); 21] = [
    ("No", 4.0),
    ("ID Batang", 16.0),
    ("Tgl Ukur", 12.0),
    ("Blok RKT", 26.0),
    ("Petak", 7.0),
    ("TPn", 12.0),
    ("No Pohon", 8.0),
    ("Jenis", 18.0),
    ("Kelompok", 10.0),
    ("ID Barcode", 18.0),
    ("Panjang (m)", 10.0),
    ("D.Pangkal\n(cm)", 11.0),
    ("D.Ujung\n(cm)", 11.0),
    ("D.Rata\n(cm)", 11.0),
    ("Volume\n(m³)", 11.0),
    ("Kel. Diameter", 13.0),
    ("GR (m³)", 9.0),
    ("% GR", 7.0),
    ("Vol GR\n(m³)", 10.0),
    ("Kontraktor", 28.0),
    ("Keterangan", 20.0),
];

/// Tulis string, atau sel kosong ber-gaya bila kosong (Python menulis "" yang terbaca kosong).
fn tulis_teks(ws: &mut Worksheet, r: u32, c: u16, teks: &str, f: &Format) -> Result<(), XlsxError> {
    if teks.is_empty() {
        ws.write_blank(r, c, f)?;
    } else {
        ws.write_string_with_format(r, c, teks, f)?;
    }
    Ok(())
}

/// Buku kerja "Pengukuran": kop 4 baris, judul kolom, satu baris per batang, TOTAL (rumus SUM).
pub fn pengukuran_xlsx(rows: &[Map<String, Value>], info: &str, tgl: &str) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Pengukuran")?;

    // ── kop (baris 1-4 digabung A..T) ────────────────────
    ws.merge_range(0, 0, 0, PG_NCOL - 1, "DAFTAR KAYU BULAT PENGUKURAN", &Gaya::new(12.0).tebal().warna(0x000000).tanpa_garis().format())?;
    ws.merge_range(1, 0, 1, PG_NCOL - 1, "PT. ITCI KARTIKA UTAMA", &Gaya::new(10.0).tebal().warna(0x000000).tanpa_garis().format())?;
    ws.merge_range(
        2,
        0,
        2,
        PG_NCOL - 1,
        &format!("Dicetak: {tgl}  |  Filter: {info}"),
        &Gaya::new(9.0).miring().warna(C_ABU).tanpa_garis().format(),
    )?;
    ws.merge_range(3, 0, 3, PG_NCOL - 1, &format!("Total: {} batang", rows.len()), &Gaya::new(9.0).warna(0x444444).tanpa_garis().format())?;
    ws.set_row_height(0, 20)?;

    // ── judul kolom (baris 5) ────────────────────────────
    let hdr = Gaya::new(9.0).tebal().latar(PG_HEADER).rata(FormatAlign::Center).bungkus().format();
    for (i, (teks, lebar)) in KOLOM_PG.iter().enumerate() {
        ws.write_string_with_format(4, i as u16, *teks, &hdr)?;
        ws.set_column_width(i as u16, *lebar)?;
    }
    ws.set_row_height(4, 32)?;

    // ── isi ──────────────────────────────────────────────
    let kanan = Gaya::new(9.0).rata(FormatAlign::Right).angka(FMT_ANGKA2);
    let angka_atau_kosong = |ws: &mut Worksheet, r0: u32, c: u16, v: Option<f64>, g: Gaya| -> Result<(), XlsxError> {
        match v {
            Some(n) => ws.write_number_with_format(r0, c, n, &g.format()).map(|_| ()),
            None => ws.write_blank(r0, c, &g.format()).map(|_| ()),
        }
    };
    for (idx, x) in rows.iter().enumerate() {
        let r0 = (idx + 5) as u32;
        let tengah = Gaya::new(9.0).rata(FormatAlign::Center);
        ws.write_number_with_format(r0, 0, (idx + 1) as f64, &tengah.format())?;
        tulis_teks(ws, r0, 1, &teks_baris(x, "id_kayu"), &Gaya::new(9.0).tebal().warna(PG_TURQUOISE).format())?;
        let biasa = Gaya::new(9.0).format();
        tulis_teks(ws, r0, 2, &teks_baris(x, "tanggal_pengukuran"), &biasa)?;
        tulis_teks(ws, r0, 3, &teks_baris(x, "kode_blok"), &biasa)?;
        tulis_teks(ws, r0, 4, &teks_baris(x, "petak"), &biasa)?;
        tulis_teks(ws, r0, 5, &teks_baris(x, "kode_tpn"), &biasa)?;
        tulis_teks(ws, r0, 6, &teks_baris(x, "no_pohon"), &tengah.format())?;
        tulis_teks(ws, r0, 7, &teks_baris(x, "jenis"), &biasa)?;
        tulis_teks(ws, r0, 8, &teks_baris(x, "kelompok_jenis"), &biasa)?;
        tulis_teks(ws, r0, 9, &teks_baris(x, "id_barcode"), &biasa)?;
        let ang = |k: &str| x.get(k).and_then(Value::as_f64);
        angka_atau_kosong(ws, r0, 10, ang("panjang_m"), kanan)?;
        angka_atau_kosong(ws, r0, 11, ang("diameter_pangkal_cm"), kanan)?;
        angka_atau_kosong(ws, r0, 12, ang("diameter_ujung_cm"), kanan)?;
        angka_atau_kosong(ws, r0, 13, ang("diameter_rata_cm"), kanan)?;
        // volume kayu bulat: 2 angka di belakang koma, termasuk data lama
        angka_atau_kosong(ws, r0, 14, ang("volume_m3").map(bulat2), Gaya::new(9.0).tebal().rata(FormatAlign::Right).angka(FMT_ANGKA2))?;
        tulis_teks(ws, r0, 15, &teks_baris(x, "kelompok_diameter"), &biasa)?;
        angka_atau_kosong(ws, r0, 16, ang("gr"), kanan)?;
        angka_atau_kosong(ws, r0, 17, ang("pct_gr"), kanan)?;
        angka_atau_kosong(ws, r0, 18, ang("vol_gr").map(bulat2), kanan)?;
        tulis_teks(ws, r0, 19, &teks_baris(x, "kontraktor"), &biasa)?;
        tulis_teks(ws, r0, 20, &teks_baris(x, "keterangan"), &biasa)?;
    }

    // ── TOTAL: rumus SUM kolom Volume ────────────────────
    let tr0 = (rows.len() + 5) as u32; // baris Excel len+6
    let isi_polos = Format::new().set_background_color(Color::RGB(PG_TOTAL)).set_border(FormatBorder::Thin);
    for c in 0..PG_NCOL {
        if c == 0 || c == 14 {
            continue;
        }
        ws.write_blank(tr0, c, &isi_polos)?;
    }
    let f_total = Gaya::new(9.0).tebal().latar(PG_TOTAL);
    ws.write_string_with_format(tr0, 0, "TOTAL", &f_total.format())?;
    let f_jumlah = f_total.rata(FormatAlign::Right).angka(FMT_ANGKA2).format();
    if rows.is_empty() {
        ws.write_number_with_format(tr0, 14, 0.0, &f_jumlah)?;
    } else {
        ws.write_formula_with_format(tr0, 14, format!("=SUM(O6:O{})", tr0).as_str(), &f_jumlah)?;
    }

    // ── tampilan & cetak ─────────────────────────────────
    ws.set_freeze_panes(5, 0)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.75, 0.75, 1.0, 1.0, 0.5, 0.5);
    ws.set_repeat_rows(0, 4)?;
    wb.save_to_buffer()
}

// ── laporan harian (`routes/laporan_harian.py::download_harian`) ─────────────

/// Buku kerja "Laporan Harian": angka otomatis per grup (Btg/Vol) + catatan lapangan; TOTAL berumus SUM.
pub fn harian_xlsx(
    baris: &[crate::laporan_harian::BarisHarian],
    dari: &str,
    ke: &str,
    blok: &str,
    tgl: &str,
) -> Result<Vec<u8>, XlsxError> {
    const NAVY: u32 = 0x8FAADC;
    const BIRU: u32 = 0x8FAADC;
    const TOTAL: u32 = 0xFFF2CC;
    const FMT_VOLUME: &str = "#,##0.00";
    let grup: [(&str, &str); 7] = [
        ("LHC", "lhc"),
        ("Pengukuran", "pengukuran"),
        ("LHP", "lhp"),
        ("Bucking", "bucking"),
        ("Penarikan", "penarikan"),
        ("Penjualan", "penjualan"),
        ("Stapel", "stapel"),
    ];
    let judul_teks = ["Kegiatan", "Cuaca", "Tenaga Kerja", "Alat", "Kendala", "Catatan"];
    let kol_akhir: u16 = 1 + (grup.len() as u16) * 2 + judul_teks.len() as u16; // 21 (U)

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Laporan Harian")?;

    // ── kop (tanpa gabungan, tanpa garis) ────────────────
    ws.write_string_with_format(0, 0, "PT. ITCI KARTIKA UTAMA", &Gaya::new(12.0).tebal().tanpa_garis().format())?;
    ws.write_string_with_format(1, 0, "LAPORAN KEGIATAN HARIAN", &Gaya::new(9.0).tebal().tanpa_garis().format())?;
    let mut periode = format!("Periode : {dari} s/d {ke}");
    if !blok.is_empty() {
        periode.push_str(&format!("  |  Blok : {blok}"));
    }
    ws.write_string_with_format(2, 0, &periode, &Gaya::new(9.0).tanpa_garis().format())?;
    ws.write_string_with_format(3, 0, &format!("Dicetak : {tgl}"), &Gaya::new(9.0).tanpa_garis().format())?;

    // ── judul (baris 5-6) ────────────────────────────────
    let h1 = Gaya::new(9.0).tebal().latar(NAVY).rata(FormatAlign::Center).bungkus().format();
    let h2 = Gaya::new(9.0).tebal().latar(BIRU).rata(FormatAlign::Center).bungkus().format();
    ws.merge_range(4, 0, 5, 0, "Tanggal", &h1)?;
    ws.write_blank(5, 0, &h2)?;
    let mut kol: u16 = 1;
    for (label, _) in grup {
        ws.merge_range(4, kol, 4, kol + 1, label, &h1)?;
        ws.write_string_with_format(5, kol, "Btg", &h2)?;
        ws.write_string_with_format(5, kol + 1, "Vol (m³)", &h2)?;
        kol += 2;
    }
    for judul in judul_teks {
        ws.merge_range(4, kol, 5, kol, judul, &h1)?;
        ws.write_blank(5, kol, &h2)?;
        kol += 1;
    }

    // ── isi ──────────────────────────────────────────────
    let biasa = Gaya::new(9.0).format();
    let volume = Gaya::new(9.0).angka(FMT_VOLUME).format();
    let teks_kosong = |ws: &mut Worksheet, r: u32, c: u16, t: &str| -> Result<(), XlsxError> {
        if t.is_empty() { ws.write_blank(r, c, &biasa).map(|_| ()) } else { ws.write_string_with_format(r, c, t, &biasa).map(|_| ()) }
    };
    let mut r: u32 = 6; // baris 0-based = 7 Excel
    for b in baris {
        let kosong = vec![Map::new()];
        let catatan = if b.catatan.is_empty() { &kosong } else { &b.catatan };
        for (i, c) in catatan.iter().enumerate() {
            teks_kosong(ws, r, 0, if i == 0 { &b.tanggal } else { "" })?;
            let mut kol: u16 = 1;
            for (_, kunci) in grup {
                let (jumlah, vol) = b.angka.get(kunci).copied().unwrap_or((0, 0.0));
                // `(x if i == 0 else None) or None`: nol dan baris lanjutan = sel kosong
                match Some(jumlah).filter(|n| i == 0 && *n != 0) {
                    Some(n) => ws.write_number_with_format(r, kol, n as f64, &biasa)?,
                    None => ws.write_blank(r, kol, &biasa)?,
                };
                match Some(bulat2(vol)).filter(|v| i == 0 && *v != 0.0) {
                    Some(v) => ws.write_number_with_format(r, kol + 1, v, &volume)?,
                    None => ws.write_blank(r, kol + 1, &volume)?,
                };
                kol += 2;
            }
            let t = |k: &str| -> String { c.get(k).and_then(Value::as_str).unwrap_or("").to_string() };
            let lokasi: Vec<String> = [t("kode_blok"), t("petak")].into_iter().filter(|x| !x.is_empty()).collect();
            let kegiatan = t("kegiatan");
            let isi_kegiatan = if lokasi.is_empty() { kegiatan } else { format!("[{}] {}", lokasi.join(" / "), kegiatan).trim().to_string() };
            teks_kosong(ws, r, kol, &isi_kegiatan)?;
            teks_kosong(ws, r, kol + 1, &t("cuaca"))?;
            match c.get("tenaga_kerja").and_then(Value::as_f64) {
                Some(n) => ws.write_number_with_format(r, kol + 2, n, &biasa)?,
                None => ws.write_blank(r, kol + 2, &biasa)?,
            };
            teks_kosong(ws, r, kol + 3, &t("alat"))?;
            teks_kosong(ws, r, kol + 4, &t("kendala"))?;
            teks_kosong(ws, r, kol + 5, &t("catatan"))?;
            r += 1;
        }
    }

    // ── TOTAL: rumus SUM tiap kolom angka ────────────────
    let awal = 7;
    let akhir = r; // baris Excel terakhir data = r (0-based r = baris total)
    let f_total = Gaya::new(9.0).tebal().latar(TOTAL);
    ws.write_string_with_format(r, 0, "TOTAL", &f_total.format())?;
    let mut kol: u16 = 1;
    for _ in grup {
        for (k, fmt) in [(kol, None), (kol + 1, Some(FMT_VOLUME))] {
            let g = match fmt {
                Some(f) => f_total.angka(f),
                None => f_total,
            };
            if r > 6 {
                let huruf = (b'A' + k as u8) as char;
                ws.write_formula_with_format(r, k, format!("=SUM({huruf}{awal}:{huruf}{akhir})").as_str(), &g.format())?;
            } else {
                ws.write_blank(r, k, &g.format())?;
            }
        }
        kol += 2;
    }
    for c in (1 + grup.len() as u16 * 2)..kol_akhir {
        ws.write_blank(r, c, &f_total.format())?;
    }

    // ── lebar kolom, tampilan, cetak ─────────────────────
    ws.set_column_width(0, 12.0)?;
    for c in 1..(1 + grup.len() as u16 * 2) {
        ws.set_column_width(c, 9.0)?;
    }
    for (i, lebar) in [28.0, 12.0, 10.0, 16.0, 20.0, 24.0].iter().enumerate() {
        ws.set_column_width(1 + grup.len() as u16 * 2 + i as u16, *lebar)?;
    }
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, r, kol_akhir - 1)?;
    ws.set_repeat_rows(4, 5)?;
    wb.save_to_buffer()
}

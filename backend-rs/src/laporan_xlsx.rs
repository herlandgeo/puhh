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
const JUDUL: &str = "DAFTAR KAYU BULAT";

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

fn logo_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../backend/assets/logo_itci.png")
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
}

impl Gaya {
    fn new(ukuran: f64) -> Gaya {
        Gaya { ukuran, tebal: false, rata: None, angka: None, latar: None, bungkus: false, garis: true, warna: None }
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

    fn format(self) -> Format {
        let mut f = Format::new().set_font_name(FONT).set_font_size(self.ukuran);
        if self.tebal {
            f = f.set_bold();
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

/// `_tulis_sheet`: satu sheet = satu petak (atau sheet kosong bila tanpa data).
fn tulis_sheet(ws: &mut Worksheet, rows: &[&Map<String, Value>], info: &str, judul: &str, tgl: &str) -> Result<(), XlsxError> {
    ws.set_screen_gridlines(false);

    // ── kop ──────────────────────────────────────────────
    let logo = logo_path();
    if logo.exists() {
        // rust_xlsxwriter menskalakan ukuran logis dengan DPI gambar (96/dpi): dikompensasi
        // agar tampil tepat LOGO_LEBAR x LOGO_TINGGI piksel (2,22 cm pada 96 dpi)
        let dasar = Image::new(&logo)?;
        let (dpi_w, dpi_h) = (dasar.width_dpi(), dasar.height_dpi());
        let img = dasar
            .set_width((LOGO_LEBAR as f64 * dpi_w / 96.0).round() as u32)
            .set_height((LOGO_TINGGI as f64 * dpi_h / 96.0).round() as u32);
        ws.insert_image(0, 0, &img)?;
    }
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
pub fn klaim_xlsx(rows: &[Map<String, Value>], info: &str, tgl: &str) -> Result<Vec<u8>, XlsxError> {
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
        tulis_sheet(ws, &[], info, JUDUL, tgl)?;
    } else {
        for ((blok, petak), isi) in &urut {
            let ws = wb.add_worksheet();
            ws.set_name(nama_sheet(blok, petak, &mut dipakai))?;
            tulis_sheet(ws, isi, info, JUDUL, tgl)?;
        }
    }
    wb.save_to_buffer()
}

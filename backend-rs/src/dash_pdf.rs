//! `/api/dashboard/report/pdf` — padanan `services/report_service.py::buat_laporan_pdf` (reportlab).
//!
//! PDF A4 landscape dengan font Helvetica bawaan PDF (tidak ada berkas font yang perlu disertakan);
//! lebar teks dihitung dari tabel metrik Helvetica. Gaya mengikuti laporan seragam: header tabel
//! biru `8FAADC`, baris total kuning `FFF2CC`, garis tipis abu-abu.

use crate::auth::AppState;
use serde_json::Value;
use crate::dash_laporan::{ambil, kunci_12_bulan, n, nama_berkas, pct, periode, Data};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, f, fmt_ribu, t};
use crate::py::galat_500;
use axum::{
    extract::{Query, State},
    http::header,
    response::{IntoResponse, Response},
};
use printpdf::{
    BuiltinFont, Color, IndirectFontRef, Line, Mm, PdfDocument, PdfDocumentReference, PdfLayerReference,
    PdfPageIndex, PdfLayerIndex, Point, Polygon, Rgb,
};
use std::collections::HashMap;

const LEBAR: f64 = 841.89;
const TINGGI: f64 = 595.28;
const MARGIN: f64 = 42.5;
const ATAS: f64 = 76.0;
const BAWAH: f64 = 46.0;
const TINGGI_BARIS: f64 = 15.0;
const UKURAN: f64 = 8.0;

const REG: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778,
    722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
    500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const TEBAL: [u16; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778,
    722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
    556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/// Lebar teks (pt) pada ukuran `u`.
fn lebar_teks(s: &str, u: f64, tebal: bool) -> f64 {
    let tabel = if tebal { &TEBAL } else { &REG };
    s.chars()
        .map(|c| match c as u32 {
            32..=126 => f64::from(tabel[c as usize - 32]),
            0xB3 => 333.0,
            _ => 556.0,
        })
        .sum::<f64>()
        * u
        / 1000.0
}

/// Ganti karakter di luar WinAnsi yang sering muncul (tanda pisah panjang, dst.).
fn bersih(s: &str) -> String {
    s.replace(['—', '–', '−'], "-").replace('…', "..")
}

fn potong(s: &str, maks: f64, tebal: bool) -> String {
    if lebar_teks(s, UKURAN, tebal) <= maks {
        return s.to_string();
    }
    let mut hasil = String::new();
    for c in s.chars() {
        let calon = format!("{hasil}{c}..");
        if lebar_teks(&calon, UKURAN, tebal) > maks {
            break;
        }
        hasil.push(c);
    }
    format!("{hasil}..")
}

/// Bungkus per kata; kata yang lebih lebar dari kolom dipotong.
fn bungkus(s: &str, maks: f64, tebal: bool) -> Vec<String> {
    let mut baris: Vec<String> = Vec::new();
    let mut cur = String::new();
    for kata in s.split_whitespace() {
        let kata = potong(kata, maks, tebal);
        let calon = if cur.is_empty() { kata.clone() } else { format!("{cur} {kata}") };
        if lebar_teks(&calon, UKURAN, tebal) <= maks || cur.is_empty() {
            cur = calon;
        } else {
            baris.push(std::mem::replace(&mut cur, kata));
        }
    }
    if !cur.is_empty() || baris.is_empty() {
        baris.push(cur);
    }
    baris
}

fn mm(pt: f64) -> Mm {
    Mm((pt * 25.4 / 72.0) as f32)
}

fn rgb(hex: u32) -> Color {
    Color::Rgb(Rgb::new(((hex >> 16) & 0xFF) as f32 / 255.0, ((hex >> 8) & 0xFF) as f32 / 255.0, (hex & 0xFF) as f32 / 255.0, None))
}

struct Kol {
    lebar: f64,
    kanan: bool,
}

struct Baris {
    sel: Vec<String>,
    total: bool,
}

fn baris(sel: Vec<String>) -> Baris {
    Baris { sel, total: false }
}
fn total(sel: Vec<String>) -> Baris {
    Baris { sel, total: true }
}

struct Pdf {
    doc: PdfDocumentReference,
    halaman: Vec<(PdfPageIndex, PdfLayerIndex)>,
    fr: IndirectFontRef,
    fb: IndirectFontRef,
    y: f64,
    /// judul kop (baris tengah atas) dan baris periode di bawahnya
    kop: String,
    baris_periode: String,
}

impl Pdf {
    /// `judul_doc` = metadata PDF; `kop` = judul tengah kop; `baris_periode` = keterangan di bawah kop.
    fn baru(judul_doc: &str, kop: &str, baris_periode: &str) -> Result<Pdf, printpdf::Error> {
        let (doc, p, l) = PdfDocument::new(judul_doc, mm(LEBAR), mm(TINGGI), "Lapisan 1");
        let fr = doc.add_builtin_font(BuiltinFont::Helvetica)?;
        let fb = doc.add_builtin_font(BuiltinFont::HelveticaBold)?;
        let mut s = Pdf { doc, halaman: vec![(p, l)], fr, fb, y: TINGGI - ATAS, kop: kop.to_string(), baris_periode: baris_periode.to_string() };
        s.hiasan();
        Ok(s)
    }

    fn lapisan(&self) -> PdfLayerReference {
        let (p, l) = *self.halaman.last().expect("minimal satu halaman");
        self.doc.get_page(p).get_layer(l)
    }

    fn halaman_baru(&mut self) {
        let (p, l) = self.doc.add_page(mm(LEBAR), mm(TINGGI), "Lapisan 1");
        self.halaman.push((p, l));
        self.y = TINGGI - ATAS;
        self.hiasan();
    }

    fn teks(&self, x: f64, y: f64, s: &str, ukuran: f64, tebal: bool) {
        let ly = self.lapisan();
        ly.set_fill_color(rgb(0x000000));
        ly.use_text(bersih(s), ukuran as f32, mm(x), mm(y), if tebal { &self.fb } else { &self.fr });
    }

    fn tengah(&self, y: f64, s: &str, ukuran: f64, tebal: bool) {
        let w = lebar_teks(s, ukuran, tebal);
        self.teks((LEBAR - w) / 2.0, y, s, ukuran, tebal);
    }

    fn garis(&self, x1: f64, y1: f64, x2: f64, y2: f64, tebal: f32, warna: u32) {
        let ly = self.lapisan();
        ly.set_outline_color(rgb(warna));
        ly.set_outline_thickness(tebal);
        ly.add_line(Line { points: vec![(Point::new(mm(x1), mm(y1)), false), (Point::new(mm(x2), mm(y2)), false)], is_closed: false });
    }

    fn kotak(&self, x: f64, y: f64, w: f64, h: f64, isi: Option<u32>) {
        let ly = self.lapisan();
        ly.set_fill_color(rgb(isi.unwrap_or(0xFFFFFF)));
        ly.set_outline_color(rgb(0xD1D5DB));
        ly.set_outline_thickness(0.3);
        let pts = vec![
            (Point::new(mm(x), mm(y)), false),
            (Point::new(mm(x + w), mm(y)), false),
            (Point::new(mm(x + w), mm(y + h)), false),
            (Point::new(mm(x), mm(y + h)), false),
        ];
        ly.add_polygon(Polygon { rings: vec![pts], mode: printpdf::path::PaintMode::FillStroke, winding_order: printpdf::path::WindingOrder::NonZero });
    }

    /// Kop (atas) dan kaki (bawah) tiap halaman.
    fn hiasan(&self) {
        self.teks(MARGIN, TINGGI - 34.0, "PT ITCI KARTIKA UTAMA", 12.0, true);
        self.tengah(TINGGI - 34.0, &self.kop, 11.0, true);
        self.tengah(TINGGI - 48.0, &self.baris_periode, 8.0, false);
        self.garis(MARGIN, TINGGI - 58.0, LEBAR - MARGIN, TINGGI - 58.0, 0.8, 0x8FAADC);
        self.garis(MARGIN, 30.0, LEBAR - MARGIN, 30.0, 0.5, 0xD1D5DB);
        self.teks(MARGIN, 18.0, "PUHH&IN - PT. ITCI Kartika Utama", 7.0, false);
        self.tengah(18.0, "Dokumen ini dibuat otomatis dari sistem", 7.0, false);
        let hal = format!("Hal. {}", self.halaman.len());
        self.teks(LEBAR - MARGIN - lebar_teks(&hal, 7.0, false), 18.0, &hal, 7.0, false);
    }

    /// Teks rata tengah pada koordinat x.
    fn teks_tengah(&self, x: f64, y: f64, s: &str, ukuran: f64) {
        self.teks(x - lebar_teks(s, ukuran, false) / 2.0, y, s, ukuran, false);
    }

    /// Grafik batang vertikal: nilai di atas batang, label di bawah sumbu.
    fn bagan_batang(&mut self, judul: &str, data: &[(String, f64, u32)]) {
        self.judul(judul);
        const TINGGI_PLOT: f64 = 100.0;
        if self.y - (TINGGI_PLOT + 30.0) < BAWAH {
            self.halaman_baru();
        }
        let atas = self.y - 12.0;
        let dasar = atas - TINGGI_PLOT;
        let (x0, x1) = (MARGIN + 50.0, LEBAR - MARGIN);
        let maks = data.iter().map(|d| d.1).fold(0.0f64, f64::max).max(1e-9);
        self.garis(x0, dasar, x1, dasar, 0.6, 0x9CA3AF);
        let slot = (x1 - x0) / data.len().max(1) as f64;
        let lebar_bar = (slot * 0.5).min(56.0);
        for (k, (lab, nilai, warna)) in data.iter().enumerate() {
            let cx = x0 + slot * (k as f64 + 0.5);
            let tinggi = *nilai / maks * TINGGI_PLOT;
            self.kotak(cx - lebar_bar / 2.0, dasar, lebar_bar, tinggi.max(0.5), Some(*warna));
            self.teks_tengah(cx, dasar + tinggi + 3.0, &v(*nilai), 7.0);
            self.teks_tengah(cx, dasar - 10.0, lab, 7.0);
        }
        self.y = dasar - 22.0;
    }

    /// Grafik garis beberapa seri dengan garis bantu; legenda di kanan.
    fn bagan_garis(&mut self, judul: &str, labels: &[String], seri: &[(&str, &[f64], u32)]) {
        self.judul(judul);
        const TINGGI_PLOT: f64 = 100.0;
        if self.y - (TINGGI_PLOT + 40.0) < BAWAH {
            self.halaman_baru();
        }
        let atas = self.y - 12.0;
        let dasar = atas - TINGGI_PLOT;
        let (x0, x1) = (MARGIN + 50.0, LEBAR - MARGIN - 130.0);
        let maks = seri.iter().flat_map(|s| s.1.iter()).fold(0.0f64, |a, b| a.max(*b)).max(1e-9);
        for g in 0..=4 {
            let y = dasar + TINGGI_PLOT * g as f64 / 4.0;
            self.garis(x0, y, x1, y, 0.3, 0xE5E7EB);
            self.teks(MARGIN, y - 2.5, &v(maks * g as f64 / 4.0), 7.0, false);
        }
        let n = labels.len().max(1) as f64;
        let x_of = |j: usize| x0 + (x1 - x0) * (j as f64 + 0.5) / n;
        for (j, lab) in labels.iter().enumerate() {
            self.teks_tengah(x_of(j), dasar - 10.0, lab, 7.0);
        }
        for (_, nilai, warna) in seri {
            let titik: Vec<(f64, f64)> = nilai.iter().enumerate().map(|(j, x)| (x_of(j), dasar + *x / maks * TINGGI_PLOT)).collect();
            for w in titik.windows(2) {
                self.garis(w[0].0, w[0].1, w[1].0, w[1].1, 1.6, *warna);
            }
            for (x, y) in &titik {
                self.kotak(x - 1.8, y - 1.8, 3.6, 3.6, Some(*warna));
            }
        }
        for (k, (nama, _, warna)) in seri.iter().enumerate() {
            let y = atas - 8.0 - k as f64 * 14.0;
            self.kotak(x1 + 20.0, y - 3.0, 9.0, 9.0, Some(*warna));
            self.teks(x1 + 34.0, y, nama, 8.0, false);
        }
        self.y = dasar - 22.0;
    }

    fn judul(&mut self, s: &str) {
        if self.y - 60.0 < BAWAH {
            self.halaman_baru();
        }
        self.y -= 8.0;
        self.teks(MARGIN, self.y - 10.0, s, 10.0, true);
        self.y -= 20.0;
    }

    fn tabel(&mut self, kol: &[Kol], hdr: &[&str], rows: &[Baris]) {
        let lebar_total = LEBAR - 2.0 * MARGIN;
        let sum: f64 = kol.iter().map(|k| k.lebar).sum();
        let lebar: Vec<f64> = kol.iter().map(|k| k.lebar / sum * lebar_total).collect();
        let pad = 4.0;

        let gambar_header = |s: &Pdf, y_atas: f64| -> f64 {
            let bungk: Vec<Vec<String>> = hdr.iter().enumerate().map(|(i, h)| bungkus(h, lebar[i] - 2.0 * pad, true)).collect();
            let baris_maks = bungk.iter().map(Vec::len).max().unwrap_or(1) as f64;
            let tinggi = baris_maks * 10.0 + 8.0;
            let mut x = MARGIN;
            for (i, b) in bungk.iter().enumerate() {
                s.kotak(x, y_atas - tinggi, lebar[i], tinggi, Some(0x8FAADC));
                let mut yy = y_atas - 4.0 - 7.5 - (baris_maks - b.len() as f64) * 5.0;
                for baris_teks in b {
                    let w = lebar_teks(baris_teks, UKURAN, true);
                    s.teks(x + (lebar[i] - w) / 2.0, yy, baris_teks, UKURAN, true);
                    yy -= 10.0;
                }
                x += lebar[i];
            }
            tinggi
        };

        // header butuh ruang untuk minimal satu baris data
        if self.y - 50.0 < BAWAH {
            self.halaman_baru();
        }
        let th = gambar_header(self, self.y);
        self.y -= th;
        for b in rows {
            if self.y - TINGGI_BARIS < BAWAH {
                self.halaman_baru();
                let th = gambar_header(self, self.y);
                self.y -= th;
            }
            let mut x = MARGIN;
            for (i, c) in b.sel.iter().enumerate() {
                self.kotak(x, self.y - TINGGI_BARIS, lebar[i], TINGGI_BARIS, if b.total { Some(0xFFF2CC) } else { None });
                let isi = potong(c, lebar[i] - 2.0 * pad, b.total);
                let w = lebar_teks(&isi, UKURAN, b.total);
                let tx = if kol[i].kanan { x + lebar[i] - pad - w } else { x + pad };
                self.teks(tx, self.y - TINGGI_BARIS + 4.5, &isi, UKURAN, b.total);
                x += lebar[i];
            }
            self.y -= TINGGI_BARIS;
        }
        self.y -= 6.0;
    }
}

/// Format angka Indonesia: 1.234,56.
fn id(x: f64, d: usize) -> String {
    fmt_ribu(x, d).replace(',', "X").replace('.', ",").replace('X', ".")
}
fn v(x: f64) -> String {
    id(x, 2)
}
fn i(x: f64) -> String {
    id(x, 0)
}

fn id_pct(x: f64, d: usize) -> String {
    id(x, d)
}

/// Label bulan singkat: "Jan 2026" dari kunci `2026-01`.
fn singkat(kunci: &str) -> String {
    const NAMA: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    let (y, m) = kunci.split_once('-').unwrap_or((kunci, "1"));
    format!("{} {y}", NAMA[m.parse::<usize>().unwrap_or(1).clamp(1, 12) - 1])
}

/// Warna kelompok jenis, sama dengan dashboard (Meranti/RC/KI).
fn warna_kelompok(k: &str) -> u32 {
    match k {
        "Meranti" => 0x0D7A6E,
        "RC" => 0x1A6FC4,
        "KI" => 0xD97706,
        _ => 0x64748B,
    }
}

fn kol(l: f64, kanan: bool) -> Kol {
    Kol { lebar: l, kanan }
}

fn susun(d: &Data) -> Result<Vec<u8>, printpdf::Error> {
    let mut p = Pdf::baru(
        &format!("Laporan PUHH {} {}", d.nama_bulan(), d.tahun),
        "LAPORAN OPERASIONAL PUHH",
        &format!("Periode: {} {}  |  Dibuat: {}", d.nama_bulan(), d.tahun, d.generated_at),
    )?;
    let (lhp, lhc, pb, pt, bck, bckb) = (&d.lhp, &d.lhc, &d.pb, &d.pt, &d.bck, &d.bckb);
    let nm = d.nama_bulan();

    // ── Halaman 1: ringkasan ─────────────────────────────────
    p.judul("RINGKASAN EKSEKUTIF");
    let s = |a: &str, b: String, c: &str, a2: &str, b2: String, c2: &str| baris(vec![a.into(), b, c.into(), a2.into(), b2, c2.into()]);
    let kpi = vec![
        s("Total Batang LHP", i(f(lhp, "total_batang")), "batang", "Stok Aktif (LHP+BCK)", i(f(lhp, "stok_batang")), "batang"),
        s("Total Volume LHP", v(f(lhp, "total_volume")), "m³", "Stok Volume (LHP+BCK)", v(f(lhp, "stok_volume")), "m³"),
        s("Volume Meranti", v(f(lhp, "vol_meranti")), "m³", "Volume RC", v(f(lhp, "vol_rc")), "m³"),
        s("Total Terjual (Log+BCK)", i(f(pt, "batang")), "batang", "Volume Terjual (Log+BCK)", v(f(pt, "volume")), "m³"),
        s("SKSHHK Total", i(f(pt, "skshhk")), "dokumen", "Jumlah Pembeli", i(f(pt, "pembeli")), "pembeli"),
        s(&format!("Penjualan {nm} (Log+BCK)"), i(f(pb, "batang")), "batang", &format!("Volume {nm} (Log+BCK)"), v(f(pb, "volume")), "m³"),
        s(&format!("Dibucking {nm}"), i(f(bckb, "batang_dibucking")), "batang", &format!("Susut Bucking {nm}"), v(f(bckb, "vol_susut")), "m³"),
        s("Batang GR (Loss)", i(f(lhp, "batang_gr")), "batang", "Volume GR", v(f(lhp, "volume_gr")), "m³"),
        s("LHC Terukur", i(f(lhc, "total")), "pohon", "LHC Belum LHP", i(f(lhc, "belum_lhp")), "pohon"),
    ];
    p.tabel(
        &[kol(1.8, false), kol(0.8, true), kol(0.5, false), kol(1.8, false), kol(0.8, true), kol(0.5, false)],
        &["INDIKATOR", "NILAI", "SATUAN", "INDIKATOR", "NILAI", "SATUAN"],
        &kpi,
    );

    // grafik batang: stok aktif per kelompok jenis (angka sama dengan KPI & kartu di dashboard)
    let mut kel: Vec<(String, f64, u32)> = Vec::new();
    for r in &d.stok_jenis {
        let k = t(r, "kelompok_jenis").unwrap_or("-").to_string();
        let vol = f(r, "volume");
        match kel.iter().position(|x| x.0 == k) {
            Some(i) => kel[i].1 += vol,
            None => kel.push((k.clone(), vol, warna_kelompok(&k))),
        }
    }
    p.bagan_batang("STOK AKTIF PER KELOMPOK JENIS (m³)", &kel);

    // ── Halaman 2: LHP ───────────────────────────────────────
    p.halaman_baru();
    p.judul("REKAPITULASI LHP PER KELOMPOK JENIS & KELAS DIAMETER");
    let kunci = ["total_batang", "total_volume", "stok_batang", "stok_volume", "terjual_batang", "terjual_volume", "bucking_batang", "bucking_vol_selisih", "batang_gr"];
    let fmt_kelas = |x: &[f64; 9]| -> Vec<String> { x.iter().enumerate().map(|(k, a)| if [1, 3, 5, 7].contains(&k) { v(*a) } else { i(*a) }).collect() };
    let mut rows: Vec<Baris> = Vec::new();
    let mut sub = [0.0f64; 9];
    let mut gt = [0.0f64; 9];
    let mut prev: Option<String> = None;
    for r in &d.kelas {
        let grp = t(r, "kelompok_jenis").unwrap_or("").to_string();
        if let Some(pg) = &prev {
            if *pg != grp {
                let mut sel = vec![format!("SUBTOTAL {pg}"), String::new()];
                sel.extend(fmt_kelas(&sub));
                rows.push(total(sel));
                sub = [0.0; 9];
            }
        }
        let mut sel = vec![grp.clone(), t(r, "kelas").unwrap_or("").to_string()];
        let nilai: [f64; 9] = std::array::from_fn(|k| f(r, kunci[k]));
        sel.extend(fmt_kelas(&nilai));
        rows.push(baris(sel));
        for k in 0..9 {
            sub[k] += nilai[k];
            gt[k] += nilai[k];
        }
        prev = Some(grp);
    }
    if let Some(pg) = &prev {
        let mut sel = vec![format!("SUBTOTAL {pg}"), String::new()];
        sel.extend(fmt_kelas(&sub));
        rows.push(total(sel));
    }
    let mut sel = vec!["GRAND TOTAL".to_string(), String::new()];
    sel.extend(fmt_kelas(&gt));
    rows.push(total(sel));
    let mut kolom = vec![kol(1.4, false), kol(0.85, false)];
    kolom.extend((0..9).map(|_| kol(0.875, true)));
    p.tabel(&kolom, &["Kelompok", "Kelas", "Total Btg", "Total Vol (m³)", "Stok (btg)", "Stok (m³)", "Terjual (btg)", "Terjual (m³)", "Bucking (btg)", "Vol Selisih Bckg (m³)", "GR"], &rows);

    p.judul("REKAPITULASI LHP PER BLOK RKT");
    let mut rows: Vec<Baris> = Vec::new();
    let mut tot = [0.0f64; 7];
    for r in &d.blok {
        let k = ["total_batang", "total_volume", "stok_batang", "stok_volume", "terjual_batang", "terjual_volume", "bucking_batang"];
        let nilai: [f64; 7] = std::array::from_fn(|x| f(r, k[x]));
        for x in 0..7 {
            tot[x] += nilai[x];
        }
        rows.push(baris(vec![
            t(r, "kode_blok").unwrap_or("").to_string(), i(nilai[0]), v(nilai[1]), i(nilai[2]), v(nilai[3]), i(nilai[4]), v(nilai[5]), i(nilai[6]),
            format!("{}%", id_pct(pct(nilai[4], nilai[0]), 1)),
        ]));
    }
    rows.push(total(vec![
        "TOTAL".into(), i(tot[0]), v(tot[1]), i(tot[2]), v(tot[3]), i(tot[4]), v(tot[5]), i(tot[6]), format!("{}%", id_pct(pct(tot[4], tot[0]), 1)),
    ]));
    let mut kolom = vec![kol(2.0, false)];
    kolom.extend((0..8).map(|_| kol(0.875, true)));
    p.tabel(&kolom, &["Blok RKT", "Total Batang", "Total Vol (m³)", "Stok (btg)", "Stok (m³)", "Terjual (btg)", "Terjual (m³)", "Dibucking (btg)", "% Terjual"], &rows);

    // ── Halaman 3: penjualan ─────────────────────────────────
    p.halaman_baru();
    p.judul("REKAPITULASI PENJUALAN PER PEMBELI (Log + Bucking)");
    let mut rows: Vec<Baris> = Vec::new();
    let mut tp = [0.0f64; 5];
    for (no, r) in d.pembeli.iter().enumerate() {
        let k = ["batang", "volume", "skshhk", "vol_meranti", "vol_rc"];
        let nilai: [f64; 5] = std::array::from_fn(|x| f(r, k[x]));
        for x in 0..5 {
            tp[x] += nilai[x];
        }
        let tgl: String = t(r, "tgl_terakhir").unwrap_or("").chars().take(10).collect();
        rows.push(baris(vec![(no + 1).to_string(), t(r, "pembeli").unwrap_or("").to_string(), i(nilai[0]), v(nilai[1]), i(nilai[2]), v(nilai[3]), v(nilai[4]), tgl]));
    }
    rows.push(total(vec![String::new(), "TOTAL".into(), i(tp[0]), v(tp[1]), i(tp[2]), v(tp[3]), v(tp[4]), String::new()]));
    p.tabel(
        &[kol(0.4, false), kol(2.2, false), kol(0.7, true), kol(0.9, true), kol(0.6, true), kol(1.0, true), kol(0.9, true), kol(0.8, false)],
        &["No", "Nama Pembeli", "Batang", "Volume (m³)", "SKSHHK", "Vol Meranti (m³)", "Vol RC (m³)", "Tgl Terakhir"],
        &rows,
    );

    // 12 bulan yang berakhir pada bulan laporan; bulan tanpa data = 0
    let kunci = kunci_12_bulan(d.tahun, d.bulan);
    let labels: Vec<String> = kunci.iter().map(|k| singkat(k)).collect();
    let peta: HashMap<&str, &crate::industri::Baris> = d.trend12.iter().filter_map(|r| t(r, "bulan_key").map(|k| (k, r))).collect();
    let peta_lhp: HashMap<&str, &crate::industri::Baris> = d.trend12_lhp.iter().filter_map(|r| t(r, "bulan_key").map(|k| (k, r))).collect();
    let jual: Vec<f64> = kunci.iter().map(|k| peta.get(k.as_str()).map_or(0.0, |r| f(r, "volume"))).collect();
    let lhp: Vec<f64> = kunci.iter().map(|k| peta_lhp.get(k.as_str()).map_or(0.0, |r| f(r, "volume"))).collect();
    p.bagan_garis("TREND 12 BULAN: LHP vs PENJUALAN (m³)", &labels, &[("LHP", lhp.as_slice(), 0x1A6FC4), ("Penjualan", jual.as_slice(), 0xD97706)]);
    let mut rows: Vec<Baris> = Vec::new();
    let mut tb = [0.0f64; 5];
    let kosong = crate::industri::Baris::new();
    let kolom_k = ["batang", "volume", "skshhk", "vol_meranti", "vol_rc"];
    for (k, label) in kunci.iter().zip(&labels) {
        let r = peta.get(k.as_str()).copied().unwrap_or(&kosong);
        let nilai: [f64; 5] = std::array::from_fn(|x| f(r, kolom_k[x]));
        for x in 0..5 {
            tb[x] += nilai[x];
        }
        rows.push(baris(vec![label.clone(), i(nilai[0]), v(nilai[1]), i(nilai[2]), v(nilai[3]), v(nilai[4]), format!("{}%", id_pct(pct(nilai[3], nilai[1]), 1))]));
    }
    rows.push(total(vec!["TOTAL".into(), i(tb[0]), v(tb[1]), i(tb[2]), v(tb[3]), v(tb[4]), format!("{}%", id_pct(pct(tb[3], tb[1]), 1))]));
    let mut kolom = vec![kol(1.4, false)];
    kolom.extend((0..6).map(|_| kol(0.93, true)));
    p.tabel(&kolom, &["Bulan", "Batang", "Volume (m³)", "SKSHHK", "Vol Meranti (m³)", "Vol RC (m³)", "% Meranti"], &rows);

    // ── Halaman 4: stok & bucking ────────────────────────────
    p.halaman_baru();
    p.judul("STOK AKTIF PER KELOMPOK JENIS & JENIS KAYU (LHP aktif + bucking belum terjual)");
    let total_v: f64 = d.stok_jenis.iter().map(|x| f(x, "volume")).sum();
    let total_b: i64 = d.stok_jenis.iter().map(|x| n(x, "batang")).sum();
    let mut rows: Vec<Baris> = Vec::new();
    let (mut no, mut sb, mut sv) = (0usize, 0i64, 0.0f64);
    let mut prev: Option<String> = None;
    for r in &d.stok_jenis {
        let grp = t(r, "kelompok_jenis").unwrap_or("-").to_string();
        if let Some(pg) = prev.clone().filter(|pg| *pg != grp) {
            rows.push(total(vec![String::new(), format!("SUBTOTAL {pg}"), String::new(), i(sb as f64), v(sv), format!("{}%", id_pct(pct(sv, total_v), 1))]));
            (sb, sv) = (0, 0.0);
        }
        no += 1;
        sb += n(r, "batang");
        sv += f(r, "volume");
        rows.push(baris(vec![
            no.to_string(), t(r, "jenis").unwrap_or("").to_string(), grp.clone(),
            i(n(r, "batang") as f64), v(f(r, "volume")), format!("{}%", id_pct(pct(f(r, "volume"), total_v), 1)),
        ]));
        prev = Some(grp);
    }
    if let Some(pg) = &prev {
        rows.push(total(vec![String::new(), format!("SUBTOTAL {pg}"), String::new(), i(sb as f64), v(sv), format!("{}%", id_pct(pct(sv, total_v), 1))]));
    }
    rows.push(total(vec![String::new(), "TOTAL".into(), String::new(), i(total_b as f64), v(total_v), "100%".into()]));
    p.tabel(
        &[kol(0.4, false), kol(2.0, false), kol(0.8, false), kol(0.8, true), kol(1.1, true), kol(0.9, true)],
        &["No", "Jenis Kayu", "Kelompok", "Batang", "Volume (m³)", "% dari Stok"],
        &rows,
    );

    p.judul("RINGKASAN PROSES BUCKING");
    let rows = vec![
        baris(vec!["Batang Asli yang Dibucking".into(), i(f(bck, "batang_dibucking")), "batang".into(), "Jumlah batang unik yang dipotong".into()]),
        baris(vec!["Total Potongan Dihasilkan".into(), i(f(bck, "total_potongan")), "pcs".into(), "Jumlah semua potongan hasil bucking".into()]),
        baris(vec!["Volume LHP Induk (Sebelum)".into(), v(f(bck, "vol_lhp_induk")), "m³".into(), "Volume asli sebelum proses bucking".into()]),
        baris(vec!["Volume Total Potongan".into(), v(f(bck, "vol_potongan")), "m³".into(), "Volume total setelah dipotong".into()]),
        baris(vec!["Susut Volume Bucking".into(), v(f(bck, "vol_susut")), "m³".into(), "Selisih = LHP Induk - Total Potongan".into()]),
        baris(vec!["% Susut".into(), format!("{}%", id_pct(pct(f(bck, "vol_susut"), f(bck, "vol_lhp_induk")), 1)), String::new(), "Persentase kehilangan volume".into()]),
    ];
    p.tabel(&[kol(1.4, false), kol(0.7, true), kol(0.5, false), kol(1.4, false)], &["Parameter", "Nilai", "Satuan", "Keterangan"], &rows);

    p.doc.save_to_bytes()
}

pub async fn pdf(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    let (tahun, bulan) = periode(&a)?;
    let d = ambil(&s, tahun, bulan).await?;
    let bytes = susun(&d).map_err(|e| {
        eprintln!("Gagal membuat PDF dashboard: {e}");
        galat_500()
    })?;
    Ok((
        [(header::CONTENT_TYPE, "application/pdf".to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama_berkas(tahun, bulan, "pdf")))],
        bytes,
    )
        .into_response())
}

// ── Laporan Pemasaran (plugin Pemasaran) ─────────────────────
//
// Isinya = data yang tampil di layar plugin (dikirim plugin apa adanya, lihat pemasaran.rs `pdf`),
// jadi PDF dan Excel memuat angka yang sama. Bentuk JSON:
//   { tahun, dibuat, stok40: {batang, volume, dari_bucking, kelas[], kelompok[]},
//     stok30: {...sama...}, bulan[{bulan, volume}], nominal {volume, nominal, rencana},
//     buyer[{buyer, nominal_jt, rencana_jt}], pembeli[{pembeli, meranti, rc}],
//     mutasi[{label, awal, masuk, bucking, jual, afkir, akhir}] }   (rencana = nilai kontrak PO berlaku, Rp)

fn pn(x: &Value, k: &str) -> f64 {
    x.get(k)
        .and_then(|y| y.as_f64().or_else(|| y.as_str().and_then(|s| s.replace(',', ".").parse().ok())))
        .unwrap_or(0.0)
}

fn ps(x: &Value, k: &str) -> String {
    x.get(k).and_then(Value::as_str).unwrap_or("-").to_string()
}

fn pdaftar<'b>(x: &'b Value, k: &str) -> Vec<&'b Value> {
    x.get(k).and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default()
}

/// Blok stok satu rentang diameter: judul, KPI, tabel kelas, dan tabel kelompok jenis.
fn blok_stok(p: &mut Pdf, judul: &str, stok: &Value, warna_bagan: u32) {
    p.judul(judul);
    let kelas: Vec<&Value> = pdaftar(stok, "kelas");
    let bagan: Vec<(String, f64, u32)> = kelas.iter().map(|k| (ps(k, "kelas"), pn(k, "volume"), warna_bagan)).collect();
    p.tabel(
        &[kol(2.0, false), kol(1.0, true), kol(1.2, true)],
        &["KELAS DIAMETER", "BATANG", "VOLUME (m³)"],
        &kelas.iter().map(|k| baris(vec![ps(k, "kelas"), i(pn(k, "batang")), v(pn(k, "volume"))])).collect::<Vec<_>>(),
    );
    if !bagan.is_empty() && bagan.iter().any(|b| b.1 > 0.0) {
        p.bagan_batang("VOLUME PER KELAS DIAMETER (m³)", &bagan);
    }
    p.judul("PER KELOMPOK JENIS");
    let kelompok: Vec<&Value> = pdaftar(stok, "kelompok");
    let mut rows: Vec<Baris> = kelompok
        .iter()
        .map(|k| {
            let vol = pn(k, "volume");
            let total_vol = pn(stok, "volume");
            let porsi = if total_vol > 0.0 { vol / total_vol * 100.0 } else { 0.0 };
            baris(vec![ps(k, "kelompok"), i(pn(k, "batang_utuh")), i(pn(k, "dari_bucking")), i(pn(k, "batang")), v(vol), format!("{}%", id_pct(porsi, 1))])
        })
        .collect();
    rows.push(total(vec![
        "JUMLAH".into(),
        i(pn(stok, "batang") - pn(stok, "dari_bucking")),
        i(pn(stok, "dari_bucking")),
        i(pn(stok, "batang")),
        v(pn(stok, "volume")),
        "100%".into(),
    ]));
    p.tabel(
        &[kol(2.0, false), kol(1.2, true), kol(1.2, true), kol(1.2, true), kol(1.4, true), kol(1.0, true)],
        &["KELOMPOK JENIS", "BATANG UTUH", "DARI BUCKING", "TOTAL BATANG", "VOLUME (m³)", "PORSI"],
        &rows,
    );
}

/// PDF laporan pemasaran dari data yang tampil di plugin.
pub fn susun_pemasaran(laporan: &Value) -> Result<Vec<u8>, printpdf::Error> {
    let tahun = laporan.get("tahun").and_then(Value::as_i64).unwrap_or(0);
    let mut p = Pdf::baru(
        &format!("Laporan Pemasaran {tahun}"),
        "LAPORAN PEMASARAN",
        &format!("Periode: Tahun {tahun}  |  Dibuat: {}", ps(laporan, "dibuat")),
    )?;
    let s40 = laporan.get("stok40").cloned().unwrap_or(Value::Null);
    let s30 = laporan.get("stok30").cloned().unwrap_or(Value::Null);
    let nom = laporan.get("nominal").cloned().unwrap_or(Value::Null);

    // ── halaman 1: ringkasan & stok ≥ 40 cm ───────────────────
    p.judul("RINGKASAN");
    p.tabel(
        &[kol(2.6, false), kol(1.2, true), kol(0.8, false)],
        &["INDIKATOR", "NILAI", "SATUAN"],
        &[
            baris(vec!["Stok 40 cm up - batang".into(), i(pn(&s40, "batang")), "batang".into()]),
            baris(vec!["Stok 40 cm up - volume".into(), v(pn(&s40, "volume")), "m³".into()]),
            baris(vec!["Stok 30-39 cm - batang".into(), i(pn(&s30, "batang")), "batang".into()]),
            baris(vec!["Stok 30-39 cm - volume".into(), v(pn(&s30, "volume")), "m³".into()]),
            baris(vec![format!("Penjualan {tahun} - volume"), v(pn(&nom, "volume")), "m³".into()]),
            baris(vec![format!("Penjualan {tahun} - nominal"), i(pn(&nom, "nominal")), "Rp".into()]),
            baris(vec![format!("Nilai kontrak PO berlaku {tahun} (kuota x harga)"), i(pn(&nom, "rencana")), "Rp".into()]),
        ],
    );
    blok_stok(&mut p, "STOK 40 CM UP", &s40, 0x2563EB);

    // ── halaman 2: stok 30-39 cm (terpisah dari total 40 cm up) ─
    p.halaman_baru();
    blok_stok(&mut p, "STOK 30-39 CM (TERPISAH DARI TOTAL 40 CM UP)", &s30, 0x94A3B8);

    // ── halaman 3: penjualan, nominal, pembeli ────────────────
    p.halaman_baru();
    p.judul(&format!("PENJUALAN PER BULAN ({tahun})"));
    let bulan: Vec<&Value> = pdaftar(laporan, "bulan");
    let mut rows: Vec<Baris> = bulan.iter().map(|b| baris(vec![ps(b, "bulan"), v(pn(b, "volume"))])).collect();
    rows.push(total(vec!["TOTAL".into(), v(bulan.iter().map(|b| pn(b, "volume")).sum())]));
    p.tabel(&[kol(2.0, false), kol(1.4, true)], &["BULAN", "VOLUME (m³)"], &rows);

    p.judul("NOMINAL PER BUYER (juta Rp)");
    let buyer: Vec<&Value> = pdaftar(laporan, "buyer");
    p.tabel(
        &[kol(3.0, false), kol(1.2, true), kol(1.2, true)],
        &["BUYER", "NOMINAL (JUTA RP)", "RENCANA (JUTA RP)"],
        &buyer.iter().map(|b| baris(vec![ps(b, "buyer"), id(pn(b, "nominal_jt"), 2), id(pn(b, "rencana_jt"), 2)])).collect::<Vec<_>>(),
    );

    p.judul("VOLUME PER PEMBELI (m³)");
    let pembeli: Vec<&Value> = pdaftar(laporan, "pembeli");
    p.tabel(
        &[kol(3.0, false), kol(1.2, true), kol(1.2, true), kol(1.2, true)],
        &["PEMBELI", "MERANTI", "RC", "TOTAL"],
        &pembeli
            .iter()
            .map(|b| baris(vec![ps(b, "pembeli"), v(pn(b, "meranti")), v(pn(b, "rc")), v(pn(b, "meranti") + pn(b, "rc"))]))
            .collect::<Vec<_>>(),
    );

    let mutasi: Vec<&Value> = pdaftar(laporan, "mutasi");
    if !mutasi.is_empty() {
        p.halaman_baru();
        p.judul(&format!("MUTASI STOK 40 CM UP ({tahun}, m³)"));
        let k = ["awal", "masuk", "bucking", "jual", "afkir", "akhir"];
        let mut rows: Vec<Baris> =
            mutasi.iter().map(|m| baris(std::iter::once(ps(m, "label")).chain(k.iter().map(|x| v(pn(m, x)))).collect())).collect();
        let jml = |x: &str| mutasi.iter().map(|m| pn(m, x)).sum::<f64>();
        rows.push(total(vec![
            "JUMLAH".into(),
            v(pn(mutasi[0], "awal")),
            v(jml("masuk")),
            v(jml("bucking")),
            v(jml("jual")),
            v(jml("afkir")),
            v(pn(mutasi[mutasi.len() - 1], "akhir")),
        ]));
        p.tabel(
            &[kol(1.0, false), kol(1.2, true), kol(1.2, true), kol(1.2, true), kol(1.2, true), kol(1.2, true), kol(1.2, true)],
            &["BULAN", "STOK AWAL", "MASUK (LHP)", "BUCKING (±)", "TERJUAL", "AFKIR/DKDS", "STOK AKHIR"],
            &rows,
        );
    }
    p.doc.save_to_bytes()
}

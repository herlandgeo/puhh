//! Templat Excel untuk unggah data (padanan `template_*` di `routes/penarikan.py` dan
//! `routes/pengukuran.py`). Isinya statis ditambah beberapa tabel rujukan dari DB.

use rust_xlsxwriter::{Color, ExcelDateTime, Format, FormatAlign, FormatBorder, Workbook, Worksheet, XlsxError};

const FONT: &str = "DIN Light";
const TEAL: u32 = 0x0D7A6E;
const WAJIB: u32 = 0xE8F8F6;
const OPSI: u32 = 0xFFF8E7;
const GARIS: u32 = 0xCBD5E1;

/// Margin cetak bawaan openpyxl (0,75 / 0,75 / 1 / 1 inci); bawaan rust_xlsxwriter berbeda.
fn margin_bawaan(ws: &mut Worksheet) {
    ws.set_margins(0.75, 0.75, 1.0, 1.0, 0.5, 0.5);
}

fn dasar(ukuran: f64) -> Format {
    Format::new().set_font_name(FONT).set_font_size(ukuran)
}

/// Judul kolom: tebal putih di atas latar teal, rata tengah, bergaris tipis.
fn f_judul(garis: bool) -> Format {
    let mut f = dasar(11.0)
        .set_bold()
        .set_font_color(Color::RGB(0xFFFFFF))
        .set_background_color(Color::RGB(TEAL))
        .set_align(FormatAlign::Center)
        .set_align(FormatAlign::VerticalCenter)
        .set_text_wrap();
    if garis {
        f = f.set_border(FormatBorder::Thin).set_border_color(Color::RGB(GARIS));
    }
    f
}

fn tulis(ws: &mut Worksheet, r: u32, c: u16, teks: &str, f: &Format) -> Result<(), XlsxError> {
    if teks.is_empty() {
        ws.write_blank(r, c, f)?;
    } else {
        ws.write_string_with_format(r, c, teks, f)?;
    }
    Ok(())
}

/// Tabel rujukan dua kolom (judul + baris dari DB), lebar kolom tertentu.
fn sheet_rujukan(
    wb: &mut Workbook,
    nama: &str,
    lebar: (f64, f64),
    judul: (&str, &str),
    baris: &[(Option<String>, Option<String>)],
) -> Result<(), XlsxError> {
    let ws = wb.add_worksheet();
    ws.set_name(nama)?;
    margin_bawaan(ws);
    ws.set_column_width(0, lebar.0)?;
    ws.set_column_width(1, lebar.1)?;
    let f = f_judul(false);
    ws.write_string_with_format(0, 0, judul.0, &f)?;
    ws.write_string_with_format(0, 1, judul.1, &f)?;
    for (i, (a, b)) in baris.iter().enumerate() {
        if let Some(a) = a {
            ws.write_string(i as u32 + 1, 0, a)?;
        }
        if let Some(b) = b {
            ws.write_string(i as u32 + 1, 1, b)?;
        }
    }
    Ok(())
}

/// Lembar "Petunjuk" dua kolom (A tebal, B teks).
fn sheet_petunjuk(wb: &mut Workbook, petunjuk: &[(&str, &str)]) -> Result<(), XlsxError> {
    let ws = wb.add_worksheet();
    ws.set_name("Petunjuk")?;
    margin_bawaan(ws);
    ws.set_column_width(0, 26.0)?;
    ws.set_column_width(1, 80.0)?;
    for (i, (a, b)) in petunjuk.iter().enumerate() {
        let r = i as u32;
        let ukuran = if i == 0 { 11.0 } else { 10.0 };
        tulis(ws, r, 0, a, &dasar(ukuran).set_bold())?;
        tulis(ws, r, 1, b, &dasar(10.0))?;
    }
    Ok(())
}

/// Parameter templat unggah dua kolom-rujukan (penarikan dan kayu tidak diukur).
pub struct Templat<'a> {
    pub nama_sheet: &'a str,
    /// (label, wajib, contoh)
    pub kolom: &'a [(&'a str, bool, &'a str)],
    /// tambahan lebar di atas panjang label
    pub lebar_tambah: usize,
    pub petak: Vec<(Option<String>, Option<String>)>,
    pub rujukan_nama: &'a str,
    pub rujukan_judul: (&'a str, &'a str),
    pub rujukan_lebar: (f64, f64),
    pub rujukan_baris: Vec<(Option<String>, Option<String>)>,
    pub petunjuk: &'a [(&'a str, &'a str)],
}

pub fn templat_unggah(t: &Templat) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    {
        let ws = wb.add_worksheet();
        ws.set_name(t.nama_sheet)?;
        margin_bawaan(ws);
        for (i, (label, wajib, contoh)) in t.kolom.iter().enumerate() {
            let c = i as u16;
            ws.write_string_with_format(0, c, *label, &f_judul(true))?;
            let isi = dasar(10.0)
                .set_italic()
                .set_font_color(Color::RGB(0x6B7280))
                .set_background_color(Color::RGB(if *wajib { WAJIB } else { OPSI }))
                .set_border(FormatBorder::Thin)
                .set_border_color(Color::RGB(GARIS));
            tulis(ws, 1, c, contoh, &isi)?;
            ws.set_column_width(c, std::cmp::max(14, label.chars().count() + t.lebar_tambah) as f64)?;
        }
        ws.set_row_height(0, 30)?;
        ws.set_freeze_panes(1, 0)?;
    }
    sheet_rujukan(&mut wb, "Daftar Petak", (16.0, 30.0), ("Petak", "Blok (Rencana Operasional)"), &t.petak)?;
    sheet_rujukan(&mut wb, t.rujukan_nama, t.rujukan_lebar, t.rujukan_judul, &t.rujukan_baris)?;
    sheet_petunjuk(&mut wb, t.petunjuk)?;
    wb.save_to_buffer()
}

pub const KOLOM_PENARIKAN: [(&str, bool, &str); 8] = [
    ("Petak", true, "AAB43A"),
    ("Tanggal Tebang", false, "2026-09-01"),
    ("Tebangan (Pohon)", false, "190"),
    ("Tanggal Penarikan", true, "2026-09-05"),
    ("Penarikan (Pohon)", false, "175"),
    ("No. BAP", false, "BAP/09/2026"),
    ("Kontraktor", false, "KTR-001"),
    ("Keterangan", false, "Contoh, hapus baris ini"),
];

pub const PETUNJUK_PENARIKAN: [(&str, &str); 10] = [
    ("PETUNJUK PENGISIAN", ""),
    ("", ""),
    ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
    ("Kolom wajib", "Petak dan Tanggal Penarikan. Baris tanpa keduanya dilewati."),
    ("Petak", "Lihat lembar 'Daftar Petak'. Huruf besar/kecil tidak masalah."),
    ("Blok, Luas, Volume", "Tidak perlu diisi. Diambil dari Rencana Operasional petak."),
    ("Tanggal", "Format YYYY-MM-DD, mis. 2026-09-05. Boleh juga tanggal Excel."),
    ("Kontraktor", "Boleh kode atau nama (lihat lembar 'Daftar Kontraktor'). Bila kosong, ikut Rencana Operasional."),
    ("Data yang sudah ada", "Baris dengan Petak + Tanggal Penarikan yang sama akan DIPERBARUI,"),
    ("", "bukan digandakan."),
];

pub const KOLOM_TIDAK_DIUKUR: [(&str, bool, &str); 5] = [
    ("Tanggal", true, "2026-09-05"),
    ("Petak", true, "AAB43A"),
    ("Jenis", false, "Meranti Merah"),
    ("Jumlah (Pohon)", false, "12"),
    ("Keterangan", false, "Contoh, hapus baris ini"),
];

pub const PETUNJUK_TIDAK_DIUKUR: [(&str, &str); 15] = [
    ("PETUNJUK PENGISIAN", ""),
    ("", ""),
    ("Isi lembar ini", "Kayu yang sudah ditarik tetapi tidak diukur, mis. gerowong,"),
    ("", "banir, bengkok, patah, atau gubal."),
    ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
    ("Kolom wajib", "Tanggal dan Petak. Baris tanpa keduanya dilewati."),
    ("Petak", "Lihat lembar 'Daftar Petak'. Huruf besar/kecil tidak masalah."),
    ("Blok", "Tidak perlu diisi. Diambil dari Rencana Operasional petak."),
    ("Tanggal", "Format YYYY-MM-DD, mis. 2026-09-05. Boleh juga tanggal Excel."),
    ("Jenis", "Lihat lembar 'Daftar Jenis'. Boleh dikosongkan."),
    ("Jumlah", "Jumlah pohon, angka bulat. Kosong dianggap 0."),
    ("Data yang sudah ada", "Baris dengan Tanggal + Petak + Jenis yang sama akan DIPERBARUI,"),
    ("", "bukan digandakan."),
    ("Pengaruh ke rekap", "Angkanya mengisi kolom TIDAK DIUKUR dan mengurangi Balance pada"),
    ("", "Rekapitulasi Penarikan & Pengukuran."),
];

// ── templat data pengukuran (`routes/pengukuran.py::download_template`) ─────

/// (kunci, label, contoh 1, contoh 2)
const COLUMNS_PG: [(&str, &str, &str, &str); 18] = [
    ("id_batang", "ID Batang", "BTG-2025-001", "BTG-2025-002"),
    ("tanggal_pengukuran", "Tanggal Pengukuran", "2025-01-15", "2025-01-15"),
    ("blok_rkt", "Blok RKT", "THPB-KUKAR-RKT 2026", "THPB-KUKAR-RKT 2026"),
    ("petak", "Petak", "001", "002"),
    ("kode_tpn", "TPn", "TPN-001", ""),
    ("jenis", "Jenis", "Meranti Merah", "Bangkirai"),
    ("id_barcode", "ID Barcode", "BC-001", "BC-002"),
    ("no_pohon", "Nomor Pohon", "101", "201"),
    ("panjang", "Panjang (m)", "6.50", "5.00"),
    ("diameter_pangkal", "Diameter Pangkal (cm)", "48.0", "52.0"),
    ("diameter_ujung", "Diameter Ujung (cm)", "44.0", "48.0"),
    ("diameter_rata", "Diameter Rata-Rata (cm)", "46.0", "50.0"),
    ("volume", "Volume (m³)", "", ""),
    ("keterangan", "Keterangan", "", "Contoh data"),
    ("kontraktor", "Kontraktor", "PT. Contoh Jaya", ""),
    ("gr", "GR (m³)", "0.2500", ""),
    ("pct_gr", "Persen GR (%)", "10.00", ""),
    ("vol_gr", "Volume GR (m³)", "", ""),
];
const OPSIONAL_PG: [&str; 7] = ["volume", "keterangan", "kontraktor", "gr", "pct_gr", "vol_gr", "kode_tpn"];
const LEBAR_PG: [f64; 17] = [18.0, 18.0, 26.0, 8.0, 22.0, 16.0, 13.0, 10.0, 20.0, 18.0, 22.0, 12.0, 22.0, 26.0, 12.0, 13.0, 15.0];

/// (teks, tebal, warna) — warna kosong = abu tua bawaan
const PETUNJUK_PG: [(&str, bool, &str); 27] = [
    ("PETUNJUK PENGISIAN", true, "0D7A6E"),
    ("", false, ""),
    ("Kolom Wajib Diisi (latar HIJAU):", true, "0D7A6E"),
    ("• ID Batang       - Kode unik batang, contoh: BTG-2025-001", false, ""),
    ("• Tanggal Pengukuran - Format: YYYY-MM-DD, contoh: 2025-01-15", false, ""),
    ("• Blok RKT        - Tulis sama persis dengan Master Blok RKT, mis. THPB-KUKAR-RKT 2026", false, ""),
    ("• Petak           - Nomor petak, contoh: 001", false, ""),
    ("• Jenis           - Nama jenis kayu, contoh: Meranti Merah", false, ""),
    ("• Nomor Pohon     - Nomor urut pohon", false, ""),
    ("• Panjang (m)     - Panjang batang dalam meter, contoh: 6.50", false, ""),
    ("• Diameter Pangkal (cm) - Diameter pangkal dalam cm", false, ""),
    ("• Diameter Ujung (cm)  - Diameter ujung dalam cm", false, ""),
    ("• Diameter Rata-Rata (cm) - Rata-rata diameter pangkal & ujung", false, ""),
    ("", false, ""),
    ("Kolom Opsional (latar KUNING):", true, "92400E"),
    ("• ID Barcode      - Nomor barcode/QR, boleh dikosongkan", false, ""),
    ("• Volume (m³)     - Jika dikosongkan, dihitung OTOMATIS rumus SNI: V = 0,7854 × D² × P / 10.000 (D cm, P m), dibulatkan 2 desimal", false, ""),
    ("• Keterangan      - Catatan tambahan, boleh dikosongkan", false, ""),
    ("• Kontraktor      - Nama kontraktor pelaksana pengukuran, boleh dikosongkan", false, ""),
    ("• GR (m³)        - Nilai Gross Reduction dalam m³, boleh dikosongkan", false, ""),
    ("• Persen GR (%)  - Persentase GR (0-100), boleh dikosongkan", false, ""),
    ("• Volume GR (m³) - Jika dikosongkan, dihitung OTOMATIS dari Volume × Persen GR / 100", false, ""),
    ("", false, ""),
    ("Auto-Generate oleh Sistem:", true, "1D4ED8"),
    ("• Kelompok Jenis  - Otomatis dari nama jenis (Meranti / RC)", false, ""),
    ("• Kelompok Diameter - Otomatis dari diameter rata-rata:", false, ""),
    ("  10-19 cm  |  20-29 cm  |  30-39 cm  |  40-49 cm  |  50-59 cm  |  60 cm Up", false, ""),
];

pub fn templat_pengukuran() -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    {
        let ws = wb.add_worksheet();
        ws.set_name("Data Pengukuran")?;
        margin_bawaan(ws);
        let garis = |f: Format| f.set_border(FormatBorder::Thin).set_border_color(Color::RGB(GARIS));
        let kiri = |f: Format| f.set_align(FormatAlign::Left).set_align(FormatAlign::VerticalCenter);

        // baris 1-2: judul dan sub-judul (digabung A..Q, seperti Flask walau kolomnya 18)
        ws.merge_range(
            0,
            0,
            0,
            16,
            "TEMPLATE DATA PENGUKURAN - PT. ITCI Kartika Utama",
            &dasar(12.0).set_bold().set_font_color(Color::RGB(TEAL)).set_align(FormatAlign::Center).set_align(FormatAlign::VerticalCenter),
        )?;
        ws.set_row_height(0, 28)?;
        ws.merge_range(
            1,
            0,
            1,
            16,
            "Isi data mulai baris 5. Kolom berwarna HIJAU wajib diisi. Kolom KUNING boleh kosong (Volume dihitung otomatis).",
            &dasar(9.0).set_italic().set_font_color(Color::RGB(0x6B7280)).set_align(FormatAlign::Center).set_align(FormatAlign::VerticalCenter),
        )?;
        ws.set_row_height(1, 18)?;
        ws.set_row_height(2, 6)?; // spacer

        // baris 4: judul kolom (garis bawah tebal teal)
        ws.set_row_height(3, 36)?;
        let hdr = f_judul(false)
            .set_border_left(FormatBorder::Thin)
            .set_border_right(FormatBorder::Thin)
            .set_border_top(FormatBorder::Thin)
            .set_border_bottom(FormatBorder::Medium)
            .set_border_left_color(Color::RGB(GARIS))
            .set_border_right_color(Color::RGB(GARIS))
            .set_border_top_color(Color::RGB(GARIS))
            .set_border_bottom_color(Color::RGB(TEAL));
        for (i, (_, label, _, _)) in COLUMNS_PG.iter().enumerate() {
            ws.write_string_with_format(3, i as u16, *label, &hdr)?;
        }

        const TGL: u16 = 1; // kolom tanggal (0-based)
        let tanggal = |teks: &str| -> Option<ExcelDateTime> {
            let b: Vec<&str> = teks.split('-').collect();
            if b.len() != 3 {
                return None;
            }
            ExcelDateTime::from_ymd(b[0].parse().ok()?, b[1].parse().ok()?, b[2].parse().ok()?).ok()
        };

        // baris 5-6: contoh data (tanggal sebagai tanggal Excel supaya muncul pemilih tanggal)
        for (baris, idx) in [(4u32, 2usize), (5, 3)] {
            ws.set_row_height(baris, 18)?;
            for (ci, kol) in COLUMNS_PG.iter().enumerate() {
                let nilai = if idx == 2 { kol.2 } else { kol.3 };
                let mut f = kiri(garis(dasar(10.0).set_font_color(Color::RGB(0x374151)).set_background_color(Color::RGB(0xF8FFFE))));
                if ci as u16 == TGL {
                    f = f.set_num_format("DD/MM/YYYY");
                    if let Some(dt) = tanggal(nilai) {
                        ws.write_datetime_with_format(baris, ci as u16, &dt, &f)?;
                        continue;
                    }
                }
                tulis(ws, baris, ci as u16, nilai, &f)?;
            }
        }

        // baris 7-36: area isi kosong bergaris
        for baris in 6u32..36 {
            ws.set_row_height(baris, 18)?;
            for (ci, kol) in COLUMNS_PG.iter().enumerate() {
                let warna = if OPSIONAL_PG.contains(&kol.0) { OPSI } else { WAJIB };
                let mut f = kiri(garis(dasar(10.0).set_background_color(Color::RGB(warna))));
                if ci as u16 == TGL {
                    f = f.set_num_format("DD/MM/YYYY");
                }
                ws.write_blank(baris, ci as u16, &f)?;
            }
        }

        for (i, lebar) in LEBAR_PG.iter().enumerate() {
            ws.set_column_width(i as u16, *lebar)?;
        }
        ws.set_freeze_panes(4, 0)?;
    }
    {
        let ws = wb.add_worksheet();
        ws.set_name("Petunjuk")?;
        margin_bawaan(ws);
        ws.set_column_width(0, 70.0)?;
        for (i, (teks, tebal, warna)) in PETUNJUK_PG.iter().enumerate() {
            let hex = if warna.is_empty() { 0x374151 } else { u32::from_str_radix(warna, 16).unwrap_or(0x374151) };
            let mut f = dasar(10.0).set_font_color(Color::RGB(hex));
            if *tebal {
                f = f.set_bold();
            }
            tulis(ws, i as u32, 0, teks, &f)?;
            ws.set_row_height(i as u32, 16)?;
        }
    }
    wb.save_to_buffer()
}

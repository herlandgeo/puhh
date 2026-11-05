//! Pembantu pengisian templat .xlsx resmi (padanan `openpyxl.load_workbook` + isi sel) dengan
//! `umya-spreadsheet`: gaya, lebar kolom, gambar, dan rumus templat tetap terjaga.

use crate::guard::ApiError;
use crate::py::galat_500;
use std::path::{Path, PathBuf};
use umya_spreadsheet::{
    structs::{Alignment, HorizontalAlignmentValues, VerticalAlignmentValues, Workbook as Spreadsheet, Worksheet},

};

pub fn dir_templat() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../backend/templates")
}

pub fn buka(path: &Path) -> Result<Spreadsheet, ApiError> {
    umya_spreadsheet::reader::xlsx::read(path).map_err(|e| {
        eprintln!("Gagal membaca templat {}: {e}", path.display());
        galat_500()
    })
}

/// Hapus semua sheet selain `nama`; area cetak sheet dipertahankan (nama terdefinisi dipasang ulang).
pub fn hanya_sheet(book: &mut Spreadsheet, nama: &str) -> Result<(), String> {
    if book.get_sheet_by_name(nama).is_err() {
        return Err(format!("Sheet '{nama}' tidak ada dalam template"));
    }
    let mut area: Vec<(String, String)> = book
        .get_sheet_by_name(nama)
        .map(|w| w.get_defined_names().iter().map(|d| (d.get_name().to_string(), d.get_address())).collect())
        .unwrap_or_default();
    let tanda = format!("'{nama}'!");
    for d in book.get_defined_names() {
        if d.get_address().contains(&tanda) && !area.iter().any(|(n, _)| n == d.get_name()) {
            area.push((d.get_name().to_string(), d.get_address()));
        }
    }
    let n = book.get_sheet_count();
    for i in (0..n).rev() {
        if book.get_sheet(&i).map(|w| w.get_name() != nama).unwrap_or(false) {
            book.remove_sheet(i).map_err(|e| e.to_string())?;
        }
    }
    let ws = book.get_sheet_by_name_mut(nama).map_err(|e| e.to_string())?;
    ws.get_defined_names_mut().clear();
    for (n, a) in area {
        let _ = ws.add_defined_name(n, a);
    }
    for d in ws.get_defined_names_mut() {
        d.set_local_sheet_id(0);
    }
    book.set_active_sheet(0);
    Ok(())
}

pub fn simpan(book: &Spreadsheet) -> Result<Vec<u8>, ApiError> {
    let mut buf = std::io::Cursor::new(Vec::new());
    umya_spreadsheet::writer::xlsx::write_writer(book, &mut buf).map_err(|e| {
        eprintln!("Gagal menulis xlsx: {e}");
        galat_500()
    })?;
    Ok(buf.into_inner())
}

pub fn angka(ws: &mut Worksheet, kol: u32, bar: u32, v: f64, fmt: Option<&str>) {
    let c = ws.get_cell_mut((kol, bar));
    c.set_value_number(v);
    if let Some(f) = fmt {
        c.get_style_mut().get_number_format_mut().set_format_code(f);
    }
}

pub fn teks(ws: &mut Worksheet, kol: u32, bar: u32, v: &str) {
    ws.get_cell_mut((kol, bar)).set_value_string(v);
}

pub fn kosong(ws: &mut Worksheet, kol: u32, bar: u32) {
    ws.get_cell_mut((kol, bar)).set_blank();
}

pub fn nilai(ws: &Worksheet, kol: u32, bar: u32) -> String {
    ws.get_cell((kol, bar)).map(|c| c.get_value().to_string()).unwrap_or_default()
}

/// Samakan rata & format angka sel `ke` dengan sel `dari`.
pub fn samakan(ws: &mut Worksheet, dari: (u32, u32), ke: (u32, u32), rata: bool, fmt: bool) {
    let (al, nf) = match ws.get_cell(dari) {
        Some(c) => (c.get_style().get_alignment().cloned(), c.get_style().get_number_format().cloned()),
        None => return,
    };
    let t = ws.get_cell_mut(ke);
    if rata {
        if let Some(a) = al {
            t.get_style_mut().set_alignment(a);
        }
    }
    if fmt {
        if let Some(n) = nf {
            t.get_style_mut().set_number_format(n);
        }
    }
}

pub fn rata_kiri_tengah() -> Alignment {
    let mut a = Alignment::default();
    a.set_horizontal(HorizontalAlignmentValues::Left);
    a.set_vertical(VerticalAlignmentValues::Center);
    a
}

/// `atur_logo_tinggi`: logo banner bertinggi `tinggi_cm`, lebar = tinggi × rasio (emblem bulat).
pub fn logo_tinggi(ws: &mut Worksheet, tinggi_cm: f64, rasio: f64) {
    let cy = (tinggi_cm * 360000.0) as i64;
    let cx = (cy as f64 * rasio) as i64;
    for im in ws.get_image_collection_mut() {
        if let Some(o) = im.get_one_cell_anchor_mut() {
            o.get_extent_mut().set_cx(cx);
            o.get_extent_mut().set_cy(cy);
        }
    }
}

pub const RASIO_BANNER_BULAT: f64 = 345.0 / 126.0;

/// `_sig_path`: berkas gambar tanda tangan rekap (`t_app_config.rekap_ttd_signature`) bila ada.
pub async fn path_tanda_tangan(s: &crate::auth::AppState) -> Option<PathBuf> {
    let row = crate::industri::baris1(s, &crate::db::Param::default(), "SELECT value FROM t_app_config WHERE key='rekap_ttd_signature'")
        .await
        .ok()??;
    let nilai = row.get("value")?.as_str()?.to_string();
    if nilai.is_empty() {
        return None;
    }
    let nama = nilai.rsplit('/').next()?.to_string();
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../backend/uploads").join(nama);
    p.exists().then_some(p)
}

/// umya-spreadsheet tidak mengenal `shrinkToFit`: tambahkan atribut itu pada setiap `<alignment>`
/// di `xl/styles.xml` yang memuat semua atribut `penanda` (mis. gaya khusus sel KET).
pub fn tambah_shrink(xlsx: &[u8], penanda: &[&str]) -> Result<Vec<u8>, ApiError> {
    use std::io::{Read, Write};
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(xlsx)).map_err(|_| galat_500())?;
    let mut out = std::io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut out);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for i in 0..z.len() {
            let mut f = z.by_index(i).map_err(|_| galat_500())?;
            let nama = f.name().map_err(|_| galat_500())?.to_string();
            let mut isi = Vec::new();
            f.read_to_end(&mut isi).map_err(|_| galat_500())?;
            if nama == "xl/styles.xml" {
                let teks = String::from_utf8(isi).map_err(|_| galat_500())?;
                let mut hasil = String::with_capacity(teks.len());
                let mut sisa = teks.as_str();
                while let Some(i) = sisa.find("<alignment") {
                    let akhir = i + sisa[i..].find('>').unwrap_or(sisa.len() - i);
                    let tag = &sisa[i..akhir];
                    hasil.push_str(&sisa[..i]);
                    if penanda.iter().all(|p| tag.contains(p)) && !tag.contains("shrinkToFit") {
                        let (badan, tutup) = if tag.ends_with('/') { (&tag[..tag.len() - 1], "/") } else { (tag, "") };
                        hasil.push_str(&format!("{badan} shrinkToFit=\"1\"{tutup}"));
                    } else {
                        hasil.push_str(tag);
                    }
                    sisa = &sisa[akhir..];
                }
                hasil.push_str(sisa);
                isi = hasil.into_bytes();
            }
            w.start_file(nama, opsi).map_err(|_| galat_500())?;
            w.write_all(&isi).map_err(|_| galat_500())?;
        }
        w.finish().map_err(|_| galat_500())?;
    }
    Ok(out.into_inner())
}

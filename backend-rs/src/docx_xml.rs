//! Penyuntingan templat .docx langsung pada `word/document.xml` (padanan pemakaian `python-docx`
//! yang hanya mengganti teks paragraf/sel): bagian lain berkas dibiarkan persis seperti templat.

use crate::guard::ApiError;
use crate::py::galat_500;
use std::io::{Cursor, Read, Write};

pub struct Docx {
    pub xml: String,
    /// seluruh entri zip lain, disalin apa adanya
    sisa: Vec<(String, Vec<u8>)>,
    urutan: Vec<String>,
}

pub fn buka(bytes: &[u8]) -> Result<Docx, ApiError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| galat_500())?;
    let mut xml = String::new();
    let mut sisa = Vec::new();
    let mut urutan = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|_| galat_500())?;
        let nama = f.name().map(|c| c.to_string()).unwrap_or_default();
        let mut isi = Vec::new();
        f.read_to_end(&mut isi).map_err(|_| galat_500())?;
        urutan.push(nama.clone());
        if nama == "word/document.xml" {
            xml = String::from_utf8_lossy(&isi).to_string();
        } else {
            sisa.push((nama, isi));
        }
    }
    Ok(Docx { xml, sisa, urutan })
}

impl Docx {
    pub fn simpan(&self) -> Result<Vec<u8>, ApiError> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            for nama in &self.urutan {
                zip.start_file(nama.as_str(), opsi).map_err(|_| galat_500())?;
                if nama == "word/document.xml" {
                    zip.write_all(self.xml.as_bytes()).map_err(|_| galat_500())?;
                } else if let Some((_, isi)) = self.sisa.iter().find(|(n, _)| n == nama) {
                    zip.write_all(isi).map_err(|_| galat_500())?;
                }
            }
            zip.finish().map_err(|_| galat_500())?;
        }
        Ok(buf.into_inner())
    }
}

// ── pemindai XML sederhana ──────────────────────────────────

/// Posisi awal tag `<w:NAMA>` atau `<w:NAMA ` (bukan awalan nama lain) mulai dari `dari`.
fn cari_buka(xml: &str, nama: &str, dari: usize) -> Option<usize> {
    let a = format!("<w:{nama}>");
    let b = format!("<w:{nama} ");
    let c = format!("<w:{nama}/>");
    [xml[dari..].find(&a), xml[dari..].find(&b), xml[dari..].find(&c)].into_iter().flatten().min().map(|i| i + dari)
}

/// (mulai, akhir_eksklusif) elemen `w:NAMA` yang diawali di `mulai` (mendukung swa-tutup, tanpa bersarang sama nama).
fn rentang_elemen(xml: &str, nama: &str, mulai: usize) -> Option<(usize, usize)> {
    let kepala_akhir = xml[mulai..].find('>')? + mulai;
    if xml.as_bytes()[kepala_akhir - 1] == b'/' {
        return Some((mulai, kepala_akhir + 1));
    }
    let tutup = format!("</w:{nama}>");
    let i = xml[kepala_akhir..].find(&tutup)? + kepala_akhir;
    Some((mulai, i + tutup.len()))
}

pub fn lepas(t: &str) -> String {
    t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

pub fn escape(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

#[derive(Clone, Copy, Debug)]
pub struct Rentang {
    pub mulai: usize,
    pub akhir: usize,
}

/// Semua elemen `w:p` dalam `xml[dari..sampai]`, dalam urutan dokumen (tidak menelusuri paragraf bersarang).
pub fn paragraf_dalam(xml: &str, dari: usize, sampai: usize) -> Vec<Rentang> {
    let mut hasil = Vec::new();
    let mut pos = dari;
    while let Some(m) = cari_buka(&xml[..sampai], "p", pos) {
        match rentang_elemen(&xml[..sampai], "p", m) {
            Some((a, b)) => {
                hasil.push(Rentang { mulai: a, akhir: b });
                pos = b;
            }
            None => break,
        }
    }
    hasil
}

/// Rentang `w:tbl` tingkat atas (tanpa menelusuri tabel bersarang).
pub fn tabel_atas(xml: &str) -> Vec<Rentang> {
    let mut hasil = Vec::new();
    let mut pos = 0;
    while let Some(m) = xml[pos..].find("<w:tbl>").map(|i| i + pos).or_else(|| xml[pos..].find("<w:tbl ").map(|i| i + pos)) {
        // cari penutup yang seimbang
        let mut kedalaman = 0usize;
        let mut i = m;
        let mut akhir = None;
        while i < xml.len() {
            let sisa = &xml[i..];
            if sisa.starts_with("<w:tbl>") || sisa.starts_with("<w:tbl ") {
                kedalaman += 1;
                i += 7;
            } else if sisa.starts_with("</w:tbl>") {
                kedalaman -= 1;
                i += 8;
                if kedalaman == 0 {
                    akhir = Some(i);
                    break;
                }
            } else {
                i += sisa.chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            }
        }
        match akhir {
            Some(a) => {
                hasil.push(Rentang { mulai: m, akhir: a });
                pos = a;
            }
            None => break,
        }
    }
    hasil
}

/// Sel `w:tc` langsung di dalam satu tabel.
pub fn sel_tabel(xml: &str, tabel: Rentang) -> Vec<Rentang> {
    let mut hasil = Vec::new();
    let mut pos = tabel.mulai + 7;
    while let Some(m) = cari_buka(&xml[..tabel.akhir], "tc", pos) {
        match rentang_elemen(&xml[..tabel.akhir], "tc", m) {
            Some((a, b)) => {
                hasil.push(Rentang { mulai: a, akhir: b });
                pos = b;
            }
            None => break,
        }
    }
    hasil
}

/// Teks paragraf seperti `Paragraph.text` python-docx (w:t, w:tab → \t, w:br → \n).
pub fn teks_paragraf(xml: &str, p: Rentang) -> String {
    let mut t = String::new();
    for r in run_dalam(xml, p) {
        t.push_str(&teks_run(xml, r));
    }
    t
}

pub fn run_dalam(xml: &str, p: Rentang) -> Vec<Rentang> {
    let mut hasil = Vec::new();
    let mut pos = p.mulai + 1;
    while let Some(m) = cari_buka(&xml[..p.akhir], "r", pos) {
        match rentang_elemen(&xml[..p.akhir], "r", m) {
            Some((a, b)) => {
                hasil.push(Rentang { mulai: a, akhir: b });
                pos = b;
            }
            None => break,
        }
    }
    hasil
}

fn teks_run(xml: &str, r: Rentang) -> String {
    let isi = &xml[r.mulai..r.akhir];
    let mut t = String::new();
    let mut i = 0;
    while i < isi.len() {
        let sisa = &isi[i..];
        if sisa.starts_with("<w:t>") || sisa.starts_with("<w:t ") {
            if let Some(g) = sisa.find('>') {
                if let Some(e) = sisa[g..].find("</w:t>") {
                    t.push_str(&lepas(&sisa[g + 1..g + e]));
                    i += g + e + 6;
                    continue;
                }
            }
        } else if sisa.starts_with("<w:tab/>") {
            t.push('\t');
            i += 8;
            continue;
        } else if sisa.starts_with("<w:br/>") || sisa.starts_with("<w:br ") || sisa.starts_with("<w:cr/>") {
            t.push('\n');
        }
        i += sisa.chars().next().map(|c| c.len_utf8()).unwrap_or(1);
    }
    t
}

/// Isi run dari teks: tab → `w:tab`, baris baru → `w:br` (seperti `Run.text` python-docx).
fn isi_run(teks: &str) -> String {
    let mut hasil = String::new();
    let mut buf = String::new();
    let mut tutup = |buf: &mut String, hasil: &mut String| {
        if !buf.is_empty() {
            hasil.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t>", escape(buf)));
            buf.clear();
        }
    };
    for c in teks.chars() {
        match c {
            '\t' => {
                tutup(&mut buf, &mut hasil);
                hasil.push_str("<w:tab/>");
            }
            '\n' | '\r' => {
                tutup(&mut buf, &mut hasil);
                hasil.push_str("<w:br/>");
            }
            x => buf.push(x),
        }
    }
    tutup(&mut buf, &mut hasil);
    hasil
}

/// `Run.text = teks`: buang isi run selain `w:rPr`, tulis teks baru.
pub fn set_teks_run(xml: &str, r: Rentang, teks: &str) -> String {
    let isi = &xml[r.mulai..r.akhir];
    let g = isi.find('>').unwrap_or(0);
    if isi.as_bytes().get(g.wrapping_sub(1)) == Some(&b'/') {
        let kepala = &isi[..g - 1];
        return format!("{kepala}>{}</w:r>", isi_run(teks));
    }
    let kepala = &isi[..=g];
    let rpr = match (isi.find("<w:rPr>"), isi.find("</w:rPr>")) {
        (Some(a), Some(b)) => &isi[a..b + 8],
        _ => "",
    };
    format!("{kepala}{rpr}{}</w:r>", isi_run(teks))
}

/// Ganti teks paragraf: run pertama memuat teks baru, run lain dikosongkan (seperti skrip Flask).
pub fn ganti_paragraf(xml: &mut String, p: Rentang, baru: &str) {
    let runs = run_dalam(xml, p);
    if runs.is_empty() {
        return;
    }
    // dari belakang agar posisi awal tetap valid
    for (i, r) in runs.iter().enumerate().rev() {
        let isi = if i == 0 { baru } else { "" };
        let ganti = set_teks_run(xml, *r, isi);
        xml.replace_range(r.mulai..r.akhir, &ganti);
    }
}

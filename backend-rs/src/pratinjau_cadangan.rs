//! Jalur cadangan pratinjau — padanan bagian `services/office_pdf_service.py`:
//!
//! - [`html_sederhana`] (`office_ke_html_sederhana`): isi berkas tanpa tata letak cetak; .docx lewat
//!   `docx_html::ke_html` (padanan mammoth), .xlsx lewat umya (nilai, sel gabung, perataan, tebal;
//!   rumus dikosongkan seperti openpyxl `data_only=False`). Kerangka halaman = `pratinjau_sederhana.html`
//!   yang dibangkitkan dari fungsi Python (`tests/gen_pratinjau_sederhana.py`).
//! - [`office_ke_pdf`] (`office_ke_pdf`): LibreOffice `--convert-to pdf` (satu proses untuk semua
//!   berkas), PDF digabung dengan lopdf. Tidak diporting: `rapikan_tabel_docx` (penyesuaian lebar
//!   kolom tabel .docx sebelum konversi), jadi lebar kolom bisa berbeda dari Flask.
//!
//! Flask memakai LibreOffice + pdftohtml untuk HTML cadangan bila LibreOffice terpasang; Rust selalu
//! memakai tampilan sederhana.

use std::path::PathBuf;
use umya_spreadsheet::EnumTrait;

const KERANGKA: &str = include_str!("pratinjau_sederhana.html");

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#x27;")
}

/// Lokasi LibreOffice (`soffice_path`), atau None.
pub fn soffice() -> Option<PathBuf> {
    let jalur = std::env::var_os("PATH").unwrap_or_default();
    for nama in ["soffice", "libreoffice"] {
        for dir in std::env::split_paths(&jalur) {
            for ext in ["", ".exe", ".com", ".bat"] {
                let p = dir.join(format!("{nama}{ext}"));
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    [r"C:\Program Files\LibreOffice\program\soffice.exe", r"C:\Program Files (x86)\LibreOffice\program\soffice.exe"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

fn xlsx_ke_tabel(blob: &[u8]) -> Result<String, String> {
    let book = umya_spreadsheet::reader::xlsx::read_reader(std::io::Cursor::new(blob.to_vec()), true).map_err(|e| format!("{e:?}"))?;
    let mut bagian = String::new();
    for ws in book.get_sheet_collection() {
        let mut span = std::collections::HashMap::new();
        let mut lewati = std::collections::HashSet::new();
        for rng in ws.get_merge_cells() {
            let (Some(c1), Some(r1), Some(c2), Some(r2)) = (
                rng.get_coordinate_start_col().map(|c| c.get_num()),
                rng.get_coordinate_start_row().map(|r| r.get_num()),
                rng.get_coordinate_end_col().map(|c| c.get_num()),
                rng.get_coordinate_end_row().map(|r| r.get_num()),
            ) else {
                continue;
            };
            span.insert((r1, c1), (r2 - r1 + 1, c2 - c1 + 1));
            for r in r1..=r2 {
                for c in c1..=c2 {
                    if (r, c) != (r1, c1) {
                        lewati.insert((r, c));
                    }
                }
            }
        }
        // openpyxl: sel gabung ikut memperluas max_row/max_column
        let (mut maks_kol, mut maks_bar) = ws.get_highest_column_and_row();
        for ((r, c), (rs, cs)) in &span {
            maks_bar = maks_bar.max(r + rs - 1);
            maks_kol = maks_kol.max(c + cs - 1);
        }
        let mut baris = String::new();
        for r in 1..=maks_bar {
            baris.push_str("<tr>");
            for c in 1..=maks_kol {
                if lewati.contains(&(r, c)) {
                    continue;
                }
                let sel = ws.get_cell((c, r));
                let (teks, angka, tengah, kanan, tebal) = match sel {
                    None => (String::new(), false, false, false, false),
                    Some(s) => {
                        let rumus = s.is_formula();
                        let v = match s.get_raw_value() {
                            _ if rumus => String::new(),
                            umya_spreadsheet::CellRawValue::Bool(b) => if *b { "True".into() } else { "False".into() },
                            _ => s.get_value().to_string(),
                        };
                        let angka = !rumus && matches!(s.get_raw_value(), umya_spreadsheet::CellRawValue::Numeric(_));
                        let st = s.get_style();
                        let h = st.get_alignment().map(|a| a.get_horizontal().value_string().to_string()).unwrap_or_default();
                        let tebal = st.get_font().map(|f| f.get_bold()).unwrap_or(false);
                        (v, angka, h == "center", h == "right", tebal)
                    }
                };
                let mut kelas = Vec::new();
                if tengah {
                    kelas.push("c");
                } else if kanan || angka {
                    kelas.push("r");
                }
                if tebal {
                    kelas.push("b");
                }
                let (rs, cs) = span.get(&(r, c)).copied().unwrap_or((1, 1));
                let mut atr = String::new();
                if rs > 1 {
                    atr.push_str(&format!(" rowspan=\"{rs}\""));
                }
                if cs > 1 {
                    atr.push_str(&format!(" colspan=\"{cs}\""));
                }
                if !kelas.is_empty() {
                    atr.push_str(&format!(" class=\"{}\"", kelas.join(" ")));
                }
                let isi = if teks.is_empty() { "&nbsp;".to_string() } else { esc(&teks) };
                baris.push_str(&format!("<td{atr}>{isi}</td>"));
            }
            baris.push_str("</tr>");
        }
        bagian.push_str(&format!("<div class=\"lembar\"><b>{}</b><table>{baris}</table></div>", esc(ws.get_name())));
    }
    Ok(bagian)
}

/// `office_ke_html_sederhana`.
pub fn html_sederhana(dokumen: &[(String, Vec<u8>)], judul: &str, unduhan: &[(String, String)]) -> Result<String, String> {
    let mut bagian = String::new();
    for (nama, data) in dokumen {
        if data.is_empty() {
            continue;
        }
        let l = nama.to_lowercase();
        let hasil = if l.ends_with(".xlsx") || l.ends_with(".xlsm") || l.ends_with(".xls") {
            xlsx_ke_tabel(data)
        } else {
            crate::docx_html::ke_html(data).map(|h| format!("<div class=\"lembar\">{h}</div>"))
        };
        match hasil {
            Ok(h) => bagian.push_str(&h),
            Err(e) => {
                eprintln!("Pratinjau sederhana {nama} gagal: {e}");
                bagian.push_str(&format!("<div class=\"lembar\" style=\"color:#b00\">Gagal menampilkan {}: Error</div>", esc(nama)));
            }
        }
    }
    if bagian.is_empty() {
        return Err("Tidak ada berkas yang bisa ditampilkan".into());
    }
    let tombol: String = unduhan.iter().map(|(l, t)| format!("<button data-unduh=\"{}\">{}</button>", esc(t), esc(l))).collect();
    Ok(KERANGKA.replace("§JUDUL§", &esc(judul)).replace("§TOMBOL§", &tombol).replace("§ISI§", &bagian))
}

/// Gabungkan beberapa PDF (urut) menjadi satu.
fn gabung_pdf(pdf: Vec<Vec<u8>>) -> Result<Vec<u8>, String> {
    use lopdf::{Document, Object, ObjectId};
    use std::collections::BTreeMap;
    if pdf.len() == 1 {
        return Ok(pdf.into_iter().next().unwrap());
    }
    let mut max_id = 1;
    let mut halaman: Vec<(ObjectId, Object)> = Vec::new();
    let mut objek: BTreeMap<ObjectId, Object> = BTreeMap::new();
    for b in pdf {
        let mut d = Document::load_mem(&b).map_err(|e| e.to_string())?;
        d.renumber_objects_with(max_id);
        max_id = d.max_id + 1;
        for (_, id) in d.get_pages() {
            if let Ok(o) = d.get_object(id) {
                halaman.push((id, o.clone()));
            }
        }
        objek.extend(d.objects);
    }
    let mut hasil = Document::with_version("1.5");
    let mut katalog: Option<(ObjectId, Object)> = None;
    let mut pages: Option<(ObjectId, Object)> = None;
    for (id, o) in objek {
        match o.type_name().unwrap_or(b"") {
            b"Catalog" => {
                katalog.get_or_insert((id, o));
            }
            b"Pages" => {
                if let Ok(dict) = o.as_dict() {
                    let mut dict = dict.clone();
                    if let Some((_, ref lama)) = pages {
                        if let Ok(l) = lama.as_dict() {
                            dict.extend(l);
                        }
                    }
                    pages = Some((pages.as_ref().map(|p| p.0).unwrap_or(id), Object::Dictionary(dict)));
                }
            }
            b"Page" | b"Outlines" | b"Outline" => {}
            _ => {
                hasil.objects.insert(id, o);
            }
        }
    }
    let (pages_id, pages_obj) = pages.ok_or("PDF tanpa Pages")?;
    let (kat_id, kat_obj) = katalog.ok_or("PDF tanpa Catalog")?;
    for (id, o) in &halaman {
        if let Ok(dict) = o.as_dict() {
            let mut dict = dict.clone();
            dict.set("Parent", pages_id);
            hasil.objects.insert(*id, Object::Dictionary(dict));
        }
    }
    if let Ok(dict) = pages_obj.as_dict() {
        let mut dict = dict.clone();
        dict.set("Count", halaman.len() as u32);
        dict.set("Kids", halaman.iter().map(|(id, _)| Object::Reference(*id)).collect::<Vec<_>>());
        hasil.objects.insert(pages_id, Object::Dictionary(dict));
    }
    if let Ok(dict) = kat_obj.as_dict() {
        let mut dict = dict.clone();
        dict.set("Pages", pages_id);
        dict.remove(b"Outlines");
        hasil.objects.insert(kat_id, Object::Dictionary(dict));
    }
    hasil.trailer.set("Root", kat_id);
    hasil.max_id = hasil.objects.len() as u32;
    hasil.renumber_objects();
    hasil.compress();
    let mut keluar = Vec::new();
    hasil.save_to(&mut keluar).map_err(|e| e.to_string())?;
    Ok(keluar)
}

/// `office_ke_pdf`: berkas Office → satu PDF gabungan (urut). `Err(None)` = LibreOffice tak ada.
pub async fn office_ke_pdf(dokumen: &[(String, Vec<u8>)]) -> Result<Vec<u8>, Option<String>> {
    let Some(so) = soffice() else { return Err(None) };
    let kerja = std::env::temp_dir().join(format!("office_pdf_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&kerja).map_err(|e| Some(e.to_string()))?;
    let hasil = async {
        let mut berkas = Vec::new();
        for (i, (nama, data)) in dokumen.iter().enumerate() {
            if data.is_empty() {
                continue;
            }
            let aman: String = nama.chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' }).collect();
            let f = kerja.join(format!("{:02}-{aman}", i + 1));
            std::fs::write(&f, data).map_err(|e| e.to_string())?;
            berkas.push(f);
        }
        if berkas.is_empty() {
            return Err("Tidak ada berkas untuk dikonversi".to_string());
        }
        let profil = format!("file:///{}", kerja.join("lo-profile").to_string_lossy().replace('\\', "/").trim_start_matches('/'));
        let mut cmd = tokio::process::Command::new(&so);
        cmd.args(["--headless", "--norestore", "--invisible", &format!("-env:UserInstallation={profil}"), "--convert-to", "pdf", "--outdir"])
            .arg(&kerja)
            .args(&berkas)
            .kill_on_drop(true);
        let keluar = tokio::time::timeout(std::time::Duration::from_secs(180), cmd.output())
            .await
            .map_err(|_| "LibreOffice melewati batas waktu".to_string())?
            .map_err(|e| e.to_string())?;
        let mut pdf = Vec::new();
        for b in &berkas {
            let p = b.with_extension("pdf");
            match std::fs::read(&p) {
                Ok(x) => pdf.push(x),
                Err(_) => eprintln!("LibreOffice gagal mengubah {}: {}", b.display(), String::from_utf8_lossy(&keluar.stderr).chars().take(300).collect::<String>()),
            }
        }
        if pdf.is_empty() {
            return Err("LibreOffice tidak menghasilkan PDF".into());
        }
        gabung_pdf(pdf)
    }
    .await;
    let _ = std::fs::remove_dir_all(&kerja);
    hasil.map_err(Some)
}

#[cfg(test)]
mod tests {
    /// Paritas dengan `office_ke_html_sederhana` (bahan dibuat skrip Python di `target/paritas_sederhana`).
    #[test]
    fn paritas_sederhana() {
        let d = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/paritas_sederhana");
        let Ok(harap) = std::fs::read_to_string(d.join("harap.html")) else { return };
        let dok = vec![
            ("Lampiran.xlsx".to_string(), std::fs::read(d.join("a.xlsx")).unwrap()),
            ("BAST.docx".to_string(), std::fs::read(d.join("b.docx")).unwrap()),
        ];
        let dapat = super::html_sederhana(&dok, "Uji & <judul>", &[("Unduh Excel".into(), "/api/x?a=1&b=2".into())]).unwrap();
        if dapat != harap {
            let i = dapat.chars().zip(harap.chars()).take_while(|(a, b)| a == b).count();
            let p = |s: &str| s.chars().skip(i.saturating_sub(80)).take(200).collect::<String>();
            panic!("beda di {i}\n rust: {}\n py  : {}", p(&dapat), p(&harap));
        }
    }
}

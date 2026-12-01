//! Pembaca xlsx untuk endpoint unggah: padanan `openpyxl.load_workbook(f, data_only=True)`.
//!
//! Dua hal yang tidak diberikan `calamine` apa adanya dan harus ditiru supaya hasilnya sama
//! dengan Flask:
//!  * tipe sel gaya Python: bilangan bulat tersimpan sebagai `Float(190)` di calamine, tetapi
//!    `int` di openpyxl, sehingga `str(v)` menghasilkan "190" dan bukan "190.0";
//!  * `ws.max_row`: openpyxl ikut menghitung sel kosong ber-gaya (baris isian berwarna di templat),
//!    sedangkan rentang calamine berhenti di sel terakhir yang berisi. Tiap baris kosong itu
//!    menambah `dilewati` di Flask, jadi `max_row` dibaca dari XML sheet.

use crate::py::repr_float;
use calamine::{Cell, Data, DataRef, Range, Reader, Xlsx, XlsxError};
use chrono::{NaiveDate, NaiveDateTime};
use serde_json::Value;
use std::io::{Cursor, Read};

/// Nilai sel seperti yang dilihat kode Python.
#[derive(Clone, Debug)]
pub enum Sel {
    Kosong,
    Teks(String),
    Int(i64),
    Float(f64),
    Bool(bool),
    Tgl(NaiveDateTime),
}

impl Sel {
    pub fn dari(d: &Data) -> Sel {
        match d {
            Data::Empty => Sel::Kosong,
            Data::String(s) => Sel::Teks(s.clone()),
            // openpyxl: "190" → int, "175.5" → float; Excel menulis bilangan bulat tanpa ".0"
            Data::Float(f) if f.fract() == 0.0 && f.abs() < 1e15 => Sel::Int(*f as i64),
            Data::Float(f) => Sel::Float(*f),
            Data::Int(i) => Sel::Int(*i),
            Data::Bool(b) => Sel::Bool(*b),
            Data::DateTime(dt) => dt.as_datetime().map(Sel::Tgl).unwrap_or(Sel::Float(dt.as_f64())),
            Data::DateTimeIso(s) | Data::DurationIso(s) => Sel::Teks(s.clone()),
            Data::Error(e) => Sel::Teks(format!("{e}")),
        }
    }

    /// Kebenaran Python (`x or ...`).
    pub fn benar(&self) -> bool {
        match self {
            Sel::Kosong => false,
            Sel::Teks(s) => !s.is_empty(),
            Sel::Int(i) => *i != 0,
            Sel::Float(f) => *f != 0.0,
            Sel::Bool(b) => *b,
            Sel::Tgl(_) => true,
        }
    }

    /// `str(v)` Python.
    pub fn py_str(&self) -> String {
        match self {
            Sel::Kosong => "None".to_string(),
            Sel::Teks(s) => s.clone(),
            Sel::Int(i) => i.to_string(),
            Sel::Float(f) => repr_float(*f),
            Sel::Bool(true) => "True".to_string(),
            Sel::Bool(false) => "False".to_string(),
            Sel::Tgl(t) => t.format("%Y-%m-%d %H:%M:%S").to_string(),
        }
    }

    /// `str(v or "")` Python.
    pub fn teks(&self) -> String {
        if self.benar() { self.py_str() } else { String::new() }
    }

    /// `str(v or "").strip()`.
    pub fn teks_strip(&self) -> String {
        self.teks().trim().to_string()
    }

    /// Nilai JSON untuk fungsi konversi Python (`float(v)`): tanggal tidak bisa dikonversi.
    pub fn nilai(&self) -> Option<Value> {
        match self {
            Sel::Kosong | Sel::Tgl(_) => None,
            Sel::Teks(s) => Some(Value::String(s.clone())),
            Sel::Int(i) => Some(Value::from(*i)),
            Sel::Float(f) => serde_json::Number::from_f64(*f).map(Value::Number),
            Sel::Bool(b) => Some(Value::Bool(*b)),
        }
    }
}

/// `_tgl(v)`: tanggal Excel maupun teks YYYY-MM-DD / DD-MM-YYYY / DD/MM/YYYY / YYYY/MM/DD → "YYYY-MM-DD".
pub fn tgl_py(v: &Sel) -> Option<String> {
    match v {
        Sel::Kosong => return None,
        Sel::Teks(s) if s.is_empty() => return None,
        Sel::Tgl(t) => return Some(t.format("%Y-%m-%d").to_string()),
        _ => {}
    }
    let t: String = v.py_str().trim().chars().take(10).collect();
    for (pemisah, urutan) in [('-', "ymd"), ('-', "dmy"), ('/', "dmy"), ('/', "ymd")] {
        if let Some(d) = parse_tgl(&t, pemisah, urutan) {
            return Some(d.format("%Y-%m-%d").to_string());
        }
    }
    None
}

/// `strptime` Python: tahun tepat 4 angka, hari/bulan 1-2 angka, tanggal harus ada di kalender.
pub fn parse_tgl(t: &str, pemisah: char, urutan: &str) -> Option<NaiveDate> {
    let b: Vec<&str> = t.split(pemisah).collect();
    if b.len() != 3 || b.iter().any(|x| x.is_empty() || !x.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    let (th, bl, hr) = if urutan == "ymd" { (b[0], b[1], b[2]) } else { (b[2], b[1], b[0]) };
    if th.len() != 4 || bl.len() > 2 || hr.len() > 2 {
        return None;
    }
    let th: i32 = th.parse().ok()?;
    if th < 1 {
        return None;
    }
    NaiveDate::from_ymd_opt(th, bl.parse().ok()?, hr.parse().ok()?)
}

/// `int(float(v)) if v not in (None, "") else None`; galat konversi → None.
pub fn int_float_py(v: &Sel) -> Option<i64> {
    match v {
        Sel::Kosong => return None,
        Sel::Teks(s) if s.is_empty() => return None,
        _ => {}
    }
    let f = crate::py::float_py(v.nilai().as_ref())?;
    if f.is_finite() { Some(f.trunc() as i64) } else { None }
}

/// Lembar kerja terbaca: rentang sel (koordinat absolut) dan `max_row` ala openpyxl (1-based).
pub struct Lembar {
    range: Range<Data>,
    pub max_row: u32,
}

impl Lembar {
    /// Sel pada baris/kolom 1-based; di luar rentang = kosong.
    pub fn sel(&self, baris: u32, kolom: u32) -> Sel {
        if baris == 0 || kolom == 0 {
            return Sel::Kosong;
        }
        match self.range.get_value((baris - 1, kolom - 1)) {
            Some(d) => Sel::dari(d),
            None => Sel::Kosong,
        }
    }

    /// Kolom terakhir yang terisi (1-based); 0 bila lembar kosong.
    pub fn max_kolom(&self) -> u32 {
        self.range.end().map_or(0, |e| e.1 + 1)
    }
}

// Batas unggahan (berkas tak dipercaya). Longgar: LHC satu blok terbesar ±100 ribu baris.
const MAKS_BARIS: u32 = 250_000;
const MAKS_SEL: u64 = 8_000_000;
const MAKS_ISI_ZIP: u64 = 300 * 1024 * 1024;
const TERLALU_BESAR: &str = "Berkas terlalu besar. Pecah menjadi beberapa berkas yang lebih kecil.";

/// Tolak bom zip: ukuran di kepala zip bisa dipalsukan, jadi isi benar-benar diurai (tanpa disimpan).
pub fn periksa_zip(bytes: &[u8]) -> Result<(), String> {
    periksa_zip_batas(bytes, MAKS_ISI_ZIP)
}

fn periksa_zip_batas(bytes: &[u8], maks: u64) -> Result<(), String> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "File is not a zip file".to_string())?;
    let mut sisa = maks;
    for i in 0..z.len() {
        let f = z.by_index(i).map_err(|e| e.to_string())?;
        let n = std::io::copy(&mut f.take(sisa + 1), &mut std::io::sink()).map_err(|e| e.to_string())?;
        sisa = sisa.checked_sub(n).ok_or(TERLALU_BESAR)?;
    }
    Ok(())
}

/// Buka buku kerja setelah isinya dibatasi. calamine memesan memori sebesar `uniqueCount` yang tertulis
/// di sharedStrings (angka palsu = proses mati), jadi angkanya diperiksa lebih dulu.
fn buka_wb(bytes: &[u8]) -> Result<Xlsx<Cursor<Vec<u8>>>, String> {
    periksa_zip(bytes)?;
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "File is not a zip file".to_string())?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let nama = f.name().map(|n| n.to_lowercase()).unwrap_or_default();
        if !nama.ends_with("sharedstrings.xml") {
            continue;
        }
        let mut isi = Vec::new();
        f.read_to_end(&mut isi).map_err(|e| e.to_string())?;
        let teks = String::from_utf8_lossy(&isi);
        for (j, k) in teks.match_indices("uniqueCount") {
            let angka: String = teks[j + k.len()..]
                .chars()
                .skip_while(|c| c.is_whitespace() || matches!(c, '=' | '"' | '\''))
                .take_while(char::is_ascii_digit)
                .collect();
            if !angka.is_empty() && angka.parse::<u64>().map_or(true, |n| n > MAKS_SEL) {
                return Err(TERLALU_BESAR.into());
            }
        }
    }
    Xlsx::new(Cursor::new(bytes.to_vec())).map_err(|e| e.to_string())
}

/// Sel dibaca satu per satu dan dibatasi SEBELUM rentang padat dialokasikan (`worksheet_range`
/// mengalokasikan seluruh persegi panjang dari dua sel yang berjauhan).
fn baca_lembar(wb: &mut Xlsx<Cursor<Vec<u8>>>, bytes: &[u8], nama: &str) -> Result<Lembar, String> {
    let mut sel: Vec<Cell<Data>> = Vec::new();
    match wb.worksheet_cells_reader(nama) {
        Ok(mut r) => {
            while let Some(c) = r.next_cell().map_err(|e| e.to_string())? {
                if matches!(c.get_value(), DataRef::Empty) {
                    continue;
                }
                let pos = c.get_position();
                if pos.0 >= MAKS_BARIS || pos.1 >= 16_384 || sel.len() as u64 >= MAKS_SEL {
                    return Err(TERLALU_BESAR.into());
                }
                sel.push(Cell::new(pos, Data::from(c.get_value().clone())));
            }
        }
        Err(XlsxError::NotAWorksheet(_)) => {} // chartsheet: kosong, seperti worksheet_range
        Err(e) => return Err(e.to_string()),
    }
    let baris = sel.iter().map(|c| c.get_position().0 + 1).max().unwrap_or(1);
    let lebar = sel.iter().map(|c| c.get_position().1 + 1).max().unwrap_or(1);
    if baris as u64 * lebar as u64 > MAKS_SEL {
        return Err(TERLALU_BESAR.into());
    }
    // baris kosong bergaya di bawah data ikut dihitung (openpyxl), tetapi tak melewati batas perulangan
    let atas = MAKS_BARIS.min((MAKS_SEL / lebar as u64) as u32);
    let max_row = max_row_xml(bytes, nama).unwrap_or(baris).min(atas).max(baris);
    Ok(Lembar { range: Range::from_sparse(sel), max_row })
}

/// Buka xlsx: sheet bernama `pilih` bila ada, selain itu sheet pertama. Gagal bila bukan xlsx.
pub fn buka(bytes: &[u8], pilih: &str) -> Result<Lembar, ()> {
    let mut wb = buka_wb(bytes).map_err(|_| ())?;
    let nama = {
        let semua = wb.sheet_names();
        if semua.iter().any(|n| n == pilih) { pilih.to_string() } else { semua.first().cloned().ok_or(())? }
    };
    baca_lembar(&mut wb, bytes, &nama).map_err(|_| ())
}

/// `wb.active`: sheet aktif menurut `activeTab` di workbook.xml (bawaan sheet pertama).
/// Gagal dengan pesan galat Python bila berkas bukan zip (`BadZipFile`).
pub fn buka_aktif(bytes: &[u8]) -> Result<Lembar, String> {
    let mut wb = buka_wb(bytes)?;
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "File is not a zip file".to_string())?;
    let indeks = baca_xml(&mut z, "xl/workbook.xml")
        .and_then(|x| {
            let i = x.find("<workbookView")?;
            let akhir = x[i..].find('>')?;
            atribut(&x[i..i + akhir], "activeTab")?.parse::<usize>().ok()
        })
        .unwrap_or(0);
    let nama = {
        let semua = wb.sheet_names();
        semua.get(indeks).or_else(|| semua.first()).cloned().ok_or_else(|| "Workbook tidak punya sheet".to_string())?
    };
    baca_lembar(&mut wb, bytes, &nama)
}

fn baca_xml(z: &mut zip::ZipArchive<Cursor<&[u8]>>, nama: &str) -> Option<String> {
    let mut f = z.by_name(nama).ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    Some(s)
}

/// Nilai atribut `nama="..."` di dalam satu tag XML.
fn atribut<'a>(tag: &'a str, nama: &str) -> Option<&'a str> {
    let pola = format!(" {nama}=\"");
    let i = tag.find(&pola)? + pola.len();
    let j = tag[i..].find('"')?;
    Some(&tag[i..i + j])
}

fn xml_lepas(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// `ws.max_row` openpyxl: baris terbesar di antara semua elemen `<c r="..">` (berisi ataupun kosong).
fn max_row_xml(bytes: &[u8], nama: &str) -> Option<u32> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let wbxml = baca_xml(&mut z, "xl/workbook.xml")?;
    let mut rid: Option<String> = None;
    for (i, _) in wbxml.match_indices("<sheet ") {
        let akhir = wbxml[i..].find('>')?;
        let tag = &wbxml[i..i + akhir];
        if atribut(tag, "name").map(xml_lepas).as_deref() == Some(nama) {
            rid = atribut(tag, "r:id").map(String::from);
            break;
        }
    }
    let rid = rid?;
    let rels = baca_xml(&mut z, "xl/_rels/workbook.xml.rels")?;
    let mut target: Option<String> = None;
    for (i, _) in rels.match_indices("<Relationship ") {
        let akhir = rels[i..].find('>')?;
        let tag = &rels[i..i + akhir];
        if atribut(tag, "Id") == Some(rid.as_str()) {
            target = atribut(tag, "Target").map(String::from);
            break;
        }
    }
    let target = target?;
    let jalur = match target.strip_prefix('/') {
        Some(mutlak) => mutlak.to_string(),
        None => format!("xl/{target}"),
    };
    let xml = baca_xml(&mut z, &jalur)?;
    let mut maks = 0u32;
    for (i, _) in xml.match_indices("<c r=\"") {
        let sisa = &xml[i + 6..];
        let akhir = sisa.find('"')?;
        let digit: String = sisa[..akhir].chars().skip_while(|c| c.is_ascii_alphabetic()).collect();
        if let Ok(n) = digit.parse::<u32>() {
            maks = maks.max(n);
        }
    }
    Some(maks.max(1))
}

/// `re.sub(r'\.\d+$', '', s)`: buang akhiran potongan `.NN`.
pub fn buang_akhiran_angka(s: &str) -> String {
    if let Some(i) = s.rfind('.') {
        let sisa = &s[i + 1..];
        if !sisa.is_empty() && sisa.chars().all(|c| c.is_ascii_digit()) {
            return s[..i].to_string();
        }
    }
    s.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// xlsx minimal dengan isi `<sheetData>` mentah.
    fn xlsx(data: &str) -> Vec<u8> {
        xlsx_sst(data, "1")
    }

    fn xlsx_sst(data: &str, unik: &str) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        let r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        for (n, isi) in [
            ("_rels/.rels", format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{r}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
            ("xl/sharedStrings.xml", format!("<sst xmlns=\"{ns}\" uniqueCount = '{unik}'><si><t>a</t></si></sst>")),
            ("xl/workbook.xml", format!("<workbook xmlns=\"{ns}\" xmlns:r=\"{r}\"><sheets><sheet name=\"A\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")),
            ("xl/_rels/workbook.xml.rels", format!("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{r}/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>")),
            ("xl/worksheets/sheet1.xml", format!("<worksheet xmlns=\"{ns}\"><sheetData>{data}</sheetData></worksheet>")),
        ] {
            w.start_file(n, o).unwrap();
            w.write_all(isi.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn unggahan_berbahaya_ditolak() {
        // berkas wajar: baris kosong bergaya tetap dihitung
        let l = buka_aktif(&xlsx("<row r=\"2\"><c r=\"B2\"><v>7</v></c></row><row r=\"5\"><c r=\"A5\" s=\"1\"/></row>")).unwrap();
        assert!(matches!(l.sel(2, 2), Sel::Int(7)));
        assert_eq!((l.max_row, l.max_kolom()), (5, 2));
        // nomor baris palsu pada sel kosong: perulangan dibatasi
        let l = buka_aktif(&xlsx("<row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"A4294967295\"/></row>")).unwrap();
        assert_eq!(l.max_row, MAKS_BARIS);
        // dua sel berjauhan: ditolak sebelum alokasi
        for jauh in ["XFD1048576", "XFD200000", "ZZZZZZ9", "A4294967295"] {
            let d = format!("<row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"{jauh}\"><v>1</v></c></row>");
            assert!(buka_aktif(&xlsx(&d)).is_err(), "{jauh}");
            assert!(buka(&xlsx(&d), "A").is_err(), "{jauh}");
        }
        // jumlah string palsu: calamine memesan memori sebesar angka ini
        let satu = "<row r=\"1\"><c r=\"A1\"><v>1</v></c></row>";
        assert!(buka_aktif(&xlsx_sst(satu, "3")).is_ok());
        for n in ["99999999999", "99999999999999999999999"] {
            assert!(buka_aktif(&xlsx_sst(satu, n)).is_err());
        }
        // jumlah isi terurai dibatasi walau berkasnya kecil
        let bom = xlsx(&" ".repeat(2_000_000));
        assert!(bom.len() < 20_000 && periksa_zip_batas(&bom, 1_000_000).is_err() && periksa_zip(&bom).is_ok());
    }
}

//! Pembuat .docx sederhana dari nol (tanpa templat) — padanan dokumen python-docx
//! `services/docx_service.py` yang dipakai lampiran email. Kertas Letter seperti templat
//! bawaan python-docx; isi tabel memakai font DIN Light.

use crate::guard::ApiError;
use crate::py::galat_500;
use serde_json::{Map, Value};
use std::io::Write;

/// Escape teks untuk XML.
fn x(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `_angka(n, desimal)`: format Indonesia (titik ribuan, koma desimal); None → "-".
pub fn angka(v: Option<&Value>, desimal: usize) -> String {
    let f = match v {
        None | Some(Value::Null) => return "-".into(),
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.trim().parse::<f64>().ok(),
        Some(Value::Bool(b)) => Some(*b as i64 as f64),
        Some(o) => return crate::py::str_py(o),
    };
    let Some(f) = f else {
        return v.map(crate::py::str_py).unwrap_or_default();
    };
    let t = format!("{:.*}", desimal, f.abs());
    let (b, p) = t.split_once('.').map(|(b, p)| (b.to_string(), Some(p.to_string()))).unwrap_or((t.clone(), None));
    let mut h = String::new();
    for (i, c) in b.chars().enumerate() {
        if i > 0 && (b.len() - i) % 3 == 0 {
            h.push('.');
        }
        h.push(c);
    }
    if let Some(p) = p {
        h.push(',');
        h.push_str(&p);
    }
    if f < 0.0 && h.chars().any(|c| c.is_ascii_digit() && c != '0') { format!("-{h}") } else { h }
}

const BULAN: [&str; 13] = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September",
    "Oktober", "November", "Desember"];

/// `_tgl_indo`: "2026-04-10" → "10 April 2026"; kosong → "-"; gagal → teks aslinya.
pub fn tgl_indo(t: &str) -> String {
    if t.is_empty() {
        return "-".into();
    }
    match chrono::NaiveDate::parse_from_str(t.get(..10).unwrap_or(t), "%Y-%m-%d") {
        Ok(d) => {
            use chrono::Datelike;
            format!("{} {} {}", d.day(), BULAN[d.month() as usize], d.year())
        }
        Err(_) => t.to_string(),
    }
}

fn paragraf(teks: &str) -> String {
    if teks.is_empty() {
        return "<w:p/>".into();
    }
    format!("<w:p><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", x(teks))
}

/// Sel tabel: lebar (cm), teks, gaya.
struct Sel<'a> {
    lebar_cm: f64,
    teks: &'a str,
    tebal: bool,
    ukuran: u32,
    rata: &'a str,
    latar: Option<&'a str>,
    warna: Option<&'a str>,
    rentang: u32,
}

fn sel(s: &Sel) -> String {
    let mut pr = format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", (s.lebar_cm * 567.0) as i64);
    if s.rentang > 1 {
        pr.push_str(&format!("<w:gridSpan w:val=\"{}\"/>", s.rentang));
    }
    if let Some(bg) = s.latar {
        pr.push_str(&format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{bg}\"/>"));
    }
    let mut rpr = String::from("<w:rFonts w:ascii=\"DIN Light\" w:hAnsi=\"DIN Light\" w:cs=\"DIN Light\"/>");
    if s.tebal {
        rpr.push_str("<w:b/>");
    }
    if let Some(c) = s.warna {
        rpr.push_str(&format!("<w:color w:val=\"{c}\"/>"));
    }
    rpr.push_str(&format!("<w:sz w:val=\"{}\"/>", s.ukuran * 2));
    format!(
        "<w:tc><w:tcPr>{pr}</w:tcPr><w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\"/><w:jc w:val=\"{}\"/></w:pPr>\
         <w:r><w:rPr>{rpr}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p></w:tc>",
        s.rata,
        x(s.teks)
    )
}

/// Kertas Letter tegak (seperti dokumen python-docx `buat_rekap_skshhk`).
const SECT_LETTER: &str = "<w:sectPr><w:pgSz w:w=\"12240\" w:h=\"15840\"/>\
     <w:pgMar w:top=\"1418\" w:right=\"1134\" w:bottom=\"1418\" w:left=\"1701\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/></w:sectPr>";

/// Kemas `document.xml` menjadi berkas .docx (kertas Letter tegak).
pub(crate) fn kemas(isi_body: &str) -> Result<Vec<u8>, ApiError> {
    kemas_dengan(isi_body, SECT_LETTER)
}

/// Kemas `document.xml` dengan pengaturan halaman (`<w:sectPr>`) sendiri.
fn kemas_dengan(isi_body: &str, sect_pr: &str) -> Result<Vec<u8>, ApiError> {
    let dokumen = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
         <w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" \
         xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><w:body>{isi_body}{sect_pr}</w:body></w:document>"
    );
    let berkas: [(&str, String); 4] = [
        (
            "[Content_Types].xml",
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
             <Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
             <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
             <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
             <Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
             <Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\
             </Types>"
                .into(),
        ),
        (
            "_rels/.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
             <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
             <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\
             </Relationships>"
                .into(),
        ),
        (
            "word/_rels/document.xml.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
             <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
             <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>\
             </Relationships>"
                .into(),
        ),
        (
            "word/styles.xml",
            // gaya Normal = Calibri 11 seperti templat python-docx; tabel bergaris "Table Grid"
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
             <w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\
             <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:cs=\"Calibri\"/>\
             <w:sz w:val=\"22\"/><w:lang w:val=\"id-ID\"/></w:rPr></w:rPrDefault>\
             <w:pPrDefault><w:pPr><w:spacing w:after=\"160\" w:line=\"259\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
             <w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style>\
             <w:style w:type=\"table\" w:styleId=\"TableGrid\"><w:name w:val=\"Table Grid\"/><w:tblPr><w:tblBorders>\
             <w:top w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:left w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             <w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             <w:insideH w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             </w:tblBorders><w:tblCellMar><w:left w:w=\"108\" w:type=\"dxa\"/><w:right w:w=\"108\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr></w:style>\
             </w:styles>"
                .into(),
        ),
    ];
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (nama, isi) in berkas.iter().map(|(n, i)| (*n, i.as_str())).chain(std::iter::once(("word/document.xml", dokumen.as_str()))) {
            z.start_file(nama, opsi).map_err(|_| galat_500())?;
            z.write_all(isi.as_bytes()).map_err(|_| galat_500())?;
        }
        z.finish().map_err(|_| galat_500())?;
    }
    Ok(buf.into_inner())
}

/// `buat_rekap_skshhk(data)`: rekap batang per SKSHHK (lampiran email SKSHHK).
pub fn rekap_skshhk(no_skshhk: &str, pembeli: &str, tanggal: &str, no_dkb: &str, batang: &[Map<String, Value>]) -> Result<Vec<u8>, ApiError> {
    let mut b = String::new();
    b.push_str(
        "<w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val=\"26\"/></w:rPr>\
         <w:t>REKAPITULASI KAYU BULAT</w:t></w:r></w:p>",
    );
    b.push_str(&paragraf(&format!("No. SKSHHK  : {no_skshhk}")));
    b.push_str(&paragraf(&format!("Pembeli     : {pembeli}")));
    b.push_str(&paragraf(&format!("Tanggal     : {}", tgl_indo(tanggal))));
    b.push_str(&paragraf(&format!("No. DKB     : {no_dkb}")));
    b.push_str(&paragraf(""));

    const KOLOM: [(&str, f64); 7] =
        [("No", 1.0), ("ID Kayu", 2.2), ("Jenis", 3.5), ("Kelompok", 2.0), ("Ø rata (cm)", 2.0), ("Panjang (m)", 2.0), ("Volume (m³)", 2.2)];
    b.push_str("<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblLook w:val=\"04A0\"/></w:tblPr><w:tblGrid>");
    for (_, w) in KOLOM {
        b.push_str(&format!("<w:gridCol w:w=\"{}\"/>", (w * 567.0) as i64));
    }
    b.push_str("</w:tblGrid><w:tr>");
    for (t, w) in KOLOM {
        b.push_str(&sel(&Sel { lebar_cm: w, teks: t, tebal: true, ukuran: 9, rata: "center", latar: Some("1F5C3A"), warna: Some("FFFFFF"), rentang: 1 }));
    }
    b.push_str("</w:tr>");
    let teks = |r: &Map<String, Value>, k: &str| match r.get(k) {
        None => "-".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => crate::py::str_py(v),
    };
    let mut total = 0.0;
    for (i, r) in batang.iter().enumerate() {
        let no = i + 1;
        let nilai = [
            no.to_string(),
            teks(r, "id_kayu"),
            teks(r, "jenis"),
            teks(r, "kelompok_jenis"),
            angka(r.get("diameter_rata_cm"), 1),
            angka(r.get("panjang_m"), 2),
            angka(r.get("volume_m3"), 2),
        ];
        let rata = ["center", "left", "left", "center", "center", "center", "right"];
        let latar = if no % 2 == 0 { Some("F1F8E9") } else { None };
        b.push_str("<w:tr>");
        for j in 0..7 {
            b.push_str(&sel(&Sel { lebar_cm: KOLOM[j].1, teks: &nilai[j], tebal: false, ukuran: 9, rata: rata[j], latar, warna: None, rentang: 1 }));
        }
        b.push_str("</w:tr>");
        total += crate::bap::angka(r, "volume_m3");
    }
    let lebar_gabung: f64 = KOLOM[..6].iter().map(|k| k.1).sum();
    b.push_str("<w:tr>");
    b.push_str(&sel(&Sel {
        lebar_cm: lebar_gabung,
        teks: &format!("TOTAL  {} Batang", batang.len()),
        tebal: true,
        ukuran: 10,
        rata: "right",
        latar: Some("C8E6C9"),
        warna: None,
        rentang: 6,
    }));
    b.push_str(&sel(&Sel {
        lebar_cm: KOLOM[6].1,
        teks: &angka(Some(&Value::from(total)), 2),
        tebal: true,
        ukuran: 10,
        rata: "right",
        latar: Some("C8E6C9"),
        warna: None,
        rentang: 1,
    }));
    b.push_str("</w:tr></w:tbl><w:p/>");
    kemas(&b)
}

/// Penanda tangan LMKB: jabatan (di atas ruang tanda tangan), nama, keterangan di bawah nama.
pub struct Ttd {
    pub judul: String,
    pub nama: String,
    pub keterangan: String,
}

/// LMKB Word (`/api/laporan/lmkb/download?format=docx`) dari data `lap_lmkb::hitung`:
/// satu tabel kelompok jenis × kelas diameter + Sub Total per kelompok + Total, gaya laporan
/// seragam (header biru `8FAADC` berteks hitam, total kuning `FFF2CC`, font DIN Light),
/// kertas F4 melintang. Tanda tangan: GANISPH di kiri, Kasie. PUHH & PHH di kanan.
///
/// Generator Flask lama (`docx_service.buat_lmkb`) menunggu `detail` datar (`r["jenis"]`)
/// dan selalu gagal `KeyError` dengan keluaran `hitung_lmkb` sekarang; versi ini mengikuti
/// bentuk data yang berlaku.
pub fn lmkb(data: &Value, kiri: Option<Ttd>, kanan: Option<Ttd>, tanggal_ttd: &str) -> Result<Vec<u8>, ApiError> {
    const BIRU: &str = "8FAADC";
    const KUNING: &str = "FFF2CC";
    const KOLOM: [(&str, f64); 11] = [
        ("No", 1.0),
        ("Kelompok Jenis", 3.0),
        ("Kelas Diameter", 3.2),
        ("Batang", 2.0),
        ("Volume (m³)", 2.6),
        ("Batang", 2.0),
        ("Volume (m³)", 2.6),
        ("Batang", 2.0),
        ("Volume (m³)", 2.6),
        ("Batang", 2.0),
        ("Volume (m³)", 2.6),
    ];
    const NILAI: [(&str, &str); 8] = [
        ("saldo_awal_batang", "saldo_awal_b"),
        ("saldo_awal_volume", "saldo_awal_v"),
        ("masuk_batang", "masuk_b"),
        ("masuk_volume", "masuk_v"),
        ("keluar_batang", "keluar_b"),
        ("keluar_volume", "keluar_v"),
        ("saldo_akhir_batang", "saldo_akhir_b"),
        ("saldo_akhir_volume", "saldo_akhir_v"),
    ];
    let h = &data["header"];
    let teks_h = |k: &str| match &h[k] {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        v => crate::py::str_py(v),
    };
    let par = |t: &str, ukuran: u32, tebal: bool, garis_bawah: bool| {
        format!(
            "<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\"/><w:jc w:val=\"center\"/></w:pPr><w:r><w:rPr>\
             <w:rFonts w:ascii=\"DIN Light\" w:hAnsi=\"DIN Light\" w:cs=\"DIN Light\"/>{}{}<w:sz w:val=\"{}\"/></w:rPr>\
             <w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
            if tebal { "<w:b/>" } else { "" },
            if garis_bawah { "<w:u w:val=\"single\"/>" } else { "" },
            ukuran * 2,
            x(t)
        )
    };
    let mut b = String::new();
    b.push_str(&par("LAPORAN MUTASI KAYU BULAT", 14, true, false));
    b.push_str(&par(&format!("PT. ITCI Kartika Utama - {}", teks_h("kode_tpk")), 11, false, false));
    b.push_str(&par(&format!("Periode: {} {} ({})", teks_h("nama_bulan"), teks_h("tahun"), teks_h("periode")), 11, false, false));
    b.push_str("<w:p/>");

    b.push_str(
        "<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\" w:type=\"auto\"/>\
         <w:jc w:val=\"center\"/><w:tblLook w:val=\"04A0\"/></w:tblPr><w:tblGrid>",
    );
    for (_, w) in KOLOM {
        b.push_str(&format!("<w:gridCol w:w=\"{}\"/>", (w * 567.0) as i64));
    }
    b.push_str("</w:tblGrid>");
    let lebar = |a: usize, n: usize| KOLOM[a..a + n].iter().map(|k| k.1).sum::<f64>();
    // sel judul: biru, tebal, rata tengah vertikal; `vmerge` untuk gabungan dua baris judul
    let kepala = |teks: &str, lebar_cm: f64, rentang: u32, vmerge: Option<&str>| {
        let c = sel(&Sel { lebar_cm, teks, tebal: true, ukuran: 9, rata: "center", latar: Some(BIRU), warna: None, rentang });
        let tambah = match vmerge {
            Some(v) => format!("<w:vMerge w:val=\"{v}\"/><w:vAlign w:val=\"center\"/>"),
            None => "<w:vAlign w:val=\"center\"/>".into(),
        };
        let c = c.replacen("</w:tcPr>", &format!("{tambah}</w:tcPr>"), 1);
        if vmerge == Some("continue") {
            let a = c.find("<w:p>").unwrap_or(c.len());
            format!("{}<w:p/></w:tc>", &c[..a])
        } else {
            c
        }
    };
    b.push_str("<w:tr><w:trPr><w:tblHeader/></w:trPr>");
    for (i, t) in ["No", "Kelompok Jenis", "Kelas Diameter"].iter().enumerate() {
        b.push_str(&kepala(t, KOLOM[i].1, 1, Some("restart")));
    }
    for (i, t) in ["Saldo Awal", "Masuk", "Keluar", "Saldo Akhir"].iter().enumerate() {
        b.push_str(&kepala(t, lebar(3 + i * 2, 2), 2, None));
    }
    b.push_str("</w:tr><w:tr><w:trPr><w:tblHeader/></w:trPr>");
    for k in &KOLOM[..3] {
        b.push_str(&kepala("", k.1, 1, Some("continue")));
    }
    for (t, w) in &KOLOM[3..] {
        b.push_str(&kepala(t, *w, 1, None));
    }
    b.push_str("</w:tr>");

    // batang tanpa desimal, volume 2 desimal (format Indonesia)
    let nilai = |b: &mut String, ambil: &dyn Fn(usize) -> Option<Value>, tebal: bool, latar: Option<&str>| {
        for j in 0..8 {
            let t = angka(ambil(j).as_ref(), if j % 2 == 0 { 0 } else { 2 });
            b.push_str(&sel(&Sel { lebar_cm: KOLOM[3 + j].1, teks: &t, tebal, ukuran: 9, rata: "right", latar, warna: None, rentang: 1 }));
        }
    };
    let biasa = |lebar_cm: f64, teks: &str, rata: &str| sel(&Sel { lebar_cm, teks, tebal: false, ukuran: 9, rata, latar: None, warna: None, rentang: 1 });
    let kosong = Vec::new();
    let mut no = 0;
    for grup in data["detail"].as_array().unwrap_or(&kosong) {
        let kel = grup["kelompok_jenis"].as_str().unwrap_or("");
        for r in grup["baris"].as_array().unwrap_or(&kosong) {
            no += 1;
            b.push_str("<w:tr><w:trPr><w:cantSplit/></w:trPr>");
            b.push_str(&biasa(KOLOM[0].1, &no.to_string(), "center"));
            b.push_str(&biasa(KOLOM[1].1, kel, "left"));
            b.push_str(&biasa(KOLOM[2].1, r["kelas_diam_label"].as_str().unwrap_or(""), "left"));
            nilai(&mut b, &|j| r.get(NILAI[j].0).cloned(), false, None);
            b.push_str("</w:tr>");
        }
        b.push_str("<w:tr><w:trPr><w:cantSplit/></w:trPr>");
        let judul_sub = format!("Sub Total {kel}");
        b.push_str(&sel(&Sel { lebar_cm: lebar(0, 3), teks: &judul_sub, tebal: true, ukuran: 9, rata: "center", latar: Some(KUNING), warna: None, rentang: 3 }));
        let sub = &grup["subtotal"];
        nilai(&mut b, &|j| sub.get(NILAI[j].1).cloned(), true, Some(KUNING));
        b.push_str("</w:tr>");
    }
    b.push_str("<w:tr><w:trPr><w:cantSplit/></w:trPr>");
    b.push_str(&sel(&Sel { lebar_cm: lebar(0, 3), teks: "TOTAL", tebal: true, ukuran: 10, rata: "center", latar: Some(KUNING), warna: None, rentang: 3 }));
    let total = &data["total"];
    nilai(&mut b, &|j| total.get(NILAI[j].1).cloned(), true, Some(KUNING));
    b.push_str("</w:tr></w:tbl><w:p/>");

    // ── tanda tangan: tabel dua kolom tanpa garis ──
    let blok = |t: Option<Ttd>, judul_bawaan: &str, baris_atas: &str| -> String {
        let t = t.unwrap_or(Ttd { judul: judul_bawaan.into(), nama: String::new(), keterangan: String::new() });
        let mut c = String::from("<w:tc><w:tcPr><w:tcW w:w=\"7371\" w:type=\"dxa\"/></w:tcPr>");
        c.push_str(&par(baris_atas, 10, false, false));
        c.push_str(&par(&t.judul, 10, false, false));
        for _ in 0..4 {
            c.push_str(&par("", 10, false, false));
        }
        if t.nama.is_empty() {
            c.push_str(&par("(__________________________)", 10, true, false));
        } else {
            c.push_str(&par(&t.nama, 10, true, true));
        }
        c.push_str(&par(&t.keterangan, 10, false, false));
        c.push_str("</w:tc>");
        c
    };
    b.push_str(
        "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:jc w:val=\"center\"/><w:tblBorders>\
         <w:top w:val=\"nil\"/><w:left w:val=\"nil\"/><w:bottom w:val=\"nil\"/><w:right w:val=\"nil\"/>\
         <w:insideH w:val=\"nil\"/><w:insideV w:val=\"nil\"/></w:tblBorders><w:tblLook w:val=\"04A0\"/></w:tblPr>\
         <w:tblGrid><w:gridCol w:w=\"7371\"/><w:gridCol w:w=\"7371\"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>",
    );
    b.push_str(&blok(kiri, "GANISPH PKB", "Dibuat oleh,"));
    b.push_str(&blok(kanan, "Kasie. PUHH & PHH", &format!("{}, Diperiksa oleh,", tgl_indo(tanggal_ttd))));
    b.push_str("</w:tr></w:tbl>");

    // F4/Folio melintang 33 × 21,5 cm, margin 1,5 cm
    let sect = "<w:sectPr><w:pgSz w:w=\"18711\" w:h=\"12191\" w:orient=\"landscape\"/>\
                <w:pgMar w:top=\"851\" w:right=\"851\" w:bottom=\"851\" w:left=\"851\" w:header=\"567\" w:footer=\"567\" w:gutter=\"0\"/></w:sectPr>";
    kemas_dengan(&b, sect)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn angka_seperti_python() {
        assert_eq!(angka(Some(&json!("1234.5")), 2), "1.234,50");
        assert_eq!(angka(Some(&json!(0.125)), 2), "0,12");
        assert_eq!(angka(None, 2), "-");
        assert_eq!(angka(Some(&json!("abc")), 2), "abc");
        assert_eq!(angka(Some(&json!(-1234567.0)), 1), "-1.234.567,0");
    }

    #[test]
    fn tanggal_indonesia() {
        assert_eq!(tgl_indo("2026-04-10"), "10 April 2026");
        assert_eq!(tgl_indo(""), "-");
        assert_eq!(tgl_indo("x"), "x");
    }

    #[test]
    fn docx_terbaca() {
        let r = json!({"id_kayu": "A1 & <B>", "jenis": "Meranti", "kelompok_jenis": "Meranti", "diameter_rata_cm": "45.5", "panjang_m": "12.3", "volume_m3": "1.2345"});
        let isi = rekap_skshhk("KB.B.1", "PT X", "2026-04-10", "", &[r.as_object().unwrap().clone()]).unwrap();
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(isi)).unwrap();
        let mut doc = String::new();
        std::io::Read::read_to_string(&mut z.by_name("word/document.xml").unwrap(), &mut doc).unwrap();
        assert!(doc.contains("A1 &amp; &lt;B&gt;"));
        assert!(doc.contains("TOTAL  1 Batang"));
        assert!(doc.contains("1,23"));
        assert!(doc.contains("10 April 2026"));
    }

    #[test]
    fn lmkb_docx_terbaca() {
        let sel = json!({"saldo_awal_b": 1200, "saldo_awal_v": 1234.5, "masuk_b": 3, "masuk_v": 1.0,
                         "keluar_b": 0, "keluar_v": 0.0, "saldo_akhir_b": 1203, "saldo_akhir_v": 1235.5});
        let data = json!({
            "header": {"tahun": 2026, "bulan": 4, "nama_bulan": "April", "periode": "2026-04-01 s/d 2026-04-30", "kode_tpk": "TPK-HTN-KM88"},
            "detail": [{"kelompok_jenis": "Meranti", "baris": [
                {"kelas_diam_label": "KBK (≤19 cm)", "saldo_awal_batang": 1200, "saldo_awal_volume": 1234.5,
                 "masuk_batang": 3, "masuk_volume": 1.0, "keluar_batang": 0, "keluar_volume": 0.0,
                 "saldo_akhir_batang": 1203, "saldo_akhir_volume": 1235.5}],
                "subtotal": sel.clone()}],
            "total": sel
        });
        let kanan = Ttd { judul: "Kasie. PUHH & PHH".into(), nama: "Budi <B>".into(), keterangan: "No. Reg 1".into() };
        let isi = lmkb(&data, None, Some(kanan), "2026-04-30").unwrap();
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(isi)).unwrap();
        let mut doc = String::new();
        std::io::Read::read_to_string(&mut z.by_name("word/document.xml").unwrap(), &mut doc).unwrap();
        assert!(doc.contains("TPK-HTN-KM88"));
        assert!(doc.contains("Sub Total Meranti"));
        assert!(doc.contains("1.234,50"));
        assert!(doc.contains(">1.203<"));
        assert!(doc.contains("Budi &lt;B&gt;"));
        assert!(doc.contains("Kasie. PUHH &amp; PHH"));
        assert!(doc.contains("GANISPH PKB"));
        assert!(doc.contains("30 April 2026"));
        assert!(doc.contains("w:orient=\"landscape\""));
        assert_eq!(doc.matches("<w:tc>").count(), doc.matches("</w:tc>").count());
        assert_eq!(doc.matches("<w:tr>").count(), doc.matches("</w:tr>").count());
    }
}

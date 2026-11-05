//! BAP kayu olahan (.docx) — padanan `services/bap_olahan_docx.py` + rute
//! `/api/industri/bap-olahan/{id}/download` (BAST) dan `/bapb` di `routes/industri.py`.
//!
//! Kerangka = templat BAP kayu bulat (`templates/bap/BAP_BASTK.docx`, `BAP_BAPB.docx`): kop,
//! footer, ukuran kertas & margin tetap; seluruh badan dibuang lalu ditulis ulang dengan XML yang
//! sama dengan keluaran python-docx (lebar kolom bawaan = lebar blok / jumlah kolom, `tcW` per sel,
//! run kosong tanpa `w:t`, `w:tblBorders` ditempel di akhir `w:tblPr`).
//! Pratinjau (`/preview`) tetap di Flask (render HTML `cetak_html_service`).

use crate::auth::AppState;
use crate::db::Param;
use crate::docx_xml as dx;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris1, cd_lampiran, galat, hari_ini, Baris};
use crate::industri_dok::{bap_olahan, nomor_bap_olahan};
use crate::py::{galat_500, str_py};
use axum::{
    extract::{ConnectInfo, Path, Request, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::Value;
use std::net::SocketAddr;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/industri/bap-olahan/{id_ba}/download", get(unduh_bast))
        .route("/api/industri/bap-olahan/{id_ba}/bapb", get(unduh_bapb))
}

const DOCX_MIME: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const BULAN: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const HARI: [&str; 7] = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

fn jenis_label(j: &str) -> Option<&'static str> {
    match j.to_lowercase().as_str() {
        "gergajian" => Some("Kayu Gergajian"),
        "serpih" => Some("Kayu Serpih"),
        "chipper" => Some("Kayu Chipper"),
        _ => None,
    }
}

/// `Cm(x)` dalam twips (python-docx: Emu → `round(emu / 635)`).
fn cm(x: f64) -> i64 {
    ((x * 360000.0).trunc() / 635.0).round() as i64
}

// ── data dokumen (`_data_dokumen_bap_olahan`) ───────────────

#[derive(Default)]
struct Data {
    nomor_ba: String,
    nomor_bapb: String,
    tanggal: NaiveDate,
    jenis_produksi: Option<String>,
    no_dokumen: Option<String>,
    no_po_ko: Option<String>,
    pembeli: Option<String>,
    tujuan_bongkar: Option<String>,
    alamat_bongkar: Option<String>,
    kode_tpk: Option<String>,
    nama_tpk: Option<String>,
    pihak_pertama: Option<String>,
    jabatan_pertama: Option<String>,
    pihak_kedua: Option<String>,
    petugas_industri: Option<String>,
    ganis_pkgr: Option<String>,
    no_reg_ganis_pkgr: Option<String>,
    item: Vec<Baris>,
}

/// Nilai teks "benar" (bukan NULL / kosong) seperti `x or ...` Python.
fn tx(m: &Baris, k: &str) -> Option<String> {
    match m.get(k) {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(v) => Some(str_py(v)),
    }
}

/// `_tanggal(t)`: tanggal ISO, gagal → hari ini.
fn tanggal(t: Option<&str>) -> NaiveDate {
    t.and_then(|x| NaiveDate::parse_from_str(&x.chars().take(10).collect::<String>(), "%Y-%m-%d").ok()).unwrap_or_else(hari_ini)
}

async fn data_dokumen(s: &AppState, ba: &Baris, p: &Baris, item: Vec<Baris>) -> Result<Data, ApiError> {
    let kode_tpk = tx(p, "kode_tpk");
    let nama_tpk = match &kode_tpk {
        Some(k) => {
            let mut q = Param::default();
            let x = q.ikat_str(k);
            baris1(s, &q, &format!("SELECT nama_tpk FROM m_tpk WHERE kode_tpk={x}")).await?.and_then(|r| tx(&r, "nama_tpk"))
        }
        None => None,
    };
    let no_ba = tx(ba, "no_ba").unwrap_or_default();
    let tgl = tanggal(ba.get("tanggal_iso").and_then(Value::as_str));
    let jenis = tx(p, "jenis_produksi");
    let urut = no_ba.split("-BAO-").next().unwrap_or("").to_string();
    let no_po = item.iter().find_map(|x| tx(x, "no_po_ko"));
    Ok(Data {
        nomor_ba: tx(ba, "nomor_ba").unwrap_or_else(|| no_ba.clone()),
        nomor_bapb: nomor_bap_olahan(&urut, tgl, jenis.as_deref(), "BAP"),
        tanggal: tgl,
        no_dokumen: tx(p, "no_dokumen"),
        no_po_ko: tx(ba, "no_kontrak").or(no_po),
        pembeli: tx(p, "pembeli"),
        tujuan_bongkar: tx(ba, "tujuan_pembeli").or_else(|| tx(p, "tujuan_bongkar")),
        alamat_bongkar: tx(ba, "alamat_pembeli").or_else(|| tx(p, "alamat_bongkar")),
        kode_tpk,
        nama_tpk,
        pihak_pertama: tx(ba, "pihak_pertama"),
        jabatan_pertama: tx(ba, "jabatan_pertama"),
        pihak_kedua: tx(ba, "pihak_kedua"),
        petugas_industri: tx(ba, "petugas_industri"),
        ganis_pkgr: tx(ba, "ganis_pkgr"),
        no_reg_ganis_pkgr: tx(ba, "no_reg_ganis_pkgr").or_else(|| tx(ba, "keterangan")),
        jenis_produksi: jenis,
        item,
    })
}

// ── format angka & tanggal ──────────────────────────────────

fn tanggal_id(d: NaiveDate) -> String {
    format!("{} {} {}", d.day(), BULAN[d.month() as usize], d.year())
}

fn tanggal_kata(d: NaiveDate) -> String {
    format!("{}, {}", HARI[d.weekday().num_days_from_monday() as usize], tanggal_id(d))
}

/// Ribuan bertitik untuk bilangan bulat (`f"{n:,}".replace(",", ".")`).
fn ribuan(n: i64) -> String {
    let t = n.unsigned_abs().to_string();
    let mut o = String::new();
    for (i, c) in t.chars().enumerate() {
        if i > 0 && (t.len() - i) % 3 == 0 {
            o.push('.');
        }
        o.push(c);
    }
    if n < 0 { format!("-{o}") } else { o }
}

/// `float(v)` Python dari nilai JSON (NUMERIC datang sebagai teks).
fn float_v(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(*b as i64 as f64),
        _ => None,
    }
}

/// `_angka(v, d)`: format Indonesia (titik ribuan, koma desimal); gagal → "-".
fn angka(v: Option<f64>, desimal: usize) -> String {
    let Some(x) = v.filter(|x| x.is_finite()) else { return "-".into() };
    let t = format!("{:.*}", desimal, x.abs());
    let (bulat, pecah) = t.split_once('.').map(|(a, b)| (a.to_string(), Some(b.to_string()))).unwrap_or((t.clone(), None));
    let mut o = ribuan(bulat.parse::<i64>().unwrap_or(0));
    if bulat.len() > 18 {
        o = bulat; // di luar i64: tanpa pemisah (tak terjadi pada data kayu)
    }
    if let Some(p) = pecah {
        o.push(',');
        o.push_str(&p);
    }
    // format Python mempertahankan tanda minus, juga untuk hasil bulat nol ("-0,0000")
    if x.is_sign_negative() { format!("-{o}") } else { o }
}

/// `int(x or 0)`.
fn int_v(v: Option<&Value>) -> i64 {
    float_v(v).map(|f| f.trunc() as i64).unwrap_or(0)
}

// ── XML ala python-docx ─────────────────────────────────────

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// `p.add_run(teks)` + `_normal(...)`: \n → w:br, \t → w:tab; teks kosong = tanpa w:t.
fn run(teks: &str, size: u32, bold: bool, underline: bool) -> String {
    let mut o = String::from("<w:r><w:rPr>");
    o.push_str(if bold { "<w:b/>" } else { "<w:b w:val=\"0\"/>" });
    o.push_str("<w:i w:val=\"0\"/>");
    o.push_str(&format!("<w:sz w:val=\"{}\"/>", size * 2));
    o.push_str(if underline { "<w:u w:val=\"single\"/>" } else { "<w:u w:val=\"none\"/>" });
    o.push_str("</w:rPr>");
    let mut buf = String::new();
    let tutup = |buf: &mut String, o: &mut String| {
        if !buf.is_empty() {
            let pres = buf.starts_with(char::is_whitespace) || buf.ends_with(char::is_whitespace);
            o.push_str(&format!("<w:t{}>{}</w:t>", if pres { " xml:space=\"preserve\"" } else { "" }, esc(buf)));
            buf.clear();
        }
    };
    for c in teks.chars() {
        match c {
            '\n' => {
                tutup(&mut buf, &mut o);
                o.push_str("<w:br/>");
            }
            '\t' => {
                tutup(&mut buf, &mut o);
                o.push_str("<w:tab/>");
            }
            x => buf.push(x),
        }
    }
    tutup(&mut buf, &mut o);
    o.push_str("</w:r>");
    o
}

#[derive(Clone, Copy)]
enum Rata {
    Kiri,
    Tengah,
    Kanan,
}

fn ppr(spasi_setelah: u32, rata: Option<Rata>) -> String {
    let jc = match rata {
        None => String::new(),
        Some(Rata::Kiri) => "<w:jc w:val=\"left\"/>".into(),
        Some(Rata::Tengah) => "<w:jc w:val=\"center\"/>".into(),
        Some(Rata::Kanan) => "<w:jc w:val=\"right\"/>".into(),
    };
    format!("<w:pPr><w:spacing w:after=\"{}\"/>{jc}</w:pPr>", spasi_setelah * 20)
}

/// `_p(doc, teks, ...)`.
fn par(teks: &str, bold: bool, size: u32, rata: Option<Rata>, spasi: u32) -> String {
    format!("<w:p>{}{}</w:p>", ppr(spasi, rata), run(teks, size, bold, false))
}

/// Sel tabel: lebar `tcW` (dxa), isi paragraf (XML) — kosong = `<w:p/>`.
fn sel(lebar: i64, isi: &str, span: Option<usize>) -> String {
    let gs = span.map(|n| format!("<w:gridSpan w:val=\"{n}\"/>")).unwrap_or_default();
    let isi = if isi.is_empty() { "<w:p/>" } else { isi };
    format!("<w:tc><w:tcPr><w:tcW w:type=\"dxa\" w:w=\"{lebar}\"/>{gs}</w:tcPr>{isi}</w:tc>")
}

const TBL_LOOK: &str =
    "<w:tblLook w:firstColumn=\"1\" w:firstRow=\"1\" w:lastColumn=\"0\" w:lastRow=\"0\" w:noHBand=\"0\" w:noVBand=\"1\" w:val=\"04A0\"/>";

fn tabel(kolom: usize, blok: i64, jc: &str, garis: bool, baris: &[String]) -> String {
    let lebar = col_default(blok, kolom);
    let border = if garis {
        let s = ["top", "left", "bottom", "right", "insideH", "insideV"]
            .iter()
            .map(|x| format!("<w:{x} w:val=\"single\" w:sz=\"6\" w:color=\"000000\"/>"))
            .collect::<String>();
        format!("<w:tblBorders>{s}</w:tblBorders>")
    } else {
        String::new()
    };
    let grid = (0..kolom).map(|_| format!("<w:gridCol w:w=\"{lebar}\"/>")).collect::<String>();
    format!(
        "<w:tbl><w:tblPr><w:tblW w:type=\"auto\" w:w=\"0\"/><w:jc w:val=\"{jc}\"/>{TBL_LOOK}{border}</w:tblPr><w:tblGrid>{grid}</w:tblGrid>{}</w:tbl>",
        baris.concat()
    )
}

/// Lebar kolom bawaan python-docx: `Emu(block_width / cols)` dibulatkan ke twips.
fn col_default(blok_twips: i64, kolom: usize) -> i64 {
    let emu = (blok_twips * 635) / kolom as i64;
    (emu as f64 / 635.0).round() as i64
}

/// `_baris_info`: tabel tanpa garis, tiga kolom (label, ":", isi).
fn baris_info(blok: i64, pasangan: &[(&str, Option<String>)]) -> String {
    let lebar = col_default(blok, 3);
    let isi_sel = |t: &str| format!("<w:p>{}{}</w:p>", ppr(0, None), run(t, 11, false, false));
    let baris: Vec<String> = pasangan
        .iter()
        .map(|(label, isi)| {
            let isi = isi.clone().unwrap_or_else(|| "-".into());
            format!("<w:tr>{}{}{}</w:tr>", sel(cm(4.2), &isi_sel(label), None), sel(cm(0.5), &isi_sel(":"), None), sel(lebar, &isi_sel(&isi), None))
        })
        .collect();
    tabel(3, blok, "left", false, &baris)
}

/// `_tabel_ukuran`: rincian produk + baris JUMLAH (sel 0..2 digabung).
fn tabel_ukuran(blok: i64, item: &[Baris], jenis: Option<&str>) -> String {
    let gergajian = jenis.unwrap_or("").to_lowercase() == "gergajian";
    let judul: &[&str] = if gergajian {
        &["No", "Jenis Kayu", "Kelompok", "Tebal\n(cm)", "Lebar\n(cm)", "Panjang\n(m)", "Jumlah\n(keping)", "Volume\n(m³)"]
    } else {
        &["No", "Jenis Kayu", "Kelompok", "Volume\n(m³)", "Berat\n(ton)"]
    };
    let n = judul.len();
    let lebar_kepala: Vec<i64> = if gergajian {
        [1.0, 3.6, 2.2, 1.8, 1.8, 1.8, 2.4, 2.4].iter().map(|x| cm(*x)).collect()
    } else {
        [1.2, 5.5, 3.0, 3.0, 3.0].iter().map(|x| cm(*x)).collect()
    };
    let bawaan = col_default(blok, n);
    let p_sel = |t: &str, rata: Rata, bold: bool| format!("<w:p>{}{}</w:p>", ppr(0, Some(rata)), run(t, 9, bold, false));
    let mut baris = Vec::new();
    // baris judul: lebar diatur per kolom sebelum baris lain ditambahkan
    baris.push(format!(
        "<w:tr>{}</w:tr>",
        judul.iter().enumerate().map(|(i, j)| sel(lebar_kepala[i], &p_sel(j, Rata::Tengah, true), None)).collect::<String>()
    ));
    let (mut tot_keping, mut tot_vol, mut tot_ton) = (0i64, 0.0f64, 0.0f64);
    for (i, x) in item.iter().enumerate() {
        tot_keping += int_v(x.get("jumlah_keping"));
        tot_vol += float_v(x.get("volume_m3")).unwrap_or(0.0);
        tot_ton += float_v(x.get("berat_ton")).unwrap_or(0.0);
        let teks = |k: &str| tx(x, k).unwrap_or_else(|| "-".into());
        let nilai: Vec<String> = if gergajian {
            vec![
                (i + 1).to_string(),
                teks("jenis_kayu"),
                teks("kelompok_jenis"),
                angka(float_v(x.get("tebal_cm")), 2),
                angka(float_v(x.get("lebar_cm")), 2),
                angka(float_v(x.get("panjang_m")), 2),
                ribuan(int_v(x.get("jumlah_keping"))),
                angka(float_v(x.get("volume_m3")), 4),
            ]
        } else {
            vec![
                (i + 1).to_string(),
                teks("jenis_kayu"),
                teks("kelompok_jenis"),
                angka(float_v(x.get("volume_m3")), 4),
                angka(float_v(x.get("berat_ton")), 2),
            ]
        };
        baris.push(format!(
            "<w:tr>{}</w:tr>",
            nilai
                .iter()
                .enumerate()
                .map(|(ci, t)| {
                    let r = if ci == 0 { Rata::Tengah } else if ci >= 3 { Rata::Kanan } else { Rata::Kiri };
                    sel(bawaan, &p_sel(t, r, false), None)
                })
                .collect::<String>()
        ));
    }
    let akhir: Vec<String> =
        if gergajian { vec![ribuan(tot_keping), angka(Some(tot_vol), 4)] } else { vec![angka(Some(tot_vol), 4), angka(Some(tot_ton), 2)] };
    let mulai = if gergajian { 6 } else { 3 };
    let mut sel_jumlah = sel(bawaan * 3, &p_sel("JUMLAH", Rata::Tengah, true), Some(3));
    for ci in 3..n {
        let isi = if ci >= mulai { p_sel(&akhir[ci - mulai], Rata::Kanan, true) } else { String::new() };
        sel_jumlah.push_str(&sel(bawaan, &isi, None));
    }
    baris.push(format!("<w:tr>{sel_jumlah}</w:tr>"));
    tabel(n, blok, "center", true, &baris)
}

/// `_blok_ttd`: tiap kolom = (judul, sebutan, nama, keterangan).
fn blok_ttd(blok: i64, kolom: &[(&str, String, String, String)]) -> String {
    let lebar = col_default(blok, kolom.len());
    let sel_semua: String = kolom
        .iter()
        .map(|(judul, sebutan, nama, ket)| {
            let isi: [(&str, bool); 6] =
                [(judul, false), (sebutan.as_str(), false), ("", false), ("", false), (nama.as_str(), true), (ket.as_str(), false)];
            let ps: String = isi
                .iter()
                .enumerate()
                .map(|(n, (t, tebal))| {
                    let ukuran = if n == 5 { 9 } else if n == 4 { 11 } else { 10 };
                    format!("<w:p>{}{}</w:p>", ppr(0, Some(Rata::Tengah)), run(t, ukuran, *tebal, *tebal && !t.is_empty()))
                })
                .collect();
            sel(lebar, &ps, None)
        })
        .collect();
    tabel(kolom.len(), blok, "center", false, &[format!("<w:tr>{sel_semua}</w:tr>")])
}

fn info_umum(d: &Data) -> Vec<(&'static str, Option<String>)> {
    let jp = d.jenis_produksi.as_deref().unwrap_or("");
    vec![
        ("Tanggal", Some(tanggal_id(d.tanggal))),
        ("Jenis Produksi", jenis_label(jp).map(String::from).or_else(|| d.jenis_produksi.clone())),
        ("TPK", d.nama_tpk.clone().or_else(|| d.kode_tpk.clone())),
        ("No. Dokumen", d.no_dokumen.clone()),
        ("Kontrak", d.no_po_ko.clone()),
        ("Pembeli", d.pembeli.clone()),
        ("Tujuan Bongkar", d.tujuan_bongkar.clone()),
        ("Alamat Bongkar", d.alamat_bongkar.clone()),
    ]
}

/// Ganti seluruh badan templat (kecuali `w:sectPr` badan) dengan `badan`; kembalikan lebar blok (twips).
fn pasang_badan(doc: &mut dx::Docx, badan_baru: impl FnOnce(i64) -> String) -> Result<(), ApiError> {
    let xml = &doc.xml;
    let a = xml.find("<w:body>").ok_or_else(galat_500)? + "<w:body>".len();
    let z = xml.rfind("</w:body>").ok_or_else(galat_500)?;
    let sect_mulai = xml[a..z].rfind("<w:sectPr").map(|i| i + a);
    let sect = sect_mulai.map(|i| xml[i..z].to_string()).unwrap_or_default();
    let atribut = |tag: &str, nama: &str| -> Option<i64> {
        let i = sect.find(tag)?;
        let akhir = sect[i..].find('>')? + i;
        let kepala = &sect[i..akhir];
        let k = kepala.find(&format!("{nama}=\""))? + nama.len() + 2;
        kepala[k..].split('"').next()?.parse().ok()
    };
    // bawaan python-docx bila templat tak punya ukuran: Letter 8,5" margin 1,25"
    let lebar_hlm = atribut("<w:pgSz", "w:w").unwrap_or(12240);
    let kiri = atribut("<w:pgMar", "w:left").unwrap_or(1800);
    let kanan = atribut("<w:pgMar", "w:right").unwrap_or(1800);
    let badan = badan_baru(lebar_hlm - kiri - kanan);
    doc.xml = format!("{}{}{}{}", &xml[..a], badan, sect, &xml[z..]);
    Ok(())
}

fn render_bast(doc: &mut dx::Docx, d: &Data) -> Result<(), ApiError> {
    pasang_badan(doc, |blok| {
        let kontrak = d.no_po_ko.clone().unwrap_or_else(|| "-".into());
        let pembeli = d.pembeli.clone().unwrap_or_else(|| "-".into());
        [
            par("BERITA ACARA", true, 12, Some(Rata::Tengah), 0),
            par("SERAH TERIMA KAYU OLAHAN", true, 12, Some(Rata::Tengah), 0),
            par(&format!("No : {}", d.nomor_ba), false, 10, Some(Rata::Tengah), 10),
            par(
                &format!(
                    "Pada hari ini {}, berdasarkan Kontrak / Purchase Order No. {kontrak}, telah dilakukan serah terima produk kayu \
                     olahan dari PT. ITCI Kartika Utama kepada {pembeli}, dengan rincian sebagai berikut :",
                    tanggal_kata(d.tanggal)
                ),
                false,
                11,
                None,
                4,
            ),
            par("", false, 11, None, 4),
            tabel_ukuran(blok, &d.item, d.jenis_produksi.as_deref()),
            par("", false, 11, None, 6),
            par("Demikian berita acara ini dibuat dengan sebenar – benarnya.", false, 11, None, 4),
            par("", false, 11, None, 10),
            blok_ttd(
                blok,
                &[
                    ("Diterima oleh,", d.pembeli.clone().unwrap_or_default(), d.pihak_kedua.clone().unwrap_or_default(), String::new()),
                    (
                        "Diserahkan oleh,",
                        "PT. ITCI Kartika Utama".into(),
                        d.pihak_pertama.clone().unwrap_or_default(),
                        d.jabatan_pertama.clone().unwrap_or_default(),
                    ),
                ],
            ),
        ]
        .concat()
    })
}

fn render_bapb(doc: &mut dx::Docx, d: &Data) -> Result<(), ApiError> {
    pasang_badan(doc, |blok| {
        let produk = jenis_label(d.jenis_produksi.as_deref().unwrap_or("")).unwrap_or("Kayu Olahan");
        let no_reg = d.no_reg_ganis_pkgr.clone();
        [
            par("BERITA ACARA", true, 12, Some(Rata::Tengah), 0),
            par(&format!("PENGUKURAN BERSAMA PRODUK {}", produk.to_uppercase()), true, 12, Some(Rata::Tengah), 0),
            par(&format!("No : {}", d.nomor_bapb), false, 10, Some(Rata::Tengah), 10),
            par(
                &format!(
                    "Pada hari ini {}, telah dilakukan pengukuran bersama produk kayu olahan dengan keterangan sebagai berikut :",
                    tanggal_kata(d.tanggal)
                ),
                false,
                11,
                None,
                4,
            ),
            baris_info(blok, &info_umum(d)),
            par("", false, 11, None, 6),
            par("Hasil pengukuran bersama :", false, 11, None, 4),
            tabel_ukuran(blok, &d.item, d.jenis_produksi.as_deref()),
            par("", false, 11, None, 6),
            par("Demikian berita acara ini dibuat dengan sebenar – benarnya.", false, 11, None, 4),
            par("", false, 11, None, 10),
            blok_ttd(
                blok,
                &[
                    ("Pembeli,", d.pembeli.clone().unwrap_or_default(), d.pihak_kedua.clone().unwrap_or_default(), String::new()),
                    ("Petugas Industri,", "PT. ITCI Kartika Utama".into(), d.petugas_industri.clone().unwrap_or_default(), String::new()),
                    (
                        "GANIS PKG-R,",
                        "PT. ITCI Kartika Utama".into(),
                        d.ganis_pkgr.clone().unwrap_or_default(),
                        no_reg.map(|r| format!("No. Reg : {r}")).unwrap_or_default(),
                    ),
                ],
            ),
        ]
        .concat()
    })
}

async fn unduh(
    u: AuthUser,
    s: AppState,
    alamat: SocketAddr,
    id_ba: String,
    req: Request,
    bapb: bool,
) -> Result<Response, ApiError> {
    u.butuh_industri(&s.pool).await?;
    let nama_tmpl = if bapb { "BAP_BAPB.docx" } else { "BAP_BASTK.docx" };
    let path = crate::tmpl::dir_templat().join("bap").join(nama_tmpl);
    if !path.exists() {
        // Flask memakai dokumen kosong bawaan python-docx bila templat tak ada
        return Ok(crate::proxy::teruskan(State(s.proxy.clone()), ConnectInfo(alamat), req).await);
    }
    let Some((no_ba, isi)) = dokumen_bap(&s, &id_ba, bapb).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    let nomor = no_ba.split("-BAO-").next().unwrap_or("").to_string();
    let judul = if bapb { "Berita Acara Pengukuran Bersama Kayu Olahan" } else { "Berita Acara Serah Terima Kayu Olahan" };
    let nama = format!("No. {nomor} - {judul}.docx");
    Ok(([(header::CONTENT_TYPE, DOCX_MIME.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], isi).into_response())
}

/// Berkas .docx BAST (`bapb=false`) atau BAPB satu BAP olahan: (no_ba, isi); None = tak ada.
/// Templat wajib ada (pemanggil memeriksanya lebih dulu).
pub(crate) async fn dokumen_bap(s: &AppState, id_ba: &str, bapb: bool) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let nama_tmpl = if bapb { "BAP_BAPB.docx" } else { "BAP_BASTK.docx" };
    let path = crate::tmpl::dir_templat().join("bap").join(nama_tmpl);
    let Some((ba, p, item)) = bap_olahan(s, id_ba).await? else { return Ok(None) };
    let d = data_dokumen(s, &ba, &p, item).await?;
    let mut doc = dx::buka(&std::fs::read(&path).map_err(|_| galat_500())?)?;
    if bapb {
        render_bapb(&mut doc, &d)?;
    } else {
        render_bast(&mut doc, &d)?;
    }
    Ok(Some((tx(&ba, "no_ba").unwrap_or_default(), doc.simpan()?)))
}

/// Nomor BAP untuk judul pratinjau (`data['nomor_ba']`).
pub(crate) async fn nomor_ba(s: &AppState, id_ba: &str) -> Result<Option<String>, ApiError> {
    let Some((ba, _, _)) = bap_olahan(s, id_ba).await? else { return Ok(None) };
    let no_ba = tx(&ba, "no_ba").unwrap_or_default();
    Ok(Some(tx(&ba, "nomor_ba").unwrap_or(no_ba)))
}

async fn unduh_bast(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    Path(id_ba): Path<String>,
    req: Request,
) -> Result<Response, ApiError> {
    unduh(u, s, alamat, id_ba, req, false).await
}

async fn unduh_bapb(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    Path(id_ba): Path<String>,
    req: Request,
) -> Result<Response, ApiError> {
    unduh(u, s, alamat, id_ba, req, true).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_seperti_python() {
        assert_eq!(cm(4.2), 2381);
        assert_eq!(cm(0.5), 283);
        assert_eq!(cm(1.0), 567);
        assert_eq!(col_default(8788, 8), 1098);
        assert_eq!(col_default(8788, 3), 2929);
        assert_eq!(angka(Some(1234.56789), 4), "1.234,5679");
        assert_eq!(angka(Some(0.5), 2), "0,50");
        assert_eq!(angka(None, 2), "-");
        assert_eq!(ribuan(1234567), "1.234.567");
        assert_eq!(tanggal_kata(NaiveDate::from_ymd_opt(2026, 10, 8).unwrap()), "Kamis, 8 Oktober 2026");
    }
}

//! `POST /api/template/files/{nama}/upload` dan `/convert-markers` — padanan `upload_file`,
//! `convert_markers_endpoint` (`routes/template.py`) dan `services/template_marker_converter.py`:
//! marker `[NAMA]` → `{{ var }}`, alias `[@x]` → `{{ x }}`, baris tabel ber-marker `[B_*]` dibungkus
//! `{%tr for b in batang %}…{%tr endfor %}`.
//!
//! Semantik python-docx ditiru: `Paragraph.runs` = anak `w:r` langsung, `Run.text` (t/tab/ptab/
//! br/cr/noBreakHyphen), penulisan ulang run (rPr dipertahankan), `_Row.cells` (gridSpan diulang,
//! vMerge "continue" = sel di atasnya), header/footer bawaan tiap section (tertaut ke section
//! sebelumnya). Dokumen yang membuat python-docx MENAMBAH bagian baru (section pertama tanpa
//! header/footer) atau berstruktur tak lazim diteruskan ke Flask agar hasilnya tetap sama.

use crate::auth::AppState;
use crate::guard::{ApiError, AuthUser};
use crate::template::{bulat1, cari_berkas, jalur, nama_berkas};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Multipart, Path, Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use regex::Regex;
use roxmltree::{Document, Node};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::net::SocketAddr;
use std::sync::OnceLock;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/template/files/{nama}/upload", post(unggah).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/template/files/{nama}/convert-markers", post(konversi))
}

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// `MARKER_MAP` (urutan dict Python dipertahankan).
const MARKER: &[(&str, &str)] = &[
    ("[NOMOR_BA]", "{{ nomor_ba }}"),
    ("[NOMOR_BA_FULL]", "{{ nomor_ba_full }}"),
    ("[NO_BA]", "{{ no_ba }}"),
    ("[TANGGAL]", "{{ tanggal_text }}"),
    ("[TANGGAL_ANGKA]", "{{ tanggal_angka }}"),
    ("[TANGGAL_KATA]", "{{ tanggal_kata }}"),
    ("[HARI]", "{{ nama_hari }}"),
    ("[HARI_BA]", "{{ hari_ba }}"),
    ("[BULAN]", "{{ bulan_ba }}"),
    ("[TAHUN]", "{{ tahun_ba }}"),
    ("[NO_SKSHHK]", "{{ no_skshhk }}"),
    ("[NO_DKB]", "{{ no_dkb }}"),
    ("[PO]", "{{ po_perjanjian }}"),
    ("[PO_PERJANJIAN]", "{{ po_perjanjian }}"),
    ("[PEMBELI]", "{{ pembeli }}"),
    ("[ALAMAT_PEMBELI]", "{{ alamat_pembeli }}"),
    ("[TUJUAN_PEMBELI]", "{{ tujuan_pembeli }}"),
    ("[LOKASI_BONGKAR]", "{{ lokasi_bongkar }}"),
    ("[KODE_TPK]", "{{ kode_tpk }}"),
    ("[NAMA_TPK]", "{{ nama_tpk }}"),
    ("[GANISPH]", "{{ pihak_pertama }}"),
    ("[PIHAK_PERTAMA]", "{{ pihak_pertama }}"),
    ("[PEMBELI_TTD]", "{{ pihak_kedua }}"),
    ("[PIHAK_KEDUA]", "{{ pihak_kedua }}"),
    ("[NO_REG]", "{{ no_reg_ganisph }}"),
    ("[GM_OPERASI]", "{{ gm_operasi }}"),
    ("[GM_JABATAN]", "{{ gm_jabatan }}"),
    ("[TOTAL_BATANG]", "{{ total_batang }}"),
    ("[TOTAL_BATANG_KATA]", "{{ total_batang_terbilang }}"),
    ("[TOTAL_VOLUME]", "{{ total_volume }}"),
    ("[TOTAL_VOLUME_KATA]", "{{ total_volume_terbilang }}"),
    ("[BTG_MERANTI]", "{{ batang_meranti }}"),
    ("[VOL_MERANTI]", "{{ volume_meranti }}"),
    ("[BTG_RC]", "{{ batang_rc }}"),
    ("[VOL_RC]", "{{ volume_rc }}"),
    ("[BTG_KI]", "{{ batang_ki }}"),
    ("[VOL_KI]", "{{ volume_ki }}"),
    ("[BTG_D10]", "{{ batang_d10 }}"),
    ("[VOL_D10]", "{{ volume_d10 }}"),
    ("[BTG_D20]", "{{ batang_d20 }}"),
    ("[VOL_D20]", "{{ volume_d20 }}"),
    ("[BTG_D30]", "{{ batang_d30 }}"),
    ("[VOL_D30]", "{{ volume_d30 }}"),
    ("[BTG_D40]", "{{ batang_d40 }}"),
    ("[VOL_D40]", "{{ volume_d40 }}"),
    ("[BTG_D50]", "{{ batang_d50 }}"),
    ("[VOL_D50]", "{{ volume_d50 }}"),
    ("[BTG_D60]", "{{ batang_d60 }}"),
    ("[VOL_D60]", "{{ volume_d60 }}"),
    ("[B_NO]", "{{ b.no }}"),
    ("[B_BARCODE]", "{{ b.id_barcode }}"),
    ("[B_JENIS]", "{{ b.jenis }}"),
    ("[B_KELOMPOK]", "{{ b.kelompok }}"),
    ("[B_PANJANG]", "{{ b.panjang_m }}"),
    ("[B_DP]", "{{ b.dp }}"),
    ("[B_DU]", "{{ b.du }}"),
    ("[B_DR]", "{{ b.dr }}"),
    ("[B_VOLUME]", "{{ b.volume }}"),
    ("[B_KETERANGAN]", "{{ b.keterangan }}"),
];

fn re_alias() -> &'static Regex {
    static R_: OnceLock<Regex> = OnceLock::new();
    R_.get_or_init(|| Regex::new(r"\[@([a-zA-Z][a-zA-Z0-9_]*)\]").unwrap())
}

fn re_loop() -> &'static Regex {
    static R_: OnceLock<Regex> = OnceLock::new();
    R_.get_or_init(|| Regex::new(r"\[B_[A-Z_]+\]").unwrap())
}

#[derive(Default, Clone, Copy, Debug, PartialEq)]
pub struct Statistik {
    paragraphs: i64,
    cells: i64,
    loop_rows: i64,
}

impl Statistik {
    fn json(&self) -> Value {
        json!({ "paragraphs": self.paragraphs, "cells": self.cells, "loop_rows": self.loop_rows })
    }
}

/// Struktur di luar jangkauan port: diteruskan ke Flask.
const TERUSKAN: &str = "§teruskan§";

fn is_w(n: &Node, nama: &str) -> bool {
    n.is_element() && n.tag_name().name() == nama && n.tag_name().namespace() == Some(W)
}

fn anak<'a, 'i>(n: Node<'a, 'i>, nama: &'a str) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    n.children().filter(move |c| is_w(c, nama))
}

/// Suntingan satu part XML: teks baru per run (posisi awal) + run tambahan per paragraf.
#[derive(Default)]
struct Part {
    run_baru: HashMap<usize, String>,
    run_tambah: HashMap<usize, Vec<String>>,
}

impl Part {
    /// `Run.text` saat ini.
    fn teks_run(&self, r: Node) -> String {
        if let Some(t) = self.run_baru.get(&r.range().start) {
            return t.clone();
        }
        let mut o = String::new();
        for c in r.children().filter(|c| c.is_element() && c.tag_name().namespace() == Some(W)) {
            match c.tag_name().name() {
                "t" => o.push_str(c.text().unwrap_or("")),
                "tab" | "ptab" => o.push('\t'),
                "cr" => o.push('\n'),
                "br" => {
                    if matches!(c.attribute((W, "type")), None | Some("textWrapping")) {
                        o.push('\n');
                    }
                }
                "noBreakHyphen" => o.push('-'),
                _ => {}
            }
        }
        o
    }

    /// Daftar run paragraf (asli + tambahan): (Some(node) | None=tambahan ke-i, teks).
    fn teks_paragraf(&self, p: Node) -> String {
        let mut o: String = anak(p, "r").map(|r| self.teks_run(r)).collect();
        if let Some(t) = self.run_tambah.get(&p.range().start) {
            o.extend(t.iter().cloned());
        }
        o
    }

    /// `_replace_in_paragraph`.
    fn ganti_paragraf(&mut self, p: Node) -> bool {
        let penuh = self.teks_paragraf(p);
        if !MARKER.iter().any(|(k, _)| penuh.contains(k)) && !re_alias().is_match(&penuh) {
            return false;
        }
        let mut baru = penuh.clone();
        for (k, v) in MARKER {
            baru = baru.replace(k, v);
        }
        baru = re_alias().replace_all(&baru, "{{ $1 }}").into_owned();
        if baru == penuh {
            return false;
        }
        let runs: Vec<Node> = anak(p, "r").collect();
        let tambah = self.run_tambah.get(&p.range().start).map(|v| v.len()).unwrap_or(0);
        if !runs.is_empty() {
            self.run_baru.insert(runs[0].range().start, baru);
            for r in &runs[1..] {
                self.run_baru.insert(r.range().start, String::new());
            }
            if tambah > 0 {
                self.run_tambah.insert(p.range().start, vec![String::new(); tambah]);
            }
        } else if tambah > 0 {
            let mut v = vec![String::new(); tambah];
            v[0] = baru;
            self.run_tambah.insert(p.range().start, v);
        }
        true
    }

    fn prepend_run_pertama(&mut self, p: Node, awalan: &str) {
        if let Some(r) = anak(p, "r").next() {
            let t = self.teks_run(r);
            self.run_baru.insert(r.range().start, format!("{awalan}{t}"));
        } else if let Some(v) = self.run_tambah.get_mut(&p.range().start).filter(|v| !v.is_empty()) {
            v[0] = format!("{awalan}{}", v[0]);
        } else {
            self.run_tambah.entry(p.range().start).or_default().push(awalan.to_string());
        }
    }

    fn append_run_akhir(&mut self, p: Node, akhiran: &str) {
        if let Some(v) = self.run_tambah.get_mut(&p.range().start).filter(|v| !v.is_empty()) {
            let n = v.len();
            v[n - 1].push_str(akhiran);
        } else if let Some(r) = anak(p, "r").last() {
            let t = self.teks_run(r);
            self.run_baru.insert(r.range().start, format!("{t}{akhiran}"));
        } else {
            self.run_tambah.entry(p.range().start).or_default().push(akhiran.to_string());
        }
    }
}

/// `_Row.cells`: sel per kolom grid (gridSpan diulang, vMerge continue → sel di atasnya).
fn sel_baris<'a, 'i>(tr: Node<'a, 'i>, baris: &[Node<'a, 'i>], idx: usize) -> Result<Vec<Node<'a, 'i>>, String> {
    let mut out = Vec::new();
    for tc in anak(tr, "tc") {
        out.extend(sel_grid(tc, baris, idx)?);
    }
    Ok(out)
}

fn grid_span(tc: Node) -> usize {
    anak(tc, "tcPr").next().and_then(|p| anak(p, "gridSpan").next()).and_then(|g| g.attribute((W, "val"))).and_then(|v| v.parse().ok()).unwrap_or(1)
}

fn grid_sebelum(tr: Node) -> usize {
    anak(tr, "trPr").next().and_then(|p| anak(p, "gridBefore").next()).and_then(|g| g.attribute((W, "val"))).and_then(|v| v.parse().ok()).unwrap_or(0)
}

fn offset_tc(tr: Node, tc: Node) -> usize {
    let mut o = grid_sebelum(tr);
    for x in anak(tr, "tc") {
        if x == tc {
            return o;
        }
        o += grid_span(x);
    }
    o
}

fn sel_grid<'a, 'i>(tc: Node<'a, 'i>, baris: &[Node<'a, 'i>], idx: usize) -> Result<Vec<Node<'a, 'i>>, String> {
    let vmerge = anak(tc, "tcPr").next().and_then(|p| anak(p, "vMerge").next()).map(|v| v.attribute((W, "val")).unwrap_or("continue").to_string());
    if vmerge.as_deref() == Some("continue") {
        if idx == 0 {
            return Err(TERUSKAN.into());
        }
        let tr = baris[idx];
        let off = offset_tc(tr, tc);
        let atas = baris[idx - 1];
        let mut o = grid_sebelum(atas);
        for x in anak(atas, "tc") {
            if o == off {
                return sel_grid(x, baris, idx - 1);
            }
            o += grid_span(x);
        }
        return Err(TERUSKAN.into());
    }
    Ok(vec![tc; grid_span(tc)])
}

/// `_replace_in_cell`.
fn ganti_sel(part: &mut Part, tc: Node) -> Result<bool, String> {
    let mut berubah = false;
    for p in anak(tc, "p") {
        if part.ganti_paragraf(p) {
            berubah = true;
        }
    }
    for t in anak(tc, "tbl") {
        let baris: Vec<Node> = anak(t, "tr").collect();
        for (i, tr) in baris.iter().enumerate() {
            for c in sel_baris(*tr, &baris, i)? {
                if ganti_sel(part, c)? {
                    berubah = true;
                }
            }
        }
    }
    Ok(berubah)
}

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Isi run dari teks (`_RunContentAppender`): \t → w:tab, \r \n → w:br, sisanya w:t.
fn isi_run(teks: &str) -> String {
    let mut o = String::new();
    let mut buf = String::new();
    let tutup = |buf: &mut String, o: &mut String| {
        if !buf.is_empty() {
            let pres = buf.trim().len() < buf.len();
            o.push_str(&format!("<w:t{}>{}</w:t>", if pres { " xml:space=\"preserve\"" } else { "" }, esc(buf)));
            buf.clear();
        }
    };
    for c in teks.chars() {
        match c {
            '\t' => {
                tutup(&mut buf, &mut o);
                o.push_str("<w:tab/>");
            }
            '\r' | '\n' => {
                tutup(&mut buf, &mut o);
                o.push_str("<w:br/>");
            }
            x => buf.push(x),
        }
    }
    tutup(&mut buf, &mut o);
    o
}

/// Terapkan suntingan ke teks XML part.
fn tulis_part(xml: &str, doc: &Document, part: &Part) -> String {
    let mut ganti: Vec<(usize, usize, String)> = Vec::new();
    for n in doc.descendants().filter(|n| is_w(n, "r")) {
        if let Some(t) = part.run_baru.get(&n.range().start) {
            let isi = &xml[n.range()];
            let g = isi.find('>').unwrap_or(0);
            let kepala = if isi.as_bytes().get(g.wrapping_sub(1)) == Some(&b'/') { format!("{}>", &isi[..g - 1]) } else { isi[..=g].to_string() };
            let rpr = anak(n, "rPr").next().map(|r| xml[r.range()].to_string()).unwrap_or_default();
            ganti.push((n.range().start, n.range().end, format!("{kepala}{rpr}{}</w:r>", isi_run(t))));
        }
    }
    for p in doc.descendants().filter(|n| is_w(n, "p")) {
        if let Some(v) = part.run_tambah.get(&p.range().start) {
            let tambahan: String = v.iter().map(|t| format!("<w:r>{}</w:r>", isi_run(t))).collect();
            let isi = &xml[p.range()];
            if isi.ends_with("/>") {
                ganti.push((p.range().start, p.range().end, format!("{}>{tambahan}</w:p>", &isi[..isi.len() - 2])));
            } else {
                let akhir = p.range().end - "</w:p>".len();
                ganti.push((akhir, akhir, tambahan));
            }
        }
    }
    ganti.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    let mut o = xml.to_string();
    for (a, b, t) in ganti {
        o.replace_range(a..b, &t);
    }
    o
}

/// `convert_docx_markers(path)`: (berkas baru, statistik). Err(TERUSKAN) = serahkan ke Flask.
pub fn konversi_docx(blob: &[u8]) -> Result<(Vec<u8>, Statistik), String> {
    let mut z = zip::ZipArchive::new(Cursor::new(blob)).map_err(|e| e.to_string())?;
    let mut isi: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let mut b = Vec::new();
        f.read_to_end(&mut b).map_err(|e| e.to_string())?;
        isi.push((f.name().map(|x| x.to_string()).unwrap_or_default(), b));
    }
    let teks = |n: &str| -> Option<String> { isi.iter().find(|(k, _)| k == n).and_then(|(_, b)| String::from_utf8(b.clone()).ok()) };
    let doc_xml = teks("word/document.xml").ok_or(TERUSKAN)?;
    if !doc_xml.contains("<w:document") {
        return Err(TERUSKAN.into());
    }
    let rels_xml = teks("word/_rels/document.xml.rels").ok_or(TERUSKAN)?;
    let rels = Document::parse(&rels_xml).map_err(|_| TERUSKAN.to_string())?;
    let peta: HashMap<String, String> = rels
        .root_element()
        .children()
        .filter(|n| n.is_element())
        .map(|r| (r.attribute("Id").unwrap_or("").to_string(), format!("word/{}", r.attribute("Target").unwrap_or("").trim_start_matches("./"))))
        .collect();
    let doc = Document::parse(&doc_xml).map_err(|_| TERUSKAN.to_string())?;
    let body = anak(doc.root_element(), "body").next().ok_or(TERUSKAN)?;
    let mut st = Statistik::default();
    let mut part = Part::default();
    for p in anak(body, "p") {
        if part.ganti_paragraf(p) {
            st.paragraphs += 1;
        }
    }
    for t in anak(body, "tbl") {
        let baris: Vec<Node> = anak(t, "tr").collect();
        for (i, tr) in baris.iter().enumerate() {
            let sel = sel_baris(*tr, &baris, i)?;
            let ada_loop = sel.iter().any(|c| anak(*c, "p").any(|p| re_loop().is_match(&part.teks_paragraf(p))));
            for c in &sel {
                if ganti_sel(&mut part, *c)? {
                    st.cells += 1;
                }
            }
            if ada_loop {
                if let (Some(pertama), Some(akhir)) = (sel.first(), sel.last()) {
                    if let Some(p) = anak(*pertama, "p").next() {
                        part.prepend_run_pertama(p, "{%tr for b in batang %}");
                    }
                    if let Some(p) = anak(*akhir, "p").last() {
                        part.append_run_akhir(p, "{%tr endfor %}");
                    }
                }
                st.loop_rows += 1;
            }
        }
    }
    // header/footer bawaan per section (sectPr paragraf lalu sectPr badan, urut dokumen)
    let sect: Vec<Node> = doc.descendants().filter(|n| is_w(n, "sectPr")).collect();
    let mut bagian: HashMap<String, Part> = HashMap::new();
    let mut teks_bagian: HashMap<String, String> = HashMap::new();
    for jenis in ["headerReference", "footerReference"] {
        let mut sebelumnya: Option<String> = None;
        let mut urutan: Vec<String> = Vec::new();
        for s in &sect {
            let def = anak(*s, jenis).find(|r| matches!(r.attribute((W, "type")), Some("default")))
                .and_then(|r| r.attribute((R, "id")))
                .and_then(|id| peta.get(id).cloned());
            let p = match def.or_else(|| sebelumnya.clone()) {
                Some(p) => p,
                None => return Err(TERUSKAN.into()), // python-docx akan menambah part baru
            };
            sebelumnya = Some(p.clone());
            urutan.push(p);
        }
        // header lalu footer per section (urutan Flask: header, footer per section)
        for p in urutan {
            teks_bagian.entry(p.clone()).or_insert_with(|| teks(&p).unwrap_or_default());
            bagian.entry(p).or_default();
        }
    }
    // statistik paragraf header/footer dihitung per section sesuai urutan Flask
    let mut dok_bagian: HashMap<String, Document> = HashMap::new();
    for (p, t) in &teks_bagian {
        if t.is_empty() {
            return Err(TERUSKAN.into());
        }
        dok_bagian.insert(p.clone(), Document::parse(t).map_err(|_| TERUSKAN.to_string())?);
    }
    let def_untuk = |s: &Node, jenis: &str, prev: &Option<String>| -> Option<String> {
        anak(*s, jenis)
            .find(|r| matches!(r.attribute((W, "type")), Some("default")))
            .and_then(|r| r.attribute((R, "id")))
            .and_then(|id| peta.get(id).cloned())
            .or_else(|| prev.clone())
    };
    let (mut ph, mut pf) = (None, None);
    for s in &sect {
        let h = def_untuk(s, "headerReference", &ph);
        let f = def_untuk(s, "footerReference", &pf);
        for x in [&h, &f].into_iter().flatten() {
            let d = &dok_bagian[x];
            let pt = bagian.get_mut(x).unwrap();
            for p in anak(d.root_element(), "p") {
                if pt.ganti_paragraf(p) {
                    st.paragraphs += 1;
                }
            }
        }
        ph = h;
        pf = f;
    }
    // tulis kembali
    let doc_baru = tulis_part(&doc_xml, &doc, &part);
    let mut keluar = Cursor::new(Vec::new());
    {
        let mut zw = zip::ZipWriter::new(&mut keluar);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (n, b) in &isi {
            zw.start_file(n.as_str(), opsi).map_err(|e| e.to_string())?;
            let data = if n == "word/document.xml" {
                doc_baru.clone().into_bytes()
            } else if let (Some(d), Some(pt), Some(t)) = (dok_bagian.get(n), bagian.get(n), teks_bagian.get(n)) {
                tulis_part(t, d, pt).into_bytes()
            } else {
                b.clone()
            };
            zw.write_all(&data).map_err(|e| e.to_string())?;
        }
        zw.finish().map_err(|e| e.to_string())?;
    }
    Ok((keluar.into_inner(), st))
}

fn galat(st: StatusCode, m: &str) -> Response {
    (st, Json(json!({ "error": m }))).into_response()
}

async fn konversi(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    Path(nama): Path<String>,
    req: Request,
) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return Ok(galat(StatusCode::BAD_REQUEST, "Key file tidak dikenal")) };
    if b.tipe != "docx" {
        return Ok(galat(StatusCode::BAD_REQUEST, "Konversi marker hanya untuk .docx"));
    }
    let target = jalur(b);
    if !target.exists() {
        return Ok(galat(StatusCode::NOT_FOUND, &format!("File '{}' tidak ada", nama_berkas(b.key))));
    }
    let data = std::fs::read(&target).map_err(|_| crate::py::galat_500())?;
    match konversi_docx(&data) {
        Ok((baru, st)) => {
            std::fs::write(&target, baru).map_err(|_| crate::py::galat_500())?;
            Ok(Json(json!({
                "ok": true, "key": b.key,
                "pesan": format!("Konversi selesai - {} paragraf, {} sel, {} baris loop", st.paragraphs, st.cells, st.loop_rows),
                "stats": st.json(),
            }))
            .into_response())
        }
        Err(_) => Ok(crate::proxy::teruskan(State(s.proxy.clone()), ConnectInfo(alamat), req).await),
    }
}

async fn unggah(
    u: AuthUser,
    State(s): State<AppState>,
    Path(nama): Path<String>,
    req: Request,
) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return Ok(galat(StatusCode::BAD_REQUEST, "Key file tidak dikenal")) };
    if !matches!(b.mode, "file" | "hybrid") {
        return Ok(galat(StatusCode::BAD_REQUEST, "Mode file ini tidak mendukung upload"));
    }
    let kepala = req.headers().clone();
    let mut mp = <Multipart as axum::extract::FromRequest<()>>::from_request(req, &()).await.map_err(|_| crate::py::galat_500())?;
    let mut berkas: Option<(String, Vec<u8>)> = None;
    while let Ok(Some(f)) = mp.next_field().await {
        if f.name() == Some("file") && berkas.is_none() && f.file_name().is_some() {
            let fn_ = f.file_name().unwrap_or("").to_string();
            let isi = f.bytes().await.map(|x| x.to_vec()).unwrap_or_default();
            berkas = Some((fn_, isi));
        }
    }
    let Some((fnama, isi)) = berkas else { return Ok(galat(StatusCode::BAD_REQUEST, "Field 'file' tidak ada")) };
    if fnama.is_empty() {
        return Ok(galat(StatusCode::BAD_REQUEST, "File kosong"));
    }
    // Path(filename).suffix: bagian setelah titik terakhir nama (bukan bila nama diawali titik saja)
    let dasar = fnama.rsplit(['/', '\\']).next().unwrap_or(&fnama);
    let ext = match dasar.rfind('.') {
        Some(i) if i > 0 && i + 1 < dasar.len() => dasar[i..].to_lowercase(),
        _ => String::new(),
    };
    if !matches!(ext.as_str(), ".xlsx" | ".xls" | ".docx" | ".doc" | ".pdf") {
        return Ok(galat(StatusCode::BAD_REQUEST, &format!("Ekstensi '{ext}' tidak diizinkan")));
    }
    let target = jalur(b);
    let akhiran = target.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    if ext != akhiran.to_lowercase() {
        return Ok(galat(StatusCode::BAD_REQUEST, &format!("Ekstensi harus '{akhiran}', dikirim '{ext}'")));
    }
    if let Some(d) = target.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    std::fs::write(&target, &isi).map_err(|_| crate::py::galat_500())?;
    let ukuran = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0) as f64;

    let mut stat: Option<Value> = None;
    if ext == ".docx" {
        match konversi_docx(&isi) {
            Ok((baru, st)) => {
                std::fs::write(&target, baru).map_err(|_| crate::py::galat_500())?;
                stat = Some(st.json());
            }
            Err(e) if e == TERUSKAN => {
                // struktur di luar jangkauan: konversi oleh Flask atas berkas yang baru disimpan
                let url = format!("{}/api/template/files/{}/convert-markers", s.proxy.flask_url, nama);
                let mut rb = s.proxy.klien.post(url);
                for h in ["authorization", "cookie", "x-csrf-token"] {
                    if let Some(v) = kepala.get(h) {
                        rb = rb.header(h, v.clone());
                    }
                }
                if let Ok(r) = rb.send().await {
                    if r.status().is_success() {
                        stat = r.bytes().await.ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).and_then(|j| j.get("stats").cloned());
                    }
                }
            }
            Err(e) => eprintln!("Marker conversion failed: {e}"),
        }
    }
    let nb = nama_berkas(b.key);
    let mut pesan = format!("Template '{nb}' berhasil diperbarui");
    if let Some(st) = &stat {
        let g = |k: &str| st.get(k).and_then(Value::as_i64).unwrap_or(0);
        if g("paragraphs") != 0 || g("cells") != 0 || g("loop_rows") != 0 {
            pesan.push_str(&format!(" - marker dikonversi: {} paragraf, {} sel, {} baris loop", g("paragraphs"), g("cells"), g("loop_rows")));
        }
    }
    Ok(Json(json!({
        "ok": true, "key": b.key, "nama": nb, "ukuran_kb": bulat1(ukuran / 1024.0),
        "pesan": pesan, "konversi": stat.unwrap_or(Value::Null),
    }))
    .into_response())
}

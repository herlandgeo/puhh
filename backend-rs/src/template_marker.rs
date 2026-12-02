//! `POST /api/template/files/{nama}/upload` dan `/convert-markers` — padanan `upload_file`,
//! `convert_markers_endpoint` (`routes/template.py`) dan `services/template_marker_converter.py`:
//! marker `[NAMA]` → `{{ var }}`, alias `[@x]` → `{{ x }}`, baris tabel ber-marker `[B_*]` dibungkus
//! `{%tr for b in batang %}…{%tr endfor %}`.
//!
//! Semantik python-docx ditiru: `Paragraph.runs` = anak `w:r` langsung, `Run.text` (t/tab/ptab/
//! br/cr/noBreakHyphen), penulisan ulang run (rPr dipertahankan), `_Row.cells` (gridSpan diulang,
//! vMerge "continue" = sel di atasnya), header/footer bawaan tiap section (tertaut ke section
//! sebelumnya). Section pertama tanpa header/footer diberi part kosong seperti python-docx
//! (`tambah_hdrftr`); sel `vMerge` "continue" tanpa sel di atasnya dianggap sel biasa. Berkas yang tak terbaca dilaporkan sebagai galat (Flask: galat python-docx).

use crate::auth::AppState;
use crate::guard::{ApiError, AuthUser};
use crate::template::{bulat1, cari_berkas, jalur, nama_berkas};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Request},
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

/// Field baris `batang` (loop tabel) → penanda `[B_…]` yang diterima.
const FIELD_BATANG: &[(&str, &str)] = &[
    ("NO", "no"), ("NOMOR", "no"), ("BARCODE", "id_barcode"), ("ID_BARCODE", "id_barcode"), ("ID", "id_barcode"),
    ("JENIS", "jenis"), ("KELOMPOK", "kelompok"), ("KELOMPOK_JENIS", "kelompok"), ("PANJANG", "panjang_m"),
    ("PANJANG_M", "panjang_m"), ("DP", "dp"), ("DIAMETER_PANGKAL", "dp"), ("DU", "du"), ("DIAMETER_UJUNG", "du"),
    ("DR", "dr"), ("DIAMETER", "dr"), ("DIAMETER_RATA", "dr"), ("VOLUME", "volume"), ("VOL", "volume"),
    ("VOLUME_4D", "volume_4d"), ("KETERANGAN", "keterangan"), ("KET", "keterangan"),
];

/// Variabel Rekap SKSHHK selain variabel BAP (`render_rekap_skshhk`).
pub(crate) const VARIABEL_REKAP: &[&str] = &[
    "tanggal", "judul", "sub_judul", "col_no", "col_barcode", "col_jenis", "col_panjang", "col_dp", "col_du", "col_dr", "col_vol",
    "col_ket",
];

/// Field `b.…` yang tersedia di dalam loop `{% for b in batang %}`.
pub(crate) const FIELD_B: &[&str] = &["no", "id_barcode", "jenis", "kelompok", "panjang_m", "dp", "du", "dr", "volume", "volume_4d", "keterangan"];

/// Semua nama variabel yang boleh dipakai di templat Word (BAP + Rekap SKSHHK).
pub(crate) fn variabel_dikenal() -> &'static std::collections::BTreeSet<String> {
    static V: OnceLock<std::collections::BTreeSet<String>> = OnceLock::new();
    V.get_or_init(|| {
        let mut v: std::collections::BTreeSet<String> = crate::template::metadata_bap().into_iter().map(|x| x.1).collect();
        v.extend(VARIABEL_REKAP.iter().map(|x| x.to_string()));
        v.insert("batang".into());
        v
    })
}

pub(crate) fn re_kurung() -> &'static Regex {
    static R_: OnceLock<Regex> = OnceLock::new();
    R_.get_or_init(|| Regex::new(r"\[([^\[\]{}%\n]{2,60})\]").unwrap())
}

/// Isi `[…]` dinormalkan: huruf besar, selain huruf/angka → `_`.
fn normal(t: &str) -> String {
    let mut n = String::new();
    for c in t.trim().chars() {
        if c.is_ascii_alphanumeric() {
            n.push(c.to_ascii_uppercase());
        } else if !n.ends_with('_') {
            n.push('_');
        }
    }
    n.trim_matches('_').to_string()
}

fn dari_marker(n: &str) -> Option<String> {
    MARKER
        .iter()
        .find(|(k, _)| k[1..k.len() - 1] == *n)
        .map(|(_, v)| v.trim_start_matches("{{").trim_end_matches("}}").trim().to_string())
}

/// Penanda bebas → ekspresi Jinja (`nama` atau `b.field`): `[Nama Pembeli]`, `[volume meranti 30-39]`,
/// `[BTG RC D50]`, `[B Diameter]`, `[TOTAL_VOLUME]` … ; None = tak dikenal (teks dibiarkan).
pub(crate) fn penanda_ke_jinja(isi: &str) -> Option<String> {
    if isi.trim_start().starts_with('@') {
        return None;
    }
    let n = normal(isi);
    if n.is_empty() {
        return None;
    }
    if let Some(v) = dari_marker(&n) {
        return Some(v);
    }
    if let Some(f) = n.strip_prefix("B_") {
        return FIELD_BATANG.iter().find(|(k, _)| *k == f).map(|(_, v)| format!("b.{v}"));
    }
    let dikenal = variabel_dikenal();
    let coba = |x: &str| -> Option<String> {
        let l = x.to_lowercase();
        dikenal.contains(&l).then_some(l)
    };
    if let Some(v) = coba(&n) {
        return Some(v);
    }
    // sinonim kata
    let mut m = format!("_{n}_");
    for (a, b) in [
        ("_BTG_", "_BATANG_"),
        ("_JUMLAH_BATANG_", "_BATANG_"),
        ("_VOL_", "_VOLUME_"),
        ("_RIMBA_CAMPURAN_", "_RC_"),
        ("_KAYU_INDAH_", "_KI_"),
        ("_KATA_", "_TERBILANG_"),
        ("_NAMA_PEMBELI_", "_PEMBELI_"),
        ("_TANGGAL_BA_", "_TANGGAL_TEXT_"),
        ("_NOMOR_BA_LENGKAP_", "_NOMOR_BA_FULL_"),
        ("_4_DESIMAL_", "_4D_"),
        ("_DIAMETER_", "_"),
        ("_DIAM_", "_"),
        ("_CM_", "_"),
        ("_KE_ATAS_", "_UP_"),
    ] {
        while m.contains(a) {
            m = m.replacen(a, b, 1);
        }
    }
    // kelas diameter: 30_39 / 30 / D_30 / 60_UP → D30, D60
    let bagian: Vec<&str> = m.trim_matches('_').split('_').collect();
    let mut keluar: Vec<String> = Vec::new();
    let mut i = 0;
    while i < bagian.len() {
        let b = bagian[i];
        let angka = b.strip_prefix('D').filter(|x| !x.is_empty()).unwrap_or(b);
        let lanjut_d = b == "D" && bagian.get(i + 1).is_some_and(|x| matches!(*x, "10" | "20" | "30" | "40" | "50" | "60"));
        if lanjut_d {
            i += 1;
            continue;
        }
        if matches!(angka, "10" | "20" | "30" | "40" | "50" | "60") {
            keluar.push(format!("D{angka}"));
            // lewati batas atas (19/29/…) atau UP
            if let Some(nx) = bagian.get(i + 1) {
                let atas = angka.parse::<u32>().unwrap_or(0) + 9;
                if *nx == atas.to_string() || *nx == "UP" {
                    i += 1;
                }
            }
        } else {
            keluar.push(b.to_string());
        }
        i += 1;
    }
    let m = keluar.join("_");
    dari_marker(&m).or_else(|| coba(&m)).or_else(|| m.strip_prefix("NAMA_").and_then(coba))
}

/// Paragraf memuat penanda baris batang (`[B_…]` dalam bentuk apa pun).
fn ada_penanda_batang(t: &str) -> bool {
    re_loop().is_match(t) || re_kurung().captures_iter(t).any(|c| penanda_ke_jinja(&c[1]).is_some_and(|v| v.starts_with("b.")))
}

/// Daftar penanda untuk dokumentasi: (penanda, variabel Jinja, kategori, keterangan, contoh).
pub(crate) fn daftar_penanda() -> Vec<(String, String, String, String, String)> {
    let mut v = Vec::new();
    for (kat, nama, ket, contoh) in crate::template::metadata_bap() {
        let penanda = MARKER
            .iter()
            .find(|(_, j)| j.trim_start_matches("{{").trim_end_matches("}}").trim() == nama)
            .map(|(k, _)| k.to_string())
            .unwrap_or_else(|| format!("[{}]", nama.to_uppercase()));
        v.push((penanda, nama, kat, ket, contoh));
    }
    const KET_B: &[(&str, &str, &str)] = &[
        ("[B_NO]", "b.no", "Nomor urut batang"),
        ("[B_BARCODE]", "b.id_barcode", "Barcode / ID batang"),
        ("[B_JENIS]", "b.jenis", "Jenis kayu"),
        ("[B_KELOMPOK]", "b.kelompok", "Kelompok jenis"),
        ("[B_PANJANG]", "b.panjang_m", "Panjang (m)"),
        ("[B_DP]", "b.dp", "Diameter pangkal (cm)"),
        ("[B_DU]", "b.du", "Diameter ujung (cm)"),
        ("[B_DR]", "b.dr", "Diameter rata-rata (cm)"),
        ("[B_VOLUME]", "b.volume", "Volume (m³)"),
        ("[B_KETERANGAN]", "b.keterangan", "Kondisi kayu"),
    ];
    for (p, n, k) in KET_B {
        v.push((p.to_string(), n.to_string(), "Baris tabel (diulang per batang)".into(), k.to_string(), String::new()));
    }
    v
}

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
    pub(crate) fn json(&self) -> Value {
        json!({ "paragraphs": self.paragraphs, "cells": self.cells, "loop_rows": self.loop_rows })
    }
}

/// Struktur dokumen yang tak terbaca.
const TERUSKAN: &str = "struktur dokumen .docx tidak dikenali";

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
    /// Baris loop `batang`: (awal, akhir baris `w:tr`, jumlah kolom kisi) — diapit baris
    /// `{%tr for b in batang %}` / `{%tr endfor %}` tersendiri (pola docxtpl).
    baris_loop: Vec<(usize, usize, usize)>,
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
        let bebas = re_kurung().captures_iter(&penuh).any(|c| penanda_ke_jinja(&c[1]).is_some());
        if !MARKER.iter().any(|(k, _)| penuh.contains(k)) && !re_alias().is_match(&penuh) && !bebas {
            return false;
        }
        let mut baru = penuh.clone();
        for (k, v) in MARKER {
            baru = baru.replace(k, v);
        }
        baru = re_alias().replace_all(&baru, "{{ $1 }}").into_owned();
        // penanda bebas (tak peka huruf/spasi, nama variabel apa pun)
        baru = re_kurung()
            .replace_all(&baru, |c: &regex::Captures| match penanda_ke_jinja(&c[1]) {
                Some(v) => format!("{{{{ {v} }}}}"),
                None => c[0].to_string(),
            })
            .into_owned();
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
            return Ok(vec![tc; grid_span(tc)]);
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
        return Ok(vec![tc; grid_span(tc)]);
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
    let baris_tanda = |teks: &str, kolom: usize| {
        let span = if kolom > 1 { format!("<w:tcPr><w:gridSpan w:val=\"{kolom}\"/></w:tcPr>") } else { String::new() };
        format!("<w:tr><w:tc>{span}<w:p><w:r><w:t>{teks}</w:t></w:r></w:p></w:tc></w:tr>")
    };
    for (awal, akhir, kolom) in &part.baris_loop {
        ganti.push((*akhir, *akhir, baris_tanda("{%tr endfor %}", *kolom)));
        ganti.push((*awal, *awal, baris_tanda("{%tr for b in batang %}", *kolom)));
    }
    ganti.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    let mut o = xml.to_string();
    for (a, b, t) in ganti {
        o.replace_range(a..b, &t);
    }
    o
}

const NS_HDRFTR: &str = "xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\" xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\" \
xmlns:mo=\"http://schemas.microsoft.com/office/mac/office/2008/main\" xmlns:mv=\"urn:schemas-microsoft-com:mac:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" \
xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:w10=\"urn:schemas-microsoft-com:office:word\" \
xmlns:w14=\"http://schemas.microsoft.com/office/word/2010/wordml\" xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" \
xmlns:wne=\"http://schemas.microsoft.com/office/word/2006/wordml\" xmlns:wp14=\"http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing\" \
xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:wpc=\"http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas\" \
xmlns:wpg=\"http://schemas.microsoft.com/office/word/2010/wordprocessingGroup\" xmlns:wpi=\"http://schemas.microsoft.com/office/word/2010/wordprocessingInk\" \
xmlns:wps=\"http://schemas.microsoft.com/office/word/2010/wordprocessingShape\" mc:Ignorable=\"w14 wp14\"";

/// python-docx `_HeaderFooter._add_definition`: bila section pertama tak punya header/footer
/// bawaan, membaca `section.header` menambah part kosong (`default-header.xml`) dan merujuknya
/// dari `sectPr` pertama. Ditiru supaya hasil konversi sama dengan Flask.
fn tambah_hdrftr(isi: &mut Vec<(String, Vec<u8>)>) -> Result<(), String> {
    let teks = |isi: &Vec<(String, Vec<u8>)>, n: &str| isi.iter().find(|(k, _)| k == n).and_then(|(_, b)| String::from_utf8(b.clone()).ok());
    for (jenis, akar, gaya, ct) in [
        ("header", "hdr", "Header", "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"),
        ("footer", "ftr", "Footer", "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"),
    ] {
        let doc_xml = teks(isi, "word/document.xml").ok_or(TERUSKAN)?;
        let rels_xml = teks(isi, "word/_rels/document.xml.rels").ok_or(TERUSKAN)?;
        let (sisip, rid) = {
            let doc = Document::parse(&doc_xml).map_err(|_| TERUSKAN.to_string())?;
            let Some(s0) = doc.descendants().find(|n| is_w(n, "sectPr")) else { return Ok(()) };
            let elemen = format!("{jenis}Reference");
            if anak(s0, &elemen).any(|r| matches!(r.attribute((W, "type")), Some("default"))) {
                continue;
            }
            let rels = Document::parse(&rels_xml).map_err(|_| TERUSKAN.to_string())?;
            let ids: Vec<String> = rels.root_element().children().filter(|n| n.is_element()).filter_map(|r| r.attribute("Id").map(String::from)).collect();
            let rid = (1..).map(|i| format!("rId{i}")).find(|x| !ids.contains(x)).unwrap();
            // headerReference: setelah headerReference lain; footerReference: setelah header/footerReference
            let lewati: &[&str] = if jenis == "header" { &["headerReference"] } else { &["headerReference", "footerReference"] };
            let pos = s0
                .children()
                .filter(|c| c.is_element())
                .find(|c| !lewati.iter().any(|l| is_w(c, l)))
                .map(|c| c.range().start)
                .unwrap_or_else(|| {
                    let r = s0.range();
                    if doc_xml[r.clone()].ends_with("/>") { r.end - 2 } else { doc_xml[..r.end].rfind("</").unwrap_or(r.end) }
                });
            (pos, rid)
        };
        let n = (1..).find(|i| !isi.iter().any(|(k, _)| *k == format!("word/{jenis}{i}.xml"))).unwrap();
        let tag = format!("<w:{jenis}Reference w:type=\"default\" r:id=\"{rid}\"/>");
        let mut doc_baru = doc_xml.clone();
        // sectPr kosong `<w:sectPr/>` perlu dibuka dulu
        if doc_baru[..sisip].ends_with("<w:sectPr") || doc_xml[sisip..].starts_with("/>") {
            doc_baru.replace_range(sisip..sisip + 2, &format!(">{tag}</w:sectPr>"));
        } else {
            doc_baru.insert_str(sisip, &tag);
        }
        let mut rels_baru = rels_xml.clone();
        let i = rels_baru.rfind("</Relationships>").ok_or(TERUSKAN)?;
        rels_baru.insert_str(
            i,
            &format!("<Relationship Id=\"{rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/{jenis}\" Target=\"{jenis}{n}.xml\"/>"),
        );
        let part = format!(
            "<?xml version='1.0' encoding='UTF-8' standalone='yes'?>\n<w:{akar} {NS_HDRFTR}><w:p><w:pPr><w:pStyle w:val=\"{gaya}\"/></w:pPr></w:p></w:{akar}>"
        );
        for (k, v) in isi.iter_mut() {
            if k == "word/document.xml" {
                *v = doc_baru.clone().into_bytes();
            } else if k == "word/_rels/document.xml.rels" {
                *v = rels_baru.clone().into_bytes();
            } else if k == "[Content_Types].xml" {
                let t = String::from_utf8_lossy(v).into_owned();
                if let Some(j) = t.rfind("</Types>") {
                    *v = format!("{}<Override PartName=\"/word/{jenis}{n}.xml\" ContentType=\"{ct}\"/>{}", &t[..j], &t[j..]).into_bytes();
                }
            }
        }
        isi.push((format!("word/{jenis}{n}.xml"), part.into_bytes()));
    }
    Ok(())
}

/// `convert_docx_markers(path)`: (berkas baru, statistik). Err(TERUSKAN) = serahkan ke Flask.
pub fn konversi_docx(blob: &[u8]) -> Result<(Vec<u8>, Statistik), String> {
    crate::unggah::periksa_zip(blob)?;
    let mut z = zip::ZipArchive::new(Cursor::new(blob)).map_err(|e| e.to_string())?;
    let mut isi: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let mut b = Vec::new();
        f.read_to_end(&mut b).map_err(|e| e.to_string())?;
        isi.push((f.name().map(|x| x.to_string()).unwrap_or_default(), b));
    }
    tambah_hdrftr(&mut isi)?;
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
            let ada_loop = sel.iter().any(|c| anak(*c, "p").any(|p| ada_penanda_batang(&part.teks_paragraf(p))));
            for c in &sel {
                if ganti_sel(&mut part, *c)? {
                    st.cells += 1;
                }
            }
            if ada_loop {
                // Flask menaruh {%tr for%}/{%tr endfor%} di baris data itu sendiri, padahal
                // docxtpl membuang SELURUH baris yang memuat {%tr …%} → "unknown tag 'endfor'".
                // Di sini keduanya diberi baris sendiri sebelum & sesudah baris data.
                let kolom = anak(t, "tblGrid").next().map(|g| anak(g, "gridCol").count()).filter(|n| *n > 0).unwrap_or(sel.len().max(1));
                part.baris_loop.push((tr.range().start, tr.range().end, kolom));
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
                None => continue, // tak ada header/footer: tak ada penanda untuk dikonversi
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

async fn konversi(u: AuthUser, Path(nama): Path<String>) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return Ok(galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal")) };
    if b.tipe != "docx" {
        return Ok(galat(StatusCode::BAD_REQUEST, "Konversi marker hanya untuk .docx"));
    }
    let target = jalur(b);
    if !target.exists() {
        return Ok(galat(StatusCode::NOT_FOUND, &format!("Berkas '{}' tidak ada", nama_berkas(b.key))));
    }
    let data = std::fs::read(&target).map_err(|_| crate::py::galat_500())?;
    match konversi_docx(&data) {
        Ok((baru, st)) => {
            crate::template_bantu::simpan_riwayat(b.key, u.0.username.as_deref().unwrap_or(""));
            std::fs::write(&target, baru).map_err(|_| crate::py::galat_500())?;
            Ok(Json(json!({
                "ok": true, "key": b.key,
                "pesan": format!("Konversi selesai - {} paragraf, {} sel, {} baris loop", st.paragraphs, st.cells, st.loop_rows),
                "stats": st.json(),
            }))
            .into_response())
        }
        Err(e) => Ok(galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal konversi: {e}"))),
    }
}

async fn unggah(u: AuthUser, Path(nama): Path<String>, req: Request) -> Result<Response, ApiError> {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return Ok(galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal")) };
    if !matches!(b.mode, "file" | "hybrid") {
        return Ok(galat(StatusCode::BAD_REQUEST, "Mode berkas ini tidak mendukung unggah"));
    }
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
        return Ok(galat(StatusCode::BAD_REQUEST, "Berkas kosong"));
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
    // sebelum ditulis: templat tersimpan dibuka pengguna lain (pratinjau, unduhan)
    if matches!(ext.as_str(), ".docx" | ".xlsx") {
        if let Err(e) = crate::unggah::periksa_zip(&isi) {
            return Ok(galat(StatusCode::BAD_REQUEST, &format!("Berkas tidak bisa dipakai: {e}")));
        }
    }
    if let Some(d) = target.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    crate::template_bantu::simpan_riwayat(b.key, u.0.username.as_deref().unwrap_or(""));
    std::fs::write(&target, &isi).map_err(|_| crate::py::galat_500())?;
    let ukuran = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0) as f64;

    let mut stat: Option<Value> = None;
    if ext == ".docx" {
        match konversi_docx(&isi) {
            Ok((baru, st)) => {
                std::fs::write(&target, baru).map_err(|_| crate::py::galat_500())?;
                stat = Some(st.json());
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

#[cfg(test)]
mod tests_penanda {
    #[test]
    fn penanda_bebas() {
        let t = |x: &str| super::penanda_ke_jinja(x);
        assert_eq!(t("Nama Pembeli").as_deref(), Some("pembeli"));
        assert_eq!(t("pembeli").as_deref(), Some("pembeli"));
        assert_eq!(t("Volume Meranti 30-39").as_deref(), Some("volume_meranti_d30"));
        assert_eq!(t("BTG RC D50").as_deref(), Some("batang_rc_d50"));
        assert_eq!(t("btg rc d 50").as_deref(), Some("batang_rc_d50"));
        assert_eq!(t("Batang Kayu Indah 60 up kata").as_deref(), Some("batang_ki_d60_terbilang"));
        assert_eq!(t("Volume Ø 20-29 cm").as_deref(), Some("volume_d20"));
        assert_eq!(t("total volume").as_deref(), Some("total_volume"));
        assert_eq!(t("Tanggal").as_deref(), Some("tanggal_text"));
        assert_eq!(t("B Diameter").as_deref(), Some("b.dr"));
        assert_eq!(t("b_no").as_deref(), Some("b.no"));
        assert_eq!(t("Nomor BA lengkap").as_deref(), Some("nomor_ba_full"));
        assert_eq!(t("Nomor_BA").as_deref(), Some("nomor_ba"));
        assert_eq!(t("tidak ada"), None);
        assert_eq!(t(" "), None);
        assert_eq!(t("@alias"), None);
        assert_eq!(t("B_TIDAK_ADA"), None);
    }
}

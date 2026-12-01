//! .docx → satu `<section class="kertas tetap">` HTML — padanan `docx_ke_html` di
//! `services/cetak_html_service.py`, didahului `rapikan_tabel_docx` (`office_pdf_service.py`) yang
//! menghitung ulang lebar kolom tabel. Keluaran harus sama persis dengan Flask (uji
//! `tests/paritas_pratinjau.py`), jadi angka ditulis seperti `repr(float)` Python.

use crate::dashboard::round_py;
use crate::py::repr_float;
use base64::Engine;
use roxmltree::{Document, Node};
use std::collections::HashMap;
use std::io::{Cursor, Read};

pub const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP: &str = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
pub const TWIP_MM: f64 = 25.4 / 1440.0;
pub const PT_MM: f64 = 25.4 / 72.0;
pub const EMU_MM: f64 = 25.4 / 914400.0;

pub type Galat = String;

/// `html.escape(s)` (quote=True).
/// Nilai dari dokumen untuk disisipkan ke atribut `style`: hanya karakter nama font/warna.
pub fn css_aman(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric() || " -_.,#".contains(*c)).take(80).collect()
}

pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#x27;"),
            x => o.push(x),
        }
    }
    o
}

/// `float(teks)` Python (spasi di tepi boleh).
pub fn float_py(t: &str) -> Option<f64> {
    let t = t.trim();
    match t.to_ascii_lowercase().as_str() {
        "inf" | "+inf" | "infinity" | "+infinity" => return Some(f64::INFINITY),
        "-inf" | "-infinity" => return Some(f64::NEG_INFINITY),
        "nan" | "+nan" | "-nan" => return Some(f64::NAN),
        _ => {}
    }
    if t.is_empty() || t.contains(char::is_whitespace) {
        return None;
    }
    t.replace('_', "").parse().ok()
}

/// `int(teks)` Python untuk teks bilangan bulat.
fn int_py(t: &str) -> Option<i64> {
    t.trim().replace('_', "").parse().ok()
}

/// `_mm(nilai, skala)`: `round(float(nilai) * skala, 2)`, gagal → 0.0.
pub fn mm(v: Option<&str>, skala: f64) -> f64 {
    v.and_then(float_py).map(|x| round_py(x * skala, 2)).unwrap_or(0.0)
}

pub fn mmf(x: f64, skala: f64) -> f64 {
    round_py(x * skala, 2)
}

/// `repr(float)` / `str(float)` Python.
pub fn pf(x: f64) -> String {
    // Python memakai notasi ilmiah bila eksponen desimal < -4 atau >= 16
    if x.is_finite() && x != 0.0 && (x.abs() >= 1e16 || x.abs() < 1e-4) {
        // notasi ilmiah Python: 1e+16
        let s = format!("{x:e}");
        let (m, e) = s.split_once('e').unwrap();
        let ei: i32 = e.parse().unwrap();
        return format!("{m}e{}{:02}", if ei < 0 { '-' } else { '+' }, ei.abs());
    }
    repr_float(x)
}

// ── pembantu pohon XML ala ElementTree ──────────────────────

pub fn is_w(n: &Node, nama: &str) -> bool {
    n.is_element() && n.tag_name().name() == nama && n.tag_name().namespace() == Some(W)
}

/// `el.find(W+nama)`: anak langsung pertama.
pub fn cari<'a, 'i>(n: Node<'a, 'i>, nama: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| is_w(c, nama))
}

/// `el.findall(W+nama)`.
pub fn semua<'a, 'i>(n: Node<'a, 'i>, nama: &'a str) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    n.children().filter(move |c| is_w(c, nama))
}

/// `el.get(W+nama)`.
pub fn wa<'a>(n: Node<'a, '_>, nama: &str) -> Option<&'a str> {
    n.attribute((W, nama))
}

// ── rapikan_tabel_docx ──────────────────────────────────────

const MIN_KOLOM: i64 = 380;
const MARGIN_SEL: i64 = 240;

fn span_tc(tc: Node) -> Result<i64, Galat> {
    match cari(tc, "tcPr").and_then(|p| cari(p, "gridSpan")) {
        Some(sp) => int_py(wa(sp, "val").unwrap_or("")).ok_or_else(|| "gridSpan".into()),
        None => Ok(1),
    }
}

fn lebar_area_cetak(akar: Node) -> i64 {
    for sect in akar.descendants().filter(|n| is_w(n, "sectPr")) {
        if let (Some(pg), Some(mar)) = (cari(sect, "pgSz"), cari(sect, "pgMar")) {
            let g = |n: Node, k: &str, d: i64| wa(n, k).filter(|x| !x.is_empty()).and_then(int_py).unwrap_or(d);
            return (g(pg, "w", 11906) - g(mar, "left", 1417) - g(mar, "right", 1417)).max(2000);
        }
    }
    8788
}

fn teks_sel(tc: Node) -> String {
    tc.descendants().filter(|n| is_w(n, "t")).map(|t| t.text().unwrap_or("")).collect()
}

fn lebar_gambar_sel(tc: Node) -> i64 {
    let mut maks = 0i64;
    for ext in tc.descendants().filter(|n| n.is_element() && n.tag_name().name() == "extent" && n.tag_name().namespace() == Some(WP)) {
        let cx = ext.attribute("cx").and_then(int_py).unwrap_or(0);
        maks = maks.max(cx.div_euclid(635));
    }
    let re = regex::Regex::new(r"width:\s*([\d.]+)pt").unwrap();
    for pict in tc.descendants().filter(|n| is_w(n, "pict")) {
        for el in pict.descendants() {
            let gaya = el.attribute("style").unwrap_or("");
            if let Some(m) = re.captures(gaya) {
                if let Some(v) = float_py(&m[1]) {
                    maks = maks.max((v * 20.0).trunc() as i64);
                }
            }
        }
    }
    if maks != 0 { maks + MARGIN_SEL } else { 0 }
}

fn min_kolom_gambar(tbl: Node, n: usize) -> Result<Vec<i64>, Galat> {
    let mut minimum = vec![0i64; n];
    for tr in semua(tbl, "tr") {
        let mut i = 0i64;
        for tc in semua(tr, "tc") {
            let span = span_tc(tc)?;
            if span == 1 && (i as usize) < n && i >= 0 {
                minimum[i as usize] = minimum[i as usize].max(lebar_gambar_sel(tc));
            }
            i += span;
        }
    }
    Ok(minimum)
}

fn hormati_gambar(lebar: &[i64], minimum: &[i64]) -> Vec<i64> {
    let mut lebar = lebar.to_vec();
    for i in 0..minimum.len().min(lebar.len()) {
        let m = minimum[i];
        let mut kurang = m - lebar[i];
        if kurang <= 0 {
            continue;
        }
        lebar[i] = m;
        let mut urut: Vec<usize> = (0..lebar.len()).collect();
        let snap = lebar.clone();
        urut.sort_by_key(|&j| (minimum.get(j).copied().unwrap_or(0) > 0, -snap[j]));
        for j in urut {
            if j == i || kurang <= 0 {
                continue;
            }
            let bisa = (lebar[j] - MIN_KOLOM.max(minimum.get(j).copied().unwrap_or(0))).max(0);
            let pakai = bisa.min(kurang);
            lebar[j] -= pakai;
            kurang -= pakai;
            if kurang <= 0 {
                break;
            }
        }
    }
    lebar
}

fn lebar_dari_tcw(tbl: Node, n: usize) -> Result<Option<Vec<i64>>, Galat> {
    let mut terbaik: Option<Vec<i64>> = None;
    for tr in semua(tbl, "tr") {
        let mut kolom = Vec::new();
        let mut lengkap = true;
        for tc in semua(tr, "tc") {
            let tcpr = cari(tc, "tcPr");
            let tcw = tcpr.and_then(|p| cari(p, "tcW"));
            let Some(tcw) = tcw.filter(|w| wa(*w, "type") == Some("dxa")) else {
                lengkap = false;
                break;
            };
            let lebar = match wa(tcw, "w").filter(|x| !x.is_empty()) {
                Some(x) => int_py(x).ok_or_else(|| "tcW".to_string())?,
                None => 0,
            };
            let span = span_tc(tc)?;
            if span == 0 {
                return Err("bagi nol".into());
            }
            for _ in 0..span.max(0) {
                kolom.push(lebar.div_euclid(span));
            }
        }
        if lengkap && kolom.len() == n && kolom.iter().all(|k| *k > 0) {
            let beda = kolom.iter().collect::<std::collections::HashSet<_>>().len() > 1;
            if beda && terbaik.as_ref().is_none_or(|t| kolom.iter().sum::<i64>() > t.iter().sum::<i64>()) {
                terbaik = Some(kolom);
            }
        }
    }
    Ok(terbaik)
}

fn lebar_dari_isi(tbl: Node, n: usize, total: i64) -> Result<Vec<i64>, Galat> {
    let mut bobot = vec![0i64; n];
    for tr in semua(tbl, "tr") {
        let mut i = 0i64;
        for tc in semua(tr, "tc") {
            let span = span_tc(tc)?;
            if span == 1 && (i as usize) < n && i >= 0 {
                let teks = teks_sel(tc).split_whitespace().collect::<Vec<_>>().join(" ");
                bobot[i as usize] = bobot[i as usize].max((teks.chars().count() as i64).min(20));
            }
            i += span;
        }
    }
    if n == 0 {
        return Err("bagi nol".into());
    }
    let rata = vec![total.div_euclid(n as i64); n];
    if !bobot.iter().any(|b| *b != 0) {
        return Ok(rata);
    }
    let bobot: Vec<i64> = bobot.iter().map(|b| (*b).max(3)).collect();
    let sisa = total - MIN_KOLOM * n as i64;
    if sisa <= 0 {
        return Ok(rata);
    }
    let jml: i64 = bobot.iter().sum();
    let mut lebar: Vec<i64> = bobot.iter().map(|b| MIN_KOLOM + (sisa as f64 * *b as f64 / jml as f64).trunc() as i64).collect();
    let s: i64 = lebar.iter().sum();
    lebar[0] += total - s;
    Ok(lebar)
}

/// Lebar kolom baru satu tabel, atau None bila tabel tak punya tblGrid.
fn rapikan_tabel(tbl: Node, lebar_cetak: i64) -> Result<Option<Vec<i64>>, Galat> {
    let Some(grid) = cari(tbl, "tblGrid") else { return Ok(None) };
    let kolom: Vec<Node> = semua(grid, "gridCol").collect();
    let n = kolom.len();
    let mut asli = Vec::new();
    for k in &kolom {
        asli.push(match wa(*k, "w").filter(|x| !x.is_empty()) {
            Some(x) => int_py(x).ok_or_else(|| "gridCol".to_string())?,
            None => 0,
        });
    }
    let beda = asli.iter().collect::<std::collections::HashSet<_>>().len() > 1;
    let lebar = if !asli.is_empty() && asli.iter().all(|g| *g > 0) && beda {
        asli
    } else if let Some(l) = lebar_dari_tcw(tbl, n)? {
        l
    } else {
        lebar_dari_isi(tbl, n, lebar_cetak)?
    };
    if lebar.is_empty() {
        return Ok(None);
    }
    let lebar = hormati_gambar(&lebar, &min_kolom_gambar(tbl, n)?);
    // zip(kolom_el, lebar): kolom tanpa pasangan tetap
    Ok(Some(lebar))
}

// ── docx_ke_html ────────────────────────────────────────────

struct Konteks<'g> {
    gambar: &'g HashMap<String, String>,
    /// lebar kolom hasil rapikan per tabel (posisi awal elemen di teks XML)
    rapi: &'g HashMap<usize, Vec<i64>>,
}

/// `_gambar_docx(zf, part)`: rId → data URI.
fn gambar_part(berkas: &HashMap<String, Vec<u8>>, part: &str) -> HashMap<String, String> {
    let mut peta = HashMap::new();
    let Some((dir, nama)) = part.rsplit_once('/') else { return peta };
    let rels = format!("{dir}/_rels/{nama}.rels");
    let Some(isi) = berkas.get(&rels) else { return peta };
    let Ok(teks) = std::str::from_utf8(isi) else { return peta };
    let Ok(doc) = Document::parse(teks) else { return peta };
    for rel in doc.root_element().children().filter(|n| n.is_element()) {
        if !rel.attribute("Type").unwrap_or("").contains("image") {
            continue;
        }
        let target = rel.attribute("Target").unwrap_or("");
        let jalur = if let Some(x) = target.strip_prefix('/') { x.to_string() } else { format!("word/{}", target.replace("../", "")) };
        let Some(data) = berkas.get(&jalur) else { continue };
        let kecil = jalur.to_lowercase();
        let tipe = if kecil.ends_with(".jpg") || kecil.ends_with(".jpeg") {
            "image/jpeg"
        } else if kecil.ends_with(".gif") {
            "image/gif"
        } else if kecil.ends_with(".emf") {
            continue;
        } else {
            "image/png"
        };
        peta.insert(
            rel.attribute("Id").unwrap_or("").to_string(),
            format!("data:{tipe};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)),
        );
    }
    peta
}

fn status(rpr: Node, tag: &str) -> Option<bool> {
    let el = cari(rpr, tag)?;
    Some(!matches!(wa(el, "val").unwrap_or("1"), "0" | "false" | "off"))
}

fn gaya_run(rpr: Option<Node>) -> Result<String, Galat> {
    let Some(rpr) = rpr else { return Ok(String::new()) };
    let mut g: Vec<String> = Vec::new();
    if let Some(sz) = cari(rpr, "sz") {
        if let Some(v) = wa(sz, "val").filter(|x| !x.is_empty()) {
            let n = int_py(v).ok_or_else(|| format!("invalid literal for int(): {v}"))?;
            g.push(format!("font-size:{}pt", pf(n as f64 / 2.0)));
        }
    }
    if let Some(a) = cari(rpr, "rFonts").and_then(|r| wa(r, "ascii")).filter(|x| !x.is_empty()) {
        g.push(format!("font-family:'{}',sans-serif", css_aman(a)));
    }
    match status(rpr, "b") {
        Some(true) => g.push("font-weight:700".into()),
        Some(false) => g.push("font-weight:400".into()),
        None => {}
    }
    match status(rpr, "i") {
        Some(true) => g.push("font-style:italic".into()),
        Some(false) => g.push("font-style:normal".into()),
        None => {}
    }
    if let Some(u) = cari(rpr, "u") {
        if wa(u, "val").unwrap_or("single") != "none" {
            g.push("text-decoration:underline".into());
        }
    }
    if let Some(c) = cari(rpr, "color").and_then(|c| wa(c, "val")).filter(|v| !v.is_empty() && *v != "auto") {
        g.push(format!("color:#{}", css_aman(c)));
    }
    if let Some(va) = cari(rpr, "vertAlign") {
        match wa(va, "val") {
            Some("superscript") => g.push("vertical-align:super;font-size:70%".into()),
            Some("subscript") => g.push("vertical-align:sub;font-size:70%".into()),
            _ => {}
        }
    }
    Ok(g.join(";"))
}

fn gambar_di_run(el: Node, k: &Konteks) -> String {
    let mut ukuran: Option<(f64, f64)> = None;
    for ext in el.descendants() {
        if ext.is_element() && ext.tag_name().name() == "extent" {
            ukuran = Some((mm(ext.attribute("cx"), EMU_MM), mm(ext.attribute("cy"), EMU_MM)));
            break;
        }
    }
    let mut rid = None;
    'luar: for sub in el.descendants() {
        for kunci in ["embed", "id", "link"] {
            if let Some(v) = sub.attribute((R, kunci)).filter(|v| !v.is_empty()) {
                rid = Some(v);
                break 'luar;
            }
        }
    }
    let Some(src) = rid.and_then(|r| k.gambar.get(r)) else { return String::new() };
    let gaya = match ukuran {
        Some((l, t)) if l != 0.0 => format!("width:{}mm;height:{}mm", pf(l), pf(t)),
        _ => "max-width:100%".into(),
    };
    format!("<img src=\"{src}\" style=\"{gaya};vertical-align:middle\">")
}

fn isi_run(run: Node, k: &Konteks) -> Result<String, Galat> {
    let mut bagian = String::new();
    for el in run.children().filter(|n| n.is_element()) {
        if is_w(&el, "t") {
            bagian.push_str(&esc(el.text().unwrap_or("")).replace("  ", " &nbsp;"));
        } else if is_w(&el, "tab") {
            bagian.push_str("<span style=\"display:inline-block;width:1.25cm\"></span>");
        } else if is_w(&el, "br") {
            bagian.push_str("<br>");
        } else if is_w(&el, "drawing") || is_w(&el, "pict") || is_w(&el, "object") {
            bagian.push_str(&gambar_di_run(el, k));
        }
    }
    let gaya = gaya_run(cari(run, "rPr"))?;
    Ok(if !gaya.is_empty() && !bagian.is_empty() { format!("<span style=\"{gaya}\">{bagian}</span>") } else { bagian })
}

fn gaya_paragraf(ppr: Option<Node>) -> (String, bool) {
    let Some(ppr) = ppr else { return (String::new(), false) };
    let mut g: Vec<String> = Vec::new();
    if let Some(jc) = cari(ppr, "jc") {
        let v = match wa(jc, "val") {
            Some("center") => "center",
            Some("right") => "right",
            Some("both") => "justify",
            _ => "left",
        };
        g.push(format!("text-align:{v}"));
    }
    if let Some(ind) = cari(ppr, "ind") {
        for (a, css) in [("left", "margin-left"), ("right", "margin-right"), ("firstLine", "text-indent")] {
            if let Some(v) = wa(ind, a).filter(|x| !x.is_empty()) {
                g.push(format!("{css}:{}mm", pf(mm(Some(v), TWIP_MM))));
            }
        }
    }
    if let Some(sp) = cari(ppr, "spacing") {
        for (a, css) in [("before", "margin-top"), ("after", "margin-bottom")] {
            if let Some(v) = wa(sp, a).filter(|x| !x.is_empty()) {
                g.push(format!("{css}:{}mm", pf(mm(Some(v), PT_MM / 20.0))));
            }
        }
        if let Some(v) = wa(sp, "line").filter(|x| !x.is_empty()) {
            if let Some(n) = int_py(v) {
                g.push(format!("line-height:{:.2}", n as f64 / 240.0));
            }
        }
    }
    (g.join(";"), cari(ppr, "numPr").is_some())
}

fn paragraf(p: Node, k: &Konteks) -> Result<String, Galat> {
    let (gaya, butir) = gaya_paragraf(cari(p, "pPr"));
    let mut isi = String::new();
    for r in semua(p, "r") {
        isi.push_str(&isi_run(r, k)?);
    }
    for hl in semua(p, "hyperlink") {
        for r in semua(hl, "r") {
            isi.push_str(&isi_run(r, k)?);
        }
    }
    if isi.trim().is_empty() {
        return Ok(format!("<p class=\"kosong\" style=\"{gaya}\">&nbsp;</p>"));
    }
    let tanda = if butir { "<span class=\"butir\">• </span>" } else { "" };
    Ok(format!("<p style=\"{gaya}\">{tanda}{isi}</p>"))
}

fn tebal_sz(el: Node, kosong_jadi_4: bool) -> Result<f64, Galat> {
    let raw = el.attribute((W, "sz")).unwrap_or("4");
    let raw = if kosong_jadi_4 && raw.is_empty() { "4" } else { raw };
    let n = int_py(raw).ok_or_else(|| format!("sz {raw}"))?;
    Ok((n as f64 / 8.0).max(0.5))
}

fn garis_sel(tcpr: Node) -> Result<String, Galat> {
    let Some(brd) = cari(tcpr, "tcBorders") else { return Ok(String::new()) };
    let mut g = Vec::new();
    for sisi in ["top", "left", "bottom", "right"] {
        let Some(el) = cari(brd, sisi) else { continue };
        let val = wa(el, "val").unwrap_or("single");
        if val == "nil" || val == "none" {
            g.push(format!("border-{sisi}:0"));
        } else {
            let tebal = tebal_sz(el, false)?;
            let warna = match wa(el, "color").unwrap_or("auto") {
                "auto" => "#000".to_string(),
                w => format!("#{}", css_aman(w)),
            };
            g.push(format!("border-{sisi}:{tebal:.1}pt solid {warna}"));
        }
    }
    Ok(g.join(";"))
}

fn border_css(el: Option<Node>, sisi: &str) -> Result<Option<String>, Galat> {
    let Some(el) = el else { return Ok(None) };
    let val = wa(el, "val").unwrap_or("single");
    if val == "nil" || val == "none" {
        return Ok(Some(format!("border-{sisi}:0")));
    }
    let tebal = tebal_sz(el, true)?;
    let warna = match wa(el, "color").unwrap_or("auto") {
        "auto" | "" => "#000".to_string(),
        w => format!("#{w}"),
    };
    let gaya = if val == "double" { "double" } else { "solid" };
    Ok(Some(format!("border-{sisi}:{tebal:.1}pt {gaya} {warna}")))
}

fn padding_sel(tblpr: Option<Node>) -> Result<String, Galat> {
    let mut nilai = [("top", 0i64), ("left", 108), ("bottom", 0), ("right", 108)];
    if let Some(cm) = tblpr.and_then(|t| cari(t, "tblCellMar")) {
        for (sisi, v) in nilai.iter_mut() {
            if let Some(el) = cari(cm, sisi) {
                if let Some(w) = wa(el, "w") {
                    *v = if w.is_empty() { 0 } else { int_py(w).ok_or_else(|| format!("tblCellMar {w}"))? };
                }
            }
        }
    }
    let ambil = |s: &str| nilai.iter().find(|x| x.0 == s).unwrap().1;
    Ok(format!(
        "padding:{}",
        ["top", "right", "bottom", "left"].iter().map(|s| format!("{}mm", pf(mmf(ambil(s) as f64, TWIP_MM)))).collect::<Vec<_>>().join(" ")
    ))
}

fn tabel(tbl: Node, k: &Konteks) -> Result<String, Galat> {
    let mut kolom: Vec<i64> = match cari(tbl, "tblGrid") {
        Some(g) => semua(g, "gridCol")
            .map(|c| match wa(c, "w").filter(|x| !x.is_empty()) {
                Some(x) => int_py(x).ok_or_else(|| format!("gridCol {x}")),
                None => Ok(0),
            })
            .collect::<Result<_, _>>()?,
        None => vec![],
    };
    if let Some(baru) = k.rapi.get(&tbl.range().start) {
        for (i, w) in baru.iter().enumerate() {
            if i < kolom.len() {
                kolom[i] = *w;
            }
        }
    }
    let colgroup: String = kolom.iter().map(|w| format!("<col style=\"width:{}mm\">", pf(mmf(*w as f64, TWIP_MM)))).collect();
    let tblpr = cari(tbl, "tblPr");
    // _borders_tabel
    let mut luar: Vec<String> = Vec::new();
    let (mut dalam_h, mut dalam_v): (Option<(Option<String>, Option<String>)>, Option<(Option<String>, Option<String>)>) = (None, None);
    if let Some(tb) = tblpr.and_then(|t| cari(t, "tblBorders")) {
        for sisi in ["top", "left", "bottom", "right"] {
            if let Some(css) = border_css(cari(tb, sisi), sisi)? {
                luar.push(css);
            }
        }
        if let Some(ih) = cari(tb, "insideH") {
            dalam_h = Some((border_css(Some(ih), "top")?, border_css(Some(ih), "bottom")?));
        }
        if let Some(iv) = cari(tb, "insideV") {
            dalam_v = Some((border_css(Some(iv), "left")?, border_css(Some(iv), "right")?));
        }
    }
    let padding = padding_sel(tblpr)?;
    let mut margin = "margin:0".to_string();
    if let Some(t) = tblpr {
        if cari(t, "jc").and_then(|j| wa(j, "val")) == Some("center") {
            margin = "margin:0 auto".into();
        }
        if let Some(w) = cari(t, "tblInd").and_then(|i| wa(i, "w")).filter(|x| !x.is_empty()) {
            margin = format!("margin-left:{}mm", pf(mm(Some(w), TWIP_MM)));
        }
    }
    // sel per baris: kolom grid → (tc, vmerge, span)
    let mut semua_baris: Vec<(Node, Vec<(i64, Node, Option<String>, i64)>)> = Vec::new();
    for tr in semua(tbl, "tr") {
        let mut idx = 0i64;
        let mut isi: Vec<(i64, Node, Option<String>, i64)> = Vec::new();
        for tc in semua(tr, "tc") {
            let mut span_h = 1i64;
            let mut vmerge = None;
            if let Some(tcpr) = cari(tc, "tcPr") {
                if let Some(sp) = cari(tcpr, "gridSpan") {
                    span_h = match wa(sp, "val").filter(|x| !x.is_empty()) {
                        Some(v) => int_py(v).ok_or_else(|| format!("gridSpan {v}"))?,
                        None => 1,
                    };
                }
                if let Some(vm) = cari(tcpr, "vMerge") {
                    vmerge = Some(wa(vm, "val").filter(|x| !x.is_empty()).unwrap_or("continue").to_string());
                }
            }
            // dict: kunci sama ditimpa (posisi pertama tetap)
            match isi.iter_mut().find(|x| x.0 == idx) {
                Some(x) => *x = (idx, tc, vmerge, span_h),
                None => isi.push((idx, tc, vmerge, span_h)),
            }
            idx += span_h;
        }
        semua_baris.push((tr, isi));
    }
    // _rowspan_vmerge
    let n = semua_baris.len();
    let mut rowspan: HashMap<(usize, i64), usize> = HashMap::new();
    for i in 0..n {
        for (kol, _, vm, _) in &semua_baris[i].1 {
            if vm.as_deref() != Some("restart") {
                continue;
            }
            let mut c = 1;
            for j in i + 1..n {
                match semua_baris[j].1.iter().find(|x| x.0 == *kol) {
                    Some(x) if x.2.as_deref() == Some("continue") => c += 1,
                    _ => break,
                }
            }
            rowspan.insert((i, *kol), c);
        }
    }
    let mut baris_html = String::new();
    for (i, (tr, isi)) in semua_baris.iter().enumerate() {
        let mut tinggi = String::new();
        if let Some(h) = cari(*tr, "trPr").and_then(|p| cari(p, "trHeight")) {
            if let Some(v) = wa(h, "val").filter(|x| !x.is_empty()) {
                let kunci = if wa(h, "hRule").unwrap_or("atLeast") == "exact" { "height" } else { "min-height" };
                tinggi = format!("{kunci}:{}mm", pf(mm(Some(v), TWIP_MM)));
            }
        }
        let mut urut: Vec<&(i64, Node, Option<String>, i64)> = isi.iter().collect();
        urut.sort_by_key(|x| x.0);
        let mut sel_html = String::new();
        for (kol, tc, vmerge, span_h) in urut {
            if vmerge.as_deref() == Some("continue") {
                continue;
            }
            let mut gaya: Vec<String> = vec![padding.clone(), "vertical-align:top".into()];
            gaya.extend(luar.iter().cloned());
            for d in [&dalam_h, &dalam_v].into_iter().flatten() {
                gaya.extend([d.0.clone(), d.1.clone()].into_iter().flatten());
            }
            if let Some(tcpr) = cari(*tc, "tcPr") {
                if let Some(va) = cari(tcpr, "vAlign") {
                    let v = match wa(va, "val") {
                        Some("center") => "middle",
                        Some("bottom") => "bottom",
                        _ => "top",
                    };
                    gaya.push(format!("vertical-align:{v}"));
                }
                if let Some(sh) = cari(tcpr, "shd") {
                    if let Some(f) = wa(sh, "fill").filter(|f| *f != "auto") {
                        gaya.push(format!("background:#{}", css_aman(f)));
                    }
                }
                let tepi = garis_sel(tcpr)?;
                if !tepi.is_empty() {
                    gaya.push(tepi);
                }
            }
            let mut atr = String::new();
            if *span_h > 1 {
                atr.push_str(&format!(" colspan=\"{span_h}\""));
            }
            let rs = rowspan.get(&(i, *kol)).copied().unwrap_or(1);
            if rs > 1 {
                atr.push_str(&format!(" rowspan=\"{rs}\""));
            }
            let mut isi_sel = String::new();
            for p in semua(*tc, "p") {
                isi_sel.push_str(&paragraf(p, k)?);
            }
            if isi_sel.is_empty() {
                isi_sel = "&nbsp;".into();
            }
            sel_html.push_str(&format!("<td{atr} style=\"{}\">{isi_sel}</td>", gaya.join(";")));
        }
        baris_html.push_str(&format!("<tr style=\"{tinggi}\">{sel_html}</tr>"));
    }
    let lebar_mm = mmf(kolom.iter().sum::<i64>() as f64, TWIP_MM);
    let lebar_css = if lebar_mm != 0.0 { format!("width:{}mm", pf(lebar_mm)) } else { "width:100%".into() };
    Ok(format!(
        "<table style=\"{lebar_css};{margin};table-layout:fixed;border-collapse:collapse\"><colgroup>{colgroup}</colgroup><tbody>{baris_html}</tbody></table>"
    ))
}

fn blok<'a, 'i: 'a>(elemen: impl Iterator<Item = Node<'a, 'i>>, k: &Konteks) -> Result<String, Galat> {
    let mut o = String::new();
    for el in elemen {
        if is_w(&el, "p") {
            o.push_str(&paragraf(el, k)?);
        } else if is_w(&el, "tbl") {
            o.push_str(&tabel(el, k)?);
        }
    }
    Ok(o)
}

pub fn baca_zip(blob: &[u8]) -> Result<(HashMap<String, Vec<u8>>, Vec<String>), Galat> {
    let mut z = zip::ZipArchive::new(Cursor::new(blob)).map_err(|e| format!("BadZipFile: {e}"))?;
    let mut peta = HashMap::new();
    let mut urutan = Vec::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        let nama = f.name().map(|x| x.to_string()).unwrap_or_default();
        let mut isi = Vec::new();
        f.read_to_end(&mut isi).map_err(|e| e.to_string())?;
        urutan.push(nama.clone());
        peta.insert(nama, isi);
    }
    Ok((peta, urutan))
}

pub fn teks_part(berkas: &HashMap<String, Vec<u8>>, nama: &str) -> Result<String, Galat> {
    let b = berkas.get(nama).ok_or_else(|| format!("KeyError: There is no item named '{nama}' in the archive"))?;
    String::from_utf8(b.clone()).map_err(|e| e.to_string())
}

/// Hitung `rapikan_tabel_docx` untuk semua part document/headerN/footerN.
/// Galat di mana pun → perapihan dibatalkan seluruhnya (Flask memakai berkas asli).
fn hitung_rapi(teks: &HashMap<String, String>) -> HashMap<String, HashMap<usize, Vec<i64>>> {
    let re = regex::Regex::new(r"^word/(document|header\d+|footer\d+)\.xml$").unwrap();
    let mut hasil = HashMap::new();
    for (nama, isi) in teks {
        if !re.is_match(nama) {
            continue;
        }
        let Ok(doc) = Document::parse(isi) else { return HashMap::new() };
        let akar = doc.root_element();
        let lebar_cetak = lebar_area_cetak(akar);
        let mut per = HashMap::new();
        for tbl in akar.descendants().filter(|n| is_w(n, "tbl")) {
            match rapikan_tabel(tbl, lebar_cetak) {
                Ok(Some(l)) => {
                    per.insert(tbl.range().start, l);
                }
                Ok(None) => {}
                Err(_) => return HashMap::new(),
            }
        }
        hasil.insert(nama.clone(), per);
    }
    hasil
}

/// `docx_ke_html(blob, judul)` (setelah `rapikan_tabel_docx`).
pub fn docx_ke_html(blob: &[u8], judul: &str) -> Result<String, Galat> {
    let (berkas, _) = baca_zip(blob)?;
    let mut teks: HashMap<String, String> = HashMap::new();
    for (n, b) in &berkas {
        if n.ends_with(".xml") && n.starts_with("word/") {
            if let Ok(t) = String::from_utf8(b.clone()) {
                teks.insert(n.clone(), t);
            }
        }
    }
    let rapi = hitung_rapi(&teks);
    let kosong = HashMap::new();
    let isi_doc = teks.get("word/document.xml").ok_or("KeyError: There is no item named 'word/document.xml' in the archive")?;
    let doc = Document::parse(isi_doc).map_err(|e| format!("ParseError: {e}"))?;
    let body = cari(doc.root_element(), "body").ok_or("body")?;
    let sect = cari(body, "sectPr");
    let pg = sect.and_then(|s| cari(s, "pgSz"));
    let mar = sect.and_then(|s| cari(s, "pgMar"));
    let ambil = |n: Option<Node>, a: &str, d: f64| n.map(|x| mm(wa(x, a), TWIP_MM)).unwrap_or(d);
    let lebar = ambil(pg, "w", 210.0);
    let tinggi = ambil(pg, "h", 297.0);
    let m_atas = ambil(mar, "top", 25.4);
    let m_bawah = ambil(mar, "bottom", 20.0);
    let m_kiri = ambil(mar, "left", 30.0);
    let m_kanan = ambil(mar, "right", 25.0);
    let m_header = ambil(mar, "header", 10.0);
    let m_footer = ambil(mar, "footer", 8.0);

    let rels_teks = teks_part(&berkas, "word/_rels/document.xml.rels")?;
    let rels = Document::parse(&rels_teks).map_err(|e| format!("ParseError: {e}"))?;
    let peta_rel: HashMap<&str, String> = rels
        .root_element()
        .children()
        .filter(|n| n.is_element())
        .map(|r| (r.attribute("Id").unwrap_or(""), format!("word/{}", r.attribute("Target").unwrap_or("").replace("../", ""))))
        .collect();
    let (mut part_header, mut part_footer) = (None, None);
    if let Some(s) = sect {
        for (tag, h) in [("headerReference", true), ("footerReference", false)] {
            for r in semua(s, tag) {
                if matches!(wa(r, "type"), None | Some("default")) {
                    let j = r.attribute((R, "id")).and_then(|id| peta_rel.get(id)).cloned();
                    if h {
                        part_header = j;
                    } else {
                        part_footer = j;
                    }
                }
            }
        }
    }
    let g_doc = gambar_part(&berkas, "word/document.xml");
    let k = Konteks { gambar: &g_doc, rapi: rapi.get("word/document.xml").unwrap_or(&kosong) };
    let isi = blok(body.children().filter(|n| !is_w(n, "sectPr")), &k)?;
    let isi = regex::Regex::new(r#"(?:<p class="kosong"[^>]*>&nbsp;</p>\s*)+$"#).unwrap().replace(&isi, "").into_owned();
    let bagian = |part: Option<String>| -> Result<String, Galat> {
        let Some(p) = part.filter(|p| berkas.contains_key(p)) else { return Ok(String::new()) };
        let t = teks.get(&p).cloned().map(Ok).unwrap_or_else(|| teks_part(&berkas, &p))?;
        let d = Document::parse(&t).map_err(|e| format!("ParseError: {e}"))?;
        let g = gambar_part(&berkas, &p);
        let k = Konteks { gambar: &g, rapi: rapi.get(&p).unwrap_or(&kosong) };
        blok(d.root_element().children(), &k)
    };
    let kop = bagian(part_header)?;
    let kaki = bagian(part_footer)?;
    let selisih = m_atas - m_header;
    let ruang_kop = if selisih < 0.0 { "0".to_string() } else { pf(selisih) };
    let bawah = m_bawah.max(m_footer + 8.0);
    let bawah = if m_bawah >= m_footer + 8.0 { m_bawah } else { bawah };
    Ok(format!(
        "\n    <section class=\"kertas tetap\" style=\"width:{l}mm;height:{t}mm;min-height:{t}mm;\n             padding:{mh}mm {mk}mm {b}mm {mki}mm\"\n             data-judul=\"{j}\">\n      <div class=\"kop\" style=\"min-height:{ruang_kop}mm\">{kop}</div>\n      <div class=\"isi\">{isi}</div>\n      <div class=\"kaki\" style=\"position:absolute;bottom:{mf}mm;left:{mki}mm;\n           right:{mk}mm\">{kaki}</div>\n    </section>",
        l = pf(lebar),
        t = pf(tinggi),
        mh = pf(m_header),
        mk = pf(m_kanan),
        b = pf(bawah),
        mki = pf(m_kiri),
        j = esc(judul),
        mf = pf(m_footer),
    ))
}

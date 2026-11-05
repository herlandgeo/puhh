//! Pengisi templat .docx bergaya docxtpl 0.20 (`DocxTemplate.render`) — dipakai BAP (BASTK/BAPB)
//! dan Rekap SKSHHK bila berkas templatnya diunggah/di-generate.
//!
//! Sama dengan docxtpl: `patch_xml` (penanda Jinja yang terpecah antar-run digabung, `{%tr %}`,
//! `{%tc %}`, `{%p %}`, `{%r %}`, `{%- … -%}`, `colspan`, `cellbg`, `vm`, `hm`), lalu XML badan,
//! header, footer, dan catatan kaki dirender dengan mesin Jinja2 (`minijinja`), lalu
//! `resolve_listing` (`\n` → `<w:br/>`, `\t` → `<w:tab/>`, `\a` paragraf baru, `\f` halaman baru),
//! dan properti inti (judul, subjek, …) ikut dirender.
//!
//! Beda yang disengaja: nilai `{{ }}` di-escape XML (`&`, `<`, `>`). docxtpl tanpa autoescape
//! menulis `&` mentah sehingga XML rusak dan lxml `recover` membuang sebagian teks. Tidak
//! diporting: `fix_tables` (kolom tambahan dari loop `{%tc %}`) dan `fix_docpr_ids` (gambar sisipan).

use fancy_regex::{Captures, Regex as FRegex, RegexBuilder};
use regex::Regex;
use serde_json::Value as Json;
use std::io::{Read, Write};
use std::sync::LazyLock;

type Galat = String;

fn fre(p: &str) -> FRegex {
    RegexBuilder::new(p).backtrack_limit(100_000_000).build().expect("regex docxtpl")
}

/// `re.sub(pola, fungsi, teks)` dengan regex lookaround.
fn ganti(re: &FRegex, teks: &str, mut f: impl FnMut(&Captures<'_, str>) -> String) -> Result<String, Galat> {
    let mut hasil = String::with_capacity(teks.len());
    let mut akhir = 0;
    for c in re.captures_iter(teks) {
        let c = c.map_err(|e| format!("regex: {e}"))?;
        let m = c.get(0).unwrap();
        hasil.push_str(&teks[akhir..m.start()]);
        hasil.push_str(&f(&c));
        akhir = m.end();
    }
    hasil.push_str(&teks[akhir..]);
    Ok(hasil)
}

fn ganti1(re: &FRegex, teks: &str, mut f: impl FnMut(&Captures<'_, str>) -> String) -> Result<String, Galat> {
    match re.captures(teks).map_err(|e| format!("regex: {e}"))? {
        None => Ok(teks.to_string()),
        Some(c) => {
            let m = c.get(0).unwrap();
            Ok(format!("{}{}{}", &teks[..m.start()], f(&c), &teks[m.end()..]))
        }
    }
}

fn g<'a>(c: &'a Captures<'_, str>, i: usize) -> &'a str {
    c.get(i).map(|m| m.as_str()).unwrap_or("")
}

static RE_KURUNG: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(?<=\{)(<[^>]*>)+(?=[\{%\#])|(?<=[%\}\#])(<[^>]*>)+(?=\})"));
static RE_TAG: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)\{%(?:(?!%\}).)*|\{#(?:(?!#\}).)*|\{\{(?:(?!\}\}).)*"));
static RE_STRIP: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)</w:t>.*?(<w:t>|<w:t [^>]*>)"));
static RE_COLSPAN: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(<w:tc[ >](?:(?!<w:tc[ >]).)*)\{%\s*colspan\s+([^%]*)\s*%\}(.*?</w:tc>)"));
static RE_CELLBG: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(<w:tc[ >](?:(?!<w:tc[ >]).)*)\{%\s*cellbg\s+([^%]*)\s*%\}(.*?</w:tc>)"));
static RE_RUN_KOSONG: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)<w:r[ >](?:(?!<w:r[ >]).)*<w:t></w:t>.*?</w:r>"));
static RE_GRIDSPAN: LazyLock<FRegex> = LazyLock::new(|| fre(r"<w:gridSpan[^/]*/>"));
static RE_SHD: LazyLock<FRegex> = LazyLock::new(|| fre(r"<w:shd[^/]*/>"));
static RE_TCPR: LazyLock<FRegex> = LazyLock::new(|| fre(r"(<w:tcPr[^>]*>)"));
static RE_SPASI: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)<w:t>((?:(?!<w:t>).)*)(\{\{.*?\}\}|\{%.*?%\})"));
static RE_R: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(\{\{r\s.*?\}\}|\{%r\s.*?%\})"));
static RE_MIN_KIRI: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)</w:t>(?:(?!</w:t>).)*?\{%-"));
static RE_MIN_KANAN: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)-%\}(?:(?!<w:t[ >]|\{%|\{\{).)*?<w:t[^>]*?>"));
static RE_Y: LazyLock<Vec<FRegex>> = LazyLock::new(|| {
    ["tr", "tc", "p", "r"]
        .iter()
        .map(|y| fre(&format!(r"(?s)<w:{y}[ >](?:(?!<w:{y}[ >]).)*(\{{%|\{{\{{){y} ([^}}%]*(?:%\}}|\}}\}})).*?</w:{y}>")))
        .collect()
});
static RE_Y_KOMEN: LazyLock<Vec<FRegex>> = LazyLock::new(|| {
    ["tr", "tc", "p"].iter().map(|y| fre(&format!(r"(?s)<w:{y}[ >](?:(?!<w:{y}[ >]).)*(\{{#){y} ([^}}#]*(?:#\}})).*?</w:{y}>"))).collect()
});
static RE_VM_TC: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)<w:tc[ >](?:(?!<w:tc[ >]).)*?\{%\s*vm\s*%\}.*?</w:tc[ >]"));
static RE_VM: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(</w:tcPr[ >].*?<w:t(?:.*?)>)(.*?)(?:\{%\s*vm\s*%\})(.*?)(</w:t>)"));
static RE_HM_TC: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)<w:tc[ >](?:(?!<w:tc[ >]).)*?\{%\s*hm\s*%\}.*?</w:tc[ >]"));
static RE_HM: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)(</w:tcPr[ >].*?<w:t(?:.*?)>)(.*?)(?:\{%\s*hm\s*%\})(.*?)(</w:t>)"));
static RE_HM_ANGKA: LazyLock<FRegex> = LazyLock::new(|| fre(r#"(?s)(w:gridSpan w:val=")(\d+)(")"#));
static RE_HM_TANDA: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?s)\{%\s*hm\s*%\}"));
static RE_BERSIH: LazyLock<FRegex> = LazyLock::new(|| fre(r"(?<=\{[\{%])(.*?)(?=[\}%]\})"));

/// `DocxTemplate.patch_xml`.
pub fn patch_xml(src: &str) -> Result<String, Galat> {
    let mut x = ganti(&RE_KURUNG, src, |_| String::new())?;
    x = ganti(&RE_TAG, &x, |c| RE_STRIP.replace_all(g(c, 0), "").into_owned())?;

    let sel_khusus = |x: &str, re: &FRegex, buang: &FRegex, sisip: &dyn Fn(&str) -> String| -> Result<String, Galat> {
        ganti(re, x, |c| {
            let sel = format!("{}{}", g(c, 1), g(c, 3));
            let sel = RE_RUN_KOSONG.replace_all(&sel, "").into_owned();
            let sel = ganti1(buang, &sel, |_| String::new()).unwrap_or(sel);
            let baru = sisip(g(c, 2));
            RE_TCPR.replace_all(&sel, |cc: &Captures<'_, str>| format!("{}{baru}", g(cc, 1))).into_owned()
        })
    };
    x = sel_khusus(&x, &RE_COLSPAN, &RE_GRIDSPAN, &|v| format!("<w:gridSpan w:val=\"{{{{{v}}}}}\"/>"))?;
    x = sel_khusus(&x, &RE_CELLBG, &RE_SHD, &|v| format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{{{{{v}}}}}\"/>"))?;

    x = ganti(&RE_SPASI, &x, |c| format!("<w:t xml:space=\"preserve\">{}{}", g(c, 1), g(c, 2)))?;
    x = ganti(&RE_R, &x, |c| {
        format!("</w:t></w:r><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r><w:r><w:t xml:space=\"preserve\">", g(c, 1))
    })?;
    x = ganti(&RE_MIN_KIRI, &x, |_| "{%".into())?;
    x = ganti(&RE_MIN_KANAN, &x, |_| "%}".into())?;
    for re in RE_Y.iter() {
        x = ganti(re, &x, |c| format!("{} {}", g(c, 1), g(c, 2)))?;
    }
    for re in RE_Y_KOMEN.iter() {
        x = ganti(re, &x, |c| format!("{} {}", g(c, 1), g(c, 2)))?;
    }
    x = ganti(&RE_VM_TC, &x, |c| {
        ganti(&RE_VM, g(c, 0), |m| {
            format!(
                "<w:vMerge w:val=\"{{% if loop.first %}}restart{{% else %}}continue{{% endif %}}\"/>{}{{% if loop.first %}}{}{}{{% endif %}}{}",
                g(m, 1),
                g(m, 2),
                g(m, 3),
                g(m, 4)
            )
        })
        .unwrap_or_else(|_| g(c, 0).to_string())
    })?;
    x = ganti(&RE_HM_TC, &x, |c| {
        let sel = g(c, 0);
        let xml = if sel.contains("w:gridSpan") {
            let a = ganti(&RE_HM_ANGKA, sel, |m| format!("{}{{{{ {} * loop.length }}}}{}", g(m, 1), g(m, 2), g(m, 3))).unwrap_or_else(|_| sel.to_string());
            ganti(&RE_HM_TANDA, &a, |_| String::new()).unwrap_or(a)
        } else {
            ganti(&RE_HM, sel, |m| format!("<w:gridSpan w:val=\"{{{{ loop.length }}}}\"/>{}{}{}{}", g(m, 1), g(m, 2), g(m, 3), g(m, 4)))
                .unwrap_or_else(|_| sel.to_string())
        };
        format!("{{% if loop.first %}}{xml}{{% endif %}}")
    })?;
    x = ganti(&RE_BERSIH, &x, |c| {
        g(c, 0)
            .replace("&#8216;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace('\u{201c}', "\"")
            .replace('\u{201d}', "\"")
            .replace('\u{2018}', "'")
            .replace('\u{2019}', "'")
    })?;
    Ok(x)
}

static RE_P_BUKA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<w:p([ >])").unwrap());
static RE_P_BUKA_NL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n<w:p([ >])").unwrap());
static RE_PARA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<w:p(?: [^>]*)?>.*?</w:p>").unwrap());
static RE_PPR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<w:pPr>.*?</w:pPr>").unwrap());
static RE_RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<w:r(?: [^>]*)?>.*?</w:r>").unwrap());
static RE_RPR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<w:rPr>.*?</w:rPr>").unwrap());
static RE_WT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<w:t(?: [^>]*)?>.*?</w:t>").unwrap());

/// `resolve_listing`: karakter kendali dalam teks → elemen Word.
fn resolve_listing(xml: &str) -> String {
    RE_PARA
        .replace_all(xml, |mp: &regex::Captures| {
            let p = &mp[0];
            let ppr = RE_PPR.find(p).map(|m| m.as_str()).unwrap_or("");
            RE_RUN
                .replace_all(p, |mr: &regex::Captures| {
                    let r = &mr[0];
                    let rpr = RE_RPR.find(r).map(|m| m.as_str()).unwrap_or("");
                    RE_WT
                        .replace_all(r, |mt: &regex::Captures| {
                            mt[0]
                                .replace('\t', &format!("</w:t></w:r><w:r>{rpr}<w:tab/></w:r><w:r>{rpr}<w:t xml:space=\"preserve\">"))
                                .replace('\u{7}', &format!("</w:t></w:r></w:p><w:p>{ppr}<w:r>{rpr}<w:t xml:space=\"preserve\">"))
                                .replace('\n', "</w:t><w:br/><w:t xml:space=\"preserve\">")
                                .replace(
                                    '\u{c}',
                                    &format!(
                                        "</w:t></w:r></w:p><w:p><w:r><w:br w:type=\"page\"/></w:r></w:p><w:p>{ppr}<w:r>{rpr}<w:t xml:space=\"preserve\">"
                                    ),
                                )
                        })
                        .into_owned()
                })
                .into_owned()
        })
        .into_owned()
}

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn mesin() -> minijinja::Environment<'static> {
    let mut env = minijinja::Environment::new();
    env.set_formatter(|out, _state, v| {
        if v.is_undefined() {
            return Ok(());
        }
        let t = if v.is_none() { "None".to_string() } else { v.to_string() };
        out.write_str(&esc(&t)).map_err(|_| minijinja::Error::new(minijinja::ErrorKind::WriteFailure, "tulis"))
    });
    env
}

fn render_jinja(env: &minijinja::Environment, src: &str, ctx: &minijinja::Value) -> Result<String, Galat> {
    env.render_str(src, ctx).map_err(|e| format!("Template error: {e}"))
}

/// Sumber Jinja sebuah bagian XML persis seperti yang dirender (`patch_xml` + baris baru per
/// paragraf) — dipakai pemeriksaan templat (nomor baris galat = paragraf).
pub fn sumber_jinja(xml: &str) -> Result<String, Galat> {
    Ok(RE_P_BUKA.replace_all(&patch_xml(xml)?, "
<w:p$1").into_owned())
}

/// Mesin Jinja yang sama dengan `render` (untuk kompilasi/pemeriksaan).
pub fn mesin_jinja() -> minijinja::Environment<'static> {
    mesin()
}

/// `render_xml_part`.
fn render_bagian(env: &minijinja::Environment, xml: &str, ctx: &minijinja::Value) -> Result<String, Galat> {
    let src = RE_P_BUKA.replace_all(xml, "\n<w:p$1").into_owned();
    let dst = render_jinja(env, &src, ctx)?;
    let dst = RE_P_BUKA_NL.replace_all(&dst, "<w:p$1").into_owned();
    let dst = dst.replace("{_{", "{{").replace("}_}", "}}").replace("{_%", "{%").replace("%_}", "%}");
    Ok(resolve_listing(&dst))
}

fn baca_zip(isi: &[u8]) -> Result<Vec<(String, Vec<u8>)>, Galat> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(isi)).map_err(|e| format!("bukan berkas .docx: {e}"))?;
    let mut v = Vec::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        if f.is_dir() {
            continue;
        }
        let mut b = Vec::new();
        f.read_to_end(&mut b).map_err(|e| e.to_string())?;
        v.push((f.name().map(|c| c.to_string()).unwrap_or_default(), b));
    }
    Ok(v)
}

fn rels_target(rels: &str, jenis: &str) -> Vec<String> {
    let Ok(d) = roxmltree::Document::parse(rels) else { return Vec::new() };
    d.root_element()
        .children()
        .filter(|c| c.is_element() && c.attribute("Type").is_some_and(|t| t.ends_with(&format!("/relationships/{jenis}"))))
        .filter(|c| c.attribute("TargetMode") != Some("External"))
        .filter_map(|c| c.attribute("Target"))
        .map(|t| t.trim_start_matches('/').trim_start_matches("word/").to_string())
        .map(|t| format!("word/{t}"))
        .collect()
}

/// Render templat .docx dengan konteks JSON (objek), seperti `DocxTemplate(path).render(ctx)`.
pub fn render(isi: &[u8], konteks: &Json) -> Result<Vec<u8>, Galat> {
    let env = mesin();
    let ctx = minijinja::Value::from(minijinja::value::Serde(konteks));
    let mut berkas = baca_zip(isi)?;
    let teks = |b: &[u8]| String::from_utf8_lossy(b).trim_start_matches('\u{feff}').to_string();
    let ambil = |berkas: &[(String, Vec<u8>)], n: &str| berkas.iter().find(|(x, _)| x == n).map(|(_, b)| teks(b));

    // ── badan dokumen ──
    let dok = "word/document.xml";
    let xml = ambil(&berkas, dok).ok_or("word/document.xml tidak ada")?;
    let mulai = xml.find("<w:body").ok_or("dokumen tanpa <w:body>")?;
    let akhir = xml.rfind("</w:body>").map(|i| i + "</w:body>".len()).ok_or("dokumen tanpa </w:body>")?;
    let badan = render_bagian(&env, &patch_xml(&xml[mulai..akhir])?, &ctx)?;
    let xml_baru = format!("{}{badan}{}", &xml[..mulai], &xml[akhir..]);
    roxmltree::Document::parse(&xml_baru).map_err(|e| format!("XML hasil render rusak: {e}"))?;
    let mut ubah: Vec<(String, String)> = vec![(dok.into(), xml_baru)];

    // ── header, footer, catatan kaki ──
    let rels = ambil(&berkas, "word/_rels/document.xml.rels").unwrap_or_default();
    let mut bagian: Vec<String> = rels_target(&rels, "header");
    bagian.extend(rels_target(&rels, "footer"));
    bagian.extend(rels_target(&rels, "footnotes"));
    for b in bagian {
        if let Some(x) = ambil(&berkas, &b) {
            if x.contains('{') {
                let hasil = render_bagian(&env, &patch_xml(&x)?, &ctx)?;
                ubah.push((b, hasil));
            }
        }
    }

    // ── properti inti ──
    if let Some(core) = ambil(&berkas, "docProps/core.xml") {
        if core.contains('{') {
            static RE_PROP: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r"(?s)(<(dc:creator|dc:description|dc:identifier|dc:language|dc:subject|dc:title)(?: [^>]*)?>)(.*?)(</(?:dc:creator|dc:description|dc:identifier|dc:language|dc:subject|dc:title)>)").unwrap()
            });
            let mut galat = None;
            let baru = RE_PROP
                .replace_all(&core, |c: &regex::Captures| {
                    let asli = c[3].replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
                    match render_jinja(&env, &asli, &ctx) {
                        Ok(r) => format!("{}{}{}", &c[1], r, &c[4]),
                        Err(e) => {
                            galat = Some(e);
                            c[0].to_string()
                        }
                    }
                })
                .into_owned();
            if let Some(e) = galat {
                return Err(e);
            }
            ubah.push(("docProps/core.xml".into(), baru));
        }
    }

    for (n, x) in ubah {
        if let Some(e) = berkas.iter_mut().find(|(b, _)| *b == n) {
            e.1 = x.into_bytes();
        }
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (n, b) in &berkas {
            z.start_file(n.as_str(), opsi).map_err(|e| e.to_string())?;
            z.write_all(b).map_err(|e| e.to_string())?;
        }
        z.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn penanda_terpecah_digabung() {
        let x = "<w:p><w:r><w:t>{{ na</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>ma }}</w:t></w:r></w:p>";
        assert_eq!(patch_xml(x).unwrap(), "<w:p><w:r><w:t xml:space=\"preserve\">{{ nama }}</w:t></w:r></w:p>");
    }

    #[test]
    fn baris_loop_tr() {
        let x = "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>{%tr for b in batang %}</w:t></w:r></w:p></w:tc></w:tr>\
                 <w:tr><w:tc><w:p><w:r><w:t>{{ b.no }}</w:t></w:r></w:p></w:tc></w:tr>\
                 <w:tr><w:tc><w:p><w:r><w:t>{%tr endfor %}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>";
        let env = mesin();
        let ctx = minijinja::Value::from(minijinja::value::Serde(json!({"batang": [{"no": 1}, {"no": "A&B"}]})));
        let h = render_bagian(&env, &patch_xml(x).unwrap(), &ctx).unwrap();
        assert_eq!(h.matches("<w:tr>").count(), 2);
        assert!(h.contains(">1<") && h.contains(">A&amp;B<"));
    }

    #[test]
    fn listing_baris_baru() {
        let env = mesin();
        let ctx = minijinja::Value::from(minijinja::value::Serde(json!({"a": "x\ny", "n": null, "t": true})));
        let h = render_bagian(&env, "<w:p><w:r><w:t>{{ a }} {{ n }} {{ t }} {{ tak_ada }}</w:t></w:r></w:p>", &ctx).unwrap();
        assert_eq!(h, "<w:p><w:r><w:t>x</w:t><w:br/><w:t xml:space=\"preserve\">y None True </w:t></w:r></w:p>");
    }
}

// ══════════════════════════════════════════════════════════════════════════
// Pembantu konteks bergaya `services/template_renderer.py`
// ══════════════════════════════════════════════════════════════════════════

/// `float(v)` Python; `None` bila gagal (None, teks bukan angka).
pub fn float_py(v: Option<&Json>) -> Option<f64> {
    match v? {
        Json::Number(n) => n.as_f64(),
        Json::String(s) => {
            let t = s.trim().to_lowercase();
            match t.as_str() {
                "nan" | "+nan" | "-nan" => Some(f64::NAN),
                "inf" | "+inf" | "infinity" | "+infinity" => Some(f64::INFINITY),
                "-inf" | "-infinity" => Some(f64::NEG_INFINITY),
                _ => t.replace('_', "").parse().ok(),
            }
        }
        Json::Bool(b) => Some(*b as i64 as f64),
        _ => None,
    }
}

/// `bool(v)` Python dengan angka NUMERIC (dikirim sebagai teks) dihitung seperti `Decimal`.
pub fn benar_py(v: Option<&Json>) -> bool {
    match v {
        Some(Json::String(s)) if s.trim().parse::<f64>().is_ok() => s.trim().parse::<f64>().unwrap() != 0.0,
        _ => crate::py::benar(v),
    }
}

/// `a or b` Python.
pub fn atau<'a>(a: Option<&'a Json>, b: Option<&'a Json>) -> Option<&'a Json> {
    if benar_py(a) { a } else { b }
}

/// `_angka(v)`: bilangan bulat tanpa desimal, selain itu 2 desimal bertitik; gagal → "-".
pub fn angka_py(v: Option<&Json>) -> String {
    match float_py(v) {
        Some(f) if f.is_finite() => {
            if f == f.trunc() { format!("{}", f.round_ties_even() as i64) } else { format!("{f:.2}") }
        }
        _ => "-".into(),
    }
}

/// `_vol(v, dec)`: format Indonesia (titik ribuan, koma desimal); gagal → "-".
pub fn vol_py(v: Option<&Json>, dec: usize) -> String {
    match float_py(v) {
        Some(f) if f.is_finite() => crate::docx_tulis::angka(Some(&Json::from(f)), dec),
        Some(f) if f.is_nan() => "nan".into(),
        Some(f) => if f > 0.0 { "inf".into() } else { "-inf".into() },
        None => "-".into(),
    }
}

/// `d.get(k, bawaan)` Python: kunci ada (termasuk null) → nilainya, tidak ada → bawaan.
pub fn ambil_atau(d: &serde_json::Map<String, Json>, k: &str, bawaan: &str) -> Json {
    d.get(k).cloned().unwrap_or_else(|| Json::from(bawaan))
}

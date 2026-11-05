//! Konversi .docx ⇄ HTML untuk editor templat Word (TipTap) di tab Template Laporan.
//!
//! - [`ke_html`]: padanan `mammoth.convert_to_html` (mammoth 1.9, peta gaya bawaan): paragraf → `<p>`,
//!   gaya Heading 1-6 → `<h1>`-`<h6>`, penomoran → `<ul>/<ol>`, tebal/miring/coret/sub/sup →
//!   `<strong>/<em>/<s>/<sub>/<sup>`, tabel (colspan dari `gridSpan`, rowspan dari `vMerge`, baris
//!   `tblHeader` → `<thead>`), hyperlink (termasuk field `HYPERLINK`), bookmark, gambar (data URI),
//!   kotak centang. Paragraf kosong dibuang, elemen bertetangga yang sama digabung (aturan
//!   `collapse` mammoth). Tidak didukung (keluaran mammoth berbeda): catatan kaki/akhir, `w:sym`.
//! - [`dari_html`]: HTML editor → .docx. Badan dokumen diganti; bila templat lama diberikan, gaya,
//!   penomoran, header/footer (kop), dan pengaturan halamannya dipertahankan.

use regex::Regex;
use roxmltree::{Document, Node};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::sync::LazyLock;

type Galat = String;

const W_NS: [&str; 2] = ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"];
const R_NS: [&str; 2] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
];
const RELS_NS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_DOC: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const REL_BASE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

/// Prefiks mammoth per namespace (`docx/office_xml.py`).
fn prefiks(uri: &str) -> Option<&'static str> {
    Some(match uri {
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main" | "http://purl.oclc.org/ooxml/wordprocessingml/main" => "w",
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships" | "http://purl.oclc.org/ooxml/officeDocument/relationships" => "r",
        "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" | "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing" => "wp",
        "http://schemas.openxmlformats.org/drawingml/2006/main" | "http://purl.oclc.org/ooxml/drawingml/main" => "a",
        "http://schemas.openxmlformats.org/drawingml/2006/picture" | "http://purl.oclc.org/ooxml/drawingml/picture" => "pic",
        "http://schemas.openxmlformats.org/package/2006/content-types" => "content-types",
        "http://schemas.openxmlformats.org/package/2006/relationships" => "relationships",
        "http://schemas.openxmlformats.org/markup-compatibility/2006" => "mc",
        "urn:schemas-microsoft-com:vml" => "v",
        "urn:schemas-microsoft-com:office:word" => "office-word",
        "http://schemas.microsoft.com/office/word/2010/wordml" => "wordml",
        _ => return None,
    })
}

/// Nama elemen bergaya mammoth (`w:p`); namespace lain → `{uri}lokal` (tak pernah cocok).
fn nama(n: Node) -> String {
    let t = n.tag_name();
    match t.namespace().and_then(prefiks) {
        Some(p) => format!("{p}:{}", t.name()),
        None => format!("{{{}}}{}", t.namespace().unwrap_or(""), t.name()),
    }
}

/// Atribut `pfx:lokal` (mis. `w:val`) atau tanpa namespace (`descr`).
fn atr<'a>(n: Node<'a, '_>, q: &str) -> Option<&'a str> {
    match q.split_once(':') {
        None => n.attribute(q),
        Some((p, lokal)) => n.attributes().find(|a| a.name() == lokal && a.namespace().and_then(prefiks) == Some(p)).map(|a| a.value()),
    }
}

/// Anak elemen; `mc:AlternateContent` diganti isi `mc:Fallback` (seperti `_collapse_alternate_content`).
fn anak<'a, 'i>(n: Node<'a, 'i>) -> Vec<Node<'a, 'i>> {
    let mut v = Vec::new();
    for c in n.children().filter(|c| c.is_element()) {
        if nama(c) == "mc:AlternateContent" {
            if let Some(fb) = c.children().find(|x| x.is_element() && nama(*x) == "mc:Fallback") {
                v.extend(anak(fb));
            }
        } else {
            v.push(c);
        }
    }
    v
}

fn cari<'a, 'i>(n: Option<Node<'a, 'i>>, q: &str) -> Option<Node<'a, 'i>> {
    n.and_then(|n| anak(n).into_iter().find(|c| nama(*c) == q))
}

fn cari_semua<'a, 'i>(n: Node<'a, 'i>, q: &str) -> Vec<Node<'a, 'i>> {
    anak(n).into_iter().filter(|c| nama(*c) == q).collect()
}

fn teks_dalam(n: Node) -> String {
    n.descendants().filter(|d| d.is_text()).filter_map(|d| d.text()).collect()
}

// ══════════════════════════════════════════════════════════════════════════
// Paket .docx
// ══════════════════════════════════════════════════════════════════════════

struct Paket {
    berkas: Vec<(String, Vec<u8>)>,
}

impl Paket {
    fn buka(isi: &[u8]) -> Result<Paket, Galat> {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(isi)).map_err(|e| format!("bukan berkas .docx: {e}"))?;
        let mut berkas = Vec::new();
        for i in 0..z.len() {
            let mut f = z.by_index(i).map_err(|e| e.to_string())?;
            if f.is_dir() {
                continue;
            }
            let mut b = Vec::new();
            f.read_to_end(&mut b).map_err(|e| e.to_string())?;
            berkas.push((f.name().map(|c| c.to_string()).unwrap_or_default(), b));
        }
        Ok(Paket { berkas })
    }
    fn ambil(&self, nama: &str) -> Option<&[u8]> {
        self.berkas.iter().find(|(n, _)| n == nama).map(|(_, b)| b.as_slice())
    }
    fn teks(&self, nama: &str) -> Option<String> {
        self.ambil(nama).map(|b| String::from_utf8_lossy(b).trim_start_matches('\u{feff}').to_string())
    }
    fn taruh(&mut self, nama: &str, isi: Vec<u8>) {
        match self.berkas.iter_mut().find(|(n, _)| n == nama) {
            Some(e) => e.1 = isi,
            None => self.berkas.push((nama.to_string(), isi)),
        }
    }
    fn simpan(&self) -> Result<Vec<u8>, Galat> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            for (n, b) in &self.berkas {
                z.start_file(n.as_str(), opsi).map_err(|e| e.to_string())?;
                z.write_all(b).map_err(|e| e.to_string())?;
            }
            z.finish().map_err(|e| e.to_string())?;
        }
        Ok(buf.into_inner())
    }
}

/// `(Id, Type, Target)` dari berkas `.rels`.
fn baca_rels(xml: Option<&str>) -> Vec<(String, String, String)> {
    let Some(xml) = xml else { return Vec::new() };
    let Ok(d) = Document::parse(xml) else { return Vec::new() };
    d.root_element()
        .children()
        .filter(|c| c.is_element() && c.tag_name().name() == "Relationship")
        .map(|c| {
            (c.attribute("Id").unwrap_or("").to_string(), c.attribute("Type").unwrap_or("").to_string(), c.attribute("Target").unwrap_or("").to_string())
        })
        .collect()
}

fn gabung_jalur(dasar: &str, target: &str) -> String {
    if let Some(t) = target.strip_prefix('/') {
        return t.to_string();
    }
    let mut bagian: Vec<&str> = if dasar.is_empty() { Vec::new() } else { dasar.split('/').collect() };
    for p in target.split('/') {
        match p {
            ".." => {
                bagian.pop();
            }
            "." | "" => {}
            x => bagian.push(x),
        }
    }
    bagian.join("/")
}

fn rels_untuk(jalur: &str) -> String {
    match jalur.rsplit_once('/') {
        Some((d, f)) => format!("{d}/_rels/{f}.rels"),
        None => format!("_rels/{jalur}.rels"),
    }
}

fn folder(jalur: &str) -> &str {
    jalur.rsplit_once('/').map(|(d, _)| d).unwrap_or("")
}

/// Jalur bagian utama (`_find_document_filename`).
fn jalur_dokumen(p: &Paket) -> Result<String, Galat> {
    let rels = baca_rels(p.teks("_rels/.rels").as_deref());
    let j = rels
        .iter()
        .filter(|r| r.1 == REL_DOC)
        .map(|r| gabung_jalur("", &r.2))
        .find(|t| p.ambil(t).is_some())
        .unwrap_or_else(|| "word/document.xml".into());
    if p.ambil(&j).is_none() {
        return Err("Bagian dokumen utama tidak ditemukan".into());
    }
    Ok(j)
}

/// Jalur bagian terkait (styles/numbering) dari rels dokumen, cadangan `word/<nama>.xml`.
fn jalur_bagian(p: &Paket, dok: &str, jenis: &str) -> String {
    let rels = baca_rels(p.teks(&rels_untuk(dok)).as_deref());
    rels.iter()
        .filter(|r| r.1 == format!("{REL_BASE}{jenis}"))
        .map(|r| gabung_jalur(folder(dok), &r.2))
        .find(|t| p.ambil(t).is_some())
        .unwrap_or_else(|| format!("word/{jenis}.xml"))
}

// ══════════════════════════════════════════════════════════════════════════
// .docx → HTML (mammoth)
// ══════════════════════════════════════════════════════════════════════════

#[derive(Clone, Debug)]
enum El {
    Para { anak: Vec<El>, style_id: Option<String>, style_name: Option<String>, num: Option<(String, bool)> },
    Run { anak: Vec<El>, style_name: Option<String>, b: bool, i: bool, s: bool, valign: Option<String> },
    Teks(String),
    Tab,
    Br(&'static str),
    Link { anak: Vec<El>, href: Option<String>, anchor: Option<String>, frame: Option<String> },
    Bookmark(String),
    Gambar { alt: Option<String>, src: String },
    Centang(bool),
    Tabel { anak: Vec<El> },
    Baris { anak: Vec<El>, header: bool },
    Sel { anak: Vec<El>, colspan: usize, rowspan: usize, vmerge: bool },
}

#[derive(Default)]
struct Hasil {
    el: Vec<El>,
    extra: Vec<El>,
}

impl Hasil {
    fn satu(e: El) -> Hasil {
        Hasil { el: vec![e], extra: Vec::new() }
    }
}

struct Gaya {
    paragraf: HashMap<String, String>,
    karakter: HashMap<String, String>,
    penomoran: HashMap<String, Option<String>>,
}

struct Penomoran {
    abstrak: HashMap<String, (HashMap<String, bool>, Option<String>)>,
    num: HashMap<String, String>,
    per_gaya: HashMap<String, (String, bool)>,
}

impl Penomoran {
    fn level(&self, gaya: &Gaya, num_id: &str, lvl: &str, dalam: usize) -> Option<(String, bool)> {
        let abs = self.abstrak.get(self.num.get(num_id)?)?;
        match &abs.1 {
            None => abs.0.get(lvl).map(|o| (lvl.to_string(), *o)),
            Some(link) if dalam < 8 => {
                let nid = gaya.penomoran.get(link)?.as_ref()?;
                self.level(gaya, nid, lvl, dalam + 1)
            }
            Some(_) => None,
        }
    }
}

enum Field {
    Mulai(Option<bool>),
    Link(Option<String>, Option<String>),
    Centang(bool),
    Lain,
}

static RE_LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^\s*HYPERLINK "(.*)""#).unwrap());
static RE_ANCHOR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^\s*HYPERLINK\s+\\l\s+"(.*)""#).unwrap());
static RE_CENTANG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*FORMCHECKBOX\s*").unwrap());

struct Pembaca<'p> {
    paket: &'p Paket,
    gaya: Gaya,
    nomor: Penomoran,
    rels: HashMap<String, String>,
    jenis_isi: (HashMap<String, String>, HashMap<String, String>),
    field: Vec<Field>,
    instr: String,
    tertunda: Vec<roxmltree::NodeId>,
}

fn bool_el(n: Option<Node>) -> bool {
    match n {
        None => false,
        Some(n) => !matches!(atr(n, "w:val"), Some("false") | Some("0")),
    }
}

impl<'p> Pembaca<'p> {
    fn baru(paket: &'p Paket, dok: &str) -> Pembaca<'p> {
        let mut gaya = Gaya { paragraf: HashMap::new(), karakter: HashMap::new(), penomoran: HashMap::new() };
        if let Some(xml) = paket.teks(&jalur_bagian(paket, dok, "styles")) {
            if let Ok(d) = Document::parse(&xml) {
                for s in cari_semua(d.root_element(), "w:style") {
                    let id = atr(s, "w:styleId").unwrap_or("").to_string();
                    let nm = cari(Some(s), "w:name").and_then(|n| atr(n, "w:val")).map(String::from);
                    match atr(s, "w:type") {
                        Some("paragraph") => {
                            if let Some(nm) = nm {
                                gaya.paragraf.insert(id, nm);
                            } else {
                                gaya.paragraf.insert(id, String::new());
                            }
                        }
                        Some("character") => {
                            gaya.karakter.insert(id, nm.unwrap_or_default());
                        }
                        Some("numbering") => {
                            let nid = cari(cari(cari(Some(s), "w:pPr"), "w:numPr"), "w:numId").and_then(|n| atr(n, "w:val")).map(String::from);
                            gaya.penomoran.insert(id, nid);
                        }
                        _ => {}
                    }
                }
            }
        }
        let mut nomor = Penomoran { abstrak: HashMap::new(), num: HashMap::new(), per_gaya: HashMap::new() };
        if let Some(xml) = paket.teks(&jalur_bagian(paket, dok, "numbering")) {
            if let Ok(d) = Document::parse(&xml) {
                for a in cari_semua(d.root_element(), "w:abstractNum") {
                    let id = atr(a, "w:abstractNumId").unwrap_or("").to_string();
                    let mut lv = HashMap::new();
                    for l in cari_semua(a, "w:lvl") {
                        let ilvl = atr(l, "w:ilvl").unwrap_or("").to_string();
                        let urut = cari(Some(l), "w:numFmt").and_then(|f| atr(f, "w:val")) != Some("bullet");
                        if let Some(ps) = cari(Some(l), "w:pStyle").and_then(|f| atr(f, "w:val")) {
                            nomor.per_gaya.insert(ps.to_string(), (ilvl.clone(), urut));
                        }
                        lv.insert(ilvl, urut);
                    }
                    let link = cari(Some(a), "w:numStyleLink").and_then(|f| atr(f, "w:val")).map(String::from);
                    nomor.abstrak.insert(id, (lv, link));
                }
                for n in cari_semua(d.root_element(), "w:num") {
                    if let Some(a) = cari(Some(n), "w:abstractNumId").and_then(|f| atr(f, "w:val")) {
                        nomor.num.insert(atr(n, "w:numId").unwrap_or("").to_string(), a.to_string());
                    }
                }
            }
        }
        let rels = baca_rels(paket.teks(&rels_untuk(dok)).as_deref()).into_iter().map(|(i, _, t)| (i, t)).collect();
        let mut def = HashMap::new();
        let mut ovr = HashMap::new();
        if let Some(xml) = paket.teks("[Content_Types].xml") {
            if let Ok(d) = Document::parse(&xml) {
                for c in d.root_element().children().filter(|c| c.is_element()) {
                    let ct = c.attribute("ContentType").unwrap_or("").to_string();
                    match c.tag_name().name() {
                        "Default" => {
                            def.insert(c.attribute("Extension").unwrap_or("").to_string(), ct);
                        }
                        "Override" => {
                            ovr.insert(c.attribute("PartName").unwrap_or("").trim_start_matches('/').to_string(), ct);
                        }
                        _ => {}
                    }
                }
            }
        }
        Pembaca {
            paket,
            gaya,
            nomor,
            rels,
            jenis_isi: (def, ovr),
            field: Vec::new(),
            instr: String::new(),
            tertunda: Vec::new(),
        }
    }

    fn jenis_konten(&self, jalur: &str) -> Option<String> {
        if let Some(c) = self.jenis_isi.1.get(jalur) {
            return Some(c.clone());
        }
        let ext = jalur.rsplit('.').next().unwrap_or("");
        if let Some(c) = self.jenis_isi.0.get(ext) {
            return Some(c.clone());
        }
        let t = match ext.to_lowercase().as_str() {
            "png" => "png",
            "gif" => "gif",
            "jpeg" | "jpg" => "jpeg",
            "tif" | "tiff" => "tiff",
            "bmp" => "bmp",
            _ => return None,
        };
        Some(format!("image/{t}"))
    }

    fn semua(&mut self, nodes: &[Node]) -> Hasil {
        let mut h = Hasil::default();
        for n in nodes {
            let r = self.baca(*n);
            h.el.extend(r.el);
            h.extra.extend(r.extra);
        }
        h
    }

    fn baca(&mut self, n: Node) -> Hasil {
        let nm = nama(n);
        match nm.as_str() {
            "w:t" => Hasil::satu(El::Teks(teks_dalam(n))),
            "w:r" => self.run(n),
            "w:p" => self.paragraf(n),
            "w:fldChar" => self.fld_char(n),
            "w:instrText" => {
                self.instr.push_str(&teks_dalam(n));
                Hasil::default()
            }
            "w:tab" => Hasil::satu(El::Tab),
            "w:noBreakHyphen" => Hasil::satu(El::Teks("\u{2011}".into())),
            "w:softHyphen" => Hasil::satu(El::Teks("\u{ad}".into())),
            "w:tbl" => self.tabel(n),
            "w:tr" => {
                let header = cari(cari(Some(n), "w:trPr"), "w:tblHeader").is_some();
                let h = self.semua(&anak(n));
                Hasil { el: vec![El::Baris { anak: h.el, header }], extra: h.extra }
            }
            "w:tc" => {
                let pr = cari(Some(n), "w:tcPr");
                let colspan = cari(pr, "w:gridSpan").and_then(|g| atr(g, "w:val")).and_then(|v| v.trim().parse().ok()).unwrap_or(1);
                let vmerge = cari(pr, "w:vMerge").map(|v| matches!(atr(v, "w:val"), None | Some("continue") | Some(""))).unwrap_or(false);
                let h = self.semua(&anak(n));
                Hasil { el: vec![El::Sel { anak: h.el, colspan, rowspan: 1, vmerge }], extra: h.extra }
            }
            "w:ins" | "w:object" | "w:smartTag" | "w:drawing" | "v:group" | "v:rect" | "v:roundrect" | "v:shape" | "v:textbox"
            | "w:txbxContent" => self.semua(&anak(n)),
            "w:pict" => {
                let h = self.semua(&anak(n));
                let mut extra = h.extra;
                extra.extend(h.el);
                Hasil { el: Vec::new(), extra }
            }
            "w:hyperlink" => {
                let rid = atr(n, "r:id");
                let anchor = atr(n, "w:anchor").map(String::from);
                let frame = atr(n, "w:tgtFrame").filter(|s| !s.is_empty()).map(String::from);
                let h = self.semua(&anak(n));
                if let Some(rid) = rid {
                    let mut href = self.rels.get(rid).cloned().unwrap_or_default();
                    if let Some(a) = &anchor {
                        if let Some(i) = href.find('#') {
                            href.truncate(i);
                        }
                        href = format!("{href}#{a}");
                    }
                    Hasil { el: vec![El::Link { anak: h.el, href: Some(href), anchor: None, frame }], extra: h.extra }
                } else if anchor.is_some() {
                    Hasil { el: vec![El::Link { anak: h.el, href: None, anchor, frame }], extra: h.extra }
                } else {
                    h
                }
            }
            "w:bookmarkStart" => match atr(n, "w:name") {
                Some("_GoBack") => Hasil::default(),
                v => Hasil::satu(El::Bookmark(v.unwrap_or("None").to_string())),
            },
            "w:br" => match atr(n, "w:type") {
                None | Some("") | Some("textWrapping") => Hasil::satu(El::Br("line")),
                Some("page") => Hasil::satu(El::Br("page")),
                Some("column") => Hasil::satu(El::Br("column")),
                _ => Hasil::default(),
            },
            "wp:inline" | "wp:anchor" => {
                let doc_pr = cari(Some(n), "wp:docPr");
                let descr = doc_pr.and_then(|d| d.attribute("descr")).unwrap_or("");
                let alt = if !descr.trim().is_empty() { Some(descr.to_string()) } else { doc_pr.and_then(|d| d.attribute("title")).map(String::from) };
                let mut h = Hasil::default();
                for g in cari_semua(n, "a:graphic") {
                    for gd in cari_semua(g, "a:graphicData") {
                        for pic in cari_semua(gd, "pic:pic") {
                            for bf in cari_semua(pic, "pic:blipFill") {
                                for blip in cari_semua(bf, "a:blip") {
                                    if let Some(rid) = atr(blip, "r:embed") {
                                        h.el.extend(self.gambar(rid, alt.clone()));
                                    }
                                }
                            }
                        }
                    }
                }
                h
            }
            "v:imagedata" => match atr(n, "r:id") {
                Some(rid) => Hasil { el: self.gambar(rid, None), extra: Vec::new() },
                None => Hasil::default(),
            },
            "w:sdt" => {
                let pr = cari(Some(n), "w:sdtPr");
                if let Some(cb) = cari(pr, "wordml:checkbox") {
                    let c = cari(Some(cb), "wordml:checked").map(|c| !matches!(atr(c, "wordml:val"), Some("false") | Some("0"))).unwrap_or(false);
                    Hasil::satu(El::Centang(c))
                } else {
                    match cari(Some(n), "w:sdtContent") {
                        Some(c) => self.semua(&anak(c)),
                        None => Hasil::default(),
                    }
                }
            }
            _ => Hasil::default(),
        }
    }

    fn gambar(&self, rid: &str, alt: Option<String>) -> Vec<El> {
        let Some(target) = self.rels.get(rid) else { return Vec::new() };
        // uri_to_zip_entry_name("word", target)
        let jalur = match target.strip_prefix('/') {
            Some(t) => t.to_string(),
            None => format!("word/{target}"),
        };
        let Some(isi) = self.paket.ambil(&jalur) else { return Vec::new() };
        use base64::Engine;
        let ct = self.jenis_konten(&jalur).unwrap_or_else(|| "None".into());
        vec![El::Gambar { alt: alt.filter(|a| !a.is_empty()), src: format!("data:{ct};base64,{}", base64::engine::general_purpose::STANDARD.encode(isi)) }]
    }

    fn link_aktif(&self) -> Option<(Option<String>, Option<String>)> {
        self.field.iter().rev().find_map(|f| match f {
            Field::Link(h, a) => Some((h.clone(), a.clone())),
            _ => None,
        })
    }

    fn run(&mut self, n: Node) -> Hasil {
        let pr = cari(Some(n), "w:rPr");
        let valign = cari(pr, "w:vertAlign").and_then(|v| atr(v, "w:val")).map(String::from);
        let b = bool_el(cari(pr, "w:b"));
        let i = bool_el(cari(pr, "w:i"));
        let s = bool_el(cari(pr, "w:strike"));
        let style_name = cari(pr, "w:rStyle").and_then(|r| atr(r, "w:val")).and_then(|id| self.gaya.karakter.get(id).cloned());
        let h = self.semua(&anak(n));
        let mut isi = h.el;
        if let Some((href, anchor)) = self.link_aktif() {
            isi = vec![El::Link { anak: isi, href, anchor, frame: None }];
        }
        Hasil { el: vec![El::Run { anak: isi, style_name, b, i, s, valign }], extra: h.extra }
    }

    fn paragraf(&mut self, n: Node) -> Hasil {
        let pr = cari(Some(n), "w:pPr");
        if cari(cari(pr, "w:rPr"), "w:del").is_some() {
            // isi paragraf terhapus digabung ke paragraf berikutnya
            self.tertunda.extend(anak(n).into_iter().map(|c| c.id()));
            return Hasil::default();
        }
        let style_id = cari(pr, "w:pStyle").and_then(|s| atr(s, "w:val")).map(String::from);
        let style_name = style_id.as_ref().and_then(|id| self.gaya.paragraf.get(id).cloned()).filter(|s| !s.is_empty());
        let num_pr = cari(pr, "w:numPr");
        let num_id = cari(num_pr, "w:numId").and_then(|x| atr(x, "w:val"));
        let ilvl = cari(num_pr, "w:ilvl").and_then(|x| atr(x, "w:val"));
        let num = match (num_id, ilvl) {
            (Some(a), Some(b)) => self.nomor.level(&self.gaya, a, b, 0),
            _ => style_id.as_ref().and_then(|s| self.nomor.per_gaya.get(s).cloned()),
        };
        let mut nodes: Vec<Node> = Vec::new();
        if !self.tertunda.is_empty() {
            let doc = n.document();
            nodes.extend(self.tertunda.drain(..).filter_map(|id| doc.get_node(id)));
        }
        nodes.extend(anak(n));
        let h = self.semua(&nodes);
        let mut el = vec![El::Para { anak: h.el, style_id, style_name, num }];
        el.extend(h.extra);
        Hasil { el, extra: Vec::new() }
    }

    fn fld_char(&mut self, n: Node) -> Hasil {
        match atr(n, "w:fldCharType") {
            Some("begin") => {
                let centang = cari(cari(Some(n), "w:ffData"), "w:checkBox").map(|cb| match cari(Some(cb), "w:checked") {
                    Some(c) => bool_el(Some(c)),
                    None => bool_el(cari(Some(cb), "w:default")),
                });
                self.field.push(Field::Mulai(centang));
                self.instr.clear();
            }
            Some("end") => {
                let f = self.field.pop();
                let f = match f {
                    Some(Field::Mulai(c)) => self.urai_instr(c),
                    Some(f) => f,
                    None => Field::Lain,
                };
                if let Field::Centang(c) = f {
                    return Hasil::satu(El::Centang(c));
                }
            }
            Some("separate") => {
                let c = match self.field.pop() {
                    Some(Field::Mulai(c)) => c,
                    _ => None,
                };
                let f = self.urai_instr(c);
                self.field.push(f);
            }
            _ => {}
        }
        Hasil::default()
    }

    fn urai_instr(&self, centang: Option<bool>) -> Field {
        let t = self.instr.as_str();
        if let Some(c) = RE_LINK.captures(t) {
            return Field::Link(Some(c[1].to_string()), None);
        }
        if let Some(c) = RE_ANCHOR.captures(t) {
            return Field::Link(None, Some(c[1].to_string()));
        }
        if RE_CENTANG.is_match(t) {
            return Field::Centang(centang.unwrap_or(false));
        }
        Field::Lain
    }

    fn tabel(&mut self, n: Node) -> Hasil {
        let h = self.semua(&anak(n));
        let mut baris = h.el;
        let semua_baris = baris.iter().all(|b| matches!(b, El::Baris { .. }));
        let semua_sel = baris.iter().all(|b| match b {
            El::Baris { anak, .. } => anak.iter().all(|c| matches!(c, El::Sel { .. })),
            _ => true,
        });
        if semua_baris && semua_sel {
            // calculate_row_spans: (indeks baris, indeks sel) pemilik kolom
            let mut kolom: HashMap<usize, (usize, usize)> = HashMap::new();
            let mut tambah: Vec<((usize, usize), usize)> = Vec::new();
            for (ri, b) in baris.iter_mut().enumerate() {
                let El::Baris { anak, .. } = b else { continue };
                let mut idx = 0;
                for (ci, c) in anak.iter_mut().enumerate() {
                    let El::Sel { colspan, vmerge, .. } = c else { continue };
                    if *vmerge && kolom.contains_key(&idx) {
                        tambah.push((kolom[&idx], 1));
                    } else {
                        kolom.insert(idx, (ri, ci));
                        *vmerge = false;
                    }
                    idx += *colspan;
                }
            }
            for ((ri, ci), _) in tambah {
                if let El::Baris { anak, .. } = &mut baris[ri] {
                    if let El::Sel { rowspan, .. } = &mut anak[ci] {
                        *rowspan += 1;
                    }
                }
            }
            for b in baris.iter_mut() {
                if let El::Baris { anak, .. } = b {
                    anak.retain(|c| !matches!(c, El::Sel { vmerge: true, .. }));
                }
            }
        }
        Hasil { el: vec![El::Tabel { anak: baris }], extra: h.extra }
    }
}

// ── pohon HTML mammoth ───────────────────────────────────────────────────

#[derive(Clone, Debug)]
enum H {
    Teks(String),
    Paksa,
    El { nama: Vec<&'static str>, atr: BTreeMap<String, String>, lipat: bool, anak: Vec<H> },
}

fn el(nama: &'static str, atr: BTreeMap<String, String>, lipat: bool, anak: Vec<H>) -> H {
    H::El { nama: vec![nama], atr, lipat, anak }
}

/// Satu elemen jalur HTML (`html_paths.element`).
#[derive(Clone)]
struct Jalur {
    nama: Vec<&'static str>,
    lipat: bool,
}

fn bungkus(jalur: &[Jalur], mut isi: Vec<H>) -> Vec<H> {
    for j in jalur.iter().rev() {
        isi = vec![H::El { nama: j.nama.clone(), atr: BTreeMap::new(), lipat: j.lipat, anak: isi }];
    }
    isi
}

fn j(nama: &'static str, lipat: bool) -> Jalur {
    Jalur { nama: vec![nama], lipat }
}

fn jalur_daftar(level: usize, urut: bool) -> Vec<Jalur> {
    let mut v = Vec::new();
    for _ in 0..level {
        v.push(Jalur { nama: vec!["ul", "ol"], lipat: true });
        v.push(j("li", true));
    }
    v.push(j(if urut { "ol" } else { "ul" }, true));
    v.push(j("li", false));
    v
}

fn sama_nama(a: Option<&str>, b: &str) -> bool {
    a.is_some_and(|a| a.to_uppercase() == b.to_uppercase())
}

fn jalur_paragraf(style_id: Option<&str>, style_name: Option<&str>, num: Option<&(String, bool)>) -> Vec<Jalur> {
    const H: [&str; 6] = ["h1", "h2", "h3", "h4", "h5", "h6"];
    for k in 1..=6 {
        if style_id == Some(format!("Heading{k}").as_str()) {
            return vec![j(H[k - 1], false)];
        }
    }
    for k in 1..=6 {
        if sama_nama(style_name, &format!("Heading {k}")) {
            return vec![j(H[k - 1], false)];
        }
    }
    if let Some((lvl, urut)) = num {
        if let Ok(l) = lvl.parse::<usize>() {
            if l <= 4 {
                return jalur_daftar(l, *urut);
            }
        }
    }
    vec![j("p", false)]
}

fn ke_h(e: &El, kepala: bool) -> Vec<H> {
    match e {
        El::Para { anak, style_id, style_name, num } => {
            let isi = anak.iter().flat_map(|c| ke_h(c, kepala)).collect();
            bungkus(&jalur_paragraf(style_id.as_deref(), style_name.as_deref(), num.as_ref()), isi)
        }
        El::Run { anak, style_name, b, i, s, valign } => {
            let mut isi: Vec<H> = anak.iter().flat_map(|c| ke_h(c, kepala)).collect();
            let mut jalur: Vec<Jalur> = Vec::new();
            if *s {
                jalur.push(j("s", true));
            }
            match valign.as_deref() {
                Some("subscript") => jalur.push(j("sub", true)),
                Some("superscript") => jalur.push(j("sup", true)),
                _ => {}
            }
            if *i {
                jalur.push(j("em", true));
            }
            if *b {
                jalur.push(j("strong", true));
            }
            if sama_nama(style_name.as_deref(), "Strong") {
                jalur.push(j("strong", true));
            }
            for p in jalur {
                isi = bungkus(&[p], isi);
            }
            isi
        }
        El::Teks(t) => vec![H::Teks(t.clone())],
        El::Tab => vec![H::Teks("\t".into())],
        El::Br("line") => vec![el("br", BTreeMap::new(), false, Vec::new())],
        El::Br(_) => Vec::new(),
        El::Link { anak, href, anchor, frame } => {
            let mut a = BTreeMap::new();
            a.insert("href".into(), match anchor {
                Some(x) => format!("#{x}"),
                None => href.clone().unwrap_or_default(),
            });
            if let Some(f) = frame {
                a.insert("target".into(), f.clone());
            }
            vec![el("a", a, true, anak.iter().flat_map(|c| ke_h(c, kepala)).collect())]
        }
        El::Bookmark(n) => {
            let mut a = BTreeMap::new();
            a.insert("id".into(), n.clone());
            vec![el("a", a, true, vec![H::Paksa])]
        }
        El::Gambar { alt, src } => {
            let mut a = BTreeMap::new();
            if let Some(alt) = alt {
                a.insert("alt".into(), alt.clone());
            }
            a.insert("src".into(), src.clone());
            vec![el("img", a, false, Vec::new())]
        }
        El::Centang(c) => {
            let mut a = BTreeMap::new();
            a.insert("type".into(), "checkbox".into());
            if *c {
                a.insert("checked".into(), "checked".into());
            }
            vec![el("input", a, false, Vec::new())]
        }
        El::Tabel { anak } => {
            let body = anak.iter().position(|c| !matches!(c, El::Baris { header: true, .. })).unwrap_or(anak.len());
            let mut isi = vec![H::Paksa];
            if body == 0 {
                isi.extend(anak.iter().flat_map(|c| ke_h(c, false)));
            } else {
                isi.push(el("thead", BTreeMap::new(), false, anak[..body].iter().flat_map(|c| ke_h(c, true)).collect()));
                isi.push(el("tbody", BTreeMap::new(), false, anak[body..].iter().flat_map(|c| ke_h(c, false)).collect()));
            }
            vec![el("table", BTreeMap::new(), false, isi)]
        }
        El::Baris { anak, .. } => {
            let mut isi = vec![H::Paksa];
            isi.extend(anak.iter().flat_map(|c| ke_h(c, kepala)));
            vec![el("tr", BTreeMap::new(), false, isi)]
        }
        El::Sel { anak, colspan, rowspan, .. } => {
            let mut a = BTreeMap::new();
            if *colspan != 1 {
                a.insert("colspan".into(), colspan.to_string());
            }
            if *rowspan != 1 {
                a.insert("rowspan".into(), rowspan.to_string());
            }
            let mut isi = vec![H::Paksa];
            isi.extend(anak.iter().flat_map(|c| ke_h(c, kepala)));
            vec![el(if kepala { "th" } else { "td" }, a, false, isi)]
        }
    }
}

const VOID: [&str; 4] = ["br", "hr", "img", "input"];

fn kosongkan(nodes: Vec<H>) -> Vec<H> {
    nodes
        .into_iter()
        .filter_map(|n| match n {
            H::Teks(t) if t.is_empty() => None,
            H::El { nama, atr, lipat, anak } => {
                let anak = kosongkan(anak);
                if anak.is_empty() && !VOID.contains(&nama[0]) {
                    None
                } else {
                    Some(H::El { nama, atr, lipat, anak })
                }
            }
            n => Some(n),
        })
        .collect()
}

fn lipat(nodes: Vec<H>) -> Vec<H> {
    let mut hasil = Vec::new();
    for n in nodes {
        tambah_lipat(&mut hasil, n);
    }
    hasil
}

fn tambah_lipat(daftar: &mut Vec<H>, n: H) {
    let n = match n {
        H::El { nama, atr, lipat: l, anak } => H::El { nama, atr, lipat: l, anak: lipat(anak) },
        x => x,
    };
    if let (Some(H::El { nama: na, atr: aa, anak: anak_a, .. }), H::El { nama: nb, atr: ab, lipat: true, anak: anak_b }) = (daftar.last_mut(), &n) {
        if nb.contains(&na[0]) && aa == ab {
            for c in anak_b.clone() {
                tambah_lipat(anak_a, c);
            }
            return;
        }
    }
    daftar.push(n);
}

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn tulis_h(out: &mut String, nodes: &[H]) {
    for n in nodes {
        match n {
            H::Teks(t) => out.push_str(&esc(t)),
            H::Paksa => {}
            H::El { nama, atr, anak, .. } => {
                let a: String = atr.iter().map(|(k, v)| format!(" {k}=\"{}\"", esc(v))).collect();
                if anak.is_empty() && VOID.contains(&nama[0]) {
                    out.push_str(&format!("<{}{a} />", nama[0]));
                } else {
                    out.push_str(&format!("<{}{a}>", nama[0]));
                    tulis_h(out, anak);
                    out.push_str(&format!("</{}>", nama[0]));
                }
            }
        }
    }
}

/// .docx → HTML seperti `mammoth.convert_to_html(f).value`.
pub fn ke_html(isi: &[u8]) -> Result<String, Galat> {
    let paket = Paket::buka(isi)?;
    let dok = jalur_dokumen(&paket)?;
    let xml = paket.teks(&dok).ok_or("dokumen kosong")?;
    let d = Document::parse_with_options(&xml, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() }).map_err(|e| e.to_string())?;
    let body = cari(Some(d.root_element()), "w:body").ok_or("Could not find the body element: are you sure this is a docx file?")?;
    let mut p = Pembaca::baru(&paket, &dok);
    // `extra` di tingkat badan dibuang (`_BodyReader.read_all`)
    let el = p.semua(&anak(body)).el;
    let nodes: Vec<H> = el.iter().flat_map(|e| ke_h(e, false)).collect();
    let mut out = String::new();
    tulis_h(&mut out, &lipat(kosongkan(nodes)));
    Ok(out)
}

// ══════════════════════════════════════════════════════════════════════════
// HTML → .docx
// ══════════════════════════════════════════════════════════════════════════

use scraper::node::Node as HNode;
use scraper::Html;

type HRef<'a> = ego_tree::NodeRef<'a, HNode>;

#[derive(Clone, Default, PartialEq)]
struct Fmt {
    b: bool,
    i: bool,
    u: bool,
    s: bool,
    valign: Option<&'static str>,
    kode: bool,
    warna: Option<String>,
    latar: Option<String>,
    font: Option<String>,
    ukuran: Option<u32>,
    link: Option<String>,
}

enum Item {
    Teks(Fmt, String),
    Br(Fmt),
}

#[derive(Default)]
struct Para {
    gaya: Option<String>,
    jc: Option<&'static str>,
    ind: i64,
    num: Option<(u32, u32)>,
    garis: bool,
    pre: bool,
    item: Vec<Item>,
}

impl Para {
    fn akhir_spasi(&self) -> bool {
        match self.item.last() {
            None => true,
            Some(Item::Br(_)) => true,
            Some(Item::Teks(_, t)) => t.ends_with(' '),
        }
    }
    fn tambah_teks(&mut self, f: &Fmt, t: &str) {
        let mut t = t.to_string();
        if !self.pre {
            t = RE_SPASI.replace_all(&t, " ").into_owned();
            if self.akhir_spasi() {
                t = t.trim_start_matches(' ').to_string();
            }
        }
        if t.is_empty() {
            return;
        }
        if let Some(Item::Teks(f0, t0)) = self.item.last_mut() {
            if f0 == f {
                t0.push_str(&t);
                return;
            }
        }
        self.item.push(Item::Teks(f.clone(), t));
    }
}

static RE_SPASI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \n\r\x0c]+").unwrap());

fn xml_esc(t: &str) -> String {
    t.chars()
        .filter(|c| !matches!(*c as u32, 0..=8 | 11 | 12 | 14..=31 | 0xFFFE | 0xFFFF))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn rpr(f: &Fmt) -> String {
    let mut s = String::new();
    let font = if f.kode { Some("Courier New".to_string()) } else { f.font.clone() };
    if let Some(n) = font {
        let n = xml_esc(&n).replace('"', "&quot;");
        s.push_str(&format!("<w:rFonts w:ascii=\"{n}\" w:hAnsi=\"{n}\" w:cs=\"{n}\"/>"));
    }
    if f.b {
        s.push_str("<w:b/>");
    }
    if f.i {
        s.push_str("<w:i/>");
    }
    if f.s {
        s.push_str("<w:strike/>");
    }
    let warna = if f.link.is_some() && f.warna.is_none() { Some("0563C1".to_string()) } else { f.warna.clone() };
    if let Some(w) = warna {
        s.push_str(&format!("<w:color w:val=\"{w}\"/>"));
    }
    if let Some(u) = f.ukuran {
        s.push_str(&format!("<w:sz w:val=\"{u}\"/><w:szCs w:val=\"{u}\"/>"));
    }
    if f.u || f.link.is_some() {
        s.push_str("<w:u w:val=\"single\"/>");
    }
    if let Some(l) = &f.latar {
        s.push_str(&format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{l}\"/>"));
    }
    if let Some(v) = f.valign {
        s.push_str(&format!("<w:vertAlign w:val=\"{v}\"/>"));
    }
    if s.is_empty() { s } else { format!("<w:rPr>{s}</w:rPr>") }
}

fn run_teks(f: &Fmt, t: &str) -> String {
    let pr = rpr(f);
    let mut s = String::new();
    // tab → <w:tab/>; baris baru (blok pre) → <w:br/>
    let mut bagian = String::new();
    let mut isi = String::new();
    let lepas = |isi: &mut String, bagian: &mut String| {
        if !bagian.is_empty() {
            isi.push_str(&format!("<w:t xml:space=\"preserve\">{}</w:t>", xml_esc(bagian)));
            bagian.clear();
        }
    };
    for c in t.chars() {
        match c {
            '\t' => {
                lepas(&mut isi, &mut bagian);
                isi.push_str("<w:tab/>");
            }
            '\n' => {
                lepas(&mut isi, &mut bagian);
                isi.push_str("<w:br/>");
            }
            '\r' => {}
            c => bagian.push(c),
        }
    }
    lepas(&mut isi, &mut bagian);
    s.push_str(&format!("<w:r>{pr}{isi}</w:r>"));
    s
}

/// Warna CSS → heks RRGGBB.
fn warna_css(v: &str) -> Option<String> {
    let v = v.trim().to_lowercase();
    if let Some(h) = v.strip_prefix('#') {
        let h: String = match h.len() {
            3 => h.chars().flat_map(|c| [c, c]).collect(),
            6 => h.to_string(),
            8 => h[..6].to_string(),
            _ => return None,
        };
        return h.chars().all(|c| c.is_ascii_hexdigit()).then(|| h.to_uppercase());
    }
    if let Some(isi) = v.strip_prefix("rgba(").or_else(|| v.strip_prefix("rgb(")) {
        let a: Vec<u8> = isi.trim_end_matches(')').split(',').take(3).filter_map(|x| x.trim().parse::<f64>().ok()).map(|x| x.clamp(0.0, 255.0) as u8).collect();
        return (a.len() == 3).then(|| format!("{:02X}{:02X}{:02X}", a[0], a[1], a[2]));
    }
    Some(
        match v.as_str() {
            "black" => "000000",
            "white" => "FFFFFF",
            "red" => "FF0000",
            "green" => "008000",
            "blue" => "0000FF",
            "yellow" => "FFFF00",
            "orange" => "FFA500",
            "purple" => "800080",
            "gray" | "grey" => "808080",
            "silver" => "C0C0C0",
            "maroon" => "800000",
            "navy" => "000080",
            "teal" => "008080",
            "lime" => "00FF00",
            "aqua" | "cyan" => "00FFFF",
            "fuchsia" | "magenta" => "FF00FF",
            "olive" => "808000",
            _ => return None,
        }
        .to_string(),
    )
}

fn gaya_css(e: &scraper::node::Element) -> Vec<(String, String)> {
    e.attr("style")
        .unwrap_or("")
        .split(';')
        .filter_map(|d| d.split_once(':'))
        .map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string()))
        .collect()
}

/// Ukuran CSS → setengah poin.
fn ukuran_css(v: &str) -> Option<u32> {
    let v = v.trim().to_lowercase();
    let (n, k) = if let Some(n) = v.strip_suffix("pt") {
        (n, 2.0)
    } else if let Some(n) = v.strip_suffix("px") {
        (n, 1.5)
    } else {
        return None;
    };
    let f: f64 = n.trim().parse().ok()?;
    (f > 0.0 && f < 500.0).then(|| (f * k).round() as u32)
}

fn px_css(v: &str) -> Option<f64> {
    v.trim().to_lowercase().strip_suffix("px").and_then(|n| n.trim().parse().ok())
}

struct Penulis {
    rels: Vec<(String, String)>,
    gaya_judul: [String; 6],
    lebar_teks: i64,
    num_bulat: Option<u32>,
    num_baru: u32,
    abs_bulat: u32,
    abs_angka: u32,
    num_dibuat: Vec<(u32, u32, u32)>,
    li_tunda: Option<(u32, u32)>,
}

#[derive(Clone, Default)]
struct Konteks {
    ind: i64,
    daftar: Vec<(u32, bool)>,
}

const BLOK: [&str; 27] = [
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "div", "ul", "ol", "li", "table", "blockquote", "pre", "hr", "section", "article", "main",
    "header", "footer", "body", "html", "figure", "thead", "tbody", "tfoot", "nav",
];
const ABAI: [&str; 9] = ["head", "style", "script", "title", "meta", "link", "colgroup", "col", "img"];

impl Penulis {
    fn para_baru(&mut self, k: &Konteks) -> Para {
        let mut p = Para { ind: k.ind, ..Default::default() };
        if let Some(n) = self.li_tunda.take() {
            p.num = Some(n);
            p.ind = 0;
        }
        p
    }

    fn tulis_para(&self, out: &mut String, p: Para) {
        let mut item = p.item;
        if !p.pre {
            if let Some(Item::Teks(_, t)) = item.last_mut() {
                let pjg = t.trim_end_matches(' ').len();
                t.truncate(pjg);
            }
        }
        let mut pr = String::new();
        if let Some(g) = &p.gaya {
            pr.push_str(&format!("<w:pStyle w:val=\"{g}\"/>"));
        }
        if let Some((num, lvl)) = p.num {
            pr.push_str(&format!("<w:numPr><w:ilvl w:val=\"{lvl}\"/><w:numId w:val=\"{num}\"/></w:numPr>"));
        }
        if p.garis {
            pr.push_str("<w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"auto\"/></w:pBdr>");
        }
        if p.ind > 0 {
            pr.push_str(&format!("<w:ind w:left=\"{}\"/>", p.ind));
        }
        if let Some(jc) = p.jc {
            pr.push_str(&format!("<w:jc w:val=\"{jc}\"/>"));
        }
        out.push_str("<w:p>");
        if !pr.is_empty() {
            out.push_str(&format!("<w:pPr>{pr}</w:pPr>"));
        }
        let mut link_aktif: Option<String> = None;
        for it in item {
            let (f, xml) = match it {
                Item::Teks(f, t) if !t.is_empty() => {
                    let x = run_teks(&f, &t);
                    (f, x)
                }
                Item::Teks(..) => continue,
                Item::Br(f) => {
                    let x = format!("<w:r>{}<w:br/></w:r>", rpr(&f));
                    (f, x)
                }
            };
            if f.link != link_aktif {
                if link_aktif.is_some() {
                    out.push_str("</w:hyperlink>");
                }
                if let Some(l) = &f.link {
                    out.push_str(l);
                }
                link_aktif = f.link.clone();
            }
            out.push_str(&xml);
        }
        if link_aktif.is_some() {
            out.push_str("</w:hyperlink>");
        }
        out.push_str("</w:p>");
    }

    fn atur_blok(&self, p: &mut Para, e: &scraper::node::Element) {
        for (k, v) in gaya_css(e) {
            match k.as_str() {
                "text-align" => {
                    p.jc = match v.to_lowercase().as_str() {
                        "center" => Some("center"),
                        "right" => Some("right"),
                        "justify" => Some("both"),
                        _ => p.jc,
                    }
                }
                "margin-left" | "padding-left" => {
                    if let Some(px) = px_css(&v) {
                        if p.num.is_none() {
                            p.ind += (px * 15.0) as i64;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn fmt_dari(&mut self, e: &scraper::node::Element, induk: &Fmt) -> Fmt {
        let mut f = induk.clone();
        match e.name() {
            "strong" | "b" => f.b = true,
            "em" | "i" | "cite" | "var" => f.i = true,
            "u" | "ins" => f.u = true,
            "s" | "strike" | "del" => f.s = true,
            "sub" => f.valign = Some("subscript"),
            "sup" => f.valign = Some("superscript"),
            "code" | "kbd" | "samp" | "tt" => f.kode = true,
            "mark" => f.latar = Some("FFFF00".into()),
            "a" => {
                if let Some(href) = e.attr("href").filter(|h| !h.trim().is_empty()) {
                    let h = href.trim();
                    f.link = Some(if let Some(a) = h.strip_prefix('#') {
                        format!("<w:hyperlink w:anchor=\"{}\" w:history=\"1\">", xml_esc(a).replace('"', "&quot;"))
                    } else {
                        let id = format!("rIdHtml{}", self.rels.len() + 1);
                        self.rels.push((id.clone(), h.to_string()));
                        format!("<w:hyperlink r:id=\"{id}\" w:history=\"1\">")
                    });
                }
            }
            "font" => {
                if let Some(c) = e.attr("color").and_then(warna_css) {
                    f.warna = Some(c);
                }
                if let Some(n) = e.attr("face") {
                    f.font = Some(n.split(',').next().unwrap_or("").trim().trim_matches(|c| c == '"' || c == '\'').to_string());
                }
            }
            _ => {}
        }
        for (k, v) in gaya_css(e) {
            match k.as_str() {
                "color" => {
                    if let Some(c) = warna_css(&v) {
                        f.warna = Some(c);
                    }
                }
                "background-color" | "background" => {
                    if let Some(c) = warna_css(&v) {
                        f.latar = Some(c);
                    }
                }
                "font-family" => {
                    let n = v.split(',').next().unwrap_or("").trim().trim_matches(|c| c == '"' || c == '\'').to_string();
                    if !n.is_empty() {
                        f.font = Some(n);
                    }
                }
                "font-size" => {
                    if let Some(u) = ukuran_css(&v) {
                        f.ukuran = Some(u);
                    }
                }
                "font-weight" => f.b = matches!(v.as_str(), "bold" | "bolder" | "600" | "700" | "800" | "900"),
                "font-style" => f.i = v == "italic" || v == "oblique",
                "text-decoration" | "text-decoration-line" => {
                    if v.contains("underline") {
                        f.u = true;
                    }
                    if v.contains("line-through") {
                        f.s = true;
                    }
                }
                _ => {}
            }
        }
        f
    }

    /// Isi sebaris (teks + elemen sebaris) ke paragraf.
    fn sebaris(&mut self, n: HRef, p: &mut Para, f: &Fmt) {
        match n.value() {
            HNode::Text(t) => p.tambah_teks(f, t),
            HNode::Element(e) => {
                let nm = e.name();
                if ABAI.contains(&nm) {
                    return;
                }
                if nm == "br" {
                    p.item.push(Item::Br(f.clone()));
                    return;
                }
                let f2 = self.fmt_dari(e, f);
                for c in n.children() {
                    self.sebaris(c, p, &f2);
                }
            }
            _ => {}
        }
    }

    /// Anak-anak sebuah wadah blok: teks lepas dibungkus paragraf.
    fn blok_anak(&mut self, n: HRef, out: &mut String, k: &Konteks) {
        let mut lepas: Option<Para> = None;
        for c in n.children() {
            let blok = matches!(c.value(), HNode::Element(e) if BLOK.contains(&e.name()));
            if blok {
                if let Some(p) = lepas.take() {
                    self.tulis_para(out, p);
                }
                self.blok(c, out, k);
            } else {
                if let HNode::Text(t) = c.value() {
                    if lepas.is_none() && t.trim_matches(|ch: char| ch == ' ' || ch == '\n' || ch == '\r' || ch == '\x0c').is_empty() {
                        continue;
                    }
                }
                if let HNode::Element(e) = c.value() {
                    if ABAI.contains(&e.name()) {
                        continue;
                    }
                }
                let p = match lepas.as_mut() {
                    Some(p) => p,
                    None => {
                        lepas = Some(self.para_baru(k));
                        lepas.as_mut().unwrap()
                    }
                };
                self.sebaris(c, p, &Fmt::default());
            }
        }
        if let Some(p) = lepas.take() {
            if !p.item.is_empty() || p.num.is_some() {
                self.tulis_para(out, p);
            }
        }
    }

    fn blok(&mut self, n: HRef, out: &mut String, k: &Konteks) {
        let HNode::Element(e) = n.value() else { return };
        let nm = e.name();
        match nm {
            "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "pre" => {
                let mut p = self.para_baru(k);
                if let Some(d) = nm.strip_prefix('h').and_then(|x| x.parse::<usize>().ok()) {
                    p.gaya = Some(self.gaya_judul[d - 1].clone());
                }
                let mut f = Fmt::default();
                if nm == "pre" {
                    p.pre = true;
                    f.kode = true;
                }
                self.atur_blok(&mut p, e);
                // blok di dalam paragraf (HTML tak lazim): teks sebelum/ sesudahnya tetap ikut
                for c in n.children() {
                    self.sebaris(c, &mut p, &f);
                }
                if p.pre {
                    if let Some(Item::Teks(_, t)) = p.item.first_mut() {
                        if let Some(r) = t.strip_prefix('\n') {
                            *t = r.to_string();
                        }
                    }
                }
                self.tulis_para(out, p);
            }
            "hr" => {
                let p = Para { garis: true, ind: k.ind, ..Default::default() };
                self.tulis_para(out, p);
            }
            "ul" | "ol" => {
                let urut = nm == "ol";
                let num = self.num_untuk(urut, k, e.attr("start").and_then(|s| s.trim().parse().ok()).unwrap_or(1));
                let mut k2 = k.clone();
                k2.daftar.push((num, urut));
                for c in n.children() {
                    match c.value() {
                        HNode::Element(ce) if ce.name() == "li" => self.li(c, out, &k2),
                        HNode::Element(_) => self.blok(c, out, &k2),
                        HNode::Text(t) if !t.trim().is_empty() => {
                            let mut p = self.para_baru(&k2);
                            p.tambah_teks(&Fmt::default(), t);
                            self.tulis_para(out, p);
                        }
                        _ => {}
                    }
                }
            }
            "li" => {
                let mut k2 = k.clone();
                if k2.daftar.is_empty() {
                    let num = self.num_untuk(false, k, 1);
                    k2.daftar.push((num, false));
                }
                self.li(n, out, &k2);
            }
            "blockquote" => {
                let mut k2 = k.clone();
                k2.ind += 720;
                self.blok_anak(n, out, &k2);
            }
            "table" => self.tabel(n, out, k),
            _ => self.blok_anak(n, out, k),
        }
    }

    fn li(&mut self, n: HRef, out: &mut String, k: &Konteks) {
        let lvl = (k.daftar.len().saturating_sub(1)).min(8) as u32;
        let num = k.daftar.last().map(|d| d.0).unwrap_or(0);
        self.li_tunda = Some((num, lvl));
        let mut k2 = k.clone();
        k2.ind = 720 * (lvl as i64 + 1);
        self.blok_anak(n, out, &k2);
        if let Some(t) = self.li_tunda.take() {
            let p = Para { num: Some(t), ..Default::default() };
            self.tulis_para(out, p);
        }
    }

    fn num_untuk(&mut self, urut: bool, k: &Konteks, mulai: u32) -> u32 {
        if !urut {
            if let Some(n) = self.num_bulat {
                return n;
            }
            let n = self.num_baru;
            self.num_baru += 1;
            self.num_dibuat.push((n, self.abs_bulat, 0));
            self.num_bulat = Some(n);
            return n;
        }
        if let Some((n, true)) = k.daftar.last() {
            return *n;
        }
        let n = self.num_baru;
        self.num_baru += 1;
        self.num_dibuat.push((n, self.abs_angka, mulai.max(1)));
        n
    }

    fn tabel(&mut self, n: HRef, out: &mut String, k: &Konteks) {
        // baris: anak langsung table, atau di thead/tbody/tfoot
        let mut baris: Vec<(HRef, bool)> = Vec::new();
        let mut lebar_kol: Vec<Option<f64>> = Vec::new();
        for c in n.children() {
            if let HNode::Element(e) = c.value() {
                match e.name() {
                    "tr" => baris.push((c, false)),
                    "thead" | "tbody" | "tfoot" => {
                        for r in c.children() {
                            if matches!(r.value(), HNode::Element(re) if re.name() == "tr") {
                                baris.push((r, e.name() == "thead"));
                            }
                        }
                    }
                    "colgroup" => {
                        for col in c.children() {
                            if let HNode::Element(ce) = col.value() {
                                if ce.name() == "col" {
                                    let w = gaya_css(ce).into_iter().find(|(k, _)| k == "width" || k == "min-width").and_then(|(_, v)| px_css(&v));
                                    let span: usize = ce.attr("span").and_then(|s| s.parse().ok()).unwrap_or(1);
                                    for _ in 0..span {
                                        lebar_kol.push(w);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        // petakan sel ke kisi (colspan/rowspan)
        struct SelK<'a> {
            node: HRef<'a>,
            kol: usize,
            cs: usize,
            rs: usize,
            th: bool,
        }
        let mut sel_baris: Vec<Vec<SelK>> = Vec::new();
        let mut terisi: Vec<Vec<bool>> = Vec::new();
        let mut lanjut: Vec<Vec<(usize, usize)>> = Vec::new(); // per baris: (kolom, colspan) sambungan rowspan
        let mut ncol = 0;
        for (ri, (tr, _)) in baris.iter().enumerate() {
            while terisi.len() <= ri {
                terisi.push(Vec::new());
                lanjut.push(Vec::new());
            }
            let mut v = Vec::new();
            let mut col = 0;
            for c in tr.children() {
                let HNode::Element(ce) = c.value() else { continue };
                if ce.name() != "td" && ce.name() != "th" {
                    continue;
                }
                while terisi[ri].get(col).copied().unwrap_or(false) {
                    col += 1;
                }
                let cs: usize = ce.attr("colspan").and_then(|s| s.trim().parse().ok()).filter(|x: &usize| *x >= 1).unwrap_or(1).min(63);
                let rs: usize = ce.attr("rowspan").and_then(|s| s.trim().parse().ok()).filter(|x: &usize| *x >= 1).unwrap_or(1).min(baris.len() - ri);
                if let Some(cw) = ce.attr("colwidth") {
                    for (i, w) in cw.split(',').enumerate() {
                        if let Ok(px) = w.trim().parse::<f64>() {
                            while lebar_kol.len() <= col + i {
                                lebar_kol.push(None);
                            }
                            if lebar_kol[col + i].is_none() {
                                lebar_kol[col + i] = Some(px);
                            }
                        }
                    }
                }
                for r in ri..ri + rs {
                    while terisi.len() <= r {
                        terisi.push(Vec::new());
                        lanjut.push(Vec::new());
                    }
                    while terisi[r].len() < col + cs {
                        terisi[r].push(false);
                    }
                    for x in col..col + cs {
                        terisi[r][x] = true;
                    }
                    if r > ri {
                        lanjut[r].push((col, cs));
                    }
                }
                v.push(SelK { node: c, kol: col, cs, rs, th: ce.name() == "th" });
                col += cs;
                ncol = ncol.max(col);
            }
            sel_baris.push(v);
        }
        if ncol == 0 {
            return;
        }
        // lebar kolom: dari colgroup/colwidth bila lengkap, selain itu rata
        let lebar: Vec<i64> = if lebar_kol.len() >= ncol && lebar_kol[..ncol].iter().all(|w| w.is_some()) {
            let total: f64 = lebar_kol[..ncol].iter().map(|w| w.unwrap()).sum();
            lebar_kol[..ncol].iter().map(|w| ((w.unwrap() / total) * self.lebar_teks as f64) as i64).collect()
        } else {
            vec![self.lebar_teks / ncol as i64; ncol]
        };
        out.push_str(
            "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblBorders>\
             <w:top w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:left w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             <w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             <w:insideH w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>\
             </w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"108\" w:type=\"dxa\"/><w:right w:w=\"108\" w:type=\"dxa\"/></w:tblCellMar>\
             <w:tblLook w:val=\"04A0\"/></w:tblPr><w:tblGrid>",
        );
        for w in &lebar {
            out.push_str(&format!("<w:gridCol w:w=\"{w}\"/>"));
        }
        out.push_str("</w:tblGrid>");
        let lebar_sel = |kol: usize, cs: usize| lebar[kol.min(ncol)..(kol + cs).min(ncol)].iter().sum::<i64>();
        let mut kepala_berlaku = true;
        for (ri, sel) in sel_baris.iter().enumerate() {
            let semua_th = !sel.is_empty() && sel.iter().all(|s| s.th);
            let kepala = kepala_berlaku && (baris[ri].1 || semua_th);
            if !kepala {
                kepala_berlaku = false;
            }
            out.push_str("<w:tr>");
            if kepala {
                out.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            // gabungkan sel asli & sambungan rowspan, urut kolom
            let mut isi: Vec<(usize, Option<&SelK>, usize)> = sel.iter().map(|s| (s.kol, Some(s), s.cs)).collect();
            isi.extend(lanjut[ri].iter().map(|(c, cs)| (*c, None, *cs)));
            isi.sort_by_key(|x| x.0);
            for (kol, s, cs) in isi {
                let mut pr = format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", lebar_sel(kol, cs));
                if cs > 1 {
                    pr.push_str(&format!("<w:gridSpan w:val=\"{cs}\"/>"));
                }
                match s {
                    None => {
                        pr.push_str("<w:vMerge/>");
                        out.push_str(&format!("<w:tc><w:tcPr>{pr}</w:tcPr><w:p/></w:tc>"));
                    }
                    Some(s) => {
                        if s.rs > 1 {
                            pr.push_str("<w:vMerge w:val=\"restart\"/>");
                        }
                        if let HNode::Element(ce) = s.node.value() {
                            if let Some(bg) = gaya_css(ce).into_iter().find(|(k, _)| k == "background-color" || k == "background").and_then(|(_, v)| warna_css(&v)) {
                                pr.push_str(&format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{bg}\"/>"));
                            }
                        }
                        let mut isi_sel = String::new();
                        let simpan_tunda = self.li_tunda.take();
                        self.blok_anak(s.node, &mut isi_sel, &Konteks::default());
                        self.li_tunda = simpan_tunda;
                        if !isi_sel.ends_with("</w:p>") {
                            // sel wajib diakhiri paragraf
                            isi_sel.push_str("<w:p/>");
                        }
                        out.push_str(&format!("<w:tc><w:tcPr>{pr}</w:tcPr>{isi_sel}</w:tc>"));
                    }
                }
            }
            out.push_str("</w:tr>");
        }
        out.push_str("</w:tbl>");
        // dua tabel berurutan menyatu di Word: sisipkan paragraf kosong bila perlu (diurus pemanggil)
        let _ = k;
    }
}

const NUMBERING_NS: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"";

fn abstrak_num(id: u32, urut: bool) -> String {
    let mut s = format!("<w:abstractNum w:abstractNumId=\"{id}\"><w:multiLevelType w:val=\"hybridMultilevel\"/>");
    const BULAT: [&str; 3] = ["•", "◦", "▪"];
    const FMT: [&str; 3] = ["decimal", "lowerLetter", "lowerRoman"];
    for l in 0..9u32 {
        let ind = 720 * (l + 1);
        if urut {
            s.push_str(&format!(
                "<w:lvl w:ilvl=\"{l}\"><w:start w:val=\"1\"/><w:numFmt w:val=\"{}\"/><w:lvlText w:val=\"%{}.\"/><w:lvlJc w:val=\"left\"/>\
                 <w:pPr><w:ind w:left=\"{ind}\" w:hanging=\"360\"/></w:pPr></w:lvl>",
                FMT[(l % 3) as usize],
                l + 1
            ));
        } else {
            s.push_str(&format!(
                "<w:lvl w:ilvl=\"{l}\"><w:start w:val=\"1\"/><w:numFmt w:val=\"bullet\"/><w:lvlText w:val=\"{}\"/><w:lvlJc w:val=\"left\"/>\
                 <w:pPr><w:ind w:left=\"{ind}\" w:hanging=\"360\"/></w:pPr></w:lvl>",
                BULAT[(l % 3) as usize]
            ));
        }
    }
    s.push_str("</w:abstractNum>");
    s
}

/// Paket dasar bila templat lama tidak ada / tak terbaca: A4, margin 2 cm, Calibri 11.
fn paket_dasar() -> Paket {
    let ct = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
        <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
        <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
        <Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
        <Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\
        </Types>";
    let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
        <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\
        </Relationships>";
    let doc_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
        <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>\
        </Relationships>";
    let styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\
        <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:cs=\"Calibri\"/>\
        <w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/><w:lang w:val=\"id-ID\"/></w:rPr></w:rPrDefault>\
        <w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"259\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
        <w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>\
        </w:styles>";
    let doc = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
        <w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" \
        xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><w:body>\
        <w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/>\
        <w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\" w:header=\"709\" w:footer=\"709\" w:gutter=\"0\"/></w:sectPr>\
        </w:body></w:document>";
    Paket {
        berkas: vec![
            ("[Content_Types].xml".into(), ct.as_bytes().to_vec()),
            ("_rels/.rels".into(), rels.as_bytes().to_vec()),
            ("word/document.xml".into(), doc.as_bytes().to_vec()),
            ("word/_rels/document.xml.rels".into(), doc_rels.as_bytes().to_vec()),
            ("word/styles.xml".into(), styles.as_bytes().to_vec()),
        ],
    }
}

/// Templat lama layak dipakai sebagai dasar: dokumen utama berawalan `w:` dengan `<w:body>`.
fn dasar_layak(p: &Paket) -> bool {
    let Ok(dok) = jalur_dokumen(p) else { return false };
    let Some(xml) = p.teks(&dok) else { return false };
    let Ok(d) = Document::parse(&xml) else { return false };
    let root = d.root_element();
    root.tag_name().namespace() == Some(W_NS[0])
        && root.lookup_prefix(W_NS[0]) == Some("w")
        && cari(Some(root), "w:body").is_some()
        && xml.contains("<w:body")
}

/// Pastikan gaya Heading 1-6 ada; kembalikan styleId-nya (nama gaya bisa dilokalkan Word).
fn siapkan_gaya(xml: &str) -> (String, [String; 6]) {
    let mut ids: [Option<String>; 6] = Default::default();
    if let Ok(d) = Document::parse(xml) {
        for s in cari_semua(d.root_element(), "w:style") {
            if atr(s, "w:type") != Some("paragraph") {
                continue;
            }
            let nm = cari(Some(s), "w:name").and_then(|n| atr(n, "w:val")).unwrap_or("").to_lowercase();
            for k in 1..=6 {
                if nm == format!("heading {k}") && ids[k - 1].is_none() {
                    ids[k - 1] = atr(s, "w:styleId").map(String::from);
                }
            }
        }
    }
    let mut tambah = String::new();
    const UKURAN: [u32; 6] = [32, 28, 26, 24, 22, 22];
    let hasil: [String; 6] = std::array::from_fn(|i| match &ids[i] {
        Some(id) => id.clone(),
        None => {
            let k = i + 1;
            tambah.push_str(&format!(
                "<w:style w:type=\"paragraph\" w:styleId=\"Heading{k}\"><w:name w:val=\"heading {k}\"/><w:basedOn w:val=\"Normal\"/>\
                 <w:next w:val=\"Normal\"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before=\"240\" w:after=\"60\"/>\
                 <w:outlineLvl w:val=\"{i}\"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val=\"{u}\"/><w:szCs w:val=\"{u}\"/></w:rPr></w:style>",
                u = UKURAN[i]
            ));
            format!("Heading{k}")
        }
    });
    let xml_baru = if tambah.is_empty() {
        xml.to_string()
    } else if let Some(i) = xml.rfind("</w:styles>") {
        format!("{}{tambah}{}", &xml[..i], &xml[i..])
    } else {
        xml.to_string()
    };
    (xml_baru, hasil)
}

fn tambah_override(ct: &str, part: &str, jenis: &str) -> String {
    if ct.contains(&format!("PartName=\"{part}\"")) {
        return ct.to_string();
    }
    match ct.rfind("</Types>") {
        Some(i) => format!("{}<Override PartName=\"{part}\" ContentType=\"{jenis}\"/>{}", &ct[..i], &ct[i..]),
        None => ct.to_string(),
    }
}

fn tambah_rel(rels: &str, id: &str, jenis: &str, target: &str, eksternal: bool) -> String {
    let t = xml_esc(target).replace('"', "&quot;");
    let mode = if eksternal { " TargetMode=\"External\"" } else { "" };
    let baris = format!("<Relationship Id=\"{id}\" Type=\"{REL_BASE}{jenis}\" Target=\"{t}\"{mode}/>");
    match rels.rfind("</Relationships>") {
        Some(i) => format!("{}{baris}{}", &rels[..i], &rels[i..]),
        None => format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"{RELS_NS}\">{baris}</Relationships>"
        ),
    }
}

/// HTML editor → .docx. `dasar` = templat lama (gaya, penomoran, header/footer & `sectPr` dipakai ulang).
pub fn dari_html(html: &str, dasar: Option<&[u8]>) -> Result<Vec<u8>, Galat> {
    let mut paket = dasar.and_then(|b| Paket::buka(b).ok()).filter(dasar_layak).unwrap_or_else(paket_dasar);
    let dok = jalur_dokumen(&paket)?;
    let dok_xml = paket.teks(&dok).ok_or("dokumen kosong")?;
    let rels_jalur = rels_untuk(&dok);
    let mut rels_xml = paket.teks(&rels_jalur).unwrap_or_default();

    // ── gaya ──
    let gaya_jalur = jalur_bagian(&paket, &dok, "styles");
    let gaya_ada = paket.ambil(&gaya_jalur).is_some();
    let gaya_xml = paket.teks(&gaya_jalur).unwrap_or_else(|| {
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
         <w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\
         <w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style></w:styles>"
            .to_string()
    });
    let (gaya_baru, gaya_judul) = siapkan_gaya(&gaya_xml);

    // ── penomoran: id baru di atas yang sudah ada ──
    let num_jalur = jalur_bagian(&paket, &dok, "numbering");
    let num_xml = paket.teks(&num_jalur);
    let (mut max_abs, mut max_num) = (0u32, 0u32);
    if let Some(x) = &num_xml {
        if let Ok(d) = Document::parse(x) {
            for a in cari_semua(d.root_element(), "w:abstractNum") {
                max_abs = max_abs.max(atr(a, "w:abstractNumId").and_then(|v| v.parse().ok()).unwrap_or(0));
            }
            for a in cari_semua(d.root_element(), "w:num") {
                max_num = max_num.max(atr(a, "w:numId").and_then(|v| v.parse().ok()).unwrap_or(0));
            }
        }
    }

    // ── lebar area teks dari sectPr badan ──
    let d = Document::parse(&dok_xml).map_err(|e| e.to_string())?;
    let body = cari(Some(d.root_element()), "w:body").ok_or("dokumen tanpa <w:body>")?;
    let sect = anak(body).into_iter().filter(|c| nama(*c) == "w:sectPr").last();
    let lebar_teks = sect
        .and_then(|s| {
            let w: i64 = cari(Some(s), "w:pgSz").and_then(|p| atr(p, "w:w")).and_then(|v| v.parse().ok())?;
            let m = cari(Some(s), "w:pgMar");
            let l: i64 = m.and_then(|m| atr(m, "w:left")).and_then(|v| v.parse().ok()).unwrap_or(1440);
            let r: i64 = m.and_then(|m| atr(m, "w:right")).and_then(|v| v.parse().ok()).unwrap_or(1440);
            Some(w - l - r)
        })
        .filter(|w| *w > 1000)
        .unwrap_or(9638);

    // ── tulis badan ──
    let mut pw = Penulis {
        rels: Vec::new(),
        gaya_judul,
        lebar_teks,
        num_bulat: None,
        num_baru: max_num + 1,
        abs_bulat: max_abs + 1,
        abs_angka: max_abs + 2,
        num_dibuat: Vec::new(),
        li_tunda: None,
    };
    let frag = Html::parse_fragment(html);
    let mut badan = String::new();
    pw.blok_anak(frag.tree.root(), &mut badan, &Konteks::default());
    // dua tabel bersebelahan akan menyatu: beri paragraf pemisah; badan wajib diakhiri paragraf
    let badan = badan.replace("</w:tbl><w:tbl>", "</w:tbl><w:p/><w:tbl>");
    let badan = if badan.ends_with("</w:tbl>") || badan.is_empty() { format!("{badan}<w:p/>") } else { badan };

    // ── susun document.xml: isi badan diganti, sectPr terakhir dipertahankan ──
    let r_body = body.range();
    let isi_mulai = dok_xml[r_body.start..].find('>').map(|i| r_body.start + i + 1).ok_or("body rusak")?;
    let tag_tutup = dok_xml[..r_body.end].rfind("</").unwrap_or(r_body.end);
    let sect_xml = sect.map(|s| dok_xml[s.range()].to_string()).unwrap_or_default();
    let mut awal = dok_xml[..isi_mulai].to_string();
    if !awal.contains("xmlns:r=") {
        if let Some(i) = awal.find("<w:document") {
            let sisip = i + "<w:document".len();
            awal.insert_str(sisip, &format!(" xmlns:r=\"{}\"", R_NS[0]));
        }
    }
    let dok_baru = format!("{awal}{badan}{sect_xml}{}", &dok_xml[tag_tutup..]);
    paket.taruh(&dok, dok_baru.into_bytes());

    // ── gaya ──
    paket.taruh(&gaya_jalur, gaya_baru.into_bytes());
    let mut ct = paket.teks("[Content_Types].xml").unwrap_or_default();
    if !gaya_ada {
        let target = gaya_jalur.strip_prefix(&format!("{}/", folder(&dok))).unwrap_or(&gaya_jalur).to_string();
        rels_xml = tambah_rel(&rels_xml, "rIdHtmlStyles", "styles", &target, false);
        ct = tambah_override(&ct, &format!("/{gaya_jalur}"), "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml");
    }

    // ── penomoran ──
    if !pw.num_dibuat.is_empty() {
        let mut abs = String::new();
        if pw.num_dibuat.iter().any(|n| n.1 == pw.abs_bulat) {
            abs.push_str(&abstrak_num(pw.abs_bulat, false));
        }
        if pw.num_dibuat.iter().any(|n| n.1 == pw.abs_angka) {
            abs.push_str(&abstrak_num(pw.abs_angka, true));
        }
        let mut nums = String::new();
        for (n, a, mulai) in &pw.num_dibuat {
            nums.push_str(&format!("<w:num w:numId=\"{n}\"><w:abstractNumId w:val=\"{a}\"/>"));
            if *mulai > 0 {
                nums.push_str(&format!("<w:lvlOverride w:ilvl=\"0\"><w:startOverride w:val=\"{mulai}\"/></w:lvlOverride>"));
            }
            nums.push_str("</w:num>");
        }
        let num_baru = match &num_xml {
            Some(x) => {
                // abstractNum wajib sebelum w:num pertama
                let pos_num = x.find("<w:num ").or_else(|| x.find("<w:num>")).or_else(|| x.find("<w:numIdMacAtCleanup")).or_else(|| x.rfind("</w:numbering>"));
                let Some(p1) = pos_num else { return Err("numbering.xml rusak".into()) };
                let mut s = format!("{}{abs}{}", &x[..p1], &x[p1..]);
                let p2 = s.find("<w:numIdMacAtCleanup").or_else(|| s.rfind("</w:numbering>")).ok_or("numbering.xml rusak")?;
                s.insert_str(p2, &nums);
                s
            }
            None => format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:numbering {NUMBERING_NS}>{abs}{nums}</w:numbering>"
            ),
        };
        if num_xml.is_none() {
            let target = num_jalur.strip_prefix(&format!("{}/", folder(&dok))).unwrap_or(&num_jalur).to_string();
            rels_xml = tambah_rel(&rels_xml, "rIdHtmlNumbering", "numbering", &target, false);
            ct = tambah_override(&ct, &format!("/{num_jalur}"), "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml");
        }
        paket.taruh(&num_jalur, num_baru.into_bytes());
    }

    // ── hyperlink ──
    for (id, href) in &pw.rels {
        rels_xml = tambah_rel(&rels_xml, id, "hyperlink", href, true);
    }
    if !rels_xml.is_empty() {
        paket.taruh(&rels_jalur, rels_xml.into_bytes());
    }
    paket.taruh("[Content_Types].xml", ct.into_bytes());
    paket.simpan()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dok(badan: &str) -> Vec<u8> {
        let mut p = paket_dasar();
        let x = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:document xmlns:w=\"{}\" xmlns:r=\"{}\"><w:body>{badan}</w:body></w:document>",
            W_NS[0], R_NS[0]
        );
        p.taruh("word/document.xml", x.into_bytes());
        p.simpan().unwrap()
    }

    /// Paritas terhadap mammoth: bahan dari `tests/gen_docx_html_fixtures.py` (dilewati bila belum dibuat).
    #[test]
    fn paritas_mammoth() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/paritas_docx_html");
        let Ok(rd) = std::fs::read_dir(&dir) else { return };
        let mut gagal = Vec::new();
        let mut n = 0;
        let mut nama: Vec<_> = rd.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "docx")).collect();
        nama.sort();
        for p in nama {
            n += 1;
            let harap = std::fs::read_to_string(p.with_extension("html")).unwrap();
            let label = std::fs::read_to_string(p.with_extension("nama")).unwrap_or_default();
            let dapat = ke_html(&std::fs::read(&p).unwrap()).unwrap_or_else(|e| format!("GALAT {e}"));
            if dapat != harap {
                let i = dapat.chars().zip(harap.chars()).take_while(|(a, b)| a == b).count();
                let potong = |s: &str| s.chars().skip(i.saturating_sub(60)).take(160).collect::<String>();
                gagal.push(format!("{label}\n  rust : …{}\n  mammoth: …{}", potong(&dapat), potong(&harap)));
            }
        }
        for g in &gagal {
            eprintln!("BEDA {g}");
        }
        eprintln!("paritas mammoth: {}/{n} sama", n - gagal.len());
        assert!(gagal.is_empty());
    }

    #[test]
    fn paragraf_dan_format() {
        let h = ke_html(&dok(
            "<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>A</w:t></w:r><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>B</w:t></w:r><w:r><w:tab/><w:t xml:space=\"preserve\"> &amp;\"</w:t></w:r></w:p><w:p/>",
        ))
        .unwrap();
        assert_eq!(h, "<p><strong>A<em>B</em></strong>\t &amp;&quot;</p>");
    }

    #[test]
    fn tabel_rowspan_colspan() {
        let sel = |isi: &str, pr: &str| format!("<w:tc><w:tcPr>{pr}</w:tcPr><w:p><w:r><w:t>{isi}</w:t></w:r></w:p></w:tc>");
        let x = format!(
            "<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{}{}</w:tr></w:tbl>",
            sel("a", "<w:vMerge w:val=\"restart\"/>"),
            sel("b", "<w:gridSpan w:val=\"2\"/>"),
            "<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>",
            sel("c", ""),
            "<w:tc><w:p/></w:tc>"
        );
        let h = ke_html(&dok(&x)).unwrap();
        assert_eq!(h, "<table><tr><td rowspan=\"2\"><p>a</p></td><td colspan=\"2\"><p>b</p></td></tr><tr><td><p>c</p></td><td></td></tr></table>");
    }

    #[test]
    fn bolak_balik_html() {
        let html = "<h2 style=\"text-align:center\">JUDUL</h2><p>Nama\t: {{ nama }}</p><ul><li><p>satu</p></li><li><p>dua</p><ul><li><p>dua.a</p></li></ul></li></ul>\
                    <ol><li>x</li></ol><table><tbody><tr><td rowspan=\"2\"><p>A</p></td><td colspan=\"2\"><p>B</p></td></tr><tr><td><p>C</p></td><td><p>D</p></td></tr></tbody></table>\
                    <p><strong>tebal <em>miring</em></strong> <a href=\"https://x.id/?a=1&amp;b=2\">tautan</a></p>";
        let docx = dari_html(html, None).unwrap();
        let h = ke_html(&docx).unwrap();
        assert_eq!(
            h,
            "<h2>JUDUL</h2><p>Nama\t: {{ nama }}</p><ul><li>satu</li><li>dua<ul><li>dua.a</li></ul></li></ul><ol><li>x</li></ol>\
             <table><tr><td rowspan=\"2\"><p>A</p></td><td colspan=\"2\"><p>B</p></td></tr><tr><td><p>C</p></td><td><p>D</p></td></tr></table>\
             <p><strong>tebal <em>miring</em></strong> <a href=\"https://x.id/?a=1&amp;b=2\">tautan</a></p>"
        );
        // stabil: HTML hasil baca → docx → HTML sama
        assert_eq!(ke_html(&dari_html(&h, Some(&docx)).unwrap()).unwrap(), h);
    }
}

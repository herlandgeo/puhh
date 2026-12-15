//! Pratinjau & cetak HTML — padanan `routes/preview.py` (`/api/preview?target=`),
//! `services/cetak_html_service.buat_halaman`, `zoom_pratinjau.tambah_zoom`, dan rute pratinjau
//! BAP (`/api/laporan/bap/{id}/preview`, `/api/industri/bap-olahan/{id}/preview`).
//!
//! Berkas sumber diambil dari endpoint unduhan lewat server ini sendiri (pintu depan Rust: endpoint
//! yang belum diporting ikut diteruskan ke Flask), lalu dirender `pratinjau_docx`/`pratinjau_xlsx`.
//! `format=pdf` (LibreOffice) dan tampilan sederhana bila renderer gagal: `pratinjau_cadangan.rs`
//! (mis. berkas .xls/.doc lama).

use crate::auth::AppState;
use crate::guard::AuthUser;
use crate::pratinjau_docx::{docx_ke_html, esc};
use crate::pratinjau_xlsx::xlsx_ke_html;
use axum::{
    extract::{Path, Query, Request, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use base64::Engine;
use regex::Regex;
use serde_json::json;
use std::collections::HashMap;
use std::sync::OnceLock;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/preview", get(pratinjau))
        .route("/api/laporan/bap/{id}/preview", get(pratinjau_bap))
        .route("/api/industri/bap-olahan/{id}/preview", get(pratinjau_bap_olahan))
        .route("/api/font/{nama}", get(font))
}

/// Font DIN untuk layar (`@font-face` di index.css). Tanpa login: peramban memuat font tanpa header
/// Bearer. Berlisensi, jadi hanya berkas di daftar dan hanya bila ada di `backend/fonts` (desktop);
/// HF tidak membawanya → 404 dan peramban memakai font cadangan.
async fn font(Path(nama): Path<String>) -> Response {
    if !matches!(nama.as_str(), "FF_DIN_Light.otf" | "FF_DIN_Regular.otf" | "FF_DIN_Bold.otf") {
        return StatusCode::NOT_FOUND.into_response();
    }
    match std::fs::read(crate::lokasi::dir_fonts().join(&nama)) {
        Ok(b) => ([(header::CONTENT_TYPE, "font/otf"), (header::CACHE_CONTROL, "private, max-age=604800")], b).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

const TEMPLAT: &str = include_str!("pratinjau_halaman.html");

/// `_css_font()`: @font-face DIN tersemat (berkas di `backend/fonts`); berkas hilang dilewati.
fn css_font() -> &'static str {
    static CACHE: OnceLock<String> = OnceLock::new();
    CACHE.get_or_init(|| {
        let dir = crate::lokasi::dir_fonts();
        let berkas = [
            ("DIN Light", "FF_DIN_Light.otf", 400),
            ("DIN Light", "FF_DIN_Bold.otf", 700),
            ("DIN", "FF_DIN_Regular.otf", 400),
            ("DIN", "FF_DIN_Bold.otf", 700),
        ];
        berkas
            .iter()
            .filter_map(|(nama, f, bobot)| {
                let b = std::fs::read(dir.join(f)).ok()?;
                Some(format!(
                    "  @font-face {{ font-family: '{nama}'; font-weight: {bobot}; font-style: normal; src: url(data:font/otf;base64,{}) format('opentype'); }}",
                    base64::engine::general_purpose::STANDARD.encode(b)
                ))
            })
            .collect::<Vec<_>>()
            .join("\n")
    })
}

/// `_aturan_page(html)`: tiap lembar diberi @page bernama sesuai ukuran kertasnya.
fn aturan_page(html: &str) -> (String, String) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r#"(<section class=")kertas( tetap)?" style="width:([\d.]+)mm;(?:height:[\d.]+mm;)?min-height:([\d.]+)mm"#).unwrap()
    });
    let mut ukuran: Vec<((String, String), String)> = Vec::new();
    let isi = re
        .replace_all(html, |m: &regex::Captures| {
            let tetap = m.get(2).map(|x| x.as_str()).unwrap_or("");
            let (w, h) = (m[3].to_string(), m[4].to_string());
            let nama = match ukuran.iter().find(|(k, _)| k.0 == w && k.1 == h) {
                Some((_, n)) => n.clone(),
                None => {
                    let n = format!("hal{}", ukuran.len() + 1);
                    ukuran.push(((w.clone(), h.clone()), n.clone()));
                    n
                }
            };
            let tinggi_tetap = if tetap.is_empty() { String::new() } else { format!("height:{h}mm;") };
            format!("{}kertas{tetap} {nama}\" style=\"width:{w}mm;{tinggi_tetap}min-height:{h}mm", &m[1])
        })
        .into_owned();
    let baris: Vec<String> = ukuran
        .iter()
        .flat_map(|((w, h), n)| [format!("  @page {n} {{ size: {w}mm {h}mm; margin: 0; }}"), format!("  .kertas.{n} {{ page: {n}; }}")])
        .collect();
    (isi, baris.join("\n"))
}

/// `buat_halaman(dokumen, judul, unduhan)`; Err bila tak satu pun berkas bisa dirender.
pub fn buat_halaman(dokumen: &[(String, Vec<u8>)], judul: &str, unduhan: &[(String, String)]) -> Result<String, String> {
    let mut bagian = String::new();
    let mut ada = false;
    for (nama, data) in dokumen {
        if data.is_empty() {
            continue;
        }
        let kecil = nama.to_lowercase();
        let hasil = if kecil.ends_with(".xlsx") || kecil.ends_with(".xlsm") {
            Some(xlsx_ke_html(data, nama))
        } else if kecil.ends_with(".docx") {
            Some(docx_ke_html(data, nama))
        } else {
            eprintln!("Jenis berkas tidak didukung renderer: {nama}");
            None
        };
        match hasil {
            Some(Ok(h)) => {
                bagian.push_str(&h);
                ada = true;
            }
            Some(Err(e)) => {
                eprintln!("Render {nama} gagal ({e})");
                let (jenis, pesan) = e.split_once(": ").unwrap_or(("Error", e.as_str()));
                bagian.push_str(&format!(
                    "<section class=\"kertas\" style=\"width:210mm;padding:20mm\"><p style=\"color:#b00\">Gagal menampilkan {}: {}: {}</p></section>",
                    esc(nama),
                    esc(jenis),
                    esc(pesan)
                ));
                ada = true;
            }
            None => {}
        }
    }
    if !ada {
        return Err("Tidak ada berkas yang bisa ditampilkan".into());
    }
    let (isi, page) = aturan_page(&bagian);
    let tombol: String = unduhan.iter().map(|(l, t)| format!("<button data-unduh=\"{}\">{}</button>", esc(t), esc(l))).collect();
    Ok(TEMPLAT
        .replace("§FONT§", css_font())
        .replace("§PAGE§", &page)
        .replace("§TOMBOL§", &tombol)
        .replace("§PITA§", "")
        .replace("§JUDUL§", &esc(judul))
        .replace("§ISI§", &isi))
}

/// `buat_halaman` di thread terpisah: berkas besar tak boleh menahan thread server.
async fn buat_di_latar(dok: &[(String, Vec<u8>)], judul: &str, unduhan: &[(String, String)]) -> Result<String, String> {
    let (d, j, u) = (dok.to_vec(), judul.to_string(), unduhan.to_vec());
    tokio::task::spawn_blocking(move || buat_halaman(&d, &j, &u)).await.unwrap_or_else(|e| Err(e.to_string()))
}

fn html(isi: String) -> Response {
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], isi).into_response()
}

fn galat(st: StatusCode, pesan: &str) -> Response {
    (st, Json(json!({ "error": pesan }))).into_response()
}

fn klien() -> &'static reqwest::Client {
    static K: OnceLock<reqwest::Client> = OnceLock::new();
    K.get_or_init(|| reqwest::Client::builder().timeout(std::time::Duration::from_secs(120)).build().unwrap())
}

/// Ambil endpoint unduhan lewat server ini sendiri, membawa identitas pemanggil.
async fn ambil(target: &str, kepala: &HeaderMap) -> Result<(u16, HeaderMap, Vec<u8>), String> {
    let port = std::env::var("RS_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(5001);
    let mut rb = klien().get(format!("http://127.0.0.1:{port}{target}"));
    for h in ["authorization", "x-csrf-token", "accept-language", "cookie"] {
        if let Some(v) = kepala.get(h) {
            rb = rb.header(h, v.clone());
        }
    }
    let r = rb.send().await.map_err(|e| e.to_string())?;
    let st = r.status().as_u16();
    let hd = r.headers().clone();
    let b = r.bytes().await.map_err(|e| e.to_string())?;
    Ok((st, hd, b.to_vec()))
}

/// `urllib.parse.unquote` (UTF-8, byte rusak → U+FFFD).
pub(crate) fn unquote(s: &str) -> String {
    let b = s.as_bytes();
    let mut o = Vec::with_capacity(b.len());
    let mut i = 0;
    let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                o.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        o.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&o).into_owned()
}

/// `_nama_berkas(resp)`.
fn nama_berkas(hd: &HeaderMap) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r#"filename\*?=(?:UTF-8'')?"?([^";]+)"#).unwrap());
    let cd = hd.get(header::CONTENT_DISPOSITION).and_then(|v| v.to_str().ok()).unwrap_or("");
    re.captures(cd).map(|m| unquote(&m[1]).trim().to_string()).unwrap_or_else(|| "dokumen".into())
}

const EXT_OFFICE: [&str; 5] = [".xlsx", ".xlsm", ".xls", ".docx", ".doc"];
const TIPE_OFFICE: [&str; 4] = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/msword",
];

/// Jalur yang BENAR-BENAR diminta (setelah `.`/`..`/tab dirapikan pustaka URL) harus di bawah /api/
/// dan bukan pratinjau lagi: `/api/./preview?...` dulu memanggil dirinya sendiri ribuan kali.
fn target_aman(target: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(&format!("http://127.0.0.1{target}")) else { return false };
    let jalur = unquote(u.path()).to_lowercase();
    u.host_str() == Some("127.0.0.1")
        && jalur.starts_with("/api/")
        && !jalur.starts_with("/api/preview")
        && !jalur.split('/').any(|s| s == "." || s == "..")
}

async fn pratinjau(
    _u: AuthUser,
    State(_s): State<AppState>,
    Query(a): Query<HashMap<String, String>>,
    req: Request,
) -> Response {
    let target = a.get("target").cloned().unwrap_or_default();
    let bentuk = a.get("format").map(|x| x.to_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "html".into());
    if !target.starts_with("/api/") || target.starts_with("/api//") {
        return galat(StatusCode::BAD_REQUEST, "target harus path internal /api/...");
    }
    if target.contains("://") || !target_aman(&target) {
        return galat(StatusCode::BAD_REQUEST, "target tidak diizinkan");
    }
    // Tanpa LibreOffice pratinjau tetap dilayani (jalur HTML); versi PDF tidak.
    if bentuk == "pdf" && crate::pratinjau_cadangan::soffice().is_none() {
        return galat(
            StatusCode::SERVICE_UNAVAILABLE,
            "LibreOffice belum terpasang, versi PDF tidak tersedia. Gunakan pratinjau biasa atau unduh berkasnya.",
        );
    }
    let (st, hd, data) = match ambil(&target, req.headers()).await {
        Ok(x) => x,
        Err(e) => {
            eprintln!("Pratinjau {target}: sumber tak terjangkau ({e})");
            return galat(StatusCode::BAD_GATEWAY, "Gagal membuat pratinjau: sumber tidak terjangkau");
        }
    };
    if st != 200 {
        let n = data.len().min(300);
        let isi = String::from_utf8_lossy(&data[..n]).into_owned();
        let kode = if matches!(st, 400 | 401 | 403 | 404) { StatusCode::from_u16(st).unwrap() } else { StatusCode::BAD_GATEWAY };
        return galat(kode, &format!("Endpoint sumber menolak ({st}): {isi}"));
    }
    let mut nama = nama_berkas(&hd);
    let tipe = hd.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim().to_string();
    if tipe == "application/pdf" || data.starts_with(b"%PDF") {
        let n = if nama.is_empty() { "dokumen.pdf".to_string() } else { nama.clone() };
        return ([(header::CONTENT_TYPE, "application/pdf".to_string()), (header::CONTENT_DISPOSITION, format!("inline; filename=\"{n}\""))], data)
            .into_response();
    }
    if tipe.starts_with("text/html") {
        return html(String::from_utf8_lossy(&data).into_owned());
    }
    let mut ext = nama.rsplit_once('.').map(|(_, e)| format!(".{}", e.to_lowercase())).unwrap_or_default();
    if !EXT_OFFICE.contains(&ext.as_str()) && !TIPE_OFFICE.contains(&tipe.as_str()) {
        let apa = if !tipe.is_empty() { tipe.clone() } else if !ext.is_empty() { ext.clone() } else { "?".into() };
        return galat(StatusCode::UNSUPPORTED_MEDIA_TYPE, &format!("Jenis berkas ini tidak bisa dipratinjau ({apa}). Gunakan tombol unduh."));
    }
    if !EXT_OFFICE.contains(&ext.as_str()) {
        ext = if tipe.contains("spreadsheet") || tipe.contains("ms-excel") { ".xlsx".into() } else { ".docx".into() };
        nama = format!("{nama}{ext}");
    }
    let dasar = nama.rsplit_once('.').map(|(d, _)| d.to_string()).unwrap_or_else(|| nama.clone());
    let label = if matches!(ext.as_str(), ".xlsx" | ".xlsm" | ".xls") { "Unduh Excel" } else { "Unduh Word" };
    let dok = [(nama, data)];
    if bentuk == "pdf" {
        return pdf_inline(&dok, &format!("{dasar}.pdf")).await;
    }
    let unduhan = [(label.to_string(), target.clone())];
    match buat_di_latar(&dok, &dasar, &unduhan).await {
        Ok(h) => html(h),
        Err(e) => {
            eprintln!("Renderer cetak gagal ({e}), pakai tampilan sederhana");
            cadangan(&dok, &dasar, &unduhan)
        }
    }
}

/// Tampilan isi sederhana (`office_ke_html_sederhana`) bila renderer cetak gagal.
fn cadangan(dok: &[(String, Vec<u8>)], judul: &str, unduhan: &[(String, String)]) -> Response {
    match crate::pratinjau_cadangan::html_sederhana(dok, judul, unduhan) {
        Ok(h) => html(h),
        Err(e) => galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {e}")),
    }
}

/// Berkas Office → PDF (LibreOffice) ditampilkan inline.
async fn pdf_inline(dok: &[(String, Vec<u8>)], nama: &str) -> Response {
    match crate::pratinjau_cadangan::office_ke_pdf(dok).await {
        Ok(pdf) => ([(header::CONTENT_TYPE, "application/pdf".to_string()), (header::CONTENT_DISPOSITION, format!("inline; filename=\"{nama}\""))], pdf).into_response(),
        Err(None) => galat(StatusCode::SERVICE_UNAVAILABLE, "LibreOffice belum terpasang di server"),
        Err(Some(e)) => galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {e}")),
    }
}

/// `urllib.parse.quote(teks, safe='')`.
fn quote(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"_.-~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

async fn pratinjau_bap(
    _u: AuthUser,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(a): Query<HashMap<String, String>>,
    req: Request,
) -> Response {
    let bentuk = a.get("format").map(|x| x.to_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "html".into());
    let ba = sqlx::query_as::<_, (String, Option<String>)>("SELECT no_ba::text, nomor_ba::text FROM t_berita_acara WHERE no_ba=$1")
        .bind(&id)
        .fetch_optional(&s.pool)
        .await;
    let ba = match ba {
        Ok(Some(x)) => x,
        Ok(None) => return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan"),
        Err(e) => return crate::db::galat_db(e).into_response(),
    };
    let url = format!("/api/laporan/bap/{}", quote(&id));
    let sumber = [("BASTK.docx", format!("{url}/download")), ("BAPB.docx", format!("{url}/bapb")), ("Lampiran.xlsx", format!("{url}/lampiran"))];
    let mut dok = Vec::new();
    for (nama, t) in &sumber {
        match ambil(t, req.headers()).await {
            Ok((200, _, b)) => dok.push((nama.to_string(), b)),
            Ok((st, _, b)) => {
                let isi = String::from_utf8_lossy(&b[..b.len().min(300)]).into_owned();
                return galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {nama} ({st}) {isi}"));
            }
            Err(e) => return galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {e}")),
        }
    }
    // PDF hanya bila LibreOffice ada; tanpa itu jatuh ke pratinjau HTML (seperti Flask)
    if bentuk == "pdf" && crate::pratinjau_cadangan::soffice().is_some() {
        let nomor = crate::bap::no_urut_dari_no_ba(&ba.0);
        return pdf_inline(&dok, &format!("No. {nomor} - BAP {}.pdf", ba.0)).await;
    }
    let judul = format!("BAP {}", ba.1.filter(|x| !x.is_empty()).unwrap_or(ba.0)).trim().to_string();
    let unduhan = [
        ("Unduh BASTK (Word)".to_string(), format!("{url}/download")),
        ("Unduh BAPB (Word)".to_string(), format!("{url}/bapb")),
        ("Unduh Lampiran (Excel)".to_string(), format!("{url}/lampiran")),
    ];
    match buat_di_latar(&dok, &judul, &unduhan).await {
        Ok(h) => html(h),
        Err(e) => {
            eprintln!("Renderer cetak BAP gagal ({e}), pakai tampilan sederhana");
            cadangan(&dok, &judul, &unduhan)
        }
    }
}

async fn pratinjau_bap_olahan(
    u: AuthUser,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    if let Err(e) = u.butuh_industri(&s.pool).await {
        return e.into_response();
    }
    let mut dok = Vec::new();
    for (nama, bapb) in [("Berita Acara Serah Terima.docx", false), ("Berita Acara Pengukuran Bersama.docx", true)] {
        match crate::industri_bap_docx::dokumen_bap(&s, &id, bapb).await {
            Ok(Some((_, b))) => dok.push((nama.to_string(), b)),
            Ok(None) => return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan"),
            Err(e) => return e.into_response(),
        }
    }
    let nomor = match crate::industri_bap_docx::nomor_ba(&s, &id).await {
        Ok(Some(n)) => n,
        Ok(None) => return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan"),
        Err(e) => return e.into_response(),
    };
    let unduhan = [
        ("Unduh BAST".to_string(), format!("/api/industri/bap-olahan/{id}/download")),
        ("Unduh BAPB".to_string(), format!("/api/industri/bap-olahan/{id}/bapb")),
    ];
    match buat_di_latar(&dok, &format!("BAP {nomor}"), &unduhan).await {
        Ok(h) => html(h),
        Err(e) => galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_pratinjau() {
        for t in ["/api/laporan/psdh/download?tahun=2026", "/api/laporan/bap/4-BA 1/download", "/api/industri/skshhk/KB%2F1/download"] {
            assert!(super::target_aman(t), "{t}");
        }
        for t in ["/api/preview?target=x", "/api/./preview", "/api/x/../preview", "/api/%2e/preview", "/api/pre	view", "/api/../x", "/api/%70review"] {
            assert!(!super::target_aman(t), "{t}");
        }
    }

    #[test]
    fn templat_lengkap() {
        for k in ["§FONT§", "§PAGE§", "§TOMBOL§", "§PITA§", "§JUDUL§", "§ISI§"] {
            assert!(TEMPLAT.contains(k), "{k}");
        }
        let (isi, page) = aturan_page("<section class=\"kertas tetap\" style=\"width:210.0mm;height:297.0mm;min-height:297.0mm;\n");
        assert!(isi.contains("kertas tetap hal1\" style=\"width:210.0mm;height:297.0mm;min-height:297.0mm"));
        assert!(page.contains("@page hal1 { size: 210.0mm 297.0mm; margin: 0; }"));
        assert_eq!(quote("09-BAO-08102026"), "09-BAO-08102026");
        assert_eq!(unquote("a%20b"), "a b");
    }
}

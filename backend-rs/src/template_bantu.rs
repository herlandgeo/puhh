//! Bantuan membuat templat Word (tab Template Laporan) — fitur baru, tanpa padanan Flask:
//!
//! - `POST /api/template/files/{k}/periksa` — periksa berkas (unggahan baru atau yang tersimpan):
//!   penanda `[…]` dikonversi dulu, lalu dilaporkan variabel tak dikenal (+ saran nama mirip),
//!   field `b.…` yang salah, penanda yang tak dikenali, dan galat sintaks (loop tanpa `endfor`,
//!   `{{` tanpa `}}`, …) beserta potongan teks paragrafnya.
//! - `POST /api/template/files/{k}/pratinjau-uji?no_ba=|no_skshhk=` — isi berkas dengan data
//!   sungguhan dan tampilkan sebagai halaman pratinjau, TANPA menyimpan.
//! - `GET /api/template/penanda` (JSON) dan `/api/template/penanda/unduh` (Daftar Penanda.docx).
//! - Riwayat versi: setiap penulisan templat menyimpan versi lama ke `templates/_riwayat/<key>/`
//!   (30 terakhir); `GET …/riwayat`, `GET …/riwayat/{id}/download`, `POST …/riwayat/{id}/pulihkan`.

use crate::auth::AppState;
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::template::{bulat1, cari_berkas, jalur, nama_berkas, Berkas};
use crate::template_marker::{penanda_ke_jinja, re_kurung, FIELD_B};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query, Request, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Read;
use std::path::PathBuf;
use std::sync::LazyLock;

type Hasil = Result<Response, ApiError>;

pub fn router() -> Router<AppState> {
    let batas = DefaultBodyLimit::max(50 * 1024 * 1024);
    Router::new()
        .route("/api/template/files/{nama}/periksa", post(periksa).layer(batas))
        .route("/api/template/files/{nama}/pratinjau-uji", post(pratinjau_uji).layer(DefaultBodyLimit::max(50 * 1024 * 1024)))
        .route("/api/template/files/{nama}/riwayat", get(daftar_riwayat))
        .route("/api/template/files/{nama}/riwayat/{id}/download", get(unduh_riwayat))
        .route("/api/template/files/{nama}/riwayat/{id}/pulihkan", post(pulihkan_riwayat))
        .route("/api/template/penanda", get(daftar_penanda))
        .route("/api/template/penanda/unduh", get(unduh_penanda))
}

fn galat(st: StatusCode, msg: &str) -> Hasil {
    Ok((st, Json(json!({ "error": msg }))).into_response())
}

/// Jenis templat Word yang diisi mesin docxtpl.
#[derive(Clone, Copy, PartialEq)]
enum Jenis {
    Bap { bastk: bool },
    Rekap,
}

fn jenis(b: &Berkas) -> Option<Jenis> {
    match b.key {
        "bap/BAP_BASTK.docx" => Some(Jenis::Bap { bastk: true }),
        "bap/BAP_BAPB.docx" => Some(Jenis::Bap { bastk: false }),
        "rekap/Rekap_SKSHHK.docx" => Some(Jenis::Rekap),
        _ => None,
    }
}

/// Ambil field `file` dari multipart (bila ada).
async fn berkas_unggahan(req: Request) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let jenis = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if !jenis.starts_with("multipart/") {
        return Ok(None);
    }
    let mut mp = <Multipart as axum::extract::FromRequest<()>>::from_request(req, &())
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Unggahan tidak terbaca"))?;
    while let Ok(Some(f)) = mp.next_field().await {
        if f.name() == Some("file") {
            let nama = f.file_name().unwrap_or("").to_string();
            let isi = f.bytes().await.map(|x| x.to_vec()).unwrap_or_default();
            if !isi.is_empty() {
                return Ok(Some((nama, isi)));
            }
        }
    }
    Ok(None)
}

/// Isi berkas yang diperiksa: unggahan (ekstensi wajib sama) atau berkas tersimpan.
async fn sumber(b: &Berkas, req: Request) -> Result<Result<Vec<u8>, Response>, ApiError> {
    if let Some((nama, isi)) = berkas_unggahan(req).await? {
        let ext = nama.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
        if ext != b.tipe {
            return Ok(Err(galat(StatusCode::BAD_REQUEST, &format!("Ekstensi harus .{}, dikirim .{ext}", b.tipe))?));
        }
        return Ok(Ok(isi));
    }
    match std::fs::read(jalur(b)) {
        Ok(x) => Ok(Ok(x)),
        Err(_) => Ok(Err(galat(StatusCode::NOT_FOUND, "Templat belum ada. Unggah berkas atau buat templat dasar dulu.")?)),
    }
}

// ══════════════════════════════════════════════════════════════════════════
// Periksa
// ══════════════════════════════════════════════════════════════════════════

/// Jarak Levenshtein (untuk saran nama mirip).
fn jarak(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut baris: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut lalu = baris[0];
        baris[0] = i;
        for j in 1..=b.len() {
            let simpan = baris[j];
            baris[j] = (baris[j] + 1).min(baris[j - 1] + 1).min(lalu + usize::from(a[i - 1] != b[j - 1]));
            lalu = simpan;
        }
    }
    baris[b.len()]
}

/// Paling banyak 3 nama terdekat.
fn saran<'a>(nama: &str, calon: impl Iterator<Item = &'a String>) -> Vec<String> {
    let n = nama.to_lowercase();
    let mut v: Vec<(usize, String)> = calon
        .filter_map(|c| {
            let d = jarak(&n, &c.to_lowercase());
            let batas = (n.chars().count() / 3).max(2);
            (d <= batas || (n.len() >= 4 && (c.contains(&n) || n.contains(c.as_str())))).then(|| (d, c.clone()))
        })
        .collect();
    v.sort();
    v.into_iter().take(3).map(|x| x.1).collect()
}

static RE_TAG_JINJA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)\{\{.*?\}\}|\{%.*?%\}").unwrap());
static RE_FIELD_B: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bb\.([A-Za-z_][A-Za-z0-9_]*)").unwrap());
static RE_TAG_XML: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_PARA_XML: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<w:p[ >].*?</w:p>").unwrap());
static RE_BAGIAN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^word/(document|header\d*|footer\d*|footnotes)\.xml$").unwrap());
const BAWAAN_JINJA: [&str; 9] = ["loop", "range", "dict", "namespace", "lipsum", "cycler", "joiner", "true", "false"];

fn teks_polos(xml: &str) -> String {
    let t = RE_TAG_XML.replace_all(xml, "");
    t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

fn label_bagian(n: &str) -> String {
    match n {
        "word/document.xml" => "Badan dokumen".into(),
        x if x.contains("header") => "Kop (header)".into(),
        x if x.contains("footer") => "Kaki (footer)".into(),
        _ => "Catatan kaki".into(),
    }
}

/// Terjemahan pesan galat minijinja yang umum.
fn terjemah(e: &minijinja::Error) -> String {
    let d = e.detail().unwrap_or("").to_string();
    let t = if d.contains("unexpected end of input") || d.contains("expected end of") || d.contains("missing end") || d.contains("unclosed") {
        "Penanda pembuka tanpa penutup — mis. {% for %} tanpa {% endfor %}, {% if %} tanpa {% endif %}, atau {{ tanpa }}."
    } else if d.contains("unknown statement") || d.contains("unexpected") {
        "Penulisan penanda tidak dikenali (salah ketik di dalam {% … %} atau {{ … }})."
    } else {
        "Sintaks templat tidak sah."
    };
    if d.is_empty() { t.to_string() } else { format!("{t} [{d}]") }
}

async fn kunci_dikenal(s: &AppState, j: Jenis) -> BTreeSet<String> {
    match j {
        Jenis::Bap { .. } => crate::bap::kunci_konteks(s).await,
        Jenis::Rekap => crate::lap_rekap_skshhk::kunci_konteks(),
    }
}

/// Laporan pemeriksaan satu berkas .docx.
pub(crate) fn periksa_docx(isi: &[u8], dikenal: &BTreeSet<String>) -> Value {
    let mut galat_v: Vec<Value> = Vec::new();
    let (berkas, stat) = match crate::template_marker::konversi_docx(isi) {
        Ok((b, st)) => (b, Some(st.json())),
        Err(e) => {
            return json!({
                "ok": false, "konversi": Value::Null, "dipakai": [], "tak_dikenal": [], "field_tak_dikenal": [],
                "penanda_tak_dikenal": [], "galat": [{ "bagian": "Berkas", "pesan": format!("Berkas tidak terbaca sebagai dokumen Word: {e}"), "konteks": "" }],
            })
        }
    };
    let mut bagian: Vec<(String, String)> = Vec::new();
    if let Ok(mut z) = zip::ZipArchive::new(std::io::Cursor::new(&berkas)) {
        for i in 0..z.len() {
            if let Ok(mut f) = z.by_index(i) {
                let n = f.name().map(|c| c.to_string()).unwrap_or_default();
                if RE_BAGIAN.is_match(&n) {
                    let mut t = String::new();
                    if f.read_to_string(&mut t).is_ok() {
                        bagian.push((n, t));
                    }
                }
            }
        }
    }
    bagian.sort_by_key(|(n, _)| (n != "word/document.xml", n.clone()));
    let env = crate::docxtpl::mesin_jinja();
    let mut dipakai: BTreeMap<String, bool> = BTreeMap::new();
    let mut field_salah: BTreeSet<String> = BTreeSet::new();
    let mut penanda: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let nama_penanda: Vec<String> = crate::template_marker::daftar_penanda().into_iter().map(|x| x.0).collect();
    for (n, xml) in &bagian {
        let src = match crate::docxtpl::sumber_jinja(xml) {
            Ok(x) => x,
            Err(e) => {
                galat_v.push(json!({ "bagian": label_bagian(n), "pesan": e, "konteks": "" }));
                continue;
            }
        };
        match env.template_from_str(&src) {
            Err(e) => {
                let konteks = e
                    .line()
                    .and_then(|l| src.lines().nth(l.saturating_sub(1)))
                    .map(|baris| teks_polos(baris).trim().chars().take(160).collect::<String>())
                    .unwrap_or_default();
                galat_v.push(json!({ "bagian": label_bagian(n), "pesan": terjemah(&e), "konteks": konteks }));
            }
            Ok(t) => {
                for v in t.undeclared_variables(false) {
                    if BAWAAN_JINJA.contains(&v.as_str()) {
                        continue;
                    }
                    let ok = dikenal.contains(&v);
                    dipakai.insert(v, ok);
                }
            }
        }
        for tag in RE_TAG_JINJA.find_iter(&src) {
            for c in RE_FIELD_B.captures_iter(tag.as_str()) {
                if !FIELD_B.contains(&&c[1]) {
                    field_salah.insert(c[1].to_string());
                }
            }
        }
        // penanda [..] yang tersisa (tak dikenali konverter)
        for p in RE_PARA_XML.find_iter(xml) {
            let polos = teks_polos(p.as_str());
            for c in re_kurung().captures_iter(&polos) {
                let isi_k = c[1].trim();
                let mirip_penanda = isi_k.chars().next().is_some_and(|ch| ch.is_alphabetic()) && isi_k.chars().all(|ch| ch.is_alphanumeric() || " _-.".contains(ch));
                if mirip_penanda && penanda_ke_jinja(isi_k).is_none() && !isi_k.starts_with('@') {
                    let teks = format!("[{isi_k}]");
                    let norm = isi_k.to_uppercase().replace([' ', '-', '.'], "_");
                    penanda.entry(teks).or_insert_with(|| saran(&format!("[{norm}]"), nama_penanda.iter()));
                }
            }
        }
    }
    let tak_dikenal: Vec<Value> = dipakai
        .iter()
        .filter(|(_, ok)| !**ok)
        .map(|(n, _)| json!({ "nama": n, "saran": saran(n, dikenal.iter()) }))
        .collect();
    let fields: Vec<String> = FIELD_B.iter().map(|x| x.to_string()).collect();
    let field_tak: Vec<Value> = field_salah.iter().map(|f| json!({ "nama": format!("b.{f}"), "saran": saran(f, fields.iter()).iter().map(|x| format!("b.{x}")).collect::<Vec<_>>() })).collect();
    let penanda_tak: Vec<Value> = penanda.into_iter().map(|(t, s)| json!({ "teks": t, "saran": s })).collect();
    json!({
        "ok": galat_v.is_empty() && tak_dikenal.is_empty() && field_tak.is_empty(),
        "konversi": stat,
        "dipakai": dipakai.keys().collect::<Vec<_>>(),
        "tak_dikenal": tak_dikenal,
        "field_tak_dikenal": field_tak,
        "penanda_tak_dikenal": penanda_tak,
        "galat": galat_v,
    })
}

async fn periksa(u: AuthUser, State(s): State<AppState>, Path(nama): Path<String>, req: Request) -> Hasil {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal") };
    let Some(j) = jenis(b) else {
        return galat(StatusCode::BAD_REQUEST, "Pemeriksaan isi hanya untuk templat Word yang diisi otomatis (BAP & Rekap SKSHHK)");
    };
    let isi = match sumber(b, req).await? {
        Ok(x) => x,
        Err(r) => return Ok(r),
    };
    let dikenal = kunci_dikenal(&s, j).await;
    Ok(Json(periksa_docx(&isi, &dikenal)).into_response())
}

// ══════════════════════════════════════════════════════════════════════════
// Pratinjau uji (tanpa menyimpan)
// ══════════════════════════════════════════════════════════════════════════

async fn pratinjau_uji(
    u: AuthUser,
    State(s): State<AppState>,
    Path(nama): Path<String>,
    Query(a): Query<HashMap<String, String>>,
    req: Request,
) -> Hasil {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal") };
    let Some(j) = jenis(b) else { return galat(StatusCode::BAD_REQUEST, "Pratinjau uji hanya untuk templat BAP & Rekap SKSHHK") };
    let isi = match sumber(b, req).await? {
        Ok(x) => x,
        Err(r) => return Ok(r),
    };
    // penanda dikonversi seperti saat unggah
    if let Err(e) = crate::unggah::periksa_zip(&isi) {
        return galat(StatusCode::BAD_REQUEST, &format!("Berkas tidak bisa dipakai: {e}"));
    }
    let isi = crate::template_marker::konversi_docx(&isi).map(|x| x.0).unwrap_or(isi);
    let (ctx, label) = match j {
        Jenis::Bap { bastk } => {
            let id = match a.get("no_ba").filter(|x| !x.is_empty()) {
                Some(x) => x.clone(),
                None => match sqlx::query_scalar::<_, String>("SELECT no_ba::text FROM t_berita_acara ORDER BY tanggal_ba DESC NULLS LAST, id DESC LIMIT 1")
                    .fetch_optional(&s.pool)
                    .await
                    .map_err(crate::db::galat_db)?
                {
                    Some(x) => x,
                    None => return galat(StatusCode::NOT_FOUND, "Belum ada BAP untuk contoh data"),
                },
            };
            match crate::bap::konteks_unduh(&s, &id, bastk).await? {
                Some(c) => (c, format!("BA {id}")),
                None => return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan"),
            }
        }
        Jenis::Rekap => {
            let no = match a.get("no_skshhk").filter(|x| !x.is_empty()) {
                Some(x) => x.clone(),
                None => match sqlx::query_scalar::<_, String>(
                    "SELECT no_skshhk FROM t_penjualan WHERE COALESCE(no_skshhk,'')<>'' ORDER BY tanggal_skshhk DESC NULLS LAST, id DESC LIMIT 1",
                )
                .fetch_optional(&s.pool)
                .await
                .map_err(crate::db::galat_db)?
                {
                    Some(x) => x,
                    None => return galat(StatusCode::NOT_FOUND, "Belum ada SKSHHK untuk contoh data"),
                },
            };
            match crate::lap_rekap_skshhk::konteks_unduh(&s, &no).await? {
                Some(c) => (c, format!("SKSHHK {no}")),
                None => return galat(StatusCode::NOT_FOUND, "SKSHHK tidak ditemukan"),
            }
        }
    };
    let hasil = match crate::docxtpl::render(&isi, &ctx) {
        Ok(x) => x,
        Err(e) => return galat(StatusCode::UNPROCESSABLE_ENTITY, &format!("Templat gagal diisi: {e}")),
    };
    let judul = format!("Uji {} — {label}", nama_berkas(b.key));
    match crate::pratinjau::buat_halaman(&[(nama_berkas(b.key).to_string(), hasil.clone())], &judul, &[]) {
        Ok(h) => Ok(([(header::CONTENT_TYPE, "text/html; charset=utf-8")], h).into_response()),
        Err(_) => match crate::pratinjau_cadangan::html_sederhana(&[(nama_berkas(b.key).to_string(), hasil)], &judul, &[]) {
            Ok(h) => Ok(([(header::CONTENT_TYPE, "text/html; charset=utf-8")], h).into_response()),
            Err(e) => galat(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal membuat pratinjau: {e}")),
        },
    }
}

// ══════════════════════════════════════════════════════════════════════════
// Daftar penanda
// ══════════════════════════════════════════════════════════════════════════

async fn daftar_penanda(_u: AuthUser) -> Hasil {
    let v: Vec<Value> = crate::template_marker::daftar_penanda()
        .into_iter()
        .map(|(p, n, k, ket, c)| json!({ "penanda": p, "variabel": n, "kategori": k, "keterangan": ket, "contoh": c }))
        .collect();
    Ok(Json(v).into_response())
}

fn esc(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

async fn unduh_penanda(_u: AuthUser) -> Hasil {
    let mut html = String::from(
        "<h1>Daftar Penanda Templat Word</h1>\
         <p>Ketik penanda di dokumen Word persis seperti di kolom <strong>Penanda</strong>, termasuk kurung siku. \
         Huruf besar/kecil dan spasi bebas: <strong>[Nama Pembeli]</strong> = <strong>[NAMA_PEMBELI]</strong> = <strong>[pembeli]</strong>. \
         Untuk volume/batang per kelompok jenis dan diameter cukup tulis, mis. <strong>[Volume Meranti 30-39]</strong> atau <strong>[Batang RC 60 up]</strong>.</p>\
         <p>Tabel daftar batang: buat SATU baris contoh berisi penanda <strong>[B_…]</strong> (mis. [B_NO], [B_JENIS], [B_VOLUME]); \
         saat dicetak baris itu diulang untuk setiap batang. Setelah diunggah, sistem memeriksa templat dan menampilkan pratinjau dengan data sungguhan.</p>",
    );
    let mut per_kat: Vec<(String, Vec<(String, String, String, String)>)> = Vec::new();
    for (p, n, k, ket, c) in crate::template_marker::daftar_penanda() {
        match per_kat.iter_mut().find(|x| x.0 == k) {
            Some(x) => x.1.push((p, n, ket, c)),
            None => per_kat.push((k, vec![(p, n, ket, c)])),
        }
    }
    for (k, isi) in per_kat {
        html.push_str(&format!("<h3>{}</h3><table><tbody><tr><th><p><strong>Penanda</strong></p></th><th><p><strong>Keterangan</strong></p></th><th><p><strong>Contoh isi</strong></p></th></tr>", esc(&k)));
        for (p, n, ket, c) in isi {
            html.push_str(&format!(
                "<tr><td><p><strong>{}</strong></p></td><td><p>{} <em>({})</em></p></td><td><p>{}</p></td></tr>",
                esc(&p),
                esc(&ket),
                esc(&n),
                esc(&c)
            ));
        }
        html.push_str("</tbody></table>");
    }
    let isi = crate::docx_html::dari_html(&html, None).map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran("Daftar Penanda Templat.docx")),
        ],
        isi,
    )
        .into_response())
}

// ══════════════════════════════════════════════════════════════════════════
// Riwayat versi
// ══════════════════════════════════════════════════════════════════════════

const SIMPAN_RIWAYAT: usize = 30;

fn dir_riwayat(key: &str) -> PathBuf {
    crate::tmpl::dir_templat().join("_riwayat").join(key.replace('/', "__"))
}

/// Simpan versi templat yang sekarang sebelum ditimpa (dipanggil semua jalur tulis templat).
pub(crate) fn simpan_riwayat(key: &str, oleh: &str) {
    let target = crate::tmpl::dir_templat().join(key);
    if !target.exists() {
        return;
    }
    let dir = dir_riwayat(key);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let ext = target.extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default();
    let oleh: String = oleh.chars().filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-').take(30).collect();
    let cap = crate::db::sekarang_wita().format("%Y%m%d-%H%M%S").to_string();
    let mut nama = format!("{cap}__{}.{ext}", if oleh.is_empty() { "sistem" } else { &oleh });
    let mut i = 2;
    while dir.join(&nama).exists() {
        nama = format!("{cap}-{i}__{oleh}.{ext}");
        i += 1;
    }
    if let Err(e) = std::fs::copy(&target, dir.join(&nama)) {
        eprintln!("Riwayat templat {key} gagal disimpan: {e}");
        return;
    }
    let mut semua = versi(key);
    if semua.len() > SIMPAN_RIWAYAT {
        for lama in semua.split_off(SIMPAN_RIWAYAT) {
            let _ = std::fs::remove_file(dir.join(lama));
        }
    }
}

/// Nama berkas versi, terbaru dulu.
fn versi(key: &str) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir_riwayat(key))
        .map(|rd| rd.filter_map(|e| e.ok()).filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    v.sort();
    v.reverse();
    v
}

fn id_sah(key: &str, id: &str) -> bool {
    !id.contains(['/', '\\']) && !id.contains("..") && versi(key).iter().any(|x| x == id)
}

async fn daftar_riwayat(_u: AuthUser, Path(nama): Path<String>) -> Hasil {
    let Some(b) = cari_berkas(&nama) else { return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal") };
    let v: Vec<Value> = versi(b.key)
        .into_iter()
        .map(|id| {
            let (cap, oleh) = id.rsplit_once('.').map(|(d, _)| d).unwrap_or(&id).split_once("__").unwrap_or((&id, ""));
            let waktu = chrono::NaiveDateTime::parse_from_str(&cap[..cap.len().min(15)], "%Y%m%d-%H%M%S")
                .map(|d| d.format("%Y-%m-%dT%H:%M:%S").to_string())
                .unwrap_or_default();
            let ukuran = std::fs::metadata(dir_riwayat(b.key).join(&id)).map(|m| m.len()).unwrap_or(0);
            json!({ "id": id, "waktu": waktu, "oleh": oleh, "ukuran_kb": bulat1(ukuran as f64 / 1024.0) })
        })
        .collect();
    Ok(Json(v).into_response())
}

async fn unduh_riwayat(_u: AuthUser, Path((nama, id)): Path<(String, String)>) -> Hasil {
    let Some(b) = cari_berkas(&nama) else { return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal") };
    if !id_sah(b.key, &id) {
        return galat(StatusCode::NOT_FOUND, "Versi tidak ditemukan");
    }
    let isi = std::fs::read(dir_riwayat(b.key).join(&id)).map_err(|_| crate::py::galat_500())?;
    let dasar = nama_berkas(b.key).rsplit_once('.').map(|(d, _)| d).unwrap_or(nama_berkas(b.key));
    let cap = id.split("__").next().unwrap_or("");
    let nama_f = format!("{dasar} (versi {cap}).{}", b.tipe);
    let mime = if b.tipe == "xlsx" {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    } else {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    };
    Ok(([(header::CONTENT_TYPE, mime.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama_f))], isi).into_response())
}

async fn pulihkan_riwayat(u: AuthUser, Path((nama, id)): Path<(String, String)>) -> Hasil {
    u.butuh_role("superadmin")?;
    let Some(b) = cari_berkas(&nama) else { return galat(StatusCode::BAD_REQUEST, "Kunci berkas tidak dikenal") };
    if !id_sah(b.key, &id) {
        return galat(StatusCode::NOT_FOUND, "Versi tidak ditemukan");
    }
    let isi = std::fs::read(dir_riwayat(b.key).join(&id)).map_err(|_| crate::py::galat_500())?;
    simpan_riwayat(b.key, u.0.username.as_deref().unwrap_or(""));
    let target = jalur(b);
    if let Some(d) = target.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    std::fs::write(&target, isi).map_err(|_| crate::py::galat_500())?;
    let cap = id.split("__").next().unwrap_or("");
    Ok(Json(json!({ "ok": true, "pesan": format!("Templat '{}' dikembalikan ke versi {cap}", nama_berkas(b.key)) })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saran_nama_mirip() {
        let d: BTreeSet<String> = ["pembeli", "nomor_ba_full", "total_volume", "volume_meranti_d30"].iter().map(|x| x.to_string()).collect();
        assert_eq!(saran("pembli", d.iter()), vec!["pembeli"]);
        assert_eq!(saran("total_volum", d.iter()), vec!["total_volume"]);
        assert!(saran("xyz", d.iter()).is_empty());
    }

    #[test]
    fn periksa_templat_rusak() {
        let html = "<p>Nama: {{ pembli }} dan [Nama Pembeli]</p><p>{% for b in batang %}{{ b.volum }}</p><p>[Tidak Dikenal]</p>";
        let docx = crate::docx_html::dari_html(html, None).unwrap();
        let d: BTreeSet<String> = ["pembeli", "batang"].iter().map(|x| x.to_string()).collect();
        let r = periksa_docx(&docx, &d);
        assert_eq!(r["ok"], json!(false));
        assert_eq!(r["galat"].as_array().unwrap().len(), 1, "{r}");
        let html = "<p>Nama: {{ pembli }} dan [Nama Pembeli]</p><p>{% for b in batang %}{{ b.volum }}{% endfor %}</p><p>[Tidak Dikenal]</p>";
        let r = periksa_docx(&crate::docx_html::dari_html(html, None).unwrap(), &d);
        assert_eq!(r["tak_dikenal"][0]["nama"], json!("pembli"));
        assert_eq!(r["tak_dikenal"][0]["saran"][0], json!("pembeli"));
        assert_eq!(r["field_tak_dikenal"][0]["nama"], json!("b.volum"));
        assert_eq!(r["penanda_tak_dikenal"][0]["teks"], json!("[Tidak Dikenal]"));
        assert!(r["dipakai"].as_array().unwrap().contains(&json!("pembeli")));
    }
}

#[cfg(test)]
mod tests_loop {
    /// Baris tabel berpenanda [B_*] → diulang per batang (dulu di Flask: "unknown tag 'endfor'").
    #[test]
    fn baris_batang_diulang() {
        let html = "<table><tbody><tr><th><p>No</p></th><th><p>Jenis</p></th></tr><tr><td><p>[B No]</p></td><td><p>[b_jenis]</p></td></tr></tbody></table><p>Total [Total Batang]</p>";
        let docx = crate::docx_html::dari_html(html, None).unwrap();
        let (konv, st) = crate::template_marker::konversi_docx(&docx).unwrap();
        assert_eq!(st.json()["loop_rows"], serde_json::json!(1));
        let ctx = serde_json::json!({"total_batang": "2", "batang": [{"no": 1, "jenis": "Meranti"}, {"no": 2, "jenis": "RC"}]});
        let hasil = crate::docxtpl::render(&konv, &ctx).unwrap();
        let h = crate::docx_html::ke_html(&hasil).unwrap();
        assert!(h.contains("<td><p>1</p></td><td><p>Meranti</p></td>") && h.contains("<td><p>2</p></td><td><p>RC</p></td>"), "{h}");
        assert!(h.contains("Total 2") && !h.contains("{%"), "{h}");
    }
}

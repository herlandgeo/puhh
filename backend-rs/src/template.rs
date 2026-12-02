//! `/api/template/*` — padanan `routes/template.py`: daftar & unduh berkas templat, konfigurasi
//! laporan, konfigurasi SMTP, style/konten per dokumen, alias variabel, metadata & pratinjau variabel.
//!
//! `files/<k>/upload` + `convert-markers` (marker [NAMA] → Jinja): `template_marker.rs`.
//! `files/<k>/generate`, `read-html`, `upload-html`: `template_dok.rs`.

use crate::auth::AppState;
use crate::bap::{data_bap, konteks_bertipe};
use crate::db::{self, Baris, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::py::{benar, galat_500, int_py, sql, str_py, Badan};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/template/files", get(daftar_berkas))
        .route("/api/template/files/{nama}/download", get(unduh_berkas))
        .route("/api/template/config", get(konfigurasi).put(simpan_konfigurasi))
        .route("/api/template/email-config", get(email_config).put(simpan_email_config))
        .route("/api/template/style/{doc}", get(baca_style).put(simpan_style))
        .route("/api/template/content/{doc}", get(baca_konten).put(simpan_konten))
        .route("/api/template/aliases", get(baca_alias).put(simpan_alias))
        .route("/api/template/variables/metadata", get(metadata_variabel))
        .route("/api/template/variables/preview", get(pratinjau_variabel))
}

type Hasil = Result<Response, ApiError>;

fn galat(st: StatusCode, msg: &str) -> Hasil {
    Err(ApiError::new(st, msg))
}

// ── Berkas templat ────────────────────────────────────────────────────────

pub(crate) struct Berkas {
    pub(crate) key: &'static str,
    label: &'static str,
    pub(crate) tipe: &'static str,
    jenis: &'static str,
    pub(crate) mode: &'static str,
    keterangan: &'static str,
    form_no: Option<&'static str>,
    pub(crate) generator: Option<&'static str>,
}

const fn f(key: &'static str, label: &'static str, tipe: &'static str, jenis: &'static str, keterangan: &'static str) -> Berkas {
    Berkas { key, label, tipe, jenis, mode: "file", keterangan, form_no: None, generator: None }
}
const fn h(
    key: &'static str,
    label: &'static str,
    tipe: &'static str,
    jenis: &'static str,
    keterangan: &'static str,
    form_no: Option<&'static str>,
    generator: &'static str,
) -> Berkas {
    Berkas { key, label, tipe, jenis, mode: "hybrid", keterangan, form_no, generator: Some(generator) }
}

/// `MANAGED_FILES` (urutan sama).
const BERKAS: [Berkas; 14] = [
    f("lmkb/LMKB_ANTARA.xlsx", "LMKB TPK Antara KM88", "xlsx", "LMKB", "Template Excel resmi LMKB untuk TPK Antara KM88"),
    f("lmkb/LMKB_KM88.xlsx", "LMKB TPK Hutan KM88", "xlsx", "LMKB", "Template Excel resmi LMKB untuk TPK Hutan KM88"),
    f("lmkb/LMKB_KM41.xlsx", "LMKB TPK Hutan KM41", "xlsx", "LMKB", "Template Excel resmi LMKB untuk TPK Hutan KM41"),
    f("lmkb/REKAP_MUTASI.xlsx", "Rekap Mutasi Kayu Bulat (12 bulan)", "xlsx", "LMKB",
      "Template Excel rekap mutasi (sheet 01-12 per bulan); dipakai rekap_excel_service"),
    f("lmkb/SURAT_PENGANTAR_LMKB.docx", "Surat Pengantar LMKB", "docx", "LMKB", "Surat pengantar yang menyertai LMKB TPK"),
    f("lmkb_industri/LMKB_INDUSTRI.xlsx", "LMKB Industri", "xlsx", "Industri", "Template LMKB Portal Industri (IUI)"),
    f("lmkb_industri/LMHHOK_INDUSTRI.xlsx", "LMHHOK Industri", "xlsx", "Industri",
      "Template laporan mutasi hasil hutan olahan (industri)"),
    f("lmkb_industri/LMHHOK_TPKO.xlsx", "LMHHOK TPK Olahan", "xlsx", "Industri",
      "Template laporan mutasi hasil hutan olahan (TPK olahan)"),
    f("lmkb_industri/SURAT_PENGANTAR_INDUSTRI.docx", "Surat Pengantar Industri", "docx", "Industri",
      "Surat pengantar laporan Portal Industri"),
    h("bap/BAP_BASTK.docx", "BAP Serah Terima Kayu (BASTK)", "docx", "BAP",
      "Template Word BAP BASTK - edit di Word lalu unggah. Fallback ke kode jika belum ada berkas.",
      Some("ITCI.FRM.PUH.01.09.00"), "bap_bastk"),
    h("bap/BAP_BAPB.docx", "BAP Pengukuran Bersama (BAPB)", "docx", "BAP",
      "Template Word BAP BAPB - edit di Word lalu unggah. Fallback ke kode jika belum ada berkas.",
      Some("ITCI.FRM.PUH.01.10.00"), "bap_bapb"),
    h("bap/Lampiran_BAPB.xlsx", "Lampiran BAPB (Daftar Batang)", "xlsx", "BAP",
      "Template Excel Lampiran BAPB - edit di Excel lalu unggah. Fallback ke kode jika belum ada berkas.",
      Some("ITCI.FRM.PUH.01.10.00"), "lampiran_bapb"),
    h("rekap/Rekap_Penjualan.xlsx", "Rekap Penjualan Kayu Bulat", "xlsx", "Rekap",
      "Template Excel Rekap Penjualan - edit styling di Excel lalu unggah. Fallback ke kode jika belum ada berkas.",
      None, "rekap_penjualan"),
    h("rekap/Rekap_SKSHHK.docx", "Rekap SKSHHK (Word)", "docx", "Rekap",
      "Template Word Rekap SKSHHK - edit di Word lalu unggah. Fallback ke kode jika belum ada berkas.",
      None, "rekap_skshhk"),
];

/// `_safe_key`: `__` pertama → `/`, atau cocok dengan akhiran nama berkas.
pub(crate) fn cari_berkas(nama: &str) -> Option<&'static Berkas> {
    let bersih = nama.replacen("__", "/", 1);
    BERKAS
        .iter()
        .find(|b| b.key == bersih)
        .or_else(|| BERKAS.iter().find(|b| b.key.ends_with(&format!("/{nama}")) || b.key == nama))
}

pub(crate) fn jalur(b: &Berkas) -> std::path::PathBuf {
    crate::tmpl::dir_templat().join(b.key)
}

pub(crate) fn nama_berkas(key: &str) -> &str {
    key.rsplit('/').next().unwrap_or(key)
}

/// `round(x, 1)` Python.
pub(crate) fn bulat1(x: f64) -> f64 {
    format!("{x:.1}").parse().unwrap_or(x)
}

async fn daftar_berkas(_u: AuthUser, axum::extract::State(s): axum::extract::State<AppState>) -> Hasil {
    let mut hasil = Vec::new();
    for b in &BERKAS {
        let mut m = Map::new();
        m.insert("key".into(), json!(b.key));
        m.insert("nama_file".into(), json!(nama_berkas(b.key)));
        m.insert("label".into(), json!(b.label));
        m.insert("tipe".into(), json!(b.tipe));
        m.insert("jenis".into(), json!(b.jenis));
        m.insert("mode".into(), json!(b.mode));
        m.insert("keterangan".into(), json!(b.keterangan));
        // kode formulir dari Master → Dokumen ISO (nilai di BERKAS = bawaan / penanda ada-tidaknya)
        let form_no = match (b.form_no, b.generator) {
            (Some(_), Some("bap_bastk")) => Some(crate::dokumen_iso::no_register(&s.pool, "bap_bastk").await),
            (Some(_), Some("bap_bapb")) => Some(crate::dokumen_iso::no_register(&s.pool, "bap_bapb").await),
            (Some(_), Some("lampiran_bapb")) => Some(crate::dokumen_iso::no_register(&s.pool, "bap_lampiran").await),
            (x, _) => x.map(String::from),
        };
        m.insert("form_no".into(), json!(form_no.filter(|x| !x.is_empty())));
        m.insert("generator".into(), json!(b.generator));
        match std::fs::metadata(jalur(b)) {
            Ok(md) if md.is_file() => {
                // st_mtime Python = detik epoch pecahan
                let mtime = md
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as f64 + d.subsec_nanos() as f64 / 1e9);
                m.insert("ada".into(), json!(true));
                m.insert("ukuran_kb".into(), json!(bulat1(md.len() as f64 / 1024.0)));
                m.insert("diperbarui".into(), json!(mtime));
            }
            _ => {
                m.insert("ada".into(), json!(false));
                m.insert("ukuran_kb".into(), Value::Null);
                m.insert("diperbarui".into(), Value::Null);
            }
        }
        hasil.push(Value::Object(m));
    }
    Ok(Json(hasil).into_response())
}

fn mime(nama: &str) -> &'static str {
    let ext = nama.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls" => "application/vnd.ms-excel",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc" => "application/msword",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

async fn unduh_berkas(_u: AuthUser, Path(nama): Path<String>) -> Hasil {
    let Some(b) = cari_berkas(&nama) else {
        return galat(StatusCode::NOT_FOUND, "Berkas tidak ditemukan");
    };
    let nm = nama_berkas(b.key);
    let Ok(isi) = std::fs::read(jalur(b)) else {
        return galat(StatusCode::NOT_FOUND, &format!("Berkas '{nm}' belum ada di server"));
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime(nm).to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(nm)),
            // selalu versi terbaru, jangan disimpan peramban/proxy
            (header::CACHE_CONTROL, "no-store, no-cache, must-revalidate, max-age=0".to_string()),
            (header::PRAGMA, "no-cache".to_string()),
            (header::EXPIRES, "0".to_string()),
        ],
        isi,
    )
        .into_response())
}

// ── JSON berurutan (json.dumps Python menjaga urutan kunci kiriman) ────────

/// Nilai JSON yang mempertahankan urutan kunci objek, untuk menulis ulang badan permintaan
/// persis seperti `json.dumps(obj, ensure_ascii=False)`.
#[derive(Debug, Clone)]
pub(crate) enum Urut {
    Null,
    Bool(bool),
    Angka(serde_json::Number),
    Teks(String),
    Daftar(Vec<Urut>),
    Objek(Vec<(String, Urut)>),
}

impl<'de> Deserialize<'de> for Urut {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Urut;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("JSON")
            }
            fn visit_unit<E>(self) -> Result<Urut, E> {
                Ok(Urut::Null)
            }
            fn visit_none<E>(self) -> Result<Urut, E> {
                Ok(Urut::Null)
            }
            fn visit_bool<E>(self, b: bool) -> Result<Urut, E> {
                Ok(Urut::Bool(b))
            }
            fn visit_i64<E>(self, n: i64) -> Result<Urut, E> {
                Ok(Urut::Angka(n.into()))
            }
            fn visit_u64<E>(self, n: u64) -> Result<Urut, E> {
                Ok(Urut::Angka(n.into()))
            }
            fn visit_f64<E>(self, n: f64) -> Result<Urut, E> {
                Ok(serde_json::Number::from_f64(n).map(Urut::Angka).unwrap_or(Urut::Null))
            }
            fn visit_str<E>(self, s: &str) -> Result<Urut, E> {
                Ok(Urut::Teks(s.to_string()))
            }
            fn visit_string<E>(self, s: String) -> Result<Urut, E> {
                Ok(Urut::Teks(s))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Urut, A::Error> {
                let mut v = Vec::new();
                while let Some(x) = a.next_element()? {
                    v.push(x);
                }
                Ok(Urut::Daftar(v))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Urut, A::Error> {
                let mut v: Vec<(String, Urut)> = Vec::new();
                while let Some((k, x)) = a.next_entry::<String, Urut>()? {
                    // dict Python: kunci ganda → nilai terakhir di posisi pertama
                    match v.iter_mut().find(|(kk, _)| *kk == k) {
                        Some(slot) => slot.1 = x,
                        None => v.push((k, x)),
                    }
                }
                Ok(Urut::Objek(v))
            }
        }
        d.deserialize_any(V)
    }
}

impl Urut {
    /// `bool(x)` Python.
    fn benar(&self) -> bool {
        match self {
            Urut::Null => false,
            Urut::Bool(b) => *b,
            Urut::Angka(n) => n.as_f64().is_some_and(|f| f != 0.0),
            Urut::Teks(s) => !s.is_empty(),
            Urut::Daftar(a) => !a.is_empty(),
            Urut::Objek(o) => !o.is_empty(),
        }
    }

    /// `str(x)` Python atas hasil `json.loads` (urutan kunci objek dipertahankan).
    pub(crate) fn str_py(&self) -> String {
        match self {
            Urut::Teks(s) => s.clone(),
            x => x.repr(),
        }
    }

    /// `repr(x)` Python atas hasil `json.loads`.
    pub(crate) fn repr(&self) -> String {
        match self {
            Urut::Null => "None".into(),
            Urut::Bool(true) => "True".into(),
            Urut::Bool(false) => "False".into(),
            Urut::Teks(s) => crate::py::repr_py(&Value::String(s.clone())),
            Urut::Angka(_) => self.dumps(),
            Urut::Daftar(a) => format!("[{}]", a.iter().map(Urut::repr).collect::<Vec<_>>().join(", ")),
            Urut::Objek(o) => format!(
                "{{{}}}",
                o.iter()
                    .map(|(k, v)| format!("{}: {}", crate::py::repr_py(&Value::String(k.clone())), v.repr()))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        }
    }

    /// `json.dumps(x, ensure_ascii=False)`.
    pub(crate) fn dumps(&self) -> String {
        match self {
            Urut::Null => "null".into(),
            Urut::Bool(b) => b.to_string(),
            Urut::Angka(n) => {
                if n.is_f64() {
                    crate::py::repr_float(n.as_f64().unwrap_or(0.0))
                } else {
                    n.to_string()
                }
            }
            Urut::Teks(s) => Value::String(s.clone()).to_string(),
            Urut::Daftar(a) => format!("[{}]", a.iter().map(Urut::dumps).collect::<Vec<_>>().join(", ")),
            Urut::Objek(o) => format!(
                "{{{}}}",
                o.iter().map(|(k, v)| format!("{}: {}", Value::String(k.clone()), v.dumps())).collect::<Vec<_>>().join(", ")
            ),
        }
    }
}

/// `request.get_json()`: JSON rusak → 400 (Flask: Bad Request).
fn badan_urut(b: &Bytes) -> Result<Urut, ApiError> {
    if b.is_empty() {
        return Ok(Urut::Null);
    }
    serde_json::from_slice(b).map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "Bad Request"))
}

// ── Konfigurasi laporan ───────────────────────────────────────────────────

async fn konfigurasi(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let rows = db::semua(
        &s.pool,
        sqlx::query("SELECT kunci, nilai, label, grup, urutan, tipe FROM m_konfigurasi_laporan ORDER BY grup, urutan"),
    )
    .await?;
    let mut grup: Map<String, Value> = Map::new();
    for r in &rows {
        let g = match r.get("grup") {
            Some(Value::String(x)) if !x.is_empty() => x.clone(),
            _ => "Umum".into(),
        };
        if let Value::Array(a) = grup.entry(g).or_insert_with(|| json!([])) {
            a.push(Value::Object(r.clone()));
        }
    }
    Ok(Json(json!({ "grouped": grup, "flat": rows })).into_response())
}

async fn simpan_konfigurasi(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    if d.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Body kosong");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let kunci: Vec<String> = d.keys().cloned().collect();
    let ada: std::collections::HashSet<String> = db::semua_di(
        &mut c,
        sqlx::query("SELECT kunci FROM m_konfigurasi_laporan WHERE kunci = ANY($1)").bind(&kunci),
    )
    .await?
    .iter()
    .filter_map(|r| r.get("kunci").and_then(Value::as_str).map(str::to_string))
    .collect();
    let mut n = 0;
    for (k, v) in &d {
        if !ada.contains(k) {
            continue;
        }
        let nilai = if v.is_null() { None } else { Some(str_py(v)) };
        db::jalankan(
            &mut c,
            sqlx::query("UPDATE m_konfigurasi_laporan SET nilai=$1, updated_at=NOW() WHERE kunci=$2").bind(nilai).bind(k),
        )
        .await?;
        n += 1;
    }
    Ok(Json(json!({ "ok": true, "updated": n, "pesan": format!("{n} konfigurasi berhasil disimpan") })).into_response())
}

// ── Konfigurasi SMTP ──────────────────────────────────────────────────────

async fn email_config(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("superadmin")?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let r = db::satu(&mut c, sqlx::query("SELECT * FROM m_email_config ORDER BY id LIMIT 1")).await?;
    Ok(Json(match r {
        Some(mut m) => {
            // kata sandi tidak pernah dikirim ke peramban
            m.insert("smtp_pass".into(), json!(""));
            Value::Object(m)
        }
        None => json!({}),
    })
    .into_response())
}

async fn simpan_email_config(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    for k in ["smtp_host", "smtp_port", "smtp_user", "from_email"] {
        if !benar(d.get(k)) {
            return galat(StatusCode::BAD_REQUEST, &format!("Field '{k}' wajib diisi"));
        }
    }
    let bawaan_benar = |k: &str| if d.contains_key(k) { benar(d.get(k)) } else { true };
    let (tls, aktif) = (bawaan_benar("use_tls"), bawaan_benar("aktif"));
    let ket = if d.contains_key("keterangan") { sql(d.get("keterangan")) } else { Some(String::new()) };
    let dari = if d.contains_key("from_name") { sql(d.get("from_name")) } else { Some("PUHH&IN ITCI".into()) };
    let port = int_py(d.get("smtp_port")).ok_or_else(galat_500)?.to_string();
    let pass = benar(d.get("smtp_pass")).then(|| sql(d.get("smtp_pass"))).flatten();

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT id FROM m_email_config ORDER BY id LIMIT 1")).await?;
    let mut p = Param::default();
    let (host, port, user) = (p.ikat(sql(d.get("smtp_host"))), p.ikat(Some(port)), p.ikat(sql(d.get("smtp_user"))));
    let q = match ada {
        Some(r) => {
            let sandi = match &pass {
                Some(x) => format!("smtp_pass={},", p.ikat(Some(x.clone()))),
                None => String::new(),
            };
            format!(
                "UPDATE m_email_config SET smtp_host={host},smtp_port={port}::int,smtp_user={user},{sandi}\
                 from_name={},from_email={},use_tls={}::boolean,aktif={}::boolean,keterangan={},updated_at=NOW() WHERE id={}::int",
                p.ikat(dari),
                p.ikat(sql(d.get("from_email"))),
                p.ikat(Some(tls.to_string())),
                p.ikat(Some(aktif.to_string())),
                p.ikat(ket),
                p.ikat(r.get("id").map(str_py)),
            )
        }
        None => {
            if pass.is_none() {
                return galat(StatusCode::BAD_REQUEST, "Password SMTP wajib diisi untuk konfigurasi baru");
            }
            format!(
                "INSERT INTO m_email_config(smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif,keterangan)
                 VALUES({host},{port}::int,{user},{},{},{},{}::boolean,{}::boolean,{})",
                p.ikat(pass),
                p.ikat(dari),
                p.ikat(sql(d.get("from_email"))),
                p.ikat(Some(tls.to_string())),
                p.ikat(Some(aktif.to_string())),
                p.ikat(ket),
            )
        }
    };
    db::jalankan(&mut c, p.kueri(&q)).await?;
    Ok(Json(json!({ "ok": true, "pesan": "Konfigurasi email berhasil disimpan" })).into_response())
}

// ── Style, konten, alias (JSON di m_konfigurasi_laporan) ──────────────────

const DOKUMEN: [&str; 5] = ["lampiran_bapb", "rekap_penjualan", "bap_bastk", "bap_bapb", "rekap_skshhk"];

fn kunci_dok(awalan: &str, doc: &str) -> Result<String, ApiError> {
    if DOKUMEN.contains(&doc) {
        Ok(format!("{awalan}_{doc}"))
    } else {
        Err(ApiError::new(StatusCode::NOT_FOUND, &format!("Tipe template '{doc}' tidak dikenal")))
    }
}

/// Nilai JSON tersimpan; kosong / rusak → `{}`.
async fn baca_json(s: &AppState, kunci: &str) -> Result<Value, ApiError> {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let r = db::satu(&mut c, sqlx::query("SELECT nilai FROM m_konfigurasi_laporan WHERE kunci=$1").bind(kunci)).await?;
    Ok(r.and_then(|b| b.get("nilai").and_then(Value::as_str).map(str::to_string))
        .filter(|t| !t.is_empty())
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .unwrap_or_else(|| json!({})))
}

async fn simpan_json(u: &AuthUser, s: &AppState, kunci: &str, badan: &Bytes, pesan: &str) -> Hasil {
    u.butuh_role("superadmin")?;
    let v = badan_urut(badan)?;
    if !v.benar() {
        return galat(StatusCode::BAD_REQUEST, "Body kosong");
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query("UPDATE m_konfigurasi_laporan SET nilai=$1, updated_at=NOW() WHERE kunci=$2").bind(v.dumps()).bind(kunci),
    )
    .await?;
    Ok(Json(json!({ "ok": true, "pesan": pesan })).into_response())
}

async fn baca_style(_u: AuthUser, State(s): State<AppState>, Path(doc): Path<String>) -> Hasil {
    let k = kunci_dok("style", &doc)?;
    Ok(Json(baca_json(&s, &k).await?).into_response())
}

async fn simpan_style(u: AuthUser, State(s): State<AppState>, Path(doc): Path<String>, b: Bytes) -> Hasil {
    u.butuh_role("superadmin")?;
    let k = kunci_dok("style", &doc)?;
    simpan_json(&u, &s, &k, &b, "Style berhasil disimpan").await
}

async fn baca_konten(_u: AuthUser, State(s): State<AppState>, Path(doc): Path<String>) -> Hasil {
    let k = kunci_dok("content", &doc)?;
    Ok(Json(baca_json(&s, &k).await?).into_response())
}

async fn simpan_konten(u: AuthUser, State(s): State<AppState>, Path(doc): Path<String>, b: Bytes) -> Hasil {
    u.butuh_role("superadmin")?;
    let k = kunci_dok("content", &doc)?;
    simpan_json(&u, &s, &k, &b, "Konten berhasil disimpan").await
}

async fn baca_alias(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    Ok(Json(baca_json(&s, "custom_aliases").await?).into_response())
}

fn nama_alias_sah(k: &str) -> bool {
    let mut c = k.chars();
    c.next().is_some_and(|x| x.is_ascii_alphabetic()) && c.all(|x| x.is_ascii_alphanumeric() || x == '_')
}

async fn simpan_alias(u: AuthUser, State(s): State<AppState>, b: Bytes) -> Hasil {
    u.butuh_role("superadmin")?;
    // request.get_json() or {}
    let v = badan_urut(&b)?;
    let v = if v.benar() { v } else { Urut::Objek(Vec::new()) };
    let Urut::Objek(isi) = &v else {
        return galat(StatusCode::BAD_REQUEST, "Body harus dict {nama: sumber}");
    };
    if let Some((k, _)) = isi.iter().find(|(k, _)| !nama_alias_sah(k)) {
        return galat(StatusCode::BAD_REQUEST, &format!("Nama alias '{k}' tidak valid (hanya huruf/angka/underscore)"));
    }
    let teks = v.dumps();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT kunci FROM m_konfigurasi_laporan WHERE kunci='custom_aliases'")).await?;
    let q = if ada.is_some() {
        "UPDATE m_konfigurasi_laporan SET nilai=$1, updated_at=NOW() WHERE kunci='custom_aliases'"
    } else {
        "INSERT INTO m_konfigurasi_laporan(kunci, nilai, label, grup, urutan, tipe) \
         VALUES('custom_aliases', $1, 'Alias Variabel Custom', 'Template', 99, 'json')"
    };
    db::jalankan(&mut c, sqlx::query(q).bind(teks)).await?;
    let n = isi.len();
    Ok(Json(json!({ "ok": true, "count": n, "pesan": format!("{n} alias disimpan") })).into_response())
}

// ── Variabel templat ──────────────────────────────────────────────────────

/// `VAR_METADATA_BAP` (kategori, tag, deskripsi, contoh) — urutan sama.
pub(crate) fn metadata_bap() -> Vec<(String, String, String, String)> {
    const DASAR: [(&str, &str, &str, &str); 66] = [
        ("Tanggal", "tanggal_text", "Tanggal bhs Indonesia", "10 April 2026"),
        ("Tanggal", "tanggal_angka", "Tanggal angka DD/MM/YYYY", "10/04/2026"),
        ("Tanggal", "tanggal_kata", "Tanggal terbilang lengkap", "Rabu Tanggal Sepuluh Bulan April Tahun Dua Ribu Dua Puluh Enam"),
        ("Tanggal", "nama_hari", "Nama hari", "Rabu"),
        ("Tanggal", "hari_ba", "Tanggal (angka)", "10"),
        ("Tanggal", "bulan_ba", "Bulan (nama)", "April"),
        ("Tanggal", "tahun_ba", "Tahun", "2026"),
        ("Dokumen", "nomor_ba", "Nomor urut BA", "125"),
        ("Dokumen", "nomor_ba_full", "Nomor BA lengkap", "125/BASTK-KB/0804/2026"),
        ("Dokumen", "no_ba", "ID BA (alternatif)", "125-BA-10042026"),
        ("Dokumen", "no_skshhk", "Nomor SKSHHK", "KB.B.2641423"),
        ("Dokumen", "no_dkb", "Nomor DKB", "DKB-2026-0125"),
        ("Dokumen", "po_perjanjian", "Nomor PO / perjanjian", "001/PO/2026"),
        ("Pembeli", "pembeli", "Nama pembeli", "PT. ABC Sentosa"),
        ("Pembeli", "alamat_pembeli", "Alamat pembeli", "Jln. ..."),
        ("Pembeli", "tujuan_pembeli", "Tujuan kirim", "Surabaya"),
        ("Pembeli", "lokasi_bongkar", "Lokasi bongkar", "TPK Sby"),
        ("TPK", "kode_tpk", "Kode TPK", "TPK-ANT-KM0"),
        ("TPK", "nama_tpk", "Nama TPK", "TPK Antara KM 0"),
        ("TTD", "pihak_pertama", "Nama GANISPH (TTD kiri)", "Budi Santoso"),
        ("TTD", "pihak_kedua", "Nama pembeli (TTD kanan)", "Andi Wijaya"),
        ("TTD", "no_reg_ganisph", "No. Register GANISPH", "00123-13/PKB-R/XX/2024"),
        ("TTD", "gm_operasi", "Nama GM Operasi (pimpinan)", "Jurianto"),
        ("TTD", "gm_jabatan", "Jabatan pimpinan", "GM Operasi"),
        ("Total", "total_batang", "Jumlah batang (angka)", "15"),
        ("Total", "total_batang_terbilang", "Jumlah batang (terbilang)", "Lima Belas"),
        ("Total", "total_volume", "Total volume m³ (2 desimal)", "12,35"),
        ("Total", "total_volume_4d", "Total volume m³ (4 desimal)", "12,3456"),
        ("Total", "total_volume_angka", "Total volume polos", "12.35"),
        ("Total", "total_volume_terbilang", "Total volume (terbilang)", "Dua Belas Koma ..."),
        ("Kel. Jenis", "batang_meranti", "Batang Meranti (angka)", "8"),
        ("Kel. Jenis", "batang_meranti_terbilang", "Batang Meranti (terbilang)", "Delapan"),
        ("Kel. Jenis", "volume_meranti", "Volume Meranti (m³, 2d)", "6,12"),
        ("Kel. Jenis", "batang_rc", "Batang Rimba Campuran", "5"),
        ("Kel. Jenis", "batang_rc_terbilang", "Batang RC (terbilang)", "Lima"),
        ("Kel. Jenis", "volume_rc", "Volume RC (m³, 2d)", "4,12"),
        ("Kel. Jenis", "batang_ki", "Batang Kayu Indah", "2"),
        ("Kel. Jenis", "batang_ki_terbilang", "Batang KI (terbilang)", "Dua"),
        ("Kel. Jenis", "volume_ki", "Volume KI (m³, 2d)", "2,12"),
        ("Kel. Diameter", "batang_d10", "Batang Ø 10-19 cm", "3"),
        ("Kel. Diameter", "batang_d10_terbilang", "Batang Ø 10-19 (terbilang)", "Tiga"),
        ("Kel. Diameter", "volume_d10", "Volume Ø 10-19 (m³)", "0,45"),
        ("Kel. Diameter", "batang_d20", "Batang Ø 20-29 cm", "4"),
        ("Kel. Diameter", "batang_d20_terbilang", "Batang Ø 20-29 (terbilang)", "Empat"),
        ("Kel. Diameter", "volume_d20", "Volume Ø 20-29 (m³)", "1,23"),
        ("Kel. Diameter", "batang_d30", "Batang Ø 30-39 cm", "5"),
        ("Kel. Diameter", "batang_d30_terbilang", "Batang Ø 30-39 (terbilang)", "Lima"),
        ("Kel. Diameter", "volume_d30", "Volume Ø 30-39 (m³)", "2,67"),
        ("Kel. Diameter", "batang_d40", "Batang Ø 40-49 cm", "2"),
        ("Kel. Diameter", "batang_d40_terbilang", "Batang Ø 40-49 (terbilang)", "Dua"),
        ("Kel. Diameter", "volume_d40", "Volume Ø 40-49 (m³)", "3,15"),
        ("Kel. Diameter", "batang_d50", "Batang Ø 50-59 cm", "1"),
        ("Kel. Diameter", "batang_d50_terbilang", "Batang Ø 50-59 (terbilang)", "Satu"),
        ("Kel. Diameter", "volume_d50", "Volume Ø 50-59 (m³)", "2,45"),
        ("Kel. Diameter", "batang_d60", "Batang Ø ≥ 60 (Up)", "0"),
        ("Kel. Diameter", "batang_d60_terbilang", "Batang Ø ≥ 60 (terbilang)", "Nol"),
        ("Kel. Diameter", "volume_d60", "Volume Ø ≥ 60 (m³)", "0,00"),
        // pelengkap agar ukuran larik pas; disaring di bawah
        ("", "", "", ""), ("", "", "", ""), ("", "", "", ""), ("", "", "", ""), ("", "", "", ""),
        ("", "", "", ""), ("", "", "", ""), ("", "", "", ""), ("", "", "", ""),
    ];
    let mut v: Vec<(String, String, String, String)> = DASAR
        .iter()
        .filter(|x| !x.0.is_empty())
        .map(|(a, b, c, d)| (a.to_string(), b.to_string(), c.to_string(), d.to_string()))
        .collect();
    let kat = "Custom (Jenis × Diameter)";
    for (jk, jl) in [("meranti", "Meranti"), ("rc", "Rimba Campuran"), ("ki", "Kayu Indah")] {
        for (dk, dl) in [("d10", "Ø 10-19"), ("d20", "Ø 20-29"), ("d30", "Ø 30-39"), ("d40", "Ø 40-49"), ("d50", "Ø 50-59"), ("d60", "Ø ≥ 60")] {
            let mut tambah = |t: String, d: String, c: &str| v.push((kat.into(), t, d, c.into()));
            tambah(format!("batang_{jk}_{dk}"), format!("Batang {jl} {dl} (angka)"), "0");
            tambah(format!("batang_{jk}_{dk}_terbilang"), format!("Batang {jl} {dl} (terbilang)"), "Nol");
            tambah(format!("volume_{jk}_{dk}"), format!("Volume {jl} {dl} (m³, 2d)"), "0,00");
            tambah(format!("volume_{jk}_{dk}_4d"), format!("Volume {jl} {dl} (m³, 4d)"), "0,0000");
        }
    }
    v
}

async fn metadata_variabel(_u: AuthUser) -> Hasil {
    let mut kategori: Vec<String> = Vec::new();
    let mut grup: Map<String, Value> = Map::new();
    for (kat, tag, desc, contoh) in metadata_bap() {
        if !kategori.contains(&kat) {
            kategori.push(kat.clone());
        }
        if let Value::Array(a) = grup.entry(kat).or_insert_with(|| json!([])) {
            a.push(json!({ "tag": format!("{{{{ {tag} }}}}"), "name": tag, "desc": desc, "contoh": contoh }));
        }
    }
    let field = |tag: &str, desc: &str| json!({ "tag": tag, "desc": desc });
    Ok(Json(json!({
        "kategori": kategori,
        "variables": grup,
        "loops": [{
            "name": "batang",
            "syntax_start": "{%tr for b in batang %}",
            "syntax_end": "{%tr endfor %}",
            "fields": [
                field("{{ b.no }}", "No urut"),
                field("{{ b.id_barcode }}", "ID Barcode"),
                field("{{ b.jenis }}", "Jenis kayu"),
                field("{{ b.kelompok }}", "Kelompok jenis"),
                field("{{ b.panjang_m }}", "Panjang (m)"),
                field("{{ b.dp }}", "Ø pangkal (cm)"),
                field("{{ b.du }}", "Ø ujung (cm)"),
                field("{{ b.dr }}", "Ø rata (cm)"),
                field("{{ b.volume }}", "Volume (m³, 2d)"),
                field("{{ b.volume_4d }}", "Volume (m³, 4d)"),
                field("{{ b.keterangan }}", "Keterangan"),
            ],
        }],
    }))
    .into_response())
}

async fn pratinjau_variabel(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    if !crate::akses::boleh(&s.pool, &u, "laporan").await? {
        return galat(StatusCode::FORBIDDEN, "Akses ke modul ini dibatasi superadmin.");
    }
    let no_ba = a.get("no_ba").map(|x| x.trim().to_string()).unwrap_or_default();
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    // tanggal_ba sebagai teks = str(date) Python
    let q = if no_ba.is_empty() {
        sqlx::query("SELECT *, tanggal_ba::text AS _tgl FROM t_berita_acara ORDER BY tanggal_ba DESC, id DESC LIMIT 1")
    } else {
        sqlx::query("SELECT *, tanggal_ba::text AS _tgl FROM t_berita_acara WHERE no_ba=$1").bind(no_ba)
    };
    let Some(mut ba) = db::satu(&mut c, q).await? else {
        return galat(StatusCode::NOT_FOUND, "Tidak ada BA tersedia untuk preview");
    };
    let gm = db::satu(
        &mut c,
        sqlx::query("SELECT nama, jabatan FROM m_petugas WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1"),
    )
    .await?;
    drop(c);
    let tgl = match ba.remove("_tgl") {
        Some(Value::String(t)) => t,
        _ => "None".into(),
    };
    let (batang, sk, tpk, _) = data_bap(&s, &ba).await?;

    // ba.get(k, bawaan) Python
    let dari_ba = |k: &str, bawaan: Value| ba.get(k).cloned().unwrap_or(bawaan);
    let dari = |m: &Option<Baris>, k: &str, bawaan: &str| match m {
        Some(x) => x.get(k).cloned().unwrap_or(Value::Null),
        None => json!(bawaan),
    };
    let mut common = Map::new();
    common.insert("no_ba".into(), dari_ba("no_ba", Value::Null));
    common.insert("nomor_ba".into(), dari_ba("nomor_ba", dari_ba("no_ba", Value::Null)));
    common.insert("tanggal_ba".into(), json!(tgl));
    common.insert("no_skshhk".into(), dari(&sk, "no_skshhk", "-"));
    common.insert("no_dkb".into(), dari(&sk, "no_dkb", "-"));
    common.insert("pembeli".into(), dari(&sk, "pembeli", ""));
    common.insert("po_perjanjian".into(), dari(&sk, "po_perjanjian", "-"));
    common.insert("kode_tpk".into(), dari_ba("kode_tpk", json!("")));
    common.insert(
        "nama_tpk".into(),
        match &tpk {
            Some(t) => t.get("nama_tpk").cloned().unwrap_or(Value::Null),
            None => dari_ba("kode_tpk", json!("TPK Antara KM 0")),
        },
    );
    common.insert("pihak_pertama".into(), dari_ba("pihak_pertama", Value::Null));
    common.insert("pihak_kedua".into(), dari_ba("pihak_kedua", Value::Null));
    common.insert("no_reg_ganisph".into(), dari_ba("keterangan", json!("")));
    common.insert("gm_operasi".into(), dari(&gm, "nama", "-"));
    common.insert("gm_jabatan".into(), dari(&gm, "jabatan", "-"));
    for k in ["alamat_pembeli", "lokasi_bongkar", "tujuan_pembeli"] {
        common.insert(k.into(), dari_ba(k, Value::Null));
    }
    let jumlah = batang.len();
    common.insert("batang".into(), Value::Array(batang.into_iter().map(Value::Object).collect()));

    let mut nilai: Map<String, Value> = konteks_bertipe(&s, &common, true).await.into_iter().collect();
    // nilai yang di Python diteruskan apa adanya dari data (None tetap null)
    for k in [
        "no_skshhk", "no_dkb", "pembeli", "alamat_pembeli", "lokasi_bongkar", "kode_tpk", "nama_tpk",
        "pihak_pertama", "pihak_kedua", "no_reg_ganisph", "gm_operasi", "gm_jabatan",
    ] {
        nilai.insert(k.into(), common.get(k).cloned().unwrap_or(Value::Null));
    }
    let tujuan = common.get("tujuan_pembeli").filter(|v| benar(Some(v))).or_else(|| common.get("lokasi_bongkar"));
    nilai.insert("tujuan_pembeli".into(), tujuan.cloned().unwrap_or(Value::Null));
    for k in ["nomor_ba_full:nomor_ba", "no_ba:no_ba"] {
        let (kunci, sumber) = k.split_once(':').unwrap_or((k, k));
        if let Some(v) = common.get(sumber).filter(|v| benar(Some(v))) {
            nilai.insert(kunci.into(), v.clone());
        }
    }
    Ok(Json(json!({
        "no_ba": ba.get("no_ba"),
        "tanggal_ba": tgl,
        "values": nilai,
        "jumlah_batang": jumlah,
    }))
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kunci_berkas() {
        assert_eq!(cari_berkas("lmkb__LMKB_KM88.xlsx").unwrap().key, "lmkb/LMKB_KM88.xlsx");
        assert_eq!(cari_berkas("BAP_BAPB.docx").unwrap().key, "bap/BAP_BAPB.docx");
        assert!(cari_berkas("../.env").is_none());
        assert!(cari_berkas("x__..__.env").is_none());
    }

    #[test]
    fn dumps_menjaga_urutan() {
        let v: Urut = serde_json::from_str(r#"{"b":1,"a":[1.0,"é\n",null,true],"c":{"z":2,"y":1.5}}"#).unwrap();
        assert_eq!(v.dumps(), "{\"b\": 1, \"a\": [1.0, \"é\\n\", null, true], \"c\": {\"z\": 2, \"y\": 1.5}}");
    }

    #[test]
    fn alias_sah() {
        assert!(nama_alias_sah("total_btg_10d"));
        assert!(!nama_alias_sah("1abc"));
        assert!(!nama_alias_sah("a-b"));
        assert!(!nama_alias_sah(""));
    }

    #[test]
    fn metadata_lengkap() {
        assert_eq!(metadata_bap().len(), 57 + 72);
    }
}

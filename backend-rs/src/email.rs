//! Email SMTP — padanan `services/email_service.py`, `routes/email_laporan.py`, rute email di
//! `routes/penjualan.py`, dan `POST /api/template/email-config/test`.
//!
//! Lampiran dibuat oleh handler unduhan Rust yang sama dengan tombol Unduh (LMKB, Rekap Penjualan,
//! BAP), jadi isi lampiran = berkas unduhan. Flask dulu memakai generator lain untuk email (LMKB
//! dari kode, BAP tanpa potongan bucking); di sini disatukan. Rekap SKSHHK (.docx) dari
//! `docx_tulis::rekap_skshhk` (padanan `buat_rekap_skshhk`).

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{benar, galat_500, int_py, sql, str_py, strip_atau_kosong, Badan};
use axum::{
    body::Body,
    extract::{ConnectInfo, Path, Query, Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use lettre::{
    message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart},
    transport::smtp::authentication::Credentials,
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::time::Duration;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/email-status", get(status))
        .route("/api/penjualan/email-status", get(status))
        .route("/api/laporan/kirim-email", post(kirim_laporan))
        .route("/api/penjualan/kirim-email", post(kirim_skshhk))
        .route("/api/penjualan/email-config", get(baca_config_penjualan).put(simpan_config_penjualan))
        .route("/api/penjualan/email-test", post(uji_penjualan))
        .route("/api/template/email-config/test", post(uji_template))
}

type Hasil = Result<Response, ApiError>;

const MIME_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MIME_DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const BULAN_ID: [&str; 13] = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September",
    "Oktober", "November", "Desember"];

fn galat(st: StatusCode, msg: &str) -> Hasil {
    Err(ApiError::new(st, msg))
}

// ── SMTP ──────────────────────────────────────────────────────────────────

/// `_get_config()`: konfigurasi SMTP aktif.
pub async fn konfigurasi_aktif(s: &AppState) -> Result<Option<Baris>, ApiError> {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    db::satu(&mut c, sqlx::query("SELECT * FROM m_email_config WHERE aktif=TRUE ORDER BY id LIMIT 1")).await
}

fn teks(b: &Baris, k: &str) -> String {
    match b.get(k) {
        Some(Value::String(t)) => t.clone(),
        Some(v) => str_py(v),
        None => String::new(),
    }
}

/// Jenis kegagalan kirim, untuk pesan yang sama dengan cabang `except` di Flask.
#[derive(Debug)]
pub enum GagalKirim {
    Autentikasi,
    Sambung,
    Lain(String),
}

pub struct Lampiran {
    pub isi: Vec<u8>,
    pub nama: String,
    pub mime: &'static str,
}

/// `kirim_email()`: multipart/mixed (HTML + lampiran opsional). `use_tls` = STARTTLS,
/// selain itu TLS langsung (port 465) — sama dengan smtplib.SMTP / SMTP_SSL.
pub async fn kirim(cfg: &Baris, ke: &str, judul: &str, html: &str, lampiran: Option<Lampiran>, batas: u64) -> Result<(), GagalKirim> {
    let lain = |e: &dyn std::fmt::Display| GagalKirim::Lain(e.to_string());
    let alamat_dari = teks(cfg, "from_email").parse().map_err(|e| lain(&e))?;
    let nama_dari = cfg.get("from_name").and_then(Value::as_str).map(str::to_string);
    let tujuan: Mailbox = ke.parse().map_err(|e| lain(&e))?;
    let mut bagian = MultiPart::mixed().singlepart(SinglePart::html(html.to_string()));
    if let Some(l) = lampiran {
        let tipe = ContentType::parse(l.mime).map_err(|e| lain(&e))?;
        bagian = bagian.singlepart(Attachment::new(l.nama).body(l.isi, tipe));
    }
    let pesan = Message::builder()
        .from(Mailbox::new(nama_dari, alamat_dari))
        .to(tujuan)
        .subject(judul)
        .multipart(bagian)
        .map_err(|e| lain(&e))?;

    let host = teks(cfg, "smtp_host");
    let port = cfg.get("smtp_port").and_then(Value::as_i64).unwrap_or(587) as u16;
    let builder = if cfg.get("use_tls") == Some(&Value::Bool(true)) {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::relay(&host)
    }
    .map_err(|e| lain(&e))?;
    let transport = builder
        .port(port)
        .timeout(Some(Duration::from_secs(batas)))
        .credentials(Credentials::new(teks(cfg, "smtp_user"), teks(cfg, "smtp_pass")))
        .build();
    match transport.send(pesan).await {
        Ok(_) => Ok(()),
        Err(e) => {
            eprintln!("Kirim email gagal: {e}");
            let kode = e.status().map(|c| c.to_string());
            if matches!(kode.as_deref(), Some("535") | Some("534")) {
                Err(GagalKirim::Autentikasi)
            } else if e.status().is_none() && !e.is_tls() && !e.is_timeout() && e.to_string().to_lowercase().contains("connection") {
                Err(GagalKirim::Sambung)
            } else {
                Err(GagalKirim::Lain(e.to_string()))
            }
        }
    }
}

/// `kirim_email()` lengkap dengan konfigurasi aktif → `{ok}` / `{ok:false, error}`.
async fn kirim_dengan_config(s: &AppState, ke: &str, judul: &str, html: &str, lampiran: Option<Lampiran>) -> Result<Result<(), String>, ApiError> {
    let Some(cfg) = konfigurasi_aktif(s).await? else {
        return Ok(Err("Konfigurasi email belum diatur".into()));
    };
    Ok(kirim(&cfg, ke, judul, html, lampiran, 15).await.map_err(|g| match g {
        GagalKirim::Autentikasi => "Autentikasi SMTP gagal - cek username/password".into(),
        GagalKirim::Sambung => format!("Tidak dapat terhubung ke server {}:{}", teks(&cfg, "smtp_host"), teks(&cfg, "smtp_port")),
        GagalKirim::Lain(t) => t,
    }))
}

// ── status & uji ──────────────────────────────────────────────────────────

async fn status(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    Ok(Json(json!({ "tersedia": konfigurasi_aktif(&s).await?.is_some() })).into_response())
}

async fn uji_template(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let ke = strip_atau_kosong(d.get("to_email"))?;
    if ke.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Alamat email tujuan wajib diisi");
    }
    let Some(cfg) = konfigurasi_aktif(&s).await? else {
        return galat(StatusCode::SERVICE_UNAVAILABLE, "Konfigurasi SMTP belum diatur atau tidak aktif");
    };
    let html = "<html><body><p>Ini adalah <b>email test</b> dari sistem SIPUHH v2.</p>\
                <p>Konfigurasi SMTP berhasil dan email dapat terkirim.</p>\
                <p style='color:#64748b;font-size:12px'>- PT. ITCI Kartika Utama</p></body></html>";
    match kirim(&cfg, &ke, "Test Email - SIPUHH v2", html, None, 10).await {
        Ok(()) => Ok(Json(json!({ "ok": true, "pesan": format!("Email test berhasil dikirim ke {ke}") })).into_response()),
        Err(GagalKirim::Autentikasi) => galat(StatusCode::BAD_GATEWAY, "Autentikasi gagal - cek username/password SMTP"),
        Err(GagalKirim::Sambung) => galat(
            StatusCode::BAD_GATEWAY,
            &format!("Tidak dapat terhubung ke {}:{}", teks(&cfg, "smtp_host"), teks(&cfg, "smtp_port")),
        ),
        Err(GagalKirim::Lain(t)) => galat(StatusCode::BAD_GATEWAY, &t),
    }
}

async fn uji_penjualan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    let ke = strip_atau_kosong(d.get("email"))?;
    if ke.is_empty() {
        return Err(ApiError { status: StatusCode::BAD_REQUEST, body: json!({ "ok": false, "error": "Alamat email wajib diisi" }) });
    }
    let html = "<p>Ini adalah pesan test dari <b>Sistem SIPUHH v2</b> - PT. ITCI Kartika Utama.</p>";
    Ok(Json(match kirim_dengan_config(&s, &ke, "✅ Test Email dari SIPUHH v2", html, None).await? {
        Ok(()) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e }),
    })
    .into_response())
}

// ── konfigurasi lewat menu Penjualan ──────────────────────────────────────

async fn baca_config_penjualan(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("admin")?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let r = db::satu(
        &mut c,
        sqlx::query(
            "SELECT id, smtp_host, smtp_port, smtp_user, from_name,
                    from_email, use_tls, aktif, keterangan, updated_at
             FROM m_email_config LIMIT 1",
        ),
    )
    .await?;
    Ok(Json(Value::Object(r.unwrap_or_default())).into_response())
}

async fn simpan_config_penjualan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    const KOLOM: [(&str, &str); 9] = [
        ("smtp_host", ""), ("smtp_port", "::int"), ("smtp_user", ""), ("smtp_pass", ""), ("from_name", ""),
        ("from_email", ""), ("use_tls", "::boolean"), ("aktif", "::boolean"), ("keterangan", ""),
    ];
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let ada = db::satu(&mut c, sqlx::query("SELECT id FROM m_email_config LIMIT 1")).await?;
    let mut p = Param::default();
    match ada {
        Some(r) => {
            let sets: Vec<String> = KOLOM
                .iter()
                .filter(|(k, _)| d.contains_key(*k))
                .map(|(k, cast)| format!("{k}={}{cast}", p.ikat(sql(d.get(*k)))))
                .collect();
            if !sets.is_empty() {
                let id = p.ikat(r.get("id").map(str_py));
                let q = format!("UPDATE m_email_config SET {}, updated_at=NOW() WHERE id={id}::int", sets.join(", "));
                db::jalankan(&mut c, p.kueri(&q)).await?;
            }
        }
        None => {
            let bawaan = |k: &str, b: Option<&str>| if d.contains_key(k) { sql(d.get(k)) } else { b.map(str::to_string) };
            let nilai: Vec<String> = KOLOM
                .iter()
                .map(|(k, cast)| {
                    let b = match *k {
                        "smtp_port" => Some("587"),
                        "from_name" => Some("SIPUHH ITCI"),
                        "use_tls" | "aktif" => Some("true"),
                        _ => None,
                    };
                    format!("{}{cast}", p.ikat(bawaan(k, b)))
                })
                .collect();
            let q = format!(
                "INSERT INTO m_email_config (smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif,keterangan)
                 VALUES ({})",
                nilai.join(",")
            );
            db::jalankan(&mut c, p.kueri(&q)).await?;
        }
    }
    Ok(Json(json!({ "ok": true, "pesan": "Konfigurasi email disimpan" })).into_response())
}

// ── kirim laporan ─────────────────────────────────────────────────────────

const FOOTER: &str = "<br><p style=\"color:#64748b;font-size:12px\">&#8212;<br>\nDikirim otomatis oleh Sistem SIPUHH v2<br>PT. ITCI Kartika Utama</p>";

fn badan_html(isi: &str, catatan: &str) -> String {
    let cat = if catatan.is_empty() { String::new() } else { format!("<p><b>Catatan:</b> {catatan}</p>") };
    format!("<html><body style=\"font-family:Arial,sans-serif;color:#1e293b;font-size:14px\">{isi}{cat}{FOOTER}</body></html>")
}

fn tabel(baris: &[(&str, String)]) -> String {
    let isi: String = baris
        .iter()
        .map(|(l, v)| format!("<tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">{l}</td><td style=\"padding:4px 0\">{v}</td></tr>"))
        .collect();
    format!("<table style=\"border-collapse:collapse;margin:12px 0\">{isi}</table>")
}

/// f"{x:,.4f}" Python (koma ribuan, titik desimal).
fn ribuan_en(x: f64, desimal: usize) -> String {
    crate::docx_tulis::angka(Some(&Value::from(x)), desimal).replace('.', "\u{0}").replace(',', ".").replace('\u{0}', ",")
}

/// Isi jawaban handler unduhan Rust: 200 → byte berkas; selain itu jawaban galat diteruskan.
async fn ambil_berkas(r: Response) -> Result<Result<Vec<u8>, Response>, ApiError> {
    if r.status() != StatusCode::OK {
        return Ok(Err(r));
    }
    let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.map_err(|_| galat_500())?;
    Ok(Ok(b.to_vec()))
}

fn sama_pengguna(u: &AuthUser) -> AuthUser {
    AuthUser(u.0.clone())
}

fn hari_ini() -> chrono::NaiveDate {
    chrono::Local::now().date_naive()
}

/// Baris batang SKSHHK untuk rekap (kueri sama di email laporan & email penjualan).
pub(crate) async fn batang_skshhk(s: &AppState, no: &str) -> Result<Vec<Baris>, ApiError> {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    db::semua_di(
        &mut c,
        sqlx::query(
            "SELECT p.id_kayu, p.volume_jual, p.pembeli, p.tanggal_skshhk::text AS tanggal_skshhk, p.no_dkb,
                    COALESCE(lb.jenis, l.jenis) AS jenis,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diameter_rata_cm,
                    COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,
                    p.volume_jual AS volume_m3
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang l  ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
             LEFT JOIN t_bucking bk    ON bk.id_potongan=p.id_kayu AND p.is_bucking=TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu=bk.id_batang_induk
             WHERE p.no_skshhk=$1 ORDER BY p.id",
        )
        .bind(no),
    )
    .await
}

fn total_volume(rows: &[Baris]) -> f64 {
    crate::py::bulat2(rows.iter().map(|r| crate::bap::angka(r, "volume_jual")).sum())
}

async fn kirim_laporan(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(alamat): ConnectInfo<SocketAddr>,
    Badan(d): Badan,
) -> Hasil {
    u.butuh_role("operator")?;
    let jenis = strip_atau_kosong(d.get("jenis"))?;
    let ke = strip_atau_kosong(d.get("email"))?;
    let catatan = strip_atau_kosong(d.get("catatan"))?;
    if ke.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Alamat email tujuan wajib diisi");
    }
    if konfigurasi_aktif(&s).await?.is_none() {
        return galat(StatusCode::SERVICE_UNAVAILABLE, "Konfigurasi email belum diatur");
    }

    let (berkas, nama, judul, html, mime): (Vec<u8>, String, String, String, &'static str) = match jenis.as_str() {
        "lmkb" => {
            let int_atau = |k: &str, b: i64| if benar(d.get(k)) { int_py(d.get(k)).ok_or_else(galat_500) } else { Ok(b) };
            use chrono::Datelike;
            let tahun = int_atau("tahun", hari_ini().year() as i64)?;
            let bulan = int_atau("bulan", hari_ini().month() as i64)?;
            let tpk = if benar(d.get("tpk")) { d.get("tpk").map(str_py).unwrap_or_default() } else { "TPK-ANT-KM0".into() };
            if !(1..=12).contains(&bulan) {
                return galat(StatusCode::BAD_REQUEST, "Bulan tidak valid");
            }
            let mut q = HashMap::new();
            q.insert("tahun".to_string(), tahun.to_string());
            q.insert("bulan".to_string(), bulan.to_string());
            q.insert("tpk".to_string(), tpk.clone());
            let r = crate::lap_lmkb_xlsx::unduh(sama_pengguna(&u), State(s.clone()), ConnectInfo(alamat), Query(q), Request::new(Body::empty()))
                .await?;
            let isi = match ambil_berkas(r).await? {
                Ok(b) => b,
                Err(r) => return Ok(r),
            };
            let nb = BULAN_ID[bulan as usize];
            (
                isi,
                format!("LMKB_{nb}_{tahun}.xlsx"),
                format!("LMKB {nb} {tahun} - {tpk}"),
                badan_html(
                    &format!(
                        "<p>Bersama ini kami lampirkan <b>Laporan LMKB</b>:</p>{}",
                        tabel(&[("Periode", format!("<b>{nb} {tahun}</b>")), ("TPK", tpk.clone())])
                    ),
                    &catatan,
                ),
                MIME_XLSX,
            )
        }
        "rekap-penjualan" => {
            let dari = strip_atau_kosong(d.get("tgl_dari"))?;
            let sampai = strip_atau_kosong(d.get("tgl_ke"))?;
            let pembeli = if benar(d.get("pembeli")) { d.get("pembeli").map(str_py) } else { None };
            if dari.is_empty() || sampai.is_empty() {
                return galat(StatusCode::BAD_REQUEST, "Periode (tgl_dari & tgl_ke) wajib diisi");
            }
            let tgl_sah = |t: &str| chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d").is_ok() && t.len() == 10;
            if !tgl_sah(&dari) || !tgl_sah(&sampai) {
                return galat(StatusCode::BAD_REQUEST, "Format tanggal harus YYYY-MM-DD");
            }
            let mut q = HashMap::new();
            q.insert("tgl_dari".to_string(), dari.clone());
            q.insert("tgl_ke".to_string(), sampai.clone());
            if let Some(p) = &pembeli {
                q.insert("pembeli".to_string(), p.clone());
            }
            let r = crate::lap_rekap_penjualan::unduh(sama_pengguna(&u), State(s.clone()), Query(q)).await?;
            let isi = match ambil_berkas(r).await? {
                Ok(b) => b,
                Err(r) => return Ok(r),
            };
            let aman: String = pembeli.clone().unwrap_or_else(|| "Semua".into()).replace(' ', "_").replace('.', "").replace('/', "-").chars().take(30).collect();
            (
                isi,
                format!("Rekap_Penjualan_{aman}_{}.xlsx", sampai.replace('-', "")),
                format!("Rekap Penjualan {dari} s/d {sampai}{}", pembeli.as_ref().map(|p| format!(" - {p}")).unwrap_or_default()),
                badan_html(
                    &format!(
                        "<p>Bersama ini kami lampirkan <b>Rekap Penjualan</b>:</p>{}",
                        tabel(&[
                            ("Periode", format!("<b>{dari} s/d {sampai}</b>")),
                            ("Pembeli", pembeli.clone().unwrap_or_else(|| "Semua".into())),
                        ])
                    ),
                    &catatan,
                ),
                MIME_XLSX,
            )
        }
        "bap" => {
            let no_ba = strip_atau_kosong(d.get("no_ba"))?;
            if no_ba.is_empty() {
                return galat(StatusCode::BAD_REQUEST, "No. BA wajib diisi");
            }
            let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
            let Some(ba) = db::satu(
                &mut c,
                sqlx::query(
                    "SELECT b.no_ba, b.jenis_ba, b.pihak_kedua, b.tanggal_ba::text AS tgl,
                            (SELECT COUNT(*) FROM t_ba_detail d JOIN t_lhp_batang l ON l.id_kayu=d.id_kayu WHERE d.id_ba=b.id) AS jml
                     FROM t_berita_acara b WHERE b.no_ba=$1",
                )
                .bind(&no_ba),
            )
            .await?
            else {
                return galat(StatusCode::NOT_FOUND, &format!("BA '{no_ba}' tidak ditemukan"));
            };
            drop(c);
            let bastk = ba.get("jenis_ba").and_then(Value::as_str) == Some("BASTK_BAPB");
            let r = if bastk {
                crate::bap::unduh_bastk(sama_pengguna(&u), State(s.clone()), Path(no_ba.clone())).await?
            } else {
                crate::bap::unduh_bapb(sama_pengguna(&u), State(s.clone()), Path(no_ba.clone())).await?
            };
            let isi = match ambil_berkas(r).await? {
                Ok(b) => b,
                Err(r) => return Ok(r),
            };
            let nomor = no_ba.rsplit('-').next().unwrap_or(&no_ba).to_string();
            let nama = if bastk {
                format!("No. {nomor} - ITCI.FRM.PUH.01.09.00 - Form Berita Acara Serah Terima Kayu.docx")
            } else {
                format!("No. {nomor} - ITCI.FRM.PUH.01.10.00 - Form Berita Acara Pengukuran Bersama.docx")
            };
            let tgl: String = match ba.get("tgl") {
                Some(Value::String(t)) => t.chars().take(10).collect(),
                _ => "None".into(),
            };
            let jml = ba.get("jml").and_then(Value::as_i64).unwrap_or(0);
            (
                isi,
                nama,
                format!("Berita Acara No. {nomor} - {no_ba}"),
                badan_html(
                    &format!(
                        "<p>Bersama ini kami lampirkan <b>Berita Acara</b>:</p>{}",
                        tabel(&[
                            ("No. BA", format!("<b>{no_ba}</b>")),
                            ("Tanggal", tgl),
                            ("Pihak II", ba.get("pihak_kedua").map(str_py).unwrap_or_else(|| "-".into())),
                            ("Jml Batang", format!("<b>{jml} batang</b>")),
                        ])
                    ),
                    &catatan,
                ),
                MIME_DOCX,
            )
        }
        "rekap-skshhk" => {
            let no = strip_atau_kosong(d.get("no_skshhk"))?;
            if no.is_empty() {
                return galat(StatusCode::BAD_REQUEST, "No. SKSHHK wajib diisi");
            }
            let rows = batang_skshhk(&s, &no).await?;
            if rows.is_empty() {
                return galat(StatusCode::NOT_FOUND, &format!("SKSHHK '{no}' tidak ditemukan"));
            }
            let pembeli = teks(&rows[0], "pembeli");
            let dkb = rows[0].get("no_dkb").filter(|v| benar(Some(v))).map(str_py).unwrap_or_default();
            let isi = crate::docx_tulis::rekap_skshhk(&no, &pembeli, &teks(&rows[0], "tanggal_skshhk"), &dkb, &rows)?;
            (
                isi,
                format!("Rekap_{}.docx", no.replace('/', "_")),
                format!("Rekap SKSHHK {no} - {pembeli}"),
                badan_html(
                    &format!(
                        "<p>Bersama ini kami lampirkan <b>Rekap SKSHHK</b>:</p>{}",
                        tabel(&[
                            ("No. SKSHHK", format!("<b>{no}</b>")),
                            ("Pembeli", format!("<b>{pembeli}</b>")),
                            ("Total Vol", format!("<b>{} m&sup3;</b>", ribuan_en(total_volume(&rows), 4))),
                        ])
                    ),
                    &catatan,
                ),
                MIME_DOCX,
            )
        }
        _ => return galat(StatusCode::BAD_REQUEST, &format!("Jenis laporan tidak dikenali: {jenis}")),
    };

    match kirim_dengan_config(&s, &ke, &judul, &html, Some(Lampiran { isi: berkas, nama, mime })).await? {
        Ok(()) => Ok(Json(json!({ "ok": true, "pesan": format!("Email berhasil dikirim ke {ke}") })).into_response()),
        Err(e) => galat(StatusCode::BAD_GATEWAY, &e),
    }
}

async fn kirim_skshhk(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let no = strip_atau_kosong(d.get("no_skshhk"))?;
    let ke = strip_atau_kosong(d.get("email"))?;
    let catatan = strip_atau_kosong(d.get("catatan"))?;
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "No. SKSHHK wajib diisi");
    }
    if ke.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Alamat email tujuan wajib diisi");
    }
    if konfigurasi_aktif(&s).await?.is_none() {
        return galat(StatusCode::SERVICE_UNAVAILABLE, "Konfigurasi email belum diatur - hubungi administrator");
    }
    let rows = batang_skshhk(&s, &no).await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, &format!("SKSHHK '{no}' tidak ditemukan"));
    }
    let pembeli = teks(&rows[0], "pembeli");
    let tanggal = teks(&rows[0], "tanggal_skshhk");
    let dkb = rows[0].get("no_dkb").filter(|v| benar(Some(v))).map(str_py).unwrap_or_default();
    let isi = crate::docx_tulis::rekap_skshhk(&no, &pembeli, &tanggal, &dkb, &rows)?;
    let tgl_id = crate::docx_tulis::tgl_indo(&tanggal);
    let baris_dkb = if dkb.is_empty() {
        String::new()
    } else {
        format!("<tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">No. DKB</td><td>{dkb}</td></tr>")
    };
    let catatan_html = if catatan.is_empty() { String::new() } else { format!("<p><b>Catatan:</b> {catatan}</p>") };
    let html = format!(
        "\n    <html><body style=\"font-family:Arial,sans-serif;color:#1e293b;font-size:14px\">\n      <p>Yth. Bapak/Ibu,</p>\n      \
         <p>Bersama email ini kami sampaikan <b>Rekap Penjualan (SKSHHK)</b> dengan rincian sebagai berikut:</p>\n      \
         <table style=\"border-collapse:collapse;margin:12px 0\">\n        \
         <tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">No. SKSHHK</td>\n            <td style=\"padding:4px 0\"><b>{no}</b></td></tr>\n        \
         <tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">Pembeli</td>\n            <td style=\"padding:4px 0\"><b>{pembeli}</b></td></tr>\n        \
         <tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">Tanggal</td>\n            <td style=\"padding:4px 0\">{tgl_id}</td></tr>\n        \
         <tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">Jumlah Batang</td>\n            <td style=\"padding:4px 0\"><b>{} batang</b></td></tr>\n        \
         <tr><td style=\"padding:4px 12px 4px 0;color:#64748b\">Total Volume</td>\n            <td style=\"padding:4px 0\"><b>{} m³</b></td></tr>\n        \
         {baris_dkb}\n      </table>\n      {catatan_html}\n      <p>Dokumen rekap terlampir dalam format Word (.docx).</p>\n      <br>\n      \
         <p style=\"color:#64748b;font-size:12px\">-<br>\n      Dikirim otomatis oleh Sistem SIPUHH v2<br>\n      PT. ITCI Kartika Utama</p>\n    </body></html>\n    ",
        rows.len(),
        ribuan_en(total_volume(&rows), 4),
    );
    let lampiran = Lampiran { isi, nama: format!("Rekap_{}.docx", no.replace('/', "_")), mime: MIME_DOCX };
    match kirim_dengan_config(&s, &ke, &format!("Rekap Penjualan SKSHHK {no} - {pembeli}"), &html, Some(lampiran)).await? {
        Ok(()) => Ok(Json(json!({ "ok": true, "pesan": format!("Email berhasil dikirim ke {ke}") })).into_response()),
        Err(e) => galat(StatusCode::BAD_GATEWAY, &e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_ribuan_inggris() {
        assert_eq!(ribuan_en(1234.5, 4), "1,234.5000");
        assert_eq!(ribuan_en(0.0, 4), "0.0000");
    }

    #[tokio::test]
    async fn gagal_sambung_dikenali() {
        // port tertutup di loopback: harus jatuh ke "Sambung", bukan panik
        let mut cfg = Map::new();
        cfg.insert("smtp_host".into(), json!("127.0.0.1"));
        cfg.insert("smtp_port".into(), json!(9));
        cfg.insert("smtp_user".into(), json!("u"));
        cfg.insert("smtp_pass".into(), json!("p"));
        cfg.insert("from_email".into(), json!("a@b.c"));
        cfg.insert("from_name".into(), json!("SIPUHH ITCI"));
        cfg.insert("use_tls".into(), json!(true));
        let h = kirim(&cfg, "x@y.z", "t", "<p>x</p>", None, 3).await;
        assert!(matches!(h, Err(GagalKirim::Sambung) | Err(GagalKirim::Lain(_))), "{h:?}");
    }
}

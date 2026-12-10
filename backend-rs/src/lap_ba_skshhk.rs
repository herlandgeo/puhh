//! BA SKSHHK (Wajib Pemerintah): tiga formulir per No. SKSHHK, dibangun dari batang penjualan.
//!
//! - BA Penerbitan SKSHHK (.docx), BA Pemeriksaan Kayu Bulat (.docx): berkas formulir asli
//!   (`assets/templat_bawaan/ba_skshhk_*.docx`) dengan badan diisi; kode kop dari master Dokumen ISO.
//! - Lampiran Pemeriksaan Fisik Kayu (.xlsx): tata letak formulir dibangun dari kode.
//!
//! "Berdasarkan Fisik" sama dengan data dokumen (selisih nol). Isian per SKSHHK (SK Direksi,
//! tanggal, TPK, GANISPH/Petugas dari `m_petugas`) disimpan di `t_ba_skshhk`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::docx_tulis::{angka, tgl_indo};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, f, jawab, t, Baris, Hasil};
use crate::py::Badan;
use chrono::Datelike;
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use rust_xlsxwriter::{Format, FormatAlign, FormatBorder, Formula, Image, Workbook, XlsxError};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

const MIME_DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MIME_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/ba-skshhk/daftar", get(daftar))
        .route("/api/laporan/ba-skshhk/petugas", get(petugas))
        .route("/api/laporan/ba-skshhk/{no}", get(detail).put(simpan_isian))
        .route("/api/laporan/ba-skshhk/{no}/download", get(unduh))
}

/// Satu batang dokumen SKSHHK; fisik disamakan dengan dokumen (selisih nol).
struct Batang {
    id_barcode: String,
    jenis: String,
    kelompok: String,
    panjang: f64,
    diameter: f64,
    volume: f64,
}

/// Isi lengkap satu BA: info SKSHHK, isian tersimpan, dan daftar batang.
struct Kumpulan {
    no: String,
    tgl_skshhk: String,
    dkb: String,
    pembeli: String,
    isian: Option<Baris>,
    batang: Vec<Batang>,
}

async fn ambil(s: &AppState, no: &str) -> Result<Kumpulan, ApiError> {
    let mut p = Param::default();
    let n = p.ikat_str(no);
    let info = baris1(
        s,
        &p,
        &format!(
            "SELECT MIN(tanggal_skshhk)::text AS tgl, MAX(no_dkb) AS dkb, MAX(pembeli) AS pembeli
             FROM t_penjualan WHERE no_skshhk = {n}"
        ),
    )
    .await?
    .unwrap_or_default();
    if info.get("tgl").map_or(true, Value::is_null) {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "No. SKSHHK tidak ditemukan"));
    }
    let mut p = Param::default();
    let n = p.ikat_str(no);
    let isian = baris1(
        s,
        &p,
        &format!(
            "SELECT no_skshhk, sk_nomor, sk_tanggal::text AS sk_tanggal, tpk, tgl_pemeriksaan::text AS tgl_pemeriksaan,
                    tgl_diterima::text AS tgl_diterima, sesuai, ganisph_id, petugas_id
             FROM t_ba_skshhk WHERE no_skshhk = {n}"
        ),
    )
    .await?;
    let mut p = Param::default();
    let n = p.ikat_str(no);
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(bk.id_barcode_potongan, l.id_barcode, p.id_kayu) AS id_barcode,
                    COALESCE(lb.jenis, l.jenis) AS jenis,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok,
                    COALESCE(bk.panjang_m, l.panjang_m)::float AS panjang,
                    COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm)::float AS diameter,
                    p.volume_jual::float AS volume
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE p.no_skshhk = {n} ORDER BY p.id"
        ),
    )
    .await?;
    let batang = rows
        .iter()
        .map(|r| Batang {
            id_barcode: t(r, "id_barcode").unwrap_or("").to_string(),
            jenis: t(r, "jenis").unwrap_or("").to_string(),
            kelompok: t(r, "kelompok").unwrap_or("-").to_string(),
            panjang: f(r, "panjang"),
            diameter: f(r, "diameter"),
            volume: f(r, "volume"),
        })
        .collect();
    Ok(Kumpulan {
        no: no.to_string(),
        tgl_skshhk: t(&info, "tgl").unwrap_or("").to_string(),
        dkb: t(&info, "dkb").unwrap_or("").to_string(),
        pembeli: t(&info, "pembeli").unwrap_or("").to_string(),
        isian,
        batang,
    })
}

/// Rekap per kelompok jenis: (kelompok, jumlah batang, volume).
fn per_kelompok(batang: &[Batang]) -> Vec<(String, i64, f64)> {
    let mut hasil: Vec<(String, i64, f64)> = Vec::new();
    for b in batang {
        match hasil.iter().position(|x| x.0 == b.kelompok) {
            Some(i) => {
                hasil[i].1 += 1;
                hasil[i].2 += b.volume;
            }
            None => hasil.push((b.kelompok.clone(), 1, b.volume)),
        }
    }
    hasil
}

fn nama_kelompok(k: &str) -> String {
    match k {
        "RC" => "Rimba Campuran".into(),
        "KI" => "Kayu Indah".into(),
        other => other.into(),
    }
}

// ── daftar, petugas, isian ───────────────────────────────────

async fn daftar(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("viewer")?;
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT p.no_skshhk, MIN(p.tanggal_skshhk)::text AS tanggal, MAX(p.pembeli) AS pembeli, MAX(p.no_dkb) AS no_dkb,
                COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric,2)::float AS volume,
                (i.no_skshhk IS NOT NULL) AS sudah_isi
         FROM t_penjualan p LEFT JOIN t_ba_skshhk i ON i.no_skshhk = p.no_skshhk
         WHERE p.no_skshhk IS NOT NULL AND p.no_skshhk <> ''
         GROUP BY p.no_skshhk, i.no_skshhk
         ORDER BY MIN(p.tanggal_skshhk) DESC NULLS LAST, p.no_skshhk DESC LIMIT 500",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn petugas(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("viewer")?;
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT id, nama, jabatan, jenis, no_reg FROM m_petugas
         WHERE COALESCE(status,'Aktif')='Aktif' AND jenis IN ('ganisph','petugas','pimpinan') ORDER BY jenis, nama",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn detail(u: AuthUser, State(s): State<AppState>, Path(no): Path<String>) -> Hasil {
    u.butuh_role("viewer")?;
    let k = ambil(&s, &no).await?;
    let kel = per_kelompok(&k.batang);
    let total_b: i64 = kel.iter().map(|x| x.1).sum();
    let total_v: f64 = kel.iter().map(|x| x.2).sum();
    let batang: Vec<Value> = k
        .batang
        .iter()
        .map(|b| json!({"id_barcode": b.id_barcode, "jenis": b.jenis, "kelompok": b.kelompok,
                        "panjang": b.panjang, "diameter": b.diameter, "volume": b.volume}))
        .collect();
    jawab(
        StatusCode::OK,
        json!({
            "no_skshhk": k.no, "tanggal_skshhk": k.tgl_skshhk, "no_dkb": k.dkb, "pembeli": k.pembeli,
            "isian": k.isian, "batang": batang,
            "kelompok": kel.iter().map(|x| json!({"kelompok": x.0, "batang": x.1, "volume": x.2})).collect::<Vec<_>>(),
            "total": {"batang": total_b, "volume": total_v},
        }),
    )
}

fn teks_dari(d: &Map<String, Value>, k: &str) -> String {
    d.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string()
}

fn id_dari(d: &Map<String, Value>, k: &str) -> Option<i64> {
    d.get(k).and_then(Value::as_i64)
}

async fn simpan_isian(u: AuthUser, State(s): State<AppState>, Path(no): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let uid = u.uid();
    // hanya No. SKSHHK yang ada di penjualan
    let mut p = Param::default();
    let n = p.ikat_str(&no);
    let ada = baris1(&s, &p, &format!("SELECT COUNT(*) AS n FROM t_penjualan WHERE no_skshhk = {n}")).await?;
    if ada.as_ref().map_or(0, |r| f(r, "n") as i64) == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "No. SKSHHK tidak ditemukan di penjualan"));
    }
    let sesuai = d.get("sesuai").and_then(Value::as_bool).unwrap_or(true);
    let mut c = db::koneksi_tulis(&s.pool, &uid).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "INSERT INTO t_ba_skshhk (no_skshhk, sk_nomor, sk_tanggal, tpk, tgl_pemeriksaan, tgl_diterima, sesuai, ganisph_id, petugas_id, diubah)
             VALUES ($1, $2, NULLIF($3,'')::date, $4, NULLIF($5,'')::date, NULLIF($6,'')::date, $7, $8::int, $9::int, NOW())
             ON CONFLICT (no_skshhk) DO UPDATE SET sk_nomor = EXCLUDED.sk_nomor, sk_tanggal = EXCLUDED.sk_tanggal,
                 tpk = EXCLUDED.tpk, tgl_pemeriksaan = EXCLUDED.tgl_pemeriksaan, tgl_diterima = EXCLUDED.tgl_diterima,
                 sesuai = EXCLUDED.sesuai, ganisph_id = EXCLUDED.ganisph_id, petugas_id = EXCLUDED.petugas_id, diubah = NOW()",
        )
        .bind(&no)
        .bind(teks_dari(&d, "sk_nomor"))
        .bind(teks_dari(&d, "sk_tanggal"))
        .bind(teks_dari(&d, "tpk"))
        .bind(teks_dari(&d, "tgl_pemeriksaan"))
        .bind(teks_dari(&d, "tgl_diterima"))
        .bind(sesuai)
        .bind(id_dari(&d, "ganisph_id").map(|v| v as i32))
        .bind(id_dari(&d, "petugas_id").map(|v| v as i32)),
    )
    .await?;
    jawab(StatusCode::OK, json!({"ok": true}))
}

// ── unduhan ──────────────────────────────────────────────────

async fn unduh(u: AuthUser, State(s): State<AppState>, Path(no): Path<String>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    u.butuh_role("viewer")?;
    let dok = a.get("dok").map(String::as_str).unwrap_or("penerbitan");
    let k = ambil(&s, &no).await?;
    let pool = s.pool.clone();
    let awal = |kunci: &'static str| { let pool = pool.clone(); async move { crate::dokumen_iso::awalan_berkas(&crate::dokumen_iso::no_register(&pool, kunci).await) } };
    let (bytes, mime, nama) = match dok {
        "penerbitan" => (buat_docx(&s, &k, false).await?, MIME_DOCX, format!("{}BA Penerbitan SKSHHK {no}.docx", awal("ba_skshhk_penerbitan").await)),
        "pemeriksaan" => (buat_docx(&s, &k, true).await?, MIME_DOCX, format!("{}BA Pemeriksaan Kayu Bulat {no}.docx", awal("ba_skshhk_pemeriksaan").await)),
        "lampiran" => (buat_lampiran(&s, &k).await?, MIME_XLSX, format!("{}Lampiran BA Pemeriksaan Kayu Bulat {no}.xlsx", awal("ba_skshhk_pemeriksaan").await)),
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "dok harus penerbitan, pemeriksaan, atau lampiran")),
    };
    Ok(([(header::CONTENT_TYPE, mime.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

/// Nama dan No. Register dari `m_petugas` (id tersimpan); kosong bila belum dipilih.
async fn penanda(s: &AppState, id: Option<i64>) -> Result<(String, String), ApiError> {
    let Some(id) = id else { return Ok((String::new(), String::new())) };
    let mut p = Param::default();
    let n = p.ikat_str(&id.to_string());
    let r = baris1(s, &p, &format!("SELECT nama, COALESCE(no_reg,'') AS no_reg FROM m_petugas WHERE id = {n}::int")).await?;
    Ok(match r {
        Some(r) => (t(&r, "nama").unwrap_or("").to_string(), t(&r, "no_reg").unwrap_or("").to_string()),
        None => (String::new(), String::new()),
    })
}

async fn penanda_dari(s: &AppState, k: &Kumpulan) -> Result<((String, String), (String, String)), ApiError> {
    let ganisph = penanda(s, k.isian.as_ref().and_then(|r| r.get("ganisph_id")).and_then(Value::as_i64)).await?;
    let petugas = penanda(s, k.isian.as_ref().and_then(|r| r.get("petugas_id")).and_then(Value::as_i64)).await?;
    Ok((ganisph, petugas))
}

fn isi_teks(k: &Kumpulan, kunci: &str) -> String {
    k.isian.as_ref().and_then(|r| r.get(kunci)).and_then(Value::as_str).unwrap_or("").to_string()
}

/// Tanggal tampilan; kosong → titik-titik seperti templat kosong.
fn tgl(t: &str) -> String {
    if t.is_empty() { TITIK.into() } else { tgl_indo(t) }
}

const TITIK: &str = "……………";

fn atau_titik(t: &str) -> String {
    if t.trim().is_empty() { TITIK.into() } else { t.to_string() }
}

fn hari(t: &str) -> String {
    chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d")
        .map(|d| ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][d.weekday().num_days_from_monday() as usize].to_string())
        .unwrap_or_else(|_| TITIK.into())
}

fn xml(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

// ── Word: badan ditulis ulang di atas berkas formulir asli (kop, gaya, penomoran, margin tetap) ──

const TMPL_PENERBITAN: &[u8] = include_bytes!("../assets/templat_bawaan/ba_skshhk_penerbitan.docx");
const TMPL_PEMERIKSAAN: &[u8] = include_bytes!("../assets/templat_bawaan/ba_skshhk_pemeriksaan.docx");
const LOGO_LAMPIRAN: &[u8] = include_bytes!("../assets/templat_bawaan/ba_skshhk_logo.jpeg");

/// Run berhuruf DIN Light seperti formulir; `\t` → tab.
fn run(teks: &str, tebal: bool) -> String {
    let b = if tebal { "<w:b/><w:bCs/><w:sz w:val=\"24\"/><w:szCs w:val=\"24\"/>" } else { "" };
    let rpr = format!("<w:rPr><w:rFonts w:ascii=\"DIN Light\" w:hAnsi=\"DIN Light\" w:cstheme=\"minorHAnsi\"/>{b}</w:rPr>");
    teks.split('\t')
        .enumerate()
        .map(|(i, s)| {
            let tab = if i > 0 { "<w:tab/>" } else { "" };
            let t = if s.is_empty() { String::new() } else { format!("<w:t xml:space=\"preserve\">{}</w:t>", xml(s)) };
            if tab.is_empty() && t.is_empty() { String::new() } else { format!("<w:r>{rpr}{tab}{t}</w:r>") }
        })
        .collect()
}

/// Paragraf dengan isi `pPr` dari formulir (tanpa spacing, ditambahkan di sini).
fn par(ppr: &str, teks: &str, tebal: bool) -> String {
    format!("<w:p><w:pPr>{ppr}</w:pPr>{}</w:p>", run(teks, tebal))
}

const P_BIASA: &str = "<w:spacing w:after=\"0\"/><w:jc w:val=\"both\"/>";
const P_JUDUL: &str = "<w:spacing w:after=\"0\"/><w:jc w:val=\"center\"/>";
/// Butir bernomor 1., 2. (numId 1 di numbering.xml formulir).
const P_BUTIR: &str = "<w:pStyle w:val=\"ListParagraph\"/><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr><w:spacing w:after=\"0\"/><w:ind w:left=\"270\" w:hanging=\"270\"/><w:jc w:val=\"both\"/>";
const P_LANJUT: &str = "<w:pStyle w:val=\"ListParagraph\"/><w:spacing w:after=\"0\"/><w:ind w:left=\"270\"/><w:jc w:val=\"both\"/>";
/// Butir a., b., c. (numId 2).
const P_HURUF: &str = "<w:pStyle w:val=\"ListParagraph\"/><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"2\"/></w:numPr><w:spacing w:after=\"0\"/><w:ind w:left=\"630\"/><w:jc w:val=\"both\"/>";
const P_PENYEBUT: &str = "<w:pStyle w:val=\"ListParagraph\"/><w:spacing w:after=\"0\"/><w:ind w:left=\"5040\"/><w:jc w:val=\"both\"/>";
const P_TTD: &str = "<w:tabs><w:tab w:val=\"left\" w:pos=\"5760\"/></w:tabs><w:spacing w:after=\"0\"/><w:jc w:val=\"both\"/>";

fn kosong() -> String {
    par(P_BIASA, "", false)
}

fn sel(teks: &str, lebar: u32, rata: &str) -> String {
    format!(
        "<w:tc><w:tcPr><w:tcW w:w=\"{lebar}\" w:type=\"dxa\"/></w:tcPr><w:p><w:pPr><w:pStyle w:val=\"ListParagraph\"/><w:ind w:left=\"0\"/><w:jc w:val=\"{rata}\"/></w:pPr>{}</w:p></w:tc>",
        run(teks, false)
    )
}

/// Kelompok jenis untuk tabel formulir: Meranti, Rimba Campuran, Kayu Indah selalu tampil
/// (kosong = "-"), kelompok lain di bawahnya.
fn baris_kelompok(batang: &[Batang]) -> Vec<(String, i64, f64)> {
    let ada = per_kelompok(batang);
    let mut hasil: Vec<(String, i64, f64)> = ["Meranti", "RC", "KI"].iter().map(|k| (k.to_string(), 0, 0.0)).collect();
    for (k, n, v) in ada {
        match hasil.iter_mut().find(|x| x.0 == k) {
            Some(x) => {
                x.1 = n;
                x.2 = v;
            }
            None => hasil.push((k, n, v)),
        }
    }
    hasil
}

/// Tabel Kelompok Jenis × Jumlah Batang × Volume seperti formulir; `jumlah` = baris JUMLAH
/// (hanya ada di BA Pemeriksaan).
fn tabel_kelompok(kel: &[(String, i64, f64)], jumlah: bool) -> String {
    const L: [u32; 3] = [3145, 1890, 1890];
    let mut b = String::from(
        "<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\" w:type=\"auto\"/><w:jc w:val=\"center\"/><w:tblLook w:val=\"04A0\" w:firstRow=\"1\" w:lastRow=\"0\" w:firstColumn=\"1\" w:lastColumn=\"0\" w:noHBand=\"0\" w:noVBand=\"1\"/></w:tblPr><w:tblGrid>",
    );
    for w in L {
        b.push_str(&format!("<w:gridCol w:w=\"{w}\"/>"));
    }
    b.push_str("</w:tblGrid>");
    let tr = |isi: String| format!("<w:tr><w:trPr><w:jc w:val=\"center\"/></w:trPr>{isi}</w:tr>");
    b.push_str(&tr(sel("Kelompok Jenis Kayu", L[0], "center") + &sel("Jumlah Batang", L[1], "center") + &sel("Volume (m³)", L[2], "center")));
    let nol = |n: i64, s: String| if n == 0 { "-".to_string() } else { s };
    let (mut tb, mut tv) = (0i64, 0.0f64);
    for (k, n, v) in kel {
        tb += n;
        tv += v;
        b.push_str(&tr(sel(&nama_kelompok(k), L[0], "left")
            + &sel(&nol(*n, angka(Some(&json!(n)), 0)), L[1], "center")
            + &sel(&nol(*n, angka(Some(&json!(v)), 2)), L[2], "right")));
    }
    if jumlah {
        b.push_str(&tr(sel("JUMLAH", L[0], "center") + &sel(&angka(Some(&json!(tb)), 0), L[1], "center") + &sel(&angka(Some(&json!(tv)), 2), L[2], "right")));
    }
    b.push_str("</w:tbl>");
    b
}

/// Blok tanda tangan kanan formulir: 8 tab bawaan (= 5760 twip) lalu Nama / No. Register.
fn tanda_tangan(kota_tgl: &str, jabatan: &str, penanda: &(String, String)) -> String {
    let mut b = String::new();
    b.push_str(&par(P_BIASA, &format!("\t\t\t\t\t\t\t\t{kota_tgl}"), false));
    b.push_str(&par(P_BIASA, &format!("\t\t\t\t\t\t\t\t{jabatan}"), false));
    for _ in 0..3 {
        b.push_str(&kosong());
    }
    b.push_str(&par(P_TTD, &format!("\tNama : {}", atau_titik(&penanda.0)), false));
    b.push_str(&par(P_TTD, &format!("\tNo. Register : {}", atau_titik(&penanda.1)), false));
    b
}

/// Ganti badan `word/document.xml` (sectPr dipertahankan) dan kode formulir di kop.
fn isi_templat(tmpl: &[u8], badan: &str, kode_lama: &str, kode_baru: &str) -> Result<Vec<u8>, ApiError> {
    use std::io::{Cursor, Read, Write};
    let gagal = |e: String| {
        eprintln!("Gagal mengisi formulir BA SKSHHK: {e}");
        ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Gagal membuat berkas Word")
    };
    let tmpl = crate::dokumen_iso::ganti_teks_docx(tmpl, |n| n.starts_with("word/header"), kode_lama, kode_baru).map_err(gagal)?;
    let mut z = zip::ZipArchive::new(Cursor::new(tmpl)).map_err(|e| gagal(e.to_string()))?;
    let mut buf = Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for i in 0..z.len() {
            let mut f = z.by_index(i).map_err(|e| gagal(e.to_string()))?;
            let nama = f.name().map(|c| c.to_string()).map_err(|e| gagal(e.to_string()))?;
            let mut isi = Vec::new();
            f.read_to_end(&mut isi).map_err(|e| gagal(e.to_string()))?;
            if nama == "word/document.xml" {
                let x = String::from_utf8(isi).map_err(|e| gagal(e.to_string()))?;
                let (Some(a), Some(z)) = (x.find("<w:body>"), x.rfind("<w:sectPr")) else {
                    return Err(gagal("body/sectPr tidak ditemukan".into()));
                };
                isi = format!("{}{badan}{}", &x[..a + "<w:body>".len()], &x[z..]).into_bytes();
            }
            w.start_file(nama.as_str(), opsi).map_err(|e| gagal(e.to_string()))?;
            w.write_all(&isi).map_err(|e| gagal(e.to_string()))?;
        }
        w.finish().map_err(|e| gagal(e.to_string()))?;
    }
    Ok(buf.into_inner())
}

/// Badan formulir BA Penerbitan (`pemeriksaan=false`) atau BA Pemeriksaan Kayu Bulat.
fn badan_docx(k: &Kumpulan, pemeriksaan: bool, ganisph: &(String, String), petugas: &(String, String)) -> String {
    let kel = baris_kelompok(&k.batang);
    let sk_nomor = atau_titik(&isi_teks(k, "sk_nomor"));
    let sk_tgl = tgl(&isi_teks(k, "sk_tanggal"));
    let tpk = atau_titik(&isi_teks(k, "tpk"));
    let tgl_periksa = isi_teks(k, "tgl_pemeriksaan");
    let tgl_terima = isi_teks(k, "tgl_diterima");
    let sesuai = k.isian.as_ref().and_then(|r| r.get("sesuai")).and_then(Value::as_bool).unwrap_or(true);
    let status = if sesuai { "sesuai" } else { "tidak sesuai" };
    let tgl_dok = tgl(&k.tgl_skshhk);
    let tahun = tgl_periksa.get(..4).map(String::from).unwrap_or_else(|| TITIK.into());
    let pembuka = format!(
        "Pada hari {}. Tanggal {}. Tahun {tahun}, kami selaku petugas yang ditunjuk dengan Surat Keputusan Direksi PT. ITCI Kartika Utama Nomor : {sk_nomor}. Tanggal {sk_tgl}. Telah melakukan pemeriksaan fisik kayu di lokasi TPK {tpk}. PT. ITCI Kartika Utama, dengan perincian sebagai berikut :",
        hari(&tgl_periksa),
        tgl(&tgl_periksa)
    );
    let kota_tgl = format!("TPK {tpk}, {}", tgl(&tgl_periksa));
    let mut b = String::new();
    if !pemeriksaan {
        b.push_str(&par(P_JUDUL, "BERITA ACARA PENERBITAN SKSHHK", true));
        b.push_str(&kosong());
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, &pembuka, false));
        b.push_str(&kosong());
        b.push_str(&par(P_BUTIR, &format!("Dokumen SKSHHK PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok}, dengan rincian sebagai berikut :", k.no), false));
        b.push_str(&par(P_LANJUT, "", false));
        b.push_str(&tabel_kelompok(&kel, false));
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, &format!("Dengan ini menyatakan bahwa SKSHHKB PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok} yang diterbitkan sesuai dengan fisik kayu.", k.no), false));
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, "Demikian berita acara ini dibuat dengan sesungguhnya dan untuk dipergunakan sebagaimana mestinya.", false));
        b.push_str(&kosong());
        b.push_str(&kosong());
        b.push_str(&tanda_tangan(&kota_tgl, "GANISPH PKB – P2SKSHHKB", ganisph));
    } else {
        let total_v: f64 = k.batang.iter().map(|x| x.volume).sum();
        b.push_str(&par(P_JUDUL, "BERITA ACARA PEMERIKSAAN", true));
        b.push_str(&par(P_JUDUL, "KAYU BULAT", true));
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, &pembuka, false));
        b.push_str(&kosong());
        b.push_str(&par(
            P_BUTIR,
            &format!(
                "Dokumen SKSHHK PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok}, diterima Tanggal {}, dinyatakan {status} dengan aplikasi SIPUHH dan telah diberi keterangan / diterakan “TELAH DIGUNAKAN” pada Tanggal {}, dengan rincian sebagai berikut :",
                k.no,
                tgl(&tgl_terima),
                tgl(&tgl_periksa)
            ),
            false,
        ));
        b.push_str(&par(P_LANJUT, "", false));
        b.push_str(&tabel_kelompok(&kel, true));
        b.push_str(&kosong());
        b.push_str(&par(P_BUTIR, "Hasil pemeriksaan fisik kayu :", false));
        b.push_str(&par(
            P_LANJUT,
            &format!(
                "Menurut perhitungan yang didasarkan pada Daftar Kayu Bulat Nomor : {}. Tanggal {tgl_dok}. Sebagai lampiran dokumen SKSHHK tersebut pada butir 1, dengan Daftar Pemeriksaan Fisik Kayu terlampir, hasilnya adalah sebagai berikut :",
                atau_titik(&k.dkb)
            ),
            false,
        ));
        b.push_str(&par("<w:pStyle w:val=\"ListParagraph\"/><w:spacing w:after=\"0\"/><w:ind w:left=\"630\"/><w:jc w:val=\"both\"/>", "", false));
        // fisik = dokumen, jadi semua perbedaan nol
        b.push_str(&par(P_HURUF, "Perbedaan jumlah batang\t= \t\t0 batang", false));
        b.push_str(&par(P_HURUF, "Perbedaan jenis kayu\t\t=\t\t0 batang   ( 0 %)", false));
        b.push_str(&par(P_HURUF, "Perbedaan volume\t\t=\t\t0,00 m³      x      100%  = 0,0%", false));
        b.push_str(&par(P_PENYEBUT, &format!("{} m³", angka(Some(&json!(total_v)), 2)), false));
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, &format!("Dengan ini menyatakan bahwa SKSHHKB PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok} {status} dengan fisik kayu.", k.no), false));
        b.push_str(&kosong());
        b.push_str(&par(P_BIASA, "Demikian berita acara ini dibuat dengan sesungguhnya dan untuk dipergunakan sebagaimana mestinya.", false));
        b.push_str(&kosong());
        b.push_str(&kosong());
        b.push_str(&tanda_tangan(&kota_tgl, "Petugas :", petugas));
    }
    b
}

async fn buat_docx(s: &AppState, k: &Kumpulan, pemeriksaan: bool) -> Result<Vec<u8>, ApiError> {
    let (ganisph, petugas) = penanda_dari(s, k).await?;
    let badan = badan_docx(k, pemeriksaan, &ganisph, &petugas);
    let (tmpl, kunci, lama) = if pemeriksaan {
        (TMPL_PEMERIKSAAN, "ba_skshhk_pemeriksaan", "ITCI.FRM.PUH.01.08.00")
    } else {
        (TMPL_PENERBITAN, "ba_skshhk_penerbitan", "ITCI.FRM.PUH.01.07.00")
    };
    let kode = crate::dokumen_iso::no_register(&s.pool, kunci).await;
    isi_templat(tmpl, &badan, lama, &kode)
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Gagal membuat lampiran BA SKSHHK: {e}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Gagal membuat berkas Excel")
}

/// Lampiran .xlsx dengan tata letak formulir ITCI.FRM.PUH.01.08.00 (logo & kode di kop, judul,
/// kepala 3 tingkat, Total, Petugas). Baris data mengikuti jumlah batang; fisik = dokumen.
async fn buat_lampiran(s: &AppState, k: &Kumpulan) -> Result<Vec<u8>, ApiError> {
    let (ganisph, _) = penanda_dari(s, k).await?;
    let kode = crate::dokumen_iso::no_register(&s.pool, "ba_skshhk_pemeriksaan").await;
    lampiran_xlsx(k, &ganisph, &kode)
}

fn lampiran_xlsx(k: &Kumpulan, ganisph: &(String, String), kode: &str) -> Result<Vec<u8>, ApiError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet().set_name("Lampiran").map_err(galat_xlsx)?;
    const FONT: &str = "DIN Light";
    let dasar = || Format::new().set_font_name(FONT).set_font_size(10);
    let kotak = || dasar().set_border(FormatBorder::Thin);
    let akt = |d: u8| match d {
        0 => "_ * #,##0_ ;_ * \\-#,##0_ ;_ * \"-\"??_ ;_ @_ ",
        1 => "_ * #,##0.0_ ;_ * \\-#,##0.0_ ;_ * \"-\"??_ ;_ @_ ",
        _ => "_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * \"-\"??_ ;_ @_ ",
    };
    let kepala = kotak().set_align(FormatAlign::Center).set_align(FormatAlign::VerticalCenter).set_text_wrap();
    let tengah = kotak().set_align(FormatAlign::Center);
    let teks = kotak();
    let p_fmt = kotak().set_num_format(akt(1));
    let d_fmt = kotak().set_num_format(akt(0));
    let v_fmt = kotak().set_num_format(akt(2));
    let tot = |f: Format| f.set_bold();
    let e = galat_xlsx;

    for (c, w) in [5.4, 28.0, 14.6, 7.3, 8.4, 7.3, 7.3, 9.3, 7.3, 15.0, 19.1].iter().enumerate() {
        ws.set_column_width(c as u16, *w).map_err(e)?;
    }
    ws.set_default_row_height(12.75);
    // logo formulir: 163 × 61 px, digeser 30/12 px dari A1
    let logo = Image::new_from_buffer(LOGO_LAMPIRAN).map_err(e)?;
    let (dw, dh) = (logo.width_dpi(), logo.height_dpi());
    let logo = logo.set_width((163.0 * dw / 96.0).round() as u32).set_height((61.0 * dh / 96.0).round() as u32);
    ws.insert_image_with_offset(0, 0, &logo, 30, 12).map_err(e)?;
    ws.write_string_with_format(1, 10, kode, &dasar()).map_err(e)?;
    ws.set_row_height(3, 15.75).map_err(e)?;
    ws.merge_range(3, 0, 3, 10, "DAFTAR PEMERIKSAAN FISIK KAYU", &dasar().set_font_size(12).set_bold().set_align(FormatAlign::Center)).map_err(e)?;

    let tpk = isi_teks(k, "tpk");
    let info = [
        (6, "No. Dokumen SKSHHK", k.no.clone(), "Lokasi", if tpk.is_empty() { TITIK.to_string() } else { format!("TPK {tpk}") }),
        (6 + 1, "Tanggal", tgl(&k.tgl_skshhk), "Tanggal Penerimaan", tgl(&isi_teks(k, "tgl_diterima"))),
    ];
    for (r, l1, v1, l2, v2) in info {
        ws.write_string_with_format(r, 0, l1, &dasar()).map_err(e)?;
        ws.write_string_with_format(r, 1, ":", &dasar().set_align(FormatAlign::Right)).map_err(e)?;
        ws.write_string_with_format(r, 2, &v1, &dasar()).map_err(e)?;
        ws.write_string_with_format(r, 6, l2, &dasar()).map_err(e)?;
        ws.write_string_with_format(r, 8, ":", &dasar()).map_err(e)?;
        ws.write_string_with_format(r, 9, &v2, &dasar()).map_err(e)?;
    }

    // kepala tabel baris 10–12
    for (c, j) in [(0u16, "No"), (1, "ID BARCODE"), (2, "Jenis Kayu"), (9, "Selisih"), (10, "Keterangan")] {
        ws.merge_range(9, c, 11, c, j, &kepala).map_err(e)?;
    }
    ws.merge_range(9, 3, 9, 5, "Berdasarkan Dokumen", &kepala).map_err(e)?;
    ws.merge_range(9, 6, 9, 8, "Berdasarkan Fisik", &kepala).map_err(e)?;
    ws.merge_range(10, 3, 10, 5, "SKSHHK", &kepala).map_err(e)?;
    ws.merge_range(10, 6, 10, 8, "Hasil Pemeriksaan", &kepala).map_err(e)?;
    for (c, j) in [(3u16, "P"), (4, "DR"), (5, "Vol"), (6, "P"), (7, "DR"), (8, "Vol")] {
        ws.write_string_with_format(11, c, j, &kepala).map_err(e)?;
    }
    ws.set_repeat_rows(9, 11).map_err(e)?;

    let mulai = 12u32;
    for (i, b) in k.batang.iter().enumerate() {
        let r = mulai + i as u32;
        let x = r + 1;
        ws.write_number_with_format(r, 0, (i + 1) as f64, &tengah).map_err(e)?;
        ws.write_string_with_format(r, 1, &b.id_barcode, &teks).map_err(e)?;
        ws.write_string_with_format(r, 2, &b.jenis, &teks).map_err(e)?;
        ws.write_number_with_format(r, 3, b.panjang, &p_fmt).map_err(e)?;
        ws.write_number_with_format(r, 4, b.diameter, &d_fmt).map_err(e)?;
        ws.write_number_with_format(r, 5, b.volume, &v_fmt).map_err(e)?;
        // fisik = dokumen (selisih nol)
        ws.write_number_with_format(r, 6, b.panjang, &p_fmt).map_err(e)?;
        ws.write_number_with_format(r, 7, b.diameter, &d_fmt).map_err(e)?;
        ws.write_number_with_format(r, 8, b.volume, &v_fmt).map_err(e)?;
        ws.write_formula_with_format(r, 9, Formula::new(format!("=I{x}-F{x}")).set_result("0"), &v_fmt).map_err(e)?;
        ws.write_blank(r, 10, &tengah).map_err(e)?;
    }
    let akhir = mulai + k.batang.len() as u32;
    let (a, z) = (mulai + 1, akhir.max(mulai + 1));
    let total_v: f64 = k.batang.iter().map(|b| b.volume).sum();
    ws.write_blank(akhir, 0, &tot(teks.clone())).map_err(e)?;
    ws.write_string_with_format(akhir, 1, "Total", &tot(tengah.clone())).map_err(e)?;
    ws.write_formula_with_format(akhir, 2, Formula::new(format!("=COUNTA(B{a}:B{z})&\" batang\"")).set_result(format!("{} batang", k.batang.len())), &tot(tengah.clone()))
        .map_err(e)?;
    for c in [3u16, 4, 6, 7, 10] {
        ws.write_blank(akhir, c, &tot(teks.clone())).map_err(e)?;
    }
    for (c, kol) in [(5u16, "F"), (8, "I")] {
        ws.write_formula_with_format(akhir, c, Formula::new(format!("=SUM({kol}{a}:{kol}{z})")).set_result(format!("{total_v}")), &tot(v_fmt.clone())).map_err(e)?;
    }
    ws.write_formula_with_format(akhir, 9, Formula::new(format!("=SUM(J{a}:J{z})")).set_result("0"), &tot(v_fmt.clone())).map_err(e)?;

    // tanda tangan: 3 baris di bawah Total seperti formulir (Total 37 → Petugas 40, nama 44–45)
    let ttd = dasar().set_font_size(10.5);
    let bawah = akhir + 3;
    ws.write_string_with_format(bawah, 7, "Petugas :", &ttd.clone().set_align(FormatAlign::Right)).map_err(e)?;
    ws.write_string_with_format(bawah + 4, 7, "1.", &ttd.clone().set_align(FormatAlign::Center)).map_err(e)?;
    ws.write_string_with_format(bawah + 4, 8, if ganisph.0.is_empty() { "Nama GANISPH PKB" } else { &ganisph.0 }, &ttd).map_err(e)?;
    ws.write_string_with_format(bawah + 5, 8, format!("No. Reg : {}", atau_titik(&ganisph.1)), &ttd).map_err(e)?;

    ws.set_paper_size(9);
    ws.set_portrait();
    ws.set_margins(0.7, 0.7, 0.75, 0.75, 0.3, 0.3);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_print_area(3, 0, bawah + 5, 10).map_err(e)?;
    wb.save_to_buffer().map_err(galat_xlsx)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contoh(n: usize) -> Kumpulan {
        let mut isian = Baris::new();
        for (a, b) in [("sk_nomor", "SK.01/DIR/2025"), ("sk_tanggal", "2025-01-02"), ("tpk", "KM 88"), ("tgl_pemeriksaan", "2026-11-03"), ("tgl_diterima", "2026-11-03")] {
            isian.insert(a.into(), json!(b));
        }
        Kumpulan {
            no: "KB.A.0012345".into(),
            tgl_skshhk: "2026-11-02".into(),
            dkb: "DKB-001".into(),
            pembeli: "PT Contoh".into(),
            isian: Some(isian),
            batang: (0..n)
                .map(|i| Batang {
                    id_barcode: format!("1907A01ITCI00000000007963{i:02}"),
                    jenis: if i % 3 == 0 { "Meranti Merah".into() } else { "Keruing".into() },
                    kelompok: if i % 3 == 0 { "Meranti".into() } else { "RC".into() },
                    panjang: 12.5,
                    diameter: 45.0,
                    volume: 1.99,
                })
                .collect(),
        }
    }

    #[test]
    fn ba_skshhk_ikut_formulir() {
        let k = contoh(30);
        let ttd = ("Budi".to_string(), "REG-1".to_string());
        for pem in [false, true] {
            let badan = badan_docx(&k, pem, &ttd, &ttd);
            let tmpl = if pem { TMPL_PEMERIKSAAN } else { TMPL_PENERBITAN };
            let lama = if pem { "ITCI.FRM.PUH.01.08.00" } else { "ITCI.FRM.PUH.01.07.00" };
            let x = isi_templat(tmpl, &badan, lama, "KODE-UJI").unwrap();
            assert!(badan.contains("Kayu Indah") && badan.contains("<w:numId w:val=\"1\"/>"));
            assert_eq!(badan.contains("JUMLAH"), pem);
            if let Ok(d) = std::env::var("BA_SKSHHK_KELUAR") {
                std::fs::write(format!("{d}/ba_{pem}.docx"), &x).unwrap();
            }
        }
        let x = lampiran_xlsx(&k, &ttd, "ITCI.FRM.PUH.01.08.00").unwrap();
        if let Ok(d) = std::env::var("BA_SKSHHK_KELUAR") {
            std::fs::write(format!("{d}/lampiran.xlsx"), &x).unwrap();
        }
    }
}

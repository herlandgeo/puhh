//! BA SKSHHK (Wajib Pemerintah): tiga formulir per No. SKSHHK, dibangun dari batang penjualan.
//!
//! - ITCI.FRM.PUH.01.07.00 — Berita Acara Penerbitan SKSHHK (.docx)
//! - ITCI.FRM.PUH.01.08.00 — Berita Acara Pemeriksaan Kayu Bulat (.docx)
//! - ITCI.FRM.PUH.01.08.00 — Lampiran Pemeriksaan Fisik Kayu (.xlsx)
//!
//! "Berdasarkan Fisik" sama dengan data dokumen (selisih nol). Isian per SKSHHK (SK Direksi,
//! tanggal, TPK, GANISPH/Petugas dari `m_petugas`) disimpan di `t_ba_skshhk`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::docx_tulis::{angka, kemas, tgl_indo};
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
use rust_xlsxwriter::{Color, Format, FormatBorder, Formula, Workbook, XlsxError};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

const MIME_DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MIME_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FRM_PENERBITAN: &str = "ITCI.FRM.PUH.01.07.00";
const FRM_PEMERIKSAAN: &str = "ITCI.FRM.PUH.01.08.00";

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
    let (bytes, mime, nama) = match dok {
        "penerbitan" => (buat_docx(&s, &k, false).await?, MIME_DOCX, format!("{FRM_PENERBITAN} - BA Penerbitan SKSHHK {no}.docx")),
        "pemeriksaan" => (buat_docx(&s, &k, true).await?, MIME_DOCX, format!("{FRM_PEMERIKSAAN} - BA Pemeriksaan Kayu Bulat {no}.docx")),
        "lampiran" => (buat_lampiran(&s, &k).await?, MIME_XLSX, format!("{FRM_PEMERIKSAAN} - Lampiran BA Pemeriksaan Kayu Bulat {no}.xlsx")),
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
    if t.is_empty() { "..........".into() } else { tgl_indo(t) }
}

fn hari(t: &str) -> String {
    chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d")
        .map(|d| ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][d.weekday().num_days_from_monday() as usize].to_string())
        .unwrap_or_else(|_| "..........".into())
}

fn xml(t: &str) -> String {
    t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn p_teks(teks: &str, tebal: bool, rata: &str, ukuran: u32, ind_kiri: u32) -> String {
    let b = if tebal { "<w:b/>" } else { "" };
    let ind = if ind_kiri > 0 { format!("<w:ind w:left=\"{ind_kiri}\"/>") } else { String::new() };
    format!(
        "<w:p><w:pPr><w:spacing w:after=\"60\"/>{ind}<w:jc w:val=\"{rata}\"/></w:pPr><w:r><w:rPr>{b}<w:sz w:val=\"{}\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
        ukuran * 2,
        xml(teks)
    )
}

fn sel(teks: &str, lebar: f64, tebal: bool, rata: &str, latar: Option<&str>) -> String {
    let shd = latar.map(|c| format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{c}\"/>")).unwrap_or_default();
    let b = if tebal { "<w:b/>" } else { "" };
    format!(
        "<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/>{shd}</w:tcPr><w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\"/><w:jc w:val=\"{rata}\"/></w:pPr>\
         <w:r><w:rPr>{b}<w:sz w:val=\"20\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p></w:tc>",
        (lebar * 567.0) as i64,
        xml(teks)
    )
}

/// Tabel rekap per kelompok jenis dengan baris total (seperti tabel pada formulir).
fn tabel_kelompok(kel: &[(String, i64, f64)]) -> String {
    const LEBAR: [f64; 3] = [6.0, 3.0, 3.5];
    let mut b = String::from("<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblLook w:val=\"04A0\"/></w:tblPr><w:tblGrid>");
    for w in LEBAR {
        b.push_str(&format!("<w:gridCol w:w=\"{}\"/>", (w * 567.0) as i64));
    }
    b.push_str("</w:tblGrid>");
    b.push_str("<w:tr>");
    for (t, w) in [("Kelompok Jenis Kayu", LEBAR[0]), ("Jumlah Batang", LEBAR[1]), ("Volume (m³)", LEBAR[2])] {
        b.push_str(&sel(t, w, true, "center", Some("8FAADC")));
    }
    b.push_str("</w:tr>");
    let (mut tb, mut tv) = (0i64, 0.0f64);
    for (k, n, v) in kel {
        tb += n;
        tv += v;
        b.push_str("<w:tr>");
        b.push_str(&sel(&nama_kelompok(k), LEBAR[0], false, "left", None));
        b.push_str(&sel(&angka(Some(&json!(n)), 0), LEBAR[1], false, "right", None));
        b.push_str(&sel(&angka(Some(&json!(v)), 2), LEBAR[2], false, "right", None));
        b.push_str("</w:tr>");
    }
    b.push_str("<w:tr>");
    b.push_str(&sel("TOTAL", LEBAR[0], true, "left", Some("FFF2CC")));
    b.push_str(&sel(&angka(Some(&json!(tb)), 0), LEBAR[1], true, "right", Some("FFF2CC")));
    b.push_str(&sel(&angka(Some(&json!(tv)), 2), LEBAR[2], true, "right", Some("FFF2CC")));
    b.push_str("</w:tr></w:tbl>");
    b
}

/// Blok tanda tangan di sisi kanan halaman.
fn tanda_tangan(kota_tgl: &str, jabatan: &str, penanda: &(String, String), petugas_label: bool) -> String {
    let mut b = String::new();
    b.push_str(&p_teks(kota_tgl, false, "left", 10, 4800));
    if petugas_label {
        b.push_str(&p_teks("Petugas :", false, "left", 10, 4800));
    } else {
        b.push_str(&p_teks(jabatan, false, "left", 10, 4800));
    }
    b.push_str(&p_teks("", false, "left", 10, 4800));
    b.push_str(&p_teks("", false, "left", 10, 4800));
    let nama = if penanda.0.is_empty() { ".........................." } else { &penanda.0 };
    let reg = if penanda.1.is_empty() { ".........................." } else { &penanda.1 };
    b.push_str(&p_teks(&format!("Nama : {nama}"), false, "left", 10, 4800));
    b.push_str(&p_teks(&format!("No. Register : {reg}"), false, "left", 10, 4800));
    b
}

fn judul(a: &str, b: Option<&str>) -> String {
    let mut x = p_teks(a, true, "center", 13, 0);
    if let Some(b) = b {
        x.push_str(&p_teks(b, true, "center", 13, 0));
    }
    x
}

async fn buat_docx(s: &AppState, k: &Kumpulan, pemeriksaan: bool) -> Result<Vec<u8>, ApiError> {
    let kel = per_kelompok(&k.batang);
    let (ganisph, petugas) = penanda_dari(s, k).await?;
    let sk_no = isi_teks(k, "sk_nomor");
    let sk_nomor = if sk_no.is_empty() { "..........".to_string() } else { sk_no };
    let sk_tgl = tgl(&isi_teks(k, "sk_tanggal"));
    let tpk_isi = isi_teks(k, "tpk");
    let tpk = if tpk_isi.is_empty() { "..........".to_string() } else { tpk_isi };
    let tgl_periksa = isi_teks(k, "tgl_pemeriksaan");
    let tgl_terima = isi_teks(k, "tgl_diterima");
    let sesuai = k.isian.as_ref().and_then(|r| r.get("sesuai")).and_then(Value::as_bool).unwrap_or(true);
    let status = if sesuai { "sesuai" } else { "tidak sesuai" };
    let tgl_dok = tgl(&k.tgl_skshhk);
    let tahun = tgl_periksa.get(..4).unwrap_or("..........").to_string();
    let mut b = String::new();

    if !pemeriksaan {
        b.push_str(&judul("BERITA ACARA PENERBITAN SKSHHK", None));
        b.push_str(&p_teks(
            &format!(
                "Pada hari {}. Tanggal {}. Tahun {tahun}, kami selaku petugas yang ditunjuk dengan Surat Keputusan Direksi PT. ITCI Kartika Utama Nomor : {sk_nomor}. Tanggal {sk_tgl}. Telah melakukan pemeriksaan fisik kayu di lokasi TPK {tpk}. PT. ITCI Kartika Utama, dengan perincian sebagai berikut :",
                hari(&tgl_periksa), tgl(&tgl_periksa)
            ),
            false, "both", 10, 0,
        ));
        b.push_str(&p_teks(&format!("Dokumen SKSHHK PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok}, dengan rincian sebagai berikut :", k.no), false, "both", 10, 0));
        b.push_str(&tabel_kelompok(&kel));
        b.push_str(&p_teks("", false, "left", 10, 0));
        b.push_str(&p_teks(&format!("Dengan ini menyatakan bahwa SKSHHKB PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok} yang diterbitkan sesuai dengan fisik kayu.", k.no), false, "both", 10, 0));
        b.push_str(&p_teks("Demikian berita acara ini dibuat dengan sesungguhnya dan untuk dipergunakan sebagaimana mestinya.", false, "both", 10, 0));
        b.push_str(&p_teks("", false, "left", 10, 0));
        b.push_str(&tanda_tangan(&format!("TPK {tpk}, {}", tgl(&tgl_periksa)), "GANISPH PKB – P2SKSHHKB", &ganisph, false));
    } else {
        b.push_str(&judul("BERITA ACARA PEMERIKSAAN", Some("KAYU BULAT")));
        b.push_str(&p_teks(
            &format!(
                "Pada hari {}. Tanggal {}. Tahun {tahun}, kami selaku petugas yang ditunjuk dengan Surat Keputusan Direksi PT. ITCI Kartika Utama Nomor : {sk_nomor}. Tanggal {sk_tgl}. Telah melakukan pemeriksaan fisik kayu di lokasi TPK {tpk}. PT. ITCI Kartika Utama, dengan perincian sebagai berikut :",
                hari(&tgl_periksa), tgl(&tgl_periksa)
            ),
            false, "both", 10, 0,
        ));
        b.push_str(&p_teks(
            &format!(
                "Dokumen SKSHHK PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok}, diterima Tanggal {}, dinyatakan {status} dengan aplikasi SIPUHH dan telah diberi keterangan / diterakan “TELAH DIGUNAKAN” pada Tanggal {}, dengan rincian sebagai berikut :",
                k.no, tgl(&tgl_terima), tgl(&tgl_periksa)
            ),
            false, "both", 10, 0,
        ));
        b.push_str(&tabel_kelompok(&kel));
        b.push_str(&p_teks("", false, "left", 10, 0));
        b.push_str(&p_teks("Hasil pemeriksaan fisik kayu :", true, "left", 10, 0));
        b.push_str(&p_teks(
            &format!("Menurut perhitungan yang didasarkan pada Daftar Kayu Bulat Nomor : {}. Sebagai lampiran dokumen SKSHHK tersebut pada butir 1, dengan Daftar Pemeriksaan Fisik Kayu terlampir, hasilnya adalah sebagai berikut :", k.dkb),
            false, "both", 10, 0,
        ));
        b.push_str(&p_teks("Perbedaan jumlah batang = 0 batang (0 %)", false, "left", 10, 0));
        b.push_str(&p_teks("Perbedaan jenis kayu = 0 batang (0 %)", false, "left", 10, 0));
        b.push_str(&p_teks("Perbedaan volume = 0,00 m³ x 100% = 0,0%", false, "left", 10, 0));
        b.push_str(&p_teks("", false, "left", 10, 0));
        b.push_str(&p_teks(&format!("Dengan ini menyatakan bahwa SKSHHKB PT. ITCI Kartika Utama Nomor {}. Tanggal {tgl_dok} {status} dengan fisik kayu.", k.no), false, "both", 10, 0));
        b.push_str(&p_teks("Demikian berita acara ini dibuat dengan sesungguhnya dan untuk dipergunakan sebagaimana mestinya.", false, "both", 10, 0));
        b.push_str(&p_teks("", false, "left", 10, 0));
        b.push_str(&tanda_tangan(&format!("TPK {tpk}, {}", tgl(&tgl_periksa)), "", &petugas, true));
    }
    kemas(&b)
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Gagal membuat lampiran BA SKSHHK: {e}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Gagal membuat berkas Excel")
}

/// Lampiran .xlsx: daftar batang dengan kolom dokumen, fisik, dan selisih (rumus).
async fn buat_lampiran(s: &AppState, k: &Kumpulan) -> Result<Vec<u8>, ApiError> {
    let (ganisph, _) = penanda_dari(s, k).await?;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet().set_name("Lampiran").map_err(galat_xlsx)?;
    let tebal = Format::new().set_bold();
    let kotak = Format::new().set_border(FormatBorder::Thin);
    let kepala = Format::new().set_bold().set_border(FormatBorder::Thin).set_background_color(Color::RGB(0x8FAADC)).set_text_wrap();
    let angka2 = Format::new().set_border(FormatBorder::Thin).set_num_format("#,##0.00");
    let angka1 = Format::new().set_border(FormatBorder::Thin).set_num_format("0.0");
    let total_fmt = Format::new().set_bold().set_border(FormatBorder::Thin).set_background_color(Color::RGB(0xFFF2CC)).set_num_format("#,##0.00");

    ws.write_string_with_format(0, 0, "DAFTAR PEMERIKSAAN FISIK KAYU", &tebal).map_err(galat_xlsx)?;
    ws.write_string(1, 0, format!("No. Dokumen SKSHHK : {}", k.no)).map_err(galat_xlsx)?;
    ws.write_string(2, 0, format!("Tanggal : {}", tgl(&k.tgl_skshhk))).map_err(galat_xlsx)?;
    ws.write_string(3, 0, format!("Lokasi : {}", isi_teks(k, "tpk"))).map_err(galat_xlsx)?;
    ws.write_string(4, 0, format!("Tanggal Penerimaan : {}", tgl(&isi_teks(k, "tgl_diterima")))).map_err(galat_xlsx)?;

    ws.merge_range(6, 3, 6, 5, "Berdasarkan Dokumen SKSHHK", &kepala).map_err(galat_xlsx)?;
    ws.merge_range(6, 6, 6, 8, "Berdasarkan Fisik", &kepala).map_err(galat_xlsx)?;
    let judul_kolom = ["No", "ID Barcode", "Jenis Kayu", "P (m)", "DR (cm)", "Vol (m³)", "P (m)", "DR (cm)", "Vol (m³)", "Selisih Vol (m³)", "Keterangan"];
    for (c, j) in judul_kolom.iter().enumerate() {
        ws.write_string_with_format(7, c as u16, *j, &kepala).map_err(galat_xlsx)?;
    }
    ws.set_column_width(1, 26).map_err(galat_xlsx)?;
    ws.set_column_width(2, 18).map_err(galat_xlsx)?;
    ws.set_column_width(10, 22).map_err(galat_xlsx)?;

    let mulai = 8u32;
    for (i, b) in k.batang.iter().enumerate() {
        let r = mulai + i as u32;
        ws.write_number_with_format(r, 0, (i + 1) as f64, &kotak).map_err(galat_xlsx)?;
        ws.write_string_with_format(r, 1, &b.id_barcode, &kotak).map_err(galat_xlsx)?;
        ws.write_string_with_format(r, 2, &b.jenis, &kotak).map_err(galat_xlsx)?;
        ws.write_number_with_format(r, 3, b.panjang, &angka2).map_err(galat_xlsx)?;
        ws.write_number_with_format(r, 4, b.diameter, &angka1).map_err(galat_xlsx)?;
        ws.write_number_with_format(r, 5, b.volume, &angka2).map_err(galat_xlsx)?;
        // fisik = dokumen (selisih nol)
        ws.write_number_with_format(r, 6, b.panjang, &angka2).map_err(galat_xlsx)?;
        ws.write_number_with_format(r, 7, b.diameter, &angka1).map_err(galat_xlsx)?;
        ws.write_number_with_format(r, 8, b.volume, &angka2).map_err(galat_xlsx)?;
        let rumus = Formula::new(format!("=I{}-F{}", r + 1, r + 1)).set_result("0");
        ws.write_formula_with_format(r, 9, rumus, &angka2).map_err(galat_xlsx)?;
        ws.write_blank(r, 10, &kotak).map_err(galat_xlsx)?;
    }
    let akhir = mulai + k.batang.len() as u32;
    let total_v: f64 = k.batang.iter().map(|b| b.volume).sum();
    ws.write_string_with_format(akhir, 0, "Total", &total_fmt).map_err(galat_xlsx)?;
    ws.write_string_with_format(akhir, 1, format!("{} batang", k.batang.len()), &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 2, &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 3, &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 4, &total_fmt).map_err(galat_xlsx)?;
    ws.write_formula_with_format(akhir, 5, Formula::new(format!("=SUM(F{}:F{})", mulai + 1, akhir)).set_result(format!("{total_v}")), &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 6, &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 7, &total_fmt).map_err(galat_xlsx)?;
    ws.write_formula_with_format(akhir, 8, Formula::new(format!("=SUM(I{}:I{})", mulai + 1, akhir)).set_result(format!("{total_v}")), &total_fmt).map_err(galat_xlsx)?;
    ws.write_formula_with_format(akhir, 9, Formula::new(format!("=SUM(J{}:J{})", mulai + 1, akhir)).set_result("0"), &total_fmt).map_err(galat_xlsx)?;
    ws.write_blank(akhir, 10, &total_fmt).map_err(galat_xlsx)?;

    let bawah = akhir + 2;
    ws.write_string(bawah, 8, "Petugas :").map_err(galat_xlsx)?;
    ws.write_string(bawah + 1, 8, format!("1. Nama GANISPH PKB : {}", ganisph.0)).map_err(galat_xlsx)?;
    ws.write_string(bawah + 2, 8, format!("No. Reg : {}", ganisph.1)).map_err(galat_xlsx)?;

    wb.save_to_buffer().map_err(galat_xlsx)
}

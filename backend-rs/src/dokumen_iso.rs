//! Master **Dokumen ISO** (`m_dokumen_iso`, migrasi 0062; Rust juga membuatnya bila belum ada):
//! No. Register, nama dokumen, revisi, tanggal terbit, tanggal revisi per laporan. SEMUA kode
//! formulir ITCI.FRM.* yang dicetak aplikasi dibaca dari sini, jadi pergantian nomor/revisi cukup
//! diubah di Master → Dokumen ISO tanpa membangun ulang aplikasi atau mengedit berkas templat.
//!
//! Satu baris = satu laporan (`kunci` tetap, dipakai kode) — daftar & tempat cetaknya di `BAWAAN`.
//! Laporan berbasis templat (LMKB, Rekap Mutasi, BAP .docx) tetap memakai berkas templatnya; isian
//! kop ISO di templat (Nomor / Tanggal Terbit / Revisi / Tanggal Revisi) DITIMPA nilai master
//! (`isi_kop_templat`, `ganti_teks_docx`). Isian master yang kosong: No. Register kosong = tidak
//! dicetak; tanggal/revisi kosong = nilai di templat/kode dibiarkan.
//!
//! Endpoint: `GET /api/master/dokumen-iso` (semua user login; `bawaan` = baris yang dipakai laporan),
//! `PUT /api/master/dokumen-iso/{kunci}` (admin+), `POST /api/master/dokumen-iso` (superadmin: dokumen
//! tambahan, kunci `dok_<waktu>`), `DELETE /api/master/dokumen-iso/{kunci}` (superadmin; baris bawaan
//! tidak bisa dihapus karena dipakai laporan — kosongkan No. Register-nya bila tidak ingin dicetak).
//! Semua tulis tercatat di audit_log lewat trigger.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::py::Badan;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, put},
    Json, Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::{json, Map, Value};
use sqlx::PgPool;
use std::sync::atomic::{AtomicBool, Ordering};

type Hasil = Result<Response, ApiError>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/master/dokumen-iso", get(daftar).post(tambah))
        .route("/api/master/dokumen-iso/{kunci}", put(simpan).delete(hapus))
}

/// Baris bawaan (diisi sekali bila belum ada; nilainya = yang dicetak aplikasi sebelum master ini ada).
pub struct Bawaan {
    pub kunci: &'static str,
    pub laporan: &'static str,
    pub nama: &'static str,
    pub no_register: &'static str,
    pub revisi: Option<&'static str>,
    pub tgl_terbit: Option<&'static str>,
    pub tgl_revisi: Option<&'static str>,
}

const fn b(kunci: &'static str, laporan: &'static str, nama: &'static str, no_register: &'static str) -> Bawaan {
    Bawaan { kunci, laporan, nama, no_register, revisi: None, tgl_terbit: None, tgl_revisi: None }
}
const fn bt(
    kunci: &'static str, laporan: &'static str, nama: &'static str, no_register: &'static str,
    revisi: &'static str, tgl_terbit: &'static str, tgl_revisi: Option<&'static str>,
) -> Bawaan {
    Bawaan { kunci, laporan, nama, no_register, revisi: Some(revisi), tgl_terbit: Some(tgl_terbit), tgl_revisi }
}

pub const BAWAAN: &[Bawaan] = &[
    b("lhp_rekap_daftar", "LHP → Rekapitulasi Daftar LHP Tahun (kop O:R)", "Rekapitulasi Daftar Laporan Hasil Produksi", "ITCI.FRM.PUH.01.17.00"),
    b("penjualan_dkb", "Penjualan → Daftar Kayu Bulat (kop L:O)", "Daftar Kayu Bulat", "ITCI.FRM.PUH.01.16.00"),
    b("laporan_rekap_penjualan", "Laporan → Rekap Penjualan Kayu Bulat (kop M:S)", "Rekapitulasi Penjualan Kayu Bulat", "ITCI.FRM.PUH.01.16.00"),
    b("bap_bastk", "BAP Serah Terima Kayu (BASTK) — kop & nama berkas", "Form Berita Acara Serah Terima Kayu", "ITCI.FRM.PUH.01.09.00"),
    b("bap_bapb", "BAP Pengukuran Bersama (BAPB) — kop & nama berkas", "Form Berita Acara Pengukuran Bersama", "ITCI.FRM.PUH.01.10.00"),
    b("bap_lampiran", "Lampiran BAPB (Excel) — nama berkas", "Lampiran Form BA Pengukuran Bersama", "ITCI.FRM.PUH.01.10.00"),
    bt("lmkb_hutan", "LMKB TPK Hutan (KM 41/KM 88) — kop & nama berkas", "Laporan Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.03.00", "00", "2025-01-02", None),
    bt("lmkb_antara", "LMKB TPK Antara (KM 0) — kop & nama berkas", "Laporan Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.05.00", "00", "2025-01-02", None),
    bt("lmkb_stapel", "LMKB — halaman Staple Meter (kop)", "Laporan Mutasi Kayu Bulat Staple Meter", "ITCI.FRM.PUH.01.04.00", "00", "2025-01-02", None),
    bt("rekap_mutasi", "Daftar & Rekapitulasi Mutasi Kayu Bulat — kop & nama berkas", "Daftar dan Rekapitulasi Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.14.00", "00", "2025-01-02", None),
    bt("ba_skshhk_penerbitan", "BA SKSHHK — BA Penerbitan SKSHHK (kop & nama berkas)", "Berita Acara Penerbitan SKSHHK", "ITCI.FRM.PUH.01.07.00", "00", "2025-01-02", None),
    bt("ba_skshhk_pemeriksaan", "BA SKSHHK — BA Pemeriksaan Kayu Bulat & Lampiran (kop & nama berkas)", "Berita Acara Pemeriksaan Kayu Bulat", "ITCI.FRM.PUH.01.08.00", "00", "2025-01-02", None),
    b("ba_stok_opname", "BA Stok Opname — kop & nama berkas", "Berita Acara Pemeriksaan Stock Opname", "ITCI.FRM.PUH.01.12.00"),
    b("monev_puhh", "Laporan → Monev PUHH — kop & nama berkas", "Laporan Monitoring dan Evaluasi Penatausahaan Hasil Hutan", "ITCI.FRM.PUH.01.11.00"),
    b("industri_penggunaan_kb", "Portal Industri — Laporan Harian Penggunaan Kayu Bulat", "Laporan Harian Penggunaan Kayu Bulat", "ITCI.FRM.IND.01.09.00"),
    bt("industri_kayu_diterima", "Portal Industri — Daftar Kayu Diterima dan Diperiksa", "Daftar Kayu Diterima dan Diperiksa", "ITCI.FRM.IND.01.07.00", "0", "2025-01-02", Some("2025-01-02")),
];

static SIAP: AtomicBool = AtomicBool::new(false);

pub const SQL_TABEL: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS m_dokumen_iso (
        kunci          VARCHAR(40) PRIMARY KEY,
        laporan        VARCHAR(150) NOT NULL,
        nama_dokumen   VARCHAR(200),
        no_register    VARCHAR(60),
        revisi         VARCHAR(20),
        tgl_terbit     DATE,
        tgl_revisi     DATE,
        keterangan     TEXT,
        diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    "DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sipuhh_audit_baris')
          AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_m_dokumen_iso') THEN
         CREATE TRIGGER trg_audit_m_dokumen_iso AFTER DELETE OR UPDATE ON m_dokumen_iso
           FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('kunci');
       END IF;
     END $$",
];

pub async fn pastikan_tabel(pool: &PgPool) -> Result<(), ApiError> {
    if SIAP.load(Ordering::Relaxed) || crate::db::skema_dikelola_server() {
        return Ok(());
    }
    for sql in SQL_TABEL {
        sqlx::query(sql).persistent(false).execute(pool).await.map_err(db::galat_db)?;
    }
    for x in BAWAAN {
        sqlx::query(
            "INSERT INTO m_dokumen_iso(kunci, laporan, nama_dokumen, no_register, revisi, tgl_terbit, tgl_revisi)
             VALUES ($1, $2, $3, $4, COALESCE($5, '00'), $6::date, $7::date) ON CONFLICT (kunci) DO NOTHING",
        )
        .bind(x.kunci).bind(x.laporan).bind(x.nama).bind(x.no_register).bind(x.revisi).bind(x.tgl_terbit).bind(x.tgl_revisi)
        .persistent(false)
        .execute(pool)
        .await
        .map_err(db::galat_db)?;
    }
    SIAP.store(true, Ordering::Relaxed);
    Ok(())
}

// ── membaca untuk laporan ────────────────────────────────────

/// Isian satu dokumen untuk dicetak.
#[derive(Debug, Clone, Default)]
pub struct Dok {
    /// kosong = tidak dicetak
    pub no_register: String,
    pub revisi: Option<String>,
    pub tgl_terbit: Option<NaiveDate>,
    pub tgl_revisi: Option<NaiveDate>,
}

fn tgl(s: Option<&str>) -> Option<NaiveDate> {
    s.and_then(|x| NaiveDate::parse_from_str(x, "%Y-%m-%d").ok())
}

fn dari_bawaan(kunci: &str) -> Dok {
    BAWAAN
        .iter()
        .find(|x| x.kunci == kunci)
        .map(|x| Dok {
            no_register: x.no_register.into(),
            revisi: x.revisi.map(String::from),
            tgl_terbit: tgl(x.tgl_terbit),
            tgl_revisi: tgl(x.tgl_revisi),
        })
        .unwrap_or_default()
}

/// Dokumen untuk laporan `kunci`. Basis data gagal / baris tak ada → nilai bawaan, supaya unduhan
/// tidak gagal hanya karena master ini.
pub async fn ambil(pool: &PgPool, kunci: &str) -> Dok {
    if pastikan_tabel(pool).await.is_err() {
        return dari_bawaan(kunci);
    }
    let r: Result<Option<(Option<String>, Option<String>, Option<NaiveDate>, Option<NaiveDate>)>, _> =
        sqlx::query_as("SELECT no_register, revisi, tgl_terbit, tgl_revisi FROM m_dokumen_iso WHERE kunci = $1")
            .bind(kunci)
            .persistent(false)
            .fetch_optional(pool)
            .await;
    match r {
        Ok(Some((no, rev, terbit, revisi))) => Dok {
            no_register: no.unwrap_or_default().trim().to_string(),
            revisi: rev.map(|x| x.trim().to_string()).filter(|x| !x.is_empty()),
            tgl_terbit: terbit,
            tgl_revisi: revisi,
        },
        _ => dari_bawaan(kunci),
    }
}

/// Hanya No. Register.
pub async fn no_register(pool: &PgPool, kunci: &str) -> String {
    ambil(pool, kunci).await.no_register
}

/// Potongan nama berkas: `"<no> - "` atau kosong bila No. Register dikosongkan.
pub fn awalan_berkas(no: &str) -> String {
    if no.is_empty() { String::new() } else { format!("{no} - ") }
}

const BULAN: [&str; 13] = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/// `02 Januari 2025`
pub fn tgl_panjang(d: NaiveDate) -> String {
    format!("{:02} {} {}", d.day(), BULAN[d.month() as usize], d.year())
}

/// `02/01/2025`
pub fn tgl_garis(d: NaiveDate) -> String {
    d.format("%d/%m/%Y").to_string()
}

/// Nomor seri tanggal Excel (sistem 1900).
pub fn serial_excel(d: NaiveDate) -> f64 {
    (d - NaiveDate::from_ymd_opt(1899, 12, 30).expect("tanggal sah")).num_days() as f64
}

/// Rentang kolom (awal, akhir) judul kop yang berbagi baris dengan No. Register di kolom
/// `reg_awal..`. Dipilih dari lebar kolom sebenarnya supaya bagian kosong di kiri ≈ bagian kanan
/// (No. Register + kolom kosong sebelumnya) → teks rata tengah jatuh di TENGAH halaman, bukan di
/// tengah sisa kolom. Lebar rentang minimal `min_lebar` satuan lebar kolom Excel (supaya teks tidak
/// terpotong); bila tidak ada yang memenuhi, rentang terlebar dipakai.
pub fn rentang_tengah(lebar: &[f64], reg_awal: usize, min_lebar: f64) -> (usize, usize) {
    let jumlah = |a: usize, b: usize| -> f64 { lebar.get(a..b).map(|x| x.iter().sum()).unwrap_or(0.0) };
    let mut terbaik = (0usize, reg_awal.saturating_sub(1), f64::MAX, 0.0f64);
    for s in 0..reg_awal {
        for e in s..reg_awal {
            let isi = jumlah(s, e + 1);
            if isi < min_lebar {
                continue;
            }
            let selisih = (jumlah(0, s) - jumlah(e + 1, lebar.len())).abs();
            // selisih terkecil; bila sama, rentang terlebar
            if selisih < terbaik.2 - 1e-9 || ((selisih - terbaik.2).abs() <= 1e-9 && isi > terbaik.3) {
                terbaik = (s, e, selisih, isi);
            }
        }
    }
    if terbaik.2 == f64::MAX {
        return (0, reg_awal.saturating_sub(1));
    }
    (terbaik.0, terbaik.1)
}

/// Cara menulis tanggal di sel kop templat.
#[derive(Clone, Copy)]
pub enum FormatTgl {
    /// angka tanggal Excel (format sel templat dipertahankan) — LMKB
    Serial,
    /// teks `dd/mm/yyyy` — Rekap Mutasi
    Garis,
}

/// Timpa blok kop ISO templat Excel: kolom `kol` (1-based), baris `baris` = Nomor, `+1` = Tanggal
/// Terbit, `+2` = Revisi, dan bila `dengan_tgl_revisi` `+3` = Tanggal Revisi.
pub fn isi_kop_templat(ws: &mut umya_spreadsheet::Worksheet, kol: u32, baris: u32, d: &Dok, f: FormatTgl, dengan_tgl_revisi: bool) {
    crate::tmpl::teks(ws, kol, baris, &d.no_register);
    let tulis_tgl = |ws: &mut umya_spreadsheet::Worksheet, bar: u32, t: NaiveDate| match f {
        FormatTgl::Serial => {
            ws.get_cell_mut((kol, bar)).set_value_number(serial_excel(t));
        }
        FormatTgl::Garis => crate::tmpl::teks(ws, kol, bar, &tgl_garis(t)),
    };
    if let Some(t) = d.tgl_terbit {
        tulis_tgl(ws, baris + 1, t);
    }
    if let Some(r) = &d.revisi {
        crate::tmpl::teks(ws, kol, baris + 2, r);
    }
    if dengan_tgl_revisi {
        if let Some(t) = d.tgl_revisi {
            tulis_tgl(ws, baris + 3, t);
        }
    }
}

/// Ganti teks `lama` → `baru` di bagian `.docx` yang namanya memenuhi `pilih` (mis. header Word).
/// Dipakai BAP: kode formulir di header templat (`ITCI.FRM.PUH.01.09.00`) diganti nilai master.
pub fn ganti_teks_docx(docx: &[u8], pilih: impl Fn(&str) -> bool, lama: &str, baru: &str) -> Result<Vec<u8>, String> {
    use std::io::{Cursor, Read, Write};
    if lama == baru {
        return Ok(docx.to_vec());
    }
    let mut z = zip::ZipArchive::new(Cursor::new(docx)).map_err(|e| e.to_string())?;
    let mut buf = Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        let opsi = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let baru_xml = baru.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        for i in 0..z.len() {
            let mut f = z.by_index(i).map_err(|e| e.to_string())?;
            let nama = f.name().map(|c| c.to_string()).map_err(|e| e.to_string())?;
            let mut isi = Vec::new();
            f.read_to_end(&mut isi).map_err(|e| e.to_string())?;
            if pilih(&nama) {
                if let Ok(t) = String::from_utf8(isi.clone()) {
                    isi = t.replace(lama, &baru_xml).into_bytes();
                }
            }
            w.start_file(nama.as_str(), opsi).map_err(|e| e.to_string())?;
            w.write_all(&isi).map_err(|e| e.to_string())?;
        }
        w.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}

// ── endpoint ─────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    pastikan_tabel(&s.pool).await?;
    let mut rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT kunci, laporan, nama_dokumen, no_register, revisi, tgl_terbit::text AS tgl_terbit,
                    tgl_revisi::text AS tgl_revisi, keterangan, diperbarui_pada::text AS diperbarui_pada
               FROM m_dokumen_iso",
        ),
    )
    .await?;
    // urut seperti BAWAAN (kelompok laporan), baris lain di akhir
    let pos = |r: &Map<String, Value>| {
        let k = r.get("kunci").and_then(Value::as_str).unwrap_or("");
        BAWAAN.iter().position(|x| x.kunci == k).unwrap_or(usize::MAX)
    };
    rows.sort_by_key(pos);
    for r in rows.iter_mut() {
        let k = r.get("kunci").and_then(Value::as_str).unwrap_or("").to_string();
        r.insert("bawaan".into(), Value::Bool(BAWAAN.iter().any(|x| x.kunci == k)));
    }
    Ok(Json(rows).into_response())
}

fn teks(d: &Map<String, Value>, k: &str, maks: usize) -> Result<Option<String>, ApiError> {
    let t = d.get(k).and_then(Value::as_str).map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
    if t.as_ref().is_some_and(|x| x.chars().count() > maks) {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Isian {k} terlalu panjang (maks. {maks} karakter)")));
    }
    Ok(t)
}

fn tanggal(d: &Map<String, Value>, k: &str, label: &str) -> Result<Option<String>, ApiError> {
    let t = teks(d, k, 10)?;
    if let Some(x) = &t {
        if NaiveDate::parse_from_str(x, "%Y-%m-%d").is_err() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Format {label} harus YYYY-MM-DD")));
        }
    }
    Ok(t)
}

async fn simpan(u: AuthUser, State(s): State<AppState>, Path(kunci): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("admin")?;
    pastikan_tabel(&s.pool).await?;
    let terbit = tanggal(&d, "tgl_terbit", "tanggal terbit")?;
    let revisi_tgl = tanggal(&d, "tgl_revisi", "tanggal revisi")?;
    // nama laporan baris bawaan tetap (menunjukkan tempat cetaknya); dokumen tambahan boleh diganti
    let laporan = if BAWAAN.iter().any(|x| x.kunci == kunci) { None } else { teks(&d, "laporan", 150)? };
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = sqlx::query(
        "UPDATE m_dokumen_iso SET nama_dokumen = $2, no_register = $3, revisi = $4, tgl_terbit = $5::date,
                tgl_revisi = $6::date, keterangan = $7, laporan = COALESCE($8, laporan), diperbarui_pada = NOW()
          WHERE kunci = $1",
    )
    .bind(&kunci)
    .bind(teks(&d, "nama_dokumen", 200)?)
    .bind(teks(&d, "no_register", 60)?)
    .bind(teks(&d, "revisi", 20)?)
    .bind(terbit)
    .bind(revisi_tgl)
    .bind(teks(&d, "keterangan", 2000)?)
    .bind(laporan)
    .persistent(false)
    .execute(&mut *c)
    .await
    .map_err(db::galat_db)?;
    if r.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Dokumen tidak ditemukan"));
    }
    Ok(Json(json!({ "ok": true, "pesan": "Dokumen ISO disimpan" })).into_response())
}

async fn tambah(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    pastikan_tabel(&s.pool).await?;
    let Some(laporan) = teks(&d, "laporan", 150)? else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Nama laporan / penggunaan dokumen wajib diisi"));
    };
    let Some(no) = teks(&d, "no_register", 60)? else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "No. Register wajib diisi"));
    };
    let terbit = tanggal(&d, "tgl_terbit", "tanggal terbit")?;
    let revisi_tgl = tanggal(&d, "tgl_revisi", "tanggal revisi")?;
    let kunci = format!("dok_{}", chrono::Utc::now().format("%Y%m%d%H%M%S%3f"));
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    sqlx::query(
        "INSERT INTO m_dokumen_iso(kunci, laporan, nama_dokumen, no_register, revisi, tgl_terbit, tgl_revisi, keterangan)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8)",
    )
    .bind(&kunci)
    .bind(laporan)
    .bind(teks(&d, "nama_dokumen", 200)?)
    .bind(no)
    .bind(teks(&d, "revisi", 20)?)
    .bind(terbit)
    .bind(revisi_tgl)
    .bind(teks(&d, "keterangan", 2000)?)
    .persistent(false)
    .execute(&mut *c)
    .await
    .map_err(db::galat_db)?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "kunci": kunci, "pesan": "Dokumen ISO ditambahkan" }))).into_response())
}

async fn hapus(u: AuthUser, State(s): State<AppState>, Path(kunci): Path<String>) -> Hasil {
    u.butuh_role("superadmin")?;
    if let Some(b) = BAWAAN.iter().find(|x| x.kunci == kunci) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            &format!(
                "Dokumen ini dipakai laporan \"{}\" dan tidak bisa dihapus. Kosongkan No. Register-nya bila tidak ingin dicetak.",
                b.laporan
            ),
        ));
    }
    pastikan_tabel(&s.pool).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let r = sqlx::query("DELETE FROM m_dokumen_iso WHERE kunci = $1")
        .bind(&kunci)
        .persistent(false)
        .execute(&mut *c)
        .await
        .map_err(db::galat_db)?;
    if r.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Dokumen tidak ditemukan"));
    }
    Ok(Json(json!({ "ok": true, "pesan": "Dokumen ISO dihapus" })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tanggal_dan_bawaan() {
        let d = NaiveDate::from_ymd_opt(2025, 1, 2).unwrap();
        assert_eq!(tgl_panjang(d), "02 Januari 2025");
        assert_eq!(tgl_garis(d), "02/01/2025");
        assert_eq!(serial_excel(d), 45659.0);
        assert_eq!(dari_bawaan("lmkb_antara").no_register, "ITCI.FRM.PUH.01.05.00");
        assert_eq!(awalan_berkas(""), "");
        // tengah halaman: kiri kosong ≈ kanan (register + sisa)
        let l = [10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 10.0, 10.0];
        assert_eq!(rentang_tengah(&l, 8, 40.0), (2, 7));
        let (s, e) = rentang_tengah(&[4.0, 10.0, 16.0, 28.0, 9.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 6.0, 9.0], 12, 34.0);
        let w = [4.0, 10.0, 16.0, 28.0, 9.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 6.0, 9.0];
        let kiri: f64 = w[..s].iter().sum();
        let kanan: f64 = w[e + 1..].iter().sum();
        assert!((kiri - kanan).abs() <= 4.0, "{s} {e} {kiri} {kanan}");
        // kunci unik
        let mut k: Vec<_> = BAWAAN.iter().map(|x| x.kunci).collect();
        k.sort();
        k.dedup();
        assert_eq!(k.len(), BAWAAN.len());
    }
}

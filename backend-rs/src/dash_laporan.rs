//! `/api/dashboard/report/excel` — padanan `routes/dashboard.py::report_excel` +
//! `services/report_service.py` (`get_report_data`, `buat_laporan_excel`).
//!
//! Data dikumpulkan di sini (`ambil`) dan dipakai bersama pembuat PDF (`dash_pdf.rs`).
//! Tampilan memakai gaya laporan seragam (acuan: Klaim Penarikan & SIPASHUT): kop berlogo,
//! header biru `8FAADC`, baris total kuning `FFF2CC`, font DIN Light 9, total berupa rumus SUM.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::diameter::sql_kelas_expr;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, f, t, Baris};
use crate::industri_xlsx::{gabung, tulis, F, V};
use crate::py::galat_500;
use axum::{
    extract::{Query, State},
    http::header,
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, Duration, NaiveDate, Utc};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::json;
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/dashboard/report/excel", get(excel))
        .route("/api/dashboard/report/pdf", get(crate::dash_pdf::pdf))
}

pub const BULAN_ID: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const BULAN_PENDEK: [&str; 13] = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const BULAN_EN: [&str; 13] =
    ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

pub struct Data {
    pub tahun: i32,
    pub bulan: usize,
    pub generated_at: String,
    pub lhp: Baris,
    pub lhc: Baris,
    pub pb: Baris,
    pub pt: Baris,
    pub bckb: Baris,
    pub bck: Baris,
    pub kelas: Vec<Baris>,
    pub blok: Vec<Baris>,
    pub pembeli: Vec<Baris>,
    pub bulanan: Vec<Baris>,
    pub stok: Vec<Baris>,
    /// stok aktif per kelompok & jenis (LHP AKTIF + bucking belum terjual), sama dengan KPI dashboard
    pub stok_jenis: Vec<Baris>,
    /// penjualan & LHP per bulan untuk 12 bulan yang berakhir pada bulan laporan
    pub trend12: Vec<Baris>,
    pub trend12_lhp: Vec<Baris>,
}

/// 12 kunci bulan `YYYY-MM` (urut naik) yang berakhir pada bulan laporan.
pub fn kunci_12_bulan(tahun: i32, bulan: usize) -> Vec<String> {
    let akhir = tahun * 12 + (bulan as i32 - 1);
    (akhir - 11..=akhir).map(|x| format!("{}-{:02}", x.div_euclid(12), x.rem_euclid(12) + 1)).collect()
}

impl Data {
    pub fn nama_bulan(&self) -> &'static str {
        BULAN_ID[self.bulan]
    }
}

pub fn n(m: &Baris, k: &str) -> i64 {
    f(m, k).round() as i64
}

pub fn pct(a: f64, b: f64) -> f64 {
    if b == 0.0 { 0.0 } else { round_py(a / b * 100.0, 1) }
}

/// Parameter `tahun`/`bulan` (bawaan: bulan berjalan). Tak valid → 500 seperti `int()`/`monthrange` Python.
pub fn periode(a: &HashMap<String, String>) -> Result<(i32, usize), ApiError> {
    let skrg = Utc::now().naive_utc() + Duration::hours(8);
    let tahun = match a.get("tahun") {
        Some(v) => v.trim().parse::<i32>().map_err(|_| galat_500())?,
        None => skrg.year(),
    };
    let bulan = match a.get("bulan") {
        Some(v) => v.trim().parse::<usize>().map_err(|_| galat_500())?,
        None => skrg.month() as usize,
    };
    if !(1..=12).contains(&bulan) || !(1..=9999).contains(&tahun) {
        return Err(galat_500());
    }
    Ok((tahun, bulan))
}

fn hari_terakhir(tahun: i32, bulan: usize) -> u32 {
    let (ty, tm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan as u32 + 1) };
    NaiveDate::from_ymd_opt(ty, tm, 1).and_then(|d| d.pred_opt()).map(|d| d.day()).unwrap_or(28)
}

/// `get_report_data` (hanya bagian yang dipakai laporan; `stok_akhir` & `lhp_per_tahun` tidak dirender).
pub async fn ambil(s: &AppState, tahun: i32, bulan: usize) -> Result<Data, ApiError> {
    let tgl_awal = format!("{tahun}-{bulan:02}-01");
    let tgl_akhir = format!("{tahun}-{bulan:02}-{:02}", hari_terakhir(tahun, bulan));
    let skrg = Utc::now().naive_utc() + Duration::hours(8);
    let generated_at = format!("{:02} {} {}, {} WITA", skrg.day(), BULAN_EN[skrg.month() as usize], skrg.year(), skrg.format("%H:%M"));

    let kelas_lhp = sql_kelas_expr("diameter_rata_cm");
    let kelas_bck = sql_kelas_expr("l.diameter_rata_cm");
    let sudah_jual = "EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)";

    let (a1, a2) = (format!("'{tgl_awal}'"), format!("'{tgl_akhir}'"));
    let sql_pb = format!(
        "SELECT COUNT(*) AS batang, ROUND(COALESCE(SUM(volume_jual),0)::numeric,2)::float AS volume,
                COUNT(*) FILTER(WHERE is_bucking=FALSE) AS batang_log,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=FALSE),0)::numeric,2)::float AS volume_log,
                COUNT(*) FILTER(WHERE is_bucking=TRUE) AS batang_bck,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=TRUE),0)::numeric,2)::float AS volume_bck,
                COUNT(DISTINCT no_skshhk) AS skshhk, COUNT(DISTINCT pembeli) AS pembeli
         FROM t_penjualan WHERE tanggal_skshhk BETWEEN {a1}::date AND {a2}::date"
    );
    let (b1, b2) = (format!("'{tgl_awal}'"), format!("'{tgl_akhir}'"));
    let sql_bckb = format!(
        "SELECT COUNT(*) AS total_potongan, ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)::float AS vol_potongan,
                COUNT(DISTINCT b.id_batang_induk) AS batang_dibucking,
                ROUND(COALESCE(SUM(lp.volume_m3),0)::numeric,2)::float AS vol_lhp_induk
         FROM t_bucking b JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
         WHERE b.tanggal_bucking BETWEEN {b1}::date AND {b2}::date"
    );

    // trend 12 bulan berakhir pada bulan laporan (bukan semua tahun)
    let kunci12 = kunci_12_bulan(tahun, bulan);
    // tanggal dari angka tahun & bulan (bukan masukan pengguna), jadi aman disisipkan langsung
    let (m1, m2) = (format!("'{}-01'", kunci12[0]), format!("'{tgl_akhir}'"));

    // satu perjalanan, satu koneksi (dulu try_join paralel menyita ketiga koneksi pool)
    let sqls: Vec<String> = vec![
        ("SELECT COUNT(*) AS total_batang,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS total_volume,
                COUNT(*) FILTER(WHERE status_baris='AKTIF') AS stok_lhp_batang,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,2)::float AS stok_lhp_volume,
                COUNT(*) FILTER(WHERE gr > 0) AS batang_gr,
                ROUND(COALESCE(SUM(vol_gr) FILTER(WHERE gr>0),0)::numeric,2)::float AS volume_gr,
                COUNT(DISTINCT kode_blok) AS jumlah_blok, COUNT(DISTINCT jenis) AS jumlah_jenis,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric,2)::float AS vol_meranti,
                ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric,2)::float AS vol_rc
             FROM t_lhp_batang").to_string(),
        ("SELECT COUNT(*) AS stok_bck_batang, ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)::float AS stok_bck_volume
             FROM t_bucking b WHERE NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)").to_string(),
        ("SELECT COUNT(*) AS total, COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS belum_lhp,
                ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume, COUNT(DISTINCT kode_blok) AS blok
             FROM t_lhc_pengukuran").to_string(),
        (sql_pb).to_string(),
        ("SELECT COUNT(*) AS batang, ROUND(COALESCE(SUM(volume_jual),0)::numeric,2)::float AS volume,
                COUNT(*) FILTER(WHERE is_bucking=FALSE) AS batang_log,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=FALSE),0)::numeric,2)::float AS volume_log,
                COUNT(*) FILTER(WHERE is_bucking=TRUE) AS batang_bck,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=TRUE),0)::numeric,2)::float AS volume_bck,
                COUNT(DISTINCT no_skshhk) AS skshhk, COUNT(DISTINCT pembeli) AS pembeli
             FROM t_penjualan WHERE tanggal_skshhk IS NOT NULL").to_string(),
        (sql_bckb).to_string(),
        ("SELECT COUNT(*) AS total_potongan, ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)::float AS vol_potongan,
                COUNT(DISTINCT b.id_batang_induk) AS batang_dibucking,
                ROUND(COALESCE(SUM(lp.volume_m3),0)::numeric,2)::float AS vol_lhp_induk
             FROM t_bucking b JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk").to_string(),
        (format!(
            "SELECT kelompok_jenis, ({kelas_lhp}) AS kelas, COUNT(*) AS total_batang,
                    ROUND(SUM(volume_m3)::numeric,2)::float AS total_volume,
                    COUNT(*) FILTER(WHERE status_baris='AKTIF') AS stok_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,2)::float AS stok_volume,
                    COUNT(*) FILTER(WHERE status_baris='TERJUAL') AS terjual_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric,2)::float AS terjual_volume,
                    COUNT(*) FILTER(WHERE status_baris='DIBUCKING') AS bucking_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='DIBUCKING'),0)::numeric,2)::float AS bucking_volume_induk,
                    COUNT(*) FILTER(WHERE gr>0) AS batang_gr
             FROM t_lhp_batang GROUP BY kelompok_jenis, kelas ORDER BY kelompok_jenis, kelas")).to_string(),
        (format!(
            "SELECT l.kelompok_jenis, ({kelas_bck}) AS kelas,
                    ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)::float AS bck_vol_potongan,
                    COUNT(*) FILTER(WHERE NOT {sudah_jual}) AS bck_stok_batang,
                    ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE NOT {sudah_jual}),0)::numeric,2)::float AS bck_stok_volume,
                    COUNT(*) FILTER(WHERE {sudah_jual}) AS bck_terjual_batang,
                    ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE {sudah_jual}),0)::numeric,2)::float AS bck_terjual_volume
             FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk GROUP BY l.kelompok_jenis, kelas")).to_string(),
        ("SELECT kode_blok, COUNT(*) AS total_batang, ROUND(SUM(volume_m3)::numeric,2)::float AS total_volume,
                    COUNT(*) FILTER(WHERE status_baris='AKTIF') AS stok_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,2)::float AS stok_volume,
                    COUNT(*) FILTER(WHERE status_baris='TERJUAL') AS terjual_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric,2)::float AS terjual_volume,
                    COUNT(*) FILTER(WHERE status_baris='DIBUCKING') AS bucking_batang,
                    ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='DIBUCKING'),0)::numeric,2)::float AS bucking_volume_induk,
                    COUNT(DISTINCT jenis) AS jumlah_jenis
             FROM t_lhp_batang GROUP BY kode_blok ORDER BY kode_blok").to_string(),
        (format!(
            "SELECT l.kode_blok, ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)::float AS bck_vol_potongan,
                    COUNT(*) FILTER(WHERE NOT {sudah_jual}) AS bck_stok_batang,
                    ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE NOT {sudah_jual}),0)::numeric,2)::float AS bck_stok_volume,
                    COUNT(*) FILTER(WHERE {sudah_jual}) AS bck_terjual_batang,
                    ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE {sudah_jual}),0)::numeric,2)::float AS bck_terjual_volume
             FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk GROUP BY l.kode_blok")).to_string(),
        ("SELECT pembeli, COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric,2)::float AS volume,
                    COUNT(DISTINCT no_skshhk) AS skshhk,
                    ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='Meranti'),0)::numeric,2)::float AS vol_meranti,
                    ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='RC'),0)::numeric,2)::float AS vol_rc,
                    MAX(tanggal_skshhk)::text AS tgl_terakhir
             FROM (
                SELECT p.pembeli, p.volume_jual, p.no_skshhk, p.tanggal_skshhk, l.kelompok_jenis AS kj
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu WHERE p.is_bucking = FALSE
                UNION ALL
                SELECT p.pembeli, p.volume_jual, p.no_skshhk, p.tanggal_skshhk, l.kelompok_jenis AS kj
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu
                JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk WHERE p.is_bucking = TRUE
             ) pj GROUP BY pembeli ORDER BY volume DESC").to_string(),
        ("SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan_key, TO_CHAR(tanggal_skshhk,'MM/YYYY') AS label,
                    COUNT(*) AS batang, ROUND(SUM(volume_jual)::numeric,2)::float AS volume,
                    COUNT(DISTINCT no_skshhk) AS skshhk,
                    ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='Meranti'),0)::numeric,2)::float AS vol_meranti,
                    ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='RC'),0)::numeric,2)::float AS vol_rc
             FROM (
                SELECT p.tanggal_skshhk, p.volume_jual, p.no_skshhk, l.kelompok_jenis AS kj
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
                WHERE p.is_bucking = FALSE AND p.tanggal_skshhk IS NOT NULL
                UNION ALL
                SELECT p.tanggal_skshhk, p.volume_jual, p.no_skshhk, l.kelompok_jenis AS kj
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu
                JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE p.is_bucking = TRUE AND p.tanggal_skshhk IS NOT NULL
             ) pj GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM'), TO_CHAR(tanggal_skshhk,'MM/YYYY') ORDER BY bulan_key").to_string(),
        ("SELECT jenis, kelompok_jenis, COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric,2)::float AS volume
             FROM t_lhp_batang WHERE status_baris = 'AKTIF' GROUP BY jenis, kelompok_jenis ORDER BY volume DESC LIMIT 25").to_string(),
        ("SELECT jenis, kelompok_jenis, SUM(batang)::bigint AS batang, ROUND(SUM(volume)::numeric,2)::float AS volume
             FROM (
                SELECT jenis, kelompok_jenis, COUNT(*) AS batang, SUM(volume_m3) AS volume
                FROM t_lhp_batang WHERE status_baris = 'AKTIF' GROUP BY jenis, kelompok_jenis
                UNION ALL
                SELECT lp.jenis, lp.kelompok_jenis, COUNT(*) AS batang, SUM(b.volume_m3) AS volume
                FROM t_bucking b JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
                WHERE NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)
                GROUP BY lp.jenis, lp.kelompok_jenis
             ) s GROUP BY jenis, kelompok_jenis ORDER BY kelompok_jenis, volume DESC").to_string(),
        (format!(
            "SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan_key, COUNT(*) AS batang,
                    ROUND(SUM(volume)::numeric,2)::float AS volume, COUNT(DISTINCT no_skshhk) AS skshhk,
                    ROUND(COALESCE(SUM(volume) FILTER(WHERE kj='Meranti'),0)::numeric,2)::float AS vol_meranti,
                    ROUND(COALESCE(SUM(volume) FILTER(WHERE kj='RC'),0)::numeric,2)::float AS vol_rc
             FROM (
                SELECT p.tanggal_skshhk, p.volume_jual AS volume, p.no_skshhk, l.kelompok_jenis AS kj, p.id_kayu
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
                WHERE p.is_bucking = FALSE AND p.tanggal_skshhk BETWEEN {m1}::date AND {m2}::date
                UNION ALL
                SELECT p.tanggal_skshhk, p.volume_jual AS volume, p.no_skshhk, l.kelompok_jenis AS kj, p.id_kayu
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu
                JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE p.is_bucking = TRUE AND p.tanggal_skshhk BETWEEN {m1}::date AND {m2}::date
             ) pj GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM') ORDER BY 1")).to_string(),
        (format!(
            "SELECT TO_CHAR(tanggal_lhp,'YYYY-MM') AS bulan_key, COUNT(*) AS batang,
                    ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)::float AS volume
             FROM t_lhp_batang WHERE tanggal_lhp BETWEEN {m1}::date AND {m2}::date AND status_baris <> 'VOID'
             GROUP BY 1 ORDER BY 1")).to_string(),
    ];
    let mut c = s.pool.acquire().await.map_err(crate::db::galat_db)?;
    let rujukan: Vec<&str> = sqls.iter().map(String::as_str).collect();
    let mut h = crate::db::semua_banyak(&mut c, &rujukan).await?.into_iter();
    drop(c);
    let lhp = h.next().unwrap_or_default().into_iter().next();
    let bck_stok = h.next().unwrap_or_default().into_iter().next();
    let lhc = h.next().unwrap_or_default().into_iter().next();
    let pb = h.next().unwrap_or_default().into_iter().next();
    let pt = h.next().unwrap_or_default().into_iter().next();
    let bckb = h.next().unwrap_or_default().into_iter().next();
    let bck = h.next().unwrap_or_default().into_iter().next();
    let kelas = h.next().unwrap_or_default();
    let bck_kelas = h.next().unwrap_or_default();
    let blok = h.next().unwrap_or_default();
    let bck_blok = h.next().unwrap_or_default();
    let pembeli = h.next().unwrap_or_default();
    let bulanan = h.next().unwrap_or_default();
    let stok = h.next().unwrap_or_default();
    let stok_jenis = h.next().unwrap_or_default();
    let trend12 = h.next().unwrap_or_default();
    let trend12_lhp = h.next().unwrap_or_default();

    let mut lhp = lhp.unwrap_or_default();
    let bck_stok = bck_stok.unwrap_or_default();
    lhp.insert("stok_batang".into(), json!(n(&lhp, "stok_lhp_batang") + n(&bck_stok, "stok_bck_batang")));
    lhp.insert("stok_volume".into(), json!(round_py(f(&lhp, "stok_lhp_volume") + f(&bck_stok, "stok_bck_volume"), 2)));

    let mut bckb = bckb.unwrap_or_default();
    bckb.insert("vol_susut".into(), json!(round_py(f(&bckb, "vol_lhp_induk") - f(&bckb, "vol_potongan"), 2)));
    let mut bck = bck.unwrap_or_default();
    bck.insert("vol_susut".into(), json!(round_py(f(&bck, "vol_lhp_induk") - f(&bck, "vol_potongan"), 2)));

    // BCK ke kelas / blok: koreksi stok + terjual + selisih volume induk − potongan.
    let peta_kelas: HashMap<(String, String), &Baris> = bck_kelas
        .iter()
        .map(|r| ((t(r, "kelompok_jenis").unwrap_or("").to_string(), t(r, "kelas").unwrap_or("").to_string()), r))
        .collect();
    let mut kelas = kelas;
    for r in kelas.iter_mut() {
        let kunci = (t(r, "kelompok_jenis").unwrap_or("").to_string(), t(r, "kelas").unwrap_or("").to_string());
        let kosong = Baris::new();
        let b = peta_kelas.get(&kunci).copied().unwrap_or(&kosong);
        gabung_bck(r, b);
    }
    let peta_blok: HashMap<String, &Baris> = bck_blok.iter().map(|r| (t(r, "kode_blok").unwrap_or("").to_string(), r)).collect();
    let mut blok = blok;
    for r in blok.iter_mut() {
        let kosong = Baris::new();
        let b = peta_blok.get(t(r, "kode_blok").unwrap_or("")).copied().unwrap_or(&kosong);
        gabung_bck(r, b);
    }

    Ok(Data {
        tahun,
        bulan,
        generated_at,
        lhp,
        lhc: lhc.unwrap_or_default(),
        pb: pb.unwrap_or_default(),
        pt: pt.unwrap_or_default(),
        bckb,
        bck,
        kelas,
        blok,
        pembeli,
        bulanan,
        stok,
        stok_jenis,
        trend12,
        trend12_lhp,
    })
}

fn gabung_bck(r: &mut Baris, b: &Baris) {
    let stok_b = n(r, "stok_batang") + n(b, "bck_stok_batang");
    let stok_v = round_py(f(r, "stok_volume") + f(b, "bck_stok_volume"), 2);
    let jual_b = n(r, "terjual_batang") + n(b, "bck_terjual_batang");
    let jual_v = round_py(f(r, "terjual_volume") + f(b, "bck_terjual_volume"), 2);
    let selisih = round_py(f(r, "bucking_volume_induk") - f(b, "bck_vol_potongan"), 2);
    r.insert("stok_batang".into(), json!(stok_b));
    r.insert("stok_volume".into(), json!(stok_v));
    r.insert("terjual_batang".into(), json!(jual_b));
    r.insert("terjual_volume".into(), json!(jual_v));
    r.insert("bucking_vol_selisih".into(), json!(selisih));
}

/// "Januari 2026" dari `bulan_key` (YYYY-MM); cadangan: label asli.
pub fn label_bulan(r: &Baris) -> String {
    let bk = t(r, "bulan_key").unwrap_or("");
    if bk.len() >= 7 {
        if let (Ok(th), Ok(bl)) = (bk[..4].parse::<i32>(), bk[5..7].parse::<usize>()) {
            if (1..=12).contains(&bl) {
                return format!("{} {th}", BULAN_ID[bl]);
            }
        }
    }
    t(r, "label").unwrap_or("").to_string()
}

// ═══ Excel ═══════════════════════════════════════════════════

const BIRU: u32 = 0x8FAADC;
const KUNING: u32 = 0xFFF2CC;
const FV: &str = "#,##0.00";
const FN: &str = "#,##0";
const FP: &str = "0.0\"%\"";
const FONT: &str = "DIN Light";

fn tebal(g: F, b: bool) -> F {
    if b { g.tebal() } else { g }
}
fn kotak(b: bool) -> F {
    tebal(F::new(FONT, 9.0), b).garis()
}
fn header_f() -> F {
    F::new(FONT, 9.0).tebal().latar(BIRU).rata(FormatAlign::Center).bungkus().garis()
}
fn total_f() -> F {
    F::new(FONT, 9.0).tebal().latar(KUNING).garis()
}

#[derive(Clone, Copy)]
enum Fmt {
    Teks,
    Int,
    Vol,
    Pct,
}

enum Isi {
    T(String),
    N(f64),
    R(String),
    /// Rumus beserta hasil tersimpannya.
    RN(String, f64),
}

struct Tabel<'a> {
    ws: &'a mut Worksheet,
    r: u32,
    fmt: Vec<Fmt>,
}

impl Tabel<'_> {
    fn header(&mut self, kolom: &[&str]) -> Result<(), XlsxError> {
        self.ws.set_row_height(self.r, 26)?;
        for (i, k) in kolom.iter().enumerate() {
            tulis(self.ws, self.r, i as u16, V::T(k), &header_f())?;
        }
        self.r += 1;
        Ok(())
    }
    fn baris(&mut self, sel: &[Isi], total: bool) -> Result<(), XlsxError> {
        for (i, s) in sel.iter().enumerate() {
            let fmt = self.fmt.get(i).copied().unwrap_or(Fmt::Teks);
            let dasar = if total { total_f() } else { kotak(false) };
            let g = match fmt {
                Fmt::Teks => dasar,
                Fmt::Int => dasar.rata(FormatAlign::Right).angka(FN),
                Fmt::Vol => dasar.rata(FormatAlign::Right).angka(FV),
                Fmt::Pct => dasar.rata(FormatAlign::Right).angka(FP),
            };
            match s {
                Isi::T(x) => tulis(self.ws, self.r, i as u16, V::T(x), &g)?,
                Isi::N(x) => tulis(self.ws, self.r, i as u16, V::N(*x), &g)?,
                Isi::R(x) => tulis(self.ws, self.r, i as u16, V::R(x), &g)?,
                Isi::RN(x, n) => tulis(self.ws, self.r, i as u16, V::RN(x, *n), &g)?,
            }
        }
        self.r += 1;
        Ok(())
    }
}

/// Persen 1 desimal seperti `pct()`: pembagi nol → 0.
fn rumus_pct(a: &str, b: &str) -> String {
    format!("=IF(N({b})=0,0,ROUND({a}/{b}*100,1))")
}

fn huruf(c: u16) -> String {
    let mut c = c as u32 + 1;
    let mut s = String::new();
    while c > 0 {
        let m = (c - 1) % 26;
        s.insert(0, (b'A' + m as u8) as char);
        c = (c - 1) / 26;
    }
    s
}

/// Kop: logo, nama perusahaan, judul, periode. Mengembalikan baris pertama setelah kop.
fn kop(ws: &mut Worksheet, kolom_akhir: u16, judul: &str, d: &Data) -> Result<u32, XlsxError> {
    ws.set_screen_gridlines(false);
    crate::laporan_xlsx::pasang_logo(ws)?;
    ws.set_row_height(0, 64)?;
    gabung(ws, 0, 2, 0, kolom_akhir.max(3), V::T("PT ITCI KARTIKA UTAMA"), &F::new(FONT, 12.0).tebal().rata(FormatAlign::Left))?;
    gabung(ws, 1, 0, 1, kolom_akhir, V::T(judul), &F::new(FONT, 10.0).tebal().rata(FormatAlign::Center).bungkus())?;
    gabung(
        ws, 2, 0, 2, kolom_akhir,
        V::T(&format!("Periode: {} {}  |  Dibuat: {}", d.nama_bulan(), d.tahun, d.generated_at)),
        &F::new(FONT, 8.0).warna(0x666666).rata(FormatAlign::Center),
    )?;
    Ok(4)
}

fn bagian(ws: &mut Worksheet, r: u32, kolom_akhir: u16, teks: &str) -> Result<(), XlsxError> {
    gabung(ws, r, 0, r, kolom_akhir, V::T(teks), &F::new(FONT, 10.0).tebal().rata(FormatAlign::Left))
}

fn cetak(ws: &mut Worksheet, d: &Data, kolom_akhir: u16, baris_akhir: u32, ulang: Option<(u32, u32)>) -> Result<(), XlsxError> {
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.5, 0.5, 0.5, 0.5, 0.3, 0.3);
    ws.set_print_area(0, 0, baris_akhir, kolom_akhir)?;
    if let Some((a, b)) = ulang {
        ws.set_repeat_rows(a, b)?;
    }
    ws.set_header("&C&B&14 PUHH - PT. ITCI Kartika Utama");
    ws.set_footer(&format!("&LPeriode: {} {}&CDibuat: {}&RHal. &P dari &N", d.nama_bulan(), d.tahun, d.generated_at));
    Ok(())
}

fn sheet_ringkasan(ws: &mut Worksheet, d: &Data) -> Result<(), XlsxError> {
    let nm = d.nama_bulan();
    let (lhp, lhc, pb, pt, bck, bckb) = (&d.lhp, &d.lhc, &d.pb, &d.pt, &d.bck, &d.bckb);
    let stok_bck_unsold = bck.get("total_potongan").map(|_| n(bck, "total_potongan") - n(pt, "batang_bck")).unwrap_or(0);
    type Item = (&'static str, f64, Fmt, &'static str);
    let kiri: Vec<(String, Vec<Item>)> = vec![
        ("PRODUKSI LHP".into(), vec![
            ("Total Batang", f(lhp, "total_batang"), Fmt::Int, "btg"),
            ("Total Volume", f(lhp, "total_volume"), Fmt::Vol, "m³"),
            ("Jumlah Blok", f(lhp, "jumlah_blok"), Fmt::Int, "blok"),
            ("Jumlah Jenis Kayu", f(lhp, "jumlah_jenis"), Fmt::Int, "jenis"),
            ("Volume Meranti", f(lhp, "vol_meranti"), Fmt::Vol, "m³"),
            ("Volume RC", f(lhp, "vol_rc"), Fmt::Vol, "m³"),
        ]),
        ("STOK AKTIF (LHP + BUCKING)".into(), vec![
            ("Stok Batang (LHP+BCK)", f(lhp, "stok_batang"), Fmt::Int, "btg"),
            ("Stok Volume (LHP+BCK)", f(lhp, "stok_volume"), Fmt::Vol, "m³"),
            ("Stok LHP Aktif", f(lhp, "stok_lhp_batang"), Fmt::Int, "btg"),
            ("Stok BCK Unsold", stok_bck_unsold as f64, Fmt::Int, "pcs"),
            ("Batang GR (Loss)", f(lhp, "batang_gr"), Fmt::Int, "btg"),
            ("Volume GR (Loss)", f(lhp, "volume_gr"), Fmt::Vol, "m³"),
        ]),
        ("DATA LHC".into(), vec![
            ("Total LHC Terukur", f(lhc, "total"), Fmt::Int, "pohon"),
            ("Belum Diproses LHP", f(lhc, "belum_lhp"), Fmt::Int, "pohon"),
            ("Volume LHC", f(lhc, "volume"), Fmt::Vol, "m³"),
            ("Blok Aktif", f(lhc, "blok"), Fmt::Int, "blok"),
        ]),
    ];
    let kanan: Vec<(String, Vec<Item>)> = vec![
        (format!("PENJUALAN {} INI (LOG + BCK)", nm.to_uppercase()), vec![
            ("Total Batang Terjual", f(pb, "batang"), Fmt::Int, "btg"),
            ("Total Volume Terjual", f(pb, "volume"), Fmt::Vol, "m³"),
            ("  - Log", f(pb, "volume_log"), Fmt::Vol, "m³"),
            ("  - Bucking", f(pb, "volume_bck"), Fmt::Vol, "m³"),
            ("Jumlah SKSHHK", f(pb, "skshhk"), Fmt::Int, "dok"),
            ("Jumlah Pembeli", f(pb, "pembeli"), Fmt::Int, "pembeli"),
        ]),
        ("PENJUALAN KUMULATIF (LOG + BCK)".into(), vec![
            ("Total Batang Terjual", f(pt, "batang"), Fmt::Int, "btg"),
            ("Total Volume Terjual", f(pt, "volume"), Fmt::Vol, "m³"),
            ("  - Log", f(pt, "volume_log"), Fmt::Vol, "m³"),
            ("  - Bucking", f(pt, "volume_bck"), Fmt::Vol, "m³"),
            ("Total SKSHHK", f(pt, "skshhk"), Fmt::Int, "dok"),
            ("Total Pembeli", f(pt, "pembeli"), Fmt::Int, "pembeli"),
        ]),
        (format!("BUCKING {} INI", nm.to_uppercase()), vec![
            ("Batang Dibucking", f(bckb, "batang_dibucking"), Fmt::Int, "btg"),
            ("Total Potongan", f(bckb, "total_potongan"), Fmt::Int, "pcs"),
            ("Volume Potongan", f(bckb, "vol_potongan"), Fmt::Vol, "m³"),
            ("Volume LHP Induk", f(bckb, "vol_lhp_induk"), Fmt::Vol, "m³"),
            ("Susut Bucking", f(bckb, "vol_susut"), Fmt::Vol, "m³"),
        ]),
    ];

    let mut r0 = kop(ws, 7, "LAPORAN OPERASIONAL PUHH — RINGKASAN", d)?;
    let mut akhir = r0;
    for (c0, blok) in [(0u16, &kiri), (4u16, &kanan)] {
        let mut r = r0;
        let kol_nilai = huruf(c0 + 1);
        for (judul, items) in blok {
            let mut baris_lbl: HashMap<&str, u32> = HashMap::new();
            for (i, h) in [judul.as_str(), "Nilai", "Satuan"].iter().enumerate() {
                tulis(ws, r, c0 + i as u16, V::T(h), &header_f().rata(if i == 0 { FormatAlign::Left } else { FormatAlign::Center }))?;
            }
            r += 1;
            for (lbl, nilai, fmt, sat) in items {
                tulis(ws, r, c0, V::T(lbl), &kotak(false))?;
                let g = kotak(true).rata(FormatAlign::Right).angka(if matches!(fmt, Fmt::Vol) { FV } else { FN });
                match (*lbl, baris_lbl.get("Volume LHP Induk"), baris_lbl.get("Volume Potongan")) {
                    ("Susut Bucking", Some(a), Some(b)) => {
                        let f = format!("={kol_nilai}{}-{kol_nilai}{}", a + 1, b + 1);
                        tulis(ws, r, c0 + 1, V::RN(&f, *nilai), &g)?
                    }
                    _ => tulis(ws, r, c0 + 1, V::N(*nilai), &g)?,
                }
                baris_lbl.insert(*lbl, r);
                tulis(ws, r, c0 + 2, V::T(sat), &kotak(false).rata(FormatAlign::Center))?;
                r += 1;
            }
            r += 1;
        }
        akhir = akhir.max(r);
    }
    r0 = akhir;
    for (c, w) in [(0u16, 30.0), (1, 15.0), (2, 9.0), (3, 3.0), (4, 32.0), (5, 15.0), (6, 9.0)] {
        ws.set_column_width(c, w)?;
    }
    cetak(ws, d, 6, r0.saturating_sub(1), None)
}

/// Satu baris isi tabel LHP per kelas/blok dari `Baris`.
fn angka_lhp(r: &Baris, kunci: &[&str]) -> Vec<Isi> {
    kunci.iter().map(|k| Isi::N(f(r, k))).collect()
}

fn sheet_lhp(ws: &mut Worksheet, d: &Data) -> Result<(), XlsxError> {
    let mut r = kop(ws, 10, &format!("REKAPITULASI LHP — {} {}", d.nama_bulan().to_uppercase(), d.tahun), d)?;
    bagian(ws, r, 10, "A.  Rekapitulasi per Kelompok Jenis & Kelas Diameter")?;
    r += 1;
    let mut tb = Tabel {
        ws,
        r,
        fmt: vec![Fmt::Teks, Fmt::Teks, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Int],
    };
    let hdr_start = tb.r;
    tb.header(&["Kelompok Jenis", "Kelas Diameter", "Total Batang", "Total Volume (m³)", "Stok (btg)", "Stok (m³)", "Terjual (btg)", "Terjual (m³)", "Dibucking (btg)", "Vol Selisih Bckg (m³)", "Batang GR"])?;
    let kunci = ["total_batang", "total_volume", "stok_batang", "stok_volume", "terjual_batang", "terjual_volume", "bucking_batang", "bucking_vol_selisih", "batang_gr"];
    let mut subtotal_baris: Vec<u32> = Vec::new();
    let mut awal_grup: Option<(String, u32)> = None;
    let rumus_sum = |kol: u16, a: u32, b: u32| format!("=SUM({c}{}:{c}{})", a + 1, b + 1, c = huruf(kol));
    let mut tutup = |tb: &mut Tabel, grup: &(String, u32), subs: &mut Vec<u32>| -> Result<(), XlsxError> {
        let (nama, mulai) = grup;
        let akhir = tb.r - 1;
        let mut sel = vec![Isi::T(format!("SUBTOTAL {nama}")), Isi::T(String::new())];
        for i in 0..9u16 {
            sel.push(Isi::R(rumus_sum(2 + i, *mulai, akhir)));
        }
        subs.push(tb.r);
        tb.baris(&sel, true)
    };
    for row in &d.kelas {
        let grp = t(row, "kelompok_jenis").unwrap_or("").to_string();
        if let Some(g) = &awal_grup {
            if g.0 != grp {
                let g2 = g.clone();
                tutup(&mut tb, &g2, &mut subtotal_baris)?;
                awal_grup = None;
            }
        }
        if awal_grup.is_none() {
            awal_grup = Some((grp.clone(), tb.r));
        }
        let mut sel = vec![Isi::T(grp), Isi::T(t(row, "kelas").unwrap_or("").to_string())];
        sel.extend(angka_lhp(row, &kunci));
        tb.baris(&sel, false)?;
    }
    if let Some(g) = awal_grup.clone() {
        tutup(&mut tb, &g, &mut subtotal_baris)?;
    }
    let mut gt = vec![Isi::T("GRAND TOTAL".into()), Isi::T(String::new())];
    for i in 0..9u16 {
        let c = huruf(2 + i);
        gt.push(if subtotal_baris.is_empty() {
            Isi::N(0.0)
        } else {
            Isi::R(format!("={}", subtotal_baris.iter().map(|b| format!("{c}{}", b + 1)).collect::<Vec<_>>().join("+")))
        });
    }
    tb.baris(&gt, true)?;

    // B. per blok
    tb.r += 1;
    bagian(tb.ws, tb.r, 10, "B.  Rekapitulasi per Blok RKT")?;
    tb.r += 1;
    tb.fmt = vec![Fmt::Teks, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Int, Fmt::Pct];
    let blok_hdr = tb.r;
    tb.header(&["Blok RKT", "Total Batang", "Total Volume (m³)", "Stok (btg)", "Stok (m³)", "Terjual (btg)", "Terjual (m³)", "Dibucking (btg)", "Jumlah Jenis", "% Terjual"])?;
    let mulai = tb.r;
    for row in &d.blok {
        let mut sel = vec![Isi::T(t(row, "kode_blok").unwrap_or("").to_string())];
        sel.extend(angka_lhp(row, &["total_batang", "total_volume", "stok_batang", "stok_volume", "terjual_batang", "terjual_volume", "bucking_batang", "jumlah_jenis"]));
        let x = tb.r + 1;
        sel.push(Isi::RN(rumus_pct(&format!("F{x}"), &format!("B{x}")), pct(f(row, "terjual_batang"), f(row, "total_batang"))));
        tb.baris(&sel, false)?;
    }
    let akhir = tb.r.saturating_sub(1);
    let (tot_b, tot_t): (f64, f64) = d.blok.iter().fold((0.0, 0.0), |a, x| (a.0 + f(x, "total_batang"), a.1 + f(x, "terjual_batang")));
    if !d.blok.is_empty() {
        let mut sel = vec![Isi::T("TOTAL".into())];
        for i in 1..=7u16 {
            sel.push(Isi::R(rumus_sum(i, mulai, akhir)));
        }
        sel.push(Isi::T(String::new()));
        let x = tb.r + 1;
        sel.push(Isi::RN(rumus_pct(&format!("F{x}"), &format!("B{x}")), pct(tot_t, tot_b)));
        tb.baris(&sel, true)?;
    }
    let r_akhir = tb.r.saturating_sub(1);
    for (c, w) in [(0u16, 30.0), (1, 14.0), (2, 14.0), (3, 12.0), (4, 14.0), (5, 12.0), (6, 14.0), (7, 14.0), (8, 14.0), (9, 14.0), (10, 11.0)] {
        ws_lebar(tb.ws, c, w)?;
    }
    let _ = (hdr_start, blok_hdr);
    cetak(tb.ws, d, 10, r_akhir, None)
}

fn ws_lebar(ws: &mut Worksheet, c: u16, w: f64) -> Result<(), XlsxError> {
    ws.set_column_width(c, w).map(|_| ())
}

fn sheet_penjualan(ws: &mut Worksheet, d: &Data) -> Result<(), XlsxError> {
    let mut r = kop(ws, 7, &format!("REKAPITULASI PENJUALAN — {} {}", d.nama_bulan().to_uppercase(), d.tahun), d)?;
    bagian(ws, r, 7, "A.  Rekap Penjualan per Pembeli — Log + Bucking (Kumulatif)")?;
    r += 1;
    let mut tb = Tabel { ws, r, fmt: vec![Fmt::Int, Fmt::Teks, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Vol, Fmt::Teks] };
    tb.header(&["No", "Nama Pembeli", "Batang", "Volume (m³)", "SKSHHK", "Vol Meranti (m³)", "Vol RC (m³)", "Tgl Terakhir"])?;
    let mulai = tb.r;
    for (i, row) in d.pembeli.iter().enumerate() {
        let tgl: String = t(row, "tgl_terakhir").unwrap_or("").chars().take(10).collect();
        tb.baris(
            &[Isi::N((i + 1) as f64), Isi::T(t(row, "pembeli").unwrap_or("").to_string()), Isi::N(f(row, "batang")), Isi::N(f(row, "volume")),
              Isi::N(f(row, "skshhk")), Isi::N(f(row, "vol_meranti")), Isi::N(f(row, "vol_rc")), Isi::T(tgl)],
            false,
        )?;
    }
    let akhir = tb.r.saturating_sub(1);
    if !d.pembeli.is_empty() {
        let s = |c: u16| Isi::R(format!("=SUM({c}{}:{c}{})", mulai + 1, akhir + 1, c = huruf(c)));
        tb.baris(&[Isi::T(String::new()), Isi::T("TOTAL".into()), s(2), s(3), s(4), s(5), s(6), Isi::T(String::new())], true)?;
    }

    tb.r += 1;
    bagian(tb.ws, tb.r, 7, "B.  Trend Penjualan per Bulan — Log + Bucking")?;
    tb.r += 1;
    tb.fmt = vec![Fmt::Int, Fmt::Teks, Fmt::Int, Fmt::Vol, Fmt::Int, Fmt::Vol, Fmt::Vol, Fmt::Pct];
    tb.header(&["No", "Periode", "Batang", "Volume (m³)", "SKSHHK", "Vol Meranti (m³)", "Vol RC (m³)", "% Meranti"])?;
    let mulai = tb.r;
    for (i, row) in d.bulanan.iter().enumerate() {
        tb.baris(
            &[Isi::N((i + 1) as f64), Isi::T(label_bulan(row)), Isi::N(f(row, "batang")), Isi::N(f(row, "volume")), Isi::N(f(row, "skshhk")),
              Isi::N(f(row, "vol_meranti")), Isi::N(f(row, "vol_rc")),
              Isi::RN(rumus_pct(&format!("F{}", tb.r + 1), &format!("D{}", tb.r + 1)), pct(f(row, "vol_meranti"), f(row, "volume")))],
            false,
        )?;
    }
    let akhir = tb.r.saturating_sub(1);
    if !d.bulanan.is_empty() {
        let (vm, vt) = d.bulanan.iter().fold((0.0, 0.0), |a, x| (a.0 + f(x, "vol_meranti"), a.1 + f(x, "volume")));
        let s = |c: u16| Isi::R(format!("=SUM({c}{}:{c}{})", mulai + 1, akhir + 1, c = huruf(c)));
        let x = tb.r + 1;
        tb.baris(&[Isi::T(String::new()), Isi::T("TOTAL".into()), s(2), s(3), s(4), s(5), s(6), Isi::RN(rumus_pct(&format!("F{x}"), &format!("D{x}")), pct(vm, vt))], true)?;
    }
    let r_akhir = tb.r.saturating_sub(1);
    for (c, w) in [(0u16, 6.0), (1, 34.0), (2, 12.0), (3, 16.0), (4, 11.0), (5, 18.0), (6, 14.0), (7, 13.0)] {
        ws_lebar(tb.ws, c, w)?;
    }
    cetak(tb.ws, d, 7, r_akhir, None)
}

fn sheet_stok(ws: &mut Worksheet, d: &Data) -> Result<(), XlsxError> {
    let mut r = kop(ws, 5, &format!("STOK AKTIF & BUCKING — {} {}", d.nama_bulan().to_uppercase(), d.tahun), d)?;
    bagian(ws, r, 5, "A.  Stok Aktif per Jenis Kayu (25 teratas)")?;
    r += 1;
    let mut tb = Tabel { ws, r, fmt: vec![Fmt::Int, Fmt::Teks, Fmt::Teks, Fmt::Int, Fmt::Vol, Fmt::Pct] };
    tb.header(&["No", "Jenis Kayu", "Kelompok", "Batang Stok", "Volume Stok (m³)", "% dari Stok Total"])?;
    let total_v: f64 = d.stok.iter().map(|x| f(x, "volume")).sum();
    let mulai = tb.r;
    // baris TOTAL STOK (1-based) = setelah seluruh baris data
    let x_tot = mulai + d.stok.len() as u32 + 1;
    for (i, row) in d.stok.iter().enumerate() {
        let x = tb.r + 1;
        tb.baris(
            &[Isi::N((i + 1) as f64), Isi::T(t(row, "jenis").unwrap_or("").to_string()), Isi::T(t(row, "kelompok_jenis").unwrap_or("").to_string()),
              Isi::N(f(row, "batang")), Isi::N(f(row, "volume")),
              Isi::RN(rumus_pct(&format!("E{x}"), &format!("$E${x_tot}")), pct(f(row, "volume"), total_v))],
            false,
        )?;
    }
    let akhir = tb.r.saturating_sub(1);
    if !d.stok.is_empty() {
        let s = |c: u16| Isi::R(format!("=SUM({c}{}:{c}{})", mulai + 1, akhir + 1, c = huruf(c)));
        tb.baris(&[Isi::T(String::new()), Isi::T("TOTAL STOK".into()), Isi::T(String::new()), s(3), s(4),
            Isi::RN(rumus_pct(&format!("SUM(E{}:E{})", mulai + 1, akhir + 1), &format!("E{x_tot}")), if total_v == 0.0 { 0.0 } else { 100.0 })], true)?;
    }

    tb.r += 1;
    bagian(tb.ws, tb.r, 5, "B.  Ringkasan Proses Bucking")?;
    tb.r += 1;
    tb.fmt = vec![Fmt::Teks, Fmt::Vol, Fmt::Teks];
    tb.header(&["Parameter", "Nilai", "Satuan"])?;
    let b = &d.bck;
    let rows: [(&str, f64, &str, Fmt); 6] = [
        ("Batang Asli Dibucking", f(b, "batang_dibucking"), "batang", Fmt::Int),
        ("Total Potongan Dihasilkan", f(b, "total_potongan"), "pcs", Fmt::Int),
        ("Volume LHP Induk (Sebelum)", f(b, "vol_lhp_induk"), "m³", Fmt::Vol),
        ("Volume Potongan (Sesudah)", f(b, "vol_potongan"), "m³", Fmt::Vol),
        ("Susut Volume Bucking", f(b, "vol_susut"), "m³", Fmt::Vol),
        ("% Susut", pct(f(b, "vol_susut"), f(b, "vol_lhp_induk")), "%", Fmt::Pct),
    ];
    // baris 1-based: Induk = awal+3, Potongan = awal+4, Susut = awal+5
    let awal = tb.r;
    for (i, (lbl, nilai, sat, fmt)) in rows.into_iter().enumerate() {
        tb.fmt = vec![Fmt::Teks, fmt, Fmt::Teks];
        let isi = match i {
            4 => Isi::RN(format!("=B{}-B{}", awal + 3, awal + 4), nilai),
            5 => Isi::RN(rumus_pct(&format!("B{}", awal + 5), &format!("B{}", awal + 3)), nilai),
            _ => Isi::N(nilai),
        };
        tb.baris(&[Isi::T(lbl.into()), isi, Isi::T(sat.into())], false)?;
    }
    let r_akhir = tb.r.saturating_sub(1);
    for (c, w) in [(0u16, 8.0), (1, 30.0), (2, 14.0), (3, 14.0), (4, 18.0), (5, 18.0)] {
        ws_lebar(tb.ws, c, w)?;
    }
    cetak(tb.ws, d, 5, r_akhir, None)
}

pub fn buat_excel(d: &Data) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    sheet_ringkasan(wb.add_worksheet().set_name("Ringkasan")?, d)?;
    sheet_lhp(wb.add_worksheet().set_name("Rekap LHP")?, d)?;
    sheet_penjualan(wb.add_worksheet().set_name("Rekap Penjualan")?, d)?;
    sheet_stok(wb.add_worksheet().set_name("Stok & Bucking")?, d)?;
    wb.save_to_buffer()
}

pub fn nama_berkas(tahun: i32, bulan: usize, ext: &str) -> String {
    format!("PUHH_Laporan_PUHH_{}_{tahun}.{ext}", BULAN_PENDEK[bulan])
}

async fn excel(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Result<Response, ApiError> {
    let (tahun, bulan) = periode(&a)?;
    let d = ambil(&s, tahun, bulan).await?;
    let bytes = buat_excel(&d).map_err(|e| {
        eprintln!("Gagal membuat laporan Excel dashboard: {e}");
        galat_500()
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&nama_berkas(tahun, bulan, "xlsx"))),
        ],
        bytes,
    )
        .into_response())
}

//! `/api/laporan/lmkb` — padanan `services/lmkb_service.py::hitung_lmkb`.
//! Mutasi kayu bulat per kelompok jenis × kelas diameter: saldo awal, masuk, keluar, saldo akhir.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, galat, jawab, Baris, Hasil, Q};
use crate::py::arg_int;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/lmkb", get(lmkb))
}

pub const KELOMPOK: [&str; 3] = ["Meranti", "RC", "KI"];
pub const DIAM: [&str; 6] = ["KBK", "KBS", "KB_30", "KB_40", "KB_50", "KB_60"];
pub const DIAM_LABEL: [&str; 6] = ["KBK (≤19 cm)", "KBS (20-29 cm)", "KB 30-39 cm", "KB 40-49 cm", "KB 50-59 cm", "KB ≥60 cm"];

pub fn kelas_sql(alias: &str) -> String {
    format!(
        "CASE WHEN {a}.diameter_rata_cm <= 19 THEN 'KBK' WHEN {a}.diameter_rata_cm <= 29 THEN 'KBS'
              WHEN {a}.diameter_rata_cm <= 39 THEN 'KB_30' WHEN {a}.diameter_rata_cm <= 49 THEN 'KB_40'
              WHEN {a}.diameter_rata_cm <= 59 THEN 'KB_50' ELSE 'KB_60' END",
        a = alias
    )
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Sel {
    pub batang: i64,
    pub volume: f64,
}

pub type Peta = HashMap<(String, String), Sel>;

pub fn ke_peta(rows: &[Baris]) -> Peta {
    let mut m = Peta::new();
    for r in rows {
        let k = (
            r.get("kelompok_jenis").and_then(Value::as_str).unwrap_or("").to_string(),
            r.get("kelas_diam").and_then(Value::as_str).unwrap_or("").to_string(),
        );
        let b = match r.get("batang") {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0) as i64,
            Some(Value::String(s)) => s.parse::<f64>().unwrap_or(0.0) as i64,
            _ => 0,
        };
        let v = match r.get("volume") {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(Value::String(s)) => s.parse().unwrap_or(0.0),
            _ => 0.0,
        };
        m.insert(k, Sel { batang: b, volume: v });
    }
    m
}

pub fn tambah(a: &Peta, b: &Peta) -> Peta {
    let mut hasil = a.clone();
    for (k, v) in b {
        match hasil.get_mut(k) {
            Some(x) => {
                x.batang += v.batang;
                x.volume = round_py(x.volume + v.volume, 2);
            }
            None => {
                hasil.insert(k.clone(), *v);
            }
        }
    }
    hasil
}

/// Saldo awal batang LHP: batang yang kini AFKIR tetap stok bila dokumennya bertanggal >= `t`.
pub fn sa_afkir_batang(t: &str) -> String {
    format!(
        "OR (l.status_baris::text = 'AFKIR' AND EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                 WHERE ab.id_kayu = l.id_kayu AND ab.is_bucking = FALSE AND a.tanggal >= {t}::date))"
    )
}

/// Saldo awal potongan bucking: potongan yang di-afkir sebelum `t` sudah keluar.
pub fn sa_afkir_potongan(t: &str) -> String {
    format!(
        "AND NOT EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                 WHERE ab.id_kayu = b.id_potongan AND ab.is_bucking = TRUE AND a.tanggal < {t}::date)"
    )
}

/// Keluar lewat dokumen DKDS / Afkir kayu bulat pada bulan `tgl_awal`: (DKDS, AFKIR).
/// Batang memakai kelas diameter batang, potongan memakai kelas potongan (kelompok dari induk).
pub async fn keluar_afkir(s: &AppState, tgl_awal: &str, tpk: Option<&str>) -> Result<(Peta, Peta), ApiError> {
    let (dlog, dbck) = (kelas_sql("l"), kelas_sql("b"));
    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c1 = tpk.map(|x| format!("AND l.tpk_hutan = {}", p.ikat_str(x))).unwrap_or_default();
    let t2 = p.ikat_str(tgl_awal);
    let c2 = tpk.map(|x| format!("AND l.tpk_hutan = {}", p.ikat_str(x))).unwrap_or_default();
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT jenis_dokumen, kelompok_jenis, kelas_diam, COUNT(*)::bigint AS batang, ROUND(SUM(volume)::numeric, 2)::float8 AS volume
             FROM (
                SELECT a.jenis_dokumen, l.kelompok_jenis, ({dlog}) AS kelas_diam, l.volume_m3 AS volume
                FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id JOIN t_lhp_batang l ON l.id_kayu = ab.id_kayu
                WHERE ab.is_bucking = FALSE AND DATE_TRUNC('month', a.tanggal) = DATE_TRUNC('month', {t1}::date) {c1}
                UNION ALL
                SELECT a.jenis_dokumen, l.kelompok_jenis, ({dbck}) AS kelas_diam, b.volume_m3
                FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id JOIN t_bucking b ON b.id_potongan = ab.id_kayu
                JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE ab.is_bucking = TRUE AND DATE_TRUNC('month', a.tanggal) = DATE_TRUNC('month', {t2}::date) {c2}
             ) x GROUP BY jenis_dokumen, kelompok_jenis, kelas_diam"
        ),
    )
    .await?;
    let pilih = |j: &str| -> Vec<Baris> { rows.iter().filter(|r| r.get("jenis_dokumen").and_then(Value::as_str) == Some(j)).cloned().collect() };
    Ok((ke_peta(&pilih("DKDS")), ke_peta(&pilih("AFKIR"))))
}

pub struct Mutasi {
    pub saldo: Peta,
    pub masuk: Peta,
    pub keluar: Peta,
}

/// Enam kueri LMKB (saldo awal, masuk LHP + bucking, keluar log + bucking).
pub async fn kumpulkan(s: &AppState, tgl_awal: &str, kode_tpk: Option<&str>) -> Result<Mutasi, ApiError> {
    let ada_tpk = baris1(s, &Param::default(), "SELECT 1 AS x FROM t_lhp_batang WHERE tpk_hutan IS NOT NULL LIMIT 1").await?.is_some();
    let tpk = kode_tpk.filter(|k| !k.is_empty() && ada_tpk);
    let dlog = kelas_sql("l");
    let dbck = kelas_sql("b");

    // tiap kueri: Param sendiri, tpk diikat tepat di posisi pemakaiannya
    let kond = |p: &mut Param| -> String {
        match tpk {
            Some(t) => format!("AND l.tpk_hutan = {}", p.ikat_str(t)),
            None => String::new(),
        }
    };

    let mut p = Param::default();
    let t = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let masuk_lhp = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_lhp_batang l WHERE DATE_TRUNC('month', l.tanggal_lhp) = DATE_TRUNC('month', {t}::date) {c}
             GROUP BY l.kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c1 = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let c2 = kond(&mut p);
    let masuk_bck = baris(
        s,
        &p,
        &format!(
            "SELECT kelompok_jenis, kelas_diam, SUM(batang)::bigint AS batang, ROUND(SUM(volume)::numeric, 2)::float8 AS volume
             FROM (
                SELECT l.kelompok_jenis, ({dbck}) AS kelas_diam, 1 AS batang, b.volume_m3 AS volume
                FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE DATE_TRUNC('month', b.tanggal_bucking) = DATE_TRUNC('month', {t1}::date) {c1}
                UNION ALL
                SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, -1 AS batang, -l.volume_m3 AS volume
                FROM t_lhp_batang l
                WHERE EXISTS (SELECT 1 FROM t_bucking b2 WHERE b2.id_batang_induk = l.id_kayu
                              AND DATE_TRUNC('month', b2.tanggal_bucking) = DATE_TRUNC('month', {t2}::date)) {c2}
             ) sub GROUP BY kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    let mut p = Param::default();
    let t = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let keluar_log = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float8 AS volume
             FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
             WHERE p.is_bucking = FALSE AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', {t}::date) {c}
             GROUP BY l.kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    let mut p = Param::default();
    let t = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let keluar_bck = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dbck}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float8 AS volume
             FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
             WHERE p.is_bucking = TRUE AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', {t}::date) {c}
             GROUP BY l.kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let t3 = p.ikat_str(tgl_awal);
    let t4 = p.ikat_str(tgl_awal);
    let saldo_log = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_lhp_batang l WHERE l.tanggal_lhp < {t1}::date {c}
               AND (l.status_baris = 'AKTIF'
                    OR (l.status_baris = 'TERJUAL' AND EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu
                          AND p.is_bucking = FALSE AND p.tanggal_skshhk >= {t2}::date))
                    OR (l.status_baris = 'DIBUCKING' AND EXISTS (SELECT 1 FROM t_bucking bk WHERE bk.id_batang_induk = l.id_kayu
                          AND bk.tanggal_bucking >= {t3}::date))
                    {af})
             GROUP BY l.kelompok_jenis, kelas_diam",
            af = sa_afkir_batang(&t4)
        ),
    )
    .await?;

    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let t3 = p.ikat_str(tgl_awal);
    let saldo_bck = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dbck}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(b.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
             WHERE b.tanggal_bucking < {t1}::date {c}
               AND (NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)
                    OR EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
                               AND p.tanggal_skshhk >= {t2}::date))
               {af}
             GROUP BY l.kelompok_jenis, kelas_diam",
            af = sa_afkir_potongan(&t3)
        ),
    )
    .await?;
    let (dkds, afkir) = keluar_afkir(s, tgl_awal, tpk).await?;

    Ok(Mutasi {
        masuk: tambah(&ke_peta(&masuk_lhp), &ke_peta(&masuk_bck)),
        keluar: tambah(&tambah(&ke_peta(&keluar_log), &ke_peta(&keluar_bck)), &tambah(&dkds, &afkir)),
        saldo: tambah(&ke_peta(&saldo_log), &ke_peta(&saldo_bck)),
    })
}

const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

fn akhir_bulan(tahun: i32, bulan: u32) -> Option<u32> {
    let (ny, nm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1)?.pred_opt().map(|d| d.day())
}

async fn lmkb(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let hari = crate::industri::hari_ini();
    let tahun = arg_int(&a, "tahun", hari.year() as i64)?;
    let bulan = arg_int(&a, "bulan", hari.month() as i64)?;
    let tpk = a.get("tpk").map(String::as_str).filter(|x| !x.is_empty());
    if !(1..=12).contains(&bulan) {
        return galat(StatusCode::BAD_REQUEST, "Bulan harus 1-12");
    }
    jawab(StatusCode::OK, hitung(&s, tahun, bulan, tpk).await?)
}

/// `hitung_lmkb(tahun, bulan, tpk)`: data LMKB (header, detail per kelompok × kelas diameter, total).
/// Dipakai JSON `/api/laporan/lmkb` dan unduhan `format=docx`.
pub async fn hitung(s: &AppState, tahun: i64, bulan: i64, tpk: Option<&str>) -> Result<Value, ApiError> {
    let akhir = akhir_bulan(tahun as i32, bulan as u32).ok_or_else(crate::py::galat_500)?;
    let tgl_awal = format!("{tahun}-{bulan:02}-01");
    let tgl_akhir = format!("{tahun}-{bulan:02}-{akhir:02}");
    let m = kumpulkan(s, &tgl_awal, tpk).await?;

    let ambil = |p: &Peta, k: &str, d: &str| p.get(&(k.to_string(), d.to_string())).copied().unwrap_or_default();
    let mut detail = Vec::new();
    let mut total = [0.0f64; 8];
    for kel in KELOMPOK {
        let mut baris_j = Vec::new();
        let mut sub = [0.0f64; 8]; // sa_b sa_v m_b m_v k_b k_v sk_b sk_v
        for (i, d) in DIAM.iter().enumerate() {
            let (sa, ma, ke);
            let (sk_b, sk_v);
            if kel == "KI" {
                sa = Sel::default();
                ma = Sel::default();
                ke = Sel::default();
                sk_b = 0;
                sk_v = 0.0;
            } else {
                sa = ambil(&m.saldo, kel, d);
                ma = ambil(&m.masuk, kel, d);
                ke = ambil(&m.keluar, kel, d);
                sk_b = sa.batang + ma.batang - ke.batang;
                sk_v = round_py(sa.volume + ma.volume - ke.volume, 2);
            }
            baris_j.push(json!({
                "kelas_diam": d, "kelas_diam_label": DIAM_LABEL[i],
                "saldo_awal_batang": sa.batang, "saldo_awal_volume": sa.volume,
                "masuk_batang": ma.batang, "masuk_volume": ma.volume,
                "keluar_batang": ke.batang, "keluar_volume": ke.volume,
                "saldo_akhir_batang": sk_b, "saldo_akhir_volume": sk_v,
            }));
            sub[0] += sa.batang as f64;
            sub[1] = round_py(sub[1] + sa.volume, 2);
            sub[2] += ma.batang as f64;
            sub[3] = round_py(sub[3] + ma.volume, 2);
            sub[4] += ke.batang as f64;
            sub[5] = round_py(sub[5] + ke.volume, 2);
            sub[6] += sk_b as f64;
            sub[7] = round_py(sub[7] + sk_v, 2);
        }
        let nama = ["saldo_awal_b", "saldo_awal_v", "masuk_b", "masuk_v", "keluar_b", "keluar_v", "saldo_akhir_b", "saldo_akhir_v"];
        let mut sub_json = serde_json::Map::new();
        for (i, n) in nama.iter().enumerate() {
            sub_json.insert((*n).into(), if i % 2 == 0 { json!(sub[i] as i64) } else { json!(sub[i]) });
            total[i] = round_py(total[i] + sub[i], 2);
        }
        detail.push(json!({ "kelompok_jenis": kel, "baris": baris_j, "subtotal": sub_json }));
    }
    let nama = ["saldo_awal_b", "saldo_awal_v", "masuk_b", "masuk_v", "keluar_b", "keluar_v", "saldo_akhir_b", "saldo_akhir_v"];
    let mut total_json = serde_json::Map::new();
    for (i, n) in nama.iter().enumerate() {
        total_json.insert((*n).into(), if i % 2 == 0 { json!(total[i] as i64) } else { json!(total[i]) });
    }
    Ok(json!({
            "header": {
                "tahun": tahun, "bulan": bulan, "nama_bulan": BULAN_ID[bulan as usize],
                "periode": format!("{tgl_awal} s/d {tgl_akhir}"), "kode_tpk": tpk.unwrap_or("TPK-ANT-KM0"),
            },
            "detail": detail,
            "total": total_json,
        }))
}

//! `/api/laporan/rekap-bulanan/download` dan `/preview` — padanan `services/rekap_bulanan11_service.py`
//! (+ `rekap_bulanan_service.py`): 11 sheet penjualan & stok kayu kumulatif sampai akhir bulan terpilih.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, jawab, Baris, Hasil, Q};
use crate::industri_xlsx::{simpan, MIME_XLSX};
use crate::model_xlsx::{Isi, Lembar, O};
use crate::py::{galat_500, int_py};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use rust_xlsxwriter::Workbook;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/rekap-bulanan/download", get(unduh))
        .route("/api/laporan/rekap-bulanan/preview", get(pratinjau))
}

const BULAN_ID: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const FV: &str = "#,##0.00";
const FI: &str = "#,##0";
const HEAD: u32 = 0x8FAADC;
const TOT: u32 = 0xFFF2CC;
const KELAS6: [&str; 6] = ["10-19 cm", "20-29 cm", "30-39 cm", "40-49 cm", "50-59 cm", "60 cm Up"];

fn last_day(tahun: i64, bulan: i64) -> u32 {
    let (ny, nm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan + 1) };
    NaiveDate::from_ymd_opt(ny as i32, nm as u32, 1).and_then(|d| d.pred_opt()).map(|d| d.day()).unwrap_or(28)
}

fn norm_kel(k: Option<&str>) -> &'static str {
    if k.unwrap_or("").trim().to_lowercase().contains("meranti") { "Meranti" } else { "RC" }
}

fn kel_label(k: &str) -> &'static str {
    if k == "RC" { "Rimba Campuran" } else { "Meranti" }
}

fn is_industri(p: Option<&str>) -> bool {
    let p = p.unwrap_or("").trim().to_lowercase();
    ["itci kartika", "iui pt. itci", "iui itci"].iter().any(|k| p.contains(k))
}

fn norm_buyer(s: &str) -> String {
    // " ".join(s.strip().split()).title()
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .split(' ')
        .map(|w| {
            let mut lanjut = true;
            w.chars()
                .map(|c| {
                    if c.is_alphabetic() {
                        let r = if lanjut { c.to_uppercase().collect::<String>() } else { c.to_lowercase().collect::<String>() };
                        lanjut = false;
                        r
                    } else {
                        lanjut = true;
                        c.to_string()
                    }
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn kelas_diam(d: Option<f64>) -> &'static str {
    let Some(x) = d else { return "" };
    if x <= 19.0 { "10-19 cm" } else if x <= 29.0 { "20-29 cm" } else if x <= 39.0 { "30-39 cm" }
    else if x <= 49.0 { "40-49 cm" } else if x <= 59.0 { "50-59 cm" } else { "60 cm Up" }
}

fn f(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn fo(r: &Baris, k: &str) -> Option<f64> {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => s.parse().ok(),
        _ => None,
    }
}

fn t(r: &Baris, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(String::from)
}

fn tahun_dari_blok(kode: Option<&str>) -> String {
    let k = kode.unwrap_or("").trim_end();
    let akhir: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
    if akhir.len() == 4 && akhir.chars().all(|c| c.is_ascii_digit()) { akhir } else { String::new() }
}

fn prod_tahun(r: &Baris) -> String {
    let py = r.get("prod_tahun").and_then(Value::as_i64).unwrap_or(0);
    if py != 0 {
        return py.to_string();
    }
    let rkt = t(r, "tahun_rkt").filter(|x| !x.is_empty());
    rkt.unwrap_or_else(|| {
        let b = tahun_dari_blok(t(r, "kode_blok").as_deref());
        if b.is_empty() { "Lainnya".to_string() } else { b }
    })
}

// ═══ data ═══════════════════════════════════════════════════

struct Data {
    jual: Vec<Baris>,
    stok: Vec<Baris>,
    po_list: Vec<Baris>,
    stapel_jual: Vec<Baris>,
    stapel_lhp: (f64, f64),
}

async fn ambil_data(s: &AppState, tahun: i64, bulan: i64) -> Result<Data, ApiError> {
    let akhir = format!("{tahun}-{bulan:02}-{:02}", last_day(tahun, bulan));
    let mut p = Param::default();
    let a1 = p.ikat_str(&akhir);
    let jual = baris(
        s,
        &p,
        &format!(
            "SELECT p.pembeli, COALESCE(p.po_perjanjian, '') AS po,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm)::float8 AS diam,
                    COALESCE(lb.jenis, l.jenis) AS jenis, COALESCE(lb.tahun_rkt, l.tahun_rkt)::text AS tahun_rkt,
                    COALESCE(lb.kode_blok, l.kode_blok) AS kode_blok,
                    EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, l.tanggal_lhp, (lb.created_at AT TIME ZONE 'Asia/Makassar')::date, (l.created_at AT TIME ZONE 'Asia/Makassar')::date))::int AS prod_tahun,
                    EXTRACT(YEAR FROM p.tanggal_skshhk)::int AS jual_tahun, COUNT(*)::bigint AS batang,
                    ROUND(SUM(p.volume_jual)::numeric, 2)::float8 AS volume
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE p.tanggal_skshhk <= {a1}::date
             GROUP BY p.pembeli, p.po_perjanjian, COALESCE(lb.kelompok_jenis, l.kelompok_jenis),
                      COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm), COALESCE(lb.jenis, l.jenis),
                      COALESCE(lb.tahun_rkt, l.tahun_rkt), COALESCE(lb.kode_blok, l.kode_blok),
                      EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, l.tanggal_lhp, (lb.created_at AT TIME ZONE 'Asia/Makassar')::date, (l.created_at AT TIME ZONE 'Asia/Makassar')::date)),
                      EXTRACT(YEAR FROM p.tanggal_skshhk)"
        ),
    )
    .await?;

    let mut p = Param::default();
    let d: Vec<String> = (0..7).map(|_| p.ikat_str(&akhir)).collect();
    let stok = baris(
        s,
        &p,
        &format!(
            "WITH stok AS (
                SELECT l.kelompok_jenis, l.jenis, l.diameter_rata_cm AS diam, l.tahun_rkt, l.kode_blok,
                       EXTRACT(YEAR FROM COALESCE(l.tanggal_lhp, (l.created_at AT TIME ZONE 'Asia/Makassar')::date))::int AS prod_tahun, l.volume_m3
                FROM t_lhp_batang l
                WHERE l.status_baris <> 'VOID' AND COALESCE(l.tanggal_lhp, (l.created_at AT TIME ZONE 'Asia/Makassar')::date) <= {d0}::date
                  AND NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu AND p.is_bucking = FALSE AND p.tanggal_skshhk <= {d1}::date)
                  AND NOT EXISTS (SELECT 1 FROM t_bucking b WHERE b.id_batang_induk = l.id_kayu
                                  AND COALESCE(b.tanggal_bucking, l.tanggal_lhp, (l.created_at AT TIME ZONE 'Asia/Makassar')::date) <= {d2}::date)
                  -- DKDS/afkir kayu bulat keluar dari stok sejak tanggal dokumennya
                  AND NOT EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                                  WHERE ab.id_kayu = l.id_kayu AND ab.is_bucking = FALSE AND a.tanggal <= {d5}::date)
                UNION ALL
                SELECT lb.kelompok_jenis, lb.jenis, bk.diameter_rata_cm AS diam, lb.tahun_rkt, lb.kode_blok,
                       EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, (lb.created_at AT TIME ZONE 'Asia/Makassar')::date))::int AS prod_tahun, bk.volume_m3
                FROM t_bucking bk JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
                WHERE COALESCE(bk.tanggal_bucking, lb.tanggal_lhp, (lb.created_at AT TIME ZONE 'Asia/Makassar')::date) <= {d3}::date
                  AND NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = bk.id_potongan AND p.is_bucking = TRUE AND p.tanggal_skshhk <= {d4}::date)
                  AND NOT EXISTS (SELECT 1 FROM t_afkir_kb_batang ab JOIN t_afkir_kb a ON a.id = ab.afkir_id
                                  WHERE ab.id_kayu = bk.id_potongan AND ab.is_bucking = TRUE AND a.tanggal <= {d6}::date)
             )
             SELECT kelompok_jenis, jenis, diam::float8 AS diam, tahun_rkt::text AS tahun_rkt, kode_blok, prod_tahun,
                    COUNT(*)::bigint AS batang, ROUND(SUM(volume_m3)::numeric, 2)::float8 AS volume
             FROM stok GROUP BY kelompok_jenis, jenis, diam, tahun_rkt, kode_blok, prod_tahun",
            d0 = d[0], d1 = d[1], d2 = d[2], d3 = d[3], d4 = d[4], d5 = d[5], d6 = d[6]
        ),
    )
    .await?;

    let mut p = Param::default();
    let a = p.ikat_str(&akhir);
    let po_list = baris(
        s,
        &p,
        &format!(
            "SELECT c.nama_customer, p.no_po_kontrak, COALESCE(p.volume_meranti_m3, 0)::float8 AS po_meranti,
                    COALESCE(p.volume_rc_m3, 0)::float8 AS po_rc, COALESCE(p.volume_stapel_meranti_m3, 0)::float8 AS po_stapel_meranti,
                    COALESCE(p.volume_stapel_rc_m3, 0)::float8 AS po_stapel_rc
             FROM m_customer_po p JOIN m_customer c ON c.id = p.id_customer
             WHERE (p.created_at AT TIME ZONE 'Asia/Makassar')::date <= {a}::date ORDER BY c.nama_customer, p.no_po_kontrak"
        ),
    )
    .await?;

    let mut p = Param::default();
    let a = p.ikat_str(&akhir);
    let stapel_jual = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(c.nama_customer, ps.tujuan, '(Tanpa Buyer)') AS pembeli, COALESCE(ps.no_po, '') AS po, ps.jenis,
                    ROUND(SUM(ps.volume)::numeric, 2)::float8 AS volume
             FROM t_penjualan_stapel ps LEFT JOIN m_customer c ON c.id = ps.id_customer
             WHERE ps.tanggal <= {a}::date
             GROUP BY COALESCE(c.nama_customer, ps.tujuan, '(Tanpa Buyer)'), ps.no_po, ps.jenis ORDER BY pembeli, po, jenis"
        ),
    )
    .await?;

    let mut p = Param::default();
    let a = p.ikat_str(&akhir);
    let lhp = baris1(s, &p, &format!("SELECT ROUND(SUM(total_volume)::numeric, 2)::float8 AS volume FROM t_stapel_meter_lhp WHERE tanggal <= {a}::date"))
        .await?;
    let stapel_lhp = (0.0, lhp.as_ref().map(|x| f(x, "volume")).unwrap_or(0.0));
    Ok(Data { jual, stok, po_list, stapel_jual, stapel_lhp })
}

#[derive(Clone)]
struct Buyer {
    pembeli: String,
    vol: f64,
}

async fn jual_buyer(s: &AppState, tahun: i64, bulan: i64, mode: &str) -> Result<Vec<Buyer>, ApiError> {
    let akhir = format!("{tahun}-{bulan:02}-{:02}", last_day(tahun, bulan));
    let mut p = Param::default();
    let w = match mode {
        "bulan" => format!("tanggal_skshhk >= {}::date AND tanggal_skshhk <= {}::date", p.ikat_str(&format!("{tahun}-{bulan:02}-01")), p.ikat_str(&akhir)),
        "ytd" => format!("tanggal_skshhk >= {}::date AND tanggal_skshhk <= {}::date", p.ikat_str(&format!("{tahun}-01-01")), p.ikat_str(&akhir)),
        _ => format!("tanggal_skshhk <= {}::date", p.ikat_str(&akhir)),
    };
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT pembeli, ROUND(SUM(volume_jual)::numeric,2)::float AS vol FROM t_penjualan WHERE {w}
             GROUP BY pembeli HAVING SUM(volume_jual) > 0 ORDER BY pembeli"
        ),
    )
    .await?;
    let semua: Vec<Buyer> = rows.iter().map(|r| Buyer { pembeli: t(r, "pembeli").unwrap_or_default(), vol: f(r, "vol") }).collect();
    let ind: Vec<Buyer> = semua.iter().filter(|b| is_industri(Some(&b.pembeli))).cloned().collect();
    let ext: Vec<Buyer> = semua.iter().filter(|b| !is_industri(Some(&b.pembeli))).cloned().collect();
    Ok([ind, ext].concat())
}

struct Prod {
    btg_lalu: i64,
    vol_lalu: f64,
    btg_ini: i64,
    vol_ini: f64,
}

async fn prod_bulanan(s: &AppState, tabel: &str, kol: &str, tahun: i64, bulan: i64) -> Result<BTreeMap<String, BTreeMap<String, Prod>>, ApiError> {
    let bln1 = format!("{tahun}-{bulan:02}-01");
    let akhir = format!("{tahun}-{bulan:02}-{:02}", last_day(tahun, bulan));
    let mut p = Param::default();
    let m1 = p.ikat_str("%meranti%");
    let b1 = p.ikat_str(&bln1);
    let b2 = p.ikat_str(&bln1);
    let b3 = p.ikat_str(&bln1);
    let a1 = p.ikat_str(&akhir);
    let b4 = p.ikat_str(&bln1);
    let a2 = p.ikat_str(&akhir);
    let a3 = p.ikat_str(&akhir);
    let k1 = p.ikat_str(&format!("%RKT {tahun}"));
    let k2 = p.ikat_str(&format!("%RKT-CO {}", tahun - 1));
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(kode_blok,'-') AS blok, CASE WHEN kelompok_jenis ILIKE {m1} THEN 'Meranti' ELSE 'Rimba Campuran' END AS kel,
                    SUM(CASE WHEN {kol} < {b1}::date THEN 1 ELSE 0 END)::int AS btg_lalu,
                    ROUND(SUM(CASE WHEN {kol} < {b2}::date THEN volume_m3 ELSE 0 END)::numeric,2)::float AS vol_lalu,
                    SUM(CASE WHEN {kol} >= {b3}::date AND {kol} <= {a1}::date THEN 1 ELSE 0 END)::int AS btg_ini,
                    ROUND(SUM(CASE WHEN {kol} >= {b4}::date AND {kol} <= {a2}::date THEN volume_m3 ELSE 0 END)::numeric,2)::float AS vol_ini
             FROM {tabel}
             WHERE {kol} IS NOT NULL AND {kol} <= {a3}::date AND (kode_blok ILIKE {k1} OR kode_blok ILIKE {k2})
             GROUP BY COALESCE(kode_blok,'-'), CASE WHEN kelompok_jenis ILIKE {m1} THEN 'Meranti' ELSE 'Rimba Campuran' END"
        ),
    )
    .await?;
    let mut hasil: BTreeMap<String, BTreeMap<String, Prod>> = BTreeMap::new();
    for r in rows {
        let blok = t(&r, "blok").unwrap_or_default();
        let kel = t(&r, "kel").unwrap_or_default();
        hasil.entry(blok).or_default().entry(kel).or_insert(Prod {
            btg_lalu: r.get("btg_lalu").and_then(Value::as_i64).unwrap_or(0),
            vol_lalu: f(&r, "vol_lalu"),
            btg_ini: r.get("btg_ini").and_then(Value::as_i64).unwrap_or(0),
            vol_ini: f(&r, "vol_ini"),
        });
    }
    Ok(hasil)
}

// ═══ pembantu lembar ═══════════════════════════════════════

fn huruf(c: u32) -> String {
    crate::model_xlsx::kolom_huruf(c)
}

struct Ttd {
    nama: String,
    jab: String,
    gambar: Option<std::path::PathBuf>,
}

fn ttd(l: &mut Lembar, r: u32, col: u32, tt: &Ttd, merge2: bool) {
    let center = |l: &mut Lembar, rr: u32, v: &str, o: O| {
        if merge2 {
            l.mg(rr, col, rr, col + 1);
        }
        l.t(rr, col, v, o);
    };
    center(l, r, "Dibuat Oleh,", O::d().h("center").nb());
    if let Some(p) = &tt.gambar {
        l.gambar.push((r + 1, col, p.clone()));
    }
    center(l, r + 5, &tt.nama, O::d().h("center").b().u().nb());
    center(l, r + 6, &tt.jab, O::d().h("center").nb());
}

// ═══ sheet 1-3 ═════════════════════════════════════════════

fn sheet_penj(l: &mut Lembar, title: &str, buyers: &[Buyer], stok_tahun: &BTreeMap<String, f64>, tahun: i64, bulan: i64, tt: &Ttd, per_year: bool) {
    l.lebar(&[(1, 2.5), (2, 5.0), (3, 32.0), (4, 21.0), (5, 22.0)]);
    l.judul(1, 2, 5, title);
    l.mg(2, 2, 3, 2);
    l.t(2, 2, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 3, 3, 3);
    l.t(2, 3, "Mitra/Buyer", O::d().b().h("center").fill(HEAD));
    l.t(2, 4, "Total Volume Jual", O::d().b().h("center").fill(HEAD));
    l.t(2, 5, "Total Stok Akhir", O::d().b().h("center").fill(HEAD));
    l.t(3, 4, "(M3)", O::d().h("center").fill(HEAD));
    l.t(3, 5, "(M3)", O::d().h("center").fill(HEAD));

    let mut r = 4u32;
    let first = r;
    for (i, b) in buyers.iter().enumerate() {
        l.n(r, 2, (i + 1) as f64, O::d().h("center"));
        l.t(r, 3, &b.pembeli, O::d());
        l.n(r, 4, round_py(b.vol, 2), O::d().h("right").fmt(FV));
        l.k(r, 5, O::d());
        r += 1;
    }
    let last_buyer = if buyers.is_empty() { first } else { r - 1 };
    r += 1;

    let prior: BTreeMap<&String, f64> = stok_tahun.iter().filter(|(y, _)| y.chars().all(|c| c.is_ascii_digit()) && !y.is_empty() && y.parse::<i64>().map_or(false, |v| v < tahun)).map(|(y, v)| (y, *v)).collect();
    let curr = stok_tahun.get(&tahun.to_string()).copied().unwrap_or(0.0);
    let stok_first = r;
    if per_year {
        for (y, v) in &prior {
            l.mg(r, 2, r, 3);
            l.t(r, 2, &format!("Stok Kayu {y}"), O::d());
            l.k(r, 4, O::d());
            l.n(r, 5, round_py(*v, 2), O::d().h("right").fmt(FV));
            r += 1;
        }
    } else {
        l.mg(r, 2, r, 3);
        l.t(r, 2, &format!("Stok Kayu tahun {}", tahun - 1), O::d());
        l.k(r, 4, O::d());
        l.n(r, 5, round_py(prior.values().sum(), 2), O::d().h("right").fmt(FV));
        r += 1;
    }
    l.mg(r, 2, r, 3);
    l.t(r, 2, &format!("LHP s/d Bulan {} {}", BULAN_ID[bulan as usize], tahun), O::d());
    l.k(r, 4, O::d());
    l.n(r, 5, round_py(curr, 2), O::d().h("right").fmt(FV));
    let stok_last = r;
    r += 1;

    l.mg(r, 2, r, 3);
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    l.r(r, 4, &format!("=SUM(D{first}:D{last_buyer})"), O::d().b().h("right").fmt(FV).fill(TOT));
    l.r(r, 5, &format!("=SUM(E{stok_first}:E{stok_last})"), O::d().b().h("right").fmt(FV).fill(TOT));
    let grand_row = r;
    r += 2;

    l.t(r, 2, "Catatan  :", O::d().nb());
    r += 1;
    let ind_row = if !buyers.is_empty() && is_industri(Some(&buyers[0].pembeli)) { Some(first) } else { None };
    l.t(r, 2, "1. Pengangkutan ke industri Km. 41", O::d().nb());
    match ind_row {
        Some(x) => l.r(r, 4, &format!("=D{x}"), O::d().h("right").fmt(FV).nb()),
        None => l.n(r, 4, 0.0, O::d().h("right").fmt(FV).nb()),
    }
    let d_ind = r;
    r += 1;
    l.t(r, 2, "2. Penjualan ke Mitra/Buyer", O::d().nb());
    l.r(r, 4, &format!("=D{grand_row}-D{d_ind}"), O::d().h("right").fmt(FV).nb());
    ttd(l, r, 5, tt, false);
}

// ═══ sheet 4 ═══════════════════════════════════════════════

fn sheet4(l: &mut Lembar, d: &Data, tahun: i64, bulan: i64, tt: &Ttd) {
    l.lebar(&[(1, 4.5), (2, 22.0), (3, 18.0), (4, 18.0), (5, 23.8)]);
    l.judul(1, 1, 5, "Total Penjualan dan Stok Kayu Per Kelas Diameter");
    l.mg(2, 1, 3, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 2, 3, 2);
    l.t(2, 2, "Kelas Diameter", O::d().b().h("center").fill(HEAD));
    l.t(2, 3, "Volume Terjual", O::d().b().h("center").fill(HEAD).w());
    l.t(2, 4, "Stok Volume", O::d().b().h("center").fill(HEAD).w());
    l.t(2, 5, "Grand Total Volume", O::d().b().h("center").fill(HEAD).w());
    for c in [3, 4, 5] {
        l.t(3, c, "(M³)", O::d().h("center").fill(HEAD));
    }
    let mut jm: HashMap<(&str, &str), f64> = HashMap::new();
    let mut sm: HashMap<(&str, &str), f64> = HashMap::new();
    for r in &d.jual {
        *jm.entry((norm_kel(r.get("kelompok_jenis").and_then(Value::as_str)), kelas_diam(fo(r, "diam")))).or_insert(0.0) += f(r, "volume");
    }
    for r in &d.stok {
        *sm.entry((norm_kel(r.get("kelompok_jenis").and_then(Value::as_str)), kelas_diam(fo(r, "diam")))).or_insert(0.0) += f(r, "volume");
    }
    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, (kel, label)) in [("Meranti", "Meranti"), ("RC", "Rimba Campuran")].iter().enumerate() {
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, label, O::d().b());
        for c in [3, 4, 5] {
            l.k(r, c, O::d());
        }
        r += 1;
        let first = r;
        for kelas in KELAS6 {
            let lbl = kelas.trim_end_matches(" cm");
            l.t(r, 2, lbl, O::d());
            l.n(r, 3, round_py(jm.get(&(*kel, kelas)).copied().unwrap_or(0.0), 2), O::d().h("right").fmt(FV));
            l.n(r, 4, round_py(sm.get(&(*kel, kelas)).copied().unwrap_or(0.0), 2), O::d().h("right").fmt(FV));
            l.r(r, 5, &format!("=SUM(C{r}:D{r})"), O::d().h("right").fmt(FV));
            r += 1;
        }
        l.t(r, 2, "Sub Total", O::d().b());
        for (c, hh) in [(3u32, "C"), (4, "D"), (5, "E")] {
            l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
        }
        subs.push(r);
        r += 1;
    }
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    l.k(r, 1, O::d().fill(TOT));
    for (c, hh) in [(3u32, "C"), (4, "D"), (5, "E")] {
        l.r(r, c, &format!("={}", { let j = subs.iter().map(|s| format!("{hh}{s}")).collect::<Vec<_>>().join("+"); if j.is_empty() { "0".to_string() } else { j } }), O::d().b().h("right").fmt(FV).fill(TOT));
    }
    r += 2;
    l.t(r, 1, "Catatan :", O::d().nb());
    r += 1;
    l.t(r, 1, &format!("Penjualan mulai tahun 2024, 2025 sampai {} {}", BULAN_ID[bulan as usize], tahun), O::d().nb());
    ttd(l, r, 5, tt, false);
}

// ═══ sheet 5 ═══════════════════════════════════════════════

fn sheet5(l: &mut Lembar, d: &Data, tt: &Ttd) {
    l.lebar(&[(1, 4.5), (2, 24.0), (3, 18.0), (4, 18.0), (5, 22.0)]);
    l.judul(1, 1, 5, "Total Penjualan Berdasarkan Tahun Penjualan");
    l.mg(2, 1, 3, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 2, 3, 2);
    l.t(2, 2, "Tahun / Kelompok", O::d().b().h("center").fill(HEAD));
    l.t(2, 3, "Volume Industri", O::d().b().h("center").fill(HEAD).w());
    l.t(2, 4, "Volume Penjualan", O::d().b().h("center").fill(HEAD).w());
    l.t(2, 5, "Grand Total Volume", O::d().b().h("center").fill(HEAD).w());
    for c in [3, 4, 5] {
        l.t(3, c, "(M³)", O::d().h("center").fill(HEAD));
    }
    let mut agg: HashMap<(String, &str), (f64, f64)> = HashMap::new();
    for r in &d.jual {
        let th = r.get("jual_tahun").and_then(Value::as_i64).map(|x| x.to_string()).unwrap_or_else(|| "Lainnya".into());
        let kel = norm_kel(r.get("kelompok_jenis").and_then(Value::as_str));
        let v = f(r, "volume");
        let e = agg.entry((th, kel)).or_insert((0.0, 0.0));
        if is_industri(r.get("pembeli").and_then(Value::as_str)) {
            e.0 += v;
        } else {
            e.1 += v;
        }
    }
    let tahun_set: BTreeSet<String> = agg.keys().map(|k| k.0.clone()).collect();
    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, th) in tahun_set.iter().enumerate() {
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, th, O::d().b());
        for c in [3, 4, 5] {
            l.k(r, c, O::d());
        }
        r += 1;
        let first = r;
        for kel in ["Meranti", "RC"] {
            let (ind, jl) = agg.get(&(th.clone(), kel)).copied().unwrap_or((0.0, 0.0));
            let (ind, jl) = (round_py(ind, 2), round_py(jl, 2));
            l.t(r, 2, kel_label(kel), O::d());
            l.n(r, 3, ind, O::d().h("right").fmt(FV));
            l.n(r, 4, jl, O::d().h("right").fmt(FV));
            l.n(r, 5, round_py(ind + jl, 2), O::d().h("right").fmt(FV));
            r += 1;
        }
        l.t(r, 2, "Sub Total", O::d().b());
        for c in [3u32, 4, 5] {
            let hh = huruf(c);
            l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
        }
        subs.push(r);
        r += 1;
    }
    l.k(r, 1, O::d().fill(TOT));
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    for c in [3u32, 4, 5] {
        let hh = huruf(c);
        let ex = { let j = subs.iter().map(|s| format!("{hh}{s}")).collect::<Vec<_>>().join("+"); if j.is_empty() { "0".to_string() } else { j } };
        l.r(r, c, &format!("={ex}"), O::d().b().h("right").fmt(FV).fill(TOT));
    }
    r += 2;
    l.t(r, 1, "Catatan :", O::d().nb());
    r += 1;
    l.t(r, 1, "Tahun penjualan = tahun transaksi SKSHHK. Kolom Industri = IUI PT. ITCI Kartika Utama.", O::d().nb());
    ttd(l, r, 5, tt, false);
}

// ═══ sheet 6 ═══════════════════════════════════════════════

fn sheet6(l: &mut Lembar, d: &Data, tt: &Ttd) {
    l.lebar(&[(1, 4.5), (2, 40.0), (3, 18.0), (4, 16.0), (5, 20.0), (6, 18.0), (7, 20.0)]);
    l.judul(1, 1, 7, "Total Penjualan dan Stok Kayu Berdasarkan PO / Kontrak");
    l.mg(2, 1, 2, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    for (i, h) in ["Buyer / PO", "Volume Penjualan", "Stok Kayu", "Total Volume", "PO / Kontrak", "Sisa PO / Kontrak"].iter().enumerate() {
        l.t(2, (i + 2) as u32, h, O::d().b().h("center").fill(HEAD).w());
    }
    l.tinggi.insert(2, 30.0);

    let mut jual_agg: HashMap<(String, String, &str), f64> = HashMap::new();
    for r in &d.jual {
        let buyer = norm_buyer(r.get("pembeli").and_then(Value::as_str).filter(|x| !x.is_empty()).unwrap_or("(Tanpa Buyer)"));
        let po = t(r, "po").unwrap_or_default().trim().to_string();
        *jual_agg.entry((buyer, po, norm_kel(r.get("kelompok_jenis").and_then(Value::as_str)))).or_insert(0.0) += f(r, "volume");
    }
    let mut po_map: HashMap<(String, String), (f64, f64)> = HashMap::new();
    for p in &d.po_list {
        po_map.insert((norm_buyer(&t(p, "nama_customer").unwrap_or_default()), t(p, "no_po_kontrak").unwrap_or_default().trim().to_string()), (f(p, "po_meranti"), f(p, "po_rc")));
    }
    let mut grup: BTreeSet<(String, String)> = BTreeSet::new();
    for (b, po, _) in jual_agg.keys() {
        grup.insert((b.clone(), po.clone()));
    }
    for k in po_map.keys() {
        grup.insert(k.clone());
    }
    let mut urut: Vec<(String, String)> = grup.into_iter().collect();
    urut.sort_by(|a, b| (a.0.to_lowercase(), &a.1).cmp(&(b.0.to_lowercase(), &b.1)));

    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, (buyer, po)) in urut.iter().enumerate() {
        let label = if po.is_empty() { buyer.clone() } else { format!("{buyer} / {po}") };
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, &label, O::d().b());
        for c in 3..=7 {
            l.k(r, c, O::d());
        }
        r += 1;
        let first = r;
        let (po_m, po_r) = po_map.get(&(buyer.clone(), po.clone())).copied().unwrap_or((0.0, 0.0));
        for (kel, lbl, po_t) in [("Meranti", "Meranti", po_m), ("RC", "Rimba Campuran", po_r)] {
            let j = round_py(jual_agg.get(&(buyer.clone(), po.clone(), kel)).copied().unwrap_or(0.0), 2);
            l.t(r, 2, lbl, O::d());
            if j != 0.0 {
                l.n(r, 3, j, O::d().h("right").fmt(FV));
            } else {
                l.k(r, 3, O::d().h("right").fmt(FV));
            }
            l.k(r, 4, O::d().h("right"));
            l.r(r, 5, &format!("=SUM(C{r}:D{r})"), O::d().h("right").fmt(FV));
            if po_t != 0.0 {
                l.n(r, 6, po_t, O::d().h("right").fmt(FV));
                l.n(r, 7, round_py(po_t - j, 2), O::d().h("right").fmt(FV));
            } else {
                l.k(r, 6, O::d().h("right").fmt(FV));
                l.k(r, 7, O::d().h("right").fmt(FV));
            }
            r += 1;
        }
        l.t(r, 2, "Sub Total", O::d().b());
        for c in 3..=7u32 {
            let hh = huruf(c);
            l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
        }
        subs.push(r);
        r += 1;
    }
    let mut stok_by: HashMap<&str, f64> = HashMap::new();
    for x in &d.stok {
        *stok_by.entry(norm_kel(x.get("kelompok_jenis").and_then(Value::as_str))).or_insert(0.0) += f(x, "volume");
    }
    l.k(r, 1, O::d());
    l.t(r, 2, "Stok Kayu (Tersisa)", O::d().b());
    for c in 3..=7 {
        l.k(r, c, O::d());
    }
    r += 1;
    let stok_first = r;
    for (kel, lbl) in [("Meranti", "Meranti"), ("RC", "Rimba Campuran")] {
        let s = round_py(stok_by.get(kel).copied().unwrap_or(0.0), 2);
        l.t(r, 2, lbl, O::d());
        l.k(r, 3, O::d().h("right"));
        if s != 0.0 {
            l.n(r, 4, s, O::d().h("right").fmt(FV));
        } else {
            l.k(r, 4, O::d().h("right").fmt(FV));
        }
        l.r(r, 5, &format!("=SUM(C{r}:D{r})"), O::d().h("right").fmt(FV));
        l.k(r, 6, O::d().h("right"));
        l.k(r, 7, O::d().h("right"));
        r += 1;
    }
    let stok_last = r - 1;
    let sub_sum = |hh: &str| -> String {
        if subs.is_empty() { "0".to_string() } else { subs.iter().map(|x| format!("{hh}{x}")).collect::<Vec<_>>().join("+") }
    };
    l.k(r, 1, O::d().fill(TOT));
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    l.r(r, 3, &format!("={}", sub_sum("C")), O::d().b().h("right").fmt(FV).fill(TOT));
    l.r(r, 4, &format!("=SUM(D{stok_first}:D{stok_last})"), O::d().b().h("right").fmt(FV).fill(TOT));
    l.r(r, 5, &format!("=C{r}+D{r}"), O::d().b().h("right").fmt(FV).fill(TOT));
    l.r(r, 6, &format!("={}", sub_sum("F")), O::d().b().h("right").fmt(FV).fill(TOT));
    l.r(r, 7, &format!("=F{r}-C{r}"), O::d().b().h("right").fmt(FV).fill(TOT));
    r += 2;
    l.t(r, 1, "Catatan :", O::d().nb());
    r += 1;
    l.t(r, 1, "Sisa PO/Kontrak = Total PO − Total Penjualan. Stok kayu global (bukan per-PO).", O::d().nb());
    ttd(l, r, 6, tt, false);
}

// ═══ sheet 7 ═══════════════════════════════════════════════

fn sheet7(l: &mut Lembar, d: &Data, tt: &Ttd) {
    l.lebar(&[(1, 4.5), (2, 40.0), (3, 18.0), (4, 16.0), (5, 22.0), (6, 18.0), (7, 20.0)]);
    l.judul(1, 1, 7, "Stapel Meter — Penjualan dan Stok Berdasarkan PO / Kontrak");
    l.mg(2, 1, 2, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    for (i, h) in ["Buyer / PO", "Volume Penjualan", "Stok Kayu", "Total Volume", "PO / Kontrak", "Sisa PO / Kontrak"].iter().enumerate() {
        l.t(2, (i + 2) as u32, h, O::d().b().h("center").fill(HEAD).w());
    }
    l.tinggi.insert(2, 30.0);

    let mut po_st: BTreeMap<(String, String), (f64, f64)> = BTreeMap::new();
    for p in &d.po_list {
        let (pm, pr) = (f(p, "po_stapel_meranti"), f(p, "po_stapel_rc"));
        if pm == 0.0 && pr == 0.0 {
            continue;
        }
        po_st.insert((norm_buyer(&t(p, "nama_customer").unwrap_or_default()), t(p, "no_po_kontrak").unwrap_or_default().trim().to_string()), (pm, pr));
    }
    let mut jual_agg: HashMap<(String, String, &str), f64> = HashMap::new();
    for r in &d.stapel_jual {
        *jual_agg
            .entry((norm_buyer(&t(r, "pembeli").unwrap_or_default()), t(r, "po").unwrap_or_default().trim().to_string(), norm_kel(r.get("jenis").and_then(Value::as_str))))
            .or_insert(0.0) += f(r, "volume");
    }
    let gj = |kel: &str| -> f64 { po_st.keys().map(|(b, po)| jual_agg.get(&(b.clone(), po.clone(), if kel == "Meranti" { "Meranti" } else { "RC" })).copied().unwrap_or(0.0)).sum() };
    let stok_m = (d.stapel_lhp.0 - gj("Meranti")).max(0.0);
    let stok_r = (d.stapel_lhp.1 - gj("RC")).max(0.0);

    let mut buyers: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (b, po) in po_st.keys() {
        buyers.entry(b.clone()).or_default().push(po.clone());
    }
    let mut daftar: Vec<&String> = buyers.keys().collect();
    daftar.sort_by_key(|x| x.to_lowercase());
    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, buyer) in daftar.iter().enumerate() {
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, buyer, O::d().b());
        for c in 3..=7 {
            l.k(r, c, O::d());
        }
        r += 1;
        let mut pos = buyers[*buyer].clone();
        pos.sort();
        for po in pos {
            let (po_m, po_r) = po_st[&((*buyer).clone(), po.clone())];
            l.t(r, 2, &po, O::d().b());
            for c in 3..=7 {
                l.k(r, c, O::d());
            }
            r += 1;
            let first = r;
            for (kel, lbl, stok_kel, po_kel) in [("Meranti", "Meranti", None, po_m), ("RC", "Rimba Campuran", Some(stok_r), po_r)] {
                let j = round_py(jual_agg.get(&((*buyer).clone(), po.clone(), kel)).copied().unwrap_or(0.0), 2);
                l.t(r, 2, lbl, O::d());
                if j != 0.0 {
                    l.n(r, 3, j, O::d().h("right").fmt(FV));
                } else {
                    l.k(r, 3, O::d().h("right").fmt(FV));
                }
                match stok_kel {
                    Some(s) => l.n(r, 4, round_py(s, 2), O::d().h("right").fmt(FV)),
                    None => l.k(r, 4, O::d().h("right").fmt(FV)),
                }
                l.r(r, 5, &format!("=SUM(C{r}:D{r})"), O::d().h("right").fmt(FV));
                if po_kel != 0.0 {
                    l.n(r, 6, po_kel, O::d().h("right").fmt(FV));
                    l.n(r, 7, round_py(po_kel - j, 2), O::d().h("right").fmt(FV));
                } else {
                    l.k(r, 6, O::d().h("right").fmt(FV));
                    l.k(r, 7, O::d().h("right").fmt(FV));
                }
                r += 1;
            }
            l.t(r, 2, "Sub Total", O::d().b());
            for c in 3..=7u32 {
                let hh = huruf(c);
                l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
            }
            subs.push(r);
            r += 1;
        }
    }
    let grand_s = round_py(stok_m + stok_r, 2);
    l.k(r, 1, O::d().fill(TOT));
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    let jual_ex = if subs.is_empty() { "0".to_string() } else { subs.iter().map(|x| format!("C{x}")).collect::<Vec<_>>().join("+") };
    l.r(r, 3, &format!("={jual_ex}"), O::d().b().h("right").fmt(FV).fill(TOT));
    match subs.first() {
        Some(x) => l.r(r, 4, &format!("=D{x}"), O::d().b().h("right").fmt(FV).fill(TOT)),
        None => l.n(r, 4, grand_s, O::d().b().h("right").fmt(FV).fill(TOT)),
    }
    l.r(r, 5, &format!("=C{r}+D{r}"), O::d().b().h("right").fmt(FV).fill(TOT));
    l.k(r, 6, O::d().fill(TOT));
    l.k(r, 7, O::d().fill(TOT));
    r += 2;
    l.t(r, 1, "Catatan :", O::d().nb());
    r += 1;
    l.t(r, 1, "Stapel meter seluruhnya Rimba Campuran. Stok global (LHP gross − penjualan).", O::d().nb());
    ttd(l, r, 6, tt, false);
}

// ═══ sheet 8 ═══════════════════════════════════════════════

fn sheet8(l: &mut Lembar, d: &Data, tt: &Ttd) {
    l.lebar(&[(1, 4.5), (2, 28.0), (3, 16.0), (4, 16.0), (5, 16.0), (6, 20.0)]);
    l.judul(1, 1, 6, "Penjualan, Industri & Stok Kayu Berdasarkan Tahun Produksi");
    l.mg(2, 1, 3, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 2, 3, 2);
    l.t(2, 2, "Tahun Produksi / Blok", O::d().b().h("center").fill(HEAD));
    for (c, h) in [(3u32, "Vol. Industri"), (4, "Vol. Penjualan"), (5, "Vol. Stok Kayu"), (6, "Grand Total")] {
        l.t(2, c, h, O::d().b().h("center").fill(HEAD).w());
    }
    for c in 3..=6 {
        l.t(3, c, "(M³)", O::d().h("center").fill(HEAD));
    }
    let mut agg_jual: HashMap<(String, String, &str), (f64, f64)> = HashMap::new();
    for r in &d.jual {
        let key = (prod_tahun(r), t(r, "kode_blok").unwrap_or_default(), norm_kel(r.get("kelompok_jenis").and_then(Value::as_str)));
        let v = f(r, "volume");
        let e = agg_jual.entry(key).or_insert((0.0, 0.0));
        if is_industri(r.get("pembeli").and_then(Value::as_str)) {
            e.0 += v;
        } else {
            e.1 += v;
        }
    }
    let mut agg_stok: HashMap<(String, String, &str), f64> = HashMap::new();
    for r in &d.stok {
        *agg_stok.entry((prod_tahun(r), t(r, "kode_blok").unwrap_or_default(), norm_kel(r.get("kelompok_jenis").and_then(Value::as_str)))).or_insert(0.0) += f(r, "volume");
    }
    let mut tahun_grup: BTreeMap<String, BTreeSet<(String, &str)>> = BTreeMap::new();
    for (th, bk, kel) in agg_jual.keys().chain(agg_stok.keys()) {
        tahun_grup.entry(th.clone()).or_default().insert((bk.clone(), *kel));
    }
    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, (th, pasang)) in tahun_grup.iter().enumerate() {
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, th, O::d().b());
        for c in 3..=6 {
            l.k(r, c, O::d());
        }
        r += 1;
        let first = r;
        let bloks: BTreeSet<&String> = pasang.iter().map(|(b, _)| b).collect();
        for bk in bloks {
            if !bk.is_empty() {
                l.t(r, 2, &format!("  {bk}"), O::d());
                for c in 3..=6 {
                    l.k(r, c, O::d());
                }
                r += 1;
            }
            for kel in ["Meranti", "RC"] {
                let (ind, jl) = agg_jual.get(&(th.clone(), bk.clone(), kel)).copied().unwrap_or((0.0, 0.0));
                let (ind, jl) = (round_py(ind, 2), round_py(jl, 2));
                let st = round_py(agg_stok.get(&(th.clone(), bk.clone(), kel)).copied().unwrap_or(0.0), 2);
                if ind == 0.0 && jl == 0.0 && st == 0.0 {
                    continue;
                }
                l.t(r, 2, &format!("    {}", kel_label(kel)), O::d());
                for (c, v) in [(3u32, ind), (4, jl), (5, st)] {
                    if v != 0.0 {
                        l.n(r, c, v, O::d().h("right").fmt(FV));
                    } else {
                        l.k(r, c, O::d().h("right").fmt(FV));
                    }
                }
                l.r(r, 6, &format!("=SUM(C{r}:E{r})"), O::d().h("right").fmt(FV));
                r += 1;
            }
        }
        l.t(r, 2, "Sub Total", O::d().b());
        for c in 3..=6u32 {
            let hh = huruf(c);
            l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
        }
        subs.push(r);
        r += 1;
    }
    l.k(r, 1, O::d().fill(TOT));
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    for c in 3..=6u32 {
        let hh = huruf(c);
        let ex = { let j = subs.iter().map(|s| format!("{hh}{s}")).collect::<Vec<_>>().join("+"); if j.is_empty() { "0".to_string() } else { j } };
        l.r(r, c, &format!("={ex}"), O::d().b().h("right").fmt(FV).fill(TOT));
    }
    r += 2;
    l.t(r, 1, "Catatan :", O::d().nb());
    r += 1;
    l.t(r, 1, "Tahun produksi = tahun dokumen LHP (tanggal_lhp).", O::d().nb());
    ttd(l, r, 6, tt, false);
}

// ═══ sheet 9 ═══════════════════════════════════════════════

fn sheet9(l: &mut Lembar, d: &Data, tt: &Ttd) {
    let nk = KELAS6.len() as u32;
    let gcol = 3 + nk;
    l.lebar(&[(1, 3.9), (2, 24.9)]);
    for i in 0..nk {
        l.lebar(&[((3 + i) as u16, 12.0)]);
    }
    l.lebar(&[(gcol as u16, 16.0)]);
    l.judul(1, 1, gcol, "Stok Kayu Berdasarkan Jenis dan Diameter");
    l.mg(2, 1, 3, 1);
    l.t(2, 1, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 2, 3, 2);
    l.t(2, 2, "Jenis Kayu", O::d().b().h("center").fill(HEAD));
    for (i, h) in ["Ø 10-19", "Ø 20-29", "Ø 30-39", "Ø 40-49", "Ø 50-59", "Ø 60 Up"].iter().enumerate() {
        l.t(2, (3 + i) as u32, h, O::d().b().h("center").fill(HEAD));
    }
    l.t(2, gcol, "Grand Total", O::d().b().h("center").fill(HEAD));
    for c in 3..=gcol {
        l.t(3, c, "(M³)", O::d().h("center").fill(HEAD));
    }
    let mut m: HashMap<&str, Vec<(String, HashMap<&str, f64>)>> = HashMap::new();
    for r in &d.stok {
        let kel = norm_kel(r.get("kelompok_jenis").and_then(Value::as_str));
        let jenis = t(r, "jenis").map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).unwrap_or_else(|| "-".into());
        let kelas = kelas_diam(fo(r, "diam"));
        if !KELAS6.contains(&kelas) {
            continue;
        }
        let daftar = m.entry(kel).or_default();
        if !daftar.iter().any(|(j, _)| *j == jenis) {
            daftar.push((jenis.clone(), HashMap::new()));
        }
        let idx = daftar.iter().position(|(j, _)| *j == jenis).unwrap();
        *daftar[idx].1.entry(kelas).or_insert(0.0) += f(r, "volume");
    }
    let last_d = huruf(2 + nk);
    let mut r = 4u32;
    let mut subs = Vec::new();
    for (idx, (kel, label)) in [("Meranti", "Meranti"), ("RC", "Rimba Campuran")].iter().enumerate() {
        l.n(r, 1, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 2, label, O::d().b());
        for c in 3..=gcol {
            l.k(r, c, O::d());
        }
        r += 1;
        let first = r;
        let kosong: Vec<(String, HashMap<&str, f64>)> = Vec::new();
        let jenis_map = m.get(kel).unwrap_or(&kosong);
        let mut jenis_list: Vec<&(String, HashMap<&str, f64>)> = jenis_map.iter().collect();
        jenis_list.sort_by_key(|x| x.0.to_lowercase());
        for (jenis, nilai) in jenis_list {
            l.t(r, 2, jenis, O::d());
            for (ci, kelas) in KELAS6.iter().enumerate() {
                let v = round_py(nilai.get(kelas).copied().unwrap_or(0.0), 2);
                if v != 0.0 {
                    l.n(r, (3 + ci) as u32, v, O::d().h("right").fmt(FV));
                } else {
                    l.k(r, (3 + ci) as u32, O::d().h("right").fmt(FV));
                }
            }
            l.r(r, gcol, &format!("=SUM(C{r}:{last_d}{r})"), O::d().h("right").fmt(FV));
            r += 1;
        }
        l.t(r, 2, "Sub Total", O::d().b());
        for c in 3..=gcol {
            let hh = huruf(c);
            l.r(r, c, &format!("=SUM({hh}{first}:{hh}{})", r - 1), O::d().b().h("right").fmt(FV));
        }
        subs.push(r);
        r += 1;
    }
    l.k(r, 1, O::d().fill(TOT));
    l.t(r, 2, "Grand Total", O::d().b().fill(TOT));
    for c in 3..=gcol {
        let hh = huruf(c);
        let ex = { let j = subs.iter().map(|s| format!("{hh}{s}")).collect::<Vec<_>>().join("+"); if j.is_empty() { "0".to_string() } else { j } };
        l.r(r, c, &format!("={ex}"), O::d().b().h("right").fmt(FV).fill(TOT));
    }
    ttd(l, r + 2, gcol - 1, tt, false);
}

// ═══ sheet 10/11 ═══════════════════════════════════════════

fn sheet_prod(l: &mut Lembar, title: &str, header_label: &str, data: &BTreeMap<String, BTreeMap<String, Prod>>, tt: &Ttd) {
    l.lebar(&[(1, 1.5), (2, 4.5), (3, 28.0), (4, 11.2), (5, 11.3), (6, 11.2), (7, 11.2), (8, 11.5), (9, 11.5), (10, 8.9)]);
    l.judul(1, 2, 9, title);
    l.mg(2, 2, 4, 2);
    l.t(2, 2, "No", O::d().b().h("center").fill(HEAD));
    l.mg(2, 3, 4, 3);
    l.t(2, 3, "Tahun / Blok", O::d().b().h("center").fill(HEAD));
    l.mg(2, 4, 2, 9);
    l.t(2, 4, header_label, O::d().b().h("center").fill(HEAD));
    l.mg(3, 4, 3, 5);
    l.t(3, 4, "S/d Bulan lalu", O::d().b().h("center").fill(HEAD));
    l.mg(3, 6, 3, 7);
    l.t(3, 6, "Bulan ini", O::d().b().h("center").fill(HEAD));
    l.mg(3, 8, 3, 9);
    l.t(3, 8, "S/d Bulan ini", O::d().b().h("center").fill(HEAD));
    for (c, lbl) in [(4u32, "Btg"), (5, "M3"), (6, "Btg"), (7, "M3"), (8, "Btg"), (9, "M3")] {
        l.t(4, c, lbl, O::d().b().h("center").fill(HEAD));
    }
    let mut r = 5u32;
    let mut subs = Vec::new();
    for (idx, (blok, kels)) in data.iter().enumerate() {
        l.n(r, 2, (idx + 1) as f64, O::d().h("center"));
        l.t(r, 3, blok, O::d().b());
        for c in 4..=9 {
            l.k(r, c, O::d());
        }
        r += 1;
        let row0 = r;
        for kel in ["Meranti", "Rimba Campuran"] {
            let d = kels.get(kel);
            l.t(r, 3, kel, O::d());
            l.n(r, 4, d.map(|x| x.btg_lalu).unwrap_or(0) as f64, O::d().h("right").fmt(FI));
            l.n(r, 5, round_py(d.map(|x| x.vol_lalu).unwrap_or(0.0), 2), O::d().h("right").fmt(FV));
            l.n(r, 6, d.map(|x| x.btg_ini).unwrap_or(0) as f64, O::d().h("right").fmt(FI));
            l.n(r, 7, round_py(d.map(|x| x.vol_ini).unwrap_or(0.0), 2), O::d().h("right").fmt(FV));
            l.r(r, 8, &format!("=D{r}+F{r}"), O::d().h("right").fmt(FI));
            l.r(r, 9, &format!("=E{r}+G{r}"), O::d().h("right").fmt(FV));
            r += 1;
        }
        l.t(r, 3, "Sub Total", O::d().b());
        for c in 4..=9u32 {
            let hh = huruf(c);
            l.r(r, c, &format!("=SUM({hh}{row0}:{hh}{})", r - 1), O::d().b().h("right").fmt(if matches!(c, 4 | 6 | 8) { FI } else { FV }));
        }
        subs.push(r);
        r += 1;
    }
    l.t(r, 3, "Grand Total", O::d().b().fill(TOT));
    for c in 4..=9u32 {
        let hh = huruf(c);
        let ex = if subs.is_empty() { "0".to_string() } else { subs.iter().map(|s| format!("{hh}{s}")).collect::<Vec<_>>().join("+") };
        l.r(r, c, &format!("={ex}"), O::d().b().h("right").fmt(if matches!(c, 4 | 6 | 8) { FI } else { FV }).fill(TOT));
    }
    ttd(l, r + 3, 8, tt, true);
}

// ═══ perakit ═══════════════════════════════════════════════

async fn rakit(s: &AppState, tahun: i64, bulan: i64, ttd_id: Option<&str>) -> Result<Vec<Lembar>, ApiError> {
    let mut tt = Ttd { nama: "Subrata".into(), jab: "Plt Manager Pemasaran".into(), gambar: None };
    if let Some(id) = ttd_id {
        let n: i32 = id.trim().parse().map_err(|_| galat_500())?;
        let mut p = Param::default();
        let x = p.ikat_str(&n.to_string());
        if let Some(pt) = baris1(s, &p, &format!("SELECT nama, jabatan FROM m_petugas WHERE id={x}::int")).await? {
            tt.nama = t(&pt, "nama").unwrap_or(tt.nama);
            if let Some(j) = t(&pt, "jabatan").filter(|x| !x.is_empty()) {
                tt.jab = j;
            }
        }
    }
    tt.gambar = crate::tmpl::path_tanda_tangan(s).await;
    let d = ambil_data(s, tahun, bulan).await?;
    let mut stok_tahun: BTreeMap<String, f64> = BTreeMap::new();
    for r in &d.stok {
        *stok_tahun.entry(prod_tahun(r)).or_insert(0.0) += f(r, "volume");
    }
    let yy = format!("{:02}", tahun % 100);
    let bl = BULAN_ID[bulan as usize];
    let mut out = Vec::new();

    let b1 = jual_buyer(s, tahun, bulan, "bulan").await?;
    let b2 = jual_buyer(s, tahun, bulan, "ytd").await?;
    let b3 = jual_buyer(s, tahun, bulan, "all").await?;
    let mut l = Lembar::baru(&format!("Penj_{bl}_{yy}_1"));
    sheet_penj(&mut l, &format!("Rekap Penjualan dan Stok Kayu Bulan {bl} {tahun}"), &b1, &stok_tahun, tahun, bulan, &tt, false);
    out.push(l);
    let mut l = Lembar::baru(&format!("Penj_Jan_{bl}_{yy}_2"));
    sheet_penj(&mut l, &format!("Rekap Penjualan dan Stok Kayu Bulan Januari Sampai {bl} {tahun}"), &b2, &stok_tahun, tahun, bulan, &tt, true);
    out.push(l);
    let mut l = Lembar::baru(&format!("Penj_Th_Sampai_{bl}_{yy}_3"));
    sheet_penj(&mut l, &format!("Rekap Penjualan dan Stok Kayu (s/d Bulan {bl} Tahun {tahun})"), &b3, &stok_tahun, tahun, bulan, &tt, true);
    out.push(l);

    let mut l = Lembar::baru("Jual_Per_Diameter_4");
    sheet4(&mut l, &d, tahun, bulan, &tt);
    out.push(l);
    let mut l = Lembar::baru("Jual_Per_Tahun_5");
    sheet5(&mut l, &d, &tt);
    out.push(l);
    let mut l = Lembar::baru("Jual_Per_Mitra_Kayu_Bulat_6");
    sheet6(&mut l, &d, &tt);
    out.push(l);
    let mut l = Lembar::baru("Jual_Per_Mitra_Stapelmeter_7");
    sheet7(&mut l, &d, &tt);
    out.push(l);
    let mut l = Lembar::baru("Jual_PerTahun_Prod_8");
    sheet8(&mut l, &d, &tt);
    out.push(l);
    let mut l = Lembar::baru("Stok_Kayu_Jenis_Diameter_9");
    sheet9(&mut l, &d, &tt);
    out.push(l);

    let pu = prod_bulanan(s, "t_lhc_pengukuran", "tanggal_pengukuran", tahun, bulan).await?;
    let ph = prod_bulanan(s, "t_lhp_batang", "tanggal_lhp", tahun, bulan).await?;
    let mut l = Lembar::baru("Prod_Ukur_10");
    sheet_prod(&mut l, &format!("Produksi Kayu Bulat Berdasarkan Pengukuran Bulan {bl} {tahun}"), "Pengukuran", &pu, &tt);
    out.push(l);
    let mut l = Lembar::baru("Prod_LHP_11");
    sheet_prod(&mut l, &format!("Produksi Kayu Bulat Berdasarkan Dokumen LHP Bulan {bl} {tahun}"), "Dokumen LHP", &ph, &tt);
    out.push(l);
    Ok(out)
}

fn parse(a: &HashMap<String, String>) -> Result<Result<(i64, i64, Option<String>), Hasil>, ApiError> {
    let hari = hari_ini();
    let ambil = |k: &str, bawaan: i64| -> Result<i64, ApiError> {
        match a.get(k) {
            None => Ok(bawaan),
            Some(v) => int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500),
        }
    };
    let bulan = ambil("bulan", hari.month() as i64)?;
    let tahun = ambil("tahun", hari.year() as i64)?;
    let ttd_id = a.get("ttd_id").filter(|x| !x.is_empty()).cloned();
    if !(1..=12).contains(&bulan) {
        return Ok(Err(crate::industri::galat(StatusCode::BAD_REQUEST, "Bulan harus 1-12")));
    }
    Ok(Ok((tahun, bulan, ttd_id)))
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let (tahun, bulan, ttd_id) = match parse(&a)? {
        Ok(x) => x,
        Err(r) => return r,
    };
    let lembar = rakit(&s, tahun, bulan, ttd_id.as_deref()).await?;
    let mut wb = Workbook::new();
    for l in &lembar {
        l.ke_xlsx(&mut wb).map_err(|e| {
            eprintln!("Galat Excel rekap bulanan: {e}");
            galat_500()
        })?;
    }
    let bytes = simpan(wb).map_err(|_| galat_500())?;
    let nama = format!("PUHH_Rekap_Bulanan_{}_{tahun}.xlsx", BULAN_ID[bulan as usize]);
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

async fn pratinjau(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let (tahun, bulan, ttd_id) = match parse(&a)? {
        Ok(x) => x,
        Err(r) => return r,
    };
    let lembar = rakit(&s, tahun, bulan, ttd_id.as_deref()).await?;
    let sheets: Vec<Value> = lembar.iter().map(|l| json!({ "name": l.nama, "rows": l.nilai_pratinjau() })).collect();
    jawab(StatusCode::OK, json!({ "tahun": tahun, "bulan": bulan, "sheets": sheets }))
}

#[allow(dead_code)]
fn tak_dipakai(_: Isi) {}

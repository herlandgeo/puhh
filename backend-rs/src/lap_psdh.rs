//! Tarif PSDH/DR per No. LHP — templat & unggah Excel, serta laporan/rekap Excel.
//!
//! - `GET  /api/laporan/psdh/tarif-lhp/template?lingkup=belum|semua&tahun=&no_lhp=` — satu baris per
//!   No. LHP × spesies × sortimen (batang & volume terisi, tarif tersimpan ikut ditulis) + NTPN &
//!   tanggal bayar PSDH/DR (berlaku per No. LHP; sel kosong = tidak diubah).
//! - `POST /api/laporan/psdh/tarif-lhp/upload[?uji=1]` — `uji=1` hanya memeriksa (tidak menulis) dan
//!   mengembalikan status tiap baris (baru/ubah/sama) + estimasi; tanpa `uji` semua baris ditulis dalam
//!   satu transaksi, dan BILA ADA SATU GALAT TIDAK ADA YANG DITULIS. Baris dengan PSDH & DR kosong
//!   dilewati (tidak menghapus tarif — menghapus hanya lewat layar).
//! - `GET  /api/laporan/psdh/download?tahun=&status=Belum|Bayar&no_lhp=` — laporan 3 lembar bergaya
//!   seragam (kop berlogo, header 8FAADC, total FFF2CC, total = rumus SUM/SUMIFS): Rekap per LHP,
//!   Rincian per LHP, Rekap per Spesies (+ ringkasan kelompok × sortimen), Per SKSHHK (Penjualan)
//!   (+ rekap per pembeli, SUMIFS) dan Stapel (per No. LHP stapel). Dipakai juga untuk pratinjau.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, galat, hari_ini, jawab, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::laporan::{estimasi, mata_uang, norm_jenis, sortimen_baris, tulis_tarif, IsiTarif, Tarif, TarifLhp, SORTIMEN};
use crate::lap_pemanenan::BULAN_ID;
use crate::py::{arg, float_py, galat_500};
use crate::unggah::{buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use chrono::NaiveDate;
use rust_xlsxwriter::{DataValidation, FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/psdh/tarif-lhp/template", get(templat))
        .route("/api/laporan/psdh/tarif-lhp/upload", post(unggah).layer(DefaultBodyLimit::max(20 * 1024 * 1024)))
        .route("/api/laporan/psdh/download", get(unduh))
}

// ── data ────────────────────────────────────────────────────

/// Satu kelompok batang LHP: No. LHP × spesies × kelompok × sortimen.
#[derive(Clone)]
struct Grup {
    no_lhp: String,
    tgl: Option<NaiveDate>,
    jenis: Option<String>,
    kelompok: String,
    sortimen: String,
    batang: i64,
    vol: f64,
}

/// Grup batang semua LHP (atau LHP terpilih), urut No. LHP lalu kelompok & spesies.
async fn muat_grup(s: &AppState, no_lhp: Option<&[String]>) -> Result<Vec<Grup>, ApiError> {
    let mut p = Param::default();
    let saring = match no_lhp {
        Some(d) => format!(" AND l.no_lhp IN (SELECT jsonb_array_elements_text({}::jsonb))", p.ikat_str(&json!(d).to_string())),
        None => String::new(),
    };
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT l.no_lhp, l.jenis, COALESCE(l.kelompok_jenis,'') AS kelompok_jenis, ({SORTIMEN}) AS sortimen,
                    MIN(l.tanggal_lhp)::text AS tgl, COUNT(*)::int AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float AS vol
             FROM t_lhp_batang l WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID'{saring}
             GROUP BY l.no_lhp, l.jenis, l.kelompok_jenis, ({SORTIMEN})
             ORDER BY l.no_lhp, l.kelompok_jenis, l.jenis, ({SORTIMEN})"
        ),
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| Grup {
            no_lhp: r.get("no_lhp").and_then(Value::as_str).unwrap_or("").to_string(),
            tgl: r.get("tgl").and_then(Value::as_str).and_then(|t| NaiveDate::parse_from_str(&t[..t.len().min(10)], "%Y-%m-%d").ok()),
            jenis: r.get("jenis").and_then(Value::as_str).map(String::from),
            kelompok: r.get("kelompok_jenis").and_then(Value::as_str).unwrap_or("").to_string(),
            sortimen: sortimen_baris(r),
            batang: r.get("batang").and_then(Value::as_i64).unwrap_or(0),
            vol: r.get("vol").and_then(Value::as_f64).unwrap_or(0.0),
        })
        .collect())
}

/// Grup dikelompokkan per No. LHP (urutan tanggal naik lalu nomor); tanggal LHP = tanggal terawal.
fn per_lhp(grup: Vec<Grup>) -> Vec<(String, Option<NaiveDate>, Vec<Grup>)> {
    let mut peta: BTreeMap<String, Vec<Grup>> = BTreeMap::new();
    for g in grup {
        peta.entry(g.no_lhp.clone()).or_default().push(g);
    }
    let mut v: Vec<_> = peta
        .into_iter()
        .map(|(no, gs)| {
            let tgl = gs.iter().filter_map(|g| g.tgl).min();
            (no, tgl, gs)
        })
        .collect();
    v.sort_by(|a, b| (a.1, &a.0).cmp(&(b.1, &b.0)));
    v
}

fn tahun_arg(a: &HashMap<String, String>) -> Option<i32> {
    arg(a, "tahun").trim().parse().ok()
}

fn tgl_teks(d: Option<NaiveDate>) -> String {
    d.map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default()
}

/// "NTPN … (tgl …)" untuk judul grup rincian; kosong = "belum bayar".
fn bayar_teks(ntpn: &str, tgl: &str) -> String {
    match (ntpn.is_empty(), tgl.is_empty()) {
        (true, _) => "belum bayar".into(),
        (false, true) => format!("NTPN {ntpn}"),
        (false, false) => format!("NTPN {ntpn} tgl {tgl}"),
    }
}

fn galat_xlsx(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel PSDH/DR: {x}");
    galat_500()
}

fn lampiran(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(nama))], bytes).into_response())
}

// ── gaya laporan seragam ────────────────────────────────────

const HEAD: u32 = 0x8FAADC;
const TOTAL: u32 = 0xFFF2CC;
const PERUSAHAAN: &str = "PT ITCI KARTIKA UTAMA";
const FMT_INT: &str = "#,##0;-#,##0;\"-\"";
const FMT_VOL: &str = "#,##0.00;-#,##0.00;\"-\"";
const FMT_RP: &str = "#,##0;-#,##0;\"-\"";
const FMT_TARIF: &str = "#,##0.##;-#,##0.##;\"-\"";

fn f(ukuran: f64) -> F {
    F::lap("DIN Light", ukuran)
}
fn sel() -> F {
    f(9.0).garis()
}
fn hdr() -> F {
    f(9.0).tebal().latar(HEAD).garis().rata(FormatAlign::Center).bungkus()
}
fn tot() -> F {
    f(9.0).tebal().latar(TOTAL).garis()
}

fn huruf(c: u16) -> String {
    let mut n = c as u32 + 1;
    let mut s = String::new();
    while n > 0 {
        s.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

/// Kop: logo (A1), nama perusahaan, judul, keterangan cetak. Mengembalikan baris header tabel (0-based).
fn kop(ws: &mut Worksheet, akhir: u16, judul: &str, ket: &str) -> Result<u32, XlsxError> {
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    crate::laporan_xlsx::pasang_logo(ws)?;
    ws.set_row_height(0, 64)?;
    gabung(ws, 0, 1, 0, akhir.min(6), V::T(PERUSAHAAN), &f(12.0).tebal().rata(FormatAlign::Left))?;
    gabung(ws, 1, 0, 1, akhir, V::T(judul), &f(10.0).tebal().rata(FormatAlign::Center).bungkus())?;
    gabung(ws, 2, 0, 2, akhir, V::T(ket), &f(8.0).warna(0x666666).rata(FormatAlign::Center).bungkus())?;
    Ok(4)
}

fn cetak_akhir(ws: &mut Worksheet, akhir_baris: u32, akhir_kolom: u16, baris_header: u32) -> Result<(), XlsxError> {
    ws.set_freeze_panes(baris_header + 1, 0)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, akhir_baris, akhir_kolom)?;
    ws.set_repeat_rows(baris_header, baris_header)?;
    Ok(())
}

// ── templat ─────────────────────────────────────────────────

const KOL_TEMPLAT: [(&str, f64); 16] = [
    ("No. LHP", 40.0),
    ("Tanggal LHP", 12.0),
    ("Spesies", 24.0),
    ("Kelompok", 10.0),
    ("Sortimen", 9.0),
    ("Batang", 8.0),
    ("Volume (m³)", 11.0),
    ("PSDH (Rp/m³)", 13.0),
    ("DR /m³", 11.0),
    ("Mata Uang DR", 11.0),
    ("Kurs USD", 10.0),
    ("NTPN PSDH", 20.0),
    ("Tanggal Bayar PSDH", 12.0),
    ("NTPN DR", 20.0),
    ("Tanggal Bayar DR", 12.0),
    ("Keterangan", 24.0),
];

/// Kolom (0-based) isian pembayaran di templat; pembayaran berlaku per No. LHP.
const KOL_BAYAR: u16 = 11;

/// NTPN & tanggal bayar per No. LHP yang tersimpan: [ntpn_psdh, tgl_psdh, ntpn_dr, tgl_dr].
#[derive(Clone, Default, PartialEq, Debug)]
struct Bayar {
    ntpn_psdh: Option<String>,
    tgl_psdh: Option<NaiveDate>,
    ntpn_dr: Option<String>,
    tgl_dr: Option<NaiveDate>,
}

impl Bayar {
    fn kosong(&self) -> bool {
        *self == Bayar::default()
    }
    /// Isian `self` (kosong = tidak diubah) di atas nilai `lama`.
    fn timpa(&self, lama: &Bayar) -> Bayar {
        Bayar {
            ntpn_psdh: self.ntpn_psdh.clone().or_else(|| lama.ntpn_psdh.clone()),
            tgl_psdh: self.tgl_psdh.or(lama.tgl_psdh),
            ntpn_dr: self.ntpn_dr.clone().or_else(|| lama.ntpn_dr.clone()),
            tgl_dr: self.tgl_dr.or(lama.tgl_dr),
        }
    }
    fn json(&self) -> Value {
        let t = |d: Option<NaiveDate>| d.map(|d| d.format("%Y-%m-%d").to_string());
        json!({ "ntpn_psdh": self.ntpn_psdh, "tanggal_psdh": t(self.tgl_psdh), "ntpn_dr": self.ntpn_dr, "tanggal_dr": t(self.tgl_dr) })
    }
}

async fn muat_bayar(s: &AppState, no_lhp: Option<&[String]>) -> Result<HashMap<String, Bayar>, ApiError> {
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT l.no_lhp, MAX(d.ntpn_psdh) AS ntpn_psdh, MAX(d.tanggal_psdh)::text AS tgl_psdh,
                    MAX(d.ntpn_dr) AS ntpn_dr, MAX(d.tanggal_dr)::text AS tgl_dr
             FROM t_lhp_batang l JOIN t_dr_psdh d ON d.id_barcode_ref = l.id_barcode
             WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID'
               AND ($1::text[] IS NULL OR l.no_lhp = ANY($1)) GROUP BY l.no_lhp",
        )
        .bind(no_lhp.map(|v| v.to_vec())),
    )
    .await?;
    let teks = |r: &serde_json::Map<String, Value>, k: &str| {
        r.get(k).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(String::from)
    };
    let tgl = |r: &serde_json::Map<String, Value>, k: &str| {
        teks(r, k).and_then(|t| NaiveDate::parse_from_str(t.get(..10).unwrap_or(""), "%Y-%m-%d").ok())
    };
    Ok(rows
        .iter()
        .filter_map(|r| {
            let no = teks(r, "no_lhp")?;
            Some((no, Bayar { ntpn_psdh: teks(r, "ntpn_psdh"), tgl_psdh: tgl(r, "tgl_psdh"), ntpn_dr: teks(r, "ntpn_dr"), tgl_dr: tgl(r, "tgl_dr") }))
        })
        .collect())
}

async fn templat(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let no_lhp = arg(&a, "no_lhp").trim().to_string();
    let semua = arg(&a, "lingkup") == "semua";
    let tahun = tahun_arg(&a);
    let filter = if no_lhp.is_empty() { None } else { Some(vec![no_lhp.clone()]) };
    let grup = muat_grup(&s, filter.as_deref()).await?;
    if !no_lhp.is_empty() && grup.is_empty() {
        return galat(StatusCode::NOT_FOUND, "No. LHP tidak ditemukan");
    }
    let tarif = TarifLhp::muat(&s, filter.as_ref().map(|v| v[0].as_str())).await?;
    let bayar = muat_bayar(&s, filter.as_deref()).await?;

    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Tarif per LHP").map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("TEMPLAT TARIF PSDH / DR PER No. LHP × SPESIES × SORTIMEN"), &f(12.0).tebal()).map_err(e)?;
    tulis(
        ws, 1, 0,
        V::T("Isi kolom PSDH (Rp/m³), DR /m³, Mata Uang DR (IDR/USD) dan Kurs (khusus USD, kosong = 16.000) sesuai harga satuan di dokumen LHP. \
              NTPN & Tanggal Bayar (dd/mm/yyyy) berlaku untuk SELURUH No. LHP: cukup isi satu baris per LHP, baris lain boleh kosong \
              (bila diisi harus sama); sel kosong = tidak diubah. JANGAN ubah kolom No. LHP, Spesies, dan Sortimen. \
              Baris yang PSDH & DR-nya kosong tidak mengubah tarif."),
        &f(9.0).miring().warna(0x666666),
    )
    .map_err(e)?;
    let r_hdr = 3u32;
    ws.set_row_height(r_hdr, 30).map_err(e)?;
    for (i, (h, w)) in KOL_TEMPLAT.iter().enumerate() {
        let gaya = if (7..=14).contains(&i) { hdr().latar(TOTAL) } else { hdr() };
        tulis(ws, r_hdr, i as u16, V::T(h), &gaya).map_err(e)?;
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    let mut r = r_hdr;
    let mut n_lhp = 0;
    for (no, tgl, gs) in per_lhp(grup) {
        if tahun.is_some_and(|t| tgl.map(|d| d.format("%Y").to_string()) != Some(t.to_string())) {
            continue;
        }
        let lengkap = gs.iter().all(|g| tarif.cari(&no, g.jenis.as_deref(), &g.sortimen).is_some());
        if !semua && no_lhp.is_empty() && lengkap {
            continue;
        }
        n_lhp += 1;
        for g in gs.iter().filter(|g| g.jenis.is_some()) {
            r += 1;
            let t = tarif.cari(&no, g.jenis.as_deref(), &g.sortimen);
            tulis(ws, r, 0, V::T(&no), &sel()).map_err(e)?;
            tulis(ws, r, 1, V::T(&tgl_teks(tgl)), &sel().rata(FormatAlign::Center)).map_err(e)?;
            tulis(ws, r, 2, V::T(g.jenis.as_deref().unwrap_or("")), &sel()).map_err(e)?;
            tulis(ws, r, 3, V::T(&g.kelompok), &sel()).map_err(e)?;
            tulis(ws, r, 4, V::T(&g.sortimen), &sel().rata(FormatAlign::Center)).map_err(e)?;
            tulis(ws, r, 5, V::N(g.batang as f64), &sel().angka(FMT_INT)).map_err(e)?;
            tulis(ws, r, 6, V::N(g.vol), &sel().angka(FMT_VOL)).map_err(e)?;
            match t {
                Some(t) => {
                    tulis(ws, r, 7, V::N(t.psdh), &sel().angka("#,##0.##")).map_err(e)?;
                    tulis(ws, r, 8, V::N(t.dr_nilai), &sel().angka("#,##0.##")).map_err(e)?;
                    tulis(ws, r, 9, V::T(&t.dr_mata_uang), &sel().rata(FormatAlign::Center)).map_err(e)?;
                    match t.kurs {
                        Some(k) => tulis(ws, r, 10, V::N(k), &sel().angka("#,##0.##")).map_err(e)?,
                        None => tulis(ws, r, 10, V::K, &sel()).map_err(e)?,
                    }
                }
                None => {
                    tulis(ws, r, 7, V::K, &sel().angka("#,##0.##")).map_err(e)?;
                    tulis(ws, r, 8, V::K, &sel().angka("#,##0.##")).map_err(e)?;
                    tulis(ws, r, 9, V::T("IDR"), &sel().rata(FormatAlign::Center)).map_err(e)?;
                    tulis(ws, r, 10, V::K, &sel()).map_err(e)?;
                }
            }
            let b = bayar.get(&no).cloned().unwrap_or_default();
            let tengah = sel().rata(FormatAlign::Center);
            tulis(ws, r, KOL_BAYAR, V::T(b.ntpn_psdh.as_deref().unwrap_or("")), &sel()).map_err(e)?;
            tulis(ws, r, KOL_BAYAR + 1, V::T(&tgl_teks(b.tgl_psdh)), &tengah).map_err(e)?;
            tulis(ws, r, KOL_BAYAR + 2, V::T(b.ntpn_dr.as_deref().unwrap_or("")), &sel()).map_err(e)?;
            tulis(ws, r, KOL_BAYAR + 3, V::T(&tgl_teks(b.tgl_dr)), &tengah).map_err(e)?;
            tulis(ws, r, KOL_BAYAR + 4, V::K, &sel()).map_err(e)?;
        }
    }
    if r > r_hdr {
        let dv = DataValidation::new().allow_list_strings(&["IDR", "USD"]).map_err(e)?.ignore_blank(true);
        ws.add_data_validation(r_hdr + 1, 9, r, 9, &dv).map_err(e)?;
    } else {
        tulis(ws, r_hdr + 1, 0, V::T("Tidak ada LHP yang perlu diisi (semua sudah bertarif). Pilih lingkup \"Semua LHP\" untuk mengubah tarif yang ada."), &f(9.0).miring()).map_err(e)?;
    }
    ws.set_freeze_panes(r_hdr + 1, 3).map_err(e)?;
    let _ = n_lhp;
    let nama = if !no_lhp.is_empty() {
        format!("Template_Tarif_PSDH_DR_{}.xlsx", no_lhp.replace(['/', '\\', ' '], "_"))
    } else {
        format!("Template_Tarif_PSDH_DR_per_LHP{}{}.xlsx", if semua { "_semua" } else { "_belum_lengkap" }, tahun.map(|t| format!("_{t}")).unwrap_or_default())
    };
    lampiran(simpan(wb).map_err(e)?, &nama)
}

// ── unggah ──────────────────────────────────────────────────

/// Angka tarif dari sel: kosong → None; teks bukan angka / negatif → galat.
fn angka_sel(s: &Sel, nama: &str) -> Result<Option<f64>, String> {
    let v = match s {
        Sel::Kosong => return Ok(None),
        Sel::Teks(t) if t.trim().is_empty() || t.trim() == "-" => return Ok(None),
        Sel::Teks(t) => Some(Value::String(t.trim().replace(' ', ""))),
        x => x.nilai(),
    };
    match float_py(v.as_ref()) {
        Some(x) if x.is_finite() && x >= 0.0 => Ok(Some(x)),
        _ => Err(format!("{nama} '{}' bukan angka ≥ 0", s.py_str())),
    }
}

/// Teks NTPN dari sel: kosong → None; maks. 50 karakter (kolom `t_dr_psdh`).
fn ntpn_sel(s: &Sel, nama: &str) -> Result<Option<String>, String> {
    let t = match s {
        Sel::Kosong => return Ok(None),
        Sel::Int(n) => n.to_string(),
        Sel::Float(f) if f.fract() == 0.0 && f.abs() < 1e17 => format!("{}", *f as i64),
        x => x.teks_strip(),
    };
    let t = t.trim().to_string();
    if t.is_empty() || t == "-" {
        return Ok(None);
    }
    if t.chars().count() > 50 {
        return Err(format!("{nama} maks. 50 karakter"));
    }
    Ok(Some(t))
}

/// Tanggal dari sel: tanggal Excel, angka seri, atau teks dd/mm/yyyy · yyyy-mm-dd · dd-mm-yyyy.
fn tgl_sel(s: &Sel, nama: &str) -> Result<Option<NaiveDate>, String> {
    let seri = |n: f64| {
        NaiveDate::from_ymd_opt(1899, 12, 30).and_then(|d| d.checked_add_signed(chrono::Duration::days(n.trunc() as i64)))
    };
    let hasil = match s {
        Sel::Kosong => return Ok(None),
        Sel::Tgl(dt) => Some(dt.date()),
        Sel::Int(n) if *n > 20000 && *n < 80000 => seri(*n as f64),
        Sel::Float(f) if *f > 20000.0 && *f < 80000.0 => seri(*f),
        x => {
            let t = x.teks_strip();
            if t.is_empty() || t == "-" {
                return Ok(None);
            }
            let t = t.get(..10).unwrap_or(&t).to_string();
            ["%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y"].iter().find_map(|f| NaiveDate::parse_from_str(&t, f).ok())
        }
    };
    hasil.map(Some).ok_or_else(|| format!("{nama} '{}' bukan tanggal (dd/mm/yyyy)", s.py_str()))
}

/// Telaah isian tarif satu No. LHP TANPA menulis (dipakai `PUT /laporan/psdh/tarif-lhp?uji=1` dan
/// layar persetujuan): per spesies x sortimen batang, volume, tarif baru vs lama, estimasi PSDH/DR.
pub(crate) async fn telaah_isian(s: &AppState, no_lhp: &str, isi: &[IsiTarif]) -> Result<Value, ApiError> {
    let grup = muat_grup(s, Some(&[no_lhp.to_string()])).await?;
    let lama_t = TarifLhp::muat(s, None).await?;
    let mut baris = Vec::new();
    let (mut t_btg, mut t_vol, mut t_ep, mut t_ed, mut t_ep_lama, mut t_ed_lama) = (0i64, 0f64, 0i64, 0i64, 0i64, 0i64);
    let (mut n_baru, mut n_ubah, mut n_sama, mut n_hapus) = (0, 0, 0, 0);
    for x in isi {
        let (mut vol, mut btg) = (0f64, 0i64);
        for g in grup.iter().filter(|g| g.sortimen == x.sortimen && g.jenis.as_deref().map(norm_jenis) == Some(norm_jenis(&x.jenis))) {
            vol += g.vol;
            btg += g.batang;
        }
        let lama = lama_t.cari(no_lhp, Some(&x.jenis), &x.sortimen);
        let hapus = x.psdh.is_none() && x.dr.is_none();
        let status = match lama {
            _ if hapus => {
                n_hapus += 1;
                "hapus"
            }
            None => {
                n_baru += 1;
                "baru"
            }
            Some(t) if sama_tarif(t, x) => {
                n_sama += 1;
                "sama"
            }
            Some(_) => {
                n_ubah += 1;
                "ubah"
            }
        };
        let t = Tarif { psdh: x.psdh.unwrap_or(0.0), dr_nilai: x.dr.unwrap_or(0.0), dr_mata_uang: x.mata.clone(), kurs: x.kurs };
        let (ep, ed, ed_usd) = if hapus { (0, 0, None) } else { estimasi(vol, &t) };
        let (ep_l, ed_l, _) = lama.map(|l| estimasi(vol, l)).unwrap_or((0, 0, None));
        t_btg += btg;
        t_vol += vol;
        t_ep += ep;
        t_ed += ed;
        t_ep_lama += ep_l;
        t_ed_lama += ed_l;
        baris.push(json!({
            "no_lhp": no_lhp, "jenis": x.jenis, "sortimen": x.sortimen, "batang": btg, "volume_m3": vol,
            "psdh_rp": x.psdh, "dr_nilai": x.dr, "dr_mata_uang": x.mata, "kurs_usd": x.kurs,
            "estimasi_psdh": ep, "estimasi_dr": ed, "estimasi_dr_usd": ed_usd, "status": status,
            "lama": lama.map(|l| json!({ "psdh_rp": l.psdh, "dr_nilai": l.dr_nilai, "dr_mata_uang": l.dr_mata_uang, "kurs_usd": l.kurs })),
        }));
    }
    // seluruh isi LHP (termasuk spesies yang tidak diisi) untuk dicocokkan dengan dokumen lapangan
    let lhp_btg: i64 = grup.iter().map(|g| g.batang).sum();
    let lhp_vol: f64 = grup.iter().map(|g| g.vol).sum();
    Ok(json!({
        "ok": true, "uji": true, "baris": baris, "errors": [],
        "ringkas": {
            "lhp": 1, "baru": n_baru, "ubah": n_ubah, "sama": n_sama, "dihapus": n_hapus,
            "batang": t_btg, "volume_m3": t_vol,
            "estimasi_psdh": t_ep, "estimasi_dr": t_ed, "estimasi_total": t_ep + t_ed,
            "estimasi_psdh_lama": t_ep_lama, "estimasi_dr_lama": t_ed_lama,
            "lhp_batang": lhp_btg, "lhp_volume_m3": lhp_vol,
            "tanggal_lhp": grup.iter().find_map(|g| g.tgl).map(|d| d.format("%Y-%m-%d").to_string()),
        },
    }))
}

fn sama_tarif(t: &Tarif, x: &IsiTarif) -> bool {
    let dekat = |a: f64, b: f64| (a - b).abs() < 0.005;
    dekat(t.psdh, x.psdh.unwrap_or(0.0))
        && dekat(t.dr_nilai, x.dr.unwrap_or(0.0))
        && t.dr_mata_uang == x.mata
        && match (t.kurs, x.kurs) {
            (None, None) => true,
            (Some(a), Some(b)) => dekat(a, b),
            _ => false,
        }
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<Vec<u8>>, ApiError> {
    let mut hasil = None;
    while let Some(fd) = mp.next_field().await.map_err(|_| galat_500())? {
        if fd.name() == Some("file") && hasil.is_none() {
            let data = fd.bytes().await.map_err(|_| galat_500())?;
            if !data.is_empty() {
                hasil = Some(data.to_vec());
            }
        }
    }
    Ok(hasil)
}

async fn unggah(u: AuthUser, State(s): State<AppState>, Query(a): Q, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    let uji = crate::persetujuan::nilai_uji(arg(&a, "uji"));
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    let Ok(lembar) = buka_aktif(&bytes) else {
        return galat(StatusCode::BAD_REQUEST, "Berkas bukan Excel (.xlsx) yang valid");
    };
    // header = sel A berbunyi "No. LHP" (baris catatan di atasnya juga memuat kata LHP)
    let adalah_header = |t: String| {
        let t = t.to_lowercase();
        t.starts_with("no") && t.contains("lhp") && t.len() <= 12
    };
    let Some(r_hdr) = (1..=lembar.max_row.min(15)).find(|r| adalah_header(lembar.sel(*r, 1).teks_strip())) else {
        return galat(StatusCode::BAD_REQUEST, "Kolom 'No. LHP' tidak ditemukan — pakai templat dari tombol Unduh templat");
    };

    // kolom 1-based menurut judulnya; templat lama (Keterangan di kolom 12) tetap terbaca
    let judul: Vec<String> = (1..=30).map(|c| lembar.sel(r_hdr, c).teks_strip().to_lowercase()).collect();
    let kol = |nama: &str| judul.iter().position(|j| j == nama).map(|i| i as u32 + 1);
    let k_bayar = [kol("ntpn psdh"), kol("tanggal bayar psdh"), kol("ntpn dr"), kol("tanggal bayar dr")];
    let k_ket = kol("keterangan").unwrap_or(12);

    struct Mentah {
        row: u32,
        no_lhp: String,
        jenis: String,
        sortimen: String,
        psdh: Result<Option<f64>, String>,
        dr: Result<Option<f64>, String>,
        mata: Result<String, String>,
        kurs: Result<Option<f64>, String>,
        bayar: Result<Bayar, String>,
        ket: Option<String>,
    }
    let mut mentah = Vec::new();
    for r in (r_hdr + 1)..=lembar.max_row {
        let no_lhp = lembar.sel(r, 1).teks_strip();
        let jenis = lembar.sel(r, 3).teks_strip();
        if no_lhp.is_empty() && jenis.is_empty() {
            continue;
        }
        let ket = lembar.sel(r, k_ket).teks_strip();
        let sel_k = |k: Option<u32>| k.map(|c| lembar.sel(r, c)).unwrap_or(Sel::Kosong);
        let bayar = (|| -> Result<Bayar, String> {
            let hasil = [
                ntpn_sel(&sel_k(k_bayar[0]), "NTPN PSDH").map(|v| (v, None)),
                tgl_sel(&sel_k(k_bayar[1]), "Tanggal Bayar PSDH").map(|v| (None, v)),
                ntpn_sel(&sel_k(k_bayar[2]), "NTPN DR").map(|v| (v, None)),
                tgl_sel(&sel_k(k_bayar[3]), "Tanggal Bayar DR").map(|v| (None, v)),
            ];
            let galat: Vec<String> = hasil.iter().filter_map(|h| h.as_ref().err().cloned()).collect();
            if !galat.is_empty() {
                return Err(galat.join("; "));
            }
            let v: Vec<(Option<String>, Option<NaiveDate>)> = hasil.into_iter().map(Result::unwrap).collect();
            Ok(Bayar { ntpn_psdh: v[0].0.clone(), tgl_psdh: v[1].1, ntpn_dr: v[2].0.clone(), tgl_dr: v[3].1 })
        })();
        mentah.push(Mentah {
            row: r,
            no_lhp,
            jenis,
            sortimen: lembar.sel(r, 5).teks_strip().to_uppercase(),
            psdh: angka_sel(&lembar.sel(r, 8), "PSDH"),
            dr: angka_sel(&lembar.sel(r, 9), "DR"),
            mata: mata_uang(&lembar.sel(r, 10).teks_strip()),
            kurs: angka_sel(&lembar.sel(r, 11), "Kurs"),
            bayar,
            ket: if ket.is_empty() { None } else { Some(ket) },
        });
    }
    if mentah.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Tidak ada baris data di bawah header");
    }

    let daftar: Vec<String> = mentah.iter().map(|m| m.no_lhp.clone()).collect::<HashSet<_>>().into_iter().collect();
    let grup = muat_grup(&s, Some(&daftar)).await?;
    let lhp_ada: HashSet<&str> = grup.iter().map(|g| g.no_lhp.as_str()).collect();
    let mut sah: HashMap<(String, String, String), &Grup> = HashMap::new();
    for g in &grup {
        if let Some(j) = &g.jenis {
            let k = (g.no_lhp.clone(), norm_jenis(j), g.sortimen.clone());
            // spesies sama bisa tercatat dengan dua kelompok: volumenya dijumlah lewat entri pertama saja
            sah.entry(k).or_insert(g);
        }
    }
    let mut vol_kunci: HashMap<(String, String, String), (f64, i64)> = HashMap::new();
    for g in &grup {
        if let Some(j) = &g.jenis {
            let e = vol_kunci.entry((g.no_lhp.clone(), norm_jenis(j), g.sortimen.clone())).or_default();
            e.0 += g.vol;
            e.1 += g.batang;
        }
    }
    let tarif_lama = TarifLhp::muat(&s, None).await?;
    let bayar_lama = muat_bayar(&s, Some(&daftar)).await?;
    // isian pembayaran per No. LHP (nilai tak kosong di baris-baris satu LHP wajib sama)
    let mut bayar_isi: BTreeMap<String, (u32, Bayar)> = BTreeMap::new();

    let mut errors: Vec<Value> = Vec::new();
    let mut siap: Vec<(String, IsiTarif)> = Vec::new();
    let mut hasil: Vec<Value> = Vec::new();
    let mut dilihat: HashSet<(String, String, String)> = HashSet::new();
    let (mut n_baru, mut n_ubah, mut n_sama, mut n_lewat) = (0, 0, 0, 0);
    for m in mentah {
        let salah = |pesan: String| json!({ "row": m.row, "no_lhp": m.no_lhp, "jenis": m.jenis, "error": pesan });
        if m.no_lhp.is_empty() {
            errors.push(salah("No. LHP kosong".into()));
            continue;
        }
        if !lhp_ada.contains(m.no_lhp.as_str()) {
            errors.push(salah(format!("No. LHP '{}' tidak ditemukan", m.no_lhp)));
            continue;
        }
        let kunci = (m.no_lhp.clone(), norm_jenis(&m.jenis), m.sortimen.clone());
        let Some(g) = sah.get(&kunci) else {
            errors.push(salah(format!("{} · {} tidak ada di LHP ini", m.jenis, m.sortimen)));
            continue;
        };
        if !dilihat.insert(kunci.clone()) {
            errors.push(salah(format!("{} · {} ganda di berkas", m.jenis, m.sortimen)));
            continue;
        }
        let (psdh, dr, mata, kurs, bayar) = match (m.psdh, m.dr, m.mata, m.kurs, m.bayar) {
            (Ok(p), Ok(d), Ok(mu), Ok(k), Ok(b)) => (p, d, mu, k, b),
            (p, d, mu, k, b) => {
                let pesan = [p.err(), d.err(), mu.err(), k.err(), b.err()].into_iter().flatten().collect::<Vec<_>>().join("; ");
                errors.push(salah(pesan));
                continue;
            }
        };
        if !bayar.kosong() {
            let e = bayar_isi.entry(m.no_lhp.clone()).or_insert((m.row, Bayar::default()));
            let mut bentrok: Vec<&str> = Vec::new();
            macro_rules! gabung_isian {
                ($f:ident, $nama:expr) => {
                    match (&e.1.$f, &bayar.$f) {
                        (Some(a), Some(b)) if a != b => bentrok.push($nama),
                        (None, Some(b)) => e.1.$f = Some(b.clone()),
                        _ => {}
                    }
                };
            }
            gabung_isian!(ntpn_psdh, "NTPN PSDH");
            gabung_isian!(tgl_psdh, "Tanggal Bayar PSDH");
            gabung_isian!(ntpn_dr, "NTPN DR");
            gabung_isian!(tgl_dr, "Tanggal Bayar DR");
            if !bentrok.is_empty() {
                let pertama = e.0;
                errors.push(salah(format!(
                    "{} berbeda dengan baris {pertama} (pembayaran berlaku untuk seluruh No. LHP, isi sama atau kosongkan)",
                    bentrok.join(", ")
                )));
                continue;
            }
        }
        if psdh.is_none() && dr.is_none() {
            n_lewat += 1;
            continue;
        }
        let isi = IsiTarif {
            jenis: g.jenis.clone().unwrap_or_default(),
            sortimen: m.sortimen.clone(),
            psdh,
            dr,
            kurs: if mata == "USD" { kurs.filter(|k| *k > 0.0) } else { None },
            mata,
            ket: m.ket,
        };
        let lama = tarif_lama.cari(&m.no_lhp, Some(&isi.jenis), &isi.sortimen);
        let status = match lama {
            None => {
                n_baru += 1;
                "baru"
            }
            Some(t) if sama_tarif(t, &isi) => {
                n_sama += 1;
                "sama"
            }
            Some(_) => {
                n_ubah += 1;
                "ubah"
            }
        };
        let (vol, btg) = vol_kunci.get(&kunci).copied().unwrap_or((0.0, 0));
        let t = Tarif { psdh: isi.psdh.unwrap_or(0.0), dr_nilai: isi.dr.unwrap_or(0.0), dr_mata_uang: isi.mata.clone(), kurs: isi.kurs };
        let (ep, ed, _) = estimasi(vol, &t);
        hasil.push(json!({
            "row": m.row, "no_lhp": m.no_lhp, "jenis": isi.jenis, "sortimen": isi.sortimen, "batang": btg, "volume_m3": vol,
            "psdh_rp": isi.psdh, "dr_nilai": isi.dr, "dr_mata_uang": isi.mata, "kurs_usd": isi.kurs,
            "estimasi_psdh": ep, "estimasi_dr": ed, "status": status,
            "lama": lama.map(|l| json!({ "psdh_rp": l.psdh, "dr_nilai": l.dr_nilai, "dr_mata_uang": l.dr_mata_uang, "kurs_usd": l.kurs })),
        }));
        siap.push((m.no_lhp, isi));
    }
    // pembayaran yang benar-benar berubah dibanding yang tersimpan
    let mut bayar_baris: Vec<Value> = Vec::new();
    let mut bayar_tulis: Vec<(String, Bayar)> = Vec::new();
    for (no, (_, isi)) in &bayar_isi {
        let lama = bayar_lama.get(no).cloned().unwrap_or_default();
        let baru = isi.timpa(&lama);
        if baru == lama {
            continue;
        }
        bayar_baris.push(json!({ "no_lhp": no, "baru": baru.json(), "lama": lama.json(),
                                 "status": if lama.kosong() { "baru" } else { "ubah" } }));
        bayar_tulis.push((no.clone(), isi.clone()));
    }
    let ringkas = json!({
        "baru": n_baru, "ubah": n_ubah, "sama": n_sama, "dilewati": n_lewat, "galat": errors.len(),
        "bayar_lhp": bayar_tulis.len(),
        "lhp": siap.iter().map(|x| x.0.as_str()).collect::<HashSet<_>>().len(),
        "estimasi_psdh": hasil.iter().filter_map(|h| h["estimasi_psdh"].as_i64()).sum::<i64>(),
        "estimasi_dr": hasil.iter().filter_map(|h| h["estimasi_dr"].as_i64()).sum::<i64>(),
        "estimasi_total": hasil.iter().map(|h| h["estimasi_psdh"].as_i64().unwrap_or(0) + h["estimasi_dr"].as_i64().unwrap_or(0)).sum::<i64>(),
        "batang": hasil.iter().filter_map(|h| h["batang"].as_i64()).sum::<i64>(),
        "volume_m3": hasil.iter().filter_map(|h| h["volume_m3"].as_f64()).sum::<f64>(),
    });
    if uji {
        return jawab(StatusCode::OK, json!({ "ok": errors.is_empty(), "uji": true, "baris": hasil, "bayar": bayar_baris, "errors": errors, "ringkas": ringkas }));
    }
    if !errors.is_empty() {
        return jawab(
            StatusCode::BAD_REQUEST,
            json!({ "error": format!("{} baris bermasalah — tidak ada yang disimpan. Perbaiki lalu unggah ulang.", errors.len()), "errors": errors, "ringkas": ringkas }),
        );
    }
    let oleh = u.0.username.clone();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut ditulis = 0u64;
    for (no, isi) in &siap {
        ditulis += tulis_tarif(&mut tx, no, isi, &oleh).await?;
    }
    // NTPN/tanggal bayar ke semua batang LHP (sel kosong = nilai lama dipertahankan), sama dengan
    // tombol Tarif & Bayar per LHP: baris t_dr_psdh yang belum ada dibuat (nomor_elhp = No. LHP).
    for (no, b) in &bayar_tulis {
        sqlx::query(
            "UPDATE t_dr_psdh d SET ntpn_psdh=COALESCE($2, d.ntpn_psdh), tanggal_psdh=COALESCE($3, d.tanggal_psdh),
                                    ntpn_dr=COALESCE($4, d.ntpn_dr), tanggal_dr=COALESCE($5, d.tanggal_dr)
             FROM t_lhp_batang l
             WHERE l.id_barcode = d.id_barcode_ref AND l.no_lhp = $1 AND l.status_baris <> 'VOID'",
        )
        .bind(no).bind(&b.ntpn_psdh).bind(b.tgl_psdh).bind(&b.ntpn_dr).bind(b.tgl_dr)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
        sqlx::query(
            "INSERT INTO t_dr_psdh (id_barcode_ref, nomor_elhp, ntpn_psdh, tanggal_psdh, ntpn_dr, tanggal_dr)
             SELECT DISTINCT l.id_barcode, l.no_lhp, $2, $3, $4, $5
             FROM t_lhp_batang l
             WHERE l.no_lhp = $1 AND l.status_baris <> 'VOID' AND l.id_barcode IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM t_dr_psdh d WHERE d.id_barcode_ref = l.id_barcode)",
        )
        .bind(no).bind(&b.ntpn_psdh).bind(b.tgl_psdh).bind(&b.ntpn_dr).bind(b.tgl_dr)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "ditulis": ditulis, "bayar_ditulis": bayar_tulis.len(), "ringkas": ringkas }))
}

// ── laporan / rekap ─────────────────────────────────────────

/// Satu baris rincian siap tulis.
struct Rinci {
    g: Grup,
    tarif: Option<Tarif>,
    psdh: Option<i64>,
    dr: Option<i64>,
}

struct Lhp {
    no: String,
    tgl: Option<NaiveDate>,
    rinci: Vec<Rinci>,
    status_psdh: bool,
    status_dr: bool,
    ntpn_psdh: String,
    ntpn_dr: String,
    tgl_psdh: String,
    tgl_dr: String,
}

impl Lhp {
    fn terisi(&self) -> usize {
        self.rinci.iter().filter(|r| r.tarif.is_some()).count()
    }
}

async fn muat_laporan(s: &AppState, a: &HashMap<String, String>) -> Result<(Vec<Lhp>, String), ApiError> {
    let no_lhp = arg(a, "no_lhp").trim().to_string();
    let status = arg(a, "status");
    let tahun = tahun_arg(a);
    let filter = if no_lhp.is_empty() { None } else { Some(vec![no_lhp.clone()]) };
    let grup = muat_grup(s, filter.as_deref()).await?;
    let tarif = TarifLhp::muat(s, filter.as_ref().map(|v| v[0].as_str())).await?;
    let bayar = baris(
        s,
        &Param::default(),
        "SELECT l.no_lhp, MAX(d.ntpn_psdh) AS ntpn_psdh, MAX(d.ntpn_dr) AS ntpn_dr,
                TO_CHAR(MAX(d.tanggal_psdh), 'DD/MM/YYYY') AS tgl_psdh, TO_CHAR(MAX(d.tanggal_dr), 'DD/MM/YYYY') AS tgl_dr
         FROM t_lhp_batang l LEFT JOIN t_dr_psdh d ON d.id_barcode_ref=l.id_barcode
         WHERE l.no_lhp IS NOT NULL AND l.status_baris <> 'VOID' GROUP BY l.no_lhp",
    )
    .await?;
    let bayar: HashMap<String, (String, String, String, String)> = bayar
        .iter()
        .filter_map(|b| {
            let t = |k: &str| b.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
            Some((b.get("no_lhp")?.as_str()?.to_string(), (t("ntpn_psdh"), t("ntpn_dr"), t("tgl_psdh"), t("tgl_dr"))))
        })
        .collect();
    let mut out = Vec::new();
    for (no, tgl, gs) in per_lhp(grup) {
        if tahun.is_some_and(|t| tgl.map(|d| d.format("%Y").to_string()) != Some(t.to_string())) {
            continue;
        }
        let (np, nd, tp, td) = bayar.get(&no).cloned().unwrap_or_default();
        let (sp, sd) = (!np.is_empty(), !nd.is_empty());
        match status {
            "Belum" if sp && sd => continue,
            "Bayar" if !(sp && sd) => continue,
            _ => {}
        }
        let rinci = gs
            .into_iter()
            .map(|g| {
                let t = tarif.cari(&no, g.jenis.as_deref(), &g.sortimen).cloned();
                let (psdh, dr) = match &t {
                    Some(t) => {
                        let (p, d, _) = estimasi(g.vol, t);
                        (Some(p), Some(d))
                    }
                    None => (None, None),
                };
                Rinci { g, tarif: t, psdh, dr }
            })
            .collect();
        out.push(Lhp { no, tgl, rinci, status_psdh: sp, status_dr: sd, ntpn_psdh: np, ntpn_dr: nd, tgl_psdh: tp, tgl_dr: td });
    }
    let mut ket = Vec::new();
    if let Some(t) = tahun {
        ket.push(format!("Tahun LHP {t}"));
    }
    if !no_lhp.is_empty() {
        ket.push(format!("No. LHP {no_lhp}"));
    }
    match status {
        "Belum" => ket.push("Status: belum lunas".into()),
        "Bayar" => ket.push("Status: lunas".into()),
        _ => {}
    }
    if ket.is_empty() {
        ket.push("Semua LHP".into());
    }
    Ok((out, ket.join(" · ")))
}

fn opsi(ws: &mut Worksheet, r: u32, c: u16, v: Option<f64>, g: &F) -> Result<(), XlsxError> {
    match v {
        Some(x) => tulis(ws, r, c, V::N(x), g),
        None => tulis(ws, r, c, V::K, g),
    }
}

/// Lembar 1 — satu baris per No. LHP.
fn lembar_rekap(ws: &mut Worksheet, d: &[Lhp], ket: &str) -> Result<(), XlsxError> {
    const AKHIR: u16 = 14;
    ws.set_name("Rekap per LHP")?;
    let rh = kop(ws, AKHIR, "REKAPITULASI ESTIMASI PSDH & DANA REBOISASI PER No. LHP", ket)?;
    ws.set_row_height(rh, 30)?;
    let kolom: [(&str, f64); 15] = [
        ("No", 12.0), ("No. LHP", 40.0), ("Tanggal LHP", 11.0), ("Batang", 8.0), ("Volume (m³)", 11.0),
        ("Est. PSDH (Rp)", 15.0), ("Est. DR (Rp)", 15.0), ("Jumlah PSDH + DR (Rp)", 16.0), ("Tarif", 11.0),
        ("Status PSDH", 9.0), ("NTPN PSDH", 18.0), ("Tanggal Bayar PSDH", 11.0),
        ("Status DR", 9.0), ("NTPN DR", 18.0), ("Tanggal Bayar DR", 11.0),
    ];
    for (i, (h, w)) in kolom.iter().enumerate() {
        tulis(ws, rh, i as u16, V::T(h), &hdr())?;
        ws.set_column_width(i as u16, *w)?;
    }
    let mut r = rh;
    for (i, l) in d.iter().enumerate() {
        r += 1;
        let jml = |f: fn(&Rinci) -> Option<i64>| l.rinci.iter().filter_map(f).fold(None, |a: Option<i64>, x| Some(a.unwrap_or(0) + x));
        let (terisi, total) = (l.terisi(), l.rinci.len());
        tulis(ws, r, 0, V::N((i + 1) as f64), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 1, V::T(&l.no), &sel())?;
        tulis(ws, r, 2, V::T(&tgl_teks(l.tgl)), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 3, V::N(l.rinci.iter().map(|x| x.g.batang).sum::<i64>() as f64), &sel().angka(FMT_INT))?;
        tulis(ws, r, 4, V::N(crate::py::bulat2(l.rinci.iter().map(|x| x.g.vol).sum())), &sel().angka(FMT_VOL))?;
        opsi(ws, r, 5, jml(|x| x.psdh).map(|v| v as f64), &sel().angka(FMT_RP))?;
        opsi(ws, r, 6, jml(|x| x.dr).map(|v| v as f64), &sel().angka(FMT_RP))?;
        tulis(ws, r, 7, V::R(&format!("=SUM(F{n}:G{n})", n = r + 1)), &sel().angka(FMT_RP))?;
        let label = if terisi == total { "Lengkap".to_string() } else if terisi == 0 { "Belum diisi".into() } else { format!("{terisi}/{total} terisi") };
        tulis(ws, r, 8, V::T(&label), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 9, V::T(if l.status_psdh { "Lunas" } else { "Belum" }), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 10, V::T(&l.ntpn_psdh), &sel())?;
        tulis(ws, r, 11, V::T(&l.tgl_psdh), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 12, V::T(if l.status_dr { "Lunas" } else { "Belum" }), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 13, V::T(&l.ntpn_dr), &sel())?;
        tulis(ws, r, 14, V::T(&l.tgl_dr), &sel().rata(FormatAlign::Center))?;
    }
    r += 1;
    gabung(ws, r, 0, r, 2, V::T(&format!("TOTAL ({} LHP)", d.len())), &tot().rata(FormatAlign::Center))?;
    for (c, fm) in [(3u16, FMT_INT), (4, FMT_VOL), (5, FMT_RP), (6, FMT_RP), (7, FMT_RP)] {
        let h = huruf(c);
        let rumus = if d.is_empty() { "=0".to_string() } else { format!("=SUM({h}{}:{h}{})", rh + 2, r) };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }
    for c in 8..=AKHIR {
        tulis(ws, r, c, V::K, &tot())?;
    }
    let catatan = r + 1;
    gabung(
        ws, catatan, 0, catatan, AKHIR,
        V::T("Catatan: estimasi = volume × tarif satuan per spesies × sortimen yang tertera di LHP. LHP/spesies yang tarifnya belum diisi tidak ikut dihitung (kolom Tarif ≠ Lengkap). Status Lunas = NTPN sudah dicatat."),
        &f(8.0).warna(0x666666).bungkus(),
    )?;
    ws.set_row_height(catatan, 24)?;
    cetak_akhir(ws, catatan, AKHIR, rh)
}

/// Lembar 2 — rincian spesies × sortimen per LHP, subtotal per LHP.
fn lembar_rincian(ws: &mut Worksheet, d: &[Lhp], ket: &str) -> Result<(), XlsxError> {
    const AKHIR: u16 = 13;
    ws.set_name("Rincian per LHP")?;
    let rh = kop(ws, AKHIR, "RINCIAN ESTIMASI PSDH & DANA REBOISASI PER No. LHP × SPESIES × SORTIMEN", ket)?;
    ws.set_row_height(rh, 30)?;
    let kolom: [(&str, f64); 14] = [
        ("No", 12.0), ("Spesies", 26.0), ("Kelompok", 10.0), ("Sortimen", 9.0), ("Batang", 8.0), ("Volume (m³)", 11.0),
        ("Tarif PSDH (Rp/m³)", 12.0), ("Tarif DR /m³", 11.0), ("Mata Uang DR", 9.0), ("Kurs USD", 9.0),
        ("Est. PSDH (Rp)", 15.0), ("Est. DR (Rp)", 15.0), ("Jumlah (Rp)", 15.0), ("Keterangan", 18.0),
    ];
    for (i, (h, w)) in kolom.iter().enumerate() {
        tulis(ws, rh, i as u16, V::T(h), &hdr())?;
        ws.set_column_width(i as u16, *w)?;
    }
    let mut r = rh;
    let mut subtotal: Vec<u32> = Vec::new();
    for l in d {
        r += 1;
        gabung(
            ws, r, 0, r, AKHIR,
            V::T(&format!(
                "No. LHP: {}   ·   Tanggal: {}   ·   PSDH: {}   ·   DR: {}",
                l.no,
                tgl_teks(l.tgl),
                bayar_teks(&l.ntpn_psdh, &l.tgl_psdh),
                bayar_teks(&l.ntpn_dr, &l.tgl_dr)
            )),
            &f(9.0).tebal().garis().rata(FormatAlign::Left),
        )?;
        let awal = r + 1;
        for (i, x) in l.rinci.iter().enumerate() {
            r += 1;
            tulis(ws, r, 0, V::N((i + 1) as f64), &sel().rata(FormatAlign::Center))?;
            tulis(ws, r, 1, V::T(x.g.jenis.as_deref().unwrap_or("(tanpa spesies)")), &sel())?;
            tulis(ws, r, 2, V::T(&x.g.kelompok), &sel())?;
            tulis(ws, r, 3, V::T(&x.g.sortimen), &sel().rata(FormatAlign::Center))?;
            tulis(ws, r, 4, V::N(x.g.batang as f64), &sel().angka(FMT_INT))?;
            tulis(ws, r, 5, V::N(x.g.vol), &sel().angka(FMT_VOL))?;
            opsi(ws, r, 6, x.tarif.as_ref().map(|t| t.psdh), &sel().angka(FMT_TARIF))?;
            opsi(ws, r, 7, x.tarif.as_ref().map(|t| t.dr_nilai), &sel().angka(FMT_TARIF))?;
            tulis(ws, r, 8, V::T(x.tarif.as_ref().map(|t| t.dr_mata_uang.as_str()).unwrap_or("")), &sel().rata(FormatAlign::Center))?;
            let kurs = x.tarif.as_ref().filter(|t| t.dr_mata_uang == "USD").map(|t| t.kurs.unwrap_or(crate::laporan::KURS_USD));
            opsi(ws, r, 9, kurs, &sel().angka(FMT_TARIF))?;
            opsi(ws, r, 10, x.psdh.map(|v| v as f64), &sel().angka(FMT_RP))?;
            opsi(ws, r, 11, x.dr.map(|v| v as f64), &sel().angka(FMT_RP))?;
            tulis(ws, r, 12, V::R(&format!("=SUM(K{n}:L{n})", n = r + 1)), &sel().angka(FMT_RP))?;
            tulis(ws, r, 13, V::T(if x.tarif.is_none() { "Tarif belum diisi" } else { "" }), &sel().warna(0xC00000))?;
        }
        r += 1;
        gabung(ws, r, 0, r, 3, V::T(&format!("Subtotal {}", l.no)), &tot())?;
        for (c, fm) in [(4u16, FMT_INT), (5, FMT_VOL), (10, FMT_RP), (11, FMT_RP), (12, FMT_RP)] {
            let h = huruf(c);
            let rumus = if r >= awal + 1 { format!("=SUM({h}{}:{h}{})", awal + 1, r) } else { "=0".into() };
            tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
        }
        for c in [6u16, 7, 8, 9, 13] {
            tulis(ws, r, c, V::K, &tot())?;
        }
        subtotal.push(r + 1);
    }
    r += 1;
    gabung(ws, r, 0, r, 3, V::T(&format!("GRAND TOTAL ({} LHP)", d.len())), &tot().rata(FormatAlign::Center))?;
    for (c, fm) in [(4u16, FMT_INT), (5, FMT_VOL), (10, FMT_RP), (11, FMT_RP), (12, FMT_RP)] {
        let h = huruf(c);
        let rumus = if subtotal.is_empty() {
            "=0".to_string()
        } else {
            format!("=SUM({})", subtotal.iter().map(|x| format!("{h}{x}")).collect::<Vec<_>>().join(","))
        };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }
    for c in [6u16, 7, 8, 9, 13] {
        tulis(ws, r, c, V::K, &tot())?;
    }
    cetak_akhir(ws, r, AKHIR, rh)
}

/// Lembar 3 — rekap spesies × sortimen semua LHP terpilih + ringkasan kelompok × sortimen (SUMIFS).
fn lembar_spesies(ws: &mut Worksheet, d: &[Lhp], ket: &str) -> Result<(), XlsxError> {
    const AKHIR: u16 = 10;
    ws.set_name("Rekap per Spesies")?;
    let rh = kop(ws, AKHIR, "REKAP ESTIMASI PSDH & DANA REBOISASI PER SPESIES × SORTIMEN", ket)?;
    ws.set_row_height(rh, 30)?;
    let kolom: [(&str, f64); 11] = [
        ("No", 12.0), ("Spesies", 26.0), ("Kelompok", 11.0), ("Sortimen", 9.0), ("Jumlah LHP", 9.0), ("Batang", 9.0),
        ("Volume (m³)", 12.0), ("Volume tanpa tarif (m³)", 12.0), ("Est. PSDH (Rp)", 16.0), ("Est. DR (Rp)", 16.0), ("Jumlah (Rp)", 16.0),
    ];
    for (i, (h, w)) in kolom.iter().enumerate() {
        tulis(ws, rh, i as u16, V::T(h), &hdr())?;
        ws.set_column_width(i as u16, *w)?;
    }
    #[derive(Default)]
    struct Akum {
        jenis: String,
        kelompok: String,
        lhp: HashSet<String>,
        batang: i64,
        vol: f64,
        vol_kosong: f64,
        psdh: i64,
        dr: i64,
    }
    let urut_srt = |s: &str| match s {
        "KB" => 0,
        "KBS" => 1,
        _ => 2,
    };
    let mut peta: BTreeMap<(String, String, u8, String), Akum> = BTreeMap::new();
    for l in d {
        for x in &l.rinci {
            let j = x.g.jenis.clone().unwrap_or_else(|| "(tanpa spesies)".into());
            let a = peta.entry((x.g.kelompok.clone(), norm_jenis(&j), urut_srt(&x.g.sortimen), x.g.sortimen.clone())).or_default();
            a.jenis = j;
            a.kelompok = x.g.kelompok.clone();
            a.lhp.insert(l.no.clone());
            a.batang += x.g.batang;
            a.vol += x.g.vol;
            if x.tarif.is_none() {
                a.vol_kosong += x.g.vol;
            }
            a.psdh += x.psdh.unwrap_or(0);
            a.dr += x.dr.unwrap_or(0);
        }
    }
    let mut r = rh;
    for (i, ((_, _, _, srt), a)) in peta.iter().enumerate() {
        r += 1;
        tulis(ws, r, 0, V::N((i + 1) as f64), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 1, V::T(&a.jenis), &sel())?;
        tulis(ws, r, 2, V::T(&a.kelompok), &sel())?;
        tulis(ws, r, 3, V::T(srt), &sel().rata(FormatAlign::Center))?;
        tulis(ws, r, 4, V::N(a.lhp.len() as f64), &sel().angka(FMT_INT))?;
        tulis(ws, r, 5, V::N(a.batang as f64), &sel().angka(FMT_INT))?;
        tulis(ws, r, 6, V::N(crate::py::bulat2(a.vol)), &sel().angka(FMT_VOL))?;
        tulis(ws, r, 7, V::N(crate::py::bulat2(a.vol_kosong)), &sel().angka(FMT_VOL))?;
        tulis(ws, r, 8, V::N(a.psdh as f64), &sel().angka(FMT_RP))?;
        tulis(ws, r, 9, V::N(a.dr as f64), &sel().angka(FMT_RP))?;
        tulis(ws, r, 10, V::R(&format!("=SUM(I{n}:J{n})", n = r + 1)), &sel().angka(FMT_RP))?;
    }
    let (data1, data2) = (rh + 2, r + 1); // baris Excel (1-based) data pertama & terakhir
    r += 1;
    gabung(ws, r, 0, r, 3, V::T("TOTAL"), &tot().rata(FormatAlign::Center))?;
    // jumlah No. LHP berbeda = banyaknya baris di lembar "Rekap per LHP" (kop selalu 4 baris → data mulai baris 6)
    if d.is_empty() {
        tulis(ws, r, 4, V::N(0.0), &tot().angka(FMT_INT))?;
    } else {
        tulis(ws, r, 4, V::RN(&format!("=COUNTA('Rekap per LHP'!B6:B{})", 5 + d.len()), d.len() as f64), &tot().angka(FMT_INT))?;
    }
    for (c, fm) in [(5u16, FMT_INT), (6, FMT_VOL), (7, FMT_VOL), (8, FMT_RP), (9, FMT_RP), (10, FMT_RP)] {
        let h = huruf(c);
        let rumus = if peta.is_empty() { "=0".to_string() } else { format!("=SUM({h}{data1}:{h}{data2})") };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }

    // ringkasan kelompok × sortimen (SUMIFS dari tabel di atas)
    r += 2;
    gabung(ws, r, 0, r, AKHIR, V::T("RINGKASAN PER KELOMPOK JENIS × SORTIMEN"), &f(10.0).tebal().latar(HEAD).garis().rata(FormatAlign::Center))?;
    r += 1;
    for (c, h) in [(0u16, "No"), (1, "Kelompok"), (3, "Sortimen"), (5, "Batang"), (6, "Volume (m³)"), (7, "Volume tanpa tarif (m³)"), (8, "Est. PSDH (Rp)"), (9, "Est. DR (Rp)"), (10, "Jumlah (Rp)")] {
        tulis(ws, r, c, V::T(h), &hdr())?;
    }
    gabung(ws, r, 1, r, 2, V::T("Kelompok"), &hdr())?;
    tulis(ws, r, 4, V::K, &hdr())?;
    let kel: Vec<String> = {
        let mut k: Vec<String> = peta.values().map(|a| a.kelompok.clone()).collect::<HashSet<_>>().into_iter().collect();
        k.sort();
        k
    };
    let r_ring = r + 2;
    let mut no = 0;
    for k in &kel {
        for srt in ["KB", "KBS", "KBK"] {
            if !peta.iter().any(|((_, _, _, s), a)| s == srt && &a.kelompok == k) {
                continue;
            }
            r += 1;
            no += 1;
            tulis(ws, r, 0, V::N(no as f64), &sel().rata(FormatAlign::Center))?;
            gabung(ws, r, 1, r, 2, V::T(if k.is_empty() { "(tanpa kelompok)" } else { k }), &sel())?;
            tulis(ws, r, 3, V::T(srt), &sel().rata(FormatAlign::Center))?;
            tulis(ws, r, 4, V::K, &sel())?;
            for (c, fm) in [(5u16, FMT_INT), (6, FMT_VOL), (7, FMT_VOL), (8, FMT_RP), (9, FMT_RP)] {
                let h = huruf(c);
                tulis(
                    ws, r, c,
                    V::R(&format!("=SUMIFS({h}{data1}:{h}{data2},$C{data1}:$C{data2},\"{k}\",$D{data1}:$D{data2},\"{srt}\")")),
                    &sel().angka(fm),
                )?;
            }
            tulis(ws, r, 10, V::R(&format!("=SUM(I{n}:J{n})", n = r + 1)), &sel().angka(FMT_RP))?;
        }
    }
    r += 1;
    gabung(ws, r, 0, r, 4, V::T("TOTAL"), &tot().rata(FormatAlign::Center))?;
    for (c, fm) in [(5u16, FMT_INT), (6, FMT_VOL), (7, FMT_VOL), (8, FMT_RP), (9, FMT_RP), (10, FMT_RP)] {
        let h = huruf(c);
        let rumus = if no == 0 { "=0".to_string() } else { format!("=SUM({h}{r_ring}:{h}{})", r) };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }
    cetak_akhir(ws, r, AKHIR, rh)
}

/// Tanggal dari JSON (ISO `YYYY-MM-DD…` atau tanggal HTTP `Mon, 10 Mar 2025 …`) → dd/mm/yyyy.
fn tgl_json(v: Option<&Value>) -> (Option<NaiveDate>, String) {
    let t = v.and_then(Value::as_str).unwrap_or("").trim();
    let d = t
        .get(..10)
        .and_then(|x| NaiveDate::parse_from_str(x, "%Y-%m-%d").ok())
        .or_else(|| t.get(5..16).and_then(|x| NaiveDate::parse_from_str(x, "%d %b %Y").ok()));
    (d, d.map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default())
}

fn status_teks(lunas: bool) -> &'static str {
    if lunas {
        "Lunas"
    } else {
        "Belum"
    }
}

/// Lembar 4 — per SKSHHK × spesies × sortimen (penjualan), tarif dari LHP asal batang; + rekap per pembeli.
fn lembar_skshhk(ws: &mut Worksheet, rows: &[serde_json::Map<String, Value>], ket: &str) -> Result<(), XlsxError> {
    const AKHIR: u16 = 17;
    ws.set_name("Per SKSHHK (Penjualan)")?;
    let rh = kop(ws, AKHIR, "ESTIMASI PSDH & DANA REBOISASI PER SKSHHK (PENJUALAN)", ket)?;
    ws.set_row_height(rh, 30)?;
    let kolom: [(&str, f64); 18] = [
        ("No", 12.0), ("No. SKSHHK", 22.0), ("Tanggal", 11.0), ("Pembeli", 26.0), ("Kelompok", 10.0), ("Spesies", 20.0),
        ("Sortimen", 9.0), ("Batang", 8.0), ("Volume (m³)", 11.0), ("Est. PSDH (Rp)", 15.0), ("Est. DR (Rp)", 15.0),
        ("Jumlah (Rp)", 15.0), ("Status PSDH", 9.0), ("NTPN PSDH", 18.0), ("Tanggal Bayar PSDH", 11.0),
        ("Status DR", 9.0), ("NTPN DR", 18.0), ("Tanggal Bayar DR", 11.0),
    ];
    for (i, (h, w)) in kolom.iter().enumerate() {
        tulis(ws, rh, i as u16, V::T(h), &hdr())?;
        ws.set_column_width(i as u16, *w)?;
    }
    let teks = |r: &serde_json::Map<String, Value>, k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let mut r = rh;
    for (i, x) in rows.iter().enumerate() {
        r += 1;
        let tengah = sel().rata(FormatAlign::Center);
        tulis(ws, r, 0, V::N((i + 1) as f64), &tengah)?;
        tulis(ws, r, 1, V::T(&teks(x, "no_skshhk")), &sel())?;
        tulis(ws, r, 2, V::T(&tgl_json(x.get("tanggal_skshhk")).1), &tengah)?;
        tulis(ws, r, 3, V::T(&teks(x, "pembeli")), &sel())?;
        tulis(ws, r, 4, V::T(&teks(x, "kelompok_jenis")), &sel())?;
        tulis(ws, r, 5, V::T(&teks(x, "jenis")), &sel())?;
        tulis(ws, r, 6, V::T(&teks(x, "sortimen")), &tengah)?;
        tulis(ws, r, 7, V::N(x.get("jumlah_batang").and_then(Value::as_f64).unwrap_or(0.0)), &sel().angka(FMT_INT))?;
        tulis(ws, r, 8, V::N(x.get("volume_m3").and_then(Value::as_f64).unwrap_or(0.0)), &sel().angka(FMT_VOL))?;
        opsi(ws, r, 9, x.get("estimasi_psdh_idr").and_then(Value::as_f64), &sel().angka(FMT_RP))?;
        opsi(ws, r, 10, x.get("estimasi_dr_idr").and_then(Value::as_f64), &sel().angka(FMT_RP))?;
        tulis(ws, r, 11, V::R(&format!("=SUM(J{n}:K{n})", n = r + 1)), &sel().angka(FMT_RP))?;
        tulis(ws, r, 12, V::T(status_teks(!teks(x, "ntpn_psdh").is_empty())), &tengah)?;
        tulis(ws, r, 13, V::T(&teks(x, "ntpn_psdh")), &sel())?;
        tulis(ws, r, 14, V::T(&tgl_json(x.get("tanggal_psdh")).1), &tengah)?;
        tulis(ws, r, 15, V::T(status_teks(!teks(x, "ntpn_dr").is_empty())), &tengah)?;
        tulis(ws, r, 16, V::T(&teks(x, "ntpn_dr")), &sel())?;
        tulis(ws, r, 17, V::T(&tgl_json(x.get("tanggal_dr")).1), &tengah)?;
    }
    let (awal, akhir) = (rh + 2, r + 1); // baris Excel data pertama & terakhir
    r += 1;
    gabung(ws, r, 0, r, 6, V::T(&format!("GRAND TOTAL ({} baris)", rows.len())), &tot().rata(FormatAlign::Center))?;
    for (c, fm) in [(7u16, FMT_INT), (8, FMT_VOL), (9, FMT_RP), (10, FMT_RP), (11, FMT_RP)] {
        let h = huruf(c);
        let rumus = if rows.is_empty() { "=0".to_string() } else { format!("=SUM({h}{awal}:{h}{akhir})") };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }
    for c in 12..=AKHIR {
        tulis(ws, r, c, V::K, &tot())?;
    }

    // Rekap per pembeli (SUMIFS ke kolom detail di atas; kolom angka sejajar dengan detail)
    let mut pembeli: Vec<String> = rows.iter().map(|x| teks(x, "pembeli")).collect();
    pembeli.sort();
    pembeli.dedup();
    r += 2;
    gabung(ws, r, 0, r, 11, V::T("REKAP PER PEMBELI"), &f(10.0).tebal().rata(FormatAlign::Left))?;
    r += 1;
    tulis(ws, r, 0, V::T("No"), &hdr())?;
    gabung(ws, r, 1, r, 6, V::T("Pembeli"), &hdr())?;
    for (c, h) in [(7u16, "Batang"), (8, "Volume (m³)"), (9, "Est. PSDH (Rp)"), (10, "Est. DR (Rp)"), (11, "Jumlah (Rp)")] {
        tulis(ws, r, c, V::T(h), &hdr())?;
    }
    let r_ring = r + 2;
    for (i, nama) in pembeli.iter().enumerate() {
        r += 1;
        tulis(ws, r, 0, V::N((i + 1) as f64), &sel().rata(FormatAlign::Center))?;
        gabung(ws, r, 1, r, 6, V::T(if nama.is_empty() { "(tanpa nama)" } else { nama }), &sel().rata(FormatAlign::Left))?;
        for (c, fm) in [(7u16, FMT_INT), (8, FMT_VOL), (9, FMT_RP), (10, FMT_RP)] {
            let h = huruf(c);
            let rumus = format!("=SUMIFS(${h}${awal}:${h}${akhir},$D${awal}:$D${akhir},$B{})", r + 1);
            tulis(ws, r, c, V::R(&rumus), &sel().angka(fm))?;
        }
        tulis(ws, r, 11, V::R(&format!("=SUM(J{n}:K{n})", n = r + 1)), &sel().angka(FMT_RP))?;
    }
    let n_pembeli = pembeli.len();
    r += 1;
    gabung(ws, r, 0, r, 6, V::T(&format!("TOTAL ({n_pembeli} pembeli)")), &tot().rata(FormatAlign::Center))?;
    for (c, fm) in [(7u16, FMT_INT), (8, FMT_VOL), (9, FMT_RP), (10, FMT_RP), (11, FMT_RP)] {
        let h = huruf(c);
        let rumus = if n_pembeli == 0 { "=0".to_string() } else { format!("=SUM({h}{r_ring}:{h}{})", r) };
        tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
    }
    let catatan = r + 1;
    gabung(
        ws, catatan, 0, catatan, AKHIR,
        V::T("Catatan: estimasi per SKSHHK = Σ volume batang × tarif satuan No. LHP asal batangnya (batang dari LHP yang tarifnya belum diisi tidak ikut dihitung). Status Lunas = NTPN LHP asal sudah dicatat."),
        &f(8.0).warna(0x666666).bungkus(),
    )?;
    ws.set_row_height(catatan, 24)?;
    cetak_akhir(ws, catatan, AKHIR, rh)
}

/// Lembar 5 — kayu stapel per No. LHP stapel (tarif & billing dari `t_psdh_stapel`).
fn lembar_stapel(ws: &mut Worksheet, d: &[crate::lap_psdh_stapel::Stapel], ket: &str) -> Result<(), XlsxError> {
    const AKHIR: u16 = 17;
    ws.set_name("Stapel")?;
    let rh = kop(ws, AKHIR, "ESTIMASI PSDH & DANA REBOISASI KAYU STAPEL PER No. LHP", ket)?;
    ws.set_row_height(rh, 30)?;
    let kolom: [(&str, f64); 18] = [
        ("No", 12.0), ("No. LHP Stapel", 40.0), ("Tanggal LHP", 11.0), ("Tumpukan", 9.0), ("Volume (m³)", 11.0),
        ("Tarif PSDH (Rp/m³)", 12.0), ("Tarif DR /m³", 11.0), ("Mata Uang DR", 9.0), ("Kurs USD", 9.0),
        ("Est. PSDH (Rp)", 15.0), ("Est. DR (Rp)", 15.0), ("Jumlah (Rp)", 15.0), ("Status PSDH", 9.0), ("NTPN PSDH", 18.0),
        ("Tanggal Bayar PSDH", 11.0), ("Status DR", 9.0), ("NTPN DR", 18.0), ("Tanggal Bayar DR", 11.0),
    ];
    for (i, (h, w)) in kolom.iter().enumerate() {
        tulis(ws, rh, i as u16, V::T(h), &hdr())?;
        ws.set_column_width(i as u16, *w)?;
    }
    let mut r = rh;
    for (i, x) in d.iter().enumerate() {
        r += 1;
        let tengah = sel().rata(FormatAlign::Center);
        tulis(ws, r, 0, V::N((i + 1) as f64), &tengah)?;
        tulis(ws, r, 1, V::T(&x.no), &sel())?;
        tulis(ws, r, 2, V::T(&tgl_teks(x.tgl)), &tengah)?;
        tulis(ws, r, 3, V::N(x.tumpukan as f64), &sel().angka(FMT_INT))?;
        tulis(ws, r, 4, V::N(x.vol), &sel().angka(FMT_VOL))?;
        opsi(ws, r, 5, x.tarif.as_ref().map(|t| t.psdh), &sel().angka(FMT_TARIF))?;
        opsi(ws, r, 6, x.tarif.as_ref().map(|t| t.dr_nilai), &sel().angka(FMT_TARIF))?;
        tulis(ws, r, 7, V::T(x.tarif.as_ref().map(|t| t.dr_mata_uang.as_str()).unwrap_or("")), &tengah)?;
        let kurs = x.tarif.as_ref().filter(|t| t.dr_mata_uang == "USD").map(|t| t.kurs.unwrap_or(crate::laporan::KURS_USD));
        opsi(ws, r, 8, kurs, &sel().angka(FMT_TARIF))?;
        opsi(ws, r, 9, x.psdh.map(|v| v as f64), &sel().angka(FMT_RP))?;
        opsi(ws, r, 10, x.dr.map(|v| v as f64), &sel().angka(FMT_RP))?;
        tulis(ws, r, 11, V::R(&format!("=SUM(J{n}:K{n})", n = r + 1)), &sel().angka(FMT_RP))?;
        tulis(ws, r, 12, V::T(status_teks(x.lunas_psdh())), &tengah)?;
        tulis(ws, r, 13, V::T(&x.ntpn_psdh), &sel())?;
        tulis(ws, r, 14, V::T(&tgl_teks(x.tgl_psdh)), &tengah)?;
        tulis(ws, r, 15, V::T(status_teks(x.lunas_dr())), &tengah)?;
        tulis(ws, r, 16, V::T(&x.ntpn_dr), &sel())?;
        tulis(ws, r, 17, V::T(&tgl_teks(x.tgl_dr)), &tengah)?;
    }
    r += 1;
    gabung(ws, r, 0, r, 2, V::T(&format!("TOTAL ({} LHP)", d.len())), &tot().rata(FormatAlign::Center))?;
    for c in 3..=AKHIR {
        let fm = match c {
            3 => Some(FMT_INT),
            4 => Some(FMT_VOL),
            9..=11 => Some(FMT_RP),
            _ => None,
        };
        match fm {
            Some(fm) => {
                let h = huruf(c);
                let rumus = if d.is_empty() { "=0".to_string() } else { format!("=SUM({h}{}:{h}{})", rh + 2, r) };
                tulis(ws, r, c, V::R(&rumus), &tot().angka(fm))?;
            }
            None => tulis(ws, r, c, V::K, &tot())?,
        }
    }
    let catatan = r + 1;
    gabung(
        ws, catatan, 0, catatan, AKHIR,
        V::T("Catatan: kayu stapel (t_stapel_meter_lhp, Rimba Campuran) dihitung terpisah dari batang. Estimasi = volume × tarif satuan No. LHP stapel; LHP tanpa tarif tidak ikut dihitung. Status Lunas = NTPN sudah dicatat."),
        &f(8.0).warna(0x666666).bungkus(),
    )?;
    ws.set_row_height(catatan, 24)?;
    cetak_akhir(ws, catatan, AKHIR, rh)
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (d, ket) = muat_laporan(&s, &a).await?;
    let status = arg(&a, "status");
    let saring = |p: bool, q: bool| match status {
        "Belum" => !(p && q),
        "Bayar" => p && q,
        _ => true,
    };
    let no_lhp = arg(&a, "no_lhp").trim().to_string();
    // Per SKSHHK: tahun = tahun SKSHHK; tidak disertakan bila dicetak untuk satu No. LHP saja.
    let skshhk = if no_lhp.is_empty() {
        let (dari, ke) = tahun_arg(&a).map(|t| (format!("{t}-01-01"), format!("{t}-12-31"))).unwrap_or_default();
        let mut v = crate::laporan::daftar_skshhk(&s, &dari, &ke).await?;
        v.retain(|x| {
            let lunas = |k: &str| x.get(k).and_then(Value::as_str).is_some_and(|t| !t.trim().is_empty());
            saring(lunas("ntpn_psdh"), lunas("ntpn_dr"))
        });
        v.reverse();
        v.sort_by_key(|x| (tgl_json(x.get("tanggal_skshhk")).0, x.get("no_skshhk").and_then(Value::as_str).unwrap_or("").to_string()));
        Some(v)
    } else {
        None
    };
    let mut stapel = crate::lap_psdh_stapel::muat(&s, tahun_arg(&a), &no_lhp).await?;
    stapel.retain(|x| saring(x.lunas_psdh(), x.lunas_dr()));
    let tgl = hari_ini();
    let ket = format!("{ket}   |   Dicetak: {} {} {}", tgl.format("%d"), BULAN_ID[chrono::Datelike::month(&tgl) as usize], tgl.format("%Y"));
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    lembar_rekap(wb.add_worksheet(), &d, &ket).map_err(e)?;
    lembar_rincian(wb.add_worksheet(), &d, &ket).map_err(e)?;
    lembar_spesies(wb.add_worksheet(), &d, &ket).map_err(e)?;
    if let Some(v) = &skshhk {
        lembar_skshhk(wb.add_worksheet(), v, &ket).map_err(e)?;
    }
    lembar_stapel(wb.add_worksheet(), &stapel, &ket).map_err(e)?;
    let mut nama = "Laporan_PSDH_DR_per_LHP".to_string();
    if let Some(t) = tahun_arg(&a) {
        nama.push_str(&format!("_{t}"));
    }
    let no = arg(&a, "no_lhp").trim();
    if !no.is_empty() {
        nama.push_str(&format!("_{}", no.replace(['/', '\\', ' '], "_")));
    }
    lampiran(simpan(wb).map_err(e)?, &format!("{nama}.xlsx"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn angka_sel_terima_kosong_dan_tolak_negatif() {
        assert_eq!(angka_sel(&Sel::Kosong, "PSDH"), Ok(None));
        assert_eq!(angka_sel(&Sel::Teks(" - ".into()), "PSDH"), Ok(None));
        assert_eq!(angka_sel(&Sel::Float(17920.5), "PSDH"), Ok(Some(17920.5)));
        assert_eq!(angka_sel(&Sel::Int(16), "DR"), Ok(Some(16.0)));
        assert_eq!(angka_sel(&Sel::Teks("10125".into()), "PSDH"), Ok(Some(10125.0)));
        assert!(angka_sel(&Sel::Float(-1.0), "PSDH").is_err());
        assert!(angka_sel(&Sel::Teks("abc".into()), "PSDH").is_err());
    }

    #[test]
    fn ntpn_dan_tanggal_bayar_dari_sel() {
        assert_eq!(ntpn_sel(&Sel::Kosong, "NTPN"), Ok(None));
        assert_eq!(ntpn_sel(&Sel::Teks(" - ".into()), "NTPN"), Ok(None));
        assert_eq!(ntpn_sel(&Sel::Teks(" A1B2C3 ".into()), "NTPN"), Ok(Some("A1B2C3".into())));
        // NTPN yang diketik angka di Excel tidak boleh jadi "1.2e15"
        assert_eq!(ntpn_sel(&Sel::Float(1234567890123456.0), "NTPN"), Ok(Some("1234567890123456".into())));
        assert!(ntpn_sel(&Sel::Teks("X".repeat(51)), "NTPN").is_err());

        let d = |y, m, h| Some(NaiveDate::from_ymd_opt(y, m, h).unwrap());
        assert_eq!(tgl_sel(&Sel::Kosong, "Tgl"), Ok(None));
        assert_eq!(tgl_sel(&Sel::Teks("05/03/2026".into()), "Tgl"), Ok(d(2026, 3, 5)));
        assert_eq!(tgl_sel(&Sel::Teks("2026-03-05".into()), "Tgl"), Ok(d(2026, 3, 5)));
        assert_eq!(tgl_sel(&Sel::Int(46086), "Tgl"), Ok(d(2026, 3, 5)));
        assert!(tgl_sel(&Sel::Teks("31/02/2026".into()), "Tgl").is_err());
    }

    #[test]
    fn bayar_kosong_tidak_menimpa() {
        let lama = Bayar { ntpn_psdh: Some("L".into()), tgl_dr: NaiveDate::from_ymd_opt(2026, 1, 2), ..Default::default() };
        let isi = Bayar { ntpn_dr: Some("B".into()), ..Default::default() };
        let baru = isi.timpa(&lama);
        assert_eq!(baru.ntpn_psdh.as_deref(), Some("L"));
        assert_eq!(baru.ntpn_dr.as_deref(), Some("B"));
        assert_eq!(baru.tgl_dr, lama.tgl_dr);
        assert!(Bayar::default().kosong());
    }

    #[test]
    fn huruf_kolom() {
        assert_eq!(huruf(0), "A");
        assert_eq!(huruf(12), "M");
        assert_eq!(huruf(26), "AA");
    }
}

//! `/api/laporan/sasaran-mutu` (+ `/excel`) — padanan `_build_sasaran_mutu` dan
//! `sasaran_mutu_excel` di `routes/laporan.py`. Enam perbandingan: penarikan, LHC, pengukuran, LHP.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, hari_ini, jawab, Baris, Hasil, Q};
use crate::industri_xlsx::{alamat, gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, galat_500};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/sasaran-mutu", get(sasaran))
        .route("/api/laporan/sasaran-mutu/excel", get(sasaran_excel))
}

type Kunci = (Option<String>, Option<String>);

fn txt(r: &Baris, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(String::from)
}

fn num(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn int(r: &Baris, k: &str) -> i64 {
    num(r, k) as i64
}

fn pct(a: f64, b: f64) -> Option<f64> {
    if b != 0.0 { Some(round_py(a / b * 100.0, 2)) } else { None }
}

fn pct_i(a: i64, b: i64) -> Option<f64> {
    if b != 0 { Some(round_py(a as f64 / b as f64 * 100.0, 2)) } else { None }
}

fn ov(x: Option<f64>) -> Value {
    x.map(|v| json!(v)).unwrap_or(Value::Null)
}

pub struct Banding {
    pub p1: Vec<Value>,
    pub p2: Vec<Value>,
    pub p3: Vec<Value>,
    pub p4: Vec<Value>,
    pub p5: Vec<Value>,
}

fn peta(rows: Vec<Baris>, kolom_petak: &str) -> BTreeMap<Kunci, Baris> {
    rows.into_iter().map(|r| ((txt(&r, "kode_blok"), txt(&r, kolom_petak)), r)).collect()
}

pub async fn bangun(s: &AppState, tahun: &str) -> Result<Banding, ApiError> {
    let mut pt = Param::default();
    let mut pl = Param::default();
    let mut ph = Param::default();
    let mut pu = Param::default();
    let (mut wt, mut wl, mut wh, mut wu) =
        (vec!["1=1".to_string()], vec!["1=1".to_string()], vec!["status_baris != 'VOID'".to_string()], vec!["1=1".to_string()]);
    if !tahun.is_empty() {
        wt.push(format!("EXTRACT(YEAR FROM p.tanggal) = {}::numeric", pt.ikat_str(tahun)));
        wl.push(format!("EXTRACT(YEAR FROM l.tanggal_lhc) = {}::numeric", pl.ikat_str(tahun)));
        wh.push(format!("EXTRACT(YEAR FROM tanggal_lhp) = {}::numeric", ph.ikat_str(tahun)));
        wu.push(format!("EXTRACT(YEAR FROM u.tanggal_pengukuran) = {}::numeric", pu.ikat_str(tahun)));
    }
    let mut ph2 = Param::default();
    let mut wh2 = wh.clone();
    if !tahun.is_empty() {
        wh2[1] = format!("EXTRACT(YEAR FROM tanggal_lhp) = {}::numeric", ph2.ikat_str(tahun));
    }
    let mut pl2 = Param::default();
    let mut wl2 = vec!["1=1".to_string()];
    if !tahun.is_empty() {
        wl2.push(format!("EXTRACT(YEAR FROM l.tanggal_lhc) = {}::numeric", pl2.ikat_str(tahun)));
    }

    let penarikan = baris(
        s,
        &pt,
        &format!(
            "SELECT p.kode_blok, p.id_petak, b.nama_blok, SUM(p.jumlah_pohon)::bigint AS tarik_pohon,
                    ROUND(SUM(p.volume_m3)::numeric, 2)::float8 AS tarik_vol
             FROM t_penarikan_kayu p LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
             WHERE {} GROUP BY p.kode_blok, p.id_petak, b.nama_blok ORDER BY p.kode_blok, p.id_petak",
            wt.join(" AND ")
        ),
    )
    .await?;
    let lhc = baris(
        s,
        &pl,
        &format!(
            "SELECT l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha, COUNT(*) AS lhc_pohon,
                    ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS lhc_vol
             FROM t_lhc l LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
             WHERE {} GROUP BY l.kode_blok, l.id_petak, b.nama_blok, b.luas_ha ORDER BY l.kode_blok, l.id_petak",
            wl.join(" AND ")
        ),
    )
    .await?;
    let lhp = baris(
        s,
        &ph,
        &format!(
            "SELECT kode_blok, COUNT(*) AS lhp_pohon, ROUND(SUM(volume_m3)::numeric, 2)::float8 AS lhp_vol
             FROM t_lhp_batang WHERE {} GROUP BY kode_blok ORDER BY kode_blok",
            wh.join(" AND ")
        ),
    )
    .await?;
    let ukur = baris(
        s,
        &pu,
        &format!(
            "SELECT u.kode_blok, u.petak AS id_petak, COUNT(*) AS ukur_batang, ROUND(SUM(u.volume_m3)::numeric, 2)::float8 AS ukur_vol
             FROM t_lhc_pengukuran u WHERE {} GROUP BY u.kode_blok, u.petak ORDER BY u.kode_blok, u.petak",
            wu.join(" AND ")
        ),
    )
    .await?;
    let lhp_petak = baris(
        s,
        &ph2,
        &format!(
            "SELECT kode_blok, petak AS id_petak, COUNT(*) AS lhp_batang, ROUND(SUM(volume_m3)::numeric, 2)::float8 AS lhp_vol
             FROM t_lhp_batang WHERE {} AND petak IS NOT NULL GROUP BY kode_blok, petak ORDER BY kode_blok, petak",
            wh2.join(" AND ")
        ),
    )
    .await?;
    // per blok (perband2): satu kueri berkelompok menggantikan kueri per blok di Flask
    let lhc_blok = baris(
        s,
        &pl2,
        &format!(
            "SELECT l.kode_blok, MAX(b.nama_blok) AS nama_blok, COUNT(*) AS lhc_pohon, ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS lhc_vol
             FROM t_lhc l LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok WHERE {} GROUP BY l.kode_blok",
            wl2.join(" AND ")
        ),
    )
    .await?;

    let blok_lhc_set: BTreeSet<Option<String>> = lhc.iter().map(|r| txt(r, "kode_blok")).collect();
    let blok_lhp_set: BTreeSet<Option<String>> = lhp.iter().map(|r| txt(r, "kode_blok")).collect();
    let tarik_idx = peta(penarikan, "id_petak");
    let lhc_idx = peta(lhc, "id_petak");
    let ukur_idx = peta(ukur, "id_petak");
    let lhp_pt_idx = peta(lhp_petak, "id_petak");
    let lhp_idx: BTreeMap<Option<String>, Baris> = lhp.into_iter().map(|r| (txt(&r, "kode_blok"), r)).collect();
    let lhc_blok_idx: BTreeMap<Option<String>, Baris> = lhc_blok.into_iter().map(|r| (txt(&r, "kode_blok"), r)).collect();
    let kosong = Baris::new();
    let bk = |k: &Option<String>| k.clone().map(Value::String).unwrap_or(Value::Null);

    // 1
    let keys1: BTreeSet<Kunci> = tarik_idx.keys().chain(lhc_idx.keys()).cloned().collect();
    let mut p1 = Vec::new();
    for key in &keys1 {
        let t = tarik_idx.get(key).unwrap_or(&kosong);
        let l2 = lhc_idx.get(key).unwrap_or(&kosong);
        let (tv, lv) = (num(t, "tarik_vol"), num(l2, "lhc_vol"));
        let (tp, lp) = (int(t, "tarik_pohon"), int(l2, "lhc_pohon"));
        let nama = txt(l2, "nama_blok").filter(|x| !x.is_empty()).or_else(|| txt(t, "nama_blok").filter(|x| !x.is_empty())).or_else(|| key.0.clone());
        p1.push(json!({
            "kode_blok": bk(&key.0), "id_petak": bk(&key.1), "nama_blok": nama, "luas_ha": l2.get("luas_ha").cloned().unwrap_or(Value::Null),
            "lhc_pohon": lp, "lhc_vol": lv, "tarik_pohon": tp, "tarik_vol": tv,
            "persen_pohon": ov(pct_i(tp, lp)), "persen_vol": ov(pct(tv, lv)),
        }));
    }
    // 2
    let keys2: BTreeSet<Option<String>> = blok_lhc_set.union(&blok_lhp_set).cloned().collect();
    let mut p2 = Vec::new();
    for blok in &keys2 {
        let lb = lhc_blok_idx.get(blok);
        let h = lhp_idx.get(blok).unwrap_or(&kosong);
        let lv = lb.map(|x| num(x, "lhc_vol")).unwrap_or(0.0);
        let hv = num(h, "lhp_vol");
        let lp = lb.map(|x| int(x, "lhc_pohon")).unwrap_or(0);
        let hp = int(h, "lhp_pohon");
        let nama = lb.and_then(|x| txt(x, "nama_blok")).filter(|x| !x.is_empty()).or_else(|| blok.clone());
        p2.push(json!({
            "kode_blok": bk(blok), "nama_blok": nama, "lhc_pohon": lp, "lhc_vol": lv, "lhp_pohon": hp, "lhp_vol": hv,
            "persen_pohon": ov(pct_i(hp, lp)), "persen_vol": ov(pct(hv, lv)),
        }));
    }
    // 3
    let keys3: BTreeSet<Kunci> = tarik_idx.keys().chain(ukur_idx.keys()).cloned().collect();
    let mut p3 = Vec::new();
    for key in &keys3 {
        let tb = tarik_idx.get(key).unwrap_or(&kosong);
        let ub = ukur_idx.get(key).unwrap_or(&kosong);
        let (tp, tv, ub_n, uv) = (int(tb, "tarik_pohon"), num(tb, "tarik_vol"), int(ub, "ukur_batang"), num(ub, "ukur_vol"));
        let nama = txt(tb, "nama_blok").filter(|x| !x.is_empty()).or_else(|| key.0.clone());
        p3.push(json!({
            "kode_blok": bk(&key.0), "id_petak": bk(&key.1), "nama_blok": nama, "tarik_pohon": tp, "tarik_vol": tv,
            "ukur_batang": ub_n, "ukur_vol": uv, "persen_pohon": ov(pct_i(ub_n, tp)), "persen_vol": ov(pct(uv, tv)),
        }));
    }
    // 4
    let keys4: BTreeSet<Kunci> = ukur_idx.keys().chain(lhp_pt_idx.keys()).cloned().collect();
    let mut p4 = Vec::new();
    for key in &keys4 {
        let ub = ukur_idx.get(key).unwrap_or(&kosong);
        let hb = lhp_pt_idx.get(key).unwrap_or(&kosong);
        let (un, uv, hn, hv) = (int(ub, "ukur_batang"), num(ub, "ukur_vol"), int(hb, "lhp_batang"), num(hb, "lhp_vol"));
        let nama = lhc_idx.get(key).and_then(|x| txt(x, "nama_blok")).filter(|x| !x.is_empty()).or_else(|| key.0.clone());
        p4.push(json!({
            "kode_blok": bk(&key.0), "id_petak": bk(&key.1), "nama_blok": nama, "ukur_batang": un, "ukur_vol": uv,
            "lhp_batang": hn, "lhp_vol": hv, "persen_batang": ov(pct_i(hn, un)), "persen_vol": ov(pct(hv, uv)),
        }));
    }
    // 5
    let keys5: BTreeSet<Kunci> = lhc_idx.keys().chain(lhp_pt_idx.keys()).cloned().collect();
    let mut p5 = Vec::new();
    for key in &keys5 {
        let lc = lhc_idx.get(key).unwrap_or(&kosong);
        let hb = lhp_pt_idx.get(key).unwrap_or(&kosong);
        let (lp, lv, hn, hv) = (int(lc, "lhc_pohon"), num(lc, "lhc_vol"), int(hb, "lhp_batang"), num(hb, "lhp_vol"));
        let nama = txt(lc, "nama_blok").filter(|x| !x.is_empty()).or_else(|| key.0.clone());
        p5.push(json!({
            "kode_blok": bk(&key.0), "id_petak": bk(&key.1), "nama_blok": nama, "luas_ha": lc.get("luas_ha").cloned().unwrap_or(Value::Null),
            "lhc_pohon": lp, "lhc_vol": lv, "lhp_batang": hn, "lhp_vol": hv,
            "persen_pohon": ov(pct_i(hn, lp)), "persen_vol": ov(pct(hv, lv)),
        }));
    }
    Ok(Banding { p1, p2, p3, p4, p5 })
}

async fn sasaran(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let tahun = arg(&a, "tahun");
    let b = bangun(&s, tahun).await?;
    jawab(
        StatusCode::OK,
        json!({
            "tahun": if tahun.is_empty() { "semua" } else { tahun },
            "perband1": b.p1, "perband2": b.p2, "perband3": b.p3, "perband4": b.p4, "perband5": b.p5,
        }),
    )
}

// ═══ Excel ═══════════════════════════════════════════════════

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel sasaran mutu: {x}");
    galat_500()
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

const HEAD: u32 = 0x8FAADC;
const TOT: u32 = 0xFFF2CC;

fn warna_pct(v: Option<f64>) -> u32 {
    match v {
        None => 0x888888,
        Some(x) if x >= 90.0 => 0x166534,
        Some(x) if x >= 70.0 => 0x92400E,
        _ => 0x991B1B,
    }
}

fn g_data() -> F {
    F::new("DIN Light", 9.0).garis()
}

struct Lembar<'a> {
    ws: &'a mut Worksheet,
    ncols: u16,
    ultimo: u32,
}

impl Lembar<'_> {
    fn t(&mut self, r: u32, c: u16, v: V, g: &F) -> Result<(), XlsxError> {
        self.ultimo = self.ultimo.max(r);
        tulis(self.ws, r, c, v, g)
    }
    fn g(&mut self, r1: u32, c1: u16, r2: u32, c2: u16, v: V, g: &F) -> Result<(), XlsxError> {
        self.ultimo = self.ultimo.max(r2);
        gabung(self.ws, r1, c1, r2, c2, v, g)
    }
}

fn kop(l: &mut Lembar, judul: &str, label_tahun: &str, tgl: &str, lebar: &[f64]) -> Result<(), XlsxError> {
    l.ws.set_screen_gridlines(false);
    for (i, w) in lebar.iter().enumerate() {
        l.ws.set_column_width(i as u16, *w)?;
    }
    crate::laporan_xlsx::pasang_logo(l.ws)?;
    l.ws.set_row_height(0, 64)?;
    let akhir_nama = l.ncols.min(4) - 1;
    l.g(0, 1, 0, akhir_nama.max(1), V::T("PT ITCI KARTIKA UTAMA"), &F::new("DIN Light", 12.0).tebal().rata(FormatAlign::Left))?;
    let ujung = l.ncols - 1;
    l.g(1, 0, 1, ujung, V::T(judul), &F::new("DIN Light", 10.0).tebal().rata(FormatAlign::Center))?;
    l.ws.set_row_height(1, 16)?;
    l.g(2, 0, 2, ujung, V::T(label_tahun), &F::new("DIN Light", 8.0).warna(0x666666).rata(FormatAlign::Center))?;
    l.ws.set_row_height(2, 13)?;
    l.g(3, 0, 3, ujung, V::T(&format!("Cetak: {tgl}")), &F::new("DIN Light", 8.0).warna(0x666666).rata(FormatAlign::Center))?;
    l.ws.set_row_height(3, 13)?;
    Ok(())
}

fn judul_kolom(l: &mut Lembar, kolom: &[&str]) -> Result<(), XlsxError> {
    l.ws.set_row_height(4, 22)?;
    let g = F::new("DIN Light", 9.0).tebal().latar(HEAD).garis().rata(FormatAlign::Center).bungkus();
    for (i, k) in kolom.iter().enumerate() {
        l.t(4, i as u16, V::T(k), &g)?;
    }
    l.ws.set_freeze_panes(5, 0)?;
    Ok(())
}

/// Sel angka/teks data: `kunci` 0-based; None → sel kosong bergaya.
fn sel_data(l: &mut Lembar, r: u32, c: u16, v: &Value, g: &F) -> Result<(), XlsxError> {
    match v {
        Value::Number(n) => l.t(r, c, V::N(n.as_f64().unwrap_or(0.0)), g),
        Value::String(s) => l.t(r, c, V::T(s), g),
        _ => l.t(r, c, V::K, g),
    }
}

fn pct_f(v: &Value) -> F {
    F::new("DIN Light", 9.0).tebal().warna(warna_pct(v.as_f64())).garis().rata(FormatAlign::Right).angka("#,##0.00\"%\"")
}

fn luas_nilai(v: &Value) -> Value {
    // `float(x) if x else None`
    match v {
        Value::String(s) => s.parse::<f64>().ok().filter(|x| *x != 0.0).map(|x| json!(x)).unwrap_or(Value::Null),
        Value::Number(n) => n.as_f64().filter(|x| *x != 0.0).map(|x| json!(x)).unwrap_or(Value::Null),
        _ => Value::Null,
    }
}

fn r2(v: &Value, k: &str) -> Value {
    json!(round_py(v.get(k).and_then(Value::as_f64).unwrap_or(0.0), 2))
}

/// Kolom persen selalu `kolom - 2` dibagi `kolom - 4` (mis. % Volume = Vol LHP / Vol LHC).
fn rumus_pct(r: u32, ci: usize) -> String {
    let (a, b) = (alamat(r, ci as u16 - 2), alamat(r, ci as u16 - 4));
    format!("=IF(N({b})=0,\"\",ROUND({a}/{b}*100,2))")
}

/// Tulis sel persen sebagai rumus; hasil tersimpannya = angka yang dihitung server.
fn sel_pct(l: &mut Lembar, r: u32, ci: usize, v: &Value, g: &F) -> Result<(), XlsxError> {
    let f = rumus_pct(r, ci);
    match v.as_f64() {
        Some(x) => l.t(r, ci as u16, V::RN(&f, x), g),
        None => l.t(r, ci as u16, V::RT(&f, ""), g),
    }
}

/// Baris total: kolom angka = SUM baris data `rentang` (0-based, inklusif), kolom persen = rumus persen.
fn baris_total(l: &mut Lembar, r: u32, vals: &[Value], pct_kolom: &[usize], rentang: Option<(u32, u32)>) -> Result<(), XlsxError> {
    l.ws.set_row_height(r, 16)?;
    for (i, v) in vals.iter().enumerate() {
        let rata = if i == 0 {
            FormatAlign::Center
        } else if v.is_number() {
            FormatAlign::Right
        } else {
            FormatAlign::Left
        };
        let mut g = F::new("DIN Light", 9.0).tebal().latar(TOT).garis().rata(rata);
        if pct_kolom.contains(&i) {
            g = F::new("DIN Light", 9.0).tebal().warna(warna_pct(v.as_f64())).latar(TOT).garis().rata(rata).angka("#,##0.00\"%\"");
        }
        if pct_kolom.contains(&i) && rentang.is_some() {
            sel_pct(l, r, i, v, &g)?;
            continue;
        }
        match (v, rentang) {
            (Value::Number(n), Some((a, b))) => {
                let f = format!("=SUM({}:{})", alamat(a, i as u16), alamat(b, i as u16));
                l.t(r, i as u16, V::RN(&f, n.as_f64().unwrap_or(0.0)), &g)?
            }
            (Value::Number(n), None) => l.t(r, i as u16, V::N(n.as_f64().unwrap_or(0.0)), &g)?,
            (Value::String(s), _) => l.t(r, i as u16, V::T(s), &g)?,
            _ => l.t(r, i as u16, V::K, &g)?,
        }
    }
    Ok(())
}

fn keterangan(l: &mut Lembar, mut r: u32, baris: &[&str]) -> Result<(), XlsxError> {
    for k in baris {
        l.ws.set_row_height(r, 13)?;
        l.g(r, 0, r, l.ncols - 1, V::T(k), &F::new("DIN Light", 8.0).miring().warna(0x444444).rata(FormatAlign::Left))?;
        r += 1;
    }
    Ok(())
}

const LEGENDA: &str = "• ≥ 90%: Baik (hijau)   |   70-89%: Cukup (oranye)   |   < 70%: Kurang (merah)";

fn selesai_sheet(l: &mut Lembar) -> Result<(), XlsxError> {
    l.ws.set_landscape();
    l.ws.set_paper_size(9);
    l.ws.set_print_fit_to_pages(1, 0);
    l.ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    l.ws.set_print_area(0, 0, l.ultimo, l.ncols - 1)?;
    l.ws.set_repeat_rows(4, 4).map(|_| ())
}

/// Satu sheet tabel perbandingan generik.
#[allow(clippy::too_many_arguments)]
fn sheet_tabel(
    wb: &mut Workbook,
    nama: &str,
    judul: &str,
    kolom: &[&str],
    lebar: &[f64],
    label_tahun: &str,
    tgl: &str,
    data: &[Value],
    baris_nilai: &dyn Fn(&Value) -> Vec<Value>,
    fmt_vol: &[usize],
    pct_kolom: &[usize],
    tengah: &[usize],
    kanan_dari: usize,
    total: &dyn Fn(&[Value]) -> Vec<Value>,
    ket: &[&str],
) -> Result<(), ApiError> {
    let ws = wb.add_worksheet();
    ws.set_name(nama).map_err(e)?;
    margin_bawaan(ws);
    let mut l = Lembar { ws, ncols: kolom.len() as u16, ultimo: 0 };
    kop(&mut l, judul, label_tahun, tgl, lebar).map_err(e)?;
    judul_kolom(&mut l, kolom).map_err(e)?;
    let mut rn = 5u32;
    for item in data {
        l.ws.set_row_height(rn, 14).map_err(e)?;
        let vals = baris_nilai(item);
        for (ci, v) in vals.iter().enumerate() {
            let rata = if tengah.contains(&ci) {
                FormatAlign::Center
            } else if ci >= kanan_dari {
                FormatAlign::Right
            } else {
                FormatAlign::Left
            };
            let mut g = g_data().rata(rata);
            if fmt_vol.contains(&ci) {
                g = g.angka("#,##0.00");
            }
            if pct_kolom.contains(&ci) {
                sel_pct(&mut l, rn, ci, v, &pct_f(v)).map_err(e)?;
                continue;
            }
            sel_data(&mut l, rn, ci as u16, v, &g).map_err(e)?;
        }
        rn += 1;
    }
    let tv = total(data);
    let rentang = if data.is_empty() { None } else { Some((5, rn - 1)) };
    baris_total(&mut l, rn, &tv, pct_kolom, rentang).map_err(e)?;
    rn += 2;
    let mut semua: Vec<&str> = vec!["Keterangan:"];
    semua.extend_from_slice(ket);
    semua.push(LEGENDA);
    keterangan(&mut l, rn, &semua).map_err(e)?;
    l.ultimo = l.ultimo.max(rn + semua.len() as u32 - 1);
    selesai_sheet(&mut l).map_err(e)?;
    Ok(())
}

fn jml(data: &[Value], k: &str) -> f64 {
    data.iter().map(|d| d.get(k).and_then(Value::as_f64).unwrap_or(0.0)).sum()
}

fn jml_i(data: &[Value], k: &str) -> i64 {
    data.iter().map(|d| d.get(k).and_then(Value::as_i64).unwrap_or(0)).sum()
}

async fn sasaran_excel(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let tahun = arg(&a, "tahun");
    let b = bangun(&s, tahun).await?;
    let tgl = hari_ini().format("%d-%m-%Y").to_string();
    let label = if tahun.is_empty() { "Semua Tahun".to_string() } else { format!("Tahun {tahun}") };
    let mut wb = Workbook::new();

    // 1. Penarikan vs LHC
    sheet_tabel(
        &mut wb, "1. Penarikan vs LHC", "SASARAN MUTU - PENARIKAN KAYU vs LHC (CRUISING)",
        &["Blok RKT", "Petak", "Luas (ha)", "Pohon LHC", "Vol LHC (m³)", "Pohon Penarikan", "Vol Penarikan (m³)", "% Pohon", "% Volume"],
        &[30.0, 10.0, 10.0, 12.0, 14.0, 16.0, 18.0, 10.0, 10.0], &label, &tgl, &b.p1,
        &|d| vec![d["nama_blok"].clone(), d["id_petak"].clone(), luas_nilai(&d["luas_ha"]), d["lhc_pohon"].clone(), r2(d, "lhc_vol"), d["tarik_pohon"].clone(), r2(d, "tarik_vol"), d["persen_pohon"].clone(), d["persen_vol"].clone()],
        &[2, 4, 6], &[7, 8], &[], 2,
        &|dt| {
            let (lp, lv, tp, tv) = (jml_i(dt, "lhc_pohon"), jml(dt, "lhc_vol"), jml_i(dt, "tarik_pohon"), jml(dt, "tarik_vol"));
            vec![json!("TOTAL"), json!(""), Value::Null, json!(lp), json!(round_py(lv, 2)), json!(tp), json!(round_py(tv, 2)), ov(pct_i(tp, lp)), ov(pct(tv, lv))]
        },
        &[
            "• LHC (Cruising): Data inventarisasi/sensus pohon di lapangan sebelum penebangan.",
            "• Penarikan Kayu: Realisasi penarikan/ekstraksi kayu dari petak LHC ke TPn.",
            "• % Realisasi: Persentase volume/jumlah pohon yang berhasil ditarik terhadap potensi LHC.",
        ],
    )?;
    // 2. LHC vs LHP
    sheet_tabel(
        &mut wb, "2. LHC vs LHP", "SASARAN MUTU - LHC (CRUISING) vs LHP (PRODUKSI)",
        &["Blok RKT", "Pohon LHC", "Vol LHC (m³)", "Pohon LHP", "Vol LHP (m³)", "% Pohon", "% Volume"],
        &[30.0, 12.0, 14.0, 12.0, 14.0, 10.0, 10.0], &label, &tgl, &b.p2,
        &|d| vec![d["nama_blok"].clone(), d["lhc_pohon"].clone(), r2(d, "lhc_vol"), d["lhp_pohon"].clone(), r2(d, "lhp_vol"), d["persen_pohon"].clone(), d["persen_vol"].clone()],
        &[2, 4], &[5, 6], &[], 1,
        &|dt| {
            let (lp, lv, hp, hv) = (jml_i(dt, "lhc_pohon"), jml(dt, "lhc_vol"), jml_i(dt, "lhp_pohon"), jml(dt, "lhp_vol"));
            vec![json!("TOTAL"), json!(lp), json!(round_py(lv, 2)), json!(hp), json!(round_py(hv, 2)), ov(pct_i(hp, lp)), ov(pct(hv, lv))]
        },
        &[
            "• LHC (Cruising): Data inventarisasi pohon di lapangan.",
            "• LHP (Produksi): Laporan Hasil Penebangan yang telah diterbitkan.",
            "• % Realisasi: Persentase volume/pohon LHP terhadap LHC (target realisasi produksi).",
        ],
    )?;
    // 3. Penarikan vs Pengukuran
    sheet_tabel(
        &mut wb, "3. Penarikan vs Pengukuran", "SASARAN MUTU - PENARIKAN KAYU vs PENGUKURAN (Per Petak)",
        &["Blok RKT", "Petak", "Pohon Penarikan", "Vol Penarikan (m³)", "Batang Pengukuran", "Vol Pengukuran (m³)", "% Batang/Pohon", "% Volume"],
        &[30.0, 10.0, 14.0, 18.0, 16.0, 18.0, 14.0, 10.0], &label, &tgl, &b.p3,
        &|d| vec![d["nama_blok"].clone(), d["id_petak"].clone(), d["tarik_pohon"].clone(), r2(d, "tarik_vol"), d["ukur_batang"].clone(), r2(d, "ukur_vol"), d["persen_pohon"].clone(), d["persen_vol"].clone()],
        &[3, 5], &[6, 7], &[1], 2,
        &|dt| {
            let (tp, tv, un, uv) = (jml_i(dt, "tarik_pohon"), jml(dt, "tarik_vol"), jml_i(dt, "ukur_batang"), jml(dt, "ukur_vol"));
            vec![json!("TOTAL"), json!(""), json!(tp), json!(round_py(tv, 2)), json!(un), json!(round_py(uv, 2)), ov(pct_i(un, tp)), ov(pct(uv, tv))]
        },
        &[
            "• Penarikan Kayu: Realisasi ekstraksi/penarikan kayu dari petak ke TPn (satuan: pohon).",
            "• Pengukuran: Batang kayu yang telah diukur per petak setelah penarikan.",
            "• % Batang/Pohon: Persentase batang terukur terhadap pohon yang ditarik.",
            "• % Volume: Persentase volume terukur terhadap volume yang ditarik.",
        ],
    )?;
    // 4. Pengukuran vs LHP
    sheet_tabel(
        &mut wb, "4. Pengukuran vs LHP", "SASARAN MUTU - PENGUKURAN vs LHP (PRODUKSI) - Per Petak",
        &["Blok RKT", "Petak", "Batang Pengukuran", "Vol Pengukuran (m³)", "Batang LHP", "Vol LHP (m³)", "% Batang", "% Volume"],
        &[30.0, 10.0, 16.0, 18.0, 12.0, 14.0, 10.0, 10.0], &label, &tgl, &b.p4,
        &|d| vec![d["nama_blok"].clone(), d["id_petak"].clone(), d["ukur_batang"].clone(), r2(d, "ukur_vol"), d["lhp_batang"].clone(), r2(d, "lhp_vol"), d["persen_batang"].clone(), d["persen_vol"].clone()],
        &[3, 5], &[6, 7], &[1], 2,
        &|dt| {
            let (un, uv, hn, hv) = (jml_i(dt, "ukur_batang"), jml(dt, "ukur_vol"), jml_i(dt, "lhp_batang"), jml(dt, "lhp_vol"));
            vec![json!("TOTAL"), json!(""), json!(un), json!(round_py(uv, 2)), json!(hn), json!(round_py(hv, 2)), ov(pct_i(hn, un)), ov(pct(hv, uv))]
        },
        &[
            "• Pengukuran: Jumlah batang yang telah diukur per petak setelah penarikan.",
            "• LHP (Produksi): Jumlah batang dalam Laporan Hasil Penebangan per petak.",
            "• % Batang: Persentase batang LHP terhadap batang terukur per petak.",
            "• % Volume: Persentase volume LHP terhadap volume terukur per petak.",
        ],
    )?;
    // 5. LHC vs LHP per petak
    sheet_tabel(
        &mut wb, "5. LHC vs LHP Per Petak", "SASARAN MUTU - LHC (CRUISING) vs LHP (PRODUKSI) - Per Petak",
        &["Blok RKT", "Petak", "Luas (ha)", "Pohon LHC", "Vol LHC (m³)", "Batang LHP", "Vol LHP (m³)", "% Pohon/Batang", "% Volume"],
        &[30.0, 10.0, 10.0, 12.0, 14.0, 12.0, 14.0, 14.0, 10.0], &label, &tgl, &b.p5,
        &|d| vec![d["nama_blok"].clone(), d["id_petak"].clone(), luas_nilai(&d["luas_ha"]), d["lhc_pohon"].clone(), r2(d, "lhc_vol"), d["lhp_batang"].clone(), r2(d, "lhp_vol"), d["persen_pohon"].clone(), d["persen_vol"].clone()],
        &[2, 4, 6], &[7, 8], &[1], 2,
        &|dt| {
            let (lp, lv, hn, hv) = (jml_i(dt, "lhc_pohon"), jml(dt, "lhc_vol"), jml_i(dt, "lhp_batang"), jml(dt, "lhp_vol"));
            vec![json!("TOTAL"), json!(""), Value::Null, json!(lp), json!(round_py(lv, 2)), json!(hn), json!(round_py(hv, 2)), ov(pct_i(hn, lp)), ov(pct(hv, lv))]
        },
        &[
            "• LHC (Cruising): Data inventarisasi/sensus pohon di lapangan per petak, sebelum penebangan.",
            "• LHP (Produksi): Laporan Hasil Penebangan per petak yang telah diterbitkan (satuan: batang).",
            "• % Pohon/Batang: Persentase batang LHP terhadap pohon LHC per petak.",
            "• % Volume: Persentase volume LHP terhadap volume LHC per petak.",
        ],
    )?;

    sheet_bulanan(&mut wb, &s, tahun, &label, &tgl).await?;

    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (
                header::CONTENT_DISPOSITION,
                cd_lampiran(&format!(
                    "PUHH_Sasaran_Mutu_{}_{}.xlsx",
                    if tahun.is_empty() { "Semua" } else { tahun },
                    hari_ini().format("%Y%m%d")
                )),
            ),
        ],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

const BULAN_PENDEK: [&str; 13] = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

async fn sheet_bulanan(wb: &mut Workbook, s: &AppState, tahun: &str, label: &str, tgl: &str) -> Result<(), ApiError> {
    let mut pu = Param::default();
    let mut ph = Param::default();
    let (mut wu, mut wh) = (vec!["1=1".to_string()], vec!["status_baris != 'VOID'".to_string()]);
    if !tahun.is_empty() {
        wu.push(format!("EXTRACT(YEAR FROM tanggal_pengukuran) = {}::numeric", pu.ikat_str(tahun)));
        wh.push(format!("EXTRACT(YEAR FROM tanggal_lhp) = {}::numeric", ph.ikat_str(tahun)));
    }
    let ukur = baris(
        s,
        &pu,
        &format!(
            "SELECT kode_blok, petak AS id_petak, EXTRACT(MONTH FROM tanggal_pengukuran)::int AS bulan, COUNT(*) AS ukur_batang,
                    ROUND(SUM(volume_m3)::numeric, 2)::float8 AS ukur_vol
             FROM t_lhc_pengukuran WHERE {} AND tanggal_pengukuran IS NOT NULL GROUP BY kode_blok, petak, bulan",
            wu.join(" AND ")
        ),
    )
    .await?;
    let lhp = baris(
        s,
        &ph,
        &format!(
            "SELECT kode_blok, petak AS id_petak, EXTRACT(MONTH FROM tanggal_lhp)::int AS bulan, COUNT(*) AS lhp_batang,
                    ROUND(SUM(volume_m3)::numeric, 2)::float8 AS lhp_vol
             FROM t_lhp_batang WHERE {} AND tanggal_lhp IS NOT NULL AND petak IS NOT NULL GROUP BY kode_blok, petak, bulan",
            wh.join(" AND ")
        ),
    )
    .await?;
    let bln = |r: &Baris| r.get("bulan").and_then(Value::as_i64).unwrap_or(0);
    let aktif: BTreeSet<i64> = ukur.iter().chain(lhp.iter()).map(bln).collect();
    let u_idx: BTreeMap<(Option<String>, Option<String>, i64), &Baris> =
        ukur.iter().map(|r| ((txt(r, "kode_blok"), txt(r, "id_petak"), bln(r)), r)).collect();
    let h_idx: BTreeMap<(Option<String>, Option<String>, i64), &Baris> =
        lhp.iter().map(|r| ((txt(r, "kode_blok"), txt(r, "id_petak"), bln(r)), r)).collect();
    let keys: BTreeSet<Kunci> = ukur.iter().chain(lhp.iter()).map(|r| (txt(r, "kode_blok"), txt(r, "id_petak"))).collect();

    let kolom = ["Blok RKT", "Petak", "Bulan", "Batang Pengukuran", "Vol Pengukuran (m³)", "Batang LHP", "Vol LHP (m³)", "% Batang", "% Volume"];
    let ws = wb.add_worksheet();
    ws.set_name("6. Pengukuran vs LHP Bulanan").map_err(e)?;
    margin_bawaan(ws);
    let mut l = Lembar { ws, ncols: 9, ultimo: 0 };
    kop(&mut l, "SASARAN MUTU - PENGUKURAN vs LHP BULANAN (Per Petak)", label, tgl, &[30.0, 10.0, 10.0, 16.0, 18.0, 12.0, 14.0, 10.0, 10.0]).map_err(e)?;
    judul_kolom(&mut l, &kolom).map_err(e)?;

    let rata = |ci: usize| if ci == 0 { FormatAlign::Left } else if ci <= 2 { FormatAlign::Center } else { FormatAlign::Right };
    let mut rn = 5u32;
    let mut sub_baris: Vec<u32> = Vec::new();
    let (mut g_ub, mut g_uv, mut g_hb, mut g_hv) = (0i64, 0.0f64, 0i64, 0.0f64);
    for (blok, petak) in &keys {
        let awal = rn;
        let (mut s_ub, mut s_uv, mut s_hb, mut s_hv) = (0i64, 0.0f64, 0i64, 0.0f64);
        let blok_t = blok.clone().unwrap_or_default();
        for m in &aktif {
            let uk = u_idx.get(&(blok.clone(), petak.clone(), *m));
            let lh = h_idx.get(&(blok.clone(), petak.clone(), *m));
            if uk.is_none() && lh.is_none() {
                continue;
            }
            let ub = uk.map(|x| int(x, "ukur_batang")).unwrap_or(0);
            let uv = round_py(uk.map(|x| num(x, "ukur_vol")).unwrap_or(0.0), 2);
            let hb = lh.map(|x| int(x, "lhp_batang")).unwrap_or(0);
            let hv = round_py(lh.map(|x| num(x, "lhp_vol")).unwrap_or(0.0), 2);
            let pb = pct_i(hb, ub);
            let pv = pct(hv, uv);
            l.ws.set_row_height(rn, 14).map_err(e)?;
            let vals: [Value; 9] = [
                json!(blok_t), json!(petak.clone().unwrap_or_default()), json!(BULAN_PENDEK[*m as usize]), json!(ub), json!(uv), json!(hb), json!(hv), ov(pb), ov(pv),
            ];
            for (ci, v) in vals.iter().enumerate() {
                let mut g = g_data().rata(rata(ci));
                if ci == 4 || ci == 6 {
                    g = g.angka("#,##0.00");
                }
                if ci >= 7 {
                    sel_pct(&mut l, rn, ci, v, &pct_f(v)).map_err(e)?;
                    continue;
                }
                sel_data(&mut l, rn, ci as u16, v, &g).map_err(e)?;
            }
            s_ub += ub;
            s_uv += uv;
            s_hb += hb;
            s_hv += hv;
            rn += 1;
        }
        if rn == awal {
            continue;
        }
        l.ws.set_row_height(rn, 14).map_err(e)?;
        let akhir = rn; // baris data terakhir (1-based = rn)
        let rumus = |c: char| format!("=SUM({c}{}:{c}{akhir})", awal + 1);
        let pb = pct_i(s_hb, s_ub);
        let pv = pct(s_hv, s_uv);
        let isi_sub = |ci: usize, v: Value, formula: Option<String>, l: &mut Lembar| -> Result<(), XlsxError> {
            let mut g = F::new("DIN Light", 9.0).tebal().latar(TOT).garis().rata(rata(ci));
            if ci == 4 || ci == 6 {
                g = g.angka("#,##0.00");
            }
            if ci >= 7 {
                g = F::new("DIN Light", 9.0).tebal().warna(warna_pct(v.as_f64())).latar(TOT).garis().rata(rata(ci)).angka("#,##0.00\"%\"");
            }
            if ci >= 7 {
                return sel_pct(l, rn, ci, &v, &g);
            }
            match formula {
                Some(f) => l.t(rn, ci as u16, V::RN(&f, v.as_f64().unwrap_or(0.0)), &g),
                None => sel_data(l, rn, ci as u16, &v, &g),
            }
        };
        isi_sub(0, json!(blok_t), None, &mut l).map_err(e)?;
        isi_sub(1, json!(petak.clone().unwrap_or_default()), None, &mut l).map_err(e)?;
        isi_sub(2, json!("Jumlah"), None, &mut l).map_err(e)?;
        isi_sub(3, json!(s_ub), Some(rumus('D')), &mut l).map_err(e)?;
        isi_sub(4, json!(round_py(s_uv, 2)), Some(rumus('E')), &mut l).map_err(e)?;
        isi_sub(5, json!(s_hb), Some(rumus('F')), &mut l).map_err(e)?;
        isi_sub(6, json!(round_py(s_hv, 2)), Some(rumus('G')), &mut l).map_err(e)?;
        isi_sub(7, ov(pb), None, &mut l).map_err(e)?;
        isi_sub(8, ov(pv), None, &mut l).map_err(e)?;
        sub_baris.push(rn + 1);
        g_ub += s_ub;
        g_uv += s_uv;
        g_hb += s_hb;
        g_hv += s_hv;
        rn += 1;
    }
    l.ws.set_row_height(rn, 16).map_err(e)?;
    let jumlah = |c: char| -> Option<String> {
        if sub_baris.is_empty() { None } else { Some(format!("={}", sub_baris.iter().map(|x| format!("{c}{x}")).collect::<Vec<_>>().join("+"))) }
    };
    let gpb = pct_i(g_hb, g_ub);
    let gpv = pct(g_hv, g_uv);
    for ci in 0..9usize {
        let v: Value = match ci {
            0 => json!("TOTAL"),
            1 | 2 => json!(""),
            7 => ov(gpb),
            8 => ov(gpv),
            _ => json!(0),
        };
        let mut g = F::new("DIN Light", 9.0).tebal().latar(TOT).garis().rata(if ci == 0 { FormatAlign::Left } else { FormatAlign::Right });
        if ci == 4 || ci == 6 {
            g = g.angka("#,##0.00");
        }
        if ci >= 7 {
            g = F::new("DIN Light", 9.0).tebal().warna(warna_pct(v.as_f64())).latar(TOT).garis().rata(FormatAlign::Right).angka("#,##0.00\"%\"");
        }
        let kolom_huruf = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'][ci];
        let nilai = match ci {
            3 => g_ub as f64,
            4 => round_py(g_uv, 2),
            5 => g_hb as f64,
            _ => round_py(g_hv, 2),
        };
        if (3..=6).contains(&ci) {
            match jumlah(kolom_huruf) {
                Some(f) => l.t(rn, ci as u16, V::RN(&f, nilai), &g).map_err(e)?,
                None => l.t(rn, ci as u16, V::N(0.0), &g).map_err(e)?,
            }
        } else if ci >= 7 && !sub_baris.is_empty() {
            sel_pct(&mut l, rn, ci, &v, &g).map_err(e)?;
        } else {
            sel_data(&mut l, rn, ci as u16, &v, &g).map_err(e)?;
        }
    }
    let _ = huruf;
    selesai_sheet(&mut l).map_err(e)?;
    let _ = db::tanggal_http;
    Ok(())
}

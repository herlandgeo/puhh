//! `/api/laporan/realisasi-petak` (+ `/download`) — padanan `services/realisasi_petak_service.py`.
//! Realisasi pengukuran & LHP per petak, matriks bulanan satu tahun; Excel memakai SUMIFS/SUM.

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, hari_ini, jawab, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{galat_500, int_py};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::Datelike;
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/realisasi-petak", get(realisasi))
        .route("/api/laporan/realisasi-petak/download", get(realisasi_unduh))
}

#[derive(Clone, Default)]
struct P {
    blok: String,
    petak: String,
    bulan: [f64; 13],
    batang: [i64; 13],
    bln_lalu: f64,
    bln_ini: f64,
    sd: f64,
    total_tahun: f64,
    bl_btg: i64,
    bi_btg: i64,
    sd_btg: i64,
    total_btg: i64,
}

fn ringkas(p: &mut P, ba: usize) {
    let lalu = if ba > 1 { p.bulan[ba - 1] } else { 0.0 };
    let ini = p.bulan[ba];
    let sd: f64 = (1..=ba).map(|m| p.bulan[m]).sum();
    p.bl_btg = if ba > 1 { p.batang[ba - 1] } else { 0 };
    p.bi_btg = p.batang[ba];
    p.sd_btg = (1..=ba).map(|m| p.batang[m]).sum();
    p.bln_lalu = round_py(lalu, 2);
    p.bln_ini = round_py(ini, 2);
    p.sd = round_py(sd, 2);
    p.total_tahun = round_py((1..=12).map(|m| p.bulan[m]).sum::<f64>(), 2);
    p.total_btg = (1..=12).map(|m| p.batang[m]).sum();
}

struct Grup {
    rows: Vec<P>,
    total: P,
}

fn satu_grup(peta: BTreeMap<(String, String), P>, ba: usize) -> Grup {
    let mut out = Vec::new();
    let mut tot = P::default();
    for (_, mut p) in peta {
        ringkas(&mut p, ba);
        for m in 1..=12 {
            p.bulan[m] = round_py(p.bulan[m], 2);
            tot.bulan[m] += p.bulan[m];
            tot.batang[m] += p.batang[m];
        }
        out.push(p);
    }
    tot.petak = "TOTAL".into();
    for m in 1..=12 {
        tot.bulan[m] = round_py(tot.bulan[m], 2);
    }
    ringkas(&mut tot, ba);
    Grup { rows: out, total: tot }
}

fn p_json(p: &P) -> Value {
    let mut bulan = Map::new();
    let mut batang = Map::new();
    for m in 1..=12 {
        bulan.insert(m.to_string(), json!(p.bulan[m]));
        batang.insert(m.to_string(), json!(p.batang[m]));
    }
    json!({
        "kode_blok": p.blok, "petak": p.petak, "bulan": bulan, "batang": batang,
        "bln_lalu": p.bln_lalu, "bln_ini": p.bln_ini, "sd": p.sd, "total_tahun": p.total_tahun,
        "bln_lalu_btg": p.bl_btg, "bln_ini_btg": p.bi_btg, "sd_btg": p.sd_btg, "total_btg": p.total_btg,
    })
}

fn g_json(g: &Grup) -> Value {
    json!({ "rows": g.rows.iter().map(p_json).collect::<Vec<_>>(), "total": p_json(&g.total) })
}

struct Sumber {
    k20: Grup,
    k1019: Grup,
}

async fn ambil_sumber(s: &AppState, tabel: &str, kol: &str, tahun: i64, ba: usize) -> Result<Sumber, ApiError> {
    let mut p = Param::default();
    let t = p.ikat_str(&tahun.to_string());
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                    CASE WHEN diameter_rata_cm <= 19 THEN '1019' ELSE '20up' END AS kelas,
                    EXTRACT(MONTH FROM {kol})::int AS bln, ROUND(SUM(volume_m3)::numeric,2)::float AS vol, COUNT(*)::int AS btg
             FROM {tabel} WHERE {kol} IS NOT NULL AND EXTRACT(YEAR FROM {kol})={t}::int
             GROUP BY COALESCE(kode_blok,'-'), COALESCE(petak,'-'), CASE WHEN diameter_rata_cm <= 19 THEN '1019' ELSE '20up' END,
                      EXTRACT(MONTH FROM {kol})"
        ),
    )
    .await?;
    let mut g20: BTreeMap<(String, String), P> = BTreeMap::new();
    let mut g1019: BTreeMap<(String, String), P> = BTreeMap::new();
    for r in rows {
        let blok = r.get("kode_blok").and_then(Value::as_str).unwrap_or("").to_string();
        let petak = r.get("petak").and_then(Value::as_str).unwrap_or("").to_string();
        let peta = if r.get("kelas").and_then(Value::as_str) == Some("1019") { &mut g1019 } else { &mut g20 };
        let p = peta.entry((blok.clone(), petak.clone())).or_insert_with(|| P { blok, petak, ..Default::default() });
        let bln = r.get("bln").and_then(Value::as_i64).unwrap_or(0) as usize;
        if (1..=12).contains(&bln) {
            p.bulan[bln] = r.get("vol").and_then(Value::as_f64).unwrap_or(0.0);
            p.batang[bln] = r.get("btg").and_then(Value::as_i64).unwrap_or(0);
        }
    }
    Ok(Sumber { k20: satu_grup(g20, ba), k1019: satu_grup(g1019, ba) })
}

struct Data {
    tahun: i64,
    ba: usize,
    peng: Sumber,
    lhp: Sumber,
}

async fn hitung(s: &AppState, a: &HashMap<String, String>) -> Result<Data, ApiError> {
    let hari = hari_ini();
    let ambil = |k: &str, bawaan: i64| -> Result<i64, ApiError> {
        match a.get(k) {
            Some(v) if !v.is_empty() => int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500),
            _ => Ok(bawaan),
        }
    };
    let tahun = ambil("tahun", hari.year() as i64)?;
    let ba = ambil("bulan", hari.month() as i64)?.clamp(1, 12) as usize;
    // shortcut: paralel memakai sampai 3 koneksi pool (batas 3) selama layar ini dimuat; tiap cabang berisi
    // beberapa langkah sehingga berurutan menambah detik. Jadikan berurutan bila pengguna serentak sering antre.
    let (peng, lhp) = tokio::try_join!(
        ambil_sumber(s, "t_lhc_pengukuran", "tanggal_pengukuran", tahun, ba),
        ambil_sumber(s, "t_lhp_batang", "tanggal_lhp", tahun, ba),
    )?;
    Ok(Data { tahun, ba, peng, lhp })
}

async fn realisasi(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let d = hitung(&s, &a).await?;
    jawab(
        StatusCode::OK,
        json!({
            "tahun": d.tahun, "bulan_acuan": d.ba,
            "pengukuran": { "k20": g_json(&d.peng.k20), "k1019": g_json(&d.peng.k1019) },
            "lhp": { "k20": g_json(&d.lhp.k20), "k1019": g_json(&d.lhp.k1019) },
        }),
    )
}

// ── Excel ───────────────────────────────────────────────────

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel realisasi: {x}");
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

const BLN: [&str; 13] = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const C_BLN0: u16 = 2; // 0-based (kolom C)
const C_RING: u16 = C_BLN0 + 24;
const NC: u16 = C_RING + 6;

fn sumifs(r1: u32, kriteria: &str, jenis: &str) -> String {
    format!("=SUMIFS($C{r1}:$Z{r1},$C$3:$Z$3,{kriteria},$C$4:$Z$4,\"{jenis}\")")
}

/// Hasil tersimpan kolom ringkasan (pratinjau tidak menghitung kriteria `"<="&bulan`).
fn nilai_ring(p: &P, off: u16, j: usize) -> f64 {
    match (off, j) {
        (0, 0) => p.bl_btg as f64,
        (0, _) => p.bln_lalu,
        (2, 0) => p.bi_btg as f64,
        (2, _) => p.bln_ini,
        (_, 0) => p.sd_btg as f64,
        _ => p.sd,
    }
}

fn seksi(ws: &mut Worksheet, judul: &str, g: &Grup, top: u32, ba: usize) -> Result<u32, XlsxError> {
    let abu = 0xB0B8C4;
    let navy = 0x1E3A5F;
    let biru = 0x2D6A9F;
    let putih = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).rata(FormatAlign::Center).bungkus().garis().garis_warna(abu);
    tulis(ws, top, 0, V::T(judul), &F::lap("DIN Light", 11.0).tebal())?;
    let (h1, h2) = (top + 1, top + 2);
    ws.set_row_height(h1, 18)?;
    ws.set_row_height(h2, 18)?;
    for (col, teks) in [(0u16, "Blok"), (1, "Petak")] {
        gabung(ws, h1, col, h2, col, V::T(teks), &putih.clone().latar(navy))?;
    }
    let grup = |ws: &mut Worksheet, col: u16, judul: &str, fj: u32, fs: u32, sub_putih: bool| -> Result<(), XlsxError> {
        gabung(ws, h1, col, h1, col + 1, V::T(judul), &putih.clone().latar(fj))?;
        let warna_sub = if sub_putih { 0xFFFFFF } else { 0x1E3A5F };
        let sub = F::lap("DIN Light", 8.0).tebal().warna(warna_sub).latar(fs).rata(FormatAlign::Center).bungkus().garis().garis_warna(abu);
        tulis(ws, h2, col, V::T("Btg"), &sub)?;
        tulis(ws, h2, col + 1, V::T("m³"), &sub)
    };
    for m in 1..=12u16 {
        grup(ws, C_BLN0 + (m - 1) * 2, BLN[m as usize], navy, biru, true)?;
    }
    grup(ws, C_RING, "Bln Lalu", navy, 0xFEF9C3, false)?;
    grup(ws, C_RING + 2, "Bln Ini", navy, 0xDCFCE7, false)?;
    grup(ws, C_RING + 4, "s.d Bln Ini", navy, 0xE0F2FE, false)?;

    let (nf, vf) = ("#,##0", "#,##0.00");
    let isi = || F::lap("DIN Light", 9.0).garis().garis_warna(abu);
    let mut r = h2 + 1;
    let r_awal = r;
    let ring: [(u16, String, u32); 3] = [
        (0, if ba > 1 { (ba - 1).to_string() } else { "0".to_string() }, 0xFEF9C3),
        (2, ba.to_string(), 0xDCFCE7),
        (4, format!("\"<=\"&{ba}"), 0xE0F2FE),
    ];
    for p in &g.rows {
        tulis(ws, r, 0, V::T(&p.blok), &isi())?;
        tulis(ws, r, 1, V::T(&p.petak), &isi())?;
        for m in 1..=12usize {
            let cb = C_BLN0 + (m as u16 - 1) * 2;
            if p.batang[m] != 0 {
                tulis(ws, r, cb, V::N(p.batang[m] as f64), &isi().angka(nf))?;
            } else {
                tulis(ws, r, cb, V::K, &isi().angka(nf))?;
            }
            let vol = round_py(p.bulan[m], 2);
            if vol != 0.0 {
                tulis(ws, r, cb + 1, V::N(vol), &isi().angka(vf))?;
            } else {
                tulis(ws, r, cb + 1, V::K, &isi().angka(vf))?;
            }
        }
        for (off, kriteria, fill) in &ring {
            for (j, (jenis, fmt)) in [("Btg", nf), ("m3", vf)].iter().enumerate() {
                tulis(ws, r, C_RING + off + j as u16, V::RN(&sumifs(r + 1, kriteria, jenis), nilai_ring(p, *off, j)), &isi().angka(fmt).latar(*fill))?;
            }
        }
        r += 1;
    }
    let r_akhir = r; // 1-based baris data terakhir = r (0-based r-1 + 1)
    let tot = || F::lap("DIN Light", 9.0).tebal().latar(0xE0F2F1).garis().garis_warna(abu);
    tulis(ws, r, 0, V::T("TOTAL"), &tot())?;
    tulis(ws, r, 1, V::K, &tot())?;
    for m in 1..=12u16 {
        for (off, fmt) in [(0u16, nf), (1, vf)] {
            let col = C_BLN0 + (m - 1) * 2 + off;
            let cl = huruf(col);
            if g.rows.is_empty() {
                tulis(ws, r, col, V::N(0.0), &tot().angka(fmt))?;
            } else {
                let n = if off == 0 { g.total.batang[m as usize] as f64 } else { g.total.bulan[m as usize] };
                tulis(ws, r, col, V::RN(&format!("=SUM({cl}{}:{cl}{})", r_awal + 1, r_akhir), n), &tot().angka(fmt))?;
            }
        }
    }
    for (off, kriteria, _) in &ring {
        for (j, (jenis, fmt)) in [("Btg", nf), ("m3", vf)].iter().enumerate() {
            tulis(ws, r, C_RING + off + j as u16, V::RN(&sumifs(r + 1, kriteria, jenis), nilai_ring(&g.total, *off, j)), &tot().angka(fmt))?;
        }
    }
    Ok(r + 2)
}

async fn realisasi_unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let d = hitung(&s, &a).await?;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Realisasi per Petak").map_err(e)?;
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("REALISASI PENGUKURAN & LHP PER PETAK"), &F::lap("DIN Light", 12.0).tebal()).map_err(e)?;
    tulis(ws, 1, 0, V::T(&format!("Tahun {} · Bulan acuan: {}", d.tahun, BLN[d.ba])), &F::lap("DIN Light", 10.0)).map_err(e)?;
    let kecil = F::lap("DIN Light", 9.0);
    for m in 1..=12u16 {
        let c = C_BLN0 + (m - 1) * 2;
        tulis(ws, 2, c, V::N(m as f64), &kecil).map_err(e)?;
        tulis(ws, 2, c + 1, V::N(m as f64), &kecil).map_err(e)?;
        tulis(ws, 3, c, V::T("Btg"), &kecil).map_err(e)?;
        tulis(ws, 3, c + 1, V::T("m3"), &kecil).map_err(e)?;
    }
    tulis(ws, 3, 0, V::T("_kriteria SUMIFS"), &kecil).map_err(e)?;
    ws.set_row_hidden(2).map_err(e)?;
    ws.set_row_hidden(3).map_err(e)?;

    let t = d.tahun;
    let mut nxt = seksi(ws, &format!("A1. REALISASI PENGUKURAN — Ø ≥ 20 cm — {t}"), &d.peng.k20, 5, d.ba).map_err(e)?;
    nxt = seksi(ws, &format!("A2. REALISASI PENGUKURAN — Ø 10-19 cm — {t}"), &d.peng.k1019, nxt, d.ba).map_err(e)?;
    nxt = seksi(ws, &format!("B1. REALISASI LHP — Ø ≥ 20 cm — {t}"), &d.lhp.k20, nxt, d.ba).map_err(e)?;
    let akhir = seksi(ws, &format!("B2. REALISASI LHP — Ø 10-19 cm — {t}"), &d.lhp.k1019, nxt, d.ba).map_err(e)?;

    ws.set_column_width(0, 22.0).map_err(e)?;
    ws.set_column_width(1, 10.0).map_err(e)?;
    for i in C_BLN0..NC {
        ws.set_column_width(i, if (i - C_BLN0) % 2 == 0 { 7.0 } else { 10.0 }).map_err(e)?;
    }
    ws.set_freeze_panes(0, 2).map_err(e)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, akhir - 2, NC - 1).map_err(e)?;

    let nama = format!("PUHH_Realisasi_Petak_{}.xlsx", d.tahun);
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

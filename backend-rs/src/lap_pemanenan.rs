//! `/api/laporan/pemanenan` (+ `/download`) — padanan `services/pemanenan_service.py` dan
//! `services/pemanenan_excel_service.py`. Didriver `t_lhc_pengukuran` (LHC ↔ LHP via ID barcode).

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, hari_ini, jawab, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::galat_500;
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/pemanenan", get(pemanenan))
        .route("/api/laporan/pemanenan/download", get(pemanenan_unduh))
}

pub const BULAN_ID: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/// `_parse_tahun_bulan`: (tahun, bulan) atau (pesan galat 400).
fn parse_tahun_bulan(a: &HashMap<String, String>) -> Result<(Option<i64>, Option<i64>), String> {
    let ambil = |k: &str| a.get(k).filter(|v| !v.is_empty());
    let tahun = match ambil("tahun") {
        Some(t) => Some(crate::py::int_py(Some(&Value::String(t.clone()))).ok_or("Tahun harus angka")?),
        None => None,
    };
    let bulan = match ambil("bulan") {
        Some(b) => {
            let n = crate::py::int_py(Some(&Value::String(b.clone()))).ok_or("Bulan harus angka")?;
            if !(1..=12).contains(&n) {
                return Err("Bulan harus 1-12".into());
            }
            Some(n)
        }
        None => None,
    };
    Ok((tahun, bulan))
}

fn teks(r: &Baris, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).map(String::from)
}

fn angka(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

struct Agg {
    batang: i64,
    vol: f64,
    tgl_min: Option<String>,
    tgl_max: Option<String>,
    pertama: Baris,
}

pub struct Hasilp {
    pub rows: Vec<Value>,
    pub grand_btg: i64,
    pub grand_vol: f64,
}

pub async fn hitung(s: &AppState, tahun: Option<i64>, bulan: Option<i64>) -> Result<Hasilp, ApiError> {
    let mut w = vec!["p.id_barcode IS NOT NULL".to_string()];
    if let Some(t) = tahun.filter(|t| *t != 0) {
        w.push(format!("EXTRACT(YEAR  FROM p.tanggal_pengukuran) = {t}"));
    }
    if let Some(b) = bulan.filter(|b| *b != 0) {
        w.push(format!("EXTRACT(MONTH FROM p.tanggal_pengukuran) = {b}"));
    }
    let peng = db::semua(
        &s.pool,
        sqlx::query(&format!(
            "SELECT regexp_replace(p.id_barcode, '\\.\\d+$', '') AS base_barcode, p.id_barcode, p.kode_blok, p.petak, p.no_pohon,
                    p.jenis, p.kelompok_jenis, p.diameter_rata_cm, p.panjang_m, p.volume_m3,
                    p.tanggal_pengukuran::text AS tgl
             FROM t_lhc_pengukuran p WHERE {} ORDER BY p.kode_blok, p.petak, p.jenis, p.no_pohon",
            w.join(" AND ")
        )),
    )
    .await?;
    if peng.is_empty() {
        return Ok(Hasilp { rows: Vec::new(), grand_btg: 0, grand_vol: 0.0 });
    }

    let mut urut: Vec<String> = Vec::new();
    let mut agg: HashMap<String, Agg> = HashMap::new();
    for r in peng {
        let bc = r.get("base_barcode").and_then(Value::as_str).unwrap_or("").to_string();
        let tgl = r.get("tgl").and_then(Value::as_str).map(String::from);
        let vol_r = angka(&r, "volume_m3");
        if !agg.contains_key(&bc) {
            urut.push(bc.clone());
            agg.insert(bc.clone(), Agg { batang: 0, vol: 0.0, tgl_min: tgl.clone(), tgl_max: tgl.clone(), pertama: r.clone() });
        }
        let a = agg.get_mut(&bc).unwrap();
        a.batang += 1;
        a.vol = round_py(a.vol + vol_r, 2);
        if let Some(t) = &tgl {
            if a.tgl_min.as_ref().map_or(true, |m| t < m) {
                a.tgl_min = Some(t.clone());
            }
            if a.tgl_max.as_ref().map_or(true, |m| t > m) {
                a.tgl_max = Some(t.clone());
            }
        }
    }

    let kunci_bc: Vec<String> = urut.clone();
    let lhc_rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT id_barcode, kode_blok, id_petak, no_pohon, jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3
             FROM t_lhc WHERE id_barcode = ANY($1)",
        )
        .bind(&kunci_bc),
    )
    .await?;
    let lhc: HashMap<String, Baris> =
        lhc_rows.into_iter().filter_map(|r| Some((r.get("id_barcode")?.as_str()?.to_string(), r))).collect();

    let bloks: Vec<String> = {
        let mut set: HashSet<String> = HashSet::new();
        for a in agg.values() {
            if let Some(k) = teks(&a.pertama, "kode_blok") {
                set.insert(k);
            }
        }
        set.into_iter().collect()
    };
    let mut nama_map: HashMap<String, String> = HashMap::new();
    if !bloks.is_empty() {
        for r in db::semua(&s.pool, sqlx::query("SELECT kode_blok, nama_blok FROM m_blok_rkt WHERE kode_blok = ANY($1)").bind(&bloks)).await? {
            if let (Some(k), Some(n)) = (teks(&r, "kode_blok"), teks(&r, "nama_blok")) {
                nama_map.insert(k, n);
            }
        }
    }

    let mut daftar: Vec<&String> = urut.iter().collect();
    let kunci = |bc: &String| -> (String, String, String, String) {
        let p = &agg[bc].pertama;
        (
            teks(p, "kode_blok").unwrap_or_default(),
            teks(p, "petak").unwrap_or_default(),
            teks(p, "jenis").unwrap_or_default(),
            teks(p, "no_pohon").unwrap_or_default(),
        )
    };
    daftar.sort_by_key(|bc| kunci(bc));

    let (mut grand_btg, mut grand_vol) = (0i64, 0.0f64);
    let mut rows = Vec::new();
    let kosong = Baris::new();
    for bc in daftar {
        let a = &agg[bc];
        let pr = &a.pertama;
        let l = lhc.get(bc).unwrap_or(&kosong);
        let kel = teks(l, "kelompok_jenis").or_else(|| teks(pr, "kelompok_jenis")).unwrap_or_default();
        let kel = if kel == "Meranti" || kel == "RC" { kel } else { "KI".to_string() };
        let lhc_vol = angka(l, "volume_m3");
        let lhp_vol = round_py(a.vol, 2);
        let nz = |v: f64, alt: f64| if v != 0.0 { v } else { alt };
        let diam = nz(angka(l, "diameter_cm"), angka(pr, "diameter_rata_cm"));
        let tinggi = nz(angka(l, "tinggi_m"), angka(pr, "panjang_m"));
        let kode_blok = teks(pr, "kode_blok").or_else(|| teks(l, "kode_blok"));
        let nama_blok = teks(pr, "kode_blok").and_then(|k| nama_map.get(&k).cloned()).or_else(|| teks(pr, "kode_blok"));
        let atau_pr = |lk: &str, pk: &str| teks(l, lk).or_else(|| pr.get(pk).and_then(Value::as_str).map(String::from));
        rows.push(json!({
            "id_barcode": bc, "kode_blok": kode_blok, "nama_blok": nama_blok,
            "id_petak": atau_pr("id_petak", "petak"), "no_pohon": atau_pr("no_pohon", "no_pohon"), "jenis": atau_pr("jenis", "jenis"),
            "kelompok_jenis": kel, "diameter_cm": diam, "tinggi_m": tinggi, "lhc_vol": round_py(lhc_vol, 2),
            "lhp_batang": a.batang, "lhp_vol": lhp_vol, "tgl_lhp_min": a.tgl_min, "tgl_lhp_max": a.tgl_max,
            "persen_vol": if lhc_vol != 0.0 { json!(round_py(lhp_vol / lhc_vol * 100.0, 2)) } else { Value::Null },
        }));
        grand_btg += a.batang;
        grand_vol = round_py(grand_vol + lhp_vol, 2);
    }
    Ok(Hasilp { rows, grand_btg, grand_vol })
}

async fn pemanenan(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tahun, bulan) = match parse_tahun_bulan(&a) {
        Ok(x) => x,
        Err(m) => return crate::industri::galat(StatusCode::BAD_REQUEST, &m),
    };
    let h = hitung(&s, tahun, bulan).await?;
    jawab(
        StatusCode::OK,
        json!({
            "tahun": tahun, "bulan": bulan, "rows": h.rows, "unmatched": [],
            "grand": { "lhp_batang": h.grand_btg, "lhp_vol": h.grand_vol, "matched_pohon": h.rows.len(), "unmatched_count": 0 },
        }),
    )
}

// ── Excel ───────────────────────────────────────────────────

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel pemanenan: {x}");
    galat_500()
}

fn fmt_tgl(t: Option<&str>) -> String {
    match t {
        None => String::new(),
        Some(x) => chrono::NaiveDate::parse_from_str(x, "%Y-%m-%d").map(|d| d.format("%d-%m-%Y").to_string()).unwrap_or_else(|_| x.to_string()),
    }
}

async fn pemanenan_unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let (tahun, bulan) = match parse_tahun_bulan(&a) {
        Ok(x) => x,
        Err(m) => return Ok(ApiError::new(StatusCode::BAD_REQUEST, &m).into_response()),
    };
    let h = hitung(&s, tahun, bulan).await?;

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Pemanenan").map_err(e)?;
    margin_bawaan(ws);
    let ncol = 15u16;
    let mut label = match tahun.filter(|t| *t != 0) {
        Some(t) => format!("Tahun {t}"),
        None => "Semua Tahun".to_string(),
    };
    if let Some(b) = bulan.filter(|b| *b != 0) {
        label.push_str(&format!(" - Bulan {}", BULAN_ID[b as usize]));
    }
    let dasar = F::lap("Calibri", 11.0);
    gabung(ws, 0, 0, 0, ncol - 1, V::T("LAPORAN PEMANENAN - Per Pohon (LHC ↔ LHP via ID Barcode)"), &F::lap("DIN Light", 12.0).tebal()).map_err(e)?;
    gabung(ws, 1, 0, 1, ncol - 1, V::T("PT. ITCI KARTIKA UTAMA"), &dasar).map_err(e)?;
    gabung(ws, 2, 0, 2, ncol - 1, V::T(&format!("Periode: {label}")), &dasar).map_err(e)?;
    gabung(ws, 3, 0, 3, ncol - 1, V::T(&format!("Dicetak: {}", hari_ini().format("%d-%m-%Y"))), &F::lap("DIN Light", 8.0).miring().warna(0x666666)).map_err(e)?;

    let judul = [
        ("No", 5.0), ("ID Barcode", 16.0), ("Kode Blok", 14.0), ("Nama Blok", 22.0), ("Petak", 10.0), ("No Pohon", 9.0), ("Jenis", 20.0),
        ("Kelompok", 10.0), ("Ø (cm)", 9.0), ("Tinggi (m)", 9.0), ("LHC Vol (m³)", 12.0), ("LHP Batang", 10.0), ("LHP Vol (m³)", 12.0),
        ("Tanggal LHP", 22.0), ("% Vol", 9.0),
    ];
    let hdr = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).bungkus().garis();
    for (i, (l, w)) in judul.iter().enumerate() {
        tulis(ws, 4, i as u16, V::T(l), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_row_height(4, 30).map_err(e)?;

    let (n_int, n_vol, n_dim, n_pct) = ("#,##0;-#,##0;\"-\"", "#,##0.00;-#,##0.00;\"-\"", "#,##0.0;-#,##0.0;\"-\"", "0.00\"%\";-0.00\"%\";\"-\"");
    let isi = || F::lap("DIN Light", 9.0).garis();
    let mut r = 5u32;
    for (idx, row) in h.rows.iter().enumerate() {
        let t = |k: &str| row.get(k).and_then(Value::as_str).map(String::from);
        let tgl = {
            let (a, b) = (fmt_tgl(t("tgl_lhp_min").as_deref()), fmt_tgl(t("tgl_lhp_max").as_deref()));
            if a.is_empty() && b.is_empty() { String::new() } else if a == b { a } else { format!("{a} s.d {b}") }
        };
        let teks_sel = |ws: &mut rust_xlsxwriter::Worksheet, c: u16, v: Option<String>, g: &F| -> Result<(), XlsxError> {
            match v {
                Some(x) => tulis(ws, r, c, V::T(&x), g),
                None => tulis(ws, r, c, V::K, g),
            }
        };
        let num_sel = |ws: &mut rust_xlsxwriter::Worksheet, c: u16, k: &str, g: &F| -> Result<(), XlsxError> {
            match row.get(k).and_then(Value::as_f64) {
                Some(x) => tulis(ws, r, c, V::N(x), g),
                None => tulis(ws, r, c, V::K, g),
            }
        };
        let tengah = isi().rata(FormatAlign::Center).bungkus();
        let kiri = isi().rata(FormatAlign::Left);
        let kanan = isi().rata(FormatAlign::Right);
        tulis(ws, r, 0, V::N((idx + 1) as f64), &tengah).map_err(e)?;
        teks_sel(ws, 1, t("id_barcode"), &tengah).map_err(e)?;
        teks_sel(ws, 2, t("kode_blok"), &tengah).map_err(e)?;
        teks_sel(ws, 3, t("nama_blok"), &kiri).map_err(e)?;
        teks_sel(ws, 4, t("id_petak"), &tengah).map_err(e)?;
        teks_sel(ws, 5, t("no_pohon"), &tengah).map_err(e)?;
        teks_sel(ws, 6, t("jenis"), &kiri).map_err(e)?;
        teks_sel(ws, 7, t("kelompok_jenis"), &tengah).map_err(e)?;
        num_sel(ws, 8, "diameter_cm", &kanan.clone().angka(n_dim)).map_err(e)?;
        num_sel(ws, 9, "tinggi_m", &kanan.clone().angka(n_dim)).map_err(e)?;
        num_sel(ws, 10, "lhc_vol", &kanan.clone().angka(n_vol)).map_err(e)?;
        num_sel(ws, 11, "lhp_batang", &kanan.clone().angka(n_int)).map_err(e)?;
        num_sel(ws, 12, "lhp_vol", &kanan.clone().angka(n_vol)).map_err(e)?;
        tulis(ws, r, 13, V::T(&tgl), &tengah).map_err(e)?;
        num_sel(ws, 14, "persen_vol", &kanan.clone().angka(n_pct)).map_err(e)?;
        r += 1;
    }

    // GRAND TOTAL LHP: batang & volume sebagai rumus SUM
    let n = h.rows.len() as u32;
    r += 1;
    let gt = || F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x2D6A9F).garis();
    gabung(ws, r, 0, r, 10, V::T("GRAND TOTAL LHP"), &gt().rata(FormatAlign::Center).bungkus()).map_err(e)?;
    for (c, fmt) in [(11u16, n_int), (12, n_vol)] {
        let g = gt().rata(FormatAlign::Right).angka(fmt);
        if n == 0 {
            let v = if c == 11 { h.grand_btg as f64 } else { h.grand_vol };
            tulis(ws, r, c, V::N(v), &g).map_err(e)?;
        } else {
            let l = if c == 11 { "L" } else { "M" };
            tulis(ws, r, c, V::R(&format!("=SUM({l}6:{l}{})", 5 + n)), &g).map_err(e)?;
        }
    }
    for c in [13u16, 14] {
        tulis(ws, r, c, V::T(""), &gt().rata(FormatAlign::Center).bungkus()).map_err(e)?;
    }
    ws.set_freeze_panes(5, 0).map_err(e)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, r, ncol - 1).map_err(e)?;
    ws.set_repeat_rows(0, 4).map_err(e)?;

    let mut suf = tahun.filter(|t| *t != 0).map(|t| format!("_{t}")).unwrap_or_default();
    if let Some(b) = bulan.filter(|b| *b != 0) {
        suf.push_str(&format!("_{}", BULAN_ID[b as usize]));
    }
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&format!("PUHH_Laporan_Pemanenan{suf}.xlsx")))],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

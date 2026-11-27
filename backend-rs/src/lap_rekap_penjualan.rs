//! `/api/laporan/rekap-penjualan/download` — padanan `services/rekap_penjualan_service.py`
//! (`buat_rekap_penjualan_xlsx`): rekap penjualan kayu bulat per SKSHHK × kelompok jenis × kelas diameter.
//! Total berupa rumus Excel.

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, Baris, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, galat_500, repr_float};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use rust_xlsxwriter::{FormatAlign, Image, Workbook, Worksheet, XlsxError};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/rekap-penjualan/download", get(unduh))
}

const DIAM: [&str; 6] = ["KBK", "KBS", "KB_30", "KB_40", "KB_50", "KB_60"];
const KELOMPOK: [&str; 3] = ["Meranti", "RC", "KI"];
const NCOL: u16 = 19;
const BULAN: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const BULAN_PENDEK: [&str; 13] = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel rekap penjualan: {x}");
    galat_500()
}

fn norm_kelompok(k: Option<&str>) -> &'static str {
    let k = k.unwrap_or("").trim().to_lowercase();
    if k.contains("meranti") {
        "Meranti"
    } else if k.contains("indah") || k == "ki" {
        "KI"
    } else {
        "RC"
    }
}

type Kunci = (String, String, Option<String>, String, &'static str);

struct Hasil {
    keys: Vec<Kunci>,
    data: std::collections::HashMap<Kunci, [Option<(i64, f64)>; 6]>,
    po: std::collections::HashMap<Kunci, String>,
}

async fn kueri(s: &AppState, dari: &str, ke: &str, pembeli: Option<&str>) -> Result<Hasil, ApiError> {
    let mut p = Param::default();
    let mut w = vec![format!("p.tanggal_skshhk >= {}::date", p.ikat_str(dari)), format!("p.tanggal_skshhk <= {}::date", p.ikat_str(ke))];
    if let Some(b) = pembeli {
        w.push(format!("p.pembeli = {}", p.ikat_str(b)));
    }
    let diam = "CASE WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 19 THEN 'KBK'
                     WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 29 THEN 'KBS'
                     WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 39 THEN 'KB_30'
                     WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 49 THEN 'KB_40'
                     WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 59 THEN 'KB_50' ELSE 'KB_60' END";
    let rows = baris(
        s,
        &p,
        &format!(
            "SELECT p.tanggal_skshhk::text AS tanggal_skshhk, p.no_skshhk, p.no_dkb, p.pembeli, MAX(p.po_perjanjian) AS po_perjanjian,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis, ({diam}) AS kelas_diam,
                    COUNT(*)::bigint AS batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float8 AS volume
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking bk ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
             WHERE {}
             GROUP BY p.tanggal_skshhk, p.no_skshhk, p.no_dkb, p.pembeli, COALESCE(lb.kelompok_jenis, l.kelompok_jenis), kelas_diam
             ORDER BY p.tanggal_skshhk, p.no_skshhk, COALESCE(lb.kelompok_jenis, l.kelompok_jenis), kelas_diam",
            w.join(" AND ")
        ),
    )
    .await?;
    let mut keys: Vec<Kunci> = Vec::new();
    let mut data = std::collections::HashMap::new();
    let mut po = std::collections::HashMap::new();
    for r in rows {
        let t = |k: &str| r.get(k).and_then(Value::as_str).map(String::from);
        let kunci: Kunci = (
            t("tanggal_skshhk").unwrap_or_default(),
            t("no_skshhk").unwrap_or_default(),
            t("no_dkb"),
            t("pembeli").unwrap_or_default(),
            norm_kelompok(r.get("kelompok_jenis").and_then(Value::as_str)),
        );
        if !data.contains_key(&kunci) {
            keys.push(kunci.clone());
            po.insert(kunci.clone(), t("po_perjanjian").unwrap_or_default());
            data.insert(kunci.clone(), [None; 6]);
        }
        if let Some(i) = DIAM.iter().position(|d| Some(*d) == r.get("kelas_diam").and_then(Value::as_str)) {
            data.get_mut(&kunci).unwrap()[i] =
                Some((r.get("batang").and_then(Value::as_i64).unwrap_or(0), r.get("volume").and_then(Value::as_f64).unwrap_or(0.0)));
        }
    }
    Ok(Hasil { keys, data, po })
}

fn fmt_tgl(s: &str) -> String {
    match NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        Ok(d) => format!("{} {} {}", d.day(), BULAN[d.month() as usize], d.year()),
        Err(_) => s.to_string(),
    }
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

enum Sel {
    T(String),
    N(f64),
    R(String),
    K,
}

fn fz_i(n: i64) -> Sel {
    if n == 0 { Sel::T("-".into()) } else { Sel::N(n as f64) }
}

fn fz_f(v: f64) -> Sel {
    if v == 0.0 { Sel::T("-".into()) } else { Sel::N(v) }
}

#[derive(Clone, Copy)]
enum Tepi {
    Atas,
    Tengah,
    Bawah,
    Penuh,
}

fn tepi(g: F, t: Tepi) -> F {
    match t {
        Tepi::Atas => g.sisi(true, true, true, false),
        Tepi::Tengah => g.sisi(true, true, false, false),
        Tepi::Bawah => g.sisi(true, true, false, true),
        Tepi::Penuh => g.garis(),
    }
}

fn tulis_baris(ws: &mut Worksheet, r: u32, vals: &[Sel], font: F, fill: Option<u32>, brd: Tepi) -> Result<(), XlsxError> {
    for (i, v) in vals.iter().enumerate() {
        let ci = i + 1;
        let mut g = font.clone();
        if let Some(w) = fill {
            g = g.latar(w);
        }
        g = tepi(g, brd);
        g = if (6..=19).contains(&ci) {
            g.rata(FormatAlign::Right)
        } else if ci == 4 {
            g.rata(FormatAlign::Left)
        } else {
            g.rata(FormatAlign::Center).bungkus()
        };
        let vol = matches!(ci, 7 | 9 | 11 | 13 | 15 | 17 | 19);
        match v {
            Sel::T(t) => tulis(ws, r, i as u16, V::T(t), &g)?,
            Sel::N(n) => tulis(ws, r, i as u16, V::N(*n), &if vol { g.angka("#,##0.00") } else { g })?,
            Sel::R(f) => tulis(ws, r, i as u16, V::R(f), &g.angka(if vol { "#,##0.00;-#,##0.00;\"-\"" } else { "#,##0;-#,##0;\"-\"" }))?,
            Sel::K => tulis(ws, r, i as u16, V::K, &g)?,
        }
    }
    Ok(())
}

async fn petugas(s: &AppState, id: Option<&str>, jenis: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    match id {
        Some(i) => {
            let n: i32 = i.trim().parse().map_err(|_| galat_500())?;
            let x = p.ikat_str(&n.to_string());
            baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={x}::int")).await
        }
        None => {
            let j = p.ikat_str(jenis);
            baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE jenis={j} AND status='Aktif' ORDER BY id LIMIT 1")).await
        }
    }
}

fn tgl_valid(t: &str) -> bool {
    NaiveDate::parse_from_str(t, "%Y-%m-%d").is_ok() || NaiveDate::parse_from_str(t, "%Y%m%d").is_ok()
}

pub(crate) async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let (dari, ke) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"));
    let pembeli = Some(arg(&a, "pembeli")).filter(|x| !x.is_empty());
    let ttd_g = Some(arg(&a, "ttd_ganisph_id")).filter(|x| !x.is_empty());
    let ttd_k = Some(arg(&a, "ttd_kasie_id")).filter(|x| !x.is_empty());
    let salah = |m: &str| Ok((StatusCode::BAD_REQUEST, axum::Json(json!({ "error": m }))).into_response());
    if dari.is_empty() || ke.is_empty() {
        return salah("tgl_dari dan tgl_ke wajib diisi");
    }
    if !tgl_valid(dari) || !tgl_valid(ke) {
        return salah("Format tanggal harus YYYY-MM-DD");
    }
    let h = kueri(&s, dari, ke, pembeli).await?;
    let ganis = petugas(&s, ttd_g, "ganisph").await?;
    let kasie = petugas(&s, ttd_k, "pimpinan").await?;
    let tt = |m: &Option<Baris>, k: &str| m.as_ref().and_then(|x| x.get(k).and_then(Value::as_str)).map(String::from);
    let g_nama = tt(&ganis, "nama").map(|x| x.to_uppercase()).unwrap_or_default();
    let g_jab = tt(&ganis, "jabatan").filter(|x| !x.is_empty()).unwrap_or_else(|| "GANISPH PKB".into());
    let g_reg = tt(&ganis, "no_reg").unwrap_or_default();
    let k_nama = tt(&kasie, "nama").map(|x| x.to_uppercase()).unwrap_or_default();
    let k_jab = tt(&kasie, "jabatan").filter(|x| !x.is_empty()).unwrap_or_else(|| "Kasie. PUHH & PHH".into());

    let periode = if dari != ke { format!("{} s/d {}", fmt_tgl(dari), fmt_tgl(ke)) } else { fmt_tgl(dari) };
    let pembeli_label = pembeli.unwrap_or("Semua Pembeli").to_string();
    let mut all_po: Vec<String> = h.po.values().filter(|x| !x.is_empty()).cloned().collect();
    all_po.sort();
    all_po.dedup();
    let po_label = all_po.join(" / ");
    let total_b: i64 = h.keys.iter().map(|k| h.data[k].iter().flatten().map(|x| x.0).sum::<i64>()).sum();
    let total_v: f64 = h.keys.iter().map(|k| h.data[k].iter().flatten().map(|x| x.1).sum::<f64>()).sum();
    let total_v_txt = if h.keys.is_empty() { "0".to_string() } else { repr_float(crate::py::bulat2(total_v)) };

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rekap Penjualan").map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    let lebar = [4.0, 10.0, 16.0, 28.0, 9.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 5.0, 8.0, 6.0, 9.0];
    for (i, w) in lebar.iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    let nav = |ws: &mut Worksheet, r: u32, txt: &str, g: F, tinggi: f64| -> Result<(), ApiError> {
        gabung(ws, r, 0, r, NCOL - 1, V::T(txt), &g).map_err(e)?;
        ws.set_row_height(r, tinggi).map(|_| ()).map_err(e)
    };
    // baris paling atas: kanan M:S = No. Register Dokumen ISO (Master → Dokumen ISO)
    let no_reg_iso = crate::dokumen_iso::no_register(&s.pool, "laporan_rekap_penjualan").await;
    if no_reg_iso.is_empty() {
        nav(ws, 0, "PT. ITCI KARTIKA UTAMA", F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Center), 22.0)?;
    } else {
        crate::industri_xlsx::kop_judul_register(
            ws, 0, &lebar, 12, NCOL - 1, "PT. ITCI KARTIKA UTAMA",
            &F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Center),
            &no_reg_iso, &F::lap("DIN Light", 9.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Right), None,
        )
        .map_err(e)?;
        ws.set_row_height(0, 22.0).map_err(e)?;
    }
    nav(ws, 1, "REKAPITULASI PENJUALAN KAYU BULAT", F::lap("DIN Light", 11.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Center), 18.0)?;
    let mut fp = vec![format!("Tujuan : {pembeli_label}")];
    if !po_label.is_empty() {
        fp.push(format!("Perjanjian : {po_label}"));
    }
    fp.push(format!("Periode : {periode}"));
    nav(ws, 2, &fp.join("  |  "), F::lap("DIN Light", 9.0).warna(0x444444).rata(FormatAlign::Left), 14.0)?;
    nav(
        ws, 3,
        &format!("Total  :  {total_b} batang  |  Volume : {total_v_txt} m³  |  Dicetak : {}", hari_ini().format("%d-%m-%Y")),
        F::lap("DIN Light", 9.0).warna(0x444444).rata(FormatAlign::Left), 13.0,
    )?;

    let (h_fill, s_fill, tot_fill) = (0x1E3A5F, 0x2D6A9F, 0xE0F2F1);
    let h_font = || F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).rata(FormatAlign::Center).bungkus().garis();
    for r in [4u32, 5] {
        for c in 0..NCOL {
            tulis(ws, r, c, V::K, &F::lap("Calibri", 11.0).latar(h_fill).garis()).map_err(e)?;
        }
    }
    for (i, lbl) in ["No.", "Tanggal", "No. SKSHHK", "No. DKB", "Kel.\nJenis"].iter().enumerate() {
        gabung(ws, 4, i as u16, 5, i as u16, V::T(lbl), &h_font().latar(h_fill)).map_err(e)?;
    }
    for (c1, lbl) in [(5u16, "≤19"), (7, "20-29"), (9, "30-39"), (11, "40-49"), (13, "50-59"), (15, "≥60"), (17, "TOTAL")] {
        let fill = if lbl == "TOTAL" { h_fill } else { s_fill };
        gabung(ws, 4, c1, 4, c1 + 1, V::T(lbl), &h_font().latar(fill)).map_err(e)?;
        for (c, sub) in [(c1, "Btg"), (c1 + 1, "m³")] {
            tulis(ws, 5, c, V::T(sub), &h_font().latar(fill)).map_err(e)?;
        }
    }
    ws.set_row_height(4, 22).map_err(e)?;
    ws.set_row_height(5, 16).map_err(e)?;

    // kelompokkan per No. SKSHHK
    let mut grup: Vec<(String, Vec<Kunci>)> = Vec::new();
    for k in &h.keys {
        match grup.iter_mut().find(|(n, _)| *n == k.1) {
            Some(g) => g.1.push(k.clone()),
            None => grup.push((k.1.clone(), vec![k.clone()])),
        }
    }
    let n_font = || F::lap("DIN Light", 9.0);
    let mut ringkas_kel: Vec<(&str, i64)> = KELOMPOK.iter().map(|k| (*k, 0i64)).collect();
    let mut data_row = 6u32;
    let mut seq = 0i64;
    for (_, keys) in &grup {
        let awal = data_row;
        for (idx, k) in keys.iter().enumerate() {
            let dm = &h.data[k];
            seq += 1;
            let tgl_disp = NaiveDate::parse_from_str(&k.0, "%Y-%m-%d")
                .map(|d| format!("{:02}-{}-{:02}", d.day(), BULAN_PENDEK[d.month() as usize], d.year() % 100))
                .unwrap_or_else(|_| k.0.clone());
            let mut vals: Vec<Sel> = vec![
                Sel::N(seq as f64),
                Sel::T(if idx == 0 { tgl_disp } else { String::new() }),
                Sel::T(if idx == 0 { k.1.clone() } else { String::new() }),
                Sel::T(k.2.clone().unwrap_or_default()),
                Sel::T(k.4.to_string()),
            ];
            let (mut tb, mut tv) = (0i64, 0.0f64);
            for d in dm.iter() {
                let (b, v) = d.unwrap_or((0, 0.0));
                vals.push(fz_i(b));
                vals.push(fz_f(crate::py::bulat2(v)));
                tb += b;
                tv = crate::py::bulat2(tv + v);
            }
            vals.push(fz_i(tb));
            vals.push(fz_f(crate::py::bulat2(tv)));
            if let Some(x) = ringkas_kel.iter_mut().find(|x| x.0 == k.4) {
                x.1 += tb;
            }
            tulis_baris(ws, data_row, &vals, n_font(), None, if idx == 0 { Tepi::Atas } else { Tepi::Tengah }).map_err(e)?;
            if idx == 0 {
                tulis(ws, data_row, 2, V::T(&k.1), &tepi(F::lap("DIN Light", 9.0).tebal().warna(0x0A4D8C), Tepi::Atas).rata(FormatAlign::Center).bungkus())
                    .map_err(e)?;
            }
            ws.set_row_height(data_row, 14).map_err(e)?;
            data_row += 1;
        }
        // total per No. SKSHHK
        let mut tot: Vec<Sel> = vec![Sel::K, Sel::T("TOTAL".into()), Sel::K, Sel::K, Sel::K];
        for ci in 5..NCOL {
            tot.push(Sel::R(format!("=SUM({}{}:{}{})", huruf(ci), awal + 1, huruf(ci), data_row)));
        }
        tulis_baris(ws, data_row, &tot, F::lap("DIN Light", 9.0).tebal().warna(0x0A3D62), None, Tepi::Bawah).map_err(e)?;
        gabung(ws, data_row, 1, data_row, 4, V::T("TOTAL"), &tepi(F::lap("DIN Light", 9.0).tebal().warna(0x0A3D62), Tepi::Bawah).rata(FormatAlign::Left)).map_err(e)?;
        ws.set_row_height(data_row, 14).map_err(e)?;
        data_row += 1;
    }

    // subtotal per kelompok (SUMIF atas kolom E)
    let akhir_data = data_row; // baris data terakhir (1-based)
    let sub_awal = data_row;
    for (kel, b) in &ringkas_kel {
        if *b == 0 {
            continue;
        }
        let mut sub: Vec<Sel> = vec![Sel::K, Sel::T(format!("SUB TOTAL  {kel}")), Sel::K, Sel::K, Sel::K];
        for ci in 5..NCOL {
            sub.push(Sel::R(format!("=SUMIF($E$7:$E${akhir_data},\"{kel}\",{0}$7:{0}${akhir_data})", huruf(ci))));
        }
        tulis_baris(ws, data_row, &sub, F::lap("DIN Light", 9.0).tebal().warna(0x1A3A5C), None, Tepi::Penuh).map_err(e)?;
        gabung(ws, data_row, 1, data_row, 4, V::T(&format!("SUB TOTAL  {kel}")), &tepi(F::lap("DIN Light", 9.0).tebal().warna(0x1A3A5C), Tepi::Penuh).rata(FormatAlign::Left)).map_err(e)?;
        ws.set_row_height(data_row, 16).map_err(e)?;
        data_row += 1;
    }
    // grand total
    let mut gt: Vec<Sel> = vec![Sel::K, Sel::T("GRAND TOTAL".into()), Sel::K, Sel::K, Sel::K];
    for ci in 5..NCOL {
        if data_row > sub_awal {
            gt.push(Sel::R(format!("=SUM({}{}:{}{})", huruf(ci), sub_awal + 1, huruf(ci), data_row)));
        } else {
            gt.push(Sel::N(0.0));
        }
    }
    tulis_baris(ws, data_row, &gt, F::lap("DIN Light", 10.0).tebal(), Some(tot_fill), Tepi::Penuh).map_err(e)?;
    gabung(ws, data_row, 1, data_row, 4, V::T("GRAND TOTAL"), &tepi(F::lap("DIN Light", 10.0).tebal().latar(tot_fill), Tepi::Penuh).rata(FormatAlign::Center)).map_err(e)?;
    ws.set_row_height(data_row, 18).map_err(e)?;
    let tr = data_row;

    // TTD
    let hari = hari_ini();
    let tgl_ttd = format!("Kenangan, {} {} {}", hari.day(), BULAN[hari.month() as usize], hari.year());
    let ttd = F::lap("DIN Light", 10.0).rata(FormatAlign::Center);
    let r_date = tr + 2;
    gabung(ws, r_date, 0, r_date, 5, V::T(&tgl_ttd), &ttd).map_err(e)?;
    ws.set_row_height(r_date, 16).map_err(e)?;
    let r_jab = r_date + 2;
    gabung(ws, r_jab, 0, r_jab, 5, V::T(&g_jab), &ttd).map_err(e)?;
    gabung(ws, r_jab, 13, r_jab, NCOL - 1, V::T(&k_jab), &ttd).map_err(e)?;
    ws.set_row_height(r_jab, 16).map_err(e)?;
    for rx in r_jab + 1..r_jab + 6 {
        ws.set_row_height(rx, 15).map_err(e)?;
    }
    let r_nama = r_jab + 6;
    let bawah = F::lap("DIN Light", 10.0).tebal().bawah().rata(FormatAlign::Center);
    gabung(ws, r_nama, 0, r_nama, 5, V::T(&g_nama), &bawah).map_err(e)?;
    gabung(ws, r_nama, 13, r_nama, NCOL - 1, V::T(&k_nama), &bawah).map_err(e)?;
    ws.set_row_height(r_nama, 16).map_err(e)?;
    let mut akhir = r_nama;
    if !g_reg.is_empty() {
        let rr = r_nama + 1;
        gabung(ws, rr, 0, rr, 5, V::T(&format!("No. Reg. {g_reg}")), &F::lap("DIN Light", 9.0).miring().rata(FormatAlign::Center)).map_err(e)?;
        ws.set_row_height(rr, 14).map_err(e)?;
        akhir = rr;
    }
    // gambar tanda tangan opsional
    if let Some(path) = crate::tmpl::path_tanda_tangan(&s).await {
        if let Ok(dasar) = Image::new(&path) {
            let (dw, dh) = (dasar.width_dpi(), dasar.height_dpi());
            let img = dasar.set_width((150.0 * dw / 96.0).round() as u32).set_height((70.0 * dh / 96.0).round() as u32);
            let _ = ws.insert_image(r_jab + 1, 1, &img);
        }
    }

    ws.set_freeze_panes(6, 0).map_err(e)?;
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, akhir, NCOL - 1).map_err(e)?;
    ws.set_repeat_rows(4, 5).map_err(e)?;

    let safe = pembeli.unwrap_or("Semua").replace(' ', "_").replace('.', "").replace('/', "-");
    let safe: String = safe.chars().take(30).collect();
    let nama = format!("PUHH_Rekap_Penjualan_{safe}_{}.xlsx", ke.replace('-', ""));
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], simpan(wb).map_err(e)?).into_response())
}

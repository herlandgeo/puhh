//! Unduhan Excel dashboard — padanan `services/trend_mingguan_service.py::buat_trend_mingguan_xlsx`
//! (tabel + grafik garis). Total berupa rumus `=SUM(..)`.

use crate::auth::AppState;
use crate::dashboard::hitung_trend;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, Q};
use crate::industri_xlsx::{gabung, simpan, tulis, F, V, MIME_XLSX};
use crate::py::galat_500;
use axum::{
    extract::{Query, State},
    http::header,
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::NaiveDate;
use rust_xlsxwriter::{
    Chart, ChartFormat, ChartLegendPosition, ChartLine, ChartMarker, ChartMarkerType, ChartSolidFill, Color, FormatAlign,
    Workbook, XlsxError,
};
use serde_json::Value;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/dashboard/trend-jual-mingguan/download", get(trend_unduh))
}

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel dashboard: {x}");
    galat_500()
}

const PALET: [u32; 16] = [
    0x0D7A6E, 0xD97706, 0x1A6FC4, 0xDC2626, 0x7C3AED, 0x059669, 0xDB2777, 0xEA580C, 0x0891B2, 0x65A30D, 0x9333EA, 0xE11D48,
    0x0284C7, 0xCA8A04, 0x16A34A, 0xC026D3,
];

fn huruf(c: u16) -> String {
    let mut n = c as u32 + 1;
    let mut s = String::new();
    while n > 0 {
        let r = ((n - 1) % 26) as u8;
        s.insert(0, (b'A' + r) as char);
        n = (n - 1) / 26;
    }
    s
}

fn dmy(iso: &str) -> String {
    NaiveDate::parse_from_str(iso, "%Y-%m-%d").map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default()
}

async fn trend_unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let (d, tahun, bulan, weeks_back) = hitung_trend(&s, &a).await?;
    let pembeli: Vec<String> = d["pembeli"].as_array().map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    let rows: Vec<&serde_json::Map<String, Value>> = d["rows"].as_array().map(|v| v.iter().filter_map(Value::as_object).collect()).unwrap_or_default();
    let np = pembeli.len();

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Trend Mingguan").map_err(e)?;
    crate::industri_xlsx::margin_bawaan(ws);

    let periode = match (tahun, bulan) {
        (Some(t), Some(b)) => format!("Bulan {b}/{t}"),
        (Some(t), None) => format!("Tahun {t}"),
        _ => format!("{weeks_back} minggu terakhir"),
    };
    tulis(ws, 0, 0, V::T("TREND PENJUALAN MINGGUAN × PER PEMBELI"), &F::new("DIN Light", 12.0).tebal()).map_err(e)?;
    tulis(ws, 1, 0, V::T(&format!("PT. ITCI Kartika Utama  ·  Periode: {periode}")), &F::new("DIN Light", 10.0).miring().warna(0x475569)).map_err(e)?;
    tulis(ws, 2, 0, V::T(&format!("Pembeli: {np}  ·  Minggu: {}", rows.len())), &F::new("DIN Light", 10.0).warna(0x64748B)).map_err(e)?;

    let abu = 0xC0C0C0;
    let judul = F::new("DIN Light", 10.0).tebal().latar(0x8FAADC).rata(FormatAlign::Center).bungkus().garis().garis_warna(abu);
    let mut headers: Vec<String> = vec!["Minggu".into(), "Periode".into(), "Tgl Mulai".into(), "Tgl Akhir".into()];
    headers.extend(pembeli.iter().cloned());
    headers.extend(["TOTAL (m³)".to_string(), "Batang".into(), "SKSHHK".into()]);
    for (ci, h) in headers.iter().enumerate() {
        tulis(ws, 5, ci as u16, V::T(h), &judul).map_err(e)?;
    }

    let dasar = F::new("DIN Light", 10.0).garis().garis_warna(abu);
    let tengah = dasar.clone().rata(FormatAlign::Center);
    let kanan_p = dasar.clone().rata(FormatAlign::Right).angka("#,##0.00;-#,##0.00;\"-\"");
    let kanan_tot = F::new("DIN Light", 10.0).tebal().garis().garis_warna(abu).rata(FormatAlign::Right).angka("#,##0.00");
    let kanan_int = dasar.clone().rata(FormatAlign::Right).angka("#,##0");
    let awal = 6u32;
    // kelompok bulan: (baris awal, baris akhir, label)
    let mut grup: Vec<(u32, u32, String)> = Vec::new();
    for (ri, r) in rows.iter().enumerate() {
        let rn = awal + ri as u32;
        let bln = r.get("bulan_lbl").and_then(Value::as_str).unwrap_or("").to_string();
        match grup.last_mut() {
            Some(g) if g.2 == bln => g.1 = rn,
            _ => grup.push((rn, rn, bln.clone())),
        }
        let t = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        tulis(ws, rn, 0, V::T(&t("label")), &tengah).map_err(e)?;
        tulis(ws, rn, 1, V::T(&bln), &tengah).map_err(e)?;
        tulis(ws, rn, 2, V::T(&dmy(&t("tgl_mulai"))), &tengah).map_err(e)?;
        tulis(ws, rn, 3, V::T(&dmy(&t("tgl_akhir"))), &tengah).map_err(e)?;
        for (pi, p) in pembeli.iter().enumerate() {
            let v = r.get(p).and_then(Value::as_f64).unwrap_or(0.0);
            tulis(ws, rn, 4 + pi as u16, V::N(v), &kanan_p).map_err(e)?;
        }
        tulis(ws, rn, (4 + np) as u16, V::N(r.get("__total__").and_then(Value::as_f64).unwrap_or(0.0)), &kanan_tot).map_err(e)?;
        tulis(ws, rn, (5 + np) as u16, V::N(r.get("__batang__").and_then(Value::as_f64).unwrap_or(0.0)), &kanan_int).map_err(e)?;
        tulis(ws, rn, (6 + np) as u16, V::N(r.get("__skshhk__").and_then(Value::as_f64).unwrap_or(0.0)), &kanan_int).map_err(e)?;
    }
    for (s0, e0, lbl) in &grup {
        let g = dasar.clone().rata(FormatAlign::Center).bungkus();
        if e0 > s0 {
            gabung(ws, *s0, 1, *e0, 1, V::T(lbl), &g).map_err(e)?;
        } else {
            tulis(ws, *s0, 1, V::T(lbl), &g).map_err(e)?;
        }
    }

    if !rows.is_empty() {
        let gr = awal + rows.len() as u32;
        let akhir_data = gr; // baris data terakhir, 1-based
        let bawah = |g: F| g.garis().garis_warna(abu).atas_sedang();
        gabung(ws, gr, 0, gr, 3, V::T("GRAND TOTAL"), &bawah(F::new("DIN Light", 10.0).tebal().latar(0xFFF2CC).rata(FormatAlign::Right))).map_err(e)?;
        for pi in 0..np {
            let col = (4 + pi) as u16;
            let h = huruf(col);
            tulis(
                ws, gr, col, V::R(&format!("=SUM({h}{}:{h}{akhir_data})", awal + 1)),
                &bawah(F::new("DIN Light", 10.0).tebal().latar(0xFFF2CC).rata(FormatAlign::Right).angka("#,##0.00")),
            )
            .map_err(e)?;
        }
        for (off, fmt) in ["#,##0.00", "#,##0", "#,##0"].iter().enumerate() {
            let col = (4 + np + off) as u16;
            let h = huruf(col);
            tulis(
                ws, gr, col, V::R(&format!("=SUM({h}{}:{h}{akhir_data})", awal + 1)),
                &bawah(F::new("DIN Light", 10.0).tebal().latar(0xFFF2CC).rata(FormatAlign::Right).angka(fmt)),
            )
            .map_err(e)?;
        }
    }

    let mut lebar = vec![10.0, 11.0, 12.0, 12.0];
    lebar.extend(std::iter::repeat(15.0).take(np));
    lebar.extend([15.0, 11.0, 11.0]);
    for (i, w) in lebar.iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_row_height(5, 32).map_err(e)?;
    ws.set_freeze_panes(awal, 4).map_err(e)?;

    if !rows.is_empty() && np > 0 {
        let mut chart = Chart::new_line();
        let akhir = awal + rows.len() as u32 - 1;
        for (i, _) in pembeli.iter().enumerate() {
            let col = (4 + i) as u16;
            let warna = Color::RGB(PALET[i % PALET.len()]);
            let garis = ChartLine::new().set_color(warna).set_width(2.2).clone();
            let marker = ChartMarker::new()
                .set_type(ChartMarkerType::Circle)
                .set_size(5)
                .set_format(
                    ChartFormat::new()
                        .set_solid_fill(ChartSolidFill::new().set_color(warna))
                        .set_line(&ChartLine::new().set_color(warna)),
                )
                .clone();
            chart
                .add_series()
                .set_name(("Trend Mingguan", 5, col))
                .set_categories(("Trend Mingguan", awal, 0, akhir, 0))
                .set_values(("Trend Mingguan", awal, col, akhir, col))
                .set_smooth(true)
                .set_format(ChartFormat::new().set_line(&garis))
                .set_marker(&marker);
        }
        chart.title().set_name(&format!("Trend Penjualan Mingguan per Pembeli (m³) - {periode}"));
        chart.y_axis().set_name("Volume (m³)");
        chart.x_axis().set_name("Minggu (per bulan)");
        chart.legend().set_position(ChartLegendPosition::Bottom);
        let lebar_cm = (8.0 + 1.6 * rows.len() as f64).clamp(24.0, 48.0);
        chart.set_width((lebar_cm * 37.795).round() as u32);
        chart.set_height((14.0 * 37.795f64).round() as u32);
        ws.insert_chart(awal + rows.len() as u32 + 3, 0, &chart).map_err(e)?;
    }

    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_repeat_rows(5, 5).map_err(e)?;
    ws.set_margins(0.4, 0.4, 0.5, 0.5, 0.5, 0.5);

    let mut suf = String::new();
    if let Some(t) = tahun {
        suf.push_str(&format!("_{t}"));
    }
    if let Some(b) = bulan {
        suf.push_str(&format!("_b{b:02}"));
    }
    if tahun.is_none() && bulan.is_none() {
        suf = format!("_{weeks_back}w");
    }
    let nama = format!("PUHH_Trend_Penjualan_Mingguan{suf}.xlsx");
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

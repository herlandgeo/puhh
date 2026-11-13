//! Excel & CSV penjualan — padanan `routes/penjualan.py`: `template`, `daftar-kayu-bulat`,
//! `export-excel`, `rekap-skshhk/export` (Excel/CSV). Total berupa rumus Excel.

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, galat, hari_ini, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::penjualan::{csv_baris, filter_tujuan, sql_rekap_skshhk, where_rekap_skshhk, GABUNG_LHP};
use crate::py::{arg, bulat2, galat_500, repr_float, str_py};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::Value;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/penjualan/template", get(templat))
        .route("/api/penjualan/daftar-kayu-bulat", get(daftar_kayu_bulat))
        .route("/api/penjualan/export-excel", get(ekspor_excel))
        .route("/api/penjualan/rekap-skshhk/export", get(rekap_skshhk_ekspor))
        .route("/api/penjualan/rekap_skshhk/export", get(rekap_skshhk_ekspor))
}

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel penjualan: {x}");
    galat_500()
}

fn xlsx(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(nama))],
        bytes,
    )
        .into_response())
}

fn angka(r: &Baris, k: &str) -> Option<f64> {
    match r.get(k)? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn teks<'a>(r: &'a Baris, k: &str) -> &'a str {
    r.get(k).and_then(Value::as_str).unwrap_or("")
}

/// `r.get(k) or ""` sebagai teks (angka ≠ 0 diubah ke teks Python).
fn atau_kosong(r: &Baris, k: &str) -> String {
    match r.get(k) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => String::new(),
        Some(x) => str_py(x),
    }
}

fn num_v(r: &Baris, k: &str) -> Option<f64> {
    angka(r, k)
}

fn tulis_angka(ws: &mut Worksheet, rn: u32, c: u16, v: Option<f64>, g: &F) -> Result<(), ApiError> {
    match v {
        Some(n) => tulis(ws, rn, c, V::N(n), g).map_err(e),
        None => tulis(ws, rn, c, V::K, g).map_err(e),
    }
}

/// `kelas_from_diameter` / `sortimen_from_kelas`.
fn kelas(d: Option<f64>) -> &'static str {
    let Some(x) = d else { return "" };
    if x <= 19.0 { "10-19 cm" } else if x <= 29.0 { "20-29 cm" } else if x <= 39.0 { "30-39 cm" }
    else if x <= 49.0 { "40-49 cm" } else if x <= 59.0 { "50-59 cm" } else { "60 cm Up" }
}

fn sortimen(k: &str) -> &'static str {
    match k {
        "10-19 cm" => "KBK",
        "20-29 cm" => "KBS",
        "30-39 cm" | "40-49 cm" | "50-59 cm" | "60 cm Up" => "KB",
        _ => "",
    }
}

fn dmy(t: &str, sep: &str) -> String {
    let awal: String = t.chars().take(10).collect();
    match NaiveDate::parse_from_str(&awal, "%Y-%m-%d") {
        Ok(d) => d.format(&format!("%d{sep}%m{sep}%Y")).to_string(),
        Err(_) => t.to_string(),
    }
}

/// `str(round(sum(...), 2))`: jumlah kosong = int 0.
fn jumlah_teks(n: usize, total: f64) -> String {
    if n == 0 { "0".to_string() } else { repr_float(bulat2(total)) }
}

/// `cetak_penuh`: A4 landscape, selebar kertas, kepala diulang.
fn cetak_penuh(ws: &mut Worksheet, kolom_akhir: u16, baris_akhir: u32, ulang: Option<(u32, u32)>) -> Result<(), XlsxError> {
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, baris_akhir, kolom_akhir)?;
    if let Some((a, b)) = ulang {
        ws.set_repeat_rows(a, b)?;
    }
    Ok(())
}

const PUTIH: u32 = 0xFFFFFF;

// ── templat ─────────────────────────────────────────────────

async fn templat(_u: AuthUser) -> Hasil {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Template Penjualan").map_err(e)?;
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("TEMPLATE DATA PENJUALAN - PT. ITCI Kartika Utama"), &F::new("DIN Light", 12.0).tebal()).map_err(e)?;
    tulis(
        ws, 1, 0,
        V::T("Isi ID Batang dari Data LHP · Kolom wajib: ID Batang, No.SKSHHK, Tanggal, Pembeli · Volume diambil otomatis"),
        &F::new("DIN Light", 9.0).miring(),
    )
    .map_err(e)?;
    let hdr = F::new("DIN Light", 11.0).tebal().warna(PUTIH).latar(0x1E4976).rata(FormatAlign::Center);
    let judul = ["ID Batang", "No. SKSHHK", "No. DKB", "Tanggal (DD/MM/YYYY)", "Pembeli", "Tujuan SKSHHK", "No. PO/Perjanjian"];
    for (i, (h, w)) in judul.iter().zip([15.0, 35.0, 20.0, 22.0, 25.0, 25.0, 25.0]).enumerate() {
        tulis(ws, 3, i as u16, V::T(h), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, w).map_err(e)?;
    }
    xlsx(simpan(wb).map_err(e)?, "PUHH_Template_Penjualan.xlsx")
}

// ── daftar kayu bulat ───────────────────────────────────────

/// Lebar kolom A..O Daftar Kayu Bulat (dipakai juga untuk menengahkan kop).
const LEBAR_DKB: [f64; 15] = [5.0, 24.0, 18.0, 16.0, 16.0, 18.0, 12.0, 10.0, 11.0, 14.0, 12.0, 15.0, 13.0, 10.0, 13.0];

async fn daftar_kayu_bulat(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let no_skshhk = arg(&a, "no_skshhk").trim();
    let (tgl_dari, tgl_ke, pembeli, tujuan) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"), arg(&a, "pembeli"), arg(&a, "tujuan"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !no_skshhk.is_empty() {
        w.push(format!("p.no_skshhk={}", p.ikat_str(no_skshhk)));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    if !pembeli.is_empty() {
        w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
    }
    if !tujuan.is_empty() {
        w.push(filter_tujuan(&mut p, tujuan));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.no_skshhk,
                    COALESCE(bk.id_barcode_potongan, lb.id_barcode, l.id_barcode) AS id_barcode,
                    COALESCE(lb.jenis, l.jenis) AS jenis,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(lb.no_pohon, l.no_pohon) AS no_pohon,
                    COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,
                    COALESCE(bk.diameter_pangkal_cm, l.diameter_pangkal_cm) AS diameter_pangkal_cm,
                    COALESCE(bk.diameter_ujung_cm,   l.diameter_ujung_cm)   AS diameter_ujung_cm,
                    COALESCE(bk.diameter_rata_cm,    l.diameter_rata_cm)    AS diameter_rata_cm,
                    p.volume_jual AS volume_m3,
                    COALESCE(lb.kelompok_diameter, l.kelompok_diameter) AS kelompok_diameter,
                    COALESCE(lb.sortimen, l.sortimen) AS sortimen,
                    COALESCE(lb.no_lhp, l.no_lhp) AS no_lhp,
                    p.pembeli, p.tanggal_skshhk::text AS tanggal_skshhk, p.no_dkb, p.is_bucking
             {GABUNG_LHP}
             WHERE {}
             ORDER BY p.tanggal_skshhk, p.no_skshhk,
                      CASE COALESCE(lb.kelompok_diameter, l.kelompok_diameter)
                          WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2 WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
                          WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6 ELSE 7 END,
                      COALESCE(lb.jenis, l.jenis)",
            w.join(" AND ")
        ),
    )
    .await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, "Tidak ada data");
    }

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Daftar Kayu Bulat").map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    let first = &rows[0];
    let tgl_str = dmy(teks(first, "tanggal_skshhk"), "/");
    let total_vol: f64 = rows.iter().map(|r| angka(r, "volume_m3").unwrap_or(0.0)).sum();
    let filter_info = if !no_skshhk.is_empty() {
        format!("SKSHHK: {no_skshhk}")
    } else if !tgl_dari.is_empty() || !tgl_ke.is_empty() {
        format!("Dari {tgl_dari} s/d {tgl_ke}")
    } else {
        "Semua data".to_string()
    };
    let pembeli_awal = match first.get("pembeli") {
        Some(Value::String(t)) => t.clone(),
        _ => "None".to_string(),
    };
    let ncol_akhir = 14u16;
    let nav = 0x1E3A5F;
    let nav2 = 0x2D5F8A;
    let hrow = |ws: &mut Worksheet, rn: u32, txt: &str, fill: u32, tebal: bool, size: f64, rata: FormatAlign, tinggi: f64| -> Result<(), ApiError> {
        let mut g = F::new("DIN Light", size).warna(PUTIH).latar(fill).rata(rata);
        if tebal {
            g = g.tebal();
        }
        gabung(ws, rn, 0, rn, ncol_akhir, V::T(txt), &g).map_err(e)?;
        ws.set_row_height(rn, tinggi).map(|_| ()).map_err(e)
    };
    // baris paling atas: kanan L:O = No. Register Dokumen ISO (Master → Dokumen ISO)
    let no_reg_iso = crate::dokumen_iso::no_register(&s.pool, "penjualan_dkb").await;
    if no_reg_iso.is_empty() {
        hrow(ws, 0, "PT. ITCI KARTIKA UTAMA", nav, true, 12.0, FormatAlign::Center, 22.0)?;
    } else {
        crate::industri_xlsx::kop_judul_register(
            ws, 0, &LEBAR_DKB, ncol_akhir - 3, ncol_akhir, "PT. ITCI KARTIKA UTAMA",
            &F::new("DIN Light", 12.0).warna(PUTIH).latar(nav).rata(FormatAlign::Center).tebal(),
            &no_reg_iso, &F::new("DIN Light", 9.0).warna(PUTIH).latar(nav).rata(FormatAlign::Right).tebal(),
            Some(&F::new("DIN Light", 9.0).latar(nav)),
        )
        .map_err(e)?;
        ws.set_row_height(0, 22.0).map_err(e)?;
    }
    hrow(ws, 1, "DAFTAR KAYU BULAT", nav, true, 11.0, FormatAlign::Center, 18.0)?;
    hrow(ws, 2, &format!("Filter  :  {filter_info}"), nav2, false, 9.0, FormatAlign::Left, 14.0)?;
    hrow(
        ws, 3,
        &format!(
            "Pembeli : {pembeli_awal}  |  Tgl : {tgl_str}  |  Total : {} btg  |  Vol : {} m³  |  Cetak : {}",
            rows.len(),
            jumlah_teks(rows.len(), total_vol),
            hari_ini().format("%d-%m-%Y")
        ),
        nav2, false, 9.0, FormatAlign::Left, 13.0,
    )?;

    let hdrs = [
        "No.", "No. SKSHHK", "No. DKB", "No. LHP", "ID Barcode", "Jenis Kayu", "Kel. Jenis", "No. Pohon", "Panjang (m)",
        "D. Pangkal (cm)", "D. Ujung (cm)", "D. Rata-rata (cm)", "Volume (m³)", "Sortimen", "Kel. Diameter",
    ];
    let lebar = LEBAR_DKB;
    ws.set_row_height(4, 30).map_err(e)?;
    let hdr = F::new("DIN Light", 9.0).tebal().warna(PUTIH).latar(nav).rata(FormatAlign::Center).bungkus().garis();
    for (i, (h, w)) in hdrs.iter().zip(lebar).enumerate() {
        tulis(ws, 4, i as u16, V::T(h), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, w).map_err(e)?;
    }
    ws.set_freeze_panes(5, 0).map_err(e)?;

    let kel_isi = |k: &str| -> Option<u32> {
        Some(match k {
            "10-19 cm" => 0xF1F5F9,
            "20-29 cm" => 0xFEFCE8,
            "30-39 cm" => 0xEFF6FF,
            "40-49 cm" => 0xF0FDF4,
            "50-59 cm" => 0xFFF7ED,
            "60 cm Up" => 0xFDF4FF,
            _ => return None,
        })
    };
    for (i0, r) in rows.iter().enumerate() {
        let i = i0 + 1;
        let rn = 5 + i0 as u32;
        let alt = i % 2 == 0;
        let kel = kelas(angka(r, "diameter_rata_cm"));
        let srt = sortimen(kel);
        let dasar = |g: F| if alt { g.latar(0xF4F8FC) } else { g };
        let base = F::new("DIN Light", 9.0).garis();
        let kiri = dasar(base.clone().rata(FormatAlign::Left));
        let tengah = dasar(base.clone().rata(FormatAlign::Center));
        let kanan2 = dasar(base.clone().rata(FormatAlign::Right).angka("#,##0.00"));
        let kanan0 = dasar(base.clone().rata(FormatAlign::Right).angka("#,##0"));
        ws.set_row_height(rn, 14).map_err(e)?;
        tulis(ws, rn, 0, V::N(i as f64), &tengah).map_err(e)?;
        tulis(ws, rn, 1, V::T(teks(r, "no_skshhk")), &kiri).map_err(e)?;
        tulis(ws, rn, 2, V::T(teks(r, "no_dkb")), &kiri).map_err(e)?;
        tulis(ws, rn, 3, V::T(teks(r, "no_lhp")), &kiri).map_err(e)?;
        tulis(ws, rn, 4, V::T(teks(r, "id_barcode")), &kiri).map_err(e)?;
        tulis(ws, rn, 5, V::T(teks(r, "jenis")), &kiri).map_err(e)?;
        tulis(ws, rn, 6, V::T(teks(r, "kelompok_jenis")), &kiri).map_err(e)?;
        match r.get("no_pohon") {
            Some(Value::Number(n)) => tulis(ws, rn, 7, V::N(n.as_f64().unwrap_or(0.0)), &tengah).map_err(e)?,
            Some(Value::String(t)) => tulis(ws, rn, 7, V::T(t), &tengah).map_err(e)?,
            _ => tulis(ws, rn, 7, V::K, &tengah).map_err(e)?,
        }
        tulis_angka(ws, rn, 8, num_v(r, "panjang_m"), &kanan2)?;
        tulis_angka(ws, rn, 9, num_v(r, "diameter_pangkal_cm"), &kanan0)?;
        tulis_angka(ws, rn, 10, num_v(r, "diameter_ujung_cm"), &kanan0)?;
        tulis_angka(ws, rn, 11, num_v(r, "diameter_rata_cm"), &kanan2)?;
        tulis_angka(ws, rn, 12, num_v(r, "volume_m3"), &kanan2)?;
        tulis(ws, rn, 13, V::T(srt), &tengah).map_err(e)?;
        let g15 = match kel_isi(kel) {
            Some(w) => base.clone().rata(FormatAlign::Center).latar(w),
            None => tengah.clone(),
        };
        tulis(ws, rn, 14, V::T(kel), &g15).map_err(e)?;
    }

    let tr = 5 + rows.len() as u32;
    ws.set_row_height(tr, 16).map_err(e)?;
    let tot = 0xD6E4F0;
    gabung(ws, tr, 0, tr, 11, V::T("GRAND TOTAL"), &F::new("DIN Light", 10.0).tebal().latar(tot).rata(FormatAlign::Right).garis()).map_err(e)?;
    tulis(
        ws, tr, 12,
        V::R(&format!("=SUM(M6:M{tr})")),
        &F::new("DIN Light", 10.0).tebal().latar(tot).rata(FormatAlign::Right).garis().angka("#,##0.00"),
    )
    .map_err(e)?;
    for c in [13u16, 14] {
        tulis(ws, tr, c, V::K, &F::new("Calibri", 11.0).latar(tot).garis()).map_err(e)?;
    }
    cetak_penuh(ws, ncol_akhir, tr, Some((4, 4))).map_err(e)?;
    let aman = if no_skshhk.is_empty() {
        format!("dkb_{}", if tgl_dari.is_empty() { "semua" } else { tgl_dari })
    } else {
        no_skshhk.to_string()
    }
    .replace('/', "_");
    xlsx(simpan(wb).map_err(e)?, &format!("DaftarKayuBulat_{aman}_{}.xlsx", hari_ini().format("%Y%m%d")))
}

// ── ekspor penjualan ────────────────────────────────────────

async fn ekspor_excel(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let search = arg(&a, "q").trim();
    let (pembeli, tujuan, skshhk) = (arg(&a, "pembeli"), arg(&a, "tujuan"), arg(&a, "skshhk"));
    let (tgl_dari, tgl_ke) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !search.is_empty() {
        let like = p.ikat_str(&format!("%{search}%"));
        w.push(format!("(p.id_kayu ILIKE {like} OR p.no_skshhk ILIKE {like} OR p.pembeli ILIKE {like})"));
    }
    if !pembeli.is_empty() {
        w.push(format!("p.pembeli ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
    }
    if !tujuan.is_empty() {
        w.push(filter_tujuan(&mut p, tujuan));
    }
    if !skshhk.is_empty() {
        w.push(format!("p.no_skshhk ILIKE {}", p.ikat_str(&format!("%{skshhk}%"))));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal_skshhk>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal_skshhk<={}::date", p.ikat_str(tgl_ke)));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.id_kayu, p.id_kayu AS id_batang, p.is_bucking, p.no_skshhk, p.no_dkb, p.tanggal_skshhk::text AS tanggal_skshhk,
                    p.pembeli, p.po_perjanjian, p.volume_jual, p.keterangan,
                    COALESCE(lb.jenis, l.jenis) AS jenis,
                    COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
                    COALESCE(lb.kelompok_diameter, l.kelompok_diameter) AS kelompok_diameter,
                    COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diameter_rata_cm,
                    COALESCE(bk.panjang_m, l.panjang_m) AS panjang_m,
                    COALESCE(lb.kode_blok, l.kode_blok) AS kode_blok,
                    COALESCE(bk.id_barcode_potongan, l.id_barcode) AS id_barcode,
                    COALESCE(lb.tahun_produksi, l.tahun_produksi) AS tahun_produksi,
                    COALESCE(lb.petak, l.petak) AS petak,
                    COALESCE(lb.no_pohon, l.no_pohon) AS no_pohon,
                    COALESCE(bk.diameter_pangkal_cm, l.diameter_pangkal_cm) AS diameter_pangkal_cm,
                    COALESCE(bk.diameter_ujung_cm, l.diameter_ujung_cm) AS diameter_ujung_cm,
                    COALESCE(lb.gr, l.gr) AS gr, COALESCE(lb.pct_gr, l.pct_gr) AS pct_gr, COALESCE(lb.vol_gr, l.vol_gr) AS vol_gr,
                    COALESCE(lb.sortimen, l.sortimen) AS sortimen,
                    COALESCE(lb.kontraktor, l.kontraktor) AS kontraktor,
                    COALESCE(lb.no_lhp, l.no_lhp) AS no_lhp,
                    COALESCE(lb.tanggal_lhp, l.tanggal_lhp)::text AS tanggal_lhp,
                    (COALESCE(lb.status_baris, l.status_baris))::text AS status_baris
             {GABUNG_LHP}
             WHERE {}
             ORDER BY p.tanggal_skshhk DESC, p.no_skshhk, p.id_kayu",
            w.join(" AND ")
        ),
    )
    .await?;

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Penjualan").map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    let akhir = 29u16;
    let (nav1, nav2) = (0x1E3A5F, 0x2D5F8A);
    let mut fp: Vec<String> = Vec::new();
    if !tgl_dari.is_empty() { fp.push(format!("Dari: {tgl_dari}")); }
    if !tgl_ke.is_empty() { fp.push(format!("S/d: {tgl_ke}")); }
    if !pembeli.is_empty() { fp.push(format!("Pembeli: {pembeli}")); }
    if !skshhk.is_empty() { fp.push(format!("SKSHHK: {skshhk}")); }
    if !search.is_empty() { fp.push(format!("Cari: {search}")); }
    let info = if fp.is_empty() { "Semua data".to_string() } else { fp.join("  |  ") };
    let total_vol: f64 = rows.iter().map(|r| angka(r, "volume_jual").unwrap_or(0.0)).sum();
    let hrow = |ws: &mut Worksheet, rn: u32, txt: &str, fill: u32, tebal: bool, size: f64, rata: FormatAlign, tinggi: f64| -> Result<(), ApiError> {
        let mut g = F::lap("DIN Light", size).warna(PUTIH).latar(fill).rata(rata);
        if tebal {
            g = g.tebal();
        }
        gabung(ws, rn, 0, rn, akhir, V::T(txt), &g).map_err(e)?;
        ws.set_row_height(rn, tinggi).map(|_| ()).map_err(e)
    };
    hrow(ws, 0, "PT. ITCI KARTIKA UTAMA", nav1, true, 12.0, FormatAlign::Center, 22.0)?;
    hrow(ws, 1, "LAPORAN PENJUALAN KAYU BULAT", nav1, true, 11.0, FormatAlign::Center, 18.0)?;
    hrow(ws, 2, &format!("Filter  :  {info}"), nav2, false, 9.0, FormatAlign::Left, 14.0)?;
    hrow(
        ws, 3,
        &format!(
            "Total  :  {} transaksi  |  Volume : {} m³  |  Dicetak : {}",
            rows.len(),
            jumlah_teks(rows.len(), total_vol),
            hari_ini().format("%d-%m-%Y")
        ),
        nav2, false, 9.0, FormatAlign::Left, 13.0,
    )?;

    ws.set_row_height(4, 15).map_err(e)?;
    let grup = |fill: u32| F::lap("DIN Light", 9.0).tebal().warna(PUTIH).latar(fill).rata(FormatAlign::Center).garis();
    gabung(ws, 4, 0, 4, 21, V::T("INFORMASI KAYU  (DATA LHP)"), &grup(0x1A5276)).map_err(e)?;
    gabung(ws, 4, 22, 4, 29, V::T("DATA TRANSAKSI PENJUALAN"), &grup(0x145A32)).map_err(e)?;

    let hdrs = [
        "No", "ID Batang", "ID Barcode", "Tipe", "Tahun", "Blok", "Petak", "Jenis Kayu", "Kel. Jenis", "No. Pohon", "Panjang (m)",
        "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)", "GR", "%GR", "Vol GR", "Kel. Diameter", "Sortimen", "Kontraktor",
        "No. LHP", "Tgl LHP", "No. SKSHHK", "No. DKB", "Tgl SKSHHK", "Pembeli", "No. PO/Perjanjian", "Volume Jual (m³)",
        "Status Batang", "Keterangan",
    ];
    let lebar = [
        5.0, 18.0, 16.0, 14.0, 7.0, 24.0, 8.0, 18.0, 12.0, 10.0, 10.0, 13.0, 11.0, 11.0, 8.0, 7.0, 10.0, 14.0, 10.0, 16.0, 18.0, 13.0,
        22.0, 22.0, 13.0, 26.0, 22.0, 13.0, 13.0, 22.0,
    ];
    ws.set_row_height(5, 30).map_err(e)?;
    let hdr = F::lap("DIN Light", 9.0).tebal().warna(PUTIH).latar(nav1).rata(FormatAlign::Center).bungkus().garis();
    for (i, (h, w)) in hdrs.iter().zip(lebar).enumerate() {
        tulis(ws, 5, i as u16, V::T(h), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, w).map_err(e)?;
    }
    ws.set_freeze_panes(6, 0).map_err(e)?;

    // kolom 1-based yang rata tengah / kanan
    let tengah_k = [1usize, 3, 4, 5, 10, 22, 25, 29];
    let kanan_k = [11usize, 12, 13, 14, 15, 16, 17, 28];
    for (i0, r) in rows.iter().enumerate() {
        let i = i0 + 1;
        let rn = 6 + i0 as u32;
        let alt = i % 2 == 0;
        let diam = angka(r, "diameter_rata_cm");
        let kel = kelas(diam);
        let srt = sortimen(kel);
        let status = teks(r, "status_baris");
        let tipe = if r.get("is_bucking").and_then(Value::as_bool).unwrap_or(false) { "Potongan Bucking" } else { "Batang Utuh" };
        let id_batang = {
            let a = atau_kosong(r, "id_batang");
            if a.is_empty() { atau_kosong(r, "id_kayu") } else { a }
        };
        let tgl_l = dmy(teks(r, "tanggal_lhp"), "/");
        let tgl_j = dmy(teks(r, "tanggal_skshhk"), "/");
        let teks_k: [(usize, String); 18] = [
            (2, id_batang),
            (3, atau_kosong(r, "id_barcode")),
            (4, tipe.to_string()),
            (5, atau_kosong(r, "tahun_produksi")),
            (6, atau_kosong(r, "kode_blok")),
            (7, atau_kosong(r, "petak")),
            (8, atau_kosong(r, "jenis")),
            (9, atau_kosong(r, "kelompok_jenis")),
            (10, atau_kosong(r, "no_pohon")),
            (18, kel.to_string()),
            (19, srt.to_string()),
            (20, atau_kosong(r, "kontraktor")),
            (21, atau_kosong(r, "no_lhp")),
            (22, tgl_l),
            (23, atau_kosong(r, "no_skshhk")),
            (24, atau_kosong(r, "no_dkb")),
            (25, tgl_j),
            (26, atau_kosong(r, "pembeli")),
        ];
        let gaya = |ci: usize| -> F {
            let mut g = F::lap("DIN Light", 9.0).garis();
            g = if tengah_k.contains(&ci) {
                g.rata(FormatAlign::Center)
            } else if kanan_k.contains(&ci) {
                g.rata(FormatAlign::Right)
            } else {
                g.rata(FormatAlign::Left)
            };
            if ci == 28 {
                g = g.angka("#,##0.00");
            } else if (11..=17).contains(&ci) {
                g = g.angka("#,##0.00");
            }
            if alt {
                g = g.latar(0xF4F8FC);
            }
            g
        };
        ws.set_row_height(rn, 14).map_err(e)?;
        tulis(ws, rn, 0, V::N(i as f64), &gaya(1)).map_err(e)?;
        for (ci, t) in &teks_k {
            let mut g = gaya(*ci);
            if *ci == 2 {
                g = F::lap("DIN Light", 9.0).tebal().warna(0x0A7566).garis().rata(FormatAlign::Left);
                if alt {
                    g = g.latar(0xF4F8FC);
                }
            }
            // kolom 5 (tahun) dan 10 (no. pohon) angka asli di LHP, tetapi `or ""` + angka → ditulis sebagai angka
            let kunci_angka = matches!(*ci, 5 | 10);
            if kunci_angka && !t.is_empty() {
                if let Ok(n) = t.parse::<f64>() {
                    tulis(ws, rn, (*ci - 1) as u16, V::N(n), &g).map_err(e)?;
                    continue;
                }
            }
            tulis(ws, rn, (*ci - 1) as u16, V::T(t), &g).map_err(e)?;
        }
        for (k, ci) in [("panjang_m", 11usize), ("diameter_pangkal_cm", 12), ("diameter_ujung_cm", 13), ("diameter_rata_cm", 14), ("gr", 15), ("pct_gr", 16), ("vol_gr", 17)] {
            tulis_angka(ws, rn, (ci - 1) as u16, angka(r, k), &gaya(ci))?;
        }
        tulis(ws, rn, 26, V::T(&atau_kosong(r, "po_perjanjian")), &gaya(27)).map_err(e)?;
        let mut gv = F::lap("DIN Light", 9.0).tebal().garis().rata(FormatAlign::Right).angka("#,##0.00");
        if alt {
            gv = gv.latar(0xF4F8FC);
        }
        tulis_angka(ws, rn, 27, angka(r, "volume_jual"), &gv)?;
        let mut gs = gaya(29);
        if let Some(w) = match status {
            "AKTIF" => Some(0xDCFCE7),
            "TERJUAL" => Some(0xDBEAFE),
            "DIBUCKING" => Some(0xFEF9C3),
            "VOID" => Some(0xFEE2E2),
            _ => None,
        } {
            gs = gs.latar(w);
        }
        tulis(ws, rn, 28, V::T(status), &gs).map_err(e)?;
        tulis(ws, rn, 29, V::T(&atau_kosong(r, "keterangan")), &gaya(30)).map_err(e)?;
    }

    let tr = 6 + rows.len() as u32;
    ws.set_row_height(tr, 16).map_err(e)?;
    let tot = 0xD6E4F0;
    gabung(ws, tr, 0, tr, 26, V::T("GRAND TOTAL"), &F::lap("DIN Light", 10.0).tebal().latar(tot).rata(FormatAlign::Right).garis()).map_err(e)?;
    let gt = F::lap("DIN Light", 10.0).tebal().latar(tot).rata(FormatAlign::Right).garis().angka("#,##0.00");
    if rows.is_empty() {
        tulis(ws, tr, 27, V::N(0.0), &gt).map_err(e)?;
    } else {
        tulis(ws, tr, 27, V::R(&format!("=SUM(AB7:AB{tr})")), &gt).map_err(e)?;
    }
    for c in [28u16, 29] {
        tulis(ws, tr, c, V::K, &F::lap("Calibri", 11.0).latar(tot).garis()).map_err(e)?;
    }
    cetak_penuh(ws, akhir, tr, Some((5, 5))).map_err(e)?;
    xlsx(simpan(wb).map_err(e)?, &format!("penjualan_{}.xlsx", hari_ini().format("%Y%m%d")))
}

// ── rekap SKSHHK ────────────────────────────────────────────

async fn petugas(s: &AppState, id_arg: &str, jenis: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    if !id_arg.is_empty() {
        let id: i32 = id_arg.trim().parse().map_err(|_| galat_500())?;
        let i = p.ikat_str(&id.to_string());
        baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={i}::int")).await
    } else {
        let j = p.ikat_str(jenis);
        baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE jenis={j} AND status='Aktif' ORDER BY id LIMIT 1")).await
    }
}

const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

async fn rekap_skshhk_ekspor(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let fmt = a.get("format").map(|f| f.to_lowercase()).unwrap_or_else(|| "excel".into());
    let mut p = Param::default();
    let w = where_rekap_skshhk(&a, &mut p);
    let rows = baris(&s, &p, &sql_rekap_skshhk(&w)).await?;
    let bulan = arg(&a, "bulan");

    if fmt != "excel" {
        let mut isi = csv_baris(
            &["Tanggal", "Customer", "No. SKSHHK", "Kelompok Jenis", "Batang KBS", "Volume KBS", "Batang KBB", "Volume KBB", "Total Batang", "Total Volume"]
                .map(String::from),
        );
        for r in &rows {
            let kol = ["tanggal", "customer", "no_skshhk", "kelompok_jenis", "batang_kbs", "volume_kbs", "batang_kbb", "volume_kbb", "total_batang", "total_volume"];
            let nilai: Vec<String> = kol
                .iter()
                .map(|k| match r.get(*k) {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(t)) => t.clone(),
                    Some(x) => str_py(x),
                })
                .collect();
            isi.push_str(&csv_baris(&nilai));
        }
        let nama = format!("PUHH_Rekap_SKSHHK_{}.csv", if bulan.is_empty() { "Semua" } else { bulan });
        return Ok((
            [
                (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
                (header::CONTENT_DISPOSITION, format!("attachment;filename={nama}")),
            ],
            isi,
        )
            .into_response());
    }

    let ganis = petugas(&s, arg(&a, "ttd_ganisph_id"), "ganisph").await?;
    let kasie = petugas(&s, arg(&a, "ttd_kasie_id"), "pimpinan").await?;
    let atau = |r: &Option<Baris>, k: &str, bawaan: &str| -> String {
        match r {
            Some(m) => {
                let t = teks(m, k);
                if t.is_empty() { bawaan.to_string() } else { t.to_string() }
            }
            None => bawaan.to_string(),
        }
    };
    let ganis_nama = match &ganis {
        Some(m) => teks(m, "nama").to_uppercase(),
        None => "HERLAN".to_string(),
    };
    let ganis_jab = atau(&ganis, "jabatan", "GANISPH PKB");
    let ganis_noreg = match &ganis {
        Some(m) => teks(m, "no_reg").to_string(),
        None => String::new(),
    };
    let kasie_nama = match &kasie {
        Some(m) => teks(m, "nama").to_uppercase(),
        None => "JON SUPRIADI".to_string(),
    };
    let kasie_jab = atau(&kasie, "jabatan", "Kasie. PUHH & PHH");

    let customer_f = arg(&a, "customer").trim();
    let kj_f = arg(&a, "kelompok_jenis").trim();
    let mut fp: Vec<String> = Vec::new();
    if !bulan.is_empty() { fp.push(format!("Bulan: {bulan}")); }
    if !customer_f.is_empty() { fp.push(format!("Customer: {customer_f}")); }
    if !kj_f.is_empty() { fp.push(format!("Kelompok Jenis: {kj_f}")); }
    let info = if fp.is_empty() { "Semua data".to_string() } else { fp.join("  |  ") };

    let total_b: i64 = rows.iter().map(|r| angka(r, "total_batang").unwrap_or(0.0) as i64).sum();
    let total_v: f64 = rows.iter().map(|r| angka(r, "total_volume").unwrap_or(0.0)).sum();

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rekap SKSHHK").map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    let ncols = 10u16;
    let nav = |ws: &mut Worksheet, rn: u32, txt: &str, g: F, tinggi: f64| -> Result<(), ApiError> {
        gabung(ws, rn, 0, rn, ncols - 1, V::T(txt), &g).map_err(e)?;
        ws.set_row_height(rn, tinggi).map(|_| ()).map_err(e)
    };
    nav(ws, 0, "PT. ITCI KARTIKA UTAMA", F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Center), 22.0)?;
    nav(ws, 1, "REKAPITULASI PENJUALAN KAYU BULAT", F::lap("DIN Light", 11.0).tebal().warna(0x1E3A5F).rata(FormatAlign::Center), 18.0)?;
    nav(ws, 2, &format!("Filter  :  {info}"), F::lap("DIN Light", 9.0).warna(0x444444).rata(FormatAlign::Left), 14.0)?;
    nav(
        ws, 3,
        &format!(
            "Total  :  {total_b} batang  |  Volume : {} m³  |  Dicetak : {}",
            jumlah_teks(rows.len(), total_v),
            hari_ini().format("%d-%m-%Y")
        ),
        F::lap("DIN Light", 9.0).warna(0x444444).rata(FormatAlign::Left),
        13.0,
    )?;

    let (h_fill, s_fill, tot_fill) = (0x1E3A5F, 0x2D6A9F, 0xE0F2F1);
    let h_font = |fill: u32| F::lap("DIN Light", 9.0).tebal().warna(PUTIH).latar(fill).rata(FormatAlign::Center).bungkus().garis();
    // baris 5-6: seluruh kolom berlatar H_FILL berbingkai
    for rn in [4u32, 5] {
        for c in 0..ncols {
            tulis(ws, rn, c, V::K, &F::lap("Calibri", 11.0).latar(h_fill).garis()).map_err(e)?;
        }
    }
    for (c1, c2, lbl, fill) in [
        (0u16, 3u16, "IDENTITAS", h_fill),
        (4, 5, "KBS (Ø 20-29 cm)", s_fill),
        (6, 7, "KBB (Ø ≥ 30 cm)", s_fill),
        (8, 9, "TOTAL", h_fill),
    ] {
        gabung(ws, 4, c1, 4, c2, V::T(lbl), &h_font(fill)).map_err(e)?;
    }
    let kolom = ["Tanggal", "Customer", "No. SKSHHK", "Kelompok Jenis", "Batang", "Volume (m³)", "Batang", "Volume (m³)", "Batang", "Volume (m³)"];
    for (ci, lbl) in kolom.iter().enumerate() {
        let g = if (4..=7).contains(&ci) {
            F::lap("DIN Light", 9.0).tebal().warna(PUTIH).latar(s_fill).rata(FormatAlign::Center).bungkus().garis()
        } else {
            F::lap("DIN Light", 9.0).tebal().warna(PUTIH).latar(h_fill).rata(FormatAlign::Center).bungkus().garis()
        };
        tulis(ws, 5, ci as u16, V::T(lbl), &g).map_err(e)?;
    }
    ws.set_row_height(4, 18).map_err(e)?;
    ws.set_row_height(5, 30).map_err(e)?;
    for (ci, w) in [13.0, 28.0, 22.0, 16.0, 9.0, 13.0, 9.0, 13.0, 9.0, 13.0].iter().enumerate() {
        ws.set_column_width(ci as u16, *w).map_err(e)?;
    }

    // pengelompokan per No. SKSHHK (urutan kemunculan)
    let mut kunci_sks: Vec<String> = Vec::new();
    let mut grup: Vec<Vec<&Baris>> = Vec::new();
    for r in &rows {
        let k = {
            let t = teks(r, "no_skshhk");
            if t.is_empty() { "-".to_string() } else { t.to_string() }
        };
        match kunci_sks.iter().position(|x| *x == k) {
            Some(i) => grup[i].push(r),
            None => {
                kunci_sks.push(k);
                grup.push(vec![r]);
            }
        }
    }

    let fmt_b = "#,##0;-#,##0;\"-\"";
    let fmt_v = "#,##0.00;-#,##0.00;\"-\"";
    let fmt_kol = [fmt_b, fmt_v, fmt_b, fmt_v, fmt_b, fmt_v];
    // gaya sel: alignment menurut kolom, `sisi` = (atas, bawah) di samping kiri-kanan selalu bergaris
    let sel = |ci: usize, font: F, atas: bool, bawah: bool, penuh: bool| -> F {
        let mut g = font;
        g = if ci >= 4 { g.rata(FormatAlign::Right) } else if ci == 1 { g.rata(FormatAlign::Left) } else { g.rata(FormatAlign::Center) };
        if ci != 1 && ci < 4 {
            g = g.bungkus();
        }
        if penuh { g.garis() } else { g.sisi(true, true, atas, bawah) }
    };
    let n_font = F::lap("DIN Light", 9.0);
    let mut data_row: u32 = 6;
    let mut sub_kj: Vec<(String, ())> = Vec::new();
    for (gi, rg) in grup.iter().enumerate() {
        let sks_key = &kunci_sks[gi];
        let sks_awal = data_row;
        for (idx, r) in rg.iter().enumerate() {
            let kj = {
                let t = teks(r, "kelompok_jenis");
                if t.is_empty() { "-".to_string() } else { t.to_string() }
            };
            if !sub_kj.iter().any(|(k, _)| *k == kj) {
                sub_kj.push((kj.clone(), ()));
            }
            let vals: [Option<f64>; 6] = [
                angka(r, "batang_kbs"), angka(r, "volume_kbs"), angka(r, "batang_kbb"), angka(r, "volume_kbb"),
                angka(r, "total_batang"), angka(r, "total_volume"),
            ];
            let (atas, bawah) = (idx == 0, false);
            let tgl = if idx == 0 { teks(r, "tanggal").to_string() } else { String::new() };
            let sks_tampil = if idx == 0 { sks_key.clone() } else { String::new() };
            tulis(ws, data_row, 0, V::T(&tgl), &sel(0, n_font.clone(), atas, bawah, false)).map_err(e)?;
            tulis(ws, data_row, 1, V::T(teks(r, "customer")), &sel(1, n_font.clone(), atas, bawah, false)).map_err(e)?;
            let g3 = if idx == 0 { F::lap("DIN Light", 9.0).tebal().warna(0x0A4D8C) } else { n_font.clone() };
            tulis(ws, data_row, 2, V::T(&sks_tampil), &sel(2, g3, atas, bawah, false)).map_err(e)?;
            tulis(ws, data_row, 3, V::T(&kj), &sel(3, n_font.clone(), atas, bawah, false)).map_err(e)?;
            for (k, v) in vals.iter().enumerate() {
                let c = 4 + k;
                let g = sel(c, n_font.clone(), atas, bawah, false);
                // fz(): nol ditulis "-" (teks)
                let nol = v.map(|x| x == 0.0).unwrap_or(false);
                if nol {
                    tulis(ws, data_row, c as u16, V::T("-"), &g).map_err(e)?;
                } else if let Some(x) = v {
                    let x = if k % 2 == 1 { bulat2(*x) } else { *x };
                    tulis(ws, data_row, c as u16, V::N(x), &g).map_err(e)?;
                } else {
                    tulis(ws, data_row, c as u16, V::K, &g).map_err(e)?;
                }
            }
            ws.set_row_height(data_row, 15).map_err(e)?;
            data_row += 1;
        }
        // total per No. SKSHHK
        let sks_font = F::lap("DIN Light", 9.0).tebal().warna(0x0A3D62);
        gabung(ws, data_row, 1, data_row, 3, V::T("TOTAL"), &sel(1, sks_font.clone(), false, true, false)).map_err(e)?;
        tulis(ws, data_row, 0, V::K, &sel(0, sks_font.clone(), false, true, false)).map_err(e)?;
        for c in 4..10usize {
            let huruf = (b'A' + c as u8) as char;
            let g = sel(c, sks_font.clone(), false, true, false).angka(fmt_kol[c - 4]);
            tulis(ws, data_row, c as u16, V::R(&format!("=SUM({huruf}{}:{huruf}{})", sks_awal + 1, data_row)), &g).map_err(e)?;
        }
        ws.set_row_height(data_row, 14).map_err(e)?;
        data_row += 1;
    }

    // subtotal per kelompok jenis (SUMIF atas kolom D)
    let akhir_data = data_row; // baris data terakhir (1-based = data_row)
    let sub_awal = data_row;
    let sub_font = F::lap("DIN Light", 9.0).tebal().warna(0x1A3A5C);
    for (kj, _) in &sub_kj {
        let kj_f = kj.replace('"', "\"\"");
        tulis(ws, data_row, 0, V::K, &sel(0, sub_font.clone(), false, false, true)).map_err(e)?;
        gabung(ws, data_row, 1, data_row, 3, V::T(&format!("SUB TOTAL  {kj}")), &sel(1, sub_font.clone(), false, false, true)).map_err(e)?;
        for c in 4..10usize {
            let huruf = (b'A' + c as u8) as char;
            let g = sel(c, sub_font.clone(), false, false, true).angka(fmt_kol[c - 4]);
            tulis(ws, data_row, c as u16, V::R(&format!("=SUMIF($D$7:$D${akhir_data},\"{kj_f}\",{huruf}$7:{huruf}${akhir_data})")), &g).map_err(e)?;
        }
        ws.set_row_height(data_row, 16).map_err(e)?;
        data_row += 1;
    }

    // grand total
    let gt_font = F::lap("DIN Light", 10.0).tebal();
    tulis(ws, data_row, 0, V::K, &sel(0, gt_font.clone(), false, false, true).latar(tot_fill)).map_err(e)?;
    gabung(ws, data_row, 1, data_row, 3, V::T("GRAND TOTAL"), &sel(1, gt_font.clone(), false, false, true).latar(tot_fill).rata(FormatAlign::Center)).map_err(e)?;
    for c in 4..10usize {
        let huruf = (b'A' + c as u8) as char;
        let g = sel(c, gt_font.clone(), false, false, true).latar(tot_fill).angka(fmt_kol[c - 4]);
        if sub_kj.is_empty() {
            tulis(ws, data_row, c as u16, V::N(0.0), &g).map_err(e)?;
        } else {
            tulis(ws, data_row, c as u16, V::R(&format!("=SUM({huruf}{}:{huruf}{})", sub_awal + 1, data_row)), &g).map_err(e)?;
        }
    }
    ws.set_row_height(data_row, 18).map_err(e)?;
    let tr = data_row;

    // tanda tangan
    let hari = hari_ini();
    let tgl_ttd = format!("Kenangan, {} {} {}", hari.day(), BULAN_ID[hari.month() as usize], hari.year());
    let ttd = F::lap("DIN Light", 10.0).rata(FormatAlign::Center);
    let r_date = tr + 2;
    gabung(ws, r_date, 0, r_date, 3, V::T(&tgl_ttd), &ttd).map_err(e)?;
    ws.set_row_height(r_date, 16).map_err(e)?;
    let r_jab = r_date + 2;
    gabung(ws, r_jab, 0, r_jab, 3, V::T(&ganis_jab), &ttd).map_err(e)?;
    gabung(ws, r_jab, 6, r_jab, 9, V::T(&kasie_jab), &ttd).map_err(e)?;
    ws.set_row_height(r_jab, 16).map_err(e)?;
    for rx in r_jab + 1..r_jab + 6 {
        ws.set_row_height(rx, 15).map_err(e)?;
    }
    let r_nama = r_jab + 6;
    let garis_bawah = F::lap("DIN Light", 10.0).tebal().bawah().rata(FormatAlign::Center);
    gabung(ws, r_nama, 0, r_nama, 3, V::T(&ganis_nama), &garis_bawah).map_err(e)?;
    gabung(ws, r_nama, 6, r_nama, 9, V::T(&kasie_nama), &garis_bawah).map_err(e)?;
    ws.set_row_height(r_nama, 16).map_err(e)?;
    let mut akhir = r_nama;
    if !ganis_noreg.is_empty() {
        let r_noreg = r_nama + 1;
        gabung(ws, r_noreg, 0, r_noreg, 3, V::T(&format!("No. Reg. {ganis_noreg}")), &F::lap("DIN Light", 9.0).miring().rata(FormatAlign::Center)).map_err(e)?;
        ws.set_row_height(r_noreg, 14).map_err(e)?;
        akhir = r_noreg;
    }
    ws.set_freeze_panes(6, 0).map_err(e)?;
    cetak_penuh(ws, ncols - 1, akhir, Some((4, 5))).map_err(e)?;
    xlsx(simpan(wb).map_err(e)?, &format!("PUHH_Rekap_SKSHHK_{}.xlsx", if bulan.is_empty() { "Semua" } else { bulan }))
}

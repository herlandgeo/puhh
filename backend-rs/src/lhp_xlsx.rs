//! Ekspor Excel LHP — padanan `routes/lhp.py`: `export` (Data LHP) dan `export-stok` (Batang Utuh +
//! Potongan Bucking). Seluruh sel memakai font DIN Light (`seragamkan_font`): bawaan Calibri 11
//! menjadi DIN Light 9. Total berupa rumus `=SUM(..)`.

use crate::auth::AppState;
use crate::db::Param;
use crate::diameter::{sql_kelas_expr, sql_sortimen_expr, KELAS_ORDER};

// kelas & sortimen dari diameter aktual (kolom tersimpan bisa basi: data lama tersimpan 'KB' semua)
fn kelas_lhp() -> String {
    format!("COALESCE(NULLIF({}, ''), kelompok_diameter)", sql_kelas_expr("diameter_rata_cm"))
}
fn sortimen_lhp() -> String {
    format!("COALESCE(NULLIF({}, ''), sortimen)", sql_sortimen_expr("diameter_rata_cm"))
}
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, hari_ini, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, bulat2, galat_500, repr_float};
use axum::{
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::Value;
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhp/export", get(ekspor))
        .route("/api/lhp/export-stok", get(ekspor_stok))
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel LHP: {e}");
    galat_500()
}

pub fn dmy(sep: &str) -> String {
    hari_ini().format(&format!("%d{sep}%m{sep}%Y")).to_string()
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

/// Teks seperti `str(v or "")`: angka/tanggal diubah ke teks.
fn teks_apa(r: &Baris, k: &str) -> String {
    match r.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(x) => crate::py::str_py(x),
    }
}

/// `round(sum(...), 2)` Python dalam teks: jumlah daftar kosong adalah int 0 ("0"), selain itu float.
fn jumlah_teks(n: usize, total: f64) -> String {
    if n == 0 { "0".to_string() } else { repr_float(bulat2(total)) }
}

/// `r.get(k) or ""`: angka bukan nol tetap angka, teks tetap teks, selain itu sel kosong bergaya.
fn sel_apa(ws: &mut Worksheet, r: u32, c: u16, baris: &Baris, k: &str, g: &F) -> Result<(), XlsxError> {
    match baris.get(k) {
        Some(Value::Number(n)) if n.as_f64().is_some_and(|x| x != 0.0) => tulis(ws, r, c, V::N(n.as_f64().unwrap()), g),
        Some(Value::String(t)) if !t.is_empty() => tulis(ws, r, c, V::T(t), g),
        _ => tulis(ws, r, c, V::K, g),
    }
}

/// `id_kayu -> kontraktor` dari pengukuran (`_peta_kontraktor`).
pub async fn peta_kontraktor(s: &AppState) -> Result<HashMap<String, String>, ApiError> {
    let rows = baris(
        s,
        &Param::default(),
        "SELECT id_lhp_kayu, MAX(TRIM(kontraktor)) AS kontraktor FROM t_lhc_pengukuran
         WHERE id_lhp_kayu IS NOT NULL AND COALESCE(NULLIF(TRIM(kontraktor),''),'') <> ''
         GROUP BY id_lhp_kayu",
    )
    .await?;
    Ok(rows.iter().map(|r| (teks(r, "id_lhp_kayu").to_string(), teks(r, "kontraktor").to_string())).collect())
}

/// Kelas diameter terpilih: '10-19 cm,40-49 cm' → kelas sah saja.
pub fn kelas_terpilih(raw: &str) -> Vec<String> {
    raw.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty() && KELAS_ORDER.contains(&x.as_str())).collect()
}

const ORDER_ID: &str = "lpad(regexp_replace(id_kayu,'[^0-9]','','g')||'0',10,'0')";

fn dasar() -> F {
    F::lap("DIN Light", 9.0).garis()
}

fn status_warna(st: &str) -> Option<u32> {
    match st {
        "AKTIF" => Some(0xDCFCE7),
        "TERJUAL" => Some(0xDBEAFE),
        "DIBUCKING" => Some(0xFEF9C3),
        "VOID" => Some(0xFEE2E2),
        _ => None,
    }
}

fn file(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (axum::http::header::CONTENT_DISPOSITION, cd_lampiran(nama)),
        ],
        bytes,
    )
        .into_response())
}

/// Isi angka atau sel kosong bergaya.
fn sel_angka(ws: &mut Worksheet, r: u32, c: u16, v: Option<f64>, g: &F) -> Result<(), XlsxError> {
    match v {
        Some(n) => tulis(ws, r, c, V::N(n), g),
        None => tulis(ws, r, c, V::K, g),
    }
}

// ── export: Data LHP ────────────────────────────────────────

async fn ekspor(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let cari = arg(&a, "q").trim();
    let (blok, kelompok) = (arg(&a, "blok"), arg(&a, "kelompok"));
    let status = a.get("status").map(String::as_str).unwrap_or("AKTIF");
    let (tgl_dari, tgl_sampai) = (arg(&a, "tgl_dari"), arg(&a, "tgl_sampai"));

    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !cari.is_empty() {
        let like = p.ikat_str(&format!("%{cari}%"));
        w.push(format!("(id_kayu ILIKE {like} OR jenis ILIKE {like} OR petak ILIKE {like})"));
    }
    if !blok.is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(kelompok)));
    }
    if !status.is_empty() && status != "semua" {
        w.push(format!("status_baris={}::text::status_batang", p.ikat_str(&status.to_uppercase())));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("tanggal_lhp>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        w.push(format!("tanggal_lhp<={}::date", p.ikat_str(tgl_sampai)));
    }
    let mut rows = baris(
        &s,
        &p,
        &format!(
            "SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak, jenis, kelompok_jenis, no_pohon, panjang_m,
                    diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                    {KEL} AS kelompok_diameter, {SORT} AS sortimen, kontraktor, no_lhp, tanggal_lhp::text AS tanggal_lhp,
                    status_baris::text AS status_baris, keterangan, created_at
             FROM t_lhp_batang WHERE {} ORDER BY kode_blok, {ORDER_ID}, id_kayu",
            w.join(" AND "),
            KEL = kelas_lhp(),
            SORT = sortimen_lhp(),
        ),
    )
    .await?;
    let peta = peta_kontraktor(&s).await?;
    for r in rows.iter_mut() {
        if teks(r, "kontraktor").trim().is_empty() {
            let k = peta.get(teks(r, "id_kayu")).cloned().unwrap_or_default();
            r.insert("kontraktor".into(), Value::String(k));
        }
    }

    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Data LHP").map_err(e)?;
    margin_bawaan(ws);
    let mut bagian: Vec<String> = Vec::new();
    for (v, k) in [(tgl_dari, "Dari"), (tgl_sampai, "Sampai")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    if !status.is_empty() && status != "semua" {
        bagian.push(format!("Status: {}", status.to_uppercase()));
    }
    for (v, k) in [(kelompok, "Kelompok"), (blok, "Blok")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    let info = if bagian.is_empty() { "Semua data".to_string() } else { bagian.join("  |  ") };
    gabung(ws, 0, 0, 0, 23, V::T("DATA LHP - PUHH&IN"), &F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F)).map_err(e)?;
    gabung(ws, 1, 0, 1, 23, V::T(&format!("Dicetak: {}  |  Filter: {info}", dmy("-"))), &F::lap("DIN Light", 9.0).miring().warna(0x666666)).map_err(e)?;
    gabung(ws, 2, 0, 2, 23, V::T(&format!("Total: {} batang", rows.len())), &F::lap("DIN Light", 9.0).warna(0x444444)).map_err(e)?;
    ws.set_row_height(0, 20).map_err(e)?;

    let headers = [
        "No", "ID Batang", "ID Barcode", "Tahun", "Blok", "Petak", "Jenis", "Kel. Jenis", "No. Pohon", "Panjang (m)",
        "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)", "Volume (m³)", "GR", "%GR", "Vol GR", "Kel. Diameter", "Sortimen",
        "Kontraktor", "No. LHP", "Tgl LHP", "Status", "Keterangan",
    ];
    let hdr = F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).bungkus().garis();
    for (c, h) in headers.iter().enumerate() {
        tulis(ws, 4, c as u16, V::T(h), &hdr).map_err(e)?;
    }
    ws.set_row_height(4, 28).map_err(e)?;

    let (kanan, tengah) = (dasar().rata(FormatAlign::Right), dasar().rata(FormatAlign::Center));
    for (i, r) in rows.iter().enumerate() {
        let rn = 5 + i as u32;
        let st = teks(r, "status_baris");
        tulis(ws, rn, 0, V::N((i + 1) as f64), &tengah).map_err(e)?;
        tulis(ws, rn, 1, V::T(teks(r, "id_kayu")), &F::lap("DIN Light", 9.0).tebal().warna(0x0A7566).garis()).map_err(e)?;
        tulis(ws, rn, 2, V::T(teks(r, "id_barcode")), &dasar()).map_err(e)?;
        sel_angka(ws, rn, 3, angka(r, "tahun_produksi"), &tengah).map_err(e)?;
        for (k, c) in [("kode_blok", 4u16), ("petak", 5), ("jenis", 6), ("kelompok_jenis", 7)] {
            tulis(ws, rn, c, V::T(teks(r, k)), &dasar()).map_err(e)?;
        }
        sel_apa(ws, rn, 8, r, "no_pohon", &tengah).map_err(e)?;
        for (k, c) in [("panjang_m", 9u16), ("diameter_pangkal_cm", 10), ("diameter_ujung_cm", 11), ("diameter_rata_cm", 12)] {
            sel_angka(ws, rn, c, angka(r, k), &kanan).map_err(e)?;
        }
        sel_angka(ws, rn, 13, angka(r, "volume_m3"), &F::lap("DIN Light", 9.0).tebal().garis().rata(FormatAlign::Right)).map_err(e)?;
        for (k, c) in [("gr", 14u16), ("pct_gr", 15), ("vol_gr", 16)] {
            sel_angka(ws, rn, c, angka(r, k), &kanan).map_err(e)?;
        }
        for (k, c) in [("kelompok_diameter", 17u16), ("sortimen", 18), ("kontraktor", 19), ("no_lhp", 20), ("tanggal_lhp", 21)] {
            tulis(ws, rn, c, V::T(&teks_apa(r, k)), &dasar()).map_err(e)?;
        }
        match status_warna(st) {
            Some(wr) => tulis(ws, rn, 22, V::T(st), &tengah.clone().latar(wr)).map_err(e)?,
            None => tulis(ws, rn, 22, V::T(st), &tengah).map_err(e)?,
        }
        tulis(ws, rn, 23, V::T(teks(r, "keterangan")), &dasar()).map_err(e)?;
    }
    // total: rumus SUM atas kolom volume
    let tr = 5 + rows.len() as u32;
    let tot = F::lap("DIN Light", 9.0).latar(0xE0F2F1).garis();
    for c in 0..headers.len() as u16 {
        tulis(ws, tr, c, V::K, &tot).map_err(e)?;
    }
    let tebal = F::lap("DIN Light", 9.0).tebal().latar(0xE0F2F1).garis();
    tulis(ws, tr, 0, V::T("TOTAL"), &tebal).map_err(e)?;
    if rows.is_empty() {
        tulis(ws, tr, 13, V::N(0.0), &tebal).map_err(e)?;
    } else {
        tulis(ws, tr, 13, V::R(&format!("=SUM(N6:N{tr})")), &tebal).map_err(e)?;
    }
    for (i, w) in [5.0, 16.0, 18.0, 7.0, 24.0, 8.0, 18.0, 12.0, 10.0, 11.0, 13.0, 11.0, 11.0, 12.0, 8.0, 7.0, 10.0, 14.0, 10.0, 16.0, 16.0, 13.0, 12.0, 22.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(5, 0).map_err(e)?;
    file(simpan(wb).map_err(e)?, &format!("PUHH_Data_LHP_{}.xlsx", hari_ini().format("%Y%m%d")))
}

// ── export-stok: Batang Utuh + Potongan Bucking ─────────────

async fn ekspor_stok(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (blok, kelompok) = (arg(&a, "blok"), arg(&a, "kelompok"));
    let kel_list = kelas_terpilih(arg(&a, "kelompok_diameter"));
    let (no_lhp, bulan) = (arg(&a, "no_lhp"), arg(&a, "bulan"));
    let (tgl_dari, tgl_sampai) = (arg(&a, "tgl_dari"), arg(&a, "tgl_sampai"));

    // batang utuh
    let mut pb = Param::default();
    let mut wb_c = vec!["status_baris='AKTIF'".to_string()];
    if !blok.is_empty() {
        wb_c.push(format!("kode_blok={}", pb.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        wb_c.push(format!("kelompok_jenis={}", pb.ikat_str(kelompok)));
    }
    if !kel_list.is_empty() {
        let ph: Vec<String> = kel_list.iter().map(|k| pb.ikat_str(k)).collect();
        wb_c.push(format!("({}) IN ({})", sql_kelas_expr("diameter_rata_cm"), ph.join(",")));
    }
    if !no_lhp.is_empty() {
        wb_c.push(format!("no_lhp={}", pb.ikat_str(no_lhp)));
    }
    if !bulan.is_empty() {
        wb_c.push(format!("TO_CHAR(tanggal_lhp,'YYYY-MM')={}", pb.ikat_str(bulan)));
    }
    if !tgl_dari.is_empty() {
        wb_c.push(format!("tanggal_lhp>={}::date", pb.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        wb_c.push(format!("tanggal_lhp<={}::date", pb.ikat_str(tgl_sampai)));
    }
    // potongan
    let mut pp = Param::default();
    let mut wp_c = vec!["b.status='AKTIF'".to_string()];
    if !blok.is_empty() {
        wp_c.push(format!("l.kode_blok={}", pp.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        wp_c.push(format!("l.kelompok_jenis={}", pp.ikat_str(kelompok)));
    }
    if !kel_list.is_empty() {
        let ph: Vec<String> = kel_list.iter().map(|k| pp.ikat_str(k)).collect();
        wp_c.push(format!("({}) IN ({})", sql_kelas_expr("b.diameter_rata_cm"), ph.join(",")));
    }
    if !no_lhp.is_empty() {
        wp_c.push(format!("l.no_lhp={}", pp.ikat_str(no_lhp)));
    }
    if !bulan.is_empty() {
        wp_c.push(format!("TO_CHAR(b.tanggal_bucking,'YYYY-MM')={}", pp.ikat_str(bulan)));
    }
    if !tgl_dari.is_empty() {
        wp_c.push(format!("b.tanggal_bucking>={}::date", pp.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        wp_c.push(format!("b.tanggal_bucking<={}::date", pp.ikat_str(tgl_sampai)));
    }
    let mut batang = baris(
        &s,
        &pb,
        &format!(
            "SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, petak, jenis, kelompok_jenis, no_pohon, panjang_m,
                    diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, gr, pct_gr, vol_gr,
                    {KEL} AS kelompok_diameter, {SORT} AS sortimen, kontraktor, no_lhp, tanggal_lhp::text AS tanggal_lhp,
                    status_baris::text AS status_baris, keterangan
             FROM t_lhp_batang WHERE {} ORDER BY kode_blok, {ORDER_ID}, id_kayu",
            wb_c.join(" AND "),
            KEL = kelas_lhp(),
            SORT = sortimen_lhp(),
        ),
    )
    .await?;
    let mut potongan = baris(
        &s,
        &pp,
        &format!(
            "SELECT b.id_potongan, b.id_barcode_potongan, b.id_batang_induk, b.no_urut_potongan, b.panjang_m,
                    b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm, b.volume_m3, b.status::text AS status,
                    b.tanggal_bucking::text AS tanggal_bucking, b.keterangan, l.jenis, l.kelompok_jenis, l.kode_blok, l.petak,
                    l.no_lhp, l.no_pohon, COALESCE(NULLIF({}, ''), l.kelompok_diameter) AS kelompok_diameter, l.id_barcode AS barcode_induk
             FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
             WHERE {} ORDER BY b.id_batang_induk, b.no_urut_potongan",
            sql_kelas_expr("b.diameter_rata_cm"),
            wp_c.join(" AND ")
        ),
    )
    .await?;
    let peta = peta_kontraktor(&s).await?;
    for r in batang.iter_mut() {
        if teks(r, "kontraktor").trim().is_empty() {
            let k = peta.get(teks(r, "id_kayu")).cloned().unwrap_or_default();
            r.insert("kontraktor".into(), Value::String(k));
        }
    }
    for r in potongan.iter_mut() {
        let k = peta.get(teks(r, "id_batang_induk")).cloned().unwrap_or_default();
        r.insert("kontraktor".into(), Value::String(k));
    }

    let mut bagian: Vec<String> = Vec::new();
    for (v, k) in [(tgl_dari, "Dari"), (tgl_sampai, "Sampai"), (bulan, "Bulan"), (kelompok, "Kelompok"), (blok, "Blok")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    let info = if bagian.is_empty() { "Semua data".to_string() } else { bagian.join("  |  ") };

    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let hdr = F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).garis();
    let (kanan, tengah) = (dasar().rata(FormatAlign::Right), dasar().rata(FormatAlign::Center));

    let kop = |ws: &mut Worksheet, ncols: u16, judul: &str, total: &str| -> Result<(), XlsxError> {
        let baris_kop: Vec<(String, u32, F, FormatAlign, f64)> = vec![
            ("PT. ITCI KARTIKA UTAMA".to_string(), 0x1E3A5F, F::lap("DIN Light", 12.0).tebal().warna(0xFFFFFF), FormatAlign::Center, 22.0),
            (judul.to_string(), 0x1E3A5F, F::lap("DIN Light", 11.0).tebal().warna(0xFFFFFF), FormatAlign::Center, 18.0),
            (format!("Filter  :  {info}"), 0x2D5F8A, F::lap("DIN Light", 9.0).warna(0xFFFFFF), FormatAlign::Left, 14.0),
            (format!("Total  :  {total}  |  Dicetak : {}", dmy("-")), 0x2D5F8A, F::lap("DIN Light", 9.0).warna(0xFFFFFF), FormatAlign::Left, 13.0),
        ];
        for (i, (t, w, f, h, tg)) in baris_kop.into_iter().enumerate() {
            gabung(ws, i as u32, 0, i as u32, ncols - 1, V::T(&t), &f.latar(w).rata(h))?;
            ws.set_row_height(i as u32, tg)?;
        }
        Ok(())
    };

    // ── sheet 1: batang utuh ──
    let ws1 = wb.add_worksheet();
    ws1.set_name("Batang Utuh").map_err(e)?;
    margin_bawaan(ws1);
    let tv1: f64 = batang.iter().map(|r| angka(r, "volume_m3").unwrap_or(0.0)).sum();
    kop(ws1, 24, "LAPORAN STOK KAYU BULAT - BATANG UTUH", &format!("{} batang  |  Volume : {} m³", batang.len(), jumlah_teks(batang.len(), tv1))).map_err(e)?;
    let hdr1 = [
        "No", "ID Batang", "ID Barcode", "Tahun", "Blok", "Petak", "Jenis", "Kel. Jenis", "No. Pohon", "Panjang (m)", "D.Pangkal (cm)",
        "D.Ujung (cm)", "D.Rata (cm)", "Volume (m³)", "GR", "%GR", "Vol GR", "Kel. Diameter", "Sortimen", "Kontraktor", "No. LHP",
        "Tgl LHP", "Status", "Keterangan",
    ];
    for (c, h) in hdr1.iter().enumerate() {
        tulis(ws1, 4, c as u16, V::T(h), &hdr).map_err(e)?;
    }
    ws1.set_row_height(4, 28).map_err(e)?;
    for (i, r) in batang.iter().enumerate() {
        let rn = 5 + i as u32;
        let st = teks(r, "status_baris");
        tulis(ws1, rn, 0, V::N((i + 1) as f64), &tengah).map_err(e)?;
        tulis(ws1, rn, 1, V::T(teks(r, "id_kayu")), &F::lap("DIN Light", 9.0).tebal().warna(0x0A7566).garis()).map_err(e)?;
        tulis(ws1, rn, 2, V::T(teks(r, "id_barcode")), &dasar()).map_err(e)?;
        sel_angka(ws1, rn, 3, angka(r, "tahun_produksi"), &tengah).map_err(e)?;
        for (k, c) in [("kode_blok", 4u16), ("petak", 5), ("jenis", 6), ("kelompok_jenis", 7)] {
            tulis(ws1, rn, c, V::T(teks(r, k)), &dasar()).map_err(e)?;
        }
        sel_apa(ws1, rn, 8, r, "no_pohon", &tengah).map_err(e)?;
        for (k, c) in [("panjang_m", 9u16), ("diameter_pangkal_cm", 10), ("diameter_ujung_cm", 11), ("diameter_rata_cm", 12)] {
            sel_angka(ws1, rn, c, angka(r, k), &kanan).map_err(e)?;
        }
        sel_angka(ws1, rn, 13, angka(r, "volume_m3"), &F::lap("DIN Light", 9.0).tebal().garis().rata(FormatAlign::Right)).map_err(e)?;
        for (k, c) in [("gr", 14u16), ("pct_gr", 15), ("vol_gr", 16)] {
            sel_angka(ws1, rn, c, angka(r, k), &kanan).map_err(e)?;
        }
        for (k, c) in [("kelompok_diameter", 17u16), ("sortimen", 18), ("kontraktor", 19), ("no_lhp", 20), ("tanggal_lhp", 21)] {
            tulis(ws1, rn, c, V::T(&teks_apa(r, k)), &dasar()).map_err(e)?;
        }
        match status_warna(st) {
            Some(wr) => tulis(ws1, rn, 22, V::T(st), &tengah.clone().latar(wr)).map_err(e)?,
            None => tulis(ws1, rn, 22, V::T(st), &tengah).map_err(e)?,
        }
        tulis(ws1, rn, 23, V::T(teks(r, "keterangan")), &dasar()).map_err(e)?;
    }
    let tr1 = 5 + batang.len() as u32;
    let tot = F::lap("DIN Light", 9.0).latar(0xE0F2F1).garis();
    for c in 0..24u16 {
        tulis(ws1, tr1, c, V::K, &tot).map_err(e)?;
    }
    let tebal = F::lap("DIN Light", 9.0).tebal().latar(0xE0F2F1).garis();
    tulis(ws1, tr1, 0, V::T("TOTAL"), &tebal).map_err(e)?;
    if batang.is_empty() {
        tulis(ws1, tr1, 13, V::N(0.0), &tebal).map_err(e)?;
    } else {
        tulis(ws1, tr1, 13, V::R(&format!("=SUM(N6:N{tr1})")), &tebal).map_err(e)?;
    }
    for (i, w) in [5.0, 16.0, 18.0, 7.0, 24.0, 8.0, 18.0, 12.0, 10.0, 11.0, 13.0, 11.0, 11.0, 12.0, 8.0, 7.0, 10.0, 14.0, 10.0, 16.0, 18.0, 13.0, 12.0, 22.0].iter().enumerate() {
        ws1.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws1.set_freeze_panes(5, 0).map_err(e)?;

    // ── sheet 2: potongan bucking ──
    let ws2 = wb.add_worksheet();
    ws2.set_name("Potongan Bucking").map_err(e)?;
    margin_bawaan(ws2);
    let tv2: f64 = potongan.iter().map(|r| angka(r, "volume_m3").unwrap_or(0.0)).sum();
    kop(ws2, 21, "LAPORAN STOK KAYU BULAT - POTONGAN BUCKING", &format!("{} potongan  |  Volume : {} m³", potongan.len(), jumlah_teks(potongan.len(), tv2))).map_err(e)?;
    let hdr2 = [
        "No", "ID Potongan", "ID Barcode", "No. Urut", "Batang Induk", "No. LHP", "Blok", "Petak", "Jenis", "Kel. Jenis", "No. Pohon",
        "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)", "Volume (m³)", "Kel. Diameter", "Status", "Tgl Bucking",
        "Keterangan", "Kontraktor",
    ];
    for (c, h) in hdr2.iter().enumerate() {
        tulis(ws2, 4, c as u16, V::T(h), &hdr).map_err(e)?;
    }
    ws2.set_row_height(4, 28).map_err(e)?;
    for (i, r) in potongan.iter().enumerate() {
        let rn = 5 + i as u32;
        tulis(ws2, rn, 0, V::N((i + 1) as f64), &tengah).map_err(e)?;
        tulis(ws2, rn, 1, V::T(teks(r, "id_potongan")), &F::lap("DIN Light", 9.0).tebal().warna(0x0A7566).garis()).map_err(e)?;
        tulis(ws2, rn, 2, V::T(teks(r, "id_barcode_potongan")), &dasar()).map_err(e)?;
        sel_angka(ws2, rn, 3, angka(r, "no_urut_potongan"), &tengah).map_err(e)?;
        for (k, c) in [("id_batang_induk", 4u16), ("no_lhp", 5), ("kode_blok", 6), ("petak", 7), ("jenis", 8), ("kelompok_jenis", 9)] {
            tulis(ws2, rn, c, V::T(teks(r, k)), &dasar()).map_err(e)?;
        }
        sel_apa(ws2, rn, 10, r, "no_pohon", &dasar()).map_err(e)?;
        for (k, c) in [("panjang_m", 11u16), ("diameter_pangkal_cm", 12), ("diameter_ujung_cm", 13), ("diameter_rata_cm", 14)] {
            sel_angka(ws2, rn, c, angka(r, k), &kanan).map_err(e)?;
        }
        sel_angka(ws2, rn, 15, angka(r, "volume_m3"), &F::lap("DIN Light", 9.0).tebal().garis().rata(FormatAlign::Right)).map_err(e)?;
        tulis(ws2, rn, 16, V::T(teks(r, "kelompok_diameter")), &dasar()).map_err(e)?;
        tulis(ws2, rn, 17, V::T(teks(r, "status")), &tengah).map_err(e)?;
        tulis(ws2, rn, 18, V::T(teks(r, "tanggal_bucking")), &dasar()).map_err(e)?;
        tulis(ws2, rn, 19, V::T(teks(r, "keterangan")), &dasar()).map_err(e)?;
        tulis(ws2, rn, 20, V::T(teks(r, "kontraktor")), &dasar()).map_err(e)?;
    }
    let tr2 = 5 + potongan.len() as u32;
    for c in 0..21u16 {
        tulis(ws2, tr2, c, V::K, &tot).map_err(e)?;
    }
    tulis(ws2, tr2, 0, V::T("TOTAL"), &tebal).map_err(e)?;
    if potongan.is_empty() {
        tulis(ws2, tr2, 15, V::N(0.0), &tebal).map_err(e)?;
    } else {
        tulis(ws2, tr2, 15, V::R(&format!("=SUM(P6:P{tr2})")), &tebal).map_err(e)?;
    }
    for (i, w) in [5.0, 18.0, 18.0, 8.0, 16.0, 16.0, 24.0, 8.0, 18.0, 12.0, 10.0, 10.0, 13.0, 13.0, 12.0, 12.0, 13.0, 10.0, 13.0, 22.0, 26.0].iter().enumerate() {
        ws2.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws2.set_freeze_panes(5, 0).map_err(e)?;
    file(simpan(wb).map_err(e)?, &format!("PUHH_Stok_Kayu_{}.xlsx", hari_ini().format("%Y%m%d")))
}

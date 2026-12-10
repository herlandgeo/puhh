//! Ekspor Excel LHP bagian rekap — padanan `routes/lhp.py` (`export_rekap_kontraktor`,
//! `export_rekap_daftar`, `template_lhp`) dan `services/rekap_kontraktor_service.py`.
//! Semua total berupa rumus Excel (`SUM`, `SUMIF`, `SUMIFS`).

use crate::auth::AppState;
use crate::db::Param;
use crate::diameter::{sql_kelas_expr, KELAS_ORDER};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::lhp_xlsx::{dmy, kelas_terpilih};
use crate::py::{arg, bulat2, galat_500, repr_float};
use crate::urutan::sql_urut_sortimen_lhp;
use axum::{
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
    Router,
};
use chrono::Datelike;
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::Value;
use std::collections::BTreeMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/lhp/export-rekap-kontraktor", get(rekap_kontraktor))
        .route("/api/lhp/export-rekap-daftar", get(rekap_daftar))
        .route("/api/lhp/template", get(templat))
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel rekap LHP: {e}");
    galat_500()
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

fn teks<'a>(r: &'a Baris, k: &str) -> &'a str {
    r.get(k).and_then(Value::as_str).unwrap_or("")
}

fn angka(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

fn huruf(kol: u16) -> String {
    // kolom 1-based → huruf (A..Z, AA..)
    let mut n = kol as u32;
    let mut s = String::new();
    while n > 0 {
        let m = ((n - 1) % 26) as u8;
        s.insert(0, (b'A' + m) as char);
        n = (n - 1) / 26;
    }
    s
}

// ═══ templat LHP ═════════════════════════════════════════════

async fn templat(_u: AuthUser) -> Hasil {
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Data LHP").map_err(e)?;
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("TEMPLATE DATA LHP - PT. ITCI Kartika Utama"), &F::new("DIN Light", 12.0).tebal()).map_err(e)?;
    ws.set_row_height(0, 15.6).map_err(e)?;
    tulis(
        ws, 1, 0,
        V::T("Isi ID Batang dari Data Pengukuran · No. LHP · Tanggal LHP · Sisa data otomatis diambil dari Data Pengukuran"),
        &F::new("DIN Light", 9.0).miring(),
    )
    .map_err(e)?;
    let hdr = F::new("DIN Light", 11.0).tebal().warna(0xFFFFFF).latar(0x1E4976).rata(FormatAlign::Center);
    for (i, (h, w)) in [("ID Batang", 18.0), ("No. LHP", 30.0), ("Tanggal LHP", 11.21875)].iter().enumerate() {
        tulis(ws, 3, i as u16, V::T(h), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    file(simpan(wb).map_err(e)?, "PUHH_Template_LHP.xlsx")
}

// ═══ rekap stok per kontraktor × kelas diameter ══════════════

const NAVY: u32 = 0x1E3A5F;
const BIRU_SUB: u32 = 0x2D6A9F;
const KUNING: u32 = 0xFFF2CC;
const BIRU_MD: u32 = 0xDDEBF7;
const HIJAU: u32 = 0xE2EFDA;
const HIJAU_TT: u32 = 0x1F6F5C;
const HIJAU_MD: u32 = 0xEAF3EF;
const FMT_BTG: &str = "#,##0;-#,##0;\"-\"";
const FMT_VOL: &str = "#,##0.00;-#,##0.00;\"-\"";

const COL_KELOMPOK: u16 = 3;
const COL_JENIS: u16 = 4;
const COL_KELAS_0: u16 = 5;
const COL_TOT_BTG: u16 = COL_KELAS_0 + 12;
const COL_TOT_VOL: u16 = COL_TOT_BTG + 1;
const NCOL: u16 = COL_TOT_VOL;
const COL_K_KTR: u16 = COL_TOT_VOL + 1;
const COL_K_KEL: u16 = COL_K_KTR + 1;
const COL_K_TIPE: u16 = COL_K_KEL + 1;

/// Sel gaya `_c`: DIN Light, rata vertikal tengah, garis tipis hitam.
#[allow(clippy::too_many_arguments)]
fn sel(
    ws: &mut Worksheet, r1: u32, col: u16, v: V, tebal: bool, ukuran: f64, rata: FormatAlign, fill: Option<u32>,
    fmt: Option<&'static str>, warna: Option<u32>, bungkus: bool, indent: u8, atas_sedang: bool,
) -> Result<(), XlsxError> {
    let mut g = F::lap("DIN Light", ukuran).garis_warna(0x000000).rata(rata);
    if tebal {
        g = g.tebal();
    }
    if let Some(f) = fill {
        g = g.latar(f);
    }
    if let Some(f) = fmt {
        g = g.angka(f);
    }
    if let Some(w) = warna {
        g = g.warna(w);
    }
    if bungkus {
        g = g.bungkus();
    }
    if indent > 0 {
        g = g.indent(indent);
    }
    if atas_sedang {
        g = g.atas_sedang();
    }
    tulis(ws, r1 - 1, col - 1, v, &g)
}

/// Urutan tulis: rincian jenis → Sub Total kelompok → Jumlah kontraktor (total di BAWAH rinciannya).
enum Jenis {
    Jumlah { kontraktor: String },
    Sub { kontraktor: String, lbl: String },
    /// `no` = nomor kontraktor, hanya di baris pertama kontraktornya; `kel_awal` = baris pertama kelompok.
    Detail { no: Option<usize>, kel_awal: bool, kontraktor: String, lbl: String, jenis: String, kelas: Vec<(i64, f64)> },
}

fn lbl_kelompok(k: &str) -> String {
    match k {
        "Meranti" => "Meranti".into(),
        "RC" => "Rimba Campuran".into(),
        "KI" => "Kayu Indah".into(),
        "-" => "Tidak dicatat".into(),
        x => x.to_string(),
    }
}

fn urut_kelompok(k: &str) -> usize {
    ["Meranti", "RC", "KI", "-"].iter().position(|x| *x == k).unwrap_or(99)
}

/// `susun` + urutan penulisan: kontraktor → kelompok → jenis (banyak batang menurun, lalu nama).
fn susun(rows: &[Baris]) -> Vec<Jenis> {
    type PerKelas = BTreeMap<String, (i64, f64)>;
    let mut data: BTreeMap<String, BTreeMap<String, BTreeMap<String, PerKelas>>> = BTreeMap::new();
    for r in rows {
        let ambil = |k: &str, bawaan: &str| {
            let t = teks(r, k);
            if t.is_empty() { bawaan.to_string() } else { t.to_string() }
        };
        let (k, kj, jn) = (ambil("kontraktor", "(Tidak dicatat)"), ambil("kelompok_jenis", "-"), ambil("jenis", "(Tidak dicatat)"));
        let sel = data.entry(k).or_default().entry(kj).or_default().entry(jn).or_default().entry(teks(r, "kelas_diameter").to_string()).or_insert((0, 0.0));
        sel.0 += r.get("batang").and_then(Value::as_i64).unwrap_or(0);
        sel.1 = bulat2(sel.1 + angka(r, "volume"));
    }
    let mut keluar = Vec::new();
    for (no, (kontraktor, kelompok)) in data.into_iter().enumerate() {
        let mut nomor = Some(no + 1);
        let mut urut_kj: Vec<(&String, &BTreeMap<String, PerKelas>)> = kelompok.iter().collect();
        urut_kj.sort_by(|a, b| (urut_kelompok(a.0), a.0).cmp(&(urut_kelompok(b.0), b.0)));
        for (kj, jenis_map) in urut_kj {
            let lbl = lbl_kelompok(kj);
            let mut kel_awal = true;
            let mut urut_jn: Vec<(&String, &PerKelas)> = jenis_map.iter().collect();
            urut_jn.sort_by(|a, b| {
                let (ba, bb): (i64, i64) = (a.1.values().map(|x| x.0).sum(), b.1.values().map(|x| x.0).sum());
                (-ba, a.0).cmp(&(-bb, b.0))
            });
            for (jn, per_kelas) in urut_jn {
                let kelas: Vec<(i64, f64)> = KELAS_ORDER.iter().map(|k| per_kelas.get(*k).copied().unwrap_or((0, 0.0))).collect();
                keluar.push(Jenis::Detail { no: nomor.take(), kel_awal, kontraktor: kontraktor.clone(), lbl: lbl.clone(), jenis: jn.clone(), kelas });
                kel_awal = false;
            }
            keluar.push(Jenis::Sub { kontraktor: kontraktor.clone(), lbl: lbl.clone() });
        }
        keluar.push(Jenis::Jumlah { kontraktor: kontraktor.clone() });
    }
    keluar
}

async fn rekap_kontraktor(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (blok, kelompok) = (arg(&a, "blok"), arg(&a, "kelompok"));
    let kel_list = kelas_terpilih(arg(&a, "kelompok_diameter"));
    let (no_lhp, bulan) = (arg(&a, "no_lhp"), arg(&a, "bulan"));
    let (tgl_dari, tgl_sampai) = (arg(&a, "tgl_dari"), arg(&a, "tgl_sampai"));

    let mut p = Param::default();
    let mut wb_l = vec!["l.status_baris='AKTIF'".to_string()];
    if !blok.is_empty() {
        wb_l.push(format!("l.kode_blok={}", p.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        wb_l.push(format!("l.kelompok_jenis={}", p.ikat_str(kelompok)));
    }
    if !kel_list.is_empty() {
        let ph: Vec<String> = kel_list.iter().map(|k| p.ikat_str(k)).collect();
        wb_l.push(format!("({}) IN ({})", sql_kelas_expr("l.diameter_rata_cm"), ph.join(",")));
    }
    if !no_lhp.is_empty() {
        wb_l.push(format!("l.no_lhp={}", p.ikat_str(no_lhp)));
    }
    if !bulan.is_empty() {
        wb_l.push(format!("TO_CHAR(l.tanggal_lhp,'YYYY-MM')={}", p.ikat_str(bulan)));
    }
    if !tgl_dari.is_empty() {
        wb_l.push(format!("l.tanggal_lhp>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        wb_l.push(format!("l.tanggal_lhp<={}::date", p.ikat_str(tgl_sampai)));
    }
    let mut wp = vec!["b.status='AKTIF'".to_string()];
    if !blok.is_empty() {
        wp.push(format!("l.kode_blok={}", p.ikat_str(blok)));
    }
    if !kelompok.is_empty() {
        wp.push(format!("l.kelompok_jenis={}", p.ikat_str(kelompok)));
    }
    if !kel_list.is_empty() {
        let ph: Vec<String> = kel_list.iter().map(|k| p.ikat_str(k)).collect();
        wp.push(format!("({}) IN ({})", sql_kelas_expr("b.diameter_rata_cm"), ph.join(",")));
    }
    if !no_lhp.is_empty() {
        wp.push(format!("l.no_lhp={}", p.ikat_str(no_lhp)));
    }
    if !bulan.is_empty() {
        wp.push(format!("TO_CHAR(b.tanggal_bucking,'YYYY-MM')={}", p.ikat_str(bulan)));
    }
    if !tgl_dari.is_empty() {
        wp.push(format!("b.tanggal_bucking>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        wp.push(format!("b.tanggal_bucking<={}::date", p.ikat_str(tgl_sampai)));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT kontraktor, kelompok_jenis, jenis, kelas_diameter, SUM(cnt)::int AS batang, SUM(vol)::float AS volume
             FROM (
                SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                       COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                       COALESCE(NULLIF(TRIM(l.jenis),''), '(Tidak dicatat)') AS jenis,
                       ({}) AS kelas_diameter, COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol
                FROM t_lhp_batang l LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
                WHERE {} GROUP BY 1, 2, 3, 4
                UNION ALL
                SELECT COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                       COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-') AS kelompok_jenis,
                       COALESCE(NULLIF(TRIM(l.jenis),''), '(Tidak dicatat)') AS jenis,
                       ({}) AS kelas_diameter, COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol
                FROM t_bucking b
                LEFT JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
                WHERE {} GROUP BY 1, 2, 3, 4
             ) x
             GROUP BY kontraktor, kelompok_jenis, jenis, kelas_diameter
             ORDER BY kontraktor, kelompok_jenis, jenis, kelas_diameter",
            sql_kelas_expr("l.diameter_rata_cm"),
            wb_l.join(" AND "),
            sql_kelas_expr("b.diameter_rata_cm"),
            wp.join(" AND ")
        ),
    )
    .await?;

    let mut bagian: Vec<String> = Vec::new();
    for (v, k) in [(blok, "Blok"), (kelompok, "Kelompok")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    if !kel_list.is_empty() {
        bagian.push(format!("Kelas: {}", kel_list.join(", ")));
    }
    for (v, k) in [(no_lhp, "No. LHP"), (bulan, "Bulan"), (tgl_dari, "Dari"), (tgl_sampai, "Sampai")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    let info = if bagian.is_empty() { "Semua data".to_string() } else { bagian.join("  |  ") };
    let bytes = tulis_rekap_kontraktor(&susun(&rows), &info).map_err(galat_xlsx)?;
    file(bytes, &format!("PUHH_Rekap_Kontraktor_Kelas_Diameter_{}.xlsx", hari_ini().format("%Y%m%d")))
}

fn tulis_rekap_kontraktor(daftar: &[Jenis], info_filter: &str) -> Result<Vec<u8>, XlsxError> {
    use FormatAlign::{Center, Left, Right};
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rekap Kontraktor")?;
    margin_bawaan(ws);
    ws.set_screen_gridlines(false);

    // judul (merge dulu, lalu isi seperti _c lalu merge)
    let judul = |ws: &mut Worksheet, r: u32, teks_: &str, tebal: bool, ukuran: f64, rata: FormatAlign, fill: Option<u32>, warna: u32| -> Result<(), XlsxError> {
        let mut g = F::lap("DIN Light", ukuran).garis_warna(0x000000).rata(rata).warna(warna);
        if tebal {
            g = g.tebal();
        }
        if let Some(f) = fill {
            g = g.latar(f);
        }
        gabung(ws, r - 1, 0, r - 1, NCOL - 1, V::T(teks_), &g)
    };
    judul(ws, 1, "REKAP STOK KAYU BULAT PER KONTRAKTOR & KELAS DIAMETER", true, 12.0, Center, Some(NAVY), 0xFFFFFF)?;
    judul(
        ws, 2,
        "PT. ITCI KARTIKA UTAMA  |  Rincian per Kelompok Jenis & Jenis Kayu (batang utuh + potongan bucking)",
        true, 10.0, Center, Some(BIRU_SUB), 0xFFFFFF,
    )?;
    judul(ws, 3, &format!("Dicetak: {}  |  Filter: {info_filter}", dmy("-")), false, 8.0, Right, None, 0x666666)?;
    ws.set_row_height(0, 20)?;

    // kepala kolom (baris 5-6, 1-based)
    ws.set_row_height(4, 24)?;
    ws.set_row_height(5, 24)?;
    for (col, t) in [(1u16, "No"), (2, "Kontraktor"), (COL_KELOMPOK, "Kelompok Jenis"), (COL_JENIS, "Jenis Kayu")] {
        let g = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(NAVY).rata(Center).bungkus().garis_warna(0x000000);
        gabung(ws, 4, col - 1, 5, col - 1, V::T(t), &g)?;
    }
    for (i, kelas) in KELAS_ORDER.iter().enumerate() {
        let ca = COL_KELAS_0 + (i as u16) * 2;
        let g = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(NAVY).rata(Center).bungkus().garis_warna(0x000000);
        gabung(ws, 4, ca - 1, 4, ca, V::T(kelas), &g)?;
        let g2 = F::lap("DIN Light", 8.0).tebal().warna(0xFFFFFF).latar(BIRU_SUB).rata(Center).garis_warna(0x000000);
        tulis(ws, 5, ca - 1, V::T("Btg"), &g2)?;
        tulis(ws, 5, ca, V::T("m³"), &g2)?;
    }
    let gt = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(HIJAU_TT).rata(Center).bungkus().garis_warna(0x000000);
    gabung(ws, 4, COL_TOT_BTG - 1, 4, COL_TOT_VOL - 1, V::T("TOTAL"), &gt)?;
    let gt2 = F::lap("DIN Light", 8.0).tebal().warna(0xFFFFFF).latar(HIJAU_TT).rata(Center).garis_warna(0x000000);
    tulis(ws, 5, COL_TOT_BTG - 1, V::T("Btg"), &gt2)?;
    tulis(ws, 5, COL_TOT_VOL - 1, V::T("m³"), &gt2)?;

    // posisi baris (1-based)
    let r_awal: u32 = 7;
    let r_total: u32 = r_awal + daftar.len() as u32;
    let r_akhir = r_total - 1;
    let (k_ktr, k_kel, k_tipe) = (huruf(COL_K_KTR), huruf(COL_K_KEL), huruf(COL_K_TIPE));

    // rumus kolom TOTAL: SUMIF atas baris yang sama dengan judul "Btg"/"m³"
    let c_awal = huruf(COL_KELAS_0);
    let c_akhir = huruf(COL_TOT_BTG - 1);
    let total_baris = |ws: &mut Worksheet, r: u32, fill: u32, tebal: bool, atas: bool| -> Result<(), XlsxError> {
        let judul_r = format!("${c_awal}$6:${c_akhir}$6");
        sel(ws, r, COL_TOT_BTG, V::R(&format!("=SUMIF({judul_r},\"Btg\",${c_awal}{r}:${c_akhir}{r})")), tebal, 9.0, Right, Some(fill), Some(FMT_BTG), None, false, 0, atas)?;
        sel(ws, r, COL_TOT_VOL, V::R(&format!("=SUMIF({judul_r},\"m³\",${c_awal}{r}:${c_akhir}{r})")), tebal, 9.0, Right, Some(fill), Some(FMT_VOL), None, false, 0, atas)
    };
    // SUMIFS atas baris DETAIL; kriteria menunjuk kolom kunci pada baris ini
    let sumifs = |ws: &mut Worksheet, r: u32, fill: u32, pakai_ktr: bool, pakai_kel: bool, atas: bool| -> Result<(), XlsxError> {
        let mut syarat = format!("${k_tipe}${r_awal}:${k_tipe}${r_akhir},\"DETAIL\"");
        if pakai_ktr {
            syarat.push_str(&format!(",${k_ktr}${r_awal}:${k_ktr}${r_akhir},${k_ktr}{r}"));
        }
        if pakai_kel {
            syarat.push_str(&format!(",${k_kel}${r_awal}:${k_kel}${r_akhir},${k_kel}{r}"));
        }
        for i in 0..KELAS_ORDER.len() as u16 {
            for (off, fmt) in [(0u16, FMT_BTG), (1, FMT_VOL)] {
                let col = COL_KELAS_0 + i * 2 + off;
                let cl = huruf(col);
                sel(ws, r, col, V::R(&format!("=SUMIFS({cl}${r_awal}:{cl}${r_akhir},{syarat})")), true, 9.0, Right, Some(fill), Some(fmt), None, false, 0, atas)?;
            }
        }
        Ok(())
    };
    let kunci = |ws: &mut Worksheet, r: u32, ktr: Option<&str>, kel: Option<&str>, tipe: &str| -> Result<(), XlsxError> {
        for (col, v) in [(COL_K_KTR, ktr), (COL_K_KEL, kel), (COL_K_TIPE, Some(tipe))] {
            match v {
                Some(t) => sel(ws, r, col, V::T(t), false, 9.0, Left, None, None, None, false, 0, false)?,
                None => sel(ws, r, col, V::K, false, 9.0, Left, None, None, None, false, 0, false)?,
            }
        }
        Ok(())
    };

    let mut r = r_awal;
    for item in daftar {
        match item {
            Jenis::Jumlah { kontraktor } => {
                sel(ws, r, 1, V::K, false, 9.0, Left, Some(KUNING), None, None, false, 0, false)?;
                let g = F::lap("DIN Light", 9.0).tebal().latar(KUNING).garis_warna(0x000000).rata(Left);
                gabung(ws, r - 1, 1, r - 1, COL_JENIS - 1, V::T(&format!("Jumlah {kontraktor}")), &g)?;
                kunci(ws, r, Some(kontraktor), None, "JUMLAH")?;
                sumifs(ws, r, KUNING, true, false, false)?;
                total_baris(ws, r, KUNING, true, false)?;
            }
            Jenis::Sub { kontraktor, lbl } => {
                sel(ws, r, 1, V::K, false, 9.0, Left, Some(BIRU_MD), None, None, false, 0, false)?;
                sel(ws, r, 2, V::K, false, 9.0, Left, Some(BIRU_MD), None, None, false, 0, false)?;
                let g = F::lap("DIN Light", 9.0).tebal().latar(BIRU_MD).garis_warna(0x000000).rata(Left);
                gabung(ws, r - 1, COL_KELOMPOK - 1, r - 1, COL_JENIS - 1, V::T(&format!("Sub Total {lbl}")), &g)?;
                kunci(ws, r, Some(kontraktor), Some(lbl), "SUBTOTAL")?;
                sumifs(ws, r, BIRU_MD, true, true, false)?;
                total_baris(ws, r, BIRU_MD, true, false)?;
            }
            Jenis::Detail { no, kel_awal, kontraktor, lbl, jenis, kelas } => {
                // nomor & nama kontraktor di baris pertamanya, kelompok di baris pertama kelompoknya
                // (garis atas sedang menandai awal kontraktor baru)
                let awal = no.is_some();
                let nomor = no.map_or(V::K, |n| V::N(n as f64));
                sel(ws, r, 1, nomor, awal, 9.0, Center, None, None, None, false, 0, awal)?;
                sel(ws, r, 2, if awal { V::T(kontraktor) } else { V::K }, awal, 9.0, Left, None, None, None, true, 0, awal)?;
                sel(ws, r, COL_KELOMPOK, if *kel_awal { V::T(lbl) } else { V::K }, false, 9.0, Left, None, None, None, false, 0, awal)?;
                sel(ws, r, COL_JENIS, V::T(jenis), false, 9.0, Left, None, None, None, false, 1, false)?;
                for (i, (b, v)) in kelas.iter().enumerate() {
                    let ca = COL_KELAS_0 + (i as u16) * 2;
                    let bv = if *b == 0 { V::K } else { V::N(*b as f64) };
                    sel(ws, r, ca, bv, false, 9.0, Right, None, Some(FMT_BTG), None, false, 0, false)?;
                    let vv = if bulat2(*v) == 0.0 { V::K } else { V::N(bulat2(*v)) };
                    sel(ws, r, ca + 1, vv, false, 9.0, Right, None, Some(FMT_VOL), None, false, 0, false)?;
                }
                total_baris(ws, r, HIJAU_MD, false, false)?;
                kunci(ws, r, Some(kontraktor), Some(lbl), "DETAIL")?;
            }
        }
        r += 1;
    }

    // baris TOTAL
    sel(ws, r_total, 1, V::K, false, 9.0, Left, Some(HIJAU), None, None, false, 0, false)?;
    let g_tot = F::lap("DIN Light", 9.0).tebal().latar(HIJAU).garis_warna(0x000000).rata(Left).atas_sedang().bawah_sedang(0x000000);
    gabung(ws, r_total - 1, 1, r_total - 1, COL_JENIS - 1, V::T("TOTAL SELURUH KONTRAKTOR"), &g_tot)?;
    kunci(ws, r_total, None, None, "TOTAL")?;
    sumifs(ws, r_total, HIJAU, false, false, true)?;
    total_baris(ws, r_total, HIJAU, true, true)?;

    // kolom kunci disembunyikan; label di baris 6
    for (col, t) in [(COL_K_KTR, "_kontraktor"), (COL_K_KEL, "_kelompok"), (COL_K_TIPE, "_tipe")] {
        sel(ws, 6, col, V::T(t), false, 7.0, Left, None, None, Some(0x999999), false, 0, false)?;
        ws.set_column_width(col - 1, 13.0)?;
        ws.set_column_hidden(col - 1)?;
    }
    ws.set_column_width(0, 5.0)?;
    ws.set_column_width(1, 30.0)?;
    ws.set_column_width(COL_KELOMPOK - 1, 18.0)?;
    ws.set_column_width(COL_JENIS - 1, 22.0)?;
    for i in 0..KELAS_ORDER.len() as u16 {
        ws.set_column_width(COL_KELAS_0 - 1 + i * 2, 8.0)?;
        ws.set_column_width(COL_KELAS_0 + i * 2, 11.0)?;
    }
    ws.set_column_width(COL_TOT_BTG - 1, 10.0)?;
    ws.set_column_width(COL_TOT_VOL - 1, 13.0)?;
    ws.set_freeze_panes(6, COL_KELAS_0 - 1)?;

    // setelan cetak baku (cetak_penuh): A4 landscape, muat selebar kertas, kepala diulang
    ws.set_landscape();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    ws.set_print_area(0, 0, r_total - 1, COL_K_TIPE - 1)?;
    ws.set_repeat_rows(0, 5)?;
    simpan(wb)
}

// ═══ rekap daftar LHP per tahun ══════════════════════════════

async fn petugas(s: &AppState, id: &str, jenis: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    if !id.is_empty() {
        let i = p.ikat_str(id);
        baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={i}::int")).await
    } else {
        let j = p.ikat_str(jenis);
        baris1(
            s,
            &p,
            &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE jenis={j} AND status='Aktif' ORDER BY id LIMIT 1"),
        )
        .await
    }
}

/// Nilai sel data: 0 → "-" (teks), selain itu angka.
enum Isi {
    Teks(String),
    Angka(f64),
}

fn fz_int(n: i64) -> Isi {
    if n == 0 { Isi::Teks("-".into()) } else { Isi::Angka(n as f64) }
}

fn fz_vol(v: f64) -> Isi {
    let b = bulat2(v);
    if b == 0.0 { Isi::Teks("-".into()) } else { Isi::Angka(b) }
}

/// Label kelas diameter (`diameter::KELAS_ORDER`) untuk batas bawah 10, 20, …, 60.
fn label_kelas(lo: u32) -> String {
    if lo >= 60 { "60 cm Up".to_string() } else { format!("{lo}-{} cm", lo + 9) }
}

async fn rekap_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (no_lhp_f, blok, bulan) = (arg(&a, "no_lhp"), arg(&a, "blok"), arg(&a, "bulan"));
    let (tgl_dari, tgl_sampai) = (arg(&a, "tgl_dari"), arg(&a, "tgl_sampai"));
    let status = a.get("status").map(String::as_str).unwrap_or("semua");

    let bangun = |p: &mut Param| -> String {
        let mut w = vec!["1=1".to_string()];
        if !status.is_empty() && status != "semua" {
            w.push(format!("status_baris = {}::text::status_batang", p.ikat_str(&status.to_uppercase())));
        } else {
            w.push("status_baris != 'VOID'".to_string());
        }
        if !no_lhp_f.is_empty() {
            w.push(format!("no_lhp = {}", p.ikat_str(no_lhp_f)));
        }
        if !blok.is_empty() {
            w.push(format!("kode_blok = {}", p.ikat_str(blok)));
        }
        if !bulan.is_empty() {
            w.push(format!("TO_CHAR(tanggal_lhp,'YYYY-MM') = {}", p.ikat_str(bulan)));
        }
        if !tgl_dari.is_empty() {
            w.push(format!("tanggal_lhp >= {}::date", p.ikat_str(tgl_dari)));
        }
        if !tgl_sampai.is_empty() {
            w.push(format!("tanggal_lhp <= {}::date", p.ikat_str(tgl_sampai)));
        }
        w.join(" AND ")
    };
    // batas kelas = diameter.rs (<= 19, <= 29, …): 19,5 cm = 20-29 seperti LMKB/PSDH; < 10 cm masuk 10-19
    let kelas = |lo: u32, nama: &str| -> String {
        let cond = format!("{} = '{}'", crate::diameter::sql_kelas_expr("diameter_rata_cm"), label_kelas(lo));
        format!(
            "SUM(CASE WHEN {cond} THEN 1 ELSE 0 END) AS b_{nama},
             ROUND(SUM(CASE WHEN {cond} THEN COALESCE(volume_m3,0) ELSE 0 END)::numeric, 2) AS v_{nama}"
        )
    };
    let mut p = Param::default();
    let w = bangun(&mut p);
    let rows = baris(
        &s,
        &p,
        &format!(
            "WITH base AS (
                SELECT COALESCE(no_lhp,'-') AS no_lhp, tanggal_lhp, COALESCE(kelompok_jenis,'-') AS kelompok_jenis,
                       {}, {}, {}, {}, {}, {},
                       COUNT(*) AS total_batang, ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2) AS total_volume
                FROM t_lhp_batang WHERE {w} GROUP BY no_lhp, tanggal_lhp, kelompok_jenis)
             SELECT no_lhp, TO_CHAR(tanggal_lhp,'DD/MM/YYYY') AS tanggal_lhp, kelompok_jenis,
                    b_10, v_10, b_20, v_20, b_30, v_30, b_40, v_40, b_50, v_50, b_60, v_60, total_batang, total_volume
             FROM base ORDER BY base.tanggal_lhp NULLS LAST, {}, base.no_lhp, base.kelompok_jenis",
            kelas(10, "10"), kelas(20, "20"), kelas(30, "30"), kelas(40, "40"), kelas(50, "50"), kelas(60, "60"),
            sql_urut_sortimen_lhp("base.no_lhp")
        ),
    )
    .await?;
    let mut p = Param::default();
    let w = bangun(&mut p);
    let tahun = baris(
        &s,
        &p,
        &format!("SELECT DISTINCT EXTRACT(YEAR FROM tanggal_lhp)::int AS tahun FROM t_lhp_batang WHERE {w} AND tanggal_lhp IS NOT NULL ORDER BY tahun"),
    )
    .await?;
    let tahun_str = if tahun.is_empty() {
        hari_ini().year().to_string()
    } else {
        let yl: Vec<String> = tahun.iter().map(|r| r.get("tahun").and_then(Value::as_i64).unwrap_or(0).to_string()).collect();
        if yl.len() == 1 { yl[0].clone() } else { format!("{} - {}", yl[0], yl[yl.len() - 1]) }
    };

    let ganisph = petugas(&s, arg(&a, "ttd_ganisph_id"), "ganisph").await?;
    let kasie = petugas(&s, arg(&a, "ttd_kasie_id"), "pimpinan").await?;
    let nm = |p: &Option<Baris>, bawaan: &str| -> String {
        match p {
            Some(x) => teks(x, "nama").to_uppercase(),
            None => bawaan.to_string(),
        }
    };
    let jb = |p: &Option<Baris>, bawaan: &str| -> String {
        match p {
            Some(x) => {
                let t = teks(x, "jabatan");
                if t.is_empty() { bawaan.to_string() } else { t.to_string() }
            }
            None => bawaan.to_string(),
        }
    };
    let ganisph_nama = nm(&ganisph, "HERLAN");
    let ganisph_jabatan = jb(&ganisph, "GANISPH PKB");
    let ganisph_noreg = ganisph.as_ref().map(|x| teks(x, "no_reg").to_string()).unwrap_or_default();
    let kasie_nama = nm(&kasie, "JON SUPRIADI");
    let kasie_jabatan = jb(&kasie, "Kasie. PUHH & PHH");

    let mut bagian: Vec<String> = Vec::new();
    for (v, k) in [(tgl_dari, "Dari"), (tgl_sampai, "Sampai"), (bulan, "Bulan"), (blok, "Blok"), (no_lhp_f, "No. LHP")] {
        if !v.is_empty() {
            bagian.push(format!("{k}: {v}"));
        }
    }
    if !status.is_empty() && status != "semua" {
        bagian.push(format!("Status: {}", status.to_uppercase()));
    }
    let info = if bagian.is_empty() { "Semua data".to_string() } else { bagian.join("  |  ") };
    let total_batang: i64 = rows.iter().map(|r| r.get("total_batang").and_then(Value::as_i64).unwrap_or(0)).sum();
    // sum() daftar kosong di Python = int 0 → "0"
    let total_volume = if rows.is_empty() { "0".to_string() } else { repr_float(bulat2(rows.iter().map(|r| angka(r, "total_volume")).sum())) };

    let no_reg_iso = crate::dokumen_iso::no_register(&s.pool, "lhp_rekap_daftar").await;
    let bytes = tulis_rekap_daftar(
        &rows, &tahun_str, &info, total_batang, total_volume, &no_reg_iso,
        (&ganisph_jabatan, &ganisph_nama, &ganisph_noreg), (&kasie_jabatan, &kasie_nama),
    )
    .map_err(galat_xlsx)?;
    file(bytes, &format!("PUHH_Rekap_Daftar_LHP_{}.xlsx", hari_ini().format("%Y%m%d")))
}

const FMT_B: &str = "#,##0;-#,##0;\"-\"";
/// Lebar kolom A..R Rekap Daftar LHP (dipakai juga untuk menengahkan kop).
const LEBAR_REKAP_DAFTAR: [f64; 18] = [5.0, 22.0, 13.0, 18.0, 8.0, 13.0, 8.0, 13.0, 8.0, 13.0, 8.0, 13.0, 8.0, 13.0, 8.0, 13.0, 10.0, 14.0];
const FMT_V: &str = "#,##0.00;-#,##0.00;\"-\"";

#[allow(clippy::too_many_arguments)]
fn tulis_rekap_daftar(
    rows: &[Baris],
    tahun_str: &str,
    info: &str,
    total_batang: i64,
    total_volume: String,
    no_reg_iso: &str,
    ganisph: (&str, &str, &str),
    kasie: (&str, &str),
) -> Result<Vec<u8>, XlsxError> {
    use FormatAlign::{Center, Left, Right};
    const NCOLS: u16 = 18;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rekap Daftar LHP")?;
    margin_bawaan(ws);

    // kop (4 baris, digabung A..R)
    let kop: [(String, F, f64); 4] = [
        ("PT. ITCI KARTIKA UTAMA".into(), F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F).rata(Center), 22.0),
        (format!("REKAPITULASI DAFTAR LHP TAHUN {tahun_str}"), F::lap("DIN Light", 11.0).tebal().warna(0x1E3A5F).rata(Center), 18.0),
        (format!("Filter  :  {info}"), F::lap("DIN Light", 9.0).warna(0x444444).rata(Left), 14.0),
        (
            format!("Total  :  {total_batang} batang  |  Volume : {} m³  |  Dicetak : {}", total_volume, dmy("-")),
            F::lap("DIN Light", 9.0).warna(0x444444).rata(Left),
            13.0,
        ),
    ];
    for (i, (t, g, h)) in kop.iter().enumerate() {
        // baris paling atas: kanan O:R = No. Register Dokumen ISO (Master → Dokumen ISO)
        if i == 0 && !no_reg_iso.is_empty() {
            crate::industri_xlsx::kop_judul_register(
                ws, 0, &LEBAR_REKAP_DAFTAR, NCOLS - 4, NCOLS - 1, t, g,
                no_reg_iso, &F::lap("DIN Light", 9.0).tebal().warna(0x1E3A5F).rata(Right), None,
            )?;
        } else {
            gabung(ws, i as u32, 0, i as u32, NCOLS - 1, V::T(t), g)?;
        }
        ws.set_row_height(i as u32, *h)?;
    }

    // kepala dua tingkat (baris 5-6)
    let h_font = |fill: u32| F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(fill).rata(Center).bungkus().garis();
    for hr in [4u32, 5] {
        for ci in 0..NCOLS {
            tulis(ws, hr, ci, V::K, &F::lap("DIN Light", 9.0).latar(0x1E3A5F).garis())?;
        }
    }
    for (ci, lbl) in ["No.", "No. LHP", "Tanggal LHP", "Kelompok Jenis"].iter().enumerate() {
        gabung(ws, 4, ci as u16, 5, ci as u16, V::T(lbl), &h_font(0x1E3A5F))?;
    }
    let grup = [
        (5u16, 6u16, "KBK (Ø 10-19 cm)", 0x2D6A9F_u32),
        (7, 8, "KBS (Ø 20-29 cm)", 0x2D6A9F),
        (9, 10, "KBB (Ø 30-39 cm)", 0x2D6A9F),
        (11, 12, "KBB (Ø 40-49 cm)", 0x2D6A9F),
        (13, 14, "KBB (Ø 50-59 cm)", 0x2D6A9F),
        (15, 16, "KBB (Ø ≥60 cm)", 0x2D6A9F),
        (17, 18, "TOTAL", 0x1E3A5F),
    ];
    for (c1, c2, lbl, fill) in grup {
        gabung(ws, 4, c1 - 1, 4, c2 - 1, V::T(lbl), &h_font(fill))?;
    }
    let det = [
        "Batang", "Vol (m³)", "Batang", "Vol (m³)", "Batang", "Vol (m³)", "Batang", "Vol (m³)", "Batang", "Vol (m³)", "Batang",
        "Vol (m³)", "Total Btg", "Total Vol (m³)",
    ];
    for (i, lbl) in det.iter().enumerate() {
        let ci = 5 + i as u16;
        let fill = if ci <= 16 { 0x2D6A9F } else { 0x1E3A5F };
        tulis(ws, 5, ci - 1, V::T(lbl), &h_font(fill))?;
    }
    ws.set_row_height(4, 28)?;
    ws.set_row_height(5, 32)?;
    for (i, w) in LEBAR_REKAP_DAFTAR.iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }

    // gaya baris data
    let (tebal_font_navy, tot_font) = (0x0A3D62_u32, 10.0);
    let n_font = || F::lap("DIN Light", 9.0);
    let sel_baris = |ws: &mut Worksheet, r: u32, nilai: &[Isi], font: F, formula: Option<&[String]>, sisi: Option<(bool, bool, bool, bool)>, fmt_total: bool| -> Result<(), XlsxError> {
        for ci in 1..=NCOLS {
            let mut g = font.clone();
            g = if (5..=18).contains(&ci) { g.rata(Right) } else if ci == 1 { g.rata(Center).bungkus() } else { g.rata(Left) };
            g = match sisi {
                Some((k, rr, a, b)) => g.sisi(k, rr, a, b),
                None => g.garis(),
            };
            if fmt_total && ci >= 5 {
                g = g.angka(if ci % 2 == 1 { FMT_B } else { FMT_V });
            }
            let idx = (ci - 1) as usize;
            if ci >= 5 {
                if let Some(f) = formula {
                    tulis(ws, r, ci - 1, V::R(&f[idx - 4]), &g)?;
                    continue;
                }
            }
            match &nilai[idx] {
                Isi::Teks(t) => tulis(ws, r, ci - 1, V::T(t), &g)?,
                Isi::Angka(n) => tulis(ws, r, ci - 1, V::N(*n), &g)?,
            }
        }
        Ok(())
    };

    // kelompokkan per No. LHP (urutan kemunculan)
    let mut grup_lhp: Vec<(String, Vec<&Baris>)> = Vec::new();
    for r in rows {
        let k = { let t = teks(r, "no_lhp"); if t.is_empty() { "-".to_string() } else { t.to_string() } };
        match grup_lhp.iter_mut().find(|g| g.0 == k) {
            Some(g) => g.1.push(r),
            None => grup_lhp.push((k, vec![r])),
        }
    }
    let mut sub_kj: Vec<String> = Vec::new();
    let mut data_row: u32 = 7; // 1-based
    let mut seq: usize = 0;
    let nama_kolom = ["b_10", "v_10", "b_20", "v_20", "b_30", "v_30", "b_40", "v_40", "b_50", "v_50", "b_60", "v_60", "total_batang", "total_volume"];
    for (lhp_key, lhp_rows) in &grup_lhp {
        let grup_awal = data_row;
        let mut pertama = true;
        for (idx, r) in lhp_rows.iter().enumerate() {
            let kj = { let t = teks(r, "kelompok_jenis"); if t.is_empty() { "-".to_string() } else { t.to_string() } };
            if !sub_kj.contains(&kj) {
                sub_kj.push(kj.clone());
            }
            seq += 1;
            let show_lhp = if pertama { lhp_key.clone() } else { String::new() };
            let show_tgl = if pertama { let t = teks(r, "tanggal_lhp"); if t.is_empty() { "-".to_string() } else { t.to_string() } } else { String::new() };
            let mut nilai: Vec<Isi> = vec![Isi::Angka(seq as f64), Isi::Teks(show_lhp.clone()), Isi::Teks(show_tgl), Isi::Teks(kj)];
            for (i, k) in nama_kolom.iter().enumerate() {
                if i % 2 == 0 {
                    nilai.push(fz_int(angka(r, k) as i64));
                } else {
                    nilai.push(fz_vol(angka(r, k)));
                }
            }
            let sisi = if idx == 0 { (true, true, true, false) } else { (true, true, false, false) };
            sel_baris(ws, data_row - 1, &nilai, n_font(), None, Some(sisi), false)?;
            if pertama {
                // nomor LHP tebal berwarna
                let g = F::lap("DIN Light", 9.0).tebal().warna(0x0A4D8C).rata(Left).sisi(sisi.0, sisi.1, sisi.2, sisi.3);
                tulis(ws, data_row - 1, 1, V::T(&show_lhp), &g)?;
            }
            ws.set_row_height(data_row - 1, 15)?;
            pertama = false;
            data_row += 1;
        }
        // TOTAL per No. LHP — rumus SUM atas baris datanya
        let grup_akhir = data_row - 1;
        let formula: Vec<String> = (5..=NCOLS).map(|ci| format!("=SUM({c}{grup_awal}:{c}{grup_akhir})", c = huruf(ci))).collect();
        let nilai: Vec<Isi> = vec![Isi::Teks(String::new()), Isi::Teks("TOTAL".into())].into_iter().chain((0..16).map(|_| Isi::Teks(String::new()))).collect();
        let font = F::lap("DIN Light", 9.0).tebal().warna(tebal_font_navy);
        sel_baris(ws, data_row - 1, &nilai, font, Some(&formula), Some((true, true, false, true)), true)?;
        // gabung B:D (nilai "TOTAL" di B, rata kiri)
        let g = F::lap("DIN Light", 9.0).tebal().warna(tebal_font_navy).rata(Left).sisi(true, true, false, true);
        gabung(ws, data_row - 1, 1, data_row - 1, 3, V::T("TOTAL"), &g)?;
        ws.set_row_height(data_row - 1, 14)?;
        data_row += 1;
    }

    // subtotal per kelompok jenis — SUMIF atas kolom D
    let data_akhir = data_row - 1;
    let sub_awal = data_row;
    for kj in &sub_kj {
        let kj_rumus = kj.replace('"', "\"\"");
        let formula: Vec<String> = (5..=NCOLS)
            .map(|ci| format!("=SUMIF($D$7:$D${data_akhir},\"{kj_rumus}\",{c}$7:{c}${data_akhir})", c = huruf(ci)))
            .collect();
        let nilai: Vec<Isi> = (0..18).map(|_| Isi::Teks(String::new())).collect();
        sel_baris(ws, data_row - 1, &nilai, F::lap("DIN Light", 9.0).tebal().warna(0x1A3A5C), Some(&formula), None, true)?;
        let g = F::lap("DIN Light", 9.0).tebal().warna(0x1A3A5C).rata(Left).garis();
        gabung(ws, data_row - 1, 1, data_row - 1, 3, V::T(&format!("SUB TOTAL  {kj}")), &g)?;
        ws.set_row_height(data_row - 1, 16)?;
        data_row += 1;
    }
    let sub_akhir = data_row - 1;

    // GRAND TOTAL — SUM atas baris subtotal
    let formula: Vec<String> = (5..=NCOLS)
        .map(|ci| if sub_kj.is_empty() { "0".to_string() } else { format!("=SUM({c}{sub_awal}:{c}{sub_akhir})", c = huruf(ci)) })
        .collect();
    let nilai: Vec<Isi> = (0..18).map(|_| Isi::Teks(String::new())).collect();
    // sel tanpa subtotal bernilai 0 (angka), bukan rumus
    if sub_kj.is_empty() {
        for ci in 5..=NCOLS {
            let g = F::lap("DIN Light", tot_font).tebal().latar(0xE0F2F1).garis().rata(Right).angka(if ci % 2 == 1 { FMT_B } else { FMT_V });
            tulis(ws, data_row - 1, ci - 1, V::N(0.0), &g)?;
        }
        for ci in 1..=4u16 {
            tulis(ws, data_row - 1, ci - 1, V::K, &F::lap("DIN Light", tot_font).tebal().latar(0xE0F2F1).garis().rata(if ci == 1 { Center } else { Left }))?;
        }
    } else {
        sel_baris(ws, data_row - 1, &nilai, F::lap("DIN Light", tot_font).tebal().latar(0xE0F2F1), Some(&formula), None, true)?;
    }
    let g = F::lap("DIN Light", tot_font).tebal().latar(0xE0F2F1).garis().rata(Center).bungkus();
    gabung(ws, data_row - 1, 1, data_row - 1, 3, V::T("GRAND TOTAL"), &g)?;
    ws.set_row_height(data_row - 1, 18)?;
    let tr = data_row;

    // blok tanda tangan
    let hari = hari_ini();
    let bulan_id = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    let tgl_ttd = format!("Kenangan, {} {} {}", hari.day(), bulan_id[hari.month() as usize], hari.year());
    let ttd = F::lap("DIN Light", 10.0).rata(Center);
    let r_date = tr + 2;
    gabung(ws, r_date - 1, 0, r_date - 1, 6, V::T(&tgl_ttd), &ttd)?;
    ws.set_row_height(r_date - 1, 16)?;
    let r_jabatan = r_date + 2;
    gabung(ws, r_jabatan - 1, 0, r_jabatan - 1, 6, V::T(ganisph.0), &ttd)?;
    gabung(ws, r_jabatan - 1, 11, r_jabatan - 1, NCOLS - 1, V::T(kasie.0), &ttd)?;
    ws.set_row_height(r_jabatan - 1, 16)?;
    for rx in (r_jabatan + 1)..(r_jabatan + 6) {
        ws.set_row_height(rx - 1, 15)?;
    }
    let r_nama = r_jabatan + 6;
    let nama_g = F::lap("DIN Light", 10.0).tebal().bawah().rata(Center);
    gabung(ws, r_nama - 1, 0, r_nama - 1, 6, V::T(ganisph.1), &nama_g)?;
    gabung(ws, r_nama - 1, 11, r_nama - 1, NCOLS - 1, V::T(kasie.1), &nama_g)?;
    ws.set_row_height(r_nama - 1, 16)?;
    if !ganisph.2.is_empty() {
        let r_noreg = r_nama + 1;
        gabung(ws, r_noreg - 1, 0, r_noreg - 1, 6, V::T(&format!("No. Reg. {}", ganisph.2)), &F::lap("DIN Light", 9.0).miring().rata(Center))?;
        ws.set_row_height(r_noreg - 1, 14)?;
    }
    ws.set_freeze_panes(6, 0)?;
    simpan(wb)
}

#[cfg(test)]
mod tests {
    #[test]
    fn label_kelas_sama_dengan_diameter_rs() {
        let label: Vec<String> = [10, 20, 30, 40, 50, 60].map(super::label_kelas).to_vec();
        assert_eq!(label, crate::diameter::KELAS_ORDER.map(String::from).to_vec());
    }

    use super::*;
    use serde_json::json;

    #[test]
    fn rekap_kontraktor_total_di_bawah_rincian() {
        let b = |k: &str, kj: &str, jn: &str, kls: &str, n: i64| {
            json!({"kontraktor": k, "kelompok_jenis": kj, "jenis": jn, "kelas_diameter": kls, "batang": n, "volume": n as f64 * 1.5})
                .as_object().unwrap().clone()
        };
        let rows = vec![b("A", "Meranti", "Meranti Merah", "30-39 cm", 2), b("A", "Meranti", "Meranti Putih", "40-49 cm", 1),
                        b("A", "RC", "Kapur", "50-59 cm", 3), b("B", "RC", "Kapur", "60 cm Up", 1)];
        let d = susun(&rows);
        let jenis: Vec<String> = d.iter().map(|x| match x {
            Jenis::Detail { no, kel_awal, jenis, .. } => format!("D{}{}{}", no.map_or(String::new(), |n| n.to_string()), if *kel_awal { "*" } else { "" }, jenis),
            Jenis::Sub { lbl, .. } => format!("S {lbl}"),
            Jenis::Jumlah { kontraktor } => format!("J {kontraktor}"),
        }).collect();
        assert_eq!(jenis, ["D1*Meranti Merah", "DMeranti Putih", "S Meranti", "D*Kapur", "S Rimba Campuran", "J A",
                           "D2*Kapur", "S Rimba Campuran", "J B"]);
        let x = tulis_rekap_kontraktor(&d, "Semua data").unwrap();
        if let Ok(p) = std::env::var("REKAP_KTR_OUT") { std::fs::write(p, &x).unwrap(); }
    }
}

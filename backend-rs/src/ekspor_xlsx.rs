//! Unduhan Excel lain (tanpa templat berkas): templat & ekspor bucking, BAP penarikan kayu.
//! Padanan `routes/bucking.py` (`template_bucking`, `export_bucking`) dan `routes/penarikan.py::bap_excel`.
//! Total berupa RUMUS Excel (`=SUM(..)`).

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, galat, hari_ini, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, galat_500};
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_xlsxwriter::{FormatAlign, Workbook, XlsxError};
use serde_json::Value;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bucking/template", get(bucking_templat))
        .route("/api/bucking/export", get(bucking_ekspor))
        .route("/api/penarikan/bap-excel", get(bap_penarikan))
}

fn xlsx(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, crate::industri::cd_lampiran(nama)),
        ],
        bytes,
    )
        .into_response())
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel: {e}");
    galat_500()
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

fn tgl_dmy(d: chrono::NaiveDate, pemisah: &str) -> String {
    d.format(&format!("%d{pemisah}%m{pemisah}%Y")).to_string()
}

// ── templat bucking ─────────────────────────────────────────

async fn bucking_templat(_u: AuthUser) -> Hasil {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Template Bucking").map_err(galat_xlsx)?;
    margin_bawaan(ws);
    let dasar = F::new("Calibri", 11.0);
    let judul = ["No. Batang Induk", "Tanggal Bucking", "Panjang (m)", "D. Pangkal (cm)", "D. Ujung (cm)", "D. Rata (cm)", "Volume (m³)", "Keterangan"];
    for (i, j) in judul.iter().enumerate() {
        tulis(ws, 0, i as u16, V::T(j), &dasar).map_err(galat_xlsx)?;
    }
    let contoh: [[V; 8]; 2] = [
        [V::T("K1"), V::T("2024-09-29"), V::N(4.0), V::N(58.0), V::N(52.0), V::N(55.0), V::N(0.95), V::T("Volume kosong = hitung otomatis")],
        [V::T("K1"), V::T("2024-09-29"), V::N(3.5), V::N(52.0), V::N(46.0), V::N(49.0), V::K, V::T("D.Rata kosong = auto dari Pangkal+Ujung")],
    ];
    for (ri, baris_) in contoh.into_iter().enumerate() {
        for (ci, v) in baris_.into_iter().enumerate() {
            if !matches!(v, V::K) {
                tulis(ws, 1 + ri as u32, ci as u16, v, &dasar).map_err(galat_xlsx)?;
            }
        }
    }
    for (i, w) in [20.0, 15.0, 12.0, 15.0, 15.0, 15.0, 15.0, 30.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(galat_xlsx)?;
    }
    xlsx(simpan(wb).map_err(galat_xlsx)?, "PUHH_Template_Bucking.xlsx")
}

// ── ekspor bucking ──────────────────────────────────────────

async fn bucking_ekspor(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let cari = arg(&a, "q").trim();
    let (blok, status, induk) = (arg(&a, "blok"), arg(&a, "status"), arg(&a, "induk"));
    let (tgl_dari, tgl_sampai) = (arg(&a, "tgl_dari"), arg(&a, "tgl_sampai"));

    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !cari.is_empty() {
        let like = p.ikat_str(&format!("%{cari}%"));
        w.push(format!("(b.id_potongan ILIKE {like} OR b.id_batang_induk ILIKE {like} OR b.id_barcode_potongan ILIKE {like})"));
    }
    if !blok.is_empty() {
        w.push(format!("l.kode_blok={}", p.ikat_str(blok)));
    }
    if !status.is_empty() {
        w.push(format!("b.status={}", p.ikat_str(status)));
    }
    if !induk.is_empty() {
        w.push(format!("b.id_batang_induk={}", p.ikat_str(induk)));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("b.tanggal_bucking>={}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_sampai.is_empty() {
        w.push(format!("b.tanggal_bucking<={}::date", p.ikat_str(tgl_sampai)));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT b.id_potongan, b.id_batang_induk, b.id_barcode_potongan, b.no_urut_potongan,
                    b.tanggal_bucking::text AS tanggal_bucking, b.panjang_m, b.diameter_pangkal_cm, b.diameter_ujung_cm,
                    b.diameter_rata_cm, b.volume_m3, b.keterangan, b.status, b.created_at::text AS created_at,
                    l.jenis, l.kelompok_jenis, l.kode_blok, l.petak, l.no_lhp
             FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
             WHERE {} ORDER BY b.id_batang_induk, b.no_urut_potongan",
            w.join(" AND ")
        ),
    )
    .await?;

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Data Bucking").map_err(galat_xlsx)?;
    margin_bawaan(ws);
    let e = galat_xlsx;
    let judul_filter: Vec<String> = [
        (tgl_dari, "Dari"), (tgl_sampai, "Sampai"), (status, "Status"), (cari, "Cari"),
    ]
    .iter()
    .filter(|(v, _)| !v.is_empty())
    .map(|(v, k)| format!("{k}: {v}"))
    .collect();
    let info = if judul_filter.is_empty() { "Semua data".to_string() } else { judul_filter.join("  |  ") };

    gabung(ws, 0, 0, 0, 18, V::T("DATA BUCKING - PUHH&IN"), &F::lap("DIN Light", 12.0).tebal().warna(0x1E3A5F)).map_err(e)?;
    gabung(
        ws, 1, 0, 1, 18,
        V::T(&format!("Dicetak: {}  |  Filter: {info}", tgl_dmy(hari_ini(), "-"))),
        &F::lap("DIN Light", 9.0).miring().warna(0x666666),
    )
    .map_err(e)?;
    gabung(ws, 2, 0, 2, 18, V::T(&format!("Total: {} potongan", rows.len())), &F::lap("DIN Light", 9.0).warna(0x444444)).map_err(e)?;
    ws.set_row_height(0, 20).map_err(e)?;
    ws.set_row_height(1, 14).map_err(e)?;
    ws.set_row_height(2, 14).map_err(e)?;

    let headers = [
        "No", "ID Potongan", "Batang Induk", "No. LHP", "ID Barcode", "Jenis", "Kel. Jenis", "Blok / RKT", "Petak",
        "Tgl Bucking", "Urut", "Panjang (m)", "D.Pangkal (cm)", "D.Ujung (cm)", "D.Rata (cm)", "Volume (m³)", "Status",
        "Keterangan", "Dibuat",
    ];
    let hdr = F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x1E3A5F).rata(FormatAlign::Center).bungkus().garis();
    for (c, h) in headers.iter().enumerate() {
        tulis(ws, 4, c as u16, V::T(h), &hdr).map_err(e)?;
    }
    ws.set_row_height(4, 28).map_err(e)?;

    let dasar = F::lap("Calibri", 11.0).garis();
    let kanan = dasar.clone().rata(FormatAlign::Right);
    let tengah = dasar.clone().rata(FormatAlign::Center);
    for (i, r) in rows.iter().enumerate() {
        let rn = 5 + i as u32;
        let tulis_t = |ws: &mut rust_xlsxwriter::Worksheet, c: u16, v: &str, g: &F| tulis(ws, rn, c, V::T(v), g);
        tulis(ws, rn, 0, V::N((i + 1) as f64), &tengah).map_err(e)?;
        tulis_t(ws, 1, teks(r, "id_potongan"), &F::lap("DIN Light", 11.0).tebal().warna(0x0A7566).garis()).map_err(e)?;
        tulis_t(ws, 2, teks(r, "id_batang_induk"), &dasar).map_err(e)?;
        tulis_t(ws, 3, teks(r, "no_lhp"), &dasar).map_err(e)?;
        tulis_t(ws, 4, teks(r, "id_barcode_potongan"), &dasar).map_err(e)?;
        tulis_t(ws, 5, teks(r, "jenis"), &dasar).map_err(e)?;
        tulis_t(ws, 6, teks(r, "kelompok_jenis"), &dasar).map_err(e)?;
        tulis_t(ws, 7, teks(r, "kode_blok"), &dasar).map_err(e)?;
        tulis_t(ws, 8, teks(r, "petak"), &tengah).map_err(e)?;
        tulis_t(ws, 9, teks(r, "tanggal_bucking"), &tengah).map_err(e)?;
        match r.get("no_urut_potongan").and_then(Value::as_f64) {
            Some(n) => tulis(ws, rn, 10, V::N(n), &tengah).map_err(e)?,
            None => tulis(ws, rn, 10, V::K, &tengah).map_err(e)?,
        }
        for (k, c) in [("panjang_m", 11u16), ("diameter_pangkal_cm", 12), ("diameter_ujung_cm", 13), ("diameter_rata_cm", 14)] {
            match angka(r, k) {
                Some(n) => tulis(ws, rn, c, V::N(n), &kanan).map_err(e)?,
                None => tulis(ws, rn, c, V::K, &kanan).map_err(e)?,
            }
        }
        let vol_tebal = F::lap("DIN Light", 11.0).tebal().garis().rata(FormatAlign::Right);
        match angka(r, "volume_m3") {
            Some(n) => tulis(ws, rn, 15, V::N(n), &vol_tebal).map_err(e)?,
            None => tulis(ws, rn, 15, V::K, &vol_tebal).map_err(e)?,
        }
        let st = teks(r, "status");
        let warna_status = match st {
            "AKTIF" => Some(0xDCFCE7),
            "TERJUAL" => Some(0xDBEAFE),
            "VOID" => Some(0xFEE2E2),
            _ => None,
        };
        match warna_status {
            Some(w) => tulis_t(ws, 16, st, &tengah.clone().latar(w)).map_err(e)?,
            None => tulis_t(ws, 16, st, &dasar).map_err(e)?,
        }
        tulis_t(ws, 17, teks(r, "keterangan"), &dasar).map_err(e)?;
        let dibuat: String = teks(r, "created_at").chars().take(19).collect();
        tulis_t(ws, 18, &dibuat, &dasar).map_err(e)?;
    }

    // baris total: rumus SUM atas kolom volume
    let tr = 5 + rows.len() as u32;
    let tot = F::lap("Calibri", 11.0).latar(0xE0F2F1).garis();
    for c in 0..19u16 {
        tulis(ws, tr, c, V::K, &tot).map_err(e)?;
    }
    tulis(ws, tr, 0, V::T("TOTAL"), &F::lap("DIN Light", 11.0).tebal().latar(0xE0F2F1).garis()).map_err(e)?;
    let g = F::lap("DIN Light", 11.0).tebal().latar(0xE0F2F1).garis();
    if rows.is_empty() {
        tulis(ws, tr, 15, V::N(0.0), &g).map_err(e)?;
    } else {
        tulis(ws, tr, 15, V::R(&format!("=SUM(P6:P{tr})")), &g).map_err(e)?;
    }
    for (i, w) in [5.0, 18.0, 14.0, 15.0, 22.0, 18.0, 12.0, 24.0, 8.0, 13.0, 6.0, 11.0, 13.0, 11.0, 11.0, 12.0, 10.0, 25.0, 20.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(5, 0).map_err(e)?;
    xlsx(simpan(wb).map_err(e)?, &format!("PUHH_Data_Bucking_{}.xlsx", hari_ini().format("%Y%m%d")))
}

// ── BAP penarikan kayu ──────────────────────────────────────

async fn bap_penarikan(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (kode_blok, id_petak) = (arg(&a, "kode_blok"), arg(&a, "id_petak"));
    let (tgl_dari, tgl_ke) = (arg(&a, "tgl_dari"), arg(&a, "tgl_ke"));
    let (bulan, tahun) = (arg(&a, "bulan"), arg(&a, "tahun"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !kode_blok.is_empty() {
        w.push(format!("p.kode_blok = {}", p.ikat_str(kode_blok)));
    }
    if !id_petak.is_empty() {
        w.push(format!("p.id_petak = {}", p.ikat_str(id_petak)));
    }
    if !tgl_dari.is_empty() {
        w.push(format!("p.tanggal >= {}::date", p.ikat_str(tgl_dari)));
    }
    if !tgl_ke.is_empty() {
        w.push(format!("p.tanggal <= {}::date", p.ikat_str(tgl_ke)));
    }
    if !bulan.is_empty() {
        w.push(format!("EXTRACT(MONTH FROM p.tanggal) = {}::numeric", p.ikat_str(bulan)));
    }
    if !tahun.is_empty() {
        w.push(format!("EXTRACT(YEAR  FROM p.tanggal) = {}::numeric", p.ikat_str(tahun)));
    }
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT p.no_bap, p.tanggal, p.kode_blok, p.id_petak, p.luas_ha, p.jumlah_pohon, p.volume_m3, p.keterangan,
                    b.nama_blok
             FROM t_penarikan_kayu p LEFT JOIN m_blok_rkt b ON b.kode_blok = p.kode_blok
             WHERE {} ORDER BY p.tanggal, p.kode_blok, p.id_petak",
            w.join(" AND ")
        ),
    )
    .await?;
    if rows.is_empty() {
        return galat(StatusCode::NOT_FOUND, "Tidak ada data");
    }

    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("BAP Penarikan Kayu").map_err(galat_xlsx)?;
    margin_bawaan(ws);
    ws.set_screen_gridlines(false);
    let e = galat_xlsx;
    const NAV: u32 = 0x1E3A5F;
    const NAV2: u32 = 0x2D5F8A;
    const TOT: u32 = 0xD6E4F0;
    let today = tgl_dmy(hari_ini(), "-");

    let hrow = |ws: &mut rust_xlsxwriter::Worksheet, rn: u32, txt: &str, fill: u32, bold: bool, size: f64, h: FormatAlign, tinggi: f64| -> Result<(), XlsxError> {
        let mut g = F::lap("DIN Light", size).warna(0xFFFFFF).latar(fill).rata(h);
        if bold {
            g = g.tebal();
        }
        gabung(ws, rn, 0, rn, 8, V::T(txt), &g)?;
        ws.set_row_height(rn, tinggi)?;
        Ok(())
    };
    hrow(ws, 0, "PT. ITCI KARTIKA UTAMA", NAV, true, 12.0, FormatAlign::Center, 22.0).map_err(e)?;
    hrow(ws, 1, "BERITA ACARA PENARIKAN KAYU", NAV, true, 11.0, FormatAlign::Center, 18.0).map_err(e)?;
    hrow(ws, 2, &format!("Cetak: {today}"), NAV2, false, 9.0, FormatAlign::Right, 13.0).map_err(e)?;
    let f_blok = if kode_blok.is_empty() { "Semua Blok" } else { kode_blok };
    let f_petak = if id_petak.is_empty() { "Semua Petak" } else { id_petak };
    hrow(ws, 3, &format!("Filter: {f_blok} | {f_petak}"), NAV2, false, 9.0, FormatAlign::Left, 13.0).map_err(e)?;

    let hdrs = ["No.", "No. BAP", "Tanggal", "Blok RKT", "Petak", "Luas (ha)", "Jml. Pohon", "Volume (m³)", "Keterangan"];
    let widths = [5.0, 18.0, 14.0, 32.0, 12.0, 12.0, 12.0, 14.0, 35.0];
    ws.set_row_height(4, 28).map_err(e)?;
    let hdr = F::lap("DIN Light", 9.0).tebal().warna(0xFFFFFF).latar(NAV).rata(FormatAlign::Center).bungkus().garis();
    for (ci, (h, cw)) in hdrs.iter().zip(widths).enumerate() {
        tulis(ws, 4, ci as u16, V::T(h), &hdr).map_err(e)?;
        ws.set_column_width(ci as u16, cw).map_err(e)?;
    }
    ws.set_freeze_panes(5, 0).map_err(e)?;

    let isi = F::lap("DIN Light", 9.0).garis();
    for (i, r) in rows.iter().enumerate() {
        let rn = 5 + i as u32;
        ws.set_row_height(rn, 14).map_err(e)?;
        let tgl = r
            .get("tanggal")
            .and_then(Value::as_str)
            .and_then(|x| chrono::NaiveDateTime::parse_from_str(x, "%a, %d %b %Y %H:%M:%S GMT").ok())
            .map(|d| tgl_dmy(d.date(), "/"))
            .unwrap_or_default();
        let nama_blok = {
            let nb = teks(r, "nama_blok");
            if nb.is_empty() { teks(r, "kode_blok") } else { nb }
        };
        tulis(ws, rn, 0, V::N((i + 1) as f64), &isi.clone().rata(FormatAlign::Center)).map_err(e)?;
        tulis(ws, rn, 1, V::T(teks(r, "no_bap")), &isi.clone().rata(FormatAlign::Left)).map_err(e)?;
        tulis(ws, rn, 2, V::T(&tgl), &isi.clone().rata(FormatAlign::Center)).map_err(e)?;
        tulis(ws, rn, 3, V::T(nama_blok), &isi.clone().rata(FormatAlign::Left)).map_err(e)?;
        tulis(ws, rn, 4, V::T(teks(r, "id_petak")), &isi.clone().rata(FormatAlign::Left)).map_err(e)?;
        let kanan_a = isi.clone().rata(FormatAlign::Right).angka("#,##0.00");
        match angka(r, "luas_ha") {
            Some(n) => tulis(ws, rn, 5, V::N(n), &kanan_a).map_err(e)?,
            None => tulis(ws, rn, 5, V::K, &kanan_a).map_err(e)?,
        }
        tulis(ws, rn, 6, V::N(r.get("jumlah_pohon").and_then(Value::as_f64).unwrap_or(0.0)), &isi.clone().rata(FormatAlign::Right)).map_err(e)?;
        tulis(ws, rn, 7, V::N(crate::py::bulat2(angka(r, "volume_m3").unwrap_or(0.0))), &kanan_a).map_err(e)?;
        tulis(ws, rn, 8, V::T(teks(r, "keterangan")), &isi.clone().rata(FormatAlign::Left)).map_err(e)?;
    }

    // GRAND TOTAL: jumlah pohon dan volume sebagai rumus
    let tr = 5 + rows.len() as u32;
    ws.set_row_height(tr, 16).map_err(e)?;
    gabung(ws, tr, 0, tr, 5, V::T("GRAND TOTAL"), &F::lap("DIN Light", 10.0).tebal().latar(TOT).rata(FormatAlign::Right).garis()).map_err(e)?;
    let gt = F::lap("DIN Light", 10.0).tebal().latar(TOT).rata(FormatAlign::Right).garis();
    tulis(ws, tr, 6, V::R(&format!("=SUM(G6:G{tr})")), &gt).map_err(e)?;
    tulis(ws, tr, 7, V::R(&format!("=SUM(H6:H{tr})")), &gt.clone().angka("#,##0.00")).map_err(e)?;
    tulis(ws, tr, 8, V::K, &F::lap("Calibri", 11.0).latar(TOT).garis()).map_err(e)?;

    ws.set_print_area(0, 0, tr, 8).map_err(e)?;
    ws.set_landscape();
    ws.set_print_fit_to_pages(1, 0);
    let aman = if kode_blok.is_empty() { "semua".to_string() } else { kode_blok.replace('/', "_") };
    let nama = format!("PUHH_BAP_Penarikan_{aman}_{}.xlsx", hari_ini().format("%Y%m%d"));
    xlsx(simpan(wb).map_err(e)?, &nama)
}

// ── audit log ───────────────────────────────────────────────

/// `export_audit`: tabel audit log; baris berwarna menurut aksi.
pub fn audit_xlsx(rows: &[Baris]) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Audit Log")?;
    margin_bawaan(ws);
    let hdr = F::lap("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(0x0D7A6E).rata(FormatAlign::Center);
    for (i, h) in ["ID", "Waktu", "Username", "Nama User", "Tabel", "Record ID", "Aksi", "IP Address"].iter().enumerate() {
        tulis(ws, 0, i as u16, V::T(h), &hdr)?;
    }
    let atau = |r: &Baris, k: &str| -> String {
        let t = teks(r, k);
        if t.is_empty() { "-".to_string() } else { t.to_string() }
    };
    for (i, r) in rows.iter().enumerate() {
        let rn = 1 + i as u32;
        let warna = match teks(r, "aksi") {
            "INSERT" => Some(0xDCFCE7),
            "UPDATE" => Some(0xDBEAFE),
            "DELETE" => Some(0xFEE2E2),
            _ => None,
        };
        let g = {
            let g = F::lap("Calibri", 11.0);
            match warna {
                Some(w) => g.latar(w),
                None => g,
            }
        };
        tulis(ws, rn, 0, V::N(r.get("id").and_then(Value::as_f64).unwrap_or(0.0)), &g)?;
        tulis(ws, rn, 1, V::T(teks(r, "waktu")), &g)?;
        tulis(ws, rn, 2, V::T(&atau(r, "username")), &g)?;
        tulis(ws, rn, 3, V::T(&atau(r, "user_nama")), &g)?;
        tulis(ws, rn, 4, V::T(teks(r, "tabel")), &g)?;
        tulis(ws, rn, 5, V::T(&atau(r, "record_id")), &g)?;
        tulis(ws, rn, 6, V::T(teks(r, "aksi")), &g)?;
        tulis(ws, rn, 7, V::T(&atau(r, "ip_address")), &g)?;
    }
    for (i, w) in [8.0, 18.0, 14.0, 20.0, 20.0, 20.0, 10.0, 15.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    simpan(wb)
}

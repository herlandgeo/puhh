//! `/api/laporan/lmkb/rekap-download` — padanan `services/rekap_excel_service.py`:
//! templat ITCI.FRM.PUH.01.14.00 (Daftar dan Rekapitulasi Mutasi Kayu Bulat) diisi data penjualan bulan itu.

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, Baris, Q};
use crate::py::{galat_500, int_py};
use crate::tmpl;
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use umya_spreadsheet::structs::Worksheet;

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/lmkb/rekap-download", get(unduh))
}

const MIME: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DATA_START: u32 = 13;
const FMT_D: &str = "DD/MM/YY";
const FMT_N: &str = "#,##0";
const FMT_V: &str = "#,##0.00";

fn tpk_tampil(k: &str) -> String {
    match k {
        "TPK-HTN-KM41" => "TPK Hutan KM 41",
        "TPK-HTN-KM88" => "TPK Hutan KM 88",
        "TPK-ANT-KM0" => "TPK Antara KM 0",
        x => x,
    }
    .to_string()
}

fn huruf(c: u32) -> String {
    let mut n = c;
    let mut s = String::new();
    while n > 0 {
        s.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    s
}

fn serial(d: NaiveDate) -> f64 {
    (d - NaiveDate::from_ymd_opt(1899, 12, 30).unwrap()).num_days() as f64
}

fn teks_kolom(ws: &Worksheet, kol: u32, bar: u32) -> String {
    tmpl::nilai(ws, kol, bar).trim().to_lowercase()
}

fn cari_total(ws: &Worksheet) -> u32 {
    for r in DATA_START..=ws.get_highest_row() {
        if teks_kolom(ws, 3, r) == "total" {
            return r;
        }
    }
    DATA_START + 21
}

fn ada_sumifs(ws: &Worksheet, kol: u32, bar: u32) -> bool {
    ws.get_cell((kol, bar)).map(|c| c.is_formula() && c.get_formula().contains("SUMIFS")).unwrap_or(false)
}

/// (p2_data_start, p2_tmpl_n, p2_total_row)
fn cari_part2(ws: &Worksheet, setelah: u32) -> Option<(u32, u32, u32)> {
    let maks = ws.get_highest_row();
    let mulai = (setelah + 1..=maks).find(|r| ada_sumifs(ws, 5, *r))?;
    let total = (mulai + 1..=maks).find(|r| teks_kolom(ws, 3, *r) == "total")?;
    Some((mulai, total - mulai, total))
}

fn salin_gaya_baris(ws: &mut Worksheet, src: u32, dst: u32) {
    let kolom = ws.get_highest_column();
    for c in 1..=kolom {
        let gaya = ws.get_cell((c, src)).map(|x| x.get_style().clone());
        if let Some(g) = gaya {
            ws.get_cell_mut((c, dst)).set_style(g);
        }
    }
    let h = ws.get_row_dimension_mut(&src).get_height();
    if h > 0.0 {
        ws.get_row_dimension_mut(&dst).set_height(h);
    }
}

fn rumus(ws: &mut Worksheet, kol: u32, bar: u32, f: &str) {
    ws.get_cell_mut((kol, bar)).set_formula(f.trim_start_matches('='));
}

/// Ganti `$<lama>` (bukan diikuti angka) dengan `$<baru>`.
fn ganti_baris_mutlak(f: &str, lama: u32, baru: u32) -> String {
    let pola = format!("${lama}");
    let mut hasil = String::new();
    let mut sisa = f;
    while let Some(i) = sisa.find(&pola) {
        let setelah = &sisa[i + pola.len()..];
        hasil.push_str(&sisa[..i]);
        if setelah.chars().next().map_or(false, |c| c.is_ascii_digit()) {
            hasil.push_str(&pola);
        } else {
            hasil.push_str(&format!("${baru}"));
        }
        sisa = setelah;
    }
    hasil.push_str(sisa);
    hasil
}

async fn kueri_penjualan(s: &AppState, tgl_awal: &str) -> Result<Vec<Baris>, ApiError> {
    let mut p = Param::default();
    let (t1, t2, t3) = (p.ikat_str(tgl_awal), p.ikat_str(tgl_awal), p.ikat_str(tgl_awal));
    baris(
        s,
        &p,
        &format!(
            "SELECT x.*, x.tanggal_skshhk::text AS tgl FROM (
            WITH kb AS (
                SELECT p.no_skshhk, p.tanggal_skshhk,
                       COALESCE(NULLIF(p.pembeli,''), NULLIF(p.tujuan_skshhk,''), '(Tanpa Pembeli)') AS pembeli,
                       COALESCE(l.tpk_hutan, 'TPK-HTN-KM88') AS tpk,
                       l.kelompok_jenis AS kel, p.volume_jual AS vol, FALSE AS is_bck
                FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
                WHERE p.is_bucking = FALSE AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', {t1}::date)
                UNION ALL
                SELECT p.no_skshhk, p.tanggal_skshhk,
                       COALESCE(NULLIF(p.pembeli,''), NULLIF(p.tujuan_skshhk,''), '(Tanpa Pembeli)') AS pembeli,
                       COALESCE(l.tpk_hutan, 'TPK-HTN-KM88') AS tpk,
                       l.kelompok_jenis AS kel, p.volume_jual AS vol, TRUE AS is_bck
                FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE p.is_bucking = TRUE AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', {t2}::date)
            )
            SELECT no_skshhk, tanggal_skshhk, pembeli, tpk,
                   SUM(CASE WHEN kel='Meranti' THEN 1 ELSE 0 END)::bigint AS meranti_b,
                   ROUND(SUM(CASE WHEN kel='Meranti' THEN vol ELSE 0 END)::numeric,2)::float8 AS meranti_v,
                   SUM(CASE WHEN kel='RC' THEN 1 ELSE 0 END)::bigint AS rc_b,
                   ROUND(SUM(CASE WHEN kel='RC' THEN vol ELSE 0 END)::numeric,2)::float8 AS rc_v,
                   CASE WHEN bool_or(is_bck) AND bool_or(NOT is_bck) THEN 'Batang + Bucking'
                        WHEN bool_or(is_bck) THEN 'Kayu Bucking' ELSE '' END AS keterangan
            FROM kb GROUP BY no_skshhk, tanggal_skshhk, pembeli, tpk
            UNION ALL
            SELECT ps.no_skshhk, ps.tanggal AS tanggal_skshhk, COALESCE(NULLIF(ps.tujuan, ''), '(Tanpa Pembeli)') AS pembeli,
                   'TPK-HTN-KM88' AS tpk, 0::bigint AS meranti_b,
                   ROUND(SUM(CASE WHEN ps.jenis ILIKE '%meranti%' THEN ps.volume ELSE 0 END)::numeric, 2)::float8 AS meranti_v,
                   0::bigint AS rc_b,
                   ROUND(SUM(CASE WHEN ps.jenis NOT ILIKE '%meranti%' THEN ps.volume ELSE 0 END)::numeric,2)::float8 AS rc_v,
                   'Stapel Meter' AS keterangan
            FROM t_penjualan_stapel ps
            WHERE DATE_TRUNC('month', ps.tanggal) = DATE_TRUNC('month', {t3}::date)
            GROUP BY ps.no_skshhk, ps.tanggal, ps.tujuan
            ) x ORDER BY x.tanggal_skshhk, x.no_skshhk"
        ),
    )
    .await
}

fn f(r: &Baris, k: &str) -> f64 {
    r.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

fn i(r: &Baris, k: &str) -> i64 {
    r.get(k).and_then(Value::as_i64).unwrap_or(0)
}

fn t(r: &Baris, k: &str) -> String {
    r.get(k).and_then(Value::as_str).unwrap_or("").to_string()
}

async fn petugas(s: &AppState, id: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    let x = p.ikat_str(id);
    baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={x}::int")).await
}

fn salah(m: &str) -> Result<Response, ApiError> {
    Ok((StatusCode::BAD_REQUEST, axum::Json(json!({ "error": m }))).into_response())
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let hari = hari_ini();
    let ambil_int = |k: &str, bawaan: i64| -> Result<i64, ApiError> {
        match a.get(k) {
            None => Ok(bawaan),
            Some(v) => int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500),
        }
    };
    let bulan = ambil_int("bulan", hari.month() as i64)?;
    let tahun = ambil_int("tahun", hari.year() as i64)?;
    let ttd_g = a.get("ttd_ganisph_id").filter(|x| !x.is_empty()).cloned();
    let ttd_k = a.get("ttd_kasie_id").filter(|x| !x.is_empty()).cloned().or_else(|| a.get("ttd_manager_id").filter(|x| !x.is_empty()).cloned());
    if !(1..=12).contains(&bulan) {
        return salah("Bulan harus 1-12");
    }
    let path = tmpl::dir_templat().join("lmkb").join("REKAP_MUTASI.xlsx");
    if !path.exists() {
        return salah("Berkas yang dibutuhkan tidak ada di server.");
    }
    let mut book = tmpl::buka(&path)?;
    let sn = format!("{bulan:02}");
    if let Err(m) = tmpl::hanya_sheet(&mut book, &sn) {
        return salah(&m);
    }
    let rows = kueri_penjualan(&s, &format!("{tahun}-{bulan:02}-01")).await?;
    let ganis = match &ttd_g {
        Some(id) => petugas(&s, id).await?,
        None => None,
    };
    let kasie = match &ttd_k {
        Some(id) => petugas(&s, id).await?,
        None => None,
    };

    let iso = crate::dokumen_iso::ambil(&s.pool, "rekap_mutasi").await;
    let ws = book.get_sheet_by_name_mut(&sn).map_err(|_| galat_500())?;
    tmpl::logo_tinggi(ws, 2.14, tmpl::RASIO_BANNER_BULAT);
    // kop ISO templat (L3 Nomor, L4 Tanggal Terbit, L5 Revisi, L6 Tanggal Revisi) dari master
    crate::dokumen_iso::isi_kop_templat(ws, 12, 3, &iso, crate::dokumen_iso::FormatTgl::Garis, true);
    if ws.get_column_dimension("C").map(|c| c.get_width()).filter(|w| *w > 0.0 && *w < 25.0).is_some() {
        ws.get_column_dimension_mut("C").set_width(25.0);
    }

    let mut total_row = cari_total(ws);
    let tmpl_n = total_row - DATA_START;
    let original_last = DATA_START + tmpl_n - 1;
    let p2_asal = cari_part2(ws, total_row);
    let needed = rows.len() as u32;

    for r in DATA_START..total_row {
        for c in [3u32, 4, 5, 7, 8, 9, 10, 13] {
            tmpl::kosong(ws, c, r);
        }
    }

    let mut p1_extra = 0u32;
    if needed > tmpl_n {
        p1_extra = needed - tmpl_n;
        let lama = total_row;
        ws.insert_new_row(lama, p1_extra);
        total_row += p1_extra;
        let src = DATA_START + 1;
        for r in (DATA_START + tmpl_n)..total_row {
            salin_gaya_baris(ws, src, r);
            rumus(ws, 2, r, &format!("B{}+1", r - 1));
            rumus(ws, 11, r, &format!("G{r}+I{r}"));
            rumus(ws, 12, r, &format!("H{r}+J{r}"));
        }
    }

    for (idx, rd) in rows.iter().enumerate() {
        let r = DATA_START + idx as u32;
        let tgl = NaiveDate::parse_from_str(&t(rd, "tgl"), "%Y-%m-%d").map(serial).unwrap_or(0.0);
        tmpl::angka(ws, 3, r, tgl, Some(FMT_D));
        tmpl::teks(ws, 4, r, &tpk_tampil(&t(rd, "tpk")));
        tmpl::teks(ws, 5, r, &t(rd, "pembeli"));
        tmpl::angka(ws, 7, r, i(rd, "meranti_b") as f64, Some(FMT_N));
        tmpl::angka(ws, 8, r, f(rd, "meranti_v"), Some(FMT_V));
        tmpl::angka(ws, 9, r, i(rd, "rc_b") as f64, Some(FMT_N));
        tmpl::angka(ws, 10, r, f(rd, "rc_v"), Some(FMT_V));
        rumus(ws, 11, r, &format!("G{r}+I{r}"));
        rumus(ws, 12, r, &format!("H{r}+J{r}"));
        let ket = t(rd, "keterangan");
        if !ket.is_empty() {
            tmpl::teks(ws, 13, r, &ket);
        }
    }

    if needed > 0 {
        let new_last = DATA_START + needed - 1;
        for c in [7u32, 8, 9, 10, 11, 12] {
            let l = huruf(c);
            rumus(ws, c, total_row, &format!("SUM({l}{DATA_START}:{l}{new_last})"));
        }
        if needed > tmpl_n {
            for r in (total_row + 1)..=ws.get_highest_row() {
                for c in 1..=ws.get_highest_column() {
                    let isi = ws.get_cell((c, r)).filter(|x| x.is_formula() && x.get_formula().contains("SUMIFS")).map(|x| x.get_formula().to_string());
                    if let Some(fm) = isi {
                        rumus(ws, c, r, &ganti_baris_mutlak(&fm, original_last, new_last));
                    }
                }
            }
        }
    }

    if let Some((p2_start_orig, p2_n, p2_total_orig)) = p2_asal {
        let p2_start = p2_start_orig + p1_extra;
        let p2_tmpl_total = p2_total_orig + p1_extra;
        let mut p2_total = p2_tmpl_total;

        // agregasi per (asal, pembeli), terurut
        let mut agg: BTreeMap<(String, String), (i64, f64, i64, f64)> = BTreeMap::new();
        for rd in &rows {
            let e = agg.entry((tpk_tampil(&t(rd, "tpk")), t(rd, "pembeli"))).or_insert((0, 0.0, 0, 0.0));
            e.0 += i(rd, "meranti_b");
            e.1 += f(rd, "meranti_v");
            e.2 += i(rd, "rc_b");
            e.3 += f(rd, "rc_v");
        }
        let n2 = agg.len() as u32;
        if n2 > p2_n {
            let extra2 = n2 - p2_n;
            ws.insert_new_row(p2_tmpl_total, extra2);
            p2_total += extra2;
            let src2 = p2_start + p2_n - 1;
            for r in (p2_start + p2_n)..(p2_start + n2) {
                salin_gaya_baris(ws, src2, r);
            }
        }
        for r in p2_start..(p2_start + p2_n) {
            for c in [2u32, 3, 4, 5, 6, 7, 8, 9, 10] {
                tmpl::kosong(ws, c, r);
            }
        }
        for (idx, ((asal, pembeli), (mb, mv, rb, rv))) in agg.iter().enumerate() {
            let r = p2_start + idx as u32;
            tmpl::teks(ws, 3, r, asal);
            tmpl::teks(ws, 4, r, pembeli);
            tmpl::angka(ws, 2, r, (idx + 1) as f64, None);
            tmpl::angka(ws, 5, r, *mb as f64, Some(FMT_N));
            tmpl::angka(ws, 6, r, crate::dashboard::round_py(*mv, 2), Some(FMT_V));
            tmpl::angka(ws, 7, r, *rb as f64, Some(FMT_N));
            tmpl::angka(ws, 8, r, crate::dashboard::round_py(*rv, 2), Some(FMT_V));
            rumus(ws, 9, r, &format!("E{r}+G{r}"));
            rumus(ws, 10, r, &format!("F{r}+H{r}"));
        }
        for c in 5u32..=10 {
            if n2 > 0 {
                let l = huruf(c);
                rumus(ws, c, p2_total, &format!("SUM({l}{p2_start}:{l}{})", p2_start + n2 - 1));
            } else {
                tmpl::angka(ws, c, p2_total, 0.0, None);
            }
        }

        // TTD
        if ganis.is_some() || kasie.is_some() {
            for r in (p2_total + 1)..=ws.get_highest_row() {
                let (mut kg, mut kk) = (None, None);
                for c in 1..=ws.get_highest_column() {
                    let txt = tmpl::nilai(ws, c, r).trim().to_string();
                    if txt.is_empty() {
                        continue;
                    }
                    if c == 3 && (txt.starts_with("GANIS") || txt.starts_with("Kasi")) {
                        kg = Some(c);
                    } else if c == 11 && (txt.starts_with("Kasi") || txt.starts_with("Manager") || txt.starts_with("GM ")) {
                        kk = Some(c);
                    }
                }
                if kg.is_none() && kk.is_none() {
                    continue;
                }
                let nama_bar = r + 4;
                if let (Some(g), Some(c)) = (&ganis, kg) {
                    tmpl::teks(ws, c, r, "GANISPH PKB");
                    tmpl::teks(ws, c, nama_bar, &t(g, "nama").to_uppercase());
                    let reg = t(g, "no_reg");
                    if reg.is_empty() {
                        tmpl::kosong(ws, c, nama_bar + 1);
                    } else {
                        tmpl::teks(ws, c, nama_bar + 1, &format!("No. Reg. {reg}"));
                    }
                    let (fnt, al) = match ws.get_cell((c, nama_bar)) {
                        Some(x) => (x.get_style().get_font().cloned(), x.get_style().get_alignment().cloned()),
                        None => (None, None),
                    };
                    let cel = ws.get_cell_mut((c, nama_bar + 1));
                    if let Some(mut fo) = fnt {
                        fo.set_bold(false);
                        fo.set_italic(true);
                        cel.get_style_mut().set_font(fo);
                    }
                    if let Some(al) = al {
                        cel.get_style_mut().set_alignment(al);
                    }
                }
                if let (Some(k), Some(c)) = (&kasie, kk) {
                    tmpl::teks(ws, c, r, "Kasie. PUHH & PHH");
                    tmpl::teks(ws, c, nama_bar, &t(k, "nama").to_uppercase());
                }
                break;
            }
        }
    }

    let bytes = tmpl::simpan(&book)?;
    let nama = format!("{bulan:02}. {}Daftar dan Rekapitulasi Mutasi Kayu Bulat.xlsx", crate::dokumen_iso::awalan_berkas(&iso.no_register));
    Ok(([(header::CONTENT_TYPE, MIME.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

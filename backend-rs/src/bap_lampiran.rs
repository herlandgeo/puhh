//! `GET /api/laporan/bap/{id}/lampiran` — Lampiran BAPB (.xlsx), padanan `render_lampiran_bapb`
//! (`services/template_renderer.py::_fill_user_lampiran_bapb`).
//!
//! Templat `templates/bap/Lampiran_BAPB.xlsx` dibuka; baris kop (1–14) ditimpa, baris 17 ke bawah
//! dikosongkan lalu ditulis ulang memakai gaya dari baris contoh templat (kelompok, data, total,
//! rekap, tanda tangan). Baris contoh dicari dari isi kolom, bukan nomor tetap, supaya templat yang
//! disunting pengguna tetap bekerja.

use crate::auth::AppState;
use crate::bap::{ambil_ba, angka, data_bap, no_urut_dari_no_ba, txt};
use crate::dashboard::round_py;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, Baris};
use crate::tmpl;
use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde_json::Value;
use umya_spreadsheet::structs::{HorizontalAlignmentValues, Style, VerticalAlignmentValues, Worksheet};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/bap/{id}/lampiran", get(unduh))
}

const MIME_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FONT: &str = "DIN Light";
/// Kolom A–J.
const KOLOM: u32 = 10;

/// Data lampiran (`data` pada `download_lampiran_bapb`). `None` ditulis "None" seperti f-string Python.
struct Lampiran {
    nomor_ba: String,
    no_skshhk: String,
    nama_tpk: Option<String>,
    total_volume: f64,
    nama_pembeli: Option<String>,
    alamat_pembeli: Option<String>,
    tujuan_pembeli: Option<String>,
    lokasi_bongkar: Option<String>,
    petugas: String,
    no_reg: String,
    nama_pembeli_ttd: String,
    batang: Vec<Baris>,
}

fn s(o: &Option<String>) -> String {
    o.clone().unwrap_or_else(|| "None".into())
}

/// Python `x or y`: kosong/None dianggap salah.
fn atau(a: Option<String>, b: Option<String>) -> Option<String> {
    match a {
        Some(x) if !x.is_empty() => Some(x),
        _ => b,
    }
}

/// `_abbr`: singkat kata alamat. `None`/kosong dikembalikan apa adanya.
fn singkat(t: &Option<String>) -> Option<String> {
    let t = t.as_ref()?;
    let mut h = t.clone();
    for (a, b) in [
        ("Kecamatan ", "Kec. "), ("kecamatan ", "Kec. "), ("Kabupaten ", "Kab. "), ("kabupaten ", "Kab. "),
        ("Provinsi ", "Prov. "), ("provinsi ", "Prov. "), ("Kelurahan ", "Kel. "), ("kelurahan ", "Kel. "),
    ] {
        h = h.replace(a, b);
    }
    Some(h)
}

/// `_split_addr`: pecah alamat panjang di pembatas administratif (urutan prioritas Python).
fn pecah(t: &Option<String>) -> (Option<String>, String) {
    const MAKS: usize = 55;
    let Some(text) = t else { return (None, String::new()) };
    if text.chars().count() <= MAKS {
        return (Some(text.clone()), String::new());
    }
    for d in [" Kab.", " Prov.", " Kec.", " Kel.", ", "] {
        if let Some(pos) = text.find(d) {
            if text[..pos].chars().count() > 5 {
                return (Some(text[..pos].trim().into()), text[pos..].trim().into());
            }
        }
    }
    let batas: usize = text.char_indices().nth(MAKS).map(|(i, _)| i).unwrap_or(text.len());
    if let Some(pos) = text[..batas].rfind(' ') {
        if pos > 0 {
            return (Some(text[..pos].trim().into()), text[pos..].trim().into());
        }
    }
    (Some(text.clone()), String::new())
}

/// String kosong ditulis sebagai sel kosong (openpyxl tidak menyimpan `""`).
fn tulis(ws: &mut Worksheet, kol: u32, bar: u32, v: &str) {
    let c = ws.get_cell_mut((kol, bar));
    if v.is_empty() {
        c.set_blank();
    } else {
        c.set_value_string(v);
    }
}
fn angka_sel(ws: &mut Worksheet, kol: u32, bar: u32, v: f64) {
    ws.get_cell_mut((kol, bar)).set_value_number(v);
}
/// Rumus + hasil tersimpannya (pratinjau dan penampil tanpa hitung ulang tetap benar).
fn rumus_sel(ws: &mut Worksheet, kol: u32, bar: u32, f: &str, nilai: f64) {
    ws.get_cell_mut((kol, bar)).set_formula(f.trim_start_matches('=')).set_formula_result_number(nilai);
}
fn kosongkan(ws: &mut Worksheet, kol: u32, bar: u32) {
    ws.get_cell_mut((kol, bar)).set_blank();
}
fn baca(ws: &Worksheet, kol: u32, bar: u32) -> String {
    tmpl::nilai(ws, kol, bar)
}
fn tinggi(ws: &mut Worksheet, bar: u32, h: f64) {
    ws.get_row_dimension_mut(&bar).set_height(h);
}

fn gaya_baris(ws: &Worksheet, bar: u32) -> Vec<Style> {
    (1..=KOLOM).map(|c| ws.get_cell((c, bar)).map(|x| x.get_style().clone()).unwrap_or_default()).collect()
}

/// `_apply_style`: pasang gaya contoh pada satu baris lalu paksa font DIN Light.
fn pasang(ws: &mut Worksheet, bar: u32, gaya: &[Style], tebal: Option<bool>) {
    for (i, g) in gaya.iter().enumerate() {
        let c = ws.get_cell_mut((i as u32 + 1, bar));
        c.set_style(g.clone());
        let f = c.get_style_mut().get_font_mut();
        f.set_name(FONT);
        if let Some(b) = tebal {
            f.set_bold(b);
        }
    }
}

fn dikosongkan(v: &str) -> bool {
    v.trim().is_empty()
}

fn kunci_kelompok(k: &str) -> &'static str {
    let k = k.to_lowercase();
    if k.contains("meranti") {
        "Meranti"
    } else if k.contains("rimba") || k == "rc" {
        "Rimba Campuran"
    } else {
        "Kayu Indah"
    }
}

/// Python `str.isupper()`: ada huruf bercase dan tidak ada huruf kecil.
fn huruf_besar(t: &str) -> bool {
    t.chars().any(char::is_alphabetic) && !t.chars().any(char::is_lowercase)
}

fn ada_garis(b: &umya_spreadsheet::structs::Border) -> bool {
    let st = b.get_border_style();
    !st.is_empty() && st != "none"
}

fn isi(ws: &mut Worksheet, d: &Lampiran) -> String {
    let nomor_bapb = d.nomor_ba.replace("BASTK-KB", "BAPB-KB").replace("BASTK_KB", "BAPB_KB");

    // ── 1. Kop ────────────────────────────────────────────────
    if !baca(ws, 2, 1).is_empty() {
        tulis(ws, 2, 1, &format!("Lampiran.  Berita Acara Pengukuran Bersama No. {nomor_bapb}"));
    }
    if !baca(ws, 2, 5).is_empty() {
        tulis(ws, 2, 5, &format!("NO. SKSHHK : {}", d.no_skshhk));
    }
    if baca(ws, 3, 11).contains("Loka Muat") {
        tulis(ws, 3, 11, &format!("Loka Muat      :   {}", s(&d.nama_tpk)));
    }
    if baca(ws, 3, 12).contains("Volume") {
        tulis(ws, 3, 12, &format!("Volume           :   {:.2} m³", d.total_volume));
    }
    if !baca(ws, 8, 8).is_empty() {
        tulis(ws, 8, 8, &format!(": {}", s(&d.nama_pembeli)));
    }
    let (a1, a2) = pecah(&singkat(&d.alamat_pembeli));
    tulis(ws, 8, 9, &format!(": {}", s(&a1)));
    tulis(ws, 8, 10, &if a2.is_empty() { String::new() } else { format!("  {a2}") });
    let tujuan = atau(d.tujuan_pembeli.clone(), d.lokasi_bongkar.clone());
    tulis(ws, 8, 11, &format!(": {}", s(&singkat(&tujuan))));
    if !baca(ws, 8, 14).is_empty() {
        kosongkan(ws, 8, 14);
    }
    let (l1, l2) = pecah(&singkat(&d.lokasi_bongkar));
    tulis(ws, 8, 12, &format!(": {}", s(&l1)));
    if l2.is_empty() {
        // Alamat muat satu baris: buang sisa baris lanjutan dari templat (data contoh BA lama).
        kosongkan(ws, 8, 13);
    } else {
        tulis(ws, 8, 13, &format!("  {l2}"));
        for c in 1..=KOLOM {
            if let Some(g) = ws.get_cell((c, 12)).map(|x| x.get_style().clone()) {
                ws.get_cell_mut((c, 13)).set_style(g);
            }
        }
    }

    // ── 2. Cari baris contoh ──────────────────────────────────
    let maks = ws.get_highest_row();
    let (mut gh, mut ds, mut ts) = (0u32, 0u32, 0u32);
    for r in 15..maks.saturating_add(1).min(35) {
        let v = baca(ws, 3, r);
        if v.to_uppercase().contains("KEL.") && gh == 0 {
            gh = r;
            ds = r + 1;
        } else if v.trim().eq_ignore_ascii_case("total") && gh != 0 {
            ts = r;
            break;
        }
    }
    if gh == 0 {
        (gh, ds, ts) = (17, 18, 24);
    } else if ts == 0 {
        ts = gh + 2;
    }
    let (g_grup, g_data, g_total) = (gaya_baris(ws, gh), gaya_baris(ws, ds), gaya_baris(ws, ts));

    let (mut rh, mut rt) = (0u32, 0u32);
    for r in ts + 1..maks.saturating_add(1).min(50) {
        let v = baca(ws, 3, r).trim().to_lowercase();
        if v == "jenis kayu" {
            rh = r;
        } else if v == "grand total" {
            rt = r;
            break;
        }
    }
    let rekap = (rh != 0 && rt != 0).then(|| (gaya_baris(ws, rh), gaya_baris(ws, rh + 1), gaya_baris(ws, rh + 2), gaya_baris(ws, rt)));

    let (mut t_atas, mut t_nama, mut t_reg) = (0u32, 0u32, 0u32);
    for r in (if rt != 0 { rt } else { 38 })..maks.saturating_add(1).min(60) {
        let v = baca(ws, 2, r);
        if v.contains("PT ITCI") && t_atas == 0 {
            t_atas = r;
        } else if v.contains("No. Reg") {
            t_reg = r;
        } else if huruf_besar(v.trim()) && v.trim().chars().count() > 3 && !v.contains("GANISPH") && !v.contains("PT") {
            t_nama = r;
        }
    }
    let ambil = |ws: &Worksheet, r: u32| (r != 0).then(|| gaya_baris(ws, r));
    let (gt_atas, gt_nama, gt_reg) = (ambil(ws, t_atas), ambil(ws, t_nama), ambil(ws, t_reg));

    // ── 3. Kosongkan dari baris kelompok pertama ke bawah ─────
    ws.get_merge_cells_mut().retain(|m| m.get_coordinate_start_row().map(|r| r.get_num() < gh).unwrap_or(true));
    for r in gh..=maks {
        for c in 1..=KOLOM {
            let cel = ws.get_cell_mut((c, r));
            cel.set_blank();
            cel.set_style(Style::default());
        }
    }

    // ── 4. Data per kelompok ──────────────────────────────────
    let (bpb, stapel): (Vec<&Baris>, Vec<&Baris>) = d.batang.iter().partition(|b| angka(b, "diameter_rata_cm") > 0.0);
    let grup = [("Meranti", "KEL. MERANTI", "I"), ("Rimba Campuran", "KEL. RIMBA CAMPURAN", "II"), ("Kayu Indah", "KEL. KAYU INDAH", "III")];
    // (jumlah batang, volume, baris data pertama..terakhir, baris Total) per kelompok
    let mut ringkas: Vec<(usize, f64, Option<(u32, u32)>, u32)> = Vec::new();
    let mut r = gh;
    for (kunci, label, romawi) in grup {
        let isi_grup: Vec<&&Baris> = bpb
            .iter()
            .filter(|b| kunci_kelompok(&txt(b, "kelompok_jenis").unwrap_or_default()) == kunci)
            .collect();

        pasang(ws, r, &g_grup, Some(true));
        tinggi(ws, r, 14.0);
        tulis(ws, 2, r, romawi);
        tulis(ws, 3, r, label);
        for c in 4..=10 {
            kosongkan(ws, c, r);
        }
        r += 1;

        let mut vol_grup = 0.0;
        let awal_grup = r;
        if isi_grup.is_empty() {
            pasang(ws, r, &g_data, None);
            tinggi(ws, r, 13.0);
            for c in 2..=9 {
                tulis(ws, c, r, "-");
            }
            tulis(ws, 10, r, "");
            r += 1;
        } else {
            for (i, b) in isi_grup.iter().enumerate() {
                pasang(ws, r, &g_data, None);
                tinggi(ws, r, 13.0);
                let vol = angka(b, "volume_m3");
                let rata = angka(b, "diameter_rata_cm");
                let atau0 = |k: &str| {
                    let v = angka(b, k);
                    if v != 0.0 { v } else { rata }
                };
                let (dpan, dujg, pjg) = (atau0("diameter_pangkal_cm"), atau0("diameter_ujung_cm"), angka(b, "panjang_m"));
                angka_sel(ws, 2, r, (i + 1) as f64);
                let kode = txt(b, "id_barcode").filter(|x| !x.is_empty()).or_else(|| txt(b, "id_kayu")).unwrap_or_default();
                tulis(ws, 3, r, &kode);
                tulis(ws, 4, r, &txt(b, "jenis").unwrap_or_default());
                if pjg != 0.0 { angka_sel(ws, 5, r, round_py(pjg, 1)) } else { tulis(ws, 5, r, "-") }
                for (c, v) in [(6, dpan), (7, dujg), (8, rata)] {
                    if v != 0.0 { angka_sel(ws, c, r, v.round_ties_even()) } else { tulis(ws, c, r, "-") }
                }
                if vol != 0.0 { angka_sel(ws, 9, r, round_py(vol, 2)) } else { tulis(ws, 9, r, "-") }
                tulis(ws, 10, r, &txt(b, "keterangan").unwrap_or_else(|| "BAIK : 0".into()));
                vol_grup += vol;
                r += 1;
            }
        }

        pasang(ws, r, &g_total, Some(true));
        tinggi(ws, r, 14.0);
        tulis(ws, 3, r, "Total");
        let rentang = if isi_grup.is_empty() { None } else { Some((awal_grup, r - 1)) };
        match rentang {
            Some((a, b)) if vol_grup != 0.0 => rumus_sel(ws, 9, r, &format!("SUM(I{a}:I{b})"), round_py(vol_grup, 2)),
            _ => tulis(ws, 9, r, "-"),
        }
        for c in [2, 4, 5, 6, 7, 8, 10] {
            kosongkan(ws, c, r);
        }
        ringkas.push((isi_grup.len(), round_py(vol_grup, 2), rentang, r));
        r += 1;
    }

    // ── 5. Non batang perbatang (stapel meter) ────────────────
    let mut vol_nbpb = 0.0;
    let mut r_total_nbpb = 0u32;
    if !stapel.is_empty() {
        pasang(ws, r, &g_grup, Some(true));
        tinggi(ws, r, 14.0);
        tulis(ws, 2, r, "IV");
        tulis(ws, 3, r, "NON BATANG PERBATANG (STAPEL METER)");
        for c in 4..=10 {
            kosongkan(ws, c, r);
        }
        r += 1;

        pasang(ws, r, &g_data, Some(true));
        tinggi(ws, r, 14.0);
        for (c, t) in [(2, "No"), (3, "Jenis Kayu"), (4, "Panjang (m)"), (5, "Lebar (m)"), (6, "Tinggi (m)"), (7, "Konversi"), (8, "Volume (m³)"), (9, "Keterangan")] {
            tulis(ws, c, r, t);
        }
        kosongkan(ws, 10, r);
        r += 1;

        let awal_nbpb = r;
        for (i, b) in stapel.iter().enumerate() {
            pasang(ws, r, &g_data, None);
            tinggi(ws, r, 13.0);
            let vol = angka(b, "volume_m3");
            angka_sel(ws, 2, r, (i + 1) as f64);
            tulis(ws, 3, r, &txt(b, "jenis").unwrap_or_default());
            for (c, k) in [(4, "panjang_m"), (5, "lebar"), (6, "tinggi"), (7, "konversi")] {
                let v = angka(b, k);
                if v != 0.0 { angka_sel(ws, c, r, v) } else { tulis(ws, c, r, "-") }
            }
            if vol != 0.0 { angka_sel(ws, 8, r, round_py(vol, 2)) } else { tulis(ws, 8, r, "-") }
            tulis(ws, 9, r, &txt(b, "keterangan").unwrap_or_else(|| "BAIK : 0".into()));
            kosongkan(ws, 10, r);
            vol_nbpb += vol;
            r += 1;
        }
        pasang(ws, r, &g_total, Some(true));
        tinggi(ws, r, 14.0);
        tulis(ws, 3, r, "Total");
        if vol_nbpb != 0.0 { rumus_sel(ws, 8, r, &format!("SUM(H{awal_nbpb}:H{})", r - 1), round_py(vol_nbpb, 2)) } else { tulis(ws, 8, r, "-") }
        r_total_nbpb = r;
        for c in [2, 4, 5, 6, 7, 9, 10] {
            kosongkan(ws, c, r);
        }
        r += 1;
    }

    // ── 6. Rekap per kelompok ─────────────────────────────────
    r += 1;
    if let Some((g_hdr, g_sub, g_dat, g_tot)) = &rekap {
        pasang(ws, r, g_hdr, Some(true));
        tinggi(ws, r, 14.0);
        tulis(ws, 3, r, "Jenis Kayu");
        tulis(ws, 8, r, "Volume");
        tulis(ws, 10, r, "Keterangan");
        for c in [2, 4, 5, 6, 7, 9] {
            kosongkan(ws, c, r);
        }
        r += 1;
        pasang(ws, r, g_sub, Some(true));
        tulis(ws, 8, r, "pcs");
        tulis(ws, 9, r, "m³");
        for c in [2, 3, 4, 5, 6, 7, 10] {
            kosongkan(ws, c, r);
        }
        r += 1;
        let awal_rekap = r;
        for ((kunci, _, romawi), (cnt, vol, rentang, r_tot)) in grup.iter().zip(&ringkas) {
            pasang(ws, r, g_dat, None);
            tulis(ws, 2, r, romawi);
            tulis(ws, 3, r, &format!("Kel. {kunci}"));
            // pcs = banyaknya kode batang di kelompok itu; volume = sel Total kelompoknya
            match rentang {
                Some((a, b)) if *cnt != 0 => rumus_sel(ws, 8, r, &format!("COUNTA(C{a}:C{b})"), *cnt as f64),
                _ => tulis(ws, 8, r, "-"),
            }
            if *vol != 0.0 { rumus_sel(ws, 9, r, &format!("I{r_tot}"), *vol) } else { tulis(ws, 9, r, "-") }
            for c in [4, 5, 6, 7, 10] {
                kosongkan(ws, c, r);
            }
            r += 1;
        }
        if !stapel.is_empty() {
            pasang(ws, r, g_dat, None);
            tulis(ws, 2, r, "IV");
            tulis(ws, 3, r, "Non Batang Perbatang");
            tulis(ws, 8, r, "-");
            if vol_nbpb != 0.0 { rumus_sel(ws, 9, r, &format!("H{r_total_nbpb}"), round_py(vol_nbpb, 2)) } else { tulis(ws, 9, r, "-") }
            for c in [4, 5, 6, 7, 10] {
                kosongkan(ws, c, r);
            }
            r += 1;
        }
        let total_cnt: usize = ringkas.iter().map(|x| x.0).sum();
        let total_vol: f64 = ringkas.iter().map(|x| x.1).sum::<f64>() + vol_nbpb;
        pasang(ws, r, g_tot, Some(true));
        tulis(ws, 3, r, "Grand Total");
        if total_cnt != 0 { rumus_sel(ws, 8, r, &format!("SUM(H{awal_rekap}:H{})", r - 1), total_cnt as f64) } else { tulis(ws, 8, r, "-") }
        if total_vol != 0.0 { rumus_sel(ws, 9, r, &format!("SUM(I{awal_rekap}:I{})", r - 1), round_py(total_vol, 2)) } else { tulis(ws, 9, r, "-") }
        for c in [2, 4, 5, 6, 7, 10] {
            kosongkan(ws, c, r);
        }
        r += 1;
    }

    // ── 7. Tanda tangan ───────────────────────────────────────
    let ttd = |ws: &mut Worksheet, bar: u32, cs: u32, ce: u32, teks: &str, tebal: bool, garis: bool, gaya: &Option<Vec<Style>>| {
        ws.add_merge_cells(format!("{}{bar}:{}{bar}", kol_huruf(cs), kol_huruf(ce)));
        let c = ws.get_cell_mut((cs, bar));
        c.set_value_string(teks);
        if let Some(g) = gaya.as_ref().and_then(|g| g.get(cs as usize - 1)) {
            let mut st = g.clone();
            let bd = st.get_borders_mut();
            bd.get_left_border_mut().set_border_style("none");
            bd.get_right_border_mut().set_border_style("none");
            bd.get_top_border_mut().set_border_style("none");
            bd.get_bottom_border_mut().set_border_style("none");
            c.set_style(st);
        }
        let ukuran = c.get_style().get_font().map(|f| f.get_size()).filter(|u| *u > 0.0).unwrap_or(11.0);
        let f = c.get_style_mut().get_font_mut();
        f.set_name(FONT);
        f.set_size(ukuran);
        f.set_bold(tebal);
        f.set_italic(false);
        f.set_underline(if garis { "single" } else { "none" });
        let a = c.get_style_mut().get_alignment_mut();
        if *a.get_horizontal() != HorizontalAlignmentValues::Center {
            a.set_horizontal(HorizontalAlignmentValues::Center);
            a.set_vertical(VerticalAlignmentValues::Center);
        }
    };

    r += 1;
    ttd(ws, r, 2, 5, "PT ITCI Kartika Utama", true, false, &gt_atas);
    ttd(ws, r, 6, 10, &d.nama_pembeli.clone().filter(|x| !x.is_empty()).unwrap_or_else(|| d.nama_pembeli_ttd.clone()), true, false, &gt_atas);
    r += 1;
    let pembeli_kecil = d.nama_pembeli.clone().unwrap_or_default().to_lowercase();
    let iui_itci = pembeli_kecil.contains("itci kartika utama") || pembeli_kecil.contains("itciku");
    ttd(ws, r, 2, 5, "GANISPH PKB", false, false, &gt_atas);
    ttd(ws, r, 6, 10, if iui_itci { "Petugas PHH" } else { "Pengawas Lapangan" }, false, false, &gt_atas);
    r += 1;
    for _ in 0..4 {
        tinggi(ws, r, 14.0);
        r += 1;
    }
    ttd(ws, r, 2, 5, &d.petugas.to_uppercase(), true, true, &gt_nama);
    let ttd_pembeli = if d.nama_pembeli_ttd.is_empty() { d.nama_pembeli.clone().unwrap_or_default() } else { d.nama_pembeli_ttd.clone() };
    ttd(ws, r, 6, 10, &ttd_pembeli.to_uppercase(), true, true, &gt_nama);
    r += 1;
    if !d.no_reg.is_empty() {
        ttd(ws, r, 2, 5, &format!("No. Reg : {}", d.no_reg), false, false, &gt_reg);
        r += 1;
    }

    // Area cetak A1:J{r} (dipasang pemanggil: nama terdefinisi bisa di level buku kerja)
    let area = format!("'{}'!$A$1:$J${r}", ws.get_name());

    // ── 8. Normalisasi border ─────────────────────────────────
    for c in 2..=KOLOM {
        ws.get_cell_mut((c, 16)).get_style_mut().get_borders_mut().get_bottom_border_mut().set_border_style("thin");
    }
    let maks_baru = ws.get_highest_row();
    let gt = (17..=maks_baru).rev().find(|r| baca(ws, 3, *r).trim().eq_ignore_ascii_case("grand total"));
    if let Some(gt) = gt {
        for dr in gt.saturating_sub(3)..=gt {
            for c in 2..=KOLOM {
                let st = ws.get_cell_mut((c, dr)).get_style_mut();
                let (ada_l, ada_r, ada_t, ada_b) = {
                    let b = st.get_borders_mut();
                    (ada_garis(b.get_left_border()), ada_garis(b.get_right_border()), ada_garis(b.get_top_border()), ada_garis(b.get_bottom_border()))
                };
                let b = st.get_borders_mut();
                if c == 2 {
                    b.get_left_border_mut().set_border_style("medium");
                } else if !ada_l {
                    b.get_left_border_mut().set_border_style("thin");
                }
                if c == KOLOM {
                    b.get_right_border_mut().set_border_style("medium");
                } else if !ada_r {
                    b.get_right_border_mut().set_border_style("thin");
                }
                if !ada_t {
                    b.get_top_border_mut().set_border_style("thin");
                }
                if dr == gt {
                    b.get_bottom_border_mut().set_border_style("medium");
                } else if !ada_b {
                    b.get_bottom_border_mut().set_border_style("thin");
                }
            }
        }
    }

    // Font DIN Light pada semua sel berisi
    for rr in 1..=ws.get_highest_row() {
        for c in 1..=KOLOM {
            if dikosongkan(&baca(ws, c, rr)) {
                continue;
            }
            ws.get_cell_mut((c, rr)).get_style_mut().get_font_mut().set_name(FONT);
        }
    }
    area
}

fn kol_huruf(n: u32) -> char {
    (b'A' + (n as u8 - 1)) as char
}

async fn susun(s: &AppState, id: &str) -> Result<Option<Lampiran>, ApiError> {
    let Some(ba) = ambil_ba(s, id).await? else { return Ok(None) };
    let (batang, sk, tpk, pembeli_info) = data_bap(s, &ba).await?;
    let nama_tpk = match &tpk {
        Some(t) => txt(t, "nama_tpk"),
        None => match ba.get("kode_tpk") {
            Some(Value::Null) => None,
            Some(v) => Some(crate::py::str_py(v)),
            None => Some("TPK Antara KM 0".into()),
        },
    };
    let alamat_info = pembeli_info.as_ref().and_then(|p| txt(p, "alamat"));
    let sk_pembeli = sk.as_ref().and_then(|x| txt(x, "pembeli"));
    let ba_txt = |k: &str| txt(&ba, k).filter(|x| !x.is_empty());
    let alamat = atau(ba_txt("alamat_pembeli"), if pembeli_info.is_some() { alamat_info.clone() } else { Some(String::new()) });
    let tujuan = atau(ba_txt("tujuan_pembeli"), if sk.is_some() { sk_pembeli.clone() } else { Some(String::new()) });
    let bongkar = atau(ba_txt("lokasi_bongkar"), if pembeli_info.is_some() { alamat_info } else { Some(String::new()) });
    Ok(Some(Lampiran {
        nomor_ba: txt(&ba, "nomor_ba").unwrap_or_else(|| txt(&ba, "no_ba").unwrap_or_default()),
        no_skshhk: sk.as_ref().and_then(|x| txt(x, "no_skshhk")).unwrap_or_default(),
        nama_tpk,
        total_volume: angka(&ba, "total_volume"),
        nama_pembeli: if sk.is_some() { sk_pembeli } else { Some(String::new()) },
        alamat_pembeli: alamat,
        tujuan_pembeli: tujuan,
        lokasi_bongkar: bongkar,
        petugas: txt(&ba, "pihak_pertama").unwrap_or_default(),
        no_reg: txt(&ba, "keterangan").unwrap_or_default(),
        nama_pembeli_ttd: txt(&ba, "pihak_kedua").unwrap_or_default(),
        batang,
    }))
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Result<Response, ApiError> {
    let Some(data) = susun(&s, &id).await? else {
        return Ok(ApiError::new(StatusCode::NOT_FOUND, "BAP tidak ditemukan").into_response());
    };
    let mut book = tmpl::buka(&tmpl::dir_templat().join("bap").join("Lampiran_BAPB.xlsx"))?;
    let area = {
        let ws = book.get_sheet_mut(&0).map_err(|_| crate::py::galat_500())?;
        isi(ws, &data)
    };
    // Area cetak asli templat ada di level buku kerja (kadang di level lembar): ubah, jangan dobel.
    // (`DefinedName::set_address` menambah alamat, bukan mengganti — jadi nama lama dibuang dulu.)
    book.get_defined_names_mut().retain(|n| !n.get_name().contains("Print_Area"));
    if let Ok(ws) = book.get_sheet_mut(&0) {
        ws.get_defined_names_mut().retain(|n| !n.get_name().contains("Print_Area"));
        let _ = ws.add_defined_name("_xlnm.Print_Area".to_string(), area);
        for n in ws.get_defined_names_mut() {
            n.set_local_sheet_id(0);
        }
    }
    let bytes = tmpl::simpan(&book)?;
    let no_iso = crate::dokumen_iso::no_register(&s.pool, "bap_lampiran").await;
    let nama = format!("No. {} - {}Lampiran Form BA Pengukuran Bersama.xlsx", no_urut_dari_no_ba(&id), crate::dokumen_iso::awalan_berkas(&no_iso));
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

//! Templat & unggah Excel master — padanan `routes/master.py`: `tarif-psdh` (template/upload),
//! `tpn` (template/upload), `rencana-operasional` (template/upload).

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::galat::{nama_kelas_psycopg, GENERIK};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, cd_lampiran, galat, hari_ini, jawab, Hasil};
use crate::industri_xlsx::{margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::master_tulis::{bln, kode_kontraktor, numf, numi};
use crate::py::{float_py, galat_500};
use crate::unggah::{buka, buka_aktif, Sel};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Router,
};
use rust_xlsxwriter::{DataValidation, DataValidationRule, FormatAlign, Workbook, XlsxError};
use serde_json::{json, Value};
use std::collections::HashMap;

const IZIN: &str = "master_data";

pub fn router() -> Router<AppState> {
    let batas = DefaultBodyLimit::max(50 * 1024 * 1024);
    Router::new()
        .route("/api/master/tarif-psdh/template", get(templat_tarif))
        .route("/api/master/tarif-psdh/upload", post(unggah_tarif).layer(batas.clone()))
        .route("/api/master/tpn/template", get(templat_tpn))
        .route("/api/master/tpn/upload", post(unggah_tpn).layer(batas.clone()))
        .route("/api/master/rencana-operasional/template", get(templat_renop))
        .route("/api/master/rencana-operasional/export", get(ekspor_renop))
        .route("/api/master/rencana-operasional/upload", post(unggah_renop).layer(batas))
}

fn galat_xlsx(e: XlsxError) -> ApiError {
    eprintln!("Galat Excel master: {e}");
    galat_500()
}

fn lampiran(bytes: Vec<u8>, nama: &str) -> Hasil {
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(nama))],
        bytes,
    )
        .into_response())
}

async fn ambil_berkas(mp: &mut Multipart) -> Result<Option<Vec<u8>>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let ada = f.file_name().is_some_and(|n| !n.is_empty());
            let data = f.bytes().await.map_err(|_| galat_500())?;
            if ada {
                hasil = Some(data.to_vec());
            }
        }
    }
    Ok(hasil)
}

/// Nilai sel sebagai JSON untuk fungsi bersama (`numf`, `numi`, `bln`, ...).
fn nilai(s: &Sel) -> Option<Value> {
    match s {
        Sel::Kosong => None,
        Sel::Tgl(_) => Some(Value::String(s.py_str())),
        x => x.nilai(),
    }
}

// ═══ tarif PSDH/DR ═══════════════════════════════════════════

const SORTIMEN_OK: [&str; 3] = ["KB", "KBS", "KBK"];
const NAVY: u32 = 0x1E3A5F;

async fn templat_tarif(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    let tahun_arg = a.get("tahun").cloned().filter(|x| !x.is_empty());
    let tahun_teks = tahun_arg.clone().unwrap_or_else(|| {
        use chrono::Datelike;
        hari_ini().year().to_string()
    });
    let tahun: i64 = crate::py::int_py(Some(&Value::String(tahun_teks.clone()))).ok_or_else(galat_500)?;
    let jenis = baris(&s, &Param::default(), "SELECT kode_jenis,nama_jenis,kelompok FROM m_jenis_kayu WHERE status='Aktif' ORDER BY kelompok,nama_jenis").await?;

    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Tarif PSDH DR").map_err(e)?;
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("TEMPLATE TARIF PSDH / DR - per Jenis × Sortimen × Tahun"), &F::new("DIN Light", 12.0).tebal().warna(NAVY)).map_err(e)?;
    tulis(
        ws, 1, 0,
        V::T("Isi kolom PSDH (Rp/m³) dan DR Nilai. DR Mata Uang: IDR (2025+) atau USD (data lama, isi Kurs). Baris dengan PSDH & DR kosong dilewati saat upload. Jangan ubah kolom Kode Jenis & Sortimen."),
        &F::new("DIN Light", 9.0).miring().warna(0x666666),
    )
    .map_err(e)?;
    let hdr = F::new("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(NAVY).rata(FormatAlign::Center).bungkus().garis_warna(0xC0C0C0);
    for (i, h) in ["Kode Jenis", "Nama Jenis", "Kelompok", "Sortimen", "Tahun Berlaku", "PSDH (Rp/m3)", "DR Nilai", "DR Mata Uang", "Kurs USD", "Keterangan"].iter().enumerate() {
        tulis(ws, 3, i as u16, V::T(h), &hdr).map_err(e)?;
    }
    let isi = F::new("DIN Light", 9.0).garis_warna(0xC0C0C0);
    let mut rn: u32 = 3;
    for j in &jenis {
        for srt in SORTIMEN_OK {
            rn += 1;
            let t = |k: &str| j.get(k).and_then(Value::as_str).unwrap_or("");
            tulis(ws, rn, 0, V::T(t("kode_jenis")), &isi).map_err(e)?;
            tulis(ws, rn, 1, V::T(t("nama_jenis")), &isi).map_err(e)?;
            tulis(ws, rn, 2, V::T(t("kelompok")), &isi).map_err(e)?;
            tulis(ws, rn, 3, V::T(srt), &isi).map_err(e)?;
            tulis(ws, rn, 4, V::N(tahun as f64), &isi).map_err(e)?;
            for c in [5u16, 6] {
                tulis(ws, rn, c, V::K, &isi).map_err(e)?;
            }
            tulis(ws, rn, 7, V::T("IDR"), &isi).map_err(e)?;
            for c in [8u16, 9] {
                tulis(ws, rn, c, V::K, &isi).map_err(e)?;
            }
        }
    }
    if rn > 3 {
        let dv_s = DataValidation::new().allow_list_strings(&["KB", "KBS", "KBK"]).map_err(e)?.ignore_blank(false);
        let dv_m = DataValidation::new().allow_list_strings(&["IDR", "USD"]).map_err(e)?.ignore_blank(true);
        ws.add_data_validation(4, 3, rn, 3, &dv_s).map_err(e)?;
        ws.add_data_validation(4, 7, rn, 7, &dv_m).map_err(e)?;
    }
    for (i, w) in [11.0, 22.0, 10.0, 10.0, 12.0, 14.0, 12.0, 13.0, 10.0, 24.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(4, 0).map_err(e)?;
    lampiran(simpan(wb).map_err(e)?, &format!("PUHH_Template_Tarif_PSDH_DR_{tahun_teks}.xlsx"))
}

/// `_f(v)` unggah tarif: None bila kosong / tak terbaca.
fn angka_f(s: &Sel) -> Option<f64> {
    match s {
        Sel::Kosong => None,
        Sel::Teks(t) if t.is_empty() => None,
        x => float_py(nilai(x).as_ref()),
    }
}

async fn unggah_tarif(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    let Ok(lembar) = buka_aktif(&bytes) else {
        return galat(StatusCode::BAD_REQUEST, "Berkas bukan Excel (.xlsx) valid");
    };
    // baris header: kolom A diawali "kode"
    let mut header_row: Option<u32> = None;
    for r in 1..=lembar.max_row.min(10) {
        if lembar.sel(r, 1).teks_strip().to_lowercase().starts_with("kode") {
            header_row = Some(r);
            break;
        }
    }
    let Some(header_row) = header_row else {
        return galat(StatusCode::BAD_REQUEST, "Header 'Kode Jenis' tidak ditemukan (pakai template)");
    };
    let master = baris(&s, &Param::default(), "SELECT kode_jenis,nama_jenis FROM m_jenis_kayu").await?;
    let kode_ok: std::collections::HashSet<String> = master.iter().filter_map(|j| j.get("kode_jenis").and_then(Value::as_str).map(String::from)).collect();
    let mut nama2kode: HashMap<String, String> = HashMap::new();
    for j in &master {
        nama2kode.insert(
            j.get("nama_jenis").and_then(Value::as_str).unwrap_or("").trim().to_lowercase(),
            j.get("kode_jenis").and_then(Value::as_str).unwrap_or("").to_string(),
        );
    }
    let (mut saved, mut skipped) = (0i64, 0i64);
    let mut errors: Vec<Value> = Vec::new();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    for r in (header_row + 1)..=lembar.max_row {
        let mut kode = lembar.sel(r, 1).teks_strip();
        let nama = lembar.sel(r, 2).teks_strip();
        let sortimen = lembar.sel(r, 4).teks_strip().to_uppercase();
        let tahun_v = lembar.sel(r, 5);
        let (psdh, dr) = (angka_f(&lembar.sel(r, 6)), angka_f(&lembar.sel(r, 7)));
        let mata_mentah = lembar.sel(r, 8);
        let mut mata = if mata_mentah.benar() { mata_mentah.py_str().trim().to_uppercase() } else { "IDR".to_string() };
        let kurs = angka_f(&lembar.sel(r, 9));
        let ket = lembar.sel(r, 10).teks_strip();
        let ket = if ket.is_empty() { None } else { Some(ket) };

        if kode.is_empty() && nama.is_empty() {
            continue;
        }
        if psdh.is_none() && dr.is_none() {
            skipped += 1;
            continue;
        }
        if kode.is_empty() {
            kode = nama2kode.get(&nama.to_lowercase()).cloned().unwrap_or_default();
        }
        if !kode_ok.contains(&kode) {
            errors.push(json!({ "row": r, "error": format!("Jenis '{}' tidak ada di master", if kode.is_empty() { &nama } else { &kode }) }));
            continue;
        }
        if !SORTIMEN_OK.contains(&sortimen.as_str()) {
            errors.push(json!({ "row": r, "error": format!("Sortimen '{sortimen}' tidak valid (KB/KBS/KBK)") }));
            continue;
        }
        let tahun = match float_py(nilai(&tahun_v).as_ref()).filter(|f| f.is_finite()) {
            Some(f) => f.trunc() as i64,
            None => {
                errors.push(json!({ "row": r, "error": "Tahun berlaku tidak valid" }));
                continue;
            }
        };
        if mata != "IDR" && mata != "USD" {
            mata = "IDR".into();
        }
        let mut p = Param::default();
        let v = [
            p.ikat_str(&kode),
            p.ikat_str(&sortimen),
            p.ikat_str(&tahun.to_string()),
            p.ikat_str(&crate::py::repr_float(psdh.unwrap_or(0.0))),
            p.ikat_str(&crate::py::repr_float(dr.unwrap_or(0.0))),
            p.ikat_str(&mata),
            p.ikat(kurs.map(crate::py::repr_float)),
            p.ikat(ket),
        ];
        db::jalankan(
            &mut c,
            p.kueri(&format!(
                "INSERT INTO m_tarif_psdh_dr (kode_jenis, sortimen, tahun_berlaku, psdh_rp, dr_nilai, dr_mata_uang, kurs_usd, keterangan, updated_at)
                 VALUES ({}, {}, {}::int, {}::numeric, {}::numeric, {}, {}::numeric, {}, NOW())
                 ON CONFLICT (kode_jenis, sortimen, tahun_berlaku) DO UPDATE SET
                    psdh_rp=EXCLUDED.psdh_rp, dr_nilai=EXCLUDED.dr_nilai, dr_mata_uang=EXCLUDED.dr_mata_uang,
                    kurs_usd=EXCLUDED.kurs_usd, keterangan=EXCLUDED.keterangan, updated_at=NOW()",
                v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]
            )),
        )
        .await?;
        saved += 1;
    }
    jawab(StatusCode::OK, json!({ "ok": true, "tersimpan": saved, "dilewati": skipped, "errors": errors }))
}

// ═══ TPn ═════════════════════════════════════════════════════

async fn templat_tpn(_u: AuthUser) -> Hasil {
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("TPn").map_err(e)?;
    margin_bawaan(ws);
    tulis(ws, 0, 0, V::T("TEMPLATE MASTER TPn"), &F::new("DIN Light", 12.0).tebal().warna(NAVY)).map_err(e)?;
    tulis(
        ws, 1, 0,
        V::T("Kode TPn dan Nama TPn wajib diisi; kolom lain boleh dikosongkan. Kode yang sudah ada akan diperbarui, bukan digandakan."),
        &F::new("DIN Light", 9.0).miring().warna(0x666666),
    )
    .map_err(e)?;
    let hdr = F::new("DIN Light", 10.0).tebal().warna(0xFFFFFF).latar(NAVY).rata(FormatAlign::Center).garis_warna(0xC0C0C0);
    for (i, h) in ["Kode TPn", "Nama TPn", "Blok RKT", "Petak", "Lokasi"].iter().enumerate() {
        tulis(ws, 3, i as u16, V::T(h), &hdr).map_err(e)?;
    }
    let contoh = F::new("DIN Light", 9.0).miring().warna(0x999999).garis_warna(0xC0C0C0);
    for (i, v) in ["TPN-001", "TPn Km 12", "THPB-KUKAR-RKT 2026", "AAB42A", "Tepi jalan koridor Km 12"].iter().enumerate() {
        tulis(ws, 4, i as u16, V::T(v), &contoh).map_err(e)?;
    }
    for (i, w) in [14.0, 26.0, 24.0, 10.0, 34.0].iter().enumerate() {
        ws.set_column_width(i as u16, *w).map_err(e)?;
    }
    ws.set_freeze_panes(4, 0).map_err(e)?;
    lampiran(simpan(wb).map_err(e)?, "PUHH_Template_TPn.xlsx")
}

fn kunci_tpn(s: &Sel) -> String {
    s.teks_strip().to_lowercase().replace('.', "").replace("  ", " ")
}

fn alias_tpn(k: &str) -> Option<&'static str> {
    Some(match k {
        "kode tpn" | "kode_tpn" | "kode" => "kode_tpn",
        "nama tpn" | "nama_tpn" | "nama" => "nama_tpn",
        "blok rkt" | "blok" | "kode blok" => "kode_blok",
        "petak" => "petak",
        "lokasi" => "lokasi",
        "koordinat" => "koordinat",
        "kapasitas (m3)" | "kapasitas" => "kapasitas_m3",
        "no hp petugas" | "no hp" => "no_hp_petugas",
        _ => return None,
    })
}

async fn unggah_tpn(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak ditemukan");
    };
    let lembar = match buka_aktif(&bytes) {
        Ok(l) => l,
        Err(_) => return galat(StatusCode::BAD_REQUEST, &format!("Gagal membaca Excel. {GENERIK}")),
    };
    let lebar = lembar.max_kolom();
    let tinggi = lembar.max_row.max(1);
    let mut peta: HashMap<&'static str, usize> = HashMap::new();
    let mut baris_header: Option<u32> = None;
    for ri in 1..=tinggi {
        let mut kolom: HashMap<&'static str, usize> = HashMap::new();
        for ci in 1..=lebar {
            if let Some(k) = alias_tpn(&kunci_tpn(&lembar.sel(ri, ci))) {
                kolom.insert(k, (ci - 1) as usize);
            }
        }
        if kolom.contains_key("kode_tpn") && kolom.contains_key("nama_tpn") {
            peta = kolom;
            baris_header = Some(ri);
            break;
        }
    }
    let Some(baris_header) = baris_header else {
        return galat(StatusCode::BAD_REQUEST, "Header 'Kode TPn' dan 'Nama TPn' tidak ditemukan");
    };
    let (mut baru, mut diperbarui, mut dilewati) = (0i64, 0i64, 0i64);
    let mut galat_list: Vec<String> = Vec::new();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    for ri in (baris_header + 1)..=tinggi {
        // str(row[i]).strip() bila ada dan bukan None, selain itu ""
        let ambil = |k: &str| -> String {
            match peta.get(k) {
                Some(&i) if i < lebar as usize => match lembar.sel(ri, i as u32 + 1) {
                    Sel::Kosong => String::new(),
                    x => x.py_str().trim().to_string(),
                },
                _ => String::new(),
            }
        };
        let (kode, nama) = (ambil("kode_tpn"), ambil("nama_tpn"));
        if kode.is_empty() && nama.is_empty() {
            continue;
        }
        if kode.to_uppercase() == "TPN-001" && nama.to_lowercase().starts_with("tpn km 12") {
            dilewati += 1;
            continue;
        }
        if kode.is_empty() || nama.is_empty() {
            galat_list.push(format!("Baris {ri}: kode dan nama TPn wajib diisi"));
            continue;
        }
        let opsi = |k: &str| -> Option<String> { let t = ambil(k); if t.is_empty() { None } else { Some(t) } };
        let kap = ambil("kapasitas_m3");
        let kapasitas = if kap.is_empty() { None } else { float_py(Some(&Value::String(kap.replace(',', ".")))).map(crate::py::repr_float) };
        let mut p = Param::default();
        let kd = p.ikat_str(&kode);
        let ada = crate::industri::baris_di(&mut c, &p, &format!("SELECT 1 FROM m_tpn WHERE kode_tpn={kd}")).await?;
        let mut p = Param::default();
        let v = [
            p.ikat_str(&nama),
            p.ikat(opsi("kode_blok")),
            p.ikat(opsi("petak")),
            p.ikat(opsi("lokasi")),
            p.ikat(opsi("koordinat")),
            p.ikat(kapasitas),
            p.ikat(opsi("no_hp_petugas")),
            p.ikat_str(&kode),
        ];
        if !ada.is_empty() {
            db::jalankan(
                &mut c,
                p.kueri(&format!(
                    "UPDATE m_tpn SET nama_tpn={}, kode_blok={}, petak={}, lokasi={}, koordinat={}, kapasitas_m3={}::numeric,
                                      no_hp_petugas={} WHERE kode_tpn={}",
                    v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]
                )),
            )
            .await?;
            diperbarui += 1;
        } else {
            db::jalankan(
                &mut c,
                p.kueri(&format!(
                    "INSERT INTO m_tpn(kode_tpn,nama_tpn,kode_blok,petak,lokasi,koordinat,kapasitas_m3,no_hp_petugas)
                     VALUES({}, {}, {}, {}, {}, {}, {}::numeric, {})",
                    v[7], v[0], v[1], v[2], v[3], v[4], v[5], v[6]
                )),
            )
            .await?;
            baru += 1;
        }
    }
    jawab(
        StatusCode::OK,
        json!({ "ok": true, "baru": baru, "diperbarui": diperbarui, "dilewati": dilewati, "galat": galat_list.iter().take(20).collect::<Vec<_>>() }),
    )
}

// ═══ rencana operasional ═════════════════════════════════════

/// (kunci, label, wajib?, contoh)
const RENOP_KOLOM: [(&str, &str, bool, &str); 11] = [
    ("tahun", "Tahun", true, "2026"),
    ("kode_blok", "Kode Blok", true, "THPB-KUKAR-RKT 2026"),
    ("petak", "Petak", true, "AAB42A"),
    ("bulan_penebangan", "Bulan Penebangan", false, "1"),
    ("bulan_pengukuran", "Bulan Pengukuran", false, "2"),
    ("bulan_lhp", "Bulan LHP", false, "2"),
    ("luas_ha", "Luas (Ha)", false, "12.5"),
    ("pohon", "Rencana Pohon", false, "180"),
    ("volume_m3", "Rencana Volume m3", false, "450.75"),
    ("kode_kontraktor", "Kontraktor", false, "KTR-001"),
    ("keterangan", "Keterangan", false, "Blok prioritas"),
];

async fn templat_renop(_u: AuthUser) -> Hasil {
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rencana Operasional").map_err(e)?;
    margin_bawaan(ws);
    const TEAL: u32 = 0x0D7A6E;
    const GARIS: u32 = 0xCBD5E1;
    let hdr = F::new("DIN Light", 11.0).tebal().warna(0xFFFFFF).latar(TEAL).rata(FormatAlign::Center).bungkus().garis_warna(GARIS);
    for (i, (_, label, wajib, contoh)) in RENOP_KOLOM.iter().enumerate() {
        let i = i as u16;
        tulis(ws, 0, i, V::T(label), &hdr).map_err(e)?;
        let g = F::new("DIN Light", 10.0).miring().warna(0x6B7280).latar(if *wajib { 0xE8F8F6 } else { 0xFFF8E7 }).garis_warna(GARIS);
        tulis(ws, 1, i, V::T(contoh), &g).map_err(e)?;
        ws.set_column_width(i, (label.chars().count() as f64 + 4.0).max(12.0)).map_err(e)?;
    }
    ws.set_row_height(0, 30).map_err(e)?;
    ws.set_freeze_panes(1, 0).map_err(e)?;
    let dv = DataValidation::new()
        .allow_whole_number(DataValidationRule::Between(1, 12))
        .ignore_blank(true)
        .show_error_message(true)
        .set_error_title("Bulan tidak valid")
        .map_err(e)?
        .set_error_message("Isi angka 1 sampai 12.")
        .map_err(e)?;
    for kol in [3u16, 4, 5] {
        ws.add_data_validation(2, kol, 999, kol, &dv).map_err(e)?;
    }

    let ws2 = wb.add_worksheet();
    ws2.set_name("Petunjuk").map_err(e)?;
    margin_bawaan(ws2);
    ws2.set_column_width(0, 26).map_err(e)?;
    ws2.set_column_width(1, 78).map_err(e)?;
    let baris_p = [
        ("PETUNJUK PENGISIAN", ""),
        ("", ""),
        ("Baris contoh", "Baris ke-2 hanya contoh. Hapus atau timpa sebelum diunggah."),
        ("Kolom wajib", "Tahun, Kode Blok, Petak. Baris tanpa ketiganya dilewati."),
        ("Kode Blok", "Tulis sama persis dengan Master Blok RKT, mis. THPB-KUKAR-RKT 2026."),
        ("Petak", "Kode petak, mis. AAB42A. Huruf besar/kecil tidak masalah."),
        ("Bulan", "Angka 1-12 (1 = Januari). Boleh dikosongkan."),
        ("Angka desimal", "Pakai titik, mis. 12.5. Jangan pakai pemisah ribuan."),
        ("Kontraktor", "Boleh kode (KTR-001) atau nama lengkapnya. Boleh dikosongkan."),
        ("Data yang sudah ada", "Baris dengan Tahun + Blok + Petak yang sama akan DIPERBARUI,"),
        ("", "bukan digandakan."),
    ];
    for (i, (a, b)) in baris_p.iter().enumerate() {
        tulis(ws2, i as u32, 0, V::T(a), &F::new("DIN Light", if i == 0 { 11.0 } else { 10.0 }).tebal()).map_err(e)?;
        tulis(ws2, i as u32, 1, V::T(b), &F::new("DIN Light", 10.0)).map_err(e)?;
    }
    lampiran(simpan(wb).map_err(e)?, "PUHH_Template_Rencana_Operasional.xlsx")
}

/// Ekspor Rencana Operasional. Susunan kolom = templat unggah, jadi berkasnya bisa diedit lalu
/// diunggah ulang (baris Total tanpa Tahun dilewati saat unggah).
async fn ekspor_renop(_u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    let tahun: Option<i32> = a.get("tahun").and_then(|t| t.trim().parse().ok());
    let mut q = sqlx::query(
        "SELECT tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran, bulan_lhp,
                luas_ha::float AS luas_ha, pohon, volume_m3::float AS volume_m3, kode_kontraktor, keterangan
         FROM m_rencana_operasional WHERE ($1::int IS NULL OR tahun=$1)
         ORDER BY tahun DESC, kode_blok, petak",
    );
    q = q.bind(tahun);
    let Value::Array(rows) = db::daftar(&s.pool, q).await? else { return Err(galat_500()) };
    let e = galat_xlsx;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Rencana Operasional").map_err(e)?;
    margin_bawaan(ws);
    let hdr = F::lap("DIN Light", 11.0).tebal().latar(0x8FAADC).rata(FormatAlign::Center).bungkus().garis();
    let sel = F::lap("DIN Light", 10.0).garis();
    let total = F::lap("DIN Light", 10.0).tebal().latar(0xFFF2CC).garis();
    for (i, (_, label, _, _)) in RENOP_KOLOM.iter().enumerate() {
        tulis(ws, 0, i as u16, V::T(label), &hdr).map_err(e)?;
        ws.set_column_width(i as u16, (label.chars().count() as f64 + 4.0).max(12.0)).map_err(e)?;
    }
    ws.set_column_width(1, 24).map_err(e)?;
    ws.set_row_height(0, 30).map_err(e)?;
    ws.set_freeze_panes(1, 0).map_err(e)?;
    let mut jumlah = [0f64; 3];
    for (r, row) in rows.iter().enumerate() {
        let r = r as u32 + 1;
        for (c, (k, _, _, _)) in RENOP_KOLOM.iter().enumerate() {
            let v = row.get(*k).unwrap_or(&Value::Null);
            let teks;
            let isi = match v {
                Value::Number(n) => V::N(n.as_f64().unwrap_or(0.0)),
                Value::String(t) => { teks = t.clone(); V::T(&teks) }
                _ => V::K,
            };
            if let (Some(j), Value::Number(n)) = ([6usize, 7, 8].iter().position(|x| *x == c), v) {
                jumlah[j] += n.as_f64().unwrap_or(0.0);
            }
            tulis(ws, r, c as u16, isi, &sel).map_err(e)?;
        }
    }
    let rt = rows.len() as u32 + 1;
    for c in 0..RENOP_KOLOM.len() as u16 {
        tulis(ws, rt, c, if c == 1 { V::T("Total") } else { V::K }, &total).map_err(e)?;
    }
    for (j, (c, huruf)) in [(6u16, "G"), (7, "H"), (8, "I")].into_iter().enumerate() {
        let rumus = format!("SUM({huruf}2:{huruf}{rt})");
        tulis(ws, rt, c, V::RN(&rumus, jumlah[j]), &total).map_err(e)?;
    }
    let nama = match tahun {
        Some(t) => format!("PUHH_Rencana_Operasional_{t}.xlsx"),
        None => "PUHH_Rencana_Operasional.xlsx".to_string(),
    };
    lampiran(simpan(wb).map_err(e)?, &nama)
}

async fn unggah_renop(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("operator")?;
    u.butuh_izin(&s.pool, IZIN).await?;
    let Some(bytes) = ambil_berkas(&mut mp).await? else {
        return galat(StatusCode::BAD_REQUEST, "Berkas belum dipilih");
    };
    let Ok(lembar) = buka(&bytes, "Rencana Operasional") else {
        return galat(StatusCode::BAD_REQUEST, "Berkas tidak bisa dibaca. Pastikan berformat .xlsx");
    };
    let mut judul: HashMap<&str, u32> = HashMap::new();
    for i in 1..=lembar.max_kolom() {
        let teks = lembar.sel(1, i).teks_strip().to_lowercase();
        for (k, label, _, _) in RENOP_KOLOM {
            if teks == label.to_lowercase() || teks == k {
                judul.insert(k, i);
            }
        }
    }
    let kurang: Vec<&str> = RENOP_KOLOM.iter().filter(|(k, _, w, _)| *w && !judul.contains_key(k)).map(|(_, l, _, _)| *l).collect();
    if !kurang.is_empty() {
        return galat(StatusCode::BAD_REQUEST, &format!("Kolom wajib tidak ditemukan: {}", kurang.join(", ")));
    }
    let ambil = |r: u32, k: &str| -> Sel { judul.get(k).map_or(Sel::Kosong, |c| lembar.sel(r, *c)) };

    let (mut baru, mut diperbarui, mut dilewati) = (0i64, 0i64, 0i64);
    let mut galat_list: Vec<String> = Vec::new();
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    for no in 2..=lembar.max_row {
        let tahun = numi(nilai(&ambil(no, "tahun")).as_ref());
        let blok = ambil(no, "kode_blok").teks_strip();
        let petak = ambil(no, "petak").teks_strip().to_uppercase();
        let tahun_n: Option<i64> = tahun.as_deref().and_then(|t| t.parse().ok()).filter(|n| *n != 0);
        let Some(tahun_n) = tahun_n.filter(|_| !blok.is_empty() && !petak.is_empty()) else {
            dilewati += 1;
            continue;
        };
        if petak == "AAB42A" && blok == "THPB-KUKAR-RKT 2026" && tahun_n == 2026 && ambil(no, "keterangan").teks_strip() == "Blok prioritas" {
            dilewati += 1;
            continue;
        }
        let kontraktor = kode_kontraktor(&mut c, nilai(&ambil(no, "kode_kontraktor")).as_ref()).await?;
        let ket = { let t = ambil(no, "keterangan").teks_strip(); if t.is_empty() { None } else { Some(t) } };
        let bulan3 = [
            bln(nilai(&ambil(no, "bulan_penebangan")).as_ref()),
            bln(nilai(&ambil(no, "bulan_pengukuran")).as_ref()),
            bln(nilai(&ambil(no, "bulan_lhp")).as_ref()),
        ];
        let (luas, pohon, volume) = (
            numf(nilai(&ambil(no, "luas_ha")).as_ref()),
            numi(nilai(&ambil(no, "pohon")).as_ref()),
            numf(nilai(&ambil(no, "volume_m3")).as_ref()),
        );
        let hasil = async {
            let ada = {
                let mut q = Param::default();
                let (a, b, cc) = (q.ikat_str(&tahun_n.to_string()), q.ikat_str(&blok), q.ikat_str(&petak));
                q.kueri(&format!("SELECT id FROM m_rencana_operasional WHERE tahun={a}::int AND kode_blok={b} AND petak={cc}"))
                    .fetch_optional(&mut *c)
                    .await?
                    .map(|r| db::baris_ke_json(&r))
            };
            let mut p = Param::default();
            match ada {
                Some(row) => {
                    let id = row.get("id").and_then(Value::as_i64).unwrap_or(0);
                    let v = [
                        p.ikat(bulan3[0].clone()),
                        p.ikat(bulan3[1].clone()),
                        p.ikat(bulan3[2].clone()),
                        p.ikat(luas.clone()),
                        p.ikat(pohon.clone()),
                        p.ikat(volume.clone()),
                        p.ikat(kontraktor.clone()),
                        p.ikat(ket.clone()),
                        p.ikat_str(&id.to_string()),
                    ];
                    p.kueri(&format!(
                        "UPDATE m_rencana_operasional SET bulan_penebangan={}::smallint, bulan_pengukuran={}::smallint, bulan_lhp={}::smallint,
                                luas_ha={}::numeric, pohon={}::int, volume_m3={}::numeric, kode_kontraktor={}, keterangan={}, updated_at=NOW()
                         WHERE id={}::int",
                        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]
                    ))
                    .execute(&mut *c)
                    .await?;
                    Ok::<bool, sqlx::Error>(true)
                }
                None => {
                    let v = [
                        p.ikat_str(&tahun_n.to_string()),
                        p.ikat_str(&blok),
                        p.ikat_str(&petak),
                        p.ikat(bulan3[0].clone()),
                        p.ikat(bulan3[1].clone()),
                        p.ikat(bulan3[2].clone()),
                        p.ikat(luas.clone()),
                        p.ikat(pohon.clone()),
                        p.ikat(volume.clone()),
                        p.ikat(kontraktor.clone()),
                        p.ikat(ket.clone()),
                    ];
                    p.kueri(&format!(
                        "INSERT INTO m_rencana_operasional (tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran, bulan_lhp,
                                luas_ha, pohon, volume_m3, kode_kontraktor, keterangan)
                         VALUES ({}::int, {}, {}, {}::smallint, {}::smallint, {}::smallint, {}::numeric, {}::int, {}::numeric, {}, {})",
                        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10]
                    ))
                    .execute(&mut *c)
                    .await?;
                    Ok(false)
                }
            }
        }
        .await;
        match hasil {
            Ok(true) => diperbarui += 1,
            Ok(false) => baru += 1,
            Err(e) => {
                dilewati += 1;
                if galat_list.len() < 10 {
                    galat_list.push(format!("Baris {no}: {}", nama_kelas_psycopg(&e)));
                }
            }
        }
    }
    jawab(StatusCode::OK, json!({ "ok": true, "baru": baru, "diperbarui": diperbarui, "dilewati": dilewati, "galat": galat_list }))
}

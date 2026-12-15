//! Laporan Monitoring dan Evaluasi Penatausahaan Hasil Hutan (formulir ITCI.FRM.PUH.01.11.00).
//!
//! `GET /api/laporan/monev-puhh?tahun=` (data + isian + petugas, SATU kueri), `PUT` (isian, operator+),
//! `GET …/download?tahun=&kecuali=` (Excel dibangun dari kode, meniru formulir). `kecuali` = daftar
//! `kode_blok|petak` dipisah koma: petak TANPA realisasi pengukuran yang tidak diikutkan (menaikkan persentase);
//! tanpa parameter `kecuali` dipakai pilihan tersimpan (`Isian::kecuali`, per tahun).
//! Nama blok = `m_blok_rkt.nama_blok` (kosong = kode blok).
//! Blok = `m_blok_rkt.tahun_rkt = tahun` (RKT tahun itu + CO yang dikerjakan tahun itu).
//! Rencana Tebang = pohon LHC per blok × petak. Pengukuran = batang `t_lhc_pengukuran` yang barcodenya
//! (tanpa akhiran `.NN`) cocok dengan pohon LHC petak itu, seluruh waktu. Persentase = rumus Excel
//! `ROUND(a/b*100,2)` (angka biasa, kolomnya sudah berjudul %).
//! Isian (kendala, saran, penanda tangan) disimpan di `t_app_config` kunci `monev_puhh_<tahun>`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{cd_lampiran, galat, jawab, Hasil, Q};
use crate::industri_xlsx::{alamat, gabung, pasang_logo, simpan, tulis, F, V, MIME_XLSX};
use crate::py::{arg, galat_500, Badan};
use axum::{extract::State, http::header, http::StatusCode, response::IntoResponse, routing::get, Router};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/monev-puhh", get(data).put(simpan_isian))
        .route("/api/laporan/monev-puhh/download", get(unduh))
}

const KUNCI_ISO: &str = "monev_puhh";
const FONT: &str = "DIN Light";
const N0: &str = "#,##0;-#,##0;\"-\"";
const N2: &str = "#,##0.00;-#,##0.00;\"-\"";
const PERSEN: &str = "0.00";

const SQL: &str = r#"
WITH b AS (SELECT kode_blok, COALESCE(NULLIF(TRIM(nama_blok), ''), kode_blok) AS nama_blok
            FROM m_blok_rkt WHERE TRIM(tahun_rkt) = $1::int::text),
lhc AS (SELECT kode_blok, UPPER(TRIM(id_petak)) AS petak, id_barcode, volume_m3
          FROM t_lhc WHERE kode_blok IN (SELECT kode_blok FROM b) AND COALESCE(TRIM(id_petak), '') <> ''),
rt AS (SELECT kode_blok, petak, COUNT(*)::float8 AS n, COALESCE(SUM(volume_m3), 0)::float8 AS vol FROM lhc GROUP BY 1, 2),
pohon AS (SELECT DISTINCT kode_blok, petak, id_barcode FROM lhc),
uk AS (SELECT pohon.kode_blok, pohon.petak, COUNT(*)::float8 AS btg, COALESCE(SUM(p.volume_m3), 0)::float8 AS vol
         FROM t_lhc_pengukuran p JOIN pohon ON regexp_replace(p.id_barcode, '\.\d+$', '') = pohon.id_barcode
        GROUP BY 1, 2)
SELECT json_build_object(
  'baris', COALESCE((SELECT json_agg(json_build_object('kode_blok', rt.kode_blok, 'nama_blok', b.nama_blok, 'petak', rt.petak, 'n', rt.n, 'vol', rt.vol,
                                     'btg', COALESCE(uk.btg, 0), 'vol_ukur', COALESCE(uk.vol, 0)) ORDER BY rt.kode_blok COLLATE "C", rt.petak COLLATE "C")
                       FROM rt JOIN b USING (kode_blok) LEFT JOIN uk USING (kode_blok, petak)), '[]'::json),
  'isian', (SELECT value::json FROM t_app_config WHERE key = 'monev_puhh_' || $1::text),
  'petugas', COALESCE((SELECT json_agg(json_build_object('id', id, 'nama', nama, 'jabatan', jabatan, 'jenis', jenis, 'no_reg', no_reg)
                                ORDER BY jenis, nama) FROM m_petugas WHERE status = 'Aktif'), '[]'::json))"#;

#[derive(Deserialize)]
struct BarisDb {
    kode_blok: String,
    nama_blok: String,
    petak: String,
    n: f64,
    vol: f64,
    btg: f64,
    vol_ukur: f64,
}

#[derive(Serialize)]
struct Petak {
    petak: String,
    n: f64,
    vol: f64,
    btg: f64,
    vol_ukur: f64,
}

#[derive(Serialize)]
struct Blok {
    kode_blok: String,
    label: String,
    petak: Vec<Petak>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
struct Isian {
    kendala: Vec<String>,
    saran: Vec<String>,
    ttd_gm: Option<i64>,
    ttd_kasie: Option<i64>,
    ttd_ganisph: Option<i64>,
    /// petak tanpa realisasi yang tidak diikutkan, kunci `kode_blok|petak`
    kecuali: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
struct Petugas {
    id: i64,
    nama: String,
    #[serde(default)]
    jabatan: Option<String>,
    #[serde(default)]
    jenis: Option<String>,
    #[serde(default)]
    no_reg: Option<String>,
}

struct Data {
    blok: Vec<Blok>,
    isian: Isian,
    tersimpan: bool,
    petugas: Vec<Petugas>,
}

fn susun(rows: Vec<BarisDb>) -> Vec<Blok> {
    let mut out: Vec<Blok> = Vec::new();
    for r in rows {
        if out.last().map(|b| b.kode_blok != r.kode_blok).unwrap_or(true) {
            out.push(Blok { label: r.nama_blok.clone(), kode_blok: r.kode_blok.clone(), petak: Vec::new() });
        }
        if let Some(b) = out.last_mut() {
            b.petak.push(Petak { petak: r.petak, n: r.n, vol: r.vol, btg: r.btg, vol_ukur: r.vol_ukur });
        }
    }
    out
}

/// Buang petak tanpa realisasi pengukuran yang kuncinya (`kode_blok|petak`) ada di `kecuali`; blok kosong ikut hilang.
/// Petak yang sudah diukur tidak bisa dikecualikan.
fn saring(blok: &mut Vec<Blok>, kecuali: &str) {
    let k: std::collections::HashSet<&str> = kecuali.split(',').map(str::trim).filter(|x| !x.is_empty()).collect();
    if k.is_empty() {
        return;
    }
    for b in blok.iter_mut() {
        let kode = b.kode_blok.clone();
        b.petak.retain(|p| p.btg > 0.0 || !k.contains(format!("{kode}|{}", p.petak).as_str()));
    }
    blok.retain(|b| !b.petak.is_empty());
}

fn tahun_arg(a: &HashMap<String, String>) -> Result<i32, ApiError> {
    arg(a, "tahun")
        .trim()
        .parse::<i32>()
        .ok()
        .filter(|y| (2000..=2100).contains(y))
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "tahun wajib (2000–2100)"))
}

async fn muat(s: &AppState, y: i32) -> Result<Data, ApiError> {
    let (v,): (Value,) = sqlx::query_as(SQL).bind(y).persistent(false).fetch_one(&s.pool).await.map_err(db::galat_db)?;
    let rows: Vec<BarisDb> = serde_json::from_value(v["baris"].clone()).map_err(|_| galat_500())?;
    let petugas: Vec<Petugas> = serde_json::from_value(v["petugas"].clone()).unwrap_or_default();
    let tersimpan = !v["isian"].is_null();
    let mut isian: Isian = serde_json::from_value(v["isian"].clone()).unwrap_or_default();
    // Penanda tangan bawaan: GM & Kasie dari pimpinan menurut jabatannya, GANISPH yang pertama.
    let cari = |jenis: &str, kata: &str| {
        petugas
            .iter()
            .find(|p| p.jenis.as_deref() == Some(jenis) && p.jabatan.as_deref().unwrap_or("").to_lowercase().contains(kata))
            .map(|p| p.id)
    };
    isian.ttd_gm = isian.ttd_gm.or_else(|| cari("pimpinan", "gm"));
    isian.ttd_kasie = isian.ttd_kasie.or_else(|| cari("pimpinan", "kasie"));
    isian.ttd_ganisph = isian.ttd_ganisph.or_else(|| cari("ganisph", ""));
    Ok(Data { blok: susun(rows), isian, tersimpan, petugas })
}

async fn data(_u: AuthUser, State(s): State<AppState>, axum::extract::Query(a): Q) -> Hasil {
    let y = tahun_arg(&a)?;
    let d = muat(&s, y).await?;
    jawab(StatusCode::OK, json!({ "tahun": y, "blok": d.blok, "isian": d.isian, "tersimpan": d.tersimpan, "petugas": d.petugas }))
}

async fn simpan_isian(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let y = d
        .get("tahun")
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|t| t.trim().parse().ok())))
        .filter(|y| (2000..=2100).contains(y));
    let Some(y) = y else { return galat(StatusCode::BAD_REQUEST, "tahun wajib (2000–2100)") };
    let mut isi: Isian = match serde_json::from_value(d.get("isian").cloned().unwrap_or(Value::Null)) {
        Ok(x) => x,
        Err(e) => return galat(StatusCode::BAD_REQUEST, &format!("Isian tidak dikenali: {e}")),
    };
    for daftar in [&mut isi.kendala, &mut isi.saran] {
        daftar.iter_mut().for_each(|t| *t = t.trim().to_string());
        daftar.retain(|t| !t.is_empty());
        if daftar.len() > 50 || daftar.iter().any(|t| t.chars().count() > 2000) {
            return galat(StatusCode::BAD_REQUEST, "Kendala/saran terlalu panjang (≤ 50 butir, ≤ 2000 karakter per butir)");
        }
    }
    isi.kecuali.iter_mut().for_each(|t| *t = t.trim().to_string());
    isi.kecuali.retain(|t| !t.is_empty() && !t.contains(','));
    isi.kecuali.sort();
    isi.kecuali.dedup();
    if isi.kecuali.len() > 5000 || isi.kecuali.iter().any(|t| t.chars().count() > 200) {
        return galat(StatusCode::BAD_REQUEST, "Daftar petak dikecualikan terlalu panjang");
    }
    let teks = serde_json::to_string(&isi).map_err(|_| galat_500())?;
    let mut p = Param::default();
    let (tk, tv) = (p.ikat_str(&format!("monev_puhh_{y}")), p.ikat_str(&teks));
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        p.kueri(&format!(
            "INSERT INTO t_app_config(key, value, updated_at) VALUES ({tk}, {tv}, NOW())
             ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()"
        )),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "ok": true, "tahun": y }))
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, axum::extract::Query(a): Q) -> Hasil {
    let y = tahun_arg(&a)?;
    let mut d = muat(&s, y).await?;
    let kecuali = a.get("kecuali").cloned().unwrap_or_else(|| d.isian.kecuali.join(","));
    saring(&mut d.blok, &kecuali);
    let kode_form = crate::dokumen_iso::no_register(&s.pool, KUNCI_ISO).await;
    let bytes = buat_xlsx(&d, y, &kode_form).map_err(|e| {
        eprintln!("Galat Excel Monev PUHH: {e}");
        galat_500()
    })?;
    let nama = format!("{}Laporan Monev PUHH Tahun {y}.xlsx", crate::dokumen_iso::awalan_berkas(&kode_form));
    Ok(([(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

// ═══ Excel ══════════════════════════════════════════════════

fn f() -> F {
    F::new(FONT, 11.0)
}

fn sel() -> F {
    f().garis().rata(FormatAlign::Center)
}

/// Rumus pembagian sebagai persen (kosong bila pembaginya nol) beserta hasil tersimpannya.
fn tulis_persen(ws: &mut Worksheet, r: u32, c: u16, a: (u32, u16, f64), b: (u32, u16, f64), g: &F) -> Result<(), XlsxError> {
    let (sa, sb) = (alamat(a.0, a.1), alamat(b.0, b.1));
    let rumus = format!("IF(N({sb})=0,\"\",ROUND({sa}/{sb}*100,2))");
    if b.2 != 0.0 {
        tulis(ws, r, c, V::RN(&rumus, (a.2 / b.2 * 10_000.0).round() / 100.0), g)
    } else {
        tulis(ws, r, c, V::RT(&rumus, ""), g)
    }
}

/// Kolom n/btg = bilangan bulat, kolom volume = 2 desimal.
fn fmt_kolom(c: u16, kolom_bulat: u16) -> &'static str {
    if c % 2 == kolom_bulat % 2 { N0 } else { N2 }
}

fn buat_xlsx(d: &Data, y: i32, kode_form: &str) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Monev PUHH")?;
    for (i, w) in [4.44, 6.22, 18.0, 11.22, 10.22, 10.44, 9.22, 10.44, 9.22, 10.44].iter().enumerate() {
        ws.set_column_width(i as u16, *w)?;
    }
    let head = sel().tebal().bungkus();
    let gt = sel().tebal();
    let tengah = f().rata(FormatAlign::Center);

    if !kode_form.is_empty() {
        gabung(ws, 0, 8, 0, 9, V::T(kode_form), &f().rata(FormatAlign::Right))?;
    }
    pasang_logo(ws, 0, 1, 196, 76, 0, 4)?;
    let mut r: u32 = 5;
    for t in ["LAPORAN MONITORING DAN EVALUASI", "PENATAUSAHAAN HASIL HUTAN", &format!("Tahun {y}")] {
        gabung(ws, r, 1, r, 9, V::T(t), &f().tebal().rata(FormatAlign::Center))?;
        r += 1;
    }
    r += 1;

    // I. Rincian
    tulis(ws, r, 1, V::T("I."), &f().tebal().rata(FormatAlign::Center))?;
    tulis(ws, r, 2, V::T("Rincian"), &f().tebal())?;
    r += 1;
    let (h1, h2) = (r, r + 1);
    gabung(ws, h1, 1, h2, 1, V::T("No"), &head)?;
    gabung(ws, h1, 2, h2, 2, V::T("Blok RKT"), &head)?;
    gabung(ws, h1, 3, h2, 3, V::T("Petak"), &head)?;
    gabung(ws, h1, 4, h1, 5, V::T("Rencana Tebang"), &head)?;
    gabung(ws, h1, 6, h1, 7, V::T("Pengukuran"), &head)?;
    gabung(ws, h1, 8, h1, 9, V::T("Persentase (%)"), &head)?;
    for (c, t) in [(4, "n"), (5, "Vol (m³)"), (6, "btg"), (7, "Vol (m³)"), (8, "btg"), (9, "Vol (m³)")] {
        tulis(ws, h2, c, V::T(t), &head)?;
    }
    r = h2 + 1;
    let awal_data = r;
    let mut no = 0;
    // label, baris awal, baris akhir, [n, vol, btg, vol_ukur]
    let mut rentang: Vec<(String, u32, u32, [f64; 4])> = Vec::new();
    for b in &d.blok {
        let r0 = r;
        let mut jml = [0.0; 4];
        for p in &b.petak {
            no += 1;
            tulis(ws, r, 1, V::N(no as f64), &sel())?;
            tulis(ws, r, 3, V::T(&p.petak), &sel())?;
            tulis(ws, r, 4, V::N(p.n), &sel().angka(N0))?;
            tulis(ws, r, 5, V::N(p.vol), &sel().angka(N2))?;
            if p.btg > 0.0 {
                tulis(ws, r, 6, V::N(p.btg), &sel().angka(N0))?;
                tulis(ws, r, 7, V::N(p.vol_ukur), &sel().angka(N2))?;
                tulis_persen(ws, r, 8, (r, 6, p.btg), (r, 4, p.n), &sel().angka(PERSEN))?;
                tulis_persen(ws, r, 9, (r, 7, p.vol_ukur), (r, 5, p.vol), &sel().angka(PERSEN))?;
            } else {
                for c in 6..=9 {
                    tulis(ws, r, c, V::K, &sel())?;
                }
            }
            for (j, v) in [p.n, p.vol, p.btg, p.vol_ukur].iter().enumerate() {
                jml[j] += v;
            }
            r += 1;
        }
        if r > r0 + 1 {
            gabung(ws, r0, 2, r - 1, 2, V::T(&b.label), &sel().bungkus())?;
        } else {
            tulis(ws, r0, 2, V::T(&b.label), &sel().bungkus())?;
        }
        rentang.push((b.label.clone(), r0, r - 1, jml));
    }
    if d.blok.is_empty() {
        gabung(ws, r, 1, r, 9, V::T("Belum ada data LHC untuk blok RKT tahun ini"), &sel())?;
        r += 1;
    }
    let tot: [f64; 4] = rentang.iter().fold([0.0; 4], |mut a, x| {
        (0..4).for_each(|j| a[j] += x.3[j]);
        a
    });
    let akhir_data = r.saturating_sub(1).max(awal_data);
    gabung(ws, r, 1, r, 3, V::T("Total"), &gt)?;
    for (j, c) in (4u16..=7).enumerate() {
        let rumus = format!("SUM({}:{})", alamat(awal_data, c), alamat(akhir_data, c));
        tulis(ws, r, c, V::RN(&rumus, tot[j]), &gt.clone().angka(fmt_kolom(c, 4)))?;
    }
    tulis_persen(ws, r, 8, (r, 6, tot[2]), (r, 4, tot[0]), &gt.clone().angka(PERSEN))?;
    tulis_persen(ws, r, 9, (r, 7, tot[3]), (r, 5, tot[1]), &gt.clone().angka(PERSEN))?;
    r += 2;

    // II. Rekapitulasi per blok
    tulis(ws, r, 1, V::T("II."), &f().tebal().rata(FormatAlign::Center))?;
    tulis(ws, r, 2, V::T("Rekapitulasi"), &f().tebal())?;
    r += 1;
    let (h1, h2) = (r, r + 1);
    gabung(ws, h1, 1, h2, 1, V::T("No."), &head)?;
    gabung(ws, h1, 2, h2, 2, V::T("Blok RKT"), &head)?;
    gabung(ws, h1, 3, h1, 4, V::T("Rencana Tebang"), &head)?;
    gabung(ws, h1, 5, h1, 6, V::T("Realisasi Pengukuran"), &head)?;
    gabung(ws, h1, 7, h1, 8, V::T("Prosentase (%)"), &head)?;
    for (c, t) in [(3, "n"), (4, "Vol (m³)"), (5, "btg"), (6, "Vol (m³)"), (7, "btg"), (8, "Vol (m³)")] {
        tulis(ws, h2, c, V::T(t), &head)?;
    }
    r = h2 + 1;
    let awal_rekap = r;
    for (i, (label, a, z, jml)) in rentang.iter().enumerate() {
        tulis(ws, r, 1, V::N((i + 1) as f64), &sel())?;
        tulis(ws, r, 2, V::T(label), &sel().bungkus())?;
        for (j, c) in (3u16..=6).enumerate() {
            let rumus = format!("SUM({}:{})", alamat(*a, c + 1), alamat(*z, c + 1));
            tulis(ws, r, c, V::RN(&rumus, jml[j]), &sel().angka(fmt_kolom(c, 3)))?;
        }
        tulis_persen(ws, r, 7, (r, 5, jml[2]), (r, 3, jml[0]), &sel().angka(PERSEN))?;
        tulis_persen(ws, r, 8, (r, 6, jml[3]), (r, 4, jml[1]), &sel().angka(PERSEN))?;
        r += 1;
    }
    if !rentang.is_empty() {
        gabung(ws, r, 1, r, 2, V::T("Total"), &gt)?;
        for (j, c) in (3u16..=6).enumerate() {
            let rumus = format!("SUM({}:{})", alamat(awal_rekap, c), alamat(r - 1, c));
            tulis(ws, r, c, V::RN(&rumus, tot[j]), &gt.clone().angka(fmt_kolom(c, 3)))?;
        }
        tulis_persen(ws, r, 7, (r, 5, tot[2]), (r, 3, tot[0]), &gt.clone().angka(PERSEN))?;
        tulis_persen(ws, r, 8, (r, 6, tot[3]), (r, 4, tot[1]), &gt.clone().angka(PERSEN))?;
        r += 1;
    }
    r += 1;

    // III. Kendala, IV. Saran
    let titik = vec!["…………………………………".to_string()];
    for (no_bab, judul, daftar) in [("III.", "Kendala", &d.isian.kendala), ("IV.", "Saran", &d.isian.saran)] {
        tulis(ws, r, 1, V::T(no_bab), &f().tebal().rata(FormatAlign::Center))?;
        tulis(ws, r, 2, V::T(judul), &f().tebal())?;
        r += 1;
        let isi = if daftar.is_empty() { &titik } else { daftar };
        for (i, t) in isi.iter().enumerate() {
            tulis(ws, r, 1, V::N((i + 1) as f64), &tengah)?;
            gabung(ws, r, 2, r, 9, V::T(t), &f().bungkus())?;
            // shortcut: tinggi baris diperkirakan ±95 karakter per baris lebar C:J, bukan diukur dari font.
            let baris = (t.chars().count() as f64 / 95.0).ceil().max(1.0);
            ws.set_row_height(r, 15.0 * baris)?;
            r += 1;
        }
        r += 2;
    }

    // Tanda tangan
    let orang = |id: Option<i64>| id.and_then(|i| d.petugas.iter().find(|p| p.id == i));
    let kol = [
        (2u16, 3u16, "Diketahui oleh,", "GM Operasi", orang(d.isian.ttd_gm)),
        (5, 6, "Diperiksa oleh,", "Kasie PUHH & PHH", orang(d.isian.ttd_kasie)),
        (8, 9, "Dibuat oleh,", "GANISPH -PKB", orang(d.isian.ttd_ganisph)),
    ];
    for (a, z, k1, k2, p) in &kol {
        gabung(ws, r, *a, r, *z, V::T(k1), &tengah)?;
        gabung(ws, r + 1, *a, r + 1, *z, V::T(k2), &tengah)?;
        let nama = p.map(|p| p.nama.trim().to_string()).unwrap_or_else(|| "(…………………………)".into());
        gabung(ws, r + 6, *a, r + 6, *z, V::T(&nama), &f().tebal().bawah().rata(FormatAlign::Center))?;
        if *a == 8 {
            let reg = p.and_then(|p| p.no_reg.clone()).filter(|x| !x.trim().is_empty()).unwrap_or_else(|| "…………………".into());
            gabung(ws, r + 7, *a, r + 7, *z, V::T(&format!("No. Reg: {reg}")), &tengah)?;
        }
    }
    let akhir = r + 7;

    ws.set_print_area(0, 0, akhir, 9)?;
    ws.set_portrait();
    ws.set_paper_size(9);
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.5, 0.5, 0.6, 0.6, 0.3, 0.3);
    simpan(wb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn petak_tanpa_ukur_bisa_dikecualikan() {
        let p = |petak: &str, btg: f64| BarisDb {
            kode_blok: "B1".into(), nama_blok: "Blok 1".into(), petak: petak.into(), n: 10.0, vol: 5.0, btg, vol_ukur: btg,
        };
        let mut b = susun(vec![p("A", 4.0), p("B", 0.0), p("C", 0.0)]);
        assert_eq!(b[0].label, "Blok 1");
        saring(&mut b, "B1|B, B1|A");
        // A sudah diukur: tetap; B dikecualikan; C tetap
        assert_eq!(b[0].petak.iter().map(|x| x.petak.as_str()).collect::<Vec<_>>(), ["A", "C"]);
        saring(&mut b, "B1|C");
        assert_eq!(b[0].petak.len(), 1);
        let mut kosong = susun(vec![p("Z", 0.0)]);
        saring(&mut kosong, "B1|Z");
        assert!(kosong.is_empty());
    }

    #[test]
    fn excel_monev_terbentuk() {
        let p = |petak: &str, btg: f64| BarisDb {
            kode_blok: "TPTJ-KUKAR-RKT 2026".into(), nama_blok: "TPTJ-KUKAR-RKT 2026".into(), petak: petak.into(), n: 302.0, vol: 747.06,
            btg, vol_ukur: if btg > 0.0 { 390.42 } else { 0.0 },
        };
        let d = Data { blok: susun(vec![p("AK25", 213.0), p("AM25", 0.0)]), isian: Isian::default(), tersimpan: false, petugas: vec![] };
        assert_eq!(d.blok.len(), 1);
        assert_eq!(d.blok[0].petak.len(), 2);
        assert!(buat_xlsx(&d, 2026, "ITCI.FRM.PUH.01.11.00").unwrap().len() > 1000);
        let kosong = Data { blok: vec![], isian: Isian::default(), tersimpan: false, petugas: vec![] };
        assert!(buat_xlsx(&kosong, 2026, "").is_ok());
    }
}

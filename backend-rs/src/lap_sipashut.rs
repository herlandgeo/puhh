//! SIPASHUT — padanan `services/sipashut_service.py` + `sipashut_excel_service.py` dan rute
//! `/api/laporan/sipashut*` di `routes/laporan.py` (hitung, unduhan, pelaporan per batang, luas petak).

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, galat, hari_ini, jawab, Baris, Hasil, Q};
use crate::industri_xlsx::{gabung, margin_bawaan, simpan, tulis, F, V, MIME_XLSX};
use crate::lap_pemanenan::BULAN_ID;
use crate::py::{arg, benar, float_py, galat_500, int_py, repr_float, str_py, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post},
    Router,
};
use chrono::{Datelike, NaiveDate};
use rust_xlsxwriter::{FormatAlign, Workbook, Worksheet, XlsxError};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/sipashut", get(sipashut))
        .route("/api/laporan/sipashut/download", get(sipashut_unduh))
        .route("/api/laporan/sipashut/lapor/resolve", post(lapor_resolve))
        .route("/api/laporan/sipashut/lapor", get(lapor_daftar).post(lapor_buat))
        .route("/api/laporan/sipashut/lapor/massal", post(lapor_massal))
        .route("/api/laporan/sipashut/lapor/{id_kayu}", delete(lapor_hapus))
        .route("/api/laporan/sipashut/rekap-petak", get(rekap_petak))
        .route("/api/laporan/sipashut/luas-petak/realisasi", get(realisasi_daftar).post(realisasi_tambah))
        .route("/api/laporan/sipashut/luas-petak/realisasi/massal", post(realisasi_massal))
        .route("/api/laporan/sipashut/luas-petak/realisasi/{rid}", delete(realisasi_hapus).put(realisasi_ubah))
        .route("/api/laporan/sipashut/luas-petak/rekap", get(luas_rekap))
}

// ═══ hitung_sipashut ═════════════════════════════════════════

const KELAS: [&str; 6] = ["KBK", "KBS", "KB30", "KB40", "KB50", "KB60"];
const JENIS: [&str; 3] = ["Meranti", "RC", "KI"];

type Diam = [(i64, f64); 6];

fn diam_kosong() -> Diam {
    [(0, 0.0); 6]
}

struct Ext {
    d: Diam,
    total: (i64, f64),
    grand: (i64, f64),
    full: (i64, f64),
}

fn jumlah_kelas(d: &Diam, idx: &[usize]) -> (i64, f64) {
    let b: i64 = idx.iter().map(|i| d[*i].0).sum();
    let v: f64 = idx.iter().map(|i| d[*i].1).sum();
    (b, round_py(v, 2))
}

fn jadi_ext(d: Diam) -> Ext {
    Ext {
        total: jumlah_kelas(&d, &[2, 3, 4, 5]),
        grand: jumlah_kelas(&d, &[1, 2, 3, 4, 5]),
        full: jumlah_kelas(&d, &[0, 1, 2, 3, 4, 5]),
        d,
    }
}

struct Rows {
    jumlah: Ext,
    jenis: [Ext; 3],
}

type PerJenis = Vec<(String, Diam)>;

fn buat_row(per_jenis: &PerJenis) -> Rows {
    let mut j = diam_kosong();
    for (_, d) in per_jenis {
        for k in 0..6 {
            j[k].0 += d[k].0;
            j[k].1 = round_py(j[k].1 + d[k].1, 2);
        }
    }
    let ambil = |n: &str| per_jenis.iter().find(|(k, _)| k == n).map(|(_, d)| *d).unwrap_or_else(diam_kosong);
    Rows { jumlah: jadi_ext(j), jenis: [jadi_ext(ambil("Meranti")), jadi_ext(ambil("RC")), jadi_ext(ambil("KI"))] }
}

fn ada_data(r: &Rows, cek_vol: bool) -> bool {
    if r.jumlah.d.iter().any(|x| x.0 != 0) {
        return true;
    }
    cek_vol && r.jumlah.d.iter().any(|x| x.1 != 0.0)
}

fn ext_json(x: &Ext) -> Value {
    let mut m = Map::new();
    for (i, k) in KELAS.iter().enumerate() {
        m.insert((*k).into(), json!({ "btg": x.d[i].0, "vol": x.d[i].1 }));
    }
    m.insert("total_btg".into(), json!(x.total.0));
    m.insert("total_vol".into(), json!(x.total.1));
    m.insert("grand_btg".into(), json!(x.grand.0));
    m.insert("grand_vol".into(), json!(x.grand.1));
    m.insert("full_btg".into(), json!(x.full.0));
    m.insert("full_vol".into(), json!(x.full.1));
    Value::Object(m)
}

fn rows_json(r: &Rows) -> Value {
    json!({ "jumlah": ext_json(&r.jumlah), "Meranti": ext_json(&r.jenis[0]), "RC": ext_json(&r.jenis[1]), "KI": ext_json(&r.jenis[2]) })
}

fn acc(store: &mut HashMap<(i64, String), PerJenis>, bulan: i64, key: &str, jenis: &str, kelas: &str, btg: i64, vol: f64) {
    let e = store.entry((bulan, key.to_string())).or_default();
    if !e.iter().any(|(k, _)| k == jenis) {
        e.push((jenis.to_string(), diam_kosong()));
    }
    let d = &mut e.iter_mut().find(|(k, _)| k == jenis).unwrap().1;
    if let Some(i) = KELAS.iter().position(|k| *k == kelas) {
        d[i].0 += btg;
        d[i].1 = round_py(d[i].1 + vol, 2);
    }
}

fn gabung_per_jenis(target: &mut PerJenis, sumber: &PerJenis) {
    for (jenis, d) in sumber {
        if !target.iter().any(|(k, _)| k == jenis) {
            target.push((jenis.clone(), diam_kosong()));
        }
        let t = &mut target.iter_mut().find(|(k, _)| k == jenis).unwrap().1;
        for k in 0..6 {
            t[k].0 += d[k].0;
            t[k].1 = round_py(t[k].1 + d[k].1, 2);
        }
    }
}

struct Kat {
    tipe: &'static str,
    label: String,
    rows: Rows,
}

pub struct Data {
    tahun: i64,
    bulan_akhir: usize,
    bulan: Vec<(usize, Vec<Kat>)>,
    total_label: String,
    total: Vec<Kat>,
    grand: Vec<(&'static str, String, Rows)>,
}

const KELAS_SQL: &str = "CASE WHEN {c} <= 19 THEN 'KBK' WHEN {c} <= 29 THEN 'KBS' WHEN {c} <= 39 THEN 'KB30'
        WHEN {c} <= 49 THEN 'KB40' WHEN {c} <= 59 THEN 'KB50' ELSE 'KB60' END";

fn kelas_sql(col: &str) -> String {
    KELAS_SQL.replace("{c}", col)
}

fn jenis_norm(r: &Baris) -> &'static str {
    match r.get("kelompok_jenis").and_then(Value::as_str) {
        Some("Meranti") => "Meranti",
        Some("RC") => "RC",
        _ => "KI",
    }
}

pub async fn hitung(s: &AppState, tahun: i64, bulan_akhir: Option<i64>) -> Result<Data, ApiError> {
    let ba = match bulan_akhir {
        Some(b) if b != 0 => b as usize,
        _ => 12,
    };
    let kosong = Param::default();
    let kl = kelas_sql("diameter_rata_cm");
    let kb = kelas_sql("bk.diameter_rata_cm");
    let kli = kelas_sql("l.diameter_rata_cm");
    let sql_lhp = format!(
        "SELECT EXTRACT(MONTH FROM l.tanggal_lhp)::INT AS bulan, COALESCE(l.kode_blok, 'UNKNOWN') AS kode_blok,
                COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN') AS nama_blok, l.kelompok_jenis, ({kl}) AS kelas_diam,
                COUNT(*)::bigint AS btg, COALESCE(SUM(l.volume_m3), 0)::float8 AS vol_m3
         FROM t_lhp_batang l LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
         WHERE EXTRACT(YEAR FROM l.tanggal_lhp) = {tahun} AND l.tanggal_lhp IS NOT NULL AND l.status_baris != 'VOID'
         GROUP BY bulan, l.kode_blok, b.nama_blok, l.kelompok_jenis, kelas_diam
         ORDER BY bulan, l.kode_blok, l.kelompok_jenis, kelas_diam"
    );
    let kl2 = kelas_sql("l.diameter_rata_cm");
    let sql_penj = format!(
        "SELECT EXTRACT(MONTH FROM p.tanggal_skshhk)::INT AS bulan, COALESCE(l.kode_blok, 'UNKNOWN') AS kode_blok,
                COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN') AS nama_blok, l.kelompok_jenis, ({kl2}) AS kelas_diam,
                COUNT(*)::bigint AS btg, COALESCE(SUM(p.volume_jual), 0)::float8 AS vol_m3
         FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
         WHERE EXTRACT(YEAR FROM p.tanggal_skshhk) = {tahun} AND p.is_bucking = FALSE AND p.tanggal_skshhk IS NOT NULL
         GROUP BY bulan, l.kode_blok, b.nama_blok, l.kelompok_jenis, kelas_diam
         UNION ALL
         SELECT EXTRACT(MONTH FROM p.tanggal_skshhk)::INT AS bulan, COALESCE(l.kode_blok, 'UNKNOWN') AS kode_blok,
                COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN') AS nama_blok, l.kelompok_jenis, ({kb}) AS kelas_diam,
                COUNT(*)::bigint AS btg, COALESCE(SUM(p.volume_jual), 0)::float8 AS vol_m3
         FROM t_penjualan p JOIN t_bucking bk ON bk.id_potongan = p.id_kayu JOIN t_lhp_batang l ON l.id_kayu = bk.id_batang_induk
         LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
         WHERE EXTRACT(YEAR FROM p.tanggal_skshhk) = {tahun} AND p.is_bucking = TRUE AND p.tanggal_skshhk IS NOT NULL
         GROUP BY bulan, l.kode_blok, b.nama_blok, l.kelompok_jenis, kelas_diam
         ORDER BY bulan, kode_blok, kelompok_jenis, kelas_diam"
    );
    let sql_buck = format!(
        "SELECT bk_agg.bulan, l.kelompok_jenis, ({kli}) AS kelas_diam,
                (SUM(bk_agg.n_potong) - COUNT(l.id_kayu))::bigint AS btg,
                ROUND((SUM(bk_agg.vol_potong) - SUM(l.volume_m3))::numeric, 2)::float8 AS vol_m3
         FROM t_lhp_batang l
         JOIN (SELECT b.id_batang_induk, EXTRACT(MONTH FROM b.tanggal_bucking)::INT AS bulan, COUNT(*) AS n_potong,
                      SUM(b.volume_m3) AS vol_potong
               FROM t_bucking b WHERE EXTRACT(YEAR FROM b.tanggal_bucking) = {tahun} AND b.tanggal_bucking IS NOT NULL
               GROUP BY b.id_batang_induk, EXTRACT(MONTH FROM b.tanggal_bucking)) bk_agg ON bk_agg.id_batang_induk = l.id_kayu
         GROUP BY bk_agg.bulan, l.kelompok_jenis, kelas_diam
         ORDER BY bk_agg.bulan, l.kelompok_jenis, kelas_diam"
    );
    let _ = &kosong;
    let mut h = db::banyak(&s.pool, &[(&sql_lhp, &db::Param::default()), (&sql_penj, &db::Param::default()), (&sql_buck, &db::Param::default())]).await?.into_iter();
    let (lhp_rows, penj_rows, buck_rows) = (h.next().unwrap_or_default(), h.next().unwrap_or_default(), h.next().unwrap_or_default());

    let mut lhp_acc = HashMap::new();
    let mut penj_acc = HashMap::new();
    let mut buck_acc = HashMap::new();
    let mut meta_lhp: BTreeMap<String, String> = BTreeMap::new();
    let mut meta_penj: BTreeMap<String, String> = BTreeMap::new();
    let nilai = |r: &Baris| -> (i64, String, i64, f64) {
        (
            r.get("bulan").and_then(Value::as_i64).unwrap_or(0),
            r.get("kelas_diam").and_then(Value::as_str).unwrap_or("").to_string(),
            r.get("btg").and_then(Value::as_i64).unwrap_or(0),
            r.get("vol_m3").and_then(Value::as_f64).unwrap_or(0.0),
        )
    };
    for r in &lhp_rows {
        let key = r.get("kode_blok").and_then(Value::as_str).unwrap_or("").to_string();
        meta_lhp.insert(key.clone(), r.get("nama_blok").and_then(Value::as_str).unwrap_or("").to_string());
        let (b, k, n, v) = nilai(r);
        acc(&mut lhp_acc, b, &key, jenis_norm(r), &k, n, v);
    }
    for r in &penj_rows {
        let key = r.get("kode_blok").and_then(Value::as_str).unwrap_or("").to_string();
        meta_penj.insert(key.clone(), r.get("nama_blok").and_then(Value::as_str).unwrap_or("").to_string());
        let (b, k, n, v) = nilai(r);
        acc(&mut penj_acc, b, &key, jenis_norm(r), &k, n, v);
    }
    for r in &buck_rows {
        let (b, k, n, v) = nilai(r);
        acc(&mut buck_acc, b, "_bucking", jenis_norm(r), &k, n, v);
    }

    let kosong_pj: PerJenis = Vec::new();
    let mut bulan_list = Vec::new();
    let mut tot_lhp: BTreeMap<String, PerJenis> = BTreeMap::new();
    let mut tot_penj: BTreeMap<String, PerJenis> = BTreeMap::new();
    let mut tot_buck: PerJenis = Vec::new();
    for bul in 1..=ba {
        let mut kategori = Vec::new();
        for (key, nama) in &meta_lhp {
            let mb = lhp_acc.get(&(bul as i64, key.clone())).unwrap_or(&kosong_pj);
            let rows = buat_row(mb);
            if ada_data(&rows, false) {
                kategori.push(Kat { tipe: "lhp", label: format!("e-LHP {nama}"), rows });
            }
            gabung_per_jenis(tot_lhp.entry(key.clone()).or_default(), mb);
        }
        for (key, nama) in &meta_penj {
            let mb = penj_acc.get(&(bul as i64, key.clone())).unwrap_or(&kosong_pj);
            let rows = buat_row(mb);
            if ada_data(&rows, false) {
                kategori.push(Kat { tipe: "penjualan", label: format!("Penjualan (SKSHHK) {nama}"), rows });
            }
            gabung_per_jenis(tot_penj.entry(key.clone()).or_default(), mb);
        }
        let bm = buck_acc.get(&(bul as i64, "_bucking".to_string())).unwrap_or(&kosong_pj);
        let rows = buat_row(bm);
        if ada_data(&rows, true) {
            kategori.push(Kat { tipe: "bucking", label: "Bucking (Potongan)".into(), rows });
        }
        gabung_per_jenis(&mut tot_buck, bm);
        if !kategori.is_empty() {
            bulan_list.push((bul, kategori));
        }
    }

    let mut total = Vec::new();
    for (key, nama) in &meta_lhp {
        let rows = buat_row(tot_lhp.get(key).unwrap_or(&kosong_pj));
        if ada_data(&rows, false) {
            total.push(Kat { tipe: "lhp", label: format!("e-LHP {nama}"), rows });
        }
    }
    for (key, nama) in &meta_penj {
        let rows = buat_row(tot_penj.get(key).unwrap_or(&kosong_pj));
        if ada_data(&rows, false) {
            total.push(Kat { tipe: "penjualan", label: format!("Penjualan (SKSHHK) {nama}"), rows });
        }
    }
    let rows = buat_row(&tot_buck);
    if ada_data(&rows, true) {
        total.push(Kat { tipe: "bucking", label: "Bucking (Potongan)".into(), rows });
    }

    // _grand_by_tipe
    let mut urut_tipe: Vec<&'static str> = Vec::new();
    let mut akum: HashMap<&'static str, PerJenis> = HashMap::new();
    for kat in &total {
        if !akum.contains_key(kat.tipe) {
            urut_tipe.push(kat.tipe);
            akum.insert(kat.tipe, Vec::new());
        }
        let src: PerJenis = (0..3).map(|i| (JENIS[i].to_string(), kat.rows.jenis[i].d)).collect();
        gabung_per_jenis(akum.get_mut(kat.tipe).unwrap(), &src);
    }
    let grand = urut_tipe
        .into_iter()
        .map(|t| {
            let label = match t {
                "lhp" => "TOTAL SELURUH BLOK — e-LHP".to_string(),
                "penjualan" => "TOTAL SELURUH BLOK — Penjualan (SKSHHK)".to_string(),
                "bucking" => "TOTAL — Bucking (Potongan)".to_string(),
                x => format!("TOTAL SELURUH — {x}"),
            };
            (t, label, buat_row(&akum[t]))
        })
        .collect();
    Ok(Data {
        tahun,
        bulan_akhir: ba,
        bulan: bulan_list,
        total_label: format!("TOTAL KESELURUHAN s.d {} {tahun}", BULAN_ID[ba]),
        total,
        grand,
    })
}

fn kat_json(k: &Kat) -> Value {
    json!({ "tipe": k.tipe, "label": k.label, "rows": rows_json(&k.rows) })
}

fn parse_sipashut(a: &HashMap<String, String>) -> Result<Result<(i64, Option<i64>), Hasil>, ApiError> {
    let tahun = match a.get("tahun") {
        None => hari_ini().year() as i64,
        Some(t) => int_py(Some(&Value::String(t.clone()))).ok_or_else(galat_500)?,
    };
    let bulan = match a.get("bulan") {
        Some(b) if !b.is_empty() => Some(int_py(Some(&Value::String(b.clone()))).ok_or_else(galat_500)?),
        _ => None,
    };
    if let Some(b) = bulan.filter(|b| *b != 0) {
        if !(1..=12).contains(&b) {
            return Ok(Err(galat(StatusCode::BAD_REQUEST, "Bulan harus 1-12")));
        }
    }
    Ok(Ok((tahun, bulan)))
}

async fn sipashut(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (tahun, bulan) = match parse_sipashut(&a)? {
        Ok(x) => x,
        Err(r) => return r,
    };
    let d = match hitung(&s, tahun, bulan).await {
        Ok(d) => d,
        Err(_) => return galat(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan tak terduga. Coba lagi; bila berulang, hubungi admin."),
    };
    jawab(
        StatusCode::OK,
        json!({
            "tahun": d.tahun, "bulan_akhir": d.bulan_akhir, "bulan_akhir_label": BULAN_ID[d.bulan_akhir],
            "bulan": d.bulan.iter().map(|(b, kats)| json!({ "bulan": b, "label": BULAN_ID[*b], "kategori": kats.iter().map(kat_json).collect::<Vec<_>>() })).collect::<Vec<_>>(),
            "total": {
                "label": d.total_label,
                "kategori": d.total.iter().map(kat_json).collect::<Vec<_>>(),
                "grand_summary": d.grand.iter().map(|(t, l, r)| json!({ "tipe": t, "label": l, "rows": rows_json(r) })).collect::<Vec<_>>(),
            },
        }),
    )
}

// ═══ Excel ═══════════════════════════════════════════════════

fn e(x: XlsxError) -> ApiError {
    eprintln!("Galat Excel SIPASHUT: {x}");
    galat_500()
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

const FMT_BTG: &str = "#,##0;-#,##0;\"-\"";
const FMT_VOL: &str = "#,##0.00;-#,##0.00;\"-\"";
const KOLOM_AKHIR: u16 = 21; // V
const HEAD: u32 = 0x8FAADC;
const TOTAL: u32 = 0xFFF2CC;
// kolom rollup (0-based) → kolom sumber
const ROLLUP: [(u16, &[u16]); 6] = [
    (16, &[8, 10, 12, 14]),
    (17, &[9, 11, 13, 15]),
    (18, &[6, 8, 10, 12, 14]),
    (19, &[7, 9, 11, 13, 15]),
    (20, &[4, 6, 8, 10, 12, 14]),
    (21, &[5, 7, 9, 11, 13, 15]),
];

fn kolom_batang(c: u16) -> bool {
    matches!(c, 4 | 6 | 8 | 10 | 12 | 14 | 16 | 18 | 20)
}

fn jenis_label(k: &str) -> &str {
    match k {
        "jumlah" => "Jumlah",
        "Meranti" => "Meranti",
        "RC" => "Rimba Campuran",
        "KI" => "Kayu Indah",
        x => x,
    }
}

fn f8(tebal: bool, ukuran: f64) -> F {
    let g = F::new("DIN Light", ukuran);
    if tebal { g.tebal() } else { g }
}

/// Gaya sel dasar: font 9, garis tipis, latar hanya bila `fill` ada.
fn dasar(tebal: bool, fill: Option<u32>) -> F {
    let g = f8(tebal, 9.0).garis();
    match fill {
        Some(w) => g.latar(w),
        None => g,
    }
}

struct Lembar<'a> {
    ws: &'a mut Worksheet,
    ultimo: u32,
}

impl Lembar<'_> {
    fn t(&mut self, r: u32, c: u16, v: V, g: &F) -> Result<(), XlsxError> {
        self.ultimo = self.ultimo.max(r);
        tulis(self.ws, r, c, v, g)
    }
    fn g(&mut self, r1: u32, c1: u16, r2: u32, c2: u16, v: V, g: &F) -> Result<(), XlsxError> {
        self.ultimo = self.ultimo.max(r2);
        gabung(self.ws, r1, c1, r2, c2, v, g)
    }
}

fn rollup(l: &mut Lembar, r: u32, fill: Option<u32>, tebal: bool) -> Result<(), XlsxError> {
    for (col, srcs) in ROLLUP {
        let rumus = format!("={}", srcs.iter().map(|c| format!("{}{}", huruf(*c), r + 1)).collect::<Vec<_>>().join("+"));
        let g = dasar(tebal, fill).rata(FormatAlign::Right).angka(if kolom_batang(col) { FMT_BTG } else { FMT_VOL });
        l.t(r, col, V::R(&rumus), &g)?;
    }
    Ok(())
}

fn tulis_header(l: &mut Lembar, subtitle: &str, tgl_cetak: &str) -> Result<(), XlsxError> {
    crate::laporan_xlsx::pasang_logo(l.ws)?;
    for (r, h) in [(0u32, 64.0), (1, 16.0), (2, 14.0)] {
        l.ws.set_row_height(r, h)?;
    }
    l.g(0, 2, 0, 5, V::T("PT ITCI KARTIKA UTAMA"), &f8(true, 12.0).rata(FormatAlign::Left))?;
    l.g(1, 0, 1, KOLOM_AKHIR, V::T("LAPORAN SIPASHUT - PRODUKSI & PENJUALAN KAYU BULAT"), &f8(true, 10.0).rata(FormatAlign::Center).bungkus())?;
    l.g(
        2, 0, 2, KOLOM_AKHIR,
        V::T(&format!("Dicetak: {tgl_cetak}  |  {subtitle}")),
        &f8(false, 8.0).warna(0x666666).rata(FormatAlign::Center).bungkus(),
    )?;

    let (r1, r2) = (4u32, 5u32);
    l.ws.set_row_height(r1, 30)?;
    l.ws.set_row_height(r2, 30)?;
    let hdr = || f8(true, 9.0).latar(HEAD).garis().rata(FormatAlign::Center).bungkus();
    for (col, label) in [(0u16, "No."), (1, "Bulan"), (2, "Uraian"), (3, "Jenis Kayu")] {
        l.g(r1, col, r2, col, V::T(label), &hdr())?;
    }
    for (i, label) in ["KBK (≤19 cm)", "KBS (20-29 cm)", "KB30 (30-39 cm)", "KB40 (40-49 cm)", "KB50 (50-59 cm)", "KB60 (≥60 cm)"].iter().enumerate() {
        let cb = 4 + (i as u16) * 2;
        l.g(r1, cb, r1, cb + 1, V::T(label), &hdr())?;
        l.t(r2, cb, V::T("Batang"), &hdr())?;
        l.t(r2, cb + 1, V::T("Vol (m³)"), &hdr())?;
    }
    for (c, judul) in [(16u16, "Total (KB30-KB60)"), (18, "Grand Total (KBS-KB60)"), (20, "Total Semua Kelas (KBK-KB60)")] {
        l.g(r1, c, r1, c + 1, V::T(judul), &hdr())?;
        l.t(r2, c, V::T("Batang"), &hdr())?;
        l.t(r2, c + 1, V::T("Vol (m³)"), &hdr())?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn tulis_data(
    l: &mut Lembar,
    no: &mut i64,
    kats: &[Kat],
    mulai: u32,
    bulan_label: Option<&str>,
    is_total: bool,
    sumifs: Option<(u32, u32)>,
    mut jumlah_by_tipe: Option<&mut Vec<(&'static str, Vec<u32>)>>,
) -> Result<u32, XlsxError> {
    let mut cur = mulai;
    let fill = if is_total { Some(TOTAL) } else { None };
    let bulan_awal = cur;
    for kat in kats {
        let blok = [("jumlah", &kat.rows.jumlah), ("Meranti", &kat.rows.jenis[0]), ("RC", &kat.rows.jenis[1]), ("KI", &kat.rows.jenis[2])];
        for (ji, (jk, ext)) in blok.iter().enumerate() {
            let is_jml = ji == 0;
            let r = cur;
            if is_jml {
                *no += 1;
                l.t(r, 0, V::N(*no as f64), &dasar(false, fill).rata(FormatAlign::Center).bungkus())?;
            } else {
                l.t(r, 0, V::K, &dasar(false, fill).rata(FormatAlign::Center).bungkus())?;
            }
            l.t(r, 1, V::K, &dasar(false, fill).rata(FormatAlign::Center).bungkus())?;
            // label di SEMUA baris (kunci SUMIFS); di baris jenis disembunyikan lewat format ";;;"
            let gc = dasar(is_jml, fill).rata(FormatAlign::Left).bungkus();
            l.t(r, 2, V::T(&kat.label), &if is_jml { gc } else { gc.angka(";;;") })?;
            l.t(r, 3, V::T(jenis_label(jk)), &dasar(is_jml, fill).rata(FormatAlign::Left))?;
            for col in 4u16..=15 {
                let g = dasar(is_jml, fill).rata(FormatAlign::Right).angka(if kolom_batang(col) { FMT_BTG } else { FMT_VOL });
                let h = huruf(col);
                if is_jml {
                    l.t(r, col, V::R(&format!("=SUM({h}{}:{h}{})", r + 2, r + 4)), &g)?;
                } else if is_total && sumifs.is_some() {
                    let (ms, me) = sumifs.unwrap();
                    l.t(
                        r, col,
                        V::R(&format!("=SUMIFS({h}${}:{h}${},$C${}:$C${},$C{},$D${}:$D${},$D{})", ms + 1, me + 1, ms + 1, me + 1, r + 1, ms + 1, me + 1, r + 1)),
                        &g,
                    )?;
                } else {
                    let k = ((col - 4) / 2) as usize;
                    if col % 2 == 0 {
                        l.t(r, col, V::N(ext.d[k].0 as f64), &g)?;
                    } else {
                        l.t(r, col, V::N(round_py(ext.d[k].1, 2)), &g)?;
                    }
                }
            }
            rollup(l, r, fill, is_jml)?;
            if is_jml {
                if let Some(m) = jumlah_by_tipe.as_deref_mut() {
                    match m.iter_mut().find(|(t, _)| *t == kat.tipe) {
                        Some(e) => e.1.push(r + 1),
                        None => m.push((kat.tipe, vec![r + 1])),
                    }
                }
            }
            cur += 1;
        }
    }
    if let Some(lbl) = bulan_label {
        if bulan_awal < cur - 1 {
            l.g(bulan_awal, 1, cur - 1, 1, V::T(lbl), &dasar(true, fill).rata(FormatAlign::Center).bungkus())?;
        }
    }
    Ok(cur)
}

fn tulis_ringkasan(l: &mut Lembar, mut cur: u32, grand: &[(&'static str, String, Rows)], jumlah_by_tipe: &[(&'static str, Vec<u32>)]) -> Result<u32, XlsxError> {
    let fill = Some(TOTAL);
    l.ws.set_row_height(cur, 6)?;
    cur += 1;
    l.g(
        cur, 0, cur, KOLOM_AKHIR,
        V::T("RINGKASAN TOTAL — SEMUA BLOK DIGABUNG (SUBTOTAL)"),
        &f8(true, 10.0).latar(HEAD).garis().rata(FormatAlign::Center).bungkus(),
    )?;
    l.ws.set_row_height(cur, 16)?;
    cur += 1;
    for (tipe, label, _) in grand {
        let judul = match *tipe {
            "lhp" => "e-LHP (Produksi) — SEMUA BLOK",
            "penjualan" => "Penjualan (SKSHHK) — SEMUA BLOK",
            "bucking" => "Bucking (Potongan) — SELISIH",
            _ => label.as_str(),
        };
        let rows: Vec<u32> = jumlah_by_tipe.iter().find(|(t, _)| t == tipe).map(|x| x.1.clone()).unwrap_or_default();
        let r = cur;
        let tengah = dasar(false, fill).rata(FormatAlign::Center).bungkus();
        l.t(r, 0, V::K, &tengah)?;
        l.t(r, 1, V::K, &tengah)?;
        l.t(r, 2, V::T(judul), &dasar(true, fill).rata(FormatAlign::Left).bungkus())?;
        l.t(r, 3, V::T("Jumlah (semua jenis)"), &dasar(true, fill).rata(FormatAlign::Left))?;
        for col in 4u16..=15 {
            let g = dasar(true, fill).rata(FormatAlign::Right).angka(if kolom_batang(col) { FMT_BTG } else { FMT_VOL });
            if rows.is_empty() {
                l.t(r, col, V::N(0.0), &g)?;
            } else {
                let h = huruf(col);
                let refs = rows.iter().map(|x| format!("{h}{x}")).collect::<Vec<_>>().join(",");
                l.t(r, col, V::R(&format!("=SUBTOTAL(9,{refs})")), &g)?;
            }
        }
        rollup(l, r, fill, true)?;
        cur += 1;
    }
    l.g(
        cur, 0, cur, KOLOM_AKHIR,
        V::T("Catatan: Grand Total (KBS-KB60) TIDAK memuat KBK 10-19 cm. Kolom TOTAL SEMUA KELAS (KBK-KB60) = total keseluruhan termasuk KBK. Semua sel total memakai rumus (SUM / SUMIFS / SUBTOTAL) sehingga ikut berubah bila data disunting."),
        &f8(false, 8.0).warna(0x666666).rata(FormatAlign::Left).bungkus(),
    )?;
    l.ws.set_row_height(cur, 24)?;
    Ok(cur + 1)
}

async fn sipashut_unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<axum::response::Response, ApiError> {
    let (tahun, bulan) = match parse_sipashut(&a)? {
        Ok(x) => x,
        Err(r) => return r,
    };
    let d = hitung(&s, tahun, bulan).await?;
    let ba = d.bulan_akhir;
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name(format!("SIPASHUT {tahun}")).map_err(e)?;
    ws.set_screen_gridlines(false);
    margin_bawaan(ws);
    for (c, w) in [(0u16, 5.0), (1, 11.0), (2, 28.0), (3, 15.0)] {
        ws.set_column_width(c, w).map_err(e)?;
    }
    for c in 4u16..=15 {
        ws.set_column_width(c, 8.5).map_err(e)?;
    }
    for c in 16u16..=21 {
        ws.set_column_width(c, 9.5).map_err(e)?;
    }

    let mut l = Lembar { ws, ultimo: 0 };
    let tgl = hari_ini().format("%d %B %Y").to_string();
    tulis_header(&mut l, &format!("Tahun {tahun} s.d {}", BULAN_ID[ba]), &tgl).map_err(e)?;

    let mulai_bulanan = 6u32;
    let mut cur = mulai_bulanan;
    let mut no = 0i64;
    for (b, kats) in &d.bulan {
        cur = tulis_data(&mut l, &mut no, kats, cur, Some(BULAN_ID[*b]), false, None, None).map_err(e)?;
    }
    let akhir_bulanan = cur as i64 - 1;

    l.ws.set_row_height(cur, 6).map_err(e)?;
    cur += 1;
    l.g(
        cur, 0, cur, KOLOM_AKHIR,
        V::T(&format!("{}  —  rincian per blok (rumus SUMIFS)", d.total_label)),
        &f8(true, 10.0).latar(HEAD).garis().rata(FormatAlign::Center).bungkus(),
    )
    .map_err(e)?;
    l.ws.set_row_height(cur, 16).map_err(e)?;
    cur += 1;

    let mut per_tipe: Vec<(&'static str, Vec<u32>)> = Vec::new();
    if !d.total.is_empty() {
        let punya = akhir_bulanan >= mulai_bulanan as i64;
        let rentang = if punya { Some((mulai_bulanan, akhir_bulanan as u32)) } else { None };
        cur = tulis_data(&mut l, &mut no, &d.total, cur, Some("TOTAL"), true, rentang, Some(&mut per_tipe)).map_err(e)?;
    }
    if !d.grand.is_empty() {
        cur = tulis_ringkasan(&mut l, cur, &d.grand, &per_tipe).map_err(e)?;
    }
    let _ = cur;
    let ultimo = l.ultimo;
    l.ws.set_freeze_panes(6, 4).map_err(e)?;
    l.ws.set_landscape();
    l.ws.set_paper_size(8);
    l.ws.set_print_fit_to_pages(1, 0);
    l.ws.set_margins(0.3, 0.3, 0.4, 0.4, 0.3, 0.3);
    l.ws.set_print_area(0, 0, ultimo, KOLOM_AKHIR).map_err(e)?;
    l.ws.set_repeat_rows(0, 5).map_err(e)?;

    let suf = match bulan.filter(|b| *b != 0) {
        Some(b) => format!("_sd_{}", BULAN_ID[b as usize]),
        None => String::new(),
    };
    Ok((
        [(header::CONTENT_TYPE, MIME_XLSX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&format!("PUHH_SIPASHUT_{tahun}{suf}.xlsx")))],
        simpan(wb).map_err(e)?,
    )
        .into_response())
}

// ═══ pelaporan per batang ════════════════════════════════════

/// Seluruh daftar ID batang/barcode dalam SATU kueri (urut masukan; `None` = tak ada di LHP),
/// berikut tanggal lapor bila sudah dilaporkan. Dulu 2 kueri per ID → ratusan batang makan menit di Supabase.
async fn resolve_banyak(s: &AppState, ids: &[String]) -> Result<Vec<Option<Baris>>, ApiError> {
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT u.n, b.id_kayu, b.id_barcode, b.kelompok_jenis, b.jenis, b.kode_blok, b.petak, b.volume_m3,
                    l.tanggal_lapor::text AS tanggal_lapor
             FROM unnest($1::text[]) WITH ORDINALITY AS u(raw, n)
             LEFT JOIN LATERAL (
                 SELECT id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak, volume_m3::float AS volume_m3
                 FROM t_lhp_batang WHERE id_kayu = u.raw OR id_barcode = u.raw LIMIT 1
             ) b ON true
             LEFT JOIN t_lapor_sipashut l ON l.id_kayu = b.id_kayu
             ORDER BY u.n",
        )
        .bind(ids),
    )
    .await?;
    Ok(rows
        .into_iter()
        .map(|mut r| {
            r.remove("n");
            r.get("id_kayu").is_some_and(|v| !v.is_null()).then_some(r)
        })
        .collect())
}

/// `ids = d.get("ids") or []` → daftar `str(raw or "").strip()` tanpa kosong/duplikat.
fn daftar_ids(d: &Map<String, Value>) -> Result<Vec<String>, ApiError> {
    let ids: Vec<Value> = match d.get("ids") {
        v if !benar(v) => Vec::new(),
        Some(Value::String(t)) => vec![Value::String(t.clone())],
        Some(Value::Array(a)) => a.clone(),
        Some(Value::Object(o)) => o.keys().map(|k| Value::String(k.clone())).collect(),
        _ => Vec::new(),
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for raw in ids {
        let i = if benar(Some(&raw)) { str_py(&raw).trim().to_string() } else { String::new() };
        if i.is_empty() || !seen.insert(i.clone()) {
            continue;
        }
        out.push(i);
    }
    if out.len() > crate::py::MAKS_ID {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, &format!("Maksimal {} ID sekali kirim", crate::py::MAKS_ID)));
    }
    Ok(out)
}

async fn lapor_resolve(_u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    let ids = daftar_ids(&d)?;
    let found = resolve_banyak(&s, &ids).await?;
    let out: Vec<Value> = ids
        .iter()
        .zip(found)
        .map(|(i, b)| match b {
            None => json!({ "input": i, "found": false, "status": null, "pesan": "Tidak ditemukan di LHP" }),
            Some(b) => {
                let tl = b.get("tanggal_lapor").cloned().filter(|v| !v.is_null());
                json!({
                    "input": i, "found": true, "id_kayu": b.get("id_kayu"), "id_barcode": b.get("id_barcode"),
                    "kelompok_jenis": b.get("kelompok_jenis"), "jenis": b.get("jenis"), "kode_blok": b.get("kode_blok"),
                    "petak": b.get("petak"), "volume_m3": b.get("volume_m3"),
                    "status": if tl.is_some() { "sudah" } else { "belum" },
                    "tanggal_lapor": tl,
                })
            }
        })
        .collect();
    jawab(StatusCode::OK, json!({ "data": out }))
}

async fn lapor_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (blok, q) = (arg(&a, "kode_blok"), arg(&a, "q").trim());
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    if !blok.is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(blok)));
    }
    if !q.is_empty() {
        let (x, y, z) = (p.ikat_str(&format!("%{q}%")), p.ikat_str(&format!("%{q}%")), p.ikat_str(&format!("%{q}%")));
        w.push(format!("(id_kayu ILIKE {x} OR id_barcode ILIKE {y} OR jenis ILIKE {z})"));
    }
    let wh = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT id, id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak, volume_m3::float AS volume_m3, tanggal_lapor, keterangan
             FROM t_lapor_sipashut {wh} ORDER BY tanggal_lapor DESC, id DESC LIMIT 1000"
        ),
    )
    .await?;
    let tot = baris1(
        &s,
        &p,
        &format!("SELECT COUNT(*) n, ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)::float AS vol FROM t_lapor_sipashut {wh}"),
    )
    .await?
    .unwrap_or_default();
    jawab(StatusCode::OK, json!({ "data": rows, "total": tot.get("n"), "total_volume": tot.get("vol") }))
}

async fn lapor_buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let ids = daftar_ids(&d)?;
    let tanggal = {
        let t = strip_atau_kosong(d.get("tanggal_lapor"))?;
        if t.is_empty() { hari_ini().format("%Y-%m-%d").to_string() } else { t }
    };
    let ket = {
        let t = strip_atau_kosong(d.get("keterangan"))?;
        if t.is_empty() { None } else { Some(t) }
    };
    let found = resolve_banyak(&s, &ids).await?;
    let mut dilewati = Vec::new();
    let mut kayu: Vec<String> = Vec::new();
    for (i, b) in ids.iter().zip(found) {
        match b {
            Some(b) => kayu.push(b.get("id_kayu").and_then(Value::as_str).unwrap_or_default().to_string()),
            None => dilewati.push(json!({ "input": i, "alasan": "tidak ditemukan" })),
        }
    }
    // satu INSERT … SELECT untuk seluruh batang; data diambil ulang dari LHP di dalam pernyataan yang sama
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let masuk: Vec<String> = sqlx::query_scalar(
        "INSERT INTO t_lapor_sipashut(id_kayu, id_barcode, kelompok_jenis, jenis, kode_blok, petak, volume_m3, tanggal_lapor, keterangan, created_by)
         SELECT DISTINCT ON (b.id_kayu) b.id_kayu, b.id_barcode, b.kelompok_jenis, b.jenis, b.kode_blok, b.petak, b.volume_m3,
                $2::date, $3, $4
           FROM t_lhp_batang b WHERE b.id_kayu = ANY($1::text[])
          ORDER BY b.id_kayu
         ON CONFLICT (id_kayu) DO NOTHING RETURNING id_kayu",
    )
    .bind(&kayu)
    .bind(&tanggal)
    .bind(&ket)
    .bind(&u.0.sub)
    .persistent(false)
    .fetch_all(&mut *c)
    .await
    .map_err(db::galat_db)?;
    let set: HashSet<&str> = masuk.iter().map(String::as_str).collect();
    for k in kayu.iter().filter(|k| !set.contains(k.as_str())) {
        dilewati.push(json!({ "input": k, "alasan": "sudah dilaporkan" }));
    }
    jawab(StatusCode::OK, json!({ "ok": true, "tersimpan": masuk.len(), "dilewati": dilewati }))
}

/// Fitur Hak Akses untuk ubah/hapus massal; superadmin selalu boleh.
const IZIN_MASSAL: &str = "sipashut_massal";

/// `{aksi: "hapus"|"ubah", tanggal?, keterangan?}`: aksi + isian ubah yang sudah diperiksa.
/// Ubah hanya menyentuh kolom yang dikirim (tanggal dan/atau keterangan).
fn aksi_massal(d: &Map<String, Value>, kunci_tgl: &str) -> Result<(bool, Option<String>, Option<Option<String>>), ApiError> {
    let aksi = strip_atau_kosong(d.get("aksi"))?;
    let hapus = match aksi.as_str() {
        "hapus" => true,
        "ubah" => false,
        _ => return Err(ApiError::new(StatusCode::BAD_REQUEST, "Aksi harus 'hapus' atau 'ubah'")),
    };
    let tgl = strip_atau_kosong(d.get(kunci_tgl))?;
    let tgl = if tgl.is_empty() { None } else { Some(tgl) };
    if let Some(t) = &tgl {
        if NaiveDate::parse_from_str(t, "%Y-%m-%d").is_err() {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "Tanggal tidak valid (YYYY-MM-DD)"));
        }
    }
    let ket = match d.get("keterangan") {
        None => None,
        Some(_) => {
            let t = strip_atau_kosong(d.get("keterangan"))?;
            Some(if t.is_empty() { None } else { Some(t) })
        }
    };
    if !hapus && tgl.is_none() && ket.is_none() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Isi tanggal atau keterangan baru"));
    }
    Ok((hapus, tgl, ket))
}

async fn lapor_massal(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_izin(&s.pool, IZIN_MASSAL).await?;
    let ids = daftar_ids(&d)?;
    if ids.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Pilih minimal satu batang");
    }
    let (hapus, tgl, ket) = aksi_massal(&d, "tanggal_lapor")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let q = if hapus {
        sqlx::query("DELETE FROM t_lapor_sipashut WHERE id_kayu = ANY($1::text[])").bind(&ids)
    } else {
        sqlx::query(
            "UPDATE t_lapor_sipashut SET tanggal_lapor = COALESCE($2::date, tanggal_lapor),
                    keterangan = CASE WHEN $3 THEN $4 ELSE keterangan END
              WHERE id_kayu = ANY($1::text[])",
        )
        .bind(&ids)
        .bind(&tgl)
        .bind(ket.is_some())
        .bind(ket.flatten())
    };
    let n = q.persistent(false).execute(&mut *c).await.map_err(db::galat_db)?.rows_affected();
    jawab(StatusCode::OK, json!({ "ok": true, "jumlah": n }))
}

async fn lapor_hapus(u: AuthUser, State(s): State<AppState>, Path(id_kayu): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let k = p.ikat_str(&id_kayu);
    let n = db::jalankan(&mut c, p.kueri(&format!("DELETE FROM t_lapor_sipashut WHERE id_kayu={k}"))).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

/// (tahun, bulan) dari kueri: bukan angka → bulan/tahun hari ini; tahun/bulan luar rentang → 500.
fn tahun_bulan(a: &HashMap<String, String>) -> Result<(i32, u32), ApiError> {
    let hari = hari_ini();
    let ambil = |k: &str, bawaan: i64| -> Option<i64> {
        match a.get(k) {
            Some(v) if !v.is_empty() => int_py(Some(&Value::String(v.clone()))),
            _ => Some(bawaan),
        }
    };
    let (t, b) = match (ambil("tahun", hari.year() as i64), ambil("bulan", hari.month() as i64)) {
        (Some(t), Some(b)) => (t, b),
        _ => (hari.year() as i64, hari.month() as i64),
    };
    if !(1..=9999).contains(&t) || !(1..=12).contains(&b) {
        return Err(galat_500());
    }
    Ok((t as i32, b as u32))
}

fn awal_akhir(t: i32, b: u32) -> (NaiveDate, NaiveDate) {
    let first = NaiveDate::from_ymd_opt(t, b, 1).unwrap();
    let (ny, nm) = if b == 12 { (t + 1, 1) } else { (t, b + 1) };
    let last = NaiveDate::from_ymd_opt(ny, nm, 1).map(|d| d.pred_opt().unwrap()).unwrap_or(first);
    (first, last)
}

async fn rekap_petak(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (t, b) = tahun_bulan(&a)?;
    let (first, last) = awal_akhir(t, b);
    let (py, pm) = if b == 1 { (t - 1, 12) } else { (t, b - 1) };
    let (pfirst, plast) = awal_akhir(py, pm);
    let mut p = Param::default();
    let mut d = |x: NaiveDate| p.ikat_str(&x.format("%Y-%m-%d").to_string());
    let v = [d(pfirst), d(plast), d(pfirst), d(plast), d(first), d(last), d(first), d(last), d(last), d(last), d(last)];
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
                    COUNT(*) FILTER (WHERE tanggal_lapor BETWEEN {a1}::date AND {a2}::date) AS btg_lalu,
                    ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor BETWEEN {a3}::date AND {a4}::date),0)::numeric, 2)::float AS vol_lalu,
                    COUNT(*) FILTER (WHERE tanggal_lapor BETWEEN {a5}::date AND {a6}::date) AS btg_ini,
                    ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor BETWEEN {a7}::date AND {a8}::date),0)::numeric, 2)::float AS vol_ini,
                    COUNT(*) FILTER (WHERE tanggal_lapor <= {a9}::date) AS btg_sd,
                    ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal_lapor <= {a10}::date),0)::numeric, 2)::float AS vol_sd
             FROM t_lapor_sipashut GROUP BY 1, 2
             HAVING COUNT(*) FILTER (WHERE tanggal_lapor <= {a11}::date) > 0 ORDER BY 1, 2",
            a1 = v[0], a2 = v[1], a3 = v[2], a4 = v[3], a5 = v[4], a6 = v[5], a7 = v[6], a8 = v[7], a9 = v[8], a10 = v[9], a11 = v[10]
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "tahun": t, "bulan": b, "rows": rows }))
}

/// Isian realisasi luas yang sudah diperiksa: (blok, petak, tanggal, luas, keterangan).
/// Petak wajib ada di Master → Luas Petak untuk blok itu (nama baku dari master), supaya kode petak tidak salah ketik.
async fn isian_realisasi(s: &AppState, d: &Map<String, Value>) -> Result<(String, String, String, f64, Option<String>), ApiError> {
    let blok = strip_atau_kosong(d.get("kode_blok"))?;
    let petak = strip_atau_kosong(d.get("petak"))?;
    if blok.is_empty() || petak.is_empty() {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Blok & petak wajib diisi"));
    }
    let luas = if benar(d.get("luas_ha")) {
        float_py(d.get("luas_ha")).ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "Luas realisasi harus angka"))?
    } else {
        0.0
    };
    if luas <= 0.0 {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "Luas realisasi harus > 0"));
    }
    let baku: Option<(String, String)> = sqlx::query_as(
        "SELECT kode_blok, petak FROM m_luas_petak
          WHERE UPPER(TRIM(kode_blok)) = UPPER(TRIM($1)) AND UPPER(TRIM(petak)) = UPPER(TRIM($2)) LIMIT 1",
    )
    .bind(&blok)
    .bind(&petak)
    .persistent(false)
    .fetch_optional(&s.pool)
    .await
    .map_err(db::galat_db)?;
    let Some((blok, petak)) = baku else {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            &format!("Petak {petak} tidak ada di Master Data → Luas Petak untuk blok {blok}"),
        ));
    };
    let tanggal = {
        let t = strip_atau_kosong(d.get("tanggal"))?;
        if t.is_empty() { hari_ini().format("%Y-%m-%d").to_string() } else { t }
    };
    let ket = {
        let t = strip_atau_kosong(d.get("keterangan"))?;
        if t.is_empty() { None } else { Some(t) }
    };
    Ok((blok, petak, tanggal, luas, ket))
}

async fn realisasi_tambah(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let (blok, petak, tanggal, luas, ket) = isian_realisasi(&s, &d).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [
        p.ikat_str(&blok), p.ikat_str(&petak), p.ikat_str(&tanggal), p.ikat_str(&repr_float(luas)), p.ikat(ket), p.ikat_str(&u.0.sub),
    ];
    db::jalankan(
        &mut c,
        p.kueri(&format!(
            "INSERT INTO t_realisasi_luas_petak(kode_blok, petak, tanggal, luas_ha, keterangan, created_by)
             VALUES ({}, {}, {}::date, {}::numeric, {}, {})",
            v[0], v[1], v[2], v[3], v[4], v[5]
        )),
    )
    .await?;
    jawab(StatusCode::CREATED, json!({ "ok": true }))
}

async fn realisasi_ubah(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    let (blok, petak, tanggal, luas, ket) = isian_realisasi(&s, &d).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let v = [p.ikat_str(&blok), p.ikat_str(&petak), p.ikat_str(&tanggal), p.ikat_str(&repr_float(luas)), p.ikat(ket), p.ikat_str(&rid.to_string())];
    let n = db::jalankan(
        &mut c,
        p.kueri(&format!(
            "UPDATE t_realisasi_luas_petak SET kode_blok={}, petak={}, tanggal={}::date, luas_ha={}::numeric, keterangan={}
              WHERE id={}::int",
            v[0], v[1], v[2], v[3], v[4], v[5]
        )),
    )
    .await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

async fn realisasi_daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (blok, petak) = (arg(&a, "kode_blok"), arg(&a, "petak"));
    let mut p = Param::default();
    let mut w: Vec<String> = Vec::new();
    if !blok.is_empty() {
        w.push(format!("kode_blok={}", p.ikat_str(blok)));
    }
    if !petak.is_empty() {
        w.push(format!("petak={}", p.ikat_str(petak)));
    }
    let wh = if w.is_empty() { String::new() } else { format!("WHERE {}", w.join(" AND ")) };
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT id, kode_blok, petak, tanggal, luas_ha::float AS luas_ha, keterangan FROM t_realisasi_luas_petak {wh}
             ORDER BY tanggal DESC, id DESC LIMIT 1000"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "data": rows }))
}

async fn realisasi_hapus(u: AuthUser, State(s): State<AppState>, Path(rid): Path<i32>) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let k = p.ikat_str(&rid.to_string());
    let n = db::jalankan(&mut c, p.kueri(&format!("DELETE FROM t_realisasi_luas_petak WHERE id={k}::int"))).await?;
    if n == 0 {
        return galat(StatusCode::NOT_FOUND, "Tidak ditemukan");
    }
    jawab(StatusCode::OK, json!({ "ok": true }))
}

async fn realisasi_massal(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_izin(&s.pool, IZIN_MASSAL).await?;
    let ids: Vec<i32> = match d.get("ids") {
        Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_i64().or_else(|| v.as_str()?.trim().parse().ok())).map(|x| x as i32).collect(),
        _ => Vec::new(),
    };
    if ids.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "Pilih minimal satu baris");
    }
    let (hapus, tgl, ket) = aksi_massal(&d, "tanggal")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let q = if hapus {
        sqlx::query("DELETE FROM t_realisasi_luas_petak WHERE id = ANY($1::int[])").bind(&ids)
    } else {
        sqlx::query(
            "UPDATE t_realisasi_luas_petak SET tanggal = COALESCE($2::date, tanggal),
                    keterangan = CASE WHEN $3 THEN $4 ELSE keterangan END
              WHERE id = ANY($1::int[])",
        )
        .bind(&ids)
        .bind(&tgl)
        .bind(ket.is_some())
        .bind(ket.flatten())
    };
    let n = q.persistent(false).execute(&mut *c).await.map_err(db::galat_db)?.rows_affected();
    jawab(StatusCode::OK, json!({ "ok": true, "jumlah": n }))
}

async fn luas_rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (t, b) = tahun_bulan(&a)?;
    let (first, last) = awal_akhir(t, b);
    let (py, pm) = if b == 1 { (t - 1, 12) } else { (t, b - 1) };
    let (pfirst, plast) = awal_akhir(py, pm);
    let mut p = Param::default();
    let mut d = |x: NaiveDate| p.ikat_str(&x.format("%Y-%m-%d").to_string());
    let v = [d(pfirst), d(plast), d(first), d(last), d(last)];
    let mut rows = baris(
        &s,
        &p,
        &format!(
            "WITH real AS (
                SELECT kode_blok, petak,
                  ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal BETWEEN {a1}::date AND {a2}::date),0)::numeric,4)::float AS r_lalu,
                  ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal BETWEEN {a3}::date AND {a4}::date),0)::numeric,4)::float AS r_ini,
                  ROUND(COALESCE(SUM(luas_ha) FILTER (WHERE tanggal <= {a5}::date),0)::numeric,4)::float AS r_sd
                FROM t_realisasi_luas_petak GROUP BY 1,2
             )
             SELECT m.id AS master_id, COALESCE(m.kode_blok, r.kode_blok) AS kode_blok, COALESCE(m.petak, r.petak) AS petak,
                    COALESCE(m.luas_rencana_ha,0)::float AS luas_rencana,
                    COALESCE(r.r_lalu,0) AS r_lalu, COALESCE(r.r_ini,0) AS r_ini, COALESCE(r.r_sd,0) AS r_sd
             FROM m_luas_petak m FULL OUTER JOIN real r ON r.kode_blok=m.kode_blok AND r.petak=m.petak
             ORDER BY 2, 3",
            a1 = v[0], a2 = v[1], a3 = v[2], a4 = v[3], a5 = v[4]
        ),
    )
    .await?;
    let mut lebih = 0;
    for r in rows.iter_mut() {
        let rencana = r.get("luas_rencana").and_then(Value::as_f64).unwrap_or(0.0);
        let sd = r.get("r_sd").and_then(Value::as_f64).unwrap_or(0.0);
        r.insert("sisa".into(), json!(round_py(rencana - sd, 4)));
        let melebihi = rencana != 0.0 && sd > rencana + 1e-9;
        if melebihi {
            lebih += 1;
        }
        r.insert("melebihi".into(), json!(melebihi));
    }
    jawab(StatusCode::OK, json!({ "tahun": t, "bulan": b, "rows": rows, "jumlah_melebihi": lebih }))
}

#[cfg(test)]
mod uji_massal {
    use super::aksi_massal;
    use serde_json::{json, Map, Value};

    fn isian(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn aksi_massal_diperiksa() {
        assert!(aksi_massal(&isian(json!({ "aksi": "hapus" })), "tanggal").unwrap().0);
        let (h, t, k) = aksi_massal(&isian(json!({ "aksi": "ubah", "tanggal": "2026-12-01" })), "tanggal").unwrap();
        assert!(!h && t.as_deref() == Some("2026-12-01") && k.is_none());
        // keterangan kosong = dikosongkan, bukan diabaikan
        let (_, _, k) = aksi_massal(&isian(json!({ "aksi": "ubah", "keterangan": "" })), "tanggal").unwrap();
        assert_eq!(k, Some(None));
        assert!(aksi_massal(&isian(json!({ "aksi": "ubah" })), "tanggal").is_err());
        assert!(aksi_massal(&isian(json!({ "aksi": "ubah", "tanggal": "01/12/2026" })), "tanggal").is_err());
        assert!(aksi_massal(&isian(json!({ "aksi": "lain" })), "tanggal").is_err());
    }
}

//! `GET /api/industri/lmkb/download` — padanan `lmkb_download` (`routes/industri.py`) dan
//! `services/lmkb_industri_service.py`: LMKB TPK Industri (kayu bulat), LMHHOK TPK Industri,
//! LMHHOK TP-KO (templat `templates/lmkb_industri/*.xlsx`), dan Surat Pengantar (.docx).
//!
//! Persediaan Awal = kumulatif s.d. akhir bulan sebelumnya; Akhir = Awal + masuk − keluar.
//! Kelas diameter diturunkan dari `diameter_rata_cm` (`diameter::sql_kelas_expr`).

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::Param;
use crate::docx_tulis::angka;
use crate::docx_xml as dx;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, industri_where, Baris, Q, INDUSTRI_NAMA};
use crate::py::{galat_500, int_py};
use crate::tmpl;
use axum::{
    extract::{Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::{json, Value};
use std::collections::HashMap;
use umya_spreadsheet::structs::{Alignment, HorizontalAlignmentValues, VerticalAlignmentValues, Worksheet};

pub fn router() -> Router<AppState> {
    Router::new().route("/api/industri/lmkb/download", get(unduh))
}

const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ── tata letak templat ──────────────────────────────────────
const KB_ROW_GROUP: [(&str, u32); 3] = [("Meranti", 14), ("RC", 22), ("KI", 30)];
const KB_ROW_TOTAL: [(&str, u32); 3] = [("Meranti", 21), ("RC", 29), ("KI", 37)];
const KB_ROW_GRAND: u32 = 38;
const KB_KELAS: [(&str, u32); 6] =
    [("10-19 cm", 1), ("20-29 cm", 2), ("30-39 cm", 3), ("40-49 cm", 4), ("50-59 cm", 5), ("60 cm Up", 6)];
const KB_KET_COL: u32 = 20;
/// (kunci, kolom batang, kolom volume)
const KB_COL: [(&str, u32, u32); 7] =
    [("awal", 6, 7), ("terima", 8, 9), ("produksi", 10, 11), ("jual", 12, 13), ("lain", 14, 15), ("wo", 16, 17), ("akhir", 18, 19)];

type KunciH = (&'static str, &'static str);
const HHOK_ROW_IND: [(KunciH, u32); 10] = [
    (("gergajian", "Meranti"), 16), (("gergajian", "RC"), 17), (("gergajian", "KI"), 18), (("gergajian", "_jumlah"), 19),
    (("serpih", "Kayu Bulat"), 21), (("serpih", "_jumlah"), 22),
    (("veneer", "Meranti"), 24), (("veneer", "RC"), 25), (("veneer", "KI"), 26), (("veneer", "_jumlah"), 27),
];
const HHOK_ROW_TPKO: [(KunciH, u32); 10] = [
    (("gergajian", "Meranti"), 17), (("gergajian", "RC"), 18), (("gergajian", "KI"), 19), (("gergajian", "_jumlah"), 20),
    (("serpih", "Kayu Bulat"), 22), (("serpih", "_jumlah"), 23),
    (("veneer", "Meranti"), 25), (("veneer", "RC"), 26), (("veneer", "KI"), 27), (("veneer", "_jumlah"), 28),
];
/// Urutan kunci = urutan dict Python (menentukan urutan tulis & kolom "kosong").
const HHOK_COL_IND: [(&str, &[u32]); 10] = [
    ("awal", &[4, 5, 6]), ("produksi", &[7, 8, 9]), ("beli", &[10, 11, 12]), ("tpko", &[13, 14, 15]),
    ("diproduksi", &[16, 17, 18]), ("pdn", &[19, 20, 21]), ("ekspor", &[22, 23, 24]), ("lain", &[25, 26, 27]),
    ("wo", &[28, 29, 30]), ("akhir", &[31, 32, 33]),
];
/// TP-KO: `dari_industri` dipindah ke akhir sebagai `produksi` (pop + sisip di Flask).
const HHOK_COL_TPKO: [(&str, &[u32]); 8] = [
    ("awal", &[4, 5]), ("diproduksi", &[8, 9]), ("pdn", &[10, 11]), ("ekspor", &[12, 13]), ("lain", &[14, 15]),
    ("wo", &[16, 17]), ("akhir", &[18, 19]), ("produksi", &[6, 7]),
];

const FMT_V: &str = "_(* #,##0.0000_);_(* (#,##0.0000);_(* \"-\"??_);_(@_)";
const FMT_V_KB: &str = "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)";
const FMT_B: &str = "_ * #,##0_ ;_ * -#,##0_ ;_ * \"-\"??_ ;_ @_ ";

fn akhir_bulan(tahun: i32, bulan: u32) -> NaiveDate {
    let (ny, nm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1).and_then(|d| d.pred_opt()).unwrap()
}

fn nomor(jenis: &str, bulan: u32, tahun: i32) -> String {
    let last = akhir_bulan(tahun, bulan);
    let kode = match jenis {
        "hhok" => "LMHHOK-TPK INDUSTRI",
        "tpko" => "LMHHOK-TPKO",
        _ => "LMKB-TPK INDUSTRI",
    };
    format!("{bulan:02}/{kode}/{:02}{bulan:02}/{tahun}", last.day())
}

/// `_petugas(pid)`: id bukan angka → None.
async fn petugas(s: &AppState, pid: Option<&String>) -> Result<Option<Baris>, ApiError> {
    let Some(id) = pid.filter(|x| !x.is_empty()).and_then(|x| int_py(Some(&Value::String(x.clone())))) else {
        return Ok(None);
    };
    let mut p = Param::default();
    let i = p.ikat_str(&id.to_string());
    baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={i}::int")).await
}

fn teks_r<'a>(r: &'a Baris, k: &str) -> &'a str {
    r.get(k).and_then(Value::as_str).unwrap_or("")
}

fn f(r: &Baris, k: &str) -> f64 {
    r.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

// ── kayu bulat ──────────────────────────────────────────────

#[derive(Default, Clone, Copy)]
struct Bv {
    b: i64,
    v: f64,
}

type PetaKb = HashMap<(String, String), Bv>;

/// `_agg_kb`: (terima, produksi). `sampai` → kumulatif; selain itu rentang `[dari, ke]`.
async fn agg_kb(s: &AppState, sampai: Option<NaiveDate>, dari: NaiveDate, ke: NaiveDate) -> Result<(PetaKb, PetaKb), ApiError> {
    let kelas = crate::diameter::sql_kelas_expr("COALESCE(lb.diameter_rata_cm, bk.diameter_rata_cm)");
    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let wh = |p: &mut Param, kol: &str| match sampai {
        Some(t) => format!("{kol} <= {}::date", p.ikat_str(&t.to_string())),
        None => format!("{kol} BETWEEN {}::date AND {}::date", p.ikat_str(&dari.to_string()), p.ikat_str(&ke.to_string())),
    };
    let w = wh(&mut p, "p.tanggal_skshhk");
    let terima = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok,
                    ({kelas}) AS kelas,
                    COUNT(*) AS b,
                    ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS v
             FROM t_penjualan p
             LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
             LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
             WHERE {clause} AND {w} AND p.tanggal_skshhk IS NOT NULL
             GROUP BY 1, 2"
        ),
    )
    .await?;
    let mut p = Param::default();
    let ind = p.ikat_str(INDUSTRI_NAMA);
    let w = wh(&mut p, "pr.tanggal");
    let produksi = baris(
        s,
        &p,
        &format!(
            "SELECT COALESCE(pb.kelompok_jenis, lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok,
                    ({kelas}) AS kelas,
                    COUNT(*) AS b,
                    ROUND(COALESCE(SUM(pb.volume_m3),0)::numeric,4)::float AS v
             FROM t_produksi_bahan pb
             JOIN t_produksi pr ON pr.id = pb.produksi_id
             LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = pb.id_kayu AND pb.is_bucking = FALSE
             LEFT JOIN t_bucking    bk  ON bk.id_potongan = pb.id_kayu AND pb.is_bucking = TRUE
             LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
             WHERE pb.industri_nama = {ind} AND {w}
             GROUP BY 1, 2"
        ),
    )
    .await?;
    let ke_peta = |rows: Vec<Baris>| -> PetaKb {
        let mut out = PetaKb::new();
        for r in rows {
            let kel = Some(teks_r(&r, "kelompok")).filter(|x| !x.is_empty()).unwrap_or("RC").to_string();
            out.insert((kel, teks_r(&r, "kelas").to_string()), Bv { b: r.get("b").and_then(Value::as_i64).unwrap_or(0), v: f(&r, "v") });
        }
        out
    };
    Ok((ke_peta(terima), ke_peta(produksi)))
}

#[derive(Default, Clone, Copy)]
struct BarisKb {
    awal_b: i64,
    awal_v: f64,
    terima_b: i64,
    terima_v: f64,
    produksi_b: i64,
    produksi_v: f64,
    akhir_b: i64,
    akhir_v: f64,
}

async fn query_kb(s: &AppState, tahun: i32, bulan: u32) -> Result<HashMap<(String, String), BarisKb>, ApiError> {
    let first = NaiveDate::from_ymd_opt(tahun, bulan, 1).unwrap();
    let last = akhir_bulan(tahun, bulan);
    let sebelum = first.pred_opt().unwrap();
    let (t_awal, p_awal) = agg_kb(s, Some(sebelum), first, last).await?;
    let (t_bln, p_bln) = agg_kb(s, None, first, last).await?;
    let mut kunci: Vec<&(String, String)> = t_awal.keys().chain(p_awal.keys()).chain(t_bln.keys()).chain(p_bln.keys()).collect();
    kunci.sort();
    kunci.dedup();
    let g = |m: &PetaKb, k: &(String, String)| m.get(k).copied().unwrap_or_default();
    Ok(kunci
        .into_iter()
        .map(|k| {
            let (ta, pa, tb, pb) = (g(&t_awal, k), g(&p_awal, k), g(&t_bln, k), g(&p_bln, k));
            let awal_b = ta.b - pa.b;
            let awal_v = ta.v - pa.v;
            (
                k.clone(),
                BarisKb {
                    awal_b,
                    awal_v: round_py(awal_v, 4),
                    terima_b: tb.b,
                    terima_v: round_py(tb.v, 4),
                    produksi_b: pb.b,
                    produksi_v: round_py(pb.v, 4),
                    akhir_b: awal_b + tb.b - pb.b,
                    akhir_v: round_py(awal_v + tb.v - pb.v, 4),
                },
            )
        })
        .collect())
}

// ── hasil olahan ────────────────────────────────────────────

#[derive(Default, Clone, Copy, Debug)]
struct Pmt {
    p: i64,
    m3: f64,
    ton: f64,
}

type PetaH = HashMap<KunciH, Pmt>;

fn jenis_olahan(jp: &str) -> &'static str {
    if jp.to_lowercase() == "gergajian" { "gergajian" } else { "serpih" }
}

fn sub_olahan(jo: &str, kelompok: &str) -> &'static str {
    if jo == "serpih" {
        return "Kayu Bulat";
    }
    match kelompok.trim() {
        "Meranti" => "Meranti",
        "KI" => "KI",
        _ => "RC",
    }
}

/// `_agg_hhok`: (produksi, jual, dkds).
async fn agg_hhok(s: &AppState, sampai: Option<NaiveDate>, dari: NaiveDate, ke: NaiveDate, tpk: Option<&str>) -> Result<(PetaH, PetaH, PetaH), ApiError> {
    // klausa tanggal (+TPK) dengan awalan alias kolom
    let wh = |p: &mut Param, a: &str, produksi: bool| -> String {
        let mut w = match sampai {
            Some(t) => format!("{a}tanggal <= {}::date", p.ikat_str(&t.to_string())),
            None => format!(
                "{}{a}tanggal BETWEEN {}::date AND {}::date",
                if produksi { "NOT pr.saldo_awal AND " } else { "" },
                p.ikat_str(&dari.to_string()),
                p.ikat_str(&ke.to_string())
            ),
        };
        if let Some(t) = tpk {
            w.push_str(&format!(" AND {a}kode_tpk = {}", p.ikat_str(t)));
        }
        w
    };
    let mut p = Param::default();
    let ind = p.ikat_str(INDUSTRI_NAMA);
    let w = wh(&mut p, "pr.", true);
    let prod = baris(
        s,
        &p,
        &format!(
            "SELECT pr.jenis_produksi, COALESCE(h.kelompok_jenis,'RC') AS kelompok,
                    COALESCE(SUM(h.jumlah_keping),0)::bigint AS pcs,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS m3,
                    ROUND(COALESCE(SUM(h.berat_ton),0)::numeric,4)::float AS ton
             FROM t_produksi_hasil h
             JOIN t_produksi pr ON pr.id = h.produksi_id
             WHERE h.industri_nama = {ind} AND {w}
             GROUP BY 1, 2"
        ),
    )
    .await?;
    let mut p = Param::default();
    let ind1 = p.ikat_str(INDUSTRI_NAMA);
    let w1 = wh(&mut p, "j.", false);
    let ind2 = p.ikat_str(INDUSTRI_NAMA);
    let w2 = wh(&mut p, "j.", false);
    let jual = baris(
        s,
        &p,
        &format!(
            "SELECT jenis_produksi, kelompok, SUM(pcs)::int AS pcs,
                    ROUND(SUM(m3)::numeric,4)::float AS m3,
                    ROUND(SUM(ton)::numeric,4)::float AS ton
             FROM (
                 SELECT j.jenis_produksi,
                        COALESCE(i.kelompok_jenis, j.kelompok_jenis, 'RC') AS kelompok,
                        COALESCE(i.jumlah_keping,0) AS pcs,
                        COALESCE(i.volume_m3,0)     AS m3,
                        COALESCE(i.berat_ton,0)     AS ton
                 FROM t_penjualan_olahan j
                 JOIN t_penjualan_olahan_item i ON i.penjualan_id = j.id
                 WHERE j.industri_nama = {ind1} AND {w1}
                 UNION ALL
                 SELECT j.jenis_produksi, COALESCE(j.kelompok_jenis,'RC') AS kelompok,
                        0 AS pcs, COALESCE(j.volume_m3,0), COALESCE(j.berat_ton,0)
                 FROM t_penjualan_olahan j
                 WHERE j.industri_nama = {ind2} AND {w2}
                   AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                                   WHERE i.penjualan_id = j.id)
             ) z
             GROUP BY 1, 2"
        ),
    )
    .await?;
    let mut p = Param::default();
    let ind = p.ikat_str(INDUSTRI_NAMA);
    let w = wh(&mut p, "d.", false);
    let dkds = baris(
        s,
        &p,
        &format!(
            "SELECT i.jenis_produksi, COALESCE(i.kelompok_jenis,'RC') AS kelompok,
                    COALESCE(SUM(i.jumlah_keping),0)::bigint AS pcs,
                    ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS m3,
                    ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS ton
             FROM t_dkds_item i
             JOIN t_dkds d ON d.id = i.dkds_id
             WHERE d.industri_nama = {ind} AND {w}
             GROUP BY 1, 2"
        ),
    )
    .await?;
    let ke_peta = |rows: Vec<Baris>| -> PetaH {
        let mut out = PetaH::new();
        for r in rows {
            let jo = jenis_olahan(teks_r(&r, "jenis_produksi"));
            let cur = out.entry((jo, sub_olahan(jo, teks_r(&r, "kelompok")))).or_default();
            cur.p += r.get("pcs").and_then(Value::as_i64).unwrap_or(0);
            cur.m3 = round_py(cur.m3 + f(&r, "m3"), 4);
            cur.ton = round_py(cur.ton + f(&r, "ton"), 4);
        }
        out
    };
    Ok((ke_peta(prod), ke_peta(jual), ke_peta(dkds)))
}

#[derive(Default, Clone, Copy, Debug)]
struct BarisH {
    awal: Pmt,
    produksi: Pmt,
    jual: Pmt,
    dkds: Pmt,
    akhir: Pmt,
}

async fn query_hhok(s: &AppState, tahun: i32, bulan: u32, tpk: Option<&str>) -> Result<HashMap<KunciH, BarisH>, ApiError> {
    let first = NaiveDate::from_ymd_opt(tahun, bulan, 1).unwrap();
    let last = akhir_bulan(tahun, bulan);
    let sebelum = first.pred_opt().unwrap();
    let (pa, ja, da) = agg_hhok(s, Some(sebelum), first, last, tpk).await?;
    let (pb, jb, db) = agg_hhok(s, None, first, last, tpk).await?;
    let mut out = HashMap::new();
    for k in pa.keys().chain(ja.keys()).chain(da.keys()).chain(pb.keys()).chain(jb.keys()).chain(db.keys()) {
        let g = |m: &PetaH| m.get(k).copied().unwrap_or_default();
        let (pa, ja, da, pb, jb, db) = (g(&pa), g(&ja), g(&da), g(&pb), g(&jb), g(&db));
        let awal = Pmt {
            p: pa.p - ja.p - da.p,
            m3: round_py(pa.m3 - ja.m3 - da.m3, 4),
            ton: round_py(pa.ton - ja.ton - da.ton, 4),
        };
        let akhir = Pmt {
            p: awal.p + pb.p - jb.p - db.p,
            m3: round_py(awal.m3 + pb.m3 - jb.m3 - db.m3, 4),
            ton: round_py(awal.ton + pb.ton - jb.ton - db.ton, 4),
        };
        out.insert(*k, BarisH { awal, produksi: pb, jual: jb, dkds: db, akhir });
    }
    Ok(out)
}

// ── penulisan sel ───────────────────────────────────────────

fn set(ws: &mut Worksheet, row: u32, col: u32, v: f64, fmt: &str) {
    tmpl::angka(ws, col, row, v, Some(fmt));
}

/// Ganti isi sel (angka yang sudah ditulis, gaya tetap) dengan rumus; angka itu jadi hasil tersimpannya.
fn jadikan_rumus(ws: &mut Worksheet, row: u32, col: u32, f: &str) {
    let c = ws.get_cell_mut((col, row));
    let nilai = c.get_value_number().unwrap_or(0.0);
    c.set_formula(f.trim_start_matches('=')).set_formula_result_number(nilai);
}

/// Sel `kol`+`row` (1-based) → "F21".
fn sel(col: u32, row: u32) -> String {
    format!("{}{row}", huruf_kolom(col))
}

fn huruf_kolom(mut c: u32) -> String {
    let mut s = String::new();
    while c > 0 {
        let r = (c - 1) % 26;
        s.insert(0, (b'A' + r as u8) as char);
        c = (c - 1) / 26;
    }
    s
}

/// `_ket`: teks miring 8 pt, rata kiri tengah, mengecil bila sempit, indent 1; `lebar` > 1 = gabung sel.
fn ket(ws: &mut Worksheet, row: u32, col: u32, teks: &str, lebar: u32) {
    if lebar > 1 {
        let rentang = format!("{}{row}:{}{row}", huruf_kolom(col), huruf_kolom(col + lebar - 1));
        if !ws.get_merge_cells().iter().any(|r| r.get_range() == rentang) {
            ws.add_merge_cells(rentang);
        }
    }
    let c = ws.get_cell_mut((col, row));
    c.set_value_string(teks);
    let st = c.get_style_mut();
    let fnt = st.get_font_mut();
    fnt.set_size(8.0);
    fnt.set_bold(false);
    fnt.set_italic(true);
    let mut a = Alignment::default();
    a.set_horizontal(HorizontalAlignmentValues::Left);
    a.set_vertical(VerticalAlignmentValues::Center);
    // shrinkToFit ditambahkan pada berkas jadi (`simpan_ket`): umya tidak mendukungnya
    a.set_indent(1);
    st.set_alignment(a);
}

/// `_sejajarkan`: perataan baris total mengikuti baris acuan.
fn sejajarkan(ws: &mut Worksheet, row: u32, kolom: std::ops::RangeInclusive<u32>, acuan: u32) {
    // copy.copy(alignment): sel acuan tanpa perataan menghapus perataan sel tujuan (seperti openpyxl)
    for c in kolom {
        let a = ws.get_cell((c, acuan)).and_then(|x| x.get_style().get_alignment().cloned()).unwrap_or_default();
        ws.get_cell_mut((c, row)).get_style_mut().set_alignment(a);
    }
}

fn kol_kb(k: &str) -> (u32, u32) {
    KB_COL.iter().find(|x| x.0 == k).map(|x| (x.1, x.2)).unwrap()
}

fn tulis_kb(ws: &mut Worksheet, row: u32, v: &BarisKb) {
    let isi: [(&str, i64, f64); 7] = [
        ("awal", v.awal_b, v.awal_v),
        ("terima", v.terima_b, v.terima_v),
        ("produksi", v.produksi_b, v.produksi_v),
        ("jual", 0, 0.0),
        ("lain", 0, 0.0),
        ("wo", 0, 0.0),
        ("akhir", v.akhir_b, v.akhir_v),
    ];
    for (k, b, vol) in isi {
        let (cb, cv) = kol_kb(k);
        set(ws, row, cb, b as f64, FMT_B);
        set(ws, row, cv, vol, FMT_V_KB);
    }
}

fn tambah_kb(a: &mut BarisKb, v: &BarisKb) {
    a.awal_b += v.awal_b;
    a.awal_v += v.awal_v;
    a.terima_b += v.terima_b;
    a.terima_v += v.terima_v;
    a.produksi_b += v.produksi_b;
    a.produksi_v += v.produksi_v;
    a.akhir_b += v.akhir_b;
    a.akhir_v += v.akhir_v;
}

fn bulat_kb(v: &BarisKb) -> BarisKb {
    BarisKb {
        awal_v: round_py(v.awal_v, 4),
        terima_v: round_py(v.terima_v, 4),
        produksi_v: round_py(v.produksi_v, 4),
        akhir_v: round_py(v.akhir_v, 4),
        ..*v
    }
}

/// Simpan + beri `shrinkToFit` pada gaya sel KET (kiri, tengah, indent 1).
fn simpan_ket(book: &umya_spreadsheet::structs::Workbook) -> Result<Vec<u8>, ApiError> {
    let b = tmpl::simpan(book)?;
    tmpl::tambah_shrink(&b, &["horizontal=\"left\"", "vertical=\"center\"", "indent=\"1\""])
}

fn buka_templat(nama: &str, bulan: u32) -> Result<(umya_spreadsheet::structs::Workbook, String), ApiError> {
    let path = tmpl::dir_templat().join("lmkb_industri").join(nama);
    if !path.exists() {
        eprintln!("Template tidak ditemukan: {}", path.display());
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Berkas yang dibutuhkan tidak ada di server."));
    }
    let mut book = tmpl::buka(&path)?;
    let nama_bln = bulan.to_string();
    let sheet = if book.get_sheet_by_name(&nama_bln).is_ok() {
        nama_bln
    } else {
        book.get_sheet(&0).map(|w| w.get_name().to_string()).map_err(|_| galat_500())?
    };
    tmpl::hanya_sheet(&mut book, &sheet).map_err(|e| {
        eprintln!("{e}");
        galat_500()
    })?;
    Ok((book, sheet))
}

fn nama_upper(p: &Baris) -> String {
    teks_r(p, "nama").to_uppercase()
}

fn no_reg(p: &Baris, awalan: &str) -> String {
    format!("{awalan}{}", teks_r(p, "no_reg")).trim().to_string()
}

async fn lmkb_kb(s: &AppState, tahun: i32, bulan: u32, ganis: Option<&String>, kasie: Option<&String>) -> Result<Vec<u8>, ApiError> {
    let (mut book, sheet) = buka_templat("LMKB_INDUSTRI.xlsx", bulan)?;
    let data = query_kb(s, tahun, bulan).await?;
    let (ganis, kasie) = (petugas(s, ganis).await?, petugas(s, kasie).await?);
    let ws = book.get_sheet_by_name_mut(&sheet).map_err(|_| galat_500())?;
    tmpl::teks(ws, 3, 7, &format!(":  {}", BULAN_ID[bulan as usize]));
    tmpl::teks(ws, 3, 8, &format!(":  {tahun}"));
    tmpl::teks(ws, 5, 5, &format!("Nomor :{}", nomor("kb", bulan, tahun)));

    let mut grand = BarisKb::default();
    // stok akhir per sortimen untuk Keterangan: KBK (10-19), KBS (20-29), KB (≥ 30)
    let mut sortimen = [(0i64, 0.0f64); 3];
    for (kelompok, start) in KB_ROW_GROUP {
        let mut tot = BarisKb::default();
        for (kelas, off) in KB_KELAS {
            let d = data.get(&(kelompok.to_string(), kelas.to_string())).copied().unwrap_or_default();
            tulis_kb(ws, start + off, &d);
            tambah_kb(&mut tot, &d);
            let i = (off as usize - 1).min(2);
            sortimen[i].0 += d.akhir_b;
            sortimen[i].1 += d.akhir_v;
        }
        tulis_kb(ws, start, &BarisKb::default()); // "Non Btg perbtg" selalu nol
        let trow = KB_ROW_TOTAL.iter().find(|x| x.0 == kelompok).unwrap().1;
        tulis_kb(ws, trow, &bulat_kb(&tot));
        tambah_kb(&mut grand, &tot);
    }
    tulis_kb(ws, KB_ROW_GRAND, &bulat_kb(&grand));

    // Rumus: Akhir tiap baris = (Awal + Penerimaan) − (Diproduksi + Penjualan + Lain + WO);
    // Total kelompok = SUM baris di atasnya; Grand Total = jumlah ketiga Total.
    for (kelompok, start) in KB_ROW_GROUP {
        let trow = KB_ROW_TOTAL.iter().find(|x| x.0 == kelompok).unwrap().1;
        for row in start..trow {
            for i in 0..2 {
                let k = |nama: &str| sel(if i == 0 { kol_kb(nama).0 } else { kol_kb(nama).1 }, row);
                let f = format!("={}+{}-{}-{}-{}-{}", k("awal"), k("terima"), k("produksi"), k("jual"), k("lain"), k("wo"));
                jadikan_rumus(ws, row, if i == 0 { kol_kb("akhir").0 } else { kol_kb("akhir").1 }, &f);
            }
        }
        for col in kol_kb("awal").0..=kol_kb("akhir").1 {
            jadikan_rumus(ws, trow, col, &format!("=SUM({}:{})", sel(col, start), sel(col, trow - 1)));
        }
    }
    for col in kol_kb("awal").0..=kol_kb("akhir").1 {
        let f = format!("={}", KB_ROW_TOTAL.iter().map(|x| sel(col, x.1)).collect::<Vec<_>>().join("+"));
        jadikan_rumus(ws, KB_ROW_GRAND, col, &f);
    }

    let kolom_angka = kol_kb("awal").0..=kol_kb("akhir").1;
    // Keterangan = stok akhir per sortimen (seperti LMKB TPK), tanpa catatan rumus
    for (i, label) in ["KBK", "KBS", "KB"].iter().enumerate() {
        let (b, v) = sortimen[i];
        let teks = format!("{label} : {} btg, {} m³", angka(Some(&json!(b)), 0), angka(Some(&json!(round_py(v, 4))), 4));
        ket(ws, KB_ROW_GROUP[0].1 + i as u32, KB_KET_COL, &teks, 1);
    }
    for (kelompok, _) in KB_ROW_GROUP {
        let trow = KB_ROW_TOTAL.iter().find(|x| x.0 == kelompok).unwrap().1;
        sejajarkan(ws, trow, kolom_angka.clone(), trow - 1);
    }
    sejajarkan(ws, KB_ROW_GRAND, kolom_angka, KB_ROW_TOTAL[2].1 - 1);

    if let Some(g) = &ganis {
        tmpl::teks(ws, 4, 44, &nama_upper(g));
        tmpl::teks(ws, 4, 45, &no_reg(g, "No. Reg "));
    }
    if let Some(k) = &kasie {
        tmpl::teks(ws, 17, 44, &nama_upper(k));
    }
    simpan_ket(&book)
}

/// `_isi_hhok`.
fn isi_hhok(ws: &mut Worksheet, data: &HashMap<KunciH, BarisH>, rowmap: &[(KunciH, u32)], colmap: &[(&str, &[u32])]) {
    let ada = |k: &str| colmap.iter().any(|x| x.0 == k);
    let put = |ws: &mut Worksheet, row: u32, key: &str, v: Pmt| {
        let cols = colmap.iter().find(|x| x.0 == key).unwrap().1;
        set(ws, row, cols[0], v.p as f64, FMT_B);
        set(ws, row, cols[1], v.m3, FMT_V);
        if cols.len() == 3 {
            set(ws, row, cols[2], v.ton, FMT_V);
        }
    };
    let kosong: Vec<&str> =
        colmap.iter().map(|x| x.0).filter(|k| !["awal", "produksi", "pdn", "lain", "akhir"].contains(k)).collect();
    const NAMA: [&str; 5] = ["awal", "produksi", "pdn", "lain", "akhir"];
    let mut jumlah: HashMap<&str, [Pmt; 5]> = HashMap::new();
    for ((jo, sub), row) in rowmap.iter().copied() {
        if sub == "_jumlah" {
            continue;
        }
        let d = data.get(&(jo, sub)).copied().unwrap_or_default();
        put(ws, row, "awal", d.awal);
        if ada("produksi") {
            put(ws, row, "produksi", d.produksi);
        }
        put(ws, row, "pdn", d.jual);
        if ada("lain") {
            put(ws, row, "lain", d.dkds);
        }
        put(ws, row, "akhir", d.akhir);
        for k in &kosong {
            put(ws, row, k, Pmt::default());
        }
        let acc = jumlah.entry(jo).or_default();
        for (i, src) in [d.awal, d.produksi, d.jual, d.dkds, d.akhir].into_iter().enumerate() {
            acc[i].p += src.p;
            acc[i].m3 = round_py(acc[i].m3 + src.m3, 4);
            acc[i].ton = round_py(acc[i].ton + src.ton, 4);
        }
    }
    for ((jo, sub), row) in rowmap.iter().copied() {
        if sub != "_jumlah" {
            continue;
        }
        let acc = jumlah.get(jo).copied().unwrap_or_default();
        for (i, nama) in NAMA.iter().enumerate() {
            if ada(nama) {
                put(ws, row, nama, acc[i]);
            }
        }
        for k in &kosong {
            put(ws, row, k, Pmt::default());
        }
    }
    // Rumus: Akhir = (Awal + Perolehan) − Pengurangan per baris; baris Jumlah = SUM baris di atasnya.
    const TAMBAH: [&str; 4] = ["awal", "produksi", "beli", "tpko"];
    const KURANG: [&str; 5] = ["diproduksi", "pdn", "ekspor", "lain", "wo"];
    let akhir = colmap.iter().find(|x| x.0 == "akhir").unwrap().1;
    for ((jo, sub), row) in rowmap.iter().copied() {
        if sub == "_jumlah" {
            let baris: Vec<u32> = rowmap.iter().filter(|x| x.0 .0 == jo && x.0 .1 != "_jumlah").map(|x| x.1).collect();
            let (a, b) = (*baris.iter().min().unwrap(), *baris.iter().max().unwrap());
            for (_, cols) in colmap {
                for &col in cols.iter() {
                    jadikan_rumus(ws, row, col, &format!("=SUM({}:{})", sel(col, a), sel(col, b)));
                }
            }
            continue;
        }
        for (i, &col_akhir) in akhir.iter().enumerate() {
            let suku = |daftar: &[&str]| -> Vec<String> {
                daftar.iter().filter_map(|k| colmap.iter().find(|x| x.0 == *k)).map(|x| sel(x.1[i], row)).collect()
            };
            let f = format!("={}-{}", suku(&TAMBAH).join("+"), suku(&KURANG).join("-"));
            jadikan_rumus(ws, row, col_akhir, &f);
        }
    }

    let min = colmap.iter().map(|x| x.1[0]).min().unwrap();
    let max = colmap.iter().map(|x| *x.1.last().unwrap()).max().unwrap();
    for ((_, sub), row) in rowmap.iter().copied() {
        // KET dibiarkan kosong seperti LMHHOK yang dilaporkan
        if sub == "_jumlah" {
            sejajarkan(ws, row, min..=max, row - 1);
        }
    }
}

struct Ttd {
    pkg: Option<Baris>,
    pchip: Option<Baris>,
    kasie: Option<Baris>,
}

async fn lmhhok(s: &AppState, tahun: i32, bulan: u32, tpko: bool, t: Ttd) -> Result<Vec<u8>, ApiError> {
    let (nama, tpk) = if tpko { ("LMHHOK_TPKO.xlsx", "TPKO-KM1") } else { ("LMHHOK_INDUSTRI.xlsx", "TPK-IND-KM41") };
    let (mut book, sheet) = buka_templat(nama, bulan)?;
    let data = query_hhok(s, tahun, bulan, Some(tpk)).await?;
    let ws = book.get_sheet_by_name_mut(&sheet).map_err(|_| galat_500())?;
    let bln = BULAN_ID[bulan as usize];
    if tpko {
        tmpl::teks(ws, 3, 7, &format!(":   {bln} {tahun}"));
        tmpl::teks(ws, 3, 8, &format!(":   {tahun}"));
        tmpl::teks(ws, 5, 5, &format!("Nomor :  {}", nomor("tpko", bulan, tahun)));
        isi_hhok(ws, &data, &HHOK_ROW_TPKO, &HHOK_COL_TPKO);
    } else {
        tmpl::teks(ws, 4, 7, &format!(":   {bln}"));
        tmpl::teks(ws, 4, 8, &format!(":   {tahun}"));
        tmpl::teks(ws, 5, 5, &format!("Nomor : {}", nomor("hhok", bulan, tahun)));
        isi_hhok(ws, &data, &HHOK_ROW_IND, &HHOK_COL_IND);
        if tmpl::nilai(ws, 31, 33) == "perkiraan STOK" {
            tmpl::kosong(ws, 31, 33);
        }
    }
    // (kolom pkg, kolom pchip, kolom kasie, baris nama)
    let (cp, cc, ck, r) = if tpko { (3, 7, 17, 35) } else { (3, 8, 29, 34) };
    if let Some(p) = &t.pkg {
        tmpl::teks(ws, cp, r, &nama_upper(p));
        tmpl::teks(ws, cp, r + 1, &no_reg(p, "No. Reg : "));
    }
    if let Some(p) = &t.pchip {
        tmpl::teks(ws, cc, r, &nama_upper(p));
        tmpl::teks(ws, cc, r + 1, &no_reg(p, "No. Reg : "));
    }
    if let Some(k) = &t.kasie {
        tmpl::teks(ws, ck, r, &nama_upper(k));
    }
    simpan_ket(&book)
}

/// `buat_surat_pengantar_docx`: ganti bulan/tahun/nomor surat pada teks templat.
fn surat(tahun: i32, bulan: u32) -> Result<Vec<u8>, ApiError> {
    let path = tmpl::dir_templat().join("lmkb_industri").join("SURAT_PENGANTAR_INDUSTRI.docx");
    if !path.exists() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Berkas yang dibutuhkan tidak ada di server."));
    }
    let last = akhir_bulan(tahun, bulan);
    let nama_bulan = BULAN_ID[bulan as usize];
    let pola_bulan: Vec<regex::Regex> =
        BULAN_ID[1..].iter().map(|b| regex::Regex::new(&format!(r"\b{b}\b")).unwrap()).collect();
    let pola_tahun = regex::Regex::new(r"\b20\d{2}\b").unwrap();
    let pola_nomor = regex::Regex::new(r"\d{1,2}\s*/PH-PUHH/\s*\d{3,4}\s*/\s*20\d{2}").unwrap();
    let nomor_baru = format!("{bulan:02}/PH-PUHH/{:02}{bulan:02}/{tahun}", last.day());
    let ganti = |t: &str| -> String {
        let mut t = t.to_string();
        for p in &pola_bulan {
            t = p.replace_all(&t, regex::NoExpand(nama_bulan)).into_owned();
        }
        t = pola_tahun.replace_all(&t, regex::NoExpand(&tahun.to_string())).into_owned();
        pola_nomor.replace_all(&t, regex::NoExpand(&nomor_baru)).into_owned()
    };
    let berkas = std::fs::read(&path).map_err(|_| galat_500())?;
    let mut doc = dx::buka(&berkas)?;
    // badan + sel tabel: semua paragraf dalam urutan dokumen, diproses dari belakang
    let semua = dx::paragraf_dalam(&doc.xml, 0, doc.xml.len());
    for p in semua.iter().rev() {
        let penuh = dx::teks_paragraf(&doc.xml, *p);
        if penuh.trim().is_empty() {
            continue;
        }
        let baru = ganti(&penuh);
        if baru != penuh {
            dx::ganti_paragraf(&mut doc.xml, *p, &baru);
        }
    }
    doc.simpan()
}

async fn unduh(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    u.butuh_industri(&s.pool).await?;
    let hari = hari_ini();
    let salah = |st: StatusCode, m: &str| Ok((st, Json(json!({ "error": m }))).into_response());
    // `int(request.args.get(k) or bawaan)`
    let ambil = |k: &str, bawaan: i64| -> Option<i64> {
        match a.get(k).filter(|x| !x.is_empty()) {
            None => Some(bawaan),
            Some(v) => int_py(Some(&Value::String(v.clone()))),
        }
    };
    let (Some(tahun), Some(bulan)) = (ambil("tahun", hari.year() as i64), ambil("bulan", hari.month() as i64)) else {
        return salah(StatusCode::BAD_REQUEST, "Tahun/bulan tidak valid");
    };
    if !(1..=12).contains(&bulan) {
        return salah(StatusCode::BAD_REQUEST, "Bulan harus 1-12");
    }
    let Ok(tahun) = i32::try_from(tahun) else { return Err(galat_500()) };
    if NaiveDate::from_ymd_opt(tahun, 1, 1).is_none() || !(1..=9999).contains(&tahun) {
        return Err(galat_500()); // datetime.date menolak tahun di luar 1..9999
    }
    let bulan = bulan as u32;
    let jenis = a.get("jenis").map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).unwrap_or_else(|| "kb".into());
    let ganis = a.get("ttd_ganis_id");
    let ganis2 = a.get("ttd_ganis2_id");
    let kasie = a.get("ttd_kasie_id");
    let bln = BULAN_ID[bulan as usize];
    let hasil = match jenis.as_str() {
        "kb" => lmkb_kb(&s, tahun, bulan, ganis, kasie).await.map(|d| (d, format!("LMKB_TPK_Industri_{bln}_{tahun}.xlsx"), XLSX)),
        "hhok" | "tpko" => {
            let t = Ttd { pkg: petugas(&s, ganis).await?, pchip: petugas(&s, ganis2).await?, kasie: petugas(&s, kasie).await? };
            let tpko = jenis == "tpko";
            let nama = if tpko { format!("LMHHOK_TPKO_{bln}_{tahun}.xlsx") } else { format!("LMHHOK_TPK_Industri_{bln}_{tahun}.xlsx") };
            lmhhok(&s, tahun, bulan, tpko, t).await.map(|d| (d, nama, XLSX))
        }
        "surat" => surat(tahun, bulan).map(|d| (d, format!("Surat_Pengantar_LMKB_{bln}_{tahun}.docx"), DOCX)),
        _ => return salah(StatusCode::BAD_REQUEST, "jenis harus kb/hhok/tpko/surat"),
    };
    let (data, nama, mime) = hasil?;
    Ok(([(header::CONTENT_TYPE, mime.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], data).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nomor_dan_kolom() {
        assert_eq!(nomor("kb", 2, 2024), "02/LMKB-TPK INDUSTRI/2902/2024");
        assert_eq!(nomor("tpko", 12, 2026), "12/LMHHOK-TPKO/3112/2026");
        assert_eq!(huruf_kolom(34), "AH");
        assert_eq!(huruf_kolom(20), "T");
        assert_eq!(sub_olahan("gergajian", " KI "), "KI");
        assert_eq!(sub_olahan("serpih", "Meranti"), "Kayu Bulat");
    }
}

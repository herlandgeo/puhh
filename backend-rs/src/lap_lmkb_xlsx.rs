//! `/api/laporan/lmkb/download` (Excel) — padanan `services/lmkb_excel_service.py`.
//! Mengisi templat resmi `templates/lmkb/LMKB_*.xlsx` (satu sheet per bulan); Stock Akhir tetap rumus templat.

use crate::auth::AppState;
use crate::db::Param;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, hari_ini, Baris, Q};
use crate::lap_lmkb::{kelas_sql, ke_peta, keluar_afkir, sa_afkir_batang, sa_afkir_potongan, tambah, Peta, Sel, DIAM};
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

pub fn router() -> Router<AppState> {
    Router::new().route("/api/laporan/lmkb/download", get(unduh))
}

const MIME: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

fn berkas_templat(tpk: &str) -> Option<&'static str> {
    Some(match tpk {
        "TPK-HTN-KM41" => "LMKB_KM41.xlsx",
        "TPK-HTN-KM88" => "LMKB_KM88.xlsx",
        "TPK-ANT-KM0" => "LMKB_ANTARA.xlsx",
        _ => return None,
    })
}

fn lokasi(tpk: &str) -> &str {
    match tpk {
        "TPK-HTN-KM41" => "TPK Hutan KM 41",
        "TPK-HTN-KM88" => "TPK Hutan KM 88",
        "TPK-ANT-KM0" => "TPK Antara KM 0",
        x => x,
    }
}

fn jenis_nomor(tpk: &str) -> &'static str {
    match tpk {
        "TPK-ANT-KM0" => "TPK Antara",
        _ => "TPK Hutan",
    }
}

/// Kunci Master → Dokumen ISO untuk LMKB per TPK.
fn kunci_iso(tpk: &str) -> &'static str {
    match tpk {
        "TPK-ANT-KM0" => "lmkb_antara",
        _ => "lmkb_hutan",
    }
}

fn akhir_bulan(tahun: i32, bulan: u32) -> u32 {
    let (ny, nm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1).and_then(|d| d.pred_opt()).map(|d| d.day()).unwrap_or(28)
}

fn nomor(awalan: &str, bulan: u32, tahun: i32, tpk: &str, no_urut: Option<i64>) -> String {
    let urut = no_urut.filter(|x| *x != 0).unwrap_or(bulan as i64);
    format!("{urut:02}/{awalan}-{}/{:02}{bulan:02}/{tahun}", jenis_nomor(tpk), akhir_bulan(tahun, bulan))
}

const IUI: &str = "(COALESCE(p.pembeli,'') ILIKE '%ITCI%' OR COALESCE(p.pembeli,'') ILIKE '%IUI%')";

struct Data {
    sa: Peta,
    lhp: Peta,
    bck: Peta,
    jual: Peta,
    ind: Peta,
    dkds: Peta,
    wo: Peta,
}

async fn kueri_data(s: &AppState, tgl_awal: &str, tpk: &str) -> Result<Data, ApiError> {
    let ada = baris1(s, &Param::default(), "SELECT 1 AS x FROM t_lhp_batang WHERE tpk_hutan IS NOT NULL LIMIT 1").await?.is_some();
    let dlog = kelas_sql("l");
    let dbck = kelas_sql("b");
    let kond = |p: &mut Param| -> String {
        if ada { format!("AND l.tpk_hutan = {}", p.ikat_str(tpk)) } else { String::new() }
    };

    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let t3 = p.ikat_str(tgl_awal);
    let t4 = p.ikat_str(tgl_awal);
    let sa_log = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_lhp_batang l WHERE l.tanggal_lhp < {t1}::date {c}
               AND (l.status_baris = 'AKTIF'
                    OR (l.status_baris = 'TERJUAL' AND EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = l.id_kayu
                          AND p.is_bucking = FALSE AND p.tanggal_skshhk >= {t2}::date))
                    OR (l.status_baris = 'DIBUCKING' AND EXISTS (SELECT 1 FROM t_bucking bk WHERE bk.id_batang_induk = l.id_kayu
                          AND bk.tanggal_bucking >= {t3}::date))
                    {af})
             GROUP BY l.kelompok_jenis, kelas_diam",
            af = sa_afkir_batang(&t4)
        ),
    )
    .await?;

    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let t3 = p.ikat_str(tgl_awal);
    let sa_bck = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dbck}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(b.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
             WHERE b.tanggal_bucking < {t1}::date {c}
               AND (NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)
                    OR EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
                               AND p.tanggal_skshhk >= {t2}::date))
               {af}
             GROUP BY l.kelompok_jenis, kelas_diam",
            af = sa_afkir_potongan(&t3)
        ),
    )
    .await?;

    let mut p = Param::default();
    let t = p.ikat_str(tgl_awal);
    let c = kond(&mut p);
    let lhp = baris(
        s,
        &p,
        &format!(
            "SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(l.volume_m3)::numeric, 2)::float8 AS volume
             FROM t_lhp_batang l WHERE DATE_TRUNC('month', l.tanggal_lhp) = DATE_TRUNC('month', {t}::date) {c}
             GROUP BY l.kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    // bucking: cabang kedua UNION tidak punya syarat TPK sebelum {c2} di SQL asli → params (tgl, tpk, tgl, tpk)
    let mut p = Param::default();
    let t1 = p.ikat_str(tgl_awal);
    let c1 = kond(&mut p);
    let t2 = p.ikat_str(tgl_awal);
    let c2 = kond(&mut p);
    let bck = baris(
        s,
        &p,
        &format!(
            "SELECT kelompok_jenis, kelas_diam, SUM(batang)::bigint AS batang, ROUND(SUM(volume)::numeric, 2)::float8 AS volume
             FROM (
                SELECT l.kelompok_jenis, ({dbck}) AS kelas_diam, 1 AS batang, b.volume_m3 AS volume
                FROM t_bucking b JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
                WHERE DATE_TRUNC('month', b.tanggal_bucking) = DATE_TRUNC('month', {t1}::date) {c1}
                UNION ALL
                SELECT l.kelompok_jenis, ({dlog}) AS kelas_diam, -1 AS batang, -l.volume_m3 AS volume
                FROM t_lhp_batang l
                WHERE EXISTS (SELECT 1 FROM t_bucking b2 WHERE b2.id_batang_induk = l.id_kayu
                              AND DATE_TRUNC('month', b2.tanggal_bucking) = DATE_TRUNC('month', {t2}::date)) {c2}
             ) sub GROUP BY kelompok_jenis, kelas_diam"
        ),
    )
    .await?;

    let jual_dari = |tabel: &str, kelas: &str, bck: bool, iui: &str| -> (Param, String) {
        let mut p = Param::default();
        let t = p.ikat_str(tgl_awal);
        let c = kond(&mut p);
        let gabung = if bck {
            "FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk"
        } else {
            "FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu"
        };
        let _ = tabel;
        let sql = format!(
            "SELECT l.kelompok_jenis, ({kelas}) AS kelas_diam, COUNT(*) AS batang, ROUND(SUM(p.volume_jual)::numeric, 2)::float8 AS volume
             {gabung} WHERE p.is_bucking = {} AND {iui}
               AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', {t}::date) {c}
             GROUP BY l.kelompok_jenis, kelas_diam",
            if bck { "TRUE" } else { "FALSE" }
        );
        (p, sql)
    };
    let (p1, q1) = jual_dari("", &dlog, false, &format!("NOT {IUI}"));
    let jual_log = baris(s, &p1, &q1).await?;
    let (p2, q2) = jual_dari("", &dbck, true, &format!("NOT {IUI}"));
    let jual_bck = baris(s, &p2, &q2).await?;
    let (p3, q3) = jual_dari("", &dlog, false, IUI);
    let ind = baris(s, &p3, &q3).await?;
    // DKDS -> kolom DKDS, dokumen AFKIR -> kolom WO (write-off) templat
    let (dkds, wo) = keluar_afkir(s, tgl_awal, ada.then_some(tpk)).await?;

    Ok(Data {
        sa: tambah(&ke_peta(&sa_log), &ke_peta(&sa_bck)),
        lhp: ke_peta(&lhp),
        bck: ke_peta(&bck),
        jual: tambah(&ke_peta(&jual_log), &ke_peta(&jual_bck)),
        ind: ke_peta(&ind),
        dkds,
        wo,
    })
}

/// `_query_stapel`: (sa, masuk, jual) per kelompok stapel.
async fn kueri_stapel(s: &AppState, tgl_awal: &str) -> Result<(Vec<(&'static str, f64)>, Vec<(&'static str, f64)>, std::collections::HashMap<String, f64>), ApiError> {
    const GRUP: &str = "CASE WHEN jenis ILIKE '%meranti%' THEN 'Meranti'
            WHEN jenis IN ('RC','Rimba Campuran') OR jenis ILIKE '%rimba%' THEN 'Rimba Campuran' ELSE 'Kayu Indah' END";
    let satu = |tgl: &str, sql_from: &str| {
        let mut p = Param::default();
        let t = p.ikat_str(tgl);
        (p, sql_from.replace("{t}", &t))
    };
    let (p, q) = satu(tgl_awal, "SELECT ROUND(SUM(total_volume)::numeric, 2)::float8 AS volume FROM t_stapel_meter_lhp WHERE tanggal < {t}::date");
    let sa_lhp = baris1(s, &p, &q).await?;
    let (p, q) = satu(
        tgl_awal,
        &format!("SELECT ({GRUP}) AS grp, ROUND(SUM(volume)::numeric, 2)::float8 AS volume FROM t_penjualan_stapel WHERE tanggal < {{t}}::date GROUP BY grp"),
    );
    let sa_out = baris(s, &p, &q).await?;
    let (p, q) = satu(
        tgl_awal,
        "SELECT ROUND(SUM(total_volume)::numeric, 2)::float8 AS volume FROM t_stapel_meter_lhp
         WHERE DATE_TRUNC('month', tanggal) = DATE_TRUNC('month', {t}::date)",
    );
    let masuk = baris1(s, &p, &q).await?;
    let (p, q) = satu(
        tgl_awal,
        &format!(
            "SELECT ({GRUP}) AS grp, ROUND(SUM(volume)::numeric, 2)::float8 AS volume FROM t_penjualan_stapel
             WHERE DATE_TRUNC('month', tanggal) = DATE_TRUNC('month', {{t}}::date) GROUP BY grp"
        ),
    );
    let jual = baris(s, &p, &q).await?;
    let ke_map = |rows: &[Baris]| -> std::collections::HashMap<String, f64> {
        rows.iter()
            .map(|r| (r.get("grp").and_then(Value::as_str).unwrap_or("").to_string(), r.get("volume").and_then(Value::as_f64).unwrap_or(0.0)))
            .collect()
    };
    let out = ke_map(&sa_out);
    let sa_total = sa_lhp.as_ref().and_then(|r| r.get("volume").and_then(Value::as_f64)).unwrap_or(0.0);
    let masuk_total = masuk.as_ref().and_then(|r| r.get("volume").and_then(Value::as_f64)).unwrap_or(0.0);
    let r2 = crate::dashboard::round_py;
    let sa = vec![
        ("Meranti", -r2(*out.get("Meranti").unwrap_or(&0.0), 2)),
        ("Rimba Campuran", r2(sa_total - out.get("Rimba Campuran").unwrap_or(&0.0), 2)),
        ("Kayu Indah", -r2(*out.get("Kayu Indah").unwrap_or(&0.0), 2)),
    ];
    let masuk_v = vec![("Meranti", 0.0), ("Rimba Campuran", masuk_total), ("Kayu Indah", 0.0)];
    Ok((sa, masuk_v, ke_map(&jual)))
}

fn angka_id(n: f64, desimal: usize) -> String {
    let t = format!("{:.*}", desimal, n.abs());
    let (bulat, pecah) = match t.split_once('.') {
        Some((b, p)) => (b.to_string(), Some(p.to_string())),
        None => (t, None),
    };
    let mut hasil = String::new();
    for (i, c) in bulat.chars().enumerate() {
        if i > 0 && (bulat.len() - i) % 3 == 0 {
            hasil.push('.');
        }
        hasil.push(c);
    }
    if let Some(p) = pecah {
        hasil.push(',');
        hasil.push_str(&p);
    }
    if n < 0.0 { format!("-{hasil}") } else { hasil }
}

const FMT_V: &str = "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)";
const FMT_B: &str = "_ * #,##0_ ;_ * -#,##0_ ;_ * \"-\"??_ ;_ @_ ";

fn ambil(p: &Peta, k: &str, d: &str) -> Sel {
    p.get(&(k.to_string(), d.to_string())).copied().unwrap_or_default()
}

pub(crate) async fn unduh(
    _u: AuthUser,
    State(s): State<AppState>,
    Query(a): Q,
) -> Result<Response, ApiError> {
    let hari = hari_ini();
    let ambil_int = |k: &str, bawaan: i64| -> Result<i64, ApiError> {
        match a.get(k) {
            None => Ok(bawaan),
            Some(v) => int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500),
        }
    };
    let tahun = ambil_int("tahun", hari.year() as i64)?;
    let bulan = ambil_int("bulan", hari.month() as i64)?;
    let tpk = a.get("tpk").cloned().unwrap_or_else(|| "TPK-HTN-KM88".to_string());
    let fmt = a.get("format").cloned().unwrap_or_else(|| "xlsx".to_string());
    let ttd_ganisph = a.get("ttd_ganisph_id").filter(|x| !x.is_empty()).cloned();
    let ttd_kasie = a.get("ttd_kasie_id").filter(|x| !x.is_empty()).cloned().or_else(|| a.get("ttd_manager_id").filter(|x| !x.is_empty()).cloned());
    if !(1..=12).contains(&bulan) {
        return Ok((StatusCode::BAD_REQUEST, axum::Json(json!({ "error": "Bulan harus 1-12" }))).into_response());
    }
    if fmt == "docx" {
        return unduh_docx(&s, tahun, bulan, &tpk, ttd_ganisph.as_deref(), ttd_kasie.as_deref()).await;
    }
    let no_urut = match a.get("no_urut") {
        Some(v) if !v.is_empty() => Some(int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500)?),
        _ => None,
    };
    let salah = |m: &str| Ok((StatusCode::BAD_REQUEST, axum::Json(json!({ "error": m }))).into_response());
    let Some(nama_tmpl) = berkas_templat(&tpk) else {
        return salah(&format!("Tidak ada template untuk TPK: {tpk}"));
    };
    let path = tmpl::dir_templat().join("lmkb").join(nama_tmpl);
    if !path.exists() {
        return salah("Berkas yang dibutuhkan tidak ada di server.");
    }
    let (tahun_i, bulan_u) = (tahun as i32, bulan as u32);
    let tgl_awal = format!("{tahun}-{bulan:02}-01");

    let mut book = tmpl::buka(&path)?;
    let nama_sheet = format!("{bulan:02}");
    if let Err(m) = tmpl::hanya_sheet(&mut book, &nama_sheet) {
        return salah(&m);
    }
    let d = kueri_data(&s, &tgl_awal, &tpk).await?;
    let stapel = if tpk == "TPK-HTN-KM88" { Some(kueri_stapel(&s, &tgl_awal).await?) } else { None };
    let ganisph = match &ttd_ganisph {
        Some(id) => petugas(&s, id).await?,
        None => None,
    };
    let kasie = match &ttd_kasie {
        Some(id) => petugas(&s, id).await?,
        None => None,
    };

    let iso = crate::dokumen_iso::ambil(&s.pool, kunci_iso(&tpk)).await;
    let iso_stapel = crate::dokumen_iso::ambil(&s.pool, "lmkb_stapel").await;
    let ws = book.get_sheet_by_name_mut(&nama_sheet).map_err(|_| galat_500())?;
    tmpl::logo_tinggi(ws, 2.14, tmpl::RASIO_BANNER_BULAT);
    // kop ISO templat (X2 Nomor, X3 Tanggal Terbit, X4 Revisi; halaman stapel X45:X47) dari master
    crate::dokumen_iso::isi_kop_templat(ws, 24, 2, &iso, crate::dokumen_iso::FormatTgl::Serial, false);
    if tmpl::nilai(ws, 22, 45).trim() == "Nomor" {
        crate::dokumen_iso::isi_kop_templat(ws, 24, 45, &iso_stapel, crate::dokumen_iso::FormatTgl::Serial, false);
    }
    let periode = format!("{} {tahun}", BULAN_ID[bulan as usize]);
    tmpl::teks(ws, 5, 6, &periode);
    tmpl::teks(ws, 5, 49, &periode);
    tmpl::teks(ws, 7, 5, &format!("Nomor : {}", nomor("LMKB", bulan_u, tahun_i, &tpk, no_urut)));

    let grup: [(&str, u32); 3] = [("Meranti", 11), ("RC", 18), ("KI", 25)];
    let mut akhir: std::collections::HashMap<(&str, &str), (i64, f64)> = std::collections::HashMap::new();
    for (kel, mulai) in grup {
        for (i, dm) in DIAM.iter().enumerate() {
            let baris_x = mulai + i as u32;
            let (sa, lhp, bck, jual, ind, dk, wo) = if kel == "KI" {
                Default::default()
            } else {
                (ambil(&d.sa, kel, dm), ambil(&d.lhp, kel, dm), ambil(&d.bck, kel, dm), ambil(&d.jual, kel, dm), ambil(&d.ind, kel, dm), ambil(&d.dkds, kel, dm), ambil(&d.wo, kel, dm))
            };
            akhir.insert(
                (kel, dm),
                (sa.batang + lhp.batang + bck.batang - jual.batang - ind.batang - dk.batang - wo.batang,
                 sa.volume + lhp.volume + bck.volume - jual.volume - ind.volume - dk.volume - wo.volume),
            );
            let kolom: [(u32, f64, &str); 16] = [
                (6, sa.batang as f64, FMT_B), (7, sa.volume, FMT_V), (8, lhp.batang as f64, FMT_B), (9, lhp.volume, FMT_V),
                (10, bck.batang as f64, FMT_B), (11, bck.volume, FMT_V), (12, 0.0, FMT_B), (13, 0.0, FMT_V),
                (14, jual.batang as f64, FMT_B), (15, jual.volume, FMT_V), (16, dk.batang as f64, FMT_B), (17, dk.volume, FMT_V),
                (18, wo.batang as f64, FMT_B), (19, wo.volume, FMT_V), (20, ind.batang as f64, FMT_B), (21, ind.volume, FMT_V),
            ];
            for (c, v, f) in kolom {
                tmpl::angka(ws, c, baris_x, v, Some(f));
            }
        }
    }

    // stapel meter
    tmpl::teks(ws, 7, 48, &format!("Nomor : {}", nomor("LMKSM", bulan_u, tahun_i, &tpk, no_urut)));
    tmpl::teks(ws, 5, 50, lokasi(&tpk));
    let (sm_sa, sm_masuk, sm_jual) = match stapel {
        Some(x) => x,
        None => (Vec::new(), Vec::new(), Default::default()),
    };
    for (jenis, bar) in [("Meranti", 53u32), ("Rimba Campuran", 54), ("Kayu Indah", 55)] {
        let sa = sm_sa.iter().find(|x| x.0 == jenis).map(|x| x.1).unwrap_or(0.0);
        let masuk = sm_masuk.iter().find(|x| x.0 == jenis).map(|x| x.1).unwrap_or(0.0);
        let jual = sm_jual.get(jenis).copied().unwrap_or(0.0);
        for (kol, v) in [(7u32, sa), (9, masuk), (11, 0.0), (13, jual), (15, 0.0), (17, 0.0), (19, 0.0)] {
            tmpl::angka(ws, kol, bar, v, Some(FMT_V));
        }
    }

    // _rapikan_total
    for (baris_t, acuan) in [(17u32, 16u32), (24, 23), (31, 30), (32, 30)] {
        for c in 6u32..24 {
            tmpl::samakan(ws, (c, acuan), (c, baris_t), true, true);
        }
    }
    for c in 7u32..22 {
        tmpl::samakan(ws, (c, 55), (c, 56), true, true);
    }
    // _rapikan_label
    if tmpl::nilai(ws, 5, 56) == "Grand Total" {
        tmpl::teks(ws, 3, 56, "Grand Total");
        let fnt = ws.get_cell((5u32, 56u32)).map(|c| c.get_style().get_font().cloned()).flatten();
        let c = ws.get_cell_mut((3u32, 56u32));
        if let Some(f) = fnt {
            c.get_style_mut().set_font(f);
        }
        c.get_style_mut().set_alignment(tmpl::rata_kiri_tengah());
        tmpl::kosong(ws, 5, 56);
    }
    for bar in 11u32..=30 {
        let v = tmpl::nilai(ws, 5, bar);
        if !v.is_empty() && v.trim() != v {
            tmpl::teks(ws, 5, bar, v.trim());
        }
    }
    // _isi_keterangan
    let grup_ket: [(u32, &[&str]); 3] = [(11, &["KBK"]), (12, &["KBS"]), (13, &["KB_30", "KB_40", "KB_50", "KB_60"])];
    for (bar, kelas) in grup_ket {
        let (mut pcs, mut vol) = (0i64, 0.0f64);
        for kel in ["Meranti", "RC", "KI"] {
            for dm in kelas {
                let (b, v) = akhir.get(&(kel, *dm)).copied().unwrap_or((0, 0.0));
                pcs += b;
                vol += v;
            }
        }
        tmpl::teks(ws, 26, bar, &format!("{} pcs,", angka_id(pcs as f64, 0)));
        tmpl::teks(ws, 27, bar, &format!("{} m³", angka_id(vol, 2)));
    }
    for bar in [35u32, 36, 37] {
        for c in 9u32..=13 {
            tmpl::kosong(ws, c, bar);
        }
    }
    for bar in [59u32, 60, 61] {
        tmpl::kosong(ws, 9, bar);
    }
    // TTD
    if let Some(g) = &ganisph {
        let nama = g.get("nama").and_then(Value::as_str).unwrap_or("").to_uppercase();
        let reg = g.get("no_reg").and_then(Value::as_str).filter(|x| !x.is_empty()).map(|x| format!("No. Reg. {x}"));
        for bar in [40u32, 64] {
            tmpl::teks(ws, 5, bar, &nama);
            match &reg {
                Some(r) => tmpl::teks(ws, 5, bar + 1, r),
                None => tmpl::kosong(ws, 5, bar + 1),
            }
            let (fnt, al) = match ws.get_cell((5u32, bar)) {
                Some(c) => (c.get_style().get_font().cloned(), c.get_style().get_alignment().cloned()),
                None => (None, None),
            };
            let c = ws.get_cell_mut((5u32, bar + 1));
            if let Some(mut f) = fnt {
                f.set_bold(false);
                f.set_italic(true);
                c.get_style_mut().set_font(f);
            }
            if let Some(a) = al {
                c.get_style_mut().set_alignment(a);
            }
        }
        for bar in [35u32, 59] {
            tmpl::teks(ws, 2, bar, "GANISPH PKB");
        }
    }
    if let Some(k) = &kasie {
        let nama = k.get("nama").and_then(Value::as_str).unwrap_or("").to_uppercase();
        for bar in [40u32, 64] {
            tmpl::teks(ws, 20, bar, &nama);
        }
        for bar in [35u32, 59] {
            tmpl::teks(ws, 19, bar, "Kasie. PUHH & PHH");
        }
    }

    let bytes = tmpl::simpan(&book)?;
    let nama_file = format!("{bulan:02}. {}Laporan Mutasi Kayu Bulat {}.xlsx", crate::dokumen_iso::awalan_berkas(&iso.no_register), lokasi(&tpk));
    Ok(([(header::CONTENT_TYPE, MIME.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama_file))], bytes).into_response())
}

/// `format=docx`: LMKB Word dari `lap_lmkb::hitung` (`docx_tulis::lmkb`). Dulu diteruskan ke
/// Flask, yang selalu 500 (`buat_lmkb` menunggu bentuk data lama).
async fn unduh_docx(
    s: &AppState,
    tahun: i64,
    bulan: i64,
    tpk: &str,
    ganisph: Option<&str>,
    kasie: Option<&str>,
) -> Result<Response, ApiError> {
    use crate::docx_tulis::Ttd;
    let data = crate::lap_lmkb::hitung(s, tahun, bulan, Some(tpk)).await?;
    let ttd = |r: Option<Baris>, judul: &str| {
        r.map(|r| {
            let t = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
            let reg = t("no_reg");
            Ttd { judul: judul.into(), nama: t("nama"), keterangan: if reg.is_empty() { String::new() } else { format!("No. Reg : {reg}") } }
        })
    };
    let kiri = match ganisph {
        Some(id) => ttd(petugas(s, id).await?, "GANISPH PKB"),
        None => None,
    };
    let kanan = match kasie {
        Some(id) => ttd(petugas(s, id).await?, "Kasie. PUHH & PHH"),
        None => None,
    };
    let akhir = NaiveDate::from_ymd_opt(tahun as i32, bulan as u32, 1)
        .and_then(|d| d.checked_add_months(chrono::Months::new(1)))
        .and_then(|d| d.pred_opt())
        .ok_or_else(galat_500)?;
    let bytes = crate::docx_tulis::lmkb(&data, kiri, kanan, &akhir.format("%Y-%m-%d").to_string())?;
    let nama_file = format!("LMKB_{}_{tahun}.docx", BULAN_ID[bulan as usize]);
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&nama_file)),
        ],
        bytes,
    )
        .into_response())
}

async fn petugas(s: &AppState, id: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    let i = p.ikat_str(id);
    // id bukan angka → galat DB seperti psycopg2 (500)
    baris1(s, &p, &format!("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id={i}::int")).await
}

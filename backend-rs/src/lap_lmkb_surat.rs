//! `/api/laporan/lmkb/surat-download` — Surat Pengantar LMKB: tanggal/bulan pada templat .docx
//! diganti sesuai pilihan, nama penanda tangan opsional (padanan `download_lmkb_surat`).

use crate::auth::AppState;
use crate::db::Param;
use crate::docx_xml as dx;
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris1, cd_lampiran, hari_ini, Q};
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
    Router::new().route("/api/laporan/lmkb/surat-download", get(unduh))
}

const BULAN_ID: [&str; 13] = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

fn akhir_bulan(tahun: i32, bulan: u32) -> u32 {
    let (ny, nm) = if bulan == 12 { (tahun + 1, 1) } else { (tahun, bulan + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1).and_then(|d| d.pred_opt()).map(|d| d.day()).unwrap_or(28)
}

/// `re.search(r'(\d{1,2})\s+<bulan>\s+(\d{4})', teks)` → (hari, tahun) pertama dari kiri.
fn cari_tanggal(teks: &str, bulan: &str) -> Option<(String, String)> {
    let b: Vec<char> = teks.chars().collect();
    let kata: Vec<char> = bulan.chars().collect();
    let mut i = 0;
    while i + kata.len() <= b.len() {
        if b[i..i + kata.len()] == kata[..] {
            // mundur: spasi >= 1, lalu 1-2 angka
            let mut j = i;
            while j > 0 && b[j - 1].is_whitespace() {
                j -= 1;
            }
            let spasi_depan = i - j;
            let mut k = j;
            while k > 0 && b[k - 1].is_ascii_digit() && j - k < 2 {
                k -= 1;
            }
            // maju: spasi >= 1, lalu 4 angka
            let mut m = i + kata.len();
            let s0 = m;
            while m < b.len() && b[m].is_whitespace() {
                m += 1;
            }
            let ok_depan = spasi_depan >= 1 && j > k;
            let ok_belakang = m > s0 && m + 4 <= b.len() && b[m..m + 4].iter().all(|c| c.is_ascii_digit());
            if ok_depan && ok_belakang {
                return Some((b[k..j].iter().collect(), b[m..m + 4].iter().collect()));
            }
        }
        i += 1;
    }
    None
}

async fn unduh(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Result<Response, ApiError> {
    let hari = hari_ini();
    let ambil = |k: &str, bawaan: i64| -> Result<i64, ApiError> {
        match a.get(k) {
            None => Ok(bawaan),
            Some(v) => int_py(Some(&Value::String(v.clone()))).ok_or_else(galat_500),
        }
    };
    let bulan = ambil("bulan", hari.month() as i64)?;
    let tahun = ambil("tahun", hari.year() as i64)?;
    let ttd_m = a.get("ttd_manager_id").filter(|x| !x.is_empty()).cloned();
    let ttd_k = a.get("ttd_kasie_id").filter(|x| !x.is_empty()).cloned();
    let jawab = |st: StatusCode, m: &str| Ok((st, axum::Json(json!({ "error": m }))).into_response());
    if !(1..=12).contains(&bulan) {
        return jawab(StatusCode::BAD_REQUEST, "Bulan harus 1-12");
    }
    let path = tmpl::dir_templat().join("lmkb").join("SURAT_PENGANTAR_LMKB.docx");
    if !path.exists() {
        return jawab(StatusCode::NOT_FOUND, "Template Surat Pengantar tidak ditemukan");
    }
    let last_day = akhir_bulan(tahun as i32, bulan as u32);
    let nama_bulan = BULAN_ID[bulan as usize];
    let berkas = std::fs::read(&path).map_err(|_| galat_500())?;
    let mut doc = dx::buka(&berkas)?;

    // teks seluruh dokumen (paragraf badan lalu tiap paragraf sel) untuk mendeteksi tanggal sumber
    let tabel = dx::tabel_atas(&doc.xml);
    let di_tabel = |pos: usize| tabel.iter().any(|t| pos >= t.mulai && pos < t.akhir);
    let semua_p = dx::paragraf_dalam(&doc.xml, 0, doc.xml.len());
    let badan: Vec<dx::Rentang> = semua_p.iter().copied().filter(|p| !di_tabel(p.mulai)).collect();
    let mut penuh = badan.iter().map(|p| dx::teks_paragraf(&doc.xml, *p)).collect::<Vec<_>>().join(" ");
    for t in &tabel {
        for sel in dx::sel_tabel(&doc.xml, *t) {
            let teks = dx::paragraf_dalam(&doc.xml, sel.mulai, sel.akhir).iter().map(|p| dx::teks_paragraf(&doc.xml, *p)).collect::<Vec<_>>().join(" ");
            penuh.push(' ');
            penuh.push_str(&teks);
        }
    }
    let mut sumber = None;
    for (i, bn) in BULAN_ID.iter().enumerate().skip(1) {
        if let Some((hari_s, thn)) = cari_tanggal(&penuh, bn) {
            let hari_n: i64 = hari_s.parse().unwrap_or(0);
            sumber = Some((hari_s, thn, bn.to_string(), format!("{:02}{:02}", hari_n, i)));
            break;
        }
    }
    let Some((src_hari, src_tahun, src_bulan, src_ddmm)) = sumber else {
        return jawab(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Tidak dapat mendeteksi tanggal di template Surat Pengantar. Pastikan template berisi tanggal format 'DD Bulan YYYY'.",
        );
    };
    let ganti = [
        (format!("{src_hari} {src_bulan} {src_tahun}"), format!("{last_day} {nama_bulan} {tahun}")),
        (src_ddmm, format!("{last_day:02}{bulan:02}")),
        (src_bulan, nama_bulan.to_string()),
        (src_tahun, tahun.to_string()),
    ];

    // penanda tangan (opsional)
    let petugas = |id: Option<String>| async {
        match id {
            Some(i) => {
                let mut p = Param::default();
                let x = p.ikat_str(&i);
                baris1(&s, &p, &format!("SELECT nama, jabatan FROM m_petugas WHERE id={x}::int")).await
            }
            None => Ok(None),
        }
    };
    let manager = petugas(ttd_m.clone()).await?;
    let kasie = petugas(ttd_k.clone()).await?;

    // semua paragraf (badan + sel), dari belakang agar posisi tetap valid
    let semua_p = dx::paragraf_dalam(&doc.xml, 0, doc.xml.len());
    for p in semua_p.iter().rev() {
        let teks = dx::teks_paragraf(&doc.xml, *p);
        let mut baru = teks.clone();
        for (lama, nilai) in &ganti {
            baru = baru.replace(lama.as_str(), nilai);
        }
        if baru != teks {
            dx::ganti_paragraf(&mut doc.xml, *p, &baru);
        }
    }

    if manager.is_some() || kasie.is_some() {
        let tabel = dx::tabel_atas(&doc.xml);
        let mut sel_semua = Vec::new();
        for t in &tabel {
            sel_semua.extend(dx::sel_tabel(&doc.xml, *t));
        }
        for sel in sel_semua.iter().rev() {
            let paras = dx::paragraf_dalam(&doc.xml, sel.mulai, sel.akhir);
            let teks = paras.iter().map(|p| dx::teks_paragraf(&doc.xml, *p)).collect::<Vec<_>>().join(" ");
            let nama_baru = if manager.is_some() && (teks.contains("GM") || teks.contains("Manager")) {
                manager.as_ref().and_then(|m| m.get("nama").and_then(Value::as_str)).map(String::from)
            } else if kasie.is_some() && teks.contains("Kasie") {
                kasie.as_ref().and_then(|m| m.get("nama").and_then(Value::as_str)).map(String::from)
            } else {
                None
            };
            if let Some(n) = nama_baru {
                // paragraf berteks TERAKHIR dalam sel
                if let Some(p) = paras.iter().rev().find(|p| !dx::teks_paragraf(&doc.xml, **p).trim().is_empty()) {
                    dx::ganti_paragraf(&mut doc.xml, *p, &n);
                }
            }
        }
    }

    let bytes = doc.simpan()?;
    let nama = format!("{bulan:02}. ({tahun}) TQ_Surat Pengantar LMKB - {nama_bulan} {tahun}.docx");
    Ok((
        [
            (header::CONTENT_TYPE, "application/vnd.openxmlformats-officedocument.wordprocessingml.document".to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran(&nama)),
        ],
        bytes,
    )
        .into_response())
}

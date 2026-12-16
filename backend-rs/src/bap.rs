//! `/api/laporan/bap*` — padanan `routes/bap.py`: daftar, buat, detail, info SKSHHK, sunting, hapus,
//! serta unduhan BASTK dan BAPB (.docx, templat diisi mesin docxtpl `docxtpl.rs`).

use crate::auth::AppState;
use crate::dashboard::round_py;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::industri::{baris, baris1, cd_lampiran, galat, jawab, Baris, Hasil, Q};
use crate::py::{arg, benar, galat_500, int_py, repr_float, sql, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/laporan/bap", get(daftar).post(buat))
        .route("/api/laporan/bap/skshhk-info", get(info_skshhk))
        .route("/api/laporan/bap/{id}", get(detail).put(sunting).delete(hapus))
        .route("/api/laporan/bap/{id}/download", get(unduh_bastk))
        .route("/api/laporan/bap/{id}/bapb", get(unduh_bapb))
}

pub(crate) fn txt(r: &Baris, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(String::from)
}

pub(crate) fn angka(r: &Baris, k: &str) -> f64 {
    match r.get(k) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => s.parse().unwrap_or(0.0),
        _ => 0.0,
    }
}

pub(crate) fn no_urut_dari_no_ba(no_ba: &str) -> String {
    let angka_semua = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    if let Some((a, b)) = no_ba.split_once("-BA-") {
        if angka_semua(a) && b.len() == 8 && angka_semua(b) {
            return a.to_string();
        }
    }
    if let Some(rest) = no_ba.strip_prefix("BA-") {
        if let Some((a, b)) = rest.split_once('-') {
            if a.len() == 8 && angka_semua(a) && angka_semua(b) {
                return b.to_string();
            }
        }
    }
    no_ba.rsplit('-').next().unwrap_or("").to_string()
}

// ── daftar ──────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let (pembeli, dari, ke) = (arg(&a, "pembeli"), arg(&a, "tgl_dari"), arg(&a, "tgl_ke"));
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !pembeli.is_empty() {
        w.push(format!("perihal ILIKE {}", p.ikat_str(&format!("%{pembeli}%"))));
    }
    if !dari.is_empty() {
        w.push(format!("tanggal_ba>={}::date", p.ikat_str(dari)));
    }
    if !ke.is_empty() {
        w.push(format!("tanggal_ba<={}::date", p.ikat_str(ke)));
    }
    let batas = match a.get("limit").filter(|x| !x.is_empty()) {
        Some(l) => {
            let n = int_py(Some(&Value::String(l.clone()))).ok_or_else(galat_500)?;
            format!(" LIMIT {}::bigint", p.ikat_str(&n.min(1000).to_string()))
        }
        None => String::new(),
    };
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT no_ba AS id_ba,nomor_ba,tanggal_ba,jenis_ba,perihal,pihak_pertama,pihak_kedua,total_batang AS jumlah_batang,
                    total_volume AS total_volume_m3,status,created_at,created_by
             FROM t_berita_acara WHERE {} ORDER BY tanggal_ba DESC, created_at DESC{batas}",
            w.join(" AND ")
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

// ── data BAP ────────────────────────────────────────────────

pub(crate) async fn ambil_ba(s: &AppState, id: &str) -> Result<Option<Baris>, ApiError> {
    let mut p = Param::default();
    let i = p.ikat_str(id);
    baris1(s, &p, &format!("SELECT * FROM t_berita_acara WHERE no_ba={i}")).await
}

/// `_fetch_bap_data`: (batang, sk, tpk, pembeli_info).
pub(crate) async fn data_bap(s: &AppState, ba: &Baris) -> Result<(Vec<Baris>, Option<Baris>, Option<Baris>, Option<Baris>), ApiError> {
    let id = ba.get("id").and_then(Value::as_i64).unwrap_or(0).to_string();
    let mut p = Param::default();
    let (a, b, c) = (p.ikat_str(&id), p.ikat_str(&id), p.ikat_str(&id));
    let batang = baris(
        s,
        &p,
        &format!(
            "SELECT d.id_kayu, d.volume_m3,
                    COALESCE(NULLIF(TRIM(l.keterangan),''), NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
                    l.id_barcode, l.jenis, l.kelompok_jenis, l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm, l.panjang_m,
                    NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi, FALSE AS is_bucking
             FROM t_ba_detail d JOIN t_lhp_batang l ON l.id_kayu = d.id_kayu WHERE d.id_ba = {a}::int
             UNION ALL
             SELECT d.id_kayu, d.volume_m3,
                    COALESCE(NULLIF(TRIM(b.keterangan),''), NULLIF(TRIM(lp.keterangan),''), NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
                    b.id_barcode_potongan AS id_barcode, lp.jenis, lp.kelompok_jenis, b.diameter_pangkal_cm, b.diameter_ujung_cm,
                    b.diameter_rata_cm, b.panjang_m, NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi, TRUE AS is_bucking
             FROM t_ba_detail d JOIN t_bucking b ON b.id_potongan = d.id_kayu JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
             WHERE d.id_ba = {b}::int
             UNION ALL
             SELECT d.id_kayu, d.volume_m3,
                    COALESCE(NULLIF(TRIM(ps.keterangan),''), NULLIF(TRIM(d.keterangan),''), 'BAIK : 0') AS keterangan,
                    NULL AS id_barcode, ps.jenis, ps.jenis AS kelompok_jenis, NULL::numeric AS diameter_pangkal_cm,
                    NULL::numeric AS diameter_ujung_cm, NULL::numeric AS diameter_rata_cm, sm.panjang AS panjang_m,
                    sm.lebar, sm.tinggi, sm.konversi, FALSE AS is_bucking
             FROM t_ba_detail d JOIN t_penjualan_stapel ps ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
             LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
             WHERE d.id_ba = {c}::int AND d.id_kayu LIKE 'STAPEL-%'
             ORDER BY kelompok_jenis, id_kayu"
        ),
    )
    .await?;
    let mut q = Param::default();
    let i = q.ikat_str(&id);
    let mut sk = baris1(
        s,
        &q,
        &format!(
            "SELECT p.no_skshhk, p.no_dkb, p.pembeli, p.kode_pembeli, MAX(p.po_perjanjian) AS po_perjanjian
             FROM t_ba_detail d JOIN t_penjualan p ON p.id_kayu = d.id_kayu WHERE d.id_ba = {i}::int
             GROUP BY p.no_skshhk, p.no_dkb, p.pembeli, p.kode_pembeli LIMIT 1"
        ),
    )
    .await?;
    if sk.is_none() {
        let mut q = Param::default();
        let i = q.ikat_str(&id);
        sk = baris1(
            s,
            &q,
            &format!(
                "SELECT ps.no_skshhk, ps.no_dkb, ps.tujuan AS pembeli, NULL AS kode_pembeli, ps.no_po AS po_perjanjian
                 FROM t_ba_detail d JOIN t_penjualan_stapel ps ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
                 WHERE d.id_ba = {i}::int AND d.id_kayu LIKE 'STAPEL-%' LIMIT 1"
            ),
        )
        .await?;
    }
    let tpk = match txt(ba, "kode_tpk").filter(|x| !x.is_empty()) {
        Some(k) => {
            let mut q = Param::default();
            let x = q.ikat_str(&k);
            baris1(s, &q, &format!("SELECT nama_tpk, lokasi FROM m_tpk WHERE kode_tpk = {x}")).await?
        }
        None => None,
    };
    let pembeli_info = match sk.as_ref().and_then(|x| txt(x, "kode_pembeli")).filter(|x| !x.is_empty()) {
        Some(k) => {
            let mut q = Param::default();
            let x = q.ikat_str(&k);
            baris1(s, &q, &format!("SELECT nama_pembeli, alamat FROM m_pembeli WHERE kode_pembeli = {x}")).await?
        }
        None => None,
    };
    Ok((batang, sk, tpk, pembeli_info))
}

// ── detail ──────────────────────────────────────────────────

async fn detail(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    let Some(ba) = ambil_ba(&s, &id).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    let bid = ba.get("id").and_then(Value::as_i64).unwrap_or(0).to_string();
    let mut p = Param::default();
    let (a, b, c) = (p.ikat_str(&bid), p.ikat_str(&bid), p.ikat_str(&bid));
    let batang = baris(
        &s,
        &p,
        &format!(
            "SELECT d.id_kayu, d.volume_m3, d.keterangan, l.id_barcode, l.jenis, l.kelompok_jenis,
                    l.diameter_pangkal_cm, l.diameter_ujung_cm, l.diameter_rata_cm, l.panjang_m,
                    NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi, p.no_skshhk, p.pembeli
             FROM t_ba_detail d JOIN t_lhp_batang l ON l.id_kayu = d.id_kayu LEFT JOIN t_penjualan p ON p.id_kayu = d.id_kayu
             WHERE d.id_ba = {a}::int
             UNION ALL
             SELECT d.id_kayu, d.volume_m3, d.keterangan, b.id_barcode_potongan AS id_barcode, lp.jenis, lp.kelompok_jenis,
                    b.diameter_pangkal_cm, b.diameter_ujung_cm, b.diameter_rata_cm, b.panjang_m,
                    NULL::numeric AS lebar, NULL::numeric AS tinggi, NULL::numeric AS konversi, p.no_skshhk, p.pembeli
             FROM t_ba_detail d JOIN t_bucking b ON b.id_potongan = d.id_kayu JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
             LEFT JOIN t_penjualan p ON p.id_kayu = d.id_kayu WHERE d.id_ba = {b}::int
             UNION ALL
             SELECT d.id_kayu, d.volume_m3, d.keterangan, NULL AS id_barcode, ps.jenis, ps.jenis AS kelompok_jenis,
                    NULL::numeric AS diameter_pangkal_cm, NULL::numeric AS diameter_ujung_cm, NULL::numeric AS diameter_rata_cm,
                    sm.panjang AS panjang_m, sm.lebar, sm.tinggi, sm.konversi, ps.no_skshhk, ps.tujuan AS pembeli
             FROM t_ba_detail d JOIN t_penjualan_stapel ps ON CAST(ps.id AS TEXT) = REPLACE(d.id_kayu, 'STAPEL-', '')
             LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
             WHERE d.id_ba = {c}::int AND d.id_kayu LIKE 'STAPEL-%'
             ORDER BY kelompok_jenis, id_kayu"
        ),
    )
    .await?;
    let no_ba = txt(&ba, "no_ba").unwrap_or_default();
    let nomor_urut = no_ba.split("-BA-").next().unwrap_or("").to_string();
    let pembeli: BTreeSet<String> = batang.iter().filter_map(|b| txt(b, "pembeli").filter(|x| !x.is_empty())).collect();
    let skshhk: BTreeSet<String> = batang.iter().filter_map(|b| txt(b, "no_skshhk").filter(|x| !x.is_empty())).collect();
    let mut keluar = ba.clone();
    keluar.insert("batang".into(), json!(batang));
    keluar.insert("nomor_urut".into(), json!(nomor_urut));
    keluar.insert("no_reg_ganisph".into(), json!(txt(&ba, "keterangan").unwrap_or_default()));
    keluar.insert("pembeli".into(), json!(pembeli.into_iter().collect::<Vec<_>>().join(", ")));
    keluar.insert("no_skshhk".into(), json!(skshhk.into_iter().collect::<Vec<_>>().join(", ")));
    jawab(StatusCode::OK, Value::Object(keluar))
}

// ── info SKSHHK ─────────────────────────────────────────────

async fn info_skshhk(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let no = arg(&a, "no_skshhk").trim();
    if no.is_empty() {
        return galat(StatusCode::BAD_REQUEST, "No. SKSHHK wajib diisi");
    }
    let mut p = Param::default();
    let n = p.ikat_str(no);
    let mut r = baris1(
        &s,
        &p,
        &format!(
            "SELECT MAX(no_skshhk) AS no_skshhk, MAX(no_dkb) AS no_dkb, MAX(tanggal_skshhk) AS tanggal_skshhk,
                    MAX(pembeli) AS pembeli, MAX(kode_pembeli) AS kode_pembeli, MAX(tujuan_skshhk) AS tujuan_skshhk,
                    MAX(alat_angkut) AS alat_angkut, MAX(jenis_kendaraan) AS jenis_kendaraan, COUNT(*)::int AS batang,
                    ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)::float AS volume, COUNT(DISTINCT pembeli)::int AS n_pembeli
             FROM t_penjualan WHERE TRIM(no_skshhk) = {n}"
        ),
    )
    .await?
    .unwrap_or_default();
    if r.get("batang").and_then(Value::as_i64).unwrap_or(0) == 0 {
        let mut q = Param::default();
        let n = q.ikat_str(no);
        let st = baris1(
            &s,
            &q,
            &format!(
                "SELECT MAX(ps.no_skshhk) AS no_skshhk, MAX(ps.no_dkb) AS no_dkb, MAX(ps.tanggal) AS tanggal_skshhk,
                        COALESCE(MAX(c.nama_customer), MAX(ps.tujuan)) AS pembeli, MAX(ps.tujuan) AS tujuan_skshhk,
                        MAX(ps.alamat) AS alamat, MAX(ps.lokasi_bongkar) AS lokasi_bongkar, MAX(ps.id_customer) AS id_customer,
                        COUNT(*)::int AS batang, ROUND(COALESCE(SUM(ps.volume),0)::numeric, 2)::float AS volume
                 FROM t_penjualan_stapel ps LEFT JOIN m_customer c ON c.id = ps.id_customer WHERE TRIM(ps.no_skshhk) = {n}"
            ),
        )
        .await?
        .unwrap_or_default();
        if st.get("batang").and_then(Value::as_i64).unwrap_or(0) == 0 {
            return galat(StatusCode::NOT_FOUND, &format!("SKSHHK '{no}' tidak ditemukan di penjualan"));
        }
        r = st;
        r.insert("stapel".into(), json!(true));
    }
    let mut cust: Option<Baris> = None;
    if let Some(cid) = r.get("id_customer").and_then(Value::as_i64).filter(|x| *x != 0) {
        let mut q = Param::default();
        let i = q.ikat_str(&cid.to_string());
        cust = baris1(&s, &q, &format!("SELECT id, nama_customer, alamat, kota FROM m_customer WHERE id={i}::int")).await?;
    }
    if cust.is_none() {
        if let Some(pem) = txt(&r, "pembeli").filter(|x| !x.is_empty()) {
            let mut q = Param::default();
            let i = q.ikat_str(&pem);
            cust = baris1(
                &s,
                &q,
                &format!(
                    "SELECT id, nama_customer, alamat, kota FROM m_customer
                     WHERE UPPER(REGEXP_REPLACE(nama_customer,'[^A-Za-z0-9]','','g')) = UPPER(REGEXP_REPLACE({i},'[^A-Za-z0-9]','','g')) LIMIT 1"
                ),
            )
            .await?;
        }
    }
    r.insert("customer".into(), cust.map(Value::Object).unwrap_or(Value::Null));
    jawab(StatusCode::OK, Value::Object(r))
}

// ── buat ────────────────────────────────────────────────────

async fn buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    for (f, lbl) in [("no_skshhk", "No. SKSHHK"), ("tanggal_ba", "Tanggal"), ("pihak_pertama", "Pihak Pertama"), ("pihak_kedua", "Pihak Kedua"), ("nomor_urut", "Nomor Urut")] {
        if !benar(d.get(f)) {
            return galat(StatusCode::BAD_REQUEST, &format!("{lbl} wajib diisi"));
        }
    }
    let Some(Value::String(no_sk)) = d.get("no_skshhk") else { return Err(galat_500()) };
    let mut jenis = "BASTK_BAPB";
    let mut p = Param::default();
    let (a, b) = (p.ikat_str(no_sk), p.ikat_str(no_sk));
    let mut batang = baris(
        &s,
        &p,
        &format!(
            "SELECT p.id_kayu, p.volume_jual, p.pembeli, p.no_dkb, l.jenis, l.kelompok_jenis, l.diameter_rata_cm, l.panjang_m,
                    l.volume_m3, l.kode_blok, l.keterangan
             FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu WHERE p.no_skshhk = {a} AND p.is_bucking = FALSE
             UNION ALL
             SELECT p.id_kayu, p.volume_jual, p.pembeli, p.no_dkb, lp.jenis, lp.kelompok_jenis, b.diameter_rata_cm, b.panjang_m,
                    b.volume_m3, lp.kode_blok, COALESCE(b.keterangan, lp.keterangan) AS keterangan
             FROM t_penjualan p JOIN t_bucking b ON b.id_potongan = p.id_kayu JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
             WHERE p.no_skshhk = {b} AND p.is_bucking = TRUE
             ORDER BY kelompok_jenis, id_kayu"
        ),
    )
    .await?;
    if batang.is_empty() {
        let mut q = Param::default();
        let n = q.ikat_str(no_sk);
        let st = baris(
            &s,
            &q,
            &format!(
                "SELECT ps.id, ps.no_skshhk, ps.no_dkb, ps.tujuan AS pembeli, ps.jenis, ps.volume AS volume_jual, ps.keterangan,
                        sm.panjang, sm.lebar, sm.tinggi, sm.konversi
                 FROM t_penjualan_stapel ps LEFT JOIN t_stapel_meter sm ON sm.id = ps.id_stapel_meter
                 WHERE ps.no_skshhk = {n} ORDER BY ps.id"
            ),
        )
        .await?;
        if !st.is_empty() {
            jenis = "BASTK_STAPEL_BAPB";
            batang = st
                .iter()
                .map(|r| {
                    let mut m = Baris::new();
                    m.insert("id_kayu".into(), json!(format!("STAPEL-{}", r.get("id").and_then(Value::as_i64).unwrap_or(0))));
                    m.insert("volume_jual".into(), r.get("volume_jual").cloned().unwrap_or(Value::Null));
                    m.insert("pembeli".into(), json!(txt(r, "pembeli").unwrap_or_default()));
                    m.insert("no_dkb".into(), json!(txt(r, "no_dkb").unwrap_or_default()));
                    m.insert("keterangan".into(), json!(txt(r, "keterangan").filter(|x| !x.is_empty()).unwrap_or_else(|| "BAIK : 0".into())));
                    m
                })
                .collect();
        }
    }
    if batang.is_empty() {
        return galat(StatusCode::NOT_FOUND, &format!("SKSHHK '{no_sk}' tidak ditemukan"));
    }
    let total_vol = round_py(batang.iter().map(|b| angka(b, "volume_jual")).sum::<f64>(), 2);
    let Some(Value::String(tgl)) = d.get("tanggal_ba") else { return Err(galat_500()) };
    let tgl10: String = tgl.chars().take(10).collect();
    let tgl_obj = NaiveDate::parse_from_str(&tgl10, "%Y-%m-%d").map_err(|_| galat_500())?;
    let Some(Value::String(urut_raw)) = d.get("nomor_urut") else { return Err(galat_500()) };
    let nomor_urut = urut_raw.trim().to_string();
    let no_ba = match d.get("no_ba") {
        v if benar(v) => str_pakai(v),
        _ => format!("{nomor_urut}-BA-{}", tgl_obj.format("%d%m%Y")),
    };
    let nomor_ba = match d.get("nomor_ba") {
        v if benar(v) => str_pakai(v),
        _ => format!("{nomor_urut}/BASTK-KB/{}/{}", tgl_obj.format("%d%m"), tgl_obj.year()),
    };
    let perihal = format!("Serah Terima Kayu - {no_sk} - {}", txt(&batang[0], "pembeli").unwrap_or_else(|| "None".into()));
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    // nomor urut unik per tahun: dua pembuat bersamaan menunggu di sini, yang kedua melihat nomor sudah dipakai
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))").bind(format!("sipuhh_bap_{}", tgl_obj.year()))
        .persistent(false).execute(&mut *tx).await.map_err(db::galat_db)?;
    let mut q = Param::default();
    let like = q.ikat_str(&format!("{nomor_urut}-BA-____{}", tgl_obj.year()));
    if let Some(ada) = db::satu(&mut *tx, q.kueri(&format!("SELECT no_ba FROM t_berita_acara WHERE no_ba LIKE {like}"))).await? {
        return jawab(
            StatusCode::BAD_REQUEST,
            json!({ "error": format!("Nomor urut {nomor_urut} sudah dipakai di tahun {} (No. BA: {}). Gunakan nomor lain.", tgl_obj.year(), txt(&ada, "no_ba").unwrap_or_default()) }),
        );
    }
    let mut p = Param::default();
    let v = [
        p.ikat_str(&no_ba),
        p.ikat_str(&nomor_ba),
        p.ikat_str(tgl),
        p.ikat_str(jenis),
        p.ikat_str(&perihal),
        p.ikat(sql(d.get("pihak_pertama"))),
        p.ikat(sql(d.get("pihak_kedua"))),
        p.ikat_str(&batang.len().to_string()),
        p.ikat_str(&repr_float(total_vol)),
        p.ikat(match d.get("kode_tpk") {
            None => Some("TPK-ANT-KM0".to_string()),
            v => sql(v),
        }),
        p.ikat(match (d.get("petugas_ganisph"), d.get("pihak_pertama")) {
            (v, _) if benar(v) => sql(v),
            (_, v) => sql(v),
        }),
        p.ikat(match d.get("no_reg_ganisph") {
            None => Some(String::new()),
            v => sql(v),
        }),
        p.ikat_str(&uid.to_string()),
        p.ikat(if benar(d.get("alamat_pembeli")) { sql(d.get("alamat_pembeli")) } else { None }),
        p.ikat(if benar(d.get("lokasi_bongkar")) { sql(d.get("lokasi_bongkar")) } else { None }),
        p.ikat(if benar(d.get("tujuan_pembeli")) { sql(d.get("tujuan_pembeli")) } else { None }),
    ];
    let ba = db::semua_di(
        &mut *tx,
        p.kueri(&format!(
            "INSERT INTO t_berita_acara(no_ba, nomor_ba, tanggal_ba, jenis_ba, perihal, pihak_pertama, pihak_kedua, total_batang, total_volume,
                                        kode_tpk, petugas_p2lhp, keterangan, status, created_by, alamat_pembeli, lokasi_bongkar, tujuan_pembeli)
             VALUES ({},{},{}::date,{},{},{},{},{}::int,{}::numeric,{},{},{},'Draft',{}::int,{},{},{})
             RETURNING id, no_ba AS id_ba, nomor_ba, tanggal_ba, jenis_ba, status",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12], v[13], v[14], v[15]
        )),
    )
    .await?;
    let ba = ba.into_iter().next().ok_or_else(galat_500)?;
    let ba_id = ba.get("id").and_then(Value::as_i64).unwrap_or(0);
    for b in &batang {
        let ket = txt(b, "keterangan").map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).unwrap_or_else(|| "BAIK : 0".into());
        let mut p = Param::default();
        let (i, k, vv, kt) = (
            p.ikat_str(&ba_id.to_string()),
            p.ikat_str(&txt(b, "id_kayu").unwrap_or_default()),
            p.ikat_str(&repr_float(angka(b, "volume_jual"))),
            p.ikat_str(&ket),
        );
        db::jalankan(&mut *tx, p.kueri(&format!("INSERT INTO t_ba_detail(id_ba,id_kayu,volume_m3,keterangan) VALUES({i}::int,{k},{vv}::numeric,{kt})"))).await?;
    }
    tx.commit().await.map_err(db::galat_db)?;
    jawab(
        StatusCode::CREATED,
        json!({ "ok": true, "ba": ba, "total_batang": batang.len(), "total_volume": total_vol, "pembeli": batang[0].get("pembeli").cloned().unwrap_or(Value::Null) }),
    )
}

fn str_pakai(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(t)) => t.clone(),
        Some(x) => crate::py::str_py(x),
        None => String::new(),
    }
}

// ── sunting ─────────────────────────────────────────────────

async fn sunting(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let Some(ba) = ambil_ba(&s, &id).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    if txt(&ba, "status").as_deref() != Some("Draft") {
        return galat(StatusCode::BAD_REQUEST, "Hanya BAP berstatus Draft yang bisa disunting");
    }
    // aturan sama dengan hapus: hanya pembuatnya atau superadmin
    if u.role() != "superadmin" {
        let mut p = Param::default();
        let i = p.ikat_str(&id);
        let oleh = baris1(&s, &p, &format!("SELECT created_by FROM t_berita_acara WHERE no_ba={i}"))
            .await?
            .and_then(|r| r.get("created_by").and_then(Value::as_i64));
        if oleh != u.0.sub.parse().ok() {
            return jawab(StatusCode::FORBIDDEN, json!({ "error": "BAP ini dibuat pengguna lain. Hanya pembuatnya (atau superadmin) yang bisa menyunting." }));
        }
    }
    for (f, lbl) in [("pihak_pertama", "Pihak Pertama"), ("pihak_kedua", "Pihak Kedua")] {
        if d.contains_key(f) && strip_atau_kosong(d.get(f).filter(|_| true)).is_err() {
            return Err(galat_500());
        }
        if d.contains_key(f) && str_pakai(d.get(f)).trim().is_empty() && !matches!(d.get(f), Some(Value::String(_))) {
            // str(None or "") semantik: nilai kosong/null → wajib diisi
        }
        if d.contains_key(f) && str_pakai(if benar(d.get(f)) { d.get(f) } else { None }).trim().is_empty() {
            return galat(StatusCode::BAD_REQUEST, &format!("{lbl} wajib diisi"));
        }
    }
    // teks(f, lama): (str(d[f]).strip() or None) if f in d else lama
    let teks = |f: &str, lama: Option<String>| -> Option<String> {
        if d.contains_key(f) {
            let t = crate::py::str_py(d.get(f).unwrap_or(&Value::Null));
            let t = if matches!(d.get(f), Some(Value::Null)) { "None".to_string() } else { t };
            let t = t.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        } else {
            lama
        }
    };
    let tgl_asal = match d.get("tanggal_ba") {
        v if benar(v) => str_pakai(v),
        _ => txt(&ba, "tanggal_ba_iso").unwrap_or_default(),
    };
    // tanggal_ba dari DB berupa tanggal http; ambil ISO lewat kueri
    let mut p = Param::default();
    let i = p.ikat_str(&id);
    let iso = baris1(&s, &p, &format!("SELECT tanggal_ba::text AS t FROM t_berita_acara WHERE no_ba={i}")).await?.and_then(|r| txt(&r, "t")).unwrap_or_default();
    let tgl: String = if tgl_asal.is_empty() { iso.chars().take(10).collect() } else { tgl_asal.chars().take(10).collect() };
    let Ok(tgl_obj) = NaiveDate::parse_from_str(&tgl, "%Y-%m-%d") else {
        return galat(StatusCode::BAD_REQUEST, "Tanggal tidak valid");
    };
    let no_ba_lama = txt(&ba, "no_ba").unwrap_or_default();
    let urut_lama = no_ba_lama.split("-BA-").next().unwrap_or("").to_string();
    let urut = match d.get("nomor_urut") {
        v if benar(v) => str_pakai(v).trim().to_string(),
        _ => urut_lama,
    };
    let no_ba_baru = format!("{urut}-BA-{}", tgl_obj.format("%d%m%Y"));
    let mut nomor_ba_baru = txt(&ba, "nomor_ba").unwrap_or_default();
    let bid = ba.get("id").and_then(Value::as_i64).unwrap_or(0);
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    if no_ba_baru != no_ba_lama {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))").bind(format!("sipuhh_bap_{}", tgl_obj.year()))
            .persistent(false).execute(&mut *tx).await.map_err(db::galat_db)?;
        let mut q = Param::default();
        let (like, idp) = (q.ikat_str(&format!("{urut}-BA-____{}", tgl_obj.year())), q.ikat_str(&bid.to_string()));
        if let Some(b) = db::satu(&mut *tx, q.kueri(&format!("SELECT no_ba FROM t_berita_acara WHERE no_ba LIKE {like} AND id<>{idp}::int"))).await? {
            return galat(
                StatusCode::BAD_REQUEST,
                &format!("Nomor urut {urut} sudah dipakai di tahun {} (No. BA: {}).", tgl_obj.year(), txt(&b, "no_ba").unwrap_or_default()),
            );
        }
        nomor_ba_baru = format!("{urut}/BASTK-KB/{}/{}", tgl_obj.format("%d%m"), tgl_obj.year());
    }
    let lama = |k: &str| txt(&ba, k);
    let pihak1 = teks("pihak_pertama", lama("pihak_pertama"));
    let mut p = Param::default();
    let v = [
        p.ikat_str(&no_ba_baru),
        p.ikat_str(&nomor_ba_baru),
        p.ikat_str(&tgl),
        p.ikat(teks("kode_tpk", lama("kode_tpk"))),
        p.ikat(teks("perihal", lama("perihal"))),
        p.ikat(pihak1.clone()),
        p.ikat(pihak1),
        p.ikat(teks("pihak_kedua", lama("pihak_kedua"))),
        p.ikat(teks("no_reg_ganisph", lama("keterangan"))),
        p.ikat(teks("alamat_pembeli", lama("alamat_pembeli"))),
        p.ikat(teks("tujuan_pembeli", lama("tujuan_pembeli"))),
        p.ikat(teks("lokasi_bongkar", lama("lokasi_bongkar"))),
        p.ikat_str(&bid.to_string()),
    ];
    db::jalankan(
        &mut *tx,
        p.kueri(&format!(
            "UPDATE t_berita_acara SET no_ba={}, nomor_ba={}, tanggal_ba={}::date, kode_tpk={}, perihal={}, pihak_pertama={},
                    petugas_p2lhp={}, pihak_kedua={}, keterangan={}, alamat_pembeli={}, tujuan_pembeli={}, lokasi_bongkar={}
             WHERE id={}::int",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10], v[11], v[12]
        )),
    )
    .await?;
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "no_ba": no_ba_baru, "nomor_ba": nomor_ba_baru, "berubah_nomor": no_ba_baru != no_ba_lama }))
}

// ── hapus ───────────────────────────────────────────────────

async fn hapus(u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    u.butuh_role("operator")?;
    let mut p = Param::default();
    let i = p.ikat_str(&id);
    let Some(ba) = baris1(&s, &p, &format!("SELECT id, status, created_by FROM t_berita_acara WHERE no_ba={i}")).await? else {
        return galat(StatusCode::NOT_FOUND, "BAP tidak ditemukan");
    };
    if txt(&ba, "status").as_deref() != Some("Draft") {
        return galat(StatusCode::BAD_REQUEST, "Hanya BAP berstatus Draft yang bisa dihapus");
    }
    let uid: Option<i64> = u.0.sub.parse().ok();
    let role = u.0.role.as_deref().unwrap_or("");
    if role != "superadmin" && ba.get("created_by").and_then(Value::as_i64) != uid {
        return jawab(StatusCode::FORBIDDEN, json!({ "error": "BAP ini dibuat pengguna lain. Hanya pembuatnya (atau superadmin) yang bisa menghapus." }));
    }
    let bid = ba.get("id").and_then(Value::as_i64).unwrap_or(0).to_string();
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let x = p.ikat_str(&bid);
    db::jalankan(&mut *tx, p.kueri(&format!("DELETE FROM t_ba_detail WHERE id_ba={x}::int"))).await?;
    let mut p = Param::default();
    let x = p.ikat_str(&bid);
    db::jalankan(&mut *tx, p.kueri(&format!("DELETE FROM t_berita_acara WHERE id={x}::int"))).await?;
    tx.commit().await.map_err(db::galat_db)?;
    jawab(StatusCode::OK, json!({ "ok": true, "pesan": format!("BAP {id} berhasil dihapus") }))
}

// ═══ docx ═══════════════════════════════════════════════════

const BULAN_ID: [&str; 13] =
    ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const HARI_ID: [&str; 7] = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

pub(crate) fn terbilang(n: i64) -> String {
    const SAT: [&str; 12] = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
    if n <= 11 {
        return SAT[n.max(0) as usize].to_string();
    }
    if n < 20 {
        return format!("{} belas", SAT[(n - 10) as usize]);
    }
    if n < 100 {
        let s = format!("{} puluh", SAT[(n / 10) as usize]);
        return if n % 10 == 0 { s } else { format!("{s} {}", SAT[(n % 10) as usize]) };
    }
    if n < 200 {
        return if n % 100 == 0 { "seratus".into() } else { format!("seratus {}", terbilang(n % 100)) };
    }
    if n < 1000 {
        return if n % 100 == 0 { format!("{} ratus", SAT[(n / 100) as usize]) } else { format!("{} ratus {}", SAT[(n / 100) as usize], terbilang(n % 100)) };
    }
    if n < 2000 {
        return if n % 1000 == 0 { "seribu".into() } else { format!("seribu {}", terbilang(n % 1000)) };
    }
    if n % 1000 == 0 { format!("{} ribu", terbilang(n / 1000)) } else { format!("{} ribu {}", terbilang(n / 1000), terbilang(n % 1000)) }
}

/// `str.title()` Python.
fn judul(t: &str) -> String {
    let mut awal = true;
    t.chars()
        .map(|c| {
            if c.is_alphabetic() {
                let r = if awal { c.to_uppercase().collect::<String>() } else { c.to_lowercase().collect::<String>() };
                awal = false;
                r
            } else {
                awal = true;
                c.to_string()
            }
        })
        .collect()
}

fn tgl_kata(d: NaiveDate) -> String {
    let hari = match d.weekday() {
        Weekday::Mon => HARI_ID[0],
        Weekday::Tue => HARI_ID[1],
        Weekday::Wed => HARI_ID[2],
        Weekday::Thu => HARI_ID[3],
        Weekday::Fri => HARI_ID[4],
        Weekday::Sat => HARI_ID[5],
        Weekday::Sun => HARI_ID[6],
    };
    format!("{hari} Tanggal {} Bulan {} Tahun {}", judul(&terbilang(d.day() as i64)), BULAN_ID[d.month() as usize], judul(&terbilang(d.year() as i64)))
}

fn gelembung(x: f64, desimal: usize) -> String {
    let t = format!("{:.*}", desimal, x.abs());
    let (b, p) = match t.split_once('.') {
        Some((b, p)) => (b.to_string(), Some(p.to_string())),
        None => (t, None),
    };
    let mut h = String::new();
    for (i, c) in b.chars().enumerate() {
        if i > 0 && (b.len() - i) % 3 == 0 {
            h.push('.');
        }
        h.push(c);
    }
    if let Some(p) = p {
        h.push(',');
        h.push_str(&p);
    }
    if x < 0.0 { format!("-{h}") } else { h }
}

fn dash_int(n: usize) -> String {
    if n == 0 { "-".into() } else { n.to_string() }
}

fn dash_vol(v: f64, dec: usize) -> String {
    if v == 0.0 { "-".into() } else { gelembung(v, dec) }
}


fn atau<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if benar(a) { a } else { b }
}

fn cocok_kel(k: Option<&str>, target: &str) -> bool {
    let k = k.unwrap_or("").to_lowercase();
    match target {
        "meranti" => k.contains("meranti"),
        "rimba_campuran" => k.contains("rimba") || k == "rc",
        "kayu_indah" => k.contains("kayu indah") || k == "ki",
        _ => false,
    }
}

fn extract_no_urut(s: &str) -> String {
    let s = s.to_string();
    let semua_angka = |t: &str| !t.is_empty() && t.chars().all(|c| c.is_ascii_digit());
    if let Some((a, b)) = s.split_once("-BA-") {
        if semua_angka(a) && b.len() == 8 && semua_angka(b) {
            return a.to_string();
        }
    }
    if let Some(rest) = s.strip_prefix("BA-") {
        if let Some((a, b)) = rest.split_once('-') {
            if a.len() == 8 && semua_angka(a) && semua_angka(b) {
                return b.to_string();
            }
        }
    }
    if let Some((a, _)) = s.split_once('/') {
        if semua_angka(a) {
            return a.to_string();
        }
    }
    let bagian: Vec<String> = s.split(|c| c == '-' || c == '/').map(|x| x.trim().to_string()).filter(|x| semua_angka(x)).collect();
    if let Some(m) = bagian.iter().min_by_key(|x| x.len()) {
        return m.clone();
    }
    let mut angka: Vec<String> = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() {
            cur.push(c);
        } else if !cur.is_empty() {
            angka.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        angka.push(cur);
    }
    angka.last().cloned().unwrap_or(s)
}

pub(crate) async fn muat_isi(s: &AppState, kunci: &str, dasar: &[(&str, &str)]) -> BTreeMap<String, String> {
    let mut m: BTreeMap<String, String> = dasar.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect();
    let mut p = Param::default();
    let k = p.ikat_str(kunci);
    if let Ok(Some(r)) = baris1(s, &p, &format!("SELECT nilai FROM m_konfigurasi_laporan WHERE kunci={k}")).await {
        if let Some(Value::Object(o)) = txt(&r, "nilai").filter(|x| !x.is_empty()).and_then(|x| serde_json::from_str::<Value>(&x).ok()) {
            for (k, v) in o {
                m.insert(k, crate::py::str_py(&v));
            }
        }
    }
    m
}

const KONTEN_BASTK: [(&str, &str); 14] = [
    ("judul", "BERITA ACARA SERAH TERIMA KAYU (BASTK)"),
    ("intro", "Pada hari ini telah diadakan serah terima kayu bulat antara:"),
    ("pihak1_sebut", "Pihak Pertama (Pemberi)"),
    ("pihak2_sebut", "Pihak Kedua (Penerima)"),
    ("penutup", "Demikian Berita Acara ini dibuat dengan sebenarnya dan ditandatangani oleh kedua belah pihak."),
    ("col_no", "No."),
    ("col_barcode", "No. Barcode / ID Kayu"),
    ("col_jenis", "Jenis"),
    ("col_panjang", "P (m)"),
    ("col_dp", "Dp (cm)"),
    ("col_du", "Du (cm)"),
    ("col_dr", "Dr (cm)"),
    ("col_vol", "V (m³)"),
    ("col_ket", "Ket."),
];
const KONTEN_BAPB: [(&str, &str); 14] = [
    ("judul", "BERITA ACARA PENGUKURAN BERSAMA (BAPB)"),
    ("intro", "Pada hari ini telah diadakan Pengukuran Bersama kayu bulat antara:"),
    ("pihak1_sebut", "Pihak Pertama"),
    ("pihak2_sebut", "Pihak Kedua"),
    ("penutup", "Demikian Berita Acara ini dibuat dengan sebenarnya dan ditandatangani oleh kedua belah pihak."),
    ("col_no", "No."),
    ("col_barcode", "No. Barcode / ID Kayu"),
    ("col_jenis", "Jenis"),
    ("col_panjang", "P (m)"),
    ("col_dp", "Dp (cm)"),
    ("col_du", "Du (cm)"),
    ("col_dr", "Dr (cm)"),
    ("col_vol", "V (m³)"),
    ("col_ket", "Ket."),
];

/// Konteks templat BAP bertipe seperti dict Python (angka `_n`, `has_nbpb` bool),
/// lalu alias kustom (`custom_aliases`) diterapkan berurutan.
pub(crate) async fn konteks_bertipe(s: &AppState, data: &Map<String, Value>, bastk: bool) -> BTreeMap<String, Value> {
    let dasar = konteks_dasar(s, data, bastk).await;
    let mut ctx: BTreeMap<String, Value> = dasar.iter().map(|(k, v)| (k.clone(), nilai_bertipe(k, v))).collect();
    let mut p = Param::default();
    let k = p.ikat_str("custom_aliases");
    if let Ok(Some(r)) = baris1(s, &p, &format!("SELECT nilai FROM m_konfigurasi_laporan WHERE kunci={k}")).await {
        if let Some(t) = txt(&r, "nilai").filter(|x| !x.is_empty()) {
            if let Ok(crate::template::Urut::Objek(daftar)) = serde_json::from_str::<crate::template::Urut>(&t) {
                terapkan_alias(&mut ctx, &daftar);
            }
        }
    }
    ctx
}

/// Teks hasil `konteks_dasar` → tipe aslinya di Python.
pub(crate) fn nilai_bertipe(k: &str, v: &str) -> Value {
    if k == "has_nbpb" {
        return json!(v == "True");
    }
    if k.ends_with("_n") {
        if let Ok(i) = v.parse::<i64>() {
            return json!(i);
        }
        if let Ok(f) = v.parse::<f64>() {
            return json!(f);
        }
    }
    json!(v)
}

/// Nilai ekspresi Jinja sederhana.
#[derive(Debug, Clone, PartialEq)]
enum Ek {
    Int(i64),
    Float(f64),
    Teks(String),
    TakAda,
}

/// Pengurai ekspresi Jinja terbatas: nama variabel, angka, teks berkutip, `+ - * / // %`, kurung.
/// Apa pun di luar itu (mis. `{{` bersarang) = galat, seperti `compile_expression` yang gagal.
struct Pengurai<'a> {
    t: Vec<char>,
    i: usize,
    ctx: &'a BTreeMap<String, Value>,
}

impl Pengurai<'_> {
    fn spasi(&mut self) {
        while self.t.get(self.i).is_some_and(|c| c.is_whitespace()) {
            self.i += 1;
        }
    }
    fn lihat(&mut self, op: &str) -> bool {
        self.spasi();
        let o: Vec<char> = op.chars().collect();
        if self.t.len() >= self.i + o.len() && self.t[self.i..self.i + o.len()] == o[..] {
            // `/` tidak boleh mengambil awal `//`
            if op == "/" && self.t.get(self.i + 1) == Some(&'/') {
                return false;
            }
            self.i += o.len();
            return true;
        }
        false
    }
    fn jumlah(&mut self) -> Result<Ek, ()> {
        let mut a = self.kali()?;
        loop {
            if self.lihat("+") {
                a = operasi(a, '+', self.kali()?)?;
            } else if self.lihat("-") {
                a = operasi(a, '-', self.kali()?)?;
            } else {
                return Ok(a);
            }
        }
    }
    fn kali(&mut self) -> Result<Ek, ()> {
        let mut a = self.unari()?;
        loop {
            if self.lihat("*") {
                a = operasi(a, '*', self.unari()?)?;
            } else if self.lihat("//") {
                a = operasi(a, 'f', self.unari()?)?;
            } else if self.lihat("/") {
                a = operasi(a, '/', self.unari()?)?;
            } else if self.lihat("%") {
                a = operasi(a, '%', self.unari()?)?;
            } else {
                return Ok(a);
            }
        }
    }
    fn unari(&mut self) -> Result<Ek, ()> {
        if self.lihat("-") {
            return operasi(Ek::Int(0), '-', self.unari()?);
        }
        if self.lihat("+") {
            return operasi(Ek::Int(0), '+', self.unari()?);
        }
        self.atom()
    }
    fn atom(&mut self) -> Result<Ek, ()> {
        self.spasi();
        if self.lihat("(") {
            let v = self.jumlah()?;
            return if self.lihat(")") { Ok(v) } else { Err(()) };
        }
        let c = *self.t.get(self.i).ok_or(())?;
        if c.is_ascii_digit() {
            let mulai = self.i;
            while self.t.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.' || *c == '_') {
                self.i += 1;
            }
            let x: String = self.t[mulai..self.i].iter().filter(|c| **c != '_').collect();
            return if x.contains('.') { x.parse().map(Ek::Float).map_err(|_| ()) } else { x.parse().map(Ek::Int).map_err(|_| ()) };
        }
        if c == '\'' || c == '"' {
            let mulai = self.i + 1;
            let akhir = self.t[mulai..].iter().position(|x| *x == c).ok_or(())? + mulai;
            self.i = akhir + 1;
            return Ok(Ek::Teks(self.t[mulai..akhir].iter().collect()));
        }
        if c.is_alphabetic() || c == '_' {
            let mulai = self.i;
            while self.t.get(self.i).is_some_and(|c| c.is_alphanumeric() || *c == '_') {
                self.i += 1;
            }
            let nama: String = self.t[mulai..self.i].iter().collect();
            return Ok(match nama.as_str() {
                "true" | "True" => Ek::Int(1),
                "false" | "False" => Ek::Int(0),
                _ => match self.ctx.get(&nama) {
                    Some(Value::String(t)) => Ek::Teks(t.clone()),
                    Some(Value::Bool(b)) => Ek::Int(*b as i64),
                    Some(Value::Number(n)) if n.is_f64() => Ek::Float(n.as_f64().unwrap_or(0.0)),
                    Some(Value::Number(n)) => Ek::Int(n.as_i64().unwrap_or(0)),
                    _ => Ek::TakAda,
                },
            });
        }
        Err(())
    }
}

/// Operator biner dengan aturan Python (int/int `/` → float, `//` dan `%` mengikuti tanda pembagi).
fn operasi(a: Ek, op: char, b: Ek) -> Result<Ek, ()> {
    use Ek::*;
    let f = |x: &Ek| match x {
        Int(i) => Some(*i as f64),
        Float(v) => Some(*v),
        _ => None,
    };
    Ok(match (&a, &b) {
        (Teks(x), Teks(y)) if op == '+' => Teks(format!("{x}{y}")),
        (Int(x), Int(y)) => match op {
            '+' => Int(x.checked_add(*y).ok_or(())?),
            '-' => Int(x.checked_sub(*y).ok_or(())?),
            '*' => Int(x.checked_mul(*y).ok_or(())?),
            '/' if *y != 0 => Float(*x as f64 / *y as f64),
            'f' if *y != 0 => Int((*x as f64 / *y as f64).floor() as i64),
            '%' if *y != 0 => Int(x - y * (*x as f64 / *y as f64).floor() as i64),
            _ => return Err(()),
        },
        _ => {
            let (x, y) = (f(&a).ok_or(())?, f(&b).ok_or(())?);
            match op {
                '+' => Float(x + y),
                '-' => Float(x - y),
                '*' => Float(x * y),
                '/' if y != 0.0 => Float(x / y),
                'f' if y != 0.0 => Float((x / y).floor()),
                '%' if y != 0.0 => Float(x - y * (x / y).floor()),
                _ => return Err(()),
            }
        }
    })
}

/// Blok "Inject custom aliases" di `_compute_bap_context`.
fn terapkan_alias(ctx: &mut BTreeMap<String, Value>, daftar: &[(String, crate::template::Urut)]) {
    use crate::template::Urut;
    for (alias, sumber) in daftar {
        let sumber = match sumber {
            Urut::Teks(t) => t.trim().to_string(),
            Urut::Null => "None".into(),
            lain => lain.dumps(),
        };
        if sumber.is_empty() {
            continue;
        }
        if let Some(v) = ctx.get(&sumber).cloned() {
            ctx.insert(alias.clone(), v);
            continue;
        }
        let hasil = {
            let mut p = Pengurai { t: sumber.chars().collect(), i: 0, ctx };
            p.jumlah().and_then(|v| {
                p.spasi();
                if p.i == p.t.len() { Ok(v) } else { Err(()) }
            })
        };
        match hasil {
            Err(()) => {
                ctx.insert(alias.clone(), json!(format!("<error: {sumber}>")));
            }
            Ok(Ek::Int(n)) => {
                ctx.insert(alias.clone(), if n == 0 { json!("-") } else { json!(n) });
                ctx.insert(format!("{alias}_n"), json!(n));
            }
            Ok(Ek::Float(x)) => {
                ctx.insert(alias.clone(), if x == 0.0 { json!("-") } else { json!(gelembung(x, 2)) });
                ctx.insert(format!("{alias}_n"), json!(x));
            }
            Ok(Ek::Teks(t)) => {
                ctx.insert(alias.clone(), if t.is_empty() { json!("-") } else { json!(t) });
            }
            // compile_expression: undefined_to_none=True -> None -> '-'
            Ok(Ek::TakAda) => {
                ctx.insert(alias.clone(), json!("-"));
            }
        }
    }
}

#[cfg(test)]
mod uji_alias {
    use super::*;
    use crate::template::Urut;

    fn jalankan(src: &str) -> BTreeMap<String, Value> {
        let mut ctx: BTreeMap<String, Value> = BTreeMap::new();
        ctx.insert("a_n".into(), json!(3));
        ctx.insert("b_n".into(), json!(1.5));
        ctx.insert("c".into(), json!("-"));
        let d: Urut = serde_json::from_str(src).unwrap();
        let Urut::Objek(d) = d else { panic!() };
        terapkan_alias(&mut ctx, &d);
        ctx
    }

    #[test]
    fn alias_seperti_jinja() {
        let c = jalankan(r#"{"salin": "c", "jml": "a_n + 2", "pecah": "a_n * b_n", "nol": "a_n - 3", "rusak": "{{ a_n }}", "teks": "c + 1", "lanjut": "jml_n * 2", "bagi": "7 // -2", "kosong": "tak_ada"}"#);
        assert_eq!(c["kosong"], json!("-"));
        assert_eq!(c["salin"], json!("-"));
        assert_eq!(c["jml"], json!(5));
        assert_eq!(c["jml_n"], json!(5));
        assert_eq!(c["pecah"], json!("4,50"));
        assert_eq!(c["nol"], json!("-"));
        assert_eq!(c["rusak"], json!("<error: {{ a_n }}>"));
        assert_eq!(c["teks"], json!("<error: c + 1>"));
        assert_eq!(c["lanjut"], json!(10));
        assert_eq!(c["bagi"], json!(-4));
    }
}

/// Perhitungan inti `_compute_bap_context` (tanpa alias), nilai sebagai teks `str()`.
async fn konteks_dasar(s: &AppState, data: &Map<String, Value>, bastk: bool) -> BTreeMap<String, String> {
    let mut ctx = muat_isi(s, if bastk { "content_bap_bastk" } else { "content_bap_bapb" }, if bastk { &KONTEN_BASTK } else { &KONTEN_BAPB }).await;
    let semua: Vec<Baris> = data.get("batang").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_object().cloned()).collect()).unwrap_or_default();
    let diam = |b: &Baris| angka(b, "diameter_rata_cm");
    let bpb: Vec<&Baris> = semua.iter().filter(|b| diam(b) > 0.0).collect();
    let nbpb: Vec<&Baris> = semua.iter().filter(|b| diam(b) <= 0.0).collect();
    let total_vol: f64 = semua.iter().map(|b| angka(b, "volume_m3")).sum();
    let g = |k: &str| data.get(k);
    let tgl_raw = str_pakai(atau(g("tanggal_ba"), g("tanggal")));
    let nomor_ba = {
        let a = g("no_ba");
        if benar(a) { str_pakai(a) } else { str_pakai(g("nomor_ba")) }
    };

    let stat = |target: &str| -> (usize, f64) {
        let items: Vec<&&Baris> = bpb.iter().filter(|b| cocok_kel(b.get("kelompok_jenis").and_then(Value::as_str), target)).collect();
        (items.len(), items.iter().map(|b| angka(b, "volume_m3")).sum())
    };
    let (cnt_mr, vol_mr) = stat("meranti");
    let (cnt_rc, vol_rc) = stat("rimba_campuran");
    let (cnt_ki, vol_ki) = stat("kayu_indah");

    let rentang: [(&str, f64, f64); 6] = [("d10", 10.0, 20.0), ("d20", 20.0, 30.0), ("d30", 30.0, 40.0), ("d40", 40.0, 50.0), ("d50", 50.0, 60.0), ("d60", 60.0, 999.0)];
    let mut diam_stats: BTreeMap<String, (usize, f64)> = BTreeMap::new();
    for (k, lo, hi) in rentang {
        let items: Vec<&&Baris> = bpb.iter().filter(|b| diam(b) >= lo && diam(b) < hi).collect();
        diam_stats.insert(k.into(), (items.len(), items.iter().map(|b| angka(b, "volume_m3")).sum()));
    }
    let mut cross: BTreeMap<String, (usize, f64)> = BTreeMap::new();
    for (gk, target) in [("meranti", "meranti"), ("rc", "rimba_campuran"), ("ki", "kayu_indah")] {
        for (dk, lo, hi) in rentang {
            let items: Vec<&&Baris> = bpb.iter().filter(|b| cocok_kel(b.get("kelompok_jenis").and_then(Value::as_str), target) && diam(b) >= lo && diam(b) < hi).collect();
            cross.insert(format!("{gk}_{dk}"), (items.len(), items.iter().map(|b| angka(b, "volume_m3")).sum()));
        }
    }

    let (mut tahun_ba, mut bulan_ba, mut hari_ba, mut nama_hari, mut tgl_angka, mut tgl_k) = (String::new(), String::new(), String::new(), String::new(), String::new(), String::new());
    if let Ok(d) = NaiveDate::parse_from_str(&tgl_raw.chars().take(10).collect::<String>(), "%Y-%m-%d") {
        tahun_ba = d.year().to_string();
        bulan_ba = BULAN_ID[d.month() as usize].to_string();
        hari_ba = d.day().to_string();
        nama_hari = HARI_ID[d.weekday().num_days_from_monday() as usize].to_string();
        tgl_angka = d.format("%d/%m/%Y").to_string();
        tgl_k = tgl_kata(d);
    }
    let tgl_text = match NaiveDate::parse_from_str(&tgl_raw.chars().take(10).collect::<String>(), "%Y-%m-%d") {
        Ok(d) => format!("{} {} {}", d.day(), BULAN_ID[d.month() as usize], d.year()),
        Err(_) => if tgl_raw.is_empty() { "-".into() } else { tgl_raw.clone() },
    };
    let total_batang_kata = if bpb.is_empty() { "Nol".to_string() } else { judul(&terbilang(bpb.len() as i64)) };
    let total_volume_kata = {
        let bulat = total_vol.round_ties_even() as i64;
        let pecah = format!("{total_vol:.4}");
        let desimal = pecah.split('.').nth(1).unwrap_or("");
        format!("{} Koma {}", judul(&terbilang(bulat)), desimal.chars().map(|c| judul(&terbilang(c.to_digit(10).unwrap_or(0) as i64))).collect::<Vec<_>>().join(" "))
    };
    let po = {
        let v = g("po_perjanjian");
        let t = if benar(v) { str_pakai(v) } else { "-".into() };
        let t = t.trim().to_string();
        if t != "-" {
            let kecil = t.to_lowercase();
            if kecil.starts_with("no.") { t[3..].trim().to_string() } else { t }
        } else {
            t
        }
    };
    let ambil = |k: &str, bawaan: &str| -> String {
        match g(k) {
            None => bawaan.to_string(),
            Some(Value::Null) => "None".to_string(),
            Some(v) => str_pakai(Some(v)),
        }
    };
    let nomor_ba_full = if benar(g("nomor_ba")) { str_pakai(g("nomor_ba")) } else { nomor_ba.clone() };
    let mut put = |k: &str, v: String| {
        ctx.insert(k.to_string(), v);
    };
    put("nomor_ba", extract_no_urut(&nomor_ba));
    put("nomor_ba_full", nomor_ba_full);
    put("no_ba", if benar(g("no_ba")) { str_pakai(g("no_ba")) } else { nomor_ba.clone() });
    put("tanggal_text", tgl_text);
    put("tanggal_angka", tgl_angka);
    put("tanggal_kata", tgl_k);
    put("tahun_ba", tahun_ba);
    put("bulan_ba", bulan_ba);
    put("hari_ba", hari_ba);
    put("nama_hari", nama_hari);
    put("no_skshhk", ambil("no_skshhk", "-"));
    put("no_dkb", ambil("no_dkb", "-"));
    put("pembeli", ambil("pembeli", "-"));
    put("alamat_pembeli", ambil("alamat_pembeli", "-"));
    put("tujuan_pembeli", if benar(g("tujuan_pembeli")) { str_pakai(g("tujuan_pembeli")) } else { ambil("lokasi_bongkar", "-") });
    put("lokasi_bongkar", ambil("lokasi_bongkar", "-"));
    put("po_perjanjian", po);
    put("kode_tpk", ambil("kode_tpk", ""));
    put("nama_tpk", ambil("nama_tpk", "-"));
    put("pihak_pertama", ambil("pihak_pertama", "-"));
    put("pihak_kedua", ambil("pihak_kedua", "-"));
    put("no_reg_ganisph", ambil("no_reg_ganisph", "-"));
    put("gm_operasi", ambil("gm_operasi", "-"));
    put("gm_jabatan", ambil("gm_jabatan", "-"));
    put("total_batang", dash_int(bpb.len()));
    put("total_batang_n", bpb.len().to_string());
    put("total_batang_terbilang", total_batang_kata);
    put("total_volume", dash_vol(total_vol, 2));
    put("total_volume_4d", dash_vol(total_vol, 2));
    put("total_volume_n", repr_float(round_py(total_vol, 2)));
    put("total_volume_angka", format!("{total_vol:.2}"));
    put("total_volume_terbilang", total_volume_kata);
    for (nm, c, v) in [("meranti", cnt_mr, vol_mr), ("rc", cnt_rc, vol_rc), ("ki", cnt_ki, vol_ki)] {
        put(&format!("batang_{nm}"), dash_int(c));
        put(&format!("batang_{nm}_n"), c.to_string());
        put(&format!("batang_{nm}_terbilang"), if c > 0 { judul(&terbilang(c as i64)) } else { "Nol".into() });
        put(&format!("volume_{nm}"), dash_vol(v, 2));
        put(&format!("volume_{nm}_n"), repr_float(round_py(v, 2)));
    }
    let nb_vol = |target: &str| -> f64 {
        nbpb.iter().filter(|b| {
            let k = if benar(b.get("kelompok_jenis")) { b.get("kelompok_jenis") } else { b.get("jenis") };
            cocok_kel(k.and_then(Value::as_str), target)
        }).map(|b| angka(b, "volume_m3")).sum()
    };
    let (nb_mr, nb_rc, nb_ki) = (nb_vol("meranti"), nb_vol("rimba_campuran"), nb_vol("kayu_indah"));
    let nb_total = nb_mr + nb_rc + nb_ki;
    put("volume_total_d10", dash_vol(diam_stats["d10"].1 + nb_total, 2));
    put("volume_total_d20", dash_vol(diam_stats["d20"].1, 2));
    put("volume_total_d30", dash_vol(diam_stats["d30"].1, 2));
    put("volume_total_d40", dash_vol(diam_stats["d40"].1, 2));
    put("volume_total_d50plus", dash_vol(diam_stats["d50"].1 + diam_stats["d60"].1, 2));
    put("volume_total", dash_vol(total_vol, 2));
    put("volume_total_n", repr_float(round_py(total_vol, 2)));
    put("batang_nbpb", "-".into());
    put("batang_nbpb_n", "0".into());
    put("volume_nbpb", dash_vol(nb_total, 2));
    put("volume_nbpb_n", repr_float(round_py(nb_total, 2)));
    for (nm, v) in [("meranti", nb_mr), ("rc", nb_rc), ("ki", nb_ki)] {
        put(&format!("batang_nbpb_{nm}"), "-".into());
        put(&format!("volume_nbpb_{nm}"), dash_vol(v, 2));
        put(&format!("volume_nbpb_{nm}_n"), repr_float(round_py(v, 2)));
    }
    put("has_nbpb", if nb_total > 0.0 { "True".into() } else { "False".into() });
    let d50p = (diam_stats["d50"].0 + diam_stats["d60"].0, diam_stats["d50"].1 + diam_stats["d60"].1);
    diam_stats.insert("d50plus".into(), d50p);
    for gk in ["meranti", "rc", "ki"] {
        let c = cross[&format!("{gk}_d50")].0 + cross[&format!("{gk}_d60")].0;
        let v = cross[&format!("{gk}_d50")].1 + cross[&format!("{gk}_d60")].1;
        cross.insert(format!("{gk}_d50plus"), (c, v));
    }
    for (dk, (c, v)) in diam_stats.iter().chain(cross.iter()) {
        put(&format!("batang_{dk}"), dash_int(*c));
        put(&format!("batang_{dk}_n"), c.to_string());
        put(&format!("batang_{dk}_terbilang"), if *c > 0 { judul(&terbilang(*c as i64)) } else { "Nol".into() });
        put(&format!("volume_{dk}"), dash_vol(*v, 2));
        put(&format!("volume_{dk}_n"), repr_float(round_py(*v, 2)));
        put(&format!("volume_{dk}_4d"), dash_vol(*v, 2));
    }
    ctx
}

/// Daftar `batang` untuk loop templat (`_compute_bap_context`): hanya batang berdiameter (BPB).
pub(crate) fn batang_konteks(data: &Map<String, Value>) -> Value {
    use crate::docxtpl::{ambil_atau, angka_py, atau, benar_py, vol_py};
    let semua: Vec<&Map<String, Value>> = data.get("batang").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_object).collect()).unwrap_or_default();
    let bpb = semua.into_iter().filter(|b| crate::docxtpl::float_py(b.get("diameter_rata_cm")).unwrap_or(0.0) > 0.0);
    let hasil: Vec<Value> = bpb
        .enumerate()
        .map(|(i, b)| {
            let id = if benar_py(b.get("id_barcode")) { b["id_barcode"].clone() } else { ambil_atau(b, "id_kayu", "-") };
            let ket = if benar_py(b.get("keterangan")) { b["keterangan"].clone() } else { json!("BAIK : 0") };
            json!({
                "no": i + 1,
                "id_barcode": id,
                "jenis": ambil_atau(b, "jenis", "-"),
                "kelompok": ambil_atau(b, "kelompok_jenis", "-"),
                "panjang_m": angka_py(b.get("panjang_m")),
                "dp": angka_py(atau(b.get("diameter_pangkal_cm"), b.get("diameter_rata_cm"))),
                "du": angka_py(atau(b.get("diameter_ujung_cm"), b.get("diameter_rata_cm"))),
                "dr": angka_py(b.get("diameter_rata_cm")),
                "volume": vol_py(b.get("volume_m3"), 2),
                "volume_4d": vol_py(b.get("volume_m3"), 2),
                "keterangan": ket,
            })
        })
        .collect();
    Value::Array(hasil)
}

/// Konteks templat BAP lengkap untuk satu BA (dipakai pratinjau uji templat); None = BA tak ada.
pub(crate) async fn konteks_unduh(s: &AppState, id: &str, bastk: bool) -> Result<Option<Value>, ApiError> {
    let Some(ba) = ambil_ba(s, id).await? else { return Ok(None) };
    let data = bangun_data(s, &ba, bastk).await?;
    let mut ctx: Map<String, Value> = konteks_bertipe(s, &data, bastk).await.into_iter().collect();
    ctx.entry("batang").or_insert_with(|| batang_konteks(&data));
    Ok(Some(Value::Object(ctx)))
}

/// Nama semua variabel konteks BAP (BASTK ∪ BAPB, termasuk konten & alias kustom) + `batang`.
pub(crate) async fn kunci_konteks(s: &AppState) -> std::collections::BTreeSet<String> {
    let mut k: std::collections::BTreeSet<String> = konteks_bertipe(s, &Map::new(), true).await.into_keys().collect();
    k.extend(konteks_bertipe(s, &Map::new(), false).await.into_keys());
    k.insert("batang".into());
    k
}

/// Isi templat BAP dengan mesin docxtpl (`_render_bap_docx`): variabel bertipe + alias + `batang`.
async fn render_docx(s: &AppState, berkas: &str, data: &Map<String, Value>, bastk: bool) -> Result<Vec<u8>, ApiError> {
    let path = crate::tmpl::dir_templat().join("bap").join(berkas);
    let bytes = std::fs::read(&path).map_err(|_| galat_500())?;
    let mut ctx: Map<String, Value> = konteks_bertipe(s, data, bastk).await.into_iter().collect();
    ctx.entry("batang").or_insert_with(|| batang_konteks(data));
    let hasil = crate::docxtpl::render(&bytes, &Value::Object(ctx))
        .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal mengisi templat {berkas}: {e}")))?;
    // kode formulir di header templat (nilai bawaan) diganti No. Register dari Master → Dokumen ISO
    let (kunci, lama) = if bastk { ("bap_bastk", "ITCI.FRM.PUH.01.09.00") } else { ("bap_bapb", "ITCI.FRM.PUH.01.10.00") };
    let baru = crate::dokumen_iso::no_register(&s.pool, kunci).await;
    crate::dokumen_iso::ganti_teks_docx(&hasil, |n| n.starts_with("word/header") || n.starts_with("word/footer"), lama, &baru)
        .map_err(|e| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("Gagal menulis kode formulir: {e}")))
}

/// Nama berkas BAP: `No. 12 - ITCI.FRM.PUH.01.09.00 - Form Berita Acara Serah Terima Kayu.docx`
/// (kode dari Master → Dokumen ISO; dipakai unduhan & lampiran email).
pub(crate) async fn nama_berkas_bap(s: &AppState, nomor: &str, bastk: bool) -> String {
    let (kunci, judul) = if bastk { ("bap_bastk", "Form Berita Acara Serah Terima Kayu") } else { ("bap_bapb", "Form Berita Acara Pengukuran Bersama") };
    let no = crate::dokumen_iso::no_register(&s.pool, kunci).await;
    format!("No. {nomor} - {}{judul}.docx", crate::dokumen_iso::awalan_berkas(&no))
}

fn nilai_atau(m: &Option<Baris>, k: &str, bawaan: &str) -> Value {
    match m {
        Some(x) => x.get(k).cloned().unwrap_or(Value::Null),
        None => json!(bawaan),
    }
}

async fn bangun_data(s: &AppState, ba: &Baris, dengan_gm_po: bool) -> Result<Map<String, Value>, ApiError> {
    let (batang, sk, tpk, _) = data_bap(s, ba).await?;
    let nama_tpk = match &tpk {
        Some(t) => t.get("nama_tpk").cloned().unwrap_or(Value::Null),
        None => ba.get("kode_tpk").cloned().filter(|v| !v.is_null()).unwrap_or(json!("TPK Antara KM 0")),
    };
    let mut m = Map::new();
    let nilai_ba = |k: &str| ba.get(k).cloned().unwrap_or(Value::Null);
    m.insert("no_ba".into(), nilai_ba("no_ba"));
    m.insert("nomor_ba".into(), ba.get("nomor_ba").cloned().filter(|v| !v.is_null()).unwrap_or_else(|| nilai_ba("no_ba")));
    let mut p = Param::default();
    let i = p.ikat_str(&txt(ba, "no_ba").unwrap_or_default());
    let tgl = baris1(s, &p, &format!("SELECT tanggal_ba::text AS t FROM t_berita_acara WHERE no_ba={i}")).await?.and_then(|r| txt(&r, "t")).unwrap_or_default();
    m.insert("tanggal_ba".into(), json!(tgl));
    m.insert("no_skshhk".into(), nilai_atau(&sk, "no_skshhk", "-"));
    m.insert("no_dkb".into(), nilai_atau(&sk, "no_dkb", "-"));
    m.insert("pembeli".into(), nilai_atau(&sk, "pembeli", ""));
    if dengan_gm_po {
        m.insert("po_perjanjian".into(), nilai_atau(&sk, "po_perjanjian", "-"));
    }
    m.insert("kode_tpk".into(), ba.get("kode_tpk").cloned().filter(|v| !v.is_null()).unwrap_or(json!("")));
    m.insert("nama_tpk".into(), nama_tpk);
    m.insert("pihak_pertama".into(), nilai_ba("pihak_pertama"));
    m.insert("pihak_kedua".into(), nilai_ba("pihak_kedua"));
    m.insert("no_reg_ganisph".into(), ba.get("keterangan").cloned().filter(|v| !v.is_null()).unwrap_or(json!("")));
    if dengan_gm_po {
        let gm = baris1(s, &Param::default(), "SELECT nama, jabatan FROM m_petugas WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1").await?;
        m.insert("gm_operasi".into(), gm.as_ref().and_then(|x| x.get("nama").cloned()).unwrap_or(json!("Jurianto")));
        m.insert("gm_jabatan".into(), gm.as_ref().and_then(|x| x.get("jabatan").cloned()).unwrap_or(json!("GM Operasi")));
    }
    m.insert("batang".into(), json!(batang));
    Ok(m)
}

const MIME_DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

pub(crate) async fn unduh_bastk(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Result<Response, ApiError> {
    let Some(ba) = ambil_ba(&s, &id).await? else {
        return Ok(ApiError::new(StatusCode::NOT_FOUND, "BAP tidak ditemukan").into_response());
    };
    let data = bangun_data(&s, &ba, true).await?;
    let bytes = render_docx(&s, "BAP_BASTK.docx", &data, true).await?;
    let nomor = no_urut_dari_no_ba(&txt(&ba, "no_ba").unwrap_or_default());
    let nama = nama_berkas_bap(&s, &nomor, true).await;
    Ok(([(header::CONTENT_TYPE, MIME_DOCX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}

pub(crate) async fn unduh_bapb(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Result<Response, ApiError> {
    let Some(ba) = ambil_ba(&s, &id).await? else {
        return Ok(ApiError::new(StatusCode::NOT_FOUND, "BAP tidak ditemukan").into_response());
    };
    let data = bangun_data(&s, &ba, false).await?;
    let bytes = render_docx(&s, "BAP_BAPB.docx", &data, false).await?;
    let nomor = no_urut_dari_no_ba(&txt(&ba, "no_ba").unwrap_or_default());
    let nama = nama_berkas_bap(&s, &nomor, false).await;
    Ok(([(header::CONTENT_TYPE, MIME_DOCX.to_string()), (header::CONTENT_DISPOSITION, cd_lampiran(&nama))], bytes).into_response())
}


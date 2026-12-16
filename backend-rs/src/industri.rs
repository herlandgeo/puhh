//! `/api/industri/*` — padanan `routes/industri.py` (Portal Industri, IUI PT. ITCI Kartika Utama).
//!
//! Semua rute `@industri_required()` (akun `industri` dan `superadmin`) dan dibatasi ke
//! `INDUSTRI_NAMA`/pembeli industri; batas itu tak bisa ditembus lewat parameter permintaan.
//! Bagian baca ada di sini, bagian tulis di `industri_tulis.rs`, unduhan di `industri_xlsx.rs`.

use crate::auth::AppState;
use crate::db::{self, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, bulat2, galat_500, int_py, str_py};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use chrono::{Datelike, NaiveDate};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub const INDUSTRI_NAMA: &str = "IUI PT. ITCI Kartika Utama";
pub(crate) const KATA_KUNCI: [&str; 3] = ["itci kartika", "iui pt. itci", "iui itci"];
pub const JENIS_PRODUKSI: [&str; 3] = ["gergajian", "chipper", "serpih"];

/// TPK Industri KM 41 — kayu gergajian; juga lokasi bawaan kayu masuk yang belum pernah dipindah.
pub const TPK_INDUSTRI: &str = "TPK-IND-KM41";
/// TPKO KM 1 — serpih / chipper.
pub const TPK_TPKO: &str = "TPKO-KM1";
pub const TPK_PORTAL: [&str; 2] = [TPK_INDUSTRI, TPK_TPKO];

pub type Hasil = Result<Response, ApiError>;
pub type Q = Query<HashMap<String, String>>;
pub type Baris = Map<String, Value>;

/// `Content-Disposition: attachment` seperti `send_file(as_attachment=True)` werkzeug: nama berisi spasi
/// atau karakter di luar token dikutip; nama non-ASCII mendapat tambahan `filename*=UTF-8''...`.
pub fn cd_lampiran(nama: &str) -> String {
    let token = |c: char| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c);
    let ascii: String = nama.chars().filter(|c| c.is_ascii()).collect();
    let utama = if !ascii.is_empty() && ascii.chars().all(token) {
        format!("attachment; filename={ascii}")
    } else {
        format!("attachment; filename=\"{}\"", ascii.replace('\\', "\\\\").replace('"', "\\\""))
    };
    if nama.is_ascii() {
        utama
    } else {
        let enc: String = nama
            .bytes()
            .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
            .collect();
        format!("{utama}; filename*=UTF-8''{enc}")
    }
}

pub fn jawab(status: StatusCode, v: Value) -> Hasil {
    Ok((status, Json(v)).into_response())
}

pub fn galat(status: StatusCode, pesan: &str) -> Hasil {
    jawab(status, json!({ "error": pesan }))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/industri/summary", get(summary))
        .route("/api/industri/monitoring-tpk", get(monitoring_tpk))
        .route("/api/industri/penjualan", get(penjualan))
        .route("/api/industri/trend", get(trend))
        .route("/api/industri/tpk-list", get(tpk_list))
        .route("/api/industri/petugas-list", get(petugas_list))
        .route("/api/industri/petugas", get(petugas_list))
        .route("/api/industri/pembeli-list", get(pembeli_list))
        .route("/api/industri/kontrak-list", get(kontrak_list))
        .route("/api/industri/produksi", get(produksi_daftar))
        .route("/api/industri/produksi/ringkasan", get(produksi_ringkasan))
        .route("/api/industri/produksi/{pid}", get(produksi_detail))
        .route("/api/industri/rekap", get(rekap))
        .route("/api/industri/stok-produk", get(stok_produk))
}

// ── pembantu bersama ────────────────────────────────────────

/// `industri_where(col)`: klausa LIKE ke tiga kata kunci industri.
pub fn industri_where(kol: &str, p: &mut Param) -> String {
    let bagian: Vec<String> =
        KATA_KUNCI.iter().map(|k| format!("lower({kol}) LIKE {}", p.ikat_str(&format!("%{k}%")))).collect();
    format!("({})", bagian.join(" OR "))
}

/// `_tpk_arg()`: `?tpk=` yang dikenal portal; selain itu semua TPK.
pub fn tpk_arg(a: &HashMap<String, String>) -> Option<String> {
    let t = arg(a, "tpk").trim();
    TPK_PORTAL.contains(&t).then(|| t.to_string())
}

/// `_tpk_jenis`: TPK bawaan menurut jenis produksi.
pub fn tpk_jenis(jenis: &str) -> &'static str {
    if jenis.to_lowercase() == "gergajian" { TPK_INDUSTRI } else { TPK_TPKO }
}

/// `_tpk_pilih(raw, jenis)`: pilihan pengguna; tak dikenal → bawaan menurut `jenis` bila diberikan.
pub fn tpk_pilih(raw: Option<&Value>, jenis: Option<&str>) -> Option<String> {
    let t = if benar(raw) { str_py(raw.unwrap()).trim().to_string() } else { String::new() };
    if TPK_PORTAL.contains(&t.as_str()) {
        return Some(t);
    }
    jenis.map(|j| tpk_jenis(j).to_string())
}

/// `_lokasi_bahan(alias, sampai)`: TPK tujuan mutasi terakhir (s.d `sampai`), atau TPK Industri.
pub fn lokasi_bahan(alias: &str, sampai: Option<NaiveDate>) -> String {
    let batas = sampai.map(|d| format!(" AND m.tanggal <= DATE '{}'", d.format("%Y-%m-%d"))).unwrap_or_default();
    format!(
        "COALESCE((SELECT m.ke_tpk FROM t_mutasi_bahan_tpk m WHERE m.id_kayu = {alias}.id_kayu AND m.is_bucking = {alias}.is_bucking{batas} ORDER BY m.tanggal DESC, m.id DESC LIMIT 1), '{TPK_INDUSTRI}')"
    )
}

/// `_kelompok(raw)`: seragamkan penulisan kelompok jenis.
pub fn kelompok(raw: Option<&Value>) -> Option<String> {
    let t = if benar(raw) { str_py(raw.unwrap()).trim().to_string() } else { String::new() };
    if t.is_empty() {
        return None;
    }
    Some(match t.to_lowercase().as_str() {
        "rc" | "rimba campuran" | "rimba-campuran" => "RC".to_string(),
        "meranti" => "Meranti".to_string(),
        "ki" | "kayu indah" => "KI".to_string(),
        _ => t,
    })
}

/// `_num(v)`: `float(v)` bila bukan None/"" dan terbaca; selain itu None.
pub fn num(v: Option<&Value>) -> Option<f64> {
    match v {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(x) => crate::py::float_py(Some(x)),
    }
}

/// `_int(v)`: `int(float(str(v).strip()))`; kosong/galat → None.
pub fn int_lunak(v: Option<&Value>) -> Option<i64> {
    let s = match v {
        None | Some(Value::Null) => String::new(),
        Some(x) => str_py(x).trim().to_string(),
    };
    if s.is_empty() {
        return None;
    }
    let f: f64 = s.replace('_', "").parse().ok()?;
    f.is_finite().then(|| f.trunc() as i64)
}

/// `date.fromisoformat` (Python 3.11): YYYY-MM-DD atau YYYYMMDD.
pub fn tgl_iso(t: &str) -> Option<NaiveDate> {
    let bersih = if t.len() == 8 && t.chars().all(|c| c.is_ascii_digit()) {
        format!("{}-{}-{}", &t[..4], &t[4..6], &t[6..])
    } else {
        t.to_string()
    };
    if bersih.len() != 10 {
        return None;
    }
    NaiveDate::parse_from_str(&bersih, "%Y-%m-%d").ok()
}

pub fn tgl_teks(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

pub fn hari_ini() -> NaiveDate {
    crate::db::hari_ini_wita()
}

/// `_rentang_arg()`: (tgl_dari, tgl_ke) dari query; format tak dikenal diabaikan.
pub fn rentang_arg(a: &HashMap<String, String>) -> (Option<NaiveDate>, Option<NaiveDate>) {
    let baca = |nama: &str| -> Option<NaiveDate> {
        let t: String = arg(a, nama).trim().chars().take(10).collect();
        if t.is_empty() { None } else { tgl_iso(&t) }
    };
    (baca("tgl_dari"), baca("tgl_ke"))
}

/// `round(x, n)` Python (tepi seri → genap, dari nilai biner persis).
pub fn bulat(x: f64, n: usize) -> f64 {
    format!("{x:.n$}").parse().unwrap_or(x)
}

/// `f"{x:,.{d}f}"` Python: pemisah ribuan koma.
pub fn fmt_ribu(x: f64, d: usize) -> String {
    let s = format!("{:.*}", d, x.abs());
    let (bulat_, pecah) = match s.split_once('.') {
        Some((b, p)) => (b.to_string(), Some(p.to_string())),
        None => (s.clone(), None),
    };
    let mut hasil = String::new();
    for (i, c) in bulat_.chars().enumerate() {
        if i > 0 && (bulat_.len() - i) % 3 == 0 {
            hasil.push(',');
        }
        hasil.push(c);
    }
    if let Some(p) = pecah {
        hasil.push('.');
        hasil.push_str(&p);
    }
    if x < 0.0 && hasil.chars().any(|c| c != '0' && c != ',' && c != '.') { format!("-{hasil}") } else { hasil }
}

/// Nilai angka kolom, `or 0` Python.
pub fn f(m: &Baris, k: &str) -> f64 {
    m.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

pub fn t<'a>(m: &'a Baris, k: &str) -> Option<&'a str> {
    m.get(k).and_then(Value::as_str)
}

pub async fn baris(s: &AppState, p: &Param, sql: &str) -> Result<Vec<Baris>, ApiError> {
    db::semua(&s.pool, p.kueri(sql)).await
}

pub async fn baris1(s: &AppState, p: &Param, sql: &str) -> Result<Option<Baris>, ApiError> {
    Ok(baris(s, p, sql).await?.into_iter().next())
}

/// `_nama_tpk(kode)`.
pub async fn nama_tpk(s: &AppState, kode: Option<&str>) -> Result<String, ApiError> {
    let mut p = Param::default();
    let ph = p.ikat(kode.map(String::from));
    let r = baris1(s, &p, &format!("SELECT nama_tpk FROM m_tpk WHERE kode_tpk={ph}")).await?;
    Ok(r.and_then(|r| t(&r, "nama_tpk").filter(|x| !x.is_empty()).map(String::from))
        .or_else(|| kode.filter(|k| !k.is_empty()).map(String::from))
        .unwrap_or_else(|| "-".to_string()))
}

fn paging(page: i64, per_page: i64, total: i64) -> Value {
    json!({
        "page": page, "per_page": per_page, "total": total,
        "total_pages": if total > 0 { (total + per_page - 1) / per_page } else { 1 },
    })
}

fn halaman(a: &HashMap<String, String>) -> Result<(i64, i64), ApiError> {
    let page = arg_int(a, "page", 1)?.max(1);
    let per_page = arg_int(a, "per_page", 50)?.max(10).min(200);
    Ok((page, per_page))
}

// ── summary ─────────────────────────────────────────────────

async fn summary(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    jawab(StatusCode::OK, summary_isi(&s, tpk_arg(&a)).await?)
}

async fn summary_isi(s: &AppState, tpk: Option<String>) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let w_tpk = match &tpk {
        Some(x) => format!(" AND {} = {}", lokasi_bahan("p", None), p.ikat_str(x)),
        None => String::new(),
    };
    let q_sum = format!(
            "SELECT COUNT(DISTINCT p.no_skshhk) AS total_skshhk, COUNT(*) AS total_batang,
                    ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS total_volume,
                    MAX(p.tanggal_skshhk) AS tanggal_terakhir
             FROM t_penjualan p WHERE {clause}{w_tpk}"
        );
    let q_per = format!(
            "SELECT COALESCE(l.kelompok_jenis,'?') AS kelompok,
                    ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4)::float AS volume, COUNT(*) AS batang
             FROM t_penjualan p LEFT JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu AND p.is_bucking=FALSE
             WHERE {clause}{w_tpk} GROUP BY 1 ORDER BY volume DESC"
        );

    let hari = hari_ini();
    let awal_bulan = hari.with_day(1).unwrap();
    let mut k = Param::default();
    let nama = k.ikat_str(INDUSTRI_NAMA);
    let first = k.ikat_str(&tgl_teks(awal_bulan));
    let tp = tpk.as_ref().map(|x| k.ikat_str(x));
    let wp = tp.as_ref().map(|h| format!(" AND pr.kode_tpk = {h}")).unwrap_or_default();
    let wj = tp.as_ref().map(|h| format!(" AND kode_tpk = {h}")).unwrap_or_default();
    let q_kpi = format!(
            "SELECT
              (SELECT ROUND(COALESCE(SUM(pb.volume_m3),0)::numeric,4)::float
                 FROM t_produksi_bahan pb JOIN t_produksi pr ON pr.id = pb.produksi_id
                WHERE pb.industri_nama={nama}{wp}) AS dipakai,
              (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE NOT pr.saldo_awal),0)::numeric,4)::float
                 FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
                WHERE h.industri_nama={nama}{wp}) AS prod_total,
              (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE NOT pr.saldo_awal AND pr.tanggal >= {first}::date),0)::numeric,4)::float
                 FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
                WHERE h.industri_nama={nama}{wp}) AS prod_bulan,
              (SELECT ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float
                 FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id=h.produksi_id
                WHERE h.industri_nama={nama}{wp}) AS prod_saldo,
              (SELECT ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)::float
                 FROM t_penjualan_olahan WHERE industri_nama={nama}{wj}) AS jual_total,
              (SELECT ROUND(COALESCE(SUM(volume_m3) FILTER (WHERE tanggal >= {first}::date),0)::numeric,4)::float
                 FROM t_penjualan_olahan WHERE industri_nama={nama}{wj}) AS jual_bulan,
              (SELECT ROUND(COALESCE(SUM(nilai),0)::numeric,2)::float
                 FROM t_penjualan_olahan WHERE industri_nama={nama}{wj}) AS jual_nilai"
        );
    // basis data jauh: ketiga kueri dalam satu perjalanan
    let mut h = db::banyak(&s.pool, &[(&q_sum, &p), (&q_per, &p), (&q_kpi, &k)]).await?.into_iter();
    let sum = h.next().unwrap_or_default().into_iter().next().unwrap_or_default();
    let per_jenis = h.next().unwrap_or_default();
    let kpi = h.next().unwrap_or_default().into_iter().next().unwrap_or_default();

    let dipakai = f(&kpi, "dipakai");
    let stok_bahan = bulat(f(&sum, "total_volume") - dipakai, 4);
    let (prod_total, prod_bulan, prod_saldo) = (f(&kpi, "prod_total"), f(&kpi, "prod_bulan"), f(&kpi, "prod_saldo"));
    let (jual_total, jual_bulan, jual_nilai) = (f(&kpi, "jual_total"), f(&kpi, "jual_bulan"), f(&kpi, "jual_nilai"));
    let rendemen = if dipakai > 0.0 { json!(bulat2(prod_total / dipakai * 100.0)) } else { Value::Null };
    Ok(json!({
            "nama": INDUSTRI_NAMA,
            "summary": sum,
            "per_jenis": per_jenis,
            "bulan": hari.month(),
            "stok_bahan_baku": stok_bahan,
            "stok_produk": bulat(prod_saldo - jual_total, 4),
            "tpk": tpk,
            "produksi": { "total": prod_total, "bulan_ini": prod_bulan, "dipakai": dipakai, "rendemen": rendemen },
            "penjualan": { "total_volume": jual_total, "bulan_ini": jual_bulan, "total_nilai": jual_nilai },
        }))
}

/// GET `/api/industri/monitoring-tpk?tpk=A,B` — Monitoring per TPK dalam SATU panggilan (dulu 4 panggilan
/// per TPK: summary, produksi/ringkasan, penjualan-olahan/ringkasan, dkds/stok).
async fn monitoring_tpk(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let daftar: Vec<String> =
        arg(&a, "tpk").split(',').map(str::trim).filter(|x| TPK_PORTAL.contains(x)).map(String::from).collect();
    let hasil = futures::future::try_join_all(daftar.into_iter().map(|k| {
        let s = s.clone();
        async move {
            let tpk = Some(k.clone());
            // shortcut: paralel memakai sampai 3 koneksi pool (batas 3) selama layar ini dimuat; tiap cabang berisi
            // beberapa langkah sehingga berurutan menambah detik. Jadikan berurutan bila pengguna serentak sering antre.
            let (sm, pr, jl) = tokio::try_join!(
                summary_isi(&s, tpk.clone()),
                produksi_ringkasan_isi(&s, tpk.clone()),
                crate::industri_dok::jual_ringkasan_isi(&s, tpk.clone()),
            )?;
            // kolom DKDS = stok produksi − jual − DKDS, angka yang sama dengan `stok` ringkasan produksi
            let dkds: Map<String, Value> = JENIS_PRODUKSI
                .iter()
                .map(|j| (j.to_string(), json!({ "total": pr[*j]["stok"].as_f64().unwrap_or(0.0) })))
                .collect();
            Ok::<_, ApiError>(json!({ "kode": k, "summary": sm, "produksi": pr, "jual": jl, "dkds": dkds }))
        }
    }))
    .await?;
    jawab(StatusCode::OK, json!(hasil))
}

// ── daftar penjualan (SKSHHK masuk) ─────────────────────────

async fn penjualan(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let (page, per_page) = halaman(&a)?;
    let tpk = tpk_arg(&a);
    let lok = lokasi_bahan("p", None);

    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let w_tpk = match &tpk {
        Some(x) => format!(" AND {lok} = {}", p.ikat_str(x)),
        None => String::new(),
    };
    let total = baris1(
        &s,
        &p,
        &format!(
            "SELECT COUNT(*) AS n FROM (SELECT 1 FROM t_penjualan p
             WHERE {clause} AND p.no_skshhk IS NOT NULL{w_tpk}
             GROUP BY p.no_skshhk, p.no_dkb, p.tanggal_skshhk) x"
        ),
    )
    .await?
    .and_then(|r| r.get("n").and_then(Value::as_i64))
    .unwrap_or(0);

    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let w_lok = tpk.as_ref().map(|x| format!(" AND b.lokasi = {}", p.ikat_str(x))).unwrap_or_default();
    let lim = p.ikat_str(&per_page.to_string());
    let off = p.ikat_str(&((page - 1) * per_page).to_string());
    let rows = baris(
        &s,
        &p,
        &format!(
            "WITH b AS (
                SELECT p.no_skshhk, p.no_dkb, p.tanggal_skshhk, p.volume_jual, {lok} AS lokasi
                FROM t_penjualan p WHERE {clause} AND p.no_skshhk IS NOT NULL)
             SELECT b.no_skshhk, b.no_dkb, b.tanggal_skshhk, COUNT(*) AS batang,
                    ROUND(SUM(b.volume_jual)::numeric,4)::float AS volume,
                    (SELECT JSON_OBJECT_AGG(q.lokasi, q.n)
                       FROM (SELECT b2.lokasi, COUNT(*) AS n FROM b b2
                             WHERE b2.no_skshhk = b.no_skshhk GROUP BY b2.lokasi) q) AS per_tpk
             FROM b WHERE TRUE{w_lok}
             GROUP BY b.no_skshhk, b.no_dkb, b.tanggal_skshhk
             ORDER BY b.tanggal_skshhk DESC, b.no_skshhk DESC
             LIMIT {lim}::bigint OFFSET {off}::bigint"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "data": rows, "pagination": paging(page, per_page, total) }))
}

// ── tren bulanan ────────────────────────────────────────────

/// Trend bulanan: kayu masuk (kayu bulat), bahan baku dipakai, hasil produksi, penjualan olahan.
/// Penyaring: `tpk`, `tahun` (12 bulan lengkap), `jenis` (jenis produksi; kayu masuk tidak per jenis).
async fn trend(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let tpk = tpk_arg(&a);
    let tahun: Option<i32> = arg(&a, "tahun").trim().parse().ok().filter(|y| (2000..=2100).contains(y));
    let jenis = Some(arg(&a, "jenis").trim()).filter(|j| JENIS_PRODUKSI.contains(j)).map(str::to_string);
    let w_tahun = |kol: &str| tahun.map(|y| format!(" AND EXTRACT(YEAR FROM {kol}) = {y}")).unwrap_or_default();

    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let w_lok = tpk.as_ref().map(|x| format!(" AND {} = {}", lokasi_bahan("p", None), p.ikat_str(x))).unwrap_or_default();
    let masuk = baris(
        &s,
        &p,
        &format!(
            "SELECT TO_CHAR(p.tanggal_skshhk,'YYYY-MM') AS bulan,
                    ROUND(SUM(p.volume_jual)::numeric,4)::float AS volume,
                    COUNT(DISTINCT p.no_skshhk)::int AS skshhk
             FROM t_penjualan p WHERE {clause} AND p.tanggal_skshhk IS NOT NULL{w_lok}{} GROUP BY 1",
            w_tahun("p.tanggal_skshhk")
        ),
    )
    .await?;

    // penyaring jenis & TPK untuk kueri yang berpangkal di t_produksi (alias pr)
    let w_pr = |p: &mut Param| {
        let mut w = tpk.as_ref().map(|x| format!(" AND pr.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
        if let Some(j) = &jenis {
            w += &format!(" AND pr.jenis_produksi = {}", p.ikat_str(j));
        }
        w + &w_tahun("pr.tanggal")
    };
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let w = w_pr(&mut p);
    let produksi = baris(
        &s,
        &p,
        &format!(
            "SELECT TO_CHAR(pr.tanggal,'YYYY-MM') AS bulan,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS volume,
                    COUNT(DISTINCT pr.id)::int AS jumlah
             FROM t_produksi pr JOIN t_produksi_hasil h ON h.produksi_id = pr.id
             WHERE pr.industri_nama = {nama} AND pr.tanggal IS NOT NULL AND NOT pr.saldo_awal{w} GROUP BY 1"
        ),
    )
    .await?;
    // bahan baku yang benar-benar dipakai produksi: pembagi rendemen (bukan kayu masuk)
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let w = w_pr(&mut p);
    let bahan = baris(
        &s,
        &p,
        &format!(
            "SELECT TO_CHAR(pr.tanggal,'YYYY-MM') AS bulan, ROUND(COALESCE(SUM(pb.volume_m3),0)::numeric,4)::float AS volume
             FROM t_produksi pr JOIN t_produksi_bahan pb ON pb.produksi_id = pr.id
             WHERE pr.industri_nama = {nama} AND pr.tanggal IS NOT NULL AND NOT pr.saldo_awal{w} GROUP BY 1"
        ),
    )
    .await?;

    // penjualan: volume dari rincian set ukuran (sama dengan stok & Rekap), header bila tanpa rincian
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let mut w_j = tpk.as_ref().map(|x| format!(" AND p.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    if let Some(j) = &jenis {
        w_j += &format!(" AND p.jenis_produksi = {}", p.ikat_str(j));
    }
    let jual = baris(
        &s,
        &p,
        &format!(
            "SELECT TO_CHAR(p.tanggal,'YYYY-MM') AS bulan,
                    ROUND(COALESCE(SUM(v.vol),0)::numeric,4)::float AS volume,
                    ROUND(COALESCE(SUM(p.nilai),0)::numeric,2)::float AS nilai, COUNT(*)::int AS jumlah
             FROM t_penjualan_olahan p
             CROSS JOIN LATERAL (SELECT COALESCE((SELECT SUM(i.volume_m3) FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id),
                                                 p.volume_m3) AS vol) v
             WHERE p.industri_nama = {nama} AND p.tanggal IS NOT NULL{w_j}{} GROUP BY 1",
            w_tahun("p.tanggal")
        ),
    )
    .await?;

    let bawaan = [
        ("masuk", json!(0.0)), ("bahan", json!(0.0)), ("produksi", json!(0.0)), ("jual", json!(0.0)), ("jual_nilai", json!(0.0)),
        ("skshhk", json!(0)), ("produksi_kali", json!(0)), ("jual_kali", json!(0)),
    ];
    let kosong = |b: &str| -> Baris {
        let mut m: Baris = bawaan.iter().map(|(k, v)| ((*k).to_string(), v.clone())).collect();
        m.insert("bulan".into(), json!(b));
        m
    };
    let mut gabung: BTreeMap<String, Baris> = BTreeMap::new();
    // tahun dipilih: 12 bulan lengkap supaya sumbu waktu tidak melompat
    if let Some(y) = tahun {
        for m in 1..=12 {
            let b = format!("{y}-{m:02}");
            gabung.insert(b.clone(), kosong(&b));
        }
    }
    let mut isi = |rows: &[Baris], kunci: &[(&str, &str)]| {
        for r in rows {
            let b = t(r, "bulan").unwrap_or("").to_string();
            let e = gabung.entry(b.clone()).or_insert_with(|| kosong(&b));
            for (dari, ke) in kunci {
                e.insert((*ke).to_string(), r.get(*dari).cloned().unwrap_or(Value::Null));
            }
        }
    };
    isi(&masuk, &[("volume", "masuk"), ("skshhk", "skshhk")]);
    isi(&bahan, &[("volume", "bahan")]);
    isi(&produksi, &[("volume", "produksi"), ("jumlah", "produksi_kali")]);
    isi(&jual, &[("volume", "jual"), ("nilai", "jual_nilai"), ("jumlah", "jual_kali")]);
    let rows: Vec<Value> = gabung
        .into_values()
        .map(|mut m| {
            let masuk = m.get("masuk").cloned().unwrap_or(Value::Null);
            m.insert("volume".into(), masuk);
            Value::Object(m)
        })
        .collect();
    jawab(StatusCode::OK, Value::Array(rows))
}

// ── daftar rujukan ──────────────────────────────────────────

async fn tpk_list(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut p = Param::default();
    let ph: Vec<String> = TPK_PORTAL.iter().map(|k| p.ikat_str(k)).collect();
    let rows = baris(
        &s,
        &p,
        &format!("SELECT kode_tpk, nama_tpk, lokasi FROM m_tpk WHERE kode_tpk IN ({}) ORDER BY nama_tpk", ph.join(",")),
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn petugas_list(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT id, nama, jabatan, jenis, no_reg FROM m_petugas
         WHERE COALESCE(status,'Aktif')='Aktif' ORDER BY jenis, nama",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn pembeli_list(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let rows = baris(
        &s,
        &Param::default(),
        "SELECT kode_pembeli, nama_pembeli FROM m_pembeli WHERE status='Aktif' ORDER BY nama_pembeli",
    )
    .await?;
    jawab(StatusCode::OK, json!(rows))
}

async fn kontrak_list(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let pembeli = arg(&a, "pembeli").trim();
    let mut rows: Vec<Baris> = Vec::new();
    if !pembeli.is_empty() {
        let mut p = Param::default();
        let ph = p.ikat_str(pembeli);
        rows = baris(
            &s,
            &p,
            &format!(
                "SELECT po.no_po_kontrak AS no_kontrak, po.status, po.tgl_mulai, po.tgl_berakhir,
                        c.nama_customer AS pemilik
                 FROM m_customer_po po JOIN m_customer c ON c.id = po.id_customer
                 WHERE UPPER(REGEXP_REPLACE(c.nama_customer,'[^A-Za-z0-9]','','g'))
                     = UPPER(REGEXP_REPLACE({ph},'[^A-Za-z0-9]','','g'))
                 ORDER BY po.tgl_mulai DESC NULLS LAST"
            ),
        )
        .await?;
    }
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let dipakai = baris(
        &s,
        &p,
        &format!(
            "SELECT DISTINCT i.no_po_ko AS no_kontrak FROM t_penjualan_olahan_item i
             WHERE i.industri_nama = {nama} AND COALESCE(TRIM(i.no_po_ko),'') <> '' ORDER BY 1"
        ),
    )
    .await?;
    let ada: BTreeSet<String> = rows.iter().filter_map(|r| t(r, "no_kontrak").map(String::from)).collect();
    for r in dipakai {
        let k = t(&r, "no_kontrak").unwrap_or("").to_string();
        if !ada.contains(&k) {
            rows.push(
                json!({ "no_kontrak": k, "status": null, "tgl_mulai": null, "tgl_berakhir": null,
                        "pemilik": "dipakai di data olahan" })
                .as_object()
                .cloned()
                .unwrap(),
            );
        }
    }
    jawab(StatusCode::OK, json!(rows))
}

// ── stok produk olahan ──────────────────────────────────────

/// Stok per jenis: (per_kelompok, total).
pub type StokJenis = BTreeMap<String, (BTreeMap<String, f64>, f64)>;

/// Pengeluaran hasil olahan s.d. kini per (jenis, kelompok `'-'` bila kosong): (penjualan, DKDS).
/// Satu definisi stok untuk seluruh portal = produksi − penjualan − DKDS, sama dengan LMHHOK
/// (`lap_lmkb_industri`) dan Tab Rekap. `jenis` = batasi satu jenis produksi.
pub type PerJenisKel = BTreeMap<(String, String), f64>;

pub async fn keluar_olahan(c: &mut sqlx::PgConnection, tpk: Option<&str>, jenis: Option<&str>) -> Result<(PerJenisKel, PerJenisKel), ApiError> {
    let (p, q_jual, q_dkds) = sql_keluar_olahan(tpk, jenis);
    let jual = baris_di(&mut *c, &p, &q_jual).await?;
    let dkds = baris_di(&mut *c, &p, &q_dkds).await?;
    Ok((peta_olahan(&jual), peta_olahan(&dkds)))
}

/// Kueri `keluar_olahan` (penjualan, DKDS) — dipisah supaya bisa ikut satu perjalanan `db::banyak`.
fn sql_keluar_olahan(tpk: Option<&str>, jenis: Option<&str>) -> (Param, String, String) {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let tp = p.ikat(tpk.map(String::from));
    let jn = p.ikat(jenis.map(String::from));
    let jual = format!(
            "SELECT jenis, kel, COALESCE(SUM(v),0)::float AS v FROM (
                SELECT p.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel, i.volume_m3 AS v
                FROM t_penjualan_olahan_item i JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
                WHERE p.industri_nama={nama} AND ({tp}::text IS NULL OR p.kode_tpk = {tp})
                  AND ({jn}::text IS NULL OR p.jenis_produksi = {jn})
                UNION ALL
                SELECT p.jenis_produksi, COALESCE(p.kelompok_jenis,'-'), p.volume_m3
                FROM t_penjualan_olahan p
                WHERE p.industri_nama={nama} AND ({tp}::text IS NULL OR p.kode_tpk = {tp})
                  AND ({jn}::text IS NULL OR p.jenis_produksi = {jn})
                  AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id)
             ) z GROUP BY 1,2"
        );
    let dkds = format!(
            "SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
                    COALESCE(SUM(i.volume_m3),0)::float AS v
             FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
             WHERE d.industri_nama={nama} AND ({tp}::text IS NULL OR d.kode_tpk = {tp})
               AND ({jn}::text IS NULL OR i.jenis_produksi = {jn})
             GROUP BY 1,2"
        );
    (p, jual, dkds)
}

fn peta_olahan(rows: &[Baris]) -> PerJenisKel {
    rows.iter().map(|r| ((t(r, "jenis").unwrap_or("").to_string(), t(r, "kel").unwrap_or("").to_string()), f(r, "v"))).collect()
}

/// Volume produksi s.d. kini per (jenis, kelompok).
pub async fn produksi_olahan(c: &mut sqlx::PgConnection, tpk: Option<&str>, jenis: Option<&str>) -> Result<PerJenisKel, ApiError> {
    let (p, q) = sql_produksi_olahan(tpk, jenis);
    Ok(peta_olahan(&baris_di(&mut *c, &p, &q).await?))
}

fn sql_produksi_olahan(tpk: Option<&str>, jenis: Option<&str>) -> (Param, String) {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let tp = p.ikat(tpk.map(String::from));
    let jn = p.ikat(jenis.map(String::from));
    let q = format!(
            "SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
                    COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
             FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
             WHERE h.industri_nama={nama} AND p.industri_nama={nama}
               AND ({tp}::text IS NULL OR p.kode_tpk = {tp})
               AND ({jn}::text IS NULL OR p.jenis_produksi = {jn})
             GROUP BY 1,2"
        );
    (p, q)
}

/// Stok bersih per jenis: per_kelompok (kelompok yang pernah diproduksi, tanpa `'-'`) dan total.
pub async fn stok_bersih(c: &mut sqlx::PgConnection, tpk: Option<&str>, jenis: Option<&str>) -> Result<StokJenis, ApiError> {
    let prod = produksi_olahan(&mut *c, tpk, jenis).await?;
    let (jual, dkds) = keluar_olahan(&mut *c, tpk, jenis).await?;
    Ok(susun_stok(&prod, &jual, &dkds))
}

fn susun_stok(prod: &PerJenisKel, jual: &PerJenisKel, dkds: &PerJenisKel) -> StokJenis {
    let mut out = StokJenis::new();
    let jenis_semua: BTreeSet<&String> = prod.keys().chain(jual.keys()).chain(dkds.keys()).map(|k| &k.0).collect();
    for j in jenis_semua {
        let jumlah = |m: &PerJenisKel| m.iter().filter(|(k, _)| &k.0 == j).map(|(_, v)| *v).sum::<f64>();
        let per: BTreeMap<String, f64> = prod
            .iter()
            .filter(|((jj, k), _)| jj == j && k != "-")
            .map(|(key, v)| {
                (key.1.clone(), bulat(v - jual.get(key).copied().unwrap_or(0.0) - dkds.get(key).copied().unwrap_or(0.0), 4))
            })
            .collect();
        out.insert(j.clone(), (per, bulat(jumlah(prod) - jumlah(jual) - jumlah(dkds), 4)));
    }
    out
}

/// `_stok_produk_semua(tpk)`: stok produk SELURUH jenis sekaligus (jenis tanpa data = nol).
/// Kueri baca di koneksi tertentu (mis. koneksi transaksi penulis yang memegang kunci stok).
pub(crate) async fn baris_di(c: &mut sqlx::PgConnection, p: &Param, q: &str) -> Result<Vec<Baris>, ApiError> {
    db::semua_di(c, p.kueri(q)).await
}

/// Kunci bersama SEMUA penulis stok kayu olahan (penjualan olahan, DKDS buat/ubah). Diambil di awal
/// transaksi, SEBELUM cek stok: tanpa ini dua simpan serentak sama-sama lolos cek lalu stok minus.
pub(crate) async fn kunci_stok_olahan(c: &mut sqlx::PgConnection) -> Result<(), ApiError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('sipuhh_stok_olahan'))")
        .persistent(false)
        .execute(c)
        .await
        .map_err(db::galat_db)?;
    Ok(())
}

/// Koneksi baca biasa dari pool (layar ringkasan yang tak menulis).
pub(crate) async fn koneksi(s: &AppState) -> Result<sqlx::pool::PoolConnection<sqlx::Postgres>, ApiError> {
    s.pool.acquire().await.map_err(db::galat_db)
}

pub async fn stok_produk_semua(c: &mut sqlx::PgConnection, tpk: Option<&str>) -> Result<StokJenis, ApiError> {
    let mut st = stok_bersih(c, tpk, None).await?;
    Ok(JENIS_PRODUKSI.iter().map(|j| (j.to_string(), st.remove(*j).unwrap_or_default())).collect())
}

pub fn stok_ke_json(st: &StokJenis) -> Value {
    let mut m = Map::new();
    for (j, (per, total)) in st {
        m.insert(j.clone(), json!({ "per_kelompok": per, "total": total }));
    }
    Value::Object(m)
}

async fn stok_produk(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let st = stok_produk_semua(&mut *koneksi(&s).await?, tpk_arg(&a).as_deref()).await?;
    jawab(StatusCode::OK, stok_ke_json(&st))
}

// ── produksi ────────────────────────────────────────────────

async fn produksi_ringkasan(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    jawab(StatusCode::OK, produksi_ringkasan_isi(&s, tpk_arg(&a)).await?)
}

async fn produksi_ringkasan_isi(s: &AppState, tpk: Option<String>) -> Result<Value, ApiError> {
    let mut p = Param::default();
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let wp = tpk.as_ref().map(|x| format!(" AND pr.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let q_rows = format!(
            "SELECT pr.jenis_produksi, COUNT(DISTINCT pr.id) AS batch,
                    ROUND(COALESCE(SUM(b.bahan),0)::numeric,4)::float AS bahan_baku,
                    ROUND(COALESCE(SUM(h.olahan),0)::numeric,4)::float AS volume_olahan,
                    ROUND(COALESCE(SUM(h.berat),0)::numeric,4)::float AS berat_ton,
                    CASE WHEN COALESCE(SUM(b.bahan),0) > 0
                         THEN ROUND(SUM(h.olahan)/SUM(b.bahan)*100,2) ELSE NULL END::float AS rendemen
             FROM t_produksi pr
             LEFT JOIN (SELECT produksi_id, SUM(volume_m3) AS bahan FROM t_produksi_bahan GROUP BY produksi_id) b ON b.produksi_id = pr.id
             LEFT JOIN (SELECT produksi_id, SUM(volume_olahan_m3) AS olahan, SUM(berat_ton) AS berat
                        FROM t_produksi_hasil GROUP BY produksi_id) h ON h.produksi_id = pr.id
             WHERE pr.industri_nama = {nama} AND NOT pr.saldo_awal{wp}
             GROUP BY pr.jenis_produksi"
        );
    let q_saldo = format!(
            "SELECT pr.jenis_produksi AS jenis,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS v
             FROM t_produksi pr JOIN t_produksi_hasil h ON h.produksi_id = pr.id
             WHERE pr.industri_nama = {nama} AND pr.saldo_awal{wp} GROUP BY 1"
        );
    // basis data jauh: ringkasan + saldo awal + stok (produksi, jual, DKDS) dalam satu perjalanan
    let (pp, q_prod) = sql_produksi_olahan(tpk.as_deref(), None);
    let (pk, q_jual, q_dkds) = sql_keluar_olahan(tpk.as_deref(), None);
    let mut h = db::banyak(&s.pool, &[(&q_rows, &p), (&q_saldo, &p), (&q_prod, &pp), (&q_jual, &pk), (&q_dkds, &pk)])
        .await?
        .into_iter();
    let mut ambil = || h.next().unwrap_or_default();
    let (rows, saldo) = (ambil(), ambil());
    let (prod, jual, dkds) = (peta_olahan(&ambil()), peta_olahan(&ambil()), peta_olahan(&ambil()));
    let stok = susun_stok(&prod, &jual, &dkds);
    let mut out = Map::new();
    for j in JENIS_PRODUKSI {
        let mut r: Baris = rows
            .iter()
            .find(|r| t(r, "jenis_produksi") == Some(j))
            .cloned()
            .unwrap_or_else(|| {
                json!({ "jenis_produksi": j, "batch": 0, "bahan_baku": 0, "volume_olahan": 0, "berat_ton": 0, "rendemen": null })
                    .as_object()
                    .cloned()
                    .unwrap()
            });
        let sa = saldo.iter().find(|x| t(x, "jenis") == Some(j)).map(|x| f(x, "v")).unwrap_or(0.0);
        r.insert("saldo_awal".into(), json!(sa));
        r.insert("stok".into(), json!(stok.get(j).map(|x| x.1).unwrap_or(0.0)));
        out.insert(j.to_string(), Value::Object(r));
    }
    Ok(Value::Object(out))
}

async fn produksi_daftar(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let jenis = arg(&a, "jenis");
    let (page, per_page) = halaman(&a)?;
    let tpk = tpk_arg(&a);
    let (tgl_dari, tgl_ke) = rentang_arg(&a);
    let bangun = |p: &mut Param| -> String {
        let mut w = format!("pr.industri_nama = {}", p.ikat_str(INDUSTRI_NAMA));
        if JENIS_PRODUKSI.contains(&jenis) {
            w += &format!(" AND pr.jenis_produksi = {}", p.ikat_str(jenis));
        }
        if let Some(x) = &tpk {
            w += &format!(" AND pr.kode_tpk = {}", p.ikat_str(x));
        }
        if let Some(d) = tgl_dari {
            w += &format!(" AND pr.tanggal >= {}::date", p.ikat_str(&tgl_teks(d)));
        }
        if let Some(d) = tgl_ke {
            w += &format!(" AND pr.tanggal <= {}::date", p.ikat_str(&tgl_teks(d)));
        }
        w
    };
    let mut p = Param::default();
    let w = bangun(&mut p);
    let total = baris1(&s, &p, &format!("SELECT COUNT(*) AS n FROM t_produksi pr WHERE {w}"))
        .await?
        .and_then(|r| r.get("n").and_then(Value::as_i64))
        .unwrap_or(0);
    let mut p = Param::default();
    let w = bangun(&mut p);
    let (lim, off) = (p.ikat_str(&per_page.to_string()), p.ikat_str(&((page - 1) * per_page).to_string()));
    let rows = baris(
        &s,
        &p,
        &format!(
            "SELECT pr.id, pr.jenis_produksi, pr.tanggal, pr.keterangan, pr.created_by, pr.created_at,
                    pr.saldo_awal, pr.kode_tpk,
                    COALESCE(b.bahan,0)::float AS bahan_baku_m3, COALESCE(b.batang,0) AS batang,
                    COALESCE(h.olahan,0)::float AS volume_olahan_m3, COALESCE(h.berat,0)::float AS berat_ton,
                    COALESCE(h.hasil_count,0) AS hasil_count,
                    CASE WHEN COALESCE(b.bahan,0) > 0 THEN ROUND(COALESCE(h.olahan,0)/b.bahan*100,2)
                         ELSE NULL END::float AS rendemen
             FROM t_produksi pr
             LEFT JOIN (SELECT produksi_id, SUM(volume_m3) AS bahan, COUNT(*) AS batang
                        FROM t_produksi_bahan GROUP BY produksi_id) b ON b.produksi_id = pr.id
             LEFT JOIN (SELECT produksi_id, SUM(volume_olahan_m3) AS olahan, SUM(berat_ton) AS berat, COUNT(*) AS hasil_count
                        FROM t_produksi_hasil GROUP BY produksi_id) h ON h.produksi_id = pr.id
             WHERE {w} ORDER BY pr.tanggal DESC, pr.id DESC LIMIT {lim}::bigint OFFSET {off}::bigint"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "data": rows, "pagination": paging(page, per_page, total) }))
}

async fn produksi_detail(u: AuthUser, State(s): State<AppState>, Path(pid): Path<i32>) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let mut p = Param::default();
    let id = p.ikat_str(&pid.to_string());
    let nama = p.ikat_str(INDUSTRI_NAMA);
    let Some(head) = baris1(
        &s,
        &p,
        &format!(
            "SELECT id, jenis_produksi, tanggal, keterangan, created_by, created_at
             FROM t_produksi WHERE id={id}::int AND industri_nama={nama}"
        ),
    )
    .await?
    else {
        return galat(StatusCode::NOT_FOUND, "Data tidak ditemukan");
    };
    let mut p = Param::default();
    let id = p.ikat_str(&pid.to_string());
    let bahan = baris(
        &s,
        &p,
        &format!(
            "SELECT id, id_kayu, is_bucking, kelompok_jenis, jenis, volume_m3::float AS volume_m3, no_skshhk
             FROM t_produksi_bahan WHERE produksi_id={id}::int ORDER BY id"
        ),
    )
    .await?;
    let hasil = baris(
        &s,
        &p,
        &format!(
            "SELECT id, kelompok_jenis, jenis_kayu, tebal_cm::float AS tebal_cm, lebar_cm::float AS lebar_cm,
                    panjang_m::float AS panjang_m, jumlah_keping, volume_olahan_m3::float AS volume_olahan_m3,
                    berat_ton::float AS berat_ton, no_po_ko, keterangan
             FROM t_produksi_hasil WHERE produksi_id={id}::int ORDER BY id"
        ),
    )
    .await?;
    jawab(StatusCode::OK, json!({ "header": head, "bahan": bahan, "hasil": hasil }))
}

// ── rekap ───────────────────────────────────────────────────

/// `_period`: (awal, akhir, awal_lalu, akhir_lalu); bulan/tahun di luar rentang → ValueError (500).
fn periode(tahun: i64, bulan: i64) -> Result<(NaiveDate, NaiveDate, NaiveDate, NaiveDate), ApiError> {
    let akhir_bulan = |y: i32, m: u32| -> Option<NaiveDate> {
        let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
        NaiveDate::from_ymd_opt(ny, nm, 1)?.pred_opt()
    };
    if !(1..=9999).contains(&tahun) || !(1..=12).contains(&bulan) {
        return Err(galat_500());
    }
    let (y, m) = (tahun as i32, bulan as u32);
    let first = NaiveDate::from_ymd_opt(y, m, 1).ok_or_else(galat_500)?;
    let last = akhir_bulan(y, m).ok_or_else(galat_500)?;
    let (py, pm) = if m == 1 { (y - 1, 12) } else { (y, m - 1) };
    let pfirst = NaiveDate::from_ymd_opt(py, pm, 1).ok_or_else(galat_500)?;
    let plast = akhir_bulan(py, pm).ok_or_else(galat_500)?;
    Ok((first, last, pfirst, plast))
}

async fn rekap(u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    u.butuh_industri(&s.pool).await?;
    let hari = hari_ini();
    // int() gagal pada salah satunya → keduanya kembali ke hari ini
    let baca = |k: &str, bawaan: i64| -> Option<i64> {
        match arg(&a, k) {
            "" => Some(bawaan),
            x => int_py(Some(&Value::String(x.to_string()))),
        }
    };
    let (tahun, bulan) = match (baca("tahun", hari.year() as i64), baca("bulan", hari.month() as i64)) {
        (Some(t), Some(b)) => (t, b),
        _ => (hari.year() as i64, hari.month() as i64),
    };
    let (mut first, mut last, _, _) = periode(tahun, bulan)?;

    let (r_dari, r_ke) = rentang_arg(&a);
    let pakai_rentang = r_dari.is_some() || r_ke.is_some();
    if pakai_rentang {
        first = r_dari.unwrap_or_else(|| NaiveDate::from_ymd_opt(tahun as i32, 1, 1).unwrap());
        last = r_ke.unwrap_or_else(hari_ini);
        if last < first {
            std::mem::swap(&mut first, &mut last);
        }
    }

    let tpk = tpk_arg(&a);
    // "s.d bulan lalu" + "bulan ini" = "s.d bulan ini", dihitung sejak 1 Januari tahun awal periode
    // (aturan yang sama dengan Rekap Bulanan aplikasi utama)
    let awal = NaiveDate::from_ymd_opt(first.year(), 1, 1).ok_or_else(galat_500)?;
    let (d_first, d_last, d_awal) = (tgl_teks(first), tgl_teks(last), tgl_teks(awal));
    let d_sebelum = first.pred_opt().filter(|x| *x >= awal).map(tgl_teks);

    // stok bahan baku per kelompok
    let mut p = Param::default();
    let clause = industri_where("p.pembeli", &mut p);
    let ph_last = p.ikat_str(&d_last);
    let w_lok = tpk.as_ref().map(|x| format!(" AND {} = {}", lokasi_bahan("p", Some(last)), p.ikat_str(x))).unwrap_or_default();
    let masuk = baris(
        &s,
        &p,
        &format!(
            "SELECT COALESCE(k.kelompok,'?') AS kelompok, ROUND(SUM(k.vol)::numeric,4)::float AS vol
             FROM (SELECT COALESCE(lb.kelompok_jenis, lbi.kelompok_jenis) AS kelompok, COALESCE(p.volume_jual,0) AS vol
                   FROM t_penjualan p
                   LEFT JOIN t_lhp_batang lb  ON lb.id_kayu = p.id_kayu AND p.is_bucking = FALSE
                   LEFT JOIN t_bucking    bk  ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
                   LEFT JOIN t_lhp_batang lbi ON lbi.id_kayu = bk.id_batang_induk
                   WHERE {clause} AND p.tanggal_skshhk <= {ph_last}::date{w_lok}) k GROUP BY 1"
        ),
    )
    .await?;

    // tiap kueri memakai Param sendiri: Postgres menolak parameter yang tak dirujuk
    let wp_ = |p: &mut Param| tpk.as_ref().map(|x| format!(" AND pr.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let wj_ = |p: &mut Param| tpk.as_ref().map(|x| format!(" AND p.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();

    let mut p = Param::default();
    let (nama, l) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last));
    let wp = wp_(&mut p);
    let dipakai = baris(
        &s,
        &p,
        &format!(
            "SELECT COALESCE(pb.kelompok_jenis,'?') AS kelompok, ROUND(SUM(pb.volume_m3)::numeric,4)::float AS vol
             FROM t_produksi_bahan pb JOIN t_produksi pr ON pr.id = pb.produksi_id
             WHERE pb.industri_nama={nama} AND pr.tanggal <= {l}::date{wp} GROUP BY 1"
        ),
    )
    .await?;
    let m_by: BTreeMap<String, f64> = masuk.iter().map(|r| (t(r, "kelompok").unwrap_or("").to_string(), f(r, "vol"))).collect();
    let d_by: BTreeMap<String, f64> = dipakai.iter().map(|r| (t(r, "kelompok").unwrap_or("").to_string(), f(r, "vol"))).collect();
    let kunci: BTreeSet<&String> = m_by.keys().chain(d_by.keys()).collect();
    let stok_bahan: Vec<Value> = kunci
        .into_iter()
        .map(|kel| {
            let (mk, dk) = (m_by.get(kel).copied().unwrap_or(0.0), d_by.get(kel).copied().unwrap_or(0.0));
            json!({ "kelompok": kel, "masuk": bulat(mk, 4), "dipakai": bulat(dk, 4), "stok": bulat(mk - dk, 4) })
        })
        .collect();

    let mut p = Param::default();
    let (nama, l) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last));
    let wp = wp_(&mut p);
    let prod = baris(
        &s,
        &p,
        &format!(
            "SELECT pr.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kelompok,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS vol,
                    ROUND(COALESCE(SUM(h.berat_ton),0)::numeric,4)::float AS berat
             FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
             WHERE h.industri_nama={nama} AND pr.tanggal <= {l}::date{wp} GROUP BY 1,2"
        ),
    )
    .await?;
    let mut p = Param::default();
    let (nama, l) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last));
    let wj = wj_(&mut p);
    let jual = baris(
        &s,
        &p,
        &format!(
            "SELECT jenis, kelompok,
                    ROUND(COALESCE(SUM(vol),0)::numeric,4)::float AS vol,
                    ROUND(COALESCE(SUM(berat),0)::numeric,4)::float AS berat
             FROM (
                SELECT p.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kelompok,
                       i.volume_m3 AS vol, i.berat_ton AS berat
                FROM t_penjualan_olahan_item i JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
                WHERE p.industri_nama={nama} AND p.tanggal <= {l}::date{wj}
                UNION ALL
                SELECT p.jenis_produksi, COALESCE(p.kelompok_jenis,'-'), p.volume_m3, p.berat_ton
                FROM t_penjualan_olahan p
                WHERE p.industri_nama={nama} AND p.tanggal <= {l}::date{wj}
                  AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id)
             ) z GROUP BY 1,2"
        ),
    )
    .await?;
    // DKDS = pengeluaran hasil olahan lewat dokumen tersendiri; ikut mengurangi stok,
    // sama dengan kolom "lain-lain" LMHHOK (lap_lmkb_industri::agg_hhok).
    let mut p = Param::default();
    let (nama, l) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last));
    let wd = tpk.as_ref().map(|x| format!(" AND d.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let dkds = baris(
        &s,
        &p,
        &format!(
            "SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kelompok,
                    ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS vol,
                    ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS berat
             FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
             WHERE d.industri_nama={nama} AND d.tanggal <= {l}::date{wd} GROUP BY 1,2"
        ),
    )
    .await?;
    let kunci_jk = |r: &Baris| (t(r, "jenis").unwrap_or("").to_string(), t(r, "kelompok").unwrap_or("").to_string());
    let pk: BTreeMap<_, _> = prod.iter().map(|r| (kunci_jk(r), r)).collect();
    let jk: BTreeMap<_, _> = jual.iter().map(|r| (kunci_jk(r), r)).collect();
    let dk: BTreeMap<_, _> = dkds.iter().map(|r| (kunci_jk(r), r)).collect();
    let semua: BTreeSet<_> = pk.keys().chain(jk.keys()).chain(dk.keys()).cloned().collect();
    let stok_produk: Vec<Value> = semua
        .into_iter()
        .map(|key| {
            let vb = |m: &BTreeMap<_, &Baris>| m.get(&key).map(|r| (f(r, "vol"), f(r, "berat"))).unwrap_or((0.0, 0.0));
            let ((pv, pb), (jv, jb), (dv, db)) = (vb(&pk), vb(&jk), vb(&dk));
            json!({
                "jenis": key.0, "kelompok": key.1, "produksi": bulat(pv, 4), "terjual": bulat(jv, 4),
                "dkds": bulat(dv, 4), "stok": bulat(pv - jv - dv, 4), "berat_produksi": bulat(pb, 4),
                "berat_terjual": bulat(jb, 4), "berat_dkds": bulat(db, 4), "berat_stok": bulat(pb - jb - db, 4),
            })
        })
        .collect();

    let mut p = Param::default();
    let (nama, l, fi, aw) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last), p.ikat_str(&d_first), p.ikat_str(&d_awal));
    let wp = wp_(&mut p);
    let prod_per = baris(
        &s,
        &p,
        &format!(
            "SELECT pr.jenis_produksi AS jenis,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal >= {fi}::date),0)::numeric,4)::float AS bulan_ini,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3) FILTER (WHERE pr.tanggal < {fi}::date),0)::numeric,4)::float AS sd_bulan_lalu,
                    ROUND(COALESCE(SUM(h.volume_olahan_m3),0)::numeric,4)::float AS sd_bulan_ini
             FROM t_produksi_hasil h JOIN t_produksi pr ON pr.id = h.produksi_id
             WHERE h.industri_nama={nama} AND NOT pr.saldo_awal
               AND pr.tanggal BETWEEN {aw}::date AND {l}::date{wp} GROUP BY 1"
        ),
    )
    .await?;
    let mut p = Param::default();
    let (nama, l, fi, aw) = (p.ikat_str(INDUSTRI_NAMA), p.ikat_str(&d_last), p.ikat_str(&d_first), p.ikat_str(&d_awal));
    let wk = tpk.as_ref().map(|x| format!(" AND p.kode_tpk = {}", p.ikat_str(x))).unwrap_or_default();
    let jual_per = baris(
        &s,
        &p,
        &format!(
            "SELECT p.jenis_produksi AS jenis,
                    ROUND(COALESCE(SUM(v.vol) FILTER (WHERE p.tanggal >= {fi}::date),0)::numeric,4)::float AS bulan_ini,
                    ROUND(COALESCE(SUM(v.vol) FILTER (WHERE p.tanggal < {fi}::date),0)::numeric,4)::float AS sd_bulan_lalu,
                    ROUND(COALESCE(SUM(v.vol),0)::numeric,4)::float AS sd_bulan_ini,
                    ROUND(COALESCE(SUM(p.nilai),0)::numeric,2)::float AS nilai_sd
             FROM t_penjualan_olahan p
             CROSS JOIN LATERAL (SELECT COALESCE((SELECT SUM(i.volume_m3) FROM t_penjualan_olahan_item i WHERE i.penjualan_id = p.id),
                                                 p.volume_m3) AS vol) v
             WHERE p.industri_nama={nama} AND p.tanggal BETWEEN {aw}::date AND {l}::date{wk} GROUP BY 1"
        ),
    )
    .await?;
    let periodik = |rows: &[Baris], dengan_nilai: bool| -> Vec<Value> {
        JENIS_PRODUKSI
            .iter()
            .map(|j| match rows.iter().find(|r| t(r, "jenis") == Some(j)) {
                Some(r) => Value::Object(r.clone()),
                None => {
                    let mut m = json!({ "jenis": j, "bulan_ini": 0, "sd_bulan_lalu": 0, "sd_bulan_ini": 0 });
                    if dengan_nilai {
                        m["nilai_sd"] = json!(0);
                    }
                    m
                }
            })
            .collect()
    };
    jawab(
        StatusCode::OK,
        json!({
            "tahun": tahun, "bulan": bulan, "tpk": tpk,
            "periode": {
                "mode": if pakai_rentang { "rentang" } else { "bulan" },
                "dari": d_first, "sampai": d_last, "awal_tahun": d_awal, "sd_lalu_sampai": d_sebelum,
            },
            "stok_bahan_baku": stok_bahan,
            "stok_produk": stok_produk,
            "produksi_periode": periodik(&prod_per, false),
            "penjualan_periode": periodik(&jual_per, true),
        }),
    )
}

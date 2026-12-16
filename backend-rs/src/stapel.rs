//! `/api/stapel-meter/*` JSON — padanan `routes/stapel_meter.py`: pengukuran, LHP, penjualan,
//! stok per petak, rekap & ringkasan.
//!
//! Tiga tabel terpisah (jangan tertukar): `t_stapel_meter` = pengukuran lapangan,
//! `t_stapel_meter_lhp` = yang sudah masuk LHP, `t_penjualan_stapel` = penjualan.
//! Jejak audit hanya dari trigger DB (`_audit` di Flask tidak pernah dipanggil).

use crate::auth::AppState;
use crate::db::{self, Baris, Param};
use crate::guard::{ApiError, AuthUser};
use crate::py::{ada, arg, arg_int, benar, bulat2, float_py, int_py, repr_float, sql, strip_atau_kosong, Badan};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, put},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/stapel-meter", get(daftar).post(buat))
        .route("/api/stapel-meter/rekap", get(rekap))
        .route("/api/stapel-meter/stok-petak", get(stok_petak))
        .route("/api/stapel-meter/{id}", put(ubah).delete(hapus))
        .route("/api/stapel-meter/lhp", get(daftar_lhp).post(buat_lhp))
        .route("/api/stapel-meter/lhp/summary", get(ringkas_lhp))
        .route("/api/stapel-meter/lhp/{id}", put(ubah_lhp).delete(hapus_lhp))
        .route("/api/stapel-meter/penjualan", get(daftar_jual).post(buat_jual))
        .route("/api/stapel-meter/penjualan/summary", get(ringkas_jual))
        .route("/api/stapel-meter/penjualan/{id}", put(ubah_jual).delete(hapus_jual))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;
type D = Map<String, Value>;

const KELOMPOK_VALID: [&str; 2] = ["Meranti", "RC"];
const TIDAK_ADA: &str = "Data tidak ditemukan";

fn salah(msg: &str) -> Hasil {
    Err(ApiError::new(StatusCode::BAD_REQUEST, msg))
}
fn ok() -> Hasil {
    Ok(Json(json!({ "ok": true })).into_response())
}
fn tidak_ada() -> Hasil {
    Err(ApiError::new(StatusCode::NOT_FOUND, TIDAK_ADA))
}
/// `float(x)` Python → teks angka untuk SQL (`repr`), seperti literal float psycopg2.
fn f(x: f64) -> Option<String> {
    Some(repr_float(x))
}
fn teks(v: &Baris, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}
/// Nilai kolom NUMERIC (teks Decimal) → float, seperti `float(row[k])`.
fn angka(v: &Baris, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_str).and_then(|t| t.parse().ok())
}
/// `d[k] if d.get(k) is not None else row[k]` lalu `float(...)`; None bila Python melempar galat.
fn float_atau_baris(d: &D, row: &Baris, k: &str) -> Option<f64> {
    match ada(d, k) {
        Some(v) => float_py(Some(v)),
        None => angka(row, k),
    }
}
/// `d.get(k) if d.get(k) is not None else row.get(k, "")` sebagai teks SQL.
fn teks_atau_baris(d: &D, row: &Baris, k: &str) -> Option<String> {
    match ada(d, k) {
        Some(v) => sql(Some(v)),
        None => teks(row, k),
    }
}
/// `x or None` lalu `int()` dengan try/except → None.
fn id_atau_none(v: Option<&Value>) -> Option<String> {
    if !benar(v) {
        return None;
    }
    int_py(v).map(|n| n.to_string())
}

/// Bagian umum daftar berhalaman: (page, per_page, offset).
fn halaman(a: &HashMap<String, String>) -> Result<(i64, i64, i64), ApiError> {
    let page = arg_int(a, "page", 1)?.max(1);
    let per_page = arg_int(a, "per_page", 50)?.clamp(10, 200);
    Ok((page, per_page, (page - 1) * per_page))
}

/// Jawaban berhalaman `{"data": rows, "pagination": {...}}`.
async fn daftar_halaman(
    s: &AppState,
    tabel: &str,
    kolom: &str,
    p: Param,
    where_: Vec<String>,
    (page, per_page, offset): (i64, i64, i64),
) -> Hasil {
    let wstr = if where_.is_empty() { "1=1".to_string() } else { format!("1=1 AND {}", where_.join(" AND ")) };
    let sql_n = format!("SELECT COUNT(*) AS n FROM {tabel} WHERE {wstr}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(offset.to_string()));
    let sql_rows = format!(
        "SELECT {kolom} FROM {tabel} WHERE {wstr} ORDER BY tanggal DESC, id DESC
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );
    let (total, rows) = tokio::try_join!(db::semua(&s.pool, p.kueri(&sql_n)), db::daftar(&s.pool, p2.kueri(&sql_rows)))?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    Ok(Json(json!({
        "data": rows,
        "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "total_pages": std::cmp::max(1, (total + per_page - 1) / per_page),
        },
    }))
    .into_response())
}

/// Filter `q` (ILIKE pada beberapa kolom) dan `bulan` (YYYY-MM).
fn saring(a: &HashMap<String, String>, kolom_cari: &[&str], p: &mut Param, w: &mut Vec<String>) {
    let q = arg(a, "q").trim();
    if !q.is_empty() {
        let n = p.ikat(Some(format!("%{q}%")));
        w.push(format!("({})", kolom_cari.iter().map(|c| format!("{c} ILIKE {n}")).collect::<Vec<_>>().join(" OR ")));
    }
    let bulan = arg(a, "bulan").trim();
    if !bulan.is_empty() {
        w.push(format!("TO_CHAR(tanggal,'YYYY-MM')={}", p.ikat_str(bulan)));
    }
}

// ═══ PENGUKURAN STAPEL METER ═══════════════════════════════

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let h = halaman(&a)?;
    let (mut p, mut w) = (Param::default(), Vec::new());
    saring(&a, &["jenis", "keterangan", "id_stapel"], &mut p, &mut w);
    let kel = arg(&a, "kelompok").trim();
    if !kel.is_empty() {
        w.push(format!("kelompok_jenis={}", p.ikat_str(kel)));
    }
    // urutan WHERE di Flask: q, kelompok, bulan — urutan tak memengaruhi hasil
    daftar_halaman(
        &s,
        "t_stapel_meter",
        "id, id_stapel, id_barcode, tanggal, kelompok_jenis, jenis,
         panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
         keterangan, created_at",
        p,
        w,
        h,
    )
    .await
}

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    // ringkasan ikut penyaring panel kiri: bulan untuk keempat aliran, kelompok untuk pengukuran
    // shortcut: `q` tidak diterapkan — tiap tab mencari di kolom tabelnya sendiri
    let mut p = Param::default();
    let bulan = arg(&a, "bulan").trim();
    let wb = if bulan.is_empty() { "TRUE".to_string() } else { format!("TO_CHAR(tanggal,'YYYY-MM')={}", p.ikat_str(bulan)) };
    let kel = arg(&a, "kelompok").trim();
    let wk = if kel.is_empty() { wb.clone() } else { format!("{wb} AND kelompok_jenis={}", p.ikat_str(kel)) };
    let sql_tot = format!(
        "SELECT (SELECT COALESCE(SUM(volume_sm),0) FROM t_stapel_meter WHERE {wk})::float8        AS sm,
                (SELECT COALESCE(SUM(volume_konversi),0) FROM t_stapel_meter WHERE {wk})::float8  AS sk,
                (SELECT COALESCE(SUM(total_volume),0) FROM t_stapel_meter_lhp WHERE {wb})::float8 AS lhp,
                (SELECT COALESCE(SUM(volume),0) FROM t_penjualan_stapel WHERE {wb})::float8       AS jual"
    );
    let sql_jenis = format!(
        "SELECT jenis, COUNT(*) AS cacah, SUM(volume_sm) AS volume_sm, SUM(volume_konversi) AS volume_konversi
         FROM t_stapel_meter WHERE {wk} GROUP BY jenis ORDER BY volume_sm DESC"
    );
    let mut h = db::banyak(&s.pool, &[(&sql_tot, &p), (&sql_jenis, &p)]).await?.into_iter();
    let tot = h.next().unwrap_or_default();
    let per_jenis = db::jadi_daftar(h.next().unwrap_or_default());
    let t = tot.first().cloned().unwrap_or_default();
    let g = |k: &str| t.get(k).cloned().unwrap_or(Value::Null);
    Ok(Json(json!({
        "summary": {
            "total_volume_sm": g("sm"), "total_volume_konversi": g("sk"),
            "total_lhp_volume": g("lhp"), "total_jual_volume": g("jual"),
        },
        "per_jenis": per_jenis,
    }))
    .into_response())
}

async fn buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let jenis = strip_atau_kosong(d.get("jenis"))?;
    let kelompok = strip_atau_kosong(d.get("kelompok_jenis"))?;
    let tanggal = d.get("tanggal");
    let mut errs: Vec<String> = Vec::new();
    if jenis.is_empty() {
        errs.push("Jenis wajib diisi".into());
    }
    if !benar(tanggal) {
        errs.push("Tanggal wajib diisi".into());
    }
    if !kelompok.is_empty() && !KELOMPOK_VALID.contains(&kelompok.as_str()) {
        errs.push("Kelompok jenis harus Meranti atau RC".into());
    }
    // float(d.get(k) or 0): salah ketik → "harus angka", <= 0 → "harus > 0"
    let mut ukuran = [0.0f64; 3];
    for (i, (k, nama)) in [("panjang", "Panjang"), ("lebar", "Lebar"), ("tinggi", "Tinggi")].iter().enumerate() {
        let v = if benar(d.get(*k)) { float_py(d.get(*k)) } else { Some(0.0) };
        match v {
            None => errs.push(format!("{nama} harus angka")),
            Some(x) if x <= 0.0 => errs.push(format!("{nama} harus > 0")),
            Some(x) => ukuran[i] = x,
        }
    }
    if !errs.is_empty() {
        return salah(&errs.join(" · "));
    }
    let [panjang, lebar, tinggi] = ukuran;
    // float(d.get("konversi") or 0.63): bukan angka → ValueError (500)
    let konversi = if benar(d.get("konversi")) { float_py(d.get("konversi")).ok_or_else(crate::py::galat_500)? } else { 0.63 };
    if konversi <= 0.0 {
        return salah("Konversi harus > 0");
    }
    let volume_sm = bulat2(panjang * lebar * tinggi);
    let volume_konversi = bulat2(volume_sm * konversi);
    let uid = u.0.sub.parse::<i32>().ok().map(|n| n.to_string());
    let tahun = chrono::Utc::now().format("%Y").to_string();

    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    // INSERT dulu untuk dapat SERIAL id, lalu id_stapel dibuat dari id itu (tanpa balapan)
    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO t_stapel_meter
            (tanggal, kelompok_jenis, jenis, panjang, lebar, tinggi, volume_sm, konversi, volume_konversi,
             keterangan, created_by)
         VALUES ({}::date, {}, {}, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}::numeric, {}, {}::int)
         RETURNING id",
        p.ikat(sql(tanggal)),
        p.ikat(Some(kelompok).filter(|k| !k.is_empty())),
        p.ikat(Some(jenis)),
        p.ikat(f(panjang)),
        p.ikat(f(lebar)),
        p.ikat(f(tinggi)),
        p.ikat(f(volume_sm)),
        p.ikat(f(konversi)),
        p.ikat(f(volume_konversi)),
        p.ikat(match d.get("keterangan") {
            None => Some(String::new()),
            v => sql(v),
        }),
        p.ikat(uid),
    );
    let row = db::satu(&mut c, p.kueri(&sql_ins)).await?.ok_or_else(crate::py::galat_500)?;
    let id = row.get("id").and_then(Value::as_i64).unwrap_or(0);
    let id_stapel = format!("SM{}{:04}", &tahun[tahun.len() - 2..], id);
    if let Err(e) = db::jalankan(
        &mut c,
        sqlx::query("UPDATE t_stapel_meter SET id_stapel=$1, id_barcode=$1 WHERE id=$2").bind(&id_stapel).bind(id as i32),
    )
    .await
    {
        eprintln!("Gagal mengisi id_stapel (migrasi belum dijalankan?): {}", e.body);
    }
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": id, "id_stapel": id_stapel }))).into_response())
}

async fn ubah(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(row) =
        db::satu(&mut c, sqlx::query("SELECT *, tanggal::text AS tanggal_s FROM t_stapel_meter WHERE id=$1").bind(id)).await?
    else {
        return tidak_ada();
    };
    let jenis = if benar(d.get("jenis")) { strip_atau_kosong(d.get("jenis"))? } else { teks(&row, "jenis").unwrap_or_default().trim().to_string() };
    let kelompok = match ada(&d, "kelompok_jenis") {
        Some(v) => sql(Some(v)),
        None => teks(&row, "kelompok_jenis"),
    };
    let tanggal = if benar(d.get("tanggal")) { sql(d.get("tanggal")) } else { teks(&row, "tanggal_s") };
    // float(konversi) tidak dibungkus try → ValueError (500)
    let konversi = float_atau_baris(&d, &row, "konversi").ok_or_else(crate::py::galat_500)?;
    let keterangan = teks_atau_baris(&d, &row, "keterangan");
    if kelompok.as_deref().is_some_and(|k| !k.is_empty() && !KELOMPOK_VALID.contains(&k)) {
        return salah("Kelompok jenis harus Meranti atau RC");
    }
    let Some(panjang) = float_atau_baris(&d, &row, "panjang") else { return salah("Panjang harus angka") };
    let Some(lebar) = float_atau_baris(&d, &row, "lebar") else { return salah("Lebar harus angka") };
    let Some(tinggi) = float_atau_baris(&d, &row, "tinggi") else { return salah("Tinggi harus angka") };
    if [panjang, lebar, tinggi, konversi].iter().any(|x| *x <= 0.0) {
        return salah("Panjang, lebar, tinggi, dan konversi harus > 0");
    }
    let volume_sm = bulat2(panjang * lebar * tinggi);
    let volume_konversi = bulat2(volume_sm * konversi);

    let mut p = Param::default();
    let sql_upd = format!(
        "UPDATE t_stapel_meter
         SET tanggal={}::date, kelompok_jenis={}, jenis={}, panjang={}::numeric, lebar={}::numeric, tinggi={}::numeric,
             volume_sm={}::numeric, konversi={}::numeric, volume_konversi={}::numeric, keterangan={}, updated_at=NOW()
         WHERE id={}::int",
        p.ikat(tanggal),
        p.ikat(kelompok.filter(|k| !k.is_empty())),
        p.ikat(Some(jenis)),
        p.ikat(f(panjang)),
        p.ikat(f(lebar)),
        p.ikat(f(tinggi)),
        p.ikat(f(volume_sm)),
        p.ikat(f(konversi)),
        p.ikat(f(volume_konversi)),
        p.ikat(keterangan),
        p.ikat(Some(id.to_string())),
    );
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    ok()
}

/// DELETE generik: 404 bila tak ada.
async fn hapus_dari(u: &AuthUser, s: &AppState, tabel: &str, id: i32) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    if db::satu(&mut c, sqlx::query(&format!("SELECT 1 FROM {tabel} WHERE id=$1")).bind(id)).await?.is_none() {
        return tidak_ada();
    }
    db::jalankan(&mut c, sqlx::query(&format!("DELETE FROM {tabel} WHERE id=$1")).bind(id)).await?;
    ok()
}

async fn hapus(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    hapus_dari(&u, &s, "t_stapel_meter", id).await
}

// ═══ LHP STAPEL METER ══════════════════════════════════════

async fn daftar_lhp(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let h = halaman(&a)?;
    let (mut p, mut w) = (Param::default(), Vec::new());
    saring(&a, &["no_lhp", "tumpukkan", "lokasi_petak"], &mut p, &mut w);
    daftar_halaman(&s, "t_stapel_meter_lhp", "id, no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, created_at", p, w, h)
        .await
}

async fn buat_lhp(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let no_lhp = strip_atau_kosong(d.get("no_lhp"))?;
    let tumpukkan = strip_atau_kosong(d.get("tumpukkan"))?;
    let lokasi = strip_atau_kosong(d.get("lokasi_petak"))?;
    let mut errs: Vec<String> = Vec::new();
    if no_lhp.is_empty() {
        errs.push("Nomor LHP wajib diisi".into());
    }
    if !benar(d.get("tanggal")) {
        errs.push("Tanggal wajib diisi".into());
    }
    let tv = if benar(d.get("total_volume")) { float_py(d.get("total_volume")) } else { Some(0.0) };
    match tv {
        None => errs.push("Total Volume harus angka".into()),
        Some(x) if x <= 0.0 => errs.push("Total Volume harus > 0".into()),
        _ => {}
    }
    if !errs.is_empty() {
        return salah(&errs.join(" · "));
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO t_stapel_meter_lhp (no_lhp, tanggal, tumpukkan, lokasi_petak, total_volume, keterangan, created_by)
         VALUES ({}, {}::date, {}, {}, {}::numeric, {}, {}::int) RETURNING id",
        p.ikat(Some(no_lhp)),
        p.ikat(sql(d.get("tanggal"))),
        p.ikat(Some(tumpukkan)),
        p.ikat(Some(lokasi)),
        p.ikat(tv.and_then(f)),
        p.ikat(match d.get("keterangan") {
            None => Some(String::new()),
            v => sql(v),
        }),
        p.ikat(u.0.sub.parse::<i32>().ok().map(|n| n.to_string())),
    );
    let row = db::satu(&mut c, p.kueri(&sql_ins)).await?.ok_or_else(crate::py::galat_500)?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": row.get("id") }))).into_response())
}

async fn ubah_lhp(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(row) =
        db::satu(&mut c, sqlx::query("SELECT *, tanggal::text AS tanggal_s FROM t_stapel_meter_lhp WHERE id=$1").bind(id)).await?
    else {
        return tidak_ada();
    };
    let no_lhp = if benar(d.get("no_lhp")) { strip_atau_kosong(d.get("no_lhp"))? } else { teks(&row, "no_lhp").unwrap_or_default().trim().to_string() };
    let tanggal = if benar(d.get("tanggal")) { sql(d.get("tanggal")) } else { teks(&row, "tanggal_s") };
    let tumpukkan = teks_atau_baris(&d, &row, "tumpukkan");
    let lokasi = teks_atau_baris(&d, &row, "lokasi_petak");
    let keterangan = teks_atau_baris(&d, &row, "keterangan");
    let Some(tv) = float_atau_baris(&d, &row, "total_volume") else { return salah("Total Volume harus angka") };
    let mut p = Param::default();
    let sql_upd = format!(
        "UPDATE t_stapel_meter_lhp
         SET no_lhp={}, tanggal={}::date, tumpukkan={}, lokasi_petak={}, total_volume={}::numeric,
             keterangan={}, updated_at=NOW()
         WHERE id={}::int",
        p.ikat(Some(no_lhp)),
        p.ikat(tanggal),
        p.ikat(tumpukkan),
        p.ikat(lokasi),
        p.ikat(f(tv)),
        p.ikat(keterangan),
        p.ikat(Some(id.to_string())),
    );
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    ok()
}

async fn hapus_lhp(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    hapus_dari(&u, &s, "t_stapel_meter_lhp", id).await
}

async fn ringkas_lhp(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let (sm, per) = tokio::try_join!(
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT COUNT(*) AS total_lhp, COUNT(DISTINCT no_lhp) AS total_no_lhp,
                        COALESCE(SUM(total_volume), 0) AS total_volume
                 FROM t_stapel_meter_lhp",
            ),
        ),
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT no_lhp, COUNT(*) AS tumpukkan, SUM(total_volume) AS volume
                 FROM t_stapel_meter_lhp GROUP BY no_lhp ORDER BY volume DESC LIMIT 10",
            ),
        ),
    )?;
    Ok(Json(json!({ "summary": sm.into_iter().next().map(Value::Object), "per_lhp": per })).into_response())
}

// ═══ STOK PER PETAK ════════════════════════════════════════

async fn stok_petak(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let (per_petak, tot) = tokio::try_join!(
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT COALESCE(lokasi_petak, '(Tidak dicatat)') AS lokasi_petak,
                        COUNT(*) AS jumlah_lhp, ROUND(SUM(total_volume)::numeric, 2) AS total_lhp
                 FROM t_stapel_meter_lhp GROUP BY lokasi_petak ORDER BY lokasi_petak",
            ),
        ),
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT ROUND(COALESCE(SUM(total_volume),0)::numeric,2)::float8 AS total_lhp,
                        (SELECT ROUND(COALESCE(SUM(volume),0)::numeric,2) FROM t_penjualan_stapel)::float8 AS total_jual
                 FROM t_stapel_meter_lhp",
            ),
        ),
    )?;
    let t = tot.first().cloned().unwrap_or_default();
    let lhp = t.get("total_lhp").and_then(Value::as_f64).unwrap_or(0.0);
    let jual = t.get("total_jual").and_then(Value::as_f64).unwrap_or(0.0);
    Ok(Json(json!({
        "per_petak": per_petak, "total_lhp": lhp, "total_jual": jual, "stok_sisa": bulat2(lhp - jual),
    }))
    .into_response())
}

// ═══ PENJUALAN STAPEL METER ════════════════════════════════

async fn daftar_jual(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let h = halaman(&a)?;
    let (mut p, mut w) = (Param::default(), Vec::new());
    saring(&a, &["no_skshhk", "no_dkb", "tujuan", "jenis", "no_po"], &mut p, &mut w);
    daftar_halaman(
        &s,
        "t_penjualan_stapel",
        "id, no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
         jenis, volume, keterangan, id_stapel_meter, created_at",
        p,
        w,
        h,
    )
    .await
}

async fn buat_jual(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let no_skshhk = strip_atau_kosong(d.get("no_skshhk"))?;
    let no_dkb = strip_atau_kosong(d.get("no_dkb"))?;
    let no_po = strip_atau_kosong(d.get("no_po"))?;
    let tujuan = strip_atau_kosong(d.get("tujuan"))?;
    let alamat = strip_atau_kosong(d.get("alamat"))?;
    let lokasi = strip_atau_kosong(d.get("lokasi_bongkar"))?;
    let jenis = strip_atau_kosong(d.get("jenis"))?;
    let mut errs: Vec<String> = Vec::new();
    if no_skshhk.is_empty() {
        errs.push("No SKSHHK wajib diisi".into());
    }
    if !benar(d.get("tanggal")) {
        errs.push("Tanggal wajib diisi".into());
    }
    if jenis.is_empty() {
        errs.push("Jenis wajib diisi".into());
    }
    let vol = if benar(d.get("volume")) { float_py(d.get("volume")) } else { Some(0.0) };
    match vol {
        None => errs.push("Volume harus angka".into()),
        Some(x) if x <= 0.0 => errs.push("Volume harus > 0".into()),
        _ => {}
    }
    if !errs.is_empty() {
        return salah(&errs.join(" · "));
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let mut p = Param::default();
    let sql_ins = format!(
        "INSERT INTO t_penjualan_stapel
            (no_skshhk, no_dkb, no_po, tanggal, tujuan, alamat, lokasi_bongkar,
             jenis, volume, keterangan, id_customer, id_stapel_meter, created_by)
         VALUES ({}, {}, {}, {}::date, {}, {}, {}, {}, {}::numeric, {}, {}::int, {}::int, {}::int)
         RETURNING id",
        p.ikat(Some(no_skshhk)),
        p.ikat(Some(no_dkb)),
        p.ikat(Some(no_po)),
        p.ikat(sql(d.get("tanggal"))),
        p.ikat(Some(tujuan)),
        p.ikat(Some(alamat)),
        p.ikat(Some(lokasi)),
        p.ikat(Some(jenis)),
        p.ikat(vol.and_then(f)),
        p.ikat(match d.get("keterangan") {
            None => Some(String::new()),
            v => sql(v),
        }),
        p.ikat(id_atau_none(d.get("id_customer"))),
        p.ikat(id_atau_none(d.get("id_stapel_meter"))),
        p.ikat(u.0.sub.parse::<i32>().ok().map(|n| n.to_string())),
    );
    let row = db::satu(&mut c, p.kueri(&sql_ins)).await?.ok_or_else(crate::py::galat_500)?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": row.get("id") }))).into_response())
}

async fn ubah_jual(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let Some(row) =
        db::satu(&mut c, sqlx::query("SELECT *, tanggal::text AS tanggal_s FROM t_penjualan_stapel WHERE id=$1").bind(id)).await?
    else {
        return tidak_ada();
    };
    let wajib_teks = |k: &str| -> Result<String, ApiError> {
        if benar(d.get(k)) { strip_atau_kosong(d.get(k)) } else { Ok(teks(&row, k).unwrap_or_default().trim().to_string()) }
    };
    let no_skshhk = wajib_teks("no_skshhk")?;
    let no_dkb = teks_atau_baris(&d, &row, "no_dkb");
    let no_po = teks_atau_baris(&d, &row, "no_po");
    let tanggal = if benar(d.get("tanggal")) { sql(d.get("tanggal")) } else { teks(&row, "tanggal_s") };
    let tujuan = teks_atau_baris(&d, &row, "tujuan");
    let alamat = teks_atau_baris(&d, &row, "alamat");
    let lokasi = teks_atau_baris(&d, &row, "lokasi_bongkar");
    let jenis = wajib_teks("jenis")?;
    let keterangan = teks_atau_baris(&d, &row, "keterangan");
    let Some(volume) = float_atau_baris(&d, &row, "volume") else { return salah("Volume harus angka") };
    // id_customer = d.get(..) or row.get(..) ; id_stapel_meter = d.get(..) bila bukan None, selain itu row
    let baris_id = |k: &str| row.get(k).filter(|v| !v.is_null()).cloned();
    let cust = if benar(d.get("id_customer")) { d.get("id_customer").cloned() } else { baris_id("id_customer") };
    let sm = match ada(&d, "id_stapel_meter") {
        Some(v) => Some(v.clone()),
        None => baris_id("id_stapel_meter"),
    };
    let mut p = Param::default();
    let sql_upd = format!(
        "UPDATE t_penjualan_stapel
         SET no_skshhk={}, no_dkb={}, no_po={}, tanggal={}::date, tujuan={},
             alamat={}, lokasi_bongkar={}, jenis={}, volume={}::numeric, keterangan={},
             id_customer={}::int, id_stapel_meter={}::int, updated_at=NOW()
         WHERE id={}::int",
        p.ikat(Some(no_skshhk)),
        p.ikat(no_dkb),
        p.ikat(no_po),
        p.ikat(tanggal),
        p.ikat(tujuan),
        p.ikat(alamat),
        p.ikat(lokasi),
        p.ikat(Some(jenis)),
        p.ikat(f(volume)),
        p.ikat(keterangan),
        p.ikat(id_atau_none(cust.as_ref())),
        p.ikat(id_atau_none(sm.as_ref())),
        p.ikat(Some(id.to_string())),
    );
    db::jalankan(&mut c, p.kueri(&sql_upd)).await?;
    ok()
}

async fn hapus_jual(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    hapus_dari(&u, &s, "t_penjualan_stapel", id).await
}

async fn ringkas_jual(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let (sm, per) = tokio::try_join!(
        db::semua(
            &s.pool,
            sqlx::query(
                "SELECT COUNT(*) AS total_transaksi, COUNT(DISTINCT no_skshhk) AS total_skshhk,
                        COALESCE(SUM(volume), 0) AS total_volume, COUNT(DISTINCT tujuan) AS total_pembeli,
                        COUNT(DISTINCT jenis) AS total_jenis
                 FROM t_penjualan_stapel",
            ),
        ),
        db::daftar(
            &s.pool,
            sqlx::query(
                "SELECT jenis, COUNT(*) AS transaksi, SUM(volume) AS volume
                 FROM t_penjualan_stapel GROUP BY jenis ORDER BY volume DESC",
            ),
        ),
    )?;
    Ok(Json(json!({ "summary": sm.into_iter().next().map(Value::Object), "per_jenis": per })).into_response())
}

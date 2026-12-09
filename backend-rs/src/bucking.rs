//! `/api/bucking/*` JSON — padanan `routes/bucking.py`: daftar, detail batang induk, simpan
//! (POST, per potongan, galat dilaporkan per potongan), hapus potongan, rekap, statistik.
//!
//!
//! Perilaku yang sengaja ditiru dari Flask:
//! - `simpan` TIDAK memakai transaksi: tiap potongan di-INSERT sendiri (autocommit); potongan yang
//!   gagal tidak membatalkan yang sudah masuk, dan `vol_akumulasi` tetap bertambah walau INSERT gagal.
//! - `audit_log` manual (selain trigger DB) untuk INSERT/DELETE potongan; gagal menulisnya diabaikan.
//! - `per_kelompok` di `rekap` Flask dihitung tetapi tidak pernah dikirim → tidak dikerjakan di sini.

use crate::aktivitas::ip_klien;
use crate::auth::AppState;
use crate::db::{self, Param};
use crate::galat::{ramah_sqlx, ANGKA, GENERIK};
use crate::guard::{ApiError, AuthUser};
use crate::py::{arg, arg_int, benar, bulat2, galat_500, repr_float, sql, Badan};
use crate::urutan::sql_urut_blok;
use axum::{
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, net::SocketAddr};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/bucking", get(daftar).post(simpan))
        .route("/api/bucking/batang/{id}", get(detail_batang))
        .route("/api/bucking/rekap", get(rekap))
        .route("/api/bucking/stats", get(statistik))
        .route("/api/bucking/{id}", delete(hapus))
}

type Hasil = Result<Response, ApiError>;
type Q = Query<HashMap<String, String>>;

fn salah(status: StatusCode, msg: &str) -> Hasil {
    Err(ApiError::new(status, msg))
}

/// NUMERIC (teks Decimal) → f64, seperti `float(row[k])`.
fn angka(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_str).and_then(|t| t.parse().ok())
}

// ── daftar ─────────────────────────────────────────────────

async fn daftar(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let page = arg_int(&a, "page", 1)?.max(1);
    let per_page = arg_int(&a, "per_page", 50)?.clamp(10, 200);
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    let cari = arg(&a, "q").trim();
    if !cari.is_empty() {
        let n = p.ikat(Some(format!("%{cari}%")));
        w.push(format!("(b.id_potongan ILIKE {n} OR b.id_batang_induk ILIKE {n} OR b.id_barcode_potongan ILIKE {n})"));
    }
    if !arg(&a, "blok").is_empty() {
        w.push(format!("l.kode_blok={}", p.ikat_str(arg(&a, "blok"))));
    }
    if !arg(&a, "status").is_empty() {
        w.push(format!("b.status={}", p.ikat_str(arg(&a, "status"))));
    }
    if !arg(&a, "induk").is_empty() {
        w.push(format!("b.id_batang_induk={}", p.ikat_str(arg(&a, "induk"))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("b.tanggal_bucking>={}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_sampai").is_empty() {
        w.push(format!("b.tanggal_bucking<={}::date", p.ikat_str(arg(&a, "tgl_sampai"))));
    }
    let wstr = w.join(" AND ");
    let sql_n = format!("SELECT COUNT(*) AS n FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk WHERE {wstr}");
    let mut p2 = Param(p.0.clone());
    let n_lim = p2.ikat(Some(per_page.to_string()));
    let n_off = p2.ikat(Some(((page - 1) * per_page).to_string()));
    let sql_rows = format!(
        "SELECT b.id, b.id_batang_induk, b.id_potongan, b.id_barcode_potongan,
                b.no_urut_potongan, b.tanggal_bucking, b.panjang_m, b.diameter_pangkal_cm,
                b.diameter_ujung_cm, b.diameter_rata_cm, b.volume_m3,
                b.keterangan, b.status, b.created_at,
                l.jenis, l.kelompok_jenis, l.kode_blok, l.petak,
                l.id_barcode AS barcode_induk
         FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
         WHERE {wstr}
         ORDER BY b.id_batang_induk, b.no_urut_potongan
         LIMIT {n_lim}::bigint OFFSET {n_off}::bigint"
    );
    let (total, rows) = tokio::try_join!(db::semua(&s.pool, p.kueri(&sql_n)), db::daftar(&s.pool, p2.kueri(&sql_rows)))?;
    let total = total.first().and_then(|r| r.get("n")).and_then(Value::as_i64).unwrap_or(0);
    let total_pages = if total > 0 { (total + per_page - 1) / per_page } else { 1 };
    Ok(Json(json!({
        "data": rows,
        "pagination": { "page": page, "per_page": per_page, "total": total, "total_pages": total_pages },
    }))
    .into_response())
}

// ── detail batang induk ────────────────────────────────────

async fn detail_batang(_u: AuthUser, State(s): State<AppState>, Path(id): Path<String>) -> Hasil {
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let batang = db::satu(
        &mut c,
        sqlx::query(
            "SELECT id_kayu, id_barcode, jenis, kelompok_jenis, kode_blok, petak,
                    no_pohon, panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                    diameter_rata_cm, volume_m3, status_baris, no_lhp, tanggal_lhp
             FROM t_lhp_batang WHERE id_kayu=$1",
        )
        .bind(&id),
    )
    .await?;
    let Some(batang) = batang else {
        return salah(StatusCode::NOT_FOUND, "Batang tidak ditemukan");
    };
    let status = batang.get("status_baris").and_then(Value::as_str).unwrap_or("");
    if status != "AKTIF" && status != "DIBUCKING" {
        return salah(StatusCode::BAD_REQUEST, &format!("Batang status {status}, tidak bisa dibucking"));
    }
    let potongan = db::semua_di(
        &mut c,
        sqlx::query(
            "SELECT id_potongan, no_urut_potongan, panjang_m,
                    diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                    volume_m3, status, keterangan
             FROM t_bucking WHERE id_batang_induk=$1 ORDER BY no_urut_potongan",
        )
        .bind(&id),
    )
    .await?;
    // sum(float(p["volume_m3"] or 0)) berurutan, lalu round(…, 2)
    let total: f64 = potongan.iter().fold(0.0, |acc, p| acc + angka(p.get("volume_m3")).unwrap_or(0.0));
    let vol_induk = angka(batang.get("volume_m3")).ok_or_else(galat_500)?; // float(None) → TypeError
    Ok(Json(json!({
        "batang": batang,
        "potongan": potongan,
        "total_vol_potongan": bulat2(total),
        "sisa_volume": bulat2(vol_induk - total),
    }))
    .into_response())
}

// ── simpan (POST) ──────────────────────────────────────────

/// `float(v or 0)` Python: nilai "salah" → 0; teks bukan angka → ValueError; daftar/objek → TypeError.
fn fl(v: Option<&Value>) -> Result<f64, &'static str> {
    if !benar(v) {
        return Ok(0.0);
    }
    match v.unwrap() {
        Value::Bool(b) => Ok(*b as i64 as f64),
        Value::Number(n) => Ok(n.as_f64().unwrap_or(0.0)),
        Value::String(_) => crate::py::float_py(v).ok_or(ANGKA),
        _ => Err(GENERIK),
    }
}

/// `hitung_volume(d_rata, panjang)`: d² × 0,7854 / 10000 × panjang, 2 desimal.
fn hitung_volume(d_rata: f64, panjang: f64) -> f64 {
    if d_rata > 0.0 { bulat2(d_rata * d_rata * 0.7854 / 10000.0 * panjang) } else { 0.0 }
}

/// Satu potongan yang lolos validasi.
struct Potongan {
    d_pangkal: f64,
    d_ujung: f64,
    d_rata: f64,
    panjang: f64,
    volume: f64,
}

/// Hitung ukuran satu potongan; urutan evaluasi = Flask (galat konversi pertama yang menang).
fn ukuran(p: &Map<String, Value>) -> Result<Potongan, &'static str> {
    let d_pangkal = fl(p.get("diameter_pangkal_cm"))?;
    let d_ujung = fl(p.get("diameter_ujung_cm"))?;
    let mut d_rata = fl(p.get("diameter_rata_cm"))?;
    if d_rata == 0.0 {
        d_rata = if d_pangkal != 0.0 && d_ujung != 0.0 { ((d_pangkal + d_ujung) / 2.0).floor() } else { 0.0 };
    }
    let panjang = fl(p.get("panjang_m"))?;
    let mut volume = fl(p.get("volume_m3"))?;
    if volume == 0.0 {
        volume = hitung_volume(d_rata, panjang);
    }
    Ok(Potongan { d_pangkal, d_ujung, d_rata, panjang, volume })
}

async fn simpan(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Badan(body): Badan,
) -> Hasil {
    u.butuh_role("operator")?;
    let uid: i32 = u.0.sub.parse().map_err(|_| galat_500())?;
    // body.get("id_batang_induk", "").strip().upper(): bukan teks → AttributeError (500)
    let id_kayu = match body.get("id_batang_induk") {
        None => String::new(),
        Some(Value::String(t)) => t.trim().to_uppercase(),
        Some(_) => return Err(galat_500()),
    };
    let potongan: Vec<Value> = match body.get("potongan") {
        None => vec![],
        Some(Value::Array(a)) => a.clone(),
        // enumerate() atas objek/teks menghasilkan kunci/huruf → tiap unsur bukan dict
        Some(Value::Object(o)) => o.keys().map(|k| Value::String(k.clone())).collect(),
        Some(Value::String(t)) => t.chars().map(|c| Value::String(c.to_string())).collect(),
        Some(Value::Null) | Some(Value::Bool(false)) => vec![],
        Some(v) if !benar(Some(v)) => vec![],
        Some(_) => return Err(galat_500()), // enumerate(angka/True) → TypeError
    };
    if id_kayu.is_empty() {
        return salah(StatusCode::BAD_REQUEST, "ID Batang induk wajib diisi");
    }
    if potongan.is_empty() {
        return salah(StatusCode::BAD_REQUEST, "Minimal 1 potongan");
    }
    if potongan.len() > 200 {
        return salah(StatusCode::BAD_REQUEST, "Maksimal 200 potongan sekali simpan");
    }

    // satu transaksi + kunci baris induk: penjualan/afkir batang yang sama menunggu sampai selesai,
    // dan putus koneksi di tengah tidak meninggalkan potongan AKTIF dengan induk yang masih AKTIF
    let mut c = db::transaksi(&s.pool, &u.uid()).await?;
    let Some(batang) =
        db::satu(&mut c, sqlx::query("SELECT * FROM t_lhp_batang WHERE id_kayu=$1 FOR UPDATE").bind(&id_kayu)).await?
    else {
        return salah(StatusCode::NOT_FOUND, "Batang tidak ditemukan");
    };
    let status = batang.get("status_baris").and_then(Value::as_str).unwrap_or("");
    if status != "AKTIF" && status != "DIBUCKING" {
        return salah(StatusCode::BAD_REQUEST, &format!("Batang status {status}"));
    }
    let last = db::satu(
        &mut c,
        sqlx::query(
            "SELECT COALESCE(MAX(no_urut_potongan),0) AS n, COALESCE(SUM(volume_m3),0) AS vol_ada
             FROM t_bucking WHERE id_batang_induk=$1",
        )
        .bind(&id_kayu),
    )
    .await?
    .ok_or_else(galat_500)?;
    let start_urut = last.get("n").and_then(Value::as_i64).unwrap_or(0) + 1;
    let mut vol_akumulasi = angka(last.get("vol_ada")).unwrap_or(0.0);
    let vol_induk = angka(batang.get("volume_m3")).ok_or_else(galat_500)?;
    let barcode_induk = match batang.get("id_barcode").and_then(Value::as_str) {
        Some(b) if !b.is_empty() => b.to_string(),
        _ => id_kayu.clone(),
    };
    let superadmin = u.role() == "superadmin";
    let ip = ip_klien(&headers, Some(addr));

    let (mut masuk, mut galat): (Vec<String>, Vec<Value>) = (vec![], vec![]);
    for (i, pv) in potongan.iter().enumerate() {
        let urut = start_urut + i as i64;
        let tambah_galat = |g: &mut Vec<Value>, msg: &str| g.push(json!({ "urut": urut, "error": msg }));
        let id_potongan = format!("{id_kayu}.{urut:02}");
        let id_barcode_pot = format!("{barcode_induk}.{urut:02}");

        let Value::Object(p) = pv else {
            tambah_galat(&mut galat, GENERIK); // p.get(...) pada bukan dict → AttributeError
            continue;
        };
        let u_ = match ukuran(p) {
            Ok(x) => x,
            Err(msg) => {
                tambah_galat(&mut galat, msg);
                continue;
            }
        };
        if u_.d_rata <= 0.0 || u_.panjang <= 0.0 {
            tambah_galat(&mut galat, "Diameter dan panjang wajib diisi");
            continue;
        }
        // volume negatif mengurangi total potongan: batas volume induk bisa dilewati
        if u_.volume < 0.0 || u_.d_pangkal < 0.0 || u_.d_ujung < 0.0 {
            tambah_galat(&mut galat, "Ukuran dan volume tidak boleh negatif");
            continue;
        }
        match sqlx::query("SELECT 1 FROM t_bucking WHERE id_potongan=$1").bind(&id_potongan).fetch_optional(&mut *c).await {
            Ok(Some(_)) => {
                tambah_galat(&mut galat, &format!("{id_potongan} sudah ada"));
                continue;
            }
            Ok(None) => {}
            Err(e) => {
                tambah_galat(&mut galat, &ramah_sqlx(&e));
                continue;
            }
        }
        // total volume potongan tidak boleh melebihi induk (toleransi 0,01); superadmin boleh melampaui
        if !superadmin && vol_akumulasi + u_.volume > vol_induk + 0.01 {
            tambah_galat(
                &mut galat,
                &format!(
                    "Total volume potongan ({}) melebihi volume induk ({}). Hanya superadmin yang bisa bypass",
                    repr_float(bulat2(vol_akumulasi + u_.volume)),
                    repr_float(vol_induk)
                ),
            );
            continue;
        }
        vol_akumulasi += u_.volume;

        let mut pr = Param::default();
        let sql_ins = format!(
            "INSERT INTO t_bucking(
                id_batang_induk, id_potongan, id_barcode_potongan,
                no_urut_potongan, tanggal_bucking, panjang_m, diameter_pangkal_cm,
                diameter_ujung_cm, diameter_rata_cm, volume_m3,
                keterangan, status, created_by
             ) VALUES({},{},{},{}::smallint,{}::date,{}::numeric,{}::numeric,{}::numeric,{}::numeric,{}::numeric,{},'AKTIF',{}::int)",
            pr.ikat(Some(id_kayu.clone())),
            pr.ikat(Some(id_potongan.clone())),
            pr.ikat(Some(id_barcode_pot)),
            pr.ikat(Some(urut.to_string())),
            pr.ikat(if benar(p.get("tanggal_bucking")) { sql(p.get("tanggal_bucking")) } else { None }),
            pr.ikat(Some(repr_float(u_.panjang))),
            pr.ikat(Some(repr_float(u_.d_pangkal))),
            pr.ikat(Some(repr_float(u_.d_ujung))),
            pr.ikat(Some(repr_float(u_.d_rata))),
            pr.ikat(Some(repr_float(u_.volume))),
            pr.ikat(sql(p.get("keterangan"))),
            pr.ikat(Some(uid.to_string())),
        );
        // SAVEPOINT: satu potongan gagal tidak membatalkan potongan lain (perilaku lama per potongan)
        db::jalankan(&mut c, sqlx::query("SAVEPOINT pot")).await?;
        if let Err(e) = pr.kueri(&sql_ins).execute(&mut *c).await {
            db::jalankan(&mut c, sqlx::query("ROLLBACK TO SAVEPOINT pot")).await?;
            tambah_galat(&mut galat, &ramah_sqlx(&e));
            continue;
        }
        db::jalankan(&mut c, sqlx::query("RELEASE SAVEPOINT pot")).await?;
        masuk.push(id_potongan.clone());
        // audit_log manual; gagal menulis jejak tidak membatalkan potongan
        let baru = json!({ "id_batang_induk": id_kayu, "id_potongan": id_potongan, "volume_m3": u_.volume });
        db::jalankan(&mut c, sqlx::query("SAVEPOINT aud")).await?;
        if let Err(e) = sqlx::query(
            "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
             VALUES('t_bucking', $1, 'INSERT', NULL, $2::jsonb, $3, $4)",
        )
        .bind(&id_potongan)
        .bind(baru.to_string())
        .bind(uid)
        .bind(&ip)
        .execute(&mut *c)
        .await
        {
            eprintln!("Gagal menulis audit_log: {e}");
            db::jalankan(&mut c, sqlx::query("ROLLBACK TO SAVEPOINT aud")).await?;
        }
    }

    if !masuk.is_empty() {
        db::jalankan(
            &mut c,
            sqlx::query("UPDATE t_lhp_batang SET status_baris='DIBUCKING', updated_at=now() WHERE id_kayu=$1 AND status_baris IN ('AKTIF','DIBUCKING')")
                .bind(&id_kayu),
        )
        .await?;
        c.commit().await.map_err(db::galat_db)?;
    }
    let status = if masuk.is_empty() { StatusCode::BAD_REQUEST } else { StatusCode::CREATED };
    Ok((
        status,
        Json(json!({
            "ok": !masuk.is_empty(),
            "inserted": masuk.len(),
            "inserted_ids": masuk,
            "errors": galat.len(),
            "error_detail": galat,
        })),
    )
        .into_response())
}

// ── hapus potongan ─────────────────────────────────────────

async fn hapus(
    u: AuthUser,
    State(s): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> Hasil {
    u.butuh_edit()?;
    // kunci induk dulu lalu potongan (urutan sama dengan simpan): penjualan/afkir potongan yang sama menunggu
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    sqlx::query("SELECT 1 FROM t_lhp_batang WHERE id_kayu = (SELECT id_batang_induk FROM t_bucking WHERE id=$1) FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let pot = sqlx::query("SELECT *, status::text AS status_teks FROM t_bucking WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let Some(pot) = pot else {
        return salah(StatusCode::NOT_FOUND, "Potongan tidak ditemukan");
    };
    use sqlx::Row;
    let status: String = pot.try_get("status_teks").map_err(db::galat_db)?;
    if status == "TERJUAL" {
        return salah(StatusCode::BAD_REQUEST, "Potongan sudah terjual");
    }
    if status == "AFKIR" {
        return salah(StatusCode::BAD_REQUEST, "Potongan sudah masuk dokumen DKDS/Afkir. Hapus dari dokumennya dulu.");
    }
    let induk: String = pot.try_get("id_batang_induk").map_err(db::galat_db)?;
    let id_potongan: String = pot.try_get("id_potongan").map_err(db::galat_db)?;

    // DELETE + (bila induk tak punya potongan lagi) kembalikan status induk — satu transaksi
    sqlx::query("DELETE FROM t_bucking WHERE id=$1").bind(id).execute(&mut *tx).await.map_err(db::galat_db)?;
    let sisa: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM t_bucking WHERE id_batang_induk=$1")
        .bind(&induk)
        .fetch_one(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    if sisa == 0 {
        sqlx::query("UPDATE t_lhp_batang SET status_baris='AKTIF', updated_at=now() WHERE id_kayu=$1 AND status_baris='DIBUCKING'")
            .bind(&induk)
            .execute(&mut *tx)
            .await
            .map_err(db::galat_db)?;
    }
    tx.commit().await.map_err(db::galat_db)?;

    let uid: Option<i32> = u.0.sub.parse().ok();
    let mut lama = db::baris_ke_json_str_py(&pot);
    lama.remove("status_teks");
    if let Err(e) = sqlx::query(
        "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
         VALUES('t_bucking', $1, 'DELETE', $2::jsonb, NULL, $3, $4)",
    )
    .bind(&id_potongan)
    .bind(Value::Object(lama).to_string())
    .bind(uid)
    .bind(ip_klien(&headers, Some(addr)))
    .execute(&s.pool)
    .await
    {
        eprintln!("Gagal menulis audit_log: {e}");
    }
    Ok(Json(json!({ "ok": true, "pesan": format!("Potongan {id_potongan} dihapus") })).into_response())
}

// ── rekap & statistik ──────────────────────────────────────

async fn rekap(_u: AuthUser, State(s): State<AppState>, Query(a): Q) -> Hasil {
    let mut p = Param::default();
    let mut w = vec!["1=1".to_string()];
    if !arg(&a, "bulan").is_empty() {
        w.push(format!("to_char(b.tanggal_bucking,'YYYY-MM')={}", p.ikat_str(arg(&a, "bulan"))));
    }
    if !arg(&a, "tgl_dari").is_empty() {
        w.push(format!("b.tanggal_bucking>={}::date", p.ikat_str(arg(&a, "tgl_dari"))));
    }
    if !arg(&a, "tgl_sampai").is_empty() {
        w.push(format!("b.tanggal_bucking<={}::date", p.ikat_str(arg(&a, "tgl_sampai"))));
    }
    let bw = w.join(" AND ");

    // volume induk dihitung per batang unik (bukan di-join langsung)
    let sql_summary = format!(
        "WITH induk AS (
            SELECT id_batang_induk, SUM(volume_m3) AS vol_pot, COUNT(*) AS jml
            FROM t_bucking b WHERE {bw} GROUP BY id_batang_induk
         )
         SELECT COUNT(*) AS total_batang_dibucking,
                SUM(i.jml) AS total_potongan,
                ROUND(SUM(i.vol_pot)::numeric,2) AS total_volume_potongan,
                ROUND(SUM(l.volume_m3)::numeric,2) AS total_volume_induk,
                ROUND((SUM(i.vol_pot) - SUM(l.volume_m3))::numeric,2) AS selisih_volume,
                (SELECT COUNT(*) FROM t_bucking WHERE status='AKTIF') AS potongan_aktif,
                (SELECT COUNT(*) FROM t_bucking WHERE status='TERJUAL') AS potongan_terjual
         FROM induk i LEFT JOIN t_lhp_batang l ON l.id_kayu=i.id_batang_induk"
    );
    let sql_batang = format!(
        "SELECT b.id_batang_induk, l.jenis, l.kelompok_jenis, l.kode_blok, l.kelompok_diameter,
                ROUND(l.volume_m3::numeric,2) AS volume_induk,
                COUNT(*) AS jml_potongan,
                ROUND(SUM(b.volume_m3)::numeric,2) AS volume_potongan,
                ROUND((SUM(b.volume_m3) - l.volume_m3)::numeric,2) AS selisih,
                MIN(b.tanggal_bucking) AS tgl_bucking
         FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
         WHERE {bw}
         GROUP BY b.id_batang_induk, l.jenis, l.kelompok_jenis, l.kode_blok, l.kelompok_diameter, l.volume_m3
         ORDER BY b.id_batang_induk"
    );
    let sql_diam = format!(
        "WITH base AS (
            SELECT DISTINCT ON (b.id_batang_induk)
                b.id_batang_induk, l.kelompok_jenis, l.volume_m3 AS vol_induk,
                CASE WHEN l.diameter_rata_cm <= 19 THEN '10-19 cm' WHEN l.diameter_rata_cm <= 29 THEN '20-29 cm'
                     WHEN l.diameter_rata_cm <= 39 THEN '30-39 cm' WHEN l.diameter_rata_cm <= 49 THEN '40-49 cm'
                     WHEN l.diameter_rata_cm <= 59 THEN '50-59 cm' ELSE '60 cm Up' END AS kel_diam,
                CASE WHEN l.diameter_rata_cm <= 19 THEN 1 WHEN l.diameter_rata_cm <= 29 THEN 2
                     WHEN l.diameter_rata_cm <= 39 THEN 3 WHEN l.diameter_rata_cm <= 49 THEN 4
                     WHEN l.diameter_rata_cm <= 59 THEN 5 ELSE 6 END AS urut_diam
            FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
            WHERE {bw}
         ),
         pot AS (
            SELECT b.id_batang_induk, SUM(b.volume_m3) AS vol_pot
            FROM t_bucking b WHERE {bw} GROUP BY b.id_batang_induk
         )
         SELECT base.kelompok_jenis, base.kel_diam, base.urut_diam, COUNT(*) AS batang,
                ROUND(SUM(base.vol_induk)::numeric,2) AS volume_induk,
                ROUND(SUM(pot.vol_pot)::numeric,2) AS volume_potongan,
                ROUND((SUM(pot.vol_pot) - SUM(base.vol_induk))::numeric,2) AS selisih
         FROM base JOIN pot ON pot.id_batang_induk=base.id_batang_induk
         GROUP BY base.kelompok_jenis, base.kel_diam, base.urut_diam
         ORDER BY base.kelompok_jenis, base.urut_diam"
    );
    // ringkasan per blok tidak memakai filter tanggal (sama dengan Flask)
    let sql_blok = format!(
        "WITH induk_blok AS (
            SELECT DISTINCT ON (b.id_batang_induk) b.id_batang_induk, l.kode_blok, l.volume_m3 AS vol_induk
            FROM t_bucking b LEFT JOIN t_lhp_batang l ON l.id_kayu=b.id_batang_induk
         )
         SELECT ib.kode_blok AS blok,
                COUNT(DISTINCT ib.id_batang_induk) AS batang,
                (SELECT COUNT(*) FROM t_bucking b2 LEFT JOIN t_lhp_batang l2 ON l2.id_kayu=b2.id_batang_induk
                 WHERE l2.kode_blok=ib.kode_blok) AS potongan,
                ROUND(SUM(ib.vol_induk)::numeric,2) AS volume_induk,
                ROUND((SELECT SUM(b2.volume_m3) FROM t_bucking b2 LEFT JOIN t_lhp_batang l2 ON l2.id_kayu=b2.id_batang_induk
                       WHERE l2.kode_blok=ib.kode_blok)::numeric,2) AS volume_potongan
         FROM induk_blok ib GROUP BY ib.kode_blok ORDER BY {}",
        sql_urut_blok("ib.kode_blok", None)
    );
    let sql_bulan = format!(
        "SELECT to_char(b.tanggal_bucking,'YYYY-MM') AS bulan,
                COUNT(DISTINCT b.id_batang_induk) AS batang, COUNT(*) AS potongan,
                ROUND(SUM(b.volume_m3)::numeric,2) AS volume
         FROM t_bucking b WHERE {bw} AND b.tanggal_bucking IS NOT NULL
         GROUP BY bulan ORDER BY bulan DESC"
    );
    let tanpa = Param::default();
    let (summary, per_batang, per_diam, per_blok, per_bulan) = tokio::try_join!(
        db::semua(&s.pool, p.kueri(&sql_summary)),
        db::daftar(&s.pool, p.kueri(&sql_batang)),
        db::daftar(&s.pool, p.kueri(&sql_diam)),
        db::daftar(&s.pool, tanpa.kueri(&sql_blok)),
        db::daftar(&s.pool, p.kueri(&sql_bulan)),
    )?;
    Ok(Json(json!({
        "summary": summary.into_iter().next().map(Value::Object).unwrap_or(Value::Null),
        "per_batang": per_batang,
        "per_kelompok_diameter": per_diam,
        "per_blok": per_blok,
        "per_bulan": per_bulan,
    }))
    .into_response())
}

async fn statistik(_u: AuthUser, State(s): State<AppState>) -> Hasil {
    let r = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT COUNT(DISTINCT id_batang_induk) AS total_batang_dibucking,
                    COUNT(*) AS total_potongan,
                    ROUND(SUM(volume_m3)::numeric, 2) AS total_volume,
                    COUNT(*) FILTER(WHERE status='AKTIF') AS potongan_aktif,
                    COUNT(*) FILTER(WHERE status='TERJUAL') AS potongan_terjual
             FROM t_bucking",
        ),
    )
    .await?;
    Ok(Json(r.into_iter().next().map(Value::Object).unwrap_or(Value::Null)).into_response())
}

//! DKDS / Afkir kayu bulat (aplikasi utama, migrasi 0064). Satu dokumen (`t_afkir_kb`, jenis
//! `DKDS` atau `AFKIR`) memuat banyak batang LHP utuh atau potongan bucking (`t_afkir_kb_batang`,
//! sekali pakai: `UNIQUE(id_kayu, is_bucking)`). Batang/potongan yang dimasukkan berstatus `AFKIR`
//! sehingga keluar dari stok aktif dan tidak bisa dijual; menghapus dokumen mengembalikannya ke
//! `AKTIF`. Hanya batang/potongan berstatus AKTIF yang boleh dimasukkan.
//!
//! Rute masuk alur persetujuan modul `lhp` (lihat `persetujuan::modul_jalur`).

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::py::Badan;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

type Hasil = Result<Response, ApiError>;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/afkir-kb", get(daftar).post(buat))
        .route("/api/afkir-kb/resolve", post(resolve))
        .route("/api/afkir-kb/{id}", get(detail).put(ubah).delete(hapus))
}

fn salah(m: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, m)
}

fn teks(d: &Map<String, Value>, k: &str) -> Option<String> {
    match d.get(k) {
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

const SQL_CARI: &str = "
SELECT b.id_kayu, FALSE AS is_bucking, b.id_barcode, b.no_lhp, b.jenis, b.kelompok_jenis,
       b.diameter_rata_cm::float8 AS diameter_rata_cm, b.panjang_m::float8 AS panjang_m,
       b.volume_m3::float8 AS volume_m3, b.status_baris::text AS status, b.tpk_tujuan AS kode_tpk
  FROM t_lhp_batang b
 WHERE b.id_kayu = ANY($1) OR b.id_barcode = ANY($1)
UNION ALL
SELECT k.id_potongan, TRUE, k.id_barcode_potongan, b.no_lhp, b.jenis, b.kelompok_jenis,
       k.diameter_rata_cm::float8, k.panjang_m::float8, k.volume_m3::float8, k.status::text, b.tpk_tujuan
  FROM t_bucking k JOIN t_lhp_batang b ON b.id_kayu = k.id_batang_induk
 WHERE k.id_potongan = ANY($1) OR k.id_barcode_potongan = ANY($1)";

const MAKS_ID: usize = 5000;

fn daftar_id(d: &Map<String, Value>) -> Result<Vec<String>, ApiError> {
    let mut v: Vec<String> = match d.get("ids") {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).collect(),
        Some(Value::String(s)) => s.split(|c: char| c == ',' || c == '\n' || c == ';' || c == '\t').map(|x| x.trim().to_string()).collect(),
        _ => vec![],
    };
    v.retain(|x| !x.is_empty());
    if v.len() > MAKS_ID {
        return Err(salah(&format!("Maksimal {MAKS_ID} ID sekali kirim")));
    }
    Ok(v)
}

/// Periksa daftar ID batang/potongan/barcode: valid hanya bila ditemukan, AKTIF, dan tidak ganda.
/// Memakai koneksi pemanggil: `buat` sudah memegang transaksi, koneksi kedua dari pool 3 = saling mengunci.
async fn periksa(c: &mut sqlx::PgConnection, ids: &[String]) -> Result<(Vec<Value>, Vec<Value>), ApiError> {
    let rows = db::semua_di(c, sqlx::query(SQL_CARI).bind(ids)).await?;
    let mut peta: HashMap<String, &db::Baris> = HashMap::new();
    for r in &rows {
        for k in ["id_kayu", "id_barcode"] {
            if let Some(x) = r.get(k).and_then(Value::as_str) {
                peta.entry(x.to_ascii_lowercase()).or_insert(r);
            }
        }
    }
    let mut valid = Vec::new();
    let mut invalid = Vec::new();
    let mut sudah = std::collections::HashSet::new();
    for id in ids {
        match peta.get(&id.to_ascii_lowercase()) {
            None => invalid.push(json!({ "id": id, "alasan": "tidak ditemukan" })),
            Some(r) => {
                let kunci = format!("{}|{}", r["id_kayu"], r["is_bucking"]);
                let st = r.get("status").and_then(Value::as_str).unwrap_or("");
                if !sudah.insert(kunci) {
                    invalid.push(json!({ "id": id, "alasan": "duplikat" }));
                } else if st != "AKTIF" {
                    let alasan = if st == "DIBUCKING" { "sudah dibucking — masukkan potongannya".to_string() } else { format!("status {st}") };
                    invalid.push(json!({ "id": id, "alasan": alasan }));
                } else {
                    let mut o: Map<String, Value> = (*r).clone().into_iter().collect();
                    o.insert("input".into(), json!(id));
                    valid.push(Value::Object(o));
                }
            }
        }
    }
    Ok((valid, invalid))
}

async fn resolve(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("viewer")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let ids = daftar_id(&d)?;
    let mut c = s.pool.acquire().await.map_err(db::galat_db)?;
    let (valid, invalid) = periksa(&mut c, &ids).await?;
    let vol: f64 = valid.iter().filter_map(|v| v["volume_m3"].as_f64()).sum();
    Ok(Json(json!({ "valid": valid, "invalid": invalid, "volume_m3": vol })).into_response())
}

async fn daftar(u: AuthUser, State(s): State<AppState>, Query(a): Query<HashMap<String, String>>) -> Hasil {
    u.butuh_role("viewer")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let tahun: i32 = a.get("tahun").and_then(|t| t.parse().ok()).unwrap_or(0);
    let jenis = a.get("jenis").cloned().unwrap_or_default();
    let rows = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT d.id, d.jenis_dokumen, d.no_dokumen, d.tanggal, d.kode_tpk, d.penerima, d.tujuan, d.alat_angkut,
                    d.jenis_kendaraan, d.identitas_alat_angkut, d.nama_driver, d.alasan, d.keterangan, d.created_by,
                    d.created_at, COUNT(b.id)::int AS batang,
                    ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 4)::float8 AS volume_m3
               FROM t_afkir_kb d LEFT JOIN t_afkir_kb_batang b ON b.afkir_id = d.id
              WHERE ($1 = 0 OR EXTRACT(YEAR FROM d.tanggal)::int = $1) AND ($2 = '' OR d.jenis_dokumen = $2)
              GROUP BY d.id ORDER BY d.tanggal DESC, d.id DESC",
        )
        .bind(tahun)
        .bind(jenis),
    )
    .await?;
    Ok(Json(json!({ "data": rows })).into_response())
}

async fn detail(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    u.butuh_role("viewer")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let head = db::semua(&s.pool, sqlx::query("SELECT * FROM t_afkir_kb WHERE id=$1").bind(id))
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "Dokumen tidak ditemukan"))?;
    let batang = db::semua(
        &s.pool,
        sqlx::query(
            "SELECT id_kayu, is_bucking, id_barcode, no_lhp, jenis, kelompok_jenis, diameter_rata_cm::float8 AS diameter_rata_cm,
                    panjang_m::float8 AS panjang_m, volume_m3::float8 AS volume_m3
               FROM t_afkir_kb_batang WHERE afkir_id=$1 ORDER BY id",
        )
        .bind(id),
    )
    .await?;
    Ok(Json(json!({ "data": head, "batang": batang })).into_response())
}

const KOLOM_HEAD: [&str; 11] = [
    "kode_tpk", "penerima", "tujuan", "alat_angkut", "jenis_kendaraan", "identitas_alat_angkut", "nama_driver", "alasan",
    "keterangan", "no_dokumen", "tanggal",
];

fn jenis_dok(d: &Map<String, Value>) -> Result<String, ApiError> {
    let j = teks(d, "jenis_dokumen").unwrap_or_else(|| "AFKIR".into()).to_uppercase();
    if j != "DKDS" && j != "AFKIR" {
        return Err(salah("Jenis dokumen harus DKDS atau AFKIR"));
    }
    Ok(j)
}

async fn buat(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("operator")?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let jenis = jenis_dok(&d)?;
    let no = teks(&d, "no_dokumen").ok_or_else(|| salah("No. dokumen wajib diisi"))?;
    let tgl = teks(&d, "tanggal").ok_or_else(|| salah("Tanggal wajib diisi"))?;
    let ids = daftar_id(&d)?;
    if ids.is_empty() {
        return Err(salah("Masukkan minimal satu ID batang/potongan"));
    }
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    // kunci supaya dua dokumen tidak memakai batang yang sama bersamaan
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('sipuhh_afkir_kb'))").persistent(false).execute(&mut *tx).await.map_err(db::galat_db)?;
    let (valid, invalid) = periksa(&mut tx, &ids).await?;
    if !invalid.is_empty() {
        return Ok((StatusCode::BAD_REQUEST, Json(json!({ "error": format!("{} ID tidak bisa dipakai", invalid.len()), "invalid": invalid }))).into_response());
    }
    if sqlx::query("SELECT 1 FROM t_afkir_kb WHERE no_dokumen=$1").bind(&no).persistent(false).fetch_optional(&mut *tx).await.map_err(db::galat_db)?.is_some() {
        return Err(ApiError::new(StatusCode::CONFLICT, &format!("No. dokumen {no} sudah ada")));
    }
    let tpk = teks(&d, "kode_tpk").or_else(|| valid.first().and_then(|v| v["kode_tpk"].as_str().map(String::from)));
    let (aid,): (i32,) = sqlx::query_as(
        "INSERT INTO t_afkir_kb (jenis_dokumen, no_dokumen, tanggal, kode_tpk, penerima, tujuan, alat_angkut, jenis_kendaraan,
                                identitas_alat_angkut, nama_driver, alasan, keterangan, created_by)
         VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
    )
    .bind(&jenis)
    .bind(&no)
    .bind(&tgl)
    .bind(tpk)
    .bind(teks(&d, "penerima"))
    .bind(teks(&d, "tujuan"))
    .bind(teks(&d, "alat_angkut"))
    .bind(teks(&d, "jenis_kendaraan"))
    .bind(teks(&d, "identitas_alat_angkut"))
    .bind(teks(&d, "nama_driver"))
    .bind(teks(&d, "alasan"))
    .bind(teks(&d, "keterangan"))
    .bind(u.0.username.clone())
    .persistent(false)
    .fetch_one(&mut *tx)
    .await
    .map_err(db::galat_db)?;
    let (mut utuh, mut potong) = (Vec::new(), Vec::new());
    for v in &valid {
        let idk = v["id_kayu"].as_str().unwrap_or("").to_string();
        let bk = v["is_bucking"].as_bool().unwrap_or(false);
        sqlx::query(
            "INSERT INTO t_afkir_kb_batang (afkir_id, id_kayu, is_bucking, id_barcode, no_lhp, jenis, kelompok_jenis,
                                           diameter_rata_cm, panjang_m, volume_m3)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::float8,$9::float8,COALESCE($10::float8,0))",
        )
        .bind(aid)
        .bind(&idk)
        .bind(bk)
        .bind(v["id_barcode"].as_str())
        .bind(v["no_lhp"].as_str())
        .bind(v["jenis"].as_str())
        .bind(v["kelompok_jenis"].as_str())
        .bind(v["diameter_rata_cm"].as_f64())
        .bind(v["panjang_m"].as_f64())
        .bind(v["volume_m3"].as_f64())
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(x) if x.code().as_deref() == Some("23505") => salah(&format!("{idk} sudah ada di dokumen DKDS/Afkir lain")),
            _ => db::galat_db(e),
        })?;
        if bk { potong.push(idk) } else { utuh.push(idk) }
    }
    let n_utuh = sqlx::query("UPDATE t_lhp_batang SET status_baris='AFKIR', updated_at=NOW() WHERE id_kayu = ANY($1) AND status_baris='AKTIF'")
        .bind(&utuh)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let n_potong = sqlx::query("UPDATE t_bucking SET status='AFKIR', updated_at=NOW() WHERE id_potongan = ANY($1) AND status='AKTIF'")
        .bind(&potong)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    // status berubah di sela cek & simpan (dijual/dibucking orang lain): batalkan seluruh dokumen
    if n_utuh.rows_affected() as usize != utuh.len() || n_potong.rows_affected() as usize != potong.len() {
        return Err(ApiError::new(StatusCode::CONFLICT, "Ada batang yang baru saja dijual, dibucking, atau diafkir. Muat ulang lalu periksa."));
    }
    tx.commit().await.map_err(db::galat_db)?;
    let vol: f64 = valid.iter().filter_map(|v| v["volume_m3"].as_f64()).sum();
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "id": aid, "batang": valid.len(), "volume_m3": vol }))).into_response())
}

async fn ubah(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>, Badan(d): Badan) -> Hasil {
    u.butuh_edit()?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let mut sets = Vec::new();
    let mut nilai: Vec<Option<String>> = Vec::new();
    if d.contains_key("jenis_dokumen") {
        nilai.push(Some(jenis_dok(&d)?));
        sets.push(format!("jenis_dokumen=${}", nilai.len() + 1));
    }
    for k in KOLOM_HEAD {
        if d.contains_key(k) {
            let v = teks(&d, k);
            if (k == "no_dokumen" || k == "tanggal") && v.is_none() {
                return Err(salah("No. dokumen dan tanggal tidak boleh kosong"));
            }
            nilai.push(v);
            sets.push(if k == "tanggal" { format!("{k}=${}::date", nilai.len() + 1) } else { format!("{k}=${}", nilai.len() + 1) });
        }
    }
    if sets.is_empty() {
        return Err(salah("Tidak ada yang diubah"));
    }
    let sql = format!("UPDATE t_afkir_kb SET {} WHERE id=$1", sets.join(", "));
    let mut q = sqlx::query(&sql).bind(id);
    for v in &nilai {
        q = q.bind(v);
    }
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    let n = q.persistent(false).execute(&mut *c).await.map_err(|e| match &e {
        sqlx::Error::Database(x) if x.code().as_deref() == Some("23505") => ApiError::new(StatusCode::CONFLICT, "No. dokumen sudah dipakai"),
        _ => db::galat_db(e),
    })?;
    if n.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Dokumen tidak ditemukan"));
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

async fn hapus(u: AuthUser, State(s): State<AppState>, Path(id): Path<i32>) -> Hasil {
    u.butuh_edit()?;
    crate::skema_tambahan::pastikan(&s.pool).await;
    let mut tx = db::transaksi(&s.pool, &u.uid()).await?;
    let rows: Vec<(String, bool)> = sqlx::query_as("SELECT id_kayu, is_bucking FROM t_afkir_kb_batang WHERE afkir_id=$1")
        .bind(id)
        .persistent(false)
        .fetch_all(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let utuh: Vec<String> = rows.iter().filter(|r| !r.1).map(|r| r.0.clone()).collect();
    let potong: Vec<String> = rows.iter().filter(|r| r.1).map(|r| r.0.clone()).collect();
    sqlx::query("UPDATE t_lhp_batang SET status_baris='AKTIF', updated_at=NOW() WHERE id_kayu = ANY($1) AND status_baris='AFKIR'")
        .bind(&utuh)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    sqlx::query("UPDATE t_bucking SET status='AKTIF', updated_at=NOW() WHERE id_potongan = ANY($1) AND status='AFKIR'")
        .bind(&potong)
        .persistent(false)
        .execute(&mut *tx)
        .await
        .map_err(db::galat_db)?;
    let n = sqlx::query("DELETE FROM t_afkir_kb WHERE id=$1").bind(id).persistent(false).execute(&mut *tx).await.map_err(db::galat_db)?;
    if n.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Dokumen tidak ditemukan"));
    }
    tx.commit().await.map_err(db::galat_db)?;
    Ok(Json(json!({ "ok": true, "dikembalikan": rows.len() })).into_response())
}

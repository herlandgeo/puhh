//! Padanan `database.query()` + `jsonify()` Flask: baris Postgres → JSON dengan
//! format yang SAMA dengan yang selama ini diterima frontend.
//!
//! Aturan Flask (DefaultJSONProvider) yang ditiru:
//! - `NUMERIC` → string (`Decimal` dikirim sebagai `str`, skala dipertahankan: `"12.30"`).
//! - `DATE`/`TIMESTAMP`/`TIMESTAMPTZ` → `http_date`: `"Fri, 30 Oct 2026 00:00:00 GMT"`
//!   (TIMESTAMPTZ diubah ke UTC dulu, mikrodetik dibuang).
//! - `JSON`/`JSONB` → objek; enum & tipe teks lain → string; `NULL` → `null`.

use crate::guard::ApiError;
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, NaiveDateTime, Utc};
use serde_json::{Map, Value};
use sqlx::{
    postgres::{PgArguments, PgRow},
    query::Query,
    pool::PoolConnection,
    Column, PgConnection, PgPool, Postgres, Row, Transaction, TypeInfo, ValueRef,
};

pub type Baris = Map<String, Value>;

const HTTP_DATE: &str = "%a, %d %b %Y %H:%M:%S GMT";

pub fn tanggal_http(d: NaiveDate) -> String {
    d.and_hms_opt(0, 0, 0).unwrap().format(HTTP_DATE).to_string()
}

pub fn waktu_http(t: NaiveDateTime) -> String {
    t.format(HTTP_DATE).to_string()
}

fn nilai(row: &PgRow, i: usize) -> Value {
    let raw = match row.try_get_raw(i) {
        Ok(r) => r,
        Err(_) => return Value::Null,
    };
    if raw.is_null() {
        return Value::Null;
    }
    let tipe = raw.type_info().name().to_string();
    macro_rules! ambil {
        ($t:ty) => {
            row.try_get::<$t, _>(i).ok()
        };
    }
    let v = match tipe.as_str() {
        "BOOL" => ambil!(bool).map(Value::from),
        "INT2" => ambil!(i16).map(Value::from),
        "INT4" => ambil!(i32).map(Value::from),
        "INT8" => ambil!(i64).map(Value::from),
        "FLOAT4" => ambil!(f32).map(|f| Value::from(f as f64)),
        "FLOAT8" => ambil!(f64).map(Value::from),
        "NUMERIC" => row.try_get_unchecked::<NumerikPy, _>(i).ok().map(|n| Value::String(n.0)),
        "DATE" => ambil!(NaiveDate).map(|d| Value::String(tanggal_http(d))),
        "TIMESTAMP" => ambil!(NaiveDateTime).map(|t| Value::String(waktu_http(t))),
        "TIMESTAMPTZ" => {
            ambil!(DateTime<Utc>).map(|t| Value::String(waktu_http(t.naive_utc())))
        }
        "JSON" | "JSONB" => ambil!(Value),
        "UUID" => ambil!(sqlx::types::Uuid).map(|u| Value::String(u.to_string())),
        "TEXT[]" | "VARCHAR[]" => ambil!(Vec<String>).map(Value::from),
        "INT4[]" => ambil!(Vec<i32>).map(Value::from),
        // TEXT, VARCHAR, BPCHAR, NAME, enum (mis. role_user) → teks apa adanya
        _ => row.try_get_unchecked::<String, _>(i).ok().map(Value::String),
    };
    v.unwrap_or(Value::Null)
}

/// NUMERIC dalam teks persis `str(Decimal)` Python. psycopg2 membuat `Decimal` dari teks
/// Postgres (skala = dscale), jadi `0.00` tetap `"0.00"` — `rust_decimal` membuangnya jadi `"0"`.
pub struct NumerikPy(pub String);

impl<'r> sqlx::Decode<'r, Postgres> for NumerikPy {
    fn decode(v: sqlx::postgres::PgValueRef<'r>) -> Result<Self, sqlx::error::BoxDynError> {
        let b = <&[u8] as sqlx::Decode<Postgres>>::decode(v)?;
        numerik_biner_ke_teks(b).map(NumerikPy).ok_or_else(|| "NUMERIC rusak".into())
    }
}

/// Format biner NUMERIC: ndigits, weight, sign, dscale (i16/u16), lalu digit basis 10000.
pub fn numerik_biner_ke_teks(b: &[u8]) -> Option<String> {
    let u16_at = |i: usize| b.get(i..i + 2).map(|s| u16::from_be_bytes([s[0], s[1]]));
    let ndigits = u16_at(0)? as usize;
    let weight = u16_at(2)? as i16 as i32;
    let sign = u16_at(4)?;
    let dscale = u16_at(6)? as usize;
    match sign {
        0xC000 => return Some("NaN".into()),
        0xD000 => return Some("Infinity".into()),
        0xF000 => return Some("-Infinity".into()),
        _ => {}
    }
    let digit: Vec<u16> = (0..ndigits).map(|k| u16_at(8 + 2 * k)).collect::<Option<_>>()?;
    let grup = |idx: i32| -> u16 { if idx >= 0 && (idx as usize) < ndigits { digit[idx as usize] } else { 0 } };

    // bagian bulat: grup ke-0..=weight; bagian pecahan: grup weight+1.. (4 digit per grup)
    let mut bulat = String::new();
    for k in 0..=weight.max(-1) {
        if k < 0 { break; }
        bulat.push_str(&format!("{:04}", grup(k)));
    }
    let mut pecahan = String::new();
    let mut k = weight + 1;
    while pecahan.len() < dscale {
        pecahan.push_str(&format!("{:04}", grup(k)));
        k += 1;
    }
    pecahan.truncate(dscale);

    // koefisien & eksponen seperti Decimal: nilai = koef * 10^(-dscale)
    let mentah = format!("{bulat}{pecahan}");
    let koef = mentah.trim_start_matches('0');
    let koef = if koef.is_empty() { "0" } else { koef };
    let e = -(dscale as i64);
    let n = koef.len() as i64;
    let disesuaikan = e + n - 1;
    let tubuh = if e <= 0 && disesuaikan >= -6 {
        if e == 0 {
            koef.to_string()
        } else if n > -e {
            let titik = (n + e) as usize;
            format!("{}.{}", &koef[..titik], &koef[titik..])
        } else {
            format!("0.{}{}", "0".repeat((-e - n) as usize), koef)
        }
    } else {
        let mut t = koef[..1].to_string();
        if n > 1 {
            t.push('.');
            t.push_str(&koef[1..]);
        }
        format!("{t}E{}{}", if disesuaikan >= 0 { "+" } else { "-" }, disesuaikan.abs())
    };
    Some(if sign == 0x4000 { format!("-{tubuh}") } else { tubuh })
}

pub fn baris_ke_json(row: &PgRow) -> Baris {
    let mut m = Map::with_capacity(row.columns().len());
    for (i, c) in row.columns().iter().enumerate() {
        m.insert(c.name().to_string(), nilai(row, i));
    }
    m
}

/// Baris → JSON seperti `json.dumps(dict(row), default=str)` di `utils/audit_helper.audit_log`:
/// angka/bool tetap, NUMERIC/tanggal jadi `str()` Python (`"12.30"`, `"2026-10-30"`,
/// `"2026-10-30 07:05:09.123456+00:00"`). TIMESTAMPTZ ditulis dalam UTC (TimeZone sesi Supabase
/// & DB uji = UTC, sama dengan yang diterima psycopg2).
pub fn baris_ke_json_str_py(row: &PgRow) -> Baris {
    let mut m = Map::with_capacity(row.columns().len());
    for (i, c) in row.columns().iter().enumerate() {
        let tipe = c.type_info().name().to_string();
        let teks_waktu = |t: NaiveDateTime| {
            if t.and_utc().timestamp_subsec_micros() == 0 {
                t.format("%Y-%m-%d %H:%M:%S").to_string()
            } else {
                t.format("%Y-%m-%d %H:%M:%S%.6f").to_string()
            }
        };
        let v = match tipe.as_str() {
            "DATE" => row.try_get::<Option<NaiveDate>, _>(i).ok().flatten().map(|d| Value::String(d.to_string())),
            "TIMESTAMP" => row.try_get::<Option<NaiveDateTime>, _>(i).ok().flatten().map(|t| Value::String(teks_waktu(t))),
            "TIMESTAMPTZ" => row
                .try_get::<Option<DateTime<Utc>>, _>(i)
                .ok()
                .flatten()
                .map(|t| Value::String(format!("{}+00:00", teks_waktu(t.naive_utc())))),
            _ => Some(nilai(row, i)),
        };
        m.insert(c.name().to_string(), v.unwrap_or(Value::Null));
    }
    m
}

/// Baris → JSON seperti `_serialize` Flask untuk `audit_log` (tulis manual): tanggal dan waktu
/// dalam `isoformat()` Python, NUMERIC sebagai float (json.dumps), selain itu seperti `nilai`.
pub fn baris_ke_json_iso(row: &PgRow) -> Baris {
    let mut m = Map::with_capacity(row.columns().len());
    for (i, c) in row.columns().iter().enumerate() {
        if row.try_get_raw(i).map(|r| r.is_null()).unwrap_or(true) {
            m.insert(c.name().to_string(), Value::Null);
            continue;
        }
        let tipe = c.type_info().name().to_string();
        let v = match tipe.as_str() {
            "DATE" => row
                .try_get::<NaiveDate, _>(i)
                .ok()
                .map(|d| Value::String(d.format("%Y-%m-%d").to_string())),
            "TIMESTAMP" => row.try_get::<NaiveDateTime, _>(i).ok().map(|t| Value::String(iso_naive(t))),
            "TIMESTAMPTZ" => row
                .try_get::<DateTime<Utc>, _>(i)
                .ok()
                .map(|t| Value::String(format!("{}+00:00", iso_naive(t.naive_utc())))),
            "NUMERIC" => row
                .try_get_unchecked::<NumerikPy, _>(i)
                .ok()
                .and_then(|n| n.0.parse::<f64>().ok())
                .map(Value::from),
            _ => Some(nilai(row, i)),
        };
        m.insert(c.name().to_string(), v.unwrap_or(Value::Null));
    }
    m
}

/// `datetime.isoformat()` Python: mikrodetik dicetak hanya bila tidak nol.
fn iso_naive(t: NaiveDateTime) -> String {
    if t.and_utc().timestamp_subsec_micros() == 0 {
        t.format("%Y-%m-%dT%H:%M:%S").to_string()
    } else {
        t.format("%Y-%m-%dT%H:%M:%S%.6f").to_string()
    }
}

/// Catat galat basis data ke `{folder data}/log/galat-db.log` (desktop: stderr sidecar tidak tersimpan,
/// jadi pesan aslinya hanya bisa dibaca dari berkas ini). Berkas digilir saat > 1 MB.
pub fn catat_galat(teks: &str) {
    use std::io::Write;
    let dir = crate::lokasi::dir_data().join("log");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let f = dir.join("galat-db.log");
    if std::fs::metadata(&f).map(|m| m.len() > 1024 * 1024).unwrap_or(false) {
        let _ = std::fs::rename(&f, dir.join("galat-db.1.log"));
    }
    if let Ok(mut h) = std::fs::OpenOptions::new().create(true).append(true).open(&f) {
        let _ = writeln!(h, "{} {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), teks.replace('\n', " "));
    }
}

pub fn galat_db(e: sqlx::Error) -> ApiError {
    eprintln!("galat DB: {e}");
    catat_galat(&e.to_string());
    // hanya untuk pengembangan lokal: SIPUHH_DEBUG_DB=1 menampilkan pesan asli
    if std::env::var("SIPUHH_DEBUG_DB").as_deref() == Ok("1") {
        return ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("DB: {e}"));
    }
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan pada basis data")
}

/// `query(sql, params)` → daftar baris.
pub async fn semua(pool: &PgPool, q: Query<'_, Postgres, PgArguments>) -> Result<Vec<Baris>, ApiError> {
    let rows = q.fetch_all(pool).await.map_err(galat_db)?;
    Ok(rows.iter().map(baris_ke_json).collect())
}

/// Daftar baris sebagai JSON array.
pub async fn daftar(pool: &PgPool, q: Query<'_, Postgres, PgArguments>) -> Result<Value, ApiError> {
    Ok(Value::Array(semua(pool, q).await?.into_iter().map(Value::Object).collect()))
}

// ── Tulis ─────────────────────────────────────────────────────────────────

/// SQL berparameter teks: `p.ikat(v)` menambah nilai dan mengembalikan `$n`.
/// Semua parameter bertipe teks; SQL meng-cast sendiri (`$1::numeric`) seperti literal psycopg2.
#[derive(Default)]
pub struct Param(pub Vec<Option<String>>);

impl Param {
    pub fn ikat(&mut self, v: Option<String>) -> String {
        self.0.push(v);
        format!("${}", self.0.len())
    }
    pub fn ikat_str(&mut self, v: &str) -> String {
        self.ikat(Some(v.to_string()))
    }
    pub fn kueri<'a>(&'a self, sql: &'a str) -> Query<'a, Postgres, PgArguments> {
        let mut q = sqlx::query(sql);
        for v in &self.0 {
            q = q.bind(v.as_deref());
        }
        q
    }
}

/// Koneksi untuk menulis: `sipuhh.user_id` diset dulu (dibaca trigger audit migrasi 0046),
/// sama dengan `_tandai_pengguna` di `database.py`. Tiap perintah berikutnya autocommit.
pub async fn koneksi_tulis(pool: &PgPool, uid: &str) -> Result<PoolConnection<Postgres>, ApiError> {
    let mut c = pool.acquire().await.map_err(galat_db)?;
    sqlx::query("SELECT set_config('sipuhh.user_id', $1, false)")
        .bind(uid)
        .execute(&mut *c)
        .await
        .map_err(galat_db)?;
    Ok(c)
}

/// Padanan `transaction()`; `sipuhh.user_id` berlaku sampai transaksi selesai.
pub async fn transaksi(pool: &PgPool, uid: &str) -> Result<Transaction<'static, Postgres>, ApiError> {
    let mut tx = pool.begin().await.map_err(galat_db)?;
    sqlx::query("SELECT set_config('sipuhh.user_id', $1, true)")
        .bind(uid)
        .execute(&mut *tx)
        .await
        .map_err(galat_db)?;
    Ok(tx)
}

/// `query(..., one=True)`.
pub async fn satu(c: &mut PgConnection, q: Query<'_, Postgres, PgArguments>) -> Result<Option<Baris>, ApiError> {
    Ok(q.fetch_optional(c).await.map_err(galat_db)?.as_ref().map(baris_ke_json))
}

/// `query(...)` pada koneksi yang sama.
pub async fn semua_di(c: &mut PgConnection, q: Query<'_, Postgres, PgArguments>) -> Result<Vec<Baris>, ApiError> {
    Ok(q.fetch_all(c).await.map_err(galat_db)?.iter().map(baris_ke_json).collect())
}

/// `execute(...)` → rowcount.
pub async fn jalankan(c: &mut PgConnection, q: Query<'_, Postgres, PgArguments>) -> Result<u64, ApiError> {
    Ok(q.execute(c).await.map_err(galat_db)?.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_tanggal_sama_dengan_flask() {
        // flask.json.provider: http_date(date(2026,10,30))
        let d = NaiveDate::from_ymd_opt(2026, 10, 30).unwrap();
        assert_eq!(tanggal_http(d), "Fri, 30 Oct 2026 00:00:00 GMT");
        let t = d.and_hms_micro_opt(7, 5, 9, 123456).unwrap();
        assert_eq!(waktu_http(t), "Fri, 30 Oct 2026 07:05:09 GMT");
    }

    /// Biner NUMERIC Postgres (lihat numeric_send di numeric.c).
    fn biner(weight: i16, neg: bool, dscale: u16, digit: &[u16]) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend((digit.len() as u16).to_be_bytes());
        v.extend(weight.to_be_bytes());
        v.extend((if neg { 0x4000u16 } else { 0 }).to_be_bytes());
        v.extend(dscale.to_be_bytes());
        for d in digit {
            v.extend(d.to_be_bytes());
        }
        v
    }

    #[test]
    fn numerik_sama_dengan_str_decimal_python() {
        let t = |w, n, s, d: &[u16]| numerik_biner_ke_teks(&biner(w, n, s, d)).unwrap();
        // nilai harapan = str(Decimal('<teks postgres>')) di Python
        assert_eq!(t(0, false, 2, &[]), "0.00"); // 0.00 (Postgres tak mengirim digit untuk nol)
        assert_eq!(t(0, false, 0, &[]), "0");
        assert_eq!(t(0, false, 2, &[12, 3000]), "12.30");
        assert_eq!(t(1, false, 4, &[1, 2345, 6789]), "12345.6789");
        assert_eq!(t(-1, false, 4, &[500]), "0.0500");
        assert_eq!(t(0, true, 0, &[5]), "-5");
        assert_eq!(t(2, false, 0, &[1]), "100000000"); // 1 * 10000^2, grup belakang nol tak dikirim
        assert_eq!(t(1, false, 2, &[16, 0]), "160000.00");
        assert_eq!(t(-2, false, 7, &[10]), "1E-7"); // 0.0000001
        assert_eq!(t(0, false, 7, &[]), "0E-7"); // 0.0000000
        assert_eq!(t(-2, false, 6, &[100]), "0.000001");
    }
}

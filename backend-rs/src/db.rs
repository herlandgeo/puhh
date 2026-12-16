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

/// Tanggal/waktu yang bisa diwakili chrono. 'infinity' dan tahun ekstrem membuat dekoder sqlx panik.
fn waktu_wajar(row: &PgRow, i: usize) -> bool {
    use sqlx::{TypeInfo, ValueRef};
    let Ok(raw) = row.try_get_raw(i) else { return true };
    if raw.is_null() || raw.format() == sqlx::postgres::PgValueFormat::Text {
        return true; // format teks: gagal urai = galat biasa, tidak panik
    }
    let tipe = raw.type_info().name().to_string();
    let Ok(b) = raw.as_bytes() else { return true };
    const HARI: i64 = 2_900_000; // ±7.900 tahun dari 2000-01-01
    match (tipe.as_str(), b.len()) {
        ("DATE", 4) => (i32::from_be_bytes([b[0], b[1], b[2], b[3]]) as i64).abs() < HARI,
        ("TIMESTAMP" | "TIMESTAMPTZ", 8) => {
            let us = i64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
            us.unsigned_abs() < (HARI as u64) * 86_400_000_000
        }
        _ => true,
    }
}

fn nilai(row: &PgRow, i: usize) -> Value {
    if !waktu_wajar(row, i) {
        return Value::Null;
    }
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
        // format teks (protokol simple-query, lihat `semua_banyak`): teks Postgres = str(Decimal)
        if v.format() == sqlx::postgres::PgValueFormat::Text {
            return Ok(NumerikPy(<&str as sqlx::Decode<Postgres>>::decode(v)?.to_string()));
        }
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
        if !waktu_wajar(row, i) {
            m.insert(c.name().to_string(), Value::Null);
            continue;
        }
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
        if row.try_get_raw(i).map(|r| r.is_null()).unwrap_or(true) || !waktu_wajar(row, i) {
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

/// Galat jaringan/koneksi (bukan kesalahan kueri): soket diputus server/NAT (os 10054), DNS gagal
/// sesaat (os 11001), baca terpotong ("expected to read … at EOF"), TLS, pool penuh. Kueri yang
/// sama biasanya berhasil bila diulang dengan koneksi baru — lihat `ulang_bila_putus`.
pub fn galat_koneksi(e: &sqlx::Error) -> bool {
    use sqlx::Error as E;
    match e {
        E::Io(_) | E::Tls(_) | E::PoolTimedOut | E::PoolClosed | E::WorkerCrashed => true,
        E::Protocol(m) => m.contains("expected to read") || m.contains("EOF"),
        E::Database(d) => {
            // 08xxx = connection exception; 57P01/57P02/57P03 = server dimatikan/belum siap;
            // XX000 "client_termination"/"(EMAXCONN…)" = batas Supavisor
            let kode = d.code().map(|c| c.to_string()).unwrap_or_default();
            kode.starts_with("08") || kode.starts_with("57P") || d.message().contains("EMAXCONN") || rencana_basi(e)
        }
        _ => false,
    }
}

/// Statement yang di-cache sqlx menjadi basi bila tabelnya diubah DDL (mis. desktop versi baru
/// menambah kolom): Postgres menolak dengan 0A000 "cached plan must not change result type", dan
/// akan terus menolak di koneksi itu. Saat terlihat, semua koneksi yang dibuat SEBELUM saat itu
/// dibuang di `before_acquire` (main.rs) dan GET diulang (`galat_koneksi`) dengan koneksi baru.
static BASI_SEJAK: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

fn rencana_basi(e: &sqlx::Error) -> bool {
    e.as_database_error().is_some_and(|d| {
        d.code().as_deref() == Some("0A000") && d.message().contains("cached plan must not change result type")
    })
}

/// Koneksi berumur `umur` dibuat sebelum rencana basi terakhir terlihat → buang.
pub fn koneksi_basi(umur: std::time::Duration) -> bool {
    BASI_SEJAK.lock().ok().and_then(|g| *g).is_some_and(|t| umur > t.elapsed())
}

/// Header penanda jawaban 503 karena koneksi basis data putus (dibaca `ulang_bila_putus` & frontend).
pub const HEADER_PUTUS: &str = "x-sipuhh-db-putus";

pub fn galat_db(e: sqlx::Error) -> ApiError {
    eprintln!("galat DB: {e}");
    if rencana_basi(&e) {
        if let Ok(mut g) = BASI_SEJAK.lock() {
            *g = Some(std::time::Instant::now());
        }
    }
    // RAISE EXCEPTION aturan bisnis dari trigger kita (mis. LHP wajib Buku Ukur): pesannya untuk pengguna
    if let Some(d) = e.as_database_error().filter(|d| d.code().as_deref() == Some("P0001")) {
        return ApiError::new(StatusCode::BAD_REQUEST, d.message());
    }
    // CHECK basis data (mis. volume negatif): kesalahan isian, bukan gangguan server
    if e.as_database_error().and_then(|d| d.code()).as_deref() == Some("23514") {
        return ApiError::new(StatusCode::BAD_REQUEST, "Ada isian yang nilainya tidak sesuai aturan.");
    }
    catat_galat(&e.to_string());
    // hanya untuk pengembangan lokal: SIPUHH_DEBUG_DB=1 menampilkan pesan asli
    if std::env::var("SIPUHH_DEBUG_DB").as_deref() == Ok("1") {
        return ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, &format!("DB: {e}"));
    }
    if galat_koneksi(&e) {
        let mut g = ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Koneksi ke basis data terputus sesaat. Coba lagi dalam beberapa detik.",
        );
        // pool penuh: mengulang hanya menambah antrean 15 dtk lagi
        g.body["db_putus"] = serde_json::Value::Bool(!matches!(e, sqlx::Error::PoolTimedOut));
        return g;
    }
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan pada basis data")
}

/// Middleware: GET/HEAD yang gagal karena koneksi basis data putus diulang otomatis (maks. 2 kali,
/// jeda 0,4 lalu 1,2 dtk). Aman karena GET tidak menulis. Tulis TIDAK diulang (bisa sudah tersimpan).
pub async fn ulang_bila_putus(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    use axum::http::Method;
    if !matches!(*req.method(), Method::GET | Method::HEAD) || !req.uri().path().starts_with("/api/") {
        return next.run(req).await;
    }
    let (parts, _body) = req.into_parts();
    let salin = |p: &axum::http::request::Parts| {
        let mut r = axum::extract::Request::new(axum::body::Body::empty());
        *r.method_mut() = p.method.clone();
        *r.uri_mut() = p.uri.clone();
        *r.version_mut() = p.version;
        *r.headers_mut() = p.headers.clone();
        *r.extensions_mut() = p.extensions.clone();
        r
    };
    let mut res = next.clone().run(salin(&parts)).await;
    for jeda in [400u64, 1200] {
        if !res.headers().contains_key(HEADER_PUTUS) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(jeda)).await;
        res = next.clone().run(salin(&parts)).await;
    }
    res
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

/// Banyak SELECT TANPA parameter dalam SATU perjalanan ke server (protokol simple-query, pernyataan
/// dipisah `;`). Basis data jauh (0,5–2,5 dtk per perjalanan) → layar ringkasan dengan 14 kueri
/// berurutan turun dari belasan detik ke satu perjalanan. Hasil per pernyataan, format sama dengan
/// `semua_di` (NUMERIC teks, tanggal http_date). JANGAN dipakai untuk SQL yang memuat masukan
/// pengguna mentah — tidak ada pengikatan parameter di sini.
pub async fn semua_banyak(c: &mut PgConnection, sqls: &[&str]) -> Result<Vec<Vec<Baris>>, ApiError> {
    use futures::TryStreamExt;
    use sqlx::Either;
    let gabung = sqls.iter().map(|q| q.trim().trim_end_matches(';')).collect::<Vec<_>>().join(";
");
    let mut hasil: Vec<Vec<Baris>> = vec![Vec::new()];
    let mut aliran = sqlx::raw_sql(&gabung).fetch_many(&mut *c);
    while let Some(x) = aliran.try_next().await.map_err(galat_db)? {
        match x {
            Either::Left(_) => hasil.push(Vec::new()),
            Either::Right(row) => hasil.last_mut().expect("selalu ada").push(baris_ke_json(&row)),
        }
    }
    hasil.truncate(sqls.len());
    if hasil.len() != sqls.len() {
        return Err(galat_db(sqlx::Error::Protocol(format!("semua_banyak: {} hasil untuk {} kueri", hasil.len(), sqls.len()))));
    }
    Ok(hasil)
}

/// Nilai `Param` menjadi literal SQL ber-dollar-quote (`$v$…$v$`): tanpa aturan escape sama sekali,
/// jadi isi pengguna tak bisa keluar dari literal (tag dipilih yang tak muncul di isinya). NULL apa adanya.
fn literal(v: Option<&str>) -> String {
    let Some(v) = v else { return "NULL".into() };
    // tag sah = kemunculan pertamanya di `isi + tag` tepat di akhir (isi tak bisa menutup lebih awal,
    // termasuk isi yang berakhiran "$v")
    let mut n = 0u32;
    loop {
        let tag = if n == 0 { "$v$".to_string() } else { format!("$v{n}$") };
        if format!("{v}{tag}").find(&tag) == Some(v.len()) {
            return format!("{tag}{v}{tag}");
        }
        n += 1;
    }
}

/// SQL ber-placeholder `$n` + `Param` → SQL berliteral (satu kali lintas, isi yang disisipkan tidak
/// dipindai ulang). Hanya untuk `banyak`: protokol simple-query tidak bisa mengikat parameter.
pub fn sisipkan(sql: &str, p: &Param) -> String {
    let b = sql.as_bytes();
    let mut out = String::with_capacity(sql.len() + 64);
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'$' && i + 1 < b.len() && b[i + 1].is_ascii_digit() {
            let mut j = i + 1;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            let n: usize = sql[i + 1..j].parse().unwrap_or(0);
            if n >= 1 && n <= p.0.len() {
                out.push_str(&literal(p.0[n - 1].as_deref()));
                i = j;
                continue;
            }
        }
        let ch = sql[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Banyak SELECT berparameter dalam SATU perjalanan & SATU koneksi (basis data jauh, pool kecil):
/// pengganti `try_join!` paralel yang memakai satu koneksi pool per kueri.
pub async fn banyak(pool: &PgPool, kueri: &[(&str, &Param)]) -> Result<Vec<Vec<Baris>>, ApiError> {
    let sqls: Vec<String> = kueri.iter().map(|(q, p)| sisipkan(q, p)).collect();
    let rujukan: Vec<&str> = sqls.iter().map(String::as_str).collect();
    let mut c = pool.acquire().await.map_err(galat_db)?;
    semua_banyak(&mut c, &rujukan).await
}

/// Bentuk `daftar` (JSON array) dari hasil `banyak`.
pub fn jadi_daftar(v: Vec<Baris>) -> Value {
    Value::Array(v.into_iter().map(Value::Object).collect())
}

/// `execute(...)` → rowcount.
pub async fn jalankan(c: &mut PgConnection, q: Query<'_, Postgres, PgArguments>) -> Result<u64, ApiError> {
    Ok(q.execute(c).await.map_err(galat_db)?.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn galat_koneksi_dikenali() {
        let io = |k| sqlx::Error::Io(std::io::Error::new(k, "x"));
        assert!(galat_koneksi(&io(std::io::ErrorKind::ConnectionReset)));
        assert!(galat_koneksi(&sqlx::Error::Protocol("expected to read 133 bytes, got 110 bytes at EOF".into())));
        assert!(galat_koneksi(&sqlx::Error::PoolTimedOut));
        assert!(!galat_koneksi(&sqlx::Error::RowNotFound));
        assert!(!galat_koneksi(&sqlx::Error::Protocol("unexpected message".into())));
        // pool penuh: 503 tanpa penanda ulang
        let g = galat_db(sqlx::Error::PoolTimedOut);
        assert_eq!(g.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(g.body["db_putus"], false);
        assert_eq!(galat_db(io(std::io::ErrorKind::ConnectionReset)).body["db_putus"], true);
    }

    #[test]
    fn koneksi_sebelum_rencana_basi_dibuang() {
        use std::time::Duration;
        *BASI_SEJAK.lock().unwrap() = Some(std::time::Instant::now() - Duration::from_secs(5));
        assert!(koneksi_basi(Duration::from_secs(60))); // dibuat sebelum basi
        assert!(!koneksi_basi(Duration::from_secs(1))); // dibuat sesudahnya
        *BASI_SEJAK.lock().unwrap() = None;
        assert!(!koneksi_basi(Duration::from_secs(60)));
    }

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

/// Tanggal "hari ini" menurut WITA (UTC+8, Kalimantan Timur), sama dengan SQL
/// `(NOW() AT TIME ZONE 'Asia/Makassar')::date`. Dipakai untuk tanggal bisnis (laporan harian,
/// tahun berjalan, tanggal cetak). Jangan pakai `Local`/`CURRENT_DATE`: jam server HF UTC, desktop jam Windows.
pub fn hari_ini_wita() -> chrono::NaiveDate {
    sekarang_wita().date()
}

/// Jam dinding WITA, hanya untuk teks yang dibaca orang (tanggal cetak, nama batch, waktu sinkron).
/// Kolom `timestamptz` diisi `NOW()` atau `Utc::now()`, bukan ini.
pub fn sekarang_wita() -> chrono::NaiveDateTime {
    wita(chrono::Utc::now())
}

fn wita(utc: chrono::DateTime<chrono::Utc>) -> chrono::NaiveDateTime {
    (utc + chrono::TimeDelta::hours(8)).naive_utc()
}

#[cfg(test)]
mod uji_wita {
    use super::wita;
    use chrono::{NaiveDate, TimeZone, Utc};
    #[test]
    fn pergantian_hari_pukul_16_utc() {
        // 00.00 WITA = 16.00 UTC hari sebelumnya
        let d = |y, m, h| wita(Utc.with_ymd_and_hms(y, m, 1, h, 0, 0).unwrap()).date();
        assert_eq!(d(2026, 3, 15), NaiveDate::from_ymd_opt(2026, 3, 1).unwrap());
        assert_eq!(d(2026, 3, 16), NaiveDate::from_ymd_opt(2026, 3, 2).unwrap());
        // 31 Des 16.00 UTC sudah tahun baru di WITA
        assert_eq!(wita(Utc.with_ymd_and_hms(2025, 12, 31, 16, 0, 0).unwrap()).date(), NaiveDate::from_ymd_opt(2026, 1, 1).unwrap());
    }
}

#[cfg(test)]
mod uji_sisipkan {
    use super::*;

    #[test]
    fn literal_tidak_bisa_keluar() {
        let mut p = Param::default();
        let a = p.ikat_str("x' OR 1=1 --");
        let b = p.ikat(None);
        let c = p.ikat_str("$v$; DROP TABLE t; $v$");
        let q = sisipkan(&format!("SELECT {a}, {b}::text, {c}, $9"), &p);
        assert_eq!(q, "SELECT $v$x' OR 1=1 --$v$, NULL::text, $v1$$v$; DROP TABLE t; $v$$v1$, $9");
        // isi yang memuat "$1" tidak diganti ulang
        let mut p = Param::default();
        let a = p.ikat_str("$1$2");
        assert_eq!(sisipkan(&format!("SELECT {a}"), &p), "SELECT $v$$1$2$v$");
        // isi berakhiran "$v" akan menutup "$v$" terlalu awal → tag lain
        let mut p = Param::default();
        let a = p.ikat_str("x$v");
        assert_eq!(sisipkan(&format!("SELECT {a}"), &p), "SELECT $v1$x$v$v1$");
        // $10 bukan $1 + "0"
        let mut p = Param::default();
        for i in 1..=10 {
            p.ikat_str(&i.to_string());
        }
        assert_eq!(sisipkan("$10,$1", &p), "$v$10$v$,$v$1$v$");
    }
}

/// Akun basis data terbatas (`puhh_desktop`, aktivasi perangkat) tidak boleh mengubah struktur:
/// tabel/kolom/trigger dipasang oleh server (HF) dan komputer pembangun yang tersambung sebagai pemilik.
static SKEMA_SERVER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn skema_dikelola_server() -> bool {
    SKEMA_SERVER.load(std::sync::atomic::Ordering::Relaxed)
}

/// Dipanggil sekali saat mulai, dari nama akun di `DATABASE_URL` (pooler Supabase: `puhh_desktop.<ref>`).
pub fn atur_akun_db(user: &str) {
    SKEMA_SERVER.store(user.starts_with("puhh_desktop"), std::sync::atomic::Ordering::Relaxed);
}

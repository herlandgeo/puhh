//! Query editor superadmin — padanan `run_query` & `export_query` di `routes/admin.py`.
//!
//! Lapis penjaga sama dengan Flask: hanya satu `SELECT`, kata kunci terlarang ditolak (lapis
//! pertama), lalu dijalankan dalam transaksi `READ ONLY` + `statement_timeout` 15 detik
//! (penjaga sungguhan). Transaksi selalu di-rollback.

use crate::auth::AppState;
use crate::db::{self, Baris};
use crate::guard::{ApiError, AuthUser};
use crate::industri::cd_lampiran;
use crate::industri_xlsx::{simpan, F, MIME_XLSX};
use crate::py::{galat_500, int_py, str_py, Badan};
use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Timelike, Utc};
use rust_xlsxwriter::{ExcelDateTime, Format, FormatAlign, Workbook, XlsxError};
use serde_json::{json, Map, Value};
use sqlx::{postgres::PgRow, Column, Row, TypeInfo, ValueRef};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/admin/query", post(jalankan))
        .route("/api/admin/query/export", post(ekspor))
}

type Hasil = Result<Response, ApiError>;

pub(crate) const BATAS_WAKTU_MS: u32 = 15000;

/// `_FORBIDDEN`: kata utuh, tanpa membedakan huruf besar/kecil.
const TERLARANG: [&str; 45] = [
    "INSERT", "UPDATE", "DELETE", "DROP", "TRUNCATE", "ALTER", "CREATE", "GRANT", "REVOKE", "EXEC", "EXECUTE",
    "COPY", "VACUUM", "ANALYZE", "REINDEX", "CLUSTER", "COMMENT", "RULE", "TRIGGER", "FUNCTION", "PROCEDURE",
    "SEQUENCE", "SCHEMA", "DATABASE", "ROLE", "USER", "INDEX", "VIEW", "MATERIALIZED",
    "INTO", "LOCK", "SET", "DO", "CALL", "LISTEN", "NOTIFY", "PREPARE", "DEALLOCATE",
    "PG_TERMINATE_BACKEND", "PG_CANCEL_BACKEND", "PG_LS_DIR", "PG_RELOAD_CONF", "SET_CONFIG", "NEXTVAL", "SETVAL",
];
/// Pola berawalan: `PG_SLEEP\w*`, `PG_ADVISORY\w*`, `DBLINK\w*` (boleh tanpa ekor) dan
/// `PG_READ_\w+`, `LO_\w+` (wajib berekor).
const AWALAN_BOLEH_KOSONG: [&str; 4] = ["PG_SLEEP", "PG_ADVISORY", "PG_TRY_ADVISORY", "DBLINK"];
const AWALAN_BEREKOR: [&str; 2] = ["PG_READ_", "LO_"];

/// Kata (`\w+` Python) dalam teks, huruf besar. `\bKATA\b` cocok ⇔ salah satu kata sama persis.
pub(crate) fn kata(s: &str) -> impl Iterator<Item = String> + '_ {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|k| !k.is_empty()).map(str::to_uppercase)
}

fn terlarang(s: &str) -> bool {
    kata(s).any(|k| {
        TERLARANG.contains(&k.as_str())
            || AWALAN_BOLEH_KOSONG.iter().any(|a| k.starts_with(a))
            || AWALAN_BEREKOR.iter().any(|a| k.starts_with(a) && k.len() > a.len())
    })
}

fn ada_limit(s: &str) -> bool {
    kata(s).any(|k| k == "LIMIT")
}

/// `_safe_sql`.
pub(crate) fn periksa(sql: &str) -> Option<&'static str> {
    let s = sql.trim();
    if s.is_empty() {
        return Some("Query kosong");
    }
    if kata(s).next().as_deref() != Some("SELECT") || !s.chars().next().is_some_and(char::is_alphabetic) {
        return Some("Hanya SELECT yang diizinkan");
    }
    if s.contains(';') {
        return Some("Hanya satu perintah yang diizinkan (tanpa titik koma di tengah)");
    }
    if terlarang(s) {
        return Some("Query mengandung kata kunci terlarang");
    }
    None
}

/// `_bersihkan_sql`.
pub(crate) fn bersihkan(sql: &str) -> String {
    sql.trim().trim_end_matches(';').trim_end().to_string()
}

fn salah(msg: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, msg)
}

/// `(d.get("sql") or "")` lalu `.strip()` — nilai bukan teks yang "benar" → AttributeError (500).
fn ambil_sql(d: &Map<String, Value>) -> Result<String, ApiError> {
    match d.get("sql") {
        Some(Value::String(s)) => Ok(bersihkan(s)),
        v if !crate::py::benar(v) => Ok(String::new()),
        _ => Err(galat_500()),
    }
}

/// `max(1, min(int(d.get("limit", bawaan)), atas))`.
fn ambil_limit(d: &Map<String, Value>, bawaan: i64, atas: i64) -> Result<i64, ApiError> {
    let n = match d.get("limit") {
        None => bawaan,
        v => int_py(v).ok_or_else(|| salah("Batas baris harus berupa angka"))?,
    };
    Ok(n.clamp(1, atas))
}

/// Validasi + tambah LIMIT → SQL final.
fn siapkan(d: &Map<String, Value>, bawaan: i64, atas: i64) -> Result<String, ApiError> {
    let sql = ambil_sql(d)?;
    let limit = ambil_limit(d, bawaan, atas)?;
    if let Some(e) = periksa(&sql) {
        return Err(salah(e));
    }
    Ok(if ada_limit(&sql) { sql } else { format!("{sql} LIMIT {limit}") })
}

/// `_pesan_query`: pesan utama Postgres untuk superadmin, atau pesan batas waktu.
pub(crate) fn pesan(e: &sqlx::Error) -> String {
    if let Some(d) = e.as_database_error() {
        if d.code().as_deref() == Some("57014") {
            return format!("Query dihentikan: melewati batas {} detik.", BATAS_WAKTU_MS / 1000);
        }
        return d.message().to_string();
    }
    crate::galat::ramah_sqlx(e)
}

/// Pagar baris di sisi basis data: SQL dibungkus `SELECT * FROM (…) LIMIT n`, jadi hanya `n`
/// baris yang dikirim walau SQL asli memuat kata `LIMIT` di subkueri (tak ada batas luar).
pub(crate) fn bungkus_batas(sql: &str, maks: u32) -> String {
    format!("SELECT * FROM ({sql}\n) AS _q LIMIT {maks}")
}

async fn baca_di(c: &mut sqlx::PgConnection, sql: &str, maks: u32) -> Result<Vec<PgRow>, sqlx::Error> {
    sqlx::query("SET TRANSACTION READ ONLY").execute(&mut *c).await?;
    sqlx::query("SELECT set_config('statement_timeout', $1, true)")
        .bind(BATAS_WAKTU_MS.to_string())
        .execute(&mut *c)
        .await?;
    let kueri = bungkus_batas(sql, maks);
    sqlx::query(&kueri).persistent(false).fetch_all(&mut *c).await
}

/// `_jalankan_baca_saja`.
async fn baca_saja(s: &AppState, sql: &str, maks: u32) -> Result<Vec<PgRow>, ApiError> {
    let mut tx = s.pool.begin().await.map_err(db::galat_db)?;
    let hasil = baca_di(&mut tx, sql, maks).await;
    let _ = tx.rollback().await;
    hasil.map_err(|e| salah(&pesan(&e)))
}

async fn jalankan(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let sql = siapkan(&d, 5000, 10000)?;
    const MAKS_LAYAR: u32 = 10_000;
    let mentah = baca_saja(&s, &sql, MAKS_LAYAR).await?;
    // baris tepat sebanyak batas = kemungkinan besar masih ada sisanya: beri tahu layar
    let dipotong = mentah.len() >= MAKS_LAYAR as usize;
    let rows: Vec<Baris> = mentah.iter().map(db::baris_ke_json).collect();
    Ok(Json(json!({ "ok": true, "count": rows.len(), "rows": rows, "sql": sql, "dipotong": dipotong })).into_response())
}

/// Nama kolom unik menurut urutan pertama muncul (`rows[0].keys()` dari RealDictCursor).
pub(crate) fn nama_kolom(row: &PgRow) -> Vec<(String, usize)> {
    let mut out: Vec<(String, usize)> = Vec::new();
    for (i, c) in row.columns().iter().enumerate() {
        match out.iter_mut().find(|(n, _)| n == c.name()) {
            Some(x) => x.1 = i, // nilai terakhir menang, posisi pertama
            None => out.push((c.name().to_string(), i)),
        }
    }
    out
}

async fn ekspor(u: AuthUser, State(s): State<AppState>, Badan(d): Badan) -> Hasil {
    u.butuh_role("superadmin")?;
    let sql = siapkan(&d, 50000, 50000)?;
    let rows = baca_saja(&s, &sql, 50000).await?;
    if d.get("format").and_then(Value::as_str) == Some("csv") {
        return Ok((
            [
                (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
                (header::CONTENT_DISPOSITION, "attachment; filename=query_result.csv"),
            ],
            csv(&rows),
        )
            .into_response());
    }
    let isi = xlsx(&rows).map_err(|e| {
        eprintln!("Galat Excel: {e}");
        galat_500()
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, MIME_XLSX.to_string()),
            (header::CONTENT_DISPOSITION, cd_lampiran("PUHH_Query_Result.xlsx")),
        ],
        isi,
    )
        .into_response())
}

/// `csv.writer` Python (QUOTE_MINIMAL, `\r\n`), badan `utf-8-sig`.
fn sel_csv(t: &str, tunggal: bool) -> String {
    if t.contains([',', '"', '\r', '\n']) || (tunggal && t.is_empty()) {
        format!("\"{}\"", t.replace('"', "\"\""))
    } else {
        t.to_string()
    }
}

/// Nilai baris sebagai `str(v)` Python (`None` untuk NULL) menurut daftar kolom `kol`.
/// Kolom bernama ganda: Map menyimpan nilai terakhir, seperti dict RealDictCursor.
pub(crate) fn teks_py(r: &PgRow, kol: &[(String, usize)]) -> Vec<Option<String>> {
    let m = db::baris_ke_json_str_py(r);
    kol.iter()
        .map(|(n, i)| match m.get(n) {
            None | Some(Value::Null) => None,
            Some(v) => Some(json_urut(r, *i).unwrap_or_else(|| str_py(v))),
        })
        .collect()
}

/// Isi `csv.writer` Python (tanpa BOM); kosong bila tidak ada baris.
pub(crate) fn csv_teks(rows: &[PgRow]) -> String {
    csv_bagian(rows, true)
}

/// CSV untuk sebagian baris (dipakai backup yang membaca per bagian). `kepala`: tulis baris judul.
pub(crate) fn csv_bagian(rows: &[PgRow], kepala: bool) -> String {
    let mut o = String::new();
    let Some(pertama) = rows.first() else { return o };
    let kol = nama_kolom(pertama);
    let tunggal = kol.len() == 1;
    let baris = |sel: Vec<String>| sel.iter().map(|t| sel_csv(t, tunggal)).collect::<Vec<_>>().join(",") + "\r\n";
    if kepala {
        o.push_str(&baris(kol.iter().map(|(n, _)| n.clone()).collect()));
    }
    for r in rows {
        o.push_str(&baris(teks_py(r, &kol).into_iter().map(Option::unwrap_or_default).collect()));
    }
    o
}

pub(crate) fn csv(rows: &[PgRow]) -> Vec<u8> {
    format!("\u{feff}{}", csv_teks(rows)).into_bytes()
}

/// Kolom JSON/JSONB → `str()` Python dengan urutan kunci seperti yang dikirim Postgres
/// (psycopg2 `json.loads`), bukan urutan abjad `serde_json::Map`.
fn json_urut(r: &PgRow, i: usize) -> Option<String> {
    let raw = r.try_get_raw(i).ok()?;
    let tipe = raw.type_info().name().to_string();
    let b = raw.as_bytes().ok()?;
    let teks = match tipe.as_str() {
        "JSONB" => b.get(1..)?, // byte pertama = versi format biner
        "JSON" => b,
        _ => return None,
    };
    serde_json::from_slice::<crate::template::Urut>(teks).ok().map(|u| u.str_py())
}

fn waktu_excel(t: NaiveDateTime) -> Result<ExcelDateTime, XlsxError> {
    let d = t.date();
    ExcelDateTime::from_ymd(d.year() as u16, d.month() as u8, d.day() as u8)?.and_hms(
        t.hour() as u16,
        t.minute() as u8,
        f64::from(t.second()) + f64::from(t.nanosecond() / 1000) / 1e6,
    )
}

/// openpyxl: angka/Decimal → angka, date `yyyy-mm-dd`, datetime `yyyy-mm-dd h:mm:ss`, teks apa adanya.
fn xlsx(rows: &[PgRow]) -> Result<Vec<u8>, XlsxError> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Query Result")?;
    isi_lembar(ws, rows)?;
    simpan(wb)
}

/// Hasil SELECT ke satu lembar (judul kolom di baris 1, tipe angka/tanggal dipertahankan).
pub(crate) fn isi_lembar(ws: &mut rust_xlsxwriter::Worksheet, rows: &[PgRow]) -> Result<(), XlsxError> {
    if let Some(pertama) = rows.first() {
        let kol = nama_kolom(pertama);
        let kepala = F::lap("DIN Light", 10.0).tebal().latar(0x0D7A6E).warna(0xFFFFFF).rata(FormatAlign::Center).format();
        let dasar = Format::new().set_font_name("Calibri").set_font_size(11);
        let f_tgl = dasar.clone().set_num_format("yyyy-mm-dd");
        let f_waktu = dasar.clone().set_num_format("yyyy-mm-dd h:mm:ss");
        for (ci, (n, _)) in kol.iter().enumerate() {
            ws.write_string_with_format(0, ci as u16, n, &kepala)?;
            ws.set_column_width(ci as u16, (n.chars().count() + 4).clamp(12, 40) as f64)?;
        }
        for (ri, r) in rows.iter().enumerate() {
            let m = db::baris_ke_json(r);
            let rr = ri as u32 + 1;
            for (ci, (n, i)) in kol.iter().enumerate() {
                let c = ci as u16;
                let i = *i;
                if r.try_get_raw(i).map(|v| v.is_null()).unwrap_or(true) {
                    continue;
                }
                match r.columns()[i].type_info().name() {
                    "DATE" => {
                        if let Ok(d) = r.try_get::<NaiveDate, _>(i) {
                            ws.write_datetime_with_format(rr, c, waktu_excel(d.and_hms_opt(0, 0, 0).unwrap())?, &f_tgl)?;
                        }
                        continue;
                    }
                    "TIMESTAMP" => {
                        if let Ok(t) = r.try_get::<NaiveDateTime, _>(i) {
                            ws.write_datetime_with_format(rr, c, waktu_excel(t)?, &f_waktu)?;
                        }
                        continue;
                    }
                    "TIMESTAMPTZ" => {
                        if let Ok(t) = r.try_get::<DateTime<Utc>, _>(i) {
                            ws.write_datetime_with_format(rr, c, waktu_excel(t.naive_utc())?, &f_waktu)?;
                        }
                        continue;
                    }
                    _ => {}
                }
                let v = m.get(n).cloned().unwrap_or(Value::Null);
                let numerik = r.columns()[i].type_info().name() == "NUMERIC";
                match v {
                    Value::Null => {}
                    Value::Bool(b) => {
                        ws.write_boolean_with_format(rr, c, b, &dasar)?;
                    }
                    Value::Number(x) => {
                        ws.write_number_with_format(rr, c, x.as_f64().unwrap_or(0.0), &dasar)?;
                    }
                    Value::String(t) if numerik => match t.parse::<f64>() {
                        Ok(x) => {
                            ws.write_number_with_format(rr, c, x, &dasar)?;
                        }
                        Err(_) => {
                            ws.write_string_with_format(rr, c, &t, &dasar)?;
                        }
                    },
                    Value::String(t) => {
                        ws.write_string_with_format(rr, c, &t, &dasar)?;
                    }
                    other => {
                        ws.write_string_with_format(rr, c, &str_py(&other), &dasar)?;
                    }
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn penjaga_sql() {
        assert_eq!(periksa("  "), Some("Query kosong"));
        assert_eq!(periksa("WITH x AS (SELECT 1) SELECT * FROM x"), Some("Hanya SELECT yang diizinkan"));
        assert_eq!(periksa("SELECTX 1"), Some("Hanya SELECT yang diizinkan"));
        assert_eq!(periksa("select 1; select 2"), Some("Hanya satu perintah yang diizinkan (tanpa titik koma di tengah)"));
        assert_eq!(periksa("select * from t_lhc into x"), Some("Query mengandung kata kunci terlarang"));
        assert_eq!(periksa("select pg_sleep(1)"), Some("Query mengandung kata kunci terlarang"));
        assert_eq!(periksa("select pg_read_file('x')"), Some("Query mengandung kata kunci terlarang"));
        assert_eq!(periksa("select lo_ from t"), None); // LO_\w+ butuh ekor
        assert_eq!(periksa("select updated_at, user_id from m_user"), None);
        assert_eq!(periksa("SELECT * FROM t_lhc"), None);
        assert!(ada_limit("select 1 limit 5"));
        assert!(!ada_limit("select limit_x from t"));
        assert_eq!(bersihkan("  select 1 ;; "), "select 1");
    }

    #[test]
    fn kutip_csv() {
        assert_eq!(sel_csv("a,b", false), "\"a,b\"");
        assert_eq!(sel_csv("x\"y", false), "\"x\"\"y\"");
        assert_eq!(sel_csv("", true), "\"\"");
        assert_eq!(sel_csv("", false), "");
    }

    #[test]
    fn bungkus_batas_selalu_memasang_limit_luar() {
        // LIMIT di subkueri tak boleh mematikan batas luar
        let q = bungkus_batas("SELECT * FROM t WHERE x IN (SELECT x FROM u LIMIT 5)", 100);
        assert!(q.starts_with("SELECT * FROM (SELECT * FROM t"));
        assert!(q.ends_with(") AS _q LIMIT 100"));
    }
}


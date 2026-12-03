//! Semantik Python yang dipakai route Flask atas nilai JSON (`request.get_json()`),
//! supaya validasi & nilai yang masuk ke SQL sama persis.
//!
//! Prinsip: parameter SQL selalu dikirim sebagai TEKS (atau NULL) dan di-cast di SQL
//! (`$1::numeric`, `$1::text::status_aktif`), meniru psycopg2 yang menyisipkan literal.

use crate::guard::ApiError;
use axum::{
    body::Bytes,
    extract::{FromRequest, Request},
    http::StatusCode,
};
use serde_json::{Map, Value};
use std::collections::HashMap;

/// Isi daftar terbanyak dalam satu badan JSON.
pub const MAKS_DAFTAR: usize = 10_000;
/// Isi daftar terbanyak untuk pencarian yang menanyai basis data per ID.
pub const MAKS_ID: usize = 3_000;

/// Badan permintaan JSON = `request.get_json() or {}` (bukan objek / rusak → `{}`).
pub struct Badan(pub Map<String, Value>);

impl<S: Send + Sync> FromRequest<S> for Badan {
    type Rejection = ApiError;
    async fn from_request(req: Request, s: &S) -> Result<Self, Self::Rejection> {
        let b = Bytes::from_request(req, s).await.unwrap_or_default();
        let m = match serde_json::from_slice::<Value>(&b) {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        };
        // banyak handler mengolah daftar ini satu per satu
        if m.values().any(|v| v.as_array().is_some_and(|a| a.len() > MAKS_DAFTAR)) {
            return Err(ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, &format!("Maksimal {MAKS_DAFTAR} baris sekali kirim")));
        }
        Ok(Badan(m))
    }
}

/// `bool(v)` Python.
pub fn benar(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

/// `repr(float)` Python: bilangan bulat tetap bertitik (`1.0`).
pub fn repr_float(f: f64) -> String {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e16 {
        format!("{f:.1}")
    } else if f.is_nan() {
        "nan".into()
    } else if f.is_infinite() {
        if f > 0.0 { "inf".into() } else { "-inf".into() }
    } else {
        format!("{f}")
    }
}

fn angka_teks(n: &serde_json::Number) -> String {
    if n.is_f64() {
        repr_float(n.as_f64().unwrap_or(0.0))
    } else {
        n.to_string()
    }
}

/// `str(v)` Python.
pub fn str_py(v: &Value) -> String {
    match v {
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        Value::Number(n) => angka_teks(n),
        Value::String(s) => s.clone(),
        other => repr_py(other),
    }
}

/// `repr(str)` Python: tanda kutip tunggal kecuali ada `'` tanpa `"`.
fn repr_teks(s: &str) -> String {
    let tunggal = '\'';
    let kutip = if s.contains(tunggal) && !s.contains('"') { '"' } else { tunggal };
    let mut o = String::new();
    o.push(kutip);
    for c in s.chars() {
        match c {
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if c == kutip => {
                o.push('\\');
                o.push(c);
            }
            c if (c as u32) < 0x20 || c as u32 == 0x7f => o.push_str(&format!("\\x{:02x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push(kutip);
    o
}

/// `repr(v)` Python untuk nilai JSON (list/dict dalam `str()` memakai repr isinya).
pub fn repr_py(v: &Value) -> String {
    match v {
        Value::String(s) => repr_teks(s),
        Value::Array(a) => format!("[{}]", a.iter().map(repr_py).collect::<Vec<_>>().join(", ")),
        Value::Object(m) => format!(
            "{{{}}}",
            m.iter().map(|(k, w)| format!("{}: {}", repr_teks(k), repr_py(w))).collect::<Vec<_>>().join(", ")
        ),
        x => str_py(x),
    }
}

/// Nilai yang dikirim psycopg2 untuk `v` (None → NULL, True → `true`, angka apa adanya).
pub fn sql(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::Null => None,
        Value::Bool(b) => Some(b.to_string()),
        Value::Number(n) => Some(angka_teks(n)),
        Value::String(s) => Some(s.clone()),
        other => Some(other.to_string()),
    }
}

/// `(d.get(k) or "").strip()`.
pub fn teks_strip(d: &Map<String, Value>, k: &str) -> String {
    let v = d.get(k);
    if !benar(v) {
        return String::new();
    }
    str_py(v.unwrap()).trim().to_string()
}

/// `(d.get(k) or "").strip() or None`.
pub fn teks_atau_none(d: &Map<String, Value>, k: &str) -> Option<String> {
    Some(teks_strip(d, k)).filter(|s| !s.is_empty())
}

/// `int(v)` Python; None bila Python melempar galat.
pub fn int_py(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Bool(b) => Some(*b as i64),
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f.trunc() as i64)),
        Value::String(s) => s.trim().replace('_', "").parse().ok(),
        _ => None,
    }
}

/// `float(v)` Python; None bila Python melempar galat.
///
/// Beda disengaja dengan Python: "nan"/"inf" ditolak. NaN lolos semua perbandingan batas (stok, volume)
/// dan meracuni setiap SUM laporan.
pub fn float_py(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Bool(b) => Some(*b as i64 as f64),
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().replace('_', "").parse().ok(),
        _ => None,
    }
    .filter(|x| x.is_finite())
}

/// Galat yang di Flask berupa exception tak tertangkap (halaman 500 bawaan).
pub fn galat_500() -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan pada server")
}

/// `int(request.args.get(k, bawaan))` — teks bukan bilangan bulat → ValueError (500).
pub fn arg_int(a: &HashMap<String, String>, k: &str, bawaan: i64) -> Result<i64, ApiError> {
    match a.get(k) {
        None => Ok(bawaan),
        Some(s) => int_py(Some(&Value::String(s.clone()))).ok_or_else(galat_500),
    }
}

/// `request.args.get(k, "")`.
pub fn arg<'a>(a: &'a HashMap<String, String>, k: &str) -> &'a str {
    a.get(k).map(String::as_str).unwrap_or("")
}

/// `round(x, 2)` Python: dibulatkan dari nilai biner persisnya, seri → genap (Rust `{:.2}` sama).
pub fn bulat2(x: f64) -> f64 {
    format!("{x:.2}").parse().unwrap_or(x)
}

/// `d.get(k) is not None` → nilainya.
pub fn ada<'a>(d: &'a Map<String, Value>, k: &str) -> Option<&'a Value> {
    d.get(k).filter(|v| !v.is_null())
}

/// `(v or "").strip()`: nilai "benar" bukan teks → AttributeError (500).
pub fn strip_atau_kosong(v: Option<&Value>) -> Result<String, ApiError> {
    match v {
        v if !benar(v) => Ok(String::new()),
        Some(Value::String(t)) => Ok(t.trim().to_string()),
        _ => Err(galat_500()),
    }
}

/// `v in (None, "")`.
pub fn kosong(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::Null)) || matches!(v, Some(Value::String(s)) if s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn semantik_python() {
        assert_eq!(repr_float(1.0), "1.0");
        assert_eq!(repr_float(12.5), "12.5");
        assert_eq!(repr_float(0.1), "0.1");
        assert_eq!(str_py(&json!(null)), "None");
        assert_eq!(str_py(&json!(5)), "5");
        assert_eq!(str_py(&json!(5.0)), "5.0");
        assert_eq!(int_py(Some(&json!("2025"))), Some(2025));
        assert_eq!(int_py(Some(&json!(" 07 "))), Some(7));
        assert_eq!(int_py(Some(&json!(2025.9))), Some(2025));
        assert_eq!(int_py(Some(&json!("2025.0"))), None);
        assert_eq!(int_py(Some(&json!(null))), None);
        assert_eq!(float_py(Some(&json!("1,5"))), None);
        for x in ["nan", "NaN", "inf", "-Infinity", "1e999"] {
            assert_eq!(float_py(Some(&json!(x))), None, "{x}");
        }
        assert_eq!(float_py(Some(&json!(" 1.5 "))), Some(1.5));
        assert!(!benar(Some(&json!(0))));
        assert!(!benar(Some(&json!(""))));
        assert!(benar(Some(&json!("0"))));
        assert_eq!(sql(Some(&json!(true))).as_deref(), Some("true"));
        // round(x, 2) Python
        assert_eq!(bulat2(2.675), 2.67); // biner 2.67499999...
        assert_eq!(bulat2(0.125), 0.12); // seri → genap
        assert_eq!(bulat2(1.005), 1.0);
        assert_eq!(bulat2(12.345678), 12.35);
        assert_eq!(strip_atau_kosong(Some(&json!("  a "))).unwrap(), "a");
        assert!(strip_atau_kosong(Some(&json!(5))).is_err());
        assert_eq!(strip_atau_kosong(None).unwrap(), "");
        assert_eq!(sql(Some(&json!(null))), None);
    }
}

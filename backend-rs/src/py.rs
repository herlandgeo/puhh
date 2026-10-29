//! Semantik Python yang dipakai route Flask atas nilai JSON (`request.get_json()`),
//! supaya validasi & nilai yang masuk ke SQL sama persis.
//!
//! Prinsip: parameter SQL selalu dikirim sebagai TEKS (atau NULL) dan di-cast di SQL
//! (`$1::numeric`, `$1::text::status_aktif`), meniru psycopg2 yang menyisipkan literal.

use axum::{
    body::Bytes,
    extract::{FromRequest, Request},
};
use serde_json::{Map, Value};

/// Badan permintaan JSON = `request.get_json() or {}` (bukan objek / rusak → `{}`).
pub struct Badan(pub Map<String, Value>);

impl<S: Send + Sync> FromRequest<S> for Badan {
    type Rejection = std::convert::Infallible;
    async fn from_request(req: Request, s: &S) -> Result<Self, Self::Rejection> {
        let b = Bytes::from_request(req, s).await.unwrap_or_default();
        Ok(Badan(match serde_json::from_slice::<Value>(&b) {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        }))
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
        other => other.to_string(),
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
pub fn float_py(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Bool(b) => Some(*b as i64 as f64),
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().replace('_', "").parse().ok(),
        _ => None,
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
        assert_eq!(float_py(Some(&json!(" 1.5 "))), Some(1.5));
        assert!(!benar(Some(&json!(0))));
        assert!(!benar(Some(&json!(""))));
        assert!(benar(Some(&json!("0"))));
        assert_eq!(sql(Some(&json!(true))).as_deref(), Some("true"));
        assert_eq!(sql(Some(&json!(null))), None);
    }
}

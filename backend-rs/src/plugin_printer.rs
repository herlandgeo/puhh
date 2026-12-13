//! Layanan plugin `printer`: meneruskan ZPL ke Zebra Browser Print yang berjalan di komputer ini.
//!
//! Plugin terkurung (CSP `connect-src 'none'`) sehingga tak bisa memanggil Browser Print sendiri;
//! server sidecar desktop berjalan di laptop operator yang sama, jadi dialah yang memanggilnya.
//! Server web (HF) tidak punya printer pengguna → ditolak. Alamat tetap 127.0.0.1:9100, plugin
//! tidak bisa mengarahkannya ke host lain.
use crate::guard::ApiError;
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::{sync::OnceLock, time::Duration};

const BROWSER_PRINT: &str = "http://127.0.0.1:9100";
const MAKS_ZPL: usize = 4 * 1024 * 1024;

fn klien() -> &'static reqwest::Client {
    static K: OnceLock<reqwest::Client> = OnceLock::new();
    K.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("klien http"))
}

fn galat(kode: StatusCode, pesan: &str) -> ApiError {
    ApiError::new(kode, pesan)
}

fn tak_terjangkau(e: reqwest::Error) -> ApiError {
    galat(
        StatusCode::SERVICE_UNAVAILABLE,
        &format!("Browser Print tidak menjawab di {BROWSER_PRINT} ({e}). Pastikan aplikasi Zebra Browser Print berjalan di laptop ini."),
    )
}

async fn minta(rq: reqwest::RequestBuilder) -> Result<String, ApiError> {
    let r = rq.send().await.map_err(tak_terjangkau)?;
    let kode = r.status();
    let teks = r.text().await.map_err(tak_terjangkau)?;
    if !kode.is_success() {
        return Err(galat(StatusCode::BAD_GATEWAY, &format!("Browser Print menjawab HTTP {}: {}", kode.as_u16(), teks.chars().take(200).collect::<String>())));
    }
    Ok(teks)
}

fn kirim(jalur: &str, badan: &Value) -> reqwest::RequestBuilder {
    // Browser Print membaca JSON dari badan text/plain (sama dengan SDK resminya)
    klien().post(format!("{BROWSER_PRINT}{jalur}")).header("Content-Type", "text/plain;charset=UTF-8").body(badan.to_string())
}

/// Printer harus objek perangkat dari `printer.daftar` (punya `uid`).
fn perangkat(arg: &Value) -> Result<Value, ApiError> {
    let d = arg.get("device").filter(|d| d.get("uid").and_then(Value::as_str).is_some_and(|u| !u.is_empty()));
    d.cloned().ok_or_else(|| galat(StatusCode::BAD_REQUEST, "Printer belum dipilih (device.uid wajib)"))
}

fn json_atau_null(t: &str) -> Value {
    serde_json::from_str(t.trim()).unwrap_or(Value::Null)
}

pub async fn panggil(metode: &str, arg: &Value) -> Result<Value, ApiError> {
    if !crate::sistem::desktop() {
        return Err(galat(
            StatusCode::NOT_FOUND,
            "Cetak langsung hanya tersedia di aplikasi desktop PUHH&IN yang terpasang di laptop yang tersambung ke printer.",
        ));
    }
    Ok(match metode {
        "printer.daftar" => {
            let ada = minta(klien().get(format!("{BROWSER_PRINT}/available"))).await?;
            let bawaan = minta(klien().get(format!("{BROWSER_PRINT}/default?type=printer"))).await.unwrap_or_default();
            json!({ "printer": json_atau_null(&ada).get("printer").cloned().unwrap_or(json!([])), "bawaan": json_atau_null(&bawaan) })
        }
        "printer.kirim" => {
            let device = perangkat(arg)?;
            let data = arg.get("data").and_then(Value::as_str).filter(|d| !d.trim().is_empty());
            let data = data.ok_or_else(|| galat(StatusCode::BAD_REQUEST, "ZPL kosong"))?;
            if data.len() > MAKS_ZPL {
                return Err(galat(StatusCode::BAD_REQUEST, "ZPL maks. 4 MB sekali kirim; pecah cetak massal jadi beberapa bagian"));
            }
            minta(kirim("/write", &json!({ "device": device, "data": data }))).await?;
            json!({ "terkirim": true })
        }
        "printer.baca" => {
            let device = perangkat(arg)?;
            json!({ "teks": minta(kirim("/read", &json!({ "device": device }))).await? })
        }
        _ => return Err(galat(StatusCode::NOT_FOUND, &format!("Metode '{metode}' tidak dikenal"))),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn printer_perangkat_wajib_uid() {
        assert!(perangkat(&json!({})).is_err());
        assert!(perangkat(&json!({ "device": { "uid": "" } })).is_err());
        assert_eq!(perangkat(&json!({ "device": { "uid": "USB1", "name": "ZT411" } })).unwrap()["name"], "ZT411");
    }
}

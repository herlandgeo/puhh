//! Padanan `catat_aktivitas` (`utils/audit_helper.py`, dipasang `after_request` di `app.py`):
//! setiap permintaan tulis yang BERHASIL dan dilayani Rust dicatat ke `audit_log`
//! (`tabel='api'`).

use crate::auth::AppState;
use crate::guard::autentikasi;
use crate::jwt::TokenKind;
use crate::py::str_py;
use axum::{
    body::{to_bytes, Body},
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, Method},
    middleware::Next,
    response::Response,
};
use serde_json::{json, Map, Value};
use std::net::SocketAddr;

/// Kunci yang DITAMBAHKAN handler ke badan JSON permintaan. Di Flask ringkasan aktivitas dibuat
/// sesudah view berjalan dan membaca objek `request.get_json()` yang sama (sudah dimutasi view),
/// sehingga kunci hasil hitungan (mis. `volume_m3`, `vol_gr` pada PUT LHP) ikut tercatat.
/// Handler Rust menyertakannya lewat `res.extensions_mut().insert(KolomTambahan(..))`.
#[derive(Clone, Default)]
pub struct KolomTambahan(pub Vec<String>);

const LEWATI: [&str; 13] = [
    "/api/auth/forget-device", // tanpa login: jangan biarkan orang luar menulis audit_log
    "/api/auth/login", "/api/auth/refresh", "/api/auth/logout", "/api/auth/quick-login", "/api/auth/ping",
    "/api/preview", "/api/qr/generate-batch", "/api/pengukuran/cari-bulk",
    "/api/pengukuran/buku-ukur/lookup", "/api/penarikan/klaim/resolve",
    "/api/laporan/sipashut/lapor/resolve", "/api/penjualan/cek-stok/lookup",
];
const RAHASIA: [&str; 9] = ["password", "password_baru", "password_lama", "token", "validator",
    "secret", "github_token", "fonnte_token", "api_key"];
const PENANDA: [&str; 13] = ["id", "id_kayu", "no_skshhk", "no_ba", "no_lhp", "kode_blok", "petak", "alasan",
    "kode_tpk", "kode_tpn", "username", "tanggal", "penjualan_id"];
/// Badan JSON lebih besar dari ini tidak diringkas (hanya untuk badan yang dibaca Rust).
const BATAS_RINGKAS: usize = 2 * 1024 * 1024;

/// Header penerus IP hanya dipercaya bila ada proxy tepercaya di depan server (`SIPUHH_PROXY=1`,
/// mis. Hugging Face Space / nginx). Tanpa proxy, klien bisa memalsukan header ini.
fn proxy_tepercaya() -> bool {
    static P: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *P.get_or_init(|| std::env::var("SIPUHH_PROXY").is_ok_and(|v| v.trim() == "1"))
}

/// `get_client_ip()`. Entri TERAKHIR `X-Forwarded-For` = yang ditambahkan proxy sendiri
/// (entri pertama dibuat klien dan bisa dipalsukan).
pub fn ip_klien(h: &HeaderMap, alamat: Option<SocketAddr>) -> Option<String> {
    if proxy_tepercaya() {
        if let Some(ip) = h
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(ip.to_string());
        }
        if let Some(v) = h.get("x-real-ip").and_then(|v| v.to_str().ok()) {
            return Some(v.trim().to_string());
        }
    }
    alamat.map(|a| a.ip().to_string())
}

/// IP untuk pembatas laju (login): sama dengan `ip_klien`, dalam bentuk alamat.
pub fn ip_pembatas(h: &HeaderMap, alamat: SocketAddr) -> std::net::IpAddr {
    ip_klien(h, Some(alamat)).and_then(|s| s.parse().ok()).unwrap_or(alamat.ip())
}

#[cfg(test)]
mod uji_ip {
    use super::ip_klien;
    use axum::http::HeaderMap;
    use std::net::SocketAddr;

    #[test]
    fn tanpa_proxy_pakai_alamat_soket() {
        // SIPUHH_PROXY tidak diset di lingkungan uji: header klien diabaikan
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "1.2.3.4".parse().unwrap());
        let a: SocketAddr = "10.0.0.5:4000".parse().unwrap();
        assert_eq!(ip_klien(&h, Some(a)).as_deref(), Some("10.0.0.5"));
    }
}

/// `json.dumps(obj, ensure_ascii=False)` — pemisah `", "` dan `": "` (menentukan panjang).
fn dumps_py(v: &Value) -> String {
    match v {
        Value::Object(m) => format!(
            "{{{}}}",
            m.iter().map(|(k, v)| format!("{}: {}", Value::String(k.clone()), dumps_py(v))).collect::<Vec<_>>().join(", ")
        ),
        Value::Array(a) => format!("[{}]", a.iter().map(dumps_py).collect::<Vec<_>>().join(", ")),
        other => other.to_string(),
    }
}

/// `_ringkas_permintaan(maks=400)`: nama kolom + nilai penanda, tanpa nilai rahasia.
pub fn ringkas(data: Option<Value>) -> Option<Map<String, Value>> {
    let data = match data? {
        Value::Array(a) => {
            let mut m = Map::new();
            m.insert("_jumlah_baris".into(), json!(a.len()));
            if let Some(Value::Object(o)) = a.into_iter().next() {
                m.extend(o);
            }
            m
        }
        Value::Object(o) => o,
        _ => return None,
    };
    let mut kolom: Vec<String> = data.keys().filter(|k| !RAHASIA.contains(&k.as_str())).cloned().collect();
    kolom.sort();
    // Urutan kunci tak memengaruhi jsonb maupun panjang teks pembatas.
    let mut r = Map::new();
    r.insert("kolom".into(), json!(kolom));
    for k in PENANDA {
        match data.get(k) {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) if s.is_empty() => {}
            Some(Value::Array(a)) if a.is_empty() => {}
            Some(v) => {
                r.insert(k.into(), Value::String(str_py(v).chars().take(60).collect()));
            }
        }
    }
    let teks = dumps_py(&Value::Object(r.clone()));
    if teks.chars().count() <= 400 {
        Some(r)
    } else {
        let mut m = Map::new();
        m.insert("kolom".into(), json!(kolom.into_iter().take(20).collect::<Vec<_>>()));
        Some(m)
    }
}

pub async fn catat_aktivitas(State(s): State<AppState>, req: Request, next: Next) -> Response {
    let metode = req.method().clone();
    let aksi = match metode {
        Method::POST => "INSERT",
        Method::PUT | Method::PATCH => "UPDATE",
        Method::DELETE => "DELETE",
        _ => return next.run(req).await,
    };
    let jalur = req.uri().path().to_string();
    if !jalur.starts_with("/api/") || LEWATI.iter().any(|p| jalur.starts_with(p)) {
        return next.run(req).await;
    }

    let (parts, body) = req.into_parts();
    let json_kecil = parts
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.contains("json"))
        && parts
            .headers
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok()?.parse::<usize>().ok())
            .is_some_and(|n| n <= BATAS_RINGKAS);
    let (body, data) = if json_kecil {
        match to_bytes(body, BATAS_RINGKAS).await {
            Ok(b) => {
                let d = serde_json::from_slice::<Value>(&b).ok();
                (Body::from(b), d)
            }
            Err(_) => (Body::empty(), None),
        }
    } else {
        (body, None)
    };

    let uid: Option<i32> = autentikasi(&parts, &s.cfg, TokenKind::Access)
        .ok()
        .and_then(|c| c.sub.parse().ok());
    let ip = ip_klien(&parts.headers, parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0));

    let res = next.run(Request::from_parts(parts, body)).await;
    let mut data = data;
    if let (Some(Value::Object(o)), Some(KolomTambahan(k))) = (data.as_mut(), res.extensions().get::<KolomTambahan>().cloned()) {
        for kunci in k {
            o.entry(kunci).or_insert(Value::Null);
        }
    }
    let status = res.status().as_u16();
    if status >= 400 {
        return res;
    }

    let mut r = ringkas(data).unwrap_or_default();
    r.insert("_metode".into(), json!(metode.as_str()));
    r.insert("_status".into(), json!(status));
    let rekam: String = jalur.chars().take(50).collect(); // audit_log.record_id VARCHAR(50)
    let pool = s.pool.clone();
    // Jejak audit tidak boleh memperlambat atau menggagalkan jawaban yang sudah berhasil.
    tokio::spawn(async move {
        let _ = sqlx::query(
            "INSERT INTO audit_log(tabel, record_id, aksi, data_lama, data_baru, user_id, ip_address)
             VALUES('api', $1, $2, NULL, $3::jsonb, $4, $5)",
        )
        .bind(rekam)
        .bind(aksi)
        .bind(Value::Object(r).to_string())
        .bind(uid)
        .bind(ip)
        .execute(&pool)
        .await;
    });
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ringkasan_sama_dengan_python() {
        // _ringkas_permintaan() untuk {"kode_blok":"B1","password":"x","nama_blok":"N","id":5}
        let r = ringkas(Some(json!({"kode_blok":"B1","password":"x","nama_blok":"N","id":5}))).unwrap();
        assert_eq!(Value::Object(r), json!({"kolom":["id","kode_blok","nama_blok"],"id":"5","kode_blok":"B1"}));
        let r = ringkas(Some(json!([{"petak":"A"},{"petak":"B"}]))).unwrap();
        assert_eq!(Value::Object(r), json!({"kolom":["_jumlah_baris","petak"],"petak":"A"}));
        assert!(ringkas(Some(json!("teks"))).is_none());
    }
}

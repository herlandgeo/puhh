//! Batas permintaan berat yang berjalan bersamaan. Laporan, pratinjau, dan unggahan disusun di memori;
//! tanpa batas, belasan permintaan serentak dari satu akun menghabiskan memori dan jatah koneksi basis data.

use crate::guard::ApiError;
use axum::{
    extract::Request,
    http::{Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::time::Duration;
use tokio::sync::Semaphore;

// Terpisah: pratinjau mengambil berkasnya lewat rute unduhan server ini juga, satu antrean = saling menunggu.
static UNDUH: Semaphore = Semaphore::const_new(4);
static PRATINJAU: Semaphore = Semaphore::const_new(2);
static UNGGAH: Semaphore = Semaphore::const_new(4);
/// Cadangan penuh & berkas pemasang (puluhan MB).
static BESAR: Semaphore = Semaphore::const_new(1);

fn antrean(m: &Method, path: &str) -> Option<&'static Semaphore> {
    let akhir = |x: &[&str]| x.iter().any(|a| path.ends_with(a));
    if path == "/api/admin/backup" || path == "/api/sistem/unduh-pembaruan" {
        Some(&BESAR)
    } else if path == "/api/preview" || akhir(&["/preview", "/pratinjau-uji"]) {
        Some(&PRATINJAU)
    } else if *m == Method::POST && akhir(&["/upload", "/unggah", "/baca-hasil", "/parse-shp"]) {
        Some(&UNGGAH)
    } else if *m == Method::GET
        && akhir(&["/download", "-download", "/export", "/export-excel", "/excel", "/pdf", "/daftar-kayu-bulat", "/barcode-excel", "/bapb", "/lampiran"])
    {
        Some(&UNDUH)
    } else {
        None
    }
}

pub async fn batasi(req: Request, next: Next) -> Response {
    let Some(a) = antrean(req.method(), req.uri().path()) else { return next.run(req).await };
    match tokio::time::timeout(Duration::from_secs(45), a.acquire()).await {
        Ok(Ok(_izin)) => next.run(req).await,
        _ => ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Server sedang menyiapkan berkas lain. Coba lagi sebentar.").into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pratinjau_dan_unduhan_beda_antrean() {
        let g = Method::GET;
        let sama = |a: Option<&'static Semaphore>, b: &'static Semaphore| a.is_some_and(|x| std::ptr::eq(x, b));
        assert!(sama(antrean(&g, "/api/preview"), &PRATINJAU));
        assert!(sama(antrean(&g, "/api/laporan/bap/1/preview"), &PRATINJAU));
        assert!(sama(antrean(&g, "/api/laporan/psdh/download"), &UNDUH));
        assert!(sama(antrean(&Method::POST, "/api/lhp/upload"), &UNGGAH));
        assert!(antrean(&g, "/api/lhp").is_none());
    }
}

//! Padanan `utils/permission.py` (`permission_required`) + identitas pengguna untuk audit.

use crate::db::galat_db;
use crate::guard::{ApiError, AuthUser};
use axum::http::{Method, StatusCode};
use serde_json::json;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// `ROLE_COL`: role → kolom di `m_role_permission`.
fn kolom_role(role: &str) -> Option<&'static str> {
    match role {
        "viewer" => Some("viewer = TRUE"),
        "monitor" => Some("monitor = TRUE"),
        "operator" => Some("operator = TRUE"),
        "admin" => Some("admin_role = TRUE"),
        "superadmin" => Some("superadmin = TRUE"),
        _ => None,
    }
}

/// Fitur matriks Hak Akses yang wajib dicentang untuk jalur ini (`None` = tidak diatur matriks di sini).
/// Satu tempat untuk semua rute: dulu hanya layar yang memeriksanya, jadi API bisa dipanggil langsung.
pub fn fitur_jalur(m: &Method, path: &str) -> Option<&'static str> {
    let ada = |p: &str| path == p || path.starts_with(&format!("{p}/"));
    let akhir = |x: &str| path.ends_with(x);
    let (post, put, hapus) = (*m == Method::POST, *m == Method::PUT || *m == Method::PATCH, *m == Method::DELETE);
    if post && ["/resolve", "/lookup", "/cari-bulk"].iter().any(|x| akhir(x)) {
        return None; // pencarian
    }
    // (tambah, ubah, hapus) per modul
    let tulis = |t: &'static str, u: &'static str, h: &'static str| -> Option<&'static str> {
        if post {
            Some(t)
        } else if put {
            Some(u)
        } else if hapus {
            Some(h)
        } else {
            None
        }
    };
    if path == "/api/penjualan/kirim-email" || path == "/api/laporan/kirim-email" {
        return Some("kirim_email_laporan");
    }
    if ada("/api/penjualan") {
        if path == "/api/penjualan/email-config" || path == "/api/penjualan/email-test" {
            return None; // dijaga role di handlernya
        }
        if *m == Method::GET && (akhir("/rekap-skshhk/export") || akhir("/rekap_skshhk/export")) {
            return Some("generate_rekap_skshhk");
        }
        if *m == Method::GET && (path == "/api/penjualan/export" || akhir("/export-excel") || akhir("/daftar-kayu-bulat")) {
            return Some("export_excel");
        }
        return tulis("input_penjualan", "edit_penjualan", "batal_penjualan");
    }
    if ada("/api/penarikan") {
        return tulis("input_penarikan", "edit_penarikan", "delete_penarikan");
    }
    if ada("/api/lhc") {
        return tulis("input_lhc_upload", "edit_lhc", "delete_lhc");
    }
    if ada("/api/pengukuran") {
        return tulis("input_pengukuran", "edit_lhc_lhp", "edit_lhc_lhp");
    }
    if ada("/api/lhp") {
        if hapus && !akhir("/hapus-bulk") {
            return Some("void_batang_lhp");
        }
        return tulis("input_lhp", "edit_lhp", "delete_lhp");
    }
    if ada("/api/bucking") {
        return tulis("input_bucking", "edit_bucking", "delete_bucking");
    }
    if ada("/api/stapel-meter") {
        return tulis("input_stapel", "edit_stapel", "delete_stapel");
    }
    if ada("/api/customer") {
        // daftar pilihan & peringatan kontrak dipakai layar lain
        let umum = path == "/api/customer/dropdown" || path == "/api/customer/po-alerts";
        return (*m == Method::GET && !umum).then_some("master_customer");
    }
    if ada("/api/laporan/bap") {
        if *m != Method::GET {
            return Some("input_berita_acara");
        }
        let cetak = ["/download", "/bapb", "/lampiran", "/preview"].iter().any(|x| akhir(x));
        return Some(if cetak { "generate_bap" } else { "generate_laporan" });
    }
    if *m == Method::GET && path == "/api/dashboard/trend-jual-mingguan/download" {
        return Some("generate_trend_mingguan");
    }
    if *m == Method::GET && ada("/api/laporan") {
        let cetak = akhir("/download") || akhir("-download");
        return Some(match () {
            _ if cetak && ada("/api/laporan/lmkb") => "generate_lmkb",
            _ if cetak && ada("/api/laporan/sipashut") => "generate_sipashut",
            _ if cetak && ada("/api/laporan/rekap-skshhk") => "generate_rekap_skshhk",
            _ if cetak && ada("/api/laporan/pemanenan") => "generate_pemanenan",
            _ if path == "/api/laporan/psdh/download" => "download_psdh_dr",
            // dipakai layar di luar Laporan
            _ if path == "/api/laporan/petugas" || path == "/api/laporan/email-status" => return None,
            _ => "generate_laporan",
        });
    }
    None
}

type Matriks = HashMap<String, [bool; 4]>;
static MATRIKS: Mutex<Option<(Instant, Arc<Matriks>)>> = Mutex::new(None);

pub fn buang_matriks() {
    if let Ok(mut c) = MATRIKS.lock() {
        *c = None;
    }
}

/// Seluruh matriks (singgahan 20 dtk: satu kueri untuk semua pengguna).
async fn matriks(pool: &PgPool) -> Result<Arc<Matriks>, ApiError> {
    if let Ok(c) = MATRIKS.lock() {
        if let Some((t, m)) = c.as_ref() {
            if t.elapsed() < Duration::from_secs(20) {
                return Ok(m.clone());
            }
        }
    }
    type R = (String, Option<bool>, Option<bool>, Option<bool>, Option<bool>);
    let rows: Vec<R> = sqlx::query_as("SELECT feature_key::text, viewer, monitor, operator, admin_role FROM m_role_permission")
        .persistent(false)
        .fetch_all(pool)
        .await
        .map_err(galat_db)?;
    let m: Matriks = rows.into_iter().map(|r| (r.0, [r.1, r.2, r.3, r.4].map(|x| x.unwrap_or(false)))).collect();
    let m = Arc::new(m);
    if let Ok(mut c) = MATRIKS.lock() {
        *c = Some((Instant::now(), m.clone()));
    }
    Ok(m)
}

/// Pemeriksaan matriks untuk middleware. Superadmin & industri (di luar matriks) lolos; tulis oleh admin
/// tidak diperiksa di sini karena seluruhnya sudah menunggu persetujuan superadmin. Fitur yang belum ada
/// di matriks (basis data lama) tidak menghalangi.
pub async fn periksa_jalur(pool: &PgPool, role: &str, m: &Method, path: &str) -> Result<(), ApiError> {
    let kolom = match role {
        "viewer" => 0,
        "monitor" => 1,
        "operator" => 2,
        "admin" if *m == Method::GET || *m == Method::HEAD => 3,
        _ => return Ok(()),
    };
    let Some(fitur) = fitur_jalur(m, path) else { return Ok(()) };
    match matriks(pool).await?.get(fitur) {
        Some(b) if !b[kolom] => Err(ditolak(fitur, role)),
        _ => Ok(()),
    }
}

fn ditolak(fitur: &str, role: &str) -> ApiError {
    ApiError {
        status: StatusCode::FORBIDDEN,
        body: json!({
            "error": "Akses ditolak. Hak akses fitur ini belum diberikan.",
            "butuh_izin": fitur,
            "role_anda": role,
        }),
    }
}

impl AuthUser {
    pub fn role(&self) -> &str {
        self.0.role.as_deref().unwrap_or("viewer")
    }

    /// Isi `sipuhh.user_id`: identitas JWT bila berupa angka, selain itu kosong.
    pub fn uid(&self) -> String {
        let s = &self.0.sub;
        if !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()) { s.clone() } else { String::new() }
    }

    /// `@permission_required(feature_key)`: superadmin selalu lolos.
    pub async fn butuh_izin(&self, pool: &PgPool, fitur: &str) -> Result<(), ApiError> {
        let role = self.role();
        let boleh = role == "superadmin"
            || match kolom_role(role) {
                None => false,
                Some(syarat) => sqlx::query(&format!(
                    "SELECT 1 AS ok FROM m_role_permission WHERE feature_key=$1 AND {syarat}"
                ))
                .bind(fitur)
                .fetch_optional(pool)
                .await
                .map_err(galat_db)?
                .is_some(),
            };
        if boleh {
            return Ok(());
        }
        Err(ditolak(fitur, role))
    }
}

#[cfg(test)]
mod tests {
    use super::fitur_jalur;
    use axum::http::Method;

    #[test]
    fn jalur_ke_fitur() {
        let f = |m: &str, p: &str| fitur_jalur(&Method::from_bytes(m.as_bytes()).unwrap(), p);
        assert_eq!(f("POST", "/api/penjualan"), Some("input_penjualan"));
        assert_eq!(f("POST", "/api/penjualan/upload"), Some("input_penjualan"));
        assert_eq!(f("PUT", "/api/penjualan/5"), Some("edit_penjualan"));
        assert_eq!(f("DELETE", "/api/penjualan/5"), Some("batal_penjualan"));
        assert_eq!(f("GET", "/api/penjualan"), None);
        assert_eq!(f("POST", "/api/penarikan/klaim/resolve"), None);
        assert_eq!(f("POST", "/api/penarikan/klaim"), Some("input_penarikan"));
        assert_eq!(f("DELETE", "/api/lhp/A1"), Some("void_batang_lhp"));
        assert_eq!(f("DELETE", "/api/lhp/hapus-bulk"), Some("delete_lhp"));
        assert_eq!(f("GET", "/api/laporan/lmkb/rekap-download"), Some("generate_lmkb"));
        assert_eq!(f("GET", "/api/laporan/lmkb"), Some("generate_laporan"));
        assert_eq!(f("GET", "/api/laporan/psdh/download"), Some("download_psdh_dr"));
        assert_eq!(f("GET", "/api/laporan/nominal-penjualan"), Some("generate_laporan"));
        assert_eq!(f("GET", "/api/laporan/bap/4/lampiran"), Some("generate_bap"));
        assert_eq!(f("GET", "/api/customer/3/po"), Some("master_customer"));
        assert_eq!(f("GET", "/api/customer/dropdown"), None);
        assert_eq!(f("GET", "/api/laporanx"), None);
    }
}

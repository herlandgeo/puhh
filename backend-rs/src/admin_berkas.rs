//! Berkas admin — padanan bagian berkas `routes/admin.py`: menyajikan `/api/admin/uploads/*`
//! (tanpa login, sama dengan Flask: dipakai landing page publik), unggah foto/audio landing,
//! unggah & hapus gambar tanda tangan Rekap Bulanan. Folder = `backend/uploads`.

use crate::auth::AppState;
use crate::db;
use crate::guard::{ApiError, AuthUser};
use crate::py::galat_500;
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::json;
use std::path::{Component, PathBuf};

pub fn router() -> Router<AppState> {
    let batas = DefaultBodyLimit::max(50 * 1024 * 1024); // MAX_CONTENT_LENGTH Flask
    Router::new()
        .route("/api/admin/uploads/{*nama}", get(sajikan))
        .route("/api/admin/landing-photo", post(unggah_foto).layer(batas))
        .route("/api/admin/landing-audio", post(unggah_audio).layer(batas))
}

type Hasil = Result<Response, ApiError>;

const GAMBAR: [&str; 5] = ["jpg", "jpeg", "png", "webp", "gif"];
const AUDIO: [&str; 4] = ["mp3", "ogg", "wav", "m4a"];

pub fn dir_uploads() -> PathBuf {
    crate::lokasi::dir_uploads()
}

/// Folder uploads hanya ada di komputer yang mengunggah, padahal URL-nya (t_app_config) dibaca semua
/// komputer: isi unggahan juga disimpan di `t_berkas_bersama`. Berkas yang belum ada di sini diambil dari
/// sana lalu disalin ke folder lokal. Nama berkas unik per unggahan (`simpan`), jadi salinan tak pernah basi.
pub async fn pastikan_lokal(pool: &sqlx::PgPool, nama: &str) -> Option<PathBuf> {
    let p = dir_uploads().join(nama);
    if p.is_file() {
        return Some(p);
    }
    let isi: Vec<u8> = sqlx::query_scalar("SELECT isi FROM t_berkas_bersama WHERE nama=$1")
        .bind(nama)
        .fetch_optional(pool)
        .await
        .ok()??;
    let _ = tokio::fs::create_dir_all(dir_uploads()).await;
    tokio::fs::write(&p, &isi).await.ok()?;
    Some(p)
}

/// `landing_photo.jpg` (lama) dan `landing_photo-<waktu>.jpg` milik awalan `landing_photo`.
fn milik_awalan(nama: &str, awalan: &str) -> bool {
    nama.strip_prefix(awalan).is_some_and(|r| r.starts_with('.') || r.starts_with('-'))
}

/// `_ext(filename)`.
fn ekstensi(nama: &str) -> String {
    nama.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default()
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// `send_from_directory`: jalur di luar folder (`..`, absolut) → 404.
/// Publik hanya foto/audio halaman depan (`landing…`); berkas lain (mis. gambar tanda tangan) wajib masuk.
async fn sajikan(masuk: Result<AuthUser, ApiError>, State(s): State<AppState>, Path(nama): Path<String>) -> Response {
    let rel = std::path::Path::new(&nama);
    let aman = rel.components().all(|c| matches!(c, Component::Normal(_)));
    // halaman 404 bawaan Werkzeug (send_from_directory → NotFound)
    let tak_ada = || {
        (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            "<!doctype html>\n<html lang=en>\n<title>404 Not Found</title>\n<h1>Not Found</h1>\n\
             <p>The requested URL was not found on the server. If you entered the URL manually please check your spelling and try again.</p>\n",
        )
            .into_response()
    };
    if !aman || nama.contains('\\') || nama.contains(':') {
        return tak_ada();
    }
    if !nama.starts_with("landing") {
        if let Err(e) = masuk {
            return e.into_response();
        }
    }
    let Some(p) = pastikan_lokal(&s.pool, &nama).await else { return tak_ada() };
    match tokio::fs::read(&p).await {
        Ok(isi) => ([(header::CONTENT_TYPE, mime(&ekstensi(&nama)))], isi).into_response(),
        _ => tak_ada(),
    }
}

/// Field `file` multipart → (nama berkas, isi). `None` bila field tidak ada.
async fn ambil_file(mp: &mut Multipart) -> Result<Option<(String, Vec<u8>)>, ApiError> {
    let mut hasil = None;
    while let Some(f) = mp.next_field().await.map_err(|_| galat_500())? {
        if f.name() == Some("file") && hasil.is_none() {
            let nama = f.file_name().unwrap_or("").to_string();
            let isi = f.bytes().await.map_err(|_| galat_500())?;
            hasil = Some((nama, isi.to_vec()));
        }
    }
    Ok(hasil)
}

/// Simpan `<awalan>-<waktu>.<ext>` di uploads + `t_berkas_bersama`, hapus versi lama → URL publiknya.
async fn simpan(pool: &sqlx::PgPool, awalan: &str, ext: &str, isi: &[u8]) -> Result<String, ApiError> {
    let dir = dir_uploads();
    tokio::fs::create_dir_all(&dir).await.map_err(|_| galat_500())?;
    hapus_awalan(pool, awalan).await;
    let waktu = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let nama = format!("{awalan}-{waktu}.{ext}");
    sqlx::query(
        "INSERT INTO t_berkas_bersama (nama, isi) VALUES ($1, $2) ON CONFLICT (nama) DO UPDATE SET isi = EXCLUDED.isi, diubah = NOW()",
    )
    .bind(&nama)
    .bind(isi)
    .execute(pool)
    .await
    .map_err(|e| {
        db::catat_galat(&format!("simpan berkas bersama {nama}: {e}"));
        galat_500()
    })?;
    tokio::fs::write(dir.join(&nama), isi).await.map_err(|e| {
        eprintln!("Gagal menyimpan {nama}: {e}");
        galat_500()
    })?;
    Ok(format!("/api/admin/uploads/{nama}"))
}

async fn hapus_awalan(pool: &sqlx::PgPool, awalan: &str) {
    let lama: Vec<String> = sqlx::query_scalar("SELECT nama FROM t_berkas_bersama").fetch_all(pool).await.unwrap_or_default();
    for n in lama.iter().filter(|n| milik_awalan(n, awalan)) {
        let _ = sqlx::query("DELETE FROM t_berkas_bersama WHERE nama=$1").bind(n).execute(pool).await;
    }
    let Ok(mut rd) = tokio::fs::read_dir(dir_uploads()).await else { return };
    while let Ok(Some(e)) = rd.next_entry().await {
        if milik_awalan(&e.file_name().to_string_lossy(), awalan) {
            if let Err(err) = tokio::fs::remove_file(e.path()).await {
                eprintln!("Gagal hapus berkas lama '{}': {err}", e.file_name().to_string_lossy());
            }
        }
    }
}

fn salah(msg: &str) -> Hasil {
    Err(ApiError::new(StatusCode::BAD_REQUEST, msg))
}

async fn unggah_landing(u: AuthUser, s: AppState, mut mp: Multipart, foto: bool) -> Hasil {
    u.butuh_role("superadmin")?;
    let Some((nama, isi)) = ambil_file(&mut mp).await? else {
        return salah("Berkas tidak ada");
    };
    let ext = ekstensi(&nama);
    let (boleh, pesan, awalan, kunci) = if foto {
        (&GAMBAR[..], "Format gambar tidak didukung (jpg/png/webp/gif)", "landing_photo", "landing_photo_url")
    } else {
        (&AUDIO[..], "Format audio tidak didukung (mp3/ogg/wav/m4a)", "landing_audio", "landing_audio_url")
    };
    if !boleh.contains(&ext.as_str()) {
        return salah(pesan);
    }
    let url = simpan(&s.pool, awalan, &ext, &isi).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(&mut c, sqlx::query("UPDATE t_app_config SET value=$1, updated_at=NOW() WHERE key=$2").bind(&url).bind(kunci)).await?;
    Ok(Json(json!({ "ok": true, "url": url })).into_response())
}

async fn unggah_foto(u: AuthUser, State(s): State<AppState>, mp: Multipart) -> Hasil {
    unggah_landing(u, s, mp, true).await
}

async fn unggah_audio(u: AuthUser, State(s): State<AppState>, mp: Multipart) -> Hasil {
    unggah_landing(u, s, mp, false).await
}

pub(crate) async fn unggah_ttd(u: AuthUser, State(s): State<AppState>, mut mp: Multipart) -> Hasil {
    u.butuh_role("admin")?;
    let Some((nama, isi)) = ambil_file(&mut mp).await? else {
        return salah("Berkas tidak ada");
    };
    let ext = ekstensi(&nama);
    if !GAMBAR.contains(&ext.as_str()) {
        return salah("Format gambar tidak didukung (jpg/png/webp/gif)");
    }
    let url = simpan(&s.pool, "rekap_ttd_signature", &ext, &isi).await?;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(
        &mut c,
        sqlx::query(
            "INSERT INTO t_app_config (key, value) VALUES ('rekap_ttd_signature', $1) \
             ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=NOW()",
        )
        .bind(&url),
    )
    .await?;
    Ok(Json(json!({ "ok": true, "url": url })).into_response())
}

pub(crate) async fn hapus_ttd(u: AuthUser, State(s): State<AppState>) -> Hasil {
    u.butuh_role("admin")?;
    hapus_awalan(&s.pool, "rekap_ttd_signature").await;
    let mut c = db::koneksi_tulis(&s.pool, &u.uid()).await?;
    db::jalankan(&mut c, sqlx::query("DELETE FROM t_app_config WHERE key='rekap_ttd_signature'")).await?;
    Ok(Json(json!({ "ok": true })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ekstensi_dan_mime() {
        assert_eq!(ekstensi("Foto.JPG"), "jpg");
        assert_eq!(ekstensi("tanpa"), "");
        assert_eq!(mime("mp3"), "audio/mpeg");
        assert!(milik_awalan("landing_photo.jpg", "landing_photo"));
        assert!(milik_awalan("landing_photo-1796000000000.png", "landing_photo"));
        assert!(!milik_awalan("landing_photox.jpg", "landing_photo"));
    }
}

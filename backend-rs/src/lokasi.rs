//! Lokasi folder data saat berjalan (bukan jalur sumber saat kompilasi).
//!
//! - **Folder sumber daya** (`dir_backend`, baca saja): `templates/` bawaan, `assets/` (logo),
//!   `fonts/`. Urutan: `SIPUHH_BACKEND_DIR` → folder kerja bila berisi `templates/` (dev dengan
//!   cwd `backend/`, container `WORKDIR /app`) → `<folder exe>/backend` → jalur sumber saat
//!   kompilasi (cadangan untuk `cargo run` dari folder lain).
//! - **Folder data** (`dir_data`, dapat ditulis): `uploads/`, templat yang diunggah/disunting,
//!   `templates/_riwayat/`. `SIPUHH_DATA_DIR` (aplikasi desktop: folder data pengguna karena
//!   folder instalasi Program Files tidak bisa ditulis); bila tidak diset = folder sumber daya.
//! - **Frontend** (`dir_dist`): `SIPUHH_DIST` → `<sumber daya>/../frontend/dist`.
//!
//! Bila folder data terpisah, `siapkan_data()` menyalin templat bawaan yang belum ada. Templat
//! bawaan yang diperbarui di rilis baru ikut disalin ulang SELAMA berkas di folder data belum
//! diubah pengguna (sidik `.bawaan.json`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

fn ada_templat(p: &Path) -> bool {
    p.join("templates").is_dir()
}

pub fn dir_backend() -> &'static Path {
    static D: OnceLock<PathBuf> = OnceLock::new();
    D.get_or_init(|| {
        if let Some(p) = std::env::var_os("SIPUHH_BACKEND_DIR").filter(|v| !v.is_empty()) {
            return PathBuf::from(p);
        }
        if let Ok(cwd) = std::env::current_dir() {
            if ada_templat(&cwd) {
                return cwd;
            }
        }
        if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("backend"))) {
            if ada_templat(&dir) {
                return dir;
            }
        }
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../backend")
    })
}

pub fn dir_data() -> &'static Path {
    static D: OnceLock<PathBuf> = OnceLock::new();
    D.get_or_init(|| match std::env::var_os("SIPUHH_DATA_DIR").filter(|v| !v.is_empty()) {
        Some(p) => PathBuf::from(p),
        None => dir_backend().to_path_buf(),
    })
}

pub fn dir_templat() -> PathBuf {
    dir_data().join("templates")
}

pub fn dir_uploads() -> PathBuf {
    dir_data().join("uploads")
}

pub fn dir_assets() -> PathBuf {
    dir_backend().join("assets")
}

pub fn dir_fonts() -> PathBuf {
    dir_backend().join("fonts")
}

pub fn dir_dist() -> PathBuf {
    match std::env::var_os("SIPUHH_DIST").filter(|v| !v.is_empty()) {
        Some(p) => PathBuf::from(p),
        None => dir_backend().join("../frontend/dist"),
    }
}

/// Sidik isi berkas (FNV-1a 64) — cukup untuk mengenali "berkas belum diubah".
fn sidik(b: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for x in b {
        h ^= *x as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn berkas_rekursif(akar: &Path, rel: &Path, keluar: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(akar.join(rel)) else { return };
    for e in rd.flatten() {
        let nama = e.file_name().to_string_lossy().to_string();
        // arsip/cadangan/riwayat tidak ikut disalin
        if nama.starts_with('_') || nama.starts_with('.') || nama.starts_with("~$") || nama.ends_with(".bak") {
            continue;
        }
        let r = rel.join(&nama);
        if e.path().is_dir() {
            berkas_rekursif(akar, &r, keluar);
        } else {
            keluar.push(r);
        }
    }
}

/// Salin templat bawaan ke folder data (bila terpisah). Dipanggil sekali saat mulai.
pub fn siapkan_data() {
    let sumber = dir_backend().join("templates");
    let tujuan = dir_templat();
    if sumber == tujuan {
        return;
    }
    let _ = std::fs::create_dir_all(dir_uploads());
    let catatan = tujuan.join(".bawaan.json");
    let mut lama: BTreeMap<String, String> =
        std::fs::read(&catatan).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let mut daftar = Vec::new();
    berkas_rekursif(&sumber, Path::new(""), &mut daftar);
    for rel in daftar {
        let kunci = rel.to_string_lossy().replace('\\', "/");
        let Ok(isi) = std::fs::read(sumber.join(&rel)) else { continue };
        let sidik_baru = sidik(&isi);
        let target = tujuan.join(&rel);
        let salin = match std::fs::read(&target) {
            Err(_) => true,
            // belum diubah pengguna (sama dengan bawaan terakhir yang disalin) → ikuti rilis baru
            Ok(sekarang) => lama.get(&kunci).is_some_and(|s| *s == sidik(&sekarang)) && sidik(&sekarang) != sidik_baru,
        };
        if salin {
            if let Some(d) = target.parent() {
                let _ = std::fs::create_dir_all(d);
            }
            if std::fs::write(&target, &isi).is_err() {
                eprintln!("Templat bawaan {kunci} gagal disalin ke {}", target.display());
                continue;
            }
            lama.insert(kunci, sidik_baru);
        } else if !lama.contains_key(&kunci) && std::fs::read(&target).is_ok_and(|b| sidik(&b) == sidik_baru) {
            lama.insert(kunci, sidik_baru);
        }
    }
    let _ = std::fs::create_dir_all(&tujuan);
    let _ = std::fs::write(&catatan, serde_json::to_vec_pretty(&lama).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidik_stabil() {
        assert_eq!(sidik(b"abc"), sidik(b"abc"));
        assert_ne!(sidik(b"abc"), sidik(b"abd"));
    }
}

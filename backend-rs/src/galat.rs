//! Padanan `utils/galat.py` (`ramah`): galat → kalimat aman untuk pengguna. Pesan asli hanya ke log
//! server. Dipakai endpoint yang melaporkan galat per baris (mis. bucking) alih-alih gagal total.

/// `ValueError` bawaan Python (mis. `float('abc')`) dan sejenisnya.
pub const ANGKA: &str = "Format angka atau tanggal tidak valid.";
/// Galat lain (AttributeError, TypeError, …).
pub const GENERIK: &str = "Terjadi kesalahan tak terduga. Coba lagi; bila berulang, hubungi admin.";

/// Kode SQLSTATE → kalimat (tabel `_PG` di galat.py).
fn dari_sqlstate(kode: &str) -> &'static str {
    match kode {
        "23505" => "Data yang sama sudah ada.",
        "23503" => "Data ini masih berhubungan dengan data lain, atau data yang dirujuk tidak ada.",
        "23502" => "Ada isian wajib yang masih kosong.",
        "23514" => "Ada isian yang nilainya tidak sesuai aturan.",
        "22P02" => "Format isian tidak valid.",
        "22007" => "Format tanggal tidak valid.",
        "22008" => "Tanggal di luar batas yang wajar.",
        "22001" => "Ada isian yang terlalu panjang.",
        "22003" => "Ada angka yang terlalu besar.",
        "57014" => "Pemrosesan terlalu lama dan dihentikan. Persempit rentang datanya.",
        _ => "Basis data menolak permintaan ini.",
    }
}

/// `ramah(e)` untuk galat basis data; mencatat galat asli ke log.
pub fn ramah_sqlx(e: &sqlx::Error) -> String {
    eprintln!("Galat: {e}");
    let kode = e.as_database_error().and_then(|d| d.code().map(|c| c.to_string()));
    match kode {
        Some(k) => dari_sqlstate(&k).to_string(),
        // psycopg2.Error tanpa pgcode (mis. putus koneksi) → pesan umum basis data
        None => "Basis data menolak permintaan ini.".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pesan_sama_dengan_python() {
        assert_eq!(dari_sqlstate("23505"), "Data yang sama sudah ada.");
        assert_eq!(dari_sqlstate("22007"), "Format tanggal tidak valid.");
        assert_eq!(dari_sqlstate("42804"), "Basis data menolak permintaan ini.");
    }
}

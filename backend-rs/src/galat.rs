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

/// `type(e).__name__` psycopg2 untuk galat basis data (dipakai pesan "Baris n: <kelas>" pada unggah).
pub fn nama_kelas_psycopg(e: &sqlx::Error) -> &'static str {
    let kode = e.as_database_error().and_then(|d| d.code().map(|c| c.to_string()));
    match kode.as_deref() {
        Some("23503") => "ForeignKeyViolation",
        Some("23505") => "UniqueViolation",
        Some("23502") => "NotNullViolation",
        Some("23514") => "CheckViolation",
        Some("22001") => "StringDataRightTruncation",
        Some("22003") => "NumericValueOutOfRange",
        Some("22P02") => "InvalidTextRepresentation",
        Some("22007") => "InvalidDatetimeFormat",
        Some("22008") => "DatetimeFieldOverflow",
        Some("22012") => "DivisionByZero",
        Some("42703") => "UndefinedColumn",
        Some("42P01") => "UndefinedTable",
        Some(k) if k.starts_with("22") => "DataError",
        Some(k) if k.starts_with("23") => "IntegrityError",
        Some(k) if k.starts_with("42") => "ProgrammingError",
        Some(k) if k.starts_with("08") => "OperationalError",
        _ => "DatabaseError",
    }
}

/// `ramah(e)` untuk galat basis data; mencatat galat asli ke log.
pub fn ramah_sqlx(e: &sqlx::Error) -> String {
    eprintln!("Galat: {e}");
    // galat buatan aplikasi di tengah transaksi (mis. status batang berubah): pesannya sudah ramah
    if let sqlx::Error::Protocol(m) = e {
        if m.starts_with("Batang ") || m.starts_with("Potongan ") {
            return m.clone();
        }
    }
    let kode = e.as_database_error().and_then(|d| d.code().map(|c| c.to_string()));
    match kode {
        // RAISE EXCEPTION aturan bisnis dari trigger kita (mis. LHP wajib Buku Ukur)
        Some(k) if k == "P0001" => e.as_database_error().map(|d| d.message().to_string()).unwrap_or_default(),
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

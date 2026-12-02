//! Nama kontraktor baku (migrasi 0061, juga dipasang Rust saat mulai bila belum ada).
//!
//! `kontraktor` di `t_lhc_pengukuran`, `t_klaim_penarikan`, dan `t_lhp_batang` adalah teks bebas
//! (diketik, dari Excel, dari plugin). Penulisan berbeda huruf besar/kecil, spasi, atau titik
//! ("PT Esindo Rizky Buana" vs "PT. ESINDO RIZKY BUANA") dulu terhitung sebagai kontraktor lain di
//! rekap. Trigger `BEFORE INSERT OR UPDATE` di basis data menyeragamkan semua jalur tulis:
//!   * spasi dirapikan;
//!   * bila cocok dengan master `m_kontraktor` (kunci = huruf kecil, hanya huruf/angka, kode juga
//!     diterima) → diganti nama persis di master;
//!   * kosong di Pengukuran/Klaim → `PT ITCI KARTIKA UTAMA` (dikerjakan sendiri, tanpa kontraktor);
//! dan `m_kontraktor` yang diganti namanya ikut memperbarui data lama yang memakai nama lamanya.

use sqlx::PgPool;

pub const TANPA_KONTRAKTOR: &str = "PT ITCI KARTIKA UTAMA";

/// Dijalankan berurutan; semuanya idempoten.
pub const SQL: &[&str] = &[
    "CREATE OR REPLACE FUNCTION sipuhh_kunci_kontraktor(t text) RETURNS text
       LANGUAGE sql IMMUTABLE AS $f$ SELECT regexp_replace(lower(COALESCE(t,'')), '[^a-z0-9]', '', 'g') $f$",
    // master: PT ITCI KARTIKA UTAMA ada supaya muncul di pilihan
    "INSERT INTO m_kontraktor(kode_kontraktor, nama_kontraktor)
     SELECT 'KTR-ITCI', 'PT ITCI KARTIKA UTAMA'
     WHERE NOT EXISTS (SELECT 1 FROM m_kontraktor
                       WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor('PT ITCI KARTIKA UTAMA')
                          OR kode_kontraktor = 'KTR-ITCI')",
    "CREATE OR REPLACE FUNCTION sipuhh_rapikan_kontraktor() RETURNS trigger LANGUAGE plpgsql AS $f$
     DECLARE baku text; isi text;
     BEGIN
       isi := btrim(regexp_replace(COALESCE(NEW.kontraktor, ''), '\\s+', ' ', 'g'));
       IF isi = '' THEN
         -- TG_ARGV[0] = 'isi_bawaan': kosong berarti dikerjakan sendiri (Pengukuran, Klaim)
         IF TG_NARGS > 0 AND TG_ARGV[0] = 'isi_bawaan' THEN
           SELECT nama_kontraktor INTO baku FROM m_kontraktor
            WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor('PT ITCI KARTIKA UTAMA') LIMIT 1;
           NEW.kontraktor := COALESCE(baku, 'PT ITCI KARTIKA UTAMA');
         END IF;
         RETURN NEW;
       END IF;
       SELECT nama_kontraktor INTO baku FROM m_kontraktor
        WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor(isi)
           OR upper(kode_kontraktor) = upper(isi)
        ORDER BY (status = 'Aktif') DESC, kode_kontraktor LIMIT 1;
       NEW.kontraktor := COALESCE(baku, isi);
       RETURN NEW;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_lhc_pengukuran",
    "CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_lhc_pengukuran
       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor('isi_bawaan')",
    "DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_klaim_penarikan",
    "CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_klaim_penarikan
       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor('isi_bawaan')",
    "DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_lhp_batang",
    "CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_lhp_batang
       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor()",
    // master diganti namanya → data lama ikut
    "CREATE OR REPLACE FUNCTION sipuhh_kontraktor_ganti_nama() RETURNS trigger LANGUAGE plpgsql AS $f$
     BEGIN
       IF NEW.nama_kontraktor IS DISTINCT FROM OLD.nama_kontraktor THEN
         UPDATE t_lhc_pengukuran SET kontraktor = NEW.nama_kontraktor
          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);
         UPDATE t_klaim_penarikan SET kontraktor = NEW.nama_kontraktor
          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);
         UPDATE t_lhp_batang SET kontraktor = NEW.nama_kontraktor
          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);
       END IF;
       RETURN NEW;
     END $f$",
    "DROP TRIGGER IF EXISTS trg_kontraktor_ganti_nama ON m_kontraktor",
    "CREATE TRIGGER trg_kontraktor_ganti_nama AFTER UPDATE OF nama_kontraktor ON m_kontraktor
       FOR EACH ROW EXECUTE FUNCTION sipuhh_kontraktor_ganti_nama()",
];

/// Perbaikan data lama: hanya baris yang memang berbeda yang disentuh (trigger merapikannya).
pub const SQL_DATA: &[&str] = &[
    "UPDATE t_lhc_pengukuran t SET kontraktor = t.kontraktor
      WHERE t.kontraktor IS NULL OR btrim(t.kontraktor) = ''
         OR NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)",
    "UPDATE t_klaim_penarikan t SET kontraktor = t.kontraktor
      WHERE t.kontraktor IS NULL OR btrim(t.kontraktor) = ''
         OR NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)",
    "UPDATE t_lhp_batang t SET kontraktor = t.kontraktor
      WHERE btrim(t.kontraktor) <> ''
        AND NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)",
];

/// Dipanggil sekali saat Rust mulai (latar belakang). Bila trigger sudah ada → tidak ada yang dikerjakan.
pub async fn pastikan(pool: &PgPool) {
    let ada: Result<Option<i32>, _> =
        sqlx::query_scalar("SELECT 1 FROM pg_trigger WHERE tgname = 'trg_kontraktor_ganti_nama' LIMIT 1")
            .persistent(false)
            .fetch_optional(pool)
            .await;
    if crate::db::skema_dikelola_server() {
        return;
    }
    match ada {
        Ok(Some(_)) => return,
        Ok(None) => {}
        Err(_) => return, // basis data belum terjangkau; dicoba lagi saat mulai berikutnya
    }
    let mut tx = match pool.begin().await {
        Ok(t) => t,
        Err(e) => return crate::db::catat_galat(&format!("kontraktor_baku: {e}")),
    };
    for sql in SQL.iter().chain(SQL_DATA) {
        if let Err(e) = sqlx::query(sql).persistent(false).execute(&mut *tx).await {
            crate::db::catat_galat(&format!("kontraktor_baku: {e}"));
            return;
        }
    }
    if let Err(e) = tx.commit().await {
        crate::db::catat_galat(&format!("kontraktor_baku: {e}"));
    }
}

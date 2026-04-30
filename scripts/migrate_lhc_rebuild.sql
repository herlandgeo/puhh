-- ══════════════════════════════════════════════════════
-- Migration: Rebuild t_lhc dengan semua kolom yang benar
-- Aman dijalankan berulang (backup dulu jika ada data)
-- ══════════════════════════════════════════════════════

-- Backup data lama jika ada
CREATE TABLE IF NOT EXISTS t_lhc_backup_old AS SELECT * FROM t_lhc;

-- Drop dan recreate dengan struktur lengkap
DROP TABLE IF EXISTS t_lhc CASCADE;

CREATE TABLE t_lhc (
    id                  SERIAL PRIMARY KEY,
    -- Identitas dokumen
    no_dokumen          VARCHAR(50),
    tanggal_lhc         DATE,
    tahun_rkt           VARCHAR(10),
    -- Lokasi
    kode_blok           VARCHAR(50),
    id_petak            VARCHAR(20),
    -- Pohon
    id_barcode          VARCHAR(50),
    no_pohon            VARCHAR(20),
    jenis               VARCHAR(100),
    kelompok_jenis      VARCHAR(20),
    diameter_cm         NUMERIC(8,2),
    tinggi_m            NUMERIC(8,2),
    volume_m3           NUMERIC(10,4),
    faktor_eksploitasi  NUMERIC(5,3)   DEFAULT 0.700,
    kelompok_diameter   VARCHAR(20),
    sortimen            VARCHAR(20)    DEFAULT 'KB',
    keterangan          TEXT,
    -- Metadata
    created_at          TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    created_by          INTEGER
);

CREATE INDEX idx_lhc_blok     ON t_lhc(kode_blok);
CREATE INDEX idx_lhc_tgl      ON t_lhc(tanggal_lhc DESC);
CREATE INDEX idx_lhc_jenis    ON t_lhc(jenis);
CREATE INDEX idx_lhc_barcode  ON t_lhc(id_barcode);
CREATE INDEX idx_lhc_sortimen ON t_lhc(sortimen);

SELECT 'Tabel t_lhc berhasil dibuat ulang' AS status;
SELECT COUNT(*) AS data_backup FROM t_lhc_backup_old;

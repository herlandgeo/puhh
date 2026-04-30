-- Migration: Tambah tabel t_lhc_pengukuran
-- Jalankan sekali: docker exec -i sipuhh_db psql -U sipuhh_user -d sipuhh < scripts/migrate_pengukuran.sql

CREATE TABLE IF NOT EXISTS t_lhc_pengukuran (
    id                   SERIAL PRIMARY KEY,
    id_kayu              VARCHAR(30)  UNIQUE NOT NULL,
    id_barcode           VARCHAR(50),
    tanggal_pengukuran   DATE,
    kode_blok            VARCHAR(50),
    petak                VARCHAR(20),
    jenis                VARCHAR(100) NOT NULL,
    kelompok_jenis       VARCHAR(20)  NOT NULL CHECK (kelompok_jenis IN ('Meranti','RC')),
    no_pohon             VARCHAR(20),
    panjang_m            NUMERIC(8,2)  NOT NULL,
    diameter_pangkal_cm  NUMERIC(8,2),
    diameter_ujung_cm    NUMERIC(8,2),
    diameter_rata_cm     NUMERIC(8,2)  NOT NULL,
    volume_m3            NUMERIC(10,4) NOT NULL,
    kelompok_diameter    VARCHAR(20),
    keterangan           TEXT,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lhcp_blok     ON t_lhc_pengukuran(kode_blok);
CREATE INDEX IF NOT EXISTS idx_lhcp_jenis    ON t_lhc_pengukuran(jenis);
CREATE INDEX IF NOT EXISTS idx_lhcp_tgl      ON t_lhc_pengukuran(tanggal_pengukuran DESC);
CREATE INDEX IF NOT EXISTS idx_lhcp_kel_diam ON t_lhc_pengukuran(kelompok_diameter);

SELECT 'Tabel t_lhc_pengukuran berhasil dibuat' AS status;

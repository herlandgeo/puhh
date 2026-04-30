-- Migration: Tambah kolom koordinat X, Y ke t_lhc
ALTER TABLE t_lhc
    ADD COLUMN IF NOT EXISTS koordinat_x  NUMERIC(12,6),  -- Longitude / Easting
    ADD COLUMN IF NOT EXISTS koordinat_y  NUMERIC(12,6);  -- Latitude  / Northing

CREATE INDEX IF NOT EXISTS idx_lhc_koordinat ON t_lhc(koordinat_x, koordinat_y)
    WHERE koordinat_x IS NOT NULL;

SELECT 'Kolom koordinat X,Y berhasil ditambahkan' AS status;

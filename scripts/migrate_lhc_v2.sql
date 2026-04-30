-- Migration: Update t_lhc — tambah kolom id_petak, id_barcode, faktor_eksploitasi, sortimen
ALTER TABLE t_lhc
    ADD COLUMN IF NOT EXISTS id_petak         VARCHAR(20),
    ADD COLUMN IF NOT EXISTS id_barcode       VARCHAR(50),
    ADD COLUMN IF NOT EXISTS faktor_eksploitasi NUMERIC(5,3) DEFAULT 0.700,
    ADD COLUMN IF NOT EXISTS sortimen         VARCHAR(20)  DEFAULT 'KB';

CREATE INDEX IF NOT EXISTS idx_lhc_barcode  ON t_lhc(id_barcode);
CREATE INDEX IF NOT EXISTS idx_lhc_sortimen ON t_lhc(sortimen);

SELECT 'Migration t_lhc v2 selesai' AS status;

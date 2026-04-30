-- Migration: Tambah kolom status_lhp ke t_lhc_pengukuran
-- Jalankan: docker exec -i sipuhh_db psql -U sipuhh_user -d sipuhh < scripts/migrate_lhc_lhp_link.sql

ALTER TABLE t_lhc_pengukuran
    ADD COLUMN IF NOT EXISTS status_lhp   VARCHAR(15) NOT NULL DEFAULT 'BELUM_LHP'
                                          CHECK (status_lhp IN ('BELUM_LHP','SUDAH_LHP')),
    ADD COLUMN IF NOT EXISTS id_lhp_kayu  VARCHAR(30),   -- FK ke t_lhp_batang.id_kayu
    ADD COLUMN IF NOT EXISTS tgl_lhp      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS created_by_lhp INTEGER REFERENCES m_user(id);

-- Index untuk filter cepat
CREATE INDEX IF NOT EXISTS idx_lhcp_status_lhp ON t_lhc_pengukuran(status_lhp);
CREATE INDEX IF NOT EXISTS idx_lhcp_id_lhp     ON t_lhc_pengukuran(id_lhp_kayu);

-- Tambah kolom sumber_lhc ke t_lhp_batang (opsional, untuk traceability)
ALTER TABLE t_lhp_batang
    ADD COLUMN IF NOT EXISTS sumber_lhc_id INTEGER REFERENCES t_lhc_pengukuran(id);

SELECT 'Migration selesai' AS status;

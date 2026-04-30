-- Migration: Tambah kolom kontraktor ke t_lhc_pengukuran
-- Jalankan sekali:
-- docker exec -i sipuhh_db psql -U sipuhh_user -d sipuhh < scripts/migrate_pengukuran_add_kontraktor.sql

ALTER TABLE t_lhc_pengukuran
    ADD COLUMN IF NOT EXISTS kontraktor VARCHAR(150);

CREATE INDEX IF NOT EXISTS idx_lhcp_kontraktor ON t_lhc_pengukuran(kontraktor);

SELECT 'Kolom kontraktor berhasil ditambahkan ke t_lhc_pengukuran' AS status;

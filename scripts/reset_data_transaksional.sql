-- ============================================================
-- SIPUHH v2 — Script Reset Data Transaksional
-- PERHATIAN: Script ini menghapus SEMUA data operasional secara
-- permanen. Pastikan sudah backup sebelum menjalankan.
--
-- Yang DIHAPUS: Scan log, Penjualan, Bucking, LMKB, BAP, LHP, LHC, Audit Log
-- Yang DIPERTAHANKAN: m_user, m_jenis_kayu, m_blok_rkt, dan tabel master lainnya
-- ============================================================

BEGIN;

-- 1. Hapus detail LMKB terlebih dahulu (FK ke parent)
TRUNCATE TABLE t_lmkb_detail RESTART IDENTITY CASCADE;

-- 2. Hapus LMKB
TRUNCATE TABLE t_lmkb RESTART IDENTITY CASCADE;

-- 3. Hapus detail Berita Acara
TRUNCATE TABLE t_ba_detail RESTART IDENTITY CASCADE;

-- 4. Hapus Berita Acara
TRUNCATE TABLE t_berita_acara RESTART IDENTITY CASCADE;

-- 5. Hapus scan log terlebih dahulu (FK ke t_lhp_batang)
TRUNCATE TABLE t_scan_log RESTART IDENTITY CASCADE;

-- 6. Hapus penjualan (FK ke t_lhp_batang)
TRUNCATE TABLE t_penjualan RESTART IDENTITY CASCADE;

-- 7. Hapus bucking (FK ke t_lhp_batang)
TRUNCATE TABLE t_bucking RESTART IDENTITY CASCADE;

-- 8. Hapus LHP batang (setelah penjualan dan bucking dihapus)
TRUNCATE TABLE t_lhp_batang RESTART IDENTITY CASCADE;

-- 9. Hapus data LHC / Pengukuran
TRUNCATE TABLE t_lhc_pengukuran RESTART IDENTITY CASCADE;

-- 10. Hapus LHC backup
TRUNCATE TABLE t_lhc_backup RESTART IDENTITY CASCADE;

-- 11. Hapus LHC original
TRUNCATE TABLE t_lhc RESTART IDENTITY CASCADE;

-- 12. Hapus audit log
TRUNCATE TABLE audit_log RESTART IDENTITY CASCADE;

COMMIT;

-- Verifikasi setelah reset
SELECT 'scan_log'           AS tabel, COUNT(*) AS sisa FROM t_scan_log              UNION ALL
SELECT 'penjualan',         COUNT(*) FROM t_penjualan                               UNION ALL
SELECT 'bucking',           COUNT(*) FROM t_bucking                                 UNION ALL
SELECT 'lmkb_detail',       COUNT(*) FROM t_lmkb_detail                             UNION ALL
SELECT 'lmkb',              COUNT(*) FROM t_lmkb                                    UNION ALL
SELECT 'ba_detail',         COUNT(*) FROM t_ba_detail                               UNION ALL
SELECT 'berita_acara',      COUNT(*) FROM t_berita_acara                            UNION ALL
SELECT 'lhp_batang',        COUNT(*) FROM t_lhp_batang                              UNION ALL
SELECT 'lhc_pengukuran',    COUNT(*) FROM t_lhc_pengukuran                          UNION ALL
SELECT 'lhc',               COUNT(*) FROM t_lhc                                     UNION ALL
SELECT 'lhc_backup',        COUNT(*) FROM t_lhc_backup                              UNION ALL
SELECT 'audit_log',         COUNT(*) FROM audit_log                                 UNION ALL
SELECT '--- Master Data ---', NULL                                                  UNION ALL
SELECT 'm_user (dipertahankan)', COUNT(*) FROM m_user                               UNION ALL
SELECT 'm_blok_rkt',        COUNT(*) FROM m_blok_rkt                                UNION ALL
SELECT 'm_jenis_kayu',      COUNT(*) FROM m_jenis_kayu;

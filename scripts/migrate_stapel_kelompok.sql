-- migrate_stapel_kelompok.sql
-- Tambah: kelompok_jenis + id_stapel + id_barcode ke t_stapel_meter
--         kolom yang hilang di t_penjualan_stapel
--         tabel m_role_permission untuk manajemen hak akses dinamis

-- ══════════════════════════════════════════════════════════
-- 1. t_stapel_meter — tambah kolom identitas & kelompok
-- ══════════════════════════════════════════════════════════
ALTER TABLE t_stapel_meter
  ADD COLUMN IF NOT EXISTS kelompok_jenis VARCHAR(20),
  ADD COLUMN IF NOT EXISTS id_stapel      VARCHAR(30),
  ADD COLUMN IF NOT EXISTS id_barcode     VARCHAR(60);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stapel_meter_id_stapel
  ON t_stapel_meter(id_stapel) WHERE id_stapel IS NOT NULL;

-- ══════════════════════════════════════════════════════════
-- 2. t_penjualan_stapel — tambah kolom yang sudah dipakai backend
-- ══════════════════════════════════════════════════════════
ALTER TABLE t_penjualan_stapel
  ADD COLUMN IF NOT EXISTS no_po          VARCHAR(50),
  ADD COLUMN IF NOT EXISTS alamat         TEXT,
  ADD COLUMN IF NOT EXISTS lokasi_bongkar VARCHAR(200),
  ADD COLUMN IF NOT EXISTS id_customer    INTEGER;

-- ══════════════════════════════════════════════════════════
-- 3. m_role_permission — hak akses per role (frontend visibility)
-- ══════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS m_role_permission (
  id            SERIAL PRIMARY KEY,
  feature_key   VARCHAR(100) NOT NULL UNIQUE,
  feature_label VARCHAR(200) NOT NULL,
  feature_group VARCHAR(100) NOT NULL,
  viewer        BOOLEAN NOT NULL DEFAULT FALSE,
  operator      BOOLEAN NOT NULL DEFAULT FALSE,
  admin_role    BOOLEAN NOT NULL DEFAULT FALSE,
  superadmin    BOOLEAN NOT NULL DEFAULT TRUE,
  is_locked     BOOLEAN NOT NULL DEFAULT FALSE,
  lock_note     TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by    INTEGER
);

-- ══════════════════════════════════════════════════════════
-- 4. Seed default permissions
-- ══════════════════════════════════════════════════════════
INSERT INTO m_role_permission
  (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin, is_locked, lock_note)
VALUES
  ('view_dashboard',   'Lihat Dashboard & Stok',          'Data & Stok',      true,  true,  true,  true,  false, NULL),
  ('view_lhc_lhp',     'Lihat Data LHC / LHP / BCK',      'Data & Stok',      true,  true,  true,  true,  false, NULL),
  ('view_stapel',      'Lihat Data Stapel Meter',          'Data & Stok',      true,  true,  true,  true,  false, NULL),
  ('view_penjualan',   'Lihat Data Penjualan',             'Data & Stok',      true,  true,  true,  true,  false, NULL),
  ('input_lhc',        'Input LHC (Upload / Manual)',      'Data & Stok',      false, true,  true,  true,  false, NULL),
  ('input_lhp',        'Input LHP & Bucking',              'Data & Stok',      false, true,  true,  true,  false, NULL),
  ('input_stapel',     'Input Stapel Meter',               'Data & Stok',      false, true,  true,  true,  false, NULL),
  ('input_penjualan',  'Input Penjualan',                  'Data & Stok',      false, true,  true,  true,  false, NULL),
  ('edit_lhc_lhp',     'Edit Data LHC / LHP / BCK',       'Edit & Hapus',     false, true,  false, true,  true,  'Admin diblokir (audit trail)'),
  ('edit_penjualan',   'Edit / Batal Penjualan',           'Edit & Hapus',     false, true,  false, true,  true,  'Admin diblokir (audit trail)'),
  ('hapus_bucking',    'Hapus Potongan Bucking',           'Edit & Hapus',     false, true,  false, true,  false, NULL),
  ('void_batang',      'Void Batang LHP',                  'Edit & Hapus',     false, true,  false, true,  false, NULL),
  ('generate_laporan', 'Generate LMKB / BAP / SIPASHUT',  'Laporan & Master', false, true,  true,  true,  false, NULL),
  ('download_psdh',    'Download PSDH / DR',               'Laporan & Master', false, true,  true,  true,  false, NULL),
  ('kirim_email',      'Kirim Email Laporan',              'Laporan & Master', false, true,  true,  true,  false, NULL),
  ('master_data',      'Master Data (Jenis, Blok…)',       'Laporan & Master', false, false, true,  true,  false, NULL),
  ('master_customer',  'Master Customer',                  'Laporan & Master', false, false, true,  true,  false, NULL),
  ('lihat_audit',      'Lihat Audit Log',                  'Administrasi',     false, false, true,  true,  false, NULL),
  ('export_audit',     'Export Audit Log',                 'Administrasi',     false, false, true,  true,  false, NULL),
  ('lihat_users',      'Lihat Daftar User',                'Administrasi',     false, false, true,  true,  false, NULL),
  ('tambah_user',      'Tambah / Edit User',               'Administrasi',     false, false, false, true,  false, NULL),
  ('reset_password',   'Reset Password User',              'Administrasi',     false, false, false, true,  false, NULL),
  ('nonaktif_user',    'Nonaktifkan User',                 'Administrasi',     false, false, false, true,  false, NULL)
ON CONFLICT (feature_key) DO NOTHING;

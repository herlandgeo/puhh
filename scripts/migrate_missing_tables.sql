-- ══════════════════════════════════════════════════════════
-- migrate_missing_tables.sql
-- Jalankan SEKALI pada database yang sudah ada.
-- Menambah tabel & kolom yang belum ada di init_db.sql awal.
-- Aman dijalankan ulang (IF NOT EXISTS / ON CONFLICT).
-- ══════════════════════════════════════════════════════════

-- ── 1. t_app_config (landing page config) ─────────────────
CREATE TABLE IF NOT EXISTS t_app_config (
    key        VARCHAR(100) PRIMARY KEY,
    value      TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO t_app_config (key, value) VALUES
    ('landing_photo_url',    ''),
    ('landing_audio_url',    ''),
    ('landing_audio_enabled','true')
ON CONFLICT (key) DO NOTHING;

-- ── 2. t_buku_ukur ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS t_buku_ukur (
    id            SERIAL PRIMARY KEY,
    id_batang     VARCHAR(100) NOT NULL,
    no_buku_ukur  VARCHAR(100) NOT NULL,
    tanggal       DATE,
    status        VARCHAR(20) DEFAULT 'belum_lhp'
                  CHECK (status IN ('sudah_lhp','belum_lhp')),
    keterangan    TEXT,
    created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_buku_ukur_id_batang ON t_buku_ukur(id_batang);

-- ── 3. t_penarikan_kayu ───────────────────────────────────
CREATE TABLE IF NOT EXISTS t_penarikan_kayu (
    id               SERIAL PRIMARY KEY,
    kode_blok        VARCHAR(50),
    id_petak         VARCHAR(20),
    tanggal          DATE NOT NULL,
    luas_ha          NUMERIC(10,2),
    jumlah_pohon     INTEGER,
    volume_m3        NUMERIC(12,4),
    keterangan       TEXT,
    no_bap           VARCHAR(50),
    kode_kontraktor  VARCHAR(20),
    created_by       VARCHAR(50),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (kode_blok) REFERENCES m_blok_rkt(kode_blok) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_penarikan_kode_blok ON t_penarikan_kayu(kode_blok);
CREATE INDEX IF NOT EXISTS idx_penarikan_id_petak  ON t_penarikan_kayu(id_petak);
CREATE INDEX IF NOT EXISTS idx_penarikan_tanggal   ON t_penarikan_kayu(tanggal);

-- Jika tabel sudah ada tapi kolom kode_kontraktor belum ada
ALTER TABLE t_penarikan_kayu
    ADD COLUMN IF NOT EXISTS kode_kontraktor VARCHAR(20);

-- ── 4. m_role_permission ──────────────────────────────────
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
INSERT INTO m_role_permission
    (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin, is_locked, lock_note)
VALUES
    ('view_dashboard',   'Lihat Dashboard & Stok',         'Data & Stok',      true,  true,  true,  true,  false, NULL),
    ('view_lhc_lhp',     'Lihat Data LHC / LHP / BCK',     'Data & Stok',      true,  true,  true,  true,  false, NULL),
    ('view_stapel',      'Lihat Data Stapel Meter',         'Data & Stok',      true,  true,  true,  true,  false, NULL),
    ('view_penjualan',   'Lihat Data Penjualan',            'Data & Stok',      true,  true,  true,  true,  false, NULL),
    ('input_lhc',        'Input LHC (Upload / Manual)',     'Data & Stok',      false, true,  true,  true,  false, NULL),
    ('input_lhp',        'Input LHP & Bucking',             'Data & Stok',      false, true,  true,  true,  false, NULL),
    ('input_stapel',     'Input Stapel Meter',              'Data & Stok',      false, true,  true,  true,  false, NULL),
    ('input_penjualan',  'Input Penjualan',                 'Data & Stok',      false, true,  true,  true,  false, NULL),
    ('edit_lhc_lhp',     'Edit Data LHC / LHP / BCK',      'Edit & Hapus',     false, true,  false, true,  true,  'Admin diblokir (audit trail)'),
    ('edit_penjualan',   'Edit / Batal Penjualan',          'Edit & Hapus',     false, true,  false, true,  true,  'Admin diblokir (audit trail)'),
    ('hapus_bucking',    'Hapus Potongan Bucking',          'Edit & Hapus',     false, true,  false, true,  false, NULL),
    ('void_batang',      'Void Batang LHP',                 'Edit & Hapus',     false, true,  false, true,  false, NULL),
    ('generate_laporan', 'Generate LMKB / BAP / SIPASHUT', 'Laporan & Master', false, true,  true,  true,  false, NULL),
    ('download_psdh',    'Download PSDH / DR',              'Laporan & Master', false, true,  true,  true,  false, NULL),
    ('kirim_email',      'Kirim Email Laporan',             'Laporan & Master', false, true,  true,  true,  false, NULL),
    ('master_data',      'Master Data (Jenis, Blok…)',      'Laporan & Master', false, false, true,  true,  false, NULL),
    ('master_customer',  'Master Customer',                 'Laporan & Master', false, false, true,  true,  false, NULL),
    ('lihat_audit',      'Lihat Audit Log',                 'Administrasi',     false, false, true,  true,  false, NULL),
    ('export_audit',     'Export Audit Log',                'Administrasi',     false, false, true,  true,  false, NULL),
    ('lihat_users',      'Lihat Daftar User',               'Administrasi',     false, false, true,  true,  false, NULL),
    ('tambah_user',      'Tambah / Edit User',              'Administrasi',     false, false, false, true,  false, NULL),
    ('reset_password',   'Reset Password User',             'Administrasi',     false, false, false, true,  false, NULL),
    ('nonaktif_user',    'Nonaktifkan User',                'Administrasi',     false, false, false, true,  false, NULL)
ON CONFLICT (feature_key) DO NOTHING;

-- ── 5. t_stapel_meter — kolom tambahan ────────────────────
ALTER TABLE t_stapel_meter
    ADD COLUMN IF NOT EXISTS kelompok_jenis VARCHAR(20),
    ADD COLUMN IF NOT EXISTS id_stapel      VARCHAR(30),
    ADD COLUMN IF NOT EXISTS id_barcode     VARCHAR(60);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stapel_meter_id_stapel
    ON t_stapel_meter(id_stapel) WHERE id_stapel IS NOT NULL;

-- ── 6. t_lhc_pengukuran — kolom tambahan dari lapangan ───
ALTER TABLE t_lhc_pengukuran
    ADD COLUMN IF NOT EXISTS kontraktor VARCHAR(150),
    ADD COLUMN IF NOT EXISTS gr         NUMERIC(8,2)  DEFAULT 0,
    ADD COLUMN IF NOT EXISTS pct_gr     NUMERIC(6,2)  DEFAULT 0,
    ADD COLUMN IF NOT EXISTS vol_gr     NUMERIC(10,4) DEFAULT 0;

-- ── 7. t_penjualan_stapel — kolom tambahan ────────────────
ALTER TABLE t_penjualan_stapel
    ADD COLUMN IF NOT EXISTS no_po          VARCHAR(50),
    ADD COLUMN IF NOT EXISTS alamat         TEXT,
    ADD COLUMN IF NOT EXISTS lokasi_bongkar VARCHAR(200),
    ADD COLUMN IF NOT EXISTS id_customer    INTEGER;

-- ── 7. t_gis_layers ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS t_gis_layers (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    geojson     TEXT,
    style       JSONB,
    created_by  INTEGER,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_gis_layers_created ON t_gis_layers(created_at);

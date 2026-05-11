-- ══════════════════════════════════════════════════════════
-- SIPUHH v2 — PostgreSQL Schema (Consolidated)
-- PT. ITCI Kartika Utama
-- Terakhir diperbarui: 2026-04-17
-- ══════════════════════════════════════════════════════════
-- File ini adalah satu-satunya sumber kebenaran schema.
-- Semua migration terpisah sudah dikonsolidasi ke sini.
-- ══════════════════════════════════════════════════════════

-- Extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_trgm;  -- untuk full-text search

-- ── ENUM types ───────────────────────────────────────────
CREATE TYPE role_user      AS ENUM ('superadmin','admin','operator','viewer');
CREATE TYPE status_aktif   AS ENUM ('Aktif','Nonaktif');
CREATE TYPE jenis_tpk_enum AS ENUM ('Hutan','Antara','Industri');
CREATE TYPE aksi_scan      AS ENUM ('MASUK','KELUAR','CEK');
CREATE TYPE status_batang  AS ENUM ('AKTIF','TERJUAL','DIBUCKING','VOID');

-- ════════════════════════════════════════════════════════
-- MASTER TABLES
-- ════════════════════════════════════════════════════════

CREATE TABLE m_user (
    id            SERIAL PRIMARY KEY,
    username      VARCHAR(50)  UNIQUE NOT NULL,
    nama          VARCHAR(100) NOT NULL,
    jabatan       VARCHAR(100),
    no_hp         VARCHAR(20),
    password_hash VARCHAR(255) NOT NULL,
    role          role_user    NOT NULL DEFAULT 'operator',
    status        status_aktif NOT NULL DEFAULT 'Aktif',
    last_login    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_blok_rkt (
    kode_blok     VARCHAR(50)  PRIMARY KEY,
    nama_blok     VARCHAR(100) NOT NULL,
    tahun_rkt     VARCHAR(10),
    luas_ha       NUMERIC(10,2),
    jenis_hutan   VARCHAR(50),
    status        status_aktif NOT NULL DEFAULT 'Aktif',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_jenis_kayu (
    kode_jenis    VARCHAR(10)  PRIMARY KEY,
    nama_jenis    VARCHAR(100) NOT NULL,
    kelompok      VARCHAR(20)  NOT NULL CHECK (kelompok IN ('Meranti','RC')),
    tarif_psdh    NUMERIC(12,2) DEFAULT 0,
    tarif_dr      NUMERIC(12,2) DEFAULT 0,
    status        status_aktif NOT NULL DEFAULT 'Aktif',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_pembeli (
    kode_pembeli  VARCHAR(20)  PRIMARY KEY,
    nama_pembeli  VARCHAR(150) NOT NULL,
    alamat        TEXT,
    no_iui        VARCHAR(50),
    no_hp         VARCHAR(20),
    email         VARCHAR(100),
    status        status_aktif NOT NULL DEFAULT 'Aktif',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_tpk (
    kode_tpk      VARCHAR(20)  PRIMARY KEY,
    nama_tpk      VARCHAR(100) NOT NULL,
    jenis_tpk     jenis_tpk_enum NOT NULL DEFAULT 'Antara',
    lokasi        VARCHAR(200),
    kapasitas_m3  NUMERIC(12,2),
    no_hp_petugas VARCHAR(20),
    status        status_aktif NOT NULL DEFAULT 'Aktif',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_kontraktor (
    kode_kontraktor VARCHAR(20)  PRIMARY KEY,
    nama_kontraktor VARCHAR(150) NOT NULL,
    no_kontrak      VARCHAR(50),
    status          status_aktif NOT NULL DEFAULT 'Aktif',
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_petak (
    id_petak      SERIAL PRIMARY KEY,
    kode_blok     VARCHAR(50) REFERENCES m_blok_rkt(kode_blok),
    nama_petak    VARCHAR(20) NOT NULL,
    luas_ha       NUMERIC(10,2),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE m_petugas (
    id          SERIAL PRIMARY KEY,
    nama        VARCHAR(200) NOT NULL,
    jabatan     VARCHAR(200) NOT NULL,
    jenis       VARCHAR(50)  NOT NULL DEFAULT 'petugas',
    no_reg      VARCHAR(100),
    status      VARCHAR(20)  DEFAULT 'Aktif',
    created_at  TIMESTAMP    DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_petugas_nama_jabatan ON m_petugas (LOWER(nama), LOWER(jabatan));

-- ════════════════════════════════════════════════════════
-- MASTER — CUSTOMER (lebih lengkap dari m_pembeli)
-- ════════════════════════════════════════════════════════

CREATE TABLE m_customer (
    id                        SERIAL PRIMARY KEY,
    kode_customer             VARCHAR(20)  UNIQUE NOT NULL,
    nama_customer             VARCHAR(150) NOT NULL,
    alamat                    TEXT,
    no_iui                    VARCHAR(50),
    no_kontrak                VARCHAR(100),
    no_po                     VARCHAR(100),
    no_hp                     VARCHAR(20),
    email                     VARCHAR(100),
    status                    VARCHAR(20)  NOT NULL DEFAULT 'Aktif',
    created_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    -- Kolom tambahan
    no_siup                   VARCHAR(50),
    no_npwp                   VARCHAR(30),
    tgl_kontrak               DATE,
    tgl_kontrak_berakhir      DATE,
    nilai_kontrak             NUMERIC(18,2),
    tgl_po                    DATE,
    kota                      VARCHAR(100),
    provinsi                  VARCHAR(100),
    no_fax                    VARCHAR(20),
    nama_pic                  VARCHAR(150),
    jabatan_pic               VARCHAR(100),
    hp_pic                    VARCHAR(20),
    keterangan                TEXT,
    updated_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    volume_kontrak_meranti_m3 NUMERIC(12,4),
    volume_kontrak_rc_m3      NUMERIC(12,4)
);

CREATE TABLE m_customer_po (
    id                SERIAL PRIMARY KEY,
    id_customer       INTEGER NOT NULL REFERENCES m_customer(id) ON DELETE CASCADE,
    no_po_kontrak     VARCHAR(150) NOT NULL,
    volume_meranti_m3 NUMERIC(12,4),
    volume_rc_m3      NUMERIC(12,4),
    tgl_mulai         DATE,
    tgl_berakhir      DATE,
    status            VARCHAR(20) NOT NULL DEFAULT 'Aktif',
    keterangan        TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE m_customer_lokasi (
    id          SERIAL PRIMARY KEY,
    id_customer INTEGER NOT NULL REFERENCES m_customer(id) ON DELETE CASCADE,
    jenis       VARCHAR(20) NOT NULL CHECK (jenis IN ('alamat','lokasi_bongkar','tujuan')),
    label       VARCHAR(200) NOT NULL,
    nilai       TEXT NOT NULL,
    urutan      INTEGER DEFAULT 0,
    aktif       BOOLEAN DEFAULT TRUE,
    created_at  TIMESTAMP DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════
-- MASTER — KONFIGURASI
-- ════════════════════════════════════════════════════════

CREATE TABLE m_email_config (
    id          SERIAL PRIMARY KEY,
    smtp_host   VARCHAR(150) NOT NULL,
    smtp_port   INTEGER      NOT NULL DEFAULT 587,
    smtp_user   VARCHAR(150) NOT NULL,
    smtp_pass   VARCHAR(255) NOT NULL,
    from_name   VARCHAR(150) DEFAULT 'SIPUHH ITCI',
    from_email  VARCHAR(150) NOT NULL,
    use_tls     BOOLEAN      NOT NULL DEFAULT TRUE,
    aktif       BOOLEAN      NOT NULL DEFAULT TRUE,
    keterangan  TEXT,
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE m_konfigurasi_laporan (
    kunci      VARCHAR(100) PRIMARY KEY,
    nilai      TEXT,
    label      VARCHAR(200),
    grup       VARCHAR(100),
    urutan     INTEGER      DEFAULT 0,
    tipe       VARCHAR(30)  DEFAULT 'text',
    updated_at TIMESTAMP    DEFAULT NOW()
);

CREATE TABLE m_wa_config (
    id          SERIAL PRIMARY KEY,
    device_id   TEXT,
    token       TEXT,
    nomor_wa    TEXT,
    aktif       BOOLEAN DEFAULT FALSE,
    keterangan  TEXT,
    updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — LHC (Laporan Hasil Cruising)
-- ════════════════════════════════════════════════════════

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
    id_barcode          VARCHAR(100) UNIQUE,
    no_pohon            VARCHAR(20),
    jenis               VARCHAR(100),
    kelompok_jenis      VARCHAR(20),
    diameter_cm         NUMERIC(8,2),
    tinggi_m            NUMERIC(8,2),
    volume_m3           NUMERIC(10,4),
    faktor_eksploitasi  NUMERIC(5,3)  DEFAULT 0.700,
    kelompok_diameter   VARCHAR(20),
    sortimen            VARCHAR(30),
    koordinat_x         NUMERIC(15,6),
    koordinat_y         NUMERIC(15,6),
    keterangan          TEXT,
    -- Metadata
    created_by          INTEGER,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — LHC Pengukuran (data pengukuran lapangan)
-- ════════════════════════════════════════════════════════

CREATE TABLE t_lhc_pengukuran (
    id                  SERIAL PRIMARY KEY,
    id_kayu             VARCHAR(50)  UNIQUE NOT NULL,
    id_barcode          VARCHAR(100) UNIQUE,
    tanggal_pengukuran  DATE,
    kode_blok           VARCHAR(50),
    petak               VARCHAR(20),
    jenis               VARCHAR(100),
    kelompok_jenis      VARCHAR(20),
    no_pohon            VARCHAR(20),
    panjang_m           NUMERIC(8,2),
    diameter_pangkal_cm NUMERIC(8,2),
    diameter_ujung_cm   NUMERIC(8,2),
    diameter_rata_cm    NUMERIC(8,2),
    volume_m3           NUMERIC(10,4),
    kelompok_diameter   VARCHAR(20),
    keterangan          TEXT,
    -- Link ke LHP
    status_lhp          VARCHAR(20)  DEFAULT 'BELUM_LHP',
    id_lhp_kayu         VARCHAR(50),
    tgl_lhp             TIMESTAMP,
    created_by_lhp      INTEGER,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    -- Tambahan dari lapangan
    kontraktor          VARCHAR(150),
    gr                  NUMERIC(8,2)  DEFAULT 0,
    pct_gr              NUMERIC(6,2)  DEFAULT 0,
    vol_gr              NUMERIC(10,4) DEFAULT 0
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — LHP (Laporan Hasil Produksi)
-- ════════════════════════════════════════════════════════

CREATE TABLE t_lhp_batang (
    id_kayu               VARCHAR(20)  PRIMARY KEY,
    id_barcode            VARCHAR(50)  UNIQUE,
    tahun_produksi        SMALLINT,
    kode_blok             VARCHAR(50),
    tahun_rkt             VARCHAR(10),
    tpk_hutan             VARCHAR(20),
    no_urut               INTEGER,
    petak                 VARCHAR(20),
    jenis                 VARCHAR(100) NOT NULL,
    kelompok_jenis        VARCHAR(20)  NOT NULL CHECK (kelompok_jenis IN ('Meranti','RC')),
    no_pohon              INTEGER,
    panjang_m             NUMERIC(8,2) NOT NULL,
    diameter_pangkal_cm   NUMERIC(8,2),
    diameter_ujung_cm     NUMERIC(8,2),
    diameter_rata_cm      NUMERIC(8,2) NOT NULL,
    volume_m3             NUMERIC(10,4) NOT NULL,
    gr                    NUMERIC(8,2)  DEFAULT 0,
    pct_gr                NUMERIC(6,2)  DEFAULT 0,
    vol_gr                NUMERIC(10,4) DEFAULT 0,
    keterangan            TEXT,
    kelompok_diameter     VARCHAR(10)
        GENERATED ALWAYS AS (
            CASE
                WHEN diameter_rata_cm < 20 THEN 'KBK'
                WHEN diameter_rata_cm < 30 THEN 'KBS'
                ELSE 'KBB'
            END
        ) STORED,
    sortimen              VARCHAR(20) DEFAULT 'KB',
    kontraktor            VARCHAR(150),
    status_baris          status_batang NOT NULL DEFAULT 'AKTIF',
    no_skshhk_asal        VARCHAR(50),
    tpk_tujuan            VARCHAR(20),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by            INTEGER REFERENCES m_user(id),
    -- Kolom dari migration (LHP dokumen & link ke pengukuran)
    no_lhp                VARCHAR(50),
    tanggal_lhp           DATE,
    sumber_pengukuran_id  INTEGER,
    sumber_lhc_id         INTEGER
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — BUCKING (pemotongan batang)
-- ════════════════════════════════════════════════════════

CREATE TABLE t_bucking (
    id                  SERIAL PRIMARY KEY,
    id_batang_induk     VARCHAR(20)  NOT NULL REFERENCES t_lhp_batang(id_kayu),
    id_potongan         VARCHAR(30)  UNIQUE NOT NULL,
    id_barcode_potongan VARCHAR(60),
    no_urut_potongan    SMALLINT     NOT NULL DEFAULT 1,
    panjang_m           NUMERIC(8,2) NOT NULL,
    diameter_pangkal_cm NUMERIC(8,2),
    diameter_ujung_cm   NUMERIC(8,2),
    diameter_rata_cm    NUMERIC(8,2) NOT NULL,
    volume_m3           NUMERIC(10,4) NOT NULL,
    keterangan          TEXT,
    status              VARCHAR(15)  NOT NULL DEFAULT 'AKTIF',
    created_by          INTEGER REFERENCES m_user(id),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    tanggal_bucking     DATE
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — PENJUALAN
-- ════════════════════════════════════════════════════════

CREATE TABLE t_penjualan (
    id              SERIAL PRIMARY KEY,
    id_kayu         VARCHAR(20) NOT NULL,  -- no FK: menyimpan id_lhp atau id_potongan (bucking)
    id_kayu_bucking VARCHAR(20),
    no_skshhk       VARCHAR(50),
    no_dkb          VARCHAR(50),
    tanggal_skshhk  DATE,
    kode_pembeli    VARCHAR(20) REFERENCES m_pembeli(kode_pembeli),
    pembeli         VARCHAR(150),
    tujuan_skshhk   VARCHAR(200),
    volume_jual     NUMERIC(10,4),
    is_bucking      BOOLEAN DEFAULT FALSE,
    keterangan      TEXT,
    po_perjanjian   VARCHAR(50),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by      INTEGER REFERENCES m_user(id),
    UNIQUE (id_kayu, is_bucking)
);

-- ════════════════════════════════════════════════════════
-- TRANSAKSI — DR/PSDH (pembayaran iuran)
-- ════════════════════════════════════════════════════════

CREATE TABLE t_dr_psdh (
    id                SERIAL PRIMARY KEY,
    id_barcode_ref    VARCHAR(50) REFERENCES t_lhp_batang(id_barcode),
    nomor_elhp        VARCHAR(100),
    kode_billing_psdh VARCHAR(50),
    ntpn_psdh         VARCHAR(50),
    tanggal_psdh      DATE,
    kode_billing_dr   VARCHAR(50),
    ntpn_dr           VARCHAR(50),
    tanggal_dr        DATE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════
-- TRACKING TPK — QR SCAN LOG
-- ════════════════════════════════════════════════════════

CREATE TABLE t_scan_log (
    id          SERIAL PRIMARY KEY,
    id_kayu     VARCHAR(20) NOT NULL REFERENCES t_lhp_batang(id_kayu),
    aksi        aksi_scan   NOT NULL,
    kode_tpk    VARCHAR(20) REFERENCES m_tpk(kode_tpk),
    no_skshhk   VARCHAR(50),
    petugas     VARCHAR(100),
    keterangan  TEXT,
    wa_sent     BOOLEAN DEFAULT FALSE,
    scan_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE t_qr_batch (
    id          SERIAL PRIMARY KEY,
    nama        VARCHAR(100),
    ids_kayu    TEXT[] NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    created_by  INTEGER REFERENCES m_user(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at     TIMESTAMPTZ,
    keterangan  TEXT
);

-- ════════════════════════════════════════════════════════
-- DOKUMEN — Berita Acara Pemeriksaan
-- ════════════════════════════════════════════════════════

CREATE TABLE t_berita_acara (
    id          SERIAL PRIMARY KEY,
    no_ba       VARCHAR(50) UNIQUE NOT NULL,
    tanggal_ba  DATE NOT NULL,
    jenis_ba    VARCHAR(50),
    kode_tpk    VARCHAR(20) REFERENCES m_tpk(kode_tpk),
    petugas_p2lhp VARCHAR(100),
    total_batang  INTEGER DEFAULT 0,
    total_volume  NUMERIC(12,4) DEFAULT 0,
    keterangan    TEXT,
    file_path     VARCHAR(255),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by    INTEGER REFERENCES m_user(id)
);

CREATE TABLE t_ba_detail (
    id          SERIAL PRIMARY KEY,
    id_ba       INTEGER NOT NULL REFERENCES t_berita_acara(id) ON DELETE CASCADE,
    id_kayu     VARCHAR(20),  -- NO FK: bisa berisi id_lhp_batang ATAU id_potongan (bucking)
    volume_m3   NUMERIC(10,4),
    keterangan  TEXT
);

-- ════════════════════════════════════════════════════════
-- LMKB (Laporan Mutasi Kayu Bulat)
-- ════════════════════════════════════════════════════════

CREATE TABLE t_lmkb (
    id          SERIAL PRIMARY KEY,
    tahun       SMALLINT NOT NULL,
    bulan       SMALLINT NOT NULL CHECK (bulan BETWEEN 1 AND 12),
    kode_tpk    VARCHAR(20) REFERENCES m_tpk(kode_tpk),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by  INTEGER REFERENCES m_user(id),
    UNIQUE (tahun, bulan, kode_tpk)
);

CREATE TABLE t_lmkb_detail (
    id          SERIAL PRIMARY KEY,
    id_lmkb     INTEGER NOT NULL REFERENCES t_lmkb(id) ON DELETE CASCADE,
    jenis       VARCHAR(100),
    kelompok    VARCHAR(20),
    saldo_awal_batang  INTEGER   DEFAULT 0,
    saldo_awal_volume  NUMERIC(12,4) DEFAULT 0,
    masuk_batang       INTEGER   DEFAULT 0,
    masuk_volume       NUMERIC(12,4) DEFAULT 0,
    keluar_batang      INTEGER   DEFAULT 0,
    keluar_volume      NUMERIC(12,4) DEFAULT 0,
    saldo_akhir_batang INTEGER   DEFAULT 0,
    saldo_akhir_volume NUMERIC(12,4) DEFAULT 0
);

-- ════════════════════════════════════════════════════════
-- AUDIT LOG
-- ═��══════════════════════════════════════════════════════

CREATE TABLE audit_log (
    id          BIGSERIAL PRIMARY KEY,
    tabel       VARCHAR(50) NOT NULL,
    record_id   VARCHAR(50),
    aksi        VARCHAR(20) NOT NULL CHECK (aksi IN ('INSERT','UPDATE','DELETE')),
    data_lama   JSONB,
    data_baru   JSONB,
    user_id     INTEGER REFERENCES m_user(id),
    ip_address  VARCHAR(45),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ════════════════════════════════════════════════════════
-- INDEXES
-- ════════════════════════════════════════════════════════

-- LHP Batang
CREATE INDEX idx_lhp_blok        ON t_lhp_batang(kode_blok);
CREATE INDEX idx_lhp_jenis       ON t_lhp_batang(jenis);
CREATE INDEX idx_lhp_status      ON t_lhp_batang(status_baris);
CREATE INDEX idx_lhp_kelompok    ON t_lhp_batang(kelompok_jenis);
CREATE INDEX idx_lhp_created     ON t_lhp_batang(created_at DESC);
CREATE INDEX idx_lhp_id_trgm     ON t_lhp_batang USING gin(id_kayu gin_trgm_ops);
CREATE INDEX idx_lhp_jenis_trgm  ON t_lhp_batang USING gin(jenis gin_trgm_ops);

-- Penjualan
CREATE INDEX idx_penjualan_kayu  ON t_penjualan(id_kayu);
CREATE INDEX idx_penjualan_tgl   ON t_penjualan(tanggal_skshhk DESC);
CREATE INDEX idx_penjualan_sk    ON t_penjualan(no_skshhk);

-- Scan Log
CREATE INDEX idx_scan_kayu       ON t_scan_log(id_kayu);
CREATE INDEX idx_scan_at         ON t_scan_log(scan_at DESC);

-- Audit Log
CREATE INDEX idx_audit_tabel     ON audit_log(tabel, created_at DESC);

-- LHC
CREATE INDEX idx_t_lhc_barcode   ON t_lhc(id_barcode);

-- LHC Pengukuran
CREATE INDEX idx_lhc_pengukuran_barcode ON t_lhc_pengukuran(id_barcode);
CREATE INDEX idx_lhc_pengukuran_blok    ON t_lhc_pengukuran(kode_blok);
CREATE INDEX idx_lhc_pengukuran_status  ON t_lhc_pengukuran(status_lhp);

-- Customer
CREATE INDEX idx_customer_po_cust ON m_customer_po(id_customer);

-- DR/PSDH
CREATE INDEX idx_dr_psdh_barcode ON t_dr_psdh(id_barcode_ref);

-- QR Batch
CREATE INDEX idx_qr_batch_status ON t_qr_batch(status);

-- ════════════════════════════════════════════════════════
-- STAPEL METER (Non-Batang)
-- ════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS t_stapel_meter (
    id               SERIAL PRIMARY KEY,
    tanggal          DATE          NOT NULL,
    jenis            VARCHAR(100)  NOT NULL,
    panjang          NUMERIC(10,2) NOT NULL CHECK (panjang > 0),
    lebar            NUMERIC(10,2) NOT NULL CHECK (lebar > 0),
    tinggi           NUMERIC(10,2) NOT NULL CHECK (tinggi > 0),
    volume_sm        NUMERIC(12,2) NOT NULL DEFAULT 0,
    konversi         NUMERIC(6,4)  NOT NULL DEFAULT 0.63,
    volume_konversi  NUMERIC(12,2) NOT NULL DEFAULT 0,
    keterangan       TEXT,
    kelompok_jenis   VARCHAR(20),
    id_stapel        VARCHAR(30),
    id_barcode       VARCHAR(60),
    created_by       INTEGER REFERENCES m_user(id),
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stapel_meter_tanggal  ON t_stapel_meter(tanggal);
CREATE INDEX IF NOT EXISTS idx_stapel_meter_jenis    ON t_stapel_meter(jenis);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stapel_meter_id_stapel
    ON t_stapel_meter(id_stapel) WHERE id_stapel IS NOT NULL;

CREATE TABLE IF NOT EXISTS t_stapel_meter_lhp (
    id               SERIAL PRIMARY KEY,
    no_lhp           VARCHAR(50)   NOT NULL,
    tanggal          DATE          NOT NULL,
    tumpukkan        VARCHAR(100),
    lokasi_petak     VARCHAR(100),
    total_volume     NUMERIC(12,2) NOT NULL CHECK (total_volume > 0),
    keterangan       TEXT,
    created_by       INTEGER REFERENCES m_user(id),
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stapel_lhp_no_lhp  ON t_stapel_meter_lhp(no_lhp);
CREATE INDEX IF NOT EXISTS idx_stapel_lhp_tanggal ON t_stapel_meter_lhp(tanggal);

CREATE TABLE IF NOT EXISTS t_penjualan_stapel (
    id               SERIAL PRIMARY KEY,
    no_skshhk        VARCHAR(50)   NOT NULL,
    no_dkb           VARCHAR(50),
    tanggal          DATE          NOT NULL,
    tujuan           VARCHAR(200),
    jenis            VARCHAR(100)  NOT NULL,
    volume           NUMERIC(12,2) NOT NULL CHECK (volume > 0),
    keterangan       TEXT,
    no_po            VARCHAR(50),
    alamat           TEXT,
    lokasi_bongkar   VARCHAR(200),
    id_customer      INTEGER,
    created_by       INTEGER REFERENCES m_user(id),
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_penjualan_stapel_skshhk  ON t_penjualan_stapel(no_skshhk);
CREATE INDEX IF NOT EXISTS idx_penjualan_stapel_tanggal ON t_penjualan_stapel(tanggal);

-- ════════════════════════════════════════════════════════
-- BUKU UKUR
-- ════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════
-- PENARIKAN KAYU
-- ════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════
-- APP CONFIG (landing page settings)
-- ════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════
-- GIS LAYERS
-- ════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════
-- ROLE PERMISSION
-- ════════════════════════════════════════════════════════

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

-- ════════════════════════════════════════════════════════
-- VIEWS
-- ════════════════════════════════════════════════════════

CREATE OR REPLACE VIEW v_dashboard_summary AS
SELECT
    COUNT(*)                                          AS total_batang,
    COALESCE(SUM(volume_m3), 0)                       AS total_volume,
    COUNT(*) FILTER (WHERE status_baris = 'AKTIF')    AS stok_batang,
    COALESCE(SUM(volume_m3) FILTER (WHERE status_baris = 'AKTIF'), 0) AS stok_volume,
    COUNT(*) FILTER (WHERE status_baris = 'TERJUAL')  AS terjual_batang,
    COALESCE(SUM(volume_m3) FILTER (WHERE status_baris = 'TERJUAL'), 0) AS terjual_volume,
    COUNT(*) FILTER (WHERE gr > 0)                    AS batang_gr,
    COALESCE(SUM(vol_gr) FILTER (WHERE gr > 0), 0)    AS total_vol_gr
FROM t_lhp_batang;

CREATE OR REPLACE VIEW v_penjualan_bulanan AS
SELECT
    DATE_TRUNC('month', tanggal_skshhk) AS bulan,
    pembeli,
    COUNT(*)                             AS jumlah_batang,
    SUM(volume_jual)                     AS total_volume
FROM t_penjualan
WHERE tanggal_skshhk IS NOT NULL AND is_bucking = FALSE
GROUP BY DATE_TRUNC('month', tanggal_skshhk), pembeli
ORDER BY bulan DESC;

-- ════════════════════════════════════════════════════════
-- TRIGGER — updated_at otomatis
-- ════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$;

CREATE TRIGGER trg_lhp_updated_at
    BEFORE UPDATE ON t_lhp_batang
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- ════════════════════════════════════════════════════════
-- DATA MASTER AWAL
-- ════════════════════════════════════════════════════════

INSERT INTO m_blok_rkt (kode_blok, nama_blok, tahun_rkt, jenis_hutan) VALUES
    ('THPB-KUKAR-RKT-2024',    'THPB Kukar RKT 2024',       '2024', 'THPB'),
    ('THPB-KUKAR-RKT-2025',    'THPB Kukar RKT 2025',       '2025', 'THPB'),
    ('THPB-KUKAR-RKT-CO-2024', 'THPB Kukar RKT CO 2024',    '2024', 'THPB'),
    ('TPTJ-KUKAR-RKT-2024',    'TPTJ Kukar RKT 2024',       '2024', 'TPTJ')
ON CONFLICT DO NOTHING;

INSERT INTO m_jenis_kayu (kode_jenis, nama_jenis, kelompok) VALUES
    ('MRT-01','Bangkirai',      'Meranti'), ('MRT-02','Jelutung',       'Meranti'),
    ('MRT-03','Kapur',          'Meranti'), ('MRT-04','Kenuar',         'Meranti'),
    ('MRT-05','Keruing',        'Meranti'), ('MRT-06','Kulim',          'Meranti'),
    ('MRT-07','Meranti Kuning', 'Meranti'), ('MRT-08','Meranti Merah',  'Meranti'),
    ('MRT-09','Meranti Putih',  'Meranti'), ('MRT-10','Merawan',        'Meranti'),
    ('MRT-11','Mersawa',        'Meranti'), ('MRT-12','Nyatoh',         'Meranti'),
    ('MRT-13','Palapi',         'Meranti'), ('MRT-14','Resak',          'Meranti'),
    ('RC-01', 'Benuang',        'RC'),      ('RC-02', 'Bugis',          'RC'),
    ('RC-03', 'Duabanga',       'RC'),      ('RC-04', 'Gempol',         'RC'),
    ('RC-05', 'Gerunggang',     'RC'),      ('RC-06', 'Jabon',          'RC'),
    ('RC-07', 'Jambu-jambu',    'RC'),      ('RC-08', 'Kempas',         'RC'),
    ('RC-09', 'Keranji',        'RC'),      ('RC-10', 'Medang',         'RC'),
    ('RC-11', 'Mempisang',      'RC'),      ('RC-12', 'Mendarahan',     'RC'),
    ('RC-13', 'Puspa',          'RC'),      ('RC-14', 'Rimba Campuran', 'RC'),
    ('RC-15', 'Sengon',         'RC'),      ('RC-16', 'Simpur',         'RC'),
    ('RC-17', 'Tepis',          'RC'),      ('RC-18', 'Terap',          'RC')
ON CONFLICT DO NOTHING;

INSERT INTO m_tpk (kode_tpk, nama_tpk, jenis_tpk, lokasi, kapasitas_m3) VALUES
    ('TPK-HTN-KM88', 'TPK Hutan KM 88',  'Hutan',   'KM 88 Karya Maju', 10000),
    ('TPK-ANT-KM88', 'TPK Antara KM 0',  'Antara',  'KM 0',             15000)
ON CONFLICT DO NOTHING;

INSERT INTO m_pembeli (kode_pembeli, nama_pembeli) VALUES
    ('PB-001', 'CV. Berkah Taka Jaya'),
    ('PB-002', 'Cipto Utomo'),
    ('PB-003', 'H.M Burhanuddin/Ramadani'),
    ('PB-004', 'IUI PT. ITCI Kartika Utama'),
    ('PB-005', 'Muhammad Burhanuddin'),
    ('PB-006', 'PT. Lubrisindo Jaya Gemilang'),
    ('PB-007', 'UD. Asna Setya')
ON CONFLICT DO NOTHING;

INSERT INTO m_kontraktor (kode_kontraktor, nama_kontraktor) VALUES
    ('KTR-001', 'PT ESINDO RIZKY BUANA'),
    ('KTR-002', 'PT LUBRISINDO JAYA GEMILANG')
ON CONFLICT DO NOTHING;

-- User admin default (password: Admin@ITCI2024 — WAJIB GANTI via script)
INSERT INTO m_user (username, nama, jabatan, role, password_hash) VALUES
    ('admin', 'Administrator', 'Administrator Sistem', 'superadmin',
     '$2b$12$placeholder_ganti_via_script')
ON CONFLICT DO NOTHING;

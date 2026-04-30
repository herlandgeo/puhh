-- ══════════════════════════════════════════════════════════
-- Migration: Tabel t_lhc (LHC proper) + m_customer
-- ══════════════════════════════════════════════════════════

-- 1. Tabel LHC yang benar — data inventarisasi pohon berdiri
CREATE TABLE IF NOT EXISTS t_lhc (
    id                SERIAL PRIMARY KEY,
    -- Identitas dokumen
    no_dokumen        VARCHAR(50),
    tanggal_lhc       DATE,
    tahun_rkt         VARCHAR(10),
    kode_blok         VARCHAR(50),
    petak             VARCHAR(20),
    -- Data pohon
    no_pohon          VARCHAR(20),
    jenis             VARCHAR(100),
    kelompok_jenis    VARCHAR(20) CHECK (kelompok_jenis IN ('Meranti','RC')),
    diameter_cm       NUMERIC(8,2),
    tinggi_m          NUMERIC(8,2),
    volume_m3         NUMERIC(10,4),
    kelompok_diameter VARCHAR(20),
    keterangan        TEXT,
    -- Metadata
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by        INTEGER REFERENCES m_user(id)
);

-- Hapus constraint lama jika ada (tabel lama tidak punya semua kolom)
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='t_lhc' AND column_name='no_dokumen'
    ) THEN
        ALTER TABLE t_lhc ADD COLUMN no_dokumen   VARCHAR(50);
        ALTER TABLE t_lhc ADD COLUMN tanggal_lhc  DATE;
        ALTER TABLE t_lhc ADD COLUMN tahun_rkt    VARCHAR(10);
        ALTER TABLE t_lhc ADD COLUMN kelompok_jenis VARCHAR(20);
        ALTER TABLE t_lhc ADD COLUMN kelompok_diameter VARCHAR(20);
        ALTER TABLE t_lhc ADD COLUMN created_by   INTEGER REFERENCES m_user(id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_lhc_blok  ON t_lhc(kode_blok);
CREATE INDEX IF NOT EXISTS idx_lhc_tgl   ON t_lhc(tanggal_lhc DESC);
CREATE INDEX IF NOT EXISTS idx_lhc_jenis ON t_lhc(jenis);

-- 2. Tabel Customer (lebih lengkap dari m_pembeli)
CREATE TABLE IF NOT EXISTS m_customer (
    id              SERIAL PRIMARY KEY,
    kode_customer   VARCHAR(20)  UNIQUE NOT NULL,
    nama_customer   VARCHAR(200) NOT NULL,
    -- Identitas perusahaan
    no_iui          VARCHAR(50),   -- Izin Usaha Industri
    no_siup         VARCHAR(50),
    no_npwp         VARCHAR(30),
    -- Kontrak & PO
    no_kontrak      VARCHAR(50),
    tgl_kontrak     DATE,
    tgl_kontrak_berakhir DATE,
    nilai_kontrak   NUMERIC(20,2),
    no_po           VARCHAR(50),   -- Purchase Order
    tgl_po          DATE,
    -- Alamat & kontak
    alamat          TEXT,
    kota            VARCHAR(100),
    provinsi        VARCHAR(100),
    no_hp           VARCHAR(30),
    no_fax          VARCHAR(30),
    email           VARCHAR(100),
    -- PIC
    nama_pic        VARCHAR(150),
    jabatan_pic     VARCHAR(100),
    hp_pic          VARCHAR(30),
    -- Status
    status          VARCHAR(10) NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif','Nonaktif')),
    keterangan      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_nama ON m_customer(nama_customer);

-- Migrasi data dari m_pembeli ke m_customer
INSERT INTO m_customer (kode_customer, nama_customer, no_iui, no_hp, email, alamat, status)
SELECT kode_pembeli, nama_pembeli, no_iui, no_hp, email, alamat,
       CASE WHEN status='Aktif' THEN 'Aktif' ELSE 'Nonaktif' END
FROM m_pembeli
ON CONFLICT (kode_customer) DO NOTHING;

-- Tambah kolom id_customer ke t_penjualan (backward compatible)
ALTER TABLE t_penjualan
    ADD COLUMN IF NOT EXISTS id_customer INTEGER REFERENCES m_customer(id);

SELECT 'Migration LHC + Customer selesai' AS status;

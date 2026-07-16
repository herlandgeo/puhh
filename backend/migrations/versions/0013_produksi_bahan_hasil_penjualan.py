"""Produksi olahan flow baru — bahan baku per batang, hasil multi-ukuran, penjualan produk

Restrukturisasi Portal Industri tab Produksi:
- t_produksi         : header 1 event produksi (jenis, tanggal).
- t_produksi_bahan   : batang bahan baku dikonsumsi (1 baris/batang). Bahan baku =
                       ID batang (t_penjualan.id_kayu) yang masuk industri.
                       UNIQUE(industri_nama,id_kayu,is_bucking) → "habis sekali pakai".
- t_produksi_hasil   : set ukuran output (banyak baris/produksi).
- t_penjualan_olahan : penjualan produk olahan (pakai m_pembeli).

Tabel lama t_produksi_olahan (0012) DIBIARKAN (legacy, non-destruktif); flow baru
pakai tabel-tabel ini. Rendemen dihitung on-read (Σ hasil / Σ bahan), tak disimpan.

Revision ID: 0013
Revises: 0012
Create Date: 2026-07-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0013"
down_revision: Union[str, None] = "0012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_produksi (
            id             SERIAL PRIMARY KEY,
            industri_nama  VARCHAR(255) NOT NULL,
            jenis_produksi VARCHAR(20)  NOT NULL,       -- gergajian | chipper | serpih
            tanggal        DATE         NOT NULL,
            keterangan     TEXT,
            created_by     VARCHAR(100),
            created_at     TIMESTAMP DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_produksi_scope
        ON t_produksi (industri_nama, jenis_produksi, tanggal DESC)
    """)

    op.execute("""
        CREATE TABLE IF NOT EXISTS t_produksi_bahan (
            id             SERIAL PRIMARY KEY,
            produksi_id    INTEGER NOT NULL REFERENCES t_produksi(id) ON DELETE CASCADE,
            industri_nama  VARCHAR(255) NOT NULL,
            id_kayu        VARCHAR(30)  NOT NULL,       -- t_penjualan.id_kayu (batang/potongan)
            is_bucking     BOOLEAN      NOT NULL DEFAULT FALSE,
            kelompok_jenis VARCHAR(20),                 -- Meranti | RC
            jenis          VARCHAR(100),
            volume_m3      NUMERIC(14,4) NOT NULL DEFAULT 0,
            no_skshhk      VARCHAR(100),
            created_at     TIMESTAMP DEFAULT NOW(),
            CONSTRAINT uq_produksi_bahan UNIQUE (industri_nama, id_kayu, is_bucking)
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_produksi_bahan_produksi
        ON t_produksi_bahan (produksi_id)
    """)

    op.execute("""
        CREATE TABLE IF NOT EXISTS t_produksi_hasil (
            id               SERIAL PRIMARY KEY,
            produksi_id      INTEGER NOT NULL REFERENCES t_produksi(id) ON DELETE CASCADE,
            industri_nama    VARCHAR(255) NOT NULL,
            kelompok_jenis   VARCHAR(20),                -- gergajian (Meranti/RC)
            jenis_kayu       VARCHAR(100),               -- gergajian
            tebal_cm         NUMERIC(10,2),              -- gergajian
            lebar_cm         NUMERIC(10,2),              -- gergajian
            panjang_m        NUMERIC(10,2),              -- gergajian
            jumlah_keping    INTEGER,                    -- gergajian
            volume_olahan_m3 NUMERIC(14,4) NOT NULL DEFAULT 0,
            berat_ton        NUMERIC(14,4),              -- chipper | serpih (BDMT)
            keterangan       TEXT,
            created_at       TIMESTAMP DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_produksi_hasil_produksi
        ON t_produksi_hasil (produksi_id)
    """)

    op.execute("""
        CREATE TABLE IF NOT EXISTS t_penjualan_olahan (
            id             SERIAL PRIMARY KEY,
            industri_nama  VARCHAR(255) NOT NULL,
            tanggal        DATE         NOT NULL,
            jenis_produksi VARCHAR(20)  NOT NULL,        -- gergajian | chipper | serpih
            kelompok_jenis VARCHAR(20),                  -- gergajian (nullable)
            kode_pembeli   VARCHAR(20)  REFERENCES m_pembeli(kode_pembeli),
            pembeli        VARCHAR(150),                 -- snapshot nama
            no_dokumen     VARCHAR(100),
            volume_m3      NUMERIC(14,4) NOT NULL DEFAULT 0,
            berat_ton      NUMERIC(14,4),                -- chipper | serpih
            harga_satuan   NUMERIC(18,2),
            nilai          NUMERIC(18,2),
            keterangan     TEXT,
            created_by     VARCHAR(100),
            created_at     TIMESTAMP DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_penjualan_olahan_scope
        ON t_penjualan_olahan (industri_nama, jenis_produksi, tanggal DESC)
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_penjualan_olahan")
    op.execute("DROP TABLE IF EXISTS t_produksi_hasil")
    op.execute("DROP TABLE IF EXISTS t_produksi_bahan")
    op.execute("DROP TABLE IF EXISTS t_produksi")

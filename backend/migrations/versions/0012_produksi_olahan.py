"""Tabel t_produksi_olahan — produksi kayu olahan Portal Industri

Tiga jenis produksi (jenis_produksi): 'gergajian' (kayu gergajian/sawn timber),
'chipper' (serpih via mesin chipper), 'serpih' (serpih kayu). Bahan baku (kayu
bulat) di-link ke no_skshhk kayu masuk (t_penjualan scope industri). Di-input
oleh akun role 'industri' lewat Portal Industri (@industri_required).

Rendemen % = volume_olahan_m3 / bahan_baku_m3 * 100 (dihitung backend saat insert).
Kolom gergajian: jenis_kayu, tebal_cm, lebar_cm, panjang_m, jumlah_keping.
Kolom chipper/serpih: berat_ton (BDMT) + volume_olahan_m3 (m3 curah).

Revision ID: 0012
Revises: 0011
Create Date: 2026-07-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0012"
down_revision: Union[str, None] = "0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_produksi_olahan (
            id                SERIAL PRIMARY KEY,
            jenis_produksi    VARCHAR(20)  NOT NULL,        -- gergajian | chipper | serpih
            tanggal           DATE         NOT NULL,
            industri_nama     VARCHAR(255) NOT NULL,        -- scope stamp (INDUSTRI_NAMA)
            no_skshhk         VARCHAR(100),                 -- ref kayu masuk (bahan baku)
            bahan_baku_m3     NUMERIC(14,4) NOT NULL DEFAULT 0,
            jenis_kayu        VARCHAR(100),                 -- gergajian
            tebal_cm          NUMERIC(10,2),                -- gergajian
            lebar_cm          NUMERIC(10,2),                -- gergajian
            panjang_m         NUMERIC(10,2),                -- gergajian
            jumlah_keping     INTEGER,                      -- gergajian
            volume_olahan_m3  NUMERIC(14,4) NOT NULL DEFAULT 0,
            berat_ton         NUMERIC(14,4),                -- chipper | serpih (BDMT)
            rendemen          NUMERIC(6,2),                 -- % auto
            keterangan        TEXT,
            created_by        VARCHAR(100),
            created_at        TIMESTAMP DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_produksi_olahan_scope
        ON t_produksi_olahan (industri_nama, jenis_produksi, tanggal DESC)
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_produksi_olahan")

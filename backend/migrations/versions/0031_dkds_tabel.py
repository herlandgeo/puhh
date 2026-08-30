"""DKDS Kayu Olahan sebagai dokumen tersendiri (terpisah dari penjualan)

t_dkds       : header dokumen (no DKDS, tanggal, tujuan, angkutan, penerima)
t_dkds_item  : rincian produk (gergajian / serpih / chipper)

Revision ID: 0031
Revises: 0030
Create Date: 2026-08-28
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0031"
down_revision: Union[str, None] = "0030"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_dkds (
            id              SERIAL PRIMARY KEY,
            industri_nama   TEXT NOT NULL,
            no_dkds         TEXT NOT NULL,
            tanggal         DATE NOT NULL,
            penerima        TEXT,
            tujuan          TEXT,
            alamat_tujuan   TEXT,
            alat_angkut     TEXT,
            jenis_kendaraan TEXT,
            no_skshhk       TEXT,
            keterangan      TEXT,
            created_by      TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_dkds_no UNIQUE (industri_nama, no_dkds)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_dkds_item (
            id               SERIAL PRIMARY KEY,
            dkds_id          INTEGER NOT NULL REFERENCES t_dkds(id) ON DELETE CASCADE,
            industri_nama    TEXT NOT NULL,
            jenis_produksi   TEXT NOT NULL,          -- gergajian | serpih | chipper
            kelompok_jenis   TEXT,                   -- Meranti | RC
            jenis_kayu       TEXT,
            tebal_cm         NUMERIC(10,2),
            lebar_cm         NUMERIC(10,2),
            panjang_m        NUMERIC(10,2),
            jumlah_keping    INTEGER,
            volume_m3        NUMERIC(14,4) NOT NULL DEFAULT 0,
            berat_ton        NUMERIC(14,4),
            keterangan       TEXT,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_dkds_tanggal ON t_dkds(industri_nama, tanggal)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_dkds_item_dkds ON t_dkds_item(dkds_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_dkds_item")
    op.execute("DROP TABLE IF EXISTS t_dkds")

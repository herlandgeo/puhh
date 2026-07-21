"""Tabel t_klaim_penarikan — klaim pembayaran penarikan per batang kayu

Menandai batang (t_lhp_batang) yang sudah diklaim pembayaran penarikannya.
Input via ID batang / ID barcode di tab Penarikan. Status per batang:
sudah klaim penarikan / belum klaim penarikan.

Revision ID: 0019
Revises: 0018
Create Date: 2026-07-21
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0019"
down_revision: Union[str, None] = "0018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_klaim_penarikan (
            id            SERIAL PRIMARY KEY,
            id_kayu       VARCHAR(30) NOT NULL UNIQUE,   -- t_lhp_batang.id_kayu (habis sekali klaim)
            id_barcode    VARCHAR(60),
            kelompok_jenis VARCHAR(20),
            jenis         VARCHAR(100),
            kode_blok     VARCHAR(50),
            petak         VARCHAR(20),
            volume_m3     NUMERIC(12,4),
            tanggal_klaim DATE NOT NULL DEFAULT CURRENT_DATE,
            keterangan    TEXT,
            created_by    VARCHAR(50),
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_klaim_penarikan_blok ON t_klaim_penarikan(kode_blok)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_klaim_penarikan_tgl ON t_klaim_penarikan(tanggal_klaim)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_klaim_penarikan")

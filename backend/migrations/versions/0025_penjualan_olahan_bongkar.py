"""Loka bongkar di penjualan produk olahan (Portal Industri)

t_penjualan_olahan + tujuan_bongkar (nama tujuan/loka bongkar) + alamat_bongkar.

Revision ID: 0025
Revises: 0024
Create Date: 2026-07-31
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0025"
down_revision: Union[str, None] = "0024"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_penjualan_olahan
            ADD COLUMN IF NOT EXISTS tujuan_bongkar  VARCHAR(200),
            ADD COLUMN IF NOT EXISTS alamat_bongkar  TEXT
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_penjualan_olahan
            DROP COLUMN IF EXISTS tujuan_bongkar,
            DROP COLUMN IF EXISTS alamat_bongkar
    """)

"""Harga per kelompok jenis di PO/Kontrak customer

m_customer_po + harga_meranti_rp / harga_rc_rp / harga_ki_rp (Rp per m3).
Dipakai laporan nominal penjualan per customer & PO (volume terjual x harga).

Revision ID: 0024
Revises: 0023
Create Date: 2026-07-31
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0024"
down_revision: Union[str, None] = "0023"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE m_customer_po
            ADD COLUMN IF NOT EXISTS harga_meranti_rp NUMERIC(16,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS harga_rc_rp      NUMERIC(16,2) DEFAULT 0,
            ADD COLUMN IF NOT EXISTS harga_ki_rp      NUMERIC(16,2) DEFAULT 0
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE m_customer_po
            DROP COLUMN IF EXISTS harga_meranti_rp,
            DROP COLUMN IF EXISTS harga_rc_rp,
            DROP COLUMN IF EXISTS harga_ki_rp
    """)

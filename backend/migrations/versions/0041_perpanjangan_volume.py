"""m_customer_perpanjangan: volume kayu batang perbatang per perpanjangan

Setiap perpanjangan kontrak boleh menambah volume kontrak Meranti dan RC.
Volume kontrak efektif sebuah PO = volume awal PO + jumlah volume seluruh
perpanjangannya; volume awal pada m_customer_po tidak diubah.

Revision ID: 0041
Revises: 0040
Create Date: 2026-09-22
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0041"
down_revision: Union[str, None] = "0040"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE m_customer_perpanjangan
            ADD COLUMN IF NOT EXISTS volume_meranti_m3 NUMERIC(14,4),
            ADD COLUMN IF NOT EXISTS volume_rc_m3      NUMERIC(14,4)
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE m_customer_perpanjangan
            DROP COLUMN IF EXISTS volume_rc_m3,
            DROP COLUMN IF EXISTS volume_meranti_m3
    """)

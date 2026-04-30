"""Tambah UNIQUE partial index di t_penjualan untuk cegah double-sell

Revision ID: 0002
Revises: 0001
Create Date: 2026-04-18
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_penjualan_id_kayu_lhp
            ON t_penjualan(id_kayu)
            WHERE is_bucking = FALSE
    """)
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_penjualan_id_kayu_bck
            ON t_penjualan(id_kayu)
            WHERE is_bucking = TRUE
    """)


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_penjualan_id_kayu_lhp")
    op.execute("DROP INDEX IF EXISTS uq_penjualan_id_kayu_bck")

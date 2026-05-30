"""Tag semua data LHP existing ke TPK-HTN-KM88

Semua pengukuran, LHP, penjualan, stapel meter saat ini berlokasi di
TPK Hutan KM 88. Update t_lhp_batang.tpk_hutan untuk baris yang NULL atau
masih bernilai TPK-ANT-KM88 (default lama).

Revision ID: 0009
Revises: 0008
Create Date: 2026-05-15
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0009"
down_revision: Union[str, None] = "0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        UPDATE t_lhp_batang
        SET tpk_hutan = 'TPK-HTN-KM88'
        WHERE tpk_hutan IS NULL
           OR tpk_hutan = ''
           OR tpk_hutan = 'TPK-ANT-KM88'
    """)


def downgrade() -> None:
    pass

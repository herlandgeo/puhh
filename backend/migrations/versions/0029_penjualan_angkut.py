"""t_penjualan: alat angkut + jenis kendaraan (auto-isi dari batch pending)

Revision ID: 0029
Revises: 0028
Create Date: 2026-08-06
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0029"
down_revision: Union[str, None] = "0028"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_penjualan
            ADD COLUMN IF NOT EXISTS alat_angkut     TEXT,
            ADD COLUMN IF NOT EXISTS jenis_kendaraan TEXT
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_penjualan
            DROP COLUMN IF EXISTS alat_angkut,
            DROP COLUMN IF EXISTS jenis_kendaraan
    """)

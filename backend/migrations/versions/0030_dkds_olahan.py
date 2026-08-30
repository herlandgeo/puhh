"""t_penjualan_olahan: no_dkds (Daftar Kayu Dalam SKSHHK olahan)

Revision ID: 0030
Revises: 0029
Create Date: 2026-08-28
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0030"
down_revision: Union[str, None] = "0029"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_penjualan_olahan
            ADD COLUMN IF NOT EXISTS no_dkds TEXT,
            ADD COLUMN IF NOT EXISTS alat_angkut TEXT,
            ADD COLUMN IF NOT EXISTS jenis_kendaraan TEXT
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_penjualan_olahan_dkds ON t_penjualan_olahan(no_dkds)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_penjualan_olahan_dkds")
    op.execute("""
        ALTER TABLE t_penjualan_olahan
            DROP COLUMN IF EXISTS no_dkds,
            DROP COLUMN IF EXISTS alat_angkut,
            DROP COLUMN IF EXISTS jenis_kendaraan
    """)

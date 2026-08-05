"""t_qr_batch: pembeli, tujuan, alat angkut, jenis kendaraan (input lapangan Android)

Revision ID: 0028
Revises: 0027
Create Date: 2026-08-06
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0028"
down_revision: Union[str, None] = "0027"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_qr_batch
            ADD COLUMN IF NOT EXISTS pembeli         TEXT,
            ADD COLUMN IF NOT EXISTS tujuan          TEXT,
            ADD COLUMN IF NOT EXISTS alat_angkut     TEXT,
            ADD COLUMN IF NOT EXISTS jenis_kendaraan TEXT
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_qr_batch
            DROP COLUMN IF EXISTS pembeli,
            DROP COLUMN IF EXISTS tujuan,
            DROP COLUMN IF EXISTS alat_angkut,
            DROP COLUMN IF EXISTS jenis_kendaraan
    """)

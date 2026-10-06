"""t_lhc_pengukuran: kolom kode_tpn (TPn tempat kayu dikumpulkan)

TPn diisi saat upload pengukuran atau disetel dari layar Pengukuran, dan
nilainya harus ada di master `m_tpn`. Kolom dibiarkan NULL untuk data lama.

Revision ID: 0043
Revises: 0042
Create Date: 2026-10-06
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0043"
down_revision: Union[str, None] = "0042"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_lhc_pengukuran ADD COLUMN IF NOT EXISTS kode_tpn TEXT")
    op.execute("CREATE INDEX IF NOT EXISTS ix_pengukuran_tpn "
               "ON t_lhc_pengukuran(kode_tpn)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_pengukuran_tpn")
    op.execute("ALTER TABLE t_lhc_pengukuran DROP COLUMN IF EXISTS kode_tpn")

"""t_produksi_hasil: kolom No. PO.KO

Nomor PO kayu olahan dicatat per set ukuran, bukan per produksi, karena satu
kali produksi bisa memenuhi lebih dari satu PO.

Revision ID: 0036
Revises: 0035
Create Date: 2026-09-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0036"
down_revision: Union[str, None] = "0035"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_produksi_hasil "
               "ADD COLUMN IF NOT EXISTS no_po_ko VARCHAR(50)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_produksi_hasil_po "
               "ON t_produksi_hasil (no_po_ko)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_produksi_hasil_po")
    op.execute("ALTER TABLE t_produksi_hasil DROP COLUMN IF EXISTS no_po_ko")

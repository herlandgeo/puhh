"""t_penarikan_kayu: pisahkan data tebangan dari penarikan

Kolom yang diisi manual di lapangan: petak, tanggal tebang, tebangan,
tanggal penarikan, penarikan, no BAP, kontraktor, keterangan. Sisanya
(blok, luas, volume rencana) mengikuti Rencana Operasional.

Revision ID: 0032
Revises: 0031
Create Date: 2026-09-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0032"
down_revision: Union[str, None] = "0031"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_penarikan_kayu
            ADD COLUMN IF NOT EXISTS tanggal_tebang  DATE,
            ADD COLUMN IF NOT EXISTS jumlah_tebangan INTEGER
    """)
    op.execute("COMMENT ON COLUMN t_penarikan_kayu.tanggal IS 'Tanggal penarikan'")
    op.execute("COMMENT ON COLUMN t_penarikan_kayu.jumlah_pohon IS 'Jumlah pohon ditarik'")


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_penarikan_kayu
            DROP COLUMN IF EXISTS tanggal_tebang,
            DROP COLUMN IF EXISTS jumlah_tebangan
    """)

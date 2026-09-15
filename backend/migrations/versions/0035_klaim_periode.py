"""Klaim penarikan: periode, no. tagihan, dan penjagaan klaim ganda

Tanggal klaim data lama diisi serempak, sehingga tidak bisa dipakai untuk
pelacakan per bulan. Kolom periode_klaim (YYYY-MM) diisi saat klaim dibuat dan
menjadi dasar laporan bulanan; no_tagihan menautkan klaim ke berkas tagihan.

UNIQUE(id_kayu) menjaga satu batang tidak bisa diklaim dua kali. Sudah
diperiksa: tidak ada id_kayu ganda pada data yang ada (1.334 baris, 1.334 unik).

Revision ID: 0035
Revises: 0034
Create Date: 2026-09-15
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0035"
down_revision: Union[str, None] = "0034"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_klaim_penarikan
            ADD COLUMN IF NOT EXISTS periode_klaim VARCHAR(7),
            ADD COLUMN IF NOT EXISTS no_tagihan    VARCHAR(50)
    """)
    # data lama: periode diturunkan dari tanggal klaimnya
    op.execute("""
        UPDATE t_klaim_penarikan
        SET periode_klaim = TO_CHAR(tanggal_klaim, 'YYYY-MM')
        WHERE periode_klaim IS NULL AND tanggal_klaim IS NOT NULL
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_klaim_periode "
               "ON t_klaim_penarikan (periode_klaim)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_klaim_tagihan "
               "ON t_klaim_penarikan (no_tagihan)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_klaim_id_kayu "
               "ON t_klaim_penarikan (id_kayu)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ux_klaim_id_kayu")
    op.execute("DROP INDEX IF EXISTS ix_klaim_tagihan")
    op.execute("DROP INDEX IF EXISTS ix_klaim_periode")
    op.execute("ALTER TABLE t_klaim_penarikan "
               "DROP COLUMN IF EXISTS no_tagihan, "
               "DROP COLUMN IF EXISTS periode_klaim")

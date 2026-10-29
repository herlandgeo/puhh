"""Harga per blok pada perpanjangan kontrak

Sebuah perpanjangan boleh punya harga sendiri (Meranti/RC/KI) untuk blok yang dialokasikannya.
Aturan hitung nominal (berurutan): volume kontrak awal sebuah blok dijual dengan harga lamanya
(harga blok di PO, atau harga PO) sampai habis; sisanya memakai harga perpanjangan, perpanjangan
pertama dulu. Harga kosong pada perpanjangan = memakai harga awal.

Revision ID: 0055
Revises: 0054
Create Date: 2026-10-29
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0055"
down_revision: Union[str, None] = "0054"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    "ALTER TABLE m_customer_perpanjangan_blok ADD COLUMN IF NOT EXISTS harga_meranti_rp NUMERIC(16,2)",
    "ALTER TABLE m_customer_perpanjangan_blok ADD COLUMN IF NOT EXISTS harga_rc_rp NUMERIC(16,2)",
    "ALTER TABLE m_customer_perpanjangan_blok ADD COLUMN IF NOT EXISTS harga_ki_rp NUMERIC(16,2)",
    "ALTER TABLE m_customer_perpanjangan_blok DROP CONSTRAINT IF EXISTS ck_pp_blok_harga",
    """ALTER TABLE m_customer_perpanjangan_blok ADD CONSTRAINT ck_pp_blok_harga
         CHECK (COALESCE(harga_meranti_rp,0) >= 0 AND COALESCE(harga_rc_rp,0) >= 0
                AND COALESCE(harga_ki_rp,0) >= 0)""",
]

SQL_TURUN = [
    "ALTER TABLE m_customer_perpanjangan_blok DROP CONSTRAINT IF EXISTS ck_pp_blok_harga",
    "ALTER TABLE m_customer_perpanjangan_blok DROP COLUMN IF EXISTS harga_ki_rp",
    "ALTER TABLE m_customer_perpanjangan_blok DROP COLUMN IF EXISTS harga_rc_rp",
    "ALTER TABLE m_customer_perpanjangan_blok DROP COLUMN IF EXISTS harga_meranti_rp",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

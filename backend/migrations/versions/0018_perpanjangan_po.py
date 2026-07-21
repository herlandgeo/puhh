"""m_customer_perpanjangan di-scope ke PO/Kontrak (tambah kolom id_po)

Perpanjangan kontrak melekat pada satu No. PO/Kontrak (m_customer_po), bukan
customer secara umum. Kolom id_customer dipertahankan untuk scoping/back-compat.

Revision ID: 0018
Revises: 0017
Create Date: 2026-07-21
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0018"
down_revision: Union[str, None] = "0017"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE m_customer_perpanjangan
        ADD COLUMN IF NOT EXISTS id_po INTEGER
        REFERENCES m_customer_po(id) ON DELETE CASCADE
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_cust_perpanjangan_po ON m_customer_perpanjangan(id_po)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_cust_perpanjangan_po")
    op.execute("ALTER TABLE m_customer_perpanjangan DROP COLUMN IF EXISTS id_po")

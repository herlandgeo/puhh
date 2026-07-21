"""Tabel m_customer_perpanjangan — riwayat perpanjangan kontrak customer

Satu customer bisa diperpanjang kontraknya berkali-kali; tiap perpanjangan
punya judul + periode (mulai/berakhir). Diinput dari modal edit customer.

Revision ID: 0017
Revises: 0016
Create Date: 2026-07-19
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0017"
down_revision: Union[str, None] = "0016"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_customer_perpanjangan (
            id           SERIAL PRIMARY KEY,
            id_customer  INTEGER NOT NULL REFERENCES m_customer(id) ON DELETE CASCADE,
            judul        VARCHAR(200) NOT NULL,
            tgl_mulai    DATE,
            tgl_berakhir DATE,
            keterangan   TEXT,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_cust_perpanjangan ON m_customer_perpanjangan(id_customer)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_customer_perpanjangan")

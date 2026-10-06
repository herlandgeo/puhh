"""t_berita_acara: nomor kontrak yang dipilih dari master

BAP kayu olahan menyebut nomor kontrak pembelinya di kalimat pembuka. Nomornya
dipilih dari master PO/kontrak (m_customer_po) saat BAP dibuat lalu disimpan di
sini, supaya dokumen lama tidak ikut berubah bila master diperbarui.

Revision ID: 0045
Revises: 0044
Create Date: 2026-10-06
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0045"
down_revision: Union[str, None] = "0044"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_berita_acara ADD COLUMN IF NOT EXISTS no_kontrak TEXT")


def downgrade() -> None:
    op.execute("ALTER TABLE t_berita_acara DROP COLUMN IF EXISTS no_kontrak")

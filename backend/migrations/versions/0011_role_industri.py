"""Tambah nilai 'industri' ke enum role_user (Portal Industri)

Role scoped untuk akun pihak industri (IUI PT. ITCI Kartika Utama) yang login
ke Portal Industri. Sengaja di luar hierarki ROLE_LEVEL di kode.

Revision ID: 0011
Revises: 0010
Create Date: 2026-05-31
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0011"
down_revision: Union[str, None] = "0010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # IF NOT EXISTS aman dijalankan ulang (PG 12+).
    op.execute("ALTER TYPE role_user ADD VALUE IF NOT EXISTS 'industri'")


def downgrade() -> None:
    # PostgreSQL tidak mendukung hapus nilai enum — no-op.
    pass

"""Tambah nilai 'monitor' ke enum role_user (Viewer/Monitor)

Viewer/Monitor = baca semua data + riwayat (audit log, daftar user); tanpa input, ubah, hapus.
Hak aksesnya dihitung di kode (viewer + lihat_audit + lihat_users), bukan kolom matriks baru.

Revision ID: 0065
Revises: 0064
Create Date: 2026-11-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0065"
down_revision: Union[str, None] = "0064"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TYPE role_user ADD VALUE IF NOT EXISTS 'monitor'")


def downgrade() -> None:
    # PostgreSQL tidak mendukung hapus nilai enum — no-op.
    pass

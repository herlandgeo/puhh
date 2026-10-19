"""Penanda user online (denyut dari aplikasi tiap ~60 detik)

last_seen = terakhir aplikasi mengirim denyut; last_halaman = layar yang sedang
dibuka. User dianggap online bila last_seen < 3 menit lalu. Dipakai superadmin
untuk melihat siapa yang sedang memakai aplikasi (GET /api/auth/online).

Revision ID: 0051
Revises: 0050
Create Date: 2026-10-20
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0051"
down_revision: Union[str, None] = "0050"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE m_user ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ")
    op.execute("ALTER TABLE m_user ADD COLUMN IF NOT EXISTS last_halaman TEXT")
    op.execute("CREATE INDEX IF NOT EXISTS idx_m_user_last_seen ON m_user (last_seen)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_m_user_last_seen")
    op.execute("ALTER TABLE m_user DROP COLUMN IF EXISTS last_halaman")
    op.execute("ALTER TABLE m_user DROP COLUMN IF EXISTS last_seen")

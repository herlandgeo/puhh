"""Kolom 'monitor' di matriks Hak Akses (m_role_permission)

Hak monitor kini bisa dicentang superadmin per fitur, sama seperti role lain.
Nilai awal = perilaku lama (viewer + lihat_audit + lihat_users). Portal Industri
dibuka untuk monitor (hanya baca; penjagaan tulis di guard_industri).

Revision ID: 0067
Revises: 0066
Create Date: 2026-11-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0067"
down_revision: Union[str, None] = "0066"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE m_role_permission ADD COLUMN IF NOT EXISTS monitor BOOLEAN NOT NULL DEFAULT FALSE")
    op.execute(
        "UPDATE m_role_permission SET monitor = (viewer OR feature_key IN ('lihat_audit','lihat_users'))"
    )
    op.execute("UPDATE m_role_permission SET monitor = TRUE WHERE feature_key = 'portal_industri'")


def downgrade() -> None:
    op.execute("ALTER TABLE m_role_permission DROP COLUMN IF EXISTS monitor")

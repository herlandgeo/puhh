"""Kolom kontraktor di t_klaim_penarikan (dari data pengukuran)

Kontraktor batang tidak tersimpan di t_lhp_batang (NULL), tapi ada di
t_lhc_pengukuran (via sumber_pengukuran_id). Disimpan saat klaim agar
tampil di daftar kayu sudah klaim penarikan.

Revision ID: 0020
Revises: 0019
Create Date: 2026-07-22
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0020"
down_revision: Union[str, None] = "0019"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_klaim_penarikan ADD COLUMN IF NOT EXISTS kontraktor VARCHAR(150)")


def downgrade() -> None:
    op.execute("ALTER TABLE t_klaim_penarikan DROP COLUMN IF EXISTS kontraktor")

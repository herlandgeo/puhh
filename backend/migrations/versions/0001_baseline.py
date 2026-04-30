"""Baseline — skema existing SIPUHH v2 (sudah dibuat via init_db.sql)

Revision ID: 0001
Revises:
Create Date: 2026-04-18
"""
from typing import Sequence, Union

revision: str = "0001"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Skema awal sudah ada — migration ini hanya sebagai titik awal Alembic.
    # Jalankan: alembic stamp 0001   (jangan upgrade, gunakan stamp)
    pass


def downgrade() -> None:
    pass

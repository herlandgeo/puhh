"""Rencana Operasional + luas (Ha), pohon, volume (m3)

Revision ID: 0027
Revises: 0026
Create Date: 2026-08-02
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0027"
down_revision: Union[str, None] = "0026"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE m_rencana_operasional
            ADD COLUMN IF NOT EXISTS luas_ha    NUMERIC(12,2),
            ADD COLUMN IF NOT EXISTS pohon      INTEGER,
            ADD COLUMN IF NOT EXISTS volume_m3  NUMERIC(14,2)
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE m_rencana_operasional
            DROP COLUMN IF EXISTS luas_ha,
            DROP COLUMN IF EXISTS pohon,
            DROP COLUMN IF EXISTS volume_m3
    """)

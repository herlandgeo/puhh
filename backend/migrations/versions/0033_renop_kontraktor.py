"""m_rencana_operasional: kolom kontraktor

Kontraktor direncanakan per petak, lalu dipakai mengisi sendiri form
Penarikan Kayu.

Revision ID: 0033
Revises: 0032
Create Date: 2026-09-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0033"
down_revision: Union[str, None] = "0032"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE m_rencana_operasional
            ADD COLUMN IF NOT EXISTS kode_kontraktor VARCHAR(50)
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE m_rencana_operasional DROP COLUMN IF EXISTS kode_kontraktor")

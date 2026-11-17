"""Pembatasan akses per user (akses.rs).

- `m_user.akses_terbatas`: user hanya boleh membuka modul yang dicentang superadmin.
- `m_user_modul`: daftar modul/plugin (`plugin:<id>`) yang boleh untuk user terbatas.

Matriks role (Hak Akses) tetap berlaku; pembatasan ini tambahan. Rust juga memasang skema ini
saat mulai (skema_tambahan.rs), idempoten.

Revision ID: 0069
Revises: 0068
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0069"
down_revision: Union[str, None] = "0068"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE m_user ADD COLUMN IF NOT EXISTS akses_terbatas BOOLEAN NOT NULL DEFAULT FALSE")
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_user_modul (
            user_id INTEGER NOT NULL REFERENCES m_user(id) ON DELETE CASCADE,
            modul   TEXT NOT NULL,
            PRIMARY KEY (user_id, modul))
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_user_modul")
    op.execute("ALTER TABLE m_user DROP COLUMN IF EXISTS akses_terbatas")

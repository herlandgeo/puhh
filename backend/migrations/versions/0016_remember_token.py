"""Tabel t_remember_token — login instan dari akun tersimpan (per perangkat)

Pola selector/validator (persistent login token):
  · selector       = ID acak untuk mencari baris (bukan rahasia)
  · validator      = rahasia acak, HANYA dikirim sekali ke klien
  · validator_hash = SHA-256 dari validator (yang disimpan server)

Klien menyimpan selector+validator di perangkat; saat memilih akun di halaman
login, pasangan itu ditukar dengan sesi JWT tanpa password. Token berotasi tiap
dipakai, punya kadaluarsa, dan bisa dicabut (tombol ✕ pada daftar akun).

Password TIDAK PERNAH disimpan di sisi klien maupun tabel ini.

Revision ID: 0016
Revises: 0015
Create Date: 2026-07-19
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0016"
down_revision: Union[str, None] = "0015"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_remember_token (
            id             SERIAL PRIMARY KEY,
            user_id        INTEGER NOT NULL REFERENCES m_user(id) ON DELETE CASCADE,
            selector       VARCHAR(32)  NOT NULL UNIQUE,
            validator_hash VARCHAR(64)  NOT NULL,
            device         VARCHAR(200),
            expires_at     TIMESTAMPTZ  NOT NULL,
            last_used      TIMESTAMPTZ,
            created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_remember_selector ON t_remember_token(selector)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_remember_user ON t_remember_token(user_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_remember_token")

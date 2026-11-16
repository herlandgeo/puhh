"""Tabel t_ba_skshhk: isian BA SKSHHK per No. SKSHHK (SK Direksi, TPK, tanggal, GANISPH/Petugas)

Revision ID: 0066
Revises: 0065
Create Date: 2026-11-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0066"
down_revision: Union[str, None] = "0065"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS t_ba_skshhk (
            no_skshhk TEXT PRIMARY KEY,
            sk_nomor TEXT NOT NULL DEFAULT '',
            sk_tanggal DATE,
            tpk TEXT NOT NULL DEFAULT '',
            tgl_pemeriksaan DATE,
            tgl_diterima DATE,
            sesuai BOOLEAN NOT NULL DEFAULT TRUE,
            ganisph_id INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
            petugas_id INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
            diubah TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_ba_skshhk")

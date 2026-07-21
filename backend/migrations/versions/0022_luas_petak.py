"""Luasan per petak — master rencana + realisasi (Sipashut)

m_luas_petak            : master LUAS RENCANA per petak (kode_blok, petak) — sekali set.
t_realisasi_luas_petak  : entri LUAS REALISASI per petak bertanggal (banyak entri) →
                          dijumlah per periode (bulan lalu / bulan ini / s.d bulan ini).
Alert bila total realisasi s.d bulan ini melebihi luas rencana.

Revision ID: 0022
Revises: 0021
Create Date: 2026-07-22
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0022"
down_revision: Union[str, None] = "0021"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_luas_petak (
            id              SERIAL PRIMARY KEY,
            kode_blok       VARCHAR(50) NOT NULL,
            petak           VARCHAR(20) NOT NULL,
            luas_rencana_ha NUMERIC(12,4) NOT NULL DEFAULT 0,
            keterangan      TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_luas_petak UNIQUE (kode_blok, petak)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_realisasi_luas_petak (
            id          SERIAL PRIMARY KEY,
            kode_blok   VARCHAR(50) NOT NULL,
            petak       VARCHAR(20) NOT NULL,
            tanggal     DATE NOT NULL DEFAULT CURRENT_DATE,
            luas_ha     NUMERIC(12,4) NOT NULL DEFAULT 0,
            keterangan  TEXT,
            created_by  VARCHAR(50),
            created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_realisasi_luas_petak ON t_realisasi_luas_petak(kode_blok, petak, tanggal)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_realisasi_luas_petak")
    op.execute("DROP TABLE IF EXISTS m_luas_petak")

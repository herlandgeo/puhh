"""Rencana Operasional per petak (blok, petak, bulan penebangan/pengukuran/LHP)

Blok & petak mengacu data LHC (t_lhc.kode_blok / id_petak). Petak boleh punya
anak petak (suffix A/B/C/D/E) di akhir.

Revision ID: 0026
Revises: 0025
Create Date: 2026-08-02
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0026"
down_revision: Union[str, None] = "0025"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_rencana_operasional (
            id                 SERIAL PRIMARY KEY,
            tahun              INT          NOT NULL,
            kode_blok          VARCHAR(60)  NOT NULL,
            petak              VARCHAR(30)  NOT NULL,
            bulan_penebangan   SMALLINT,
            bulan_pengukuran   SMALLINT,
            bulan_lhp          SMALLINT,
            keterangan         TEXT,
            created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            UNIQUE (tahun, kode_blok, petak)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS idx_rencana_op_blok ON m_rencana_operasional(kode_blok, petak)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_rencana_operasional")

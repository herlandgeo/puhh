"""Master TPn (Tempat Penimbunan) — terpisah dari TPK

TPn = lokasi penimbunan kayu (mis. TPn di petak sebelum ke TPK). Master
terpisah dari m_tpk. Data kayu saat ini berada di TPK Hutan KM 88 (m_tpk).

Revision ID: 0023
Revises: 0022
Create Date: 2026-07-22
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0023"
down_revision: Union[str, None] = "0022"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_tpn (
            kode_tpn      VARCHAR(20)  PRIMARY KEY,
            nama_tpn      VARCHAR(100) NOT NULL,
            kode_blok     VARCHAR(50),
            petak         VARCHAR(20),
            lokasi        VARCHAR(200),
            koordinat     VARCHAR(60),
            kapasitas_m3  NUMERIC(12,2),
            no_hp_petugas VARCHAR(20),
            status        status_aktif NOT NULL DEFAULT 'Aktif',
            created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_tpn")

"""t_tidak_diukur — kayu ditarik tapi tidak diukur

Mengisi kolom TIDAK DIUKUR pada Rekapitulasi Penarikan & Pengukuran.
Dicatat per petak per tanggal, mis. pohon gerowong/banir/bengkok/patah/gubal.

Revision ID: 0034
Revises: 0033
Create Date: 2026-09-15
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0034"
down_revision: Union[str, None] = "0033"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_tidak_diukur (
            id          SERIAL PRIMARY KEY,
            tanggal     DATE         NOT NULL,
            kode_blok   VARCHAR(50),
            id_petak    VARCHAR(20)  NOT NULL,
            jenis       VARCHAR(80),
            jumlah      INTEGER      NOT NULL DEFAULT 0,
            keterangan  TEXT,
            created_by  VARCHAR(50),
            created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
            updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_tidak_diukur_petak "
               "ON t_tidak_diukur (UPPER(TRIM(id_petak)))")
    op.execute("CREATE INDEX IF NOT EXISTS ix_tidak_diukur_tanggal "
               "ON t_tidak_diukur (tanggal)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_tidak_diukur")

"""Mutasi sisa kontrak per tahap: `t_mutasi_kontrak.id_pp_asal` / `id_pp_tujuan` (perpanjangan/addendum).

NULL = kontrak awal PO. PO asal & tujuan boleh sama bila tahapnya berbeda (sisa kontrak awal dipindah ke
addendum baru). Rust juga memasangnya saat mulai (mutasi_kontrak::SQL_SKEMA).
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0073"
down_revision: Union[str, None] = "0072"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS id_pp_asal INTEGER
            REFERENCES m_customer_perpanjangan(id) ON DELETE SET NULL;
        ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS id_pp_tujuan INTEGER
            REFERENCES m_customer_perpanjangan(id) ON DELETE SET NULL;
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_check;
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_tahap_beda;
        ALTER TABLE t_mutasi_kontrak ADD CONSTRAINT t_mutasi_kontrak_tahap_beda
            CHECK (id_po_asal <> id_po_tujuan OR id_pp_asal IS DISTINCT FROM id_pp_tujuan);
    """)


def downgrade() -> None:
    # mutasi antar-tahap dalam satu PO tidak bisa diwakili skema lama (CHECK asal <> tujuan): dibuang
    op.execute("""
        DELETE FROM t_mutasi_kontrak WHERE id_po_asal = id_po_tujuan;
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_tahap_beda;
        ALTER TABLE t_mutasi_kontrak ADD CONSTRAINT t_mutasi_kontrak_check CHECK (id_po_asal <> id_po_tujuan);
        ALTER TABLE t_mutasi_kontrak DROP COLUMN IF EXISTS id_pp_tujuan;
        ALTER TABLE t_mutasi_kontrak DROP COLUMN IF EXISTS id_pp_asal;
    """)

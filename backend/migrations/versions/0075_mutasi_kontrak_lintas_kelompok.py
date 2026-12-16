"""Mutasi sisa kontrak lintas kelompok: `t_mutasi_kontrak.kelompok_tujuan` (mis. sisa RC -> Meranti).

`kelompok` = kelompok yang dikurangi di tahap asal, `kelompok_tujuan` = yang ditambah di tahap tujuan
(NULL = sama, baris lama). Tahap asal & tujuan boleh sama bila kelompoknya berbeda.
Rust juga memasangnya saat mulai (mutasi_kontrak::SQL_SKEMA).
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0075"
down_revision: Union[str, None] = "0074"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_mutasi_kontrak ADD COLUMN IF NOT EXISTS kelompok_tujuan TEXT
            CHECK (kelompok_tujuan IN ('Meranti','RC'));
        -- nama tetap t_mutasi_kontrak_tahap_beda: server <= 3.0.15 memasangnya lagi (versi ketat) bila tidak ada
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_tahap_beda;
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_beda;
        ALTER TABLE t_mutasi_kontrak ADD CONSTRAINT t_mutasi_kontrak_tahap_beda
            CHECK (id_po_asal <> id_po_tujuan OR id_pp_asal IS DISTINCT FROM id_pp_tujuan
                   OR COALESCE(kelompok_tujuan, kelompok) <> kelompok);
    """)


def downgrade() -> None:
    # mutasi lintas kelompok tidak bisa diwakili skema lama: dibuang
    op.execute("""
        DELETE FROM t_mutasi_kontrak WHERE kelompok_tujuan IS NOT NULL AND kelompok_tujuan <> kelompok;
        ALTER TABLE t_mutasi_kontrak DROP CONSTRAINT IF EXISTS t_mutasi_kontrak_tahap_beda;
        ALTER TABLE t_mutasi_kontrak ADD CONSTRAINT t_mutasi_kontrak_tahap_beda
            CHECK (id_po_asal <> id_po_tujuan OR id_pp_asal IS DISTINCT FROM id_pp_tujuan);
        ALTER TABLE t_mutasi_kontrak DROP COLUMN IF EXISTS kelompok_tujuan;
    """)

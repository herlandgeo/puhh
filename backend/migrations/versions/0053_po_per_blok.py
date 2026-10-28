"""Rincian PO/Kontrak per blok: tiap blok punya volume dan harga sendiri

Satu No. PO/Kontrak bisa memuat beberapa blok RKT dengan volume dan harga berbeda. Tabel ini
menyimpan rincian itu (volume Meranti/RC/KI + harga Meranti/RC/KI per blok). Blok dipilih dari
master Blok RKT (FK `m_blok_rkt`). Angka pada `m_customer_po` tetap menjadi total/bawaan PO;
rincian blok melengkapinya, dan harga blok (bila diisi) dipakai menghitung nominal penjualan
dari blok itu.

Perubahan harga/volume tercatat di audit_log lewat pemicu yang sama dengan tabel lain
(UPDATE/DELETE; UPDATE tanpa perubahan nilai dilewati).

Revision ID: 0053
Revises: 0052
Create Date: 2026-10-29
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0053"
down_revision: Union[str, None] = "0052"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    """CREATE TABLE IF NOT EXISTS m_customer_po_blok (
        id                 SERIAL PRIMARY KEY,
        id_po              INTEGER      NOT NULL REFERENCES m_customer_po(id) ON DELETE CASCADE,
        kode_blok          VARCHAR(50)  NOT NULL REFERENCES m_blok_rkt(kode_blok),
        volume_meranti_m3  NUMERIC(14,4),
        volume_rc_m3       NUMERIC(14,4),
        volume_ki_m3       NUMERIC(14,4),
        harga_meranti_rp   NUMERIC(16,2),
        harga_rc_rp        NUMERIC(16,2),
        harga_ki_rp        NUMERIC(16,2),
        keterangan         TEXT,
        created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        UNIQUE (id_po, kode_blok),
        CHECK (COALESCE(volume_meranti_m3,0) >= 0 AND COALESCE(volume_rc_m3,0) >= 0
               AND COALESCE(volume_ki_m3,0) >= 0 AND COALESCE(harga_meranti_rp,0) >= 0
               AND COALESCE(harga_rc_rp,0) >= 0 AND COALESCE(harga_ki_rp,0) >= 0)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_po_blok_po ON m_customer_po_blok (id_po)",
    "CREATE INDEX IF NOT EXISTS idx_po_blok_blok ON m_customer_po_blok (kode_blok)",
    "DROP TRIGGER IF EXISTS trg_audit_m_customer_po_blok ON m_customer_po_blok",
    """CREATE TRIGGER trg_audit_m_customer_po_blok
         AFTER UPDATE OR DELETE ON m_customer_po_blok
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS m_customer_po_blok",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

"""Rincian blok pada perpanjangan kontrak (volume tambahan per blok)

Sebuah perpanjangan menambah volume Meranti/RC pada PO. Tabel ini menyimpan ke blok mana tambahan
itu jatuh: blok dipilih dari master Blok RKT dan boleh blok yang belum ada di rincian PO.
Kuota efektif sebuah blok = volume blok di PO (`m_customer_po_blok`) + tambahan dari perpanjangan.
Harga tidak dirinci per perpanjangan; harga blok tetap dari rincian PO (atau harga PO).

Perubahan tercatat di audit_log lewat pemicu yang sama dengan tabel lain.

Revision ID: 0054
Revises: 0053
Create Date: 2026-10-29
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0054"
down_revision: Union[str, None] = "0053"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    """CREATE TABLE IF NOT EXISTS m_customer_perpanjangan_blok (
        id                 SERIAL PRIMARY KEY,
        id_perpanjangan    INTEGER      NOT NULL REFERENCES m_customer_perpanjangan(id) ON DELETE CASCADE,
        kode_blok          VARCHAR(50)  NOT NULL REFERENCES m_blok_rkt(kode_blok),
        volume_meranti_m3  NUMERIC(14,4),
        volume_rc_m3       NUMERIC(14,4),
        volume_ki_m3       NUMERIC(14,4),
        keterangan         TEXT,
        created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        UNIQUE (id_perpanjangan, kode_blok),
        CHECK (COALESCE(volume_meranti_m3,0) >= 0 AND COALESCE(volume_rc_m3,0) >= 0
               AND COALESCE(volume_ki_m3,0) >= 0)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_pp_blok_pp ON m_customer_perpanjangan_blok (id_perpanjangan)",
    "CREATE INDEX IF NOT EXISTS idx_pp_blok_blok ON m_customer_perpanjangan_blok (kode_blok)",
    "DROP TRIGGER IF EXISTS trg_audit_m_customer_perpanjangan_blok ON m_customer_perpanjangan_blok",
    """CREATE TRIGGER trg_audit_m_customer_perpanjangan_blok
         AFTER UPDATE OR DELETE ON m_customer_perpanjangan_blok
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS m_customer_perpanjangan_blok",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

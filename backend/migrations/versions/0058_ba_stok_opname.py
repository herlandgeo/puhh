"""Isian Berita Acara Pemeriksaan Stock Opname (ITCI.FRM.PUH.01.12.00) per tahun

Angka BA Stok Opname dihitung dari data (LHP, penjualan, bucking, stapel, tarif & billing PSDH/DR).
Yang tidak ada di data disimpan di sini sebagai JSON per tahun SO: tanggal & tempat BA, surat tugas,
SK RKT, target RKTPH, tim pemeriksa, pimpinan perusahaan, kesimpulan. Satu baris per tahun.

Revision ID: 0058
Revises: 0057
Create Date: 2026-11-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0058"
down_revision: Union[str, None] = "0057"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    """CREATE TABLE IF NOT EXISTS t_ba_stok_opname (
        tahun       INTEGER      PRIMARY KEY CHECK (tahun BETWEEN 2000 AND 2100),
        isian       JSONB        NOT NULL DEFAULT '{}'::jsonb,
        updated_by  VARCHAR(100),
        updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )""",
    "DROP TRIGGER IF EXISTS trg_audit_t_ba_stok_opname ON t_ba_stok_opname",
    """CREATE TRIGGER trg_audit_t_ba_stok_opname
         AFTER UPDATE OR DELETE ON t_ba_stok_opname
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('tahun')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS t_ba_stok_opname",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

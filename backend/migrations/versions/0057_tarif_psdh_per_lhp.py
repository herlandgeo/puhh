"""Tarif PSDH/DR per No. LHP × spesies × sortimen

Harga satuan PSDH/DR di dokumen LHP (SIPUHH) bisa berbeda antar-LHP walau tahunnya sama, per
spesies dan per sortimen (KB/KBS/KBK). Tabel ini menyimpan tarif satuan yang tertera di LHP itu.
Laporan PSDH/DR (per No. LHP dan per SKSHHK) menghitung estimasi HANYA dari tabel ini; LHP yang
tarifnya belum diisi diberi estimasi kosong (tidak ditebak dari tarif tahunan `m_tarif_psdh_dr`,
yang kini hanya menjadi acuan pengisian).

`jenis` = teks spesies persis seperti `t_lhp_batang.jenis`; dicocokkan tak peka huruf/spasi tepi
(indeks unik di bawah).

Revision ID: 0057
Revises: 0056
Create Date: 2026-11-10
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0057"
down_revision: Union[str, None] = "0056"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    """CREATE TABLE IF NOT EXISTS t_tarif_psdh_lhp (
        id             SERIAL PRIMARY KEY,
        no_lhp         VARCHAR(100)  NOT NULL,
        jenis          VARCHAR(100)  NOT NULL,
        sortimen       VARCHAR(5)    NOT NULL CHECK (sortimen IN ('KB','KBS','KBK')),
        psdh_rp        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (psdh_rp >= 0),
        dr_nilai       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (dr_nilai >= 0),
        dr_mata_uang   VARCHAR(3)    NOT NULL DEFAULT 'IDR' CHECK (dr_mata_uang IN ('IDR','USD')),
        kurs_usd       NUMERIC(12,2) CHECK (kurs_usd IS NULL OR kurs_usd > 0),
        keterangan     TEXT,
        updated_by     VARCHAR(100),
        created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
        updated_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    )""",
    """CREATE UNIQUE INDEX IF NOT EXISTS uq_tarif_psdh_lhp
         ON t_tarif_psdh_lhp (no_lhp, LOWER(TRIM(jenis)), sortimen)""",
    "DROP TRIGGER IF EXISTS trg_audit_t_tarif_psdh_lhp ON t_tarif_psdh_lhp",
    """CREATE TRIGGER trg_audit_t_tarif_psdh_lhp
         AFTER UPDATE OR DELETE ON t_tarif_psdh_lhp
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS t_tarif_psdh_lhp",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

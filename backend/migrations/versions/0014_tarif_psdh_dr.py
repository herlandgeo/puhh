"""Tarif PSDH/DR per jenis × sortimen × tahun (master m_tarif_psdh_dr)

Tarif PNBP dipecah per jenis/spesies (ref m_jenis_kayu.kode_jenis), per sortimen
(KB=KBB Besar / KBS Sedang / KBK Kecil), dan per tahun berlaku. DR bisa USD (data
lama, <2025) atau IDR (2025+); mata uang disimpan per baris + kurs opsional.
Diisi/di-edit lewat UI Master. list_psdh (routes/laporan.py) pakai tabel ini,
fallback ke dict TARIF lama bila jenis/sortimen belum diisi (fail-loud).

Revision ID: 0014
Revises: 0013
Create Date: 2026-07-11
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0014"
down_revision: Union[str, None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_tarif_psdh_dr (
            id             SERIAL PRIMARY KEY,
            kode_jenis     VARCHAR(10)  NOT NULL REFERENCES m_jenis_kayu(kode_jenis) ON DELETE CASCADE,
            sortimen       VARCHAR(5)   NOT NULL,        -- KB (=KBB Besar) | KBS | KBK
            tahun_berlaku  SMALLINT     NOT NULL,        -- ambil terbaru <= tahun jual
            psdh_rp        NUMERIC(14,2) NOT NULL DEFAULT 0,
            dr_nilai       NUMERIC(14,2) NOT NULL DEFAULT 0,
            dr_mata_uang   VARCHAR(3)   NOT NULL DEFAULT 'IDR',  -- IDR | USD
            kurs_usd       NUMERIC(12,2),                -- dipakai bila dr_mata_uang='USD'
            keterangan     TEXT,
            updated_at     TIMESTAMP DEFAULT NOW(),
            CONSTRAINT uq_tarif_psdh_dr UNIQUE (kode_jenis, sortimen, tahun_berlaku)
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS idx_tarif_psdh_dr_lookup
        ON m_tarif_psdh_dr (kode_jenis, sortimen, tahun_berlaku DESC)
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_tarif_psdh_dr")

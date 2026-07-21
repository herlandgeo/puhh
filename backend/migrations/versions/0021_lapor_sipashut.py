"""Tabel t_lapor_sipashut — penanda batang sudah dilaporkan di Sipashut (PSDH/DR)

Menandai batang (t_lhp_batang) yang sudah masuk laporan Sipashut. Input via ID
batang / ID barcode di tab Laporan → SIPASHUT → Pelaporan per Batang. Status per
batang: sudah / belum dilaporkan. Dipakai juga untuk rekap per petak per periode.

Revision ID: 0021
Revises: 0020
Create Date: 2026-07-22
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0021"
down_revision: Union[str, None] = "0020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_lapor_sipashut (
            id             SERIAL PRIMARY KEY,
            id_kayu        VARCHAR(30) NOT NULL UNIQUE,   -- habis sekali lapor
            id_barcode     VARCHAR(60),
            kelompok_jenis VARCHAR(20),
            jenis          VARCHAR(100),
            kode_blok      VARCHAR(50),
            petak          VARCHAR(20),
            volume_m3      NUMERIC(12,4),
            tanggal_lapor  DATE NOT NULL DEFAULT CURRENT_DATE,
            keterangan     TEXT,
            created_by     VARCHAR(50),
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_lapor_sipashut_petak ON t_lapor_sipashut(kode_blok, petak)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_lapor_sipashut_tgl ON t_lapor_sipashut(tanggal_lapor)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_lapor_sipashut")

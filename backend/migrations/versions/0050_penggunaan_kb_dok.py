"""Keterangan Laporan Harian Penggunaan Kayu Bulat (ITCI.FRM.IND.01.09.00)

Isi laporannya diambil dari bahan baku produksi, jadi yang perlu disimpan
hanya keterangan dokumennya: penanda tangan dan catatan. Tanpa ini, petugas
memilih GANISPH lagi tiap kali laporan tanggal yang sama dicetak ulang.

Satu baris per tanggal per TPK (TPK kosong = seluruh TPK).

Revision ID: 0050
Revises: 0049
Create Date: 2026-10-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0050"
down_revision: Union[str, None] = "0049"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_penggunaan_kb_dok (
            id             SERIAL PRIMARY KEY,
            industri_nama  TEXT      NOT NULL,
            tanggal        DATE      NOT NULL,
            kode_tpk       TEXT      NOT NULL DEFAULT '',
            ttd_id         INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
            catatan        TEXT,
            created_by     INTEGER,
            created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
            updated_at     TIMESTAMP NOT NULL DEFAULT NOW(),
            UNIQUE (industri_nama, tanggal, kode_tpk)
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_penggunaan_kb_dok")

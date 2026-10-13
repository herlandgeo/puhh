"""Keterangan Daftar Kayu Diterima dan Diperiksa (ITCI.FRM.IND.01.07.00)

Isi daftarnya sendiri sudah ada (batang per SKSHHK). Yang belum tersimpan
adalah keterangan dokumennya: nomor & tanggal daftar, lokasi pemeriksaan,
pengirim, dan kedua penanda tangan. Sebelum ini semuanya diketik ulang tiap
kali formulir dicetak.

Satu baris per SKSHHK per industri, jadi membuka daftar yang sama langsung
menampilkan isian terakhir dan bisa diubah.

Revision ID: 0049
Revises: 0048
Create Date: 2026-10-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0049"
down_revision: Union[str, None] = "0048"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_daftar_kayu_terima (
            id             SERIAL PRIMARY KEY,
            industri_nama  TEXT        NOT NULL,
            no_skshhk      TEXT        NOT NULL,
            nomor          TEXT,
            tanggal        DATE,
            lokasi         TEXT,
            pengirim       TEXT,
            staff_id       INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
            staff_nama     TEXT,
            jabatan_staff  TEXT,
            ttd_id         INTEGER REFERENCES m_petugas(id) ON DELETE SET NULL,
            created_by     INTEGER,
            created_at     TIMESTAMP   NOT NULL DEFAULT NOW(),
            updated_at     TIMESTAMP   NOT NULL DEFAULT NOW(),
            UNIQUE (industri_nama, no_skshhk)
        )
    """)
    op.execute("""
        CREATE INDEX IF NOT EXISTS ix_t_daftar_kayu_terima_skshhk
            ON t_daftar_kayu_terima(no_skshhk)
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_daftar_kayu_terima")

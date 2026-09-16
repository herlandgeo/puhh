"""t_mutasi_bahan_tpk — perpindahan kayu masuk (bahan baku) antar TPK industri

Kayu masuk industri tercatat di t_penjualan milik alur PUHH inti, sehingga
lokasinya tidak disimpan di sana. Setiap perpindahan dicatat sebagai satu baris
di tabel ini; lokasi sebuah batang adalah TPK tujuan pada mutasi terakhirnya,
atau TPK Industri KM 41 bila belum pernah dipindah.

Revision ID: 0039
Revises: 0038
Create Date: 2026-09-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0039"
down_revision: Union[str, None] = "0038"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_mutasi_bahan_tpk (
            id            SERIAL PRIMARY KEY,
            industri_nama VARCHAR(120) NOT NULL,
            tanggal       DATE         NOT NULL,
            id_kayu       VARCHAR(60)  NOT NULL,
            is_bucking    BOOLEAN      NOT NULL DEFAULT FALSE,
            dari_tpk      VARCHAR(20)  NOT NULL,
            ke_tpk        VARCHAR(20)  NOT NULL,
            volume_m3     NUMERIC(14,4),
            keterangan    TEXT,
            created_by    VARCHAR(50),
            created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_mutasi_bahan_kayu "
               "ON t_mutasi_bahan_tpk (id_kayu, is_bucking, tanggal DESC, id DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_mutasi_bahan_tanggal "
               "ON t_mutasi_bahan_tpk (industri_nama, tanggal)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_mutasi_bahan_tpk")

"""t_laporan_harian: catatan kegiatan harian lapangan

Angka produksi (LHC, pengukuran, LHP, bucking, penarikan, penjualan, stapel)
tetap dihitung dari tabel transaksi saat laporan dibuka — yang disimpan di sini
hanya hal yang tidak ada di data transaksi: kegiatan, cuaca, jumlah tenaga
kerja, alat, kendala, dan catatan.

Revision ID: 0042
Revises: 0041
Create Date: 2026-10-02
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0042"
down_revision: Union[str, None] = "0041"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_laporan_harian (
            id            SERIAL PRIMARY KEY,
            tanggal       DATE NOT NULL,
            kode_blok     TEXT,
            petak         TEXT,
            kegiatan      TEXT,
            cuaca         TEXT,
            tenaga_kerja  INTEGER,
            alat          TEXT,
            kendala       TEXT,
            catatan       TEXT,
            created_by    INTEGER,
            created_at    TIMESTAMP DEFAULT NOW(),
            updated_at    TIMESTAMP DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_laporan_harian_tanggal "
               "ON t_laporan_harian(tanggal)")
    # satu catatan per tanggal + lokasi; lokasi kosong dianggap catatan umum hari itu
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS ux_laporan_harian_tgl_lokasi
        ON t_laporan_harian(tanggal, COALESCE(kode_blok,''), COALESCE(petak,''))
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_laporan_harian")

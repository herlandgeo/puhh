"""t_penjualan_olahan_item — set ukuran per penjualan produk olahan

Satu penjualan punya satu tanggal, satu no. dokumen, satu pembeli, satu harga,
satu tujuan dan lokasi bongkar, tetapi boleh memuat beberapa kelompok jenis dan
beberapa set ukuran. Rinciannya disimpan di sini; volume pada header tetap diisi
sebagai jumlah seluruh set ukuran, sehingga perhitungan stok yang membaca
t_penjualan_olahan.volume_m3 tidak perlu berubah.

Revision ID: 0037
Revises: 0036
Create Date: 2026-09-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0037"
down_revision: Union[str, None] = "0036"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_penjualan_olahan_item (
            id             SERIAL PRIMARY KEY,
            penjualan_id   INTEGER NOT NULL
                           REFERENCES t_penjualan_olahan(id) ON DELETE CASCADE,
            industri_nama  VARCHAR(120) NOT NULL,
            kelompok_jenis VARCHAR(30),
            jenis_kayu     VARCHAR(80),
            tebal_cm       NUMERIC(10,2),
            lebar_cm       NUMERIC(10,2),
            panjang_m      NUMERIC(10,2),
            jumlah_keping  INTEGER,
            volume_m3      NUMERIC(14,4) NOT NULL DEFAULT 0,
            berat_ton      NUMERIC(14,4),
            no_po_ko       VARCHAR(50),
            keterangan     TEXT,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_penj_olahan_item_induk "
               "ON t_penjualan_olahan_item (penjualan_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_penj_olahan_item_kelompok "
               "ON t_penjualan_olahan_item (industri_nama, kelompok_jenis)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_penjualan_olahan_item")

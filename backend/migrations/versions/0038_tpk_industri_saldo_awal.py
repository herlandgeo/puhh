"""TPK Industri KM 41 & TPKO KM 1, kode_tpk pada produksi & penjualan olahan,
serta penanda saldo awal.

- Dua TPK baru di m_tpk: TPK Industri KM 41 (kayu gergajian) dan TPKO KM 1
  (serpih/chipper). Keduanya berjenis 'Industri' karena enum jenis_tpk hanya
  mengenal Hutan/Antara/Industri, dan TPKO memang penumpukan hasil olahan.
- t_produksi.kode_tpk & t_penjualan_olahan.kode_tpk: lokasi stok produk olahan.
  Data lama diisi menurut jenis produksinya.
- t_produksi.saldo_awal: menandai catatan stok awal (bukan kegiatan produksi),
  supaya ikut dihitung sebagai stok tetapi tidak dihitung sebagai hasil
  produksi bulanan maupun rendemen.

Revision ID: 0038
Revises: 0037
Create Date: 2026-09-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0038"
down_revision: Union[str, None] = "0037"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        INSERT INTO m_tpk (kode_tpk, nama_tpk, jenis_tpk, lokasi, status)
        VALUES ('TPK-IND-KM41', 'TPK Industri KM 41', 'Industri', 'KM 41', 'Aktif'),
               ('TPKO-KM1',     'TPKO KM 1',          'Industri', 'KM 1',  'Aktif')
        ON CONFLICT (kode_tpk) DO NOTHING
    """)

    op.execute("ALTER TABLE t_produksi ADD COLUMN IF NOT EXISTS kode_tpk VARCHAR(20)")
    op.execute("ALTER TABLE t_produksi "
               "ADD COLUMN IF NOT EXISTS saldo_awal BOOLEAN NOT NULL DEFAULT FALSE")
    op.execute("ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS kode_tpk VARCHAR(20)")

    # Data lama: kayu gergajian di TPK Industri, serpih/chipper di TPKO.
    for tabel in ("t_produksi", "t_penjualan_olahan"):
        op.execute(f"""
            UPDATE {tabel}
            SET kode_tpk = CASE WHEN jenis_produksi = 'gergajian'
                                THEN 'TPK-IND-KM41' ELSE 'TPKO-KM1' END
            WHERE kode_tpk IS NULL
        """)

    op.execute("CREATE INDEX IF NOT EXISTS ix_produksi_tpk ON t_produksi (kode_tpk)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_penj_olahan_tpk "
               "ON t_penjualan_olahan (kode_tpk)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_penj_olahan_tpk")
    op.execute("DROP INDEX IF EXISTS ix_produksi_tpk")
    op.execute("ALTER TABLE t_penjualan_olahan DROP COLUMN IF EXISTS kode_tpk")
    op.execute("ALTER TABLE t_produksi DROP COLUMN IF EXISTS saldo_awal")
    op.execute("ALTER TABLE t_produksi DROP COLUMN IF EXISTS kode_tpk")
    op.execute("DELETE FROM m_tpk WHERE kode_tpk IN ('TPK-IND-KM41','TPKO-KM1')")

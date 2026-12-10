"""Rapikan indeks & aturan status bucking (audit 2026-12-10).

- Buang indeks yang persis sama dengan indeks unik yang sudah ada (tiap impor LHC menulis
  indeks yang sama dua kali): idx_t_lhc_barcode, idx_lhc_pengukuran_barcode, ix_remember_selector,
  idx_tarif_psdh_dr_lookup (btree bisa dibaca mundur), dan constraint
  t_penjualan_id_kayu_is_bucking_key (sudah dijaga uq_penjualan_id_kayu_lhp/_bck).
- t_bucking.status hanya boleh AKTIF/TERJUAL/AFKIR (dulu teks bebas: salah tulis diam-diam
  mengeluarkan potongan dari stok).
- Indeks FK yang dipakai saat hapus berantai: t_penjualan_olahan_po.penjualan_id, m_plugin_akses.user_id.

Semua aman untuk server lama: hasil kueri tidak berubah, nilai status yang ditulis kode lama sama.

Revision ID: 0070
Revises: 0069
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0070"
down_revision: Union[str, None] = "0069"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_t_lhc_barcode")
    op.execute("DROP INDEX IF EXISTS idx_lhc_pengukuran_barcode")
    op.execute("DROP INDEX IF EXISTS ix_remember_selector")
    op.execute("DROP INDEX IF EXISTS idx_tarif_psdh_dr_lookup")
    op.execute("ALTER TABLE t_penjualan DROP CONSTRAINT IF EXISTS t_penjualan_id_kayu_is_bucking_key")
    op.execute("""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_t_bucking_status') THEN
            ALTER TABLE t_bucking ADD CONSTRAINT ck_t_bucking_status
              CHECK (status IN ('AKTIF', 'TERJUAL', 'AFKIR'));
          END IF;
        END $$
    """)
    op.execute("CREATE INDEX IF NOT EXISTS idx_penjualan_olahan_po_penjualan ON t_penjualan_olahan_po(penjualan_id)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_plugin_akses_user ON m_plugin_akses(user_id)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_plugin_akses_user")
    op.execute("DROP INDEX IF EXISTS idx_penjualan_olahan_po_penjualan")
    op.execute("ALTER TABLE t_bucking DROP CONSTRAINT IF EXISTS ck_t_bucking_status")
    op.execute("""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 't_penjualan_id_kayu_is_bucking_key') THEN
            ALTER TABLE t_penjualan ADD CONSTRAINT t_penjualan_id_kayu_is_bucking_key UNIQUE (id_kayu, is_bucking);
          END IF;
        END $$
    """)
    op.execute("CREATE INDEX IF NOT EXISTS idx_tarif_psdh_dr_lookup ON m_tarif_psdh_dr(kode_jenis, sortimen, tahun_berlaku DESC)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_remember_selector ON t_remember_token(selector)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_lhc_pengukuran_barcode ON t_lhc_pengukuran(id_barcode)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_t_lhc_barcode ON t_lhc(id_barcode)")

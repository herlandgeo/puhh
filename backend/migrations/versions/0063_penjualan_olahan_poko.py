"""Penjualan produk olahan: No. Po.KO wajib dari produksi (alokasi per Po.KO) + No. DKO

- `t_penjualan_olahan.no_dko` (No. DKO, header penjualan).
- `t_penjualan_olahan_item.no_po_ko` jadi TEXT (satu set ukuran boleh memuat beberapa Po.KO).
- `t_penjualan_olahan_po`: alokasi volume set ukuran ke tiap Po.KO (sisa Po.KO = produksi − alokasi).
SQL sama dengan `SQL_SKEMA` di `backend-rs/src/industri_poko.rs` (Rust juga menjalankannya) — ubah bersama.

Revision ID: 0063
Revises: 0062
Create Date: 2026-11-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0063"
down_revision: Union[str, None] = "0062"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_penjualan_olahan ADD COLUMN IF NOT EXISTS no_dko TEXT")
    op.execute("ALTER TABLE t_penjualan_olahan_item ALTER COLUMN no_po_ko TYPE TEXT")
    op.execute("""CREATE TABLE IF NOT EXISTS t_penjualan_olahan_po (
        id             SERIAL PRIMARY KEY,
        penjualan_id   INTEGER NOT NULL REFERENCES t_penjualan_olahan(id) ON DELETE CASCADE,
        item_id        INTEGER REFERENCES t_penjualan_olahan_item(id) ON DELETE CASCADE,
        industri_nama  VARCHAR(120) NOT NULL,
        no_po_ko       TEXT NOT NULL,
        kelompok_jenis VARCHAR(30),
        volume_m3      NUMERIC(14,4) NOT NULL CHECK (volume_m3 > 0),
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW())""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_penj_olahan_po_po ON t_penjualan_olahan_po(industri_nama, no_po_ko)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_penj_olahan_po_item ON t_penjualan_olahan_po(item_id)")
    op.execute("""DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sipuhh_audit_baris')
          AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_t_penjualan_olahan_po') THEN
         CREATE TRIGGER trg_audit_t_penjualan_olahan_po AFTER DELETE OR UPDATE ON t_penjualan_olahan_po
           FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id');
       END IF;
     END $$""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_penjualan_olahan_po")
    op.execute("ALTER TABLE t_penjualan_olahan DROP COLUMN IF EXISTS no_dko")

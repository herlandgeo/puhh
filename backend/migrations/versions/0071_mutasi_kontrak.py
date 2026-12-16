"""Mutasi sisa volume kontrak (t_mutasi_kontrak).

Memindahkan sisa kuota Meranti/RC dari satu PO/Kontrak ke PO lain milik pembeli yang sama.
Kuota efektif PO = awal + perpanjangan + mutasi masuk - mutasi keluar (mutasi batal tidak dihitung).
Aditif: server lama tidak membaca tabel ini. SQL sama dengan backend-rs/src/mutasi_kontrak.rs (SQL_SKEMA).

Revision ID: 0071
Revises: 0070
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0071"
down_revision: Union[str, None] = "0070"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
CREATE TABLE IF NOT EXISTS t_mutasi_kontrak (
    id               SERIAL PRIMARY KEY,
    id_customer      INTEGER NOT NULL REFERENCES m_customer(id) ON DELETE CASCADE,
    id_po_asal       INTEGER NOT NULL REFERENCES m_customer_po(id) ON DELETE CASCADE,
    id_po_tujuan     INTEGER NOT NULL REFERENCES m_customer_po(id) ON DELETE CASCADE,
    kelompok         TEXT NOT NULL CHECK (kelompok IN ('Meranti','RC')),
    volume_m3        NUMERIC(14,4) NOT NULL CHECK (volume_m3 > 0),
    tanggal          DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Makassar')::date),
    keterangan       TEXT,
    dibuat_oleh      INTEGER,
    dibuat_nama      TEXT,
    dibuat_pada      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    dibatalkan_pada  TIMESTAMPTZ,
    dibatalkan_oleh  TEXT,
    alasan_batal     TEXT,
    CHECK (id_po_asal <> id_po_tujuan)
)""")
    op.execute("CREATE INDEX IF NOT EXISTS ix_mutasi_kontrak_asal ON t_mutasi_kontrak (id_po_asal)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_mutasi_kontrak_tujuan ON t_mutasi_kontrak (id_po_tujuan)")
    op.execute("""
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sipuhh_audit_baris')
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_t_mutasi_kontrak') THEN
    CREATE TRIGGER trg_audit_t_mutasi_kontrak AFTER DELETE OR UPDATE ON t_mutasi_kontrak
      FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id');
  END IF;
END $$""")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS t_mutasi_kontrak")

"""t_dkds.kode_tpk — TPK asal pengiriman DKDS kayu olahan

DKDS mengurangi stok produk olahan, sehingga harus jelas stok TPK mana yang
dikurangi. Data lama diisi menurut jenis produk pada rinciannya: bila memuat
kayu gergajian -> TPK Industri KM 41, selain itu (serpih/chipper) -> TPKO KM 1.

Revision ID: 0040
Revises: 0039
Create Date: 2026-09-16
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0040"
down_revision: Union[str, None] = "0039"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_dkds ADD COLUMN IF NOT EXISTS kode_tpk VARCHAR(20)")
    op.execute("""
        UPDATE t_dkds d
        SET kode_tpk = CASE
                WHEN EXISTS (SELECT 1 FROM t_dkds_item i
                             WHERE i.dkds_id = d.id AND i.jenis_produksi = 'gergajian')
                THEN 'TPK-IND-KM41' ELSE 'TPKO-KM1' END
        WHERE kode_tpk IS NULL
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_dkds_tpk ON t_dkds (kode_tpk)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_dkds_tpk")
    op.execute("ALTER TABLE t_dkds DROP COLUMN IF EXISTS kode_tpk")

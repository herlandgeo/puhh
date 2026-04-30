"""0006 — Tambah kolom GR, Persen GR, Volume GR ke t_lhc_pengukuran"""
from alembic import op

revision      = '0006'
down_revision = '0005'
branch_labels = None
depends_on    = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_lhc_pengukuran
            ADD COLUMN IF NOT EXISTS gr      NUMERIC(10,4),
            ADD COLUMN IF NOT EXISTS pct_gr  NUMERIC(5,2),
            ADD COLUMN IF NOT EXISTS vol_gr  NUMERIC(10,4)
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_lhc_pengukuran
            DROP COLUMN IF EXISTS gr,
            DROP COLUMN IF EXISTS pct_gr,
            DROP COLUMN IF EXISTS vol_gr
    """)

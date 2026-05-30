"""0010 — Link t_penjualan_stapel → t_stapel_meter (id_stapel_meter FK nullable)"""
from alembic import op

revision      = '0010'
down_revision = '0009'
branch_labels = None
depends_on    = None


def upgrade():
    op.execute("""
        ALTER TABLE t_penjualan_stapel
            ADD COLUMN IF NOT EXISTS id_stapel_meter INTEGER
                REFERENCES t_stapel_meter(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_penjualan_stapel_id_sm
            ON t_penjualan_stapel(id_stapel_meter);
    """)


def downgrade():
    op.execute("""
        DROP INDEX IF EXISTS idx_penjualan_stapel_id_sm;
        ALTER TABLE t_penjualan_stapel DROP COLUMN IF EXISTS id_stapel_meter;
    """)

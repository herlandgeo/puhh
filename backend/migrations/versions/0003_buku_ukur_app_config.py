"""0003 — Buku Ukur & App Config tables"""
from alembic import op
import sqlalchemy as sa

revision  = '0003'
down_revision = '0002'
branch_labels = None
depends_on    = None

def upgrade():
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_buku_ukur (
            id            SERIAL PRIMARY KEY,
            id_batang     VARCHAR(100) NOT NULL,
            no_buku_ukur  VARCHAR(100) NOT NULL,
            tanggal       DATE,
            status        VARCHAR(20) DEFAULT 'belum_lhp'
                          CHECK (status IN ('sudah_lhp','belum_lhp')),
            keterangan    TEXT,
            created_at    TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_buku_ukur_id_batang ON t_buku_ukur(id_batang);

        CREATE TABLE IF NOT EXISTS t_app_config (
            key        VARCHAR(100) PRIMARY KEY,
            value      TEXT,
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        INSERT INTO t_app_config (key, value) VALUES
            ('landing_photo_url', ''),
            ('landing_audio_url', ''),
            ('landing_audio_enabled', 'true')
        ON CONFLICT (key) DO NOTHING;
    """)

def downgrade():
    op.execute("""
        DROP TABLE IF EXISTS t_buku_ukur;
        DROP TABLE IF EXISTS t_app_config;
    """)

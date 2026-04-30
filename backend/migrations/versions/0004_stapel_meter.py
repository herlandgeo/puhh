"""0004 — Stapel Meter tables (pengukuran, LHP, penjualan)"""
from alembic import op

revision  = '0004'
down_revision = '0003'
branch_labels = None
depends_on    = None

def upgrade():
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_stapel_meter (
            id               SERIAL PRIMARY KEY,
            tanggal          DATE          NOT NULL,
            jenis            VARCHAR(100)  NOT NULL,
            panjang          NUMERIC(10,2) NOT NULL CHECK (panjang > 0),
            lebar            NUMERIC(10,2) NOT NULL CHECK (lebar > 0),
            tinggi           NUMERIC(10,2) NOT NULL CHECK (tinggi > 0),
            volume_sm        NUMERIC(12,2) NOT NULL DEFAULT 0,
            konversi         NUMERIC(6,4)  NOT NULL DEFAULT 0.63,
            volume_konversi  NUMERIC(12,2) NOT NULL DEFAULT 0,
            keterangan       TEXT,
            created_by       INTEGER REFERENCES m_user(id),
            created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
            updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_stapel_meter_tanggal ON t_stapel_meter(tanggal);
        CREATE INDEX IF NOT EXISTS idx_stapel_meter_jenis   ON t_stapel_meter(jenis);

        CREATE TABLE IF NOT EXISTS t_stapel_meter_lhp (
            id               SERIAL PRIMARY KEY,
            no_lhp           VARCHAR(50)   NOT NULL,
            tanggal          DATE          NOT NULL,
            tumpukkan        VARCHAR(100),
            lokasi_petak     VARCHAR(100),
            total_volume     NUMERIC(12,2) NOT NULL CHECK (total_volume > 0),
            keterangan       TEXT,
            created_by       INTEGER REFERENCES m_user(id),
            created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
            updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_stapel_lhp_no_lhp    ON t_stapel_meter_lhp(no_lhp);
        CREATE INDEX IF NOT EXISTS idx_stapel_lhp_tanggal   ON t_stapel_meter_lhp(tanggal);

        CREATE TABLE IF NOT EXISTS t_penjualan_stapel (
            id               SERIAL PRIMARY KEY,
            no_skshhk        VARCHAR(50)   NOT NULL,
            no_dkb           VARCHAR(50),
            tanggal          DATE          NOT NULL,
            tujuan           VARCHAR(200),
            jenis            VARCHAR(100)  NOT NULL,
            volume           NUMERIC(12,2) NOT NULL CHECK (volume > 0),
            keterangan       TEXT,
            created_by       INTEGER REFERENCES m_user(id),
            created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
            updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_penjualan_stapel_skshhk  ON t_penjualan_stapel(no_skshhk);
        CREATE INDEX IF NOT EXISTS idx_penjualan_stapel_tanggal ON t_penjualan_stapel(tanggal);
    """)

def downgrade():
    op.execute("""
        DROP TABLE IF EXISTS t_penjualan_stapel;
        DROP TABLE IF EXISTS t_stapel_meter_lhp;
        DROP TABLE IF EXISTS t_stapel_meter;
    """)

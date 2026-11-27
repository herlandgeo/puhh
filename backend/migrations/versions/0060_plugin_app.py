"""Plugin aplikasi (paket .puhhplugin) + pengajuan dari plugin

- `m_plugin_app`   : paket plugin yang dipasang superadmin (manifest + berkas paket ZIP).
- `m_plugin_akses` : izin per user (plugin × user).
- `t_plugin_pengajuan` + `t_plugin_pengajuan_baris`: data yang diajukan plugin (mis. Data Ukur →
  Pengukuran): diajukan → ditinjau → disetujui/ditolak. Baru masuk tabel tujuan setelah disetujui superadmin.
Rust (`plugin_app.rs`, `plugin_host.rs`) juga membuat tabel-tabel ini bila belum ada.

Revision ID: 0060
Revises: 0059
Create Date: 2026-11-11
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0060"
down_revision: Union[str, None] = "0059"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = [
    # m_plugin_app bentuk awal (dibuat aplikasi versi 2026-11-11, tanpa kolom paket) diperbarui
    """DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'm_plugin_app')
          AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = current_schema() AND table_name = 'm_plugin_app' AND column_name = 'paket') THEN
         DELETE FROM m_plugin_app;
         ALTER TABLE m_plugin_app
           ADD COLUMN nama VARCHAR(120) NOT NULL,
           ADD COLUMN versi VARCHAR(30) NOT NULL,
           ADD COLUMN manifest JSONB NOT NULL,
           ADD COLUMN paket BYTEA NOT NULL,
           ADD COLUMN ukuran INTEGER NOT NULL,
           ADD COLUMN IF NOT EXISTS diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW();
       END IF;
     END $$""",
    """CREATE TABLE IF NOT EXISTS m_plugin_app (
        id               VARCHAR(40)  PRIMARY KEY,
        nama             VARCHAR(120) NOT NULL,
        versi            VARCHAR(30)  NOT NULL,
        manifest         JSONB        NOT NULL,
        paket            BYTEA        NOT NULL,
        ukuran           INTEGER      NOT NULL,
        dipasang_oleh    INTEGER,
        dipasang_pada    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        diperbarui_pada  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )""",
    """CREATE TABLE IF NOT EXISTS m_plugin_akses (
        plugin_id    VARCHAR(40) NOT NULL REFERENCES m_plugin_app(id) ON DELETE CASCADE,
        user_id      INTEGER     NOT NULL REFERENCES m_user(id) ON DELETE CASCADE,
        diberi_oleh  INTEGER,
        diberi_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (plugin_id, user_id)
    )""",
    """CREATE TABLE IF NOT EXISTS t_plugin_pengajuan (
        id             SERIAL PRIMARY KEY,
        plugin_id      VARCHAR(40)  NOT NULL,
        tujuan         VARCHAR(40)  NOT NULL,
        no_pengajuan   VARCHAR(40)  NOT NULL UNIQUE,
        status         VARCHAR(12)  NOT NULL DEFAULT 'diajukan'
                       CHECK (status IN ('diajukan','ditinjau','disetujui','ditolak')),
        jumlah         INTEGER      NOT NULL DEFAULT 0,
        volume         NUMERIC(14,2) NOT NULL DEFAULT 0,
        diajukan_oleh  INTEGER,
        diajukan_nama  VARCHAR(150),
        diajukan_pada  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        ditinjau_oleh  INTEGER,
        ditinjau_pada  TIMESTAMPTZ,
        diputus_oleh   INTEGER,
        diputus_pada   TIMESTAMPTZ,
        catatan        TEXT,
        hasil          JSONB
    )""",
    """CREATE TABLE IF NOT EXISTS t_plugin_pengajuan_baris (
        id            SERIAL PRIMARY KEY,
        pengajuan_id  INTEGER NOT NULL REFERENCES t_plugin_pengajuan(id) ON DELETE CASCADE,
        urut          INTEGER NOT NULL,
        ref_id        VARCHAR(100),
        data          JSONB NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS t_plugin_pengajuan_baris_pj ON t_plugin_pengajuan_baris(pengajuan_id)",
    "DROP TRIGGER IF EXISTS trg_audit_t_plugin_pengajuan ON t_plugin_pengajuan",
    """CREATE TRIGGER trg_audit_t_plugin_pengajuan
         AFTER UPDATE OR DELETE ON t_plugin_pengajuan
         FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('id')""",
]

SQL_TURUN = [
    "DROP TABLE IF EXISTS t_plugin_pengajuan_baris",
    "DROP TABLE IF EXISTS t_plugin_pengajuan",
    "DROP TABLE IF EXISTS m_plugin_akses",
    "DROP TABLE IF EXISTS m_plugin_app",
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

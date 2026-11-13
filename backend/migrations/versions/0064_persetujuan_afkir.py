"""Alur persetujuan input, DKDS/Afkir kayu bulat, identitas angkutan penjualan olahan & DKDS

m_persetujuan_alur  : per modul (lhc, pengukuran, lhp, stapel, penarikan, plugin, sipashut, master):
                      aktif, peninjau INT[], penyetuju INT[] — diatur superadmin (Master -> Alur Persetujuan)
t_persetujuan       : permintaan tulis yang ditahan (metode, jalur, badan mentah) + status + riwayat
t_penjualan_olahan  : + identitas_alat_angkut, nama_driver
t_dkds              : + identitas_alat_angkut, nama_driver, jenis_dokumen (DKDS | AFKIR)
t_afkir_kb(_batang) : DKDS / Afkir kayu bulat aplikasi utama; batang/potongan berstatus AFKIR
status_batang       : + nilai 'AFKIR'

SQL sumber = backend-rs/src/skema_tambahan.rs (Rust juga menjalankannya saat mulai).

Revision ID: 0064
Revises: 0063
Create Date: 2026-11-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0064"
down_revision: Union[str, None] = "0063"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_persetujuan_alur (
            modul        TEXT PRIMARY KEY,
            aktif        BOOLEAN NOT NULL DEFAULT FALSE,
            peninjau     INTEGER[] NOT NULL DEFAULT '{}',
            penyetuju    INTEGER[] NOT NULL DEFAULT '{}',
            diubah_oleh  INTEGER,
            diubah_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_persetujuan (
            id             SERIAL PRIMARY KEY,
            modul          TEXT NOT NULL,
            ringkasan      TEXT NOT NULL,
            metode         TEXT NOT NULL,
            jalur          TEXT NOT NULL,
            content_type   TEXT,
            badan          BYTEA,
            badan_json     JSONB,
            berkas         TEXT,
            status         TEXT NOT NULL DEFAULT 'menunggu'
                           CHECK (status IN ('menunggu','ditinjau','disetujui','ditolak','dibatalkan','gagal')),
            diajukan_oleh  INTEGER,
            diajukan_nama  TEXT,
            diajukan_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            ditinjau_oleh  INTEGER,
            ditinjau_nama  TEXT,
            ditinjau_pada  TIMESTAMPTZ,
            diputus_oleh   INTEGER,
            diputus_nama   TEXT,
            diputus_pada   TIMESTAMPTZ,
            catatan        TEXT,
            hasil_status   INTEGER,
            hasil          JSONB,
            riwayat        JSONB NOT NULL DEFAULT '[]'::jsonb
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_persetujuan_status ON t_persetujuan (status, modul)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_persetujuan_pengaju ON t_persetujuan (diajukan_oleh, diajukan_pada DESC)")
    for t in ("t_penjualan_olahan", "t_dkds"):
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS identitas_alat_angkut TEXT")
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS nama_driver TEXT")
    op.execute("ALTER TABLE t_dkds ADD COLUMN IF NOT EXISTS jenis_dokumen TEXT NOT NULL DEFAULT 'DKDS'")
    # ADD VALUE tidak boleh dipakai di transaksi yang sama dengan pemakaiannya
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE status_batang ADD VALUE IF NOT EXISTS 'AFKIR'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_afkir_kb (
            id                     SERIAL PRIMARY KEY,
            jenis_dokumen          TEXT NOT NULL DEFAULT 'AFKIR' CHECK (jenis_dokumen IN ('DKDS','AFKIR')),
            no_dokumen             TEXT NOT NULL UNIQUE,
            tanggal                DATE NOT NULL,
            kode_tpk               TEXT,
            penerima               TEXT,
            tujuan                 TEXT,
            alat_angkut            TEXT,
            jenis_kendaraan        TEXT,
            identitas_alat_angkut  TEXT,
            nama_driver            TEXT,
            alasan                 TEXT,
            keterangan             TEXT,
            created_by             TEXT,
            created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS t_afkir_kb_batang (
            id                SERIAL PRIMARY KEY,
            afkir_id          INTEGER NOT NULL REFERENCES t_afkir_kb(id) ON DELETE CASCADE,
            id_kayu           TEXT NOT NULL,
            is_bucking        BOOLEAN NOT NULL DEFAULT FALSE,
            id_barcode        TEXT,
            no_lhp            TEXT,
            jenis             TEXT,
            kelompok_jenis    TEXT,
            diameter_rata_cm  NUMERIC(10,2),
            panjang_m         NUMERIC(10,2),
            volume_m3         NUMERIC(14,4) NOT NULL DEFAULT 0,
            UNIQUE (id_kayu, is_bucking)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_afkir_kb_batang ON t_afkir_kb_batang (afkir_id)")


def downgrade() -> None:
    # batang AFKIR dikembalikan ke AKTIF; nilai enum tidak bisa dihapus PostgreSQL
    op.execute("UPDATE t_lhp_batang SET status_baris='AKTIF' WHERE status_baris='AFKIR'")
    op.execute("UPDATE t_bucking SET status='AKTIF' WHERE status='AFKIR'")
    op.execute("DROP TABLE IF EXISTS t_afkir_kb_batang")
    op.execute("DROP TABLE IF EXISTS t_afkir_kb")
    op.execute("ALTER TABLE t_dkds DROP COLUMN IF EXISTS jenis_dokumen")
    for t in ("t_penjualan_olahan", "t_dkds"):
        op.execute(f"ALTER TABLE {t} DROP COLUMN IF EXISTS nama_driver")
        op.execute(f"ALTER TABLE {t} DROP COLUMN IF EXISTS identitas_alat_angkut")
    op.execute("DROP TABLE IF EXISTS t_persetujuan")
    op.execute("DROP TABLE IF EXISTS m_persetujuan_alur")

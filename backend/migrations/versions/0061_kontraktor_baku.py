"""Nama kontraktor baku

Trigger `sipuhh_rapikan_kontraktor` pada t_lhc_pengukuran, t_klaim_penarikan, t_lhp_batang:
spasi dirapikan, nama dicocokkan ke m_kontraktor tanpa peduli huruf besar/kecil/tanda baca,
kosong di Pengukuran/Klaim = PT ITCI KARTIKA UTAMA. Ganti nama di master ikut memperbarui data.
Data lama dirapikan sekali. Rust (`kontraktor_baku.rs`) juga memasangnya saat mulai bila belum ada.
SQL di sini disalin dari `backend-rs/src/kontraktor_baku.rs` — ubah keduanya bersama.

Revision ID: 0061
Revises: 0060
Create Date: 2026-11-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0061"
down_revision: Union[str, None] = "0060"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SQL_NAIK = ["CREATE OR REPLACE FUNCTION sipuhh_kunci_kontraktor(t text) RETURNS text\n       LANGUAGE sql IMMUTABLE AS $f$ SELECT regexp_replace(lower(COALESCE(t,'')), '[^a-z0-9]', '', 'g') $f$", "INSERT INTO m_kontraktor(kode_kontraktor, nama_kontraktor)\n     SELECT 'KTR-ITCI', 'PT ITCI KARTIKA UTAMA'\n     WHERE NOT EXISTS (SELECT 1 FROM m_kontraktor\n                       WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor('PT ITCI KARTIKA UTAMA')\n                          OR kode_kontraktor = 'KTR-ITCI')", "CREATE OR REPLACE FUNCTION sipuhh_rapikan_kontraktor() RETURNS trigger LANGUAGE plpgsql AS $f$\n     DECLARE baku text; isi text;\n     BEGIN\n       isi := btrim(regexp_replace(COALESCE(NEW.kontraktor, ''), '\\s+', ' ', 'g'));\n       IF isi = '' THEN\n         -- TG_ARGV[0] = 'isi_bawaan': kosong berarti dikerjakan sendiri (Pengukuran, Klaim)\n         IF TG_NARGS > 0 AND TG_ARGV[0] = 'isi_bawaan' THEN\n           SELECT nama_kontraktor INTO baku FROM m_kontraktor\n            WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor('PT ITCI KARTIKA UTAMA') LIMIT 1;\n           NEW.kontraktor := COALESCE(baku, 'PT ITCI KARTIKA UTAMA');\n         END IF;\n         RETURN NEW;\n       END IF;\n       SELECT nama_kontraktor INTO baku FROM m_kontraktor\n        WHERE sipuhh_kunci_kontraktor(nama_kontraktor) = sipuhh_kunci_kontraktor(isi)\n           OR upper(kode_kontraktor) = upper(isi)\n        ORDER BY (status = 'Aktif') DESC, kode_kontraktor LIMIT 1;\n       NEW.kontraktor := COALESCE(baku, isi);\n       RETURN NEW;\n     END $f$", 'DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_lhc_pengukuran', "CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_lhc_pengukuran\n       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor('isi_bawaan')", 'DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_klaim_penarikan', "CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_klaim_penarikan\n       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor('isi_bawaan')", 'DROP TRIGGER IF EXISTS trg_kontraktor_baku ON t_lhp_batang', 'CREATE TRIGGER trg_kontraktor_baku BEFORE INSERT OR UPDATE OF kontraktor ON t_lhp_batang\n       FOR EACH ROW EXECUTE FUNCTION sipuhh_rapikan_kontraktor()', 'CREATE OR REPLACE FUNCTION sipuhh_kontraktor_ganti_nama() RETURNS trigger LANGUAGE plpgsql AS $f$\n     BEGIN\n       IF NEW.nama_kontraktor IS DISTINCT FROM OLD.nama_kontraktor THEN\n         UPDATE t_lhc_pengukuran SET kontraktor = NEW.nama_kontraktor\n          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);\n         UPDATE t_klaim_penarikan SET kontraktor = NEW.nama_kontraktor\n          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);\n         UPDATE t_lhp_batang SET kontraktor = NEW.nama_kontraktor\n          WHERE sipuhh_kunci_kontraktor(kontraktor) = sipuhh_kunci_kontraktor(OLD.nama_kontraktor);\n       END IF;\n       RETURN NEW;\n     END $f$', 'DROP TRIGGER IF EXISTS trg_kontraktor_ganti_nama ON m_kontraktor', 'CREATE TRIGGER trg_kontraktor_ganti_nama AFTER UPDATE OF nama_kontraktor ON m_kontraktor\n       FOR EACH ROW EXECUTE FUNCTION sipuhh_kontraktor_ganti_nama()']

SQL_DATA = ["UPDATE t_lhc_pengukuran t SET kontraktor = t.kontraktor\n      WHERE t.kontraktor IS NULL OR btrim(t.kontraktor) = ''\n         OR NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)", "UPDATE t_klaim_penarikan t SET kontraktor = t.kontraktor\n      WHERE t.kontraktor IS NULL OR btrim(t.kontraktor) = ''\n         OR NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)", "UPDATE t_lhp_batang t SET kontraktor = t.kontraktor\n      WHERE btrim(t.kontraktor) <> ''\n        AND NOT EXISTS (SELECT 1 FROM m_kontraktor m WHERE m.nama_kontraktor = t.kontraktor)"]


def upgrade() -> None:
    for s in SQL_NAIK + SQL_DATA:
        op.execute(s)


def downgrade() -> None:
    for t in ("t_lhc_pengukuran", "t_klaim_penarikan", "t_lhp_batang"):
        op.execute(f"DROP TRIGGER IF EXISTS trg_kontraktor_baku ON {t}")
    op.execute("DROP TRIGGER IF EXISTS trg_kontraktor_ganti_nama ON m_kontraktor")
    op.execute("DROP FUNCTION IF EXISTS sipuhh_kontraktor_ganti_nama()")
    op.execute("DROP FUNCTION IF EXISTS sipuhh_rapikan_kontraktor()")

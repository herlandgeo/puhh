"""Master Dokumen ISO (No. Register, nama dokumen, revisi, tanggal terbit/revisi per laporan)

Semua kode formulir ITCI.FRM.* yang dicetak aplikasi dibaca dari tabel ini (Master → Dokumen ISO):
kop laporan Excel/pratinjau, kop templat LMKB / Rekap Mutasi (Nomor, Tanggal Terbit, Revisi), header
BAP .docx, formulir Portal Industri, dan nama berkas unduhan. Daftar baris bawaan & tempat cetaknya =
`BAWAAN` di `backend-rs/src/dokumen_iso.rs`; Rust juga membuat tabel + baris bawaan bila belum ada —
ubah keduanya bersama.

Revision ID: 0062
Revises: 0061
Create Date: 2026-11-13
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0062"
down_revision: Union[str, None] = "0061"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# (kunci, laporan, nama dokumen, no. register, revisi, tanggal terbit, tanggal revisi)
BAWAAN = [
    ("lhp_rekap_daftar", "LHP → Rekapitulasi Daftar LHP Tahun (kop O:R)", "Rekapitulasi Daftar Laporan Hasil Produksi", "ITCI.FRM.PUH.01.17.00", "00", None, None),
    ("penjualan_dkb", "Penjualan → Daftar Kayu Bulat (kop L:O)", "Daftar Kayu Bulat", "ITCI.FRM.PUH.01.16.00", "00", None, None),
    ("laporan_rekap_penjualan", "Laporan → Rekap Penjualan Kayu Bulat (kop M:S)", "Rekapitulasi Penjualan Kayu Bulat", "ITCI.FRM.PUH.01.16.00", "00", None, None),
    ("bap_bastk", "BAP Serah Terima Kayu (BASTK) — kop & nama berkas", "Form Berita Acara Serah Terima Kayu", "ITCI.FRM.PUH.01.09.00", "00", None, None),
    ("bap_bapb", "BAP Pengukuran Bersama (BAPB) — kop & nama berkas", "Form Berita Acara Pengukuran Bersama", "ITCI.FRM.PUH.01.10.00", "00", None, None),
    ("bap_lampiran", "Lampiran BAPB (Excel) — nama berkas", "Lampiran Form BA Pengukuran Bersama", "ITCI.FRM.PUH.01.10.00", "00", None, None),
    ("lmkb_hutan", "LMKB TPK Hutan (KM 41/KM 88) — kop & nama berkas", "Laporan Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.03.00", "00", "2025-01-02", None),
    ("lmkb_antara", "LMKB TPK Antara (KM 0) — kop & nama berkas", "Laporan Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.05.00", "00", "2025-01-02", None),
    ("lmkb_stapel", "LMKB — halaman Staple Meter (kop)", "Laporan Mutasi Kayu Bulat Staple Meter", "ITCI.FRM.PUH.01.04.00", "00", "2025-01-02", None),
    ("rekap_mutasi", "Daftar & Rekapitulasi Mutasi Kayu Bulat — kop & nama berkas", "Daftar dan Rekapitulasi Mutasi Kayu Bulat", "ITCI.FRM.PUH.01.14.00", "00", "2025-01-02", None),
    ("ba_stok_opname", "BA Stok Opname — kop & nama berkas", "Berita Acara Pemeriksaan Stock Opname", "ITCI.FRM.PUH.01.12.00", "00", None, None),
    ("industri_penggunaan_kb", "Portal Industri — Laporan Harian Penggunaan Kayu Bulat", "Laporan Harian Penggunaan Kayu Bulat", "ITCI.FRM.IND.01.09.00", "00", None, None),
    ("industri_kayu_diterima", "Portal Industri — Daftar Kayu Diterima dan Diperiksa", "Daftar Kayu Diterima dan Diperiksa", "ITCI.FRM.IND.01.07.00", "0", "2025-01-02", "2025-01-02"),
]


def _lit(v):
    return "NULL" if v is None else "'" + v.replace("'", "''") + "'"


def upgrade() -> None:
    op.execute("""CREATE TABLE IF NOT EXISTS m_dokumen_iso (
        kunci          VARCHAR(40) PRIMARY KEY,
        laporan        VARCHAR(150) NOT NULL,
        nama_dokumen   VARCHAR(200),
        no_register    VARCHAR(60),
        revisi         VARCHAR(20),
        tgl_terbit     DATE,
        tgl_revisi     DATE,
        keterangan     TEXT,
        diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW())""")
    op.execute("""DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sipuhh_audit_baris')
          AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_m_dokumen_iso') THEN
         CREATE TRIGGER trg_audit_m_dokumen_iso AFTER DELETE OR UPDATE ON m_dokumen_iso
           FOR EACH ROW EXECUTE FUNCTION sipuhh_audit_baris('kunci');
       END IF;
     END $$""")
    for k, lap, nama, reg, rev, terbit, revisi in BAWAAN:
        op.execute(
            "INSERT INTO m_dokumen_iso(kunci, laporan, nama_dokumen, no_register, revisi, tgl_terbit, tgl_revisi) "
            f"VALUES ({_lit(k)}, {_lit(lap)}, {_lit(nama)}, {_lit(reg)}, {_lit(rev)}, {_lit(terbit)}::date, {_lit(revisi)}::date) "
            "ON CONFLICT (kunci) DO NOTHING"
        )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_dokumen_iso")

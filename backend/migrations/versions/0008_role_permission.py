"""Tabel m_role_permission + seed lengkap

Matrix hak akses per role. Semua toggle bebas diatur superadmin (no locks).
Dibaca/diupdate via /admin/permissions.

Revision ID: 0008
Revises: 0007
Create Date: 2026-05-15
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0008"
down_revision: Union[str, None] = "0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# (key, label, group, viewer, operator, admin, superadmin)
SEED = [
    # ── Dashboard & Lihat Data ───────────────────────────────
    ("view_dashboard",          "Lihat Dashboard & KPI",          "Lihat Data", True,  True,  True,  True),
    ("view_lhc",                "Lihat Data LHC",                 "Lihat Data", True,  True,  True,  True),
    ("view_lhp",                "Lihat Data LHP",                 "Lihat Data", True,  True,  True,  True),
    ("view_bucking",            "Lihat Data Bucking",             "Lihat Data", True,  True,  True,  True),
    ("view_pengukuran",         "Lihat Pengukuran LHC→LHP",       "Lihat Data", True,  True,  True,  True),
    ("view_penjualan",          "Lihat Data Penjualan",           "Lihat Data", True,  True,  True,  True),
    ("view_stapel",             "Lihat Data Stapel Meter",        "Lihat Data", True,  True,  True,  True),
    ("view_penarikan",          "Lihat Data Penarikan Kayu",      "Lihat Data", True,  True,  True,  True),
    ("view_map_gis",            "Lihat Peta WebGIS",              "Lihat Data", True,  True,  True,  True),
    ("view_qr_scan",            "Akses Scan QR",                  "Lihat Data", True,  True,  True,  True),

    # ── Input Transaksi ──────────────────────────────────────
    ("input_lhc_manual",        "Input LHC Manual",               "Input Transaksi", False, True,  True,  True),
    ("input_lhc_upload",        "Upload LHC (CSV/Excel)",         "Input Transaksi", False, True,  True,  True),
    ("input_pengukuran",        "Input Pengukuran LHC→LHP",       "Input Transaksi", False, True,  True,  True),
    ("input_lhp",               "Input LHP (Manual + Generate)",  "Input Transaksi", False, True,  True,  True),
    ("input_bucking",           "Input Bucking (Potong Batang)",  "Input Transaksi", False, True,  True,  True),
    ("input_penjualan",         "Input Penjualan SKSHHK",         "Input Transaksi", False, True,  True,  True),
    ("input_stapel",            "Input Stapel Meter",             "Input Transaksi", False, True,  True,  True),
    ("input_penarikan",         "Input Penarikan Kayu",           "Input Transaksi", False, True,  True,  True),
    ("input_berita_acara",      "Input Berita Acara (BA)",        "Input Transaksi", False, True,  True,  True),

    # ── Edit & Hapus Data ────────────────────────────────────
    ("edit_lhc",                "Edit LHC",                       "Edit & Hapus", False, True,  False, True),
    ("delete_lhc",              "Hapus LHC",                      "Edit & Hapus", False, True,  False, True),
    ("edit_lhp",                "Edit LHP",                       "Edit & Hapus", False, True,  False, True),
    ("delete_lhp",              "Hapus LHP",                      "Edit & Hapus", False, True,  False, True),
    ("void_batang_lhp",         "Void Batang LHP",                "Edit & Hapus", False, True,  False, True),
    ("edit_bucking",            "Edit Bucking",                   "Edit & Hapus", False, True,  False, True),
    ("delete_bucking",          "Hapus Potongan Bucking",         "Edit & Hapus", False, True,  False, True),
    ("edit_penjualan",          "Edit Penjualan",                 "Edit & Hapus", False, True,  False, True),
    ("batal_penjualan",         "Batal / Void Penjualan",         "Edit & Hapus", False, True,  False, True),
    ("edit_stapel",             "Edit Stapel Meter",              "Edit & Hapus", False, True,  False, True),
    ("delete_stapel",           "Hapus Stapel Meter",             "Edit & Hapus", False, True,  False, True),
    ("edit_penarikan",          "Edit Penarikan Kayu",            "Edit & Hapus", False, True,  False, True),
    ("delete_penarikan",        "Hapus Penarikan Kayu",           "Edit & Hapus", False, True,  False, True),

    # ── Master Data ──────────────────────────────────────────
    ("master_jenis_kayu",       "Master Jenis Kayu",              "Master Data", False, False, True,  True),
    ("master_blok_rkt",         "Master Blok RKT",                "Master Data", False, False, True,  True),
    ("master_pembeli",          "Master Pembeli",                 "Master Data", False, False, True,  True),
    ("master_kontraktor",       "Master Kontraktor",              "Master Data", False, False, True,  True),
    ("master_petugas",          "Master Petugas (Ganis/Pimpinan)","Master Data", False, False, True,  True),
    ("master_tpk",              "Master TPK",                     "Master Data", False, False, True,  True),
    ("master_customer",         "Master Customer & PO",           "Master Data", False, False, True,  True),
    ("master_wa_config",        "Master WhatsApp Config",         "Master Data", False, False, True,  True),
    ("master_app_config",       "Master App Config",              "Master Data", False, False, True,  True),

    # ── Laporan & Export ─────────────────────────────────────
    ("generate_lmkb",           "Generate LMKB",                  "Laporan & Export", False, True,  True,  True),
    ("generate_bap",            "Generate Berita Acara (BAPB)",   "Laporan & Export", False, True,  True,  True),
    ("generate_sipashut",       "Generate SIPASHUT (PSDH/DR)",    "Laporan & Export", False, True,  True,  True),
    ("generate_rekap_skshhk",   "Generate Rekap SKSHHK",          "Laporan & Export", False, True,  True,  True),
    ("generate_rekap_kontraktor","Generate Rekap Kontraktor LHP", "Laporan & Export", False, True,  True,  True),
    ("generate_pemanenan",      "Generate Laporan Pemanenan",     "Laporan & Export", False, True,  True,  True),
    ("generate_trend_mingguan", "Generate Trend Penjualan Mingguan","Laporan & Export", False, True,  True,  True),
    ("download_psdh_dr",        "Download Tagihan PSDH / DR",     "Laporan & Export", False, True,  True,  True),
    ("kirim_email_laporan",     "Kirim Email Laporan ke Pembeli", "Laporan & Export", False, True,  True,  True),
    ("export_excel",            "Export ke Excel (.xlsx)",        "Laporan & Export", True,  True,  True,  True),
    ("export_docx",             "Export ke Word (.docx)",         "Laporan & Export", True,  True,  True,  True),

    # ── Template Laporan ─────────────────────────────────────
    ("view_template",           "Lihat Template Laporan",         "Template Laporan", False, False, True,  True),
    ("edit_template",           "Edit Template (WYSIWYG)",        "Template Laporan", False, False, True,  True),
    ("upload_template",         "Upload File Template",           "Template Laporan", False, False, True,  True),
    ("generate_template_default","Generate Template Default",     "Template Laporan", False, False, True,  True),
    ("download_template",       "Download Template",              "Template Laporan", False, False, True,  True),

    # ── Administrasi User ────────────────────────────────────
    ("view_user_list",          "Lihat Daftar User",              "Administrasi User", False, False, True,  True),
    ("create_user",             "Tambah User Baru",               "Administrasi User", False, False, False, True),
    ("edit_user",               "Edit User",                      "Administrasi User", False, False, False, True),
    ("reset_password",          "Reset Password User",            "Administrasi User", False, False, False, True),
    ("nonaktif_user",           "Nonaktifkan User",               "Administrasi User", False, False, False, True),
    ("ubah_role_user",          "Ubah Role User",                 "Administrasi User", False, False, False, True),
    ("manage_permissions",      "Atur Hak Akses (Matrix)",        "Administrasi User", False, False, False, True),

    # ── Audit & Log ──────────────────────────────────────────
    ("view_audit_log",          "Lihat Audit Log",                "Audit & Log", False, False, True,  True),
    ("export_audit_log",        "Export Audit Log",               "Audit & Log", False, False, True,  True),
    ("filter_audit_log",        "Filter Audit Log per User/Modul","Audit & Log", False, False, True,  True),

    # ── Sistem & Konfigurasi ─────────────────────────────────
    ("view_query_editor",       "Buka Query Editor SQL",          "Sistem & Konfigurasi", False, False, False, True),
    ("run_query_select",        "Jalankan Query SELECT",          "Sistem & Konfigurasi", False, False, False, True),
    ("run_query_write",         "Jalankan Query INSERT/UPDATE/DELETE","Sistem & Konfigurasi", False, False, False, True),
    ("view_landing_settings",   "Lihat Landing Settings",         "Sistem & Konfigurasi", False, False, True,  True),
    ("edit_landing_settings",   "Edit Landing Page (foto/audio)", "Sistem & Konfigurasi", False, False, False, True),
    ("view_app_config",         "Lihat App Config",               "Sistem & Konfigurasi", False, False, True,  True),
    ("edit_app_config",         "Edit App Config",                "Sistem & Konfigurasi", False, False, False, True),
    ("backup_database",         "Backup Database (Download ZIP)", "Sistem & Konfigurasi", False, False, True,  True),
    ("view_github_update",      "Cek Update GitHub Release",      "Sistem & Konfigurasi", False, False, True,  True),
    ("config_github_update",    "Konfigurasi GitHub Update",      "Sistem & Konfigurasi", False, False, False, True),
    ("config_fonnte_wa",        "Konfigurasi Fonnte WhatsApp",    "Sistem & Konfigurasi", False, False, True,  True),
]


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS m_role_permission (
            id              SERIAL PRIMARY KEY,
            feature_key     VARCHAR(64) UNIQUE NOT NULL,
            feature_label   VARCHAR(128) NOT NULL,
            feature_group   VARCHAR(64) NOT NULL,
            viewer          BOOLEAN NOT NULL DEFAULT FALSE,
            operator        BOOLEAN NOT NULL DEFAULT FALSE,
            admin_role      BOOLEAN NOT NULL DEFAULT FALSE,
            superadmin      BOOLEAN NOT NULL DEFAULT TRUE,
            is_locked       BOOLEAN NOT NULL DEFAULT FALSE,
            lock_note       VARCHAR(255),
            sort_order      INTEGER NOT NULL DEFAULT 0,
            updated_at      TIMESTAMP DEFAULT NOW(),
            updated_by      INTEGER
        )
    """)
    # Tambah kolom sort_order jika tabel sudah ada dari run sebelumnya
    op.execute("ALTER TABLE m_role_permission ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0")
    op.execute("CREATE INDEX IF NOT EXISTS ix_role_permission_group ON m_role_permission(feature_group, sort_order)")

    conn = op.get_bind()
    for idx, r in enumerate(SEED):
        conn.execute(sa.text("""
            INSERT INTO m_role_permission
              (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin, is_locked, lock_note, sort_order)
            VALUES (:k, :l, :g, :v, :o, :a, :s, FALSE, NULL, :so)
            ON CONFLICT (feature_key) DO UPDATE
              SET feature_label = EXCLUDED.feature_label,
                  feature_group = EXCLUDED.feature_group,
                  sort_order    = EXCLUDED.sort_order
        """), {
            "k": r[0], "l": r[1], "g": r[2],
            "v": r[3], "o": r[4], "a": r[5], "s": r[6],
            "so": idx,
        })


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS m_role_permission")

"""Indeks untuk kolom relasi yang belum terindeks

Setiap kolom penghubung antar tabel (foreign key) perlu indeksnya sendiri:
tanpa itu, menampilkan rincian sebuah dokumen atau menghapus induknya memaksa
basis data memindai seluruh tabel anak. Sekarang masih terasa cepat karena
datanya ribuan baris, tetapi melambat seiring bertambahnya tahun produksi.

Yang paling terasa: `t_ba_detail.id_ba` (dibaca tiap kali BAP dibuka) dan
`t_bucking.id_batang_induk` (dibaca tiap kali batang yang dibucking dijual).

Revision ID: 0048
Revises: 0047
Create Date: 2026-10-08
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0048"
down_revision: Union[str, None] = "0047"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# (tabel, kolom) — nama indeks dibentuk otomatis: ix_<tabel>_<kolom>
RELASI = [
    ("t_ba_detail",        "id_ba"),
    ("t_bucking",          "id_batang_induk"),
    ("t_bucking",          "created_by"),
    ("t_lhp_batang",       "created_by"),
    ("t_berita_acara",     "kode_tpk"),
    ("t_berita_acara",     "created_by"),
    ("t_qr_batch",         "created_by"),
    ("t_stapel_meter",     "created_by"),
    ("t_stapel_meter_lhp", "created_by"),
    ("t_penjualan_stapel", "created_by"),
    ("t_penjualan_olahan", "kode_pembeli"),
    ("m_customer_lokasi",  "id_customer"),
    ("m_petak",            "kode_blok"),
    ("t_scan_log",         "kode_tpk"),
    ("t_lmkb",             "kode_tpk"),
    ("t_lmkb",             "created_by"),
    ("t_lmkb_detail",      "id_lmkb"),
    ("audit_log",          "user_id"),
]


def upgrade() -> None:
    for tabel, kolom in RELASI:
        op.execute(f"""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_schema='public' AND table_name='{tabel}'
                             AND column_name='{kolom}') THEN
                    EXECUTE 'CREATE INDEX IF NOT EXISTS ix_{tabel}_{kolom} '
                            'ON {tabel}({kolom})';
                END IF;
            END $$;
        """)


def downgrade() -> None:
    for tabel, kolom in RELASI:
        op.execute(f"DROP INDEX IF EXISTS ix_{tabel}_{kolom}")

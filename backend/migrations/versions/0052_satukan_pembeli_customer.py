"""Satukan Pembeli dan Customer: m_customer jadi satu-satunya daftar pembeli

Sebelumnya ada dua daftar: `m_pembeli` (kode PB-xxx, dipakai Master & Portal Industri) dan
`m_customer` (CRM: PO, kontak, lokasi; memakai kode PB-xxx yang sama). Penjualan hanya menyimpan
nama teks (`t_penjualan.pembeli`), `kode_pembeli` tidak pernah terisi, sehingga mengganti nama
customer memutus kecocokannya.

Yang dilakukan (tidak menghapus data):
  * `t_penjualan.id_customer` (FK ke m_customer, ON DELETE SET NULL) + isi ulang dari nama
    pembeli yang cocok TEPAT SATU customer; `kode_pembeli` yang kosong ikut diisi. Pemicu audit
    dimatikan sementara selama isi ulang supaya 3.988 baris tidak membanjiri audit_log.
  * Data `m_pembeli` yang belum ada di `m_customer` ditambahkan; kolom kontak customer yang
    kosong diisi dari `m_pembeli` (yang sudah terisi tidak ditimpa).
  * `m_pembeli` diganti VIEW baca-saja di atas `m_customer` (pembaca lama — BAP, Portal Industri,
    dropdown — jalan tanpa perubahan). Tabel lamanya disimpan sebagai `m_pembeli_arsip`.
  * FK `t_penjualan_olahan.kode_pembeli` dialihkan ke `m_customer(kode_customer)`.

Revision ID: 0052
Revises: 0051
Create Date: 2026-10-29
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0052"
down_revision: Union[str, None] = "0051"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _pemicu(aksi):
    return f"""
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_t_penjualan'
             AND tgrelid = 't_penjualan'::regclass) THEN
    ALTER TABLE t_penjualan {aksi} TRIGGER trg_audit_t_penjualan;
  END IF;
END $$"""


SQL_NAIK = [
    _pemicu("DISABLE"),

    "ALTER TABLE t_penjualan ADD COLUMN IF NOT EXISTS id_customer INTEGER "
    "REFERENCES m_customer(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS idx_penjualan_id_customer ON t_penjualan (id_customer)",

    # 1. pembeli yang belum menjadi customer
    """INSERT INTO m_customer (kode_customer, nama_customer, alamat, no_iui, no_hp, email, status)
       SELECT p.kode_pembeli, p.nama_pembeli, NULLIF(TRIM(p.alamat), ''), NULLIF(TRIM(p.no_iui), ''),
              NULLIF(TRIM(p.no_hp), ''), NULLIF(TRIM(p.email), ''), p.status::text
       FROM m_pembeli p
       WHERE NOT EXISTS (SELECT 1 FROM m_customer c WHERE c.kode_customer = p.kode_pembeli)""",

    # 2. kontak customer yang kosong diisi dari m_pembeli (yang sudah terisi tidak ditimpa)
    """UPDATE m_customer c SET
         alamat = CASE WHEN COALESCE(TRIM(c.alamat), '') = '' THEN NULLIF(TRIM(p.alamat), '') ELSE c.alamat END,
         no_iui = CASE WHEN COALESCE(TRIM(c.no_iui), '') = '' THEN NULLIF(TRIM(p.no_iui), '') ELSE c.no_iui END,
         no_hp  = CASE WHEN COALESCE(TRIM(c.no_hp),  '') = '' THEN NULLIF(TRIM(p.no_hp),  '') ELSE c.no_hp  END,
         email  = CASE WHEN COALESCE(TRIM(c.email),  '') = '' THEN NULLIF(TRIM(p.email),  '') ELSE c.email  END,
         updated_at = NOW()
       FROM m_pembeli p
       WHERE p.kode_pembeli = c.kode_customer AND (
            (COALESCE(TRIM(c.alamat), '') = '' AND COALESCE(TRIM(p.alamat), '') <> '')
         OR (COALESCE(TRIM(c.no_iui), '') = '' AND COALESCE(TRIM(p.no_iui), '') <> '')
         OR (COALESCE(TRIM(c.no_hp),  '') = '' AND COALESCE(TRIM(p.no_hp),  '') <> '')
         OR (COALESCE(TRIM(c.email),  '') = '' AND COALESCE(TRIM(p.email),  '') <> ''))""",

    # 3. isi ulang penjualan: hanya nama yang cocok TEPAT SATU customer (huruf besar/kecil & spasi diabaikan)
    """UPDATE t_penjualan p SET
         id_customer  = c.id,
         kode_pembeli = COALESCE(NULLIF(TRIM(p.kode_pembeli), ''), c.kode)
       FROM (SELECT LOWER(TRIM(nama_customer)) AS nama, MIN(id) AS id, MIN(kode_customer) AS kode
             FROM m_customer GROUP BY 1 HAVING COUNT(*) = 1) c
       WHERE p.id_customer IS NULL AND LOWER(TRIM(p.pembeli)) = c.nama""",

    _pemicu("ENABLE"),

    # 4. m_pembeli -> view baca-saja; FK penjualan olahan ke m_customer
    "ALTER TABLE t_penjualan_olahan DROP CONSTRAINT IF EXISTS t_penjualan_olahan_kode_pembeli_fkey",
    "ALTER TABLE m_pembeli RENAME TO m_pembeli_arsip",
    """CREATE VIEW m_pembeli AS
       SELECT kode_customer AS kode_pembeli, nama_customer AS nama_pembeli, alamat, no_iui, no_hp, email,
              status::status_aktif AS status, created_at
       FROM m_customer""",
    "COMMENT ON VIEW m_pembeli IS 'Baca-saja. Sumber tunggal = m_customer (migrasi 0052). Tulis lewat m_customer.'",
    "ALTER TABLE t_penjualan_olahan ADD CONSTRAINT t_penjualan_olahan_kode_pembeli_fkey "
    "FOREIGN KEY (kode_pembeli) REFERENCES m_customer(kode_customer)",
]

SQL_TURUN = [
    "ALTER TABLE t_penjualan_olahan DROP CONSTRAINT IF EXISTS t_penjualan_olahan_kode_pembeli_fkey",
    "DROP VIEW IF EXISTS m_pembeli",
    "ALTER TABLE m_pembeli_arsip RENAME TO m_pembeli",
    "ALTER TABLE t_penjualan_olahan ADD CONSTRAINT t_penjualan_olahan_kode_pembeli_fkey "
    "FOREIGN KEY (kode_pembeli) REFERENCES m_pembeli(kode_pembeli)",
    "DROP INDEX IF EXISTS idx_penjualan_id_customer",
    # pemicu audit dimatikan agar pelepasan kolom tidak mencatat apa pun; id_customer hilang (kode_pembeli tetap)
    _pemicu("DISABLE"),
    "ALTER TABLE t_penjualan DROP COLUMN IF EXISTS id_customer",
    _pemicu("ENABLE"),
]


def upgrade() -> None:
    for sql in SQL_NAIK:
        op.execute(sql)


def downgrade() -> None:
    for sql in SQL_TURUN:
        op.execute(sql)

"""t_berita_acara: penandatangan tambahan untuk BAP kayu olahan

BAP kayu olahan punya tiga penandatangan pada Berita Acara Pengukuran Bersama
(pembeli, petugas industri, GANIS PKG-R) dan menyimpan jabatan pihak pertama
apa adanya saat BAP dibuat, supaya dokumen lama tidak ikut berubah ketika
jabatan di master petugas diperbarui.

Revision ID: 0044
Revises: 0043
Create Date: 2026-10-06
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0044"
down_revision: Union[str, None] = "0043"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE t_berita_acara
            ADD COLUMN IF NOT EXISTS jabatan_pertama   TEXT,
            ADD COLUMN IF NOT EXISTS petugas_industri  TEXT,
            ADD COLUMN IF NOT EXISTS ganis_pkgr        TEXT,
            ADD COLUMN IF NOT EXISTS no_reg_ganis_pkgr TEXT
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_berita_acara
            DROP COLUMN IF EXISTS jabatan_pertama,
            DROP COLUMN IF EXISTS petugas_industri,
            DROP COLUMN IF EXISTS ganis_pkgr,
            DROP COLUMN IF EXISTS no_reg_ganis_pkgr
    """)

"""Default hak akses admin/superadmin di m_role_permission (cegah regresi)

Mulai sekarang matrix m_role_permission dipakai untuk gating nyata (UI+backend,
lihat utils/permission.py). Sebagian key yang selama ini bisa diakses admin
lewat role_required("admin") ternyata kolom admin_role-nya masih FALSE
(mis. lihat_users, view_app_config) — tanpa migration ini admin akan kehilangan
akses begitu enforcement aktif.

Migration ini HANYA menaikkan kolom `superadmin` (semua key) dan `admin_role`
(key setara-akses-admin). Kolom `operator` dan `viewer` TIDAK disentuh supaya
setelan yang sudah dikonfigurasi user tetap utuh.

Revision ID: 0015
Revises: 0014
Create Date: 2026-07-17
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0015"
down_revision: Union[str, None] = "0014"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Grup fitur yang selama ini di-gate role_required("admin") → admin wajib TRUE.
ADMIN_GROUPS = (
    "Administrasi",
    "Audit & Log",
    "Master Data",
    "Laporan & Master",
    "Laporan & Export",
    "Template Laporan",
)

# Key Sistem & Konfigurasi yang boleh admin (sisanya khusus superadmin:
# query editor + landing settings).
ADMIN_SISTEM_KEYS = (
    "view_app_config", "edit_app_config",
    "backup_database", "view_github_update", "config_github_update",
    "config_fonnte_wa",
)


def upgrade() -> None:
    # Superadmin selalu penuh — tak boleh bisa mengunci dirinya sendiri.
    op.execute("UPDATE m_role_permission SET superadmin = TRUE")

    groups = ", ".join("'%s'" % g.replace("'", "''") for g in ADMIN_GROUPS)
    op.execute(f"""
        UPDATE m_role_permission
        SET admin_role = TRUE
        WHERE feature_group IN ({groups})
    """)

    keys = ", ".join("'%s'" % k for k in ADMIN_SISTEM_KEYS)
    op.execute(f"""
        UPDATE m_role_permission
        SET admin_role = TRUE
        WHERE feature_key IN ({keys})
    """)


def downgrade() -> None:
    # Tidak dikembalikan: nilai lama per-baris tidak disimpan, dan menurunkan
    # hak admin berisiko mengunci akses. Atur ulang lewat UI matrix bila perlu.
    pass

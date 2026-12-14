"""Izin `sipashut_massal`: ubah & hapus massal SIPASHUT (pelaporan per batang, realisasi luas petak).

Bawaan hanya superadmin; role lain dicentang di Hak Akses. Rust juga memasangnya saat mulai
(skema_tambahan.rs, DO NOTHING).
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0072"
down_revision: Union[str, None] = "0071"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        INSERT INTO m_role_permission
          (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin,
           is_locked, lock_note, sort_order)
        VALUES ('sipashut_massal', 'Ubah & Hapus Massal SIPASHUT', 'Laporan & Export',
                FALSE, FALSE, FALSE, TRUE, FALSE, NULL, 80)
        ON CONFLICT (feature_key) DO NOTHING
    """)


def downgrade() -> None:
    op.execute("DELETE FROM m_role_permission WHERE feature_key = 'sipashut_massal'")

"""Izin `portal_industri` di matriks Hak Akses.

Portal Industri kini tampil di menu untuk semua pengguna, tetapi hanya yang diberi akses
yang bisa masuk: akun role `industri` dan superadmin selalu boleh, role internal lain
(admin/operator/viewer) bila superadmin mencentang fitur ini di Pengaturan > Hak Akses.
Bawaan: hanya superadmin (perilaku lama tidak berubah).

Revision ID: 0056
Revises: 0055
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0056"
down_revision: Union[str, None] = "0055"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        INSERT INTO m_role_permission
          (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin,
           is_locked, lock_note, sort_order)
        VALUES ('portal_industri', 'Buka Portal Industri', 'Portal Industri',
                FALSE, FALSE, FALSE, TRUE, FALSE, NULL, 78)
        ON CONFLICT (feature_key) DO NOTHING
    """)


def downgrade() -> None:
    op.execute("DELETE FROM m_role_permission WHERE feature_key = 'portal_industri'")

"""Hak akses Portal Industri: fitur tulis + admin boleh membuka portal.

- `portal_industri_tulis` (Input, Ubah & Hapus Portal Industri): bawaan admin & superadmin.
  Penulisan dari role lain wajib memegang izin ini (lihat persetujuan::tahan).
- `portal_industri` (Buka Portal Industri): admin ikut dicentang, supaya pengajuan admin
  bisa diputar ulang atas nama admin setelah disetujui (handler portal memakai butuh_industri).

Hanya sekali dijalankan: pilihan matriks yang diubah superadmin setelahnya tidak ditimpa.
Rust juga memasang baris `portal_industri_tulis` saat mulai (skema_tambahan.rs, DO NOTHING).

Revision ID: 0068
Revises: 0067
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0068"
down_revision: Union[str, None] = "0067"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        INSERT INTO m_role_permission
          (feature_key, feature_label, feature_group, viewer, operator, admin_role, superadmin,
           is_locked, lock_note, sort_order)
        VALUES ('portal_industri_tulis', 'Input, Ubah & Hapus Portal Industri', 'Portal Industri',
                FALSE, FALSE, TRUE, TRUE, FALSE, NULL, 79)
        ON CONFLICT (feature_key) DO NOTHING
    """)
    op.execute("UPDATE m_role_permission SET admin_role = TRUE WHERE feature_key = 'portal_industri'")


def downgrade() -> None:
    op.execute("DELETE FROM m_role_permission WHERE feature_key = 'portal_industri_tulis'")
    op.execute("UPDATE m_role_permission SET admin_role = FALSE WHERE feature_key = 'portal_industri'")

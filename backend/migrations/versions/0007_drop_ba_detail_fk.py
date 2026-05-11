"""Drop FK t_ba_detail.id_kayu → t_lhp_batang

id_kayu di t_ba_detail bisa berisi id_lhp_batang ATAU id_potongan (hasil bucking).
FK menyebabkan insert gagal untuk batang hasil bucking.
Pattern sama dengan t_penjualan.id_kayu (tidak punya FK).

Revision ID: 0007
Revises: 0006
Create Date: 2026-05-12
"""
from typing import Sequence, Union
from alembic import op

revision: str = "0007"
down_revision: Union[str, None] = "0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE t_ba_detail DROP CONSTRAINT IF EXISTS t_ba_detail_id_kayu_fkey")


def downgrade() -> None:
    op.execute("""
        ALTER TABLE t_ba_detail
        ADD CONSTRAINT t_ba_detail_id_kayu_fkey
        FOREIGN KEY (id_kayu) REFERENCES t_lhp_batang(id_kayu) NOT VALID
    """)

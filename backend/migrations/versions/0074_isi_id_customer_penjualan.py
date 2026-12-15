"""Isi `t_penjualan.id_customer` (+ `kode_pembeli` bila kosong) pada penjualan lama.

Hanya bila nama pembeli cocok TEPAT SATU `m_customer` (tanpa peduli huruf besar/spasi tepi), aturan yang
sama dengan `penjualan::resolve_customer`. Tanpa id, terjual per PO hilang begitu nama customer diganti.
Rust juga menjalankannya saat mulai (`skema_tambahan::SQL`, idempoten).
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0074"
down_revision: Union[str, None] = "0073"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        UPDATE t_penjualan p
           SET id_customer = c.id, kode_pembeli = COALESCE(NULLIF(TRIM(p.kode_pembeli), ''), c.kode_customer)
          FROM (SELECT LOWER(TRIM(nama_customer)) AS n, MIN(id) AS id, MIN(kode_customer) AS kode_customer
                  FROM m_customer GROUP BY 1 HAVING COUNT(*) = 1) c
         WHERE p.id_customer IS NULL AND LOWER(TRIM(p.pembeli)) = c.n
    """)


def downgrade() -> None:
    # tidak dibalik: baris mana yang dulu kosong tidak tercatat, dan id yang terisi benar
    pass

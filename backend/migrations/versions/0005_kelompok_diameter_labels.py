"""0005 — Ubah kelompok_diameter ke label rentang eksplisit (10-19 cm, dst)

Perubahan:
  - t_lhp_batang.kelompok_diameter: rekonstruksi GENERATED kolom
    dari 3 nilai (KBK/KBS/KBB) ke 6 nilai rentang eksplisit
  - t_lhc_pengukuran.kelompok_diameter: UPDATE data yang tersimpan
"""
from alembic import op

revision      = '0005'
down_revision = '0004'
branch_labels = None
depends_on    = None

_NEW_EXPR = """
    CASE
        WHEN diameter_rata_cm < 20 THEN '10-19 cm'
        WHEN diameter_rata_cm < 30 THEN '20-29 cm'
        WHEN diameter_rata_cm < 40 THEN '30-39 cm'
        WHEN diameter_rata_cm < 50 THEN '40-49 cm'
        WHEN diameter_rata_cm < 60 THEN '50-59 cm'
        ELSE '60 cm Up'
    END
"""

_OLD_EXPR = """
    CASE
        WHEN diameter_rata_cm < 20 THEN 'KBK'
        WHEN diameter_rata_cm < 30 THEN 'KBS'
        ELSE 'KBB'
    END
"""


def upgrade() -> None:
    # 1. Rekonstruksi GENERATED kolom di t_lhp_batang
    op.execute("ALTER TABLE t_lhp_batang DROP COLUMN kelompok_diameter")
    op.execute(f"""
        ALTER TABLE t_lhp_batang
        ADD COLUMN kelompok_diameter VARCHAR(15)
            GENERATED ALWAYS AS ({_NEW_EXPR}) STORED
    """)

    # 2. Update data tersimpan di t_lhc_pengukuran
    op.execute(f"""
        UPDATE t_lhc_pengukuran
        SET kelompok_diameter = CASE
            WHEN diameter_rata_cm < 20 THEN '10-19 cm'
            WHEN diameter_rata_cm < 30 THEN '20-29 cm'
            WHEN diameter_rata_cm < 40 THEN '30-39 cm'
            WHEN diameter_rata_cm < 50 THEN '40-49 cm'
            WHEN diameter_rata_cm < 60 THEN '50-59 cm'
            ELSE '60 cm Up'
        END
        WHERE diameter_rata_cm IS NOT NULL
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE t_lhp_batang DROP COLUMN kelompok_diameter")
    op.execute(f"""
        ALTER TABLE t_lhp_batang
        ADD COLUMN kelompok_diameter VARCHAR(10)
            GENERATED ALWAYS AS ({_OLD_EXPR}) STORED
    """)
    op.execute("""
        UPDATE t_lhc_pengukuran
        SET kelompok_diameter = CASE
            WHEN diameter_rata_cm < 20 THEN 'KBK'
            WHEN diameter_rata_cm < 30 THEN 'KBS'
            WHEN diameter_rata_cm < 40 THEN 'KB (30-39)'
            WHEN diameter_rata_cm < 50 THEN 'KB (40-49)'
            WHEN diameter_rata_cm < 60 THEN 'KB (50-59)'
            ELSE 'KB (60 Up)'
        END
        WHERE diameter_rata_cm IS NOT NULL
    """)

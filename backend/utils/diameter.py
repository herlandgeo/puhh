"""
utils/diameter.py
Single source of truth: kelas diameter & sortimen derive from diameter_rata_cm.

Mapping kelas (cm rata-rata):
  ≤19   → '10-19 cm'  → KBK
  20-29 → '20-29 cm'  → KBS
  30-39 → '30-39 cm'  → KB
  40-49 → '40-49 cm'  → KB
  50-59 → '50-59 cm'  → KB
  ≥60   → '60 cm Up'  → KB

Pakai helper ini di semua jalur export agar konsisten dengan diameter aktual,
bukan nilai tersimpan di kolom `kelompok_diameter`/`sortimen` (yang bisa stale).
"""

KELAS_ORDER = ['10-19 cm', '20-29 cm', '30-39 cm', '40-49 cm', '50-59 cm', '60 cm Up']


def kelas_from_diameter(d) -> str:
    try:
        x = float(d)
    except (TypeError, ValueError):
        return ''
    if x <= 19: return '10-19 cm'
    if x <= 29: return '20-29 cm'
    if x <= 39: return '30-39 cm'
    if x <= 49: return '40-49 cm'
    if x <= 59: return '50-59 cm'
    return '60 cm Up'


def sortimen_from_kelas(k: str) -> str:
    if k == '10-19 cm': return 'KBK'
    if k == '20-29 cm': return 'KBS'
    if k in ('30-39 cm', '40-49 cm', '50-59 cm', '60 cm Up'): return 'KB'
    return ''


def sortimen_from_diameter(d) -> str:
    return sortimen_from_kelas(kelas_from_diameter(d))


def sql_kelas_expr(col: str) -> str:
    """SQL CASE expression — kelas diameter dari kolom numeric."""
    return f"""CASE
        WHEN {col} IS NULL THEN ''
        WHEN {col} <= 19 THEN '10-19 cm'
        WHEN {col} <= 29 THEN '20-29 cm'
        WHEN {col} <= 39 THEN '30-39 cm'
        WHEN {col} <= 49 THEN '40-49 cm'
        WHEN {col} <= 59 THEN '50-59 cm'
        ELSE '60 cm Up'
    END"""


def sql_sortimen_expr(col: str) -> str:
    """SQL CASE expression — sortimen (KBK/KBS/KB) dari kolom numeric diameter."""
    return f"""CASE
        WHEN {col} IS NULL THEN ''
        WHEN {col} <= 19 THEN 'KBK'
        WHEN {col} <= 29 THEN 'KBS'
        ELSE 'KB'
    END"""


def enrich_row(row: dict, diam_key: str = 'diameter_rata_cm',
               kelas_key: str = 'kelompok_diameter',
               sortimen_key: str = 'sortimen') -> dict:
    """Overwrite kelas + sortimen pada dict row in-place; return row."""
    if row is None:
        return row
    d = row.get(diam_key)
    k = kelas_from_diameter(d)
    row[kelas_key] = k
    row[sortimen_key] = sortimen_from_kelas(k)
    return row

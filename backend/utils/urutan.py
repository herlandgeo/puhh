"""Urutan tampil yang baku: blok RKT (terbaru dulu) dan nomor LHP per sortimen (KB, KBS, KBK).

Satu sumber untuk ORDER BY SQL supaya layar, filter, dan laporan konsisten.
"""

# Nomor LHP memuat sortimen: '06/ITCIKU/LHP-KB/...', '...LHP-KBS/...', '...LHP-KBK/...'.
# KBK/KBS dicek lebih dulu karena 'LHP-KB' adalah awalan keduanya.
_RANK_SORTIMEN = (
    "CASE WHEN {c} ~* 'LHP-KB/' THEN 1 WHEN {c} ~* 'LHP-KBS' THEN 2 "
    "WHEN {c} ~* 'LHP-KBK' THEN 3 WHEN {c} ~* 'LHP-KB' THEN 1 ELSE 4 END"
)


def sql_urut_sortimen_lhp(col_no_lhp):
    """Ekspresi ORDER BY: KB (1) → KBS (2) → KBK (3) → lainnya (4), dari teks nomor LHP."""
    return _RANK_SORTIMEN.format(c=f"COALESCE({col_no_lhp}, '')")


def sql_urut_blok(col_kode, col_tahun=None):
    """Klausa ORDER BY (tanpa kata 'ORDER BY') untuk daftar blok RKT.

    Terbaru dulu menurut tahun RKT; sama tahun: jenis hutan (THPB, TPTJ, …), blok biasa
    sebelum CO (carry over), lalu kode. Tahun RKT diambil dari `col_tahun` bila ada;
    bila tidak, dari 4 digit terakhir kode (+1 untuk blok CO, dikerjakan tahun berikutnya).
    """
    co = f"upper({col_kode}) ~ '(^|[-[:space:]])CO([-[:space:]]|$)'"
    dari_kode = (f"COALESCE(substring({col_kode} from '([0-9]{{4}})[^0-9]*$')::int, 0) "
                 f"+ CASE WHEN {co} THEN 1 ELSE 0 END")
    if col_tahun:
        tahun = (f"COALESCE(NULLIF(regexp_replace({col_tahun}::text, '[^0-9]', '', 'g'), '')::int, "
                 f"{dari_kode})")
    else:
        tahun = dari_kode
    return (f"{tahun} DESC, substring({col_kode} from '^[A-Za-z]+') ASC NULLS LAST, "
            f"CASE WHEN {co} THEN 1 ELSE 0 END, {col_kode} COLLATE \"C\"")

"""
utils/industri.py — Identifikasi pembeli "Industri" (IUI PT. ITCI Kartika Utama).

Single source of truth keyword industri. Dipakai rekap_bulanan_service (kolom
Industri) dan routes/industri.py (scope data Portal Industri). Saat ini hanya
satu industri (IUI ITCI) — scope via keyword nama pembeli.
"""

INDUSTRI_KEYWORDS = ("itci kartika", "iui pt. itci", "iui itci")
INDUSTRI_NAMA = "IUI PT. ITCI Kartika Utama"


def is_industri(pembeli) -> bool:
    p = (pembeli or "").strip().lower()
    return any(kw in p for kw in INDUSTRI_KEYWORDS)


def industri_where(col: str = "pembeli"):
    """
    Bangun klausa WHERE terparameterisasi untuk membatasi baris ke pembeli industri.
    Return (sql_clause, params). Pakai %s (psycopg2) — aman dari injection & escape %.

        clause, params = industri_where("p.pembeli")
        query(f"... WHERE {clause}", params)
    """
    clause = "(" + " OR ".join(f"lower({col}) LIKE %s" for _ in INDUSTRI_KEYWORDS) + ")"
    params = [f"%{kw}%" for kw in INDUSTRI_KEYWORDS]
    return clause, params

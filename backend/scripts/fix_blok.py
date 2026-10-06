# -*- coding: utf-8 -*-
"""Normalisasi kode_blok t_lhc ke penamaan master m_blok_rkt."""
from database import query, execute, transaction

PETA = {
    "THPB RKT 2026":        "THPB-KUKAR-RKT 2026",
    "THPB-KUKAR-RKT-2024":  "THPB-KUKAR-RKT 2024",
    "THPB-KUKAR-RKT-2025":  "THPB-KUKAR-RKT 2025",
    "TPTJ-KUKAR-RKT-2024":  "TPTJ-KUKAR-RKT 2024",
}
master = {r["kode_blok"] for r in query("SELECT kode_blok FROM m_blok_rkt")}
for v in PETA.values():
    assert v in master, f"target {v} tidak ada di master"

with transaction() as conn:
    cur = conn.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS t_lhc_blok_cadangan_20260930 AS
                   SELECT id, kode_blok FROM t_lhc""")
    cur.execute("SELECT COUNT(*) FROM t_lhc_blok_cadangan_20260930")
    print("cadangan baris:", cur.fetchone()[0])
    for lama, baru in PETA.items():
        cur.execute("UPDATE t_lhc SET kode_blok=%s WHERE kode_blok=%s", (baru, lama))
        print(f"  {lama!r} -> {baru!r}: {cur.rowcount} baris")

print("=== sesudah ===")
for r in query("SELECT kode_blok AS k, COUNT(*)::int n FROM t_lhc GROUP BY 1 ORDER BY 1"):
    tanda = "OK" if r["k"] in master else "TIDAK DI MASTER"
    print(f"  [{r['k']}] {r['n']} {tanda}")

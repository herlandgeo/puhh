# -*- coding: utf-8 -*-
"""Samakan tujuan_skshhk dengan tujuan pada draft BAP (UD. Berkat Bersama)."""
from database import query, transaction

BARU = "UD. Berkat Bersama (Mojokerto)"

sks = [r["no_skshhk"] for r in query("""
    SELECT DISTINCT p.no_skshhk
    FROM t_berita_acara b
    JOIN t_ba_detail d ON d.id_ba = b.id
    JOIN t_penjualan p ON p.id_kayu = d.id_kayu
    WHERE b.tujuan_pembeli ILIKE '%%berkat%%' OR b.lokasi_bongkar ILIKE '%%berkat%%'
       OR b.alamat_pembeli ILIKE '%%berkat%%'
    ORDER BY 1""")]
print("SKSHHK terkait:", len(sks), sks)

baris = query("""SELECT no_skshhk, tujuan_skshhk, COUNT(*)::int n
                 FROM t_penjualan WHERE no_skshhk = ANY(%s)
                 GROUP BY 1,2 ORDER BY 1""", (sks,))
print("sebelum:")
for b in baris:
    print(f"   {b['no_skshhk']:16} {b['tujuan_skshhk']!r:36} {b['n']} baris")

with transaction() as conn:
    cur = conn.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS t_penjualan_tujuan_cadangan_20261001 AS
                   SELECT id, no_skshhk, tujuan_skshhk, NOW() AS dicadangkan
                   FROM t_penjualan WHERE false""")
    cur.execute("""INSERT INTO t_penjualan_tujuan_cadangan_20261001 (id, no_skshhk, tujuan_skshhk, dicadangkan)
                   SELECT id, no_skshhk, tujuan_skshhk, NOW() FROM t_penjualan
                   WHERE no_skshhk = ANY(%s)""", (sks,))
    print("dicadangkan:", cur.rowcount, "baris")
    cur.execute("UPDATE t_penjualan SET tujuan_skshhk=%s WHERE no_skshhk = ANY(%s)", (BARU, sks))
    print("diubah    :", cur.rowcount, "baris")

print("sesudah:")
for b in query("""SELECT no_skshhk, tujuan_skshhk, COUNT(*)::int n FROM t_penjualan
                  WHERE no_skshhk = ANY(%s) GROUP BY 1,2 ORDER BY 1""", (sks,)):
    print(f"   {b['no_skshhk']:16} {b['tujuan_skshhk']!r:34} {b['n']} baris")

# Uji jalur POST /api/penjualan {batang:[...]} di DB UJI lokal, lalu pulihkan keadaan.
import json, os, sys, uuid
import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _uji import sambung, header

root, BASE = sys.argv[1], sys.argv[2]
db, c = sambung(root)
H = header(root, c)

c.execute("""SELECT id_kayu FROM t_lhp_batang l WHERE status_baris='AKTIF'
             AND NOT EXISTS(SELECT 1 FROM t_penjualan p WHERE p.id_kayu=l.id_kayu) LIMIT 3""")
batang = [r[0] for r in c.fetchall()]
c.execute("""SELECT id_potongan FROM t_bucking b WHERE status='AKTIF'
             AND NOT EXISTS(SELECT 1 FROM t_penjualan p WHERE p.id_kayu=b.id_potongan) LIMIT 1""")
pot = [r[0] for r in c.fetchall()]
semua = batang + pot
print("dipakai:", semua)
NO = "UJI-BANYAK-" + uuid.uuid4().hex[:6]


def pulihkan():
    c.execute("DELETE FROM t_penjualan WHERE no_skshhk LIKE 'UJI-BANYAK-%'")
    c.execute("UPDATE t_lhp_batang SET status_baris='AKTIF' WHERE id_kayu = ANY(%s)", (batang,))
    c.execute("UPDATE t_bucking SET status='AKTIF' WHERE id_potongan = ANY(%s)", (pot,))


try:
    # 1) jalur cepat: semua sah + satu ID tak ada
    isi = [{"id_kayu": i} for i in semua[:2]] + [{"id_kayu": "TIDAK-ADA-XYZ"}] + [{"id_kayu": i} for i in semua[2:]]
    r = requests.post(f"{BASE}/api/penjualan", headers=H, timeout=120,
                      json={"no_skshhk": NO, "pembeli": "UJI", "tanggal_skshhk": "2026-11-23", "batang": isi})
    j = r.json(); print("1)", r.status_code, json.dumps(j)[:400])
    assert r.status_code == 201 and j["inserted"] == len(semua) and j["errors"] == 1
    assert j["error_detail"][0]["index"] == 2
    c.execute("SELECT COUNT(*) FROM t_penjualan WHERE no_skshhk=%s", (NO,)); assert c.fetchone()[0] == len(semua)
    c.execute("SELECT COUNT(*) FROM t_lhp_batang WHERE id_kayu=ANY(%s) AND status_baris='TERJUAL'", (batang,)); assert c.fetchone()[0] == len(batang)
    if pot:
        c.execute("SELECT status FROM t_bucking WHERE id_potongan=%s", (pot[0],)); assert c.fetchone()[0] == "TERJUAL"
    # 2) dijual ulang = semua ditolak "Sudah terjual"
    r = requests.post(f"{BASE}/api/penjualan", headers=H, timeout=120,
                      json={"no_skshhk": NO + "B", "pembeli": "UJI", "tanggal_skshhk": "2026-11-23", "batang": isi})
    j = r.json(); print("2)", r.status_code, json.dumps(j)[:300])
    assert r.status_code == 400 and j["inserted"] == 0
    pulihkan()
    # 3) ID kembar di satu kiriman → jalur cadangan per batang: satu masuk, satu bentrok
    r = requests.post(f"{BASE}/api/penjualan", headers=H, timeout=120,
                      json={"no_skshhk": NO + "C", "pembeli": "UJI", "tanggal_skshhk": "2026-11-23",
                            "batang": [{"id_kayu": batang[0]}, {"id_kayu": batang[0]}]})
    j = r.json(); print("3)", r.status_code, json.dumps(j)[:300])
    assert j["inserted"] == 1 and j["errors"] == 1 and j["error_detail"][0]["index"] == 1
    print("LULUS")
finally:
    pulihkan()

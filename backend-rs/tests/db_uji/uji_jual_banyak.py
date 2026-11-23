# Uji jalur POST /api/penjualan {batang:[...]} di DB UJI lokal, lalu pulihkan keadaan.
import json, os, re, sys, time, uuid
import jwt, psycopg2, requests

ROOT = sys.argv[1]
BASE = sys.argv[2]  # mis. http://127.0.0.1:5011


def env(f, k):
    m = re.search(rf"^{k}=(.+)$", open(os.path.join(ROOT, f), encoding="utf-8").read(), re.M)
    return m.group(1).strip().strip('"')


url = env("backend/.env.uji", "TEST_DATABASE_URL")
assert "127.0.0.1:5433/sipuhh_uji" in url, "bukan DB uji"
db = psycopg2.connect(url)
db.autocommit = True
c = db.cursor()
c.execute("SELECT id FROM m_user WHERE role='superadmin' AND status='Aktif' LIMIT 1")
uid = c.fetchone()[0]
now = int(time.time()) - 300
tok = jwt.encode({"fresh": False, "iat": now, "jti": str(uuid.uuid4()), "type": "access", "sub": str(uid),
                  "nbf": now, "exp": now + 3600, "username": "uji", "nama": "uji", "role": "superadmin"},
                 env("backend/.env", "JWT_SECRET_KEY"), algorithm="HS256")
H = {"Authorization": f"Bearer {tok}"}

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
    c.execute("SELECT DISTINCT created_by FROM audit_log WHERE tabel='t_penjualan' ORDER BY 1 DESC LIMIT 1") if False else None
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

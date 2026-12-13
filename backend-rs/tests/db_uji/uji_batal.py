# Uji DELETE /api/penjualan/{id} (batal) di DB UJI lokal: batang utuh & potongan kembali AKTIF,
# alasan tercatat di audit_log, lalu bisa dijual lagi. Keadaan dipulihkan di akhir.
import os, re, sys, time, uuid
import jwt, psycopg2, requests

ROOT = sys.argv[1]
BASE = sys.argv[2]  # mis. http://127.0.0.1:5001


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
             AND NOT EXISTS(SELECT 1 FROM t_penjualan p WHERE p.id_kayu=l.id_kayu) LIMIT 1""")
batang = [r[0] for r in c.fetchall()]
c.execute("""SELECT id_potongan FROM t_bucking b WHERE status='AKTIF'
             AND NOT EXISTS(SELECT 1 FROM t_penjualan p WHERE p.id_kayu=b.id_potongan) LIMIT 1""")
pot = [r[0] for r in c.fetchall()]
assert batang and pot, "butuh satu batang & satu potongan AKTIF"
NO = "UJI-BATAL-" + uuid.uuid4().hex[:6]
ALASAN = "uji batal " + uuid.uuid4().hex[:6]


def pulihkan():
    c.execute("DELETE FROM t_penjualan WHERE no_skshhk LIKE 'UJI-BATAL-%'")
    c.execute("UPDATE t_lhp_batang SET status_baris='AKTIF' WHERE id_kayu = ANY(%s)", (batang,))
    c.execute("UPDATE t_bucking SET status='AKTIF' WHERE id_potongan = ANY(%s)", (pot,))


def jual(no):
    r = requests.post(f"{BASE}/api/penjualan", headers=H, timeout=120,
                      json={"no_skshhk": no, "pembeli": "UJI", "tanggal_skshhk": "2026-12-13",
                            "batang": [{"id_kayu": batang[0]}, {"id_kayu": pot[0]}]})
    assert r.status_code == 201 and r.json()["inserted"] == 2, r.text[:300]


try:
    jual(NO)
    c.execute("SELECT id FROM t_penjualan WHERE no_skshhk=%s ORDER BY id", (NO,))
    for (pid,) in c.fetchall():
        r = requests.delete(f"{BASE}/api/penjualan/{pid}", headers=H, json={"alasan": ALASAN}, timeout=60)
        assert r.status_code == 200, r.text[:300]
    c.execute("SELECT status_baris::text FROM t_lhp_batang WHERE id_kayu=%s", (batang[0],))
    assert c.fetchone()[0] == "AKTIF", "batang utuh tidak kembali AKTIF"
    c.execute("SELECT status::text FROM t_bucking WHERE id_potongan=%s", (pot[0],))
    assert c.fetchone()[0] == "AKTIF", "potongan tidak kembali AKTIF"
    time.sleep(1)  # audit ditulis di latar belakang
    c.execute("SELECT COUNT(*) FROM audit_log WHERE aksi='DELETE' AND data_baru->>'alasan'=%s", (ALASAN,))
    assert c.fetchone()[0] == 2, "alasan batal tidak tercatat di audit_log"
    jual(NO + "B")  # bisa dijual lagi
    print("LULUS")
finally:
    pulihkan()

# Uji race di DB UJI (server baru :5011): (1) dua DKDS serentak melebihi stok berdua, (2) bucking &
# penjualan batang yang sama serentak. Data dipulihkan di akhir.
import re, sys, time, uuid, threading
import jwt, psycopg2, requests

root, BASE = sys.argv[1], sys.argv[2]
env = lambda f, k: re.search(rf'^{k}=(.+)$', open(f'{root}/{f}', encoding='utf-8').read(), re.M).group(1).strip().strip('"')
url = env('backend/.env.uji', 'TEST_DATABASE_URL')
assert '127.0.0.1:5433/sipuhh_uji' in url
db = psycopg2.connect(url)
db.autocommit = True
c = db.cursor()
c.execute("SELECT id, username FROM m_user WHERE role='superadmin' AND status='Aktif' LIMIT 1")
uid, un = c.fetchone()
t = int(time.time()) - 300
tok = jwt.encode({'fresh': False, 'iat': t, 'jti': str(uuid.uuid4()), 'type': 'access', 'sub': str(uid), 'nbf': t,
                  'exp': t + 3600, 'username': un, 'nama': un, 'role': 'superadmin'},
                 env('backend/.env', 'JWT_SECRET_KEY'), algorithm='HS256')
H = {'Authorization': f'Bearer {tok}'}


def serentak(*fungsi):
    hasil = [None] * len(fungsi)
    mulai = threading.Barrier(len(fungsi))

    def jalan(i, f):
        mulai.wait()
        hasil[i] = f()
    th = [threading.Thread(target=jalan, args=(i, f)) for i, f in enumerate(fungsi)]
    [x.start() for x in th]
    [x.join() for x in th]
    return hasil


# ── (1) DKDS ganda ────────────────────────────────────────────────
r = requests.get(f'{BASE}/api/industri/dkds/stok', headers=H, timeout=60).json()
jenis, isi = max(r.items(), key=lambda kv: kv[1]['total'])
stok = isi['total']
print(f'(1) stok {jenis} = {stok} m³')
dibuat = []
try:
    if stok <= 0.02:
        print('    LEWAT: tidak ada stok olahan di DB uji')
    else:
        vol = round(stok * 0.6, 4)  # dua kali 60% > stok, satu saja ≤ stok

        def dkds(n):
            return lambda: requests.post(f'{BASE}/api/industri/dkds', headers=H, timeout=120, json={
                'no_dkds': f'UJI-RACE-{n}-{uuid.uuid4().hex[:5]}', 'tanggal': '2026-11-24',
                'items': [{'jenis_produksi': jenis, 'volume_m3': vol}]})
        a, b = serentak(dkds(1), dkds(2))
        for x in (a, b):
            if x.status_code == 201:
                dibuat.append(x.json()['id'])
        print(f'    status: {a.status_code}, {b.status_code} → tersimpan {len(dibuat)} (harus 1)')
        assert len(dibuat) == 1, [a.text[:150], b.text[:150]]
finally:
    for i in dibuat:
        requests.delete(f'{BASE}/api/industri/dkds/{i}', headers=H, timeout=60)

# ── (2) bucking vs penjualan batang yang sama ─────────────────────
c.execute("""SELECT id_kayu, volume_m3 FROM t_lhp_batang l WHERE status_baris='AKTIF'
             AND NOT EXISTS (SELECT 1 FROM t_penjualan p WHERE p.id_kayu=l.id_kayu)
             AND NOT EXISTS (SELECT 1 FROM t_bucking b WHERE b.id_batang_induk=l.id_kayu) LIMIT 1""")
id_kayu, vol = c.fetchone()
print(f'(2) batang {id_kayu}')
try:
    jual = lambda: requests.post(f'{BASE}/api/penjualan', headers=H, timeout=120, json={
        'id_kayu': id_kayu, 'no_skshhk': 'UJI-RACE-JUAL', 'pembeli': 'UJI', 'tanggal_skshhk': '2026-11-24'})
    potong = lambda: requests.post(f'{BASE}/api/bucking', headers=H, timeout=120, json={
        'id_batang_induk': id_kayu, 'potongan': [{'panjang_m': 2, 'diameter_pangkal_cm': 40, 'diameter_ujung_cm': 38}]})
    a, b = serentak(jual, potong)
    c.execute("SELECT status_baris FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,))
    st = c.fetchone()[0]
    c.execute("SELECT COUNT(*) FROM t_penjualan WHERE id_kayu=%s", (id_kayu,))
    n_jual = c.fetchone()[0]
    c.execute("SELECT COUNT(*) FROM t_bucking WHERE id_batang_induk=%s AND status='AKTIF'", (id_kayu,))
    n_pot = c.fetchone()[0]
    print(f'    jual {a.status_code} {a.text[:110]}')
    print(f'    bucking {b.status_code} {b.text[:110]}')
    print(f'    akhir: status={st}, penjualan={n_jual}, potongan aktif={n_pot} (tidak boleh terjual DAN berpotongan)')
    assert not (n_jual and n_pot), 'GANDA'
    assert (st == 'TERJUAL') == bool(n_jual) and (st == 'DIBUCKING') == bool(n_pot)
    print('LULUS')
finally:
    c.execute("DELETE FROM t_penjualan WHERE no_skshhk='UJI-RACE-JUAL'")
    c.execute("DELETE FROM t_bucking WHERE id_batang_induk=%s", (id_kayu,))
    c.execute("UPDATE t_lhp_batang SET status_baris='AKTIF' WHERE id_kayu=%s", (id_kayu,))

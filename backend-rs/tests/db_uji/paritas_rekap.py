# Paritas JSON rekap LHC/Pengukuran/LHP: server lama (5001, try_join) vs baru (5011, db::banyak).
import json, re, sys, time, uuid
import jwt, psycopg2, requests

root = sys.argv[1]
env = lambda f, k: re.search(rf'^{k}=(.+)$', open(f'{root}/{f}', encoding='utf-8').read(), re.M).group(1).strip().strip('"')
url = env('backend/.env.uji', 'TEST_DATABASE_URL')
assert '127.0.0.1:5433/sipuhh_uji' in url
c = psycopg2.connect(url).cursor()
c.execute("SELECT id, username FROM m_user WHERE role='superadmin' AND status='Aktif' LIMIT 1")
uid, un = c.fetchone()
t = int(time.time()) - 300
tok = jwt.encode({'fresh': False, 'iat': t, 'jti': str(uuid.uuid4()), 'type': 'access', 'sub': str(uid), 'nbf': t,
                  'exp': t + 3600, 'username': un, 'nama': un, 'role': 'superadmin'},
                 env('backend/.env', 'JWT_SECRET_KEY'), algorithm='HS256')
H = {'Authorization': f'Bearer {tok}'}
c.execute("SELECT kode_blok FROM t_lhp_batang GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")
blok = c.fetchone()[0]

KASUS = [
    ('/api/lhc/rekap', {}), ('/api/lhc/rekap', {'blok': blok, 'kelompok': 'Meranti'}),
    ('/api/pengukuran/rekap', {}), ('/api/pengukuran/rekap', {'blok': blok, 'tgl_dari': '2025-01-01', 'tgl_sampai': '2025-12-31'}),
    ('/api/lhp/rekap', {}), ('/api/lhp/rekap', {'blok': blok, 'status': 'semua'}),
    ('/api/lhp/stats', {}), ('/api/lhp/stok', {}), ('/api/lhp/stok', {'blok': blok}),
    # masukan jahat & aneh: harus jadi literal biasa (0 baris), bukan galat SQL / injeksi
    ('/api/lhc/rekap', {'blok': "x' OR '1'='1"}), ('/api/pengukuran/rekap', {'blok': "a$v$; SELECT 1; --$v"}),
    ('/api/lhp/rekap', {'blok': 'Ünïcode — ü'}),
]
gagal = 0
for jalur, prm in KASUS:
    a = requests.get(f'http://127.0.0.1:5001{jalur}', params=prm, headers=H, timeout=120)
    b = requests.get(f'http://127.0.0.1:5011{jalur}', params=prm, headers=H, timeout=120)
    sama = a.status_code == b.status_code and a.json() == b.json()
    gagal += not sama
    print('SAMA ' if sama else 'BEDA ', a.status_code, b.status_code, jalur, prm)
    if not sama:
        ja, jb = a.json(), b.json()
        for k in sorted(set(ja) | set(jb)) if isinstance(ja, dict) and isinstance(jb, dict) else []:
            if ja.get(k) != jb.get(k):
                print('   kunci beda:', k, json.dumps(ja.get(k))[:200], '|', json.dumps(jb.get(k))[:200])
print('GAGAL', gagal)

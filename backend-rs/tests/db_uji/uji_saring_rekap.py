# Penyaring panel kiri: total daftar = total rekap = total ringkasan di setiap modul (baca saja).
# Pemakaian: python backend-rs/tests/db_uji/uji_saring_rekap.py . http://127.0.0.1:5011
import re, sys, time, uuid
import jwt, psycopg2, requests

root, base = sys.argv[1], sys.argv[2].rstrip('/')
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
c.execute("SELECT kode_blok FROM t_lhc GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")
blok_lhc = c.fetchone()[0]
c.execute("SELECT pembeli FROM t_penjualan GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")
pembeli = c.fetchone()[0]


def g(jalur, q):
    r = requests.get(f'{base}/api/{jalur}', params=q, headers=H, timeout=180)
    r.raise_for_status()
    return r.json()


gagal = 0


def cek(nama, q, *angka):
    global gagal
    ok = len({int(x or 0) for x in angka}) == 1
    gagal += not ok
    print('OK  ' if ok else 'BEDA', nama, q, angka)


for q in [{}, {'q': 'meranti'}, {'sortimen': 'KB'}, {'blok': blok_lhc, 'kelompok': 'RC'}, {'kel_diam': '30-39 cm', 'tahun': '2025'}]:
    cek('LHC', q, g('lhc', {**q, 'per_page': 10})['total'], g('lhc/rekap', q)['summary']['total_pohon'])
for q in [{}, {'belum_lhp': '1'}, {'belum_buku_ukur': '1'}, {'sortimen': 'KBS', 'tgl_dari': '2025-01-01'}]:
    cek('Pengukuran', q, g('pengukuran', {**q, 'per_page': 10})['total'], g('pengukuran/rekap', q)['summary']['total_batang'])
for q in [{'status': 'AKTIF'}, {'status': 'semua'}, {'status': 'VOID'}, {'status': 'TERJUAL', 'kelompok': 'Meranti'},
          {'status': 'AKTIF', 'kelompok_diameter': '40-49 cm', 'tgl_dari': '2025-01-01', 'tgl_sampai': '2025-12-31'}]:
    cek('LHP', q, g('lhp', {**q, 'per_page': 10})['pagination']['total'], g('lhp/rekap', q)['summary']['total_batang'])
for q in [{}, {'status': 'AKTIF'}, {'q': 'A1'}, {'tgl_dari': '2025-06-01', 'tgl_sampai': '2025-12-31'}]:
    cek('Bucking', q, g('bucking', {**q, 'per_page': 10})['pagination']['total'],
        g('bucking/rekap', q)['summary']['total_potongan'], g('bucking/stats', q)['total_potongan'])
for q in [{}, {'pembeli': pembeli}, {'tgl_dari': '2025-01-01', 'tgl_ke': '2025-06-30'}, {'tujuan': 'TPK'}]:
    cek('Penjualan', q, g('penjualan', {**q, 'per_page': 10})['pagination']['total'],
        g('penjualan/rekap', q)['summary']['total_transaksi'], g('penjualan/stats', q)['summary']['total_transaksi'])
for q in [{}, {'aksi': 'UPDATE'}, {'tabel': 't_penjualan', 'tgl_dari': '2026-01-01'}]:
    cek('Audit', q, g('audit', q)['total'], g('audit/stats', q)['total'])
d = g('penarikan', {'per_page': 1})
c.execute("SELECT COALESCE(SUM(jumlah_pohon),0) FROM t_penarikan_kayu")
cek('Penarikan total pohon', {}, d['total_pohon'], c.fetchone()[0])
print('GAGAL', gagal)
sys.exit(1 if gagal else 0)

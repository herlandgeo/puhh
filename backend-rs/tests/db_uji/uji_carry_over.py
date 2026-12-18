# Uji Carry Over petak & hapus blok (DB UJI, server :5011): petak ber-Buku Ukur/LHP ditolak, petak bersih
# pindah ke blok CO lalu kembali, blok berdata tak bisa dihapus, blok CO kosong bisa. Data kembali seperti semula.
# Pakai: python uji_carry_over.py <folder repo> http://127.0.0.1:5011
import re, sys, time, uuid
from urllib.parse import quote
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
ASAL, CO = 'THPB-KUKAR-RKT 2026', 'THPB-KUKAR-RKT-CO 2026'
co_url = lambda b: f'{BASE}/api/master/blok/{quote(b)}/carry-over'

def hitung_ukur():
    c.execute("SELECT kode_blok, COUNT(*) FROM t_lhc_pengukuran WHERE kode_blok IN (%s,%s) GROUP BY 1 ORDER BY 1", (ASAL, CO))
    return c.fetchall()

def hitung():
    c.execute("SELECT kode_blok, tahun_rkt, COUNT(*) FROM t_lhc WHERE kode_blok IN (%s,%s) GROUP BY 1,2 ORDER BY 1,2", (ASAL, CO))
    return c.fetchall()

awal, awal_ukur = hitung(), hitung_ukur()
c.execute("SELECT 1 FROM m_blok_rkt WHERE kode_blok=%s", (CO,))
assert c.fetchone() is None, 'blok CO sudah ada; pulihkan DB uji dulu'

p = requests.get(co_url(ASAL), headers=H, timeout=120).json()
assert p['tujuan'] == CO and p['tahun_rkt'] == '2027', p
bersih = next(x for x in p['petak'] if not x['terkunci'] and x['diukur'] > 0)
kunci = next(x for x in p['petak'] if x['terkunci'])
print('petak', len(p['petak']), 'terkunci', sum(x['terkunci'] for x in p['petak']), 'uji', bersih['petak'], bersih['pindah'], 'diukur', bersih['diukur'])

r = requests.post(co_url(ASAL), headers=H, timeout=120, json={'petak': [bersih['petak'], kunci['petak']]})
assert r.status_code == 400 and kunci['petak'] in r.text and hitung() == awal, r.text

r = requests.post(co_url(ASAL), headers=H, timeout=300, json={'petak': [bersih['petak']]})
assert r.status_code == 200 and r.json()['jumlah'] == bersih['pindah'], r.text
assert sum(n for *_, n in hitung()) == sum(n for *_, n in awal)
assert (CO, '2027', bersih['pindah']) in hitung(), hitung()
# pengukuran ikut pindah
assert r.json()['diukur'] > 0 and (CO, r.json()['diukur']) in hitung_ukur(), (r.text, hitung_ukur())

r = requests.delete(f'{BASE}/api/master/blok/{quote(CO)}', headers=H, timeout=60)
assert r.status_code == 409 and 'LHC' in r.json()['error'] and 't_lhc' not in r.text, r.text

p = requests.get(co_url(CO), headers=H, timeout=120).json()
assert p['tujuan'] == ASAL and p['tahun_rkt'] == '2026', p
r = requests.post(co_url(CO), headers=H, timeout=300, json={'petak': [bersih['petak']]})
assert r.status_code == 200 and hitung() == awal and hitung_ukur() == awal_ukur, r.text

# kolom LHC di daftar blok = pohon t_lhc, bukan batang pengukuran
b = next(x for x in requests.get(f'{BASE}/api/master/blok', headers=H, timeout=60).json() if x['kode_blok'] == ASAL)
assert b['pohon_lhc'] == sum(n for k, _, n in hitung() if k == ASAL) and b['pohon_lhc'] > 0, b

# edit luas petak ganti blok = baris dipindah (bukan baris baru), bisa dikembalikan
LP, UJI = f'{BASE}/api/master/luas-petak', 'UJI-LP'
def baris_uji():
    c.execute("SELECT id, kode_blok FROM m_luas_petak WHERE petak=%s ORDER BY id", (UJI,))
    return c.fetchall()
assert baris_uji() == [], 'sisa uji lama; hapus baris petak UJI-LP'
isi = {'petak': UJI, 'luas_rencana_ha': '1.5', 'keterangan': ''}
r = requests.post(LP, headers=H, timeout=60, json={**isi, 'kode_blok': ASAL}); assert r.status_code == 201, r.text
i = r.json()['id']
for blok in (CO, ASAL):
    r = requests.post(LP, headers=H, timeout=60, json={**isi, 'id': i, 'kode_blok': blok})
    assert r.status_code == 201 and baris_uji() == [(i, blok)], (r.text, baris_uji())
j = requests.post(LP, headers=H, timeout=60, json={**isi, 'kode_blok': CO}).json()['id']
r = requests.post(LP, headers=H, timeout=60, json={**isi, 'id': j, 'kode_blok': ASAL})
assert r.status_code in (400, 409) and baris_uji() == [(i, ASAL), (j, CO)], (r.status_code, r.text)
for x in (i, j):
    assert requests.delete(f'{LP}/{x}', headers=H, timeout=60).status_code == 200
assert baris_uji() == []

# Pindah SEMUA petak yang boleh sekaligus: pengukuran selalu satu blok dengan pohonnya, tak ada baris/kolom lain yang berubah.
def sidik():
    hasil = []
    for tabel, buang in (('t_lhc', ''), ('t_lhc_pengukuran', '')):
        c.execute(f"SELECT COUNT(*), md5(string_agg(md5((to_jsonb(x) - 'updated_at')::text), '' ORDER BY x.id_kunci)) FROM (SELECT *, {'id' if tabel == 't_lhc' else 'id_kayu'} AS id_kunci FROM {tabel}) x")
        hasil.append(c.fetchone())
    return hasil
BC = r"UPPER(regexp_replace(TRIM(COALESCE(p.id_barcode,'')), '\.\d+$', ''))"
def nyasar():
    c.execute(f"SELECT COUNT(*) FROM t_lhc_pengukuran p JOIN t_lhc l ON UPPER(TRIM(l.id_barcode))={BC} WHERE TRIM(l.id_barcode)<>'' AND p.kode_blok IS DISTINCT FROM l.kode_blok")
    return c.fetchone()[0]
p = requests.get(co_url(ASAL), headers=H, timeout=120).json()
boleh = [x['petak'] for x in p['petak'] if not x['terkunci']]
terukur = sum(x['diukur'] > 0 for x in p['petak'] if not x['terkunci'])
# jebakan: pengukuran pohon di petak yang TIDAK dipindah, tapi tertulis dengan petak yang dipindah
c.execute(f"SELECT p.id_kayu, p.petak FROM t_lhc_pengukuran p JOIN t_lhc l ON UPPER(TRIM(l.id_barcode))={BC} WHERE l.kode_blok=%s AND NOT (UPPER(TRIM(l.id_petak)) = ANY(%s)) AND NOT EXISTS (SELECT 1 FROM t_buku_ukur u WHERE u.id_batang=p.id_kayu) AND NOT EXISTS (SELECT 1 FROM t_lhp_batang h WHERE h.id_barcode=p.id_barcode OR h.id_kayu=p.id_kayu) LIMIT 1", (ASAL, boleh))
jebak, petak_lama = c.fetchone()
c.execute("UPDATE t_lhc_pengukuran SET petak=%s WHERE id_kayu=%s", (boleh[0], jebak))
try:
    s0, n0 = sidik(), nyasar()
    r = requests.post(co_url(ASAL), headers=H, timeout=600, json={'petak': boleh}); assert r.status_code == 200, r.text
    jumlah, diukur = r.json()['jumlah'], r.json()['diukur']
    c.execute("SELECT kode_blok FROM t_lhc_pengukuran WHERE id_kayu=%s", (jebak,))
    try:
        assert c.fetchone()[0] == ASAL, 'pengukuran pohon yang tidak dipindah ikut terbawa'
        assert nyasar() == n0 == 0, ('pengukuran beda blok dengan pohonnya', nyasar(), n0)
        c.execute("SELECT COUNT(*) FROM t_lhc WHERE kode_blok=%s AND UPPER(TRIM(id_petak)) = ANY(%s)", (ASAL, boleh)); assert c.fetchone()[0] == 0
    finally:
        r = requests.post(co_url(CO), headers=H, timeout=600, json={'petak': boleh}); assert r.status_code == 200, r.text
    assert sidik() == s0, 'data tidak kembali persis seperti semula'
    print(f'semua petak boleh: {len(boleh)} petak ({terukur} terukur), {jumlah} pohon, {diukur} pengukuran; pergi-pulang persis')
finally:
    c.execute("UPDATE t_lhc_pengukuran SET petak=%s WHERE id_kayu=%s", (petak_lama, jebak))

r = requests.delete(f'{BASE}/api/master/blok/{quote(CO)}', headers=H, timeout=60)
assert r.status_code == 200, r.text
c.execute("SELECT 1 FROM m_blok_rkt WHERE kode_blok=%s", (CO,))
assert c.fetchone() is None
print('LULUS')

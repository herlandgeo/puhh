# Uji Buat LHP dari Pengukuran (DB UJI, server :5011): batang tanpa Buku Ukur dilaporkan per baris,
# batang lain tetap masuk; sortimen diturunkan dari diameter; kontraktor ikut. Data dipulihkan di akhir.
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



c.execute("SELECT id FROM t_lhc_pengukuran WHERE kontraktor IS NOT NULL AND id_kayu IS NOT NULL ORDER BY id LIMIT 1")
asal = c.fetchone()[0]
ids = []
for kid, diam in (('UJILHP1', 15), ('UJILHP2', 25), ('UJILHP3', 45)):
    c.execute("""CREATE TEMP TABLE x AS SELECT * FROM t_lhc_pengukuran WHERE id=%s;
                 UPDATE x SET id=nextval(pg_get_serial_sequence('t_lhc_pengukuran','id')), id_kayu=%s, id_barcode=%s,
                        status_lhp='BELUM_LHP', id_lhp_kayu=NULL, tgl_lhp=NULL, diameter_rata_cm=%s;
                 INSERT INTO t_lhc_pengukuran SELECT * FROM x RETURNING id""", (asal, kid, 'BC' + kid, diam))
    ids.append(c.fetchone()[0])
    c.execute("DROP TABLE x")
c.execute("INSERT INTO t_buku_ukur (id_batang, no_buku_ukur, tanggal) VALUES ('UJILHP1','UJI',CURRENT_DATE),('ujilhp2','UJI',CURRENT_DATE)")
try:
    r = requests.post(f'{BASE}/api/lhp/generate-dari-pengukuran', headers=H, timeout=60,
                      json={'pengukuran_ids': ids, 'no_lhp': 'LHP-UJI-1', 'tanggal_lhp': '2025-12-30'})
    d = r.json(); print(r.status_code, d.get('pesan'), d.get('error_detail'))
    assert r.status_code == 201 and d['inserted'] == 2, d
    assert [e['id_batang'] for e in d['error_detail']] == ['UJILHP3'] and 'Buku Ukur' in d['error_detail'][0]['error']
    c.execute("""SELECT l.id_kayu, l.sortimen, l.kontraktor = p.kontraktor, l.tahun_produksi, l.no_lhp, p.status_lhp
                 FROM t_lhp_batang l JOIN t_lhc_pengukuran p ON p.id = l.sumber_pengukuran_id
                 WHERE l.id_kayu LIKE 'UJILHP%%' ORDER BY 1""")
    hasil = c.fetchall(); print(hasil)
    assert hasil == [('UJILHP1', 'KBK', True, 2025, 'LHP-UJI-1', 'SUDAH_LHP'), ('UJILHP2', 'KBS', True, 2025, 'LHP-UJI-1', 'SUDAH_LHP')]
    r = requests.post(f'{BASE}/api/lhp/generate-dari-pengukuran', headers=H, timeout=60, json={'pengukuran_ids': ids})
    assert r.status_code == 400 and 'No. LHP' in r.json()['error'], r.text
    print('LULUS')
finally:
    c.execute("DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJILHP%%'")
    c.execute("DELETE FROM t_buku_ukur WHERE UPPER(id_batang) LIKE 'UJILHP%%'")
    c.execute("DELETE FROM t_lhc_pengukuran WHERE id = ANY(%s)", (ids,))

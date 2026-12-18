# Akun uji sementara di DB UJI untuk uji layar.
# python -I -X utf8 akun.py <root repo> aktif|nonaktif <folder untuk berkas sandi_uji.txt>
import re, sys, secrets
import bcrypt, psycopg2

root, mode, folder = sys.argv[1], sys.argv[2], sys.argv[3]
url = re.search(r'^TEST_DATABASE_URL=(.+)$', open(f'{root}/backend/.env.uji', encoding='utf-8').read(), re.M).group(1).strip().strip('"')
assert '127.0.0.1:5433/sipuhh_uji' in url, 'hanya untuk DB uji lokal'
db = psycopg2.connect(url)
db.autocommit = True
c = db.cursor()
NAMA = 'uji_co_layar'
if mode == 'aktif':
    pw = 'Uji-' + secrets.token_urlsafe(9)
    h = bcrypt.hashpw(pw.encode(), bcrypt.gensalt(12)).decode()
    c.execute("UPDATE m_user SET password_hash=%s, status='Aktif' WHERE username=%s", (h, NAMA))
    if c.rowcount == 0:
        c.execute("INSERT INTO m_user (username, nama, password_hash, role, status) VALUES (%s, 'Uji Layar', %s, 'superadmin', 'Aktif')", (NAMA, h))
    open(f'{folder}/sandi_uji.txt', 'w').write(pw)
    print('aktif:', NAMA)
else:
    c.execute("UPDATE m_user SET status='Nonaktif' WHERE username=%s", (NAMA,))
    print('nonaktif:', c.rowcount)

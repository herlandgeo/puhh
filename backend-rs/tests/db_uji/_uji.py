# Pembantu bersama uji DB: koneksi, token superadmin, dan pengaman "hanya basis data uji lokal".
# Lokal: URL & kunci dibaca dari backend/.env.uji dan backend/.env. CI: dari env TEST_DATABASE_URL
# dan JWT_SECRET_KEY (lihat .github/workflows/test-db.yml).
import os, re, time, uuid
from urllib.parse import urlparse

import jwt, psycopg2

DB_BOLEH = {'sipuhh_uji', 'sipuhh_ci'}


def _berkas(root, f, k):
    m = re.search(rf'^{k}=(.+)$', open(os.path.join(root, f), encoding='utf-8').read(), re.M)
    return m.group(1).strip().strip('"')


def url_db(root):
    url = os.environ.get('TEST_DATABASE_URL') or _berkas(root, 'backend/.env.uji', 'TEST_DATABASE_URL')
    u = urlparse(url)
    # uji menulis & menghapus data: tolak apa pun selain DB uji di mesin ini
    assert u.hostname in ('127.0.0.1', 'localhost') and u.path.lstrip('/') in DB_BOLEH, 'bukan DB uji lokal'
    return url


def sambung(root):
    db = psycopg2.connect(url_db(root))
    db.autocommit = True
    return db, db.cursor()


def header(root, c):
    c.execute("SELECT id, username FROM m_user WHERE role='superadmin' AND status='Aktif' ORDER BY id LIMIT 1")
    uid, un = c.fetchone()
    t = int(time.time()) - 300  # jam mesin vs server bisa selisih ("token is not yet valid (iat)")
    kunci = os.environ.get('JWT_SECRET_KEY') or _berkas(root, 'backend/.env', 'JWT_SECRET_KEY')
    tok = jwt.encode({'fresh': False, 'iat': t, 'jti': str(uuid.uuid4()), 'type': 'access', 'sub': str(uid), 'nbf': t,
                      'exp': t + 3600, 'username': un, 'nama': un, 'role': 'superadmin'}, kunci, algorithm='HS256')
    return {'Authorization': f'Bearer {tok}'}

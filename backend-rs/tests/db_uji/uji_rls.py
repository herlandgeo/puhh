# Uji blok SQL_ASISTEN (skema_tambahan.rs) di DB UJI: RLS menyala, aplikasi tetap lihat data,
# asisten_baca lihat data umum tapi tidak tabel rahasia.
import os, sys, psycopg2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _uji import url_db

root = sys.argv[1]
src = open(f'{root}/backend-rs/src/skema_tambahan.rs', encoding='utf-8').read()
awal = src.index('pub const SQL_ASISTEN')
a = src.index('"DO $$', awal) + 1
b = src.index('END $$";', a) + len('END $$')
sql = src[a:b]
cn = psycopg2.connect(url_db(root))
cn.autocommit = True
c = cn.cursor()
c.execute(sql)
print('peringatan:', [n.strip()[:120] for n in cn.notices][:5])
c.execute("select count(*) filter (where not relrowsecurity) from pg_class "
          "where relnamespace='public'::regnamespace and relkind in ('r','p')")
tanpa_rls = c.fetchone()[0]
print('tabel tanpa RLS:', tanpa_rls)
assert tanpa_rls == 0
c.execute("select count(*) from pg_policies where policyname='asisten_baca_lihat'")
n_policy = c.fetchone()[0]
print('policy asisten:', n_policy)
assert n_policy > 0
# RAHASIA = sebagian daftar `rahasia` di SQL_ASISTEN (t_persetujuan menyimpan badan permintaan mentah)
UMUM = ['t_lhp_batang', 't_penjualan', 't_dkds']
RAHASIA = ['t_persetujuan', 'm_email_config', 'm_user', 't_remember_token']
TABEL = UMUM + RAHASIA
hasil_peran = {}
for peran in (None, 'asisten_baca'):
    hasil = []
    for t in TABEL:
        cn.autocommit = False
        try:
            if peran:
                c.execute(f'set local role {peran}')
            c.execute(f'select count(*) from {t}')
            hasil.append((t, c.fetchone()[0]))
        except psycopg2.Error as e:
            hasil.append((t, type(e).__name__))
        cn.rollback()
    print(peran or 'aplikasi', hasil)
    hasil_peran[peran] = dict(hasil)
# aplikasi membaca semuanya; asisten membaca tabel umum, tabel rahasia ditolak (galat) atau kosong
assert all(isinstance(v, int) for v in hasil_peran[None].values()), hasil_peran[None]
assert all(isinstance(hasil_peran['asisten_baca'][t], int) for t in UMUM), hasil_peran['asisten_baca']
assert all(hasil_peran['asisten_baca'][t] in (0, 'InsufficientPrivilege') for t in RAHASIA), hasil_peran['asisten_baca']
print('LULUS')

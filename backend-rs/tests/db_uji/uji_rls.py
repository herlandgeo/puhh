# Uji blok SQL_ASISTEN (skema_tambahan.rs) di DB UJI: RLS menyala, aplikasi tetap lihat data,
# asisten_baca lihat data umum tapi tidak tabel rahasia.
import re, sys, psycopg2

root = sys.argv[1]
src = open(f'{root}/backend-rs/src/skema_tambahan.rs', encoding='utf-8').read()
awal = src.index('pub const SQL_ASISTEN')
a = src.index('"DO $$', awal) + 1
b = src.index('END $$";', a) + len('END $$')
sql = src[a:b]
url = re.search(r'^TEST_DATABASE_URL=(.+)$', open(f'{root}/backend/.env.uji').read(), re.M).group(1).strip()
assert '127.0.0.1:5433/sipuhh_uji' in url
cn = psycopg2.connect(url)
cn.autocommit = True
c = cn.cursor()
c.execute(sql)
print('peringatan:', [n.strip()[:120] for n in cn.notices][:5])
c.execute("select count(*) filter (where not relrowsecurity) from pg_class "
          "where relnamespace='public'::regnamespace and relkind in ('r','p')")
print('tabel tanpa RLS:', c.fetchone()[0])
c.execute("select count(*) from pg_policies where policyname='asisten_baca_lihat'")
print('policy asisten:', c.fetchone()[0])
TABEL = ['t_lhp_batang', 't_penjualan', 't_dkds', 't_persetujuan', 'm_email_config', 'm_user', 't_remember_token']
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

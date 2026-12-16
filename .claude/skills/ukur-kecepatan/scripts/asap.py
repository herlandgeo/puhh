"""Uji asap & ukur kecepatan semua rute GET PUHH&IN terhadap server yang membaca DB UJI lokal.

    python -I -X utf8 asap.py                         # semua rute ke :5002
    python -I -X utf8 asap.py --banding http://127.0.0.1:5001   # + bandingkan isi dengan versi lain
    python -I -X utf8 asap.py --rute laporan --ulang 3          # saring rute, median 3 kali
    python -I -X utf8 asap.py --hitung-kueri          # + jumlah transaksi DB per permintaan

Hanya GET; rute ber-parameter jalur ({id}) dan rute yang menyentuh layanan luar/berefek samping
dilewati. Token superadmin dibuat dari DB uji + JWT_SECRET_KEY backend/.env (di-backdate 5 menit).
"""
import argparse, glob, hashlib, os, re, statistics, sys, time, uuid

import jwt, psycopg2, requests

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), *[".."] * 4))
LEWATI = re.compile(r"update-check|health/rinci|unduh-pembaruan|backup|aktivasi|sinkron|buka-tautan|logout|forget|"
                    r"/auth/setup|/asisten/|plugin-host|/sse|/stream|/ws\b")


def env(f, k):
    m = re.search(rf"^{k}=(.+)$", open(os.path.join(ROOT, f), encoding="utf-8").read(), re.M)
    if not m:
        sys.exit(f"{k} tidak ada di {f}")
    return m.group(1).strip().strip('"')


def rute_get():
    """Semua `.route("/api/…", get(…))` di backend-rs/src, tanpa parameter jalur."""
    pola = re.compile(r'\.route\(\s*"(/[^"]*)"\s*,\s*(?:[\w:]+::)?get\(')
    hasil = set()
    for f in glob.glob(os.path.join(ROOT, "backend-rs", "src", "**", "*.rs"), recursive=True):
        for r in pola.findall(open(f, encoding="utf-8").read()):
            if "{" not in r and ":" not in r and "*" not in r and not LEWATI.search(r):
                hasil.add(r)
    return sorted(hasil)


# Daftar data (lhp, bucking, penjualan, stapel-meter) membaca `bulan` sebagai YYYY-MM, seperti isian
# bulan di layar; laporan/dashboard/LMKB/penarikan membaca angka bulan bersama `tahun`.
BULAN_YM = ("/api/lhp", "/api/bucking", "/api/penjualan", "/api/stapel-meter")


def param(r, th, bl):
    if r.startswith(BULAN_YM):
        return {"tahun": th, "bulan": f"{th}-{bl:02d}"}
    return {"tahun": th, "bulan": bl}


assert param("/api/lhp/rekap", 2026, 3)["bulan"] == "2026-03" and param("/api/laporan/lmkb", 2026, 3)["bulan"] == 3


def ambil(base, r, H, q):
    t = time.perf_counter()
    try:
        x = requests.get(base + r, params=q, headers=H, timeout=180)
    except requests.RequestException as e:
        return None, (time.perf_counter() - t) * 1000, b"", str(e)[:60]
    return x, (time.perf_counter() - t) * 1000, x.content, ""


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--base", default="http://127.0.0.1:5002")
    a.add_argument("--banding", help="server kedua untuk dibandingkan isi jawabannya (mis. versi lama)")
    a.add_argument("--rute", default="", help="hanya rute yang memuat teks ini")
    a.add_argument("--ulang", type=int, default=1, help="ulang tiap rute, pakai median waktu")
    a.add_argument("--hitung-kueri", action="store_true", help="hitung transaksi DB per permintaan (pg_stat_database)")
    a.add_argument("--teratas", type=int, default=15)
    o = a.parse_args()

    url = env("backend/.env.uji", "TEST_DATABASE_URL")
    if "127.0.0.1:5433/sipuhh_uji" not in url:
        sys.exit("TEST_DATABASE_URL bukan DB uji lokal; berhenti.")
    db = psycopg2.connect(url)
    db.autocommit = True
    c = db.cursor()
    c.execute("SELECT id FROM m_user WHERE role='superadmin' AND status='Aktif' ORDER BY id LIMIT 1")
    uid = c.fetchone()[0]
    c.execute("SELECT EXTRACT(YEAR FROM MAX(tanggal_lhp))::int, EXTRACT(MONTH FROM MAX(tanggal_lhp))::int FROM t_lhp_batang")
    th, bl = c.fetchone()
    now = int(time.time()) - 300
    tok = jwt.encode({"fresh": False, "iat": now, "nbf": now, "exp": now + 3600, "jti": str(uuid.uuid4()),
                      "type": "access", "sub": str(uid), "username": "uji", "nama": "uji", "role": "superadmin"},
                     env("backend/.env", "JWT_SECRET_KEY"), algorithm="HS256")
    H = {"Authorization": f"Bearer {tok}", "Accept-Encoding": "gzip"}

    for base in filter(None, [o.base, o.banding]):
        v = requests.get(base + "/api/version", timeout=10)
        me = requests.get(base + "/api/auth/me", headers=H, timeout=30)
        print(f"{base}: versi {v.json().get('version')} · /auth/me {me.status_code}")
        if me.status_code != 200:
            sys.exit("Token uji ditolak: server ini tidak membaca DB uji/kunci JWT lokal. Berhenti.")

    def xact():
        time.sleep(1.1)  # statistik Postgres dikirim ±1 dtk setelah transaksi
        c.execute("SELECT xact_commit + xact_rollback FROM pg_stat_database WHERE datname = current_database()")
        return c.fetchone()[0]

    daftar = [r for r in rute_get() if o.rute in r]
    print(f"{len(daftar)} rute GET · tahun={th} bulan={bl}\n")
    baris, galat, beda = [], [], []
    for r in daftar:
        x0 = xact() if o.hitung_kueri else 0
        ms = []
        for _ in range(max(1, o.ulang)):
            x, t, isi, err = ambil(o.base, r, H, param(r, th, bl))
            ms.append(t)
        kueri = (xact() - x0 - 1) if o.hitung_kueri else None  # -1: kueri statistik sendiri
        st = x.status_code if x is not None else 0
        enc = x.headers.get("content-encoding", "-") if x is not None else "-"
        jenis = x.headers.get("content-type", "") if x is not None else ""
        b = (r, st, statistics.median(ms), len(isi), enc, jenis, kueri, err)
        baris.append(b)
        if st == 0 or st >= 500:
            galat.append(b)
        if o.banding:
            y, _, isi2, _ = ambil(o.banding, r, H, param(r, th, bl))
            st2 = y.status_code if y is not None else 0
            if st2 != st or hashlib.sha1(isi).digest() != hashlib.sha1(isi2).digest():
                beda.append((r, st, st2, len(isi), len(isi2)))

    print(f"{'status':>6} {'ms':>7} {'byte':>9} {'enc':5} {'kueri':>5}  rute  (paling lambat)")
    for r, st, t, n, enc, _, k, err in sorted(baris, key=lambda b: -b[2])[: o.teratas]:
        print(f"{st:>6} {t:7.0f} {n:>9} {enc:5} {'' if k is None else k:>5}  {r} {err}")

    tanpa_gzip = [b for b in baris if b[1] == 200 and b[4] == "-" and b[3] > 2048
                  and ("json" in b[5] or "html" in b[5] or "javascript" in b[5])]
    kode = {}
    for b in baris:
        kode[b[1]] = kode.get(b[1], 0) + 1
    print(f"\nRingkas: {len(baris)} rute · status {dict(sorted(kode.items()))} · "
          f"median {statistics.median(b[2] for b in baris):.0f} ms · total {sum(b[2] for b in baris)/1000:.1f} dtk")
    if o.hitung_kueri:
        banyak = sorted((b for b in baris if b[6] and b[6] > 2), key=lambda b: -b[6])[:10]
        print("Kueri terbanyak per permintaan: " + (", ".join(f"{b[0]}={b[6]}" for b in banyak) or "semua <= 2"))
    print(f"JSON/HTML > 2 KB tanpa gzip: {len(tanpa_gzip)}" + "".join(f"\n  {b[0]} ({b[3]} B)" for b in tanpa_gzip))
    print(f"Galat 5xx / gagal sambung: {len(galat)}" + "".join(f"\n  {b[1]} {b[0]} {b[7]}" for b in galat))
    if o.banding:
        print(f"Isi berbeda dengan {o.banding}: {len(beda)}" +
              "".join(f"\n  {r}: status {s1}/{s2}, {n1}/{n2} B" for r, s1, s2, n1, n2 in beda))
    sys.exit(1 if galat else 0)


if __name__ == "__main__":
    main()

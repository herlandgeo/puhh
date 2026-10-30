"""Uji paritas AUTH Flask vs Rust di DB UJI: login, quick-login (token perangkat), forget-device,
refresh, logout, me — termasuk pemakaian SILANG (token/sesi terbitan Flask dipakai di Rust dan
sebaliknya), karena selama transisi pengguna bisa berpindah server di antara dua permintaan.

Rust harus jalan dengan RS_AUTH=1. Batas laju login Flask = 10 per 5 menit per IP, jadi skrip
ini sengaja memanggil login paling banyak 8 kali per server; jangan diulang beruntun < 5 menit.

    PARITAS_FLASK=http://127.0.0.1:5010 python tests/paritas_auth.py
"""
import base64
import http.cookies
import json
import pathlib
import sys
import urllib.error
import urllib.request

import bcrypt

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda  # noqa: E402
from paritas_tulis import db, pastikan_db_uji  # noqa: E402  (menolak selain DB uji lokal sipuhh_uji)

USER, PW = "uji_auth_x", "rahasia-uji-123"
UA = "Uji-Paritas/1.0 " + "x" * 250   # device dipotong 200 karakter


def minta(base, path, badan=None, token=None, cookie=None, csrf=None, method="POST"):
    data = json.dumps(badan).encode() if badan is not None else (b"{}" if method != "GET" else None)
    req = urllib.request.Request(base + path, data=data, method=method)
    req.add_header("User-Agent", UA)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if cookie:
        req.add_header("Cookie", "; ".join(f"{k}={v}" for k, v in cookie.items()))
    if csrf:
        req.add_header("X-CSRF-TOKEN", csrf)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            status, h, b = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        status, h, b = e.code, e.headers, e.read()
    kue = {}
    for sc in h.get_all("Set-Cookie") or []:
        c = http.cookies.SimpleCookie()
        c.load(sc)
        for k, m in c.items():
            atr = {a: m[a] for a in ("path", "samesite", "expires", "max-age") if m[a]}
            atr.update({a: True for a in ("httponly", "secure") if m[a]})
            kue[k] = (m.value, atr)
    try:
        isi = json.loads(b)
    except ValueError:
        isi = b.decode("utf-8", "replace")[:120]
    return status, isi, kue


def klaim(jwt):
    p = jwt.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))


def bentuk(st, isi, kue):
    """Nilai acak (token, csrf, validator, selector, waktu kedaluwarsa cookie) diganti bentuknya."""
    def jalan(o, k=None):
        if isinstance(o, dict):
            return {a: jalan(b, a) for a, b in o.items()}
        if isinstance(o, list):
            return [jalan(b) for b in o]
        if k == "access_token" and isinstance(o, str):
            c = klaim(o)
            return {"klaim": sorted(c), "type": c["type"], "sub": c["sub"], "role": c.get("role"),
                    "umur": c["exp"] - c["iat"]}
        if k in ("validator", "selector") and isinstance(o, str):
            return f"<{k}:{len(o)}>"
        if k == "id" and isinstance(o, int):
            return "<id>"
        return o
    kue_b = {k: ({a: ("<waktu>" if a == "expires" else b) for a, b in atr.items()}, "kosong" if not v else "isi")
             for k, (v, atr) in kue.items()}
    # 500: Flask halaman HTML, Rust JSON -> yang dibandingkan statusnya saja
    return [st, "galat server" if st >= 500 else jalan(isi), kue_b]


gagal = []


def lapor(nama, a, b):
    d = beda(a, b)
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))
    if d:
        gagal.append(nama)


def main():
    pastikan_db_uji()
    c = db()
    cur = c.cursor()

    def siapkan():
        cur.execute("DELETE FROM m_user WHERE username=%s", (USER,))
        cur.execute("""INSERT INTO m_user(username, nama, jabatan, password_hash, role)
                       VALUES (%s, 'Uji Auth', 'Penguji', %s, 'operator') RETURNING id""",
                    (USER, bcrypt.hashpw(PW.encode(), bcrypt.gensalt(4)).decode()))
        return cur.fetchone()[0]

    def token_db(uid):
        cur.execute("SELECT selector, device, (expires_at > NOW() + INTERVAL '89 days') AS sembilan_puluh "
                    "FROM t_remember_token WHERE user_id=%s ORDER BY id", (uid,))
        return [(len(s), d, n) for s, d, n in cur.fetchall()]

    uid = siapkan()
    try:
        # ── login: penolakan ──
        for nama, badan in [
            ("login kosong", {}),
            ("login tanpa password", {"username": USER}),
            ("login password salah", {"username": USER, "password": "salah"}),
            ("login password bukan teks", {"username": USER, "password": 12345}),
            ("login user tak ada", {"username": "tidak_ada_sama_sekali", "password": "x"}),
        ]:
            lapor(nama, bentuk(*minta(FLASK, "/api/auth/login", badan)), bentuk(*minta(RUST, "/api/auth/login", badan)))

        # ── login sukses (username diberi spasi + huruf besar) ──
        badan = {"username": f"  {USER.upper()} ", "password": PW}
        f = minta(FLASK, "/api/auth/login", badan)
        r = minta(RUST, "/api/auth/login", badan)
        lapor("login sukses", bentuk(*f), bentuk(*r))
        lapor("token perangkat tersimpan (panjang selector, device 200 char, 90 hari)",
              token_db(uid)[0], token_db(uid)[1])
        rem_f, rem_r = f[1]["remember"], r[1]["remember"]

        # ── quick-login silang: token terbitan Flask dipakai di Rust, dan sebaliknya ──
        qf = minta(FLASK, "/api/auth/quick-login", rem_r)
        qr = minta(RUST, "/api/auth/quick-login", rem_f)
        lapor("quick-login silang", bentuk(*qf), bentuk(*qr))
        lapor("selector tetap sama setelah rotasi", [qf[1]["remember"]["selector"] == rem_r["selector"]],
              [qr[1]["remember"]["selector"] == rem_f["selector"]])
        # validator lama sudah diputar -> ditolak
        lapor("quick-login validator lama", bentuk(*minta(FLASK, "/api/auth/quick-login", rem_f)),
              bentuk(*minta(RUST, "/api/auth/quick-login", rem_r)))
        # validator baru (hasil rotasi server lain) diterima
        rot_dari_f, rot_dari_r = qf[1]["remember"], qr[1]["remember"]
        lapor("quick-login validator hasil rotasi server lain",
              bentuk(*minta(FLASK, "/api/auth/quick-login", rot_dari_r)),
              bentuk(*minta(RUST, "/api/auth/quick-login", rot_dari_f)))

        for nama, badan in [
            ("quick-login kosong", {}),
            ("quick-login tanpa validator", {"selector": "abc"}),
            ("quick-login selector tak ada", {"selector": "0" * 32, "validator": "x"}),
            ("quick-login selector bukan teks", {"selector": 5, "validator": "x"}),
        ]:
            lapor(nama, bentuk(*minta(FLASK, "/api/auth/quick-login", badan)),
                  bentuk(*minta(RUST, "/api/auth/quick-login", badan)))

        # kedaluwarsa & akun nonaktif: siapkan token baru per server lewat login
        hasil = {}
        for base in (FLASK, RUST):
            rem = minta(base, "/api/auth/login", {"username": USER, "password": PW})[1]["remember"]
            cur.execute("UPDATE t_remember_token SET expires_at = NOW() - INTERVAL '1 day' WHERE selector=%s",
                        (rem["selector"],))
            k = minta(base, "/api/auth/quick-login", rem)
            cur.execute("SELECT COUNT(*) FROM t_remember_token WHERE selector=%s", (rem["selector"],))
            hasil[base] = [bentuk(*k), cur.fetchone()[0]]
        lapor("quick-login kedaluwarsa (baris dihapus)", hasil[FLASK], hasil[RUST])

        hasil = {}
        for base in (FLASK, RUST):
            rem = minta(base, "/api/auth/login", {"username": USER, "password": PW})[1]["remember"]
            cur.execute("UPDATE m_user SET status='Nonaktif' WHERE id=%s", (uid,))
            k = minta(base, "/api/auth/quick-login", rem)
            cur.execute("UPDATE m_user SET status='Aktif' WHERE id=%s", (uid,))
            cur.execute("SELECT COUNT(*) FROM t_remember_token WHERE selector=%s", (rem["selector"],))
            hasil[base] = [bentuk(*k), cur.fetchone()[0]]
        lapor("quick-login akun nonaktif (baris dihapus)", hasil[FLASK], hasil[RUST])

        # ── forget-device ──
        hasil = {}
        for base in (FLASK, RUST):
            rem = minta(base, "/api/auth/login", {"username": USER, "password": PW})[1]["remember"]
            k = [bentuk(*minta(base, "/api/auth/forget-device", {"selector": f" {rem['selector']} "})),
                 bentuk(*minta(base, "/api/auth/forget-device", {}))]
            cur.execute("SELECT COUNT(*) FROM t_remember_token WHERE selector=%s", (rem["selector"],))
            hasil[base] = [k, cur.fetchone()[0]]
        lapor("forget-device", hasil[FLASK], hasil[RUST])

        # ── sesi silang lewat cookie: refresh, me, logout ──
        kue_f = {k: v for k, (v, _) in f[2].items()}
        kue_r = {k: v for k, (v, _) in r[2].items()}
        lapor("refresh cookie silang",
              bentuk(*minta(FLASK, "/api/auth/refresh", cookie=kue_r, csrf=kue_r["csrf_refresh_token"])),
              bentuk(*minta(RUST, "/api/auth/refresh", cookie=kue_f, csrf=kue_f["csrf_refresh_token"])))
        lapor("refresh tanpa csrf",
              bentuk(*minta(FLASK, "/api/auth/refresh", cookie=kue_r)),
              bentuk(*minta(RUST, "/api/auth/refresh", cookie=kue_f)))
        me_f = minta(FLASK, "/api/auth/me", token=r[1]["access_token"], method="GET")
        me_r = minta(RUST, "/api/auth/me", token=f[1]["access_token"], method="GET")
        lapor("me silang", bentuk(*me_f), bentuk(*me_r))
        lapor("logout", bentuk(*minta(FLASK, "/api/auth/logout")), bentuk(*minta(RUST, "/api/auth/logout")))
    finally:
        cur.execute("DELETE FROM audit_log WHERE user_id=%s", (uid,))
        cur.execute("DELETE FROM m_user WHERE id=%s", (uid,))   # t_remember_token ikut (ON DELETE CASCADE)

    print(f"\n{'GAGAL ' + str(len(gagal)) if gagal else 'semua sama'}")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

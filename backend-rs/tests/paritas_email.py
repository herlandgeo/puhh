"""Uji paritas email (laporan, penjualan, uji SMTP) Flask vs Rust di DB UJI.

Tidak pernah mengirim email sungguhan: konfigurasi SMTP uji menunjuk ke port tertutup di
127.0.0.1, jadi jalur kirim berakhir 502 di kedua server (teks galat boleh beda: Python
menampilkan pesan socket mentah, Rust pesan ramah). Lampiran tetap dibuat lebih dulu, jadi
galat pembuatan lampiran akan terlihat sebagai status selain 502.

    python tests/paritas_email.py     (Flask :5000 & Rust :5001 dengan DB uji)
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta_json  # noqa: E402
from paritas_tulis import ADMIN, OPERATOR, SUPER, VIEWER, db, pastikan_db_uji, token  # noqa: E402

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def sama(nama, path, method="GET", tok=None, badan=None, hanya_status=False, abaikan=()):
    sf, jf = minta_json(FLASK, path, method, tok, badan)
    sr, jr = minta_json(RUST, path, method, tok, badan)
    if sf != sr:
        return catat(nama, f"status {sf} vs {sr} | {str(jf)[:160]} | {str(jr)[:160]}")
    if hanya_status or sf == 500:
        return catat(nama, None)
    for k in abaikan:
        if isinstance(jf, dict):
            jf.pop(k, None), jr.pop(k, None)
    d = beda(jf, jr)
    catat(nama, d and f"[{sf}] {d}")


def main():
    pastikan_db_uji()
    c = db()
    cur = c.cursor()
    cur.execute("SELECT column_name FROM information_schema.columns WHERE table_name='m_email_config' ORDER BY ordinal_position")
    kol = [r[0] for r in cur.fetchall()]
    cur.execute("SELECT * FROM m_email_config")
    asli = cur.fetchall()
    cur.execute("SELECT no_ba, jenis_ba FROM t_berita_acara ORDER BY id DESC LIMIT 1")
    no_ba = cur.fetchone()[0]
    cur.execute("SELECT no_skshhk FROM t_penjualan WHERE no_skshhk IS NOT NULL ORDER BY id DESC LIMIT 1")
    no_sk = cur.fetchone()[0]

    def pulihkan():
        cur.execute("DELETE FROM m_email_config")
        for r in asli:
            cur.execute(f"INSERT INTO m_email_config({','.join(kol)}) VALUES ({','.join(['%s'] * len(r))})", r)

    def pasang(aktif=True, tls=True):
        cur.execute("DELETE FROM m_email_config")
        cur.execute("""INSERT INTO m_email_config(smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif)
                       VALUES ('127.0.0.1', 9, 'u', 'p', 'SIPUHH ITCI', 'uji@contoh.local', %s, %s)""", (tls, aktif))

    v, op, adm, sup = token(VIEWER), token(OPERATOR), token(ADMIN), token(SUPER)
    try:
        # ── tanpa konfigurasi aktif ──
        pasang(aktif=False)
        sama("laporan/email-status (nonaktif)", "/api/laporan/email-status", tok=v)
        sama("penjualan/email-status (nonaktif)", "/api/penjualan/email-status", tok=v)
        sama("kirim-email tanpa config", "/api/laporan/kirim-email", "POST", op, {"jenis": "lmkb", "email": "a@b.c"})
        sama("penjualan kirim tanpa config", "/api/penjualan/kirim-email", "POST", op, {"no_skshhk": no_sk, "email": "a@b.c"})
        sama("template test tanpa config", "/api/template/email-config/test", "POST", sup, {"to_email": "a@b.c"})
        sama("penjualan email-test tanpa config", "/api/penjualan/email-test", "POST", adm, {"email": "a@b.c"})

        # ── validasi ──
        pasang()
        sama("laporan/email-status", "/api/laporan/email-status", tok=v)
        sama("kirim viewer ditolak", "/api/laporan/kirim-email", "POST", v, {"jenis": "lmkb", "email": "a@b.c"})
        sama("kirim tanpa email", "/api/laporan/kirim-email", "POST", op, {"jenis": "lmkb"})
        sama("kirim jenis salah", "/api/laporan/kirim-email", "POST", op, {"jenis": "x", "email": "a@b.c"})
        sama("lmkb bulan salah", "/api/laporan/kirim-email", "POST", op, {"jenis": "lmkb", "email": "a@b.c", "bulan": 13})
        sama("rekap tanpa periode", "/api/laporan/kirim-email", "POST", op, {"jenis": "rekap-penjualan", "email": "a@b.c"})
        sama("rekap tanggal salah", "/api/laporan/kirim-email", "POST", op,
             {"jenis": "rekap-penjualan", "email": "a@b.c", "tgl_dari": "2026-13-01", "tgl_ke": "2026-01-31"})
        sama("bap tanpa no", "/api/laporan/kirim-email", "POST", op, {"jenis": "bap", "email": "a@b.c"})
        sama("bap tak ada", "/api/laporan/kirim-email", "POST", op, {"jenis": "bap", "email": "a@b.c", "no_ba": "TIDAK-ADA"})
        sama("skshhk tanpa no", "/api/laporan/kirim-email", "POST", op, {"jenis": "rekap-skshhk", "email": "a@b.c"})
        sama("skshhk tak ada", "/api/laporan/kirim-email", "POST", op, {"jenis": "rekap-skshhk", "email": "a@b.c", "no_skshhk": "X"})
        sama("penjualan kirim tanpa no", "/api/penjualan/kirim-email", "POST", op, {"email": "a@b.c"})
        sama("penjualan kirim tanpa email", "/api/penjualan/kirim-email", "POST", op, {"no_skshhk": no_sk})
        sama("penjualan kirim tak ada", "/api/penjualan/kirim-email", "POST", op, {"no_skshhk": "X", "email": "a@b.c"})
        sama("template test tanpa tujuan", "/api/template/email-config/test", "POST", sup, {})
        sama("penjualan email-test tanpa tujuan", "/api/penjualan/email-test", "POST", adm, {})

        # ── jalur kirim (lampiran dibuat, SMTP gagal tersambung → 502) ──
        for jenis, extra in [("lmkb", {"tahun": 2026, "bulan": 4, "tpk": "TPK-HTN-KM88"}),
                             ("rekap-penjualan", {"tgl_dari": "2026-01-01", "tgl_ke": "2026-04-30"}),
                             ("bap", {"no_ba": no_ba}),
                             ("rekap-skshhk", {"no_skshhk": no_sk})]:
            sama(f"kirim {jenis} (SMTP tertutup)", "/api/laporan/kirim-email", "POST", op,
                 {"jenis": jenis, "email": "a@b.c", **extra}, hanya_status=True)
        sama("penjualan kirim (SMTP tertutup)", "/api/penjualan/kirim-email", "POST", op,
             {"no_skshhk": no_sk, "email": "a@b.c"}, hanya_status=True)
        sama("template test (SMTP tertutup)", "/api/template/email-config/test", "POST", sup, {"to_email": "a@b.c"}, hanya_status=True)
        sama("penjualan email-test (SMTP tertutup)", "/api/penjualan/email-test", "POST", adm, {"email": "a@b.c"},
             abaikan=("error",))

        # ── konfigurasi lewat menu Penjualan ──
        sama("penjualan email-config viewer ditolak", "/api/penjualan/email-config", tok=v)
        sama("penjualan email-config baca", "/api/penjualan/email-config", tok=adm, abaikan=("id", "updated_at"))
        sama("penjualan email-config admin tak boleh simpan", "/api/penjualan/email-config", "PUT", adm, {"aktif": False})
        isi = []
        for base in (FLASK, RUST):
            pasang()
            s1 = minta_json(base, "/api/penjualan/email-config", "PUT", sup, {"smtp_port": "2525", "use_tls": False, "keterangan": None})
            cur.execute("DELETE FROM m_email_config")
            s2 = minta_json(base, "/api/penjualan/email-config", "PUT", sup, {"smtp_host": "h", "smtp_user": "u", "smtp_pass": "p", "from_email": "e@f.g"})
            cur.execute("SELECT smtp_host,smtp_port,smtp_user,smtp_pass,from_name,from_email,use_tls,aktif,keterangan FROM m_email_config")
            isi.append((s1, s2, cur.fetchall()))
        catat("penjualan email-config simpan (jawaban + isi tabel)", None if isi[0] == isi[1] else f"{isi[0]} vs {isi[1]}")
    finally:
        pulihkan()

    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

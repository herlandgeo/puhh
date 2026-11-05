"""Uji paritas /api/template/* Flask vs Rust di DB UJI (bukan produksi!).

Baca: files, download, config, email-config, style/content/aliases, variables metadata/preview.
Tulis (Flask dulu, keadaan dipulihkan, lalu Rust): config, email-config, style, content, aliases;
isi m_konfigurasi_laporan / m_email_config setelah skenario juga dibandingkan.

    python tests/paritas_template.py     (Flask :5000 & Rust :5001 dengan DB uji)
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta, minta_json  # noqa: E402
from paritas_tulis import OPERATOR, SUPER, VIEWER, db, pastikan_db_uji, token  # noqa: E402

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def sama(nama, path, method="GET", tok=None, badan=None, abaikan=()):
    sf, jf = minta_json(FLASK, path, method, tok, badan)
    sr, jr = minta_json(RUST, path, method, tok, badan)
    if sf != sr:
        return catat(nama, f"status {sf} vs {sr} | {str(jf)[:150]} | {str(jr)[:150]}")
    if sf == 500:
        return catat(nama, None)
    for k in abaikan:
        if isinstance(jf, dict):
            jf.pop(k, None), jr.pop(k, None)
    d = beda(jf, jr)
    catat(nama, d and f"[{sf}] {d}")


def baca():
    v, sup = token(VIEWER), token(SUPER)
    sama("files", "/api/template/files", tok=v)
    for k in ["lmkb__LMKB_KM88.xlsx", "bap__BAP_BAPB.docx", "BAP_BAPB.docx", "rekap__Rekap_SKSHHK.docx", "ngawur.xlsx"]:
        sf, tf, bf = minta(FLASK, f"/api/template/files/{k}/download", tok=v)
        sr, tr, br = minta(RUST, f"/api/template/files/{k}/download", tok=v)
        if sf != 200:  # Flask --debug mencetak JSON berindentasi: bandingkan isinya
            sama(f"download {k}", f"/api/template/files/{k}/download", tok=v)
            continue
        catat(f"download {k}", None if (sf, tf, bf) == (sr, tr, br) else f"{sf} {tf} {len(bf)} vs {sr} {tr} {len(br)}")
    sama("config", "/api/template/config", tok=v)
    sama("email-config viewer ditolak", "/api/template/email-config", tok=v)
    sama("email-config", "/api/template/email-config", tok=sup)
    for doc in ["lampiran_bapb", "rekap_penjualan", "bap_bastk", "bap_bapb", "rekap_skshhk", "ngawur"]:
        sama(f"style {doc}", f"/api/template/style/{doc}", tok=v)
        sama(f"content {doc}", f"/api/template/content/{doc}", tok=v)
    sama("aliases", "/api/template/aliases", tok=v)
    sama("variables/metadata", "/api/template/variables/metadata", tok=v)
    sama("variables/preview terbaru", "/api/template/variables/preview", tok=v)
    cur = db().cursor()
    cur.execute("SELECT no_ba FROM t_berita_acara ORDER BY id LIMIT 3")
    for (no,) in cur.fetchall():
        sama(f"variables/preview {no}", f"/api/template/variables/preview?no_ba={no}", tok=v)
    sama("variables/preview tak ada", "/api/template/variables/preview?no_ba=TIDAK-ADA", tok=v)
    # rute yang tetap di Flask harus diteruskan
    sama("generate (diteruskan, operator ditolak)", "/api/template/files/bap__BAP_BAPB.docx/generate", "POST", token(OPERATOR))
    sama("read-html (diteruskan)", "/api/template/files/bap__BAP_BAPB.docx/read-html", tok=v)


def tulis():
    c = db()
    cur = c.cursor()
    cur.execute("SELECT kunci, nilai, updated_at FROM m_konfigurasi_laporan")
    konf = cur.fetchall()
    cur.execute("SELECT * FROM m_email_config")
    email = cur.fetchall()
    cur.execute("SELECT column_name FROM information_schema.columns WHERE table_name='m_email_config' ORDER BY ordinal_position")
    kol_email = [r[0] for r in cur.fetchall()]

    def pulihkan():
        cur.execute("DELETE FROM m_konfigurasi_laporan WHERE kunci='custom_aliases'")
        for k, n, u in konf:
            cur.execute("""INSERT INTO m_konfigurasi_laporan(kunci, nilai, updated_at) VALUES (%s,%s,%s)
                           ON CONFLICT (kunci) DO UPDATE SET nilai=EXCLUDED.nilai, updated_at=EXCLUDED.updated_at""", (k, n, u))
        cur.execute("DELETE FROM m_email_config")
        for r in email:
            cur.execute(f"INSERT INTO m_email_config({','.join(kol_email)}) VALUES ({','.join(['%s'] * len(r))})", r)

    def isi():
        cur.execute("SELECT kunci, nilai FROM m_konfigurasi_laporan ORDER BY kunci")
        a = cur.fetchall()
        cur.execute("SELECT smtp_host, smtp_port, smtp_user, smtp_pass, from_name, from_email, use_tls, aktif, keterangan FROM m_email_config ORDER BY id")
        return a, cur.fetchall()

    sup, op = token(SUPER), token(OPERATOR)
    langkah = [
        ("config kosong", "/api/template/config", "PUT", sup, {}),
        ("config operator ditolak", "/api/template/config", "PUT", op, {"x": 1}),
        ("config ubah", "/api/template/config", "PUT", sup, {"style_bap_bapb": None, "tidak_ada": "x", "content_rekap_skshhk": 5}),
        ("style ubah", "/api/template/style/bap_bastk", "PUT", sup, {"z": 1, "a": {"y": 2.5, "b": [1.0, "é"]}, "font": "DIN"}),
        ("style kosong", "/api/template/style/bap_bastk", "PUT", sup, {}),
        ("style tak dikenal", "/api/template/style/ngawur", "PUT", sup, {"a": 1}),
        ("content ubah", "/api/template/content/rekap_penjualan", "PUT", sup, {"judul": "UJI \"kutip\"\n", "col_no": "No"}),
        ("content baca", "/api/template/content/rekap_penjualan", "GET", sup, None),
        ("aliases salah", "/api/template/aliases", "PUT", sup, {"1x": "a"}),
        ("aliases bukan dict", "/api/template/aliases", "PUT", sup, ["a"]),
        ("aliases simpan", "/api/template/aliases", "PUT", sup, {"zeta": "batang_d10", "alfa_1": "batang_d50_n + batang_d60_n"}),
        ("preview dengan alias", "/api/template/variables/preview", "GET", sup, None),
        ("aliases ekspresi", "/api/template/aliases", "PUT", sup,
         {"b": "a_tot * 2", "a_tot": "batang_d50_n + batang_d60_n + 1", "v": "volume_d30_n / 3", "t": "nama_tpk + ' X'", "u": "tak_ada"}),
        ("preview alias ekspresi", "/api/template/variables/preview", "GET", sup, None),
        ("aliases kosong", "/api/template/aliases", "PUT", sup, []),
        ("aliases baca", "/api/template/aliases", "GET", sup, None),
        ("email tanpa host", "/api/template/email-config", "PUT", sup, {"smtp_port": 587}),
        ("email ubah tanpa sandi", "/api/template/email-config", "PUT", sup,
         {"smtp_host": "smtp.uji", "smtp_port": "465", "smtp_user": "u", "from_email": "a@b.c", "use_tls": False, "keterangan": None}),
        ("email ubah dengan sandi", "/api/template/email-config", "PUT", sup,
         {"smtp_host": "smtp.uji2", "smtp_port": 25, "smtp_user": "u2", "from_email": "x@y.z", "smtp_pass": "rahasia", "from_name": "Uji"}),
        ("email baca", "/api/template/email-config", "GET", sup, None),
    ]

    def jalankan(base):
        return [minta_json(base, p, m, t, b) for _, p, m, t, b in langkah], isi()

    try:
        pulihkan()
        jf, isif = jalankan(FLASK)
        pulihkan()
        jr, isir = jalankan(RUST)
    finally:
        pulihkan()
    for (nama, *_), (sf, af), (sr, ar) in zip(langkah, jf, jr):
        if sf != sr:
            catat(f"tulis: {nama}", f"status {sf} vs {sr} | {str(af)[:150]} | {str(ar)[:150]}")
            continue
        if isinstance(af, dict):
            for k in ("updated_at", "id"):
                af.pop(k, None), ar.pop(k, None)
        d = beda(af, ar)
        catat(f"tulis: {nama}", d and f"[{sf}] {d}")
    catat("tulis: isi m_konfigurasi_laporan", None if isif[0] == isir[0] else
          next(f"{a} vs {b}" for a, b in zip(isif[0], isir[0]) if a != b))
    catat("tulis: isi m_email_config", None if isif[1] == isir[1] else f"{isif[1]} vs {isir[1]}")


def main():
    pastikan_db_uji()
    baca()
    tulis()
    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

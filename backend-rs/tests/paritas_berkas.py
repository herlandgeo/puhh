"""Uji paritas berkas admin + unduh Rekap SKSHHK, Flask vs Rust, di DB UJI.

Unggahan menulis ke backend/uploads: isi folder dan baris t_app_config terkait dicadangkan
lalu dipulihkan di akhir.

    python tests/paritas_berkas.py     (Flask :5000 & Rust :5001 dengan DB uji)
"""
import io
import json
import pathlib
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta, minta_json  # noqa: E402
from paritas_tulis import ADMIN, OPERATOR, SUPER, VIEWER, db, pastikan_db_uji, token  # noqa: E402

UPLOADS = pathlib.Path(__file__).resolve().parents[2] / "backend" / "uploads"
hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def unggah(base, path, tok, nama, isi, method="POST"):
    batas = uuid.uuid4().hex
    badan = (f"--{batas}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{nama}\"\r\n"
             f"Content-Type: application/octet-stream\r\n\r\n").encode() + isi + f"\r\n--{batas}--\r\n".encode()
    if nama is None:
        badan = f"--{batas}\r\nContent-Disposition: form-data; name=\"lain\"\r\n\r\nx\r\n--{batas}--\r\n".encode()
    req = urllib.request.Request(base + path, data=badan, method=method,
                                 headers={"Content-Type": f"multipart/form-data; boundary={batas}",
                                          "Authorization": f"Bearer {tok}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        b = e.read()
        try:
            return e.code, json.loads(b)
        except ValueError:
            return e.code, b[:100]


def isi_docx(b):
    from docx import Document
    d = Document(io.BytesIO(b))
    par = [p.text for p in d.paragraphs if p.text]
    tab = [[c.text for c in r.cells] for t in d.tables for r in t.rows]
    return par, tab


def main():
    pastikan_db_uji()
    v, op, adm, sup = token(VIEWER), token(OPERATOR), token(ADMIN), token(SUPER)
    cur = db().cursor()

    # ── Rekap SKSHHK .docx ──
    cur.execute("SELECT no_skshhk FROM t_penjualan WHERE no_skshhk IS NOT NULL GROUP BY no_skshhk ORDER BY MAX(id) DESC LIMIT 3")
    for (no,) in cur.fetchall():
        sf, tf, bf = minta(FLASK, f"/api/laporan/rekap-skshhk/{no}/download", tok=v)
        sr, tr, br = minta(RUST, f"/api/laporan/rekap-skshhk/{no}/download", tok=v)
        if (sf, tf) != (sr, tr):
            catat(f"rekap-skshhk {no}", f"{sf} {tf} vs {sr} {tr}")
            continue
        a, b = isi_docx(bf), isi_docx(br)
        catat(f"rekap-skshhk {no} (teks paragraf + sel tabel)", None if a == b else beda(list(a), list(b)))
    sf, jf = minta_json(FLASK, "/api/laporan/rekap-skshhk/TIDAK-ADA/download", tok=v)
    sr, jr = minta_json(RUST, "/api/laporan/rekap-skshhk/TIDAK-ADA/download", tok=v)
    catat("rekap-skshhk tak ada", None if (sf, jf) == (sr, jr) else f"{sf} {jf} vs {sr} {jr}")

    # ── berkas admin ──
    cadangan = pathlib.Path(tempfile.mkdtemp(prefix="uploads_"))
    if UPLOADS.exists():
        shutil.copytree(UPLOADS, cadangan / "u")
    cur.execute("SELECT key, value FROM t_app_config WHERE key IN ('landing_photo_url','landing_audio_url','rekap_ttd_signature')")
    konfig = cur.fetchall()

    def pulihkan():
        if UPLOADS.exists():
            shutil.rmtree(UPLOADS)
        if (cadangan / "u").exists():
            shutil.copytree(cadangan / "u", UPLOADS)
        else:
            UPLOADS.mkdir()
        cur.execute("DELETE FROM t_app_config WHERE key='rekap_ttd_signature'")
        for k, val in konfig:
            cur.execute("""INSERT INTO t_app_config(key, value) VALUES (%s,%s)
                           ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value""", (k, val))

    png = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                        "1f15c4890000000d49444154789c6360000002000100e2210bc30000000049454e44ae426082")
    langkah = [
        ("foto bukan superadmin", "/api/admin/landing-photo", adm, "a.png", png, "POST"),
        ("foto tanpa field", "/api/admin/landing-photo", sup, None, b"", "POST"),
        ("foto format salah", "/api/admin/landing-photo", sup, "a.txt", b"x", "POST"),
        ("foto png", "/api/admin/landing-photo", sup, "Foto.PNG", png, "POST"),
        ("audio format salah", "/api/admin/landing-audio", sup, "a.png", png, "POST"),
        ("audio mp3", "/api/admin/landing-audio", sup, "lagu.mp3", b"ID3uji", "POST"),
        ("ttd operator ditolak", "/api/admin/rekap-ttd-signature", op, "t.png", png, "POST"),
        ("ttd png", "/api/admin/rekap-ttd-signature", adm, "t.png", png, "POST"),
        ("ttd ganti jpg", "/api/admin/rekap-ttd-signature", adm, "t.jpg", b"\xff\xd8uji", "POST"),
    ]

    def jalankan(base):
        out = [unggah(base, p, t, n, i, m) for _, p, t, n, i, m in langkah]
        out.append(minta_json(base, "/api/admin/rekap-ttd-signature", "GET", v))
        files = sorted(f.name for f in UPLOADS.iterdir())
        sajian = [minta(base, f"/api/admin/uploads/{f}")[:2] for f in ("landing_photo.png", "rekap_ttd_signature.jpg", "tidak_ada.png")]
        sajian.append(minta(base, "/api/admin/uploads/..%2F.env")[0])
        out.append(minta_json(base, "/api/admin/rekap-ttd-signature", "DELETE", v))
        out.append(minta_json(base, "/api/admin/rekap-ttd-signature", "DELETE", adm))
        files_akhir = sorted(f.name for f in UPLOADS.iterdir())
        cur.execute("SELECT key, value FROM t_app_config WHERE key IN ('landing_photo_url','landing_audio_url','rekap_ttd_signature') ORDER BY key")
        return out, files, sajian, files_akhir, cur.fetchall()

    try:
        pulihkan()
        f = jalankan(FLASK)
        pulihkan()
        r = jalankan(RUST)
    finally:
        pulihkan()
        shutil.rmtree(cadangan, ignore_errors=True)

    nama = [n for n, *_ in langkah] + ["ttd baca", "ttd hapus viewer ditolak", "ttd hapus"]
    for n, (sf, af), (sr, ar) in zip(nama, f[0], r[0]):
        catat(f"admin: {n}", None if (sf, af) == (sr, ar) else f"{sf} {af} vs {sr} {ar}")
    catat("admin: isi folder uploads setelah unggah", None if f[1] == r[1] else f"{f[1]} vs {r[1]}")
    catat("admin: sajikan uploads (status, tipe)", None if f[2] == r[2] else f"{f[2]} vs {r[2]}")
    catat("admin: folder setelah hapus TTD", None if f[3] == r[3] else f"{f[3]} vs {r[3]}")
    catat("admin: t_app_config", None if f[4] == r[4] else f"{f[4]} vs {r[4]}")

    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

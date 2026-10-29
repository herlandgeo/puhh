"""Uji paritas Flask vs Rust: endpoint yang sama, token yang sama, JSON dibandingkan.

Hanya permintaan BACA (GET) + permintaan tulis TANPA token (pasti ditolak 401),
jadi aman dijalankan terhadap basis data mana pun.

Prasyarat: Flask di FLASK (bawaan :5000) dan Rust di RUST (bawaan :5001) sedang jalan
dengan JWT_SECRET_KEY yang sama.

    python tests/paritas.py            (dari backend-rs/, .env dibaca dari ../backend/.env)
"""
import datetime
import io
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request
import zipfile

from dotenv import load_dotenv
from flask import Flask
from flask_jwt_extended import JWTManager, create_access_token

load_dotenv(pathlib.Path(__file__).resolve().parents[2] / "backend" / ".env")
FLASK = os.environ.get("PARITAS_FLASK", "http://127.0.0.1:5000")
RUST = os.environ.get("PARITAS_RUST", "http://127.0.0.1:5001")

# Endpoint yang sudah dilayani Rust.
DIPORTING = [
    "/api/master/pembeli",
    "/api/master/blok",
    "/api/master/jenis",
    "/api/master/tarif-psdh",
    "/api/master/tarif-psdh?tahun=2025",
    "/api/master/luas-petak",
    "/api/master/tpk",
    "/api/master/tpn",
    "/api/master/kontraktor",
    "/api/master/dropdown",
    "/api/master/blok-terpakai",
    "/api/master/petugas",
    "/api/master/petugas?jenis=ganisph",
    "/api/master/lhc-petak",
    "/api/master/rencana-operasional",
    "/api/master/rencana-operasional?tahun=2026",
]
# Harus diteruskan Rust ke Flask apa adanya.
DITERUSKAN = ["/api/version", "/api/customer", "/api/master/tarif-psdh/template"]


def token(role, identitas="0"):
    app = Flask(__name__)
    app.config.update(JWT_SECRET_KEY=os.environ["JWT_SECRET_KEY"])
    JWTManager(app)
    with app.app_context():
        # identitas 0 = bukan akun nyata (cukup untuk membaca); uji tulis memakai id akun DB uji
        return create_access_token(identity=identitas, expires_delta=datetime.timedelta(minutes=5),
                                   additional_claims={"username": "paritas", "nama": "Uji Paritas",
                                                      "role": role})


def minta(base, path, method="GET", tok=None):
    req = urllib.request.Request(base + path, method=method,
                                 data=b"{}" if method != "GET" else None)
    if tok:
        req.add_header("Authorization", f"Bearer {tok}")
    if method != "GET":
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.headers.get("Content-Type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), e.read()


def minta_json(base, path, method="GET", tok=None, badan=None):
    """(status, JSON hasil parse | teks) dengan badan JSON opsional."""
    data = json.dumps(badan).encode() if badan is not None else (b"{}" if method != "GET" else None)
    req = urllib.request.Request(base + path, method=method, data=data)
    if tok:
        req.add_header("Authorization", f"Bearer {tok}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            status, b = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, b = e.code, e.read()
    try:
        return status, json.loads(b)
    except ValueError:
        return status, b.decode("utf-8", "replace")[:200]


def beda(a, b, jalur="$"):
    """Lokasi perbedaan pertama, atau None bila sama."""
    if type(a) is not type(b):
        # 1 vs 1.0: Python memisahkan int/float, JSON tidak
        if isinstance(a, (int, float)) and isinstance(b, (int, float)) and a == b:
            return None
        return f"{jalur}: tipe {type(a).__name__} {a!r:.80} vs {type(b).__name__} {b!r:.80}"
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if k not in a or k not in b:
                return f"{jalur}.{k}: hanya ada di {'Flask' if k in a else 'Rust'}"
            d = beda(a[k], b[k], f"{jalur}.{k}")
            if d:
                return d
        return None
    if isinstance(a, list):
        if len(a) != len(b):
            return f"{jalur}: panjang {len(a)} vs {len(b)}"
        for i, (x, y) in enumerate(zip(a, b)):
            d = beda(x, y, f"{jalur}[{i}]")
            if d:
                return d
        return None
    return None if a == b else f"{jalur}: {a!r:.80} vs {b!r:.80}"


def isi_zip(b):
    """Isi xlsx/docx tanpa docProps/core.xml (memuat cap waktu pembuatan)."""
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        return {n: z.read(n) for n in z.namelist() if n != "docProps/core.xml"}


def bandingkan(path, method="GET", tok=None, json_saja=True):
    sf, tf, bf = minta(FLASK, path, method, tok)
    sr, tr, br = minta(RUST, path, method, tok)
    if sf != sr:
        return f"status {sf} vs {sr}"
    if json_saja or "json" in tf:
        try:
            d = beda(json.loads(bf), json.loads(br))
        except ValueError:
            d = None if bf == br else "badan bukan JSON dan berbeda"
        return d and f"[{sf}] {d}"
    if bf == br:
        return None
    if tf != tr:
        return f"Content-Type {tf} vs {tr}"
    if bf[:2] == b"PK" and br[:2] == b"PK" and isi_zip(bf) == isi_zip(br):
        return None
    return f"badan berbeda ({len(bf)} vs {len(br)} byte)"


def main():
    viewer, industri = token("viewer"), token("industri")
    kasus = (
        [(f"GET {p}", lambda p=p: bandingkan(p, tok=viewer)) for p in DIPORTING]
        + [(f"GET {p} (industri)", lambda p=p: bandingkan(p, tok=industri)) for p in DIPORTING[:2]]
        + [(f"GET {p} (tanpa token)", lambda p=p: bandingkan(p)) for p in DIPORTING[:2]]
        + [(f"GET {p} [teruskan]", lambda p=p: bandingkan(p, tok=viewer, json_saja=False)) for p in DITERUSKAN]
        # metode belum diporting -> diteruskan; tanpa token Flask menolak 401 (tak menulis apa pun)
        + [("POST /api/master/blok [teruskan, tanpa token]", lambda: bandingkan("/api/master/blok", "POST"))]
    )
    gagal = 0
    for nama, f in kasus:
        hasil = f()
        print(("BEDA " if hasil else "ok   ") + nama + (f"\n     {hasil}" if hasil else ""))
        gagal += bool(hasil)
    print(f"\n{len(kasus) - gagal}/{len(kasus)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

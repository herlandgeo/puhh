"""Uji paritas GET /api/admin/backup (ZIP: csv/*.csv + SQLite .db + dump pg_dump), Flask vs Rust, DB UJI.

Hanya membaca. Isi CSV dibandingkan per byte, SQLite per tabel (skema + baris), dump hanya
ada/tidaknya (isi pg_dump memuat kunci \\restrict acak).

    python tests/paritas_backup.py     (Flask :5000 & Rust :5001 dengan DB uji)
"""
import io
import json
import pathlib
import sqlite3
import sys
import tempfile
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, minta  # noqa: E402
from paritas_tulis import ADMIN, OPERATOR, SUPER, VIEWER, pastikan_db_uji, token  # noqa: E402

# tabel yang bisa berubah oleh permintaan uji itu sendiri
BERUBAH = {"audit_log", "m_user"}
# tabel yang dipotong LIMIT tanpa ORDER BY: Flask sendiri mengembalikan potongan berbeda tiap panggilan
# (synchronized seqscan), jadi yang dibandingkan hanya judul kolom + jumlah baris
TERPOTONG = {"t_lhc": 10000, "audit_log": 5000}
hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def isi_sqlite(b):
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        f.write(b)
    c = sqlite3.connect(f.name)
    out = {}
    for (nama, sql) in c.execute("SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name"):
        out[nama] = (sql, c.execute(f'SELECT * FROM "{nama}"').fetchall())
    c.close()
    pathlib.Path(f.name).unlink()
    return out


def main():
    pastikan_db_uji()
    for nama, role in [("viewer", VIEWER), ("operator", OPERATOR), ("admin", ADMIN)]:
        sf, tf, bf = minta(FLASK, "/api/admin/backup", tok=token(role))
        sr, tr, br = minta(RUST, "/api/admin/backup", tok=token(role))
        sama = (sf, tf) == (sr, tr) and (sf == 200 or json.loads(bf) == json.loads(br))
        catat(f"izin {nama} ({sf})", None if sama else f"{sf} {tf} {bf[:120]} vs {sr} {tr} {br[:120]}")

    sup = token(SUPER)
    sf, tf, bf = minta(FLASK, "/api/admin/backup", tok=sup)
    sr, tr, br = minta(RUST, "/api/admin/backup", tok=sup)
    catat("status & tipe", None if (sf, tf) == (sr, tr) == (200, "application/zip") else f"{sf} {tf} vs {sr} {tr}")
    if sf != 200 or sr != 200:
        return selesai()
    zf, zr = zipfile.ZipFile(io.BytesIO(bf)), zipfile.ZipFile(io.BytesIO(br))
    nf, nr = zf.namelist(), zr.namelist()
    catat(f"daftar berkas ZIP ({len(nf)})", None if nf == nr else f"{nf} vs {nr}")

    for n in nf:
        if not n.startswith("csv/") or n not in nr:
            continue
        a, b = zf.read(n), zr.read(n)
        tabel = n[4:-4]
        la, lb = a.split(b"\r\n"), b.split(b"\r\n")
        if tabel in TERPOTONG and len(la) - 2 >= TERPOTONG[tabel]:
            catat(n + " [terpotong: judul + jumlah baris]",
                  None if (la[0], len(la)) == (lb[0], len(lb)) else f"{la[0][:80]} {len(la)} vs {lb[0][:80]} {len(lb)}")
            continue
        if a != b:
            la, lb = a.decode().split("\r\n"), b.decode().split("\r\n")
            i = next((i for i, (x, y) in enumerate(zip(la, lb)) if x != y), min(len(la), len(lb)))
            d = f"baris {i}: {la[i][:200] if i < len(la) else '-'!r}\n     vs        {lb[i][:200] if i < len(lb) else '-'!r}"
            catat(n + (" [berubah oleh uji]" if tabel in BERUBAH else ""), None if tabel in BERUBAH else d)
        else:
            catat(n, None)

    dbf = [n for n in nf if n.endswith(".db")]
    dbr = [n for n in nr if n.endswith(".db")]
    if dbf and dbr:
        a, b = isi_sqlite(zf.read(dbf[0])), isi_sqlite(zr.read(dbr[0]))
        catat("SQLite: daftar tabel", None if list(a) == list(b) else f"{list(a)} vs {list(b)}")
        for t in a:
            if t in TERPOTONG and len(a[t][1]) >= TERPOTONG[t]:
                catat(f"SQLite: {t} [terpotong: skema + jumlah baris]",
                      None if (a[t][0], len(a[t][1])) == (b[t][0], len(b[t][1])) else "beda")
            elif t in b and t not in BERUBAH:
                catat(f"SQLite: {t} ({len(a[t][1])} baris)", None if a[t] == b[t] else
                      f"skema {a[t][0] == b[t][0]}, baris {len(a[t][1])} vs {len(b[t][1])}")
    catat("dump SQL ada/tidak", None if any(n.endswith(".sql") for n in nf) == any(n.endswith(".sql") for n in nr)
          else f"{nf} vs {nr}")
    selesai()


def selesai():
    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

"""Paritas POST /api/gis/parse-shp (Flask pyshp vs Rust), DB UJI.

Berkas .shp sintetis dibangkitkan pyshp. Dibandingkan: status + jawaban JSON (tanpa `id`) dan
teks `t_gis_layers.geojson` yang tersimpan (harus sama persis dengan json.dumps Python).
Layer yang dibuat dihapus lagi.

    python tests/paritas_shp.py      (dari folder backend-rs)
"""
import io
import json
import struct
import sys
import urllib.error
import urllib.request
import uuid

import shapefile

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, token  # noqa: E402
from paritas_tulis import URL, pastikan_db_uji  # noqa: E402

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def tulis(isi_fn, jenis):
    shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
    w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=jenis)
    w.field("NAMA", "C")
    isi_fn(w)
    w.close()
    return shp.getvalue()


def kotak(x, y, s, cw=True):
    r = [(x, y), (x, y + s), (x + s, y + s), (x + s, y), (x, y)]
    return r if cw else list(reversed(r))


def kasus():
    k = []

    def rec(w, n=1):
        for _ in range(n):
            w.record("a")

    def titik(w):
        w.point(117.123456789, -0.5); w.point(0.00001, 1e-7); w.null(); rec(w, 3)
    k.append(("titik", tulis(titik, shapefile.POINT)))

    def titikz(w):
        w.pointz(117.1, -0.5, 30.5); rec(w)
    k.append(("titik Z", tulis(titikz, shapefile.POINTZ)))

    def multi(w):
        w.multipoint([(1, 2), (3.5, 4.25)]); rec(w)
    k.append(("multititik", tulis(multi, shapefile.MULTIPOINT)))

    def garis(w):
        w.line([[(0, 0), (1, 1), (2, 0.5)]]); w.line([[(0, 0), (1, 1)], [(5, 5), (6, 7), (8, 8)]]); rec(w, 2)
    k.append(("garis", tulis(garis, shapefile.POLYLINE)))

    def garism(w):
        w.linem([[(0, 0, 1), (1, 1, 2)]]); rec(w)
    k.append(("garis M", tulis(garism, shapefile.POLYLINEM)))

    def poli(w):
        w.poly([kotak(0, 0, 10)])                                         # tunggal
        w.poly([kotak(0, 0, 10), kotak(2, 2, 2, cw=False)])                # berlubang
        w.poly([kotak(0, 0, 10), kotak(20, 0, 10), kotak(2, 2, 2, cw=False), kotak(22, 2, 3, cw=False)])  # multi
        # lubang bersarang: luar besar, lubang, luar kecil di dalam lubang, lubang di luar kecil
        w.poly([kotak(0, 0, 100), kotak(10, 10, 80, cw=False), kotak(20, 20, 60), kotak(30, 30, 10, cw=False)])
        w.poly([kotak(0, 0, 10), kotak(20, 0, 10), kotak(50, 50, 5, cw=False)])  # lubang yatim
        w.poly([kotak(0, 0, 10, cw=False), kotak(20, 0, 3, cw=False)])     # lubang saja
        w.poly([[(117.0123, -0.511), (117.0124, -0.512), (117.0129, -0.513), (117.0123, -0.511)]])
        rec(w, 7)
    k.append(("poligon", tulis(poli, shapefile.POLYGON)))

    def poliz(w):
        w.polyz([[(0, 0, 1), (0, 5, 1), (5, 5, 1), (5, 0, 1), (0, 0, 1)]]); rec(w)
    k.append(("poligon Z", tulis(poliz, shapefile.POLYGONZ)))

    def multipatch(w):
        w.multipatch([[(0, 0, 0), (0, 1, 0), (1, 1, 0), (0, 0, 0)]], partTypes=[shapefile.TRIANGLE_STRIP]); rec(w)
    k.append(("multipatch (dilewati)", tulis(multipatch, shapefile.MULTIPATCH)))

    asli = k[5][1]  # poligon
    k.append(("terpotong", asli[:len(asli) - 37]))
    k.append(("hanya header", asli[:100]))
    k.append(("kosong", b""))
    k.append(("bukan shp", b"bukan berkas shapefile sama sekali" * 4))
    # rekaman rusak: panjang negatif tak ada, tapi panjang rekaman lebih pendek dari isinya
    rusak = bytearray(asli)
    struct.pack_into(">i", rusak, 104, 2)
    k.append(("panjang rekaman salah", bytes(rusak)))
    return k


def kirim(base, tok, isi, nama_berkas="uji.shp", nama=None, field="file"):
    batas = uuid.uuid4().hex
    bagian = b""
    if nama is not None:
        bagian += (f"--{batas}\r\nContent-Disposition: form-data; name=\"name\"\r\n\r\n{nama}\r\n").encode()
    if field:
        bagian += (f"--{batas}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{nama_berkas}\"\r\n"
                   "Content-Type: application/octet-stream\r\n\r\n").encode() + isi + b"\r\n"
    bagian += f"--{batas}--\r\n".encode()
    req = urllib.request.Request(base + "/api/gis/parse-shp", data=bagian, method="POST",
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
            return e.code, b[:120]


def main():
    pastikan_db_uji()
    import psycopg2
    c = psycopg2.connect(URL)
    c.autocommit = True
    cur = c.cursor()
    cur.execute("SELECT id FROM m_user WHERE role='operator' AND status='Aktif' ORDER BY id LIMIT 1")
    op = token("operator", identitas=str(cur.fetchone()[0]))
    dibuat = []
    try:
        for nama, isi in kasus():
            (sf, jf), (sr, jr) = kirim(FLASK, op, isi), kirim(RUST, op, isi)
            if sf == sr == 200:
                idf, idr = jf.pop("id"), jr.pop("id")
                dibuat += [idf, idr]
                cur.execute("SELECT id, name, geojson, style::text FROM t_gis_layers WHERE id IN (%s,%s) ORDER BY id", (idf, idr))
                (_, nf, gf, stf), (_, nr, gr, str_) = cur.fetchall()
                d = None if jf == jr else f"jawaban: {str(jf)[:300]} | {str(jr)[:300]}"
                if not d and (nf, gf, stf) != (nr, gr, str_):
                    i = next((i for i, (x, y) in enumerate(zip(gf, gr)) if x != y), min(len(gf), len(gr)))
                    d = f"tersimpan: {nf!r}/{nr!r} gaya {stf == str_} geojson[{i}] …{gf[max(0, i - 80):i + 80]!r} vs …{gr[max(0, i - 80):i + 80]!r}"
                catat(f"{nama} ({jf.get('count')} fitur)", d)
            elif sf == sr and sf == 400 and str(jf.get("error", "")).startswith("Gagal membaca SHP") and str(jr.get("error", "")).startswith("Gagal membaca SHP"):
                # pesan rinci berasal dari pustaka masing-masing (struct.error vs Rust)
                catat(f"{nama} [400 Gagal membaca SHP]", None)
                print(f"     F: {jf['error'][:90]}\n     R: {jr['error'][:90]}")
            else:
                catat(f"{nama} [{sf}/{sr}]", None if (sf, jf) == (sr, jr) else f"{sf} {jf} vs {sr} {jr}")
        # nama layer, berkas hilang, hak akses
        isi = kasus()[0][1]
        for label, kw in [("nama dari form", {"nama": "  Batas Blok.shp "}), ("nama dari berkas", {"nama_berkas": "Petak A.shp"}),
                          ("nama kosong", {"nama_berkas": ".shp", "nama": ""})]:
            (sf, jf), (sr, jr) = kirim(FLASK, op, isi, **kw), kirim(RUST, op, isi, **kw)
            dibuat += [jf.get("id"), jr.get("id")]
            cur.execute("SELECT name FROM t_gis_layers WHERE id IN (%s,%s) ORDER BY id", (jf.get("id"), jr.get("id")))
            nm = [r[0] for r in cur.fetchall()]
            catat(f"{label}: {nm}", None if len(nm) == 2 and nm[0] == nm[1] else f"{nm}")
        for label, base_kw, tok in [("tanpa berkas", {"field": None}, op), ("viewer ditolak", {}, token("viewer"))]:
            a, b = kirim(FLASK, tok, isi, **base_kw), kirim(RUST, tok, isi, **base_kw)
            catat(f"{label} [{a[0]}]", None if a == b else f"{a} vs {b}")
    finally:
        ids = [i for i in dibuat if i]
        if ids:
            cur.execute("DELETE FROM t_gis_layers WHERE id = ANY(%s)", (ids,))
    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

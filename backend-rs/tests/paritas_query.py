"""Uji paritas query editor superadmin (/api/admin/query + /query/export), Flask vs Rust, DB UJI.

Semua kueri hanya membaca (transaksi READ ONLY di kedua server).

    python tests/paritas_query.py      (Flask :5000 & Rust :5001 dengan DB uji)
    PARITAS_LAMBAT=1 ...               ikut menguji batas waktu 15 detik
"""
import io
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta_json  # noqa: E402
from paritas_tulis import ADMIN, SUPER, pastikan_db_uji, token  # noqa: E402

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def unduh(base, tok, badan):
    req = urllib.request.Request(base + "/api/admin/query/export", method="POST",
                                 data=json.dumps(badan).encode(),
                                 headers={"Content-Type": "application/json", "Authorization": f"Bearer {tok}"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.headers.get("Content-Type", ""), r.headers.get("Content-Disposition", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", ""), "", e.read()


def isi_xlsx(b):
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(b))
    ws = wb.active
    return ws.title, [[c.value for c in r] for r in ws.iter_rows()], \
        lebar(ws)


def lebar(ws):
    """Lebar per kolom; rentang <col min..max> diuraikan (rust_xlsxwriter menggabungkan kolom berlebar
    sama) dan dibulatkan ke bawah (rust_xlsxwriter menyimpan +0,71 = padding Excel)."""
    out = {}
    for d in ws.column_dimensions.values():
        if d.min and d.width:
            for i in range(d.min, d.max + 1):
                out[i] = int(d.width)
    return out


KUERI = [
    "SELECT * FROM t_lhc ORDER BY id",
    "SELECT * FROM t_penjualan ORDER BY id DESC",
    "select * from t_lhp_batang order by id limit 25;",
    "SELECT id, username, role, last_seen, status FROM m_user ORDER BY id",
    # baris audit yang ditulis uji ini sendiri disaring (tabel 'api' = jejak permintaan)
    "SELECT * FROM audit_log WHERE tabel <> 'api' ORDER BY id DESC LIMIT 30",
    "SELECT 1 AS a, 1.50 AS b, 2.5::float8 AS c, true AS d, NULL AS e, 'x,y\"z' AS f, CURRENT_DATE - CURRENT_DATE AS g",
    "SELECT DATE '2026-01-02' AS tgl, TIMESTAMP '2026-01-02 03:04:05.5' AS ts, TIMESTAMPTZ '2026-01-02 03:04:05+07' AS tz",
    "SELECT DATE '2026-01-02' AS tgl, TIMESTAMP '2026-01-02 03:04:05' AS ts, id FROM t_lhc ORDER BY id LIMIT 5",
    "SELECT 1 AS x, 2 AS x",
    "SELECT jsonb_build_object('a', 1, 'b', ARRAY[1,2]) AS j, ARRAY['a','b'] AS arr",
    "SELECT kode_blok, COUNT(*) AS n, SUM(volume_m3) AS vol FROM t_lhc_pengukuran GROUP BY kode_blok ORDER BY 1",
    "SELECT * FROM t_lhc WHERE id < 0",
    "SELECT nama FROM m_customer WHERE nama LIKE '%%ITCI%%' ORDER BY 1",
    "SELECT ''::text AS kosong",
]

GALAT = [
    {"sql": ""},
    {},
    {"sql": "   ;  "},
    {"sql": "WITH x AS (SELECT 1) SELECT * FROM x"},
    {"sql": "SELECT 1; SELECT 2"},
    {"sql": "SELECT * FROM t_lhc INTO tmp"},
    {"sql": "SELECT pg_sleep(1)"},
    {"sql": "SELECT nextval('t_lhc_id_seq')"},
    {"sql": "SELECT * FROM tabel_tidak_ada"},
    {"sql": "SELECT kolom_salah FROM t_lhc"},
    {"sql": "SELECT 1/0"},
    {"sql": "SELECT 1", "limit": "abc"},
    {"sql": "SELECT 1", "limit": None},
    {"sql": "SELECT * FROM t_lhc ORDER BY id", "limit": "3"},
    {"sql": "SELECT * FROM t_lhc ORDER BY id", "limit": 0},
    {"sql": "SELECT * FROM t_lhc ORDER BY id", "limit": 2.9},
    {"sql": "SELECT * FROM t_lhc ORDER BY id", "limit": 999999},
    {"sql": None},
]


def main():
    pastikan_db_uji()
    sup, adm = token(SUPER), token(ADMIN)

    for b in [{"sql": "SELECT 1"}]:
        sf, jf = minta_json(FLASK, "/api/admin/query", "POST", adm, b)
        sr, jr = minta_json(RUST, "/api/admin/query", "POST", adm, b)
        catat("query admin ditolak", None if (sf, jf) == (sr, jr) else f"{sf} {jf} vs {sr} {jr}")

    for q in KUERI + [b for b in GALAT]:
        badan = q if isinstance(q, dict) else {"sql": q}
        sf, jf = minta_json(FLASK, "/api/admin/query", "POST", sup, badan)
        sr, jr = minta_json(RUST, "/api/admin/query", "POST", sup, badan)
        nama = f"query {json.dumps(badan)[:90]}"
        d = f"status {sf} vs {sr}: {str(jf)[:150]} | {str(jr)[:150]}" if sf != sr else beda(jf, jr)
        catat(nama, d)

    if os.environ.get("PARITAS_LAMBAT") == "1":
        badan = {"sql": "SELECT count(*) FROM generate_series(1, 3000000000)"}
        a = minta_json(FLASK, "/api/admin/query", "POST", sup, badan)
        b = minta_json(RUST, "/api/admin/query", "POST", sup, badan)
        catat("query batas waktu", None if a == b else f"{a} vs {b}")

    for q in KUERI + ["SELECT * FROM t_lhc ORDER BY id", "SELECT 1 FROM t_lhc WHERE false"]:
        for fmt in ("csv", "xlsx"):
            badan = {"sql": q, "format": fmt, "limit": 300}
            f, r = unduh(FLASK, sup, badan), unduh(RUST, sup, badan)
            nama = f"ekspor {fmt} {q[:70]}"
            if fmt == "xlsx" and f[0] == 500 and r[0] == 200 and r[3][:2] == b"PK":
                # openpyxl menolak datetime ber-zona waktu & dict/list → Flask 500; Rust tetap menulis berkas
                catat(nama + " [Flask 500, Rust menulis berkas: disengaja]", None)
                continue
            if f[0] != r[0]:
                catat(nama, f"status {f[0]} vs {r[0]}: {f[3][:150]} | {r[3][:150]}")
                continue
            if f[0] != 200:
                catat(nama, None if json.loads(f[3]) == json.loads(r[3]) else f"{f[3][:150]} vs {r[3][:150]}")
                continue
            if fmt == "csv":
                d = None if (f[1], f[2], f[3]) == (r[1], r[2], r[3]) else \
                    f"{f[1]}|{f[2]} vs {r[1]}|{r[2]}\n     {f[3][:300]!r}\n     {r[3][:300]!r}"
            else:
                a, b = isi_xlsx(f[3]), isi_xlsx(r[3])
                d = None if (f[1], a) == (r[1], b) else beda([f[1], list(a)], [r[1], list(b)])
            catat(nama, d)

    for badan in GALAT[:3] + [{"sql": "SELECT * FROM tabel_tidak_ada", "format": "csv"}]:
        f, r = unduh(FLASK, sup, badan), unduh(RUST, sup, badan)
        catat(f"ekspor galat {json.dumps(badan)[:70]}",
              None if (f[0], f[3]) == (r[0], r[3]) or (f[0] == r[0] and json.loads(f[3]) == json.loads(r[3]))
              else f"{f[0]} {f[3][:150]} vs {r[0]} {r[3][:150]}")

    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

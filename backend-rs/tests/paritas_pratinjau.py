"""Paritas pratinjau HTML: Flask vs Rust untuk `/api/preview?target=...` dan pratinjau BAP.

Kasus diambil dari SEMUA unduhan di paritas_xlsx.py (fungsi `uji` di sana diganti pembanding
pratinjau, jadi data sementara Portal Industri ikut terpakai), ditambah unduhan .docx dan
pratinjau BAP / BAP olahan. Flask mengambil berkas sumber dari Rust (SIPUHH_RS_URL), jadi
masukan kedua renderer sama; yang dibandingkan = HTML persis.

Beda yang disengaja (dilaporkan, bukan gagal):
  · gambar di drawing yang tak terbaca openpyxl (Flask membuangnya, Rust menampilkannya).

    python tests/paritas_pratinjau.py          (dari folder backend-rs)
    PRATINJAU_SIMPAN=dir  → simpan pasangan HTML yang berbeda untuk diperiksa
"""
import os
import re
import sys
import urllib.parse

sys.path.insert(0, "tests")
import paritas_xlsx as PX  # noqa: E402
from paritas import FLASK, RUST, minta_json, token  # noqa: E402
from paritas_tulis import pastikan_db_uji  # noqa: E402

hitung = {"sama": 0, "beda": 0, "disengaja": 0}
SIMPAN = os.environ.get("PRATINJAU_SIMPAN")
RE_IMG = re.compile(r'<img src="data:image/[^"]+" style="position:absolute;[^"]*">')


def bandingkan(nama, path, tok):
    sf, tf, _, bf = PX.unduh(FLASK, path, tok)
    sr, tr, _, br = PX.unduh(RUST, path, tok)
    label = f"{nama} [{path[:90]}]"
    if sf != sr:
        hitung["beda"] += 1
        print(f"BEDA {label}: status {sf} vs {sr}\n     {bf[:200]!r}\n     {br[:200]!r}")
        return False
    if bf == br:
        hitung["sama"] += 1
        print(f"ok   {label} ({sf}, {len(bf)} byte)")
        return True
    if sf != 200:
        # galat JSON: bandingkan isinya
        import json
        try:
            sama = json.loads(bf) == json.loads(br)
        except ValueError:
            sama = False
        hitung["sama" if sama else "beda"] += 1
        print(("ok   " if sama else "BEDA ") + f"{label} [{sf}]" + ("" if sama else f"\n     {bf[:200]!r}\n     {br[:200]!r}"))
        return sama
    a, b = bf.decode("utf-8", "replace"), br.decode("utf-8", "replace")
    # Lampiran BAP: Flask menyalin gaya baris judul dari templat yang dibaca openpyxl, yang
    # memindahkan garis bawah ganda C31/J31 ke sel gabung C30/J30 (_get_borders) -> garis ganda
    # membelah judul "Jenis Kayu"/"Keterangan". Unduhan Rust tidak (sesuai templat) = disengaja.
    # sel kosong di bawahnya: Flask menyalin gaya MergedCell openpyxl (tanpa perataan) — perataan
    # pada sel kosong tak berpengaruh ke tampilan
    def tanpa_garis_judul(h):
        h = re.sub(r'(<td[^>]*style="[^"]*?);border-bottom:2px solid #000([^"]*">(?:Jenis Kayu|Keterangan)</td>)',
                   lambda m: m.group(1) + m.group(2), h)
        return re.sub(r'(<td style="[^"]*?font-weight:700);text-align:(?:left|center);vertical-align:middle(;[^"]*border-bottom:2px solid #000[^"]*">&nbsp;</td>)',
                      lambda m: m.group(1) + m.group(2), h)
    if "/bap/" in path and "/preview" in path and tanpa_garis_judul(a) == tanpa_garis_judul(b):
        hitung["disengaja"] += 1
        print(f"ok*  {label} (garis ganda judul ringkasan Lampiran: kekhasan openpyxl di Flask)")
        return True
    # gambar yang hanya ada di Rust (openpyxl membuangnya) = disengaja
    if RE_IMG.sub("", a) == RE_IMG.sub("", b) and len(RE_IMG.findall(b)) > len(RE_IMG.findall(a)):
        hitung["disengaja"] += 1
        print(f"ok*  {label} (Rust menampilkan {len(RE_IMG.findall(b)) - len(RE_IMG.findall(a))} gambar yang dibuang openpyxl)")
        return True
    hitung["beda"] += 1
    i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    print(f"BEDA {label}: {len(a)} vs {len(b)} karakter, pertama di {i}\n     F …{a[max(0, i - 150):i + 150]!r}\n     R …{b[max(0, i - 150):i + 150]!r}")
    if SIMPAN:
        os.makedirs(SIMPAN, exist_ok=True)
        dasar = re.sub(r"[^\w.-]+", "_", nama)[:60]
        open(os.path.join(SIMPAN, dasar + ".flask.html"), "w", encoding="utf-8").write(a)
        open(os.path.join(SIMPAN, dasar + ".rust.html"), "w", encoding="utf-8").write(b)
    return False


def uji_pratinjau(nama, path, tok):
    return bandingkan(nama, "/api/preview?target=" + urllib.parse.quote(path, safe=""), tok)


def main():
    pastikan_db_uji()
    PX.uji = uji_pratinjau
    try:
        PX.main()
    except SystemExit:
        pass

    v, ind = token("viewer"), token("industri")
    # .docx lewat /api/preview
    cur = __import__("psycopg2").connect(__import__("paritas_tulis").URL).cursor()
    cur.execute("SELECT no_ba FROM t_berita_acara WHERE jenis_ba <> 'BASTK_OLAHAN' ORDER BY id DESC LIMIT 4")
    bap = [r[0] for r in cur.fetchall()]
    cur.execute("SELECT no_skshhk FROM t_penjualan WHERE no_skshhk IS NOT NULL GROUP BY 1 ORDER BY MAX(id) DESC LIMIT 2")
    sk = [r[0] for r in cur.fetchall()]
    docx = [("rekap skshhk", f"/api/laporan/rekap-skshhk/{s}/download") for s in sk]
    for b in bap:
        q = urllib.parse.quote(b, safe="")
        docx += [(f"bastk {b}", f"/api/laporan/bap/{q}/download"), (f"bapb {b}", f"/api/laporan/bap/{q}/bapb"),
                 (f"lampiran {b}", f"/api/laporan/bap/{q}/lampiran")]
    docx += [("lmkb surat", "/api/laporan/lmkb/surat-download?tahun=2026&bulan=8"),
             ("lmkb docx", "/api/laporan/lmkb/download?tahun=2026&bulan=8&format=docx")]
    for nama, path in docx:
        uji_pratinjau(nama, path, v)
    for nama, path in [("ind lmkb surat", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=surat"),
                       ("ind lmkb kb", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=kb"),
                       ("ind lmhhok april", "/api/industri/lmkb/download?tahun=2026&bulan=4&jenis=hhok"),
                       ("ind bast", "/api/industri/bap-olahan/09-BAO-08102026/download"),
                       ("ind bapb", "/api/industri/bap-olahan/09-BAO-08102026/bapb")]:
        uji_pratinjau(nama, path, ind)
    # galat & keamanan
    for nama, path in [("target luar", "/api/preview?target=" + urllib.parse.quote("http://x/api/a", safe="")),
                       ("target bukan api", "/api/preview?target=/etc"), ("target rekursif", "/api/preview?target=/api/preview"),
                       ("sumber 404", "/api/preview?target=" + urllib.parse.quote("/api/laporan/bap/TIDAK-ADA/download", safe="")),
                       ("json bukan berkas", "/api/preview?target=/api/master/jenis")]:
        bandingkan(nama, path, v)
    # pratinjau BAP & BAP olahan
    for b in bap + ["TIDAK-ADA"]:
        bandingkan(f"bap preview {b}", f"/api/laporan/bap/{urllib.parse.quote(b, safe='')}/preview", v)
    for b in ["09-BAO-08102026", "08-BAO-01102026", "TIDAK-ADA"]:
        bandingkan(f"bap olahan preview {b}", f"/api/industri/bap-olahan/{b}/preview", ind)
    bandingkan("bap olahan preview viewer", "/api/industri/bap-olahan/09-BAO-08102026/preview", v)

    print(f"\nsama {hitung['sama']} · disengaja {hitung['disengaja']} · BEDA {hitung['beda']}")
    sys.exit(1 if hitung["beda"] else 0)


if __name__ == "__main__":
    main()

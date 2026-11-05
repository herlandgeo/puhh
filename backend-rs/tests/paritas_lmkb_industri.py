"""Paritas GET /api/industri/lmkb/download (kb · hhok · tpko · surat), Flask vs Rust, DB UJI.

Memakai `ringkas`/`beda` dari paritas_xlsx.py (nilai, format, font, merge, tata letak) dan menambah
perataan + miring per sel (kolom KET: kiri, tengah, indent 1, shrinkToFit, 8 pt miring).

    python tests/paritas_lmkb_industri.py     (dari folder backend-rs)
"""
import io
import sys

import openpyxl

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, token  # noqa: E402
from paritas_tulis import pastikan_db_uji  # noqa: E402
import paritas_xlsx  # noqa: E402
from paritas_xlsx import unduh, uji  # noqa: E402

# Templat LMHHOK sheet "4" memuat logo yang tak terbaca openpyxl (hdphoto/drawing): Flask
# kehilangan logonya, Rust mempertahankannya. Disengaja; jumlah gambar sheet itu tidak dibandingkan.
_ringkas_asli = paritas_xlsx.ringkas


def _ringkas(wb):
    out = _ringkas_asli(wb)
    if "4" in out and out["4"]["gambar"] in (0, 4):
        out["4"]["gambar"] = "abaikan"
    return out


paritas_xlsx.ringkas = _ringkas


def rata(wb):
    out = {}
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if c.value is None:
                    continue
                a = c.alignment
                out[f"{ws.title}!{c.coordinate}"] = (a.horizontal, a.vertical, bool(a.shrink_to_fit), a.indent or 0,
                                                     bool(a.wrap_text), bool(c.font.i), c.font.sz)
    return out


def main():
    pastikan_db_uji()
    ok = True
    tok_ind, tok_sup = token("industri"), token("superadmin")
    kasus = []
    for bulan in (1, 4, 7, 8, 10, 11):
        for jenis in ("kb", "hhok", "tpko"):
            kasus.append((f"{jenis} 2026-{bulan:02d}", f"/api/industri/lmkb/download?tahun=2026&bulan={bulan}&jenis={jenis}"))
    kasus += [
        ("kb ttd", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=kb&ttd_ganis_id=5&ttd_kasie_id=7"),
        ("hhok ttd", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=hhok&ttd_ganis_id=5&ttd_ganis2_id=3&ttd_kasie_id=7"),
        ("tpko ttd", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=TPKO&ttd_ganis_id=5&ttd_ganis2_id=3&ttd_kasie_id=7"),
        ("kb ttd salah", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=kb&ttd_ganis_id=abc&ttd_kasie_id="),
        ("kb ttd tak ada", "/api/industri/lmkb/download?tahun=2026&bulan=8&ttd_ganis_id=999999"),
        ("kb kosong 2030", "/api/industri/lmkb/download?tahun=2030&bulan=1&jenis=kb"),
        ("kb Desember 2025", "/api/industri/lmkb/download?tahun=2025&bulan=12"),
        ("surat 2026-08", "/api/industri/lmkb/download?tahun=2026&bulan=8&jenis=surat"),
        ("surat 2025-02", "/api/industri/lmkb/download?tahun=2025&bulan=2&jenis=surat"),
        ("bulan 13", "/api/industri/lmkb/download?tahun=2026&bulan=13"),
        ("bulan 0", "/api/industri/lmkb/download?tahun=2026&bulan=0&jenis=hhok"),
        ("tahun salah", "/api/industri/lmkb/download?tahun=abc&bulan=1"),
        ("jenis salah", "/api/industri/lmkb/download?tahun=2026&bulan=1&jenis=x"),
        ("bawaan", "/api/industri/lmkb/download"),
    ]
    for nama, path in kasus:
        ok &= uji(nama, path, tok_ind)
        sf, _, df, bf = unduh(FLASK, path, tok_ind)
        sr, _, dr, br = unduh(RUST, path, tok_ind)
        if sf == sr == 200 and ".xlsx" in (df or ""):
            a, b = rata(openpyxl.load_workbook(io.BytesIO(bf))), rata(openpyxl.load_workbook(io.BytesIO(br)))
            d = [f"{k}: {a.get(k)} vs {b.get(k)}" for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]
            for x in d[:15]:
                print("   BEDA rata", x)
            ok &= not d
        elif sf == sr and sf != 200:
            ok &= bf.strip() == br.strip() or bf.decode(errors="replace")[:200] == br.decode(errors="replace")[:200]
            if bf.strip() != br.strip():
                print(f"   badan galat: {bf[:150]!r} vs {br[:150]!r}")

    # penjaga role: akun internal ditolak, superadmin juga (bukan industri)
    for nama, tok in (("viewer", token("viewer")), ("superadmin", tok_sup)):
        sf, _, _, bf = unduh(FLASK, "/api/industri/lmkb/download", tok)
        sr, _, _, br = unduh(RUST, "/api/industri/lmkb/download", tok)
        sama = sf == sr and (sf == 200 or bf.strip() == br.strip())
        print(f"== role {nama}: {sf} vs {sr} {'sama' if sama else f'BEDA {bf[:120]!r} vs {br[:120]!r}'}")
        ok &= sama
    print("\nSEMUA SAMA" if ok else "\nADA BEDA")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()

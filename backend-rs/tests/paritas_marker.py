"""Paritas templat: POST /api/template/files/<k>/upload dan /convert-markers (Flask vs Rust).

Dokumen uji dibangkitkan python-docx; berkas templat asli dicadangkan lalu dipulihkan.
Dibandingkan: status + jawaban JSON, dan isi berkas hasil (tiap part XML dalam bentuk kanonik C14N,
part lain per byte).

    python tests/paritas_marker.py      (dari folder backend-rs)
"""
import copy
import io
import json
import pathlib
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
import uuid
import zipfile
from xml.etree.ElementTree import canonicalize

import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, token  # noqa: E402
from paritas_tulis import pastikan_db_uji  # noqa: E402

TEMPLAT = pathlib.Path(__file__).resolve().parents[2] / "backend" / "templates"
KUNCI = "bap/BAP_BASTK.docx"
hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def runs(p, *bagian, bold_pertama=True):
    for i, t in enumerate(bagian):
        r = p.add_run(t)
        if i == 0 and bold_pertama:
            r.bold = True


def dokumen(varian):
    d = docx.Document()
    p = d.add_paragraph()
    runs(p, "Nomor: [NOMOR", "_BA] tgl ", "[TANGGAL]", " / [@alias_saya] [NOMOR_BA_FULL]")
    p = d.add_paragraph()
    r = p.add_run("  Hari [HARI]\tke ")
    r.add_break()
    p.add_run("[PO] dan [PO_PERJANJIAN] [TIDAK_DIKENAL]  ")
    d.add_paragraph("Tanpa marker sama sekali")
    d.add_paragraph("")
    t = d.add_table(rows=3, cols=4)
    t.cell(0, 0).text = "No"
    t.cell(0, 1).text = "[PEMBELI]"
    t.cell(1, 0).text = "[B_NO]"
    t.cell(1, 1).text = "[B_BAR"
    t.cell(1, 1).paragraphs[0].add_run("CODE] & <x>")
    t.cell(1, 2).text = "[B_VOLUME]"
    # sel terakhir baris loop tanpa run
    t.cell(2, 0).merge(t.cell(2, 1)).text = "[TOTAL_BATANG]"     # gridSpan
    if varian == "vmerge":
        t.cell(0, 3).merge(t.cell(2, 3))                         # vMerge
        t.cell(0, 3).text = "[GM_OPERASI]"
    inner = t.cell(0, 2).add_table(rows=1, cols=2)
    inner.cell(0, 0).text = "[NO_REG]"
    inner.cell(0, 1).text = "[B_DP]"                             # tabel bersarang: tanpa loop
    if varian != "tanpa_header":
        sec = d.sections[0]
        sec.header.paragraphs[0].text = "Kop [KODE_TPK] [@kop]"
        sec.footer.paragraphs[0].text = "Kaki [NAMA_TPK]"
        d.add_section()
        d.sections[1].header.is_linked_to_previous = True
        d.add_paragraph("Bagian 2 [TAHUN]")
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def isi_docx(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    out = {}
    for n in sorted(z.namelist()):
        data = z.read(n)
        if n == "[Content_Types].xml":
            # python-docx menulis ulang daftar tipe dengan urutan lain: bandingkan sebagai himpunan
            import re
            data = sorted(re.findall(r"<(?:Default|Override)[^>]*>", canonicalize(data.decode("utf-8"))))
        elif n.endswith((".xml", ".rels")):
            try:
                data = canonicalize(data.decode("utf-8"))
            except Exception:
                pass
        out[n] = data
    return out


def beda_docx(a, b):
    ia, ib = isi_docx(a), isi_docx(b)
    if set(ia) != set(ib):
        return f"part: {sorted(set(ia) ^ set(ib))}"
    for n in ia:
        if ia[n] != ib[n]:
            x, y = ia[n], ib[n]
            i = next((i for i, (p, q) in enumerate(zip(x, y)) if p != q), min(len(x), len(y)))
            return f"{n} @{i}: …{x[max(0, i - 100):i + 100]!r}\n       vs …{y[max(0, i - 100):i + 100]!r}"
    return None


def unggah(base, tok, isi, nama_berkas="t.docx", kunci=KUNCI):
    batas = uuid.uuid4().hex
    badan = (f"--{batas}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{nama_berkas}\"\r\n"
             "Content-Type: application/octet-stream\r\n\r\n").encode() + isi + f"\r\n--{batas}--\r\n".encode()
    return kirim(base, f"/api/template/files/{kunci.replace('/', '__')}/upload", tok, badan,
                 f"multipart/form-data; boundary={batas}")


def kirim(base, path, tok, badan=b"{}", tipe="application/json"):
    req = urllib.request.Request(base + path, data=badan, method="POST",
                                 headers={"Content-Type": tipe, "Authorization": f"Bearer {tok}"})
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
    sup = token("superadmin")
    target = TEMPLAT / KUNCI
    cadangan = pathlib.Path(tempfile.mkdtemp()) / "asli.docx"
    shutil.copy2(target, cadangan)
    try:
        for varian in ("dasar", "vmerge", "tanpa_header"):
            isi = dokumen(varian)
            # upload
            out = {}
            for nama, base in (("F", FLASK), ("R", RUST)):
                shutil.copy2(cadangan, target)
                out[nama] = (unggah(base, sup, isi), target.read_bytes())
            (jf, bf), (jr, br) = out["F"], out["R"]
            catat(f"upload {varian} jawaban {jf[0]} {jf[1].get('konversi') if isinstance(jf[1], dict) else ''}",
                  None if jf == jr else f"{jf} vs {jr}")
            catat(f"upload {varian} isi berkas", beda_docx(bf, br))
            # convert-markers atas berkas yang diletakkan langsung
            for nama, base in (("F", FLASK), ("R", RUST)):
                target.write_bytes(isi)
                out[nama] = (kirim(base, f"/api/template/files/{KUNCI.replace('/', '__')}/convert-markers", sup), target.read_bytes())
            (jf, bf), (jr, br) = out["F"], out["R"]
            catat(f"convert {varian} jawaban {jf[0]}", None if jf == jr else f"{jf} vs {jr}")
            catat(f"convert {varian} isi berkas", beda_docx(bf, br))
        # templat resmi yang ada (tanpa marker) + idempoten
        for k in ["bap/BAP_BASTK.docx", "bap/BAP_BAPB.docx", "rekap/Rekap_SKSHHK.docx", "lmkb/SURAT_PENGANTAR_LMKB.docx"]:
            p = TEMPLAT / k
            if not p.exists():
                continue
            asli = p.read_bytes()
            out = {}
            for nama, base in (("F", FLASK), ("R", RUST)):
                p.write_bytes(asli)
                out[nama] = (kirim(base, f"/api/template/files/{k.replace('/', '__')}/convert-markers", sup), p.read_bytes())
            p.write_bytes(asli)
            catat(f"convert templat {k}", None if out["F"][0] == out["R"][0] else f"{out['F'][0]} vs {out['R'][0]}")
            catat(f"convert templat {k} isi", beda_docx(out["F"][1], out["R"][1]))
        # galat & hak akses
        isi = dokumen("dasar")
        for label, args in [("ekstensi salah", dict(nama_berkas="t.xlsx")), ("ekstensi dilarang", dict(nama_berkas="t.exe")),
                            ("tanpa ekstensi", dict(nama_berkas=".docx")), ("kunci tak dikenal", dict(kunci="x/TIDAK.docx"))]:
            a = [None, None]
            for i, base in enumerate((FLASK, RUST)):
                shutil.copy2(cadangan, target)
                a[i] = unggah(base, sup, isi, **args)
            catat(f"upload {label} [{a[0][0]}]", None if a[0] == a[1] else f"{a[0]} vs {a[1]}")
        for label, path, tok in [("convert xlsx", "/api/template/files/bap__Lampiran_BAPB.xlsx/convert-markers", sup),
                                 ("convert tak dikenal", "/api/template/files/x__y.docx/convert-markers", sup),
                                 ("convert admin ditolak", f"/api/template/files/{KUNCI.replace('/', '__')}/convert-markers", token("admin"))]:
            a, b = kirim(FLASK, path, tok), kirim(RUST, path, tok)
            catat(f"{label} [{a[0]}]", None if a == b else f"{a} vs {b}")
        shutil.copy2(cadangan, target)
        a, b = unggah(FLASK, token("admin"), isi), unggah(RUST, token("admin"), isi)
        catat(f"upload admin ditolak [{a[0]}]", None if a == b else f"{a} vs {b}")
    finally:
        shutil.copy2(cadangan, target)
    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

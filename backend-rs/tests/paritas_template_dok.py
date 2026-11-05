"""Uji Rust `/api/template/files/<k>/generate|read-html|upload-html` (template_dok.rs).

- generate: berkas yang ditulis Rust = keluaran generator Python (`services/template_generator.py`),
  dibandingkan per bagian zip (kecuali docProps/core.xml yang memuat jam pembuatan).
- read-html: sama persis dengan `mammoth.convert_to_html` atas berkas yang sama.
- upload-html: HTML hasil read-html disimpan kembali → read-html berikutnya SAMA (stabil, tak ada isi
  yang hilang/berubah), python-docx bisa membukanya, header/footer (kop) & pengaturan halaman
  tetap, dan unduhan BAP dari templat hasil editor terisi (tanpa sisa `{{ }}`).
  Flask htmldocx tidak dijadikan acuan: ia gagal IndexError pada tabel colspan/rowspan (templat BAP).
- hak akses: generate/upload-html hanya superadmin (viewer → 403).

Berkas di backend/templates yang disentuh dicadangkan lalu dipulihkan. Butuh Rust :5001 (DB uji).

    cd backend-rs && ../backend/.venv/Scripts/python tests/paritas_template_dok.py
"""
import io
import json
import os
import pathlib
import re
import shutil
import sys
import urllib.error
import urllib.request
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from paritas import token  # noqa: E402

import mammoth  # noqa: E402
from docx import Document  # noqa: E402

AKAR = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AKAR / "backend"))
from services import template_generator as tg  # noqa: E402

RUST = os.environ.get("PARITAS_RUST", "http://127.0.0.1:5001")
TMPL = AKAR / "backend" / "templates"
GEN = {
    "bap__BAP_BASTK.docx": ("bap/BAP_BASTK.docx", tg.buat_template_bap_bastk),
    "bap__BAP_BAPB.docx": ("bap/BAP_BAPB.docx", tg.buat_template_bap_bapb),
    "bap__Lampiran_BAPB.xlsx": ("bap/Lampiran_BAPB.xlsx", tg.buat_template_lampiran_bapb),
    "rekap__Rekap_Penjualan.xlsx": ("rekap/Rekap_Penjualan.xlsx", tg.buat_template_rekap_penjualan),
    "rekap__Rekap_SKSHHK.docx": ("rekap/Rekap_SKSHHK.docx", tg.buat_template_rekap_skshhk),
}
DOCX = ["bap__BAP_BASTK.docx", "bap__BAP_BAPB.docx", "lmkb__SURAT_PENGANTAR_LMKB.docx",
        "lmkb_industri__SURAT_PENGANTAR_INDUSTRI.docx", "rekap__Rekap_SKSHHK.docx"]

TOK_SA = token("superadmin")
TOK_VW = token("viewer")
gagal = []


def minta(method, path, tok, badan=None):
    data = json.dumps(badan).encode() if badan is not None else None
    req = urllib.request.Request(RUST + path, method=method, data=data,
                                 headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def cek(syarat, pesan):
    print(("  ok   " if syarat else "  GAGAL ") + pesan)
    if not syarat:
        gagal.append(pesan)


def bagian(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    return {n: z.read(n) for n in z.namelist() if n != "docProps/core.xml"}


def header_footer(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    doc = z.read("word/document.xml").decode()
    sect = re.findall(r"<w:sectPr.*?</w:sectPr>", doc, re.S)
    hf = sorted(n for n in z.namelist() if re.match(r"word/(header|footer)\d*\.xml", n))
    return (sect[-1] if sect else ""), {n: z.read(n) for n in hf}


# ── cadangkan ────────────────────────────────────────────────────────────
cadangan = AKAR / "backend-rs" / "target" / "cadangan_templat_uji"
if cadangan.exists():
    shutil.rmtree(cadangan)
shutil.copytree(TMPL, cadangan)

try:
    print("generate")
    s, b = minta("POST", "/api/template/files/bap__BAP_BASTK.docx/generate", TOK_VW, {"overwrite": True})
    cek(s == 403, f"viewer ditolak ({s})")
    s, b = minta("POST", "/api/template/files/lmkb__LMKB_KM88.xlsx/generate", TOK_SA, {})
    cek(s == 400 and "tidak mendukung generate" in json.loads(b)["error"], f"mode file ditolak ({s})")
    s, b = minta("POST", "/api/template/files/tidak_ada.docx/generate", TOK_SA, {})
    cek(s == 400, f"key tak dikenal ({s})")
    for key, (rel, fn) in GEN.items():
        target = TMPL / rel
        ada = target.exists()
        if ada:
            s, b = minta("POST", f"/api/template/files/{key}/generate", TOK_SA, {"overwrite": False})
            cek(s == 409 and json.loads(b).get("ada") is True, f"{key}: sudah ada → 409 ({s})")
        s, b = minta("POST", f"/api/template/files/{key}/generate", TOK_SA, {"overwrite": True})
        j = json.loads(b)
        cek(s == 200 and j.get("ok") and j.get("nama") == pathlib.Path(rel).name, f"{key}: 200 {j.get('pesan', j)}")
        cek(bagian(target.read_bytes()) == bagian(fn()), f"{key}: isi = generator Python")

    # pulihkan templat asli sebelum uji editor
    shutil.rmtree(TMPL)
    shutil.copytree(cadangan, TMPL)

    print("read-html / upload-html")
    s, b = minta("POST", "/api/template/files/bap__BAP_BASTK.docx/upload-html", TOK_VW, {"html": "<p>x</p>"})
    cek(s == 403, f"viewer tak boleh upload-html ({s})")
    s, b = minta("POST", "/api/template/files/lmkb__SURAT_PENGANTAR_LMKB.docx/upload-html", TOK_SA, {"html": "<p>x</p>"})
    cek(s == 400, f"mode file tak boleh upload-html ({s})")
    s, b = minta("POST", "/api/template/files/bap__BAP_BASTK.docx/upload-html", TOK_SA, {"html": "  "})
    cek(s == 400, f"HTML kosong ditolak ({s})")
    s, b = minta("GET", "/api/template/files/bap__Lampiran_BAPB.xlsx/read-html", TOK_VW)
    cek(s == 400, f"read-html .xlsx ditolak ({s})")
    for key in DOCX:
        rel = key.replace("__", "/", 1)
        f = TMPL / rel
        s, b = minta("GET", f"/api/template/files/{key}/read-html", TOK_VW)
        j = json.loads(b)
        if not f.exists():
            cek(s == 200 and j == {"ada": False, "html": ""}, f"{key}: belum ada → ada:false")
            continue
        harap = mammoth.convert_to_html(io.BytesIO(f.read_bytes())).value
        cek(s == 200 and j["ada"] and j["html"] == harap, f"{key}: read-html = mammoth ({len(harap)} karakter)")
        if key.startswith("lmkb"):
            continue  # mode file: editor HTML tak berlaku
        sect0, hf0 = header_footer(f.read_bytes())
        s, b = minta("POST", f"/api/template/files/{key}/upload-html", TOK_SA, {"html": j["html"]})
        cek(s == 200, f"{key}: upload-html 200 {json.loads(b).get('pesan', b[:200])}")
        isi = f.read_bytes()
        try:
            Document(io.BytesIO(isi))
            cek(True, f"{key}: python-docx membuka hasil")
        except Exception as e:  # noqa: BLE001
            cek(False, f"{key}: python-docx gagal {e}")
        s, b2 = minta("GET", f"/api/template/files/{key}/read-html", TOK_VW)
        h2 = json.loads(b2)["html"]
        cek(h2 == j["html"], f"{key}: bolak-balik stabil")
        cek(mammoth.convert_to_html(io.BytesIO(isi)).value == h2, f"{key}: mammoth atas hasil = read-html Rust")
        sect1, hf1 = header_footer(isi)
        cek(sect0 == sect1 and hf0 == hf1, f"{key}: kop/footer & pengaturan halaman tetap")

    print("unduh BAP dari templat hasil editor")
    s, b = minta("GET", "/api/laporan/bap?per_page=1", TOK_SA)
    daftar = json.loads(b)
    baris = daftar.get("data", daftar) if isinstance(daftar, dict) else daftar
    if baris:
        bid = baris[0].get("id") or baris[0]["id_ba"]
        for ujung in ("download", "bapb"):
            s, b = minta("GET", f"/api/laporan/bap/{bid}/{ujung}", TOK_SA)
            ok = s == 200 and b[:2] == b"PK"
            doc = zipfile.ZipFile(io.BytesIO(b)).read("word/document.xml").decode() if ok else ""
            sisa = re.findall(r"\{\{[^}]*\}\}", re.sub(r"<[^>]+>", "", doc))
            cek(ok and not sisa, f"BAP {bid} /{ujung}: {s}, sisa penanda {sisa[:3]}")
    else:
        print("  (lewati: tidak ada BAP di DB uji)")
finally:
    shutil.rmtree(TMPL)
    shutil.copytree(cadangan, TMPL)
    print("templat dipulihkan")

print("LULUS" if not gagal else f"GAGAL {len(gagal)}")
sys.exit(1 if gagal else 0)

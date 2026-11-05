"""Paritas pengisian templat .docx: Rust `docxtpl.rs` vs Flask docxtpl.

Dibandingkan: HTML mammoth atas badan dokumen + teks header/footer + atribut penting sel tabel
(gridSpan, vMerge, warna latar). XML mentahnya tidak dibandingkan byte demi byte karena docxtpl
menulis ulang XML lewat lxml/python-docx.

Skenario: (1) templat BAP yang terpasang, (2) templat bawaan hasil generate (loop `{%- for %}`),
(3) templat sintetis: `{%tr for %}`, `{%p if %}`, `{{r }}`, filter Jinja, `colspan`, `cellbg`, `vm`,
penanda terpecah antar-run, teks header, (4) Rekap SKSHHK dengan templat bawaan.
Berkas di backend/templates dicadangkan dan dipulihkan. Butuh Flask :5000 & Rust :5001 (DB uji).

    cd backend-rs && ../backend/.venv/Scripts/python tests/paritas_docxtpl.py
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
from docx.oxml import OxmlElement  # noqa: E402

AKAR = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AKAR / "backend"))
from services import template_generator as tg  # noqa: E402

FLASK = os.environ.get("PARITAS_FLASK", "http://127.0.0.1:5000")
RUST = os.environ.get("PARITAS_RUST", "http://127.0.0.1:5001")
TMPL = AKAR / "backend" / "templates"
TOK = token("superadmin")
gagal = []


def unduh(base, path):
    req = urllib.request.Request(base + path, headers={"Authorization": "Bearer " + TOK})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def sidik(b):
    z = zipfile.ZipFile(io.BytesIO(b))
    html = mammoth.convert_to_html(io.BytesIO(b)).value
    doc = z.read("word/document.xml").decode()
    sel = re.findall(r'<w:(gridSpan|vMerge)\b[^>]*?w:val="([^"]*)"', doc) + re.findall(r'<w:shd\b[^>]*?w:fill="([^"]*)"', doc)
    hf = []
    for n in sorted(z.namelist()):
        if re.match(r"word/(header|footer)\d*\.xml$", n):
            hf.append((n, re.sub(r"<[^>]+>", "", z.read(n).decode())))
    return html, sel, hf


def bandingkan(label, path):
    sf, bf = unduh(FLASK, path)
    sr, br = unduh(RUST, path)
    if sf != 200 or sr != 200:
        ok = sf == sr
        print(("  ok   " if ok else "  GAGAL ") + f"{label}: Flask {sf} / Rust {sr} {br[:150] if sr != 200 else ''}")
        if not ok:
            gagal.append(label)
        return
    a, b = sidik(bf), sidik(br)
    for nama, x, y in (("badan", a[0], b[0]), ("sel", a[1], b[1]), ("header/footer", a[2], b[2])):
        if x != y:
            xs, ys = str(x), str(y)
            i = next((k for k in range(min(len(xs), len(ys))) if xs[k] != ys[k]), min(len(xs), len(ys)))
            print(f"  GAGAL {label} [{nama}] beda di {i}:\n    flask: …{xs[max(0, i - 80):i + 120]}\n    rust : …{ys[max(0, i - 80):i + 120]}")
            gagal.append(f"{label} {nama}")
            return
    print(f"  ok   {label} ({len(a[0])} karakter)")


def templat_sintetis():
    d = Document()
    sec = d.sections[0]
    sec.header.paragraphs[0].text = "Kop {{ nomor_ba_full }} / {{ pembeli|upper }}"
    p = d.add_paragraph("No: {{ nomor_")
    p.add_run("ba_full }}").bold = True   # penanda terpecah antar-run
    d.add_paragraph("{%p if total_batang_n > 0 %}")
    d.add_paragraph("Ada {{ total_batang_n }} batang ({{ batang|length }} baris), terbilang {{ total_batang_terbilang|lower }}.")
    d.add_paragraph("{%p else %}")
    d.add_paragraph("Kosong")
    d.add_paragraph("{%p endif %}")
    d.add_paragraph("Run: {{r pembeli }} selesai; tak dikenal [{{ tidak_ada }}]; default {{ tidak_ada|default('x') }}")
    t = d.add_table(rows=4, cols=4)
    t.style = "Table Grid"
    t.cell(0, 0).text = "{%tr for b in batang[:5] %}"
    for j, k in enumerate(["no", "jenis", "dr", "volume"]):
        t.cell(1, j).text = "{{ b.%s }}" % k
    t.cell(1, 0).paragraphs[0].add_run("{% vm %}")
    t.cell(2, 0).text = "{%tr endfor %}"
    t.cell(3, 0).text = "{% colspan 2 %}Total"
    t.cell(3, 2).text = "{% cellbg 'FFF2CC' %}{{ total_volume }}"
    t.cell(3, 3).text = "{{ total_batang_n * 2 }}"
    d.add_paragraph("{% for b in batang[:3] %}{{ b.id_barcode }}{% if not loop.last %}, {% endif %}{% endfor %}")
    d.add_paragraph("Akhir {{ tanggal_ba_text }} — {{ '%.2f'|format(1.5) }}")
    b = io.BytesIO()
    d.save(b)
    return b.getvalue()


cadangan = AKAR / "backend-rs" / "target" / "cadangan_templat_docxtpl"
if cadangan.exists():
    shutil.rmtree(cadangan)
shutil.copytree(TMPL, cadangan)
try:
    s, b = unduh(RUST, "/api/laporan/bap?per_page=200")
    daftar = json.loads(b)
    ids = [r.get("id") or r["id_ba"] for r in daftar[:3]]
    s, b = unduh(RUST, "/api/penjualan/rekap_skshhk?per_page=3")
    sk = json.loads(b) if s == 200 else []
    sk = sk.get("rows", sk.get("data", [])) if isinstance(sk, dict) else sk
    no_sk = [r["no_skshhk"] for r in sk[:2] if r.get("no_skshhk")]
    print(f"BA uji: {ids}; SKSHHK uji: {no_sk}")

    print("1. templat BAP terpasang")
    for i in ids:
        bandingkan(f"BA {i} BASTK", f"/api/laporan/bap/{i}/download")
        bandingkan(f"BA {i} BAPB", f"/api/laporan/bap/{i}/bapb")

    print("2. templat bawaan (generate)")
    (TMPL / "bap" / "BAP_BASTK.docx").write_bytes(tg.buat_template_bap_bastk())
    (TMPL / "bap" / "BAP_BAPB.docx").write_bytes(tg.buat_template_bap_bapb())
    for i in ids:
        bandingkan(f"BA {i} BASTK bawaan", f"/api/laporan/bap/{i}/download")
        bandingkan(f"BA {i} BAPB bawaan", f"/api/laporan/bap/{i}/bapb")

    print("3. templat sintetis")
    (TMPL / "bap" / "BAP_BASTK.docx").write_bytes(templat_sintetis())
    for i in ids:
        bandingkan(f"BA {i} sintetis", f"/api/laporan/bap/{i}/download")

    print("4. Rekap SKSHHK")
    for no in no_sk:
        q = urllib.request.quote(no, safe="")
        bandingkan(f"Rekap {no} tanpa templat", f"/api/laporan/rekap-skshhk/{q}/download")
    (TMPL / "rekap").mkdir(exist_ok=True)
    (TMPL / "rekap" / "Rekap_SKSHHK.docx").write_bytes(tg.buat_template_rekap_skshhk())
    for no in no_sk:
        q = urllib.request.quote(no, safe="")
        bandingkan(f"Rekap {no} templat bawaan", f"/api/laporan/rekap-skshhk/{q}/download")
finally:
    shutil.rmtree(TMPL)
    shutil.copytree(cadangan, TMPL)
    print("templat dipulihkan")

print("LULUS" if not gagal else f"GAGAL {len(gagal)}: {gagal}")
sys.exit(1 if gagal else 0)

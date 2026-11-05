"""Bangkitkan `src/pratinjau_sederhana.html` (kerangka pratinjau cadangan tanpa tata letak cetak)
dari `office_ke_html_sederhana` Python, dengan penanda §JUDUL§, §TOMBOL§, §ISI§ yang diisi Rust.
Jalankan ulang bila CSS/skrip fungsi Python itu diubah:

    cd backend-rs && ../backend/.venv/Scripts/python tests/gen_pratinjau_sederhana.py
"""
import pathlib
import sys

AKAR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AKAR.parent / "backend"))
from services import office_pdf_service as o  # noqa: E402

o._docx_ke_html = lambda blob: "§ISI§"
html = o.office_ke_html_sederhana([("x.docx", b"x")], judul="§JUDUL§", unduhan=[("§L§", "§T§")])
html = html.replace('<button data-unduh="§T§">§L§</button>', "§TOMBOL§")
assert html.count("§JUDUL§") == 2 and "§TOMBOL§" in html and html.count("§ISI§") == 1
(AKAR / "src" / "pratinjau_sederhana.html").write_text(html, encoding="utf-8", newline="\n")
print("src/pratinjau_sederhana.html", len(html))

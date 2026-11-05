"""Bahan uji paritas `docx_html::ke_html` (Rust) terhadap mammoth (Python) — dipakai `/read-html`.

Mengumpulkan semua .docx di backend/templates + templat bawaan Rust + dokumen sintetis python-docx
(judul, daftar bertingkat, tabel colspan/rowspan/baris judul, hyperlink, format karakter, gambar)
+ keluaran htmldocx, lalu menulis pasangan `NN.docx` + `NN.html` (= mammoth) ke
`target/paritas_docx_html/` (tidak masuk git). Lalu:

    cd backend-rs
    ../backend/.venv/Scripts/python tests/gen_docx_html_fixtures.py
    cargo test --lib docx_html::tests::paritas_mammoth -- --nocapture
"""
import io
import pathlib
import shutil

import mammoth
from docx import Document
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm
from htmldocx import HtmlToDocx

AKAR = pathlib.Path(__file__).resolve().parents[1]
TUJUAN = AKAR / "target" / "paritas_docx_html"
LOGO = AKAR.parent / "backend" / "assets" / "logo_itci.png"


def sintetis_1():
    d = Document()
    d.add_heading("Judul Satu", 1)
    d.add_heading("Judul Tiga", 3)
    p = d.add_paragraph("Biasa ")
    r = p.add_run("tebal"); r.bold = True
    r = p.add_run(" tebal-miring"); r.bold = True; r.italic = True
    r = p.add_run(" coret"); r.font.strike = True
    r = p.add_run("2"); r.font.superscript = True
    r = p.add_run("x"); r.font.subscript = True
    r = p.add_run(" garis"); r.underline = True
    p.add_run("baris\nbaru")
    p.add_run().add_break(WD_BREAK.PAGE)
    p.add_run("\tsetelah tab & <tanda> \"kutip\"")
    d.add_paragraph("")
    d.add_paragraph("butir satu", style="List Bullet")
    d.add_paragraph("butir dua", style="List Bullet")
    d.add_paragraph("anak", style="List Bullet 2")
    d.add_paragraph("cucu", style="List Bullet 3")
    d.add_paragraph("nomor satu", style="List Number")
    d.add_paragraph("nomor dua", style="List Number")
    d.add_paragraph("Penutup {{ variabel }} dan {%tr for x in y %}")
    p = d.add_paragraph("Kuat: ")
    p.add_run("gaya Strong", style="Strong")
    return d


def sintetis_2():
    d = Document()
    t = d.add_table(rows=4, cols=4)
    t.style = "Table Grid"
    for i, row in enumerate(t.rows):
        for j, c in enumerate(row.cells):
            c.text = f"{i}{j}"
    # baris judul berulang (2 baris)
    for r in t.rows[:2]:
        trPr = r._tr.get_or_add_trPr()
        h = OxmlElement("w:tblHeader")
        trPr.append(h)
    t.cell(0, 0).merge(t.cell(0, 1))
    t.cell(1, 2).merge(t.cell(3, 2))
    t.cell(2, 0).merge(t.cell(3, 1))
    t.cell(3, 3).paragraphs[0].add_run(" + ekstra").bold = True
    t.cell(3, 3).add_paragraph("")
    t.cell(3, 3).add_paragraph("paragraf kedua")
    d.add_paragraph("di antara")
    t2 = d.add_table(rows=1, cols=2)
    t2.cell(0, 0).text = ""
    t2.cell(0, 1).add_table(rows=1, cols=1).cell(0, 0).text = "bersarang"
    if LOGO.exists():
        d.add_picture(str(LOGO), width=Cm(2))
        d.add_paragraph().add_run().add_picture(str(LOGO), width=Cm(1))
    return d


def sintetis_3():
    """Hyperlink r:id + field HYPERLINK + bookmark + paragraf terhapus."""
    d = Document()
    p = d.add_paragraph("Lihat ")
    rid = p.part.relate_to("https://example.com/a?b=1&c=2", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)
    h = OxmlElement("w:hyperlink"); h.set(qn("r:id"), rid)
    r = OxmlElement("w:r"); t = OxmlElement("w:t"); t.text = "tautan"; r.append(t); h.append(r)
    p._p.append(h)
    h2 = OxmlElement("w:hyperlink"); h2.set(qn("w:anchor"), "bagian1")
    r = OxmlElement("w:r"); t = OxmlElement("w:t"); t.text = " jangkar"; r.append(t); h2.append(r)
    p._p.append(h2)
    p2 = d.add_paragraph()
    bm = OxmlElement("w:bookmarkStart"); bm.set(qn("w:id"), "0"); bm.set(qn("w:name"), "bagian1"); p2._p.append(bm)
    p2.add_run("Bagian satu")
    be = OxmlElement("w:bookmarkEnd"); be.set(qn("w:id"), "0"); p2._p.append(be)
    p3 = d.add_paragraph()
    for jenis, isi in [("begin", None), ("instr", ' HYPERLINK "https://field.example/x" '), ("separate", None), ("teks", "teks field"), ("end", None)]:
        r = OxmlElement("w:r")
        if jenis == "instr":
            it = OxmlElement("w:instrText"); it.text = isi; r.append(it)
        elif jenis == "teks":
            t = OxmlElement("w:t"); t.text = isi; r.append(t)
        else:
            fc = OxmlElement("w:fldChar"); fc.set(qn("w:fldCharType"), jenis); r.append(fc)
        p3._p.append(r)
    pd = d.add_paragraph("terhapus-")
    pPr = pd._p.get_or_add_pPr(); rPr = OxmlElement("w:rPr"); rPr.append(OxmlElement("w:del")); pPr.append(rPr)
    d.add_paragraph("lanjutan")
    return d


HTML_UJI = [
    "<h2 style=\"text-align:center\">PT. ITCI</h2><p>Nama: {{ a }}<br/>Jabatan: {{ b }}</p><hr/>"
    "<ul><li>satu</li><li>dua<ul><li>dua.a</li></ul></li></ul><ol><li>x</li><li>y</li></ol>"
    "<p><strong>B</strong><em>I</em><u>U</u><s>S</s><sup>2</sup><code>kode</code></p>"
    "<p><span style=\"color: rgb(255, 0, 0)\">merah</span> <a href=\"https://x.id\">tautan</a></p>",
]


def simpan(d):
    b = io.BytesIO(); d.save(b); return b.getvalue()


if __name__ == "__main__":
    if TUJUAN.exists():
        shutil.rmtree(TUJUAN)
    TUJUAN.mkdir(parents=True)
    korpus = []
    for f in sorted((AKAR.parent / "backend" / "templates").rglob("*.docx")):
        korpus.append((str(f.relative_to(AKAR.parent)), f.read_bytes()))
    for f in sorted((AKAR / "assets" / "templat_bawaan").glob("*.docx")):
        korpus.append((str(f.relative_to(AKAR.parent)), f.read_bytes()))
    korpus += [("sintetis_1", simpan(sintetis_1())), ("sintetis_2", simpan(sintetis_2())), ("sintetis_3", simpan(sintetis_3()))]
    for i, h in enumerate(HTML_UJI):
        korpus.append((f"htmldocx_{i}", simpan(HtmlToDocx().parse_html_string(h))))
    for i, (nama, isi) in enumerate(korpus):
        html = mammoth.convert_to_html(io.BytesIO(isi)).value
        (TUJUAN / f"{i:02d}.docx").write_bytes(isi)
        (TUJUAN / f"{i:02d}.html").write_text(html, encoding="utf-8", newline="")
        (TUJUAN / f"{i:02d}.nama").write_text(nama, encoding="utf-8")
        print(f"{i:02d} {nama} ({len(html)} karakter)")

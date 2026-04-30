"""
services/template_generator.py
Membuat file template dasar (.docx/.xlsx) dengan Jinja2 placeholders.

Template yang dibuat:
  - templates/bap/BAP_BASTK.docx  — Berita Acara Serah Terima Kayu
  - templates/bap/BAP_BAPB.docx   — Berita Acara Pengukuran Bersama
  - templates/rekap/Rekap_SKSHHK.docx
  - templates/rekap/Rekap_Penjualan.xlsx

Setelah dibuat, user dapat:
  1. Download template
  2. Edit di Word / Excel (ubah font, logo, warna, layout)
  3. Upload kembali — sistem akan menggunakan template itu via docxtpl/openpyxl
"""

import io
import os
from pathlib import Path
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
import openpyxl
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill

TEMPLATE_DIR = Path(__file__).parent.parent / "templates"
_DIN = "DIN Light"
_LOGO_PATH = os.path.join(os.path.dirname(__file__), '..', 'logo_arsari.png')


# ── Helpers ─────────────────────────────────────────────────────────────────

def _run(para, text, bold=False, size=10, italic=False, underline=False, color=None, name=_DIN):
    """Tambah run ke paragraph — SATU run per teks agar Jinja2 tidak terpotong."""
    r = para.add_run(text)
    r.bold = bold
    r.italic = italic
    r.underline = underline
    r.font.size = Pt(size)
    r.font.name = name
    if color:
        r.font.color.rgb = RGBColor(*color)
    return r


def _para(doc, text='', bold=False, size=10, align='left', before=0, after=3,
          italic=False, color=None):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after  = Pt(after)
    p.alignment = {
        'left':   WD_ALIGN_PARAGRAPH.LEFT,
        'center': WD_ALIGN_PARAGRAPH.CENTER,
        'right':  WD_ALIGN_PARAGRAPH.RIGHT,
    }.get(align, WD_ALIGN_PARAGRAPH.LEFT)
    if text:
        _run(p, text, bold=bold, size=size, italic=italic, color=color)
    return p


def _set_col_width(cell, cm):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcW = OxmlElement('w:tcW')
    tcW.set(qn('w:w'), str(int(cm * 567)))
    tcW.set(qn('w:type'), 'dxa')
    tcPr.append(tcW)


def _remove_borders(tbl):
    tbl_el = tbl._tbl
    tbl_pr = tbl_el.find(qn('w:tblPr'))
    if tbl_pr is None:
        tbl_pr = OxmlElement('w:tblPr')
        tbl_el.insert(0, tbl_pr)
    borders = OxmlElement('w:tblBorders')
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        el = OxmlElement(f'w:{edge}')
        el.set(qn('w:val'), 'none')
        borders.append(el)
    tbl_pr.append(borders)


def _add_letterhead(doc, form_no):
    """Header: logo + nama perusahaan | nomor form."""
    hdr = doc.add_table(rows=1, cols=2)
    _remove_borders(hdr)
    lc = hdr.rows[0].cells[0]
    rc = hdr.rows[0].cells[1]
    _set_col_width(lc, 11)
    _set_col_width(rc, 5)

    pl = lc.paragraphs[0]
    pl.alignment = WD_ALIGN_PARAGRAPH.LEFT
    pl.paragraph_format.space_before = Pt(0)
    pl.paragraph_format.space_after  = Pt(0)
    if os.path.exists(_LOGO_PATH):
        pl.add_run().add_picture(_LOGO_PATH, width=Cm(1.8), height=Cm(1.8))
    _run(pl, '  PT. ITCI KARTIKA UTAMA', bold=True, size=11)

    rc.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
    pr = rc.paragraphs[0]
    pr.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    pr.paragraph_format.space_before = Pt(0)
    pr.paragraph_format.space_after  = Pt(0)
    _run(pr, form_no, size=9)


def _hr(doc):
    """Garis horizontal sederhana via bottom border paragraf."""
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after  = Pt(4)
    pPr = p._p.get_or_add_pPr()
    pBdr = OxmlElement('w:pBdr')
    bottom = OxmlElement('w:bottom')
    bottom.set(qn('w:val'), 'single')
    bottom.set(qn('w:sz'), '6')
    bottom.set(qn('w:space'), '1')
    bottom.set(qn('w:color'), '1F5C3A')
    pBdr.append(bottom)
    pPr.append(pBdr)
    return p


def _info_row(doc, label, placeholder, after=2):
    """Baris format: Label\t\t: {{ placeholder }}"""
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(after)
    # Tab stop kanan label di 5cm
    pPr = p._p.get_or_add_pPr()
    tabs = OxmlElement('w:tabs')
    t1 = OxmlElement('w:tab'); t1.set(qn('w:val'), 'left'); t1.set(qn('w:pos'), str(int(4.5*567))); tabs.append(t1)
    t2 = OxmlElement('w:tab'); t2.set(qn('w:val'), 'left'); t2.set(qn('w:pos'), str(int(5.0*567))); tabs.append(t2)
    pPr.append(tabs)
    _run(p, label, size=10)
    _run(p, '\t', size=10)
    _run(p, ': ', size=10)
    _run(p, '{{ ' + placeholder + ' }}', size=10, italic=True, color=(30, 100, 180))
    return p


def _tanda_tangan(doc, kiri_jabatan, kiri_nama_var, kanan_jabatan, kanan_nama_var):
    """Baris tanda tangan 2 kolom."""
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(0)
    pPr = p._p.get_or_add_pPr()
    tabs = OxmlElement('w:tabs')
    t = OxmlElement('w:tab'); t.set(qn('w:val'), 'left'); t.set(qn('w:pos'), str(int(8.5*567))); tabs.append(t)
    pPr.append(tabs)
    _run(p, kiri_jabatan, size=10)
    _run(p, '\t', size=10)
    _run(p, kanan_jabatan, size=10)

    for _ in range(4):
        sp = doc.add_paragraph()
        sp.paragraph_format.space_before = Pt(0)
        sp.paragraph_format.space_after  = Pt(0)

    pn = doc.add_paragraph()
    pn.paragraph_format.space_before = Pt(0)
    pn.paragraph_format.space_after  = Pt(3)
    pPr2 = pn._p.get_or_add_pPr()
    tabs2 = OxmlElement('w:tabs')
    t2 = OxmlElement('w:tab'); t2.set(qn('w:val'), 'left'); t2.set(qn('w:pos'), str(int(8.5*567))); tabs2.append(t2)
    pPr2.append(tabs2)
    _run(pn, '{{ ' + kiri_nama_var + ' }}',  size=10, bold=True, underline=True, italic=True, color=(30,100,180))
    _run(pn, '\t', size=10)
    _run(pn, '{{ ' + kanan_nama_var + ' }}', size=10, bold=True, underline=True, italic=True, color=(30,100,180))


# ═══════════════════════════════════════════════════════════════════════════
# BAP BASTK Template
# ═══════════════════════════════════════════════════════════════════════════

def buat_template_bap_bastk() -> bytes:
    """
    Buat file .docx template BAP Serah Terima Kayu dengan Jinja2 placeholders.

    Variabel tersedia:
      {{ nomor_ba }}         — Nomor urut BA (angka)
      {{ nomor_ba_full }}    — Nomor lengkap BA
      {{ tanggal_text }}     — Tanggal dalam bahasa Indonesia
      {{ no_skshhk }}        — Nomor SKSHHK
      {{ no_dkb }}           — Nomor DKB
      {{ pembeli }}          — Nama pembeli
      {{ po_perjanjian }}    — Nomor PO perjanjian
      {{ kode_tpk }}         — Kode TPK
      {{ nama_tpk }}         — Nama TPK
      {{ pihak_pertama }}    — Nama pihak pertama (GANISPH)
      {{ pihak_kedua }}      — Nama pihak kedua (pembeli)
      {{ no_reg_ganisph }}   — No. Register GANISPH
      {{ total_batang }}     — Total jumlah batang
      {{ total_volume }}     — Total volume (m³)
      {% for b in batang %}  — Loop tiap batang:
        {{ b.no }}           — No. urut
        {{ b.id_barcode }}   — Barcode
        {{ b.jenis }}        — Jenis kayu
        {{ b.panjang_m }}    — Panjang (m)
        {{ b.dp }}           — Diameter pangkal (cm)
        {{ b.du }}           — Diameter ujung (cm)
        {{ b.dr }}           — Diameter rata (cm)
        {{ b.volume }}       — Volume (m³)
        {{ b.keterangan }}   — Keterangan
      {% endfor %}
    """
    doc = Document()
    sec = doc.sections[0]
    sec.page_width  = Cm(21)
    sec.page_height = Cm(29.7)
    sec.left_margin   = Cm(2.5)
    sec.right_margin  = Cm(2.0)
    sec.top_margin    = Cm(2.5)
    sec.bottom_margin = Cm(2.0)

    _add_letterhead(doc, 'ITCI.FRM.PUH.01.09.00')
    _hr(doc)

    _para(doc, 'BERITA ACARA SERAH TERIMA KAYU BULAT', bold=True, size=13,
          align='center', before=4, after=1)
    _para(doc, 'No. {{ nomor_ba_full }}', size=11, align='center', before=0, after=8,
          italic=True, color=(30,100,180))

    _para(doc, 'Pada hari ini telah dilakukan serah terima kayu bulat dengan keterangan sebagai berikut:',
          size=10, after=6)

    _info_row(doc, 'Tanggal',          'tanggal_text')
    _info_row(doc, 'No. SKSHHK',       'no_skshhk')
    _info_row(doc, 'No. DKB',          'no_dkb')
    _info_row(doc, 'Pembeli',          'pembeli')
    _info_row(doc, 'PO Perjanjian',    'po_perjanjian')
    _info_row(doc, 'TPK',              'nama_tpk', after=8)

    # ── Tabel data batang ────────────────────────────────────────────────
    _para(doc, 'Daftar Kayu Bulat:', bold=True, size=10, before=4, after=3)

    tbl = doc.add_table(rows=2, cols=9)
    tbl.style = 'Table Grid'
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER

    widths = [1.0, 2.8, 2.5, 1.6, 1.5, 1.5, 1.6, 1.6, 2.5]
    HEADER = [
        ('No.', '', 1.0),
        ('ID Barcode', '', 2.8),
        ('Jenis Kayu', '', 2.5),
        ('Panjang\n(m)', '', 1.6),
        ('Diameter Pangkal\n(cm)', '', 1.5),
        ('Diameter Ujung\n(cm)', '', 1.5),
        ('Diameter Rata\n(cm)', '', 1.6),
        ('Volume\n(m³)', '', 1.6),
        ('Keterangan', '', 2.5),
    ]

    # Baris header 1
    r0 = tbl.rows[0]
    for i, (h, _, w) in enumerate(HEADER):
        c = r0.cells[i]
        c.text = h
        _set_col_width(c, w)
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after  = Pt(0)
        for run in p.runs:
            run.bold = True
            run.font.size = Pt(9)
            run.font.name = _DIN

    # Baris Jinja2 loop (ditulis sebagai row dengan syntax)
    r1 = tbl.rows[1]
    PLACEHOLDERS = ['{{ b.no }}', '{{ b.id_barcode }}', '{{ b.jenis }}',
                    '{{ b.panjang_m }}', '{{ b.dp }}', '{{ b.du }}',
                    '{{ b.dr }}', '{{ b.volume }}', '{{ b.keterangan }}']

    # Baris pertama: baris for-loop (instructional)
    # Kita masukkan {% for b in batang %} di sel pertama baris 1
    for_cell = r1.cells[0]
    for_cell.text = ''
    p_for = for_cell.paragraphs[0]
    p_for.paragraph_format.space_before = Pt(0)
    p_for.paragraph_format.space_after  = Pt(0)
    _run(p_for, '{%- for b in batang %}', size=8, italic=True, color=(100,100,100))

    for i, ph in enumerate(PLACEHOLDERS):
        c = r1.cells[i]
        if i == 0:
            # Tambah paragraf baru untuk placeholder (di bawah for)
            pn = c.add_paragraph()
        else:
            pn = c.paragraphs[0]
        pn.alignment = WD_ALIGN_PARAGRAPH.CENTER if i not in (1, 2, 8) else WD_ALIGN_PARAGRAPH.LEFT
        pn.paragraph_format.space_before = Pt(0)
        pn.paragraph_format.space_after  = Pt(0)
        _run(pn, ph, size=9, italic=True, color=(30, 100, 180))

    # Baris endfor — tambah baris kosong
    end_row = tbl.add_row()
    ec = end_row.cells[0]
    ec.text = ''
    p_end = ec.paragraphs[0]
    p_end.paragraph_format.space_before = Pt(0)
    p_end.paragraph_format.space_after  = Pt(0)
    _run(p_end, '{%- endfor %}', size=8, italic=True, color=(100,100,100))

    # Baris total
    tot_row = tbl.add_row()
    for j, txt in enumerate(['', 'TOTAL', '', '', '', '', '', '{{ total_volume }}', '']):
        c = tot_row.cells[j]
        c.text = ''
        pt = c.paragraphs[0]
        pt.paragraph_format.space_before = Pt(0)
        pt.paragraph_format.space_after  = Pt(0)
        pt.alignment = WD_ALIGN_PARAGRAPH.CENTER if j in (0,7) else WD_ALIGN_PARAGRAPH.RIGHT
        _run(pt, txt, size=9, bold=(j == 1), italic=(j==7), color=(30,100,180) if j==7 else None)

    doc.add_paragraph().paragraph_format.space_before = Pt(6)

    # ── Catatan & Tanda Tangan ───────────────────────────────────────────
    _para(doc, 'Jumlah total: {{ total_batang }} batang   |   Volume total: {{ total_volume }} m³',
          size=10, before=4, after=6, italic=True, color=(30,100,180))

    _para(doc, 'PIHAK PERTAMA', bold=True, size=10, before=4, after=2, color=(30,80,30))
    _para(doc, 'PT. ITCI KARTIKA UTAMA', size=10, after=0)
    _para(doc, 'GANISPH PKB', size=10, italic=True, after=0, color=(100,100,100))

    _tanda_tangan(
        doc,
        kiri_jabatan='GANISPH PKB — PT. ITCI Kartika Utama',
        kiri_nama_var='pihak_pertama',
        kanan_jabatan='{{ pihak_kedua }}',
        kanan_nama_var='pihak_kedua',
    )

    _para(doc, 'No. Reg. GANISPH: {{ no_reg_ganisph }}', size=9, italic=True,
          color=(100,100,100), after=0)

    # Simpan ke bytes
    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ═══════════════════════════════════════════════════════════════════════════
# BAP BAPB (Pengukuran Bersama) Template
# ═══════════════════════════════════════════════════════════════════════════

def buat_template_bap_bapb() -> bytes:
    """
    Template BAP Pengukuran Bersama.

    Variabel: {{ nomor_ba_full }}, {{ tanggal_text }}, {{ no_skshhk }}, {{ pembeli }},
              {{ pihak_pertama }}, {{ pihak_kedua }}, {{ nama_tpk }}, {{ no_reg_ganisph }},
              {{ total_batang }}, {{ total_volume }}
    Loop: {% for b in batang %}...{% endfor %} — field sama dengan BASTK
    """
    doc = Document()
    sec = doc.sections[0]
    sec.page_width  = Cm(21)
    sec.page_height = Cm(29.7)
    sec.left_margin   = Cm(2.5)
    sec.right_margin  = Cm(2.0)
    sec.top_margin    = Cm(2.5)
    sec.bottom_margin = Cm(2.0)

    _add_letterhead(doc, 'ITCI.FRM.PUH.01.10.00')
    _hr(doc)

    _para(doc, 'BERITA ACARA PENGUKURAN BERSAMA', bold=True, size=13,
          align='center', before=4, after=1)
    _para(doc, 'No. {{ nomor_ba_full }}', size=11, align='center', before=0, after=8,
          italic=True, color=(30,100,180))

    _para(doc, 'Pada hari ini telah dilakukan pengukuran bersama kayu bulat:',
          size=10, after=6)

    _info_row(doc, 'Tanggal',     'tanggal_text')
    _info_row(doc, 'No. SKSHHK', 'no_skshhk')
    _info_row(doc, 'Pembeli',    'pembeli')
    _info_row(doc, 'TPK',        'nama_tpk', after=8)

    _para(doc, 'Daftar Pengukuran Kayu Bulat:', bold=True, size=10, before=4, after=3)

    # Tabel sama dengan BASTK
    tbl = doc.add_table(rows=2, cols=9)
    tbl.style = 'Table Grid'

    HEADER = ['No.','ID Barcode','Jenis Kayu','Panjang\n(m)',
              'Ø Pangkal\n(cm)','Ø Ujung\n(cm)','Ø Rata\n(cm)','Volume\n(m³)','Keterangan']
    widths = [1.0, 2.8, 2.5, 1.6, 1.5, 1.5, 1.6, 1.6, 2.5]

    r0 = tbl.rows[0]
    for i, (h, w) in enumerate(zip(HEADER, widths)):
        c = r0.cells[i]
        c.text = h
        _set_col_width(c, w)
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after  = Pt(0)
        for run in p.runs:
            run.bold = True; run.font.size = Pt(9); run.font.name = _DIN

    r1 = tbl.rows[1]
    PLACEHOLDERS = ['{{ b.no }}','{{ b.id_barcode }}','{{ b.jenis }}',
                    '{{ b.panjang_m }}','{{ b.dp }}','{{ b.du }}',
                    '{{ b.dr }}','{{ b.volume }}','{{ b.keterangan }}']

    for_cell = r1.cells[0]
    for_cell.text = ''
    p_for = for_cell.paragraphs[0]
    p_for.paragraph_format.space_before = Pt(0)
    p_for.paragraph_format.space_after  = Pt(0)
    _run(p_for, '{%- for b in batang %}', size=8, italic=True, color=(100,100,100))
    for i, ph in enumerate(PLACEHOLDERS):
        c = r1.cells[i]
        pn = c.add_paragraph() if i == 0 else c.paragraphs[0]
        pn.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pn.paragraph_format.space_before = Pt(0)
        pn.paragraph_format.space_after  = Pt(0)
        _run(pn, ph, size=9, italic=True, color=(30,100,180))

    end_row = tbl.add_row()
    p_end = end_row.cells[0].paragraphs[0]
    p_end.paragraph_format.space_before = Pt(0)
    p_end.paragraph_format.space_after  = Pt(0)
    _run(p_end, '{%- endfor %}', size=8, italic=True, color=(100,100,100))

    tot_row = tbl.add_row()
    for j, txt in enumerate(['','TOTAL','','','','','','{{ total_volume }}','']):
        c = tot_row.cells[j]
        c.text = ''
        pt = c.paragraphs[0]
        pt.paragraph_format.space_before = Pt(0)
        pt.paragraph_format.space_after  = Pt(0)
        _run(pt, txt, size=9, bold=(j==1), italic=(j==7), color=(30,100,180) if j==7 else None)

    _para(doc, 'Total: {{ total_batang }} batang, Volume: {{ total_volume }} m³',
          size=10, before=6, after=6, italic=True, color=(30,100,180))

    _tanda_tangan(doc,
        kiri_jabatan='GANISPH PKB — PT. ITCI Kartika Utama',
        kiri_nama_var='pihak_pertama',
        kanan_jabatan='Perwakilan Pembeli',
        kanan_nama_var='pihak_kedua')

    _para(doc, 'No. Reg. GANISPH: {{ no_reg_ganisph }}', size=9,
          italic=True, color=(100,100,100), after=0)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ═══════════════════════════════════════════════════════════════════════════
# Rekap SKSHHK Template (.docx)
# ═══════════════════════════════════════════════════════════════════════════

def buat_template_rekap_skshhk() -> bytes:
    """
    Template Rekap SKSHHK Word.

    Variabel: {{ no_skshhk }}, {{ pembeli }}, {{ tanggal }}, {{ no_dkb }},
              {{ total_batang }}, {{ total_volume }}
    Loop:    {% for b in batang %}...{% endfor %}
    """
    doc = Document()
    sec = doc.sections[0]
    sec.page_width  = Cm(21); sec.page_height = Cm(29.7)
    sec.left_margin = Cm(2.5); sec.right_margin = Cm(2.0)
    sec.top_margin  = Cm(2.5); sec.bottom_margin = Cm(2.0)

    _add_letterhead(doc, '')
    _hr(doc)

    _para(doc, 'REKAPITULASI KAYU BULAT', bold=True, size=13, align='center', before=4, after=1)
    _para(doc, 'SKSHHK No. {{ no_skshhk }}', size=11, align='center',
          italic=True, color=(30,100,180), after=8)

    _info_row(doc, 'Tanggal',    'tanggal')
    _info_row(doc, 'Pembeli',    'pembeli')
    _info_row(doc, 'No. DKB',   'no_dkb', after=8)

    tbl = doc.add_table(rows=2, cols=7)
    tbl.style = 'Table Grid'

    HDR  = ['No.','Jenis Kayu','Panjang (m)','Ø Pangkal (cm)','Ø Ujung (cm)','Ø Rata (cm)','Volume (m³)']
    WDTH = [0.8, 3.0, 2.0, 2.3, 2.3, 2.3, 2.0]
    PHS  = ['{{ b.no }}','{{ b.jenis }}','{{ b.panjang_m }}',
            '{{ b.dp }}','{{ b.du }}','{{ b.dr }}','{{ b.volume }}']

    r0 = tbl.rows[0]
    for i, (h, w) in enumerate(zip(HDR, WDTH)):
        c = r0.cells[i]; c.text = h; _set_col_width(c, w)
        p = c.paragraphs[0]; p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0); p.paragraph_format.space_after = Pt(0)
        for run in p.runs: run.bold = True; run.font.size = Pt(9); run.font.name = _DIN

    r1 = tbl.rows[1]
    for_cell = r1.cells[0]; for_cell.text = ''
    pf = for_cell.paragraphs[0]; pf.paragraph_format.space_before = Pt(0); pf.paragraph_format.space_after = Pt(0)
    _run(pf, '{%- for b in batang %}', size=8, italic=True, color=(100,100,100))

    for i, ph in enumerate(PHS):
        c = r1.cells[i]
        pn = c.add_paragraph() if i == 0 else c.paragraphs[0]
        pn.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pn.paragraph_format.space_before = Pt(0); pn.paragraph_format.space_after = Pt(0)
        _run(pn, ph, size=9, italic=True, color=(30,100,180))

    er = tbl.add_row()
    pe = er.cells[0].paragraphs[0]; pe.paragraph_format.space_before = Pt(0); pe.paragraph_format.space_after = Pt(0)
    _run(pe, '{%- endfor %}', size=8, italic=True, color=(100,100,100))

    tr = tbl.add_row()
    for j, txt in enumerate(['','TOTAL','','','','','{{ total_volume }}']):
        c = tr.cells[j]; c.text = ''
        p = c.paragraphs[0]; p.paragraph_format.space_before = Pt(0); p.paragraph_format.space_after = Pt(0)
        _run(p, txt, size=9, bold=(j==1), italic=(j==6), color=(30,100,180) if j==6 else None)

    _para(doc, 'Total: {{ total_batang }} batang | Volume: {{ total_volume }} m³',
          size=10, before=6, italic=True, color=(30,100,180))

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ═══════════════════════════════════════════════════════════════════════════
# Rekap Penjualan Template (.xlsx)
# ═══════════════════════════════════════════════════════════════════════════

def buat_template_rekap_penjualan() -> bytes:
    """
    Buat file template xlsx untuk Rekap Penjualan.

    Struktur yang HARUS dipertahankan:
      Baris 1–2 : Judul & nama perusahaan (bebas edit teks/warna)
      Baris 3   : C3 = {{ nama_pembeli }}, G3 = {{ periode_label }}  ← variabel diganti sistem
      Baris 4   : Spacer (kosong, bisa dihapus)
      Baris 5   : Sub-header kelas diameter (bebas edit)
      Baris 6   : Header kolom — JANGAN ubah posisi kolom A–N
      Baris 7+  : Diisi otomatis oleh sistem (hapus/tambah baris aman)

    Variabel {{ }} tersedia di baris 1–6:
      {{ nama_pembeli }}   — nama pembeli atau 'Semua Pembeli'
      {{ periode_label }}  — misal '1 April 2026 s/d 30 April 2026'
    """
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Rekap Penjualan"

    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation  = 'landscape'
    ws.page_setup.paperSize    = 9  # A4

    col_widths = {
        'A': 5, 'B': 14, 'C': 22, 'D': 22, 'E': 24, 'F': 14,
        'G': 10, 'H': 10, 'I': 10, 'J': 10, 'K': 10, 'L': 10,
        'M': 12, 'N': 14,
    }
    for col, w in col_widths.items():
        ws.column_dimensions[col].width = w

    thin  = Side(style='thin')
    T_ALL = Border(left=thin, right=thin, top=thin, bottom=thin)

    def sf(cell, bold=False, size=10, halign='left', valign='center',
           color='000000', fill_hex=None, wrap=False, border=None):
        cell.font      = Font(name='DIN Light', bold=bold, size=size, color=color)
        cell.alignment = Alignment(horizontal=halign, vertical=valign, wrap_text=wrap)
        if fill_hex:
            cell.fill = PatternFill('solid', fgColor=fill_hex)
        if border:
            cell.border = border

    # Baris 1: Judul
    ws.merge_cells('A1:N1')
    ws.row_dimensions[1].height = 24
    c = ws['A1']
    c.value = 'REKAPITULASI PENJUALAN KAYU BULAT'
    sf(c, bold=True, size=14, halign='center', color='FFFFFF', fill_hex='1F3864')

    # Baris 2: Sub-judul
    ws.merge_cells('A2:N2')
    ws.row_dimensions[2].height = 18
    c2 = ws['A2']
    c2.value = 'PT. ITCI KARTIKA UTAMA'
    sf(c2, bold=True, size=11, halign='center', color='FFFFFF', fill_hex='2E4057')

    # Baris 3: Pembeli & Periode — menggunakan {{ }} agar diganti sistem
    ws.row_dimensions[3].height = 16
    ws.merge_cells('A3:B3')
    ws['A3'].value = 'Pembeli'
    sf(ws['A3'], bold=True, size=10)
    ws.merge_cells('C3:E3')
    ws['C3'].value = '{{ nama_pembeli }}'
    sf(ws['C3'], size=10, color='1a56a0')

    ws['F3'].value = 'Periode'
    sf(ws['F3'], bold=True, size=10)
    ws.merge_cells('G3:J3')
    ws['G3'].value = '{{ periode_label }}'
    sf(ws['G3'], size=10, color='1a56a0')

    # Baris 4: Spacer
    ws.row_dimensions[4].height = 6

    # Baris 5: Sub-header kelas diameter
    ws.row_dimensions[5].height = 14
    ws.merge_cells('G5:L5')
    ws['G5'].value = 'Kelas Diameter (btg / m³)'
    sf(ws['G5'], bold=True, size=9, halign='center', color='FFFFFF',
       fill_hex='415A77', border=T_ALL)
    for col_idx in [1, 2, 3, 4, 5, 6, 13, 14]:
        sf(ws.cell(5, col_idx), fill_hex='415A77')

    # Baris 6: Header kolom
    ws.row_dimensions[6].height = 36
    HEADERS = [
        ('No.',            'A'), ('Tanggal',        'B'),
        ('No. SKSHHK',     'C'), ('No. DKB',        'D'),
        ('Pembeli',        'E'), ('Kel. Jenis',      'F'),
        ('≤19 cm\n(btg/m³)', 'G'), ('20-29 cm\n(btg/m³)', 'H'),
        ('30-39 cm\n(btg/m³)', 'I'), ('40-49 cm\n(btg/m³)', 'J'),
        ('50-59 cm\n(btg/m³)', 'K'), ('≥60 cm\n(btg/m³)', 'L'),
        ('Total\nBatang',  'M'), ('Total\nVol (m³)', 'N'),
    ]
    for h_text, col_letter in HEADERS:
        c = ws[f'{col_letter}6']
        c.value = h_text
        sf(c, bold=True, size=9, halign='center', valign='center',
           color='FFFFFF', fill_hex='1F3864', wrap=True, border=T_ALL)

    # Baris 7: Penanda awal data — baris ini DIHAPUS oleh sistem saat generate
    ws.row_dimensions[7].height = 14
    ws.merge_cells('A7:N7')
    ws['A7'].value = (
        '▼ Baris 7 ke bawah diisi otomatis. '
        'Anda boleh tambah baris contoh di sini — semua akan diganti saat generate ▼'
    )
    sf(ws['A7'], size=8, halign='center', color='888888', fill_hex='FFF9C4')

    ws.freeze_panes = 'A7'

    # ── Sheet Petunjuk ───────────────────────────────────────────────────────
    wp = wb.create_sheet("Petunjuk Edit")
    wp.sheet_view.showGridLines = False
    wp.column_dimensions['A'].width = 22
    wp.column_dimensions['B'].width = 55

    def _p(r, a, b, bold_a=False):
        ca = wp.cell(r, 1, value=a)
        cb = wp.cell(r, 2, value=b)
        ca.font = Font(name='DIN Light', bold=bold_a, size=10)
        cb.font = Font(name='DIN Light', size=10)
        ca.alignment = Alignment(vertical='center')
        cb.alignment = Alignment(vertical='center', wrap_text=True)
        wp.row_dimensions[r].height = 18

    wp.merge_cells('A1:B1')
    c_hdr = wp['A1']
    c_hdr.value = 'PETUNJUK EDIT — Template Rekap Penjualan'
    c_hdr.font  = Font(name='DIN Light', bold=True, size=13, color='FFFFFF')
    c_hdr.fill  = PatternFill('solid', fgColor='1F3864')
    c_hdr.alignment = Alignment(horizontal='center', vertical='center')
    wp.row_dimensions[1].height = 28

    r = 3
    _p(r, 'BAGIAN YANG BISA DIEDIT', '', bold_a=True); r += 1
    _p(r, 'Baris 1', 'Judul: ubah teks, warna latar, font sesuai selera'); r += 1
    _p(r, 'Baris 2', 'Nama perusahaan: ubah teks, warna latar, font sesuai selera'); r += 1
    _p(r, 'Baris 3', 'Label "Pembeli" / "Periode" — jangan ubah sel C3 dan G3'); r += 1
    _p(r, 'Baris 5', 'Sub-header Kelas Diameter — boleh ubah teks dan warna'); r += 1
    _p(r, 'Baris 6', 'Header kolom — boleh ubah teks/warna, JANGAN tambah/hapus kolom'); r += 1
    r += 1
    _p(r, 'SEL YANG TIDAK BOLEH DIHAPUS', '', bold_a=True); r += 1
    _p(r, 'C3', '{{ nama_pembeli }} — diganti otomatis dengan nama pembeli'); r += 1
    _p(r, 'G3', '{{ periode_label }} — diganti otomatis dengan rentang tanggal'); r += 1
    r += 1
    _p(r, 'VARIABEL {{ }} TERSEDIA', '', bold_a=True); r += 1
    _p(r, '{{ nama_pembeli }}', 'Nama pembeli yang dipilih, atau "Semua Pembeli"'); r += 1
    _p(r, '{{ periode_label }}', 'Contoh: "1 April 2026 s/d 30 April 2026"'); r += 1
    _p(r, '{{ tgl_dari }}',      'Tanggal mulai (format YYYY-MM-DD)'); r += 1
    _p(r, '{{ tgl_ke }}',        'Tanggal akhir (format YYYY-MM-DD)'); r += 1
    r += 1
    _p(r, 'STRUKTUR DATA', '', bold_a=True); r += 1
    _p(r, 'Kolom A', 'No. urut'); r += 1
    _p(r, 'Kolom B', 'Tanggal SKSHHK'); r += 1
    _p(r, 'Kolom C', 'No. SKSHHK'); r += 1
    _p(r, 'Kolom D', 'No. DKB / eLHP'); r += 1
    _p(r, 'Kolom E', 'Pembeli'); r += 1
    _p(r, 'Kolom F', 'Kelompok Jenis (Meranti / RC / KI)'); r += 1
    _p(r, 'Kolom G–L', 'Kelas diameter: nilai "btg/volume m³", misal "5/1.23"'); r += 1
    _p(r, 'Kolom M', 'Total batang'); r += 1
    _p(r, 'Kolom N', 'Total volume (m³)'); r += 1

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ═══════════════════════════════════════════════════════════════════════════
# Lampiran BAPB Template (.xlsx)
# ═══════════════════════════════════════════════════════════════════════════

def buat_template_lampiran_bapb() -> bytes:
    """
    Template referensi Lampiran BAPB Excel — format ITCI.FRM.PUH.01.10.00.

    File ini menampilkan CONTOH OUTPUT yang dihasilkan sistem (format No.141).
    Output aktual selalu menggunakan kode bap_excel_service, sehingga:
    - Anda bebas mengedit tampilan template ini sebagai referensi
    - Sheet "Petunjuk Edit" berisi daftar variabel yang tersedia
    """
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Lampiran BAPB"
    ws.sheet_view.showGridLines = False

    thin   = Side(style='thin')
    thick  = Side(style='medium')
    double = Side(style='double')
    no_s   = Side()
    T_ALL  = Border(left=thin, right=thin, top=thin, bottom=thin)

    for col, w in [('A', 6.33), ('B', 32.66), ('C', 17.66), ('D', 11.66),
                   ('E', 10.66), ('F', 12.44), ('G', 9.33), ('H', 12.66), ('I', 24.66)]:
        ws.column_dimensions[col].width = w

    def sf(cell, bold=False, size=11, halign='left', valign='center',
           wrap=False, fill_hex=None, border=None, color='000000', underline=False):
        ul = 'single' if underline else None
        cell.font = Font(name='DIN Light', bold=bold, size=size, color=color, underline=ul)
        cell.alignment = Alignment(horizontal=halign, vertical=valign, wrap_text=wrap)
        if fill_hex:
            cell.fill = PatternFill('solid', fgColor=fill_hex)
        if border:
            cell.border = border

    # ── Baris 1: Nomor lampiran ──────────────────────────────────────
    ws.merge_cells('A1:I1')
    ws['A1'].value = 'Lampiran.  Berita Acara Pengukuran Bersama No. {{ nomor_ba }}'
    sf(ws['A1'], bold=True, size=11)
    ws.row_dimensions[1].height = 16

    # ── Baris 3–4: Judul utama ───────────────────────────────────────
    ws.row_dimensions[3].height = 18
    ws.merge_cells('A3:I3')
    ws['A3'].value = 'DAFTAR KAYU BULAT'
    sf(ws['A3'], bold=True, size=11, halign='center')

    ws.row_dimensions[4].height = 16
    ws.merge_cells('A4:I4')
    ws['A4'].value = 'BATANG PERBATANG'
    sf(ws['A4'], bold=True, size=11, halign='center')

    ws.row_dimensions[5].height = 15

    # ── Baris 6: Header PENJUAL / PEMBELI ────────────────────────────
    # Pre-set border baris 6–11
    for rr in range(6, 12):
        for c in range(1, 10):
            b_left   = thick if c == 1 else (thin if c == 5 else no_s)
            b_right  = thick if c == 9 else (thin if c in (4, 5) else no_s)
            b_top    = thick if rr == 6 else no_s
            b_bottom = thin  if rr == 6 else no_s
            ws.cell(rr, c).border = Border(
                left=b_left, right=b_right, top=b_top, bottom=b_bottom)

    ws.row_dimensions[6].height = 15
    for c_idx in range(1, 5):
        sf(ws.cell(6, c_idx), bold=True, halign='center')
    ws.cell(6, 1).value = 'PENJUAL'
    ws.merge_cells('A6:D6')

    for c_idx in range(6, 10):
        sf(ws.cell(6, c_idx), bold=True, halign='center')
    ws.cell(6, 6).value = 'PEMBELI'
    ws.merge_cells('F6:I6')

    # Baris 7–11: isi PENJUAL / PEMBELI
    penjual_rows = [
        ('Nama',      'PT. ITCI Kartika Utama'),
        ('Alamat',    'Jln. Letjen Suprapto RT. 7 No. 11 Kel. Baru Ulu'),
        (None,        'Kec. Balikpapan Barat'),
        ('Loka Muat', '{{ nama_tpk }}'),
        ('Volume',    '{{ total_volume }} m³'),
    ]
    pembeli_rows = [
        ('Nama',         '{{ nama_pembeli }}'),
        ('Alamat',       '{{ alamat_pembeli }}'),
        (None,           ''),
        ('Tujuan',       '{{ tujuan_pembeli }}'),
        ('Loka Bongkar', '{{ lokasi_bongkar }}'),
    ]
    for i, ((lbl_p, val_p), (lbl_b, val_b)) in enumerate(zip(penjual_rows, pembeli_rows)):
        rr = 7 + i
        ws.row_dimensions[rr].height = 24 if i in (1, 2) else 14
        if lbl_p:
            ws.cell(rr, 2).value = lbl_p
        ws.cell(rr, 3).value = (f': {val_p}' if lbl_p else f'  {val_p}')
        ws.merge_cells(start_row=rr, start_column=3, end_row=rr, end_column=4)
        for c_idx in [2, 3, 4]:
            sf(ws.cell(rr, c_idx), wrap=True)
        if lbl_b:
            ws.cell(rr, 6).value = lbl_b
        ws.cell(rr, 7).value = (f': {val_b}' if lbl_b else f'  {val_b}')
        ws.merge_cells(start_row=rr, start_column=7, end_row=rr, end_column=9)
        for c_idx in [6, 7, 8, 9]:
            sf(ws.cell(rr, c_idx), wrap=True)

    ws.row_dimensions[12].height = 10

    # ── Baris 13–14: Header tabel ─────────────────────────────────────
    ws.row_dimensions[13].height = 22
    ws.row_dimensions[14].height = 16
    for rr in range(13, 15):
        for cc in range(1, 10):
            sf(ws.cell(rr, cc), bold=False, halign='center', valign='center', wrap=True,
               border=T_ALL)

    ws.cell(13, 1).value = 'No.'
    ws.cell(13, 2).value = 'ID Barcode'
    ws.cell(13, 3).value = 'Jenis Kayu'
    ws.cell(13, 4).value = 'Panjang\n(m)'
    ws.cell(13, 5).value = 'Diameter (cm)'
    ws.cell(14, 5).value = 'Pangkal'
    ws.cell(14, 6).value = 'Ujung'
    ws.cell(14, 7).value = 'Rata-rata'
    ws.cell(13, 8).value = 'Volume\n(m³)'
    ws.cell(13, 9).value = 'Keterangan'

    for cc in range(1, 10):
        old = ws.cell(14, cc).border
        ws.cell(14, cc).border = Border(
            left=old.left, right=old.right, top=old.top, bottom=double)
    ws.merge_cells('A13:A14'); ws.merge_cells('B13:B14'); ws.merge_cells('C13:C14')
    ws.merge_cells('D13:D14'); ws.merge_cells('E13:G13'); ws.merge_cells('H13:H14')
    ws.merge_cells('I13:I14')

    # ── Baris 15: Contoh baris data ───────────────────────────────────
    ws.row_dimensions[15].height = 13
    sample = [1, 'ITCI-20260401-001', 'Meranti', 6.0, 45, 38, 41, 0.84, 'BAIK : 0']
    for ci, val in enumerate(sample, 1):
        c = ws.cell(15, ci, value=val)
        sf(c, size=9, halign='center', border=T_ALL)
        c.fill = PatternFill('solid', fgColor='FFF9C4')

    ws.merge_cells('A16:I16')
    ws['A16'].value = '↑ Baris 15 = contoh format data (baris ini tidak ada di output nyata)'
    sf(ws['A16'], size=8, halign='center', color='888888')
    ws.row_dimensions[16].height = 12

    ws.freeze_panes = 'A15'

    # ── Sheet Petunjuk ───────────────────────────────────────────────
    wp = wb.create_sheet("Petunjuk Edit")
    wp.sheet_view.showGridLines = False
    wp.column_dimensions['A'].width = 25
    wp.column_dimensions['B'].width = 60

    def _p(r, a, b, bold_a=False, hdr=False):
        if hdr:
            wp.merge_cells(f'A{r}:B{r}')
            c = wp.cell(r, 1, value=a)
            c.font = Font(name='DIN Light', bold=True, size=11, color='FFFFFF')
            c.fill = PatternFill('solid', fgColor='1F3864')
            c.alignment = Alignment(horizontal='center', vertical='center')
            wp.row_dimensions[r].height = 24
            return
        ca = wp.cell(r, 1, value=a)
        cb = wp.cell(r, 2, value=b)
        ca.font = Font(name='DIN Light', bold=bold_a, size=10)
        cb.font = Font(name='DIN Light', size=10)
        ca.alignment = Alignment(vertical='center')
        cb.alignment = Alignment(vertical='center', wrap_text=True)
        wp.row_dimensions[r].height = 18

    _p(1, 'PETUNJUK EDIT — Template Lampiran BAPB', '', hdr=True)
    r = 3
    _p(r, 'CATATAN PENTING', '', bold_a=True); r += 1
    _p(r, '',
       'Format output Lampiran BAPB mengikuti standar ITCI.FRM.PUH.01.10.00 '
       '(seperti file No.141). Sheet "Lampiran BAPB" di file ini hanyalah '
       'CONTOH REFERENSI untuk melihat struktur tabel.'); r += 1
    r += 1
    _p(r, 'VARIABEL {{ }} TERSEDIA', '', bold_a=True); r += 1
    _p(r, '{{ nomor_ba }}',       'Nomor urut BA, misal: 141'); r += 1
    _p(r, '{{ nama_pembeli }}',   'Nama pembeli kayu'); r += 1
    _p(r, '{{ alamat_pembeli }}', 'Alamat pembeli'); r += 1
    _p(r, '{{ tujuan_pembeli }}', 'Tujuan pengiriman pembeli'); r += 1
    _p(r, '{{ lokasi_bongkar }}', 'Lokasi bongkar muat'); r += 1
    _p(r, '{{ nama_tpk }}',       'Nama TPK sumber kayu'); r += 1
    _p(r, '{{ total_volume }}',   'Total volume m³ (format angka, misal: 12.34)'); r += 1
    _p(r, '{{ tanggal_ba }}',     'Tanggal BA dalam bahasa Indonesia, misal: "10 April 2026"'); r += 1
    _p(r, '{{ petugas_ganisph }}','Nama GANISPH PKB'); r += 1
    _p(r, '{{ no_reg_ganisph }}', 'Nomor Register GANISPH'); r += 1
    r += 1
    _p(r, 'STRUKTUR TABEL DATA', '', bold_a=True); r += 1
    _p(r, 'Kolom A', 'No. urut per kelompok'); r += 1
    _p(r, 'Kolom B', 'ID Barcode / ID Kayu'); r += 1
    _p(r, 'Kolom C', 'Jenis kayu'); r += 1
    _p(r, 'Kolom D', 'Panjang (m)'); r += 1
    _p(r, 'Kolom E', 'Diameter pangkal (cm)'); r += 1
    _p(r, 'Kolom F', 'Diameter ujung (cm)'); r += 1
    _p(r, 'Kolom G', 'Diameter rata-rata (cm)'); r += 1
    _p(r, 'Kolom H', 'Volume (m³)'); r += 1
    _p(r, 'Kolom I', 'Keterangan (misal: BAIK : 0)'); r += 1

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ═══════════════════════════════════════════════════════════════════════════
# Public: Generate & Save semua template
# ═══════════════════════════════════════════════════════════════════════════

def generate_all_templates(overwrite=False) -> dict:
    """
    Buat semua template dasar jika belum ada (atau overwrite=True).
    Return dict {key: 'created'|'skipped'|'error'}.
    """
    tasks = {
        'bap/BAP_BASTK.docx':           buat_template_bap_bastk,
        'bap/BAP_BAPB.docx':            buat_template_bap_bapb,
        'rekap/Rekap_SKSHHK.docx':      buat_template_rekap_skshhk,
        'rekap/Rekap_Penjualan.xlsx':   buat_template_rekap_penjualan,
        'bap/Lampiran_BAPB.xlsx':       buat_template_lampiran_bapb,
    }
    result = {}
    for rel, fn in tasks.items():
        target = TEMPLATE_DIR / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists() and not overwrite:
            result[rel] = 'skipped'
            continue
        try:
            target.write_bytes(fn())
            result[rel] = 'created'
        except Exception as e:
            result[rel] = f'error: {e}'
    return result

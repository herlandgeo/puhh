"""
services/docx_service.py
Generator dokumen Word (.docx) untuk:
  - BAP (Berita Acara Pemeriksaan)
  - LMKB (Laporan Mutasi Kayu Bulat)
  - Rekap SKSHHK
"""
import io
import os
import re
import calendar
from datetime import datetime
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.oxml.ns import qn
from docx.oxml import OxmlElement


# ── Helpers ──────────────────────────────────────────────
def _set_col_width(cell, width_cm):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcW = OxmlElement('w:tcW')
    tcW.set(qn('w:w'), str(int(width_cm * 567)))
    tcW.set(qn('w:type'), 'dxa')
    tcPr.append(tcW)


_DIN      = 'DIN Light'
_LOGO_PATH = os.path.join(os.path.dirname(__file__), '..', 'logo_arsari.png')


def _spf(p, after=3):
    """Set compact paragraph spacing (space_before=0, space_after=after pt)."""
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(after)


def _gap(doc, pts=5):
    """Tambah paragraf kosong kecil sebagai pemisah antar-seksi."""
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(0)
    p.paragraph_format.line_spacing = Pt(pts)
    p.paragraph_format.left_indent  = Cm(0)   # reset agar tidak mewarisi indent
    return p


def _set_row_height(row, cm, exact=False):
    """Set tinggi baris tabel secara eksplisit."""
    tr   = row._tr
    trPr = tr.find(qn('w:trPr'))
    if trPr is None:
        trPr = OxmlElement('w:trPr')
        tr.insert(0, trPr)
    trH = OxmlElement('w:trHeight')
    trH.set(qn('w:val'),   str(int(cm * 567)))
    trH.set(qn('w:hRule'), 'exact' if exact else 'atLeast')
    trPr.append(trH)


def _remove_tbl_borders(tbl):
    """Hapus semua garis border dari tabel."""
    tbl_el = tbl._tbl
    tbl_pr = tbl_el.find(qn('w:tblPr'))
    if tbl_pr is None:
        tbl_pr = OxmlElement('w:tblPr')
        tbl_el.insert(0, tbl_pr)
    tbl_borders = OxmlElement('w:tblBorders')
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        el = OxmlElement(f'w:{edge}')
        el.set(qn('w:val'), 'none')
        tbl_borders.append(el)
    tbl_pr.append(tbl_borders)


def _add_letterhead(doc, form_no):
    """
    Tambah baris letterhead: Logo + nama perusahaan (kiri), nomor form (kanan).
    Dipakai di awal BASTK dan BAPB.
    """
    hdr = doc.add_table(rows=1, cols=2)
    _remove_tbl_borders(hdr)

    # Lebar kolom (total ~16cm = A4 - margin 3+2cm)
    left_cell  = hdr.rows[0].cells[0]
    right_cell = hdr.rows[0].cells[1]
    _set_col_width(left_cell,  11)
    _set_col_width(right_cell,  5)

    # ── Kiri: logo + nama perusahaan ──────────────────────
    p_left = left_cell.paragraphs[0]
    p_left.alignment = WD_ALIGN_PARAGRAPH.LEFT
    if os.path.exists(_LOGO_PATH):
        run_img = p_left.add_run()
        run_img.add_picture(_LOGO_PATH, width=Cm(2.04), height=Cm(2.04))
    run_nm = p_left.add_run('  PT. ITCI KARTIKA UTAMA')
    run_nm.bold      = True
    run_nm.font.size = Pt(12)
    run_nm.font.name = _DIN

    # ── Kanan: nomor form (rata kanan, bawah sel) ─────────
    right_cell.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
    p_right = right_cell.paragraphs[0]
    p_right.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run_fn = p_right.add_run(form_no)
    run_fn.font.size = Pt(9)
    run_fn.font.name = _DIN


def _add_doc_header(doc, form_no):
    """Masukkan logo+nama perusahaan+nomor form ke dalam Word section header.
    Tabel 3 kolom: [logo | nama perusahaan | nomor form]
    sehingga logo dan teks sejajar vertikal tengah dalam satu baris.
    """
    _GRAY = RGBColor(0x59, 0x59, 0x59)

    header  = doc.sections[0].header
    hdr_xml = header._element

    # 3 kolom: logo(2.3cm) | nama(8.7cm) | nomor form(5cm) = 16cm
    hdr_tbl = header.add_table(rows=1, cols=3, width=Cm(16))
    _remove_tbl_borders(hdr_tbl)
    # Geser tabel ke kiri 1.75cm agar logo mulai di 1.25cm dari tepi kiri halaman
    tbl_pr = hdr_tbl._tbl.find(qn('w:tblPr'))
    if tbl_pr is None:
        tbl_pr = OxmlElement('w:tblPr')
        hdr_tbl._tbl.insert(0, tbl_pr)
    tbl_ind = OxmlElement('w:tblInd')
    tbl_ind.set(qn('w:w'), str(int(-1.75 * 567)))
    tbl_ind.set(qn('w:type'), 'dxa')
    tbl_pr.append(tbl_ind)
    tbl_el = hdr_tbl._tbl
    # Pindahkan tabel ke posisi pertama (sebelum paragraf kosong default)
    hdr_xml.remove(tbl_el)
    hdr_xml.insert(0, tbl_el)

    logo_cell, nm_cell, fn_cell = hdr_tbl.rows[0].cells
    _set_col_width(logo_cell, 2.3)
    _set_col_width(nm_cell,   8.7)
    _set_col_width(fn_cell,   5.0)

    # ── Kolom logo: rata tengah, vertikal tengah ───────────
    logo_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    p_logo = logo_cell.paragraphs[0]
    p_logo.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_logo.paragraph_format.space_before = Pt(0)
    p_logo.paragraph_format.space_after  = Pt(0)
    if os.path.exists(_LOGO_PATH):
        run_img = p_logo.add_run()
        run_img.add_picture(_LOGO_PATH, width=Cm(2.04), height=Cm(2.04))

    # ── Kolom nama perusahaan: rata kiri, vertikal tengah ──
    nm_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    p_nm = nm_cell.paragraphs[0]
    p_nm.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p_nm.paragraph_format.space_before = Pt(0)
    p_nm.paragraph_format.space_after  = Pt(0)
    run_nm = p_nm.add_run('PT. ITCI KARTIKA UTAMA')
    run_nm.bold = True
    run_nm.font.size = Pt(12)
    run_nm.font.name = _DIN
    run_nm.font.color.rgb = _GRAY

    # ── Kolom nomor form: rata kanan, vertikal tengah ──────
    fn_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    p_fn = fn_cell.paragraphs[0]
    p_fn.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p_fn.paragraph_format.space_before = Pt(0)
    p_fn.paragraph_format.space_after  = Pt(0)
    run_fn = p_fn.add_run(form_no)
    run_fn.font.size = Pt(9)
    run_fn.font.name = _DIN
    run_fn.font.color.rgb = _GRAY

    # Paragraf trailing (kosong, wajib ada agar OOXML valid)
    trailing_p = header.paragraphs[0]
    trailing_p.paragraph_format.space_before = Pt(0)
    trailing_p.paragraph_format.space_after  = Pt(0)


def _add_doc_footer(doc):
    """
    Footer 3 kolom sesuai template:
      Kiri : www.arsari.co.id (biru, bawah)
      Tengah: Mid Plaza 2, 6th Floor  /  Jl. Jend. Sudirman ...
      Kanan : Tel. +62 21 5732284  /  Fax. +62 21 5735752
    Garis tipis di bawah teks footer.
    """
    _BLUE = RGBColor(0x00, 0x70, 0xC0)

    footer  = doc.sections[0].footer
    footer.is_linked_to_previous = False
    ftr_xml = footer._element

    # ── Tabel 3 kolom tanpa border ─────────────────────────
    ftr_tbl = footer.add_table(rows=1, cols=3, width=Cm(16))
    _remove_tbl_borders(ftr_tbl)
    tbl_el = ftr_tbl._tbl
    # Pindahkan ke depan (sebelum paragraf default)
    ftr_xml.remove(tbl_el)
    ftr_xml.insert(0, tbl_el)

    lc, cc, rc = ftr_tbl.rows[0].cells
    _set_col_width(lc, 2.0)
    _set_col_width(cc, 10.5)
    _set_col_width(rc, 3.5)

    def _fr(para, text, size=9, color=None, superscript=False):
        r = para.add_run(text)
        r.bold = True
        r.font.size = Pt(size); r.font.name = _DIN
        if color: r.font.color.rgb = color
        if superscript: r.font.superscript = True
        return r

    def _fp(cell):
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after  = Pt(0)
        return p

    # ── Kiri: www.arsari.co.id (biru, rata bawah) ─────────
    lc.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
    p_l = _fp(lc)
    p_l.alignment = WD_ALIGN_PARAGRAPH.LEFT
    _fr(p_l, 'www.arsari.co.id', color=_BLUE)

    # ── Tengah: 2 baris alamat ─────────────────────────────
    p_c1 = _fp(cc)
    p_c1.alignment = WD_ALIGN_PARAGRAPH.LEFT
    _fr(p_c1, 'Mid Plaza 2, 6')
    _fr(p_c1, 'th', superscript=True)
    _fr(p_c1, ' Floor')

    p_c2 = cc.add_paragraph()
    p_c2.paragraph_format.space_before = Pt(0)
    p_c2.paragraph_format.space_after  = Pt(0)
    p_c2.alignment = WD_ALIGN_PARAGRAPH.LEFT
    _fr(p_c2, 'Jl. Jend. Sudirman Kav. 10-11, Jakarta 10220 \u2013 Indonesia')

    # ── Kanan: Tel & Fax ──────────────────────────────────
    p_r1 = _fp(rc)
    p_r1.alignment = WD_ALIGN_PARAGRAPH.LEFT
    _fr(p_r1, 'Tel. +62 21 5732284')

    p_r2 = rc.add_paragraph()
    p_r2.paragraph_format.space_before = Pt(0)
    p_r2.paragraph_format.space_after  = Pt(0)
    p_r2.alignment = WD_ALIGN_PARAGRAPH.LEFT
    _fr(p_r2, 'Fax. +62 21 5735752')

    # Paragraf trailing (kosong, wajib ada)
    trailing_p = footer.paragraphs[-1]
    trailing_p.paragraph_format.space_before = Pt(0)
    trailing_p.paragraph_format.space_after  = Pt(0)


def _ttd_line(doc, left, right='', bold=False, underline=False, size=10.5, after=0):
    """Buat baris tanda tangan dengan tab di 8 cm (kiri | kanan)."""
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(after)
    # Tab stop kiri di 8 cm
    pPr = p._p.get_or_add_pPr()
    tabs_el = OxmlElement('w:tabs')
    tab_el  = OxmlElement('w:tab')
    tab_el.set(qn('w:val'), 'left')
    tab_el.set(qn('w:pos'), str(int(8 * 567)))
    tabs_el.append(tab_el)
    pPr.append(tabs_el)
    # Teks kiri
    rl = p.add_run(left)
    rl.bold = bold; rl.underline = underline
    rl.font.size = Pt(size); rl.font.name = _DIN
    # Teks kanan (setelah tab)
    if right:
        p.add_run('\t').font.name = _DIN
        rr = p.add_run(right)
        rr.bold = bold; rr.underline = underline
        rr.font.size = Pt(size); rr.font.name = _DIN
    return p


def _set_doc_font(doc, name=_DIN):
    """Set default font for entire document (Normal style)."""
    doc.styles['Normal'].font.name = name


def _cell_style(cell, bold=False, size=10, align="left",
                bg=None, color=None, font_name=_DIN):
    p = cell.paragraphs[0]
    p.alignment = {
        "left":   WD_ALIGN_PARAGRAPH.LEFT,
        "center": WD_ALIGN_PARAGRAPH.CENTER,
        "right":  WD_ALIGN_PARAGRAPH.RIGHT,
    }.get(align, WD_ALIGN_PARAGRAPH.LEFT)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after  = Pt(0)
    for run in p.runs:
        run.bold = bold
        run.font.size = Pt(size)
        if font_name:
            run.font.name = font_name
        if color:
            run.font.color.rgb = RGBColor(*color)
    if bg:
        tc = cell._tc
        tcPr = tc.get_or_add_tcPr()
        shd = OxmlElement('w:shd')
        shd.set(qn('w:fill'), bg)
        shd.set(qn('w:val'), 'clear')
        tcPr.append(shd)


def _header_row(table, cols, bg="1F5C3A", color=(255,255,255)):
    """Buat baris header tabel dengan latar hijau gelap teks putih."""
    row = table.add_row()
    for i, (text, width) in enumerate(cols):
        cell = row.cells[i]
        cell.text = text
        _set_col_width(cell, width)
        _cell_style(cell, bold=True, size=9, align="center", bg=bg, color=color)
    return row


def _angka(n, desimal=4):
    if n is None: return "-"
    try:
        return f"{float(n):,.{desimal}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    except:
        return str(n)


def _tgl_indo(tgl_str):
    if not tgl_str: return "-"
    BULAN = ["","Januari","Februari","Maret","April","Mei","Juni",
             "Juli","Agustus","September","Oktober","November","Desember"]
    try:
        if isinstance(tgl_str, str):
            tgl = datetime.fromisoformat(tgl_str[:10])
        else:
            tgl = tgl_str
        return f"{tgl.day} {BULAN[tgl.month]} {tgl.year}"
    except:
        return str(tgl_str)


# ════════════════════════════════════════════════════════
# HELPERS TABEL DIAMETER (BAP)
# ════════════════════════════════════════════════════════
_HARI_ID        = ['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu','Minggu']
_BULAN_ID       = ['','Januari','Februari','Maret','April','Mei','Juni',
                   'Juli','Agustus','September','Oktober','November','Desember']
_KELOMPOK_ORDER = ['Meranti','Rimba Campuran','Kayu Indah']
_D_HEADERS      = ['\u00d8 \u2264 19', '\u00d8 20-29', '\u00d8 30-39', '\u00d8 40-49', '\u00d8 \u2265 50']
_COL_W          = [0.7, 3.8, 0.8, 1.7, 1.7, 1.7, 1.7, 1.7, 2.1]  # total 16cm


def _terbilang(n: int) -> str:
    """Angka ke kata Indonesia (0-999.999)."""
    n   = int(n)
    sat = ['','satu','dua','tiga','empat','lima','enam',
           'tujuh','delapan','sembilan','sepuluh','sebelas']
    if n <= 11:  return sat[n]
    if n < 20:   return sat[n - 10] + ' belas'
    if n < 100:
        s = sat[n // 10] + ' puluh'
        return s if n % 10 == 0 else s + ' ' + sat[n % 10]
    if n < 200:  return 'seratus'  + ('' if n % 100  == 0 else ' ' + _terbilang(n % 100))
    if n < 1000: return sat[n // 100] + ' ratus' + ('' if n % 100 == 0 else ' ' + _terbilang(n % 100))
    if n < 2000: return 'seribu'   + ('' if n % 1000 == 0 else ' ' + _terbilang(n % 1000))
    return _terbilang(n // 1000) + ' ribu' + ('' if n % 1000 == 0 else ' ' + _terbilang(n % 1000))


def _tgl_kata(tgl_str) -> str:
    """'2026-03-11' → 'Rabu Tanggal Sebelas Bulan Maret Tahun Dua Ribu Dua Puluh Enam'"""
    try:
        tgl = datetime.fromisoformat(str(tgl_str)[:10]) if isinstance(tgl_str, str) else tgl_str
        return (f"{_HARI_ID[tgl.weekday()]} Tanggal {_terbilang(tgl.day).title()} "
                f"Bulan {_BULAN_ID[tgl.month]} Tahun {_terbilang(tgl.year).title()}")
    except Exception:
        return str(tgl_str)


def _grp(k: str) -> str:
    k = (k or '').lower()
    if 'meranti' in k: return 'Meranti'
    if 'indah'   in k: return 'Kayu Indah'
    return 'Rimba Campuran'


def _calc_diam(batang: list) -> dict:
    """Hitung pcs & volume per kelompok per kelas diameter."""
    res = {k: {'cnt': [0]*5, 'vol': [0.0]*5} for k in _KELOMPOK_ORDER}
    for b in batang:
        k  = _grp(b.get('kelompok_jenis', ''))
        d  = float(b.get('diameter_rata_cm') or 0)
        v  = float(b.get('volume_m3') or 0)
        ci = 0 if d <= 19 else 1 if d < 30 else 2 if d < 40 else 3 if d < 50 else 4
        res[k]['cnt'][ci] += 1
        res[k]['vol'][ci] += v
    return res


def _add_diam_table(doc, batang_list: list):
    """
    Tambahkan tabel ringkasan kelompok×kelas-diameter ke dokumen Word.
    Kolom: No | Kelompok Jenis | Sat | Ø<19 | Ø20-29 | Ø30-39 | Ø40-49 | Ø≥50 | Total
    Baris: per kelompok → 2 sub-baris (pcs / m³).
    """
    # Pisah: BPB (ada diameter / id batang) vs NBPB (stapel meter, no diameter)
    bpb_list  = [b for b in batang_list if float(b.get('diameter_rata_cm') or 0) > 0]
    nbpb_list = [b for b in batang_list if float(b.get('diameter_rata_cm') or 0) <= 0]
    d_bpb     = _calc_diam(bpb_list)
    # NBPB: agregasi volume per kelompok di kolom Ø≤19 (10-19), no pcs
    d_nbpb = {k: {'cnt': [0]*5, 'vol': [0.0]*5} for k in _KELOMPOK_ORDER}
    for b in nbpb_list:
        k = _grp(b.get('kelompok_jenis') or b.get('jenis', ''))
        v = float(b.get('volume_m3') or b.get('volume_jual') or 0)
        d_nbpb[k]['vol'][0] += v

    tbl = doc.add_table(rows=0, cols=9)
    tbl.style = 'Normal Table'   # tanpa warna/banding bawaan
    tbl_pr = tbl._tbl.find(qn('w:tblPr'))
    if tbl_pr is None:
        tbl_pr = OxmlElement('w:tblPr')
        tbl._tbl.insert(0, tbl_pr)
    # Tambah border semua sisi secara manual (bukan dari style)
    tbl_borders = OxmlElement('w:tblBorders')
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        el = OxmlElement(f'w:{edge}')
        el.set(qn('w:val'),   'single')
        el.set(qn('w:sz'),    '4')
        el.set(qn('w:space'), '0')
        el.set(qn('w:color'), 'auto')
        tbl_borders.append(el)
    tbl_pr.append(tbl_borders)
    # Kompakkan margin sel atas/bawah agar baris tidak terlalu tinggi
    cell_mar = OxmlElement('w:tblCellMar')
    for side in ('top', 'bottom'):
        el = OxmlElement(f'w:{side}')
        el.set(qn('w:w'), '20')
        el.set(qn('w:type'), 'dxa')
        cell_mar.append(el)
    tbl_pr.append(cell_mar)

    def _cw(cell, ci): _set_col_width(cell, _COL_W[ci])
    def _cs(cell, **kw): _cell_style(cell, **kw)

    def _drop_extra_paras(cell):
        """Hapus paragraf kosong sisa dari operasi merge."""
        for extra in list(cell.paragraphs[1:]):
            extra._p.getparent().remove(extra._p)

    # ── Header baris 1: No | Kelompok Jenis | Sat | Kelompok Diameter | Total ──
    h1 = tbl.add_row()
    for ci, txt in enumerate(['No', 'Kelompok Jenis', 'Sat',
                               'Kelompok Diameter (cm)', '', '', '', '', 'Total']):
        h1.cells[ci].text = txt
        _cw(h1.cells[ci], ci)
        _cs(h1.cells[ci], bold=True, size=9, align='center')
    h1.cells[3].merge(h1.cells[7])
    _drop_extra_paras(h1.cells[3])   # buang para kosong sisa merge horizontal

    # ── Header baris 2: Ø ≤ 19 .. Ø ≥ 50 ─────────────────
    h2 = tbl.add_row()
    for ci, txt in enumerate(['', '', ''] + _D_HEADERS + ['']):
        h2.cells[ci].text = txt
        _cw(h2.cells[ci], ci)
        _cs(h2.cells[ci], bold=True, size=9, align='center')
    for ci in [0, 1, 2, 8]:
        h1.cells[ci].merge(h2.cells[ci])
        mc = h1.cells[ci]
        _drop_extra_paras(mc)        # buang para kosong sisa merge vertikal
        mc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER   # teks di tengah
    _set_row_height(h1, 0.5)
    _set_row_height(h2, 0.4)

    # ── Helper: 2 baris data (pcs + m³) ──────────────────
    def _row2(no_s, label, d, bold=False):
        cnt, vol = d['cnt'], d['vol']
        tc, tv   = sum(cnt), sum(vol)
        fv = lambda v: _angka(v, 2) if v else '-'
        fc = lambda c: str(c) if c else '-'
        aligns = ['center','left','center'] + ['center']*5 + ['center']

        rp = tbl.add_row()
        for ci, (v, al) in enumerate(zip(
                [no_s, label, 'pcs'] + [fc(c) for c in cnt] + [fc(tc)], aligns)):
            rp.cells[ci].text = v
            _cw(rp.cells[ci], ci)
            _cs(rp.cells[ci], bold=bold, size=9, align=al)

        rm = tbl.add_row()
        for ci, (v, al) in enumerate(zip(
                ['','','m\u00b3'] + [fv(v) for v in vol] + [fv(tv)], aligns)):
            rm.cells[ci].text = v
            _cw(rm.cells[ci], ci)
            _cs(rm.cells[ci], bold=bold, size=9, align=al)

        rp.cells[0].merge(rm.cells[0])
        rp.cells[1].merge(rm.cells[1])
        return tc, tv

    # ── Helper: satu baris m³ saja - untuk NON BPB (ada data) ───────
    def _row_m3(no_s, label, d, bold=False):
        cnt, vol = d['cnt'], d['vol']
        tv   = sum(vol)
        fv   = lambda v: _angka(v, 2) if v else '-'
        aligns = ['center','left','center'] + ['center']*5 + ['center']
        rm = tbl.add_row()
        for ci, (v, al) in enumerate(zip(
                [no_s, label, 'm\u00b3'] + [fv(v) for v in vol] + [fv(tv)], aligns)):
            rm.cells[ci].text = v
            _cw(rm.cells[ci], ci)
            _cs(rm.cells[ci], bold=bold, size=9, align=al)
        return sum(cnt), tv

    # ── Helper: baris tunggal kosong (NON BPB) - hanya m³, tanpa pcs ──
    def _row1_empty(no_s, label, bold=False):
        r = tbl.add_row()
        for ci in range(9):
            _cw(r.cells[ci], ci)
        r.cells[0].text = no_s
        r.cells[1].text = label
        r.cells[2].text = 'm\u00b3'
        _cs(r.cells[0], size=9, align='center', bold=bold)
        _cs(r.cells[1], size=9, align='left',   bold=bold)
        _cs(r.cells[2], size=9, align='center', bold=bold)
        for ci in range(3, 9):
            r.cells[ci].text = '-'
            _cs(r.cells[ci], size=9, align='center', bold=bold)

    # ── Helper: baris header seksi ────────────────────────
    def _sec(roman, label):
        r = tbl.add_row()
        for ci in range(9):
            _cw(r.cells[ci], ci)
        r.cells[0].text = roman
        r.cells[1].text = label
        _cs(r.cells[0], bold=False, size=9, align='center')
        _cs(r.cells[1], bold=False, size=9, align='left')
        r.cells[1].merge(r.cells[8])

    # ── Seksi I: BATANG PERBATANG ─────────────────────────
    _sec('I', 'BATANG PERBATANG')
    t_bpb_cnt = [0]*5; t_bpb_vol = [0.0]*5
    for no, k in enumerate(_KELOMPOK_ORDER, 1):
        _row2(str(no), k, d_bpb[k])
        for i in range(5):
            t_bpb_cnt[i] += d_bpb[k]['cnt'][i]
            t_bpb_vol[i] += d_bpb[k]['vol'][i]
    _row2('', 'Total', {'cnt': t_bpb_cnt, 'vol': t_bpb_vol}, bold=True)

    # ── Seksi II: NON BATANG PERBATANG ──────────────
    _sec('II', 'NON BATANG PERBATANG')
    t_nbpb_vol = [0.0]*5
    has_nbpb = any(sum(d_nbpb[k]['vol']) > 0 for k in _KELOMPOK_ORDER)
    if has_nbpb:
        for no, k in enumerate(_KELOMPOK_ORDER, 1):
            if sum(d_nbpb[k]['vol']) > 0:
                _row_m3(str(no), k, d_nbpb[k])
            for i in range(5):
                t_nbpb_vol[i] += d_nbpb[k]['vol'][i]
        _row_m3('', 'Total', {'cnt': [0]*5, 'vol': t_nbpb_vol}, bold=True)
    else:
        _row1_empty('1', 'Kel. Rimba Campuran')
        _row1_empty('',  'Total', bold=True)

    # ── Total Keseluruhan (volume m³ saja) - BPB + NBPB ────
    all_vol = [t_bpb_vol[i] + t_nbpb_vol[i] for i in range(5)]
    t_all_v = sum(all_vol)
    fv = lambda v: _angka(v, 2) if v else '-'
    r_all = tbl.add_row()
    for ci in range(9):
        _cw(r_all.cells[ci], ci)
    r_all.cells[1].text = 'Total Keseluruhan'
    _cs(r_all.cells[1], bold=True, size=9, align='left')
    for ci, v in enumerate(all_vol + [t_all_v]):
        r_all.cells[3 + ci].text = fv(v)
        _cs(r_all.cells[3 + ci], bold=True, size=9, align='center')


def _ttd_tbl(doc, rows_data, col_w=7.0):
    """
    Tabel tanda tangan 2 kolom tanpa border, rata tengah halaman.
    rows_data: list of (left_text, right_text, bold, underline, size, is_gap)
      is_gap=True → baris kosong sebagai ruang tanda tangan
    """
    tbl = doc.add_table(rows=0, cols=2)
    _remove_tbl_borders(tbl)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    for left, right, bold, ul, size, is_gap in rows_data:
        row = tbl.add_row()
        _set_col_width(row.cells[0], col_w)
        _set_col_width(row.cells[1], col_w)
        if is_gap:
            _set_row_height(row, 0.6, exact=True)
            for cell in (row.cells[0], row.cells[1]):
                p = cell.paragraphs[0]
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after  = Pt(0)
        else:
            for cell, text in [(row.cells[0], left), (row.cells[1], right)]:
                p = cell.paragraphs[0]
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after  = Pt(0)
                if text:
                    r = p.add_run(text)
                    r.bold      = bold
                    r.underline = ul
                    r.font.size = Pt(size)
                    r.font.name = _DIN


# ════════════════════════════════════════════════════════
# GENERATOR BAP (BASTK)
# ════════════════════════════════════════════════════════
def buat_bap(data: dict) -> bytes:
    """
    Generate BASTK - Berita Acara Serah Terima Kayu Bulat.
    Format tabel ringkasan kelompok × kelas-diameter (ITCI.FRM.PUH.01.09.00).
    data keys: no_ba, nomor_ba, tanggal_ba, no_skshhk, no_dkb,
               pembeli, nama_tpk, kode_tpk, pihak_pertama, pihak_kedua,
               no_reg_ganisph, po_perjanjian (opsional), batang (list)
    """
    doc = Document()
    _set_doc_font(doc, _DIN)
    sec = doc.sections[0]
    sec.page_width       = Cm(21)
    sec.page_height      = Cm(29.7)
    sec.top_margin       = Cm(2.54)
    sec.bottom_margin    = Cm(2.0)
    sec.left_margin      = Cm(3.0)
    sec.right_margin     = Cm(2.5)
    sec.header_distance  = Cm(1.0)
    sec.footer_distance  = Cm(0.8)

    # Kompak: hilangkan spasi antar paragraf dari Normal style
    nml = doc.styles['Normal']
    nml.paragraph_format.space_before = Pt(0)
    nml.paragraph_format.space_after  = Pt(0)

    def _run(para, text, bold=False, size=10.5, underline=False):
        r = para.add_run(text)
        r.bold      = bold
        r.font.size = Pt(size)
        r.font.name = _DIN
        if underline: r.underline = True
        return r

    def _fc(cell, txt, bold=False, sz=10.5):
        cell.text = txt
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after  = Pt(0)
        if p.runs:
            p.runs[0].bold      = bold
            p.runs[0].font.size = Pt(sz)
            p.runs[0].font.name = _DIN

    # ── Header & Footer (Word section) ───────────────────
    _add_doc_header(doc, 'ITCI.FRM.PUH.01.09.00')
    _add_doc_footer(doc)

    # ── Judul ─────────────────────────────────────────────
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, "BERITA ACARA", bold=True, size=12)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, "SERAH TERIMA KAYU", bold=True, size=12, underline=True)

    nomor_ba = data.get('nomor_ba', data.get('no_ba', '-'))
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, f"No : {nomor_ba}")
    _gap(doc, 10)

    # ── Pembuka ───────────────────────────────────────────
    tgl_str = data.get('tanggal_ba', '')
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.first_line_indent = Cm(1.25)
    _spf(p, after=0)
    _run(p, f"Pada hari ini {_tgl_kata(tgl_str)}, kami yang bertanda tangan di bawah ini :")
    _gap(doc, 10)

    # ── Para pihak (tab-stop paragraf: label TAB : nilai) ─────
    gm_operasi = data.get('gm_operasi') or 'Jurianto'
    gm_jabatan = data.get('gm_jabatan') or 'GM Operasi'
    p2 = data.get('pihak_kedua', '__________')

    def _pihak_line(lbl, val):
        pp = doc.add_paragraph()
        _spf(pp, after=0)
        pp.paragraph_format.left_indent = Cm(1.25)
        pPr = pp._p.get_or_add_pPr()
        tabs_el = OxmlElement('w:tabs')
        tab_el  = OxmlElement('w:tab')
        tab_el.set(qn('w:val'), 'left')
        tab_el.set(qn('w:pos'), str(int(3.5 * 567)))
        tabs_el.append(tab_el)
        pPr.append(tabs_el)
        if lbl:
            _run(pp, lbl)
            pp.add_run('\t').font.name = _DIN
            _run(pp, f': {val}')
        else:
            pp.add_run('\t').font.name = _DIN
            _run(pp, val)

    _pihak_line('Nama',    gm_operasi)
    _pihak_line('Jabatan', gm_jabatan)
    p_ket1 = doc.add_paragraph()
    p_ket1.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_ket1.paragraph_format.left_indent = Cm(0)
    _spf(p_ket1, after=0)
    _run(p_ket1, 'Dalam hal ini mewakili PT. ITCI Kartika Utama dan disebut Pihak Pertama.')

    _gap(doc, 10)

    pembeli_nm = data.get('pembeli', p2)
    _pihak_line('Nama',    p2)
    _pihak_line('Jabatan', 'Pengawas Lapangan')
    p_ket2 = doc.add_paragraph()
    p_ket2.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_ket2.paragraph_format.left_indent = Cm(0)
    _spf(p_ket2, after=0)
    _run(p_ket2, f'Dalam hal ini mewakili {pembeli_nm} dan disebut Pihak Kedua.')

    _gap(doc, 10)

    # ── Tubuh ─────────────────────────────────────────────
    po = str(data.get('po_perjanjian') or '-').strip()
    # Hapus "No." di awal agar tidak jadi "No. No." di dokumen
    if po and po != '-':
        po = re.sub(r'^No\.\s*', '', po, flags=re.IGNORECASE).strip()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.left_indent = Cm(0)
    _spf(p, after=0)
    _run(p,
        f"Berdasarkan pada Purchase Order / Perjanjian Jual Beli Kayu Bulat No. {po}, "
        "dengan ini dilakukan serah terima kayu dari Pihak Pertama kepada Pihak Kedua, "
        "adapun rincian sebagai berikut :")

    # ── Tabel diameter ────────────────────────────────────
    _gap(doc, 8)
    _add_diam_table(doc, data.get('batang', []))
    _gap(doc, 8)

    # ── Penutup ───────────────────────────────────────────
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.left_indent = Cm(0)
    _spf(p, after=0)
    _run(p, "Demikian berita acara ini di buat dengan sebenar \u2013 benarnya.")

    # ── Tanda tangan ──────────────────────────────────────
    # Kiri : Diterima oleh → nama pembeli → Pengawas Lapangan
    # Kanan: Diserahkan oleh → PT ITCI → GM Operasi
    _gap(doc, 10)
    _ttd_tbl(doc, [
        ('Diterima oleh,',      'Diserahkan oleh,',       False, False, 10.5, False),
        (pembeli_nm,            'PT. ITCI Kartika Utama', False, False, 10.5, False),
        ('', '', False, False, 10.5, True),   # gap 1
        ('', '', False, False, 10.5, True),   # gap 2
        (p2,                    gm_operasi,               True,  True,  10.5, False),
        ('Pengawas Lapangan',   'GM Operasi',             False, False, 10.0, False),
    ])

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ════════════════════════════════════════════════════════
# GENERATOR BAP PENGUKURAN BERSAMA
# ════════════════════════════════════════════════════════
def buat_bap_pengukuran(data: dict) -> bytes:
    """
    Generate BAPB - Berita Acara Pengukuran Bersama Kayu Bulat.
    Format tabel ringkasan kelompok × kelas-diameter (ITCI.FRM.PUH.01.10.00).
    data keys: no_ba, nomor_ba, tanggal_ba, no_skshhk, no_dkb,
               pembeli, kode_tpk, nama_tpk, pihak_pertama, pihak_kedua,
               no_reg_ganisph, batang (list)
    """
    doc = Document()
    _set_doc_font(doc, _DIN)
    sec = doc.sections[0]
    sec.page_width       = Cm(21)
    sec.page_height      = Cm(29.7)
    sec.top_margin       = Cm(2.54)
    sec.bottom_margin    = Cm(2.0)
    sec.left_margin      = Cm(3.0)
    sec.right_margin     = Cm(2.5)
    sec.header_distance  = Cm(1.0)
    sec.footer_distance  = Cm(0.8)

    # Kompak: hilangkan spasi antar paragraf dari Normal style
    nml = doc.styles['Normal']
    nml.paragraph_format.space_before = Pt(0)
    nml.paragraph_format.space_after  = Pt(0)

    def _run(para, text, bold=False, size=10.5, underline=False):
        r = para.add_run(text)
        r.bold      = bold
        r.font.size = Pt(size)
        r.font.name = _DIN
        if underline: r.underline = True
        return r

    # ── Header & Footer (Word section) ───────────────────
    _add_doc_header(doc, 'ITCI.FRM.PUH.01.10.00')
    _add_doc_footer(doc)

    # ── Judul ─────────────────────────────────────────────
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, "BERITA ACARA", bold=True, size=12)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, "PENGUKURAN BERSAMA", bold=True, size=12, underline=True)

    nomor_raw  = data.get('nomor_ba', data.get('no_ba', '-'))
    nomor_bapb = nomor_raw.replace('BASTK-KB', 'BAPB-KB').replace('BASTK_KB', 'BAPB_KB')
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _spf(p, after=0)
    _run(p, f"No : {nomor_bapb}")
    _gap(doc, 10)

    # ── Pembuka ───────────────────────────────────────────
    tgl_str  = data.get('tanggal_ba', '')
    nama_tpk = data.get('nama_tpk') or data.get('kode_tpk', 'TPK KM88')
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.first_line_indent = Cm(1.25)
    _spf(p, after=0)
    _run(p,
        f"Pada hari ini {_tgl_kata(tgl_str)}, "
        "kami yang bertanda tangan di bawah ini :")
    _gap(doc, 10)

    # ── Para pihak (tab-stop paragraf: label TAB : nilai) ─────
    p1     = data.get('pihak_pertama', '__________')
    p2     = data.get('pihak_kedua',   '__________')
    no_reg = data.get('no_reg_ganisph', '')

    def _pihak_line(lbl, val):
        pp = doc.add_paragraph()
        _spf(pp, after=0)
        pp.paragraph_format.left_indent = Cm(1.25)
        pPr = pp._p.get_or_add_pPr()
        tabs_el = OxmlElement('w:tabs')
        tab_el  = OxmlElement('w:tab')
        tab_el.set(qn('w:val'), 'left')
        tab_el.set(qn('w:pos'), str(int(3.5 * 567)))
        tabs_el.append(tab_el)
        pPr.append(tabs_el)
        if lbl:
            _run(pp, lbl)
            pp.add_run('\t').font.name = _DIN
            _run(pp, f': {val}')
        else:
            pp.add_run('\t').font.name = _DIN
            _run(pp, val)

    pembeli_bapb = data.get('pembeli', p2)
    _pihak_line('Nama',    p1)
    _pihak_line('Jabatan', 'GANISPH PKB PT. ITCI Kartika Utama')
    _gap(doc, 10)
    _pihak_line('Nama',    p2)
    _pihak_line('Jabatan', f'Pengawas Lapangan {pembeli_bapb}'.strip())
    _gap(doc, 10)

    # ── Tubuh ─────────────────────────────────────────────
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.left_indent = Cm(0)
    _spf(p, after=0)
    _run(p,
        "Dengan ini melakukan Pengukuran Bersama berupa Kayu Bulat yang sudah dibayarkan "
        "PSDH-DR, adapun hasil pengukuran sebagai berikut :")

    # Baris "(Daftar kayu bulat terlampir)" italic
    p_lamp = doc.add_paragraph()
    p_lamp.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p_lamp.paragraph_format.left_indent = Cm(0)
    _spf(p_lamp, after=0)
    r_lamp = p_lamp.add_run("(Daftar kayu bulat terlampir)")
    r_lamp.italic     = True
    r_lamp.font.size  = Pt(10.5)
    r_lamp.font.name  = _DIN

    # ── Tabel diameter ────────────────────────────────────
    _gap(doc, 8)
    _add_diam_table(doc, data.get('batang', []))
    _gap(doc, 8)

    # ── Penutup ───────────────────────────────────────────
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.left_indent = Cm(0)
    _spf(p, after=0)
    _run(p, "Demikian berita acara ini di buat dengan sebenar \u2013 benarnya.")

    # ── Tanda tangan ──────────────────────────────────────
    # Kiri : nama perusahaan pembeli → Pengawas Lapangan
    # Kanan: PT ITCI → GANISPH PKB
    _gap(doc, 10)
    extra_reg = [('', f'No. Reg : {no_reg}', False, False, 10.0, False)] if no_reg else []
    _ttd_tbl(doc, [
        (pembeli_bapb,        'PT. ITCI Kartika Utama', False, False, 10.5, False),
        ('Pengawas Lapangan', 'GANISPH PKB',            False, False, 10.0, False),
        ('', '', False, False, 10.5, True),   # gap 1
        ('', '', False, False, 10.5, True),   # gap 2
        (p2,  p1,   True, True,  10.5, False),
    ] + extra_reg)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ════════════════════════════════════════════════════════
# GENERATOR LMKB
# ════════════════════════════════════════════════════════
def buat_lmkb(data: dict) -> bytes:
    """
    Generate LMKB Word document.
    data: output dari lmkb_service.hitung_lmkb()
    """
    doc = Document()
    section = doc.sections[0]
    section.top_margin    = Cm(2.5)
    section.bottom_margin = Cm(2.5)
    section.left_margin   = Cm(2.5)
    section.right_margin  = Cm(2)
    section.page_width    = Cm(33.87)  # A4 landscape

    h = data["header"]
    detail = data["detail"]
    total  = data["total"]

    # ── KOP ──
    kop = doc.add_paragraph()
    kop.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = kop.add_run("LAPORAN MUTASI KAYU BULAT STAPEL METER")
    r.bold = True; r.font.size = Pt(14)

    sub = doc.add_paragraph()
    sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
    sub.add_run(f"PT. ITCI Kartika Utama - TPK {h.get('kode_tpk','')}").font.size = Pt(11)

    sub2 = doc.add_paragraph()
    sub2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    sub2.add_run(
        f"Periode: {h.get('nama_bulan','')} {h.get('tahun','')}  "
        f"({h.get('periode','')})"
    ).font.size = Pt(11)
    doc.add_paragraph()

    # ── Tabel LMKB ──
    cols_def = [
        ("No", 0.7), ("Jenis Kayu", 3.5), ("Kelompok", 2),
        ("Saldo Awal\n(Batang)", 2.2), ("Saldo Awal\n(m³)", 2.2),
        ("Masuk\n(Batang)", 2), ("Masuk\n(m³)", 2),
        ("Keluar\n(Batang)", 2), ("Keluar\n(m³)", 2),
        ("Saldo Akhir\n(Batang)", 2.2), ("Saldo Akhir\n(m³)", 2.2),
    ]

    tbl = doc.add_table(rows=0, cols=len(cols_def))
    tbl.style = "Table Grid"

    # Header
    hdr = tbl.add_row()
    for i, (text, width) in enumerate(cols_def):
        c = hdr.cells[i]
        c.text = text
        _set_col_width(c, width)
        _cell_style(c, bold=True, size=9, align="center",
                    bg="1F5C3A", color=(255,255,255))

    # Baris data
    for i, r in enumerate(detail, 1):
        row = tbl.add_row()
        vals = [
            str(i),
            r["jenis"],
            r["kelompok_jenis"],
            str(r["saldo_awal_batang"]),
            _angka(r["saldo_awal_volume"], 4),
            str(r["masuk_batang"]),
            _angka(r["masuk_volume"], 4),
            str(r["keluar_batang"]),
            _angka(r["keluar_volume"], 4),
            str(r["saldo_akhir_batang"]),
            _angka(r["saldo_akhir_volume"], 4),
        ]
        aligns = ["center","left","center","center","right",
                  "center","right","center","right","center","right"]
        bg = "F1F8E9" if i % 2 == 0 else None
        for j, (val, al) in enumerate(zip(vals, aligns)):
            row.cells[j].text = val
            _set_col_width(row.cells[j], cols_def[j][1])
            _cell_style(row.cells[j], size=9, align=al, bg=bg)

    # Baris Total
    tot_row = tbl.add_row()
    tot_row.cells[0].merge(tot_row.cells[2])
    tot_row.cells[0].text = "TOTAL"
    _cell_style(tot_row.cells[0], bold=True, size=10, align="center", bg="C8E6C9")

    tot_vals = [
        str(total["saldo_awal_b"]),   _angka(total["saldo_awal_v"], 4),
        str(total["masuk_b"]),         _angka(total["masuk_v"],     4),
        str(total["keluar_b"]),        _angka(total["keluar_v"],    4),
        str(total["saldo_akhir_b"]),   _angka(total["saldo_akhir_v"], 4),
    ]
    tot_aligns = ["center","right","center","right","center","right","center","right"]
    for j, (val, al) in enumerate(zip(tot_vals, tot_aligns)):
        c = tot_row.cells[j + 3]
        c.text = val
        _cell_style(c, bold=True, size=9, align=al, bg="C8E6C9")

    # ── Tanda tangan ──
    _last_day = calendar.monthrange(int(data['header']['tahun']), int(data['header']['bulan']))[1]
    _tgl_ttd  = f"{data['header']['tahun']}-{str(data['header']['bulan']).zfill(2)}-{_last_day:02d}"
    doc.add_paragraph()
    ttd = doc.add_paragraph()
    ttd.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    ttd.add_run(
        f"{_tgl_indo(_tgl_ttd)}\n"
        "Kepala TPK,\n\n\n\n"
        "(__________________________)\n"
        "NIP/NIK: "
    ).font.size = Pt(11)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()


# ════════════════════════════════════════════════════════
# GENERATOR REKAP SKSHHK
# ════════════════════════════════════════════════════════
def buat_rekap_skshhk(data: dict) -> bytes:
    """
    Rekap batang per SKSHHK - untuk lampiran BAP.
    data keys: no_skshhk, pembeli, tanggal, no_dkb, batang (list)
    """
    doc = Document()
    section = doc.sections[0]
    section.top_margin    = Cm(2.5)
    section.bottom_margin = Cm(2.5)
    section.left_margin   = Cm(3)
    section.right_margin  = Cm(2)

    # Judul
    judul = doc.add_paragraph()
    judul.alignment = WD_ALIGN_PARAGRAPH.CENTER
    judul.add_run("REKAPITULASI KAYU BULAT").bold = True
    judul.runs[0].font.size = Pt(13)

    doc.add_paragraph(f"No. SKSHHK  : {data.get('no_skshhk','-')}")
    doc.add_paragraph(f"Pembeli     : {data.get('pembeli','-')}")
    doc.add_paragraph(f"Tanggal     : {_tgl_indo(data.get('tanggal','-'))}")
    doc.add_paragraph(f"No. DKB     : {data.get('no_dkb','-')}")
    doc.add_paragraph()

    cols_def = [
        ("No",1),("ID Kayu",2.2),("Jenis",3.5),("Kelompok",2),
        ("Ø rata (cm)",2),("Panjang (m)",2),("Volume (m³)",2.2),
    ]
    tbl = doc.add_table(rows=0, cols=len(cols_def))
    tbl.style = "Table Grid"
    hdr = tbl.add_row()
    for i,(txt,w) in enumerate(cols_def):
        c=hdr.cells[i]; c.text=txt
        _set_col_width(c,w)
        _cell_style(c,bold=True,size=9,align="center",bg="1F5C3A",color=(255,255,255))

    total_v = 0
    for i, b in enumerate(data.get("batang",[]), 1):
        row = tbl.add_row()
        vals=[str(i),b.get("id_kayu","-"),b.get("jenis","-"),b.get("kelompok_jenis","-"),
              _angka(b.get("diameter_rata_cm"),1),_angka(b.get("panjang_m"),2),
              _angka(b.get("volume_m3"),4)]
        aligns=["center","left","left","center","center","center","right"]
        bg="F1F8E9" if i%2==0 else None
        for j,(val,al) in enumerate(zip(vals,aligns)):
            row.cells[j].text=val; _set_col_width(row.cells[j],cols_def[j][1])
            _cell_style(row.cells[j],size=9,align=al,bg=bg)
        total_v += float(b.get("volume_m3") or 0)

    tot = tbl.add_row()
    tot.cells[0].merge(tot.cells[5])
    tot.cells[0].text=f"TOTAL  {len(data.get('batang',[]))} Batang"
    _cell_style(tot.cells[0],bold=True,size=10,align="right",bg="C8E6C9")
    tot.cells[6].text=_angka(total_v,4)
    _cell_style(tot.cells[6],bold=True,size=10,align="right",bg="C8E6C9")

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.read()

"""
services/bap_excel_service.py
Generate Excel Lampiran Berita Acara Pengukuran Bersama.
Format sesuai template ITCI.FRM.PUH.01.10.00.

PENTING: style (fill, border) HARUS di-set SEBELUM merge_cells.
         Sel yang sudah merged menjadi MergedCell dan border-nya dibaca
         dari sel boundary (top-left, top-right, bottom-left, bottom-right).
"""
import io
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, Border, Side
from openpyxl.worksheet.page import PageMargins

_NO_SIDE = Side()                  # tanpa garis
_THIN    = Side(style='thin')
_THICK   = Side(style='medium')    # outer border
_DOUBLE  = Side(style='double')
_T_ALL   = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)

BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
            "Juli","Agustus","September","Oktober","November","Desember"]


# ── helpers ────────────────────────────────────────────────────────────
def _style(cell, bold=False, size=11, halign='left', valign='center',
           wrap=False, fill=None, border=None, color='000000', numfmt=None,
           underline=False):
    ul = 'single' if underline else None
    cell.font      = Font(name='DIN Light', bold=bold, size=size,
                          color=color, underline=ul)
    cell.alignment = Alignment(horizontal=halign, vertical=valign,
                               wrap_text=wrap)
    if fill:   cell.fill          = fill
    if border: cell.border        = border
    if numfmt: cell.number_format = numfmt


def _w(ws, row, col, value='', **kw):
    cell       = ws.cell(row, col)
    cell.value = value
    _style(cell, **kw)
    return cell


def _style_range(ws, r1, c1, r2, c2, **kw):
    for r in range(r1, r2 + 1):
        for c in range(c1, c2 + 1):
            _style(ws.cell(r, c), **kw)


def _mrg(ws, r1, c1, r2, c2):
    ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)


def _kelompok(k):
    k = (k or '').lower()
    if 'meranti' in k:              return 'Meranti'
    if 'rimba' in k or k == 'rc':  return 'Rimba Campuran'
    if 'indah' in k or k == 'ki':  return 'Kayu Indah'
    return 'Rimba Campuran'


def _abbr_alamat(text: str):
    """Singkat kata alamat Indonesia dan pisah menjadi 2 baris jika perlu."""
    if not text:
        return '', ''
    for old, new in [
        ('Kecamatan ', 'Kec. '), ('kecamatan ', 'Kec. '),
        ('Kabupaten ', 'Kab. '), ('kabupaten ', 'Kab. '),
        ('Provinsi ',  'Prov. '), ('provinsi ',  'Prov. '),
        ('Kelurahan ', 'Kel. '), ('kelurahan ', 'Kel. '),
    ]:
        text = text.replace(old, new)
    # Pisah sebelum Kec. / Kab. / Prov. bila ditemukan
    for marker in ('Kec. ', 'Kab. ', 'Prov. '):
        if marker in text:
            idx = text.index(marker)
            if idx > 0:
                return text[:idx].rstrip(' ,'), text[idx:].strip()
    return text, ''


def _set_bottom(ws, r, c, side):
    """Ganti hanya bottom border tanpa mengubah sisi lain."""
    old = ws.cell(r, c).border
    ws.cell(r, c).border = Border(
        left=old.left, right=old.right, top=old.top, bottom=side)


def _set_outer_border(ws, r1, c1, r2, c2):
    """Terapkan border medium ke sisi luar range (untuk non-merged cells)."""
    for r in range(r1, r2 + 1):
        for c in range(c1, c2 + 1):
            if r not in (r1, r2) and c not in (c1, c2):
                continue
            cell = ws.cell(r, c)
            ob   = cell.border
            cell.border = Border(
                left   = _THICK if c == c1 else ob.left,
                right  = _THICK if c == c2 else ob.right,
                top    = _THICK if r == r1 else ob.top,
                bottom = _THICK if r == r2 else ob.bottom,
            )


_PRIORITAS_GARIS = {None: 0, 'thin': 1, 'medium': 2, 'double': 3}


def _samakan_garis(ws, max_row, max_col=9):
    """Sisi yang dipakai bersama dua sel bertetangga harus sama di kedua sel.

    Excel menyimpan garis per sel. Bila sel kiri menyatakan kanan=thin tetapi sel kanan
    kiri=kosong (atau top/bottom berbeda), garisnya tampak tidak konsisten. Sel gabung
    dilewati karena garisnya diatur dari sel kiri-atas (lihat _mrg dan _set_outer_border).
    Untuk tiap pasangan dipilih gaya yang paling tegas: double > medium > thin > kosong.
    """
    gabung = set()
    for mr in ws.merged_cells.ranges:
        for r in range(mr.min_row, mr.max_row + 1):
            for c in range(mr.min_col, mr.max_col + 1):
                gabung.add((r, c))

    def kuat(a, b):
        sa, sb = a.style if a else None, b.style if b else None
        return a if _PRIORITAS_GARIS[sa] >= _PRIORITAS_GARIS[sb] else b

    for r in range(1, max_row + 1):
        for c in range(1, max_col + 1):
            if (r, c) in gabung:
                continue
            cell = ws.cell(r, c)
            if c < max_col and (r, c + 1) not in gabung:
                nb = ws.cell(r, c + 1)
                sisi = kuat(cell.border.right, nb.border.left)
                cell.border = Border(left=cell.border.left, right=sisi, top=cell.border.top, bottom=cell.border.bottom)
                nb.border = Border(left=sisi, right=nb.border.right, top=nb.border.top, bottom=nb.border.bottom)
            if r < max_row and (r + 1, c) not in gabung:
                nb = ws.cell(r + 1, c)
                sisi = kuat(cell.border.bottom, nb.border.top)
                cell.border = Border(left=cell.border.left, right=cell.border.right, top=cell.border.top, bottom=sisi)
                nb.border = Border(left=nb.border.left, right=nb.border.right, top=sisi, bottom=nb.border.bottom)


# ── main ───────────────────────────────────────────────────────────────
def buat_lampiran_bapb(data: dict) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Lampiran"

    ws.page_setup.orientation   = 'portrait'
    ws.page_setup.paperSize     = 9        # A4
    ws.page_setup.scale         = 70
    ws.print_title_rows         = '1:14'
    ws.sheet_view.showGridLines = False

    # Margin: top/bottom=1.3cm, left/right=0.6cm, header/footer=0.8cm (in inches)
    ws.page_margins = PageMargins(
        left=0.236, right=0.236,
        top=0.512,  bottom=0.512,
        header=0.315, footer=0.315
    )
    ws.print_options.horizontalCentered = True
    ws.oddFooter.center.text = "Page &P of &N"
    ws.oddFooter.center.size = 10
    ws.oddFooter.center.font = "DIN Light"

    # Lebar kolom A-I
    for col, w in [('A', 6.33), ('B', 32.66), ('C', 17.66), ('D', 11.66),
                   ('E', 10.66), ('F', 12.44), ('G',  9.33),
                   ('H', 12.66), ('I', 24.66)]:
        ws.column_dimensions[col].width = w

    # ── Baris 1: nomor lampiran ───────────────────────────────────────
    nomor_lamp = (data.get('nomor_ba', '')
                  .replace('BASTK-KB', 'BAPB-KB')
                  .replace('BASTK_KB', 'BAPB_KB'))
    _w(ws, 1, 1, f"Lampiran.  Berita Acara Pengukuran Bersama No. {nomor_lamp}",
       bold=True, size=11)
    _mrg(ws, 1, 1, 1, 9)

    # ── Baris 3-4: judul utama ────────────────────────────────────────
    ws.row_dimensions[3].height = 18
    _w(ws, 3, 1, 'DAFTAR KAYU BULAT', bold=True, size=11,
       halign='center', valign='center')
    _mrg(ws, 3, 1, 3, 9)

    _w(ws, 4, 1, 'BATANG PERBATANG', bold=True, size=11,
       halign='center', valign='center')
    _mrg(ws, 4, 1, 4, 9)

    ws.row_dimensions[5].height = 15

    # ════════════════════════════════════════════════════════════════
    # Baris 6-11: Info box PENJUAL / PEMBELI
    # - Baris 6: top tebal, bottom tipis (separator header)
    # - Border antara kolom D (4) dan E (5): D-right=thin, E-left=thin
    # - Outer kiri (col 1) dan kanan (col 9): tebal
    # - Baris 11: TIDAK ada bottom (row 12 tidak ada border atas)
    # ════════════════════════════════════════════════════════════════
    total_vol = float(data.get('total_volume') or 0)

    # Step 1: Pre-set border untuk seluruh info-box SEBELUM merge
    for rr in range(6, 12):          # rows 6-11
        for c in range(1, 10):       # cols 1-9
            b_left   = _THICK if c == 1 else (_THIN if c == 5 else _NO_SIDE)
            b_right  = _THICK if c == 9 else (_THIN if c in (4, 5) else _NO_SIDE)
            b_top    = _THICK if rr == 6 else _NO_SIDE
            b_bottom = _THIN  if rr == 6 else _NO_SIDE   # thin hanya di baris 6
            ws.cell(rr, c).border = Border(
                left=b_left, right=b_right, top=b_top, bottom=b_bottom)

    # Step 2: Tulis header baris 6
    ws.row_dimensions[6].height = 15

    # PENJUAL: cols 1-4 (A-D)
    for c in range(1, 5):
        _style(ws.cell(6, c), bold=True, halign='center', valign='center')
    ws.cell(6, 1).value = 'PENJUAL'
    _mrg(ws, 6, 1, 6, 4)

    # Col 5 (E): separator - kosong, border sudah di-pre-set

    # PEMBELI: cols 6-9 (F-I)
    for c in range(6, 10):
        _style(ws.cell(6, c), bold=True, halign='center', valign='center')
    ws.cell(6, 6).value = 'PEMBELI'
    _mrg(ws, 6, 6, 6, 9)

    # Step 3: Tulis data rows (7-11) - TANPA border kwarg (border dari pre-set)
    # Alamat pembeli: singkat & pisah 2 baris; volume 0 → '-'
    alamat_pbl_l1, alamat_pbl_l2 = _abbr_alamat(data.get('alamat_pembeli', ''))
    penjual_rows = [
        ('Nama',      'PT. ITCI Kartika Utama'),
        ('Alamat',    'Jln. Letjen Suprapto RT. 7 No. 11 Kel. Baru Ulu'),
        (None,        'Kec. Balikpapan Barat'),
        ('Loka Muat', data.get('nama_tpk', 'TPK Hutan KM 88')),
        ('Volume',    f"{total_vol:.2f} m\u00b3" if total_vol else '-'),
    ]
    pembeli_rows = [
        ('Nama',         data.get('nama_pembeli', '')),
        ('Alamat',       alamat_pbl_l1),
        (None,           alamat_pbl_l2),
        ('Tujuan',       data.get('tujuan_pembeli', data.get('nama_pembeli', ''))),
        ('Loka Bongkar', data.get('lokasi_bongkar', '')),
    ]

    for i, ((lbl_p, val_p), (lbl_b, val_b)) in \
            enumerate(zip(penjual_rows, pembeli_rows)):
        rr = 7 + i
        # Baris alamat (i=1,2) diberi ruang lebih untuk wrapping
        ws.row_dimensions[rr].height = 24 if i in (1, 2) else 14

        # PENJUAL: col B=label, col C-D=merged value
        if lbl_p:
            _style(ws.cell(rr, 2), wrap=True)
            ws.cell(rr, 2).value = lbl_p
        for c in range(3, 5):
            _style(ws.cell(rr, c), wrap=True)
        ws.cell(rr, 3).value = (f': {val_p}' if lbl_p else f'  {val_p}')
        _mrg(ws, rr, 3, rr, 4)

        # PEMBELI: col F=label, col G-I=merged value
        if lbl_b:
            _style(ws.cell(rr, 6), wrap=True)
            ws.cell(rr, 6).value = lbl_b
        for c in range(7, 10):
            _style(ws.cell(rr, c), wrap=True)
        ws.cell(rr, 7).value = (f': {val_b}' if lbl_b else f'  {val_b}')
        _mrg(ws, rr, 7, rr, 9)

    ws.row_dimensions[12].height = 10   # spacer - tidak ada border

    # ════════════════════════════════════════════════════════════════
    # Baris 13-14: Header tabel
    # - Tidak bold
    # - Bottom baris terakhir = double
    # - "Rata-rata" tidak di wrap
    # ════════════════════════════════════════════════════════════════
    ws.row_dimensions[13].height = 22
    ws.row_dimensions[14].height = 16

    # Phase 1: Style SEMUA sel header rows 13-14 dengan _T_ALL SEBELUM merge
    for rr in range(13, 15):
        for cc in range(1, 10):
            _style(ws.cell(rr, cc), bold=False, halign='center',
                   valign='center', wrap=True, border=_T_ALL)
    # Rata-rata tanpa wrap
    _style(ws.cell(14, 7), bold=False, halign='center', valign='center',
           wrap=False, border=_T_ALL)

    # Phase 2: Tulis nilai header
    ws.cell(13, 1).value = 'No.'
    ws.cell(13, 2).value = 'ID Barcode'
    ws.cell(13, 3).value = 'Jenis Kayu'
    ws.cell(13, 4).value = 'Panjang\n(m)'
    ws.cell(13, 5).value = 'Diameter (cm)'
    ws.cell(14, 5).value = 'Pangkal'
    ws.cell(14, 6).value = 'Ujung'
    ws.cell(14, 7).value = 'Rata-rata'
    ws.cell(13, 8).value = 'Volume\n(m\u00b3)'
    ws.cell(13, 9).value = 'Keterangan'

    # Phase 3: Double border di baris 14 (bawah semua header) - SEBELUM merge
    # Harus SEBELUM _mrg agar border boundary merged cell terbaca dari row 14
    for cc in range(1, 10):
        _set_bottom(ws, 14, cc, _DOUBLE)

    # Phase 4: Merge cells header
    _mrg(ws, 13, 1, 14, 1)   # No.
    _mrg(ws, 13, 2, 14, 2)   # ID Barcode
    _mrg(ws, 13, 3, 14, 3)   # Jenis Kayu
    _mrg(ws, 13, 4, 14, 4)   # Panjang
    _mrg(ws, 13, 5, 13, 7)   # Diameter (cm)
    _mrg(ws, 13, 8, 14, 8)   # Volume
    _mrg(ws, 13, 9, 14, 9)   # Keterangan

    TABLE_START = 13

    # ════════════════════════════════════════════════════════════════
    # Baris data (mulai baris 15)
    # 0 → '-'
    # ════════════════════════════════════════════════════════════════
    row        = 15
    batang_all = data.get('batang', [])
    groups_def = [
        ('Meranti',        'KEL. MERANTI',        'I'),
        ('Rimba Campuran', 'KEL. RIMBA CAMPURAN', 'II'),
        ('Kayu Indah',     'KEL. KAYU INDAH',     'III'),
    ]
    group_summary = {}
    global_no     = 1

    for grp_key, grp_label, roman in groups_def:
        grp_batang = [b for b in batang_all
                      if _kelompok(b.get('kelompok_jenis', '')) == grp_key]

        # Header grup
        ws.row_dimensions[row].height = 14
        _w(ws, row, 1, roman, bold=True, halign='center', border=_T_ALL)
        _style_range(ws, row, 2, row, 9, bold=True, border=_T_ALL)
        ws.cell(row, 2).value = grp_label
        _mrg(ws, row, 2, row, 9)
        row += 1

        grp_vol = 0.0
        for b in grp_batang:
            ws.row_dimensions[row].height = 13
            vol  = float(b.get('volume_m3') or 0)
            dpan = float(b.get('diameter_pangkal_cm') or b.get('diameter_rata_cm') or 0)
            dujg = float(b.get('diameter_ujung_cm')   or b.get('diameter_rata_cm') or 0)
            drat = float(b.get('diameter_rata_cm')    or 0)
            pjg  = float(b.get('panjang_m') or 0)

            _w(ws, row, 1, global_no, halign='center', border=_T_ALL)
            _w(ws, row, 2, b.get('id_barcode') or b.get('id_kayu', ''), border=_T_ALL)
            _w(ws, row, 3, b.get('jenis', ''), border=_T_ALL)

            if pjg:
                _w(ws, row, 4, pjg, halign='center', border=_T_ALL, numfmt='0.0')
            else:
                _w(ws, row, 4, '-', halign='center', border=_T_ALL)

            _w(ws, row, 5, int(round(dpan)) if dpan else '-',
               halign='center', border=_T_ALL)
            _w(ws, row, 6, int(round(dujg)) if dujg else '-',
               halign='center', border=_T_ALL)
            _w(ws, row, 7, int(round(drat)) if drat else '-',
               halign='center', border=_T_ALL)

            if vol:
                _w(ws, row, 8, round(vol, 2), halign='right',
                   border=_T_ALL, numfmt='#,##0.00')
            else:
                _w(ws, row, 8, '-', halign='right', border=_T_ALL)

            _w(ws, row, 9, b.get('keterangan', ''), border=_T_ALL)

            grp_vol   += vol
            global_no += 1
            row       += 1

        # Baris total grup
        ws.row_dimensions[row].height = 14
        _style_range(ws, row, 1, row, 7, bold=True, border=_T_ALL)
        ws.cell(row, 2).value     = 'Total'
        ws.cell(row, 2).alignment = Alignment(horizontal='right')
        _mrg(ws, row, 1, row, 7)
        if grp_vol:
            _w(ws, row, 8, round(grp_vol, 2), bold=True, halign='right',
               border=_T_ALL, numfmt='#,##0.00')
        else:
            _w(ws, row, 8, '-', bold=True, halign='right', border=_T_ALL)
        _w(ws, row, 9, '', border=_T_ALL)

        group_summary[grp_key] = {'count': len(grp_batang), 'volume': grp_vol}
        row += 1

    TABLE_END = row - 1
    # Outer border tebal untuk tabel data (baris 13 - TABLE_END, cols 1-9)
    _set_outer_border(ws, TABLE_START, 1, TABLE_END, 9)

    # Re-apply DOUBLE ke outer perimeter header (rows 13-14)
    # _set_outer_border menerapkan THICK; header harus garis-2 (double)
    # Hanya actual Cell di row 13 (cols 6,7 adalah MergedCell dari E13:G13)
    for _cc in [1, 2, 3, 4, 5, 8, 9]:
        _oc = ws.cell(13, _cc).border
        ws.cell(13, _cc).border = Border(
            left   = _DOUBLE if _cc == 1 else _oc.left,
            right  = _DOUBLE if _cc == 9 else _oc.right,
            top    = _DOUBLE,
            bottom = _oc.bottom,
        )

    # ════════════════════════════════════════════════════════════════
    # Tabel ringkasan
    # Struktur:
    #   SUMM_START+0 │ Jenis Kayu (A-F merged, 2 rows) │ pcs │ m³ │ Ket
    #   SUMM_START+1 │  (sambungan merge)               │     │    │
    #   SUMM_START+2 │ I. │ Kel. Meranti (B-F merged)   │ n   │ v  │
    #   SUMM_START+3 │ II.│ Kel. Rimba Campuran          │ n   │ v  │
    #   SUMM_START+4 │III.│ Kel. Kayu Indah              │ n   │ v  │
    #   SUMM_START+5 │ Grand Total (A-F merged)           │ n   │ v  │
    #
    # Border: outer garis-dua untuk seluruh blok (cols 1-9)
    #         + double bottom setelah header Jenis Kayu (row SUMM_START+1)
    # ════════════════════════════════════════════════════════════════
    row += 1
    SUMM_START = row
    SUMM_END   = SUMM_START + 5   # fixed: 6 baris total

    # ── Phase 1: Pre-set SEMUA sel summary dengan outer-double-only ──
    for r in range(SUMM_START, SUMM_END + 1):
        for c in range(1, 10):
            ws.cell(r, c).border = Border(
                left   = _DOUBLE if c == 1 else _NO_SIDE,
                right  = _DOUBLE if c == 9 else _NO_SIDE,
                top    = _DOUBLE if r == SUMM_START else _NO_SIDE,
                bottom = _DOUBLE if r == SUMM_END   else _NO_SIDE,
            )

    # ── Phase 2: Tambahkan double-bottom separator bawah header Jenis Kayu ──
    for c in range(1, 10):
        old = ws.cell(SUMM_START + 1, c).border
        ws.cell(SUMM_START + 1, c).border = Border(
            left=old.left, right=old.right, top=old.top, bottom=_DOUBLE)

    # ── Phase 3: Tulis header "Jenis Kayu" dan merge ──
    ws.row_dimensions[SUMM_START].height     = 14
    ws.row_dimensions[SUMM_START + 1].height = 13

    _style(ws.cell(SUMM_START, 1), bold=True, halign='center', valign='center')
    ws.cell(SUMM_START, 1).value = 'Jenis Kayu'
    _mrg(ws, SUMM_START, 1, SUMM_START + 1, 6)   # merge A-F, 2 baris

    # G/H/I headers - no border kwarg, border dari pre-set
    # Baris SUMM_START  : "Volume" (G-H merge), "Keterangan" (I, 2-row merge)
    # Baris SUMM_START+1: "pcs" (G), "m³" (H)  ← sub-header Volume
    _w(ws, SUMM_START,     7, 'Volume',        bold=True,
       halign='center', valign='center')
    _w(ws, SUMM_START,     8, '',              halign='center', valign='center')
    _w(ws, SUMM_START,     9, 'Keterangan',    bold=True,
       halign='center', valign='center')
    _mrg(ws, SUMM_START, 7, SUMM_START, 8)             # Volume spans G-H
    _mrg(ws, SUMM_START, 9, SUMM_START + 1, 9)         # Keterangan spans 2 baris

    _w(ws, SUMM_START + 1, 7, 'pcs',           bold=True,
       halign='center', valign='center')
    _w(ws, SUMM_START + 1, 8, 'm\u00b3',       bold=True,
       halign='center', valign='center')
    row += 2

    # ── Phase 4: Data rows I / II / III ──
    for roman_lbl, key in [('I.',   'Meranti'),
                            ('II.',  'Rimba Campuran'),
                            ('III.', 'Kayu Indah')]:
        s = group_summary.get(key, {'count': 0, 'volume': 0.0})
        ws.row_dimensions[row].height = 13

        # Col A: roman numeral - border sudah dari pre-set
        _style(ws.cell(row, 1), halign='center', valign='center')
        ws.cell(row, 1).value = roman_lbl

        # Col B-F: merge dan tulis nama kelompok - NO border kwarg
        for c in range(2, 7):
            _style(ws.cell(row, c), valign='center')
        ws.cell(row, 2).value = f'Kel. {key}'
        _mrg(ws, row, 2, row, 6)

        # Col G/H/I - NO border kwarg
        _w(ws, row, 7,
           s['count'] if s['count'] else '-',
           halign='center')
        if s['volume']:
            _w(ws, row, 8, round(s['volume'], 2),
               halign='right', numfmt='#,##0.00')
        else:
            _w(ws, row, 8, '-', halign='right')
        ws.cell(row, 9).value = ''
        row += 1

    # ── Phase 5: Grand Total ──
    t_count = sum(v['count']  for v in group_summary.values())
    t_vol   = sum(v['volume'] for v in group_summary.values())
    ws.row_dimensions[row].height = 14

    for c in range(1, 7):
        _style(ws.cell(row, c), bold=True, valign='center')
    ws.cell(row, 1).value = 'Grand Total'
    _mrg(ws, row, 1, row, 6)

    _w(ws, row, 7,
       t_count if t_count else '-',
       bold=True, halign='center')
    if t_vol:
        _w(ws, row, 8, round(t_vol, 2), bold=True, halign='right',
           numfmt='#,##0.00')
    else:
        _w(ws, row, 8, '-', bold=True, halign='right')
    ws.cell(row, 9).value = ''
    # SUMM_END sudah dihitung = SUMM_START + 5 = row ini ✓

    # ════════════════════════════════════════════════════════════════
    # Tanda tangan
    # Kiri : PT ITCI / GANISPH PKB - merged cols B-E (2-5)
    # Kanan: nama pembeli - col G (7), TIDAK di-merge, tanpa prefix UD./CV./PT
    # ════════════════════════════════════════════════════════════════
    row += 2
    ganisph_nama = data.get('petugas_ganisph', '__________________________')
    pembeli_ttd  = (data.get('nama_pembeli_ttd')
                    or data.get('nama_pembeli', '__________________________'))
    nama_pbl_cmp = data.get('nama_pembeli', '')   # langsung nama tanpa prefix
    no_reg       = data.get('no_reg_ganisph', '')

    # Baris 1: nama perusahaan
    ws.row_dimensions[row].height = 14
    _style_range(ws, row, 2, row, 5, bold=True)
    ws.cell(row, 2).value = 'PT ITCI Kartika Utama'
    _mrg(ws, row, 2, row, 5)
    _style(ws.cell(row, 7), bold=True)
    ws.cell(row, 7).value = nama_pbl_cmp

    # Baris 2: jabatan
    row += 1
    ws.row_dimensions[row].height = 13
    _style_range(ws, row, 2, row, 5)
    ws.cell(row, 2).value = 'GANISPH PKB'
    _mrg(ws, row, 2, row, 5)
    _style(ws.cell(row, 7))
    ws.cell(row, 7).value = 'Pengawas Lapangan'

    # Ruang tanda tangan (3 baris kosong)
    row += 4

    # Nama dengan underline
    ws.row_dimensions[row].height = 13
    _style_range(ws, row, 2, row, 5, bold=True, underline=True)
    ws.cell(row, 2).value = ganisph_nama.upper()
    _mrg(ws, row, 2, row, 5)
    _style(ws.cell(row, 7), bold=True, underline=True)
    ws.cell(row, 7).value = pembeli_ttd.upper()

    # No. Reg di bawah nama GANISPH
    if no_reg:
        row += 1
        ws.row_dimensions[row].height = 13
        _style_range(ws, row, 2, row, 5)
        ws.cell(row, 2).value = f'No. Reg : {no_reg}'
        _mrg(ws, row, 2, row, 5)

    # Area cetak
    ws.print_area = f'A1:I{row + 1}'

    _samakan_garis(ws, row + 1)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

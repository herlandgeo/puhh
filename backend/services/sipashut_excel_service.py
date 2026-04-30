"""
services/sipashut_excel_service.py
Generate SIPASHUT Excel (Produksi & Penjualan KB) menggunakan openpyxl.

Format kolom (mengikuti referensi "Laporan SIPASHUT 2026"):
  A : No urut baris
  B : Bulan (merged per bulan)
  C : Kategori (merged per kategori, 4 baris)
  D : Jenis (Jumlah / Meranti / Rimba Campuran / Kayu Indah)
  E : KBK-N Vol Stapel   ← KBK non-commercial; 0 (tidak ada data stapel)
  F : KBK Batang (≤19cm)
  G : KBK Volume m³
  H : KBS Batang (20–29cm)
  I : KBS Volume m³
  J : KB30 Batang (30–39cm)
  K : KB30 Volume m³
  L : KB40 Batang (40–49cm)
  M : KB40 Volume m³
  N : KB50 Batang (50–59cm)
  O : KB50 Volume m³
  P : KB60 Batang (≥60cm)
  Q : KB60 Volume m³
  R : Total Batang  (KB30+KB40+KB50+KB60)
  S : Total Volume m³
  T : Grand Total Batang  (KBS+KB30+KB40+KB50+KB60)
  U : Grand Total Volume m³
"""
import io
import datetime
from pathlib import Path
import openpyxl
from openpyxl.styles import (
    Font, Alignment, PatternFill, Border, Side,
    numbers as openpyxl_numbers
)
from openpyxl.utils import get_column_letter

from services.sipashut_service import hitung_sipashut, KELAS_ORDER, JENIS_ORDER

# ── Colours ────────────────────────────────────────────────────────────────────
CLR_HEADER_DARK  = "1F3864"   # dark blue — main header
CLR_HEADER_MED   = "2F5496"   # medium blue — sub-header
CLR_HEADER_LIGHT = "D6DCE4"   # light grey — column header
CLR_WHITE        = "FFFFFF"

JENIS_LABEL = {
    "jumlah":  "Jumlah",
    "Meranti": "Meranti",
    "RC":      "Rimba Campuran",
    "KI":      "Kayu Indah",
}

KELAS_COLS = [
    # (kelas,  col_btg, col_vol)
    ("KBK",  "F", "G"),
    ("KBS",  "H", "I"),
    ("KB30", "J", "K"),
    ("KB40", "L", "M"),
    ("KB50", "N", "O"),
    ("KB60", "P", "Q"),
]

NUM_FMT_BTG = '#,##0;-#,##0;"-"'
NUM_FMT_VOL = '#,##0.00;-#,##0.00;"-"'


# ── Style helpers ──────────────────────────────────────────────────────────────

def _font(bold=False, size=9, colour="000000", name="DIN Light"):
    return Font(name=name, size=size, bold=bold, color=colour)


def _fill(hex_clr):
    return PatternFill("solid", fgColor=hex_clr)


def _border(thin=True):
    s = Side(style="thin" if thin else "medium")
    return Border(left=s, right=s, top=s, bottom=s)


def _align(h="center", v="center", wrap=True):
    return Alignment(horizontal=h, vertical=v, wrap_text=wrap)


def _apply(cell, font=None, fill=None, border=None, align=None, num_fmt=None):
    if font:    cell.font      = font
    if fill:    cell.fill      = fill
    if border:  cell.border    = border
    if align:   cell.alignment = align
    if num_fmt: cell.number_format = num_fmt


# ── Build helpers ──────────────────────────────────────────────────────────────

def _col_idx(letter):
    """'A' → 1, 'B' → 2, ..."""
    return openpyxl.utils.column_index_from_string(letter)


def _write_header(ws, subtitle_period, tgl_cetak):
    """Tulis header laporan (baris 1–6)."""
    ws.row_dimensions[1].height = 18
    ws.row_dimensions[2].height = 15
    ws.row_dimensions[3].height = 15
    ws.row_dimensions[4].height = 12

    # Row 1: Judul
    ws.merge_cells("A1:U1")
    c = ws["A1"]
    c.value = f"LAPORAN SIPASHUT — PRODUKSI & PENJUALAN KAYU BULAT"
    _apply(c, font=_font(bold=True, size=12, colour=CLR_WHITE),
              fill=_fill(CLR_HEADER_DARK),
              align=_align("center", "center"))

    # Row 2: Subtitle
    ws.merge_cells("A2:U2")
    c = ws["A2"]
    c.value = f"PT. ITCI KARTIKA UTAMA  |  {subtitle_period}"
    _apply(c, font=_font(bold=True, size=10, colour=CLR_WHITE),
              fill=_fill(CLR_HEADER_MED),
              align=_align("center", "center"))

    # Row 3: tanggal cetak
    ws.merge_cells("A3:U3")
    c = ws["A3"]
    c.value = f"Dicetak: {tgl_cetak}"
    _apply(c, font=_font(size=8, colour="666666"),
              align=_align("right", "center"))

    # Row 4: blank spacer
    ws.merge_cells("A4:U4")

    # Row 5–6: column headers
    _write_col_headers(ws, start_row=5)


def _write_col_headers(ws, start_row=5):
    """Tulis header kolom (2 baris)."""
    r1, r2 = start_row, start_row + 1
    for r in [r1, r2]:
        ws.row_dimensions[r].height = 30

    fill_h = _fill(CLR_HEADER_LIGHT)
    font_h = _font(bold=True, size=8)
    aln    = _align("center", "center")
    bdr    = _border()

    def hdr(cell_or_range, val, fill=None, font=None, merge=True):
        if merge and ":" in str(cell_or_range):
            ws.merge_cells(cell_or_range)
            cell = ws[cell_or_range.split(":")[0]]
        else:
            cell = ws[cell_or_range]
        cell.value = val
        _apply(cell, font=font or font_h, fill=fill or fill_h, border=bdr, align=aln)

    # Fixed left columns (merge r1:r2)
    for col, label in [("A", "No."), ("B", "Bulan"), ("C", "Uraian"),
                        ("D", "Jenis Kayu")]:
        hdr(f"{col}{r1}:{col}{r2}", label)

    # KBK-N
    hdr(f"E{r1}:E{r2}", "KBK-N\nVol Stapel\n(m³)")

    # KBK
    hdr(f"F{r1}:G{r1}", "KBK (≤19 cm)")
    hdr(f"F{r2}", "Batang",  merge=False)
    hdr(f"G{r2}", "Vol (m³)", merge=False)

    # KBS
    hdr(f"H{r1}:I{r1}", "KBS (20–29 cm)")
    hdr(f"H{r2}", "Batang",  merge=False)
    hdr(f"I{r2}", "Vol (m³)", merge=False)

    # KB30
    hdr(f"J{r1}:K{r1}", "KB30 (30–39 cm)")
    hdr(f"J{r2}", "Batang",  merge=False)
    hdr(f"K{r2}", "Vol (m³)", merge=False)

    # KB40
    hdr(f"L{r1}:M{r1}", "KB40 (40–49 cm)")
    hdr(f"L{r2}", "Batang",  merge=False)
    hdr(f"M{r2}", "Vol (m³)", merge=False)

    # KB50
    hdr(f"N{r1}:O{r1}", "KB50 (50–59 cm)")
    hdr(f"N{r2}", "Batang",  merge=False)
    hdr(f"O{r2}", "Vol (m³)", merge=False)

    # KB60
    hdr(f"P{r1}:Q{r1}", "KB60 (≥60 cm)")
    hdr(f"P{r2}", "Batang",  merge=False)
    hdr(f"Q{r2}", "Vol (m³)", merge=False)

    # Total (KB30–KB60)
    hdr(f"R{r1}:S{r1}", "Total (KB30–KB60)")
    hdr(f"R{r2}", "Batang",  merge=False)
    hdr(f"S{r2}", "Vol (m³)", merge=False)

    # Grand Total (KBS–KB60)
    hdr(f"T{r1}:U{r1}", "Grand Total (KBS–KB60)")
    hdr(f"T{r2}", "Batang",  merge=False)
    hdr(f"U{r2}", "Vol (m³)", merge=False)


def _row_fill_for_tipe(tipe):
    return _fill(CLR_WHITE)


def _write_data_rows(ws, row_no_counter, kategori_list, is_total=False,
                     bulan_label=None, first_data_row=None):
    """
    Tulis baris data untuk satu bulan (atau seksi total).
    Returns: (next_row, row_no_counter)
    """
    cur_row = first_data_row
    bdr     = _border()
    aln_c   = _align("center")
    aln_l   = _align("left",   "center", wrap=False)
    aln_r   = _align("right",  "center", wrap=False)

    bulan_start_row = cur_row

    for kat_idx, kat in enumerate(kategori_list):
        tipe  = kat["tipe"]
        label = kat["label"]
        row_fill = _row_fill_for_tipe(tipe)

        jenis_keys = ["jumlah", "Meranti", "RC", "KI"]
        kat_start_row = cur_row

        for ji, jenis_key in enumerate(jenis_keys):
            diam = kat["rows"].get(jenis_key, {})

            # Col A: row number (only on "jumlah" row)
            a_cell = ws.cell(row=cur_row, column=1)
            if ji == 0:
                row_no_counter += 1
                a_cell.value = row_no_counter
            _apply(a_cell, font=_font(size=8), fill=row_fill, border=bdr, align=aln_c)

            # Col B: bulan — filled later via merge
            b_cell = ws.cell(row=cur_row, column=2)
            _apply(b_cell, font=_font(bold=(bulan_label is not None and kat_idx == 0),
                                      size=8),
                   fill=row_fill, border=bdr, align=aln_c)

            # Col C: kategori label
            c_cell = ws.cell(row=cur_row, column=3)
            if ji == 0:
                c_cell.value = label
            _apply(c_cell,
                   font=_font(bold=(ji == 0), size=8),
                   fill=row_fill, border=bdr, align=_align("left", "center"))

            # Col D: jenis label
            d_cell = ws.cell(row=cur_row, column=4)
            d_cell.value = JENIS_LABEL.get(jenis_key, jenis_key)
            _apply(d_cell,
                   font=_font(bold=(ji == 0), size=8),
                   fill=row_fill, border=bdr, align=aln_l)

            # Col E: KBK-N stapel (always 0)
            e_cell = ws.cell(row=cur_row, column=5)
            e_cell.value = 0
            _apply(e_cell, font=_font(size=8), fill=row_fill, border=bdr,
                   align=aln_r, num_fmt=NUM_FMT_VOL)

            # Kelas diameter columns F–Q
            col_map = {"KBK": (6, 7), "KBS": (8, 9), "KB30": (10, 11),
                       "KB40": (12, 13), "KB50": (14, 15), "KB60": (16, 17)}
            for kelas, (c_btg, c_vol) in col_map.items():
                k_data = diam.get(kelas, {"btg": 0, "vol": 0.0})
                btg_cell = ws.cell(row=cur_row, column=c_btg)
                vol_cell = ws.cell(row=cur_row, column=c_vol)
                btg_cell.value = k_data["btg"] or 0
                vol_cell.value = round(float(k_data["vol"] or 0), 4)
                _apply(btg_cell, font=_font(size=8), fill=row_fill, border=bdr,
                       align=aln_r, num_fmt=NUM_FMT_BTG)
                _apply(vol_cell, font=_font(size=8), fill=row_fill, border=bdr,
                       align=aln_r, num_fmt=NUM_FMT_VOL)

            # Col R–S: Total (KB30–KB60)
            r_cell = ws.cell(row=cur_row, column=18)
            s_cell = ws.cell(row=cur_row, column=19)
            r_cell.value = diam.get("total_btg", 0) or 0
            s_cell.value = round(float(diam.get("total_vol", 0) or 0), 4)
            _apply(r_cell, font=_font(bold=(ji==0), size=8), fill=row_fill,
                   border=bdr, align=aln_r, num_fmt=NUM_FMT_BTG)
            _apply(s_cell, font=_font(bold=(ji==0), size=8), fill=row_fill,
                   border=bdr, align=aln_r, num_fmt=NUM_FMT_VOL)

            # Col T–U: Grand Total (KBS–KB60)
            t_cell = ws.cell(row=cur_row, column=20)
            u_cell = ws.cell(row=cur_row, column=21)
            t_cell.value = diam.get("grand_btg", 0) or 0
            u_cell.value = round(float(diam.get("grand_vol", 0) or 0), 4)
            _apply(t_cell, font=_font(bold=(ji==0), size=8), fill=row_fill,
                   border=bdr, align=aln_r, num_fmt=NUM_FMT_BTG)
            _apply(u_cell, font=_font(bold=(ji==0), size=8), fill=row_fill,
                   border=bdr, align=aln_r, num_fmt=NUM_FMT_VOL)

            cur_row += 1

        # Merge Col C for kategori label (4 rows)
        if kat_start_row < cur_row - 1:
            ws.merge_cells(
                start_row=kat_start_row, start_column=3,
                end_row=cur_row - 1,     end_column=3
            )
            ws[f"C{kat_start_row}"].alignment = _align("left", "center")

    # Merge Col B for bulan label across all kategori rows
    if bulan_label and bulan_start_row < cur_row - 1:
        ws.merge_cells(
            start_row=bulan_start_row, start_column=2,
            end_row=cur_row - 1,       end_column=2
        )
        b_merged = ws.cell(row=bulan_start_row, column=2)
        b_merged.value = bulan_label
        _apply(b_merged,
               font=_font(bold=True, size=9),
               fill=_fill(CLR_WHITE),
               border=_border(),
               align=_align("center", "center"))

    return cur_row, row_no_counter


# ── Main export function ───────────────────────────────────────────────────────

BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
            "Juli","Agustus","September","Oktober","November","Desember"]


def buat_sipashut_xlsx(tahun, bulan_akhir=None):
    """
    Generate SIPASHUT Excel s.d bulan_akhir (atau seluruh tahun jika None).
    Returns: bytes
    """
    data      = hitung_sipashut(tahun, bulan_akhir)
    tgl_cetak = datetime.date.today().strftime("%d %B %Y")
    ba        = bulan_akhir or 12
    subtitle_period = f"Tahun {tahun} s.d {BULAN_ID[ba]}"

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = f"SIPASHUT {tahun}"

    # ── Column widths ──────────────────────────────────────────────────────────
    ws.column_dimensions["A"].width = 5    # No
    ws.column_dimensions["B"].width = 12   # Bulan
    ws.column_dimensions["C"].width = 30   # Uraian
    ws.column_dimensions["D"].width = 16   # Jenis
    ws.column_dimensions["E"].width = 10   # KBK-N stapel
    for col in ["F","G","H","I","J","K","L","M","N","O","P","Q"]:
        ws.column_dimensions[col].width = 9
    for col in ["R","S","T","U"]:
        ws.column_dimensions[col].width = 10

    # ── Header ────────────────────────────────────────────────────────────────
    _write_header(ws, subtitle_period, tgl_cetak)

    # ── Data rows start at row 7 (after 6 header rows) ─────────────────────────
    cur_row      = 7
    row_no_ctr   = 0

    # Semua bulan dalam data["bulan"] sudah dipastikan ada datanya (difilter service)
    for bul_data in data["bulan"]:
        cur_row, row_no_ctr = _write_data_rows(
            ws, row_no_ctr,
            bul_data["kategori"],
            is_total=False,
            bulan_label=bul_data["label"],
            first_data_row=cur_row,
        )

    # ── Blank separator row ────────────────────────────────────────────────────
    ws.row_dimensions[cur_row].height = 6
    cur_row += 1

    # ── TOTAL KESELURUHAN header ───────────────────────────────────────────────
    total_label = data["total"].get("label", "TOTAL KESELURUHAN")
    ws.merge_cells(f"A{cur_row}:U{cur_row}")
    tot_cell = ws[f"A{cur_row}"]
    tot_cell.value = total_label
    _apply(tot_cell,
           font=_font(bold=True, size=10, colour=CLR_WHITE),
           fill=_fill(CLR_HEADER_DARK),
           border=_border(),
           align=_align("center", "center"))
    ws.row_dimensions[cur_row].height = 16
    cur_row += 1

    if data["total"].get("kategori"):
        cur_row, row_no_ctr = _write_data_rows(
            ws, row_no_ctr,
            data["total"]["kategori"],
            is_total=True,
            bulan_label="TOTAL",
            first_data_row=cur_row,
        )

    # ── Freeze panes ──────────────────────────────────────────────────────────
    ws.freeze_panes = "E7"

    # ── Print settings ────────────────────────────────────────────────────────
    ws.page_setup.orientation      = "landscape"
    ws.page_setup.paperSize         = 9    # A4
    ws.page_setup.fitToPage         = True
    ws.page_setup.fitToWidth        = 1
    ws.page_setup.fitToHeight       = 0
    ws.print_title_rows             = "1:6"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

"""
services/sipashut_excel_service.py
Generate SIPASHUT Excel (Produksi & Penjualan KB) menggunakan openpyxl.

TOTAL SEMUANYA MEMAKAI RUMUS EXCEL (bukan angka mati) supaya bisa diaudit &
ikut berubah bila sel data disunting:
  · baris "Jumlah"      = SUM dari 3 baris jenis di bawahnya (Meranti+RC+KI)
  · kolom Total/Grand   = SUM antar-kolom kelas diameter pada baris yang sama
  · seksi TOTAL KESELURUHAN = SUMIFS ke seluruh baris bulanan (cocokkan Uraian+Jenis
                              lewat kolom kunci tersembunyi X)
  · RINGKASAN per tipe  = SUBTOTAL(9,…) atas baris "Jumlah" tiap blok di seksi TOTAL

Format kolom:
  A : No urut baris
  B : Bulan (merged per bulan)
  C : Uraian / kategori (merged per kategori, 4 baris)
  D : Jenis (Jumlah / Meranti / Rimba Campuran / Kayu Indah)
  E : KBK-N Vol Stapel   ← KBK non-commercial; 0 (tidak ada data stapel)
  F : KBK Batang (≤19cm)      G : KBK Volume m³
  H : KBS Batang (20-29cm)    I : KBS Volume m³
  J : KB30 Batang (30-39cm)   K : KB30 Volume m³
  L : KB40 Batang (40-49cm)   M : KB40 Volume m³
  N : KB50 Batang (50-59cm)   O : KB50 Volume m³
  P : KB60 Batang (≥60cm)     Q : KB60 Volume m³
  R : Total Batang (KB30+KB40+KB50+KB60)        S : Total Volume m³
  T : Grand Total Batang (KBS..KB60)            U : Grand Total Volume m³
  V : Total Semua Kelas Batang (KBK..KB60)      W : Total Semua Kelas Volume m³
  X : kunci pencocokan SUMIFS (hidden) = "<Uraian>||<Jenis>"
"""
import io
import os
import datetime
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.drawing.image import Image as XLImage
from services.excel_print import cetak_penuh

from services.sipashut_service import hitung_sipashut

# ── Colours ────────────────────────────────────────────────────────────────────
# Gaya seragam dengan "Daftar Kayu Sudah Klaim Pembayaran Penarikan":
# judul kolom biru, baris total kuning, garis hitam tipis, tanpa spanduk gelap.
CLR_HEAD  = "8FAADC"   # judul kolom & judul seksi
CLR_TOTAL = "FFF2CC"   # baris total / ringkasan
PERUSAHAAN = "PT ITCI KARTIKA UTAMA"
LOGO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "logo_itci.png")
LOGO_PX = round(2.22 * 96 / 2.54)

JENIS_LABEL = {
    "jumlah":  "Jumlah",
    "Meranti": "Meranti",
    "RC":      "Rimba Campuran",
    "KI":      "Kayu Indah",
}
JENIS_KEYS = ["jumlah", "Meranti", "RC", "KI"]

# kelas → (kolom batang, kolom volume)
KELAS_COL = {
    "KBK":  ("E", "F"),
    "KBS":  ("G", "H"),
    "KB30": ("I", "J"),
    "KB40": ("K", "L"),
    "KB50": ("M", "N"),
    "KB60": ("O", "P"),
}
COLS_DATA = ["E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P"]
ROLLUP = {
    "Q": ["I", "K", "M", "O"],                # Total batang  KB30..KB60
    "R": ["J", "L", "N", "P"],                # Total volume  KB30..KB60
    "S": ["G", "I", "K", "M", "O"],           # Grand batang  KBS..KB60
    "T": ["H", "J", "L", "N", "P"],           # Grand volume  KBS..KB60
    "U": ["E", "G", "I", "K", "M", "O"],      # Semua kelas batang KBK..KB60
    "V": ["F", "H", "J", "L", "N", "P"],      # Semua kelas volume KBK..KB60
}
COLS_BTG = {"E", "G", "I", "K", "M", "O", "Q", "S", "U"}

NUM_FMT_BTG = '#,##0;-#,##0;"-"'
NUM_FMT_VOL = '#,##0.00;-#,##0.00;"-"'

TIPE_JUDUL = {
    "lhp":       "e-LHP (Produksi) — SEMUA BLOK",
    "penjualan": "Penjualan (SKSHHK) — SEMUA BLOK",
    "bucking":   "Bucking (Potongan) — SELISIH",
}


# ── Style helpers ──────────────────────────────────────────────────────────────

def _font(bold=False, size=9, colour="000000", name="DIN Light"):
    return Font(name=name, size=size, bold=bold, color=colour)


def _fill(hex_clr):
    return PatternFill("solid", fgColor=hex_clr)


def _border(thin=True):
    s = Side(style="thin" if thin else "medium", color="000000")
    return Border(left=s, right=s, top=s, bottom=s)


def _align(h="center", v="center", wrap=True):
    return Alignment(horizontal=h, vertical=v, wrap_text=wrap)


def _apply(cell, font=None, fill=None, border=None, align=None, num_fmt=None):
    if font:    cell.font      = font
    if fill:    cell.fill      = fill
    if border:  cell.border    = border
    if align:   cell.alignment = align
    if num_fmt: cell.number_format = num_fmt


# ── Header ─────────────────────────────────────────────────────────────────────

def _write_header(ws, subtitle_period, tgl_cetak):
    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_PX, LOGO_PX
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            pass   # logo tidak boleh menggagalkan laporan
    ws.row_dimensions[1].height = 64
    ws.row_dimensions[2].height = 16
    ws.row_dimensions[3].height = 14

    # logo 2,22 cm menutupi kolom A dan sebagian B → nama perusahaan mulai kolom C
    ws.merge_cells("C1:F1")
    c = ws["C1"]
    c.value = PERUSAHAAN
    _apply(c, font=_font(bold=True, size=12), align=Alignment(horizontal="left", vertical="center"))

    ws.merge_cells("A2:V2")
    c = ws["A2"]
    c.value = "LAPORAN SIPASHUT - PRODUKSI & PENJUALAN KAYU BULAT"
    _apply(c, font=_font(bold=True, size=10), align=_align("center", "center"))

    ws.merge_cells("A3:V3")
    c = ws["A3"]
    c.value = f"Dicetak: {tgl_cetak}  |  {subtitle_period}"
    _apply(c, font=_font(size=8, colour="666666"), align=_align("center", "center"))

    _write_col_headers(ws, start_row=5)


def _write_col_headers(ws, start_row=5):
    r1, r2 = start_row, start_row + 1
    for r in (r1, r2):
        ws.row_dimensions[r].height = 30

    fill_h = _fill(CLR_HEAD)
    font_h = _font(bold=True, size=9)
    aln    = _align("center", "center")
    bdr    = _border()

    def hdr(ref, val, fill=None, font=None, merge=True):
        if merge and ":" in str(ref):
            ws.merge_cells(ref)
            cell = ws[ref.split(":")[0]]
        else:
            cell = ws[ref]
        cell.value = val
        _apply(cell, font=font or font_h, fill=fill or fill_h, border=bdr, align=aln)

    for col, label in [("A", "No."), ("B", "Bulan"), ("C", "Uraian"),
                       ("D", "Jenis Kayu")]:
        hdr(f"{col}{r1}:{col}{r2}", label)

    for label, (cb, cv) in [
        ("KBK (≤19 cm)",    KELAS_COL["KBK"]),
        ("KBS (20-29 cm)",  KELAS_COL["KBS"]),
        ("KB30 (30-39 cm)", KELAS_COL["KB30"]),
        ("KB40 (40-49 cm)", KELAS_COL["KB40"]),
        ("KB50 (50-59 cm)", KELAS_COL["KB50"]),
        ("KB60 (≥60 cm)",   KELAS_COL["KB60"]),
    ]:
        hdr(f"{cb}{r1}:{cv}{r1}", label)
        hdr(f"{cb}{r2}", "Batang",   merge=False)
        hdr(f"{cv}{r2}", "Vol (m³)", merge=False)

    fill_tot = fill_grand = fill_full = fill_h

    for col, label in [("Q", "Total (KB30-KB60)"), ("S", "Grand Total (KBS-KB60)"),
                       ("U", "Total Semua Kelas (KBK-KB60)")]:
        nxt = chr(ord(col) + 1)
        hdr(f"{col}{r1}:{nxt}{r1}", label)
        hdr(f"{col}{r2}", "Batang", merge=False)
        hdr(f"{nxt}{r2}", "Vol (m³)", merge=False)


# ── Penulisan baris data ───────────────────────────────────────────────────────

def _write_rollup_formulas(ws, row, row_fill, bold, bdr, aln_r):
    """Kolom Q..V = rumus SUM antar kolom kelas pada baris yang sama."""
    for col, srcs in ROLLUP.items():
        cell = ws[f"{col}{row}"]
        cell.value = "=" + "+".join(f"{c}{row}" for c in srcs)
        _apply(cell, font=_font(bold=bold, size=9), fill=row_fill, border=bdr,
               align=aln_r,
               num_fmt=NUM_FMT_BTG if col in COLS_BTG else NUM_FMT_VOL)


def _write_data_rows(ws, row_no_counter, kategori_list, first_data_row,
                     bulan_label=None, is_total=False, sumifs_range=None,
                     jumlah_rows_by_tipe=None):
    """
    Tulis baris data satu bulan / seksi total.

    is_total + sumifs_range=(row_awal,row_akhir) → sel kelas diameter baris jenis
    memakai SUMIFS ke rentang baris bulanan tsb (bukan angka mati).
    jumlah_rows_by_tipe: dict tipe → list nomor baris "Jumlah" (untuk SUBTOTAL).
    """
    cur_row = first_data_row
    bdr     = _border()
    aln_c   = _align("center")
    aln_l   = _align("left", "center", wrap=False)
    aln_r   = _align("right", "center", wrap=False)
    row_fill = _fill(CLR_TOTAL) if is_total else None

    bulan_start_row = cur_row

    for kat in kategori_list:
        label = kat["label"]
        tipe  = kat["tipe"]
        kat_start_row = cur_row

        for ji, jenis_key in enumerate(JENIS_KEYS):
            diam    = kat["rows"].get(jenis_key, {})
            is_jml  = ji == 0
            r       = cur_row

            # A: no urut (hanya baris Jumlah)
            a_cell = ws.cell(row=r, column=1)
            if is_jml:
                row_no_counter += 1
                a_cell.value = row_no_counter
            _apply(a_cell, font=_font(size=9), fill=row_fill, border=bdr, align=aln_c)

            # B: bulan (diisi lewat merge di bawah)
            _apply(ws.cell(row=r, column=2), font=_font(size=9), fill=row_fill,
                   border=bdr, align=aln_c)

            # C: uraian
            # Label ada di SEMUA baris (kunci SUMIFS); di baris jenis disembunyikan
            # lewat format sel ";;;" supaya tampilan tetap bersih.
            c_cell = ws.cell(row=r, column=3)
            c_cell.value = label
            _apply(c_cell, font=_font(bold=is_jml, size=9), fill=row_fill,
                   border=bdr, align=_align("left", "center"),
                   num_fmt=None if is_jml else ";;;")

            # D: jenis
            d_cell = ws.cell(row=r, column=4)
            d_cell.value = JENIS_LABEL.get(jenis_key, jenis_key)
            _apply(d_cell, font=_font(bold=is_jml, size=9), fill=row_fill,
                   border=bdr, align=aln_l)

            # E..P kelas diameter
            for col in COLS_DATA:
                cell = ws[f"{col}{r}"]
                if is_jml:
                    # Jumlah = SUM 3 baris jenis di bawahnya
                    cell.value = f"=SUM({col}{r+1}:{col}{r+3})"
                elif is_total and sumifs_range:
                    ms, me = sumifs_range
                    cell.value = (f"=SUMIFS({col}${ms}:{col}${me},"
                                  f"$C${ms}:$C${me},$C{r},$D${ms}:$D${me},$D{r})")
                else:
                    kelas = next(k for k, (cb, cv) in KELAS_COL.items()
                                 if col in (cb, cv))
                    k_data = diam.get(kelas, {"btg": 0, "vol": 0.0})
                    if col == KELAS_COL[kelas][0]:
                        cell.value = int(k_data.get("btg") or 0)
                    else:
                        cell.value = round(float(k_data.get("vol") or 0), 2)
                _apply(cell, font=_font(bold=is_jml, size=9), fill=row_fill,
                       border=bdr, align=aln_r,
                       num_fmt=NUM_FMT_BTG if col in COLS_BTG else NUM_FMT_VOL)

            # Q..V rollup rumus
            _write_rollup_formulas(ws, r, row_fill, is_jml, bdr, aln_r)

            if is_jml and jumlah_rows_by_tipe is not None:
                jumlah_rows_by_tipe.setdefault(tipe, []).append(r)

            cur_row += 1


    # merge kolom B (bulan)
    if bulan_label and bulan_start_row < cur_row - 1:
        ws.merge_cells(start_row=bulan_start_row, start_column=2,
                       end_row=cur_row - 1, end_column=2)
        b_merged = ws.cell(row=bulan_start_row, column=2)
        b_merged.value = bulan_label
        _apply(b_merged, font=_font(bold=True, size=9), fill=row_fill,
               border=_border(), align=_align("center", "center"))

    return cur_row, row_no_counter


def _write_ringkasan(ws, cur_row, grand_summary, jumlah_rows_by_tipe):
    """
    RINGKASAN: satu baris per tipe (semua blok digabung), memakai SUBTOTAL(9,…)
    atas baris "Jumlah" tiap blok pada seksi TOTAL KESELURUHAN. SUBTOTAL dipakai
    supaya angka ikut menyesuaikan bila ada baris yang disembunyikan/difilter.
    """
    bdr   = _border()
    aln_r = _align("right", "center", wrap=False)
    fill  = _fill(CLR_TOTAL)

    ws.row_dimensions[cur_row].height = 6
    cur_row += 1

    ws.merge_cells(f"A{cur_row}:V{cur_row}")
    c = ws[f"A{cur_row}"]
    c.value = "RINGKASAN TOTAL — SEMUA BLOK DIGABUNG (SUBTOTAL)"
    _apply(c, font=_font(bold=True, size=10), fill=_fill(CLR_HEAD),
           border=bdr, align=_align("center", "center"))
    ws.row_dimensions[cur_row].height = 16
    cur_row += 1

    for g in grand_summary:
        tipe = g["tipe"]
        rows = jumlah_rows_by_tipe.get(tipe) or []
        r    = cur_row

        _apply(ws.cell(row=r, column=1), font=_font(size=9), fill=fill,
               border=bdr, align=_align("center"))
        _apply(ws.cell(row=r, column=2), font=_font(size=9), fill=fill,
               border=bdr, align=_align("center"))

        c_cell = ws.cell(row=r, column=3)
        c_cell.value = TIPE_JUDUL.get(tipe, g["label"])
        _apply(c_cell, font=_font(bold=True, size=9), fill=fill, border=bdr,
               align=_align("left", "center"))

        d_cell = ws.cell(row=r, column=4)
        d_cell.value = "Jumlah (semua jenis)"
        _apply(d_cell, font=_font(bold=True, size=9), fill=fill, border=bdr,
               align=_align("left", "center", wrap=False))

        for col in COLS_DATA:
            cell = ws[f"{col}{r}"]
            if rows:
                refs = ",".join(f"{col}{x}" for x in rows)
                cell.value = f"=SUBTOTAL(9,{refs})"
            else:
                cell.value = 0
            _apply(cell, font=_font(bold=True, size=9), fill=fill, border=bdr,
                   align=aln_r,
                   num_fmt=NUM_FMT_BTG if col in COLS_BTG else NUM_FMT_VOL)

        _write_rollup_formulas(ws, r, fill, True, bdr, aln_r)
        cur_row += 1

    # catatan kaki
    ws.merge_cells(f"A{cur_row}:V{cur_row}")
    note = ws[f"A{cur_row}"]
    note.value = ("Catatan: Grand Total (KBS-KB60) TIDAK memuat KBK 10-19 cm. "
                  "Kolom TOTAL SEMUA KELAS (KBK-KB60) = total keseluruhan termasuk KBK. "
                  "Semua sel total memakai rumus (SUM / SUMIFS / SUBTOTAL) sehingga "
                  "ikut berubah bila data disunting.")
    _apply(note, font=_font(size=8, colour="666666"),
           align=_align("left", "center", wrap=True))
    ws.row_dimensions[cur_row].height = 24
    return cur_row + 1


# ── Main export function ───────────────────────────────────────────────────────

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]


def buat_sipashut_xlsx(tahun, bulan_akhir=None):
    """Generate SIPASHUT Excel s.d bulan_akhir (atau seluruh tahun). Returns: bytes."""
    data      = hitung_sipashut(tahun, bulan_akhir)
    tgl_cetak = datetime.date.today().strftime("%d %B %Y")
    ba        = bulan_akhir or 12
    subtitle  = f"Tahun {tahun} s.d {BULAN_ID[ba]}"

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = f"SIPASHUT {tahun}"

    # ── lebar kolom ───────────────────────────────────────────────────────────
    ws.column_dimensions["A"].width = 5
    ws.column_dimensions["B"].width = 11
    ws.column_dimensions["C"].width = 28
    ws.column_dimensions["D"].width = 15
    for col in COLS_DATA:
        ws.column_dimensions[col].width = 8.5
    for col in ["Q", "R", "S", "T", "U", "V"]:
        ws.column_dimensions[col].width = 9.5

    _write_header(ws, subtitle, tgl_cetak)

    # ── baris bulanan (sumber data mentah untuk SUMIFS) ───────────────────────
    monthly_start = 7
    cur_row       = monthly_start
    row_no_ctr    = 0
    for bul_data in data["bulan"]:
        cur_row, row_no_ctr = _write_data_rows(
            ws, row_no_ctr, bul_data["kategori"],
            first_data_row=cur_row, bulan_label=bul_data["label"],
        )
    monthly_end = cur_row - 1

    # ── seksi TOTAL KESELURUHAN (SUMIFS ke baris bulanan) ─────────────────────
    ws.row_dimensions[cur_row].height = 6
    cur_row += 1

    total_label = data["total"].get("label", "TOTAL KESELURUHAN")
    ws.merge_cells(f"A{cur_row}:V{cur_row}")
    tot_cell = ws[f"A{cur_row}"]
    tot_cell.value = f"{total_label}  —  rincian per blok (rumus SUMIFS)"
    _apply(tot_cell, font=_font(bold=True, size=10),
           fill=_fill(CLR_HEAD), border=_border(),
           align=_align("center", "center"))
    ws.row_dimensions[cur_row].height = 16
    cur_row += 1

    jumlah_rows_by_tipe = {}
    if data["total"].get("kategori"):
        has_monthly = monthly_end >= monthly_start
        cur_row, row_no_ctr = _write_data_rows(
            ws, row_no_ctr, data["total"]["kategori"],
            first_data_row=cur_row, bulan_label="TOTAL",
            is_total=True,
            sumifs_range=(monthly_start, monthly_end) if has_monthly else None,
            jumlah_rows_by_tipe=jumlah_rows_by_tipe,
        )

    # ── RINGKASAN per tipe (SUBTOTAL) ─────────────────────────────────────────
    if data["total"].get("grand_summary"):
        cur_row = _write_ringkasan(ws, cur_row, data["total"]["grand_summary"],
                                   jumlah_rows_by_tipe)

    # ── tampilan & cetak ──────────────────────────────────────────────────────
    ws.freeze_panes = "E7"
    ws.sheet_view.showGridLines = False
    ws.page_setup.paperSize   = 8   # A3 landscape: 22 kolom angka tetap terbaca
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.page_setup.paperSize = 8
    ws.print_title_rows       = "1:6"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

"""
services/neraca_excel_service.py
Excel "NERACA PETAK - RENCANA, LHC, PENARIKAN & PENGUKURAN".

Satu baris per petak, membandingkan Rencana Operasional, LHC, penarikan,
pengukuran, dan kayu tidak diukur. Kop, warna, dan gaya mengikuti berkas
Rekapitulasi Penarikan & Pengukuran supaya terlihat sekeluarga.

Aturan pencocokan (sama dengan layar):
    * Petak selalu memakai petak pada data pengukuran.
    * LHC dicocokkan lewat ID Barcode, bukan kode petak.
    * Pohon & volume rencana dari Rencana Operasional (sudah beranak petak).

Kolom selisih ditulis sebagai RUMUS Excel supaya ikut berubah bila angkanya
disunting di berkas:
    Lapangan : =I9-K9-N9   (Tarik - Pohon ukur - Tidak diukur)
    Tebang   : =I9-H9      (Tarik - Tebang)
    Rencana  : =I9-D9      (Tarik - Rencana pohon)
    % Volume : =M9/E9      (Volume ukur : Volume rencana)
"""
import logging
import io
import os
import datetime

from openpyxl import Workbook
from services.excel_print import cetak_penuh, seragamkan_font
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
from openpyxl.drawing.image import Image as XLImage
from openpyxl.utils import get_column_letter

JUDUL      = "NERACA PETAK - RENCANA, LHC, PENARIKAN & PENGUKURAN"
PERUSAHAAN = "PT ITCI KARTIKA UTAMA"

LOGO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "assets", "logo_itci.png")

# warna sama dengan rekap penarikan
C_HEADER     = "8FAADC"
C_RENCANA    = "FFF2CC"   # Rencana Operasional
C_LHC        = "DDEBF7"   # Inventarisasi (LHC)
C_PENARIKAN  = "FCE4D6"   # Laporan penarikan lapangan
C_PENGUKURAN = "C6E0B4"   # Bagian PUHH & PHH
C_SELISIH    = "F2F2F2"

WARNA_STATUS = {
    "OK":          "C6EFCE",
    "PERIKSA":     "FFEB9C",
    "LEBIH":       "FFC7CE",
    "DATA KURANG": "E7E6E6",
    "BELUM MULAI": "DDEBF7",
}

_S  = Side(style="thin", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)

FONT    = "DIN Light"
FMT_INT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
FMT_VOL = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-'
FMT_PST = '0.0%'

# (judul kelompok, judul kolom, kunci data, lebar, format, warna)
KOLOM = [
    ("",                    "NO",        None,          6,  None,    None),
    ("",                    "PETAK",     "petak",       11, None,    None),
    ("RENCANA OPERASIONAL", "Luas (ha)", "luas_ha",     10, FMT_VOL, C_RENCANA),
    ("RENCANA OPERASIONAL", "Pohon",     "ren_pohon",   9,  FMT_INT, C_RENCANA),
    ("RENCANA OPERASIONAL", "Volume",    "ren_vol",     11, FMT_VOL, C_RENCANA),
    ("LHC (per barcode)",   "Pohon",     "lhc_pohon",   9,  FMT_INT, C_LHC),
    ("LHC (per barcode)",   "Volume",    "lhc_vol",     11, FMT_VOL, C_LHC),
    ("LAPANGAN",            "Tebang",    "tebang_pohon", 9, FMT_INT, C_PENARIKAN),
    ("LAPANGAN",            "Tarik",     "tarik_pohon", 9,  FMT_INT, C_PENARIKAN),
    ("HASIL PENGUKURAN",    "Batang",    "ukur_batang", 9,  FMT_INT, C_PENGUKURAN),
    ("HASIL PENGUKURAN",    "Pohon",     "ukur_pohon",  9,  FMT_INT, C_PENGUKURAN),
    ("HASIL PENGUKURAN",    "Potongan",  "potongan",    10, FMT_INT, C_PENGUKURAN),
    ("HASIL PENGUKURAN",    "Volume",    "ukur_vol",    11, FMT_VOL, C_PENGUKURAN),
    ("",                    "TIDAK\nDIUKUR", "tdk_pohon", 9, FMT_INT, C_PENGUKURAN),
    ("SELISIH",             "Lapangan",  None,          10, FMT_INT, C_SELISIH),
    ("SELISIH",             "Tebang",    None,          9,  FMT_INT, C_SELISIH),
    ("SELISIH",             "Rencana",   None,          9,  FMT_INT, C_SELISIH),
    ("SELISIH",             "% Volume",  None,          10, FMT_PST, C_SELISIH),
    ("",                    "STATUS",    "status",      14, None,    None),
]
NCOL = len(KOLOM)

CM_KE_PX   = 96 / 2.54
LOGO_LEBAR = round(2.22 * CM_KE_PX)   # 2,22 cm x 2,22 cm
LOGO_TINGI = round(2.22 * CM_KE_PX)

R_LOGO, R_JUDUL, R_INFO, R_H1, R_H2, R_DATA = 1, 2, 3, 5, 6, 7


def _c(ws, r, col, v=None, bold=False, size=10, h=None, fmt=None, fill=None,
       wrap=False, border=True, color="000000"):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name=FONT, bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap)
    if fmt:  cell.number_format = fmt
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if border: cell.border = BRD
    return cell


def _kop(ws, info_filter):
    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_LEBAR, LOGO_TINGI
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)   # tidak boleh menggagalkan laporan
    # Logo selebar 2,14 cm menutupi kolom A dan meluber ke B, jadi nama
    # perusahaan mulai kolom C.
    ws.row_dimensions[R_LOGO].height = 64
    _c(ws, R_LOGO, 3, PERUSAHAAN, bold=True, size=12, border=False)
    ws.merge_cells(start_row=R_LOGO, start_column=3, end_row=R_LOGO, end_column=7)

    _c(ws, R_JUDUL, 1, JUDUL, bold=True, size=10, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL, start_column=1, end_row=R_JUDUL, end_column=NCOL)

    tgl = datetime.date.today().strftime("%d-%m-%Y")
    _c(ws, R_INFO, 1, f"Dicetak: {tgl}" + (f"  |  {info_filter}" if info_filter else ""),
       size=8, h="center", color="666666", border=False)
    ws.merge_cells(start_row=R_INFO, start_column=1, end_row=R_INFO, end_column=NCOL)


def _header(ws):
    ws.row_dimensions[R_H1].height = 26
    ws.row_dimensions[R_H2].height = 24

    # judul kelompok digabung mendatar; kolom tanpa kelompok digabung menurun
    i = 1
    while i <= NCOL:
        grup = KOLOM[i - 1][0]
        if not grup:
            _c(ws, R_H1, i, KOLOM[i - 1][1], bold=True, size=9, h="center",
               wrap=True, fill=C_HEADER)
            _c(ws, R_H2, i, None, fill=C_HEADER)
            ws.merge_cells(start_row=R_H1, start_column=i, end_row=R_H2, end_column=i)
            i += 1
            continue
        j = i
        while j < NCOL and KOLOM[j][0] == grup:
            j += 1
        for c in range(i, j + 1):
            _c(ws, R_H1, c, grup if c == i else None, bold=True, size=9,
               h="center", wrap=True, fill=C_HEADER)
            _c(ws, R_H2, c, KOLOM[c - 1][1], bold=True, size=9, h="center",
               wrap=True, fill=KOLOM[c - 1][5] or C_HEADER)
        if j > i:
            ws.merge_cells(start_row=R_H1, start_column=i, end_row=R_H1, end_column=j)
        i = j + 1

    for c, (_, _, _, lebar, _, _) in enumerate(KOLOM, 1):
        ws.column_dimensions[get_column_letter(c)].width = lebar


def build_xlsx(rows, total=None, info_filter="") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Neraca Petak"
    ws.sheet_view.showGridLines = False

    _kop(ws, info_filter)
    _header(ws)

    r = R_DATA
    for i, x in enumerate(rows):
        _c(ws, r, 1, 1 if i == 0 else f"=1+A{r-1}", size=9, h="right")
        for c, (_, _, kunci, _, fmt, warna) in enumerate(KOLOM, 1):
            if c == 1 or kunci is None:
                continue
            nilai = x.get(kunci)
            if kunci == "status":
                _c(ws, r, c, nilai, size=9, h="center", bold=True,
                   fill=WARNA_STATUS.get(nilai))
            elif kunci == "petak":
                _c(ws, r, c, nilai or "", size=9)
            else:
                # nol pada kolom angka dibiarkan kosong supaya baris yang belum
                # ada datanya tidak terbaca sebagai benar-benar nol
                _c(ws, r, c, nilai if nilai else None, size=9, h="right",
                   fmt=fmt, fill=warna)

        # kolom selisih sebagai rumus; kosong bila pembandingnya belum ada
        _c(ws, r, 15, f'=IF(I{r}="","",I{r}-K{r}-N{r})', size=9, h="right",
           fmt=FMT_INT, fill=C_SELISIH)
        _c(ws, r, 16, f'=IF(OR(I{r}="",H{r}=""),"",I{r}-H{r})', size=9, h="right",
           fmt=FMT_INT, fill=C_SELISIH)
        _c(ws, r, 17, f'=IF(OR(I{r}="",D{r}=""),"",I{r}-D{r})', size=9, h="right",
           fmt=FMT_INT, fill=C_SELISIH)
        _c(ws, r, 18, f'=IF(E{r}="","",M{r}/E{r})', size=9, h="right",
           fmt=FMT_PST, fill=C_SELISIH)
        r += 1

    # ── baris total ────────────────────────────────────────────────────
    r_awal, r_akhir = R_DATA, r - 1
    _c(ws, r, 1, "Total", bold=True, size=9, h="center")
    _c(ws, r, 2, None, bold=True)
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
    for c in range(3, 15):
        huruf = get_column_letter(c)
        _c(ws, r, c, f"=SUM({huruf}{r_awal}:{huruf}{r_akhir})" if rows else 0,
           bold=True, size=9, h="right", fmt=KOLOM[c - 1][4],
           fill=KOLOM[c - 1][5])
    _c(ws, r, 15, f'=I{r}-K{r}-N{r}' if rows else 0, bold=True, size=9,
       h="right", fmt=FMT_INT, fill=C_SELISIH)
    _c(ws, r, 16, f'=I{r}-H{r}' if rows else 0, bold=True, size=9,
       h="right", fmt=FMT_INT, fill=C_SELISIH)
    _c(ws, r, 17, f'=I{r}-D{r}' if rows else 0, bold=True, size=9,
       h="right", fmt=FMT_INT, fill=C_SELISIH)
    _c(ws, r, 18, f'=IF(E{r}=0,"",M{r}/E{r})' if rows else 0, bold=True,
       size=9, h="right", fmt=FMT_PST, fill=C_SELISIH)
    _c(ws, r, 19, None, bold=True)

    # ── keterangan ─────────────────────────────────────────────────────
    r += 2
    for teks in (
        "Pohon pada Hasil Pengukuran dihitung dari ID Barcode induk yang unik, "
        "bukan jumlah batang: satu pohon yang dibucking menjadi beberapa batang.",
        "LHC dicocokkan lewat ID Barcode lalu diikat ke petak data pengukuran, "
        "karena LHC tidak memakai anak petak.",
        "Rencana diambil dari Rencana Operasional tahun terpilih. Petak yang "
        "rencananya belum ada bertanda DATA KURANG.",
        "Selisih Lapangan = Tarik - Pohon ukur - Tidak diukur. Angka positif "
        "berarti ada pohon ditarik yang belum berkas.",
    ):
        _c(ws, r, 1, teks, size=8, color="666666", border=False)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NCOL)
        r += 1

    ws.freeze_panes = ws.cell(row=R_DATA, column=3)
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = f"{R_H1}:{R_H2}"

    buf = io.BytesIO()
    seragamkan_font(wb)        # satu font & ukuran di seluruh berkas
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

"""
services/klaim_excel_service.py
Excel "DAFTAR KAYU SUDAH KLAIM PEMBAYARAN PENARIKAN".

Dipakai sebagai lampiran penagihan: satu baris per batang yang sudah diklaim,
dengan kop dan warna yang sama dengan Rekapitulasi Penarikan & Pengukuran
supaya berkasnya terlihat sekeluarga.

Kolom: No · Blok/Petak · ID Barcode · No. Pohon · Jenis · Volume · Keterangan
Nomor urut dan baris Total ditulis sebagai rumus Excel.
"""
import logging
import io
import os
import re
import datetime

from openpyxl import Workbook
from services.excel_print import cetak_penuh, seragamkan_font
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
from openpyxl.drawing.image import Image as XLImage

JUDUL       = "DAFTAR KAYU BULAT"
JUDUL_BELUM = "DAFTAR KAYU BELUM KLAIM PEMBAYARAN PENARIKAN"
PERUSAHAAN = "PT ITCI KARTIKA UTAMA"

LOGO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "assets", "logo_itci.png")

C_HEADER = "8FAADC"   # sama dengan judul kolom pada rekap penarikan
C_TOTAL  = "FFF2CC"

_S  = Side(style="thin", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)

FONT    = "DIN Light"
FMT_INT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
FMT_VOL = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-'

# No | Blok/Petak | ID Barcode | No. Pohon | Jenis | Volume | Keterangan
KOLOM = [("No", 12), ("Blok / Petak", 30), ("ID Barcode", 30), ("No. Pohon", 11),
         ("Jenis", 20), ("Volume (m³)", 13), ("Keterangan", 34)]
NCOL = len(KOLOM)

CM_KE_PX   = 96 / 2.54
LOGO_LEBAR = round(2.22 * CM_KE_PX)   # 2,22 cm x 2,22 cm
LOGO_TINGI = round(2.22 * CM_KE_PX)

R_LOGO, R_JUDUL, R_INFO, R_HDR, R_DATA = 1, 2, 3, 5, 6


def _c(ws, r, col, v=None, bold=False, size=10, h=None, fmt=None, fill=None,
       wrap=False, border=True, color="000000"):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name=FONT, bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap)
    if fmt:  cell.number_format = fmt
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if border: cell.border = BRD
    return cell


def _nama_sheet(blok, petak, dipakai):
    """Nama tab Excel dari blok & petak: tanpa karakter terlarang, maks 31 huruf, unik."""
    dasar = " ".join(x for x in [blok, petak] if x) or "Tanpa Petak"
    dasar = re.sub(r"[\[\]:*?/\\]", "-", dasar)[:31]
    nama, n = dasar, 2
    while nama.lower() in dipakai:
        akhiran = f" ({n})"
        nama = dasar[:31 - len(akhiran)] + akhiran
        n += 1
    dipakai.add(nama.lower())
    return nama


def _tulis_sheet(ws, rows, info_filter, judul):
    ws.sheet_view.showGridLines = False

    # ── kop ────────────────────────────────────────────────────────────
    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_LEBAR, LOGO_TINGI
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)   # tidak boleh menggagalkan laporan
    # Logo selebar 2,14 cm muat di kolom A (lebar 12 supaya logo tidak menutupi B). Nama
    # perusahaan mulai di kolom B, tepat setelah logo, tanpa indent.
    # Tinggi baris disesuaikan tinggi logo supaya tidak menindih baris judul.
    ws.row_dimensions[R_LOGO].height = 64
    _c(ws, R_LOGO, 2, PERUSAHAAN, bold=True, size=12, border=False)
    ws.cell(row=R_LOGO, column=2).alignment = Alignment(horizontal="left", vertical="center")
    ws.merge_cells(start_row=R_LOGO, start_column=2, end_row=R_LOGO, end_column=5)

    _c(ws, R_JUDUL, 1, judul, bold=True, size=10, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL, start_column=1, end_row=R_JUDUL, end_column=NCOL)

    tgl = datetime.date.today().strftime("%d-%m-%Y")
    _c(ws, R_INFO, 1, f"Dicetak: {tgl}" + (f"  |  Filter: {info_filter}" if info_filter else ""),
       size=8, h="center", color="666666", border=False)
    ws.merge_cells(start_row=R_INFO, start_column=1, end_row=R_INFO, end_column=NCOL)

    # ── judul kolom ────────────────────────────────────────────────────
    ws.row_dimensions[R_HDR].height = 26
    for i, (teks, lebar) in enumerate(KOLOM, 1):
        _c(ws, R_HDR, i, teks, bold=True, size=9, h="center", wrap=True, fill=C_HEADER)
        ws.column_dimensions[ws.cell(row=R_HDR, column=i).column_letter].width = lebar

    # ── isi ────────────────────────────────────────────────────────────
    r = R_DATA
    for i, x in enumerate(rows):
        blok_petak = " / ".join(p for p in [x.get("kode_blok"), x.get("petak")] if p) or "-"
        _c(ws, r, 1, 1 if i == 0 else f"=1+A{r-1}", size=9, h="right")
        _c(ws, r, 2, blok_petak, size=9)
        _c(ws, r, 3, x.get("id_barcode") or x.get("id_kayu") or "", size=9)
        _c(ws, r, 4, x.get("no_pohon"), size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 5, x.get("jenis") or "", size=9)
        _c(ws, r, 6, round(x.get("volume_m3") or 0, 2), size=9, h="right", fmt=FMT_VOL)
        _c(ws, r, 7, x.get("keterangan") or None, size=9)
        r += 1

    r_awal, r_akhir = R_DATA, r - 1
    _c(ws, r, 1, "Total", bold=True, size=9, h="center", fill=C_TOTAL)
    for col in (2, 3, 5, 7):
        _c(ws, r, col, None, bold=True, fill=C_TOTAL)
    _c(ws, r, 4, f"=COUNT(D{r_awal}:D{r_akhir})" if rows else 0,
       bold=True, size=9, h="right", fmt=FMT_INT, fill=C_TOTAL)
    _c(ws, r, 6, f"=SUM(F{r_awal}:F{r_akhir})" if rows else 0,
       bold=True, size=9, h="right", fmt=FMT_VOL, fill=C_TOTAL)

    ws.freeze_panes = ws.cell(row=R_DATA, column=1)
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = f"{R_HDR}:{R_HDR}"


def build_xlsx(rows, info_filter="", judul=JUDUL) -> bytes:
    """Satu sheet per petak: blok + petak berbeda = sheet berbeda, urut sesuai data."""
    kelompok = {}
    for x in rows:
        kelompok.setdefault((x.get("kode_blok") or "", x.get("petak") or ""), []).append(x)

    wb = Workbook()
    wb.remove(wb.active)
    dipakai = set()
    for (blok, petak), isi in kelompok.items():
        ws = wb.create_sheet(_nama_sheet(blok, petak, dipakai))
        _tulis_sheet(ws, isi, info_filter, judul)
    if not kelompok:
        _tulis_sheet(wb.create_sheet("Klaim Penarikan"), [], info_filter, judul)

    buf = io.BytesIO()
    seragamkan_font(wb)        # satu font & ukuran di seluruh berkas
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

"""
services/penarikan_rekap_service.py
Excel "REKAPITULASI PENARIKAN DAN PENGUKURAN KAYU BULAT".

Rekap lahir dari data KLAIM (t_klaim_penarikan), bukan dari seluruh pengukuran:
yang tampil hanya batang yang sudah diklaim pembayarannya. Satu sheet untuk
setiap kombinasi periode klaim + blok RKT, isinya satu baris per petak.

Kolom: No · Petak · Diklaim (Pohon, Batang, Volume, Bucking) · Kontraktor ·
Laporan Penarikan (Pohon) · Selisih.

Yang diketik hanyalah hasil pencatatan; turunannya berupa RUMUS:
    No    : =1+A7
    Total : =SUM(C7:C22)
Selisih = Laporan Penarikan - pohon yang sudah diklaim sampai periode itu
(kumulatif), dihitung di SQL karena butuh klaim periode sebelumnya.
"""
import io
import os
import datetime
import logging

from openpyxl import Workbook
from services.excel_print import cetak_penuh, seragamkan_font
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
from openpyxl.drawing.image import Image as XLImage

JUDUL      = "REKAPITULASI PENARIKAN DAN PENGUKURAN KAYU BULAT"
PERUSAHAAN = "PT ITCI KARTIKA UTAMA"
KOTA       = "Kenangan"

LOGO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "assets", "logo_itci.png")

BLN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
          "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

C_HEADER    = "8FAADC"   # judul kolom
C_PENARIKAN = "FFF2CC"   # kolom Laporan Penarikan

_S  = Side(style="thin", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)

FONT = "DIN Light"
# format akuntansi: nol & kosong tampil sebagai "-"
FMT_INT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
FMT_VOL = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-'

# A selebar 12 supaya logo (2,14 cm) muat seluruhnya di kolom A
LEBAR = {"A": 12.0, "B": 11.0, "C": 13.0, "D": 13.0, "E": 14.0,
         "F": 13.0, "G": 30.0, "H": 16.0, "I": 14.0,
         "J": 14.0}
NCOL = 10

R_LOGO, R_JUDUL, R_H1, R_H2, R_DATA = 1, 2, 5, 6, 7

CM_KE_PX   = 96 / 2.54
LOGO_LEBAR = round(2.22 * CM_KE_PX)   # 2,22 cm = 84 px
LOGO_TINGI = round(2.22 * CM_KE_PX)


def _c(ws, r, col, v=None, bold=False, size=10, h=None, fmt=None, fill=None,
       wrap=False, border=True, color="000000"):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name=FONT, bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap)
    if fmt:  cell.number_format = fmt
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if border: cell.border = BRD
    return cell


def _tgl_indonesia(d=None):
    d = d or datetime.date.today()
    return f"{d.day} {BLN_ID[d.month]} {d.year}"


def nama_periode(periode):
    """'2026-07' -> 'Juli 2026'; nilai lain dikembalikan apa adanya."""
    try:
        t, b = str(periode).split("-")
        return f"{BLN_ID[int(b)]} {t}"
    except (ValueError, IndexError):
        return str(periode or "-")


def _kop(ws, periode, kode_blok, info_filter):
    """Logo di kolom A, nama perusahaan mulai di kolom B tepat setelah logo."""
    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_LEBAR, LOGO_TINGI
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)   # tidak boleh menggagalkan laporan
    ws.row_dimensions[R_LOGO].height = 64   # setinggi logo 2,22 cm

    _c(ws, R_LOGO, 2, PERUSAHAAN, bold=True, size=12, h="left", border=False)
    ws.merge_cells(start_row=R_LOGO, start_column=2, end_row=R_LOGO, end_column=6)

    _c(ws, R_JUDUL, 1, JUDUL, bold=True, size=10, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL, start_column=1, end_row=R_JUDUL, end_column=NCOL)
    _c(ws, R_JUDUL + 1, 1, f"Periode klaim {nama_periode(periode)}  |  {kode_blok}",
       bold=True, size=9, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL + 1, start_column=1,
                   end_row=R_JUDUL + 1, end_column=NCOL)
    if info_filter:
        _c(ws, R_JUDUL + 2, 1, f"Filter: {info_filter}", size=8, h="center", border=False)
        ws.merge_cells(start_row=R_JUDUL + 2, start_column=1,
                       end_row=R_JUDUL + 2, end_column=NCOL)


def _header(ws):
    ws.row_dimensions[R_H1].height = 30

    def sel(r, c, teks=None, fill=C_HEADER):
        return _c(ws, r, c, teks, bold=True, size=9, h="center", wrap=True, fill=fill)

    def gabung(r1, c1, r2, c2, teks, fill=C_HEADER):
        for rr in range(r1, r2 + 1):
            for cc in range(c1, c2 + 1):
                sel(rr, cc, teks if (rr, cc) == (r1, c1) else None, fill)
        if (r1, c1) != (r2, c2):
            ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)

    gabung(R_H1, 1, R_H2, 1, "NO")
    gabung(R_H1, 2, R_H2, 2, "PETAK")
    gabung(R_H1, 3, R_H1, 6, "DIKLAIM")
    sel(R_H2, 3, "(Pohon)")
    sel(R_H2, 4, "(Batang)")
    sel(R_H2, 5, "(Volume m³)")
    sel(R_H2, 6, "Bucking\n(Batang)")
    gabung(R_H1, 7, R_H2, 7, "KONTRAKTOR")
    sel(R_H1, 8, "LAPORAN PENARIKAN", fill=C_PENARIKAN); sel(R_H2, 8, "(Pohon)", fill=C_PENARIKAN)
    gabung(R_H1, 9, R_H2, 9, "KLAIM S.D. PERIODE (Pohon)")
    gabung(R_H1, 10, R_H2, 10, "SELISIH (Pohon)")


def _tanda_tangan(ws, r, dibuat, diperiksa):
    """Kolom tanda tangan; No. Register dicetak bila petugasnya punya."""
    _c(ws, r, 3, f"{KOTA}, {_tgl_indonesia()}", size=9, h="center", border=False)
    _c(ws, r + 1, 3, "Dibuat Oleh,", size=9, h="center", border=False)
    _c(ws, r + 1, 7, "Diperiksa Oleh,", size=9, h="center", border=False)
    _c(ws, r + 2, 3, (dibuat or {}).get("jabatan") or "", size=9, h="center", border=False)
    _c(ws, r + 2, 7, (diperiksa or {}).get("jabatan") or "", size=9, h="center", border=False)

    r_nama = r + 6
    for col, org in ((3, dibuat), (7, diperiksa)):
        _c(ws, r_nama, col, (org or {}).get("nama") or "", bold=True, size=9,
           h="center", border=False)
        no_reg = (org or {}).get("no_reg")
        if no_reg:
            _c(ws, r_nama + 1, col, f"No. Register : {no_reg}", size=8,
               h="center", border=False)
    return r_nama + 1


def _sheet(ws, periode, kode_blok, rows, dibuat, diperiksa, info_filter=""):
    _kop(ws, periode, kode_blok, info_filter)
    _header(ws)

    r = R_DATA
    for i, x in enumerate(rows):
        _c(ws, r, 1, 1 if i == 0 else f"=1+A{r-1}", size=9, h="right")
        _c(ws, r, 2, x.get("petak") or "", size=9)
        _c(ws, r, 3, x.get("klaim_pohon") or None, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 4, x.get("klaim_batang") or None, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 5, round(x.get("klaim_volume") or 0, 2) or None, size=9,
           h="right", fmt=FMT_VOL)
        _c(ws, r, 6, x.get("bucking_batang") or None, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 7, x.get("kontraktor") or None, size=9)
        _c(ws, r, 8, x.get("tarik_pohon"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENARIKAN)
        # kumulatif (nilai) = penarikan - selisih; selisih dihitung rumus dari dua kolom ini
        tarik, selisih = x.get("tarik_pohon"), x.get("selisih_pohon")
        kumulatif = tarik - selisih if tarik is not None and selisih is not None else None
        _c(ws, r, 9, kumulatif, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 10, f'=IF(H{r}="","",H{r}-I{r})', size=9, h="right", fmt=FMT_INT)
        r += 1

    r_awal, r_akhir = R_DATA, r - 1
    _c(ws, r, 1, "Total", bold=True, size=9, h="center")
    _c(ws, r, 2, None, bold=True)
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
    for col, fmt, warna in ((3, FMT_INT, None), (4, FMT_INT, None), (5, FMT_VOL, None),
                            (6, FMT_INT, None), (8, FMT_INT, C_PENARIKAN),
                            (9, FMT_INT, None), (10, FMT_INT, None)):
        huruf = chr(64 + col)
        _c(ws, r, col, f"=SUM({huruf}{r_awal}:{huruf}{r_akhir})" if rows else 0,
           bold=True, size=9, h="right", fmt=fmt, fill=warna)
    _c(ws, r, 7, None, bold=True)

    r += 2
    for teks in (
        "Hanya batang yang sudah diklaim pembayarannya pada periode ini. "
        "Pohon dihitung sekali walau dibucking menjadi beberapa batang.",
        "Selisih = Laporan Penarikan - pohon yang sudah diklaim sampai periode ini "
        "(kumulatif); kosong bila data penarikan petak belum diinput.",
    ):
        _c(ws, r, 1, teks, size=8, color="666666", border=False)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NCOL)
        r += 1

    _tanda_tangan(ws, r + 1, dibuat, diperiksa)

    for huruf, lebar in LEBAR.items():
        ws.column_dimensions[huruf].width = lebar
    ws.sheet_view.showGridLines = False
    ws.freeze_panes = ws.cell(row=R_DATA, column=3)
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = f"{R_H1}:{R_H2}"


def _nama_sheet(teks, dipakai):
    """Nama sheet aman: tanpa karakter terlarang, maksimal 31 karakter, unik."""
    nama = str(teks or "Rekap")
    for ch in "[]:*?/\\":
        nama = nama.replace(ch, "-")
    nama = nama.strip()[:31] or "Rekap"
    asli, n = nama, 2
    while nama.lower() in dipakai:
        sfx = f"-{n}"
        nama = asli[:31 - len(sfx)] + sfx
        n += 1
    dipakai.add(nama.lower())
    return nama


def build_xlsx(rows, dibuat=None, diperiksa=None, info_filter="") -> bytes:
    """Satu sheet per periode klaim + blok RKT, urut sesuai data."""
    kelompok = {}
    for x in rows:
        kelompok.setdefault((x.get("periode") or "-", x.get("kode_blok") or "(Tanpa blok)"),
                            []).append(x)

    wb = Workbook()
    wb.remove(wb.active)
    dipakai = set()
    for (periode, kode_blok), baris in kelompok.items():
        ws = wb.create_sheet(_nama_sheet(f"{periode} {kode_blok}", dipakai))
        _sheet(ws, periode, kode_blok, baris, dibuat, diperiksa, info_filter)

    if not wb.sheetnames:
        _sheet(wb.create_sheet("Rekap"), "-", "-", [], dibuat, diperiksa, info_filter)

    buf = io.BytesIO()
    seragamkan_font(wb)        # satu font & ukuran di seluruh berkas
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

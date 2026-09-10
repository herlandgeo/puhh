"""
services/penarikan_rekap_service.py
Excel "REKAPITULASI PENARIKAN DAN PENGUKURAN KAYU BULAT".

Meniru berkas lapangan (Penarikan dan Pengukuran.xlsx) apa adanya: logo & nama
perusahaan di kiri atas, judul di tengah, header biru, kolom diwarnai menurut
bagian yang mengisinya, legenda warna, baris Total, lalu kolom tanda tangan.
Satu sheet per blok RKT.

Warna diambil dari berkas asli (tema Office):
    header      accent1 lebih terang 40%  -> 8FAADC
    penarikan   accent4 lebih terang 80%  -> FFF2CC  (Bagian Pemanfaatan Hasil Hutan)
    pengukuran  accent6 lebih terang 60%  -> C6E0B4  (Bagian PUHH & PHH)

Kolom No, Balance, dan baris Total ditulis sebagai RUMUS Excel, sama seperti
berkas aslinya:
    No      : =1+A9
    Balance : =C9-(D9-F9)-G9     (Penarikan - (Batang ukur - Bucking) - Tidak Diukur)
    Total   : =SUM(C9:C22)
"""
import io
import os
import datetime

from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
from openpyxl.drawing.image import Image as XLImage

JUDUL      = "REKAPITULASI PENARIKAN DAN PENGUKURAN KAYU BULAT"
PERUSAHAAN = "PT ITCI KARTIKA UTAMA"
KOTA       = "Kenangan"

LOGO = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "assets", "logo_itci.png")

BLN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
          "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

# ── warna (sama dengan berkas asli) ────────────────────────────────────
C_HEADER    = "8FAADC"   # judul kolom
C_PENARIKAN = "FFF2CC"   # kolom Laporan Penarikan
C_PENGUKURAN = "C6E0B4"  # kolom Hasil Pengukuran / Bucking / Tidak Diukur

_S  = Side(style="thin", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)

FONT = "DIN Light"
# format akuntansi: nol & kosong tampil sebagai "-"
FMT_INT = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'
FMT_VOL = '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-'

# lebar kolom mengikuti berkas asli
LEBAR = {"A": 11.5, "B": 9.0, "C": 14.0, "D": 12.0, "E": 13.0,
         "F": 12.0, "G": 11.0, "H": 23.7, "I": 11.0, "J": 30.0}

R_LOGO, R_JUDUL, R_H1, R_H2, R_DATA = 1, 2, 4, 5, 6

# kolom mana diwarnai apa
WARNA_KOLOM = {3: C_PENARIKAN, 4: C_PENGUKURAN, 5: C_PENGUKURAN,
               6: C_PENGUKURAN, 7: C_PENGUKURAN, 8: C_PENGUKURAN}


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


# ukuran logo diminta 2,14 cm x 2,09 cm; openpyxl memakai piksel (96 dpi)
CM_KE_PX   = 96 / 2.54
LOGO_LEBAR = round(2.14 * CM_KE_PX)   # 81 px
LOGO_TINGI = round(2.09 * CM_KE_PX)   # 79 px


def _kop(ws, kode_blok):
    """Logo di lapisan paling belakang, nama perusahaan di sampingnya.

    Logo ditambahkan lebih dulu supaya berada di lapisan terbawah, dan
    ditempatkan di kolom A saja sehingga tidak menutupi teks di kolom B.
    """
    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_LEBAR, LOGO_TINGI
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            pass   # logo hilang/rusak tidak boleh menggagalkan laporan
    ws.row_dimensions[R_LOGO].height = 62   # setinggi logo

    # Tanpa warna isian, DIN tebal 14 -- sepadan dengan kotak teks pada berkas asli.
    _c(ws, R_LOGO, 2, PERUSAHAAN, bold=True, size=14, border=False)
    ws.merge_cells(start_row=R_LOGO, start_column=2, end_row=R_LOGO, end_column=6)

    _c(ws, R_JUDUL, 1, JUDUL, bold=True, size=11, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL, start_column=1, end_row=R_JUDUL, end_column=10)
    _c(ws, R_JUDUL + 1, 1, kode_blok, bold=True, size=9, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL + 1, start_column=1,
                   end_row=R_JUDUL + 1, end_column=10)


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
    sel(R_H1, 3, "LAPORAN PENARIKAN"); sel(R_H2, 3, "(Pohon)")
    gabung(R_H1, 4, R_H1, 5, "HASIL PENGUKURAN")
    sel(R_H2, 4, "(Batang)");          sel(R_H2, 5, "(Volume)")
    sel(R_H1, 6, "BUCKING");           sel(R_H2, 6, "(Batang)")
    gabung(R_H1, 7, R_H1, 8, "TIDAK DIUKUR")
    sel(R_H2, 7, "(Pohon)");           sel(R_H2, 8, "Ket.")
    gabung(R_H1, 9, R_H2, 9, "BALANCE")
    gabung(R_H1, 10, R_H2, 10, "KETERANGAN")


def _legenda(ws, r):
    """Kotak warna + penjelasan bagian yang mengisi tiap kelompok kolom."""
    _c(ws, r, 1, "Keterangan", size=9, border=False)
    for off, (warna, teks) in enumerate((
            (C_PENARIKAN,  "Laporan Penarikan Bagian Pemanfaatan Hasil Hutan"),
            (C_PENGUKURAN, "Laporan Pengukuran Bagian PUHH & PHH"))):
        _c(ws, r + 1 + off, 1, None, fill=warna)
        _c(ws, r + 1 + off, 2, teks, size=9, border=False)
        ws.merge_cells(start_row=r + 1 + off, start_column=2,
                       end_row=r + 1 + off, end_column=6)
    return r + 3


def _tanda_tangan(ws, r, dibuat, diperiksa):
    """Kolom tanda tangan; No. Register dicetak bila petugasnya punya."""
    _c(ws, r, 3, f"{KOTA}, {_tgl_indonesia()}", size=9, h="center", border=False)
    _c(ws, r + 1, 3, "Dibuat Oleh,", size=9, h="center", border=False)
    _c(ws, r + 1, 9, "Diperiksa Oleh,", size=9, h="center", border=False)
    _c(ws, r + 2, 3, (dibuat or {}).get("jabatan") or "", size=9, h="center", border=False)
    _c(ws, r + 2, 9, (diperiksa or {}).get("jabatan") or "", size=9, h="center", border=False)

    r_nama = r + 6
    for col, org in ((3, dibuat), (9, diperiksa)):
        _c(ws, r_nama, col, (org or {}).get("nama") or "", bold=True, size=9,
           h="center", border=False)
        no_reg = (org or {}).get("no_reg")
        if no_reg:
            _c(ws, r_nama + 1, col, f"No. Register : {no_reg}", size=8,
               h="center", border=False)
    return r_nama + 1


def _sheet_blok(ws, kode_blok, rows, dibuat, diperiksa):
    _kop(ws, kode_blok)
    _header(ws)

    r = R_DATA
    for i, x in enumerate(rows):
        _c(ws, r, 1, 1 if i == 0 else f"=1+A{r-1}", size=9, h="right")
        _c(ws, r, 2, x.get("petak") or "", size=9)
        _c(ws, r, 3, x.get("tarik_pohon"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENARIKAN)
        _c(ws, r, 4, x.get("ukur_batang"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 5, round(x.get("ukur_volume") or 0, 2), size=9, h="right",
           fmt=FMT_VOL, fill=C_PENGUKURAN)
        _c(ws, r, 6, x.get("bucking_batang"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 7, x.get("tidak_diukur_pohon"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 8, x.get("tidak_diukur_ket") or None, size=8, wrap=True,
           fill=C_PENGUKURAN)
        # Balance hanya bermakna bila penarikan sudah diinput
        _c(ws, r, 9,
           f"=C{r}-(D{r}-F{r})-G{r}" if x.get("tarik_pohon") is not None else None,
           size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 10, x.get("keterangan") or None, size=9)
        r += 1

    r_awal, r_akhir = R_DATA, r - 1
    _c(ws, r, 1, "Total", bold=True, size=9, h="center")
    _c(ws, r, 2, None, bold=True)
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
    for col in (3, 4, 5, 6, 7):
        huruf = chr(64 + col)
        _c(ws, r, col, f"=SUM({huruf}{r_awal}:{huruf}{r_akhir})" if rows else 0,
           bold=True, size=9, h="right",
           fmt=FMT_VOL if col == 5 else FMT_INT, fill=WARNA_KOLOM[col])
    _c(ws, r, 8, None, bold=True, fill=C_PENGUKURAN)
    _c(ws, r, 9, f"=C{r}-(D{r}-F{r})-G{r}" if rows else 0,
       bold=True, size=9, h="right", fmt=FMT_INT)
    _c(ws, r, 10, None, bold=True)

    r_ttd = _legenda(ws, r + 2)
    _tanda_tangan(ws, r_ttd + 1, dibuat, diperiksa)

    for huruf, lebar in LEBAR.items():
        ws.column_dimensions[huruf].width = lebar
    ws.sheet_view.showGridLines = False
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    ws.page_setup.fitToWidth  = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = f"{R_H1}:{R_H2}"


def _nama_sheet(kode_blok, dipakai):
    """Nama sheet aman: tanpa karakter terlarang, maksimal 31 karakter, unik."""
    nama = str(kode_blok or "Tanpa Blok")
    for ch in "[]:*?/\\":
        nama = nama.replace(ch, "-")
    nama = nama.replace("THPB-KUKAR-", "").replace("TPTJ-KUKAR-", "TPTJ ").strip()[:31] or "Blok"
    asli, n = nama, 2
    while nama in dipakai:
        nama = f"{asli[:28]}-{n}"; n += 1
    dipakai.add(nama)
    return nama


def build_xlsx(rows, dibuat=None, diperiksa=None) -> bytes:
    """Satu sheet per blok RKT, urut sesuai data."""
    per_blok = {}
    for x in rows:
        per_blok.setdefault(x.get("kode_blok") or "(Tanpa blok)", []).append(x)

    wb = Workbook()
    wb.remove(wb.active)
    dipakai = set()
    for kode_blok, baris in per_blok.items():
        ws = wb.create_sheet(_nama_sheet(kode_blok, dipakai))
        _sheet_blok(ws, kode_blok, baris, dibuat, diperiksa)

    if not wb.sheetnames:
        ws = wb.create_sheet("Rekap")
        _sheet_blok(ws, "-", [], dibuat, diperiksa)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

import logging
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

Angka yang diketik hanyalah hasil pencatatan; semua turunannya berupa RUMUS:
    No             : =1+A9
    Penarikan sisa : =C9-J9       (Penarikan - pohon yang sudah diklaim)
    Pengukuran blm : =D9-L9  dan  =E9-M9
    Balance        : =C9-(D9-F9)-G9
    Total          : =SUM(C9:C22)

Kolom KLAIM PEMBAYARAN memuat Sudah dan Belum sekaligus; keduanya dihitung
dari baris pengukuran yang sama sehingga jumlahnya selalu sama dengan total
batang terukur.

Sheet terakhir, "Klaim per Petak", meninjau klaim dari dua sisi sekaligus:
pohon menurut laporan penarikan dan batang/volume menurut hasil pengukuran.
    Total   : =SUM(C9:C22)
"""
import io
import os
import datetime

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
         "F": 12.0, "G": 11.0, "H": 23.7, "I": 12.0, "J": 12.0,
         "K": 13.0, "L": 13.0, "M": 13.0, "N": 13.0, "O": 11.0,
         "P": 30.0}

# kolom terakhir laporan (KETERANGAN); dipakai untuk semua penggabungan judul
NCOL = 16

R_LOGO, R_JUDUL, R_H1, R_H2, R_DATA = 1, 2, 5, 6, 7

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
            logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)   # tidak boleh menggagalkan laporan
    ws.row_dimensions[R_LOGO].height = 62   # setinggi logo

    # Tanpa warna isian, DIN tebal 14 -- sepadan dengan kotak teks pada berkas asli.
    _c(ws, R_LOGO, 2, PERUSAHAAN, bold=True, size=10, border=False)
    ws.merge_cells(start_row=R_LOGO, start_column=2, end_row=R_LOGO, end_column=6)

    _c(ws, R_JUDUL, 1, JUDUL, bold=True, size=10, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL, start_column=1, end_row=R_JUDUL, end_column=NCOL)
    _c(ws, R_JUDUL + 1, 1, kode_blok, bold=True, size=9, h="center", border=False)
    ws.merge_cells(start_row=R_JUDUL + 1, start_column=1,
                   end_row=R_JUDUL + 1, end_column=NCOL)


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
    # Klaim dilihat dari dua sisi: pohon menurut laporan penarikan, serta batang
    # & volume menurut hasil pengukuran. Kolom "sisa"/"belum" berupa rumus.
    gabung(R_H1, 9, R_H1, 14, "KLAIM PEMBAYARAN")
    sel(R_H2, 9,  "Penarikan\nSudah (Pohon)")
    sel(R_H2, 10, "Penarikan\nSisa (Pohon)")
    sel(R_H2, 11, "Pengukuran\nSudah (Batang)")
    sel(R_H2, 12, "Pengukuran\nSudah (Volume)")
    sel(R_H2, 13, "Pengukuran\nBelum (Batang)")
    sel(R_H2, 14, "Pengukuran\nBelum (Volume)")
    gabung(R_H1, 15, R_H2, 15, "BALANCE")
    gabung(R_H1, 16, R_H2, 16, "KETERANGAN")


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
    _c(ws, r + 1, 12, "Diperiksa Oleh,", size=9, h="center", border=False)
    _c(ws, r + 2, 3, (dibuat or {}).get("jabatan") or "", size=9, h="center", border=False)
    _c(ws, r + 2, 12, (diperiksa or {}).get("jabatan") or "", size=9, h="center", border=False)

    r_nama = r + 6
    for col, org in ((3, dibuat), (12, diperiksa)):
        _c(ws, r_nama, col, (org or {}).get("nama") or "", bold=True, size=9,
           h="center", border=False)
        no_reg = (org or {}).get("no_reg")
        if no_reg:
            _c(ws, r_nama + 1, col, f"No. Register : {no_reg}", size=8,
               h="center", border=False)
    return r_nama + 1


def _sheet_blok(ws, kode_blok, rows, dibuat, diperiksa, info_filter=""):
    _kop(ws, kode_blok)
    if info_filter:
        _c(ws, R_JUDUL + 2, 1, f"Filter: {info_filter}", size=8, h="center",
           border=False)
        ws.merge_cells(start_row=R_JUDUL + 2, start_column=1,
                       end_row=R_JUDUL + 2, end_column=NCOL)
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
        # Sisi penarikan memakai POHON: satu pohon dihitung sekali walau
        # dibucking menjadi beberapa batang.
        _c(ws, r, 9, x.get("klaim_pohon") or None, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 10, f'=IF(C{r}="","",C{r}-N(I{r}))', size=9, h="right",
           fmt=FMT_INT)
        # Sisi pengukuran memakai batang & volume; yang belum klaim adalah
        # seluruh hasil pengukuran dikurangi yang sudah diklaim. Hanya kolom
        # "belum" yang diberi warna, karena itu yang masih harus ditagihkan.
        _c(ws, r, 11, x.get("klaim_batang") or None, size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 12, round(x.get("klaim_volume") or 0, 2) or None,
           size=9, h="right", fmt=FMT_VOL)
        _c(ws, r, 13, f"=N(D{r})-N(K{r})", size=9, h="right",
           fmt=FMT_INT, fill=C_PENGUKURAN)
        _c(ws, r, 14, f"=N(E{r})-N(L{r})", size=9, h="right",
           fmt=FMT_VOL, fill=C_PENGUKURAN)
        # Balance ditulis di semua baris, termasuk yang penarikannya belum
        # diinput, supaya ikut berubah begitu sel penarikan diisi.
        _c(ws, r, 15, f"=C{r}-(D{r}-F{r})-G{r}", size=9, h="right", fmt=FMT_INT)
        _c(ws, r, 16, x.get("keterangan") or None, size=9)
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
    for col, fmt, warna in ((9, FMT_INT, None), (10, FMT_INT, None),
                            (11, FMT_INT, None), (12, FMT_VOL, None),
                            (13, FMT_INT, C_PENGUKURAN), (14, FMT_VOL, C_PENGUKURAN)):
        huruf = chr(64 + col)
        _c(ws, r, col, f"=SUM({huruf}{r_awal}:{huruf}{r_akhir})" if rows else 0,
           bold=True, size=9, h="right", fmt=fmt, fill=warna)
    _c(ws, r, 15, f"=C{r}-(D{r}-F{r})-G{r}" if rows else 0,
       bold=True, size=9, h="right", fmt=FMT_INT)
    _c(ws, r, 16, None, bold=True)

    r_ttd = _legenda(ws, r + 2)
    _tanda_tangan(ws, r_ttd + 1, dibuat, diperiksa)

    for huruf, lebar in LEBAR.items():
        ws.column_dimensions[huruf].width = lebar
    ws.sheet_view.showGridLines = False
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = f"{R_H1}:{R_H2}"


def _nama_sheet(kode_blok, dipakai):
    """Nama sheet aman: tanpa karakter terlarang, maksimal 31 karakter, unik."""
    nama = str(kode_blok or "Tanpa Blok")
    for ch in "[]:*?/\\":
        nama = nama.replace(ch, "-")
    nama = nama.strip()[:31] or "Blok"   # nama sheet = kode blok master
    asli, n = nama, 2
    while nama in dipakai:
        nama = f"{asli[:28]}-{n}"; n += 1
    dipakai.add(nama)
    return nama


# ── sheet tambahan: klaim dari dua sisi ───────────────────────────────
# Kolomnya: Laporan Penarikan | Hasil Pengukuran | Penarikan sudah & belum
# klaim | Pengukuran sudah klaim & sisanya.
#
# "Penarikan Belum Klaim" = Penarikan - Sudah Klaim (pohon). Angka pohon dipakai
# karena satu pohon yang dibucking menjadi beberapa batang, sehingga bila
# memakai batang, sisanya akan terhitung lebih banyak dari pohon yang ada.
K_NCOL = 15
K_LEBAR = {"A": 6.0, "B": 11.0, "C": 24.0,
           "D": 13.0, "E": 13.0, "F": 13.0,
           "G": 11.0, "H": 11.0, "I": 12.0, "J": 12.0, "K": 13.0,
           "L": 11.0, "M": 12.0, "N": 12.0, "O": 11.0}
K_H1, K_H2, K_DATA = 5, 6, 7


def _sheet_klaim(ws, rows, info_filter=""):
    """Penarikan | sudah klaim | sisa -- lalu hal yang sama untuk pengukuran,
    ditutup Balance.

    Penarikan ditulis utuh apa adanya: angkanya catatan lapangan per petak,
    tidak punya rincian kelas diameter maupun status klaim. Sudah klaim pada
    sisi penarikan memakai POHON (satu pohon sekali, walau dibucking menjadi
    beberapa batang), sedangkan sisi pengukuran memakai batang & volume.
    """
    # Seluruh petak pada hasil penyaringan ikut tampil apa adanya -- sudah
    # diklaim, belum diklaim, maupun yang datanya masih kosong -- supaya
    # daftarnya sama persis dengan sheet per blok.

    if os.path.exists(LOGO):
        try:
            img = XLImage(LOGO)
            img.width, img.height = LOGO_LEBAR, LOGO_TINGI
            img.anchor = "A1"
            ws.add_image(img)
        except Exception:
            logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)
    ws.row_dimensions[1].height = 62
    _c(ws, 1, 3, PERUSAHAAN, bold=True, size=10, border=False)
    ws.merge_cells(start_row=1, start_column=3, end_row=1, end_column=6)

    _c(ws, 2, 1, "KLAIM PEMBAYARAN PENARIKAN PER PETAK", bold=True, size=10,
       h="center", border=False)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=K_NCOL)
    tgl = datetime.date.today().strftime("%d-%m-%Y")
    _c(ws, 3, 1, f"Dicetak: {tgl}" + (f"  |  {info_filter}" if info_filter else ""),
       size=8, h="center", color="666666", border=False)
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=K_NCOL)

    def sel(r, c, teks=None, fill=C_HEADER):
        return _c(ws, r, c, teks, bold=True, size=9, h="center", wrap=True, fill=fill)

    def gabung(r1, c1, r2, c2, teks, fill=C_HEADER):
        for rr in range(r1, r2 + 1):
            for cc in range(c1, c2 + 1):
                sel(rr, cc, teks if (rr, cc) == (r1, c1) else None, fill)
        if (r1, c1) != (r2, c2):
            ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)

    ws.row_dimensions[K_H1].height = 30
    ws.row_dimensions[K_H2].height = 30
    gabung(K_H1, 1, K_H2, 1, "NO")
    gabung(K_H1, 2, K_H2, 2, "PETAK")
    gabung(K_H1, 3, K_H2, 3, "BLOK RKT")

    gabung(K_H1, 4, K_H1, 6, "LAPORAN PENARIKAN (Pohon)")
    sel(K_H2, 4, "Penarikan")
    sel(K_H2, 5, "Sudah Klaim")
    sel(K_H2, 6, "Sisa")

    gabung(K_H1, 7, K_H1, 13, "HASIL PENGUKURAN")
    sel(K_H2, 7,  "Batang")
    sel(K_H2, 8,  "Bucking")
    sel(K_H2, 9,  "Volume")
    sel(K_H2, 10, "Sudah Klaim\n(Batang)")
    sel(K_H2, 11, "Sudah Klaim\n(Volume)")
    sel(K_H2, 12, "Sisa\n(Batang)")
    sel(K_H2, 13, "Sisa\n(Volume)")

    gabung(K_H1, 14, K_H2, 14, "TIDAK\nDIUKUR")
    gabung(K_H1, 15, K_H2, 15, "BALANCE")

    r = K_DATA
    for i, x in enumerate(rows):
        _c(ws, r, 1, 1 if i == 0 else f"=1+A{r-1}", size=9, h="right")
        _c(ws, r, 2, x.get("petak") or "", size=9)
        _c(ws, r, 3, x.get("kode_blok") or "", size=9)

        _c(ws, r, 4, x.get("tarik_pohon"), size=9, h="right", fmt=FMT_INT,
           fill=C_PENARIKAN)
        _c(ws, r, 5, x.get("klaim_pohon") or None, size=9, h="right", fmt=FMT_INT,
           fill=C_PENARIKAN)
        _c(ws, r, 6, f'=IF(D{r}="","",D{r}-N(E{r}))', size=9, h="right",
           fmt=FMT_INT, fill=C_PENARIKAN)

        _c(ws, r, 7, x.get("ukur_batang") or None, size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 8, x.get("bucking_batang") or None, size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 9, round(x.get("ukur_volume") or 0, 2) or None, size=9,
           h="right", fmt=FMT_VOL, fill=C_PENGUKURAN)
        _c(ws, r, 10, x.get("klaim_batang") or None, size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 11, round(x.get("klaim_volume") or 0, 2) or None, size=9,
           h="right", fmt=FMT_VOL, fill=C_PENGUKURAN)
        _c(ws, r, 12, f"=N(G{r})-N(J{r})", size=9, h="right", fmt=FMT_INT,
           fill=C_PENGUKURAN)
        _c(ws, r, 13, f"=N(I{r})-N(K{r})", size=9, h="right", fmt=FMT_VOL,
           fill=C_PENGUKURAN)

        _c(ws, r, 14, x.get("tidak_diukur_pohon") or None, size=9, h="right",
           fmt=FMT_INT, fill=C_PENGUKURAN)
        # rumus Balance sama persis dengan sheet per blok
        _c(ws, r, 15, f"=D{r}-(G{r}-H{r})-N{r}", size=9, h="right", fmt=FMT_INT)
        r += 1

    r_awal, r_akhir = K_DATA, r - 1
    _c(ws, r, 1, "Total", bold=True, size=9, h="center")
    _c(ws, r, 2, None, bold=True); _c(ws, r, 3, None, bold=True)
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=3)
    for col, fmt, warna in ((4, FMT_INT, C_PENARIKAN), (5, FMT_INT, C_PENARIKAN),
                            (6, FMT_INT, C_PENARIKAN), (7, FMT_INT, C_PENGUKURAN),
                            (8, FMT_INT, C_PENGUKURAN), (9, FMT_VOL, C_PENGUKURAN),
                            (10, FMT_INT, C_PENGUKURAN), (11, FMT_VOL, C_PENGUKURAN),
                            (12, FMT_INT, C_PENGUKURAN), (13, FMT_VOL, C_PENGUKURAN),
                            (14, FMT_INT, C_PENGUKURAN)):
        huruf = chr(64 + col)
        _c(ws, r, col, f"=SUM({huruf}{r_awal}:{huruf}{r_akhir})" if rows else 0,
           bold=True, size=9, h="right", fmt=fmt, fill=warna)
    _c(ws, r, 15, f"=D{r}-(G{r}-H{r})-N{r}" if rows else 0, bold=True, size=9,
       h="right", fmt=FMT_INT)

    r += 2
    for teks in (
        "Laporan Penarikan ditulis utuh apa adanya; angka itu catatan lapangan "
        "per petak dan tidak dipecah menurut kelas diameter maupun status klaim.",
        "Sisa (Pohon) = Penarikan - Sudah Klaim. Satu pohon dihitung sekali walau "
        "dibucking menjadi beberapa batang, mis. 34 batang klaim dari 32 pohon "
        "mengurangi penarikan sebanyak 32.",
        "Sisa pada pengukuran memakai batang & volume, sehingga Sudah Klaim + "
        "Sisa selalu sama dengan Hasil Pengukuran.",
        "Balance = Penarikan - (Batang - Bucking) - Tidak Diukur, rumus yang sama "
        "dengan sheet per blok.",
    ):
        _c(ws, r, 1, teks, size=8, color="666666", border=False)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=K_NCOL)
        r += 1

    for huruf, lebar in K_LEBAR.items():
        ws.column_dimensions[huruf].width = lebar
    ws.freeze_panes = ws.cell(row=K_DATA, column=4)
    ws.sheet_view.showGridLines = False
    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = f"{K_H1}:{K_H2}"


def build_xlsx(rows, dibuat=None, diperiksa=None, info_filter="") -> bytes:
    """Satu sheet per blok RKT, urut sesuai data."""
    per_blok = {}
    for x in rows:
        per_blok.setdefault(x.get("kode_blok") or "(Tanpa blok)", []).append(x)

    wb = Workbook()
    wb.remove(wb.active)
    dipakai = set()
    for kode_blok, baris in per_blok.items():
        ws = wb.create_sheet(_nama_sheet(kode_blok, dipakai))
        _sheet_blok(ws, kode_blok, baris, dibuat, diperiksa, info_filter)

    if not wb.sheetnames:
        ws = wb.create_sheet("Rekap")
        _sheet_blok(ws, "-", [], dibuat, diperiksa, info_filter)

    # sheet terakhir: rekap klaim seluruh petak, tidak dipisah per blok
    _sheet_klaim(wb.create_sheet("Klaim per Petak"), rows, info_filter)

    buf = io.BytesIO()
    seragamkan_font(wb)        # satu font & ukuran di seluruh berkas
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

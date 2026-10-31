"""
services/pemanenan_excel_service.py
Excel Laporan Pemanenan - per LHC pohon.
"""
import io, datetime
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from services.excel_print import cetak_penuh
from openpyxl.utils import get_column_letter

from services.pemanenan_service import hitung_pemanenan

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

C_NAV  = "1E3A5F"
C_NAV2 = "2D6A9F"
C_WARN = "FFF4CE"

NUM_INT = '#,##0;-#,##0;"-"'
NUM_VOL = '#,##0.00;-#,##0.00;"-"'
NUM_DIM = '#,##0.0;-#,##0.0;"-"'
NUM_PCT = '0.00"%";-0.00"%";"-"'


def _thin():
    s = Side(style="thin")
    return Border(left=s, right=s, top=s, bottom=s)


def _fmt_tgl(s):
    if not s: return ""
    try:
        return datetime.date.fromisoformat(s).strftime("%d-%m-%Y")
    except Exception:
        return s


def _fmt_tgl_range(tmin, tmax):
    a, b = _fmt_tgl(tmin), _fmt_tgl(tmax)
    if not a and not b: return ""
    return a if a == b else f"{a} s.d {b}"


def buat_pemanenan_xlsx(tahun=None, bulan=None):
    data = hitung_pemanenan(tahun, bulan)
    rows = data["rows"]
    today = datetime.date.today().strftime("%d-%m-%Y")
    label_periode = f"Tahun {tahun}" if tahun else "Semua Tahun"
    if bulan: label_periode += f" - Bulan {BULAN_ID[int(bulan)]}"

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Pemanenan"

    bdr = _thin()
    CTR = Alignment(horizontal="center", vertical="center", wrap_text=True)
    RGT = Alignment(horizontal="right",  vertical="center")
    LFT = Alignment(horizontal="left",   vertical="center")

    headers = [
        ("No",            5),
        ("ID Barcode",    16),
        ("Kode Blok",     14),
        ("Nama Blok",     22),
        ("Petak",         10),
        ("No Pohon",      9),
        ("Jenis",         20),
        ("Kelompok",      10),
        ("Ø (cm)",        9),
        ("Tinggi (m)",    9),
        ("LHC Vol (m³)",  12),
        ("LHP Batang",    10),
        ("LHP Vol (m³)",  12),
        ("Tanggal LHP",   22),
        ("% Vol",         9),
    ]
    NCOL = len(headers)

    ws["A1"] = "LAPORAN PEMANENAN - Per Pohon (LHC ↔ LHP via ID Barcode)"
    ws["A1"].font = Font(bold=True, size=12, name="DIN Light")
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=NCOL)
    ws["A2"] = "PT. ITCI KARTIKA UTAMA"
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=NCOL)
    ws["A3"] = f"Periode: {label_periode}"
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=NCOL)
    ws["A4"] = f"Dicetak: {today}"
    ws["A4"].font = Font(italic=True, size=8, color="666666", name="DIN Light")
    ws.merge_cells(start_row=4, start_column=1, end_row=4, end_column=NCOL)

    for i, (lbl, w) in enumerate(headers, start=1):
        c = ws.cell(row=5, column=i, value=lbl)
        c.font = Font(bold=True, size=9, color="FFFFFF", name="DIN Light")
        c.fill = PatternFill("solid", fgColor=C_NAV)
        c.alignment = CTR
        c.border = bdr
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.row_dimensions[5].height = 30

    r = 6
    for idx, row in enumerate(rows, start=1):
        tgl = _fmt_tgl_range(row.get("tgl_lhp_min"), row.get("tgl_lhp_max"))
        vals = [
            idx,
            row["id_barcode"], row["kode_blok"], row["nama_blok"],
            row["id_petak"], row["no_pohon"],
            row["jenis"], row["kelompok_jenis"],
            row["diameter_cm"], row["tinggi_m"],
            row["lhc_vol"],
            row["lhp_batang"], row["lhp_vol"],
            tgl, row["persen_vol"],
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.border = bdr
            c.font = Font(size=9, name="DIN Light")
            if i in (4, 7):
                c.alignment = LFT
            elif i in (9, 10, 11, 12, 13, 15):
                c.alignment = RGT
                if i in (12,):           c.number_format = NUM_INT
                elif i in (11, 13):      c.number_format = NUM_VOL
                elif i in (9, 10):       c.number_format = NUM_DIM
                elif i == 15:            c.number_format = NUM_PCT
            else:
                c.alignment = CTR
        r += 1

    # Grand total LHP: batang & volume sebagai rumus SUM atas kolom di atasnya
    r += 1
    g = data["grand"]
    n_data = len(rows)
    vals_g = [
        "GRAND TOTAL LHP", "", "", "", "", "", "", "", "", "", "",
        (f"=SUM(L6:L{5 + n_data})" if n_data else g["lhp_batang"]),
        (f"=SUM(M6:M{5 + n_data})" if n_data else g["lhp_vol"]), "", "",
    ]
    for i, v in enumerate(vals_g, start=1):
        c = ws.cell(row=r, column=i, value=v)
        c.border = bdr
        c.font = Font(bold=True, size=10, color="FFFFFF", name="DIN Light")
        c.fill = PatternFill("solid", fgColor=C_NAV2)
        if i == 12:    c.alignment = RGT; c.number_format = NUM_INT
        elif i == 13:  c.alignment = RGT; c.number_format = NUM_VOL
        else:          c.alignment = CTR
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=11)

    # Unmatched LHP (no LHC source)
    if data.get("unmatched"):
        r += 2
        h = ws.cell(row=r, column=1, value=f"LHP Tanpa Match LHC ({len(data['unmatched'])} barcode)")
        h.font = Font(bold=True, size=9, color="996600", name="DIN Light")
        h.fill = PatternFill("solid", fgColor=C_WARN)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NCOL)
        r += 1
        for idx, u in enumerate(data["unmatched"], start=1):
            tgl = _fmt_tgl_range(u.get("tgl_lhp_min"), u.get("tgl_lhp_max"))
            vals = [
                idx, u["id_barcode"], "", "", "", "", "", "", "", "", "",
                u["lhp_batang"], u["lhp_vol"], tgl, "",
            ]
            for i, v in enumerate(vals, start=1):
                c = ws.cell(row=r, column=i, value=v)
                c.border = bdr
                c.font = Font(size=9, name="DIN Light")
                c.fill = PatternFill("solid", fgColor=C_WARN)
                if i in (12,):      c.alignment = RGT; c.number_format = NUM_INT
                elif i in (13,):    c.alignment = RGT; c.number_format = NUM_VOL
                else:               c.alignment = CTR
            r += 1

    ws.freeze_panes = "A6"
    ws.page_setup.paperSize    = 9
    ws.page_setup.fitToPage    = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.page_setup.fitToHeight  = 0
    ws.print_title_rows        = "1:5"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

"""
services/rekap_kontraktor_service.py
Rekap stok kayu per KONTRAKTOR x KELAS DIAMETER dalam SATU sheet bertingkat:

    Kontraktor
      └── Kelompok Jenis (Meranti / Rimba Campuran / Kayu Indah)
            └── Jenis kayu (Meranti Merah, Keruing, Medang, ...)

Sumber angka sama persis dengan tampilan Stok Kayu > Per Kontraktor:
batang utuh (t_lhp_batang AKTIF) + potongan bucking (t_bucking AKTIF),
kelas diameter DIDERIVE dari diameter_rata_cm (utils/diameter), dan kontraktor
diambil dari t_lhc_pengukuran karena kolom di t_lhp_batang tidak pernah terisi.

Baris Sub Total, Jumlah, dan Total memakai RUMUS Excel supaya bisa ditelusuri
dan ikut berubah bila sel data disunting. Volume ditulis 2 desimal sesuai
permintaan pengguna untuk laporan ini.
"""
import io
import datetime

from openpyxl import Workbook
from services.excel_print import cetak_penuh
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter as _gcl

from database import query
from utils.diameter import sql_kelas_expr, KELAS_ORDER

NAVY     = "1E3A5F"
BIRU_SUB = "2D6A9F"
KUNING   = "FFF2CC"     # baris Jumlah per kontraktor
BIRU_MD  = "DDEBF7"     # baris Sub Total per kelompok jenis
HIJAU    = "E2EFDA"     # baris Total keseluruhan
HIJAU_TT = "1F6F5C"     # judul kolom TOTAL
HIJAU_MD = "EAF3EF"     # sel kolom TOTAL

FMT_BTG = '#,##0;-#,##0;"-"'
FMT_VOL = '#,##0.00;-#,##0.00;"-"'      # 2 desimal

_S  = Side(style="thin", color="000000")
_SM = Side(style="medium", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)

LBL_KELOMPOK = {"Meranti": "Meranti", "RC": "Rimba Campuran",
                "KI": "Kayu Indah", "-": "Tidak dicatat"}
URUT_KELOMPOK = ["Meranti", "RC", "KI", "-"]

# A No | B Kontraktor | C Kelompok Jenis | D Jenis Kayu | E.. kelas (btg,vol) | total
COL_KELOMPOK = 3
COL_JENIS    = 4
COL_KELAS_0  = 5
COL_TOT_BTG  = COL_KELAS_0 + len(KELAS_ORDER) * 2
COL_TOT_VOL  = COL_TOT_BTG + 1
NCOL         = COL_TOT_VOL
# kolom kunci untuk SUMIFS (disembunyikan): kontraktor, kelompok jenis, tipe baris
COL_K_KTR    = COL_TOT_VOL + 1
COL_K_KEL    = COL_K_KTR + 1
COL_K_TIPE   = COL_K_KEL + 1


def _c(ws, r, col, v=None, bold=False, size=9, h="left", fill=None, fmt=None,
       color="000000", wrap=False, indent=0):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name="DIN Light", bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap,
                               indent=indent)
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if fmt:  cell.number_format = fmt
    cell.border = BRD
    return cell


# ══════════════════════════════════════════════════════════════════
# Pengambilan & penyusunan data
# ══════════════════════════════════════════════════════════════════

def ambil_data(wb_l_str, wp_str, params):
    """Baris mentah: kontraktor x kelompok_jenis x jenis x kelas_diameter.

    wb_l_str : klausa WHERE batang, kolom SUDAH beralias "l."
    wp_str   : klausa WHERE potongan bucking
    params   : parameter untuk kedua klausa (urutan batang lalu potongan)
    """
    return query(f"""
        SELECT kontraktor, kelompok_jenis, jenis, kelas_diameter,
               SUM(cnt)::int   AS batang,
               SUM(vol)::float AS volume
        FROM (
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-')            AS kelompok_jenis,
                COALESCE(NULLIF(TRIM(l.jenis),''), '(Tidak dicatat)')       AS jenis,
                ({sql_kelas_expr('l.diameter_rata_cm')}) AS kelas_diameter,
                COUNT(*) AS cnt, COALESCE(SUM(l.volume_m3),0) AS vol
            FROM t_lhp_batang l
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wb_l_str}
            GROUP BY 1, 2, 3, 4
            UNION ALL
            SELECT
                COALESCE(NULLIF(TRIM(pk.kontraktor),''), '(Tidak dicatat)') AS kontraktor,
                COALESCE(NULLIF(TRIM(l.kelompok_jenis),''), '-')            AS kelompok_jenis,
                COALESCE(NULLIF(TRIM(l.jenis),''), '(Tidak dicatat)')       AS jenis,
                ({sql_kelas_expr('b.diameter_rata_cm')}) AS kelas_diameter,
                COUNT(*) AS cnt, COALESCE(SUM(b.volume_m3),0) AS vol
            FROM t_bucking b
            LEFT JOIN t_lhp_batang l      ON l.id_kayu = b.id_batang_induk
            LEFT JOIN t_lhc_pengukuran pk ON pk.id_lhp_kayu = l.id_kayu
            WHERE {wp_str}
            GROUP BY 1, 2, 3, 4
        ) x
        GROUP BY kontraktor, kelompok_jenis, jenis, kelas_diameter
        ORDER BY kontraktor, kelompok_jenis, jenis, kelas_diameter
    """, params) or []


def susun(rows):
    """{kontraktor: {kelompok: {jenis: {kelas: (btg, vol)}}}}"""
    out = {}
    for r in rows:
        k  = r["kontraktor"] or "(Tidak dicatat)"
        kj = r["kelompok_jenis"] or "-"
        jn = r["jenis"] or "(Tidak dicatat)"
        sel = out.setdefault(k, {}).setdefault(kj, {}).setdefault(jn, {})
        b, v = sel.get(r["kelas_diameter"], (0, 0.0))
        sel[r["kelas_diameter"]] = (b + int(r["batang"] or 0),
                                    round(v + float(r["volume"] or 0), 2))
    return out


def _btg_jenis(per_kelas):
    return sum(b for b, _ in per_kelas.values())


# ══════════════════════════════════════════════════════════════════
# Penulisan sheet
# ══════════════════════════════════════════════════════════════════

def _judul(ws, judul, sub, info):
    ws.sheet_view.showGridLines = False
    _c(ws, 1, 1, judul, bold=True, size=12, h="center", color="FFFFFF", fill=NAVY)
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=NCOL)
    _c(ws, 2, 1, sub, bold=True, size=10, h="center", color="FFFFFF", fill=BIRU_SUB)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=NCOL)
    _c(ws, 3, 1, info, size=8, h="right", color="666666")
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=NCOL)
    ws.row_dimensions[1].height = 20


def _header_kolom(ws, r1=5):
    r2 = r1 + 1
    for r in (r1, r2):
        ws.row_dimensions[r].height = 24

    for col, teks in ((1, "No"), (2, "Kontraktor"),
                      (COL_KELOMPOK, "Kelompok Jenis"), (COL_JENIS, "Jenis Kayu")):
        _c(ws, r1, col, teks, bold=True, size=9, h="center", color="FFFFFF",
           fill=NAVY, wrap=True)
        _c(ws, r2, col, None, fill=NAVY)
        ws.merge_cells(start_row=r1, start_column=col, end_row=r2, end_column=col)

    for i, kelas in enumerate(KELAS_ORDER):
        ca = COL_KELAS_0 + i * 2
        _c(ws, r1, ca, kelas, bold=True, size=9, h="center", color="FFFFFF",
           fill=NAVY, wrap=True)
        _c(ws, r1, ca + 1, None, fill=NAVY)
        ws.merge_cells(start_row=r1, start_column=ca, end_row=r1, end_column=ca + 1)
        _c(ws, r2, ca,     "Btg", bold=True, size=8, h="center", color="FFFFFF", fill=BIRU_SUB)
        _c(ws, r2, ca + 1, "m³",  bold=True, size=8, h="center", color="FFFFFF", fill=BIRU_SUB)

    _c(ws, r1, COL_TOT_BTG, "TOTAL", bold=True, size=9, h="center", color="FFFFFF",
       fill=HIJAU_TT, wrap=True)
    _c(ws, r1, COL_TOT_VOL, None, fill=HIJAU_TT)
    ws.merge_cells(start_row=r1, start_column=COL_TOT_BTG, end_row=r1, end_column=COL_TOT_VOL)
    _c(ws, r2, COL_TOT_BTG, "Btg", bold=True, size=8, h="center", color="FFFFFF", fill=HIJAU_TT)
    _c(ws, r2, COL_TOT_VOL, "m³",  bold=True, size=8, h="center", color="FFFFFF", fill=HIJAU_TT)
    return r2 + 1


def _kolom_kelas(off):
    """Huruf kolom untuk tiap kelas; off 0 = Btg, 1 = m³."""
    return [_gcl(COL_KELAS_0 + i * 2 + off) for i in range(len(KELAS_ORDER))]


def _total_baris(ws, r, fill=HIJAU_MD, bold=True, r_judul=6):
    """Kolom TOTAL memakai SUMIF pada baris yang sama.

    Menjumlahkan sel yang kolomnya berjudul "Btg" (atau "m³") di baris ke-r,
    jadi kolom kelas tidak perlu disebut satu per satu.
    """
    c_awal, c_akhir = _gcl(COL_KELAS_0), _gcl(COL_TOT_BTG - 1)
    judul = f"${c_awal}${r_judul}:${c_akhir}${r_judul}"
    _c(ws, r, COL_TOT_BTG, f'=SUMIF({judul},"Btg",${c_awal}{r}:${c_akhir}{r})',
       bold=bold, h="right", fmt=FMT_BTG, fill=fill)
    _c(ws, r, COL_TOT_VOL, f'=SUMIF({judul},"m³",${c_awal}{r}:${c_akhir}{r})',
       bold=bold, h="right", fmt=FMT_VOL, fill=fill)


def _kunci(ws, r, kontraktor=None, kelompok=None, tipe=None):
    """Isi kolom kunci tersembunyi yang dipakai sebagai kriteria SUMIFS."""
    _c(ws, r, COL_K_KTR,  kontraktor)
    _c(ws, r, COL_K_KEL,  kelompok)
    _c(ws, r, COL_K_TIPE, tipe)


def _sumifs(ws, r, r_awal, r_akhir, fill, pakai_kontraktor=False,
            pakai_kelompok=False, bold=True):
    """Isi kolom kelas dengan SUMIFS atas baris bertipe DETAIL.

    Kriteria menunjuk kolom kunci pada baris ini sendiri, bukan teks literal.
    """
    k_ktr, k_kel, k_tipe = _gcl(COL_K_KTR), _gcl(COL_K_KEL), _gcl(COL_K_TIPE)
    syarat = f'${k_tipe}${r_awal}:${k_tipe}${r_akhir},"DETAIL"'
    if pakai_kontraktor:
        syarat += f",${k_ktr}${r_awal}:${k_ktr}${r_akhir},${k_ktr}{r}"
    if pakai_kelompok:
        syarat += f",${k_kel}${r_awal}:${k_kel}${r_akhir},${k_kel}{r}"
    for i in range(len(KELAS_ORDER)):
        for off, fmt in ((0, FMT_BTG), (1, FMT_VOL)):
            col = COL_KELAS_0 + i * 2 + off
            cl  = _gcl(col)
            _c(ws, r, col, f"=SUMIFS({cl}${r_awal}:{cl}${r_akhir},{syarat})",
               bold=bold, h="right", fmt=fmt, fill=fill)


def _garis_atas(ws, r, tebal=True):
    for col in range(1, NCOL + 1):
        c = ws.cell(row=r, column=col)
        c.border = Border(left=_S, right=_S, top=_SM if tebal else _S, bottom=_S)


def buat_rekap_kontraktor_xlsx(rows, info_filter="Semua data") -> bytes:
    """Satu sheet: Kontraktor > Kelompok Jenis > Jenis Kayu."""
    data = susun(rows)
    tgl  = datetime.date.today().strftime("%d-%m-%Y")

    wb = Workbook()
    ws = wb.active
    ws.title = "Rekap Kontraktor"

    _judul(ws,
           "REKAP STOK KAYU BULAT PER KONTRAKTOR & KELAS DIAMETER",
           "PT. ITCI KARTIKA UTAMA  |  Rincian per Kelompok Jenis & Jenis Kayu "
           "(batang utuh + potongan bucking)",
           f"Dicetak: {tgl}  |  Filter: {info_filter}")
    r = _header_kolom(ws)

    # ── Tahap 1: tulis seluruh baris; rumus diisi belakangan ──────────────
    # SUMIFS butuh rentang baris DETAIL yang baru diketahui setelah semua
    # kontraktor ditulis, jadi baris ringkasan dicatat dulu posisinya.
    no = 0
    ringkasan = []          # (baris, tipe, kontraktor, kelompok)
    for kontraktor in sorted(data):
        kelompokk = data[kontraktor]
        urut_kj = sorted(kelompokk, key=lambda x: (URUT_KELOMPOK.index(x)
                                                   if x in URUT_KELOMPOK else 99, x))
        no += 1
        r_jumlah = r
        ringkasan.append((r_jumlah, "JUMLAH", kontraktor, None))
        _c(ws, r_jumlah, 1, no, bold=True, h="center", fill=KUNING)
        _c(ws, r_jumlah, 2, kontraktor, bold=True, size=9, fill=KUNING)
        _c(ws, r_jumlah, COL_KELOMPOK, "Jumlah", bold=True, size=9, fill=KUNING)
        _c(ws, r_jumlah, COL_JENIS, None, fill=KUNING)
        _kunci(ws, r_jumlah, kontraktor, None, "JUMLAH")
        _garis_atas(ws, r_jumlah, tebal=True)
        r += 1

        for kj in urut_kj:
            jenis_map = kelompokk[kj]
            urut_jn = sorted(jenis_map, key=lambda x: (-_btg_jenis(jenis_map[x]), x))
            lbl_kj  = LBL_KELOMPOK.get(kj, kj)

            r_sub = r
            ringkasan.append((r_sub, "SUBTOTAL", kontraktor, lbl_kj))
            _c(ws, r_sub, 1, None, fill=BIRU_MD)
            _c(ws, r_sub, 2, None, fill=BIRU_MD)
            _c(ws, r_sub, COL_KELOMPOK, lbl_kj, bold=True, size=9, fill=BIRU_MD)
            _c(ws, r_sub, COL_JENIS, "Sub Total", bold=True, size=9, fill=BIRU_MD)
            _kunci(ws, r_sub, kontraktor, lbl_kj, "SUBTOTAL")
            _garis_atas(ws, r_sub, tebal=False)
            r += 1

            for jn in urut_jn:
                per_kelas = jenis_map[jn]
                _c(ws, r, 1, None)
                _c(ws, r, 2, None)
                _c(ws, r, COL_KELOMPOK, None)
                _c(ws, r, COL_JENIS, jn, size=9, indent=1)
                for i_k, kelas in enumerate(KELAS_ORDER):
                    b, v = per_kelas.get(kelas, (0, 0.0))
                    ca = COL_KELAS_0 + i_k * 2
                    _c(ws, r, ca,     b or None, h="right", fmt=FMT_BTG)
                    _c(ws, r, ca + 1, round(v, 2) or None, h="right", fmt=FMT_VOL)
                _total_baris(ws, r, bold=False)
                _kunci(ws, r, kontraktor, lbl_kj, "DETAIL")
                r += 1

    r_total = r
    _c(ws, r_total, 1, None, fill=HIJAU)
    _c(ws, r_total, 2, "TOTAL SELURUH KONTRAKTOR", bold=True, size=9, fill=HIJAU)
    _c(ws, r_total, COL_KELOMPOK, None, fill=HIJAU)
    _c(ws, r_total, COL_JENIS, None, fill=HIJAU)
    ws.merge_cells(start_row=r_total, start_column=2, end_row=r_total, end_column=COL_JENIS)
    _kunci(ws, r_total, None, None, "TOTAL")
    _total_baris(ws, r_total, fill=HIJAU)
    for col in range(1, NCOL + 1):
        ws.cell(row=r_total, column=col).border = Border(left=_S, right=_S, top=_SM, bottom=_SM)

    # ── Tahap 2: isi rumus SUMIFS setelah rentang data diketahui ──────────
    r_awal, r_akhir = 7, r_total - 1
    for baris, tipe, _ktr, _kel in ringkasan:
        if tipe == "SUBTOTAL":
            _sumifs(ws, baris, r_awal, r_akhir, BIRU_MD,
                    pakai_kontraktor=True, pakai_kelompok=True)
            _total_baris(ws, baris, fill=BIRU_MD)
        else:
            _sumifs(ws, baris, r_awal, r_akhir, KUNING, pakai_kontraktor=True)
            _total_baris(ws, baris, fill=KUNING)
    _sumifs(ws, r_total, r_awal, r_akhir, HIJAU)
    _total_baris(ws, r_total, fill=HIJAU)
    r = r_total

    # kolom kunci hanya alat bantu rumus -> disembunyikan
    for col in (COL_K_KTR, COL_K_KEL, COL_K_TIPE):
        ws.column_dimensions[_gcl(col)].hidden = True
    _c(ws, 6, COL_K_KTR,  "_kontraktor", size=7, color="999999")
    _c(ws, 6, COL_K_KEL,  "_kelompok",   size=7, color="999999")
    _c(ws, 6, COL_K_TIPE, "_tipe",       size=7, color="999999")

    # lebar kolom, panel beku, pengaturan cetak
    ws.column_dimensions["A"].width = 5
    ws.column_dimensions["B"].width = 30
    ws.column_dimensions[_gcl(COL_KELOMPOK)].width = 18
    ws.column_dimensions[_gcl(COL_JENIS)].width = 22
    for i in range(len(KELAS_ORDER)):
        ws.column_dimensions[_gcl(COL_KELAS_0 + i * 2)].width = 8
        ws.column_dimensions[_gcl(COL_KELAS_0 + i * 2 + 1)].width = 11
    ws.column_dimensions[_gcl(COL_TOT_BTG)].width = 10
    ws.column_dimensions[_gcl(COL_TOT_VOL)].width = 13
    ws.freeze_panes = ws.cell(row=7, column=COL_KELAS_0)

    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)
    ws.print_title_rows = "1:6"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()

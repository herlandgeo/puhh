"""
services/rekap_bulanan11_service.py
Rekap Penjualan & Stok Kayu Bulanan - 11 SHEET, meniru file referensi
"Laporan Penjualan & Stok Kayu (Laporan Bulan X 20YY).xlsx".

Sheet:
  1  Penj_<Bln>_<yy>_1              Penjualan bulan ini per mitra + stok
  2  Penj_Jan_<Bln>_<yy>_2          Penjualan Jan s/d bulan ini per mitra + stok
  3  Penj_Th_24,25,Sampai_<Bln>26_3 Penjualan 2024,2025 s/d bulan ini
  4  Jual_Per_Diameter_4            Jual + stok per kelas diameter × kelompok
  5  Jual_Per_Tahun_5               Tahun jual: industri vs penjualan × kelompok
  6  Jual_Per_Mitra_Kayu_Bulat_6    Per mitra/PO: jual/stok/total/PO/sisa
  7  Jual_Per_Mitra_Stapelmeter_7   Stapel per mitra/PO
  8  Jual_PerTahun_Prod_8           Per tahun produksi (blok): industri/jual/stok
  9  Stok_Kayu_Jenis&Diameter_9     Stok per jenis × diameter
  10 Prod_Ukur_10                   Pengukuran per blok (sd bln lalu/ini/sd)
  11 Prod_LHP_11                    LHP per blok (sd bln lalu/ini/sd)

Gridline OFF semua sheet. Formula + TTD (Dibuat Oleh / nama / jabatan) meniru referensi.
"""
import io
import os
import calendar
import logging
from collections import defaultdict
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter as _gcl
from openpyxl.drawing.image import Image as _XLImage
from database import query

from services.rekap_bulanan_service import (
    _fetch_jual, _fetch_stok, _fetch_po_list, _fetch_stapel_jual, _fetch_stapel_lhp,
    _last_day, _is_industri, _norm_kelompok, _prod_tahun, _kelas_dari_diam,
    _norm_buyer, _kelompok_label,
    BULAN_ID,
)

logger = logging.getLogger(__name__)
_UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "..", "uploads")

# Volume ditampilkan 2 desimal; nilai yang disimpan tetap presisi penuh
# supaya penjumlahan antar baris tidak bergeser.
FV = '#,##0.00'
FI = '#,##0'
NAVY = "1E3A5F"
# Palet template: header & grand total = biru muda (theme accent1 tint 0.6), sisanya polos.
HEAD = "B4C7E7"
GRP  = "B4C7E7"
TOT  = "B4C7E7"
KELAS5 = ["20-29 cm", "30-39 cm", "40-49 cm", "50-59 cm", "60 cm Up"]
KELAS6 = ["10-19 cm"] + KELAS5


def _side(): return Side(style="thin", color="000000")
def _brd():  s = _side(); return Border(left=s, right=s, top=s, bottom=s)


def _c(ws, r, col, v=None, bold=False, size=10, h="left", fill=None, fmt=None,
       border=True, wrap=False, color="000000", under=False):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name="DIN Light", bold=bold, size=size, color=color, underline="single" if under else None)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap)
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if border: cell.border = _brd()
    if fmt: cell.number_format = fmt
    return cell


def _mg(ws, r1, c1, r2, c2): ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)


def _title(ws, r, col1, col2, text, size=12):
    _mg(ws, r, col1, r, col2)
    c = ws.cell(row=r, column=col1, value=text)
    c.font = Font(name="DIN Light", bold=True, size=size, color=NAVY)
    c.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[r].height = 20


def _sig_path():
    """Path file gambar TTD (app_config 'rekap_ttd_signature') bila ada, else None."""
    try:
        row = query("SELECT value FROM t_app_config WHERE key='rekap_ttd_signature'", one=True)
        if not row or not row.get("value"):
            return None
        p = os.path.join(_UPLOAD_DIR, os.path.basename(row["value"]))
        return p if os.path.exists(p) else None
    except Exception:
        logger.warning("Gagal baca rekap_ttd_signature", exc_info=True)
        return None


def _ttd(ws, r, col, nama, jab, merge2=False):
    def put(rr, val, **kw):
        if merge2: _mg(ws, rr, col, rr, col + 1)
        cc = ws.cell(row=rr, column=col, value=val)
        cc.alignment = Alignment(horizontal="center")
        return cc
    put(r, "Dibuat Oleh,").font = Font(name="DIN Light", size=10)
    # Gambar tanda tangan ditempel di ruang antara "Dibuat Oleh," dan nama (baris r+1..r+4)
    sp = _sig_path()
    if sp:
        try:
            img = _XLImage(sp)
            img.width, img.height = 150, 70
            img.anchor = "%s%d" % (_gcl(col), r + 1)
            ws.add_image(img)
        except Exception:
            logger.warning("Gagal tempel gambar TTD '%s'", sp, exc_info=True)
    cc = put(r + 5, nama); cc.font = Font(name="DIN Light", size=10, bold=True, underline="single")
    put(r + 6, jab).font = Font(name="DIN Light", size=10)


def _colw(ws, widths):
    for col, w in widths.items():
        ws.column_dimensions[col].width = w


def _newsheet(wb, title):
    ws = wb.create_sheet(title[:31])
    ws.sheet_view.showGridLines = False
    return ws


# ══════════════════════════════════════════════════════════════════════════════
# DATA
# ══════════════════════════════════════════════════════════════════════════════

def _jual_buyer(tahun, bulan, mode):
    """Vol jual per buyer. mode: 'bulan' | 'ytd' | 'all'."""
    ld = _last_day(tahun, bulan)
    akhir = f"{tahun}-{bulan:02d}-{ld:02d}"
    if mode == "bulan":
        w = "tanggal_skshhk >= %s::date AND tanggal_skshhk <= %s::date"
        params = [f"{tahun}-{bulan:02d}-01", akhir]
    elif mode == "ytd":
        w = "tanggal_skshhk >= %s::date AND tanggal_skshhk <= %s::date"
        params = [f"{tahun}-01-01", akhir]
    else:
        w = "tanggal_skshhk <= %s::date"
        params = [akhir]
    rows = query(f"""SELECT pembeli, ROUND(SUM(volume_jual)::numeric,2)::float AS vol
                     FROM t_penjualan WHERE {w} GROUP BY pembeli
                     HAVING SUM(volume_jual) > 0 ORDER BY pembeli""", params)
    ind = [r for r in rows if _is_industri(r["pembeli"])]
    ext = [r for r in rows if not _is_industri(r["pembeli"])]
    return ind + ext


def _stok_per_tahun(stok_rows):
    """Total stok akhir per tahun produksi (kayu bulat)."""
    out = {}
    for r in stok_rows:
        t = _prod_tahun(r)
        out[t] = out.get(t, 0.0) + float(r["volume"] or 0)
    return out


def _prod_bulanan(tabel, kol_tgl, tahun, bulan):
    """Per (blok, kelompok): btg/vol untuk sd-bln-lalu, bln-ini. Hanya blok RKT tahun ini + CO tahun lalu."""
    ld = _last_day(tahun, bulan)
    q = f"""
        SELECT COALESCE(kode_blok,'-') AS blok,
               CASE WHEN kelompok_jenis ILIKE %s THEN 'Meranti' ELSE 'Rimba Campuran' END AS kel,
               SUM(CASE WHEN {kol_tgl} < %s::date THEN 1 ELSE 0 END)::int AS btg_lalu,
               ROUND(SUM(CASE WHEN {kol_tgl} < %s::date THEN volume_m3 ELSE 0 END)::numeric,2)::float AS vol_lalu,
               SUM(CASE WHEN {kol_tgl} >= %s::date AND {kol_tgl} <= %s::date THEN 1 ELSE 0 END)::int AS btg_ini,
               ROUND(SUM(CASE WHEN {kol_tgl} >= %s::date AND {kol_tgl} <= %s::date THEN volume_m3 ELSE 0 END)::numeric,2)::float AS vol_ini
        FROM {tabel}
        WHERE {kol_tgl} IS NOT NULL AND {kol_tgl} <= %s::date
          AND (kode_blok ILIKE %s OR kode_blok ILIKE %s)
        GROUP BY COALESCE(kode_blok,'-'),
                 CASE WHEN kelompok_jenis ILIKE %s THEN 'Meranti' ELSE 'Rimba Campuran' END
    """
    bln1 = f"{tahun}-{bulan:02d}-01"; akhir = f"{tahun}-{bulan:02d}-{ld:02d}"
    params = ["%meranti%", bln1, bln1, bln1, akhir, bln1, akhir, akhir,
              f"%RKT {tahun}", f"%RKT-CO {tahun-1}", "%meranti%"]
    rows = query(q, params) or []
    blok = {}
    for r in rows:
        blok.setdefault(r["blok"], {}).setdefault(r["kel"], r)
    return blok


_KELAS_LBL = {"10-19 cm": "10-19", "20-29 cm": "20-29", "30-39 cm": "30-39",
              "40-49 cm": "40-49", "50-59 cm": "50-59", "60 cm Up": "60 cm Up"}


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 4 — Jual + Stok per Kelas Diameter × Kelompok  (layout meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s4_diameter(ws, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jab):
    _colw(ws, {'A': 4.5, 'B': 22.0, 'C': 18.0, 'D': 18.0, 'E': 23.8})
    _title(ws, 1, 1, 5, "Total Penjualan dan Stok Kayu Per Kelas Diameter")
    _mg(ws, 2, 1, 3, 1); _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 2, 3, 2); _c(ws, 2, 2, "Kelas Diameter", bold=True, h="center", fill=HEAD)
    _c(ws, 2, 3, "Volume Terjual", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 4, "Stok Volume", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 5, "Grand Total Volume", bold=True, h="center", fill=HEAD, wrap=True)
    for col in (3, 4, 5): _c(ws, 3, col, "(M³)", h="center", fill=HEAD)

    J, S = {}, {}
    for r in jual:
        J[(_norm_kelompok(r["kelompok_jenis"]), _kelas_dari_diam(r["diam"]))] = \
            J.get((_norm_kelompok(r["kelompok_jenis"]), _kelas_dari_diam(r["diam"])), 0.0) + float(r["volume"] or 0)
    for r in stok_rows:
        S[(_norm_kelompok(r["kelompok_jenis"]), _kelas_dari_diam(r["diam"]))] = \
            S.get((_norm_kelompok(r["kelompok_jenis"]), _kelas_dari_diam(r["diam"])), 0.0) + float(r["volume"] or 0)

    r = 4; subs = []
    for idx, (kel, label) in enumerate((("Meranti", "Meranti"), ("RC", "Rimba Campuran")), 1):
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, label, bold=True)
        for col in (3, 4, 5): _c(ws, r, col, None)
        r += 1; first = r
        for kelas in KELAS6:
            _c(ws, r, 2, _KELAS_LBL[kelas])
            _c(ws, r, 3, round(J.get((kel, kelas), 0.0), 2), h="right", fmt=FV)
            _c(ws, r, 4, round(S.get((kel, kelas), 0.0), 2), h="right", fmt=FV)
            _c(ws, r, 5, "=SUM(C%d:D%d)" % (r, r), h="right", fmt=FV)
            r += 1
        _c(ws, r, 2, "Sub Total", bold=True)
        _c(ws, r, 3, "=SUM(C%d:C%d)" % (first, r - 1), bold=True, h="right", fmt=FV)
        _c(ws, r, 4, "=SUM(D%d:D%d)" % (first, r - 1), bold=True, h="right", fmt=FV)
        _c(ws, r, 5, "=SUM(E%d:E%d)" % (first, r - 1), bold=True, h="right", fmt=FV)
        subs.append(r); r += 1

    _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    _c(ws, r, 1, None, fill=TOT)
    for col in (3, 4, 5):
        L = "CDE"[col - 3]
        _c(ws, r, col, "=%s" % ("+".join("%s%d" % (L, s) for s in subs) or "0"), bold=True, h="right", fmt=FV, fill=TOT)
    r += 2
    _c(ws, r, 1, "Catatan :", border=False); r += 1
    _c(ws, r, 1, "Penjualan mulai tahun 2024, 2025 sampai %s %d" % (BULAN_ID[bulan], tahun), border=False)
    _ttd(ws, r, 5, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 9 — Stok per Jenis (spesies) × Diameter  (layout meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s9_jenis_diameter(ws, stok_rows, ttd_nama, ttd_jab):
    # Kolom diameter termasuk 10-19 (KBK) — 10-19 juga dihitung stok.
    KL = KELAS6   # 10-19 .. 60 Up (6 kelas)
    HDR = ["Ø 10-19", "Ø 20-29", "Ø 30-39", "Ø 40-49", "Ø 50-59", "Ø 60 Up"]
    nk = len(KL)
    gcol = 3 + nk                 # kolom Grand Total
    _colw(ws, {'A': 3.9, 'B': 24.9})
    for i in range(nk): ws.column_dimensions[_gcl(3 + i)].width = 12
    ws.column_dimensions[_gcl(gcol)].width = 16

    _title(ws, 1, 1, gcol, "Stok Kayu Berdasarkan Jenis dan Diameter")
    _mg(ws, 2, 1, 3, 1); _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 2, 3, 2); _c(ws, 2, 2, "Jenis Kayu", bold=True, h="center", fill=HEAD)
    for i, h in enumerate(HDR): _c(ws, 2, 3 + i, h, bold=True, h="center", fill=HEAD)
    _c(ws, 2, gcol, "Grand Total", bold=True, h="center", fill=HEAD)
    for col in range(3, gcol + 1): _c(ws, 3, col, "(M³)", h="center", fill=HEAD)

    M = {"Meranti": {}, "RC": {}}
    for r in stok_rows:
        kel = _norm_kelompok(r["kelompok_jenis"])
        jenis = (r["jenis"] or "-").strip()
        kelas = _kelas_dari_diam(r["diam"])
        if kelas not in KL:
            continue
        M[kel].setdefault(jenis, {})
        M[kel][jenis][kelas] = M[kel][jenis].get(kelas, 0.0) + float(r["volume"] or 0)

    lastdL = _gcl(2 + nk)   # kolom diameter terakhir
    r = 4; subs = []
    for idx, (kel, label) in enumerate((("Meranti", "Meranti"), ("RC", "Rimba Campuran")), 1):
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, label, bold=True)
        for col in range(3, gcol + 1): _c(ws, r, col, None)
        r += 1; first = r
        for jenis in sorted(M[kel].keys(), key=lambda x: x.lower()):
            _c(ws, r, 2, jenis)
            for ci, kelas in enumerate(KL):
                v = round(M[kel][jenis].get(kelas, 0.0), 2)
                _c(ws, r, 3 + ci, v if v else None, h="right", fmt=FV)
            _c(ws, r, gcol, "=SUM(C%d:%s%d)" % (r, lastdL, r), h="right", fmt=FV)
            r += 1
        _c(ws, r, 2, "Sub Total", bold=True)
        for col in range(3, gcol + 1):
            L = ws.cell(row=r, column=col).column_letter
            _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, first, L, r - 1), bold=True, h="right", fmt=FV)
        subs.append(r); r += 1

    _c(ws, r, 1, None, fill=TOT); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    for col in range(3, gcol + 1):
        L = ws.cell(row=r, column=col).column_letter
        _c(ws, r, col, "=%s" % ("+".join("%s%d" % (L, s) for s in subs) or "0"), bold=True, h="right", fmt=FV, fill=TOT)
    _ttd(ws, r + 2, gcol - 1, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 1/2/3 — Ringkasan penjualan per mitra + stok
# ══════════════════════════════════════════════════════════════════════════════

def _sheet_penj_summary(ws, title, buyers, stok_tahun, tahun, bulan, ttd_nama, ttd_jab,
                        per_year=False):
    _colw(ws, {'A': 2.5, 'B': 5.0, 'C': 32.0, 'D': 21.0, 'E': 22.0})
    _title(ws, 1, 2, 5, title)
    _mg(ws, 2, 2, 3, 2); _c(ws, 2, 2, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 3, 3, 3); _c(ws, 2, 3, "Mitra/Buyer", bold=True, h="center", fill=HEAD)
    _c(ws, 2, 4, "Total Volume Jual", bold=True, h="center", fill=HEAD)
    _c(ws, 2, 5, "Total Stok Akhir", bold=True, h="center", fill=HEAD)
    _c(ws, 3, 4, "(M3)", h="center", fill=HEAD); _c(ws, 3, 5, "(M3)", h="center", fill=HEAD)

    r = 4; first = r
    for i, b in enumerate(buyers, 1):
        _c(ws, r, 2, i, h="center")
        _c(ws, r, 3, b["pembeli"])
        _c(ws, r, 4, round(b["vol"] or 0, 2), h="right", fmt=FV)
        _c(ws, r, 5, None)
        r += 1
    last_buyer = r - 1 if buyers else first
    r += 1

    prior = {y: v for y, v in stok_tahun.items() if y.isdigit() and int(y) < tahun}
    curr  = stok_tahun.get(str(tahun), 0.0)
    stok_first = r
    if per_year:
        for y in sorted(prior.keys()):
            _mg(ws, r, 2, r, 3); _c(ws, r, 2, "Stok Kayu " + y)
            _c(ws, r, 4, None); _c(ws, r, 5, round(prior[y], 2), h="right", fmt=FV)
            r += 1
    else:
        _mg(ws, r, 2, r, 3); _c(ws, r, 2, "Stok Kayu tahun " + str(tahun - 1))
        _c(ws, r, 4, None); _c(ws, r, 5, round(sum(prior.values()), 2), h="right", fmt=FV)
        r += 1
    _mg(ws, r, 2, r, 3); _c(ws, r, 2, "LHP s/d Bulan " + BULAN_ID[bulan] + " " + str(tahun))
    _c(ws, r, 4, None); _c(ws, r, 5, round(curr, 2), h="right", fmt=FV)
    stok_last = r
    r += 1

    _mg(ws, r, 2, r, 3); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    _c(ws, r, 4, "=SUM(D%d:D%d)" % (first, last_buyer), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 5, "=SUM(E%d:E%d)" % (stok_first, stok_last), bold=True, h="right", fmt=FV, fill=TOT)
    grand_row = r
    r += 2

    _c(ws, r, 2, "Catatan  :", border=False); r += 1
    ind_row = first if buyers and _is_industri(buyers[0]["pembeli"]) else None
    _c(ws, r, 2, "1. Pengangkutan ke industri Km. 41", border=False)
    _c(ws, r, 4, ("=D%d" % ind_row if ind_row else 0), h="right", fmt=FV, border=False)
    d_ind = r; r += 1
    _c(ws, r, 2, "2. Penjualan ke Mitra/Buyer", border=False)
    _c(ws, r, 4, "=D%d-D%d" % (grand_row, d_ind), h="right", fmt=FV, border=False)
    _ttd(ws, r, 5, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 10/11 — Produksi per blok (Pengukuran / LHP)
# ══════════════════════════════════════════════════════════════════════════════

def _sheet_prod(ws, title, header_label, blok_data, ttd_nama, ttd_jab):
    _colw(ws, {'A': 1.5, 'B': 4.5, 'C': 28.0, 'D': 11.2, 'E': 11.3, 'F': 11.2,
               'G': 11.2, 'H': 11.5, 'I': 11.5, 'J': 8.9})
    _title(ws, 1, 2, 9, title)
    _mg(ws, 2, 2, 4, 2); _c(ws, 2, 2, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 3, 4, 3); _c(ws, 2, 3, "Tahun / Blok", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 4, 2, 9); _c(ws, 2, 4, header_label, bold=True, h="center", fill=HEAD)
    _mg(ws, 3, 4, 3, 5); _c(ws, 3, 4, "S/d Bulan lalu", bold=True, h="center", fill=HEAD)
    _mg(ws, 3, 6, 3, 7); _c(ws, 3, 6, "Bulan ini", bold=True, h="center", fill=HEAD)
    _mg(ws, 3, 8, 3, 9); _c(ws, 3, 8, "S/d Bulan ini", bold=True, h="center", fill=HEAD)
    for col, lbl in [(4, "Btg"), (5, "M3"), (6, "Btg"), (7, "M3"), (8, "Btg"), (9, "M3")]:
        _c(ws, 4, col, lbl, bold=True, h="center", fill=HEAD)

    r = 5; sub_rows = []
    for idx, (blok, kels) in enumerate(sorted(blok_data.items()), 1):
        _c(ws, r, 2, idx, h="center"); _c(ws, r, 3, blok, bold=True)
        for col in range(4, 10): _c(ws, r, col, None)
        r += 1
        row0 = r
        for kel in ["Meranti", "Rimba Campuran"]:
            d = kels.get(kel, {})
            _c(ws, r, 3, kel)
            _c(ws, r, 4, int(d.get("btg_lalu") or 0), h="right", fmt=FI)
            _c(ws, r, 5, round(d.get("vol_lalu") or 0, 2), h="right", fmt=FV)
            _c(ws, r, 6, int(d.get("btg_ini") or 0), h="right", fmt=FI)
            _c(ws, r, 7, round(d.get("vol_ini") or 0, 2), h="right", fmt=FV)
            _c(ws, r, 8, "=D%d+F%d" % (r, r), h="right", fmt=FI)
            _c(ws, r, 9, "=E%d+G%d" % (r, r), h="right", fmt=FV)
            r += 1
        _c(ws, r, 3, "Sub Total", bold=True)
        for col in range(4, 10):
            L = ws.cell(row=r, column=col).column_letter
            _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, row0, L, r - 1), bold=True, h="right",
               fmt=(FI if col in (4, 6, 8) else FV))
        sub_rows.append(r); r += 1
    _c(ws, r, 3, "Grand Total", bold=True, fill=TOT)
    for col in range(4, 10):
        L = ws.cell(row=r, column=col).column_letter
        expr = "+".join("%s%d" % (L, s) for s in sub_rows) or "0"
        _c(ws, r, col, "=" + expr, bold=True, h="right",
           fmt=(FI if col in (4, 6, 8) else FV), fill=TOT)
    _ttd(ws, r + 3, 8, ttd_nama, ttd_jab, merge2=True)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 5 — Tahun Penjualan per Kelompok (native, meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s5_tahun_jual(ws, jual, tahun, bulan, ttd_nama, ttd_jab):
    _colw(ws, {'A': 4.5, 'B': 24.0, 'C': 18.0, 'D': 18.0, 'E': 22.0})
    _title(ws, 1, 1, 5, "Total Penjualan Berdasarkan Tahun Penjualan")
    _mg(ws, 2, 1, 3, 1); _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 2, 3, 2); _c(ws, 2, 2, "Tahun / Kelompok", bold=True, h="center", fill=HEAD)
    _c(ws, 2, 3, "Volume Industri", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 4, "Volume Penjualan", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 5, "Grand Total Volume", bold=True, h="center", fill=HEAD, wrap=True)
    for col in (3, 4, 5): _c(ws, 3, col, "(M³)", h="center", fill=HEAD)

    agg = defaultdict(lambda: {"ind": 0.0, "jual": 0.0})
    for r in jual:
        th = str(r.get("jual_tahun") or "Lainnya")
        kel = _norm_kelompok(r["kelompok_jenis"])
        v = float(r["volume"] or 0)
        if _is_industri(r["pembeli"]):
            agg[(th, kel)]["ind"] += v
        else:
            agg[(th, kel)]["jual"] += v

    r = 4; subs = []
    for idx, th in enumerate(sorted({k[0] for k in agg}), 1):
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, th, bold=True)
        for col in (3, 4, 5): _c(ws, r, col, None)
        r += 1; first = r
        for kel in ("Meranti", "RC"):
            ind = round(agg[(th, kel)]["ind"], 2)
            jl = round(agg[(th, kel)]["jual"], 2)
            _c(ws, r, 2, _kelompok_label(kel))
            _c(ws, r, 3, ind, h="right", fmt=FV)
            _c(ws, r, 4, jl, h="right", fmt=FV)
            _c(ws, r, 5, round(ind + jl, 2), h="right", fmt=FV)
            r += 1
        _c(ws, r, 2, "Sub Total", bold=True)
        for col in (3, 4, 5):
            L = _gcl(col)
            _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, first, L, r - 1), bold=True, h="right", fmt=FV)
        subs.append(r); r += 1

    _c(ws, r, 1, None, fill=TOT); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    for col in (3, 4, 5):
        L = _gcl(col)
        _c(ws, r, col, "=%s" % ("+".join("%s%d" % (L, s) for s in subs) or "0"), bold=True, h="right", fmt=FV, fill=TOT)
    r += 2
    _c(ws, r, 1, "Catatan :", border=False); r += 1
    _c(ws, r, 1, "Tahun penjualan = tahun transaksi SKSHHK. Kolom Industri = IUI PT. ITCI Kartika Utama.", border=False)
    _ttd(ws, r, 5, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 6 — Per Mitra/PO Kayu Bulat (native, meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s6_buyer_po(ws, jual, stok_rows, po_list, tahun, bulan, ttd_nama, ttd_jab):
    _colw(ws, {'A': 4.5, 'B': 40.0, 'C': 18.0, 'D': 16.0, 'E': 20.0, 'F': 18.0, 'G': 20.0})
    _title(ws, 1, 1, 7, "Total Penjualan dan Stok Kayu Berdasarkan PO / Kontrak")
    _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)   # satu sel: tak perlu digabung
    hdr = ["Buyer / PO", "Volume Penjualan", "Stok Kayu", "Total Volume",
           "PO / Kontrak", "Sisa PO / Kontrak"]
    for i, h in enumerate(hdr, 2):
        _c(ws, 2, i, h, bold=True, h="center", fill=HEAD, wrap=True)
    ws.row_dimensions[2].height = 30

    jual_agg = defaultdict(float)
    for r in jual:
        key = (_norm_buyer(r["pembeli"] or "(Tanpa Buyer)"), (r["po"] or "").strip(),
               _norm_kelompok(r["kelompok_jenis"]))
        jual_agg[key] += float(r["volume"] or 0)
    po_map = {}
    for p in po_list:
        po_map[(_norm_buyer(p["nama_customer"]), p["no_po_kontrak"].strip())] = \
            (float(p["po_meranti"] or 0), float(p["po_rc"] or 0))
    grup = set()
    for (b, po, _k) in jual_agg: grup.add((b, po))
    for (b, po) in po_map: grup.add((b, po))

    r = 4; subs = []
    grand = {"j": 0.0, "po": 0.0}
    for idx, (buyer, po) in enumerate(sorted(grup, key=lambda x: (x[0].lower(), x[1])), 1):
        label = buyer + (" / %s" % po if po else "")
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, label, bold=True)
        for col in range(3, 8): _c(ws, r, col, None)
        r += 1; first = r
        po_m, po_r = po_map.get((buyer, po), (0.0, 0.0))
        for kel, lbl, po_t in (("Meranti", "Meranti", po_m), ("RC", "Rimba Campuran", po_r)):
            j = round(jual_agg.get((buyer, po, kel), 0.0), 2)
            sisa = round(po_t - j, 2) if po_t else None
            _c(ws, r, 2, lbl)
            _c(ws, r, 3, j if j else None, h="right", fmt=FV)
            _c(ws, r, 4, None, h="right")
            _c(ws, r, 5, "=SUM(C%d:D%d)" % (r, r), h="right", fmt=FV)
            _c(ws, r, 6, po_t if po_t else None, h="right", fmt=FV)
            _c(ws, r, 7, sisa if sisa is not None else None, h="right", fmt=FV)
            grand["j"] += j; grand["po"] += po_t
            r += 1
        _c(ws, r, 2, "Sub Total", bold=True)
        for col in (3, 4, 5, 6, 7):
            L = _gcl(col)
            _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, first, L, r - 1), bold=True, h="right", fmt=FV)
        subs.append(r); r += 1

    # Baris stok kayu tersisa (global, per kelompok)
    stok_by_kel = defaultdict(float)
    for x in stok_rows:
        stok_by_kel[_norm_kelompok(x["kelompok_jenis"])] += float(x["volume"] or 0)
    _c(ws, r, 1, None); _c(ws, r, 2, "Stok Kayu (Tersisa)", bold=True)
    for col in range(3, 8): _c(ws, r, col, None)
    r += 1; stok_first = r
    for kel, lbl in (("Meranti", "Meranti"), ("RC", "Rimba Campuran")):
        s = round(stok_by_kel[kel], 2)
        _c(ws, r, 2, lbl)
        _c(ws, r, 3, None, h="right")
        _c(ws, r, 4, s if s else None, h="right", fmt=FV)
        _c(ws, r, 5, "=SUM(C%d:D%d)" % (r, r), h="right", fmt=FV)
        _c(ws, r, 6, None, h="right"); _c(ws, r, 7, None, h="right")
        r += 1
    stok_last = r - 1

    # Grand Total = RUMUS: jumlah semua baris Sub Total (jual & PO) + baris stok.
    sub_sum = lambda L: "+".join("%s%d" % (L, x) for x in subs) or "0"
    stok_sum = lambda L: "SUM(%s%d:%s%d)" % (L, stok_first, L, stok_last)
    _c(ws, r, 1, None, fill=TOT); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    _c(ws, r, 3, "=%s" % sub_sum("C"), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 4, "=%s" % stok_sum("D"), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 5, "=C%d+D%d" % (r, r), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 6, "=%s" % sub_sum("F"), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 7, "=F%d-C%d" % (r, r), bold=True, h="right", fmt=FV, fill=TOT)
    r += 2
    _c(ws, r, 1, "Catatan :", border=False); r += 1
    _c(ws, r, 1, "Sisa PO/Kontrak = Total PO − Total Penjualan. Stok kayu global (bukan per-PO).", border=False)
    _ttd(ws, r, 6, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 7 — Stapel Meter per Mitra/PO (native, meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s7_stapel(ws, stapel_jual, stapel_lhp, po_list, tahun, bulan, ttd_nama, ttd_jab):
    _colw(ws, {'A': 4.5, 'B': 40.0, 'C': 18.0, 'D': 16.0, 'E': 22.0, 'F': 18.0, 'G': 20.0})
    _title(ws, 1, 1, 7, "Stapel Meter — Penjualan dan Stok Berdasarkan PO / Kontrak")
    _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)   # satu sel: tak perlu digabung
    hdr = ["Buyer / PO", "Volume Penjualan", "Stok Kayu", "Total Volume",
           "PO / Kontrak", "Sisa PO / Kontrak"]
    for i, h in enumerate(hdr, 2):
        _c(ws, 2, i, h, bold=True, h="center", fill=HEAD, wrap=True)
    ws.row_dimensions[2].height = 30

    po_st = {}
    for p in po_list:
        pm = float(p["po_stapel_meranti"] or 0); pr = float(p["po_stapel_rc"] or 0)
        if pm == 0 and pr == 0: continue
        po_st[(_norm_buyer(p["nama_customer"]), p["no_po_kontrak"].strip())] = (pm, pr)
    jual_agg = defaultdict(float)
    for r in stapel_jual:
        jual_agg[(_norm_buyer(r["pembeli"]), (r["po"] or "").strip(), _norm_kelompok(r["jenis"]))] += float(r["volume"] or 0)
    grand_jm = sum(jual_agg.get((b, po, "Meranti"), 0.0) for (b, po) in po_st)
    grand_jr = sum(jual_agg.get((b, po, "RC"), 0.0) for (b, po) in po_st)
    stok_m = max(stapel_lhp.get("Meranti", 0.0) - grand_jm, 0.0)
    stok_r = max(stapel_lhp.get("RC", 0.0) - grand_jr, 0.0)

    buyers = defaultdict(list)
    for (b, po) in po_st: buyers[b].append(po)

    r = 4; subs = []
    for idx, buyer in enumerate(sorted(buyers, key=lambda x: x.lower()), 1):
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, buyer, bold=True)
        for col in range(3, 8): _c(ws, r, col, None)
        r += 1
        for po in sorted(buyers[buyer]):
            po_m, po_r = po_st[(buyer, po)]
            _c(ws, r, 2, po, bold=True)
            for col in range(3, 8): _c(ws, r, col, None)
            r += 1; first = r
            for kel, lbl, stok_kel, po_kel in (("Meranti", "Meranti", None, po_m),
                                               ("RC", "Rimba Campuran", stok_r, po_r)):
                j = round(jual_agg.get((buyer, po, kel), 0.0), 2)
                s = round(stok_kel, 2) if stok_kel is not None else None
                sisa = round(po_kel - j, 2) if po_kel else None
                _c(ws, r, 2, lbl)
                _c(ws, r, 3, j if j else None, h="right", fmt=FV)
                _c(ws, r, 4, s, h="right", fmt=FV)
                _c(ws, r, 5, "=SUM(C%d:D%d)" % (r, r), h="right", fmt=FV)
                _c(ws, r, 6, po_kel if po_kel else None, h="right", fmt=FV)
                _c(ws, r, 7, sisa if sisa is not None else None, h="right", fmt=FV)
                r += 1
            _c(ws, r, 2, "Sub Total", bold=True)
            for col in (3, 4, 5, 6, 7):
                L = _gcl(col)
                _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, first, L, r - 1), bold=True, h="right", fmt=FV)
            subs.append(r)
            r += 1

    # Grand Total = RUMUS. Jual = jumlah baris Sub Total; stok stapel bersifat GLOBAL
    # (bukan per-PO) → diambil dari sub total pertama agar tidak dihitung berulang.
    grand_s = round(stok_m + stok_r, 2)
    _c(ws, r, 1, None, fill=TOT); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    jual_expr = "+".join("C%d" % x for x in subs) if subs else "0"
    _c(ws, r, 3, "=%s" % jual_expr, bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 4, ("=D%d" % subs[0]) if subs else grand_s, bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 5, "=C%d+D%d" % (r, r), bold=True, h="right", fmt=FV, fill=TOT)
    _c(ws, r, 6, None, fill=TOT); _c(ws, r, 7, None, fill=TOT)
    r += 2
    _c(ws, r, 1, "Catatan :", border=False); r += 1
    _c(ws, r, 1, "Stapel meter seluruhnya Rimba Campuran. Stok global (LHP gross − penjualan).", border=False)
    _ttd(ws, r, 6, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# SHEET 8 — Per Tahun Produksi (native, meniru template)
# ══════════════════════════════════════════════════════════════════════════════

def _s8_tahun_produksi(ws, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jab):
    _colw(ws, {'A': 4.5, 'B': 28.0, 'C': 16.0, 'D': 16.0, 'E': 16.0, 'F': 20.0})
    _title(ws, 1, 1, 6, "Penjualan, Industri & Stok Kayu Berdasarkan Tahun Produksi")
    _mg(ws, 2, 1, 3, 1); _c(ws, 2, 1, "No", bold=True, h="center", fill=HEAD)
    _mg(ws, 2, 2, 3, 2); _c(ws, 2, 2, "Tahun Produksi / Blok", bold=True, h="center", fill=HEAD)
    _c(ws, 2, 3, "Vol. Industri", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 4, "Vol. Penjualan", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 5, "Vol. Stok Kayu", bold=True, h="center", fill=HEAD, wrap=True)
    _c(ws, 2, 6, "Grand Total", bold=True, h="center", fill=HEAD, wrap=True)
    for col in range(3, 7): _c(ws, 3, col, "(M³)", h="center", fill=HEAD)

    agg_jual = defaultdict(lambda: {"ind": 0.0, "jual": 0.0})
    for r in jual:
        key = (_prod_tahun(r), r["kode_blok"] or "", _norm_kelompok(r["kelompok_jenis"]))
        v = float(r["volume"] or 0)
        if _is_industri(r["pembeli"]): agg_jual[key]["ind"] += v
        else: agg_jual[key]["jual"] += v
    agg_stok = defaultdict(float)
    for r in stok_rows:
        agg_stok[(_prod_tahun(r), r["kode_blok"] or "", _norm_kelompok(r["kelompok_jenis"]))] += float(r["volume"] or 0)

    all_keys = set(agg_jual) | set(agg_stok)
    tahun_grup = defaultdict(list)
    for (th, bk, kel) in all_keys:
        tahun_grup[th].append((bk, kel))

    r = 4; subs = []
    for idx, th in enumerate(sorted(tahun_grup), 1):
        _c(ws, r, 1, idx, h="center"); _c(ws, r, 2, str(th), bold=True)
        for col in range(3, 7): _c(ws, r, col, None)
        r += 1; first = r
        for bk in sorted({b for (b, kel) in tahun_grup[th]}):
            if bk:
                _c(ws, r, 2, "  " + bk)
                for col in range(3, 7): _c(ws, r, col, None)
                r += 1
            for kel in ("Meranti", "RC"):
                ind = round(agg_jual.get((th, bk, kel), {"ind": 0})["ind"], 2)
                jl = round(agg_jual.get((th, bk, kel), {"jual": 0})["jual"], 2)
                st = round(agg_stok.get((th, bk, kel), 0.0), 2)
                if ind == 0 and jl == 0 and st == 0: continue
                _c(ws, r, 2, "    " + _kelompok_label(kel))
                _c(ws, r, 3, ind if ind else None, h="right", fmt=FV)
                _c(ws, r, 4, jl if jl else None, h="right", fmt=FV)
                _c(ws, r, 5, st if st else None, h="right", fmt=FV)
                _c(ws, r, 6, "=SUM(C%d:E%d)" % (r, r), h="right", fmt=FV)
                r += 1
        _c(ws, r, 2, "Sub Total", bold=True)
        for col in (3, 4, 5, 6):
            L = _gcl(col)
            _c(ws, r, col, "=SUM(%s%d:%s%d)" % (L, first, L, r - 1), bold=True, h="right", fmt=FV)
        subs.append(r); r += 1

    _c(ws, r, 1, None, fill=TOT); _c(ws, r, 2, "Grand Total", bold=True, fill=TOT)
    for col in (3, 4, 5, 6):
        L = _gcl(col)
        _c(ws, r, col, "=%s" % ("+".join("%s%d" % (L, s) for s in subs) or "0"), bold=True, h="right", fmt=FV, fill=TOT)
    r += 2
    _c(ws, r, 1, "Catatan :", border=False); r += 1
    _c(ws, r, 1, "Tahun produksi = tahun dokumen LHP (tanggal_lhp).", border=False)
    _ttd(ws, r, 6, ttd_nama, ttd_jab)


# ══════════════════════════════════════════════════════════════════════════════
# ORCHESTRATOR
# ══════════════════════════════════════════════════════════════════════════════

def buat_rekap_bulanan11_xlsx(tahun, bulan, ttd_id=None):
    if not (1 <= bulan <= 12):
        raise ValueError("Bulan harus 1-12")
    ttd_nama, ttd_jab = "Subrata", "Plt Manager Pemasaran"
    if ttd_id:
        p = query("SELECT nama, jabatan FROM m_petugas WHERE id=%s", (int(ttd_id),), one=True)
        if p:
            ttd_nama = p["nama"]; ttd_jab = p["jabatan"] or ttd_jab

    jual        = _fetch_jual(tahun, bulan) or []
    stok_rows   = _fetch_stok(tahun, bulan) or []
    po_list     = _fetch_po_list(tahun, bulan)
    stapel_jual = _fetch_stapel_jual(tahun, bulan)
    stapel_lhp  = _fetch_stapel_lhp(tahun, bulan)
    stok_tahun  = _stok_per_tahun(stok_rows)

    return _build_11(ttd_nama=ttd_nama, ttd_jab=ttd_jab, tahun=tahun,
                     bulan=bulan, jual=jual, stok_rows=stok_rows, po_list=po_list,
                     stapel_jual=stapel_jual, stapel_lhp=stapel_lhp, stok_tahun=stok_tahun)


def _build_11(ttd_nama, ttd_jab, tahun, bulan, jual, stok_rows, po_list,
              stapel_jual, stapel_lhp, stok_tahun):
    wb = openpyxl.Workbook(); wb.remove(wb.active)
    yy = str(tahun)[-2:]; bl = BULAN_ID[bulan]

    _sheet_penj_summary(_newsheet(wb, "Penj_%s_%s_1" % (bl, yy)),
                        "Rekap Penjualan dan Stok Kayu Bulan %s %d" % (bl, tahun),
                        _jual_buyer(tahun, bulan, "bulan"), stok_tahun, tahun, bulan,
                        ttd_nama, ttd_jab, per_year=False)
    _sheet_penj_summary(_newsheet(wb, "Penj_Jan_%s_%s_2" % (bl, yy)),
                        "Rekap Penjualan dan Stok Kayu Bulan Januari Sampai %s %d" % (bl, tahun),
                        _jual_buyer(tahun, bulan, "ytd"), stok_tahun, tahun, bulan,
                        ttd_nama, ttd_jab, per_year=True)
    _sheet_penj_summary(_newsheet(wb, "Penj_Th_Sampai_%s_%s_3" % (bl, yy)),
                        "Rekap Penjualan dan Stok Kayu (s/d Bulan %s Tahun %d)" % (bl, tahun),
                        _jual_buyer(tahun, bulan, "all"), stok_tahun, tahun, bulan,
                        ttd_nama, ttd_jab, per_year=True)

    # Sheet 4-8 (native, meniru template)
    _s4_diameter(_newsheet(wb, "Jual_Per_Diameter_4"), jual, stok_rows, tahun, bulan, ttd_nama, ttd_jab)
    _s5_tahun_jual(_newsheet(wb, "Jual_Per_Tahun_5"), jual, tahun, bulan, ttd_nama, ttd_jab)
    _s6_buyer_po(_newsheet(wb, "Jual_Per_Mitra_Kayu_Bulat_6"), jual, stok_rows, po_list, tahun, bulan, ttd_nama, ttd_jab)
    _s7_stapel(_newsheet(wb, "Jual_Per_Mitra_Stapelmeter_7"), stapel_jual, stapel_lhp, po_list, tahun, bulan, ttd_nama, ttd_jab)
    _s8_tahun_produksi(_newsheet(wb, "Jual_PerTahun_Prod_8"), jual, stok_rows, tahun, bulan, ttd_nama, ttd_jab)
    # Sheet 9 (native, meniru template)
    _s9_jenis_diameter(_newsheet(wb, "Stok_Kayu_Jenis_Diameter_9"), stok_rows, ttd_nama, ttd_jab)

    _sheet_prod(_newsheet(wb, "Prod_Ukur_10"),
                "Produksi Kayu Bulat Berdasarkan Pengukuran Bulan %s %d" % (bl, tahun),
                "Pengukuran", _prod_bulanan("t_lhc_pengukuran", "tanggal_pengukuran", tahun, bulan),
                ttd_nama, ttd_jab)
    _sheet_prod(_newsheet(wb, "Prod_LHP_11"),
                "Produksi Kayu Bulat Berdasarkan Dokumen LHP Bulan %s %d" % (bl, tahun),
                "Dokumen LHP", _prod_bulanan("t_lhp_batang", "tanggal_lhp", tahun, bulan),
                ttd_nama, ttd_jab)

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.read()

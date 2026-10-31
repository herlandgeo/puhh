import logging
from services.excel_print import cetak_penuh
"""
services/rekap_penjualan_service.py
Rekapitulasi Penjualan Kayu Bulat - Excel (openpyxl, tanpa template).

Format simpel:
  Header  : nama perusahaan, judul, pembeli, periode
  Tabel   : 1 baris per (SKSHHK × kelompok_jenis)
            Kolom: No | Tanggal | No.SKSHHK | No.DKB | Kel.Jenis |
                   KBK(btg/vol) | KBS | KB30 | KB40 | KB50 | KB60 | Total
  Ringkasan: subtotal per kelompok + grand total
  Ttd     : Kenangan, [tanggal] - Manager PH & Harpal / Kasie. PUHH & PHH
"""
import io, datetime, calendar
from database import query

try:
    import openpyxl
    from openpyxl.styles import (Font, Alignment, PatternFill, Border, Side,
                                  numbers as xl_numbers)
    from openpyxl.utils import get_column_letter
except ImportError:
    openpyxl = None

# ── Diameter CASE expression ─────────────────────────────────────────────
# Gunakan COALESCE: bucking pakai diameter potongan (bk), LHP pakai diameter batang (l)
_DIAM = """
    CASE
        WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 19 THEN 'KBK'
        WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 29 THEN 'KBS'
        WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 39 THEN 'KB_30'
        WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 49 THEN 'KB_40'
        WHEN COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) <= 59 THEN 'KB_50'
        ELSE 'KB_60'
    END
"""
DIAM_ORDER  = ["KBK", "KBS", "KB_30", "KB_40", "KB_50", "KB_60"]
DIAM_LABEL  = {"KBK": "≤19", "KBS": "20-29", "KB_30": "30-39",
               "KB_40": "40-49", "KB_50": "50-59", "KB_60": "≥60"}
KELOMPOK_ORDER = ["Meranti", "RC", "KI"]


def _norm_kelompok(k: str) -> str:
    """Normalisasi kelompok_jenis DB → salah satu KELOMPOK_ORDER.
    Menangani nilai penuh ('Rimba Campuran', 'Kayu Indah') maupun kode ('RC', 'KI').
    """
    k = (k or '').strip().lower()
    if 'meranti' in k:
        return 'Meranti'
    if 'indah' in k or k == 'ki':
        return 'KI'
    return 'RC'   # RC, Rimba Campuran, kosong, atau nilai lain → RC

# ── Colours ──────────────────────────────────────────────────────────────
C_HEADER  = "1F3864"   # dark navy  - judul utama
C_COLHDR  = "2E4057"   # biru tua   - header kolom
C_SUBHDR  = "415A77"   # biru medium - sub-header diameter
C_GRPROW  = "D6E4F0"   # biru muda  - baris kelompok (subtotal)
C_TOTAL   = "B8D4E8"   # biru sedang - grand total
C_ALT     = "F4F8FC"   # stripe alt
C_BORDER  = "8EAFD0"


def _thin(color=C_BORDER):
    s = Side(style="thin", color=color)
    return Border(left=s, right=s, top=s, bottom=s)


def _font(bold=False, size=9, color="000000", name="DIN Light"):
    return Font(bold=bold, size=size, color=color, name=name)


def _fill(hex_color):
    return PatternFill("solid", fgColor=hex_color)


def _align(h="center", v="center", wrap=False):
    return Alignment(horizontal=h, vertical=v, wrap_text=wrap)


def _cell(ws, row, col, value=None, bold=False, size=9, color="000000",
          h="left", v="center", wrap=False, fill=None, border=True, fmt=None):
    c = ws.cell(row=row, column=col, value=value)
    c.font      = _font(bold=bold, size=size, color=color)
    c.alignment = _align(h=h, v=v, wrap=wrap)
    if fill:
        c.fill = _fill(fill)
    if border:
        c.border = _thin()
    if fmt:
        c.number_format = fmt
    return c


def _merge(ws, r1, c1, r2, c2, value=None, bold=False, size=9,
           color="000000", h="center", v="center", fill=None, wrap=False,
           border=True):
    ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)
    c = ws.cell(row=r1, column=c1, value=value)
    c.font      = _font(bold=bold, size=size, color=color)
    c.alignment = _align(h=h, v=v, wrap=wrap)
    if fill:
        c.fill = _fill(fill)
    if border:
        c.border = _thin()
    return c


# ── Query helper ─────────────────────────────────────────────────────────
def _query_data(tgl_dari, tgl_ke, pembeli):
    where = ["p.tanggal_skshhk >= %s", "p.tanggal_skshhk <= %s"]
    params = [tgl_dari, tgl_ke]
    if pembeli:
        where.append("p.pembeli = %s")
        params.append(pembeli)

    rows = query(f"""
        SELECT p.tanggal_skshhk,
               p.no_skshhk,
               p.no_dkb,
               p.pembeli,
               MAX(p.po_perjanjian) AS po_perjanjian,
               COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
               ({_DIAM}) AS kelas_diam,
               COUNT(*)                              AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE {' AND '.join(where)}
        GROUP BY p.tanggal_skshhk, p.no_skshhk, p.no_dkb, p.pembeli,
                 COALESCE(lb.kelompok_jenis, l.kelompok_jenis), kelas_diam
        ORDER BY p.tanggal_skshhk, p.no_skshhk,
                 COALESCE(lb.kelompok_jenis, l.kelompok_jenis), kelas_diam
    """, params)

    # Pivot ke struktur:
    # skshhk_list: ordered list of (tanggal, no_skshhk, no_dkb, pembeli, kelompok, po)
    # data[(tanggal, no_skshhk, kelompok)][kelas_diam] = {b, v}
    from collections import OrderedDict
    key_order = OrderedDict()
    data      = {}
    po_map    = {}

    for r in rows:
        kelompok = _norm_kelompok(r["kelompok_jenis"])
        k = (str(r["tanggal_skshhk"]), r["no_skshhk"], r["no_dkb"],
             r["pembeli"], kelompok)
        if k not in key_order:
            key_order[k] = True
            po_map[k]    = r["po_perjanjian"] or ""
        if k not in data:
            data[k] = {}
        data[k][r["kelas_diam"]] = {
            "b": int(r["batang"] or 0),
            "v": float(r["volume"] or 0),
        }

    return list(key_order.keys()), data, po_map


def buat_rekap_penjualan_xlsx(tgl_dari: str, tgl_ke: str,
                               pembeli: str = None,
                               ttd_ganisph_id=None,
                               ttd_kasie_id=None) -> bytes:
    if not openpyxl:
        raise ImportError("openpyxl tidak terinstall")

    keys, data, po_map = _query_data(tgl_dari, tgl_ke, pembeli)
    CL   = get_column_letter
    NCOL = 19
    NUM_COLS = set(range(6, 20))
    VOL_COLS = {7, 9, 11, 13, 15, 17, 19}
    fmt_vol  = '#,##0.00'      # volume kayu bulat: 2 desimal
    FMT_VOL_RUMUS = '#,##0.00;-#,##0.00;"-"'
    FMT_BTG_RUMUS = '#,##0;-#,##0;"-"'

    # ── Penandatangan ─────────────────────────────────────────────────
    if ttd_ganisph_id:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                        (int(ttd_ganisph_id),), one=True)
    else:
        ganisph = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                        "WHERE jenis='ganisph' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
    ganisph_nama    = (ganisph.get("nama") or "").upper()      if ganisph else ""
    ganisph_jabatan = ganisph.get("jabatan") or "GANISPH PKB"  if ganisph else "GANISPH PKB"
    ganisph_noreg   = ganisph.get("no_reg") or ""              if ganisph else ""

    if ttd_kasie_id:
        kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas WHERE id=%s",
                      (int(ttd_kasie_id),), one=True)
    else:
        kasie = query("SELECT nama, jabatan, no_reg FROM m_petugas "
                      "WHERE jenis='pimpinan' AND status='Aktif' ORDER BY id LIMIT 1", one=True)
    kasie_nama    = (kasie.get("nama") or "").upper()            if kasie else ""
    kasie_jabatan = kasie.get("jabatan") or "Kasie. PUHH & PHH" if kasie else "Kasie. PUHH & PHH"

    # ── Label header ─────────────────────────────────────────────────
    def _fmt_tgl(s):
        BULAN = ["","Januari","Februari","Maret","April","Mei","Juni",
                 "Juli","Agustus","September","Oktober","November","Desember"]
        try:
            d = datetime.date.fromisoformat(s)
            return f"{d.day} {BULAN[d.month]} {d.year}"
        except Exception:
            return s

    periode_label = (f"{_fmt_tgl(tgl_dari)} s/d {_fmt_tgl(tgl_ke)}"
                     if tgl_dari != tgl_ke else _fmt_tgl(tgl_dari))
    pembeli_label = pembeli or "Semua Pembeli"
    all_po  = sorted(set(v for v in po_map.values() if v))
    po_label = " / ".join(all_po) if all_po else ""

    total_b_all = sum(
        sum(data[k].get(d, {}).get("b", 0) for d in DIAM_ORDER)
        for k in keys
    )
    total_v_all = round(sum(
        sum(data[k].get(d, {}).get("v", 0.0) for d in DIAM_ORDER)
        for k in keys
    ), 2)

    # ── Styles ────────────────────────────────────────────────────────
    _S = Side(style="thin")
    thin    = Border(left=_S, right=_S, top=_S, bottom=_S)
    brd_top = Border(left=_S, right=_S, top=_S)
    brd_mid = Border(left=_S, right=_S)
    brd_bot = Border(left=_S, right=_S, bottom=_S)

    H_FILL      = PatternFill("solid", fgColor="1E3A5F")
    S_FILL      = PatternFill("solid", fgColor="2D6A9F")
    TOT_FILL    = PatternFill("solid", fgColor="E0F2F1")
    H_FONT      = Font(color="FFFFFF", bold=True, size=9, name="DIN Light")
    N_FONT      = Font(name="DIN Light", size=9)
    SUB_FONT    = Font(name="DIN Light", size=9, bold=True, color="1A3A5C")
    TOT_FONT    = Font(name="DIN Light", size=10, bold=True)
    SKS_TOT_FNT = Font(name="DIN Light", size=9, bold=True, color="0A3D62")
    C_AL = Alignment(horizontal="center", vertical="center", wrap_text=True)
    R_AL = Alignment(horizontal="right",  vertical="center")
    L_AL = Alignment(horizontal="left",   vertical="center")

    def fz(v):
        if isinstance(v, float) and v == 0.0: return '-'
        if isinstance(v, int)   and v == 0:   return '-'
        return v

    def write_row(ws_row, vals, font, fill=None, brd=None):
        brd_use = brd if brd is not None else thin
        for ci, v in enumerate(vals, 1):
            cell = ws.cell(row=ws_row, column=ci, value=v)
            cell.border = brd_use; cell.font = font
            if fill:           cell.fill = fill
            if ci in NUM_COLS: cell.alignment = R_AL
            elif ci == 4:      cell.alignment = L_AL
            else:              cell.alignment = C_AL
            if ci in VOL_COLS and isinstance(v, (int, float)):
                cell.number_format = fmt_vol
            elif isinstance(v, str) and v.startswith("="):
                cell.number_format = (FMT_VOL_RUMUS if ci in VOL_COLS else FMT_BTG_RUMUS)

    # ── Workbook ─────────────────────────────────────────────────────
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Rekap Penjualan"
    ws.sheet_view.showGridLines = False

    col_w = [4, 10, 16, 28, 9,
             5, 8, 5, 8, 5, 8, 5, 8, 5, 8, 5, 8,
             6, 9]
    for i, w in enumerate(col_w, 1):
        ws.column_dimensions[CL(i)].width = w

    # ── Rows 1-4: info tanpa fill ─────────────────────────────────────
    def nav_row(r, txt, font, align_h, h):
        ws.merge_cells(f"A{r}:{CL(NCOL)}{r}")
        c = ws.cell(row=r, column=1, value=txt)
        c.font = font
        c.alignment = Alignment(horizontal=align_h, vertical="center")
        ws.row_dimensions[r].height = h

    nav_row(1, "PT. ITCI KARTIKA UTAMA",
            Font(bold=True, color="1E3A5F", size=12, name="DIN Light"), "center", 22)
    nav_row(2, "REKAPITULASI PENJUALAN KAYU BULAT",
            Font(bold=True, color="1E3A5F", size=11, name="DIN Light"), "center", 18)

    filter_parts = [f"Tujuan : {pembeli_label}"]
    if po_label: filter_parts.append(f"Perjanjian : {po_label}")
    filter_parts.append(f"Periode : {periode_label}")
    nav_row(3, "  |  ".join(filter_parts),
            Font(color="444444", size=9, name="DIN Light"), "left", 14)
    nav_row(4, (f"Total  :  {total_b_all} batang  |  Volume : {total_v_all} m³"
                f"  |  Dicetak : {datetime.date.today().strftime('%d-%m-%Y')}"),
            Font(color="444444", size=9, name="DIN Light"), "left", 13)

    # ── Header rows 5-6 ──────────────────────────────────────────────
    for hr in (5, 6):
        for ci in range(1, NCOL + 1):
            ws.cell(row=hr, column=ci).fill = H_FILL
            ws.cell(row=hr, column=ci).border = thin

    # Cols 1-5: span rows 5-6 vertically
    for ci, lbl in enumerate(["No.", "Tanggal", "No. SKSHHK", "No. DKB", "Kel.\nJenis"], 1):
        ws.merge_cells(f"{CL(ci)}5:{CL(ci)}6")
        c = ws.cell(row=5, column=ci, value=lbl)
        c.font = H_FONT; c.alignment = C_AL

    # Diameter group headers (row 5) + Btg/m³ (row 6)
    diam_groups = [(6,"≤19"),(8,"20-29"),(10,"30-39"),(12,"40-49"),(14,"50-59"),(16,"≥60"),(18,"TOTAL")]
    for c1, lbl in diam_groups:
        c2   = c1 + 1
        fill = S_FILL if lbl != "TOTAL" else H_FILL
        ws.merge_cells(f"{CL(c1)}5:{CL(c2)}5")
        c = ws.cell(row=5, column=c1, value=lbl)
        c.fill = fill; c.font = H_FONT; c.alignment = C_AL
        ws.cell(row=5, column=c2).fill = fill
        for sub_ci, sub_lbl in [(c1, "Btg"), (c2, "m³")]:
            cell = ws.cell(row=6, column=sub_ci, value=sub_lbl)
            cell.font = H_FONT; cell.alignment = C_AL
            if lbl != "TOTAL": cell.fill = S_FILL

    ws.row_dimensions[5].height = 22
    ws.row_dimensions[6].height = 16

    # ── Data rows ─────────────────────────────────────────────────────
    from collections import OrderedDict as _OD
    sks_groups = _OD()
    for k in keys:
        sks_key = k[1]  # no_skshhk
        if sks_key not in sks_groups:
            sks_groups[sks_key] = []
        sks_groups[sks_key].append(k)

    summary = {kj: {"b": 0, "v": 0.0, **{d: {"b": 0, "v": 0.0} for d in DIAM_ORDER}}
               for kj in KELOMPOK_ORDER}

    data_row = 7
    seq      = 0

    for sks_key, sks_keys in sks_groups.items():
        sks_sub = {"b": 0, "v": 0.0, **{d: {"b": 0, "v": 0.0} for d in DIAM_ORDER}}
        sks_awal = data_row

        for idx, k in enumerate(sks_keys):
            tanggal_str, no_skshhk, no_dkb, pbl, kelompok = k
            d_map = data[k]

            try:
                tgl_obj  = datetime.date.fromisoformat(tanggal_str)
                tgl_disp = tgl_obj.strftime("%d-%b-%y")
            except Exception:
                tgl_disp = tanggal_str

            seq     += 1
            row_brd  = brd_top if idx == 0 else brd_mid

            total_b = sum(d_map.get(d, {}).get("b", 0) for d in DIAM_ORDER)
            total_v = round(sum(d_map.get(d, {}).get("v", 0.0) for d in DIAM_ORDER), 2)

            vals = [seq,
                    tgl_disp if idx == 0 else "",
                    no_skshhk if idx == 0 else "",
                    no_dkb or "",
                    kelompok]
            for diam in DIAM_ORDER:
                b = d_map.get(diam, {}).get("b", 0)
                v = d_map.get(diam, {}).get("v", 0.0)
                vals.extend([fz(b), fz(round(v, 2))])
                sks_sub[diam]["b"] += b
                sks_sub[diam]["v"]  = round(sks_sub[diam]["v"] + v, 2)
                summary[kelompok][diam]["b"] += b
                summary[kelompok][diam]["v"]  = round(summary[kelompok][diam]["v"] + v, 2)
            vals.extend([fz(total_b), fz(round(total_v, 2))])
            sks_sub["b"] += total_b
            sks_sub["v"]  = round(sks_sub["v"] + total_v, 2)
            summary[kelompok]["b"] += total_b
            summary[kelompok]["v"]  = round(summary[kelompok]["v"] + total_v, 2)

            write_row(data_row, vals, N_FONT, brd=row_brd)
            if idx == 0:
                ws.cell(row=data_row, column=3).font = Font(
                    name="DIN Light", bold=True, size=9, color="0A4D8C")
            ws.row_dimensions[data_row].height = 14
            data_row += 1

        # Total per No. SKSHHK (border bawah menutup grup)
        tot_vals = ["", "TOTAL", "", ""] + [""] + [
            f"=SUM({CL(ci)}{sks_awal}:{CL(ci)}{data_row - 1})" for ci in range(6, NCOL + 1)]
        write_row(data_row, tot_vals, SKS_TOT_FNT, brd=brd_bot)
        ws.merge_cells(f"B{data_row}:E{data_row}")
        ws.cell(row=data_row, column=2).alignment = L_AL
        ws.row_dimensions[data_row].height = 14
        data_row += 1

    # ── Subtotal per kelompok jenis ───────────────────────────────────
    grand = {"b": 0, "v": 0.0, **{d: {"b": 0, "v": 0.0} for d in DIAM_ORDER}}
    akhir_data = data_row - 1
    sub_awal = data_row

    for kelompok in KELOMPOK_ORDER:
        s = summary[kelompok]
        if s["b"] == 0:
            continue
        sub_vals = ["", f"SUB TOTAL  {kelompok}", "", "", ""] + [
            f'=SUMIF($E$7:$E${akhir_data},"{kelompok}",{CL(ci)}$7:{CL(ci)}${akhir_data})'
            for ci in range(6, NCOL + 1)]
        for diam in DIAM_ORDER:
            grand[diam]["b"] += s[diam]["b"]
            grand[diam]["v"]  = round(grand[diam]["v"] + s[diam]["v"], 2)
        grand["b"] += s["b"]
        grand["v"]  = round(grand["v"] + s["v"], 2)
        write_row(data_row, sub_vals, SUB_FONT)
        ws.merge_cells(f"B{data_row}:E{data_row}")
        ws.cell(row=data_row, column=2).alignment = L_AL
        ws.row_dimensions[data_row].height = 16
        data_row += 1

    # Grand Total
    if data_row > sub_awal:
        gt_vals = ["", "GRAND TOTAL", "", "", ""] + [
            f"=SUM({CL(ci)}{sub_awal}:{CL(ci)}{data_row - 1})" for ci in range(6, NCOL + 1)]
    else:
        gt_vals = ["", "GRAND TOTAL", "", "", ""] + [0] * (NCOL - 5)
    write_row(data_row, gt_vals, TOT_FONT, fill=TOT_FILL)
    ws.merge_cells(f"B{data_row}:E{data_row}")
    ws.cell(row=data_row, column=2).alignment = C_AL
    ws.row_dimensions[data_row].height = 18
    tr = data_row

    # ── TTD block ─────────────────────────────────────────────────────
    BULAN_ID = {1:'Januari',2:'Februari',3:'Maret',4:'April',5:'Mei',6:'Juni',
                7:'Juli',8:'Agustus',9:'September',10:'Oktober',11:'November',12:'Desember'}
    today   = datetime.date.today()
    tgl_ttd = f"Kenangan, {today.day} {BULAN_ID[today.month]} {today.year}"

    TTD_FONT      = Font(name="DIN Light", size=10)
    TTD_UNDERLINE = Font(name="DIN Light", size=10, bold=True, underline="single")
    TTD_REG       = Font(name="DIN Light", size=9, italic=True)
    TTD_C         = Alignment(horizontal="center", vertical="center")

    r_date = tr + 2
    ws.merge_cells(f"A{r_date}:F{r_date}")
    c_date = ws.cell(row=r_date, column=1, value=tgl_ttd)
    c_date.font = TTD_FONT; c_date.alignment = TTD_C
    ws.row_dimensions[r_date].height = 16

    r_jabatan = r_date + 2
    ws.merge_cells(f"A{r_jabatan}:F{r_jabatan}")
    c1 = ws.cell(row=r_jabatan, column=1, value=ganisph_jabatan)
    c1.font = TTD_FONT; c1.alignment = TTD_C
    ws.merge_cells(f"N{r_jabatan}:{CL(NCOL)}{r_jabatan}")
    c2 = ws.cell(row=r_jabatan, column=14, value=kasie_jabatan)
    c2.font = TTD_FONT; c2.alignment = TTD_C
    ws.row_dimensions[r_jabatan].height = 16

    for rx in range(r_jabatan + 1, r_jabatan + 6):
        ws.row_dimensions[rx].height = 15

    r_nama = r_jabatan + 6
    ws.merge_cells(f"A{r_nama}:F{r_nama}")
    n1 = ws.cell(row=r_nama, column=1, value=ganisph_nama)
    n1.font = TTD_UNDERLINE; n1.alignment = TTD_C
    ws.merge_cells(f"N{r_nama}:{CL(NCOL)}{r_nama}")
    n2 = ws.cell(row=r_nama, column=14, value=kasie_nama)
    n2.font = TTD_UNDERLINE; n2.alignment = TTD_C
    ws.row_dimensions[r_nama].height = 16

    if ganisph_noreg:
        r_noreg = r_nama + 1
        ws.merge_cells(f"A{r_noreg}:F{r_noreg}")
        nr = ws.cell(row=r_noreg, column=1, value=f"No. Reg. {ganisph_noreg}")
        nr.font = TTD_REG; nr.alignment = TTD_C
        ws.row_dimensions[r_noreg].height = 14

    # ── Gambar tanda tangan (opsional, sumber sama dgn Rekap Bulanan) ──
    # Ditempel di ruang kosong antara jabatan & nama, di blok kiri (GANISPH).
    try:
        from services.rekap_bulanan11_service import _sig_path
        _sp = _sig_path()
        if _sp:
            from openpyxl.drawing.image import Image as _XLImage
            _img = _XLImage(_sp)
            _img.width, _img.height = 150, 70
            _img.anchor = f"B{r_jabatan + 1}"
            ws.add_image(_img)
    except Exception:
        logging.getLogger(__name__).warning("Logo tidak bisa dipasang di laporan", exc_info=True)

    # ── Simpan ────────────────────────────────────────────────────────
    ws.freeze_panes = ws.cell(row=7, column=1)
    # sampai baris terakhir terisi (termasuk total & tanda tangan)
    ws.print_area   = f"A1:{CL(NCOL)}{ws.max_row}"
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


def daftar_pembeli() -> list:
    """Kembalikan list pembeli unik dari t_penjualan."""
    rows = query("""
        SELECT DISTINCT pembeli
        FROM t_penjualan
        WHERE is_bucking = FALSE AND pembeli IS NOT NULL
        ORDER BY pembeli
    """)
    return [r["pembeli"] for r in rows]

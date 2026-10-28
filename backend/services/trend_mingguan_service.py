"""
services/trend_mingguan_service.py
Trend penjualan per minggu × per pembeli (volume m³).
Minggu = date_trunc('week') → Senin (ISO).
"""
from datetime import date, timedelta
from database import query


def hitung_trend_mingguan(tahun=None, bulan=None, weeks_back=12):
    """
    Filter:
      - tahun+bulan → semua minggu di bulan tsb
      - tahun saja  → semua minggu tahun tsb
      - kosong      → weeks_back minggu terakhir
    Return: { weeks:[...], pembeli:[...], rows:[{minggu, tgl_mulai, <pembeli>:vol, ...}] }
    """
    where, params = ["tanggal_skshhk IS NOT NULL", "pembeli IS NOT NULL", "pembeli <> ''"], []
    if tahun:
        where.append("EXTRACT(YEAR FROM tanggal_skshhk) = %s"); params.append(int(tahun))
    if bulan:
        where.append("EXTRACT(MONTH FROM tanggal_skshhk) = %s"); params.append(int(bulan))
    if not tahun and not bulan:
        where.append("tanggal_skshhk >= (CURRENT_DATE - INTERVAL '%s weeks')::date" % int(weeks_back))

    rows = query(f"""
        SELECT date_trunc('week', tanggal_skshhk)::date AS minggu,
               pembeli,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2) AS volume,
               COUNT(*) AS batang,
               COUNT(DISTINCT no_skshhk) AS skshhk
        FROM t_penjualan
        WHERE {' AND '.join(where)}
        GROUP BY 1, 2
        ORDER BY 1, 2
    """, params)

    # Build sorted unique weeks + pembeli
    week_set = sorted({r["minggu"] for r in rows})
    pembeli_set = sorted({r["pembeli"] for r in rows})

    # Pivot
    BULAN_SHORT = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    matrix = []
    idx = {(r["minggu"], r["pembeli"]): r for r in rows}
    month_counter = {}
    for w in week_set:
        senin = w
        mkey = (senin.year, senin.month)
        month_counter[mkey] = month_counter.get(mkey, 0) + 1
        wn = month_counter[mkey]
        label_pendek = f"{BULAN_SHORT[senin.month]} W{wn}"
        bulan_label  = f"{BULAN_SHORT[senin.month]} {str(senin.year)[-2:]}"
        minggu_label = f"{senin.isocalendar().year}-W{senin.isocalendar().week:02d}"
        row = {
            "minggu":    minggu_label,
            "label":     label_pendek,
            "bulan_lbl": bulan_label,
            "tgl_mulai": senin.isoformat(),
            "tgl_akhir": (senin + timedelta(days=6)).isoformat(),
        }
        total = 0.0; total_batang = 0; total_skshhk = 0
        for p in pembeli_set:
            r = idx.get((w, p))
            vol = float(r["volume"]) if r else 0.0
            row[p] = round(vol, 2)
            total += vol
            if r:
                total_batang += int(r["batang"])
                total_skshhk += int(r["skshhk"])
        row["__total__"]   = round(total, 2)
        row["__batang__"]  = total_batang
        row["__skshhk__"]  = total_skshhk
        matrix.append(row)

    # Total per BULAN langsung dari tanggal SKSHHK. Tidak boleh dijumlah dari baris mingguan:
    # satu minggu bisa melintasi dua bulan, dan seluruh minggunya masuk ke bulan hari Senin.
    rows_bln = query(f"""
        SELECT date_trunc('month', tanggal_skshhk)::date AS bulan,
               pembeli,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2) AS volume
        FROM t_penjualan
        WHERE {' AND '.join(where)}
        GROUP BY 1, 2
        ORDER BY 1, 2
    """, params)
    idx_bln = {(r["bulan"], r["pembeli"]): float(r["volume"]) for r in rows_bln}
    bulanan = []
    for b in sorted({r["bulan"] for r in rows_bln}):
        row = {
            "bulan":     b.strftime("%Y-%m"),
            "label":     f"{BULAN_SHORT[b.month]} {str(b.year)[-2:]}",
            "__total__": 0.0,
        }
        for p in pembeli_set:
            v = idx_bln.get((b, p), 0.0)
            row[p] = round(v, 2)
            row["__total__"] += v
        row["__total__"] = round(row["__total__"], 2)
        bulanan.append(row)

    return {
        "tahun":   int(tahun) if tahun else None,
        "bulan":   int(bulan) if bulan else None,
        "weeks":   [r["minggu"] for r in matrix],
        "pembeli": pembeli_set,
        "rows":    matrix,
        "bulanan": bulanan,
    }


def buat_trend_mingguan_xlsx(tahun=None, bulan=None, weeks_back=12):
    """Excel: sheet Data + chart line embedded, identik dengan tampilan app."""
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.chart import LineChart, Reference
    from openpyxl.chart.marker import Marker
    from openpyxl.chart.shapes import GraphicalProperties
    from openpyxl.drawing.line import LineProperties
    from openpyxl.drawing.colors import ColorChoice
    from openpyxl.chart.layout import Layout, ManualLayout
    from openpyxl.utils import get_column_letter
    import io

    # Palet identik frontend
    PALETTE = ["0D7A6E","D97706","1A6FC4","DC2626","7C3AED","059669","DB2777","EA580C",
               "0891B2","65A30D","9333EA","E11D48","0284C7","CA8A04","16A34A","C026D3"]

    d = hitung_trend_mingguan(tahun, bulan, weeks_back)
    pembeli = d["pembeli"]
    rows    = d["rows"]

    wb = Workbook()
    ws = wb.active
    ws.title = "Trend Mingguan"

    navy        = PatternFill("solid", fgColor="BFDBFE")   # biru muda: HANYA baris judul kolom
    blue        = navy                                     # judul kolom pembeli sama dengan judul lain
    thin        = Side(style="thin", color="C0C0C0")
    bd          = Border(left=thin, right=thin, top=thin, bottom=thin)
    center      = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # ── Banner ──────────────────────────────────────
    ws["A1"] = "TREND PENJUALAN MINGGUAN × PER PEMBELI"
    ws["A1"].font = Font(name="DIN Light", bold=True, size=12)
    periode = "Semua periode"
    if tahun and bulan: periode = f"Bulan {bulan}/{tahun}"
    elif tahun:         periode = f"Tahun {tahun}"
    elif weeks_back:    periode = f"{weeks_back} minggu terakhir"
    ws["A2"] = f"PT. ITCI Kartika Utama  ·  Periode: {periode}"
    ws["A2"].font = Font(name="DIN Light", italic=True, color="475569", size=10)
    ws["A3"] = f"Pembeli: {len(pembeli)}  ·  Minggu: {len(rows)}"
    ws["A3"].font = Font(name="DIN Light", color="64748B", size=10)

    # ── Header row 5 (group bulan), row 6 (kolom) ──
    GROUP_ROW = 5
    HDR_ROW   = 6
    headers   = ["Minggu", "Periode", "Tgl Mulai", "Tgl Akhir"] + pembeli + ["TOTAL (m³)", "Batang", "SKSHHK"]
    for ci, h in enumerate(headers, 1):
        c = ws.cell(row=HDR_ROW, column=ci, value=h)
        c.fill = navy if (ci <= 4 or ci > 4 + len(pembeli)) else blue
        c.font = Font(name="DIN Light", bold=True, color="1E3A5F", size=10)
        c.alignment = center
        c.border = bd

    # ── Data rows ──────────────────────────────────
    DATA_START = HDR_ROW + 1
    prev_bulan = None
    bulan_groups = []  # list of (start_row, end_row, label)
    cur_start = DATA_START
    for ri, r in enumerate(rows):
        rownum = DATA_START + ri
        # Track group bulan untuk merge cell di kolom Periode
        bln = r["bulan_lbl"]
        if prev_bulan is None:
            prev_bulan = bln; cur_start = rownum
        elif bln != prev_bulan:
            bulan_groups.append((cur_start, rownum - 1, prev_bulan))
            prev_bulan = bln; cur_start = rownum

        ws.cell(row=rownum, column=1, value=r["label"])       # "Mei W1"
        ws.cell(row=rownum, column=2, value=bln)              # "Mei 25"
        ws.cell(row=rownum, column=3, value=date.fromisoformat(r["tgl_mulai"]).strftime("%d/%m/%Y"))
        ws.cell(row=rownum, column=4, value=date.fromisoformat(r["tgl_akhir"]).strftime("%d/%m/%Y"))
        for pi, p in enumerate(pembeli):
            ws.cell(row=rownum, column=5 + pi, value=r.get(p, 0))
        ws.cell(row=rownum, column=5 + len(pembeli), value=r["__total__"])
        ws.cell(row=rownum, column=6 + len(pembeli), value=r["__batang__"])
        ws.cell(row=rownum, column=7 + len(pembeli), value=r["__skshhk__"])

        for ci in range(1, len(headers) + 1):
            c = ws.cell(row=rownum, column=ci)
            c.border = bd
            c.font = Font(name="DIN Light", size=10)
            if ci == 1:
                c.font = Font(name="DIN Light", size=10)
                c.alignment = Alignment(horizontal="center")
            elif ci == 2:
                c.alignment = Alignment(horizontal="center")
                c.font = Font(name="DIN Light", size=10)
            elif ci in (3, 4):
                c.alignment = Alignment(horizontal="center")
                c.font = Font(name="DIN Light", size=10)
            elif 5 <= ci <= 4 + len(pembeli):
                c.number_format = '#,##0.00;-#,##0.00;"-"'
                c.alignment = Alignment(horizontal="right")
            elif ci == 5 + len(pembeli):
                c.number_format = "#,##0.00"; c.font = Font(name="DIN Light", bold=True, size=10)
                c.alignment = Alignment(horizontal="right")
            else:
                c.number_format = "#,##0"
                c.alignment = Alignment(horizontal="right")
    if prev_bulan is not None:
        bulan_groups.append((cur_start, DATA_START + len(rows) - 1, prev_bulan))

    # Merge cell kolom "Periode" per bulan + warna band bulan
    for (s, e, lbl) in bulan_groups:
        if e > s:
            ws.merge_cells(start_row=s, start_column=2, end_row=e, end_column=2)
        cm = ws.cell(row=s, column=2, value=lbl)
        cm.font = Font(name="DIN Light", size=10)
        cm.alignment = center
        cm.border = bd

    # ── Grand total ────────────────────────────────
    if rows:
        gr = DATA_START + len(rows)
        ws.cell(row=gr, column=1, value="GRAND TOTAL")
        ws.merge_cells(start_row=gr, start_column=1, end_row=gr, end_column=4)
        gc = ws.cell(row=gr, column=1)
        gc.font = Font(name="DIN Light", bold=True, size=10)
        gc.alignment = Alignment(horizontal="right", vertical="center")
        for pi, p in enumerate(pembeli):
            col = 5 + pi
            letter = get_column_letter(col)
            cell = ws.cell(row=gr, column=col,
                           value=f"=SUM({letter}{DATA_START}:{letter}{DATA_START + len(rows) - 1})")
            cell.number_format = "#,##0.00"
            cell.font = Font(name="DIN Light", bold=True, size=10)
            cell.alignment = Alignment(horizontal="right")
        for off, fmt in enumerate(["#,##0.00", "#,##0", "#,##0"]):
            col = 5 + len(pembeli) + off
            letter = get_column_letter(col)
            cell = ws.cell(row=gr, column=col,
                           value=f"=SUM({letter}{DATA_START}:{letter}{DATA_START + len(rows) - 1})")
            cell.number_format = fmt
            cell.font = Font(name="DIN Light", bold=True, size=10)
            cell.alignment = Alignment(horizontal="right")
        bd_total = Border(left=thin, right=thin, bottom=thin, top=Side(style="medium", color="000000"))
        for ci in range(1, len(headers) + 1):
            ws.cell(row=gr, column=ci).border = bd_total

    # ── Column widths ──────────────────────────────
    widths = [10, 11, 12, 12] + [15] * len(pembeli) + [15, 11, 11]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.row_dimensions[HDR_ROW].height = 32
    ws.freeze_panes = ws.cell(row=DATA_START, column=5)

    # ── Chart (smooth, multi-warna match palet app) ─
    if rows and pembeli:
        chart = LineChart()
        chart.title = f"Trend Penjualan Mingguan per Pembeli (m³) - {periode}"
        chart.y_axis.title = "Volume (m³)"
        chart.x_axis.title = "Minggu (per bulan)"
        chart.height = 14
        chart.width  = max(24, min(48, 8 + 1.6 * len(rows)))
        chart.style  = 12  # style modern

        # Category = kolom "Minggu" (Mei W1, Mei W2, ...)
        data_ref = Reference(ws,
                             min_col=5, max_col=4 + len(pembeli),
                             min_row=HDR_ROW, max_row=DATA_START + len(rows) - 1)
        chart.add_data(data_ref, titles_from_data=True)
        cats = Reference(ws, min_col=1, max_col=1,
                         min_row=DATA_START, max_row=DATA_START + len(rows) - 1)
        chart.set_categories(cats)

        # Smooth + warna identik palet frontend + marker tipis
        for i, s in enumerate(chart.series):
            color_hex = PALETTE[i % len(PALETTE)]
            s.smooth = True
            line_prop = LineProperties(solidFill=color_hex, w=22000)  # ~2.2pt
            s.graphicalProperties = GraphicalProperties(ln=line_prop)
            mk = Marker(symbol="circle", size=5)
            mk.spPr = GraphicalProperties(solidFill=color_hex,
                                          ln=LineProperties(solidFill=color_hex))
            s.marker = mk

        chart.legend.position = "b"
        chart.x_axis.delete = False
        chart.y_axis.delete = False

        anchor_row = DATA_START + len(rows) + 3
        ws.add_chart(chart, f"A{anchor_row}")

    # Cetak/pratinjau: A4 landscape, muat satu halaman lebar, judul kolom diulang tiap halaman
    from openpyxl.worksheet.properties import PageSetupProperties
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = f"{HDR_ROW}:{HDR_ROW}"
    ws.page_margins.left = ws.page_margins.right = 0.4
    ws.page_margins.top = ws.page_margins.bottom = 0.5

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()

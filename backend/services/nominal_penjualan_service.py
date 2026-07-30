"""
services/nominal_penjualan_service.py
Rekap NOMINAL penjualan per Customer & per PO/Kontrak.

Nominal = volume terjual (per kelompok jenis) x harga PO (per kelompok).
- Customer: match t_penjualan.pembeli -> m_customer.nama_customer (case/trim).
- PO      : match t_penjualan.po_perjanjian -> m_customer_po.no_po_kontrak
            via normalisasi (buang non-alnum + prefix 'no'/'nomor').
- Kelompok: dari t_lhp_batang (batang utuh / induk bucking): Meranti / RC / KI.
- Penjualan yang PO-nya tak cocok -> baris "(PO tidak terdaftar)" (harga 0).
"""
from database import query

# Normalisasi nomor PO: lower, buang semua non-alfanumerik, buang prefix no/nomor.
_NORM = "regexp_replace(regexp_replace(lower(coalesce({c},'')),'[^a-z0-9]+','','g'),'^(no|nomor)','')"

_KEL_ORDER = ["Meranti", "RC", "KI"]
_HARGA_COL = {"Meranti": "harga_meranti_rp", "RC": "harga_rc_rp", "KI": "harga_ki_rp"}


def _periode_sql(kolom, tahun, bulan):
    if bulan:
        return f"DATE_TRUNC('month',{kolom})=make_date(%s,%s,1)", [tahun, bulan]
    return f"EXTRACT(YEAR FROM {kolom})=%s", [tahun]


def fetch_nominal(tahun: int, bulan=None):
    per_b, p1 = _periode_sql("p.tanggal_skshhk", tahun, bulan)
    per_k, p2 = _periode_sql("p.tanggal_skshhk", tahun, bulan)
    rows = query(f"""
        WITH jual AS (
            SELECT p.pembeli AS cust, p.po_perjanjian AS po_raw,
                   l.kelompok_jenis AS kel, p.volume_jual AS vol
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE AND {per_b}
            UNION ALL
            SELECT p.pembeli, p.po_perjanjian, l.kelompok_jenis, p.volume_jual
            FROM t_penjualan p
            JOIN t_bucking b    ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu     = b.id_batang_induk
            WHERE p.is_bucking = TRUE AND {per_k}
        ),
        agg AS (
            SELECT cust, po_raw, kel, ROUND(SUM(vol)::numeric,4) AS vol
            FROM jual GROUP BY cust, po_raw, kel
        )
        SELECT a.cust, a.po_raw, a.kel, a.vol::float AS vol,
               c.id AS id_customer,
               po.no_po_kontrak,
               COALESCE(po.harga_meranti_rp,0)::float AS harga_meranti_rp,
               COALESCE(po.harga_rc_rp,0)::float      AS harga_rc_rp,
               COALESCE(po.harga_ki_rp,0)::float      AS harga_ki_rp
        FROM agg a
        LEFT JOIN m_customer c
               ON lower(trim(c.nama_customer)) = lower(trim(a.cust))
        LEFT JOIN m_customer_po po
               ON po.id_customer = c.id
              AND {_NORM.format(c='po.no_po_kontrak')} = {_NORM.format(c='a.po_raw')}
        ORDER BY a.cust, po.no_po_kontrak NULLS LAST, a.kel
    """, p1 + p2)

    # Susun: customer -> po -> kelompok
    customers = {}
    for r in rows:
        cust = r["cust"] or "(Tanpa Pembeli)"
        po_label = r["no_po_kontrak"] or "(PO tidak terdaftar)"
        matched = r["no_po_kontrak"] is not None
        kel = r["kel"] or "RC"
        harga = r[_HARGA_COL.get(kel, "harga_rc_rp")] if matched else 0.0
        vol = r["vol"] or 0.0
        nominal = round(vol * harga, 2)

        c = customers.setdefault(cust, {"customer": cust, "id_customer": r["id_customer"],
                                        "pos": {}, "total_vol": 0.0, "total_nominal": 0.0})
        po = c["pos"].setdefault(po_label, {"no_po": po_label, "matched": matched,
                                            "items": [], "total_vol": 0.0, "total_nominal": 0.0})
        po["items"].append({"kelompok": kel, "volume": round(vol, 4),
                            "harga": harga, "nominal": nominal})
        po["total_vol"] += vol; po["total_nominal"] += nominal
        c["total_vol"] += vol;  c["total_nominal"] += nominal

    # dict -> list terurut; kelompok items urut Meranti/RC/KI
    out = []
    grand_vol = grand_nom = 0.0
    for cust in sorted(customers.values(), key=lambda x: x["customer"].lower()):
        pos = []
        for po in cust["pos"].values():
            po["items"].sort(key=lambda i: _KEL_ORDER.index(i["kelompok"]) if i["kelompok"] in _KEL_ORDER else 99)
            po["total_vol"] = round(po["total_vol"], 4)
            po["total_nominal"] = round(po["total_nominal"], 2)
            pos.append(po)
        pos.sort(key=lambda p: (not p["matched"], p["no_po"].lower()))
        cust["pos"] = pos
        cust["total_vol"] = round(cust["total_vol"], 4)
        cust["total_nominal"] = round(cust["total_nominal"], 2)
        grand_vol += cust["total_vol"]; grand_nom += cust["total_nominal"]
        out.append(cust)

    return {"customers": out,
            "grand_total_vol": round(grand_vol, 4),
            "grand_total_nominal": round(grand_nom, 2)}


def build_xlsx(tahun: int, bulan, data) -> bytes:
    import io
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side

    wb = Workbook(); ws = wb.active; ws.title = "Nominal Penjualan"
    navy  = PatternFill("solid", fgColor="1E3A5F")
    navy2 = PatternFill("solid", fgColor="2D6A9F")
    cfill = PatternFill("solid", fgColor="E8F0FE")
    pfill = PatternFill("solid", fgColor="F5F7FA")
    gfill = PatternFill("solid", fgColor="E0F2F1")
    white = Font(color="FFFFFF", bold=True, size=10)
    bold  = Font(bold=True, size=10)
    thin  = Side(style="thin", color="B0B8C4")
    brd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    money = '#,##0'
    vol_f = '#,##0.0000'

    BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus',
             'September','Oktober','November','Desember']
    periode = f"{BULAN[bulan]} {tahun}" if bulan else f"Tahun {tahun}"
    ws["A1"] = "REKAP NOMINAL PENJUALAN PER CUSTOMER & PO/KONTRAK"; ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = f"Periode: {periode}"; ws["A2"].font = Font(size=10)

    hdr = ["Customer / PO", "Kelompok", "Volume (m3)", "Harga (Rp/m3)", "Nominal (Rp)"]
    hr = 4
    for i, h in enumerate(hdr, 1):
        c = ws.cell(row=hr, column=i, value=h); c.fill = navy; c.font = white
        c.alignment = Alignment(horizontal="center", vertical="center"); c.border = brd

    r = hr + 1
    for cust in data["customers"]:
        c0 = ws.cell(row=r, column=1, value=cust["customer"]); c0.font = bold; c0.fill = cfill
        for col in range(2, 6): ws.cell(row=r, column=col).fill = cfill
        ws.cell(row=r, column=3, value=cust["total_vol"]).number_format = vol_f
        ws.cell(row=r, column=5, value=cust["total_nominal"]).number_format = money
        ws.cell(row=r, column=3).font = bold; ws.cell(row=r, column=5).font = bold
        for col in range(1, 6): ws.cell(row=r, column=col).border = brd
        r += 1
        for po in cust["pos"]:
            pc = ws.cell(row=r, column=1, value=f"   {po['no_po']}"); pc.font = Font(italic=True, size=9); pc.fill = pfill
            for col in range(2, 6): ws.cell(row=r, column=col).fill = pfill
            ws.cell(row=r, column=3, value=po["total_vol"]).number_format = vol_f
            ws.cell(row=r, column=5, value=po["total_nominal"]).number_format = money
            for col in range(1, 6): ws.cell(row=r, column=col).border = brd
            r += 1
            for it in po["items"]:
                ws.cell(row=r, column=1, value=f"      - {it['kelompok']}")
                ws.cell(row=r, column=2, value=it["kelompok"])
                ws.cell(row=r, column=3, value=it["volume"]).number_format = vol_f
                ws.cell(row=r, column=4, value=it["harga"]).number_format = money
                ws.cell(row=r, column=5, value=it["nominal"]).number_format = money
                for col in range(1, 6): ws.cell(row=r, column=col).border = brd
                r += 1

    gc = ws.cell(row=r, column=1, value="GRAND TOTAL"); gc.font = Font(bold=True, size=11)
    for col in range(1, 6): ws.cell(row=r, column=col).fill = gfill; ws.cell(row=r, column=col).border = brd
    ws.cell(row=r, column=3, value=data["grand_total_vol"]).number_format = vol_f
    ws.cell(row=r, column=5, value=data["grand_total_nominal"]).number_format = money
    ws.cell(row=r, column=3).font = Font(bold=True); ws.cell(row=r, column=5).font = Font(bold=True)

    for col, w in zip("ABCDE", [42, 14, 16, 16, 20]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A5"

    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

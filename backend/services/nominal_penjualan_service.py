from services.excel_print import seragamkan_font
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
import re
from database import query

_KEL_ORDER = ["Meranti", "RC", "KI"]
_HARGA_KEY = {"Meranti": "hm", "RC": "hr", "KI": "hk"}


def _norm(s):
    """Normalisasi nomor PO agar cocok walau beda spasi/titik/prefix 'No.'."""
    s = re.sub(r"[^a-z0-9]+", "", (s or "").lower())
    s = re.sub(r"^(no|nomor)", "", s)
    return s


def _periode_sql(kolom, tahun, bulan):
    if not tahun:
        return "TRUE", []                      # tanpa filter tahun = semua tahun
    if bulan:
        return f"DATE_TRUNC('month',{kolom})=make_date(%s,%s,1)", [tahun, bulan]
    return f"EXTRACT(YEAR FROM {kolom})=%s", [tahun]


def fetch_nominal(tahun=None, bulan=None):
    # ── 1) SEMUA PO/Kontrak (semua status: Aktif/Nonaktif/Selesai) ──
    po_rows = query("""
        SELECT c.id AS id_customer, c.nama_customer AS cust,
               po.no_po_kontrak, COALESCE(po.status,'-') AS status,
               COALESCE(po.harga_meranti_rp,0)::float AS hm,
               COALESCE(po.harga_rc_rp,0)::float      AS hr,
               COALESCE(po.harga_ki_rp,0)::float      AS hk,
               -- volume kontrak efektif = volume awal + seluruh perpanjangan
               (COALESCE(po.volume_meranti_m3,0) + COALESCE((SELECT SUM(pp.volume_meranti_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rm,
               (COALESCE(po.volume_rc_m3,0) + COALESCE((SELECT SUM(pp.volume_rc_m3)
                   FROM m_customer_perpanjangan pp WHERE pp.id_po = po.id),0))::float AS rr
        FROM m_customer_po po
        JOIN m_customer c ON c.id = po.id_customer
        ORDER BY c.nama_customer, po.no_po_kontrak
    """)

    # ── 2) Penjualan teragregasi (batang + bucking) per cust/po/kelompok ──
    per_b, p1 = _periode_sql("p.tanggal_skshhk", tahun, bulan)
    per_k, p2 = _periode_sql("p.tanggal_skshhk", tahun, bulan)
    sale_rows = query(f"""
        WITH jual AS (
            SELECT p.pembeli AS cust, p.po_perjanjian AS po_raw,
                   l.kelompok_jenis AS kel, l.kode_blok AS blok, p.volume_jual AS vol
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE AND {per_b}
            UNION ALL
            SELECT p.pembeli, p.po_perjanjian, l.kelompok_jenis, l.kode_blok, p.volume_jual
            FROM t_penjualan p
            JOIN t_bucking b    ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu     = b.id_batang_induk
            WHERE p.is_bucking = TRUE AND {per_k}
        )
        SELECT cust, po_raw, kel, blok, ROUND(SUM(vol)::numeric, 2)::float AS vol
        FROM jual GROUP BY cust, po_raw, kel, blok
    """, p1 + p2)

    # Harga per blok: PO yang punya rincian blok berharga memakai harga blok untuk penjualan dari
    # blok itu; blok tanpa harga atau di luar rincian memakai harga PO.
    harga_blok = {}     # (nama customer, no PO ternormalisasi, blok) -> {kelompok: harga}
    for b in query("""
            SELECT c.nama_customer AS cust, po.no_po_kontrak, b.kode_blok,
                   COALESCE(b.harga_meranti_rp,0)::float AS hm, COALESCE(b.harga_rc_rp,0)::float AS hr,
                   COALESCE(b.harga_ki_rp,0)::float AS hk
            FROM m_customer_po_blok b
            JOIN m_customer_po po ON po.id = b.id_po
            JOIN m_customer c ON c.id = po.id_customer""") or []:
        harga_blok[((b["cust"] or "").strip().lower(), _norm(b["no_po_kontrak"]), b["kode_blok"])] = {
            "Meranti": b["hm"], "RC": b["hr"], "KI": b["hk"]}

    def _blank_items():
        return {k: {"kelompok": k, "rencana": 0.0, "volume": 0.0, "harga": 0.0, "nominal": 0.0,
                    "harga_beragam": False}
                for k in _KEL_ORDER}

    # customers keyed by lower(nama)
    customers = {}

    def _get_cust(name, cid=None):
        key = (name or "(Tanpa Pembeli)").strip().lower()
        c = customers.get(key)
        if not c:
            c = {"customer": name or "(Tanpa Pembeli)", "id_customer": cid,
                 "pos": {}, "_po_by_norm": {},
                 "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
            customers[key] = c
        if cid and not c["id_customer"]:
            c["id_customer"] = cid
        return c

    # Seed semua PO (walau tanpa penjualan)
    for r in po_rows:
        c = _get_cust(r["cust"], r["id_customer"])
        harga = {"Meranti": r["hm"], "RC": r["hr"], "KI": r["hk"]}
        rencana = {"Meranti": r["rm"], "RC": r["rr"], "KI": 0.0}
        po = {"no_po": r["no_po_kontrak"] or "(Tanpa No)", "status": r["status"],
              "matched": True, "harga": harga, "items": _blank_items(),
              "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
        for k in _KEL_ORDER:
            po["items"][k]["harga"]   = harga[k]
            po["items"][k]["rencana"] = rencana[k]
            po["total_rencana"] += rencana[k]
        c["pos"][po["no_po"]] = po
        c["_po_by_norm"][_norm(r["no_po_kontrak"])] = po

    # Distribusi penjualan ke PO (match by norm), sisanya -> (PO tidak terdaftar)
    for s in sale_rows:
        c = _get_cust(s["cust"])
        kel = s["kel"] if s["kel"] in _KEL_ORDER else "RC"
        vol = s["vol"] or 0.0
        po = c["_po_by_norm"].get(_norm(s["po_raw"]))
        hb = harga_blok.get(((s["cust"] or "").strip().lower(), _norm(s["po_raw"]), s.get("blok")))
        if po is None:
            po = c["pos"].get("(PO tidak terdaftar)")
            if po is None:
                po = {"no_po": "(PO tidak terdaftar)", "status": "-", "matched": False,
                      "harga": {k: 0.0 for k in _KEL_ORDER}, "items": _blank_items(),
                      "total_rencana": 0.0, "total_vol": 0.0, "total_nominal": 0.0}
                c["pos"]["(PO tidak terdaftar)"] = po
        it = po["items"][kel]
        it["volume"] += vol
        harga = it["harga"]
        if hb and hb.get(kel, 0) > 0:
            harga = hb[kel]
            it["harga_beragam"] = it["harga_beragam"] or harga != it["harga"]
        nominal = round(vol * harga, 2)
        it["nominal"] += nominal
        po["total_vol"] += vol; po["total_nominal"] += nominal
        c["total_vol"] += vol;  c["total_nominal"] += nominal

    # Finalisasi -> list; buang item kelompok yg rencana/volume/harga semuanya 0
    out = []
    grand_ren = grand_vol = grand_nom = 0.0
    for c in sorted(customers.values(), key=lambda x: x["customer"].lower()):
        pos = []
        c_ren = 0.0
        for po in c["pos"].values():
            items = [po["items"][k] for k in _KEL_ORDER
                     if po["items"][k]["volume"] > 0 or po["items"][k]["harga"] > 0
                     or po["items"][k]["rencana"] > 0]
            for it in items:
                # harga berbeda per blok -> tampilkan harga rata-rata tertimbang (nominal / volume)
                if it["harga_beragam"] and it["volume"] > 0:
                    it["harga"] = round(it["nominal"] / it["volume"], 2)
                it["rencana"] = round(it["rencana"], 2)
                it["volume"]  = round(it["volume"], 2)
                it["nominal"] = round(it["nominal"], 2)
            po["items"] = items
            po.pop("harga", None)
            po["total_rencana"] = round(po["total_rencana"], 2)
            po["total_vol"]     = round(po["total_vol"], 2)
            po["total_nominal"] = round(po["total_nominal"], 2)
            c_ren += po["total_rencana"]
            pos.append(po)
        pos.sort(key=lambda p: (not p["matched"], p["no_po"].lower()))
        c.pop("_po_by_norm", None)
        c["pos"] = pos
        c["total_rencana"] = round(c_ren, 2)
        c["total_vol"] = round(c["total_vol"], 2)
        c["total_nominal"] = round(c["total_nominal"], 2)
        grand_ren += c["total_rencana"]; grand_vol += c["total_vol"]; grand_nom += c["total_nominal"]
        out.append(c)

    return {"customers": out,
            "grand_total_rencana": round(grand_ren, 2),
            "grand_total_vol": round(grand_vol, 2),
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
    white = Font(name="DIN Light", color="FFFFFF", bold=True, size=10)
    bold  = Font(name="DIN Light", bold=True, size=10)
    thin  = Side(style="thin", color="B0B8C4")
    brd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    money = '#,##0'
    vol_f = '#,##0.00'

    BULAN = ['','Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus',
             'September','Oktober','November','Desember']
    if not tahun:      periode = "Semua Periode"
    elif bulan:        periode = f"{BULAN[bulan]} {tahun}"
    else:              periode = f"Tahun {tahun}"
    ws["A1"] = "REKAP NOMINAL PENJUALAN PER CUSTOMER & PO/KONTRAK"; ws["A1"].font = Font(name="DIN Light", bold=True, size=12)
    ws["A2"] = f"Periode: {periode}"; ws["A2"].font = Font(name="DIN Light", size=10)

    # Kolom: A Customer/PO | B Kelompok | C Rencana | D Realisasi | E Harga | F Nominal
    NCOL = 6
    hdr = ["Customer / PO", "Kelompok", "Vol Rencana (m3)", "Vol Realisasi (m3)",
           "Harga (Rp/m3)", "Nominal (Rp)"]
    hr = 4
    for i, h in enumerate(hdr, 1):
        c = ws.cell(row=hr, column=i, value=h); c.fill = navy; c.font = white
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True); c.border = brd

    r = hr + 1
    for cust in data["customers"]:
        c0 = ws.cell(row=r, column=1, value=cust["customer"]); c0.font = bold; c0.fill = cfill
        for col in range(2, NCOL + 1): ws.cell(row=r, column=col).fill = cfill
        ws.cell(row=r, column=3, value=cust["total_rencana"]).number_format = vol_f
        ws.cell(row=r, column=4, value=cust["total_vol"]).number_format = vol_f
        ws.cell(row=r, column=6, value=cust["total_nominal"]).number_format = money
        for col in (3, 4, 6): ws.cell(row=r, column=col).font = bold
        for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
        r += 1
        for po in cust["pos"]:
            _st = po.get("status", "-")
            _lbl = f"   {po['no_po']}" + (f"  [{_st}]" if _st and _st != "-" else "")
            pc = ws.cell(row=r, column=1, value=_lbl); pc.font = Font(name="DIN Light", italic=True, size=9); pc.fill = pfill
            for col in range(2, NCOL + 1): ws.cell(row=r, column=col).fill = pfill
            ws.cell(row=r, column=3, value=po["total_rencana"]).number_format = vol_f
            ws.cell(row=r, column=4, value=po["total_vol"]).number_format = vol_f
            ws.cell(row=r, column=6, value=po["total_nominal"]).number_format = money
            for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
            r += 1
            for it in po["items"]:
                ws.cell(row=r, column=1, value=f"      - {it['kelompok']}")
                ws.cell(row=r, column=2, value=it["kelompok"])
                ws.cell(row=r, column=3, value=it["rencana"]).number_format = vol_f
                ws.cell(row=r, column=4, value=it["volume"]).number_format = vol_f
                ws.cell(row=r, column=5, value=it["harga"]).number_format = money
                ws.cell(row=r, column=6, value=it["nominal"]).number_format = money
                for col in range(1, NCOL + 1): ws.cell(row=r, column=col).border = brd
                r += 1

    gc = ws.cell(row=r, column=1, value="GRAND TOTAL"); gc.font = Font(name="DIN Light", bold=True, size=11)
    for col in range(1, NCOL + 1): ws.cell(row=r, column=col).fill = gfill; ws.cell(row=r, column=col).border = brd
    ws.cell(row=r, column=3, value=data["grand_total_rencana"]).number_format = vol_f
    ws.cell(row=r, column=4, value=data["grand_total_vol"]).number_format = vol_f
    ws.cell(row=r, column=6, value=data["grand_total_nominal"]).number_format = money
    for col in (3, 4, 6): ws.cell(row=r, column=col).font = Font(name="DIN Light", bold=True)

    for col, w in zip("ABCDEF", [40, 12, 16, 16, 15, 20]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A5"

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

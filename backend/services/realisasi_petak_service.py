"""
services/realisasi_petak_service.py
Realisasi PENGUKURAN & LHP per PETAK, matriks bulanan (Jan..Des) untuk 1 tahun.
Plus ringkasan periode: Bulan Lalu | Bulan Ini | s.d Bulan Ini (akumulasi Jan..bulan acuan).

Sumber:
  - Pengukuran = t_lhc_pengukuran (tanggal_pengukuran, volume_m3)
  - LHP        = t_lhp_batang     (tanggal_lhp, volume_m3)
Digroup per (kode_blok, petak).
"""
import datetime
from database import query

_SRC = {
    "pengukuran": ("t_lhc_pengukuran", "tanggal_pengukuran"),
    "lhp":        ("t_lhp_batang",     "tanggal_lhp"),
}


# Kelas diameter dipisah: 10-19 cm (KBK) vs >=20 cm. Label + urutan.
_KELAS_LBL = {"1019": "10-19 cm", "20up": "≥ 20 cm"}
_KELAS_ORD = {"10-19 cm": 1, "≥ 20 cm": 0}


def _blank():
    return {"bulan": {m: 0.0 for m in range(1, 13)}, "batang": {m: 0 for m in range(1, 13)}}


def _summary(p, ba):
    """Isi bln_lalu/bln_ini/sd/total (+btg) dari dict bulan/batang."""
    b, bt = p["bulan"], p["batang"]
    bln_lalu = b.get(ba - 1, 0.0) if ba > 1 else 0.0
    bln_ini  = b.get(ba, 0.0)
    sd       = round(sum(b[m] for m in range(1, ba + 1)), 2)
    bl_btg   = bt.get(ba - 1, 0) if ba > 1 else 0
    bi_btg   = bt.get(ba, 0)
    sd_btg   = sum(bt[m] for m in range(1, ba + 1))
    p.update({"bln_lalu": round(bln_lalu, 2), "bln_ini": round(bln_ini, 2),
              "sd": sd, "total_tahun": round(sum(b.values()), 2),
              "bln_lalu_btg": bl_btg, "bln_ini_btg": bi_btg,
              "sd_btg": sd_btg, "total_btg": sum(bt.values())})


def _fetch_src(tabel, kol_tgl, tahun, bulan_acuan):
    rows = query(f"""
        SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
               CASE WHEN diameter_rata_cm <= 19 THEN '1019' ELSE '20up' END AS kelas,
               EXTRACT(MONTH FROM {kol_tgl})::int AS bln,
               ROUND(SUM(volume_m3)::numeric,2)::float AS vol,
               COUNT(*)::int AS btg
        FROM {tabel}
        WHERE {kol_tgl} IS NOT NULL AND EXTRACT(YEAR FROM {kol_tgl})=%s
        GROUP BY COALESCE(kode_blok,'-'), COALESCE(petak,'-'),
                 CASE WHEN diameter_rata_cm <= 19 THEN '1019' ELSE '20up' END,
                 EXTRACT(MONTH FROM {kol_tgl})
    """, [tahun])

    petak = {}   # (blok,petak,kelas) -> row
    for r in rows:
        lbl = _KELAS_LBL[r["kelas"]]
        key = (r["kode_blok"], r["petak"], lbl)
        p = petak.setdefault(key, {"kode_blok": r["kode_blok"], "petak": r["petak"],
                                   "kelas": lbl, **_blank()})
        p["bulan"][r["bln"]]  = r["vol"] or 0.0
        p["batang"][r["bln"]] = r["btg"] or 0

    # Total per kelas (untuk baris TOTAL terpisah 10-19 & >=20 + grand).
    tk = {lbl: _blank() for lbl in _KELAS_LBL.values()}
    out = []
    for key in sorted(petak.keys(), key=lambda k: (k[0], k[1], _KELAS_ORD[k[2]])):
        p = petak[key]
        _summary(p, bulan_acuan)
        for m in range(1, 13):
            p["bulan"][m] = round(p["bulan"][m], 2)
            tk[p["kelas"]]["bulan"][m]  += p["bulan"][m]
            tk[p["kelas"]]["batang"][m] += p["batang"][m]
        out.append(p)

    totals = []
    grand = _blank()
    for lbl in sorted(tk.keys(), key=lambda x: _KELAS_ORD[x]):
        t = tk[lbl]; t["kode_blok"] = ""; t["petak"] = "TOTAL"; t["kelas"] = lbl
        for m in range(1, 13):
            t["bulan"][m] = round(t["bulan"][m], 2)
            grand["bulan"][m]  += t["bulan"][m]
            grand["batang"][m] += t["batang"][m]
        _summary(t, bulan_acuan)
        totals.append(t)
    grand["kode_blok"] = ""; grand["petak"] = "TOTAL SEMUA"; grand["kelas"] = ""
    for m in range(1, 13): grand["bulan"][m] = round(grand["bulan"][m], 2)
    _summary(grand, bulan_acuan)
    totals.append(grand)

    # `total` (grand) dipertahankan utk kompatibilitas.
    return {"rows": out, "totals": totals, "total": grand}


def fetch_realisasi_petak(tahun=None, bulan_acuan=None):
    today = datetime.date.today()
    tahun = int(tahun or today.year)
    bulan_acuan = int(bulan_acuan or today.month)
    bulan_acuan = max(1, min(12, bulan_acuan))
    return {
        "tahun": tahun, "bulan_acuan": bulan_acuan,
        "pengukuran": _fetch_src(*_SRC["pengukuran"], tahun, bulan_acuan),
        "lhp":        _fetch_src(*_SRC["lhp"],        tahun, bulan_acuan),
    }


def build_xlsx(data) -> bytes:
    import io
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side

    BLN = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    tahun = data["tahun"]; ba = data["bulan_acuan"]
    wb = Workbook(); ws = wb.active; ws.title = "Realisasi per Petak"
    navy  = PatternFill("solid", fgColor="1E3A5F")
    sub   = PatternFill("solid", fgColor="2D6A9F")
    tfill = PatternFill("solid", fgColor="E0F2F1")
    white = Font(color="FFFFFF", bold=True, size=9)
    thin  = Side(style="thin", color="B0B8C4")
    brd   = Border(left=thin, right=thin, top=thin, bottom=thin)
    vf    = '#,##0.00'      # kayu bulat = 2 desimal
    nf    = '#,##0'         # batang (int)
    ctr   = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws["A1"] = "REALISASI PENGUKURAN & LHP PER PETAK"; ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = f"Tahun {tahun} · Bulan acuan: {BLN[ba]}"; ws["A2"].font = Font(size=10)

    # header: Blok | Petak | Kelas Ø | Jan..Des | Bln Lalu m³/btg | Bln Ini m³/btg | s.d m³/btg
    hdr = ["Blok", "Petak", "Kelas Ø"] + [BLN[m] for m in range(1, 13)] + \
          ["Bln Lalu (m³)", "Btg", "Bln Ini (m³)", "Btg", "s.d (m³)", "s.d Btg"]
    NC = len(hdr)

    def _section(title, sec, top):
        c = ws.cell(row=top, column=1, value=title); c.font = Font(bold=True, size=11)
        hr = top + 1
        for i, h in enumerate(hdr, 1):
            cc = ws.cell(row=hr, column=i, value=h); cc.fill = navy; cc.font = white
            cc.alignment = ctr; cc.border = brd
        # Setelah Blok/Petak/Kelas (3 kolom) + 12 bulan = kol 16; ringkasan kol 16..21.
        btg_idx = {17, 19, 21}
        month_cols = set(range(4, 16))   # kolom bulan (string "vol (btg)")
        r = hr + 1
        def _mstr(vol, btg):
            if not vol and not btg: return "-"
            return f"{vol:,.2f} ({btg})"
        def _row(p, fill=None, bold=False):
            nonlocal r
            month_vals = [_mstr(p["bulan"][m], p["batang"][m]) for m in range(1, 13)]
            vals = [p["kode_blok"], p["petak"], p.get("kelas", "")] + month_vals \
                   + [p["bln_lalu"], p["bln_lalu_btg"], p["bln_ini"], p["bln_ini_btg"],
                      p["sd"], p["sd_btg"]]
            for i, v in enumerate(vals, 1):
                cc = ws.cell(row=r, column=i, value=v)
                if i in month_cols:
                    cc.alignment = Alignment(horizontal="right")
                elif i > 3:
                    cc.number_format = nf if i in btg_idx else vf
                if fill: cc.fill = fill
                if bold: cc.font = Font(bold=True, size=9)
                cc.border = brd
            r += 1
        for p in sec["rows"]: _row(p)
        for t in sec.get("totals", []): _row(t, fill=tfill, bold=True)
        return r + 1

    nxt = _section(f"A. REALISASI PENGUKURAN (m³) — {tahun}", data["pengukuran"], 4)
    _section(f"B. REALISASI LHP (m³) — {tahun}", data["lhp"], nxt)

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 10
    for i in range(3, NC + 1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = 14
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

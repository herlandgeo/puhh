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


def _fetch_src(tabel, kol_tgl, tahun, bulan_acuan):
    rows = query(f"""
        SELECT COALESCE(kode_blok,'-') AS kode_blok, COALESCE(petak,'-') AS petak,
               EXTRACT(MONTH FROM {kol_tgl})::int AS bln,
               ROUND(SUM(volume_m3)::numeric,2)::float AS vol,
               COUNT(*)::int AS btg
        FROM {tabel}
        WHERE {kol_tgl} IS NOT NULL AND EXTRACT(YEAR FROM {kol_tgl})=%s
        GROUP BY COALESCE(kode_blok,'-'), COALESCE(petak,'-'),
                 EXTRACT(MONTH FROM {kol_tgl})
    """, [tahun])

    petak = {}   # (blok,petak) -> {bulan{1..12}, batang{1..12}, ...}
    for r in rows:
        key = (r["kode_blok"], r["petak"])
        p = petak.setdefault(key, {"kode_blok": r["kode_blok"], "petak": r["petak"],
                                   "bulan": {m: 0.0 for m in range(1, 13)},
                                   "batang": {m: 0 for m in range(1, 13)}})
        p["bulan"][r["bln"]]  = r["vol"] or 0.0
        p["batang"][r["bln"]] = r["btg"] or 0

    out = []
    tot_bulan = {m: 0.0 for m in range(1, 13)}
    tot_btg   = {m: 0 for m in range(1, 13)}
    t_lalu = t_ini = t_sd = 0.0
    tb_lalu = tb_ini = tb_sd = 0
    for key in sorted(petak.keys()):
        p = petak[key]
        b, bt = p["bulan"], p["batang"]
        bln_lalu = b.get(bulan_acuan - 1, 0.0) if bulan_acuan > 1 else 0.0
        bln_ini  = b.get(bulan_acuan, 0.0)
        sd       = round(sum(b[m] for m in range(1, bulan_acuan + 1)), 2)
        thn      = round(sum(b.values()), 2)
        bl_btg   = bt.get(bulan_acuan - 1, 0) if bulan_acuan > 1 else 0
        bi_btg   = bt.get(bulan_acuan, 0)
        sd_btg   = sum(bt[m] for m in range(1, bulan_acuan + 1))
        thn_btg  = sum(bt.values())
        for m in range(1, 13):
            b[m] = round(b[m], 2); tot_bulan[m] += b[m]; tot_btg[m] += bt[m]
        p.update({"bln_lalu": round(bln_lalu, 2), "bln_ini": round(bln_ini, 2),
                  "sd": sd, "total_tahun": thn,
                  "bln_lalu_btg": bl_btg, "bln_ini_btg": bi_btg,
                  "sd_btg": sd_btg, "total_btg": thn_btg})
        t_lalu += bln_lalu; t_ini += bln_ini; t_sd += sd
        tb_lalu += bl_btg; tb_ini += bi_btg; tb_sd += sd_btg
        out.append(p)

    for m in range(1, 13): tot_bulan[m] = round(tot_bulan[m], 2)
    total = {"kode_blok": "", "petak": "TOTAL", "bulan": tot_bulan, "batang": tot_btg,
             "bln_lalu": round(t_lalu, 2), "bln_ini": round(t_ini, 2),
             "sd": round(t_sd, 2), "total_tahun": round(sum(tot_bulan.values()), 2),
             "bln_lalu_btg": tb_lalu, "bln_ini_btg": tb_ini, "sd_btg": tb_sd,
             "total_btg": sum(tot_btg.values())}
    return {"rows": out, "total": total}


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

    # header: Blok | Petak | Jan..Des (m³) | Bln Lalu m³/btg | Bln Ini m³/btg | s.d m³/btg
    hdr = ["Blok", "Petak"] + [BLN[m] for m in range(1, 13)] + \
          ["Bln Lalu (m³)", "Btg", "Bln Ini (m³)", "Btg", "s.d (m³)", "s.d Btg"]
    NC = len(hdr)
    _btg_cols = {15, 17, 19}  # 1-based: kolom Btg (setelah 2+12=14 kolom vol bulanan)

    def _section(title, sec, top):
        c = ws.cell(row=top, column=1, value=title); c.font = Font(bold=True, size=11)
        hr = top + 1
        for i, h in enumerate(hdr, 1):
            cc = ws.cell(row=hr, column=i, value=h); cc.fill = navy; cc.font = white
            cc.alignment = ctr; cc.border = brd
        # petakan kolom Btg sebenarnya: setelah 14 kolom, pola vol,btg,vol,btg,vol,btg
        btg_idx = {16, 18, 20}
        month_cols = set(range(3, 15))   # kolom bulan = string "vol (btg)"
        r = hr + 1
        def _mstr(vol, btg):
            if not vol and not btg: return "-"
            return f"{vol:,.2f} ({btg})"
        def _row(p, fill=None, bold=False):
            nonlocal r
            month_vals = [_mstr(p["bulan"][m], p["batang"][m]) for m in range(1, 13)]
            vals = [p["kode_blok"], p["petak"]] + month_vals \
                   + [p["bln_lalu"], p["bln_lalu_btg"], p["bln_ini"], p["bln_ini_btg"],
                      p["sd"], p["sd_btg"]]
            for i, v in enumerate(vals, 1):
                cc = ws.cell(row=r, column=i, value=v)
                if i in month_cols:
                    cc.alignment = Alignment(horizontal="right")
                elif i > 2:
                    cc.number_format = nf if i in btg_idx else vf
                if fill: cc.fill = fill
                if bold: cc.font = Font(bold=True, size=9)
                cc.border = brd
            r += 1
        for p in sec["rows"]: _row(p)
        _row(sec["total"], fill=tfill, bold=True)
        return r + 1

    nxt = _section(f"A. REALISASI PENGUKURAN (m³) — {tahun}", data["pengukuran"], 4)
    _section(f"B. REALISASI LHP (m³) — {tahun}", data["lhp"], nxt)

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 10
    for i in range(3, NC + 1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = 14
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

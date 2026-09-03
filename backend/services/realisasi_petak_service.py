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
    p.update({"bln_lalu": round(bln_lalu, 4), "bln_ini": round(bln_ini, 4),
              "sd": sd, "total_tahun": round(sum(b.values()), 2),
              "bln_lalu_btg": bl_btg, "bln_ini_btg": bi_btg,
              "sd_btg": sd_btg, "total_btg": sum(bt.values())})


def _one_group(petak_map, bulan_acuan):
    """Bangun {rows, total} untuk satu kelas (matriks bulanan per petak)."""
    out = []
    tot = _blank()
    for key in sorted(petak_map.keys()):
        p = petak_map[key]
        _summary(p, bulan_acuan)
        for m in range(1, 13):
            p["bulan"][m] = round(p["bulan"][m], 4)
            tot["bulan"][m]  += p["bulan"][m]
            tot["batang"][m] += p["batang"][m]
        out.append(p)
    tot["kode_blok"] = ""; tot["petak"] = "TOTAL"
    for m in range(1, 13): tot["bulan"][m] = round(tot["bulan"][m], 4)
    _summary(tot, bulan_acuan)
    return {"rows": out, "total": tot}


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

    grp = {"20up": {}, "1019": {}}   # kelas -> (blok,petak) -> row
    for r in rows:
        g = grp[r["kelas"]]
        key = (r["kode_blok"], r["petak"])
        p = g.setdefault(key, {"kode_blok": r["kode_blok"], "petak": r["petak"], **_blank()})
        p["bulan"][r["bln"]]  = r["vol"] or 0.0
        p["batang"][r["bln"]] = r["btg"] or 0

    # Dua tabel terpisah per sumber: >=20 cm dan 10-19 cm.
    return {"k20": _one_group(grp["20up"], bulan_acuan),
            "k1019": _one_group(grp["1019"], bulan_acuan)}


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
    vf    = '#,##0.0000'    # kayu bulat = 4 desimal (standar Excel)
    nf    = '#,##0'         # batang (int)
    ctr   = Alignment(horizontal="center", vertical="center", wrap_text=True)

    ws["A1"] = "REALISASI PENGUKURAN & LHP PER PETAK"; ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = f"Tahun {tahun} · Bulan acuan: {BLN[ba]}"; ws["A2"].font = Font(size=10)

    # header: Blok | Petak | Jan..Des | Bln Lalu m³/btg | Bln Ini m³/btg | s.d m³/btg
    hdr = ["Blok", "Petak"] + [BLN[m] for m in range(1, 13)] + \
          ["Bln Lalu (m³)", "Btg", "Bln Ini (m³)", "Btg", "s.d (m³)", "s.d Btg"]
    NC = len(hdr)

    def _section(title, sec, top):
        c = ws.cell(row=top, column=1, value=title); c.font = Font(bold=True, size=11)
        hr = top + 1
        for i, h in enumerate(hdr, 1):
            cc = ws.cell(row=hr, column=i, value=h); cc.fill = navy; cc.font = white
            cc.alignment = ctr; cc.border = brd
        # Blok/Petak (2) + 12 bulan = kol 14; ringkasan kol 15..20; Btg = 16,18,20.
        btg_idx = {16, 18, 20}
        month_cols = set(range(3, 15))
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

    peng, lhp = data["pengukuran"], data["lhp"]
    nxt = _section(f"A1. REALISASI PENGUKURAN — Ø ≥ 20 cm (m³) — {tahun}",  peng["k20"],   4)
    nxt = _section(f"A2. REALISASI PENGUKURAN — Ø 10-19 cm (m³) — {tahun}", peng["k1019"], nxt)
    nxt = _section(f"B1. REALISASI LHP — Ø ≥ 20 cm (m³) — {tahun}",         lhp["k20"],    nxt)
    _section(f"B2. REALISASI LHP — Ø 10-19 cm (m³) — {tahun}",              lhp["k1019"],  nxt)

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 10
    for i in range(3, NC + 1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = 14
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

from services.excel_print import cetak_penuh, seragamkan_font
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


def _one_group(petak_map, bulan_acuan):
    """Bangun {rows, total} untuk satu kelas (matriks bulanan per petak)."""
    out = []
    tot = _blank()
    for key in sorted(petak_map.keys()):
        p = petak_map[key]
        _summary(p, bulan_acuan)
        for m in range(1, 13):
            p["bulan"][m] = round(p["bulan"][m], 2)
            tot["bulan"][m]  += p["bulan"][m]
            tot["batang"][m] += p["batang"][m]
        out.append(p)
    tot["kode_blok"] = ""; tot["petak"] = "TOTAL"
    for m in range(1, 13): tot["bulan"][m] = round(tot["bulan"][m], 2)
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
    """Excel realisasi per petak.

    Tiap bulan dipecah dua kolom: Btg lalu m3. Kolom ringkasan (Bln Lalu,
    Bln Ini, s.d Bln Ini) memakai SUMIFS terhadap kolom bulan pada baris yang
    sama, dengan kriteria dua baris tersembunyi:
        baris 3 = nomor bulan (1..12) tiap kolom
        baris 4 = jenis nilai ("Btg" / "m3")
    Sehingga angka ringkasan bisa ditelusuri dan ikut berubah bila sel bulan
    disunting. Volume 2 desimal.
    """
    import io
    from openpyxl import Workbook
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
    from openpyxl.utils import get_column_letter as gcl

    BLN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
           'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
    tahun = data["tahun"]; ba = data["bulan_acuan"]

    wb = Workbook(); ws = wb.active; ws.title = "Realisasi per Petak"
    navy   = PatternFill("solid", fgColor="1E3A5F")
    biru   = PatternFill("solid", fgColor="2D6A9F")
    tfill  = PatternFill("solid", fgColor="E0F2F1")
    f_lalu = PatternFill("solid", fgColor="FEF9C3")
    f_ini  = PatternFill("solid", fgColor="DCFCE7")
    f_sd   = PatternFill("solid", fgColor="E0F2FE")
    putih  = Font(name="DIN Light", color="FFFFFF", bold=True, size=9)
    thin   = Side(style="thin", color="B0B8C4")
    brd    = Border(left=thin, right=thin, top=thin, bottom=thin)
    vf     = '#,##0.00'     # volume 2 desimal
    nf     = '#,##0'        # batang
    ctr    = Alignment(horizontal="center", vertical="center", wrap_text=True)

    # ── tata letak kolom ───────────────────────────────────────────────
    C_BLN0 = 3                                   # kolom pertama bulan (Jan Btg)
    C_RING = C_BLN0 + 24                         # Bln Lalu Btg
    NC     = C_RING + 5                          # s.d m3
    L_BLN0, L_BLNZ = gcl(C_BLN0), gcl(C_BLN0 + 23)

    ws["A1"] = "REALISASI PENGUKURAN & LHP PER PETAK"
    ws["A1"].font = Font(name="DIN Light", bold=True, size=12)
    ws["A2"] = f"Tahun {tahun} · Bulan acuan: {BLN[ba]}"
    ws["A2"].font = Font(name="DIN Light", size=10)

    # baris kriteria SUMIFS (disembunyikan): nomor bulan & jenis nilai
    for m in range(1, 13):
        c = C_BLN0 + (m - 1) * 2
        ws.cell(row=3, column=c,     value=m)
        ws.cell(row=3, column=c + 1, value=m)
        ws.cell(row=4, column=c,     value="Btg")
        ws.cell(row=4, column=c + 1, value="m3")
    ws.cell(row=4, column=1, value="_kriteria SUMIFS")
    ws.row_dimensions[3].hidden = True
    ws.row_dimensions[4].hidden = True

    def _sumifs(r, bulan_kriteria, jenis):
        """SUMIFS atas kolom bulan pada baris r."""
        return (f'=SUMIFS(${L_BLN0}{r}:${L_BLNZ}{r},'
                f'${L_BLN0}$3:${L_BLNZ}$3,{bulan_kriteria},'
                f'${L_BLN0}$4:${L_BLNZ}$4,"{jenis}")')

    def _section(title, sec, top):
        c = ws.cell(row=top, column=1, value=title)
        c.font = Font(name="DIN Light", bold=True, size=11)

        h1, h2 = top + 1, top + 2
        for r_ in (h1, h2):
            ws.row_dimensions[r_].height = 18
        for col, teks in ((1, "Blok"), (2, "Petak")):
            cc = ws.cell(row=h1, column=col, value=teks)
            cc.fill = navy; cc.font = putih; cc.alignment = ctr; cc.border = brd
            cc2 = ws.cell(row=h2, column=col); cc2.fill = navy; cc2.border = brd
            ws.merge_cells(start_row=h1, start_column=col, end_row=h2, end_column=col)

        def _grup(col, judul, fill_judul, fill_sub):
            cc = ws.cell(row=h1, column=col, value=judul)
            cc.fill = fill_judul; cc.font = putih; cc.alignment = ctr; cc.border = brd
            ws.cell(row=h1, column=col + 1).fill = fill_judul
            ws.cell(row=h1, column=col + 1).border = brd
            ws.merge_cells(start_row=h1, start_column=col, end_row=h1, end_column=col + 1)
            for off, teks in ((0, "Btg"), (1, "m³")):
                s2 = ws.cell(row=h2, column=col + off, value=teks)
                s2.fill = fill_sub; s2.font = Font(name="DIN Light", bold=True, size=8,
                                                   color="FFFFFF" if fill_sub is biru else "1E3A5F")
                s2.alignment = ctr; s2.border = brd

        for m in range(1, 13):
            _grup(C_BLN0 + (m - 1) * 2, BLN[m], navy, biru)
        _grup(C_RING,     "Bln Lalu",    navy, f_lalu)
        _grup(C_RING + 2, "Bln Ini",     navy, f_ini)
        _grup(C_RING + 4, "s.d Bln Ini", navy, f_sd)

        r = h2 + 1
        r_awal = r
        for p in sec["rows"]:
            ws.cell(row=r, column=1, value=p["kode_blok"])
            ws.cell(row=r, column=2, value=p["petak"])
            for m in range(1, 13):
                cb = C_BLN0 + (m - 1) * 2
                ws.cell(row=r, column=cb,     value=p["batang"][m] or None).number_format = nf
                ws.cell(row=r, column=cb + 1,
                        value=round(p["bulan"][m], 2) or None).number_format = vf
            for off, kriteria, fill in ((0, ba - 1, f_lalu), (2, ba, f_ini),
                                        (4, f'"<="&{ba}', f_sd)):
                for j, (jenis, fmt) in enumerate((("Btg", nf), ("m3", vf))):
                    cc = ws.cell(row=r, column=C_RING + off + j,
                                 value=_sumifs(r, kriteria, jenis))
                    cc.number_format = fmt; cc.fill = fill
            for i in range(1, NC + 1):
                ws.cell(row=r, column=i).border = brd
            r += 1
        r_akhir = r - 1

        # baris TOTAL: bulan = SUM kolom di atasnya, ringkasan = SUMIFS
        ws.cell(row=r, column=1, value="TOTAL")
        for m in range(1, 13):
            for off, fmt in ((0, nf), (1, vf)):
                col = C_BLN0 + (m - 1) * 2 + off
                cl  = gcl(col)
                cc  = ws.cell(row=r, column=col,
                              value=(f"=SUM({cl}{r_awal}:{cl}{r_akhir})"
                                     if sec["rows"] else 0))
                cc.number_format = fmt
        for off, kriteria in ((0, ba - 1), (2, ba), (4, f'"<="&{ba}')):
            for j, (jenis, fmt) in enumerate((("Btg", nf), ("m3", vf))):
                cc = ws.cell(row=r, column=C_RING + off + j,
                             value=_sumifs(r, kriteria, jenis))
                cc.number_format = fmt
        for i in range(1, NC + 1):
            cc = ws.cell(row=r, column=i)
            cc.fill = tfill; cc.font = Font(name="DIN Light", bold=True, size=9); cc.border = brd
        return r + 2

    peng, lhp = data["pengukuran"], data["lhp"]
    nxt = _section(f"A1. REALISASI PENGUKURAN — Ø ≥ 20 cm — {tahun}",  peng["k20"],   6)
    nxt = _section(f"A2. REALISASI PENGUKURAN — Ø 10-19 cm — {tahun}", peng["k1019"], nxt)
    nxt = _section(f"B1. REALISASI LHP — Ø ≥ 20 cm — {tahun}",         lhp["k20"],    nxt)
    _section(f"B2. REALISASI LHP — Ø 10-19 cm — {tahun}",              lhp["k1019"],  nxt)

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 10
    for i in range(C_BLN0, NC + 1):
        ws.column_dimensions[gcl(i)].width = 7 if (i - C_BLN0) % 2 == 0 else 10
    ws.freeze_panes = ws.cell(row=1, column=C_BLN0)

    ws.page_setup.paperSize   = 9
    ws.page_setup.fitToPage   = True
    # fitToWidth baru berlaku bila fitToPage aktif
    # A4, pas selebar kertas, sampai baris terakhir, kepala diulang
    cetak_penuh(ws)

    seragamkan_font(wb)          # semua sel memakai DIN Light
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

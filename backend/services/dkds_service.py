"""
services/dkds_service.py
DKDS Kayu Olahan — DOKUMEN TERSENDIRI (bukan turunan penjualan).

Struktur: t_dkds (header) + t_dkds_item (rincian produk).
Cakupan 3 jenis produk: gergajian, serpih, chipper.

Mutasi Kayu Olahan (LMKO) mengikuti pola LMKB:
    Saldo Awal + Produksi (masuk) − DKDS (keluar) = Saldo Akhir
"""
import io
import calendar
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter as _gcl

from database import query
from utils.industri import INDUSTRI_NAMA

JENIS_LABEL = {"gergajian": "Kayu Gergajian", "serpih": "Kayu Serpih",
               "chipper": "Kayu Chipper"}
JENIS_URUT = ["gergajian", "serpih", "chipper"]

NAVY, TOT = "1E3A5F", "E0F2F1"
FV, FT = "#,##0.0000", "#,##0.00"
_S = Side(style="thin", color="000000")
BRD = Border(left=_S, right=_S, top=_S, bottom=_S)


def _c(ws, r, col, v=None, bold=False, size=10, h="left", fill=None, fmt=None,
       color="000000", wrap=False, border=True):
    cell = ws.cell(row=r, column=col, value=v)
    cell.font = Font(name="DIN Light", bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical="center", wrap_text=wrap)
    if fill: cell.fill = PatternFill("solid", fgColor=fill)
    if fmt:  cell.number_format = fmt
    if border: cell.border = BRD
    return cell


def _period(tahun, bulan):
    last = calendar.monthrange(tahun, bulan)[1]
    return "%d-%02d-01" % (tahun, bulan), "%d-%02d-%02d" % (tahun, bulan, last)


def hitung_volume_gergajian(tebal_cm, lebar_cm, panjang_m, keping):
    """Volume kayu gergajian = (T/100) x (L/100) x P x jumlah keping."""
    try:
        t, l = float(tebal_cm or 0), float(lebar_cm or 0)
        p, k = float(panjang_m or 0), int(keping or 0)
    except (TypeError, ValueError):
        return 0.0
    if t <= 0 or l <= 0 or p <= 0 or k <= 0:
        return 0.0
    return round(t / 100 * l / 100 * p * k, 4)


# =================================================================
# CRUD DKDS
# =================================================================

def list_dkds(tahun=None, bulan=None, tpk=None):
    """Daftar dokumen DKDS beserta rekap itemnya (opsional: satu TPK saja)."""
    w, p = ["d.industri_nama=%s"], [INDUSTRI_NAMA]
    if tpk:
        w.append("d.kode_tpk=%s"); p.append(tpk)
    if tahun:
        w.append("EXTRACT(YEAR FROM d.tanggal)=%s"); p.append(int(tahun))
    if bulan:
        w.append("EXTRACT(MONTH FROM d.tanggal)=%s"); p.append(int(bulan))
    sql = """
        SELECT d.id, d.no_dkds, d.tanggal, d.penerima, d.tujuan, d.alat_angkut,
               d.jenis_kendaraan, d.no_skshhk, d.keterangan, d.kode_tpk,
               COUNT(i.id)::int AS n_item,
               COALESCE(STRING_AGG(DISTINCT i.jenis_produksi, ', '), '') AS jenis,
               ROUND(COALESCE(SUM(i.volume_m3),0)::numeric,4)::float AS volume_m3,
               ROUND(COALESCE(SUM(i.berat_ton),0)::numeric,4)::float AS berat_ton,
               COALESCE(SUM(i.jumlah_keping),0)::int AS keping
        FROM t_dkds d
        LEFT JOIN t_dkds_item i ON i.dkds_id = d.id
        WHERE """ + " AND ".join(w) + """
        GROUP BY d.id
        ORDER BY d.tanggal DESC, d.id DESC
    """
    return query(sql, p) or []


def detail_dkds(dkds_id):
    """Header + item satu DKDS."""
    head = query("""
        SELECT * FROM t_dkds WHERE id=%s AND industri_nama=%s
    """, [dkds_id, INDUSTRI_NAMA], one=True)
    if not head:
        return None
    items = query("""
        SELECT id, jenis_produksi, kelompok_jenis, jenis_kayu, tebal_cm, lebar_cm,
               panjang_m, jumlah_keping, volume_m3, berat_ton, keterangan
        FROM t_dkds_item WHERE dkds_id=%s ORDER BY jenis_produksi, id
    """, [dkds_id]) or []
    return {"header": head, "items": items}


def stok_olahan(jenis=None, tpk=None):
    """Stok produk olahan siap kirim = produksi − DKDS keluar, per jenis+kelompok.

    Bila `tpk` diisi, hanya stok di TPK itu: produksi yang dicatat di TPK
    tersebut dikurangi DKDS yang dikirim dari TPK tersebut.
    """
    wp, pp = "", [INDUSTRI_NAMA]
    if jenis:
        wp = "AND p.jenis_produksi=%s"; pp.append(jenis)
    if tpk:
        wp += " AND p.kode_tpk=%s"; pp.append(tpk)
    prod = query(f"""
        SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id=h.produksi_id
        WHERE h.industri_nama=%s {wp} GROUP BY 1,2
    """, pp) or []
    wk, pk = "", [INDUSTRI_NAMA]
    if jenis:
        wk = "AND i.jenis_produksi=%s"; pk.append(jenis)
    if tpk:
        wk += " AND d.kode_tpk=%s"; pk.append(tpk)
    keluar = query(f"""
        SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(i.volume_m3),0)::float AS v
        FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
        WHERE i.industri_nama=%s {wk} GROUP BY 1,2
    """, pk) or []
    pm = {(r["jenis"], r["kel"]): r["v"] or 0.0 for r in prod}
    km = {(r["jenis"], r["kel"]): r["v"] or 0.0 for r in keluar}
    out = {}
    for key in set(pm) | set(km):
        j, k = key
        out.setdefault(j, {"per_kelompok": {}, "total": 0.0})
        sisa = round(pm.get(key, 0.0) - km.get(key, 0.0), 4)
        if k != "-":
            out[j]["per_kelompok"][k] = sisa
        out[j]["total"] = round(out[j]["total"] + sisa, 4)
    return out


# =================================================================
# Excel DKDS
# =================================================================

def build_dkds_xlsx(d) -> bytes:
    """Excel dokumen DKDS: kop, identitas, rincian item per jenis produk, TOTAL rumus."""
    head, items = d["header"], d["items"]
    wb = Workbook(); ws = wb.active; ws.title = "DKDS"
    ws.sheet_view.showGridLines = False
    NC = 10

    _c(ws, 1, 1, "DAFTAR KAYU DALAM SKSHHK (DKDS) - KAYU OLAHAN",
       bold=True, size=13, h="center", color=NAVY, border=False)
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=NC)
    _c(ws, 2, 1, INDUSTRI_NAMA, size=10, h="center", border=False)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=NC)

    angkut = " / ".join(x for x in [head.get("jenis_kendaraan"), head.get("alat_angkut")] if x)
    info = [("No. DKDS", head.get("no_dkds") or "-"),
            ("Tanggal", str(head.get("tanggal") or "-")),
            ("No. SKSHHK", head.get("no_skshhk") or "-"),
            ("Penerima", head.get("penerima") or "-"),
            ("Tujuan", head.get("tujuan") or "-"),
            ("Alat Angkut", angkut or "-")]
    r = 4
    for k, v in info:
        _c(ws, r, 1, k, bold=True, size=9, border=False)
        _c(ws, r, 3, ": " + str(v), size=9, border=False)
        r += 1

    r += 1
    head_row = ["No", "Jenis Produk", "Kelompok Jenis", "Jenis Kayu",
                "Tebal (cm)", "Lebar (cm)", "Panjang (m)", "Jml Keping",
                "Volume (m3)", "Berat (ton)"]
    for i, hh in enumerate(head_row, 1):
        _c(ws, r, i, hh, bold=True, size=9, h="center", fill=NAVY, color="FFFFFF", wrap=True)
    ws.row_dimensions[r].height = 30
    r += 1
    first = r
    for i, x in enumerate(items, 1):
        _c(ws, r, 1, i, h="center", size=9)
        _c(ws, r, 2, JENIS_LABEL.get(x["jenis_produksi"], x["jenis_produksi"]), size=9)
        _c(ws, r, 3, x.get("kelompok_jenis") or "-", size=9)
        _c(ws, r, 4, x.get("jenis_kayu") or "-", size=9)
        for col, key in ((5, "tebal_cm"), (6, "lebar_cm"), (7, "panjang_m")):
            v = x.get(key)
            _c(ws, r, col, float(v) if v is not None else None, h="right", fmt=FT, size=9)
        _c(ws, r, 8, int(x["jumlah_keping"]) if x.get("jumlah_keping") is not None else None,
           h="right", fmt="#,##0", size=9)
        _c(ws, r, 9, float(x.get("volume_m3") or 0), h="right", fmt=FV, size=9)
        _c(ws, r, 10, float(x["berat_ton"]) if x.get("berat_ton") is not None else None,
           h="right", fmt=FT, size=9)
        r += 1
    _c(ws, r, 1, "TOTAL", bold=True, size=9, h="center", fill=TOT)
    for col in (2, 3, 4, 5, 6, 7):
        _c(ws, r, col, None, fill=TOT)
    for col, fmt in ((8, "#,##0"), (9, FV), (10, FT)):
        L = _gcl(col)
        _c(ws, r, col, ("=SUM(%s%d:%s%d)" % (L, first, L, r - 1)) if r > first else 0,
           bold=True, h="right", fmt=fmt, fill=TOT, size=9)

    r += 3
    _c(ws, r, 8, "Dibuat Oleh,", size=9, h="center", border=False)
    _c(ws, r + 4, 8, "( ______________________ )", size=9, h="center", border=False)

    for i, wd in enumerate([5, 18, 15, 16, 11, 11, 12, 11, 14, 12], 1):
        ws.column_dimensions[_gcl(i)].width = wd
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()


# =================================================================
# Mutasi Kayu Olahan (LMKO) — pengurangan = DKDS
# =================================================================

def hitung_mutasi_olahan(tahun, bulan, tpk=None):
    first, last = _period(tahun, bulan)
    # opsional: hanya mutasi di satu TPK
    tp = " AND p.kode_tpk=%s" if tpk else ""
    td = " AND d.kode_tpk=%s" if tpk else ""
    xt = [tpk] if tpk else []
    q_prod = """
        SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS vol,
               COALESCE(SUM(h.berat_ton),0)::float AS berat
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id=h.produksi_id
        WHERE h.industri_nama=%s AND """
    q_dkds = """
        SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(i.volume_m3),0)::float AS vol,
               COALESCE(SUM(i.berat_ton),0)::float AS berat,
               COUNT(DISTINCT d.id)::int AS n_dkds
        FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
        WHERE i.industri_nama=%s AND """

    prod_awal = query(q_prod + "p.tanggal < %s" + tp + " GROUP BY 1,2",
                      [INDUSTRI_NAMA, first] + xt) or []
    # catatan saldo awal masuk saldo, bukan produksi bulan berjalan
    prod_bln  = query(q_prod + "NOT p.saldo_awal AND p.tanggal BETWEEN %s AND %s" + tp
                      + " GROUP BY 1,2", [INDUSTRI_NAMA, first, last] + xt) or []
    dkds_awal = query(q_dkds + "d.tanggal < %s" + td + " GROUP BY 1,2",
                      [INDUSTRI_NAMA, first] + xt) or []
    dkds_bln  = query(q_dkds + "d.tanggal BETWEEN %s AND %s" + td + " GROUP BY 1,2",
                      [INDUSTRI_NAMA, first, last] + xt) or []

    def _m(rows):
        return {(r["jenis"], r["kel"]): r for r in rows}
    pa, ka, pb, kb = _m(prod_awal), _m(dkds_awal), _m(prod_bln), _m(dkds_bln)
    keys = sorted(set(pa) | set(ka) | set(pb) | set(kb),
                  key=lambda k: (JENIS_URUT.index(k[0]) if k[0] in JENIS_URUT else 9, k[1]))

    baris, tot = [], {"awal": 0.0, "masuk": 0.0, "keluar": 0.0, "akhir": 0.0}
    for jenis, kel in keys:
        awal = round((pa.get((jenis, kel), {}).get("vol", 0) or 0)
                     - (ka.get((jenis, kel), {}).get("vol", 0) or 0), 4)
        masuk = round(pb.get((jenis, kel), {}).get("vol", 0) or 0, 4)
        keluar = round(kb.get((jenis, kel), {}).get("vol", 0) or 0, 4)
        baris.append({"jenis": jenis, "jenis_label": JENIS_LABEL.get(jenis, jenis),
                      "kelompok": kel, "saldo_awal": awal, "masuk": masuk,
                      "keluar": keluar, "saldo_akhir": round(awal + masuk - keluar, 4),
                      "berat_masuk": round(pb.get((jenis, kel), {}).get("berat", 0) or 0, 4),
                      "berat_keluar": round(kb.get((jenis, kel), {}).get("berat", 0) or 0, 4),
                      "n_dkds": kb.get((jenis, kel), {}).get("n_dkds", 0) or 0})
        tot["awal"] += awal; tot["masuk"] += masuk
        tot["keluar"] += keluar; tot["akhir"] += awal + masuk - keluar
    return {"tahun": tahun, "bulan": bulan, "tpk": tpk, "rows": baris,
            "total": {k: round(v, 4) for k, v in tot.items()}}


def build_mutasi_xlsx(data) -> bytes:
    BLN = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
           "Agustus", "September", "Oktober", "November", "Desember"]
    wb = Workbook(); ws = wb.active; ws.title = "Mutasi Kayu Olahan"
    ws.sheet_view.showGridLines = False
    NC = 8
    _c(ws, 1, 1, "LAPORAN MUTASI KAYU OLAHAN (LMKO)", bold=True, size=13,
       h="center", color=NAVY, border=False)
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=NC)
    _c(ws, 2, 1, "%s - Periode %s %d" % (INDUSTRI_NAMA, BLN[data["bulan"]], data["tahun"]),
       size=10, h="center", border=False)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=NC)

    r = 4
    head = ["No", "Jenis Produk", "Kelompok Jenis", "Saldo Awal (m3)",
            "Penambahan / Produksi (m3)", "Pengurangan / DKDS (m3)",
            "Saldo Akhir (m3)", "Jml DKDS"]
    for i, hh in enumerate(head, 1):
        _c(ws, r, i, hh, bold=True, size=9, h="center", fill=NAVY, color="FFFFFF", wrap=True)
    ws.row_dimensions[r].height = 30
    r += 1
    first = r
    for i, x in enumerate(data["rows"], 1):
        _c(ws, r, 1, i, h="center", size=9)
        _c(ws, r, 2, x["jenis_label"], size=9)
        _c(ws, r, 3, x["kelompok"], size=9)
        _c(ws, r, 4, x["saldo_awal"], h="right", fmt=FV, size=9)
        _c(ws, r, 5, x["masuk"], h="right", fmt=FV, size=9)
        _c(ws, r, 6, x["keluar"], h="right", fmt=FV, size=9)
        # Saldo akhir = RUMUS (awal + masuk - keluar), pola sama dengan LMKB.
        _c(ws, r, 7, "=D%d+E%d-F%d" % (r, r, r), h="right", fmt=FV, size=9, bold=True)
        _c(ws, r, 8, x["n_dkds"], h="right", fmt="#,##0", size=9)
        r += 1
    _c(ws, r, 1, "TOTAL", bold=True, size=9, h="center", fill=TOT)
    for col in (2, 3):
        _c(ws, r, col, None, fill=TOT)
    for col in (4, 5, 6, 7, 8):
        L = _gcl(col)
        _c(ws, r, col, ("=SUM(%s%d:%s%d)" % (L, first, L, r - 1)) if r > first else 0,
           bold=True, h="right", fmt=(FV if col < 8 else "#,##0"), fill=TOT, size=9)

    for i, wd in enumerate([5, 20, 16, 16, 20, 20, 16, 11], 1):
        ws.column_dimensions[_gcl(i)].width = wd
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()

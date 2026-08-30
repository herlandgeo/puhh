"""
services/dkds_service.py
DKDS Kayu Olahan (Daftar Kayu Dalam SKSHHK - produk olahan) + Mutasi Kayu Olahan.

Cakupan 3 jenis produk: gergajian, serpih, chipper.
Layout & istilah diselaraskan dengan LMKB (Saldo Awal / Penambahan / Pengurangan /
Saldo Akhir) agar mudah direkonsiliasi dengan laporan kayu bulat.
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
TANPA_DKDS = "(Tanpa No. DKDS)"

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


# =================================================================
# DKDS - daftar dokumen & detail
# =================================================================

def list_dkds(tahun=None, bulan=None):
    """Daftar DKDS (dikelompokkan per no_dkds). Baris penjualan tanpa no_dkds
    dikumpulkan sebagai TANPA_DKDS agar tetap terlihat & bisa dilengkapi."""
    w, p = ["industri_nama=%s"], [INDUSTRI_NAMA]
    if tahun:
        w.append("EXTRACT(YEAR FROM tanggal)=%s"); p.append(int(tahun))
    if bulan:
        w.append("EXTRACT(MONTH FROM tanggal)=%s"); p.append(int(bulan))
    sql = """
        SELECT COALESCE(NULLIF(TRIM(no_dkds),''), %s) AS no_dkds,
               MIN(tanggal) AS tanggal,
               STRING_AGG(DISTINCT pembeli, ', ') AS pembeli,
               STRING_AGG(DISTINCT jenis_produksi, ', ') AS jenis,
               COUNT(*)::int AS n_item,
               ROUND(SUM(volume_m3)::numeric,4)::float AS volume_m3,
               ROUND(SUM(COALESCE(berat_ton,0))::numeric,4)::float AS berat_ton,
               ROUND(SUM(COALESCE(nilai,0))::numeric,2)::float AS nilai
        FROM t_penjualan_olahan
        WHERE """ + " AND ".join(w) + """
        GROUP BY 1 ORDER BY MIN(tanggal) DESC, 1
    """
    return query(sql, [TANPA_DKDS] + p) or []


def detail_dkds(no_dkds):
    """Item satu dokumen DKDS (bisa memuat gergajian, serpih, chipper sekaligus)."""
    if (no_dkds or "").strip() == TANPA_DKDS:
        cond, p = "COALESCE(NULLIF(TRIM(no_dkds),''),'') = ''", [INDUSTRI_NAMA]
    else:
        cond, p = "TRIM(no_dkds) = %s", [INDUSTRI_NAMA, (no_dkds or "").strip()]
    sql = """
        SELECT id, tanggal, jenis_produksi, kelompok_jenis, pembeli, kode_pembeli,
               no_dokumen, no_dkds, volume_m3, berat_ton, harga_satuan, nilai,
               tujuan_bongkar, alamat_bongkar, alat_angkut, jenis_kendaraan, keterangan
        FROM t_penjualan_olahan
        WHERE industri_nama=%s AND """ + cond + """
        ORDER BY jenis_produksi, id
    """
    return query(sql, p) or []


def build_dkds_xlsx(no_dkds, rows) -> bytes:
    """Excel DKDS: kop, identitas dokumen, tabel item per jenis produk, total (rumus)."""
    wb = Workbook(); ws = wb.active; ws.title = "DKDS"
    ws.sheet_view.showGridLines = False
    NC = 9
    h0 = rows[0] if rows else {}

    _c(ws, 1, 1, "DAFTAR KAYU DALAM SKSHHK (DKDS) - KAYU OLAHAN",
       bold=True, size=13, h="center", color=NAVY, border=False)
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=NC)
    _c(ws, 2, 1, INDUSTRI_NAMA, size=10, h="center", border=False)
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=NC)

    angkut = " / ".join(x for x in [h0.get("jenis_kendaraan"), h0.get("alat_angkut")] if x)
    info = [("No. DKDS", no_dkds), ("Tanggal", str(h0.get("tanggal") or "-")),
            ("Pembeli / Penerima", h0.get("pembeli") or "-"),
            ("Tujuan Bongkar", h0.get("tujuan_bongkar") or "-"),
            ("Alat Angkut", angkut or "-")]
    r = 4
    for k, v in info:
        _c(ws, r, 1, k, bold=True, size=9, border=False)
        _c(ws, r, 3, ": " + str(v), size=9, border=False)
        r += 1

    r += 1
    head = ["No", "Jenis Produk", "Kelompok Jenis", "Keterangan / Ukuran",
            "Volume (m3)", "Berat (ton)", "Harga (Rp)", "Nilai (Rp)", "No. Dokumen"]
    for i, hh in enumerate(head, 1):
        _c(ws, r, i, hh, bold=True, size=9, h="center", fill=NAVY, color="FFFFFF", wrap=True)
    ws.row_dimensions[r].height = 28
    r += 1
    first = r
    for i, x in enumerate(rows, 1):
        _c(ws, r, 1, i, h="center", size=9)
        _c(ws, r, 2, JENIS_LABEL.get(x["jenis_produksi"], x["jenis_produksi"]), size=9)
        _c(ws, r, 3, x.get("kelompok_jenis") or "-", size=9)
        _c(ws, r, 4, x.get("keterangan") or "-", size=9)
        _c(ws, r, 5, float(x.get("volume_m3") or 0), h="right", fmt=FV, size=9)
        _c(ws, r, 6, float(x["berat_ton"]) if x.get("berat_ton") is not None else None,
           h="right", fmt=FT, size=9)
        _c(ws, r, 7, float(x["harga_satuan"]) if x.get("harga_satuan") is not None else None,
           h="right", fmt="#,##0", size=9)
        _c(ws, r, 8, float(x["nilai"]) if x.get("nilai") is not None else None,
           h="right", fmt="#,##0", size=9)
        _c(ws, r, 9, x.get("no_dokumen") or "-", size=9)
        r += 1
    _c(ws, r, 1, "TOTAL", bold=True, size=9, h="center", fill=TOT)
    for col in (2, 3, 4, 9):
        _c(ws, r, col, None, fill=TOT)
    for col, fmt in ((5, FV), (6, FT), (7, "#,##0"), (8, "#,##0")):
        L = _gcl(col)
        _c(ws, r, col, ("=SUM(%s%d:%s%d)" % (L, first, L, r - 1)) if r > first else 0,
           bold=True, h="right", fmt=fmt, fill=TOT, size=9)

    r += 3
    _c(ws, r, 7, "Dibuat Oleh,", size=9, h="center", border=False)
    _c(ws, r + 4, 7, "( ______________________ )", size=9, h="center", border=False)

    for i, wd in enumerate([5, 18, 16, 30, 14, 12, 14, 16, 20], 1):
        ws.column_dimensions[_gcl(i)].width = wd
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return buf.getvalue()


# =================================================================
# Mutasi Kayu Olahan (selaras LMKB)
# =================================================================

def hitung_mutasi_olahan(tahun, bulan):
    """Saldo Awal + Produksi (masuk) - DKDS/penjualan (keluar) = Saldo Akhir,
    per jenis produk x kelompok jenis. Pola sama dengan LMKB kayu bulat."""
    first, last = _period(tahun, bulan)
    q_prod = """
        SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS vol,
               COALESCE(SUM(h.berat_ton),0)::float AS berat
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id=h.produksi_id
        WHERE h.industri_nama=%s AND """
    prod_awal = query(q_prod + "p.tanggal < %s GROUP BY 1,2", [INDUSTRI_NAMA, first]) or []
    prod_bln  = query(q_prod + "p.tanggal BETWEEN %s AND %s GROUP BY 1,2",
                      [INDUSTRI_NAMA, first, last]) or []
    jual_awal = query("""
        SELECT jenis_produksi AS jenis, COALESCE(kelompok_jenis,'-') AS kel,
               COALESCE(SUM(volume_m3),0)::float AS vol,
               COALESCE(SUM(berat_ton),0)::float AS berat
        FROM t_penjualan_olahan WHERE industri_nama=%s AND tanggal < %s GROUP BY 1,2
    """, [INDUSTRI_NAMA, first]) or []
    jual_bln = query("""
        SELECT jenis_produksi AS jenis, COALESCE(kelompok_jenis,'-') AS kel,
               COALESCE(SUM(volume_m3),0)::float AS vol,
               COALESCE(SUM(berat_ton),0)::float AS berat,
               COUNT(DISTINCT NULLIF(TRIM(no_dkds),''))::int AS n_dkds
        FROM t_penjualan_olahan
        WHERE industri_nama=%s AND tanggal BETWEEN %s AND %s GROUP BY 1,2
    """, [INDUSTRI_NAMA, first, last]) or []

    def _m(rows):
        return {(r["jenis"], r["kel"]): r for r in rows}
    pa, ja, pb, jb = _m(prod_awal), _m(jual_awal), _m(prod_bln), _m(jual_bln)
    keys = sorted(set(pa) | set(ja) | set(pb) | set(jb),
                  key=lambda k: (JENIS_URUT.index(k[0]) if k[0] in JENIS_URUT else 9, k[1]))

    baris, tot = [], {"awal": 0.0, "masuk": 0.0, "keluar": 0.0, "akhir": 0.0}
    for jenis, kel in keys:
        awal = round((pa.get((jenis, kel), {}).get("vol", 0) or 0)
                     - (ja.get((jenis, kel), {}).get("vol", 0) or 0), 4)
        masuk = round(pb.get((jenis, kel), {}).get("vol", 0) or 0, 4)
        keluar = round(jb.get((jenis, kel), {}).get("vol", 0) or 0, 4)
        baris.append({"jenis": jenis, "jenis_label": JENIS_LABEL.get(jenis, jenis),
                      "kelompok": kel, "saldo_awal": awal, "masuk": masuk,
                      "keluar": keluar, "saldo_akhir": round(awal + masuk - keluar, 4),
                      "berat_masuk": round(pb.get((jenis, kel), {}).get("berat", 0) or 0, 4),
                      "berat_keluar": round(jb.get((jenis, kel), {}).get("berat", 0) or 0, 4),
                      "n_dkds": jb.get((jenis, kel), {}).get("n_dkds", 0) or 0})
        tot["awal"] += awal; tot["masuk"] += masuk
        tot["keluar"] += keluar; tot["akhir"] += awal + masuk - keluar
    return {"tahun": tahun, "bulan": bulan, "rows": baris,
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

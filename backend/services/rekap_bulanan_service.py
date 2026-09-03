"""
services/rekap_bulanan_service.py
Rekap Penjualan & Stok Kayu Bulanan (8 sheet) - meniru format
"Laporan Penjualan & Stok Kayu (Bulan X 20YY).xlsx".

Param: tahun, bulan, ttd_id (opsional, m_petugas).

Sheet:
  Tabel_1  Rekap per buyer + stok akhir
  Tabel_2  Per kelas diameter × kelompok jenis (vol jual + stok)
  Tabel_3  Tahun penjualan (industri vs eksternal) × kelompok jenis
  Tabel_4  Per buyer × PO/Kontrak (vol jual, stok, PO, sisa)
  Tabel_5  Stok per jenis × kelas diameter (matrix)
  Tabel_6  Tahun produksi (RKT) × kelompok jenis (industri/jual/stok)
  Tabel_7  Produksi Pengukuran vs LHP RKT terbaru
  Tabel_8  Stapel Meter per buyer × PO
"""
import io
import re
import calendar
import datetime
from collections import defaultdict, OrderedDict
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from database import query

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

# Kelas diameter untuk stok (≥20 cm, KBK 10-19 dikecualikan dari rekap stok)
KELAS_STOK = ["20-29 cm", "30-39 cm", "40-49 cm", "50-59 cm", "60 cm Up"]
# Kelas untuk penjualan (termasuk KBK 10-19 agar total cocok Tabel_1)
KELAS_JUAL = ["10-19 cm"] + KELAS_STOK
KELAS_LBL  = {"10-19 cm": "10-19", "20-29 cm": "20-29", "30-39 cm": "30-39",
              "40-49 cm": "40-49", "50-59 cm": "50-59", "60 cm Up": "60 cm Up"}

from utils.industri import INDUSTRI_KEYWORDS, is_industri as _is_industri_shared

# ── Color palette ──────────────────────────────────────────
C_NAVY   = "1E3A5F"
C_BLUE   = "2D6A9F"
C_GRP    = "D6E4F0"
C_TOT    = "B8D4E8"
C_HEAD   = "E8EEF7"


def _norm_kelompok(k):
    k = (k or "").strip().lower()
    if "meranti" in k: return "Meranti"
    return "RC"


def _kelompok_label(k):
    return "Rimba Campuran" if k == "RC" else "Meranti"


def _is_industri(pembeli):
    return _is_industri_shared(pembeli)


def _tahun_from_blok(kode_blok):
    """Ekstrak tahun (4 digit) dari kode_blok. Mis. 'THPB-KUKAR-RKT 2025' → '2025'."""
    if not kode_blok:
        return ""
    m = re.search(r"(\d{4})\s*$", str(kode_blok))
    return m.group(1) if m else ""


def _prod_tahun(r):
    """Tahun produksi LHP (tahun tanggal_lhp). Fallback: tahun_rkt → tahun dari kode_blok.

    Catatan: blok carry-over (RKT-CO YYYY) diproduksi di tahun berikutnya, jadi
    pengelompokan WAJIB pakai tahun produksi (tanggal_lhp), bukan tahun RKT pada
    kode_blok. Mis. 'THPB-KUKAR-RKT-CO 2025' yang di-LHP April 2026 → tahun 2026.
    """
    py = r.get("prod_tahun")
    if py:
        return str(int(py))
    return str(r.get("tahun_rkt") or _tahun_from_blok(r.get("kode_blok")) or "Lainnya")


def _norm_buyer(s):
    """Normalisasi label buyer untuk dedup case-insensitive."""
    return " ".join((s or "").strip().split()).title()


def _last_day(tahun, bulan):
    return calendar.monthrange(tahun, bulan)[1]


def _thin(color="8EAFD0"):
    s = Side(style="thin", color=color)
    return Border(left=s, right=s, top=s, bottom=s)


def _font(bold=False, size=10, color="000000", name="DIN Light"):
    return Font(bold=bold, size=size, color=color, name=name)


def _cell(ws, r, c, val=None, bold=False, size=10, color="000000",
          h="left", v="center", fill=None, fmt=None, border=True, wrap=False):
    cell = ws.cell(row=r, column=c, value=val)
    cell.font      = _font(bold=bold, size=size, color=color)
    cell.alignment = Alignment(horizontal=h, vertical=v, wrap_text=wrap)
    if fill:
        cell.fill = PatternFill("solid", fgColor=fill)
    if border:
        cell.border = _thin()
    if fmt:
        cell.number_format = fmt
    return cell


def _merge(ws, r1, c1, r2, c2):
    ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)


def _ttd_block(ws, start_row, col_start, col_end, nama, jabatan):
    """Blok TTD 'Dibuat Oleh, [nama] [jabatan]'."""
    r = start_row + 2
    _merge(ws, r, col_start, r, col_end)
    c = ws.cell(row=r, column=col_start, value="Dibuat Oleh,")
    c.font = _font(size=10); c.alignment = Alignment(horizontal="center")

    r += 5
    _merge(ws, r, col_start, r, col_end)
    c = ws.cell(row=r, column=col_start, value=nama)
    c.font = _font(bold=True, size=10, name="DIN Light")
    c.alignment = Alignment(horizontal="center")
    c.font = Font(name="DIN Light", size=10, bold=True, underline="single")

    r += 1
    _merge(ws, r, col_start, r, col_end)
    c = ws.cell(row=r, column=col_start, value=jabatan)
    c.font = _font(size=10); c.alignment = Alignment(horizontal="center")


# ════════════════════════════════════════════════════════════
# DATA FETCHERS
# ════════════════════════════════════════════════════════════

def _fetch_jual(tahun, bulan):
    """Penjualan kayu batang KUMULATIF s/d akhir bulan - per (pembeli, po, kelompok, kelas)."""
    tgl_akhir = f"{tahun}-{bulan:02d}-{_last_day(tahun, bulan):02d}"
    return query("""
        SELECT
            p.pembeli,
            COALESCE(p.po_perjanjian, '') AS po,
            COALESCE(lb.kelompok_jenis, l.kelompok_jenis) AS kelompok_jenis,
            COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm) AS diam,
            COALESCE(lb.jenis, l.jenis) AS jenis,
            COALESCE(lb.tahun_rkt, l.tahun_rkt) AS tahun_rkt,
            COALESCE(lb.kode_blok, l.kode_blok) AS kode_blok,
            EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, l.tanggal_lhp,
                                       lb.created_at::date, l.created_at::date))::int AS prod_tahun,
            EXTRACT(YEAR FROM p.tanggal_skshhk)::int AS jual_tahun,
            COUNT(*) AS batang,
            ROUND(SUM(p.volume_jual)::numeric, 4) AS volume
        FROM t_penjualan p
        LEFT JOIN t_lhp_batang l  ON l.id_kayu = p.id_kayu AND p.is_bucking = FALSE
        LEFT JOIN t_bucking bk    ON bk.id_potongan = p.id_kayu AND p.is_bucking = TRUE
        LEFT JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE p.tanggal_skshhk <= %s::date
        GROUP BY p.pembeli, p.po_perjanjian,
                 COALESCE(lb.kelompok_jenis, l.kelompok_jenis),
                 COALESCE(bk.diameter_rata_cm, l.diameter_rata_cm),
                 COALESCE(lb.jenis, l.jenis),
                 COALESCE(lb.tahun_rkt, l.tahun_rkt),
                 COALESCE(lb.kode_blok, l.kode_blok),
                 EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, l.tanggal_lhp,
                                            lb.created_at::date, l.created_at::date)),
                 EXTRACT(YEAR FROM p.tanggal_skshhk)
    """, (tgl_akhir,))


def _fetch_stok(tahun, bulan):
    """Stok POINT-IN-TIME per akhir bulan (bukan status saat ini).

    Batang dianggap stok pada tanggal D bila: diproduksi (tanggal_lhp) <= D,
    BELUM terjual per D (tak ada penjualan tanggal_skshhk <= D), dan BELUM dibucking
    per D. Potongan bucking jadi stok bila di-bucking <= D dan belum terjual per D.
    Penting: jangan pakai status_baris/status sekarang - batang yang terjual SETELAH
    bulan D tetap terhitung stok pada bulan D (kalau tidak, stok bulan lalu keliru).
    """
    D = f"{tahun}-{bulan:02d}-{_last_day(tahun, bulan):02d}"
    return query("""
        WITH stok AS (
            SELECT l.kelompok_jenis, l.jenis, l.diameter_rata_cm AS diam,
                   l.tahun_rkt, l.kode_blok,
                   EXTRACT(YEAR FROM COALESCE(l.tanggal_lhp, l.created_at::date))::int AS prod_tahun,
                   l.volume_m3
            FROM t_lhp_batang l
            WHERE l.status_baris <> 'VOID'
              AND COALESCE(l.tanggal_lhp, l.created_at::date) <= %s::date
              AND NOT EXISTS (SELECT 1 FROM t_penjualan p
                              WHERE p.id_kayu = l.id_kayu AND p.is_bucking = FALSE
                                AND p.tanggal_skshhk <= %s::date)
              AND NOT EXISTS (SELECT 1 FROM t_bucking b
                              WHERE b.id_batang_induk = l.id_kayu
                                AND COALESCE(b.tanggal_bucking, l.tanggal_lhp, l.created_at::date) <= %s::date)

            UNION ALL

            SELECT lb.kelompok_jenis, lb.jenis, bk.diameter_rata_cm AS diam,
                   lb.tahun_rkt, lb.kode_blok,
                   EXTRACT(YEAR FROM COALESCE(lb.tanggal_lhp, lb.created_at::date))::int AS prod_tahun,
                   bk.volume_m3
            FROM t_bucking bk
            JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
            WHERE COALESCE(bk.tanggal_bucking, lb.tanggal_lhp, lb.created_at::date) <= %s::date
              AND NOT EXISTS (SELECT 1 FROM t_penjualan p
                              WHERE p.id_kayu = bk.id_potongan AND p.is_bucking = TRUE
                                AND p.tanggal_skshhk <= %s::date)
        )
        SELECT kelompok_jenis, jenis, diam, tahun_rkt, kode_blok, prod_tahun,
               COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 4) AS volume
        FROM stok
        GROUP BY kelompok_jenis, jenis, diam, tahun_rkt, kode_blok, prod_tahun
    """, (D, D, D, D, D))


def _fetch_lhp_rkt(tahun):
    """LHP cumulative untuk RKT tahun ini & CO RKT tahun sebelumnya."""
    return query("""
        SELECT kelompok_jenis, kode_blok,
               COUNT(*) AS batang,
               ROUND(SUM(volume_m3)::numeric, 4) AS volume
        FROM t_lhp_batang
        WHERE status_baris != 'VOID'
          AND (kode_blok ILIKE %s OR kode_blok ILIKE %s)
        GROUP BY kelompok_jenis, kode_blok
    """, (f"%RKT {tahun}", f"%RKT-CO {tahun-1}"))


def _fetch_pengukuran_rkt(tahun):
    """Pengukuran cumulative untuk RKT tahun ini & CO tahun sebelumnya."""
    return query("""
        SELECT kelompok_jenis, kode_blok,
               COUNT(*) AS batang,
               ROUND(SUM(volume_m3)::numeric, 4) AS volume
        FROM t_lhc_pengukuran
        WHERE kode_blok ILIKE %s OR kode_blok ILIKE %s
        GROUP BY kelompok_jenis, kode_blok
    """, (f"%RKT {tahun}", f"%RKT-CO {tahun-1}"))


def _fetch_po_list(tahun=None, bulan=None):
    """PO/Kontrak yang SUDAH ada (dientri) s/d akhir bulan laporan.

    Filter created_at <= akhir bulan supaya laporan bulan lalu tak menghitung PO
    yang baru dientri belakangan (mis. PO Juni tak boleh memuat PO yang diinput Juli).
    """
    where, params = "1=1", []
    if tahun and bulan:
        akhir = f"{tahun}-{bulan:02d}-{_last_day(tahun, bulan):02d}"
        where = "p.created_at::date <= %s::date"; params = [akhir]
    return query(f"""
        SELECT c.nama_customer,
               p.no_po_kontrak,
               COALESCE(p.volume_meranti_m3, 0) AS po_meranti,
               COALESCE(p.volume_rc_m3, 0)      AS po_rc,
               COALESCE(p.volume_stapel_meranti_m3, 0) AS po_stapel_meranti,
               COALESCE(p.volume_stapel_rc_m3, 0)      AS po_stapel_rc
        FROM m_customer_po p
        JOIN m_customer c ON c.id = p.id_customer
        WHERE {where}
        ORDER BY c.nama_customer, p.no_po_kontrak
    """, params) or []


def _fetch_stapel_jual(tahun, bulan):
    """Penjualan stapel KUMULATIF s/d akhir bulan per CUSTOMER × PO.

    Group pakai m_customer (id_customer), BUKAN field bebas `tujuan` - `tujuan`
    sering salah ketik / tidak konsisten sehingga 1 customer terpecah banyak baris.
    """
    tgl_akhir = f"{tahun}-{bulan:02d}-{_last_day(tahun, bulan):02d}"
    return query("""
        SELECT COALESCE(c.nama_customer, ps.tujuan, '(Tanpa Buyer)') AS pembeli,
               COALESCE(ps.no_po, '') AS po,
               ps.jenis,
               ROUND(SUM(ps.volume)::numeric, 4) AS volume
        FROM t_penjualan_stapel ps
        LEFT JOIN m_customer c ON c.id = ps.id_customer
        WHERE ps.tanggal <= %s::date
        GROUP BY COALESCE(c.nama_customer, ps.tujuan, '(Tanpa Buyer)'), ps.no_po, ps.jenis
        ORDER BY pembeli, po, jenis
    """, (tgl_akhir,)) or []


def _fetch_stapel_lhp(tahun, bulan):
    """Total LHP stapel (GROSS, sebelum dikurangi jual) s/d akhir bulan, per kelompok.

    Sumber t_stapel_meter_lhp (SUDAH masuk LHP), BUKAN t_stapel_meter (pengukuran
    lapangan). Tabel ini tak punya kolom jenis → semua volume diperlakukan RC
    (data existing seluruhnya RC). Stok bersih dihitung di sheet = LHP − jual.
    """
    tgl_akhir = f"{tahun}-{bulan:02d}-{_last_day(tahun, bulan):02d}"
    masuk = query("""
        SELECT ROUND(SUM(total_volume)::numeric, 4) AS volume
        FROM t_stapel_meter_lhp
        WHERE tanggal <= %s::date
    """, (tgl_akhir,), one=True)
    return {"Meranti": 0.0, "RC": float((masuk or {}).get("volume") or 0)}


# ════════════════════════════════════════════════════════════
# SHEET BUILDERS
# ════════════════════════════════════════════════════════════

def _kelas_dari_diam(d):
    if d is None: return ""
    x = float(d)
    if x <= 19: return "10-19 cm"
    if x <= 29: return "20-29 cm"
    if x <= 39: return "30-39 cm"
    if x <= 49: return "40-49 cm"
    if x <= 59: return "50-59 cm"
    return "60 cm Up"


def _title_row(ws, r, text, ncol):
    _merge(ws, r, 1, r, ncol)
    c = ws.cell(row=r, column=1, value=text)
    c.font      = Font(bold=True, size=12, color=C_NAVY, name="DIN Light")
    c.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[r].height = 22


def _sheet_1_buyer(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_1")
    ws.sheet_view.showGridLines = False

    ws.column_dimensions['A'].width = 38
    ws.column_dimensions['B'].width = 22
    ws.column_dimensions['C'].width = 22

    _title_row(ws, 1, f"Rekap Penjualan & Stok Kayu Bulan {BULAN_ID[bulan]} {tahun}", 3)
    _cell(ws, 2, 1, "Buyer",            bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 2, "Total Volume Jual",bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 3, "Total Stok Akhir", bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 1, "",                 fill=C_NAVY)
    _cell(ws, 3, 2, "(M³)",             bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 3, "(M³)",             bold=True, h="center", fill=C_NAVY, color="FFFFFF")

    # Agregasi per buyer
    buyer_vol = defaultdict(float)
    for r in jual:
        buyer_vol[(r["pembeli"] or "(Tanpa Buyer)")] += float(r["volume"] or 0)

    # Agregasi stok per TAHUN PRODUKSI (tanggal_lhp), bukan tahun RKT kode_blok.
    # Carry-over (prod < tahun laporan) dipecah per tahun produksi; produksi tahun
    # laporan masuk baris "LHP s/d Bulan ...".
    tahun_sekarang = str(tahun)
    stok_carry = defaultdict(float)   # tahun produksi < tahun laporan
    stok_baru  = 0.0                   # tahun produksi == tahun laporan
    total_stok = 0.0
    for r in stok_rows:
        v  = float(r["volume"] or 0)
        th = _prod_tahun(r)
        total_stok += v
        if th == tahun_sekarang:
            stok_baru += v
        else:
            stok_carry[th] += v

    row = 4
    total_jual = 0.0
    for buyer in sorted(buyer_vol.keys()):
        v = round(buyer_vol[buyer], 4)
        total_jual += v
        _cell(ws, row, 1, buyer)
        _cell(ws, row, 2, v, h="right", fmt="#,##0.0000")
        _cell(ws, row, 3, None, h="right")
        row += 1

    # Baris stok carry-over: satu baris per tahun produksi
    for th in sorted(stok_carry.keys()):
        _cell(ws, row, 1, f"Stok Kayu tahun {th}", bold=True)
        _cell(ws, row, 2, None, h="right")
        _cell(ws, row, 3, round(stok_carry[th], 4), h="right", fmt="#,##0.0000")
        row += 1

    _cell(ws, row, 1, f"LHP s/d Bulan {BULAN_ID[bulan]} {tahun}", bold=True)
    _cell(ws, row, 2, None, h="right")
    _cell(ws, row, 3, round(stok_baru, 4), h="right", fmt="#,##0.0000")
    row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, round(total_jual, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, round(total_stok, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")

    _ttd_block(ws, row + 1, 3, 3, ttd_nama, ttd_jabatan)


def _sheet_2_diameter(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_2")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCD", [22, 18, 18, 22]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "Total Penjualan & Stok Kayu Per Kelas Diameter", 4)
    _cell(ws, 2, 1, "Kelas Diameter",      bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 2, "Volume Terjual",      bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 3, "Stok Volume",          bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 4, "Grand Total Volume",  bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    for c in range(1, 5):
        _cell(ws, 3, c, "(M³)" if c > 1 else "", bold=True, h="center", fill=C_NAVY, color="FFFFFF")

    # Agregasi: per (kelompok, kelas) - KBK tidak masuk stok per ref
    jual_agg = defaultdict(float)
    for r in jual:
        kel  = _norm_kelompok(r["kelompok_jenis"])
        kls  = _kelas_dari_diam(r["diam"])
        if not kls: continue
        jual_agg[(kel, kls)] += float(r["volume"] or 0)
    stok_agg = defaultdict(float)
    for r in stok_rows:
        kel  = _norm_kelompok(r["kelompok_jenis"])
        kls  = _kelas_dari_diam(r["diam"])
        if not kls or kls == "10-19 cm": continue
        stok_agg[(kel, kls)] += float(r["volume"] or 0)

    row = 4
    grand_j = grand_s = 0.0
    for kel in ("Meranti", "RC"):
        _cell(ws, row, 1, _kelompok_label(kel), bold=True, fill=C_GRP)
        for c in range(2, 5):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1
        sub_j = sub_s = 0.0
        for kls in KELAS_JUAL:
            jr = jual_agg.get((kel, kls), 0.0)   # raw, untuk akumulasi
            sr = stok_agg.get((kel, kls), 0.0)
            # Kelas 10-19 hanya tampil bila ada penjualan (KBK); stok selalu kosong
            if kls == "10-19 cm" and jr == 0:
                continue
            _cell(ws, row, 1, KELAS_LBL[kls], h="center")
            _cell(ws, row, 2, round(jr, 4), h="right", fmt="#,##0.0000")
            _cell(ws, row, 3, round(sr, 4), h="right", fmt="#,##0.0000")
            _cell(ws, row, 4, round(jr + sr, 4), h="right", fmt="#,##0.0000")
            sub_j += jr; sub_s += sr
            row += 1
        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        _cell(ws, row, 2, round(sub_j, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 3, round(sub_s, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 4, round(sub_j + sub_s, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        grand_j += sub_j; grand_s += sub_s
        row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, round(grand_j, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, round(grand_s, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, round(grand_j + grand_s, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 4, 4, ttd_nama, ttd_jabatan)


def _sheet_3_tahun_jual(wb, jual, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_3")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCD", [22, 18, 18, 22]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "Tahun Penjualan Per Kelompok Jenis", 4)
    _cell(ws, 2, 1, "Tahun",                bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 2, "Volume Industri",      bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 3, "Volume Penjualan",     bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 2, 4, "Grand Total Volume",   bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    for c in range(1, 5):
        _cell(ws, 3, c, "(M³)" if c > 1 else "", bold=True, h="center", fill=C_NAVY, color="FFFFFF")

    # Agregasi: (tahun jual, kelompok) → (industri, penjualan).
    # "Tahun Penjualan" = tahun transaksi (tanggal_skshhk), bukan tahun produksi.
    agg = defaultdict(lambda: {"ind": 0.0, "jual": 0.0})
    for r in jual:
        th  = str(r.get("jual_tahun") or "Lainnya")
        kel = _norm_kelompok(r["kelompok_jenis"])
        v   = float(r["volume"] or 0)
        key = (th, kel)
        if _is_industri(r["pembeli"]):
            agg[key]["ind"]  += v
        else:
            agg[key]["jual"] += v

    tahun_set = sorted({k[0] for k in agg.keys()})
    row = 4
    grand_ind = grand_jual = 0.0
    for th in tahun_set:
        _cell(ws, row, 1, th, bold=True, fill=C_GRP)
        for c in range(2, 5):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1
        sub_ind = sub_jual = 0.0
        for kel in ("Meranti", "RC"):
            ind  = round(agg[(th, kel)]["ind"], 4)
            jl   = round(agg[(th, kel)]["jual"], 4)
            _cell(ws, row, 1, _kelompok_label(kel), h="center")
            _cell(ws, row, 2, ind, h="right", fmt="#,##0.0000")
            _cell(ws, row, 3, jl,  h="right", fmt="#,##0.0000")
            _cell(ws, row, 4, round(ind + jl, 4), h="right", fmt="#,##0.0000")
            sub_ind += ind; sub_jual += jl
            row += 1
        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        _cell(ws, row, 2, round(sub_ind, 4),  bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 3, round(sub_jual, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 4, round(sub_ind + sub_jual, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        grand_ind += sub_ind; grand_jual += sub_jual
        row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, round(grand_ind, 4),  bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, round(grand_jual, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, round(grand_ind + grand_jual, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 4, 4, ttd_nama, ttd_jabatan)


def _sheet_4_buyer_po(wb, jual, stok_rows, po_list, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_4")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEF", [40, 18, 16, 22, 16, 20]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "Total Penjualan, Stok Kayu Berdasarkan PO / Kontrak", 6)
    headers = ["BUYER", "VOLUME PENJUALAN (M³)", "STOK KAYU (M³)",
               "TOTAL VOLUME (M³)", "PO / KONTRAK (M³)", "SISA PO / KONTRAK (M³)"]
    for c, h in enumerate(headers, 1):
        _cell(ws, 2, c, h, bold=True, h="center", fill=C_NAVY, color="FFFFFF", wrap=True)
    ws.row_dimensions[2].height = 30

    # Agregasi jual per (buyer_norm, po, kelompok)
    jual_agg = defaultdict(float)
    for r in jual:
        key = (_norm_buyer(r["pembeli"] or "(Tanpa Buyer)"),
               (r["po"] or "").strip(),
               _norm_kelompok(r["kelompok_jenis"]))
        jual_agg[key] += float(r["volume"] or 0)

    # PO map: (buyer_norm, po) → (po_meranti, po_rc)
    po_map = {}
    for p in po_list:
        key = (_norm_buyer(p["nama_customer"]), p["no_po_kontrak"].strip())
        po_map[key] = (float(p["po_meranti"] or 0), float(p["po_rc"] or 0))

    # Grup unik (buyer_norm, po) dari kombinasi jual + PO master
    grup_keys = set()
    for (pembeli, po, _kel) in jual_agg.keys():
        grup_keys.add((pembeli, po))
    for (cust, po), _v in po_map.items():
        grup_keys.add((cust, po))

    row = 3
    grand = {"j_m": 0.0, "j_r": 0.0, "s_m": 0.0, "s_r": 0.0,
             "po_m": 0.0, "po_r": 0.0, "sisa": 0.0}

    for (pembeli, po) in sorted(grup_keys, key=lambda x: (x[0].lower(), x[1])):
        label = f"{pembeli}" + (f" / {po}" if po else "")
        _cell(ws, row, 1, label, bold=True, fill=C_GRP)
        for c in range(2, 7):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1

        po_m, po_r = po_map.get((pembeli, po), (0.0, 0.0))
        sub = {"j_m": jual_agg.get((pembeli, po, "Meranti"), 0.0),
               "j_r": jual_agg.get((pembeli, po, "RC"),      0.0)}

        for kel, lbl in (("Meranti", "Meranti"), ("RC", "Rimba Campuran")):
            j = round(sub[f"j_{'m' if kel=='Meranti' else 'r'}"], 4)
            po_target = po_m if kel == "Meranti" else po_r
            sisa = round(po_target - j, 4) if po_target else None
            _cell(ws, row, 1, lbl)
            _cell(ws, row, 2, j if j else "-",                 h="right", fmt="#,##0.0000")
            _cell(ws, row, 3, "-",                              h="right")
            _cell(ws, row, 4, j if j else "-",                 h="right", fmt="#,##0.0000")
            _cell(ws, row, 5, po_target if po_target else "-", h="right", fmt="#,##0.0000")
            _cell(ws, row, 6, sisa if sisa is not None else "-", h="right", fmt="#,##0.0000")
            row += 1

        sub_j = round(sub["j_m"] + sub["j_r"], 4)
        sub_po = round(po_m + po_r, 4)
        sub_sisa = round(sub_po - sub_j, 4) if sub_po else 0
        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        _cell(ws, row, 2, sub_j,   bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 3, 0,        bold=True, h="right", fill=C_GRP)
        _cell(ws, row, 4, sub_j,   bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 5, sub_po,  bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 6, sub_sisa,bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        row += 1

        grand["j_m"] += sub["j_m"]; grand["j_r"] += sub["j_r"]
        grand["po_m"] += po_m;       grand["po_r"] += po_r
        grand["sisa"] += sub_sisa   # Σ sisa per-PO (bukan grand_po - grand_jual)

    # Stok kumulatif (semua AKTIF) - baris terakhir
    stok_by_kel = defaultdict(float)
    for r in stok_rows:
        stok_by_kel[_norm_kelompok(r["kelompok_jenis"])] += float(r["volume"] or 0)

    _cell(ws, row, 1, "Stok Kayu (Tersisa)", bold=True, fill=C_GRP)
    for c in range(2, 7):
        _cell(ws, row, c, None, fill=C_GRP)
    row += 1
    for kel, lbl in (("Meranti", "Meranti"), ("RC", "Rimba Campuran")):
        s = round(stok_by_kel[kel], 4)
        j = round(grand["j_m"] if kel == "Meranti" else grand["j_r"], 4)
        _cell(ws, row, 1, lbl)
        _cell(ws, row, 2, j, h="right", fmt="#,##0.0000")
        _cell(ws, row, 3, s, h="right", fmt="#,##0.0000")
        _cell(ws, row, 4, round(j + s, 4), h="right", fmt="#,##0.0000")
        _cell(ws, row, 5, None, h="right")
        _cell(ws, row, 6, None, h="right")
        row += 1

    grand_j = round(grand["j_m"] + grand["j_r"], 4)
    grand_s = round(sum(stok_by_kel.values()), 2)
    grand_po = round(grand["po_m"] + grand["po_r"], 4)
    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, grand_j, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, grand_s, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, round(grand_j + grand_s, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 5, grand_po, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 6, round(grand_po - grand_j, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 5, 6, ttd_nama, ttd_jabatan)


def _sheet_5_jenis_diameter(wb, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_5")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEFG", [26, 14, 14, 14, 14, 14, 16]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "Stok Kayu Berdasarkan Jenis dan Diameter", 7)
    headers = ["Jenis Kayu", "Ø 20-29", "Ø 30-39", "Ø 40-49", "Ø 50-59", "Ø 60 Up", "Grand Total"]
    for c, h in enumerate(headers, 1):
        _cell(ws, 2, c, h, bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    for c in range(1, 8):
        _cell(ws, 3, c, "(M³)" if c > 1 else "", bold=True, h="center", fill=C_NAVY, color="FFFFFF")

    # agg: (kelompok, jenis, kelas) → volume
    agg = defaultdict(lambda: defaultdict(float))
    for r in stok_rows:
        kls = _kelas_dari_diam(r["diam"])
        if not kls or kls == "10-19 cm": continue
        kel = _norm_kelompok(r["kelompok_jenis"])
        jen = (r["jenis"] or "").strip() or "(Lainnya)"
        agg[(kel, jen)][kls] += float(r["volume"] or 0)

    row = 4
    grand_kel = defaultdict(lambda: {k: 0.0 for k in KELAS_STOK})
    grand_total_col = {k: 0.0 for k in KELAS_STOK}
    for kel in ("Meranti", "RC"):
        _cell(ws, row, 1, _kelompok_label(kel), bold=True, fill=C_GRP)
        for c in range(2, 8):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1
        jenis_list = sorted({jen for (k, jen) in agg.keys() if k == kel})
        for jen in jenis_list:
            tot = 0.0
            _cell(ws, row, 1, jen)
            for ci, kls in enumerate(KELAS_STOK, 2):
                v = round(agg[(kel, jen)][kls], 4)
                _cell(ws, row, ci, v if v else None, h="right", fmt="#,##0.0000")
                tot += v
                grand_kel[kel][kls] += v
                grand_total_col[kls] += v
            _cell(ws, row, 7, round(tot, 4), bold=True, h="right", fmt="#,##0.0000")
            row += 1
        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        sub_tot = 0.0
        for ci, kls in enumerate(KELAS_STOK, 2):
            v = round(grand_kel[kel][kls], 4)
            _cell(ws, row, ci, v, bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            sub_tot += v
        _cell(ws, row, 7, round(sub_tot, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    g_all = 0.0
    for ci, kls in enumerate(KELAS_STOK, 2):
        v = round(grand_total_col[kls], 4)
        _cell(ws, row, ci, v, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
        g_all += v
    _cell(ws, row, 7, round(g_all, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 6, 7, ttd_nama, ttd_jabatan)


def _sheet_6_tahun_produksi(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_6")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDE", [28, 18, 18, 18, 22]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "Penjualan, Industri & Stok Kayu Berdasarkan Tahun Produksi", 5)
    headers = ["Tahun Produksi", "Vol. Industri", "Vol. Penjualan", "Vol. Stok Kayu", "Grand Total"]
    for c, h in enumerate(headers, 1):
        _cell(ws, 2, c, h, bold=True, h="center", fill=C_NAVY, color="FFFFFF", wrap=True)
    for c in range(1, 6):
        _cell(ws, 3, c, "(M³)" if c > 1 else "", bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    ws.row_dimensions[2].height = 24

    # agg jual: (tahun, kode_blok, kelompok) → (ind, jual)
    agg_jual = defaultdict(lambda: {"ind": 0.0, "jual": 0.0})
    for r in jual:
        bk  = r["kode_blok"] or ""
        th  = _prod_tahun(r)
        key = (th, bk, _norm_kelompok(r["kelompok_jenis"]))
        v = float(r["volume"] or 0)
        if _is_industri(r["pembeli"]):
            agg_jual[key]["ind"]  += v
        else:
            agg_jual[key]["jual"] += v

    # agg stok: (tahun, kode_blok, kelompok) → volume
    agg_stok = defaultdict(float)
    for r in stok_rows:
        bk  = r["kode_blok"] or ""
        th  = _prod_tahun(r)
        key = (th, bk, _norm_kelompok(r["kelompok_jenis"]))
        agg_stok[key] += float(r["volume"] or 0)

    all_keys = sorted(set(agg_jual.keys()) | {(t, b, k) for (t, b, k) in agg_stok.keys()})
    # Group by tahun
    tahun_grup = defaultdict(list)
    for (th, bk, kel) in all_keys:
        tahun_grup[th].append((bk, kel))

    row = 4
    grand_ind = grand_jl = grand_st = 0.0
    for th in sorted(tahun_grup.keys()):
        _cell(ws, row, 1, str(th), bold=True, fill=C_GRP)
        for c in range(2, 6):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1

        blok_set = sorted({bk for (bk, kel) in tahun_grup[th]})
        sub_ind = sub_jl = sub_st = 0.0
        for bk in blok_set:
            if bk:
                _cell(ws, row, 1, bk, fill=C_HEAD)
                for c in range(2, 6):
                    _cell(ws, row, c, None, fill=C_HEAD)
                row += 1
            for kel in ("Meranti", "RC"):
                ind = round(agg_jual.get((th, bk, kel), {"ind": 0})["ind"],  2)
                jl  = round(agg_jual.get((th, bk, kel), {"jual": 0})["jual"], 2)
                st  = round(agg_stok.get((th, bk, kel),  0.0), 2)
                if ind == 0 and jl == 0 and st == 0:
                    continue
                _cell(ws, row, 1, _kelompok_label(kel))
                _cell(ws, row, 2, ind, h="right", fmt="#,##0.0000")
                _cell(ws, row, 3, jl,  h="right", fmt="#,##0.0000")
                _cell(ws, row, 4, st,  h="right", fmt="#,##0.0000")
                _cell(ws, row, 5, round(ind + jl + st, 4), h="right", fmt="#,##0.0000")
                sub_ind += ind; sub_jl += jl; sub_st += st
                row += 1

        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        _cell(ws, row, 2, round(sub_ind, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 3, round(sub_jl, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 4, round(sub_st, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 5, round(sub_ind + sub_jl + sub_st, 4),
              bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        grand_ind += sub_ind; grand_jl += sub_jl; grand_st += sub_st
        row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, round(grand_ind, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, round(grand_jl, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, round(grand_st, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 5, round(grand_ind + grand_jl + grand_st, 4),
          bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 4, 5, ttd_nama, ttd_jabatan)


def _sheet_7_pengukuran_lhp(wb, lhp_rows, peng_rows, tahun, bulan, ttd_nama, ttd_jabatan):
    ws = wb.create_sheet("Tabel_7")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDE", [28, 14, 16, 14, 16]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, f"Produksi Pengukuran dan Dokumen LHP - {BULAN_ID[bulan]} {tahun}", 5)
    _merge(ws, 2, 1, 3, 1); _cell(ws, 2, 1, "Tahun / Blok", bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _merge(ws, 2, 2, 2, 3); _cell(ws, 2, 2, "Produksi Pengukuran", bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _merge(ws, 2, 4, 2, 5); _cell(ws, 2, 4, "Produksi LHP",        bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 2, "Btg",  bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 3, "M³",   bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 4, "Btg",  bold=True, h="center", fill=C_NAVY, color="FFFFFF")
    _cell(ws, 3, 5, "M³",   bold=True, h="center", fill=C_NAVY, color="FFFFFF")

    # agg pengukuran per (blok, kelompok)
    peng_agg = defaultdict(lambda: {"b": 0, "v": 0.0})
    for r in peng_rows:
        kel = _norm_kelompok(r["kelompok_jenis"])
        bk  = r["kode_blok"] or "Lainnya"
        peng_agg[(bk, kel)]["b"] += int(r["batang"] or 0)
        peng_agg[(bk, kel)]["v"] += float(r["volume"] or 0)

    lhp_agg = defaultdict(lambda: {"b": 0, "v": 0.0})
    for r in lhp_rows:
        kel = _norm_kelompok(r["kelompok_jenis"])
        bk  = r["kode_blok"] or "Lainnya"
        lhp_agg[(bk, kel)]["b"] += int(r["batang"] or 0)
        lhp_agg[(bk, kel)]["v"] += float(r["volume"] or 0)

    blok_set = sorted({k[0] for k in set(peng_agg.keys()) | set(lhp_agg.keys())})

    row = 4
    grand_pb = grand_pv = grand_lb = grand_lv = 0
    grand_pv = grand_lv = 0.0
    for bk in blok_set:
        _cell(ws, row, 1, bk, bold=True, fill=C_GRP)
        for c in range(2, 6):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1
        sub_pb = sub_lb = 0
        sub_pv = sub_lv = 0.0
        for kel in ("Meranti", "RC"):
            pb = peng_agg.get((bk, kel), {"b": 0})["b"]
            pv = round(peng_agg.get((bk, kel), {"v": 0.0})["v"], 2)
            lb = lhp_agg.get((bk, kel), {"b": 0})["b"]
            lv = round(lhp_agg.get((bk, kel), {"v": 0.0})["v"], 2)
            if pb == 0 and lb == 0 and pv == 0 and lv == 0:
                continue
            _cell(ws, row, 1, _kelompok_label(kel))
            _cell(ws, row, 2, pb, h="right", fmt="#,##0")
            _cell(ws, row, 3, pv, h="right", fmt="#,##0.0000")
            _cell(ws, row, 4, lb, h="right", fmt="#,##0")
            _cell(ws, row, 5, lv, h="right", fmt="#,##0.0000")
            sub_pb += pb; sub_pv += pv; sub_lb += lb; sub_lv += lv
            row += 1
        _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
        _cell(ws, row, 2, sub_pb, bold=True, h="right", fill=C_GRP, fmt="#,##0")
        _cell(ws, row, 3, round(sub_pv, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        _cell(ws, row, 4, sub_lb, bold=True, h="right", fill=C_GRP, fmt="#,##0")
        _cell(ws, row, 5, round(sub_lv, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
        grand_pb += sub_pb; grand_pv += sub_pv; grand_lb += sub_lb; grand_lv += sub_lv
        row += 1

    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, grand_pb, bold=True, h="right", fill=C_TOT, fmt="#,##0")
    _cell(ws, row, 3, round(grand_pv, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, grand_lb, bold=True, h="right", fill=C_TOT, fmt="#,##0")
    _cell(ws, row, 5, round(grand_lv, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 4, 5, ttd_nama, ttd_jabatan)


def _sheet_8_stapel(wb, stapel_jual, stapel_lhp, po_list, tahun, bulan, ttd_nama, ttd_jabatan):
    """Stapel meter - layout meniru referensi: 6 kolom, grup Buyer → PO.

    Stok stapel BUKAN per-PO: stok global tersisa (LHP gross − total jual tampil)
    ditampilkan di baris RC tiap PO + sub total; grand total stok dihitung SEKALI.
    Stapel seluruhnya RC (LHP stapel tak punya jenis) → kolom stok Meranti '-'.
    """
    ws = wb.create_sheet("Tabel_8")
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEF", [40, 18, 16, 24, 16, 20]):
        ws.column_dimensions[col].width = w

    _title_row(ws, 1, "STAPEL METER", 6)
    _merge(ws, 2, 1, 2, 6)
    sc = ws.cell(row=2, column=1, value="Total Penjualan, Stok Kayu Berdasarkan PO / Kontrak")
    sc.font = Font(bold=True, size=11, color=C_NAVY, name="DIN Light")
    sc.alignment = Alignment(horizontal="center", vertical="center")
    headers = ["BUYER / PO", "VOLUME PENJUALAN (M³)", "STOK KAYU (M³)",
               "TOTAL VOLUME KESELURUHAN (M³)", "PO / KONTRAK (M³)", "SISA PO / KONTRAK (M³)"]
    for c, h in enumerate(headers, 1):
        _cell(ws, 3, c, h, bold=True, h="center", fill=C_NAVY, color="FFFFFF", wrap=True)
    ws.row_dimensions[3].height = 32

    # PO stapel - HANYA PO dengan kuota stapel (>0); PO kayu bulat dikecualikan
    po_st_map = {}
    for p in po_list:
        pm = float(p["po_stapel_meranti"] or 0)
        pr = float(p["po_stapel_rc"] or 0)
        if pm == 0 and pr == 0:
            continue
        po_st_map[(_norm_buyer(p["nama_customer"]), p["no_po_kontrak"].strip())] = (pm, pr)

    # Jual stapel per (buyer, po, kelompok) - buyer dari m_customer
    jual_agg = defaultdict(float)
    for r in stapel_jual:
        kel = _norm_kelompok(r["jenis"])
        jual_agg[(_norm_buyer(r["pembeli"]), (r["po"] or "").strip(), kel)] += float(r["volume"] or 0)

    # Stok global = LHP gross − total jual yang tampil (hanya PO customer)
    grand_jm = sum(jual_agg.get((b, po, "Meranti"), 0.0) for (b, po) in po_st_map)
    grand_jr = sum(jual_agg.get((b, po, "RC"), 0.0)      for (b, po) in po_st_map)
    stok_m = max(stapel_lhp.get("Meranti", 0.0) - grand_jm, 0.0)
    stok_r = max(stapel_lhp.get("RC", 0.0) - grand_jr, 0.0)

    # Grup PO per buyer
    buyers = defaultdict(list)
    for (b, po) in po_st_map:
        buyers[b].append(po)

    row = 4
    for buyer in sorted(buyers, key=lambda x: x.lower()):
        _cell(ws, row, 1, buyer, bold=True, fill=C_GRP)
        for c in range(2, 7):
            _cell(ws, row, c, None, fill=C_GRP)
        row += 1
        for po in sorted(buyers[buyer]):
            po_m, po_r = po_st_map[(buyer, po)]
            _cell(ws, row, 1, po, bold=True, fill=C_HEAD)
            for c in range(2, 7):
                _cell(ws, row, c, None, fill=C_HEAD)
            row += 1
            sub_j = 0.0
            for kel, lbl, stok_kel, po_kel in (
                ("Meranti", "Meranti",        stok_m, po_m),
                ("RC",      "Rimba Campuran", stok_r, po_r),
            ):
                j = round(jual_agg.get((buyer, po, kel), 0.0), 2)
                s = round(stok_kel, 4) if kel == "RC" else None  # stapel all RC
                total = round(j + (s or 0.0), 4)
                sisa = round(po_kel - j, 4) if po_kel else None
                _cell(ws, row, 1, lbl)
                _cell(ws, row, 2, j, h="right", fmt="#,##0.0000")
                _cell(ws, row, 3, s if s is not None else "-", h="right", fmt="#,##0.0000")
                _cell(ws, row, 4, total, h="right", fmt="#,##0.0000")
                _cell(ws, row, 5, po_kel if po_kel else "-", h="right", fmt="#,##0.0000")
                _cell(ws, row, 6, sisa if sisa is not None else "-", h="right", fmt="#,##0.0000")
                sub_j += j
                row += 1
            sub_po = round(po_m + po_r, 4)
            _cell(ws, row, 1, "Sub Total", bold=True, fill=C_GRP)
            _cell(ws, row, 2, round(sub_j, 4),          bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            _cell(ws, row, 3, round(stok_r, 4),         bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            _cell(ws, row, 4, round(sub_j + stok_r, 4), bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            _cell(ws, row, 5, sub_po if sub_po else "-", bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            _cell(ws, row, 6, round(sub_po - sub_j, 4) if sub_po else "-", bold=True, h="right", fill=C_GRP, fmt="#,##0.0000")
            row += 1

    # Grand Total: penjualan | stok global (sekali) | total = penjualan + stok
    grand_j = round(grand_jm + grand_jr, 4)
    grand_s = round(stok_m + stok_r, 4)
    _cell(ws, row, 1, "Grand Total", bold=True, fill=C_TOT)
    _cell(ws, row, 2, grand_j, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 3, grand_s, bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _cell(ws, row, 4, round(grand_j + grand_s, 4), bold=True, h="right", fill=C_TOT, fmt="#,##0.0000")
    _ttd_block(ws, row + 1, 5, 6, ttd_nama, ttd_jabatan)


# ════════════════════════════════════════════════════════════
# ENTRY POINT
# ════════════════════════════════════════════════════════════

def buat_rekap_bulanan_xlsx(tahun: int, bulan: int, ttd_id=None) -> bytes:
    if not (1 <= bulan <= 12):
        raise ValueError("Bulan harus 1-12")

    # TTD: default ke Plt Manager Pemasaran (subrata) → fallback ke pimpinan aktif
    ttd_nama = "Subrata"
    ttd_jabatan = "Plt Manager Pemasaran"
    if ttd_id:
        p = query("SELECT nama, jabatan FROM m_petugas WHERE id=%s", (int(ttd_id),), one=True)
        if p:
            ttd_nama    = p["nama"]
            ttd_jabatan = p["jabatan"] or ttd_jabatan

    jual         = _fetch_jual(tahun, bulan)         or []
    stok_rows    = _fetch_stok(tahun, bulan)         or []
    lhp_bulan    = _fetch_lhp_rkt(tahun)             or []
    peng_bulan   = _fetch_pengukuran_rkt(tahun)      or []
    po_list      = _fetch_po_list()
    stapel_jual  = _fetch_stapel_jual(tahun, bulan)
    stapel_lhp   = _fetch_stapel_lhp(tahun, bulan)

    wb = openpyxl.Workbook()
    # Remove default sheet
    wb.remove(wb.active)

    _sheet_1_buyer(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_2_diameter(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_3_tahun_jual(wb, jual, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_4_buyer_po(wb, jual, stok_rows, po_list, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_5_jenis_diameter(wb, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_6_tahun_produksi(wb, jual, stok_rows, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_7_pengukuran_lhp(wb, lhp_bulan, peng_bulan, tahun, bulan, ttd_nama, ttd_jabatan)
    _sheet_8_stapel(wb, stapel_jual, stapel_lhp, po_list, tahun, bulan, ttd_nama, ttd_jabatan)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

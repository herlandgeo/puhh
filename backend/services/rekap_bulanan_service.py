"""
services/rekap_bulanan_service.py
Helper bersama rekap bulanan. Generator Excel ada di rekap_bulanan11_service.py.
Modul ini menyediakan fetcher data (penjualan, stok, PO, stapel) dan util kelas/tahun.
"""
import re
import calendar
from database import query

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

from utils.industri import is_industri as _is_industri_shared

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
            ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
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
               COUNT(*) AS batang, ROUND(SUM(volume_m3)::numeric, 2) AS volume
        FROM stok
        GROUP BY kelompok_jenis, jenis, diam, tahun_rkt, kode_blok, prod_tahun
    """, (D, D, D, D, D))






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
               ROUND(SUM(ps.volume)::numeric, 2) AS volume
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
        SELECT ROUND(SUM(total_volume)::numeric, 2) AS volume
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




















# ════════════════════════════════════════════════════════════
# ENTRY POINT
# ════════════════════════════════════════════════════════════


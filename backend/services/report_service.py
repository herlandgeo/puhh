"""
services/report_service.py
Laporan Operasional PUHH - PDF (reportlab) + Excel (openpyxl)
Berisi rekap lengkap: LHP, Penjualan, Stok, Bucking, GR
Tanggal menggunakan WITA (UTC+8 / Asia/Makassar)
"""
import io, calendar
from datetime import datetime, timezone, timedelta
from database import query
from utils.diameter import sql_kelas_expr

# Timezone WITA = UTC+8
WITA = timezone(timedelta(hours=8))

def _now_wita() -> datetime:
    return datetime.now(tz=WITA)

def _today_wita() -> str:
    """Tanggal hari ini dalam WITA sebagai string YYYY-MM-DD."""
    return _now_wita().strftime("%Y-%m-%d")

# ── Helpers format angka Indonesia ───────────────────────────────────
BULAN_ID = ['','Januari','Februari','Maret','April','Mei','Juni',
            'Juli','Agustus','September','Oktober','November','Desember']

def _fv(n, d=2):
    if n is None: return '-'
    s = f"{float(n):,.{d}f}"
    return s.replace(',','X').replace('.',',').replace('X','.')

def _fn(n):
    if n is None: return '-'
    return f"{int(n):,}".replace(',','.')

def _pct(a, b):
    if not b: return 0.0
    return round(float(a) / float(b) * 100, 1)


# ══════════════════════════════════════════════════════════════════════
#  DATA COLLECTION
#  Semua filter tanggal pakai:
#    • tanggal_lhp  (date) untuk LHP   - BUKAN created_at
#    • tanggal_skshhk (date) untuk penjualan
#    • tanggal_bucking (date) untuk bucking
#    • tahun_produksi (smallint) untuk grouping tahun
#    • WITA (UTC+8) untuk tanggal hari ini
# ══════════════════════════════════════════════════════════════════════

def get_report_data(tahun: int, bulan: int) -> dict:
    last_day  = calendar.monthrange(tahun, bulan)[1]
    tgl_awal  = f"{tahun}-{bulan:02d}-01"
    tgl_akhir = f"{tahun}-{bulan:02d}-{last_day:02d}"

    # Timestamp WITA untuk label laporan
    now_wita = _now_wita()
    generated_at = now_wita.strftime("%d %B %Y, %H:%M WITA")

    # ── LHP kumulatif (seluruh data, state saat ini) ─────────────────
    lhp = query("""
        SELECT
            COUNT(*)                                                          AS total_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)                     AS total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')                      AS stok_lhp_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric, 2)     AS stok_lhp_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')                    AS terjual_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric, 2)   AS terjual_volume,
            COUNT(*) FILTER(WHERE status_baris='DIBUCKING')                  AS dibucking_batang,
            COUNT(*) FILTER(WHERE gr > 0)                                    AS batang_gr,
            ROUND(COALESCE(SUM(vol_gr) FILTER(WHERE gr>0),0)::numeric, 2)     AS volume_gr,
            COUNT(DISTINCT kode_blok)                                        AS jumlah_blok,
            COUNT(DISTINCT jenis)                                            AS jumlah_jenis,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS vol_meranti,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2)      AS vol_rc,
            MIN(tanggal_lhp)::text AS tgl_lhp_pertama,
            MAX(tanggal_lhp)::text AS tgl_lhp_terakhir
        FROM t_lhp_batang
    """, one=True)

    # ── Stok BCK unsold (current state) - gabungkan ke stok ──────────
    bck_stok_kini = query("""
        SELECT COUNT(*)                                    AS stok_bck_batang,
               ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2) AS stok_bck_volume
        FROM t_bucking b
        WHERE NOT EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
        )
    """, one=True)
    # Stok aktif = LHP aktif + BCK unsold
    lhp["stok_batang"] = (int(lhp.get("stok_lhp_batang") or 0) +
                          int(bck_stok_kini.get("stok_bck_batang") or 0))
    lhp["stok_volume"]  = round(float(lhp.get("stok_lhp_volume") or 0) +
                                float(bck_stok_kini.get("stok_bck_volume") or 0), 2)

    # ── Stok akhir periode (sesuai logika LMKB: SA + Masuk − Keluar) ─
    # Batang yang tanggal_lhp ≤ tgl_akhir dan masih di stok pada akhir periode
    stok_akhir = query("""
        SELECT
            COUNT(*)                                                AS stok_akhir_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)           AS stok_akhir_volume,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='Meranti'),0)::numeric, 2) AS stok_meranti,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE kelompok_jenis='RC'),0)::numeric, 2)      AS stok_rc
        FROM t_lhp_batang l
        WHERE l.tanggal_lhp <= %s::date
          AND (
              l.status_baris = 'AKTIF'
              OR ( l.status_baris = 'TERJUAL'
                   AND EXISTS (SELECT 1 FROM t_penjualan p
                               WHERE p.id_kayu = l.id_kayu AND p.is_bucking = FALSE
                                 AND p.tanggal_skshhk > %s::date) )
              OR ( l.status_baris = 'DIBUCKING'
                   AND EXISTS (SELECT 1 FROM t_bucking b
                               WHERE b.id_batang_induk = l.id_kayu
                                 AND b.tanggal_bucking > %s::date) )
          )
    """, (tgl_akhir, tgl_akhir, tgl_akhir), one=True)

    # Tambah stok potongan bucking yang belum terjual per akhir periode
    stok_akhir_bck = query("""
        SELECT
            COUNT(*)                                    AS stok_bck_batang,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2) AS stok_bck_volume
        FROM t_bucking b
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
        WHERE b.tanggal_bucking <= %s::date
          AND NOT EXISTS (
              SELECT 1 FROM t_penjualan p
              WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
                AND p.tanggal_skshhk <= %s::date
          )
    """, (tgl_akhir, tgl_akhir), one=True)

    stok_akhir["stok_akhir_batang"] = (
        int(stok_akhir.get("stok_akhir_batang") or 0) +
        int(stok_akhir_bck.get("stok_bck_batang") or 0))
    stok_akhir["stok_akhir_volume"] = round(
        float(stok_akhir.get("stok_akhir_volume") or 0) +
        float(stok_akhir_bck.get("stok_bck_volume") or 0), 2)

    # ── LHC ringkasan ────────────────────────────────────────────────
    lhc = query("""
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS belum_lhp,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric, 2)  AS volume,
               COUNT(DISTINCT kode_blok)                      AS blok
        FROM t_lhc_pengukuran
    """, one=True)

    # ── Penjualan periode terpilih - LOG + BUCKING POTONGAN ──────────
    penjualan_bulan = query("""
        SELECT COUNT(*)                                              AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)       AS volume,
               COUNT(*) FILTER(WHERE is_bucking=FALSE)              AS batang_log,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=FALSE),0)::numeric, 2) AS volume_log,
               COUNT(*) FILTER(WHERE is_bucking=TRUE)               AS batang_bck,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=TRUE),0)::numeric, 2)  AS volume_bck,
               COUNT(DISTINCT no_skshhk)                            AS skshhk,
               COUNT(DISTINCT pembeli)                              AS pembeli,
               MIN(tanggal_skshhk)::text                            AS tgl_pertama,
               MAX(tanggal_skshhk)::text                            AS tgl_terakhir
        FROM t_penjualan
        WHERE tanggal_skshhk BETWEEN %s::date AND %s::date
    """, (tgl_awal, tgl_akhir), one=True)

    # ── Penjualan kumulatif semua waktu - LOG + BUCKING POTONGAN ─────
    penjualan_total = query("""
        SELECT COUNT(*)                                              AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric, 2)       AS volume,
               COUNT(*) FILTER(WHERE is_bucking=FALSE)              AS batang_log,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=FALSE),0)::numeric, 2) AS volume_log,
               COUNT(*) FILTER(WHERE is_bucking=TRUE)               AS batang_bck,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE is_bucking=TRUE),0)::numeric, 2)  AS volume_bck,
               COUNT(DISTINCT no_skshhk)                            AS skshhk,
               COUNT(DISTINCT pembeli)                              AS pembeli,
               MIN(tanggal_skshhk)::text                            AS tgl_pertama,
               MAX(tanggal_skshhk)::text                            AS tgl_terakhir
        FROM t_penjualan
        WHERE tanggal_skshhk IS NOT NULL
    """, one=True)

    # ── Bucking BULAN INI (periode terpilih) ─────────────────────────
    bck_bulan = query("""
        SELECT
            COUNT(*)                                              AS total_potongan,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2)       AS vol_potongan,
            COUNT(DISTINCT b.id_batang_induk)                    AS batang_dibucking,
            ROUND(COALESCE(SUM(lp.volume_m3),0)::numeric, 2)      AS vol_lhp_induk,
            MIN(b.tanggal_bucking)::text                         AS tgl_pertama,
            MAX(b.tanggal_bucking)::text                         AS tgl_terakhir
        FROM t_bucking b
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
        WHERE b.tanggal_bucking BETWEEN %s::date AND %s::date
    """, (tgl_awal, tgl_akhir), one=True)
    bck_bulan['vol_susut'] = round(
        float(bck_bulan.get('vol_lhp_induk') or 0) - float(bck_bulan.get('vol_potongan') or 0), 2)

    # ── Bucking KUMULATIF (seluruh waktu) ─────────────────────────────
    bck = query("""
        SELECT
            COUNT(*)                                              AS total_potongan,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2)       AS vol_potongan,
            COUNT(DISTINCT b.id_batang_induk)                    AS batang_dibucking,
            ROUND(COALESCE(SUM(lp.volume_m3),0)::numeric, 2)      AS vol_lhp_induk,
            MIN(b.tanggal_bucking)::text                         AS tgl_pertama,
            MAX(b.tanggal_bucking)::text                         AS tgl_terakhir
        FROM t_bucking b
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
    """, one=True)
    bck['vol_susut'] = round(
        float(bck.get('vol_lhp_induk') or 0) - float(bck.get('vol_potongan') or 0), 2)

    # ── LHP per kelompok × kelas diameter (kumulatif) ────────────────
    _kelas_lhp = sql_kelas_expr("diameter_rata_cm")
    lhp_kelas = query(f"""
        SELECT kelompok_jenis, ({_kelas_lhp}) AS kelas,
               COUNT(*)                                                        AS total_batang,
               ROUND(SUM(volume_m3)::numeric, 2)                                AS total_volume,
               COUNT(*) FILTER(WHERE status_baris='AKTIF')                     AS stok_batang,
               ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric, 2)   AS stok_volume,
               COUNT(*) FILTER(WHERE status_baris='TERJUAL')                   AS terjual_batang,
               ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric, 2) AS terjual_volume,
               COUNT(*) FILTER(WHERE status_baris='DIBUCKING')                 AS bucking_batang,
               ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='DIBUCKING'),0)::numeric, 2) AS bucking_volume_induk,
               COUNT(*) FILTER(WHERE gr>0)                                     AS batang_gr,
               MIN(tanggal_lhp)::text                                          AS tgl_lhp_min,
               MAX(tanggal_lhp)::text                                          AS tgl_lhp_max
        FROM t_lhp_batang
        GROUP BY kelompok_jenis, kelas
        ORDER BY kelompok_jenis, kelas
    """)

    # ── Bucking potongan per kelompok × kelas (koreksi stok + terjual + selisih) ──
    _kelas_bck = sql_kelas_expr("l.diameter_rata_cm")
    bck_kelas = query(f"""
        SELECT l.kelompok_jenis, ({_kelas_bck}) AS kelas,
               ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2) AS bck_vol_potongan,
               COUNT(*) FILTER(WHERE NOT EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )) AS bck_stok_batang,
               ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE NOT EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )),0)::numeric, 2) AS bck_stok_volume,
               COUNT(*) FILTER(WHERE EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )) AS bck_terjual_batang,
               ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )),0)::numeric, 2) AS bck_terjual_volume
        FROM t_bucking b
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        GROUP BY l.kelompok_jenis, kelas
    """)
    # Merge BCK ke lhp_kelas: update stok + terjual + vol_selisih bucking
    _bck_kelas_map = {(r['kelompok_jenis'], r['kelas']): r for r in bck_kelas}
    for _rk in lhp_kelas:
        _bk = _bck_kelas_map.get((_rk['kelompok_jenis'], _rk['kelas']), {})
        _rk['stok_batang']         = int(_rk.get('stok_batang') or 0) + int(_bk.get('bck_stok_batang') or 0)
        _rk['stok_volume']         = round(float(_rk.get('stok_volume') or 0) + float(_bk.get('bck_stok_volume') or 0), 2)
        _rk['terjual_batang']      = int(_rk.get('terjual_batang') or 0) + int(_bk.get('bck_terjual_batang') or 0)
        _rk['terjual_volume']      = round(float(_rk.get('terjual_volume') or 0) + float(_bk.get('bck_terjual_volume') or 0), 2)
        _rk['bucking_vol_selisih'] = round(
            float(_rk.get('bucking_volume_induk') or 0) - float(_bk.get('bck_vol_potongan') or 0), 2)

    # ── LHP per blok (kumulatif) ─────────────────────────────────────
    lhp_blok = query("""
        SELECT
            kode_blok AS blok_singkat,   -- utuh sesuai Master Blok RKT
            kode_blok,
            MIN(tahun_produksi)                                            AS tahun_prod,
            COUNT(*)                                                       AS total_batang,
            ROUND(SUM(volume_m3)::numeric, 2)                               AS total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')                    AS stok_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric, 2)   AS stok_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')                  AS terjual_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric, 2) AS terjual_volume,
            COUNT(*) FILTER(WHERE status_baris='DIBUCKING')                AS bucking_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='DIBUCKING'),0)::numeric, 2) AS bucking_volume_induk,
            COUNT(DISTINCT jenis)                                          AS jumlah_jenis,
            MIN(tanggal_lhp)::text                                         AS tgl_lhp_min,
            MAX(tanggal_lhp)::text                                         AS tgl_lhp_max
        FROM t_lhp_batang
        GROUP BY kode_blok
        ORDER BY kode_blok
    """)

    # ── Bucking potongan per blok (koreksi stok + terjual + selisih) ──
    bck_blok = query("""
        SELECT l.kode_blok,
               ROUND(COALESCE(SUM(b.volume_m3),0)::numeric, 2) AS bck_vol_potongan,
               COUNT(*) FILTER(WHERE NOT EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )) AS bck_stok_batang,
               ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE NOT EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )),0)::numeric, 2) AS bck_stok_volume,
               COUNT(*) FILTER(WHERE EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )) AS bck_terjual_batang,
               ROUND(COALESCE(SUM(b.volume_m3) FILTER(WHERE EXISTS (
                   SELECT 1 FROM t_penjualan p
                   WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
               )),0)::numeric, 2) AS bck_terjual_volume
        FROM t_bucking b
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        GROUP BY l.kode_blok
    """)
    _bck_blok_map = {r['kode_blok']: r for r in bck_blok}
    for _rb in lhp_blok:
        _bb = _bck_blok_map.get(_rb['kode_blok'], {})
        _rb['stok_batang']         = int(_rb.get('stok_batang') or 0) + int(_bb.get('bck_stok_batang') or 0)
        _rb['stok_volume']         = round(float(_rb.get('stok_volume') or 0) + float(_bb.get('bck_stok_volume') or 0), 2)
        _rb['terjual_batang']      = int(_rb.get('terjual_batang') or 0) + int(_bb.get('bck_terjual_batang') or 0)
        _rb['terjual_volume']      = round(float(_rb.get('terjual_volume') or 0) + float(_bb.get('bck_terjual_volume') or 0), 2)
        _rb['bucking_vol_selisih'] = round(
            float(_rb.get('bucking_volume_induk') or 0) - float(_bb.get('bck_vol_potongan') or 0), 2)

    # ── Penjualan per pembeli (kumulatif, log + bucking) ─────────────
    penjualan_pembeli = query("""
        SELECT pembeli,
               COUNT(*)                                                        AS batang,
               ROUND(SUM(volume_jual)::numeric, 2)                              AS volume,
               COUNT(DISTINCT no_skshhk)                                      AS skshhk,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='Meranti'),0)::numeric, 2) AS vol_meranti,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='RC'),0)::numeric, 2)      AS vol_rc,
               MIN(tanggal_skshhk)::text                                      AS tgl_pertama,
               MAX(tanggal_skshhk)::text                                      AS tgl_terakhir
        FROM (
            SELECT p.pembeli, p.volume_jual, p.no_skshhk, p.tanggal_skshhk,
                   l.kelompok_jenis AS kj
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE
            UNION ALL
            SELECT p.pembeli, p.volume_jual, p.no_skshhk, p.tanggal_skshhk,
                   l.kelompok_jenis AS kj
            FROM t_penjualan p
            JOIN t_bucking b ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE p.is_bucking = TRUE
        ) pj
        GROUP BY pembeli
        ORDER BY volume DESC
    """)

    # ── Penjualan per bulan (log + bucking, GROUP BY tanggal_skshhk) ─
    penjualan_bulanan = query("""
        SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM')   AS bulan_key,
               TO_CHAR(tanggal_skshhk,'MM/YYYY')   AS label,
               COUNT(*)                            AS batang,
               ROUND(SUM(volume_jual)::numeric, 2)  AS volume,
               COUNT(DISTINCT no_skshhk)           AS skshhk,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='Meranti'),0)::numeric, 2) AS vol_meranti,
               ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE kj='RC'),0)::numeric, 2)      AS vol_rc
        FROM (
            SELECT p.tanggal_skshhk, p.volume_jual, p.no_skshhk, l.kelompok_jenis AS kj
            FROM t_penjualan p
            JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
            WHERE p.is_bucking = FALSE AND p.tanggal_skshhk IS NOT NULL
            UNION ALL
            SELECT p.tanggal_skshhk, p.volume_jual, p.no_skshhk, l.kelompok_jenis AS kj
            FROM t_penjualan p
            JOIN t_bucking b ON b.id_potongan = p.id_kayu
            JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE p.is_bucking = TRUE AND p.tanggal_skshhk IS NOT NULL
        ) pj
        GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM'), TO_CHAR(tanggal_skshhk,'MM/YYYY')
        ORDER BY bulan_key
    """)

    # ── LHP per tahun produksi (pakai kolom tahun_produksi) ──────────
    lhp_per_tahun = query("""
        SELECT l.tahun_produksi,
               l.kelompok_jenis,
               COUNT(*)                                                        AS total_batang,
               ROUND(SUM(l.volume_m3)::numeric, 2)                              AS total_volume,
               COUNT(*) FILTER(WHERE l.status_baris='AKTIF')                   AS stok_batang,
               ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.status_baris='AKTIF'),0)::numeric, 2)   AS stok_volume,
               COUNT(*) FILTER(WHERE l.status_baris='TERJUAL')                 AS terjual_batang,
               ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.status_baris='TERJUAL'),0)::numeric, 2) AS terjual_volume,
               MIN(l.tanggal_lhp)::text                                        AS tgl_lhp_min,
               MAX(l.tanggal_lhp)::text                                        AS tgl_lhp_max
        FROM t_lhp_batang l
        GROUP BY l.tahun_produksi, l.kelompok_jenis
        ORDER BY l.tahun_produksi, l.kelompok_jenis
    """)

    # ── Stok aktif per jenis (state saat ini) ────────────────────────
    stok_jenis = query("""
        SELECT jenis, kelompok_jenis,
               COUNT(*) AS batang,
               ROUND(SUM(volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang
        WHERE status_baris = 'AKTIF'
        GROUP BY jenis, kelompok_jenis
        ORDER BY volume DESC
        LIMIT 25
    """)

    return {
        "periode": {
            "tahun":         tahun,
            "bulan":         bulan,
            "nama_bulan":    BULAN_ID[bulan],
            "tgl_awal":      tgl_awal,
            "tgl_akhir":     tgl_akhir,
            "generated_at":  generated_at,
        },
        "lhp":               dict(lhp),
        "lhc":               dict(lhc),
        "stok_akhir":        dict(stok_akhir),
        "penjualan_bulan":   dict(penjualan_bulan),
        "penjualan_total":   dict(penjualan_total),
        "bucking_bulan":     dict(bck_bulan),
        "bucking":           dict(bck),
        "lhp_kelas":         [dict(r) for r in lhp_kelas],
        "lhp_blok":          [dict(r) for r in lhp_blok],
        "penjualan_pembeli": [dict(r) for r in penjualan_pembeli],
        "penjualan_bulanan": [dict(r) for r in penjualan_bulanan],
        "lhp_per_tahun":     [dict(r) for r in lhp_per_tahun],
        "stok_jenis":        [dict(r) for r in stok_jenis],
    }


# ══════════════════════════════════════════════════════════════════════
#  EXCEL REPORT
# ══════════════════════════════════════════════════════════════════════

def buat_laporan_excel(tahun: int, bulan: int) -> bytes:
    import openpyxl
    from openpyxl.styles import PatternFill, Font, Alignment, Border, Side, numbers
    from openpyxl.utils import get_column_letter

    d = get_report_data(tahun, bulan)
    wb = openpyxl.Workbook()

    # ── Palette ────────────────────────────────────────────────────
    TEAL      = "0d7a6e"
    TEAL_L    = "e8f8f6"
    TEAL_D    = "0a5c53"
    BLUE      = "1a6fc4"
    BLUE_L    = "dbeafe"
    AMBER     = "d97706"
    AMBER_L   = "fffbeb"
    GREEN     = "16a34a"
    GREEN_L   = "f0fdf4"
    SLATE     = "475569"
    GRAY_L    = "f8fafc"
    WHITE_HX  = "FFFFFF"
    BLACK_HX  = "0f172a"
    ROW_ALT   = "f0fdf9"

    def fill(hex_): return PatternFill("solid", fgColor=hex_)
    def font(hex_=BLACK_HX, bold=False, sz=10, italic=False):
        return Font(color=hex_, bold=bold, size=sz, italic=italic, name="DIN Light")
    def align(h="left", v="center", wrap=False):
        return Alignment(horizontal=h, vertical=v, wrap_text=wrap)
    def thin_border():
        s = Side(style="thin", color="D1D5DB")
        return Border(left=s, right=s, top=s, bottom=s)
    def thick_bottom():
        t = Side(style="medium", color=TEAL)
        n = Side(style="thin",   color="D1D5DB")
        return Border(left=n, right=n, top=n, bottom=t)

    NUM_FMT_V = r'_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)'
    NUM_FMT_N = r'_ * #,##0_ ;_ * -#,##0_ ;_ * "-"??_ ;_ @_ '
    NUM_FMT_P = '0.0"%"'

    def set_col_width(ws, cols_widths):
        for col, w in cols_widths.items():
            ws.column_dimensions[col].width = w

    def hdr_row(ws, row, vals, fill_hex=TEAL, font_hex=WHITE_HX, heights=16):
        """Tulis baris header dengan styling."""
        ws.row_dimensions[row].height = heights
        for col, val in enumerate(vals, 1):
            c = ws.cell(row=row, column=col, value=val)
            c.fill      = fill(fill_hex)
            c.font      = font(font_hex, bold=True, sz=9)
            c.alignment = align("center")
            c.border    = thin_border()

    def data_row(ws, row, vals, fmts=None, alt=False, bold=False):
        """Tulis baris data dengan styling bergantian."""
        bg = ROW_ALT if alt else WHITE_HX
        for col, val in enumerate(vals, 1):
            c = ws.cell(row=row, column=col, value=val)
            c.fill      = fill(bg)
            c.font      = font(BLACK_HX, bold=bold, sz=9)
            c.alignment = align("center" if col > 1 else "left")
            c.border    = thin_border()
            if fmts and fmts[col-1]:
                c.number_format = fmts[col-1]

    def subtotal_row(ws, row, vals, fmts=None):
        """Baris subtotal dengan background teal muda."""
        for col, val in enumerate(vals, 1):
            c = ws.cell(row=row, column=col, value=val)
            c.fill      = fill(TEAL_L)
            c.font      = font(TEAL_D, bold=True, sz=9)
            c.alignment = align("center" if col > 1 else "left")
            c.border    = thick_bottom()
            if fmts and fmts[col-1]:
                c.number_format = fmts[col-1]

    # ────────────────────────────────────────────────────────────────
    # SHEET 1 - RINGKASAN
    # ────────────────────────────────────────────────────────────────
    ws1 = wb.active
    ws1.title = "Ringkasan"
    ws1.sheet_view.showGridLines = False
    ws1.row_dimensions[1].height = 8

    # Cover header
    ws1.merge_cells("A2:H2")
    c = ws1["A2"]
    c.value = "PT. ITCI KARTIKA UTAMA"
    c.font  = font(TEAL_D, bold=True, sz=16)
    c.alignment = align("center")

    ws1.merge_cells("A3:H3")
    c = ws1["A3"]
    c.value = "LAPORAN OPERASIONAL PUHH"
    c.font  = font(BLACK_HX, bold=True, sz=13)
    c.alignment = align("center")

    ws1.merge_cells("A4:H4")
    c = ws1["A4"]
    c.value = f"Periode: {d['periode']['nama_bulan']} {d['periode']['tahun']}  |  " \
              f"Dibuat: {d['periode']['generated_at']}"
    c.font  = font(SLATE, sz=9, italic=True)
    c.alignment = align("center")

    # Garis separator
    ws1.row_dimensions[5].height = 4
    for col in range(1, 9):
        ws1.cell(row=5, column=col).fill = fill(TEAL)

    ws1.row_dimensions[6].height = 8

    # ── KPI Summary box ────────────────────────────────────────────
    lhp   = d["lhp"]
    lhc   = d["lhc"]
    pb    = d["penjualan_bulan"]
    pt    = d["penjualan_total"]
    bck   = d["bucking"]
    bckb  = d["bucking_bulan"]
    nm_bln = d["periode"]["nama_bulan"]

    kpi_sections = [
        ("PRODUKSI LHP", TEAL, [
            ("Total Batang",          _fn(lhp.get("total_batang")),       "btg"),
            ("Total Volume",          _fv(lhp.get("total_volume")),       "m³"),
            ("Jumlah Blok",           _fn(lhp.get("jumlah_blok")),        "blok"),
            ("Jumlah Jenis Kayu",     _fn(lhp.get("jumlah_jenis")),       "jenis"),
            ("Volume Meranti",        _fv(lhp.get("vol_meranti")),        "m³"),
            ("Volume RC",             _fv(lhp.get("vol_rc")),             "m³"),
        ]),
        ("STOK AKTIF (LHP + BUCKING)", GREEN, [
            ("Stok Batang (LHP+BCK)", _fn(lhp.get("stok_batang")),        "btg"),
            ("Stok Volume (LHP+BCK)", _fv(lhp.get("stok_volume")),        "m³"),
            ("Stok LHP Aktif",        _fn(lhp.get("stok_lhp_batang")),    "btg"),
            ("Stok BCK Unsold",       _fn(bck.get("total_potongan",0) - (
                                          int(pt.get("batang_bck") or 0))), "pcs"),
            ("Batang GR (Loss)",      _fn(lhp.get("batang_gr")),          "btg"),
            ("Volume GR (Loss)",      _fv(lhp.get("volume_gr")),          "m³"),
        ]),
        (f"PENJUALAN {nm_bln.upper()} INI (LOG + BCK)", BLUE, [
            ("Total Batang Terjual",  _fn(pb.get("batang")),              "btg"),
            ("Total Volume Terjual",  _fv(pb.get("volume")),              "m³"),
            ("  - Log (is_bucking=F)",_fv(pb.get("volume_log")),          "m³"),
            ("  - BCK (is_bucking=T)",_fv(pb.get("volume_bck")),          "m³"),
            ("Jumlah SKSHHK",         _fn(pb.get("skshhk")),              "dok"),
            ("Jumlah Pembeli",        _fn(pb.get("pembeli")),             "pembeli"),
        ]),
        ("PENJUALAN KUMULATIF (LOG + BCK)", BLUE, [
            ("Total Batang Terjual",  _fn(pt.get("batang")),              "btg"),
            ("Total Volume Terjual",  _fv(pt.get("volume")),              "m³"),
            ("  - Log (is_bucking=F)",_fv(pt.get("volume_log")),          "m³"),
            ("  - BCK (is_bucking=T)",_fv(pt.get("volume_bck")),          "m³"),
            ("Total SKSHHK",          _fn(pt.get("skshhk")),              "dok"),
            ("Total Pembeli",         _fn(pt.get("pembeli")),             "pembeli"),
        ]),
        (f"BUCKING {nm_bln.upper()} INI", AMBER, [
            ("Batang Dibucking",      _fn(bckb.get("batang_dibucking")),  "btg"),
            ("Total Potongan",        _fn(bckb.get("total_potongan")),    "pcs"),
            ("Volume Potongan",       _fv(bckb.get("vol_potongan")),      "m³"),
            ("Volume LHP Induk",      _fv(bckb.get("vol_lhp_induk")),     "m³"),
            ("Susut Bucking",         _fv(bckb.get("vol_susut")),         "m³"),
        ]),
        ("DATA LHC", TEAL, [
            ("Total LHC Terukur",     _fn(lhc.get("total")),              "pohon"),
            ("Belum Diproses LHP",    _fn(lhc.get("belum_lhp")),          "pohon"),
            ("Volume LHC",            _fv(lhc.get("volume")),             "m³"),
            ("Blok Aktif",            _fn(lhc.get("blok")),               "blok"),
        ]),
    ]

    row = 7
    for sec_title, sec_color, items in kpi_sections:
        # Section title
        ws1.row_dimensions[row].height = 20
        ws1.merge_cells(f"A{row}:H{row}")
        c = ws1.cell(row=row, column=1, value=f"  {sec_title}")
        c.fill      = fill(sec_color)
        c.font      = font(WHITE_HX, bold=True, sz=10)
        c.alignment = align("left", "center")
        row += 1

        # Items: 3 kolom
        chunk = [items[i:i+3] for i in range(0, len(items), 3)]
        for grp in chunk:
            ws1.row_dimensions[row].height = 15
            # Pasang data 3 per baris (label | nilai | satuan) × 3
            col_start = 1
            for i, (lbl, val, sat) in enumerate(grp):
                col_a = col_start + i*3
                ws1.cell(row=row, column=col_a,   value=lbl).font   = font(SLATE, sz=9)
                ws1.cell(row=row, column=col_a,   value=lbl).fill   = fill(GRAY_L)
                ws1.cell(row=row, column=col_a+1, value=val).font   = font(BLACK_HX, bold=True, sz=10)
                ws1.cell(row=row, column=col_a+1).alignment         = align("right")
                ws1.cell(row=row, column=col_a+2, value=sat).font   = font(SLATE, sz=8, italic=True)
            row += 1

        ws1.row_dimensions[row].height = 4
        row += 1

    set_col_width(ws1, {"A":18,"B":12,"C":6,"D":18,"E":12,"F":6,"G":18,"H":12})

    # ────────────────────────────────────────────────────────────────
    # SHEET 2 - REKAP LHP
    # ────────────────────────────────────────────────────────────────
    ws2 = wb.create_sheet("Rekap LHP")
    ws2.sheet_view.showGridLines = False

    # Title
    ws2.merge_cells("A1:K1")
    c = ws2["A1"]
    c.value = f"REKAPITULASI LHP - {d['periode']['nama_bulan'].upper()} {d['periode']['tahun']}"
    c.font  = font(WHITE_HX, bold=True, sz=11)
    c.fill  = fill(TEAL)
    c.alignment = align("center")
    ws2.row_dimensions[1].height = 22

    # Seksi A: Per Kelas Diameter
    ws2.merge_cells("A2:K2")
    ws2["A2"].value = "A.  Rekapitulasi per Kelompok Jenis & Kelas Diameter"
    ws2["A2"].font  = font(TEAL_D, bold=True, sz=10)
    ws2["A2"].fill  = fill(TEAL_L)
    ws2["A2"].alignment = align("left", "center")
    ws2.row_dimensions[2].height = 16

    HDR_KELAS = ["Kelompok Jenis","Kelas Diameter",
                 "Total Batang","Total Volume (m³)",
                 "Stok (btg)","Stok (m³)",
                 "Terjual (btg)","Terjual (m³)",
                 "Dibucking (btg)","Vol Selisih Bckg (m³)","Batang GR"]
    hdr_row(ws2, 3, HDR_KELAS)

    row = 4
    fmts_kelas = [None,None,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N]
    prev_grp = None
    grp_totals = {}
    all_tot = {k:0 for k in ["total_batang","total_volume","stok_batang","stok_volume",
                              "terjual_batang","terjual_volume","bucking_batang","bucking_vol_selisih","batang_gr"]}

    for r in d["lhp_kelas"]:
        grp = r["kelompok_jenis"]
        if prev_grp and prev_grp != grp:
            # subtotal baris group sebelumnya
            g = grp_totals[prev_grp]
            subtotal_row(ws2, row,
                [f"  SUBTOTAL {prev_grp}", "",
                 g["total_batang"],    g["total_volume"],
                 g["stok_batang"],     g["stok_volume"],
                 g["terjual_batang"],  g["terjual_volume"],
                 g["bucking_batang"],  g["bucking_vol_selisih"], g["batang_gr"]], fmts_kelas)
            row += 1

        if grp not in grp_totals:
            grp_totals[grp] = {k:0 for k in all_tot}

        vals = [grp, r.get("kelas",""),
                int(r.get("total_batang") or 0),      float(r.get("total_volume") or 0),
                int(r.get("stok_batang") or 0),       float(r.get("stok_volume") or 0),
                int(r.get("terjual_batang") or 0),    float(r.get("terjual_volume") or 0),
                int(r.get("bucking_batang") or 0),    float(r.get("bucking_vol_selisih") or 0),
                int(r.get("batang_gr") or 0)]
        data_row(ws2, row, vals, fmts_kelas, alt=(row%2==0))

        for k in all_tot:
            v = float(r.get(k) or 0)
            grp_totals[grp][k] = round(grp_totals[grp][k] + v, 2)
            all_tot[k] = round(all_tot[k] + v, 2)
        prev_grp = grp
        row += 1

    if prev_grp:
        g = grp_totals[prev_grp]
        subtotal_row(ws2, row,
            [f"  SUBTOTAL {prev_grp}", "",
             g["total_batang"],    g["total_volume"],
             g["stok_batang"],     g["stok_volume"],
             g["terjual_batang"],  g["terjual_volume"],
             g["bucking_batang"],  g["bucking_vol_selisih"], g["batang_gr"]], fmts_kelas)
        row += 1

    subtotal_row(ws2, row,
        ["  GRAND TOTAL", "",
         all_tot["total_batang"],   all_tot["total_volume"],
         all_tot["stok_batang"],    all_tot["stok_volume"],
         all_tot["terjual_batang"], all_tot["terjual_volume"],
         all_tot["bucking_batang"], all_tot["bucking_vol_selisih"], all_tot["batang_gr"]], fmts_kelas)
    row += 2

    # Seksi B: Per Blok
    ws2.merge_cells(f"A{row}:K{row}")
    ws2.cell(row=row, column=1).value = "B.  Rekapitulasi per Blok RKT"
    ws2.cell(row=row, column=1).font  = font(TEAL_D, bold=True, sz=10)
    ws2.cell(row=row, column=1).fill  = fill(TEAL_L)
    ws2.cell(row=row, column=1).alignment = align("left","center")
    ws2.row_dimensions[row].height = 16
    row += 1

    HDR_BLOK = ["Blok RKT (Kode Lengkap)","Singkatan",
                "Total Batang","Total Volume (m³)",
                "Stok (btg)","Stok (m³)",
                "Terjual (btg)","Terjual (m³)",
                "Dibucking (btg)","Jumlah Jenis","% Terjual"]
    hdr_row(ws2, row, HDR_BLOK)
    row += 1
    fmts_blok = [None,None,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_N,NUM_FMT_P]
    bt2 = {k:0 for k in ["total_batang","total_volume","stok_batang","stok_volume",
                          "terjual_batang","terjual_volume","bucking_batang"]}

    for i, r in enumerate(d["lhp_blok"]):
        pct = _pct(r.get("terjual_batang"), r.get("total_batang"))
        vals = [r.get("kode_blok",""), r.get("blok_singkat",""),
                int(r.get("total_batang") or 0),   float(r.get("total_volume") or 0),
                int(r.get("stok_batang") or 0),    float(r.get("stok_volume") or 0),
                int(r.get("terjual_batang") or 0), float(r.get("terjual_volume") or 0),
                int(r.get("bucking_batang") or 0), int(r.get("jumlah_jenis") or 0), pct/100]
        data_row(ws2, row, vals, fmts_blok, alt=(i%2==0))
        for k in bt2:
            bt2[k] = round(bt2[k] + float(r.get(k) or 0), 2)
        row += 1

    subtotal_row(ws2, row,
        ["  TOTAL", "",
         bt2["total_batang"],   bt2["total_volume"],
         bt2["stok_batang"],    bt2["stok_volume"],
         bt2["terjual_batang"], bt2["terjual_volume"],
         bt2["bucking_batang"], "", _pct(bt2["terjual_batang"],bt2["total_batang"])/100], fmts_blok)

    set_col_width(ws2, {"A":28,"B":14,"C":13,"D":16,"E":13,"F":16,"G":13,"H":16,"I":13,"J":13,"K":10})

    # ────────────────────────────────────────────────────────────────
    # SHEET 3 - REKAP PENJUALAN
    # ────────────────────────────────────────────────────────────────
    ws3 = wb.create_sheet("Rekap Penjualan")
    ws3.sheet_view.showGridLines = False

    ws3.merge_cells("A1:H1")
    c = ws3["A1"]
    c.value = f"REKAPITULASI PENJUALAN - {d['periode']['nama_bulan'].upper()} {d['periode']['tahun']}"
    c.font  = font(WHITE_HX, bold=True, sz=11)
    c.fill  = fill(BLUE)
    c.alignment = align("center")
    ws3.row_dimensions[1].height = 22

    # Seksi A: Per Pembeli
    ws3.merge_cells("A2:H2")
    ws3["A2"].value = "A.  Rekap Penjualan per Pembeli - Log + Bucking (Kumulatif)"
    ws3["A2"].font  = font(BLUE, bold=True, sz=10)
    ws3["A2"].fill  = fill(BLUE_L)
    ws3["A2"].alignment = align("left","center")
    ws3.row_dimensions[2].height = 16

    HDR_PBL = ["No","Nama Pembeli","Batang","Volume (m³)","SKSHHK","Vol Meranti (m³)","Vol RC (m³)","Tgl Terakhir"]
    hdr_row(ws3, 3, HDR_PBL, fill_hex=BLUE)

    row = 4
    fmts_pbl = [None,None,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_V,None]
    t_pbl = {"batang":0,"volume":0.0,"skshhk":0,"vol_meranti":0.0,"vol_rc":0.0}

    for i, r in enumerate(d["penjualan_pembeli"]):
        vals = [i+1, r.get("pembeli",""),
                int(r.get("batang") or 0),     float(r.get("volume") or 0),
                int(r.get("skshhk") or 0),
                float(r.get("vol_meranti") or 0), float(r.get("vol_rc") or 0),
                str(r.get("tgl_terakhir",""))[:10]]
        data_row(ws3, row, vals, fmts_pbl, alt=(i%2==0))
        for k in t_pbl:
            t_pbl[k] = round(t_pbl[k] + float(r.get(k) or 0), 2)
        row += 1

    subtotal_row(ws3, row,
        ["","  TOTAL",
         t_pbl["batang"], t_pbl["volume"],
         t_pbl["skshhk"],
         t_pbl["vol_meranti"], t_pbl["vol_rc"], ""], fmts_pbl)
    row += 2

    # Seksi B: Per Bulan
    ws3.merge_cells(f"A{row}:H{row}")
    ws3.cell(row=row, column=1).value = "B.  Trend Penjualan per Bulan - Log + Bucking (12 Bulan Terakhir)"
    ws3.cell(row=row, column=1).font  = font(BLUE, bold=True, sz=10)
    ws3.cell(row=row, column=1).fill  = fill(BLUE_L)
    ws3.cell(row=row, column=1).alignment = align("left","center")
    ws3.row_dimensions[row].height = 16
    row += 1

    HDR_BLN = ["Bulan","Periode","Batang","Volume (m³)","SKSHHK","Vol Meranti (m³)","Vol RC (m³)","% Meranti"]
    hdr_row(ws3, row, HDR_BLN, fill_hex=BLUE)
    row += 1
    fmts_bln = [None,None,NUM_FMT_N,NUM_FMT_V,NUM_FMT_N,NUM_FMT_V,NUM_FMT_V,NUM_FMT_P]
    t_bln = {"batang":0,"volume":0.0,"skshhk":0,"vol_meranti":0.0,"vol_rc":0.0}

    for i, r in enumerate(d["penjualan_bulanan"]):
        # Parse bulan_key YYYY-MM
        bk   = r.get("bulan_key","")
        try:
            th, bl = int(bk[:4]), int(bk[5:7])
            label_bln = f"{BULAN_ID[bl]} {th}"
        except Exception:
            label_bln = r.get("label","")
        pct_mer = _pct(r.get("vol_meranti"), r.get("volume"))/100
        vals = [i+1, label_bln,
                int(r.get("batang") or 0),     float(r.get("volume") or 0),
                int(r.get("skshhk") or 0),
                float(r.get("vol_meranti") or 0), float(r.get("vol_rc") or 0), pct_mer]
        data_row(ws3, row, vals, fmts_bln, alt=(i%2==0))
        for k in t_bln:
            t_bln[k] = round(t_bln[k] + float(r.get(k) or 0), 2)
        row += 1

    subtotal_row(ws3, row,
        ["","  TOTAL",
         t_bln["batang"], t_bln["volume"],
         t_bln["skshhk"],
         t_bln["vol_meranti"], t_bln["vol_rc"],
         _pct(t_bln["vol_meranti"],t_bln["volume"])/100], fmts_bln)

    set_col_width(ws3, {"A":5,"B":24,"C":12,"D":16,"E":10,"F":18,"G":14,"H":11})

    # ────────────────────────────────────────────────────────────────
    # SHEET 4 - STOK & BUCKING
    # ────────────────────────────────────────────────────────────────
    ws4 = wb.create_sheet("Stok & Bucking")
    ws4.sheet_view.showGridLines = False

    ws4.merge_cells("A1:F1")
    c = ws4["A1"]
    c.value = f"STOK AKTIF & BUCKING - {d['periode']['nama_bulan'].upper()} {d['periode']['tahun']}"
    c.font  = font(WHITE_HX, bold=True, sz=11)
    c.fill  = fill(GREEN.replace("#","") if GREEN.startswith("#") else "16a34a")
    c.alignment = align("center")
    ws4.row_dimensions[1].height = 22

    # Stok per jenis
    ws4.merge_cells("A2:F2")
    ws4["A2"].value = "A.  Stok Aktif per Jenis Kayu (Top 25)"
    ws4["A2"].font  = font("16a34a", bold=True, sz=10)
    ws4["A2"].fill  = fill("f0fdf4")
    ws4["A2"].alignment = align("left","center")
    ws4.row_dimensions[2].height = 16

    HDR_STK = ["No","Jenis Kayu","Kelompok","Batang Stok","Volume Stok (m³)","% dari Stok Total"]
    hdr_row(ws4, 3, HDR_STK, fill_hex="16a34a")

    row = 4
    fmts_stk = [None,None,None,NUM_FMT_N,NUM_FMT_V,NUM_FMT_P]
    total_stk_b = sum(int(r.get("batang") or 0) for r in d["stok_jenis"])
    total_stk_v = sum(float(r.get("volume") or 0) for r in d["stok_jenis"])

    for i, r in enumerate(d["stok_jenis"]):
        pct_stk = _pct(r.get("volume"), total_stk_v)/100
        vals = [i+1, r.get("jenis",""), r.get("kelompok_jenis",""),
                int(r.get("batang") or 0), float(r.get("volume") or 0), pct_stk]
        data_row(ws4, row, vals, fmts_stk, alt=(i%2==0))
        row += 1

    subtotal_row(ws4, row,
        ["","  TOTAL STOK","", total_stk_b, total_stk_v, 1.0], fmts_stk)
    row += 2

    # Bucking section
    ws4.merge_cells(f"A{row}:F{row}")
    ws4.cell(row=row, column=1).value = "B.  Ringkasan Proses Bucking"
    ws4.cell(row=row, column=1).font  = font(AMBER, bold=True, sz=10)
    ws4.cell(row=row, column=1).fill  = fill(AMBER_L.replace("#","") if AMBER_L.startswith("#") else "fffbeb")
    ws4.cell(row=row, column=1).alignment = align("left","center")
    ws4.row_dimensions[row].height = 16
    row += 1

    bck = d["bucking"]
    hdr_row(ws4, row, ["Parameter","Nilai","Satuan","","",""], fill_hex=AMBER.replace("#","") if AMBER.startswith("#") else "d97706")
    row += 1

    bck_rows = [
        ("Batang Asli Dibucking",       _fn(bck.get("batang_dibucking")),  "batang"),
        ("Total Potongan Dihasilkan",   _fn(bck.get("total_potongan")),    "pcs"),
        ("Volume LHP Induk (Sebelum)",  _fv(bck.get("vol_lhp_induk")),    "m³"),
        ("Volume Potongan (Sesudah)",   _fv(bck.get("vol_potongan")),      "m³"),
        ("Susut Volume Bucking",        _fv(bck.get("vol_susut")),         "m³"),
        ("% Susut",                     f"{_pct(bck.get('vol_susut'), bck.get('vol_lhp_induk'))}","%" ),
    ]
    for i, (lbl, val, sat) in enumerate(bck_rows):
        ws4.cell(row=row, column=1, value=lbl).font  = font(SLATE, sz=9)
        ws4.cell(row=row, column=1).fill = fill(GRAY_L)
        ws4.cell(row=row, column=2, value=val).font  = font(BLACK_HX, bold=True, sz=10)
        ws4.cell(row=row, column=2).alignment = align("right")
        ws4.cell(row=row, column=3, value=sat).font  = font(SLATE, sz=8, italic=True)
        row += 1

    set_col_width(ws4, {"A":28,"B":14,"C":10,"D":5,"E":5,"F":5})

    # ────────────────────────────────────────────────────────────────
    # Print settings semua sheet
    # ────────────────────────────────────────────────────────────────
    for ws in [ws1, ws2, ws3, ws4]:
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
        ws.page_setup.paperSize   = ws.PAPERSIZE_A4
        ws.page_setup.fitToPage   = True
        ws.page_margins.left = ws.page_margins.right = 0.5
        ws.page_margins.top  = ws.page_margins.bottom = 0.5
        ws.oddHeader.center.text  = "&B&14 PUHH - PT. ITCI Kartika Utama"
        ws.oddFooter.left.text    = f"Periode: {d['periode']['nama_bulan']} {d['periode']['tahun']}"
        ws.oddFooter.center.text  = f"Dibuat: {d['periode']['generated_at']}"
        ws.oddFooter.right.text   = "Hal. &P dari &N"

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ══════════════════════════════════════════════════════════════════════
#  PDF REPORT
# ══════════════════════════════════════════════════════════════════════

def buat_laporan_pdf(tahun: int, bulan: int) -> bytes:
    from reportlab.lib             import colors
    from reportlab.lib.pagesizes   import A4, landscape
    from reportlab.lib.styles      import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units       import cm, mm
    from reportlab.lib.colors      import HexColor
    from reportlab.lib.enums       import TA_CENTER, TA_LEFT, TA_RIGHT
    from reportlab.platypus        import (SimpleDocTemplate, Table, TableStyle,
                                           Paragraph, Spacer, HRFlowable, PageBreak,
                                           KeepTogether)

    d = get_report_data(tahun, bulan)

    TEAL   = HexColor("#0d7a6e")
    TEAL_L = HexColor("#e8f8f6")
    TEAL_D = HexColor("#0a5c53")
    BLUE   = HexColor("#1a6fc4")
    BLUE_L = HexColor("#dbeafe")
    AMBER  = HexColor("#d97706")
    AMBER_L= HexColor("#fffbeb")
    GREEN  = HexColor("#16a34a")
    GREEN_L= HexColor("#f0fdf4")
    SLATE  = HexColor("#475569")
    GRAY_L = HexColor("#f8fafc")
    WHITE  = colors.white
    BLACK  = HexColor("#0f172a")
    ALT    = HexColor("#f0fdf9")

    # ── Styles ────────────────────────────────────────────────────
    styles = getSampleStyleSheet()
    H1 = ParagraphStyle("H1", fontName="Helvetica-Bold",   fontSize=16, textColor=TEAL_D,  spaceAfter=2,  alignment=TA_CENTER)
    H2 = ParagraphStyle("H2", fontName="Helvetica-Bold",   fontSize=12, textColor=BLACK,   spaceAfter=2,  alignment=TA_CENTER)
    H3 = ParagraphStyle("H3", fontName="Helvetica-Bold",   fontSize=10, textColor=TEAL_D,  spaceBefore=8, spaceAfter=4)
    SUB= ParagraphStyle("SUB",fontName="Helvetica-Oblique",fontSize=9,  textColor=SLATE,   spaceAfter=12, alignment=TA_CENTER)
    NM = ParagraphStyle("NM", fontName="Helvetica",        fontSize=8,  textColor=BLACK)

    def tbl_style(header_color, alt_color=ALT, col_widths=None):
        return TableStyle([
            # Header
            ('BACKGROUND',  (0,0), (-1,0), header_color),
            ('TEXTCOLOR',   (0,0), (-1,0), WHITE),
            ('FONTNAME',    (0,0), (-1,0), 'Helvetica-Bold'),
            ('FONTSIZE',    (0,0), (-1,0), 8),
            ('ALIGN',       (0,0), (-1,0), 'CENTER'),
            ('VALIGN',      (0,0), (-1,-1),'MIDDLE'),
            # Data
            ('FONTNAME',    (0,1), (-1,-1), 'Helvetica'),
            ('FONTSIZE',    (0,1), (-1,-1), 8),
            ('ROWBACKGROUNDS',(0,1),(-1,-1),[WHITE, alt_color]),
            # Grid
            ('GRID',        (0,0), (-1,-1), 0.3, HexColor("#D1D5DB")),
            ('LINEBELOW',   (0,0), (-1,0),  1.0, header_color),
            # Padding
            ('TOPPADDING',  (0,0), (-1,-1), 3),
            ('BOTTOMPADDING',(0,0),(-1,-1), 3),
            ('LEFTPADDING', (0,0), (-1,-1), 5),
            ('RIGHTPADDING',(0,0), (-1,-1), 5),
        ])

    def subtotal_style(base_style, rows_total, ncols):
        """Tambahkan styling baris subtotal (baris terakhir)."""
        s = TableStyle([
            ('BACKGROUND',  (0, rows_total-1), (-1, rows_total-1), TEAL_L),
            ('TEXTCOLOR',   (0, rows_total-1), (-1, rows_total-1), TEAL_D),
            ('FONTNAME',    (0, rows_total-1), (-1, rows_total-1), 'Helvetica-Bold'),
            ('LINEABOVE',   (0, rows_total-1), (-1, rows_total-1), 1.0, TEAL),
        ])
        return base_style + s

    # ── Page header/footer ─────────────────────────────────────────
    def _header(canvas, doc):
        canvas.saveState()
        w, h = doc.pagesize
        # Top bar
        canvas.setFillColor(TEAL)
        canvas.rect(0, h-22*mm, w, 22*mm, fill=1, stroke=0)
        canvas.setFillColor(WHITE)
        canvas.setFont("Helvetica-Bold", 11)
        canvas.drawCentredString(w/2, h-10*mm, "PT. ITCI KARTIKA UTAMA - LAPORAN OPERASIONAL PUHH")
        canvas.setFont("Helvetica", 8)
        canvas.drawCentredString(w/2, h-16*mm,
            f"Periode: {d['periode']['nama_bulan']} {d['periode']['tahun']}  |  "
            f"Dibuat: {d['periode']['generated_at']}")
        # Bottom bar
        canvas.setFillColor(TEAL)
        canvas.rect(0, 0, w, 8*mm, fill=1, stroke=0)
        canvas.setFillColor(WHITE)
        canvas.setFont("Helvetica", 7)
        canvas.drawString(10*mm, 2.5*mm, "PUHH v2 - PT. ITCI Kartika Utama")
        canvas.drawCentredString(w/2, 2.5*mm, "Dokumen ini digenerate secara otomatis dari sistem")
        canvas.drawRightString(w-10*mm, 2.5*mm, f"Hal. {doc.page}")
        canvas.restoreState()

    # ── Build PDF ─────────────────────────────────────────────────
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf, pagesize=landscape(A4),
        leftMargin=1.5*cm, rightMargin=1.5*cm,
        topMargin=2.8*cm,  bottomMargin=1.5*cm,
        title=f"Laporan PUHH {d['periode']['nama_bulan']} {d['periode']['tahun']}",
        author="PUHH v2 PT. ITCI Kartika Utama",
    )
    page_w = landscape(A4)[0] - 3*cm

    story = []
    lhp   = d["lhp"]
    lhc   = d["lhc"]
    pb    = d["penjualan_bulan"]
    pt    = d["penjualan_total"]
    bck   = d["bucking"]
    bckb  = d["bucking_bulan"]
    nm_bln = d["periode"]["nama_bulan"]

    # ── HALAMAN 1: RINGKASAN ──────────────────────────────────────
    story.append(Paragraph("RINGKASAN EKSEKUTIF", H1))
    story.append(Spacer(1, 3*mm))

    kpi_data = [
        ["INDIKATOR", "NILAI", "SATUAN", "INDIKATOR", "NILAI", "SATUAN"],
        ["Total Batang LHP",             _fn(lhp.get("total_batang")),   "batang",
         "Stok Aktif (LHP+BCK)",         _fn(lhp.get("stok_batang")),    "batang"],
        ["Total Volume LHP",             _fv(lhp.get("total_volume")),   "m³",
         "Stok Volume (LHP+BCK)",        _fv(lhp.get("stok_volume")),    "m³"],
        ["Volume Meranti",               _fv(lhp.get("vol_meranti")),    "m³",
         "Volume RC",                    _fv(lhp.get("vol_rc")),         "m³"],
        ["Total Terjual (Log+BCK)",      _fn(pt.get("batang")),          "batang",
         "Volume Terjual (Log+BCK)",     _fv(pt.get("volume")),          "m³"],
        ["SKSHHK Total",                 _fn(pt.get("skshhk")),          "dokumen",
         "Jumlah Pembeli",               _fn(pt.get("pembeli")),         "pembeli"],
        [f"Penjualan {nm_bln} (Log+BCK)",_fn(pb.get("batang")),          "batang",
         f"Volume {nm_bln} (Log+BCK)",   _fv(pb.get("volume")),          "m³"],
        [f"Dibucking {nm_bln}",          _fn(bckb.get("batang_dibucking")),"batang",
         f"Susut Bucking {nm_bln}",      _fv(bckb.get("vol_susut")),     "m³"],
        ["Batang GR (Loss)",             _fn(lhp.get("batang_gr")),      "batang",
         "Volume GR",                    _fv(lhp.get("volume_gr")),      "m³"],
        ["LHC Terukur",                  _fn(lhc.get("total")),          "pohon",
         "LHC Belum LHP",                _fn(lhc.get("belum_lhp")),      "pohon"],
    ]
    cw  = page_w/6
    tbl = Table(kpi_data, colWidths=[cw*1.8, cw*0.8, cw*0.5]*2)
    ts  = tbl_style(TEAL)
    # Styling khusus kolom teks
    ts.add('ALIGN', (0,1), (0,-1), 'LEFT')
    ts.add('ALIGN', (3,1), (3,-1), 'LEFT')
    ts.add('FONTNAME', (1,1), (1,-1), 'Helvetica-Bold')
    ts.add('FONTNAME', (4,1), (4,-1), 'Helvetica-Bold')
    ts.add('TEXTCOLOR', (1,1),(1,-1), TEAL_D)
    ts.add('TEXTCOLOR', (4,1),(4,-1), TEAL_D)
    tbl.setStyle(ts)
    story.append(tbl)
    story.append(Spacer(1, 6*mm))

    # ── HALAMAN 2: REKAP LHP ──────────────────────────────────────
    story.append(PageBreak())
    story.append(Paragraph("REKAPITULASI LHP PER KELOMPOK JENIS & KELAS DIAMETER", H3))

    kelas_hdrs = ["Kelompok","Kelas","Total Btg","Total Vol (m³)",
                  "Stok (btg)","Stok (m³)","Terjual (btg)","Terjual (m³)",
                  "Bucking (btg)","Vol Selisih Bckg (m³)","GR"]
    kelas_data = [kelas_hdrs]
    _kelas_keys = ["total_batang","total_volume","stok_batang","stok_volume",
                   "terjual_batang","terjual_volume","bucking_batang","bucking_vol_selisih","batang_gr"]
    grp_subs  = {}
    grp_order = []
    _kelas_grand = [0]*9
    _prev_grp_k  = None

    for r in d["lhp_kelas"]:
        grp = r["kelompok_jenis"]
        if grp not in grp_subs:
            grp_subs[grp] = [0]*9
            grp_order.append(grp)
        # Sisipkan subtotal saat grup berganti
        if _prev_grp_k and _prev_grp_k != grp:
            s = grp_subs[_prev_grp_k]
            kelas_data.append([f"SUBTOTAL {_prev_grp_k}", "",
                _fn(s[0]), _fv(s[1]), _fn(s[2]), _fv(s[3]),
                _fn(s[4]), _fv(s[5]), _fn(s[6]), _fv(s[7]), _fn(s[8])])
        kelas_data.append([
            grp, r.get("kelas",""),
            _fn(r.get("total_batang")),       _fv(r.get("total_volume")),
            _fn(r.get("stok_batang")),        _fv(r.get("stok_volume")),
            _fn(r.get("terjual_batang")),     _fv(r.get("terjual_volume")),
            _fn(r.get("bucking_batang")),     _fv(r.get("bucking_vol_selisih")),
            _fn(r.get("batang_gr")),
        ])
        for i, k in enumerate(_kelas_keys):
            v = float(r.get(k) or 0)
            grp_subs[grp][i]    = round(grp_subs[grp][i] + v, 2)
            _kelas_grand[i]     = round(_kelas_grand[i] + v, 2)
        _prev_grp_k = grp

    # Subtotal group terakhir
    if _prev_grp_k:
        s = grp_subs[_prev_grp_k]
        kelas_data.append([f"SUBTOTAL {_prev_grp_k}", "",
            _fn(s[0]), _fv(s[1]), _fn(s[2]), _fv(s[3]),
            _fn(s[4]), _fv(s[5]), _fn(s[6]), _fv(s[7]), _fn(s[8])])

    # Grand total
    g = _kelas_grand
    kelas_data.append(["GRAND TOTAL", "",
        _fn(g[0]), _fv(g[1]), _fn(g[2]), _fv(g[3]),
        _fn(g[4]), _fv(g[5]), _fn(g[6]), _fv(g[7]), _fn(g[8])])

    cw_k = page_w / 11
    tbl2 = Table(kelas_data, colWidths=[cw_k*1.4, cw_k*0.85] + [cw_k*0.875]*9)
    ts2  = tbl_style(TEAL)
    # Highlight subtotal dan grand total
    for ri, row_ in enumerate(kelas_data[1:], 1):
        if row_[0] and (row_[0].startswith("SUBTOTAL") or row_[0] == "GRAND TOTAL"):
            ts2.add('BACKGROUND', (0,ri), (-1,ri), TEAL_L)
            ts2.add('FONTNAME',   (0,ri), (-1,ri), 'Helvetica-Bold')
            ts2.add('TEXTCOLOR',  (0,ri), (-1,ri), TEAL_D)
    tbl2.setStyle(ts2)
    story.append(tbl2)
    story.append(Spacer(1, 5*mm))

    # Rekap per blok
    story.append(Paragraph("REKAPITULASI LHP PER BLOK RKT", H3))
    blok_hdrs = ["Blok RKT","Total Batang","Total Vol (m³)","Stok (btg)","Stok (m³)",
                 "Terjual (btg)","Terjual (m³)","Dibucking (btg)","% Terjual"]
    blok_data = [blok_hdrs]
    t_blok    = [0]*8
    for r in d["lhp_blok"]:
        pct = _pct(r.get("terjual_batang"), r.get("total_batang"))
        blok_data.append([
            r.get("kode_blok",""),
            _fn(r.get("total_batang")),   _fv(r.get("total_volume")),
            _fn(r.get("stok_batang")),    _fv(r.get("stok_volume")),
            _fn(r.get("terjual_batang")), _fv(r.get("terjual_volume")),
            _fn(r.get("bucking_batang")), f"{pct}%",
        ])
        for i, k in enumerate(["total_batang","total_volume","stok_batang","stok_volume",
                                "terjual_batang","terjual_volume","bucking_batang"]):
            t_blok[i] = round(t_blok[i] + float(r.get(k) or 0), 2)

    blok_data.append(["TOTAL",
        _fn(t_blok[0]), _fv(t_blok[1]),
        _fn(t_blok[2]), _fv(t_blok[3]),
        _fn(t_blok[4]), _fv(t_blok[5]),
        _fn(t_blok[6]), f"{_pct(t_blok[4],t_blok[0])}%"])

    cw_b = page_w / 9
    tbl3 = Table(blok_data, colWidths=[cw_b*2.0]+[cw_b*0.875]*8)
    ts3  = tbl_style(TEAL)
    ts3.add('BACKGROUND', (0, len(blok_data)-1), (-1,-1), TEAL_L)
    ts3.add('FONTNAME',   (0, len(blok_data)-1), (-1,-1), 'Helvetica-Bold')
    ts3.add('TEXTCOLOR',  (0, len(blok_data)-1), (-1,-1), TEAL_D)
    tbl3.setStyle(ts3)
    story.append(tbl3)

    # ── HALAMAN 3: PENJUALAN ──────────────────────────────────────
    story.append(PageBreak())
    story.append(Paragraph("REKAPITULASI PENJUALAN PER PEMBELI (Log + Bucking)", H3))

    pbl_hdrs = ["No","Nama Pembeli","Batang","Volume (m³)","SKSHHK","Vol Meranti (m³)","Vol RC (m³)","Tgl Terakhir"]
    pbl_data = [pbl_hdrs]
    t_pbl    = [0]*5

    for i, r in enumerate(d["penjualan_pembeli"]):
        pbl_data.append([
            i+1, r.get("pembeli",""),
            _fn(r.get("batang")),  _fv(r.get("volume")),
            _fn(r.get("skshhk")),
            _fv(r.get("vol_meranti")), _fv(r.get("vol_rc")),
            str(r.get("tgl_terakhir",""))[:10],
        ])
        for j, k in enumerate(["batang","volume","skshhk","vol_meranti","vol_rc"]):
            t_pbl[j] = round(t_pbl[j] + float(r.get(k) or 0), 2)

    pbl_data.append(["","TOTAL", _fn(t_pbl[0]), _fv(t_pbl[1]), _fn(t_pbl[2]),
                     _fv(t_pbl[3]), _fv(t_pbl[4]), ""])
    cw_p = page_w / 8
    tbl4 = Table(pbl_data, colWidths=[cw_p*0.4, cw_p*2.2, cw_p*0.7, cw_p*0.9,
                                      cw_p*0.6, cw_p*1.0, cw_p*0.9, cw_p*0.8])
    ts4  = tbl_style(BLUE, HexColor("#f0f4ff"))
    ts4.add('BACKGROUND', (0, len(pbl_data)-1), (-1,-1), BLUE_L)
    ts4.add('FONTNAME',   (0, len(pbl_data)-1), (-1,-1), 'Helvetica-Bold')
    ts4.add('TEXTCOLOR',  (0, len(pbl_data)-1), (-1,-1), BLUE)
    ts4.add('ALIGN',      (1,1), (1,-1), 'LEFT')
    tbl4.setStyle(ts4)
    story.append(tbl4)
    story.append(Spacer(1, 5*mm))

    story.append(Paragraph("TREND PENJUALAN 12 BULAN TERAKHIR (Log + Bucking)", H3))
    bln_hdrs = ["Bulan","Batang","Volume (m³)","SKSHHK","Vol Meranti (m³)","Vol RC (m³)","% Meranti"]
    bln_data = [bln_hdrs]
    t_bln    = [0]*5

    for r in d["penjualan_bulanan"]:
        bk = r.get("bulan_key","")
        try:
            th, bl = int(bk[:4]), int(bk[5:7])
            lbl = f"{BULAN_ID[bl]} {th}"
        except Exception:
            lbl = r.get("label","")
        pct_mer = f"{_pct(r.get('vol_meranti'), r.get('volume'))}%"
        bln_data.append([lbl,
            _fn(r.get("batang")),  _fv(r.get("volume")),
            _fn(r.get("skshhk")),
            _fv(r.get("vol_meranti")), _fv(r.get("vol_rc")), pct_mer])
        for j, k in enumerate(["batang","volume","skshhk","vol_meranti","vol_rc"]):
            t_bln[j] = round(t_bln[j] + float(r.get(k) or 0), 2)

    bln_data.append(["TOTAL", _fn(t_bln[0]), _fv(t_bln[1]), _fn(t_bln[2]),
                     _fv(t_bln[3]), _fv(t_bln[4]),
                     f"{_pct(t_bln[3],t_bln[1])}%"])
    cw_bl = page_w / 7
    tbl5  = Table(bln_data, colWidths=[cw_bl*1.4]+[cw_bl*0.93]*6)
    ts5   = tbl_style(BLUE, HexColor("#f0f4ff"))
    ts5.add('BACKGROUND', (0, len(bln_data)-1), (-1,-1), BLUE_L)
    ts5.add('FONTNAME',   (0, len(bln_data)-1), (-1,-1), 'Helvetica-Bold')
    ts5.add('TEXTCOLOR',  (0, len(bln_data)-1), (-1,-1), BLUE)
    tbl5.setStyle(ts5)
    story.append(tbl5)

    # ── HALAMAN 4: STOK & BUCKING ─────────────────────────────────
    story.append(PageBreak())
    story.append(Paragraph("STOK AKTIF PER JENIS KAYU", H3))

    stk_hdrs = ["No","Jenis Kayu","Kelompok","Batang","Volume (m³)","% dari Stok"]
    stk_data = [stk_hdrs]
    total_sv = sum(float(r.get("volume") or 0) for r in d["stok_jenis"])
    total_sb = sum(int(r.get("batang") or 0)   for r in d["stok_jenis"])

    for i, r in enumerate(d["stok_jenis"]):
        pct = f"{_pct(r.get('volume'), total_sv)}%"
        stk_data.append([i+1, r.get("jenis",""), r.get("kelompok_jenis",""),
                         _fn(r.get("batang")), _fv(r.get("volume")), pct])

    stk_data.append(["","TOTAL","", _fn(total_sb), _fv(total_sv), "100%"])
    cw_s  = page_w / 6
    tbl6  = Table(stk_data, colWidths=[cw_s*0.4, cw_s*2.0, cw_s*0.8, cw_s*0.8, cw_s*1.1, cw_s*0.9])
    ts6   = tbl_style(GREEN, GREEN_L)
    ts6.add('BACKGROUND', (0, len(stk_data)-1), (-1,-1), GREEN_L)
    ts6.add('FONTNAME',   (0, len(stk_data)-1), (-1,-1), 'Helvetica-Bold')
    ts6.add('TEXTCOLOR',  (0, len(stk_data)-1), (-1,-1), GREEN)
    ts6.add('ALIGN',      (1,1), (1,-1), 'LEFT')
    tbl6.setStyle(ts6)
    story.append(tbl6)
    story.append(Spacer(1, 8*mm))

    # Bucking summary
    story.append(Paragraph("RINGKASAN PROSES BUCKING", H3))
    bck_hdrs = ["Parameter","Nilai","Satuan","Keterangan"]
    bck_rows = [bck_hdrs,
        ["Batang Asli yang Dibucking",  _fn(bck.get("batang_dibucking")), "batang",   "Jumlah batang unik yang dipotong"],
        ["Total Potongan Dihasilkan",   _fn(bck.get("total_potongan")),   "pcs",      "Jumlah semua potongan hasil bucking"],
        ["Volume LHP Induk (Sebelum)",  _fv(bck.get("vol_lhp_induk")),   "m³",       "Volume asli sebelum proses bucking"],
        ["Volume Total Potongan",       _fv(bck.get("vol_potongan")),     "m³",       "Volume total setelah dipotong"],
        ["Susut Volume Bucking",        _fv(bck.get("vol_susut")),        "m³",       "Selisih = LHP Induk − Total Potongan"],
        ["% Susut",                     f"{_pct(bck.get('vol_susut'), bck.get('vol_lhp_induk'))}%", "",
                                                                                      "Persentase kehilangan volume"],
    ]
    cw_bk = page_w / 4
    tbl7  = Table(bck_rows, colWidths=[cw_bk*1.4, cw_bk*0.7, cw_bk*0.5, cw_bk*1.4])
    ts7   = tbl_style(AMBER, AMBER_L)
    ts7.add('ALIGN', (0,1), (0,-1), 'LEFT')
    ts7.add('ALIGN', (3,1), (3,-1), 'LEFT')
    ts7.add('FONTNAME', (1,1), (1,-1), 'Helvetica-Bold')
    ts7.add('TEXTCOLOR', (1,1),(1,-1), HexColor("#92400e"))
    tbl7.setStyle(ts7)
    story.append(tbl7)

    doc.build(story, onFirstPage=_header, onLaterPages=_header)
    buf.seek(0)
    return buf.read()

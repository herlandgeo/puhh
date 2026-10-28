"""
routes/dashboard.py - Dashboard SIPUHH v2 (rewrite: simple & audited)

Endpoint utama:
- GET /api/dashboard/overview  → semua data dashboard 1 call
- GET /api/dashboard/alert     → notifikasi (dipakai Layout)
- GET /api/dashboard/search    → global search (dipakai Layout)
- GET /api/dashboard/report/*  → download laporan bulanan

Sumber: t_lhp_batang, t_bucking, t_penjualan, t_lhc_pengukuran
Stok aktif = LHP AKTIF + bucking potongan yang belum terjual.
"""
from flask import Blueprint, jsonify, request, send_file
from flask_jwt_extended import jwt_required
from database import query
from utils.urutan import sql_urut_blok
from datetime import datetime
import io

bp_dashboard = Blueprint("dashboard", __name__, url_prefix="/api/dashboard")


@bp_dashboard.route("/overview")
@jwt_required()
def overview():
    # ── Filter periode (opsional) ────────────────────────────
    try:
        tahun = int(request.args.get("tahun") or 0) or None
    except: tahun = None
    try:
        bulan = int(request.args.get("bulan") or 0) or None
    except: bulan = None
    if bulan and not (1 <= bulan <= 12): bulan = None

    def df(col):
        """Generate ' AND EXTRACT(...)=...' clause murni dari kolom tanggal."""
        if not tahun and not bulan: return ""
        s = ""
        if tahun: s += f" AND EXTRACT(YEAR FROM {col})={tahun}"
        if bulan: s += f" AND EXTRACT(MONTH FROM {col})={bulan}"
        return s

    f_lhp  = df("tanggal_lhp")
    f_lhc  = df("tanggal_lhc")
    f_pgk  = df("tanggal_pengukuran")
    f_bck  = df("b.tanggal_bucking")
    f_jual = df("tanggal_skshhk")

    # ── KPI dasar ────────────────────────────────────────────
    lhp = query(f"""
        SELECT
            COUNT(*)                                           AS lhp_total_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)       AS lhp_total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')        AS lhp_aktif_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,2) AS lhp_aktif_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')      AS lhp_terjual_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric,2) AS lhp_terjual_volume,
            COUNT(*) FILTER(WHERE status_baris='DIBUCKING')    AS lhp_dibucking_batang,
            COUNT(DISTINCT no_lhp) FILTER(WHERE no_lhp IS NOT NULL AND no_lhp<>'') AS jumlah_lhp,
            COUNT(DISTINCT kode_blok) FILTER(WHERE kode_blok IS NOT NULL)          AS jumlah_blok
        FROM t_lhp_batang
        WHERE status_baris <> 'VOID' {f_lhp}
    """, one=True)

    bck = query(f"""
        SELECT
            COUNT(*)                                          AS bck_unsold_batang,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,2)    AS bck_unsold_volume,
            (SELECT COUNT(*) FROM t_bucking b2 WHERE 1=1 {df('b2.tanggal_bucking')})  AS bck_total_potongan
        FROM t_bucking b
        WHERE NOT EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
        ) {f_bck}
    """, one=True)

    # Stok riil = LHP AKTIF + bucking unsold
    stok_batang = int(lhp["lhp_aktif_batang"] or 0) + int(bck["bck_unsold_batang"] or 0)
    stok_volume = round(float(lhp["lhp_aktif_volume"] or 0) + float(bck["bck_unsold_volume"] or 0), 2)

    lhc = query(f"""
        SELECT
            COUNT(*)                                              AS lhc_total,
            0                                                     AS lhc_sudah,
            0                                                     AS lhc_belum,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)         AS lhc_volume
        FROM t_lhc
        WHERE 1=1 {f_lhc}
    """, one=True)

    # ── Penjualan ringkasan ──────────────────────────────────
    # Saat filter aktif: bulan_* & tahun_* ikut filter (jadi sama dengan total).
    # Saat filter kosong: bulan_* = bulan berjalan, tahun_* = tahun berjalan.
    if tahun or bulan:
        jp = query(f"""
            SELECT COUNT(*)                                       AS batang,
                   ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume,
                   COUNT(DISTINCT no_skshhk)                      AS skshhk,
                   COUNT(DISTINCT pembeli)                        AS pembeli
            FROM t_penjualan
            WHERE tanggal_skshhk IS NOT NULL {f_jual}
        """, one=True)
        jual_periode = {
            "bulan_batang":  int(jp["batang"] or 0),
            "bulan_volume":  float(jp["volume"] or 0),
            "bulan_skshhk":  int(jp["skshhk"] or 0),
            "tahun_batang":  int(jp["batang"] or 0),
            "tahun_volume":  float(jp["volume"] or 0),
            "tahun_skshhk":  int(jp["skshhk"] or 0),
            "tahun_pembeli": int(jp["pembeli"] or 0),
            "total_batang":  int(jp["batang"] or 0),
            "total_volume":  float(jp["volume"] or 0),
            "total_skshhk":  int(jp["skshhk"] or 0),
        }
    else:
        jual_periode = query("""
            SELECT
                COUNT(*) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',CURRENT_DATE))    AS bulan_batang,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',CURRENT_DATE)),0)::numeric,2)   AS bulan_volume,
                COUNT(DISTINCT no_skshhk) FILTER(WHERE DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',CURRENT_DATE)) AS bulan_skshhk,
                COUNT(*) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM CURRENT_DATE))      AS tahun_batang,
                ROUND(COALESCE(SUM(volume_jual) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM CURRENT_DATE)),0)::numeric,2)      AS tahun_volume,
                COUNT(DISTINCT no_skshhk) FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM CURRENT_DATE))    AS tahun_skshhk,
                COUNT(DISTINCT pembeli)  FILTER(WHERE EXTRACT(YEAR FROM tanggal_skshhk)=EXTRACT(YEAR FROM CURRENT_DATE))     AS tahun_pembeli,
                COUNT(*)                                                                                       AS total_batang,
                ROUND(COALESCE(SUM(volume_jual),0)::numeric,2)                                                AS total_volume,
                COUNT(DISTINCT no_skshhk)                                                                     AS total_skshhk
            FROM t_penjualan
            WHERE tanggal_skshhk IS NOT NULL
        """, one=True)

    # ── Trend 12 bulan terakhir ──────────────────────────────
    trend_jual = query("""
        SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM')              AS bulan,
               COUNT(*)                                       AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume
        FROM t_penjualan
        WHERE tanggal_skshhk >= (CURRENT_DATE - INTERVAL '11 months')::date
        GROUP BY 1 ORDER BY 1
    """)

    trend_lhp = query("""
        SELECT TO_CHAR(tanggal_lhp,'YYYY-MM')                AS bulan,
               COUNT(*)                                      AS batang,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)  AS volume
        FROM t_lhp_batang
        WHERE tanggal_lhp >= (CURRENT_DATE - INTERVAL '11 months')::date
          AND status_baris <> 'VOID'
        GROUP BY 1 ORDER BY 1
    """)

    # ── Stok per kelompok jenis (gabungan LHP aktif + bck unsold) ──
    stok_kelompok = query(f"""
        SELECT kelompok_jenis,
               SUM(batang)                       AS batang,
               ROUND(SUM(volume)::numeric,2)     AS volume
        FROM (
            SELECT kelompok_jenis, COUNT(*) AS batang, SUM(volume_m3) AS volume
            FROM t_lhp_batang WHERE status_baris='AKTIF' {f_lhp}
            GROUP BY kelompok_jenis
            UNION ALL
            SELECT lp.kelompok_jenis, COUNT(*) AS batang, SUM(b.volume_m3) AS volume
            FROM t_bucking b
            JOIN t_lhp_batang lp ON lp.id_kayu=b.id_batang_induk
            WHERE NOT EXISTS (
                SELECT 1 FROM t_penjualan p
                WHERE p.id_kayu=b.id_potongan AND p.is_bucking=TRUE
            ) {f_bck}
            GROUP BY lp.kelompok_jenis
        ) s
        GROUP BY kelompok_jenis
        ORDER BY volume DESC
    """)

    # ── Stok per kelompok diameter ────────────────────────────
    stok_diameter = query(f"""
        SELECT kelompok_diameter,
               SUM(batang)                       AS batang,
               ROUND(SUM(volume)::numeric,2)     AS volume
        FROM (
            SELECT kelompok_diameter, COUNT(*) AS batang, SUM(volume_m3) AS volume
            FROM t_lhp_batang WHERE status_baris='AKTIF' {f_lhp}
            GROUP BY kelompok_diameter
            UNION ALL
            SELECT
                CASE
                    WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm'
                    WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm'
                    WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm'
                    WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm'
                    WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm'
                    ELSE '60 cm Up'
                END,
                COUNT(*), SUM(b.volume_m3)
            FROM t_bucking b
            WHERE NOT EXISTS (
                SELECT 1 FROM t_penjualan p
                WHERE p.id_kayu=b.id_potongan AND p.is_bucking=TRUE
            ) {f_bck}
            GROUP BY 1
        ) s
        GROUP BY kelompok_diameter
        ORDER BY CASE kelompok_diameter
            WHEN '10-19 cm' THEN 1 WHEN '20-29 cm' THEN 2
            WHEN '30-39 cm' THEN 3 WHEN '40-49 cm' THEN 4
            WHEN '50-59 cm' THEN 5 WHEN '60 cm Up' THEN 6
            ELSE 7 END
    """)

    # ── Top pembeli ──────────────────────────────────────────
    top_pembeli = query(f"""
        SELECT pembeli,
               COUNT(*)                                       AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,2) AS volume,
               COUNT(DISTINCT no_skshhk)                      AS skshhk,
               MAX(tanggal_skshhk)                            AS tgl_terakhir
        FROM t_penjualan
        WHERE pembeli IS NOT NULL AND pembeli <> '' {f_jual}
        GROUP BY pembeli
        ORDER BY volume DESC
        LIMIT 10
    """)

    # ── Stok per blok ────────────────────────────────────────
    stok_blok = query(f"""
        SELECT kode_blok                                       AS blok,
               COUNT(*)                                        AS batang,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,2)    AS volume
        FROM t_lhp_batang
        WHERE status_baris='AKTIF' AND kode_blok IS NOT NULL {f_lhp}
        GROUP BY kode_blok
        ORDER BY {sql_urut_blok("kode_blok")}
    """)

    # ── LHC (pohon) vs LHP/Pengukuran (batang/segmen) ────────
    # Sumber: t_lhc (Tab LHC, 1 pohon = 1 row) ↔ t_lhc_pengukuran (1 segmen = 1 row).
    # Match: regexp_replace(peng.id_barcode, '\.\d+$', '') = lhc.id_barcode
    # Hanya tampilkan LHC yang punya data pengukuran (sudah masuk ke proses LHP).
    # LHC yang sudah masuk ke data Pengukuran (direct match id_barcode).
    # Note: data current menunjukkan match hanya via id_barcode langsung (bukan .NN suffix).
    lhc_side = query(f"""
        SELECT COUNT(*)                                       AS lhc_pohon,
               ROUND(COALESCE(SUM(lhc.volume_m3),0)::numeric,2) AS lhc_volume
        FROM t_lhc lhc
        WHERE lhc.id_barcode IS NOT NULL AND lhc.id_barcode <> '' {f_lhc}
          AND EXISTS (
              SELECT 1 FROM t_lhc_pengukuran p
              WHERE regexp_replace(p.id_barcode, '\.\d+$', '') = lhc.id_barcode
          )
    """, one=True)
    lhp_side = query(f"""
        SELECT COUNT(*)                                       AS lhp_batang,
               ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2) AS lhp_volume
        FROM t_lhc_pengukuran p
        WHERE p.id_barcode IS NOT NULL AND p.id_barcode <> '' {f_pgk}
          AND EXISTS (
              SELECT 1 FROM t_lhc lhc
              WHERE lhc.id_barcode = regexp_replace(p.id_barcode, '\.\d+$', '')
          )
    """, one=True)
    lhc_v = float(lhc_side["lhc_volume"] or 0)
    lhp_v = float(lhp_side["lhp_volume"] or 0)
    lhc_vs_lhp_total = {
        "lhc_pohon":      int(lhc_side["lhc_pohon"] or 0),
        "lhp_batang":     int(lhp_side["lhp_batang"] or 0),
        "lhc_volume":     round(lhc_v, 2),
        "lhp_volume":     round(lhp_v, 2),
        "selisih_volume": round(lhc_v - lhp_v, 2),
    }

    lhc_per_kel = query(f"""
        SELECT lhc.kelompok_jenis,
               COUNT(*)                                       AS lhc_pohon,
               ROUND(COALESCE(SUM(lhc.volume_m3),0)::numeric,2) AS lhc_volume
        FROM t_lhc lhc
        WHERE lhc.id_barcode IS NOT NULL AND lhc.id_barcode <> '' {f_lhc}
          AND EXISTS (
              SELECT 1 FROM t_lhc_pengukuran p
              WHERE regexp_replace(p.id_barcode, '\.\d+$', '') = lhc.id_barcode
          )
        GROUP BY lhc.kelompok_jenis
    """)
    lhp_per_kel = query(f"""
        SELECT p.kelompok_jenis,
               COUNT(*)                                       AS lhp_batang,
               ROUND(COALESCE(SUM(p.volume_m3),0)::numeric,2) AS lhp_volume
        FROM t_lhc_pengukuran p
        WHERE p.id_barcode IS NOT NULL AND p.id_barcode <> '' {f_pgk}
          AND EXISTS (
              SELECT 1 FROM t_lhc lhc
              WHERE lhc.id_barcode = regexp_replace(p.id_barcode, '\.\d+$', '')
          )
        GROUP BY p.kelompok_jenis
    """)
    kel_map = {}
    for r in lhc_per_kel:
        k = r["kelompok_jenis"] or "-"
        kel_map.setdefault(k, {"kelompok_jenis": k, "lhc_pohon": 0, "lhp_batang": 0, "lhc_volume": 0, "lhp_volume": 0})
        kel_map[k]["lhc_pohon"]  = int(r["lhc_pohon"] or 0)
        kel_map[k]["lhc_volume"] = float(r["lhc_volume"] or 0)
    for r in lhp_per_kel:
        k = r["kelompok_jenis"] or "-"
        kel_map.setdefault(k, {"kelompok_jenis": k, "lhc_pohon": 0, "lhp_batang": 0, "lhc_volume": 0, "lhp_volume": 0})
        kel_map[k]["lhp_batang"] = int(r["lhp_batang"] or 0)
        kel_map[k]["lhp_volume"] = float(r["lhp_volume"] or 0)
    lhc_vs_lhp_kelompok = []
    for v in kel_map.values():
        v["lhc_volume"]     = round(v["lhc_volume"], 2)
        v["lhp_volume"]     = round(v["lhp_volume"], 2)
        v["selisih_volume"] = round(v["lhc_volume"] - v["lhp_volume"], 2)
        lhc_vs_lhp_kelompok.append(v)
    lhc_vs_lhp_kelompok.sort(key=lambda r: r["lhp_volume"], reverse=True)

    pct_terjual = 0.0
    if lhp["lhp_total_batang"]:
        pct_terjual = round(int(lhp["lhp_terjual_batang"] or 0) / int(lhp["lhp_total_batang"]) * 100, 1)

    return jsonify({
        "kpi": {
            "lhc_total":         int(lhc["lhc_total"] or 0),
            "lhc_belum":         int(lhc["lhc_belum"] or 0),
            "lhc_volume":        float(lhc["lhc_volume"] or 0),
            "lhp_total_batang":  int(lhp["lhp_total_batang"] or 0),
            "lhp_total_volume":  float(lhp["lhp_total_volume"] or 0),
            "lhp_aktif_batang":  int(lhp["lhp_aktif_batang"] or 0),
            "lhp_terjual_batang": int(lhp["lhp_terjual_batang"] or 0),
            "lhp_terjual_volume": float(lhp["lhp_terjual_volume"] or 0),
            "lhp_dibucking_batang": int(lhp["lhp_dibucking_batang"] or 0),
            "bck_unsold_batang": int(bck["bck_unsold_batang"] or 0),
            "bck_unsold_volume": float(bck["bck_unsold_volume"] or 0),
            "stok_batang":       stok_batang,
            "stok_volume":       stok_volume,
            "jumlah_lhp":        int(lhp["jumlah_lhp"] or 0),
            "jumlah_blok":       int(lhp["jumlah_blok"] or 0),
            "pct_terjual":       pct_terjual,
        },
        "penjualan":      jual_periode,
        "trend_jual":     trend_jual,
        "trend_lhp":      trend_lhp,
        "stok_kelompok":  stok_kelompok,
        "stok_diameter":  stok_diameter,
        "top_pembeli":    top_pembeli,
        "stok_blok":      stok_blok,
        "lhc_vs_lhp": {
            "total":    lhc_vs_lhp_total,
            "kelompok": lhc_vs_lhp_kelompok,
        },
    })


@bp_dashboard.route("/alert")
@jwt_required()
def alert():
    return jsonify({"total": 0, "alerts": []})


@bp_dashboard.route("/search")
@jwt_required()
def global_search():
    q = (request.args.get("q") or "").strip()
    if len(q) < 2:
        return jsonify({"lhp": [], "penjualan": [], "customer": []})
    like = f"%{q}%"

    lhp = query("""
        SELECT id_kayu, jenis, kode_blok, status_baris,
               ROUND(volume_m3::numeric,2) AS volume_m3, tanggal_lhp
        FROM t_lhp_batang
        WHERE id_kayu ILIKE %s OR id_barcode ILIKE %s OR jenis ILIKE %s
        ORDER BY tanggal_lhp DESC NULLS LAST
        LIMIT 8
    """, (like, like, like))

    penjualan = query("""
        SELECT p.id, p.id_kayu, p.no_skshhk, p.pembeli,
               ROUND(p.volume_jual::numeric,2) AS volume_jual, p.tanggal_skshhk
        FROM t_penjualan p
        WHERE p.no_skshhk ILIKE %s OR p.pembeli ILIKE %s OR p.id_kayu ILIKE %s
        ORDER BY p.tanggal_skshhk DESC NULLS LAST
        LIMIT 8
    """, (like, like, like))

    customer = query("""
        SELECT id, nama_customer AS nama, kode_customer, kota
        FROM m_customer
        WHERE nama_customer ILIKE %s OR kode_customer ILIKE %s
        ORDER BY nama_customer
        LIMIT 6
    """, (like, like))

    return jsonify({"lhp": lhp, "penjualan": penjualan, "customer": customer})


@bp_dashboard.route("/trend-jual-mingguan")
@jwt_required()
def trend_jual_mingguan():
    from services.trend_mingguan_service import hitung_trend_mingguan
    try:    tahun = int(request.args.get("tahun") or 0) or None
    except: tahun = None
    try:    bulan = int(request.args.get("bulan") or 0) or None
    except: bulan = None
    if bulan and not (1 <= bulan <= 12): bulan = None
    try:    weeks_back = int(request.args.get("weeks_back") or 12)
    except: weeks_back = 12
    weeks_back = max(1, min(52, weeks_back))
    return jsonify(hitung_trend_mingguan(tahun, bulan, weeks_back))


@bp_dashboard.route("/trend-jual-mingguan/download")
@jwt_required()
def trend_jual_mingguan_download():
    from services.trend_mingguan_service import buat_trend_mingguan_xlsx
    try:    tahun = int(request.args.get("tahun") or 0) or None
    except: tahun = None
    try:    bulan = int(request.args.get("bulan") or 0) or None
    except: bulan = None
    if bulan and not (1 <= bulan <= 12): bulan = None
    try:    weeks_back = int(request.args.get("weeks_back") or 12)
    except: weeks_back = 12
    weeks_back = max(1, min(52, weeks_back))
    raw = buat_trend_mingguan_xlsx(tahun, bulan, weeks_back)
    suf = ""
    if tahun: suf += f"_{tahun}"
    if bulan: suf += f"_b{bulan:02d}"
    if not tahun and not bulan: suf = f"_{weeks_back}w"
    fname = f"PUHH_Trend_Penjualan_Mingguan{suf}.xlsx"
    return send_file(
        io.BytesIO(raw),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=fname,
    )


@bp_dashboard.route("/report/excel")
@jwt_required()
def report_excel():
    from services.report_service import buat_laporan_excel
    tahun = int(request.args.get("tahun", datetime.now().year))
    bulan = int(request.args.get("bulan", datetime.now().month))
    raw = buat_laporan_excel(tahun, bulan)
    bulan_names = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    fname = f"PUHH_Laporan_PUHH_{bulan_names[bulan]}_{tahun}.xlsx"
    return send_file(
        io.BytesIO(raw),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=fname
    )


@bp_dashboard.route("/report/pdf")
@jwt_required()
def report_pdf():
    from services.report_service import buat_laporan_pdf
    tahun = int(request.args.get("tahun", datetime.now().year))
    bulan = int(request.args.get("bulan", datetime.now().month))
    raw = buat_laporan_pdf(tahun, bulan)
    bulan_names = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    fname = f"PUHH_Laporan_PUHH_{bulan_names[bulan]}_{tahun}.pdf"
    return send_file(
        io.BytesIO(raw),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=fname
    )

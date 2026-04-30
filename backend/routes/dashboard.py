"""
routes/dashboard.py — Dashboard SIPUHH v2
Sumber data: t_lhc_pengukuran + t_lhp_batang + t_penjualan + t_scan_log + t_bucking
"""
from flask import Blueprint, jsonify, request, send_file
from flask_jwt_extended import jwt_required
from database import query
from datetime import datetime
import io

bp_dashboard = Blueprint("dashboard", __name__, url_prefix="/api/dashboard")


@bp_dashboard.route("/summary")
@jwt_required()
def summary():
    # ── LHC (dari halaman LHC / t_lhc) ──
    lhc = query("""
        SELECT
            COUNT(*)                                          AS lhc_total,
            COALESCE(SUM(volume_m3),0)                        AS lhc_volume,
            COUNT(DISTINCT kode_blok)                         AS lhc_blok,
            COUNT(DISTINCT jenis)                             AS lhc_jenis,
            (SELECT COUNT(*) FROM t_lhp_batang) AS lhc_sudah_lhp
        FROM t_lhc
    """, one=True)
    lhc["lhc_belum_lhp"] = max(0, int(lhc["lhc_total"] or 0) - int(lhc["lhc_sudah_lhp"] or 0))

    # ── LHP (Produksi) ──
    lhp = query("""
        SELECT
            COUNT(*)                                                AS total_batang,
            ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)           AS total_volume,
            COUNT(*) FILTER(WHERE status_baris='AKTIF')            AS stok_lhp_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,4) AS stok_lhp_volume,
            COUNT(*) FILTER(WHERE status_baris='TERJUAL')          AS terjual_batang,
            ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='TERJUAL'),0)::numeric,4) AS terjual_volume,
            COUNT(*) FILTER(WHERE status_baris='DIBUCKING')        AS dibucking_batang,
            COUNT(*) FILTER(WHERE gr>0)                            AS batang_gr,
            ROUND(COALESCE(SUM(vol_gr) FILTER(WHERE gr>0),0)::numeric,4) AS volume_gr,
            COUNT(DISTINCT jenis)                                  AS jumlah_jenis,
            COUNT(DISTINCT kode_blok)                              AS jumlah_blok,
            COUNT(*) FILTER(WHERE sumber_lhc_id IS NOT NULL)       AS dari_lhc
        FROM t_lhp_batang
    """, one=True)

    # ── Stok Bucking (potongan belum terjual) ──
    bck_stok = query("""
        SELECT
            COUNT(*)                          AS stok_bck_batang,
            ROUND(COALESCE(SUM(b.volume_m3),0)::numeric,4) AS stok_bck_volume
        FROM t_bucking b
        WHERE NOT EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
        )
    """, one=True)

    # Gabungkan stok LHP + stok Bucking
    lhp["stok_batang"] = int(lhp["stok_lhp_batang"] or 0) + int(bck_stok["stok_bck_batang"] or 0)
    lhp["stok_volume"] = round(float(lhp["stok_lhp_volume"] or 0) + float(bck_stok["stok_bck_volume"] or 0), 4)
    lhp["stok_bck_batang"] = bck_stok["stok_bck_batang"]
    lhp["stok_bck_volume"]  = bck_stok["stok_bck_volume"]

    # ── Penjualan bulan ini ──
    bulan_ini = query("""
        SELECT COUNT(*)                               AS batang,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,4) AS volume,
               COUNT(DISTINCT no_skshhk)              AS skshhk
        FROM t_penjualan
        WHERE is_bucking=FALSE
          AND DATE_TRUNC('month',tanggal_skshhk)=DATE_TRUNC('month',(NOW() AT TIME ZONE 'Asia/Makassar')::date)
    """, one=True)

    # ── Penjualan total (utuh + bucking) ──
    penjualan_total = query("""
        SELECT COUNT(*)                               AS total_transaksi,
               ROUND(COALESCE(SUM(volume_jual),0)::numeric,4) AS total_volume,
               COUNT(DISTINCT no_skshhk)              AS total_skshhk,
               COUNT(DISTINCT pembeli)                AS total_pembeli
        FROM t_penjualan
    """, one=True)

    # ── Scan hari ini ──
    scan_hari = query("""
        SELECT COUNT(*) FILTER(WHERE aksi='MASUK')  AS masuk,
               COUNT(*) FILTER(WHERE aksi='KELUAR') AS keluar
        FROM t_scan_log WHERE scan_at::date=(NOW() AT TIME ZONE 'Asia/Makassar')::date
    """, one=True)

    pct = round(lhp["terjual_batang"]/lhp["total_batang"]*100, 1) if lhp["total_batang"] else 0

    return jsonify({
        **lhp,
        "pct_terjual":      pct,
        "bulan_ini":        bulan_ini,
        "scan_hari_ini":    scan_hari,
        "penjualan_total":  penjualan_total,
        "lhc":              lhc,
    })


@bp_dashboard.route("/trend")
@jwt_required()
def trend():
    bulan = min(36, max(3, int(request.args.get("bulan", 12))))

    penjualan = query("""
        SELECT TO_CHAR(tanggal_skshhk,'YYYY-MM') AS bulan,
               COUNT(*)                           AS batang,
               ROUND(SUM(volume_jual)::numeric,4) AS volume,
               COUNT(DISTINCT no_skshhk)          AS skshhk
        FROM t_penjualan
        WHERE is_bucking=FALSE AND tanggal_skshhk IS NOT NULL
          AND tanggal_skshhk >= CURRENT_DATE - INTERVAL '1 month' * %s
        GROUP BY TO_CHAR(tanggal_skshhk,'YYYY-MM')
        ORDER BY bulan
    """, (bulan,))

    lhp_bulanan = query("""
        SELECT TO_CHAR(tanggal_lhp,'YYYY-MM') AS bulan,
               COUNT(*)                        AS batang,
               ROUND(SUM(volume_m3)::numeric,4) AS volume
        FROM t_lhp_batang
        WHERE tanggal_lhp IS NOT NULL
        GROUP BY TO_CHAR(tanggal_lhp,'YYYY-MM')
        ORDER BY bulan
    """, ())

    lhc_bulanan = query("""
        SELECT TO_CHAR(tanggal_pengukuran,'YYYY-MM') AS bulan,
               COUNT(*)                              AS batang,
               ROUND(SUM(volume_m3)::numeric,4)      AS volume
        FROM t_lhc_pengukuran
        WHERE tanggal_pengukuran IS NOT NULL
        GROUP BY TO_CHAR(tanggal_pengukuran,'YYYY-MM')
        ORDER BY bulan
    """, ())

    return jsonify({
        "penjualan":    penjualan,
        "lhp_bulanan":  lhp_bulanan,
        "lhc_bulanan":  lhc_bulanan,
    })


@bp_dashboard.route("/stok")
@jwt_required()
def stok():
    per_blok = query("""
        SELECT kode_blok AS blok, kelompok_jenis, kelompok_diameter,
               COUNT(*) FILTER(WHERE status_baris='AKTIF')    AS stok_batang,
               ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,4) AS stok_volume,
               COUNT(*) FILTER(WHERE status_baris='TERJUAL')  AS terjual_batang,
               COUNT(*) AS total_batang
        FROM t_lhp_batang
        GROUP BY kode_blok, kelompok_jenis, kelompok_diameter
        ORDER BY kode_blok, kelompok_jenis, kelompok_diameter
    """)
    per_jenis = query("""
        SELECT jenis, kelompok_jenis,
               COUNT(*) FILTER(WHERE status_baris='AKTIF')    AS stok_batang,
               ROUND(COALESCE(SUM(volume_m3) FILTER(WHERE status_baris='AKTIF'),0)::numeric,4) AS stok_volume
        FROM t_lhp_batang
        GROUP BY jenis, kelompok_jenis
        HAVING COUNT(*) FILTER(WHERE status_baris='AKTIF') > 0
        ORDER BY stok_volume DESC LIMIT 20
    """)

    # LHC per blok (belum jadi LHP)
    lhc_per_blok = query("""
        SELECT kode_blok AS blok, kelompok_jenis,
               COUNT(*) AS total,
               COUNT(*) FILTER(WHERE status_lhp='BELUM_LHP') AS belum_lhp,
               ROUND(COALESCE(SUM(volume_m3),0)::numeric,4)  AS volume
        FROM t_lhc_pengukuran
        GROUP BY kode_blok, kelompok_jenis
        ORDER BY kode_blok
    """)

    return jsonify({
        "per_blok_kelompok": per_blok,
        "per_jenis_top20":   per_jenis,
        "lhc_per_blok":      lhc_per_blok,
    })


@bp_dashboard.route("/pembeli")
@jwt_required()
def pembeli():
    tahun  = request.args.get("tahun","")
    where  = "WHERE p.is_bucking=FALSE"
    params = []
    if tahun:
        where += " AND EXTRACT(YEAR FROM p.tanggal_skshhk)=%s"
        params.append(int(tahun))
    rows = query(f"""
        SELECT p.pembeli,
               COUNT(*)                               AS total_batang,
               ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4) AS total_volume,
               COUNT(DISTINCT p.no_skshhk)            AS total_skshhk,
               MAX(p.tanggal_skshhk)                  AS tgl_terakhir,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='Meranti'),0)::numeric,4) AS vol_meranti,
               ROUND(COALESCE(SUM(p.volume_jual) FILTER(WHERE l.kelompok_jenis='RC'),0)::numeric,4)     AS vol_rc
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
        {where}
        GROUP BY p.pembeli ORDER BY total_volume DESC
    """, params)
    return jsonify(rows)


@bp_dashboard.route("/aktivitas")
@jwt_required()
def aktivitas():
    limit = min(50, int(request.args.get("limit", 20)))
    jual = query("""
        SELECT 'JUAL' AS tipe, p.created_at AS waktu,
               p.id_kayu, p.no_skshhk, p.pembeli, p.volume_jual AS nilai, l.jenis
        FROM t_penjualan p JOIN t_lhp_batang l ON l.id_kayu=p.id_kayu
        WHERE p.is_bucking=FALSE ORDER BY p.created_at DESC LIMIT %s
    """, (limit//2,))
    scan = query("""
        SELECT 'SCAN_'||s.aksi AS tipe, s.scan_at AS waktu,
               s.id_kayu, s.kode_tpk AS no_skshhk, s.petugas AS pembeli, NULL AS nilai, l.jenis
        FROM t_scan_log s JOIN t_lhp_batang l ON l.id_kayu=s.id_kayu
        ORDER BY s.scan_at DESC LIMIT %s
    """, (limit//2,))
    combined = sorted(jual+scan, key=lambda r: str(r.get("waktu") or ""), reverse=True)[:limit]
    return jsonify(combined)


@bp_dashboard.route("/alert")
@jwt_required()
def alert():
    alerts = []

    # LHC belum di-LHP
    lhc_pending = query("""
        SELECT COUNT(*) AS n, COALESCE(SUM(volume_m3),0) AS v
        FROM t_lhc_pengukuran WHERE status_lhp='BELUM_LHP'
    """, one=True)
    if lhc_pending["n"] > 0:
        alerts.append({
            "level": "warning", "kode": "LHC_PENDING",
            "pesan": f"{lhc_pending['n']} data LHC belum dibuatkan LHP "
                     f"(volume: {round(float(lhc_pending['v']),2)} m³)",
            "link": "/pengukuran"
        })

    return jsonify({"total": len(alerts), "alerts": alerts})


# ── Stok Rekap (LHP + Bucking, per Jenis×Diameter, per Tahun Produksi) ─

@bp_dashboard.route("/stok-rekap")
@jwt_required()
def stok_rekap():
    """
    Mengembalikan:
    - stok_jenis_diameter : stok gabungan LHP aktif + bucking potongan belum terjual
                            dikelompokkan per jenis × kelompok_diameter
    - per_tahun_produksi  : LHP, stok, penjualan dikelompokkan per tahun & kelompok_jenis
    """

    # ── Stok per Jenis × Kelompok Diameter (LHP aktif + Bucking unsold) ──
    stok_jd = query("""
        SELECT
            jenis, kelompok_jenis, kelompok_diameter,
            SUM(stok_batang)  AS stok_batang,
            ROUND(SUM(stok_volume)::numeric, 4) AS stok_volume,
            SUM(lhp_batang)   AS lhp_batang,
            SUM(bck_batang)   AS bck_batang
        FROM (
            -- Sumber 1: LHP batang aktif (belum di-bucking, belum terjual)
            SELECT
                l.jenis, l.kelompok_jenis, l.kelompok_diameter,
                COUNT(*)          AS stok_batang,
                SUM(l.volume_m3)  AS stok_volume,
                COUNT(*)          AS lhp_batang,
                0                 AS bck_batang
            FROM t_lhp_batang l
            WHERE l.status_baris = 'AKTIF'
            GROUP BY l.jenis, l.kelompok_jenis, l.kelompok_diameter

            UNION ALL

            -- Sumber 2: Potongan bucking yang BELUM terjual
            -- Gunakan diameter potongan sendiri (b.diameter_rata_cm), bukan diameter parent
            SELECT
                lp.jenis, lp.kelompok_jenis,
                CASE
                    WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm'
                    WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm'
                    WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm'
                    WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm'
                    WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm'
                    ELSE '60 cm Up'
                END AS kelompok_diameter,
                COUNT(*)         AS stok_batang,
                SUM(b.volume_m3) AS stok_volume,
                0                AS lhp_batang,
                COUNT(*)         AS bck_batang
            FROM t_bucking b
            JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
            WHERE NOT EXISTS (
                SELECT 1 FROM t_penjualan p
                WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
            )
            GROUP BY lp.jenis, lp.kelompok_jenis,
                CASE
                    WHEN b.diameter_rata_cm <= 19 THEN '10-19 cm'
                    WHEN b.diameter_rata_cm <= 29 THEN '20-29 cm'
                    WHEN b.diameter_rata_cm <= 39 THEN '30-39 cm'
                    WHEN b.diameter_rata_cm <= 49 THEN '40-49 cm'
                    WHEN b.diameter_rata_cm <= 59 THEN '50-59 cm'
                    ELSE '60 cm Up'
                END
        ) sub
        GROUP BY jenis, kelompok_jenis, kelompok_diameter
        ORDER BY kelompok_jenis, kelompok_diameter, jenis
    """)

    # ── Per Tahun Produksi (pakai kolom tahun_produksi) ───────────────────
    per_tahun = query("""
        SELECT
            l.tahun_produksi,
            l.kelompok_jenis,
            COUNT(*)                               AS total_batang,
            ROUND(SUM(l.volume_m3)::numeric,4)    AS total_volume,
            -- Stok LHP aktif
            COUNT(*) FILTER(WHERE l.status_baris='AKTIF')                    AS stok_lhp_batang,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.status_baris='AKTIF'),0)::numeric,4) AS stok_lhp_volume,
            -- Terjual
            COUNT(*) FILTER(WHERE l.status_baris='TERJUAL')                  AS terjual_batang,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.status_baris='TERJUAL'),0)::numeric,4) AS terjual_volume,
            -- Di-bucking
            COUNT(*) FILTER(WHERE l.status_baris='DIBUCKING')                AS dibucking_batang,
            ROUND(COALESCE(SUM(l.volume_m3) FILTER(WHERE l.status_baris='DIBUCKING'),0)::numeric,4) AS dibucking_volume
        FROM t_lhp_batang l
        GROUP BY l.tahun_produksi, l.kelompok_jenis
        ORDER BY l.tahun_produksi, l.kelompok_jenis
    """)

    # ── Penjualan per Tahun Produksi ──────────────────────────────────────
    jual_tahun = query("""
        SELECT
            l.tahun_produksi,
            l.kelompok_jenis,
            COUNT(p.*)                             AS batang_terjual,
            ROUND(COALESCE(SUM(p.volume_jual),0)::numeric,4) AS volume_terjual,
            COUNT(DISTINCT p.no_skshhk)            AS skshhk,
            COUNT(DISTINCT p.pembeli)              AS pembeli
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        WHERE p.is_bucking = FALSE
        GROUP BY l.tahun_produksi, l.kelompok_jenis
        ORDER BY l.tahun_produksi, l.kelompok_jenis
    """)

    # ── Stok bucking unsold per tahun produksi ────────────────────────────
    stok_bck_tahun = query("""
        SELECT
            lp.tahun_produksi,
            lp.kelompok_jenis,
            COUNT(*)                              AS stok_bck_batang,
            ROUND(SUM(b.volume_m3)::numeric,4)   AS stok_bck_volume
        FROM t_bucking b
        JOIN t_lhp_batang lp ON lp.id_kayu = b.id_batang_induk
        WHERE NOT EXISTS (
            SELECT 1 FROM t_penjualan p
            WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
        )
        GROUP BY lp.tahun_produksi, lp.kelompok_jenis
        ORDER BY lp.tahun_produksi, lp.kelompok_jenis
    """)

    return jsonify({
        "stok_jenis_diameter": stok_jd,
        "per_tahun_produksi":  per_tahun,
        "jual_tahun_produksi": jual_tahun,
        "stok_bck_tahun":      stok_bck_tahun,
    })


# ── Report Download ─────────────────────────────────────────────────────

@bp_dashboard.route("/report/excel")
@jwt_required()
def report_excel():
    from services.report_service import buat_laporan_excel
    tahun = int(request.args.get("tahun", datetime.now().year))
    bulan = int(request.args.get("bulan", datetime.now().month))
    raw = buat_laporan_excel(tahun, bulan)          # returns bytes
    bulan_names = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    fname = f"Laporan_PUHH_{bulan_names[bulan]}_{tahun}.xlsx"
    return send_file(
        io.BytesIO(raw),
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name=fname
    )


@bp_dashboard.route("/search")
@jwt_required()
def global_search():
    """Global search: LHP id_kayu, Penjualan no_skshhk/pembeli, Customer nama."""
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


@bp_dashboard.route("/report/pdf")
@jwt_required()
def report_pdf():
    from services.report_service import buat_laporan_pdf
    tahun = int(request.args.get("tahun", datetime.now().year))
    bulan = int(request.args.get("bulan", datetime.now().month))
    raw = buat_laporan_pdf(tahun, bulan)            # returns bytes
    bulan_names = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
    fname = f"Laporan_PUHH_{bulan_names[bulan]}_{tahun}.pdf"
    return send_file(
        io.BytesIO(raw),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=fname
    )

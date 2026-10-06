"""
services/lmkb_service.py
Kalkulasi LMKB (Laporan Mutasi Kayu Bulat) otomatis dari database.
Logika:
  - Saldo Awal  = batang (tanggal_lhp < awal bulan) yang masih di stok awal bulan
                + potongan bucking (tanggal_bucking < awal bulan) yang belum terjual
  - Masuk LHP   = batang yang tanggal_lhp dalam bulan ini
  - Masuk Bck   = potongan bucking yang tanggal_bucking dalam bulan ini
  - Keluar      = penjualan log (is_bucking=FALSE) + penjualan potongan (is_bucking=TRUE)
                  dalam bulan ini (termasuk ke Industri IUI/ITCI)
  - Saldo Akhir = Saldo Awal + Masuk - Keluar
"""
from database import query

_IS_IUI = "(COALESCE(p.pembeli,'') ILIKE '%%ITCI%%' OR COALESCE(p.pembeli,'') ILIKE '%%IUI%%')"

_DIAM_LOG = """
    CASE
        WHEN l.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN l.diameter_rata_cm <= 29 THEN 'KBS'
        WHEN l.diameter_rata_cm <= 39 THEN 'KB_30'
        WHEN l.diameter_rata_cm <= 49 THEN 'KB_40'
        WHEN l.diameter_rata_cm <= 59 THEN 'KB_50'
        ELSE 'KB_60'
    END
"""
_DIAM_BCK = """
    CASE
        WHEN b.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN b.diameter_rata_cm <= 29 THEN 'KBS'
        WHEN b.diameter_rata_cm <= 39 THEN 'KB_30'
        WHEN b.diameter_rata_cm <= 49 THEN 'KB_40'
        WHEN b.diameter_rata_cm <= 59 THEN 'KB_50'
        ELSE 'KB_60'
    END
"""

KELOMPOK_ORDER = ["Meranti", "RC", "KI"]
DIAM_ORDER     = ["KBK", "KBS", "KB_30", "KB_40", "KB_50", "KB_60"]
DIAM_LABEL     = {
    "KBK":   "KBK (≤19 cm)",
    "KBS":   "KBS (20-29 cm)",
    "KB_30": "KB 30-39 cm",
    "KB_40": "KB 40-49 cm",
    "KB_50": "KB 50-59 cm",
    "KB_60": "KB ≥60 cm",
}


def hitung_lmkb(tahun: int, bulan: int, kode_tpk: str = None) -> dict:
    """
    Hitung LMKB untuk tahun/bulan tertentu.
    Returns dict dengan keys: header, detail, total
    """
    import calendar
    tgl_awal = f"{tahun}-{bulan:02d}-01"
    tgl_akhir = f"{tahun}-{bulan:02d}-{calendar.monthrange(tahun, bulan)[1]:02d}"

    # Filter TPK (jika ada data bertag TPK, gunakan filter; jika semua NULL, tampilkan semua)
    has_any_tpk = bool(query(
        "SELECT 1 FROM t_lhp_batang WHERE tpk_hutan IS NOT NULL LIMIT 1"
    ))
    has_tpk  = bool(kode_tpk) and has_any_tpk
    tpk_cond = "AND l.tpk_hutan = %s" if has_tpk else ""
    tpk_val  = kode_tpk if has_tpk else None

    def _p(*args):
        """Buat tuple params, sisipkan tpk_val di akhir jika filter aktif."""
        return tuple(args) + ((tpk_val,) if tpk_val else ())

    # ── Rekap per kelompok_jenis × kelas_diam ───────────────

    # 1. Masuk LHP bulan ini - pakai tanggal_lhp
    masuk_lhp = query(f"""
        SELECT l.kelompok_jenis, ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*) AS batang,
               ROUND(SUM(l.volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang l
        WHERE DATE_TRUNC('month', l.tanggal_lhp) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, _p(tgl_awal))

    # 2. Masuk Bucking bulan ini - UNION approach per kelas diameter
    #    +1 per potongan di kelas diam potongan, -1 per batang induk di kelas diam induk.
    #    Ini akurat bila potongan beda kelas diam dari induknya (34% kasus data nyata).
    masuk_bck = query(f"""
        SELECT kelompok_jenis, kelas_diam,
               SUM(batang) AS batang,
               ROUND(SUM(volume)::numeric, 2) AS volume
        FROM (
            SELECT l.kelompok_jenis, ({_DIAM_BCK}) AS kelas_diam,
                   1           AS batang,
                   b.volume_m3 AS volume
            FROM t_bucking b
            JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
            WHERE DATE_TRUNC('month', b.tanggal_bucking) = DATE_TRUNC('month', %s::date)
              {tpk_cond}

            UNION ALL

            SELECT l.kelompok_jenis, ({_DIAM_LOG}) AS kelas_diam,
                   -1            AS batang,
                   -l.volume_m3  AS volume
            FROM t_lhp_batang l
            WHERE EXISTS (
                SELECT 1 FROM t_bucking b2
                WHERE b2.id_batang_induk = l.id_kayu
                  AND DATE_TRUNC('month', b2.tanggal_bucking) = DATE_TRUNC('month', %s::date)
            )
              {tpk_cond}
        ) sub
        GROUP BY kelompok_jenis, kelas_diam
    """, _p(tgl_awal) + _p(tgl_awal))

    # 3. Keluar bulan ini - log biasa (is_bucking=FALSE)
    keluar_log = query(f"""
        SELECT l.kelompok_jenis, ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*) AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        WHERE p.is_bucking = FALSE
          AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, _p(tgl_awal))

    # 4. Keluar bulan ini - potongan bucking terjual (is_bucking=TRUE)
    keluar_bck = query(f"""
        SELECT l.kelompok_jenis, ({_DIAM_BCK}) AS kelas_diam,
               COUNT(*) AS batang,
               ROUND(SUM(p.volume_jual)::numeric, 2) AS volume
        FROM t_penjualan p
        JOIN t_bucking b  ON b.id_potongan = p.id_kayu
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        WHERE p.is_bucking = TRUE
          AND DATE_TRUNC('month', p.tanggal_skshhk) = DATE_TRUNC('month', %s::date)
          {tpk_cond}
        GROUP BY l.kelompok_jenis, kelas_diam
    """, _p(tgl_awal))

    # 5. Saldo Awal - log (tanggal_lhp < awal bulan, masih di stok)
    saldo_log = query(f"""
        SELECT l.kelompok_jenis, ({_DIAM_LOG}) AS kelas_diam,
               COUNT(*) AS batang,
               ROUND(SUM(l.volume_m3)::numeric, 2) AS volume
        FROM t_lhp_batang l
        WHERE l.tanggal_lhp < %s::date
          {tpk_cond}
          AND (
              l.status_baris = 'AKTIF'
              OR (l.status_baris = 'TERJUAL'
                  AND EXISTS (
                      SELECT 1 FROM t_penjualan p
                      WHERE p.id_kayu = l.id_kayu
                        AND p.is_bucking = FALSE
                        AND p.tanggal_skshhk >= %s::date
                  ))
              OR (l.status_baris = 'DIBUCKING'
                  AND EXISTS (
                      SELECT 1 FROM t_bucking bk
                      WHERE bk.id_batang_induk = l.id_kayu
                        AND bk.tanggal_bucking >= %s::date
                  ))
          )
        GROUP BY l.kelompok_jenis, kelas_diam
    """, (tgl_awal,) + ((tpk_val,) if tpk_val else ()) + (tgl_awal, tgl_awal))

    # 6. Saldo Awal - potongan bucking dari bulan lalu yang belum terjual
    saldo_bck = query(f"""
        SELECT l.kelompok_jenis, ({_DIAM_BCK}) AS kelas_diam,
               COUNT(*) AS batang,
               ROUND(SUM(b.volume_m3)::numeric, 2) AS volume
        FROM t_bucking b
        JOIN t_lhp_batang l ON l.id_kayu = b.id_batang_induk
        WHERE b.tanggal_bucking < %s::date
          {tpk_cond}
          AND (
              NOT EXISTS (
                  SELECT 1 FROM t_penjualan p
                  WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
              )
              OR EXISTS (
                  SELECT 1 FROM t_penjualan p
                  WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE
                    AND p.tanggal_skshhk >= %s::date
              )
          )
        GROUP BY l.kelompok_jenis, kelas_diam
    """, _p(tgl_awal) + (tgl_awal,))

    # ── Susun ke dict {(kelompok_jenis, kelas_diam): {b, v}} ────
    def _to_dict(rows):
        d = {}
        for r in rows:
            key = (r["kelompok_jenis"], r["kelas_diam"])
            d[key] = {"batang": int(r["batang"] or 0),
                      "volume": float(r["volume"] or 0)}
        return d

    def _add_dict(a, b):
        result = dict(a)
        for k, v in b.items():
            if k in result:
                result[k] = {
                    "batang": result[k]["batang"] + v["batang"],
                    "volume": round(result[k]["volume"] + v["volume"], 2),
                }
            else:
                result[k] = v
        return result

    def _get(d, kelompok, diam, field):
        return d.get((kelompok, diam), {}).get(field, 0)

    d_masuk  = _add_dict(_to_dict(masuk_lhp), _to_dict(masuk_bck))
    d_keluar = _add_dict(_to_dict(keluar_log), _to_dict(keluar_bck))
    d_saldo  = _add_dict(_to_dict(saldo_log),  _to_dict(saldo_bck))

    # ── Susun output: per kelompok → per kelas_diam → subtotal ──
    detail = []   # list of group dicts
    total = {"saldo_awal_b":0,"saldo_awal_v":0,"masuk_b":0,"masuk_v":0,
             "keluar_b":0,"keluar_v":0,"saldo_akhir_b":0,"saldo_akhir_v":0}

    for kelompok in KELOMPOK_ORDER:
        baris   = []
        sub     = {"saldo_awal_b":0,"saldo_awal_v":0,"masuk_b":0,"masuk_v":0,
                   "keluar_b":0,"keluar_v":0,"saldo_akhir_b":0,"saldo_akhir_v":0}

        for diam in DIAM_ORDER:
            if kelompok == "KI":
                sa_b=sa_v=m_b=m_v=k_b=k_v=sa2_b=sa2_v=0
            else:
                sa_b  = _get(d_saldo,  kelompok, diam, "batang")
                sa_v  = _get(d_saldo,  kelompok, diam, "volume")
                m_b   = _get(d_masuk,  kelompok, diam, "batang")
                m_v   = _get(d_masuk,  kelompok, diam, "volume")
                k_b   = _get(d_keluar, kelompok, diam, "batang")
                k_v   = _get(d_keluar, kelompok, diam, "volume")
                sa2_b = sa_b + m_b - k_b
                sa2_v = round(sa_v + m_v - k_v, 2)

            baris.append({
                "kelas_diam":         diam,
                "kelas_diam_label":   DIAM_LABEL[diam],
                "saldo_awal_batang":  sa_b,  "saldo_awal_volume":  sa_v,
                "masuk_batang":       m_b,   "masuk_volume":       m_v,
                "keluar_batang":      k_b,   "keluar_volume":      k_v,
                "saldo_akhir_batang": sa2_b, "saldo_akhir_volume": sa2_v,
            })

            sub["saldo_awal_b"]  += sa_b;  sub["saldo_awal_v"]  = round(sub["saldo_awal_v"]  + sa_v, 2)
            sub["masuk_b"]       += m_b;   sub["masuk_v"]       = round(sub["masuk_v"]        + m_v, 2)
            sub["keluar_b"]      += k_b;   sub["keluar_v"]      = round(sub["keluar_v"]       + k_v, 2)
            sub["saldo_akhir_b"] += sa2_b; sub["saldo_akhir_v"] = round(sub["saldo_akhir_v"] + sa2_v, 2)

        detail.append({"kelompok_jenis": kelompok, "baris": baris, "subtotal": sub})

        for fld in ["saldo_awal_b","saldo_awal_v","masuk_b","masuk_v",
                    "keluar_b","keluar_v","saldo_akhir_b","saldo_akhir_v"]:
            total[fld] = round(total[fld] + sub[fld], 2)

    BULAN_ID = ["","Januari","Februari","Maret","April","Mei","Juni",
                "Juli","Agustus","September","Oktober","November","Desember"]

    return {
        "header": {
            "tahun":    tahun,
            "bulan":    bulan,
            "nama_bulan": BULAN_ID[bulan],
            "periode":  f"{tgl_awal} s/d {tgl_akhir}",
            "kode_tpk": kode_tpk or "TPK-ANT-KM0",
        },
        "detail": detail,
        "total":  total,
    }


def _bulan_sebelumnya(tahun, bulan):
    if bulan == 1:
        return (tahun - 1, 12)
    return (tahun, bulan - 1)

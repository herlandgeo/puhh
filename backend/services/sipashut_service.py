"""
services/sipashut_service.py
Hitung data SIPASHUT (Sistem Informasi Produksi & Penjualan Hasil Hutan)

Kategori (dinamis dari blok yang ada data):
  1. e-LHP  - per blok yang ada produksi LHP
  2. Penjualan (SKSHHK) - per blok asal LHP yang dijual
  3. Bucking - penjualan potongan bucking

Setiap kategori dipecah per jenis: Meranti / RC / KI
Kelas diameter: KBK(≤19) / KBS(20-29) / KB30(30-39) / KB40(40-49) / KB50(50-59) / KB60(≥60)
"""
from database import query

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

KELAS_DIAM_SQL = """
    CASE
        WHEN diameter_rata_cm <= 19 THEN 'KBK'
        WHEN diameter_rata_cm <= 29 THEN 'KBS'
        WHEN diameter_rata_cm <= 39 THEN 'KB30'
        WHEN diameter_rata_cm <= 49 THEN 'KB40'
        WHEN diameter_rata_cm <= 59 THEN 'KB50'
        ELSE 'KB60'
    END
"""

KELAS_ORDER = ["KBK", "KBS", "KB30", "KB40", "KB50", "KB60"]
JENIS_ORDER = ["Meranti", "RC", "KI"]


def _empty_diam():
    return {k: {"btg": 0, "vol": 0.0} for k in KELAS_ORDER}


def _hitung_total(diam):
    """Total = KB30+KB40+KB50+KB60."""
    btg = sum(diam[k]["btg"] for k in ["KB30", "KB40", "KB50", "KB60"])
    vol = sum(diam[k]["vol"] for k in ["KB30", "KB40", "KB50", "KB60"])
    return btg, round(vol, 4)


def _hitung_grand(diam):
    """Grand total = KBS+KB30+KB40+KB50+KB60 (TIDAK termasuk KBK 10-19cm)."""
    btg = sum(diam[k]["btg"] for k in ["KBS", "KB30", "KB40", "KB50", "KB60"])
    vol = sum(diam[k]["vol"] for k in ["KBS", "KB30", "KB40", "KB50", "KB60"])
    return btg, round(vol, 4)


def _hitung_full(diam):
    """Total keseluruhan SEMUA kelas diameter, TERMASUK KBK 10-19cm."""
    btg = sum(diam[k]["btg"] for k in KELAS_ORDER)
    vol = sum(diam[k]["vol"] for k in KELAS_ORDER)
    return btg, round(vol, 4)


def _buat_row(diam_per_jenis):
    """
    Buat struktur baris: total + per jenis.
    Return: {"jumlah": {...}, "Meranti": {...}, "RC": {...}, "KI": {...}}
    """
    jumlah = _empty_diam()
    for jenis, diam in diam_per_jenis.items():
        for k in KELAS_ORDER:
            jumlah[k]["btg"] += diam[k]["btg"]
            jumlah[k]["vol"] = round(jumlah[k]["vol"] + diam[k]["vol"], 4)

    rows = {"jumlah": jumlah}
    for j in JENIS_ORDER:
        rows[j] = diam_per_jenis.get(j, _empty_diam())

    _add_totals(rows)
    return rows


def _category_has_data(rows, check_vol=False):
    """True jika ada minimal 1 batang, atau (check_vol=True) ada volume non-zero."""
    diam = rows.get("jumlah", {})
    if any(diam.get(k, {}).get("btg", 0) != 0 for k in KELAS_ORDER):
        return True
    if check_vol:
        return any(diam.get(k, {}).get("vol", 0) != 0 for k in KELAS_ORDER)
    return False


def _blok_label_lhp(nama_blok):
    return f"e-LHP {nama_blok}"


def _blok_label_penj(nama_blok):
    return f"Penjualan (SKSHHK) {nama_blok}"


# ── SQL Queries (seluruh tahun, bulan di-filter di Python) ─────────────────────

def _q_lhp(tahun):
    """LHP dikelompokkan berdasarkan tanggal_lhp (bukan created_at)."""
    return query(f"""
        SELECT
            EXTRACT(MONTH FROM l.tanggal_lhp)::INT AS bulan,
            COALESCE(l.kode_blok, 'UNKNOWN')        AS kode_blok,
            COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN') AS nama_blok,
            l.kelompok_jenis,
            ({KELAS_DIAM_SQL.strip()})                AS kelas_diam,
            COUNT(*)                                  AS btg,
            COALESCE(SUM(l.volume_m3), 0)            AS vol_m3
        FROM t_lhp_batang l
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE EXTRACT(YEAR FROM l.tanggal_lhp) = %s
          AND l.tanggal_lhp IS NOT NULL
          AND l.status_baris != 'VOID'
        GROUP BY bulan, l.kode_blok, b.nama_blok,
                 l.kelompok_jenis, kelas_diam
        ORDER BY bulan, l.kode_blok, l.kelompok_jenis, kelas_diam
    """, (tahun,))


KELAS_DIAM_BCK_SQL = """
    CASE
        WHEN bk.diameter_rata_cm <= 19 THEN 'KBK'
        WHEN bk.diameter_rata_cm <= 29 THEN 'KBS'
        WHEN bk.diameter_rata_cm <= 39 THEN 'KB30'
        WHEN bk.diameter_rata_cm <= 49 THEN 'KB40'
        WHEN bk.diameter_rata_cm <= 59 THEN 'KB50'
        ELSE 'KB60'
    END
"""


def _q_penjualan(tahun):
    """
    Penjualan lengkap = batang utuh (is_bucking=FALSE) + potongan bucking terjual
    (is_bucking=TRUE), dikelompokkan per blok asal batang.
    Konsisten dengan LMKB: keluar_log + keluar_bck.
    kelas_diam batang utuh  → dari l.diameter_rata_cm (batang induk)
    kelas_diam potongan bck → dari bk.diameter_rata_cm (potongan)
    """
    return query(f"""
        -- Batang utuh
        SELECT
            EXTRACT(MONTH FROM p.tanggal_skshhk)::INT        AS bulan,
            COALESCE(l.kode_blok, 'UNKNOWN')                  AS kode_blok,
            COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN')     AS nama_blok,
            l.kelompok_jenis,
            ({KELAS_DIAM_SQL.strip()})                         AS kelas_diam,
            COUNT(*)                                           AS btg,
            COALESCE(SUM(p.volume_jual), 0)                   AS vol_m3
        FROM t_penjualan p
        JOIN t_lhp_batang l ON l.id_kayu = p.id_kayu
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE EXTRACT(YEAR FROM p.tanggal_skshhk) = %s
          AND p.is_bucking = FALSE
          AND p.tanggal_skshhk IS NOT NULL
        GROUP BY bulan, l.kode_blok, b.nama_blok, l.kelompok_jenis, kelas_diam

        UNION ALL

        -- Potongan bucking terjual (kelas_diam dari diameter potongan)
        SELECT
            EXTRACT(MONTH FROM p.tanggal_skshhk)::INT        AS bulan,
            COALESCE(l.kode_blok, 'UNKNOWN')                  AS kode_blok,
            COALESCE(b.nama_blok, l.kode_blok, 'UNKNOWN')     AS nama_blok,
            l.kelompok_jenis,
            ({KELAS_DIAM_BCK_SQL.strip()})                     AS kelas_diam,
            COUNT(*)                                           AS btg,
            COALESCE(SUM(p.volume_jual), 0)                   AS vol_m3
        FROM t_penjualan p
        JOIN t_bucking bk  ON bk.id_potongan = p.id_kayu
        JOIN t_lhp_batang l ON l.id_kayu = bk.id_batang_induk
        LEFT JOIN m_blok_rkt b ON b.kode_blok = l.kode_blok
        WHERE EXTRACT(YEAR FROM p.tanggal_skshhk) = %s
          AND p.is_bucking = TRUE
          AND p.tanggal_skshhk IS NOT NULL
        GROUP BY bulan, l.kode_blok, b.nama_blok, l.kelompok_jenis, kelas_diam

        ORDER BY bulan, kode_blok, kelompok_jenis, kelas_diam
    """, (tahun, tahun))


def _q_bucking(tahun):
    """
    Bucking: selisih seperti LMKB (masuk_bck).
    batang = jumlah potongan - jumlah batang induk (net tambah pecahan)
    volume = vol total potongan - vol batang induk (biasanya negatif = susut)
    kelas_diam diambil dari batang induk (l.diameter_rata_cm).
    """
    return query(f"""
        SELECT
            bk_agg.bulan,
            l.kelompok_jenis,
            (CASE
                WHEN l.diameter_rata_cm <= 19 THEN 'KBK'
                WHEN l.diameter_rata_cm <= 29 THEN 'KBS'
                WHEN l.diameter_rata_cm <= 39 THEN 'KB30'
                WHEN l.diameter_rata_cm <= 49 THEN 'KB40'
                WHEN l.diameter_rata_cm <= 59 THEN 'KB50'
                ELSE 'KB60'
            END)                                                         AS kelas_diam,
            (SUM(bk_agg.n_potong) - COUNT(l.id_kayu))                   AS btg,
            ROUND((SUM(bk_agg.vol_potong) - SUM(l.volume_m3))::numeric, 4) AS vol_m3
        FROM t_lhp_batang l
        JOIN (
            SELECT
                b.id_batang_induk,
                EXTRACT(MONTH FROM b.tanggal_bucking)::INT AS bulan,
                COUNT(*)         AS n_potong,
                SUM(b.volume_m3) AS vol_potong
            FROM t_bucking b
            WHERE EXTRACT(YEAR FROM b.tanggal_bucking) = %s
              AND b.tanggal_bucking IS NOT NULL
            GROUP BY b.id_batang_induk,
                     EXTRACT(MONTH FROM b.tanggal_bucking)
        ) bk_agg ON bk_agg.id_batang_induk = l.id_kayu
        GROUP BY bk_agg.bulan, l.kelompok_jenis, kelas_diam
        ORDER BY bk_agg.bulan, l.kelompok_jenis, kelas_diam
    """, (tahun,))


# ── Accumulate helpers ─────────────────────────────────────────────────────────

def _acc(store, bulan, label_key, jenis, kelas, btg, vol):
    store.setdefault(bulan, {})
    store[bulan].setdefault(label_key, {})
    store[bulan][label_key].setdefault(jenis, _empty_diam())
    store[bulan][label_key][jenis][kelas]["btg"] += int(btg)
    store[bulan][label_key][jenis][kelas]["vol"] = round(
        store[bulan][label_key][jenis][kelas]["vol"] + float(vol), 4)


def _merge_diam_per_jenis(target, source):
    for jenis, diam in source.items():
        target.setdefault(jenis, _empty_diam())
        for k in KELAS_ORDER:
            target[jenis][k]["btg"] += diam[k]["btg"]
            target[jenis][k]["vol"] = round(target[jenis][k]["vol"] + diam[k]["vol"], 4)


# ── Helper: add total/grand_total to each row ──────────────────────────────────

def _add_totals(rows_dict):
    for diam in rows_dict.values():
        tb, tv = _hitung_total(diam)
        gb, gv = _hitung_grand(diam)
        fb, fv = _hitung_full(diam)
        diam["total_btg"] = tb
        diam["total_vol"] = tv
        diam["grand_btg"] = gb
        diam["grand_vol"] = gv
        # full_* = SEMUA kelas termasuk KBK 10-19cm (beda dgn grand_* yg sengaja exclude KBK)
        diam["full_btg"] = fb
        diam["full_vol"] = fv


TIPE_LABEL_GRAND = {
    "lhp":       "TOTAL SELURUH BLOK — e-LHP",
    "penjualan": "TOTAL SELURUH BLOK — Penjualan (SKSHHK)",
    "bucking":   "TOTAL — Bucking (Potongan)",
}


def _grand_by_tipe(total_kategori):
    """
    Gabung semua kategori (per-blok) jadi SATU baris per tipe (lhp/penjualan/bucking) —
    total tunggal 'keseluruhan' yang bisa dicocokkan langsung tanpa jumlah manual per blok.
    """
    acc = {}
    order = []
    for kat in total_kategori:
        tipe = kat["tipe"]
        if tipe not in acc:
            acc[tipe] = {}
            order.append(tipe)
        src = {jn: kat["rows"].get(jn, _empty_diam()) for jn in JENIS_ORDER}
        _merge_diam_per_jenis(acc[tipe], src)

    out = []
    for tipe in order:
        rows = _buat_row(acc[tipe])
        out.append({
            "tipe":  tipe,
            "label": TIPE_LABEL_GRAND.get(tipe, f"TOTAL SELURUH — {tipe}"),
            "rows":  rows,
        })
    return out


# ── Main function ──────────────────────────────────────────────────────────────

def hitung_sipashut(tahun, bulan_akhir=None):
    """
    Hitung data SIPASHUT untuk tahun tertentu, s.d bulan_akhir.

    bulan_akhir: 1-12 (tampilkan Januari s.d bulan ini)
                 None → tampilkan seluruh tahun (s.d Desember)

    Returns:
    {
      "tahun": int,
      "bulan_akhir": int,
      "bulan_akhir_label": str,
      "bulan": [              ← daftar bulan yang ada data (1..bulan_akhir)
        {
          "bulan": int,
          "label": str,
          "kategori": [       ← hanya kategori yang ada data
            {
              "tipe":    "lhp"|"penjualan"|"bucking",
              "label":   str,
              "rows": {
                "jumlah":  { "KBK":{"btg":N,"vol":X}, ..., "total_btg":N, "grand_btg":N, ... },
                "Meranti": { ... },
                "RC":      { ... },
                "KI":      { ... }
              }
            }
          ]
        }
      ],
      "total": {              ← total kumulatif s.d bulan_akhir (hanya kategori yg ada data)
        "label": str,
        "kategori": [...]
      }
    }
    """
    bulan_akhir = int(bulan_akhir) if bulan_akhir else 12

    # ── ambil semua data satu tahun ─────────────────────────────────────────────
    lhp_rows  = _q_lhp(tahun)
    penj_rows = _q_penjualan(tahun)
    buck_rows = _q_bucking(tahun)

    # ── akumulasi per bulan, per blok key ──────────────────────────────────────
    lhp_acc  = {}   # [bulan][(jh,trkt,is_co)][jenis][kelas]
    penj_acc = {}
    buck_acc = {}
    blok_meta_lhp  = {}   # key → key  (untuk LHP)
    blok_meta_penj = {}   # key → key  (untuk Penjualan)

    for r in lhp_rows:
        key   = r["kode_blok"]
        blok_meta_lhp[key] = r["nama_blok"]
        jenis = r["kelompok_jenis"] if r["kelompok_jenis"] in ("Meranti", "RC") else "KI"
        _acc(lhp_acc, r["bulan"], key, jenis, r["kelas_diam"], r["btg"], r["vol_m3"])

    for r in penj_rows:
        key   = r["kode_blok"]
        blok_meta_penj[key] = r["nama_blok"]   # kode_blok → nama_blok
        jenis = r["kelompok_jenis"] if r["kelompok_jenis"] in ("Meranti", "RC") else "KI"
        _acc(penj_acc, r["bulan"], key, jenis, r["kelas_diam"], r["btg"], r["vol_m3"])

    for r in buck_rows:
        jenis = r["kelompok_jenis"] if r["kelompok_jenis"] in ("Meranti", "RC") else "KI"
        _acc(buck_acc, r["bulan"], "_bucking", jenis, r["kelas_diam"], r["btg"], r["vol_m3"])

    # ── ordered blok keys ─────────────────────────────────────────────────────
    lhp_keys  = sorted(blok_meta_lhp.keys())
    penj_keys = sorted(blok_meta_penj.keys())

    # ── bangun per-bulan (hanya bulan 1..bulan_akhir) ─────────────────────────
    bulan_list = []
    total_lhp  = {}
    total_penj = {}
    total_buck = {}

    for bul in range(1, bulan_akhir + 1):
        kategori = []

        # LHP per blok
        for key in lhp_keys:
            nama_blok  = blok_meta_lhp[key]
            month_blok = lhp_acc.get(bul, {}).get(key, {})
            rows = _buat_row(month_blok)
            if _category_has_data(rows):
                kategori.append({
                    "tipe":  "lhp",
                    "label": _blok_label_lhp(nama_blok),
                    "rows":  rows,
                })
            total_lhp.setdefault(key, {})
            _merge_diam_per_jenis(total_lhp[key], month_blok)

        # Penjualan per blok
        for key in penj_keys:
            nama_blok  = blok_meta_penj[key]
            month_blok = penj_acc.get(bul, {}).get(key, {})
            rows = _buat_row(month_blok)
            if _category_has_data(rows):
                kategori.append({
                    "tipe":  "penjualan",
                    "label": _blok_label_penj(nama_blok),
                    "rows":  rows,
                })
            total_penj.setdefault(key, {})
            _merge_diam_per_jenis(total_penj[key], month_blok)

        # Bucking
        buck_month = buck_acc.get(bul, {}).get("_bucking", {})
        rows = _buat_row(buck_month)
        if _category_has_data(rows, check_vol=True):
            kategori.append({
                "tipe":  "bucking",
                "label": "Bucking (Potongan)",
                "rows":  rows,
            })
        total_buck.setdefault("_bucking", {})
        _merge_diam_per_jenis(total_buck["_bucking"], buck_month)

        if kategori:
            bulan_list.append({
                "bulan":    bul,
                "label":    BULAN_ID[bul],
                "kategori": kategori,
            })

    # ── total kumulatif s.d bulan_akhir ───────────────────────────────────────
    total_kategori = []
    for key in lhp_keys:
        nama_blok = blok_meta_lhp.get(key, key)
        rows = _buat_row(total_lhp.get(key, {}))
        if _category_has_data(rows):
            total_kategori.append({
                "tipe":  "lhp",
                "label": _blok_label_lhp(nama_blok),
                "rows":  rows,
            })
    for key in penj_keys:
        nama_blok = blok_meta_penj.get(key, key)
        rows = _buat_row(total_penj.get(key, {}))
        if _category_has_data(rows):
            total_kategori.append({
                "tipe":  "penjualan",
                "label": _blok_label_penj(nama_blok),
                "rows":  rows,
            })
    rows = _buat_row(total_buck.get("_bucking", {}))
    if _category_has_data(rows, check_vol=True):
        total_kategori.append({
            "tipe":  "bucking",
            "label": "Bucking (Potongan)",
            "rows":  rows,
        })

    return {
        "tahun":           tahun,
        "bulan_akhir":     bulan_akhir,
        "bulan_akhir_label": BULAN_ID[bulan_akhir],
        "bulan":           bulan_list,
        "total": {
            "label":    f"TOTAL KESELURUHAN s.d {BULAN_ID[bulan_akhir]} {tahun}",
            "kategori": total_kategori,
            # Satu baris ringkas per tipe (semua blok digabung) — angka tunggal yang
            # bisa langsung dicocokkan, tanpa perlu jumlah manual per-blok.
            "grand_summary": _grand_by_tipe(total_kategori),
        },
    }

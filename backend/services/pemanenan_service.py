"""
services/pemanenan_service.py
Laporan Pemanenan - per pohon yang sudah diukur (t_lhc_pengukuran).
Filter tahun/bulan berlaku pada tanggal_pengukuran.

Kolom "LHP Batang" & "LHP Volume" diambil dari t_lhc_pengukuran (data pengukuran),
bukan t_lhp_batang - karena data bisa masih di tahap pengukuran, belum di-LHP formal.
Kolom LHC Vol diambil dari t_lhc (inventori pohon).
"""
from database import query


def hitung_pemanenan(tahun=None, bulan=None):
    # ── 1. Ambil semua pengukuran yang sesuai filter ─────────────────────
    where_p, params_p = ["p.id_barcode IS NOT NULL"], []
    if tahun:
        where_p.append("EXTRACT(YEAR  FROM p.tanggal_pengukuran) = %s")
        params_p.append(int(tahun))
    if bulan:
        where_p.append("EXTRACT(MONTH FROM p.tanggal_pengukuran) = %s")
        params_p.append(int(bulan))

    peng_rows = query(f"""
        SELECT
            regexp_replace(p.id_barcode, '\\.\\d+$', '') AS base_barcode,
            p.id_barcode,
            p.kode_blok,
            p.petak,
            p.no_pohon,
            p.jenis,
            p.kelompok_jenis,
            p.diameter_rata_cm,
            p.panjang_m,
            p.volume_m3,
            p.tanggal_pengukuran
        FROM t_lhc_pengukuran p
        WHERE {' AND '.join(where_p)}
        ORDER BY p.kode_blok, p.petak, p.jenis, p.no_pohon
    """, params_p)

    if not peng_rows:
        return {
            "tahun":     int(tahun) if tahun else None,
            "bulan":     int(bulan) if bulan else None,
            "rows":      [],
            "unmatched": [],
            "grand": {
                "lhp_batang": 0, "lhp_vol": 0.0,
                "matched_pohon": 0, "unmatched_count": 0,
            },
        }

    # ── 2. Agregat pengukuran per base_barcode (COUNT + SUM volume) ──────
    #    Ini dipakai sebagai nilai "LHP Batang" & "LHP Vol" di laporan,
    #    karena data bisa belum masuk t_lhp_batang formal.
    peng_agg = {}   # base_barcode → {batang, vol, tgl_min, tgl_max, first_row}
    for r in peng_rows:
        bc = r["base_barcode"]
        if bc not in peng_agg:
            peng_agg[bc] = {
                "batang":  0,
                "vol":     0.0,
                "tgl_min": r["tanggal_pengukuran"],
                "tgl_max": r["tanggal_pengukuran"],
                "first":   r,
            }
        peng_agg[bc]["batang"] += 1
        peng_agg[bc]["vol"]     = round(peng_agg[bc]["vol"] + float(r["volume_m3"] or 0), 2)
        t = r["tanggal_pengukuran"]
        if t and (peng_agg[bc]["tgl_min"] is None or t < peng_agg[bc]["tgl_min"]):
            peng_agg[bc]["tgl_min"] = t
        if t and (peng_agg[bc]["tgl_max"] is None or t > peng_agg[bc]["tgl_max"]):
            peng_agg[bc]["tgl_max"] = t

    base_barcodes = list(peng_agg.keys())

    # ── 3. LHC inventory - diameter_cm, tinggi_m, volume LHC ───────────
    lhc_rows = query("""
        SELECT id_barcode, kode_blok, id_petak, no_pohon,
               jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3
        FROM t_lhc WHERE id_barcode = ANY(%s)
    """, (base_barcodes,))
    lhc_idx = {r["id_barcode"]: r for r in lhc_rows}

    # ── 4. Nama blok ─────────────────────────────────────────────────────
    blok_keys = list({a["first"]["kode_blok"] for a in peng_agg.values()
                      if a["first"]["kode_blok"]})
    nama_map = {}
    if blok_keys:
        for r in query("SELECT kode_blok, nama_blok FROM m_blok_rkt WHERE kode_blok = ANY(%s)",
                       (blok_keys,)):
            if r["nama_blok"]:
                nama_map[r["kode_blok"]] = r["nama_blok"]

    # ── 5. Susun output ──────────────────────────────────────────────────
    rows_out  = []
    grand_btg = 0
    grand_vol = 0.0

    for bc, agg in sorted(peng_agg.items(),
                          key=lambda x: (x[1]["first"]["kode_blok"] or "",
                                         x[1]["first"]["petak"]      or "",
                                         x[1]["first"]["jenis"]      or "",
                                         x[1]["first"]["no_pohon"]   or "")):
        pr  = agg["first"]
        lhc = lhc_idx.get(bc, {})

        kel = lhc.get("kelompok_jenis") or pr["kelompok_jenis"] or ""
        kel = kel if kel in ("Meranti", "RC") else "KI"

        lhc_vol = float(lhc.get("volume_m3") or 0)
        lhp_btg = agg["batang"]
        lhp_vol = round(agg["vol"], 2)

        tgl_min = agg["tgl_min"]
        tgl_max = agg["tgl_max"]

        rows_out.append({
            "id_barcode":     bc,
            "kode_blok":      pr["kode_blok"] or lhc.get("kode_blok"),
            "nama_blok":      nama_map.get(pr["kode_blok"]) or pr["kode_blok"],
            "id_petak":       lhc.get("id_petak") or pr["petak"],
            "no_pohon":       lhc.get("no_pohon") or pr["no_pohon"],
            "jenis":          lhc.get("jenis") or pr["jenis"],
            "kelompok_jenis": kel,
            "diameter_cm":    float(lhc.get("diameter_cm") or pr["diameter_rata_cm"] or 0),
            "tinggi_m":       float(lhc.get("tinggi_m")    or pr["panjang_m"]         or 0),
            "lhc_vol":        round(lhc_vol, 2),
            "lhp_batang":     lhp_btg,
            "lhp_vol":        lhp_vol,
            "tgl_lhp_min":    tgl_min.isoformat() if tgl_min else None,
            "tgl_lhp_max":    tgl_max.isoformat() if tgl_max else None,
            "persen_vol":     round(lhp_vol / lhc_vol * 100, 2) if lhc_vol else None,
        })
        grand_btg += lhp_btg
        grand_vol  = round(grand_vol + lhp_vol, 2)

    return {
        "tahun":     int(tahun) if tahun else None,
        "bulan":     int(bulan) if bulan else None,
        "rows":      rows_out,
        "unmatched": [],
        "grand": {
            "lhp_batang":      grand_btg,
            "lhp_vol":         grand_vol,
            "matched_pohon":   len(rows_out),
            "unmatched_count": 0,
        },
    }

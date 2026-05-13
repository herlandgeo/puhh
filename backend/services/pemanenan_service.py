"""
services/pemanenan_service.py
Laporan Pemanenan — per LHC pohon. Match id_barcode ke LHP batang.
Filter tahun/bulan berlaku pada tanggal_lhp.
1 LHC pohon = 1 baris (jenis bisa berulang). LHP agregat per barcode (bisa >1 batang krn bucking).
"""
from database import query


def hitung_pemanenan(tahun=None, bulan=None):
    where_h, params_h = ["status_baris != 'VOID'"], []
    if tahun:
        where_h.append("EXTRACT(YEAR FROM tanggal_lhp) = %s");  params_h.append(int(tahun))
    if bulan:
        where_h.append("EXTRACT(MONTH FROM tanggal_lhp) = %s"); params_h.append(int(bulan))

    # Agregat LHP per base barcode (strip suffix .01/.02/.. = potongan bucking)
    lhp_grp = query(f"""
        SELECT regexp_replace(id_barcode, '\\.\\d+$', '') AS base_barcode,
               COUNT(*) AS batang,
               COALESCE(SUM(volume_m3),0) AS vol,
               MIN(tanggal_lhp) AS tgl_min,
               MAX(tanggal_lhp) AS tgl_max
        FROM t_lhp_batang
        WHERE {' AND '.join(where_h)}
          AND id_barcode IS NOT NULL
        GROUP BY regexp_replace(id_barcode, '\\.\\d+$', '')
    """, params_h)

    lhp_idx = {}
    for r in lhp_grp:
        lhp_idx[r["base_barcode"]] = {
            "batang":  int(r["batang"]),
            "vol":     float(r["vol"] or 0),
            "tgl_min": r["tgl_min"].isoformat() if r["tgl_min"] else None,
            "tgl_max": r["tgl_max"].isoformat() if r["tgl_max"] else None,
        }

    if not lhp_idx:
        return {"tahun": int(tahun) if tahun else None,
                "bulan": int(bulan) if bulan else None,
                "rows": [], "grand": {"lhp_batang": 0, "lhp_vol": 0.0}}

    # Ambil LHC pohon by barcode set
    lhc_rows = query("""
        SELECT id, id_barcode, kode_blok, id_petak, no_pohon,
               jenis, kelompok_jenis, diameter_cm, tinggi_m, volume_m3
        FROM t_lhc WHERE id_barcode = ANY(%s)
        ORDER BY kode_blok, id_petak, jenis, no_pohon
    """, (list(lhp_idx.keys()),))

    # Nama blok
    blok_keys = list({r["kode_blok"] for r in lhc_rows if r["kode_blok"]})
    nama_map = {}
    if blok_keys:
        for r in query("SELECT kode_blok, nama_blok FROM m_blok_rkt WHERE kode_blok = ANY(%s)",
                       (blok_keys,)):
            if r["nama_blok"]:
                nama_map[r["kode_blok"]] = r["nama_blok"]

    rows_out = []
    matched_barcodes = set()
    grand_btg = 0; grand_vol = 0.0
    for r in lhc_rows:
        bc = r["id_barcode"]
        matched_barcodes.add(bc)
        lp = lhp_idx.get(bc, {"batang": 0, "vol": 0.0, "tgl_min": None, "tgl_max": None})
        kel = r["kelompok_jenis"] if r["kelompok_jenis"] in ("Meranti","RC") else "KI"
        lhc_vol = float(r["volume_m3"] or 0)
        lhp_vol = round(float(lp["vol"]), 4)
        rows_out.append({
            "id_barcode":     bc,
            "kode_blok":      r["kode_blok"],
            "nama_blok":      nama_map.get(r["kode_blok"]) or r["kode_blok"],
            "id_petak":       r["id_petak"],
            "no_pohon":       r["no_pohon"],
            "jenis":          r["jenis"],
            "kelompok_jenis": kel,
            "diameter_cm":    float(r["diameter_cm"] or 0),
            "tinggi_m":       float(r["tinggi_m"] or 0),
            "lhc_vol":        round(lhc_vol, 4),
            "lhp_batang":     lp["batang"],
            "lhp_vol":        lhp_vol,
            "tgl_lhp_min":    lp["tgl_min"],
            "tgl_lhp_max":    lp["tgl_max"],
            "persen_vol":     round(lhp_vol / lhc_vol * 100, 2) if lhc_vol else None,
        })
        grand_btg += lp["batang"]
        grand_vol += lhp_vol

    # LHP tanpa match LHC
    unmatched = []
    for bc, lp in lhp_idx.items():
        if bc not in matched_barcodes:
            unmatched.append({
                "id_barcode":  bc,
                "lhp_batang":  lp["batang"],
                "lhp_vol":     round(lp["vol"], 4),
                "tgl_lhp_min": lp["tgl_min"],
                "tgl_lhp_max": lp["tgl_max"],
            })

    return {
        "tahun":     int(tahun) if tahun else None,
        "bulan":     int(bulan) if bulan else None,
        "rows":      rows_out,
        "unmatched": unmatched,
        "grand": {
            "lhp_batang": grand_btg + sum(u["lhp_batang"] for u in unmatched),
            "lhp_vol":    round(grand_vol + sum(u["lhp_vol"] for u in unmatched), 4),
            "matched_pohon": len(rows_out),
            "unmatched_count": len(unmatched),
        },
    }

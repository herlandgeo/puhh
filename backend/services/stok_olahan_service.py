"""Satu definisi stok produk olahan untuk seluruh Portal Industri.

    stok = produksi − penjualan olahan − DKDS keluar

Sama dengan Persediaan Akhir LMHHOK (`lmkb_industri_service`, DKDS = kolom lain-lain) dan
Tab Rekap. Dipakai tampilan stok (`/stok-produk`, ringkasan produksi), cek stok saat menjual,
dan cek stok saat membuat DKDS. Padanan Rust: `industri::{produksi_olahan, keluar_olahan,
stok_bersih}`.

Semua fungsi mengembalikan peta {(jenis, kelompok): volume}; kelompok kosong ditulis '-'.
"""
from database import query
from utils.industri import INDUSTRI_NAMA


def produksi_olahan(tpk=None, jenis=None):
    rows = query("""
        SELECT p.jenis_produksi AS jenis, COALESCE(h.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(h.volume_olahan_m3),0)::float AS v
        FROM t_produksi_hasil h JOIN t_produksi p ON p.id = h.produksi_id
        WHERE h.industri_nama=%s AND p.industri_nama=%s
          AND (%s::text IS NULL OR p.kode_tpk = %s)
          AND (%s::text IS NULL OR p.jenis_produksi = %s)
        GROUP BY 1,2""", [INDUSTRI_NAMA, INDUSTRI_NAMA, tpk, tpk, jenis, jenis]) or []
    return {(r["jenis"], r["kel"]): r["v"] or 0.0 for r in rows}


def keluar_olahan(tpk=None, jenis=None):
    """(penjualan, dkds). Penjualan dengan rincian set ukuran dibaca dari rinciannya
    (kelompok ada di sana); penjualan lama tanpa rincian dari kepala dokumen."""
    jual = query("""
        SELECT jenis, kel, COALESCE(SUM(v),0)::float AS v FROM (
            SELECT p.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
                   i.volume_m3 AS v
            FROM t_penjualan_olahan_item i
            JOIN t_penjualan_olahan p ON p.id = i.penjualan_id
            WHERE p.industri_nama=%s AND (%s::text IS NULL OR p.kode_tpk = %s)
              AND (%s::text IS NULL OR p.jenis_produksi = %s)
            UNION ALL
            SELECT p.jenis_produksi, COALESCE(p.kelompok_jenis,'-'), p.volume_m3
            FROM t_penjualan_olahan p
            WHERE p.industri_nama=%s AND (%s::text IS NULL OR p.kode_tpk = %s)
              AND (%s::text IS NULL OR p.jenis_produksi = %s)
              AND NOT EXISTS (SELECT 1 FROM t_penjualan_olahan_item i
                              WHERE i.penjualan_id = p.id)
        ) z GROUP BY 1,2""",
        [INDUSTRI_NAMA, tpk, tpk, jenis, jenis, INDUSTRI_NAMA, tpk, tpk, jenis, jenis]) or []
    dkds = query("""
        SELECT i.jenis_produksi AS jenis, COALESCE(i.kelompok_jenis,'-') AS kel,
               COALESCE(SUM(i.volume_m3),0)::float AS v
        FROM t_dkds_item i JOIN t_dkds d ON d.id = i.dkds_id
        WHERE d.industri_nama=%s AND (%s::text IS NULL OR d.kode_tpk = %s)
          AND (%s::text IS NULL OR i.jenis_produksi = %s)
        GROUP BY 1,2""", [INDUSTRI_NAMA, tpk, tpk, jenis, jenis]) or []
    return ({(r["jenis"], r["kel"]): r["v"] or 0.0 for r in jual},
            {(r["jenis"], r["kel"]): r["v"] or 0.0 for r in dkds})


def stok_bersih(tpk=None, jenis=None):
    """{jenis: {"per_kelompok": {kel: stok}, "total": float}}.

    per_kelompok = kelompok yang pernah diproduksi (tanpa '-'); pengeluaran tanpa kelompok
    hanya mengurangi TOTAL.
    """
    prod = produksi_olahan(tpk, jenis)
    jual, dkds = keluar_olahan(tpk, jenis)
    out = {}
    for j in {k[0] for k in (*prod, *jual, *dkds)}:
        jumlah = lambda m: sum(v for k, v in m.items() if k[0] == j)  # noqa: E731
        out[j] = {
            "per_kelompok": {k[1]: round(v - jual.get(k, 0.0) - dkds.get(k, 0.0), 4)
                             for k, v in prod.items() if k[0] == j and k[1] != "-"},
            "total": round(jumlah(prod) - jumlah(jual) - jumlah(dkds), 4),
        }
    return out

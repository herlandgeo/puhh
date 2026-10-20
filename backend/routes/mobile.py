"""
routes/mobile.py — Endpoint khusus aplikasi Android SIPUHH Lapangan.

Ramping & hemat kuota: 1x tarik saat sinkron, tanpa paginate. HP menyimpan hasil
ke SQLite lokal (cache_batang) agar Bucking bisa pilih + validasi penuh offline.
Endpoint bucking / batch-pending / gis tetap pakai yang sudah ada.
"""
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required
from database import query
from utils.cache_ringan import singgah

bp_mobile = Blueprint("mobile", __name__, url_prefix="/api/mobile")


@bp_mobile.route("/batang-cache", methods=["GET"])
@jwt_required()
def batang_cache():
    """Daftar ramping batang LHP yang masih bisa di-bucking (AKTIF / DIBUCKING).

    Dipakai HP untuk cache offline. DIBUCKING tetap disertakan supaya operator
    bisa menambah potongan pada batang yang sudah sebagian dipotong.
    """
    rows = query("""
        SELECT id_kayu, id_barcode, kelompok_jenis, jenis,
               diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
               panjang_m, volume_m3, kode_blok, no_lhp, status_baris::text,
               NULL::text AS id_induk
        FROM t_lhp_batang
        WHERE status_baris IN ('AKTIF', 'DIBUCKING')

        UNION ALL

        SELECT bk.id_potongan AS id_kayu, bk.id_barcode_potongan AS id_barcode,
               lb.kelompok_jenis, lb.jenis,
               bk.diameter_pangkal_cm, bk.diameter_ujung_cm, bk.diameter_rata_cm,
               bk.panjang_m, bk.volume_m3, lb.kode_blok, lb.no_lhp,
               'POTONGAN'::text AS status_baris,
               bk.id_batang_induk AS id_induk
        FROM t_bucking bk
        JOIN t_lhp_batang lb ON lb.id_kayu = bk.id_batang_induk
        WHERE bk.status = 'AKTIF'

        ORDER BY id_kayu
    """) or []
    return jsonify({"count": len(rows), "batang": rows})


@bp_mobile.route("/beranda", methods=["GET"])
@jwt_required()
@singgah(detik=20)
def beranda():
    """Ringkasan untuk layar Beranda HP: satu kueri (basis data jauh, tiap perjalanan
    0,5-2,5 dtk), jadi semua angka diambil sekaligus - bukan memanggil /dashboard/overview
    yang puluhan kueri dan terlalu berat untuk sinyal lapangan."""
    r = query("""
        SELECT
          (SELECT COUNT(*) FROM t_lhp_batang WHERE status_baris = 'AKTIF')
            + (SELECT COUNT(*) FROM t_bucking b WHERE b.status = 'AKTIF' AND NOT EXISTS (
                 SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)) AS stok_batang,
          (SELECT COALESCE(SUM(volume_m3), 0)::float FROM t_lhp_batang WHERE status_baris = 'AKTIF')
            + (SELECT COALESCE(SUM(b.volume_m3), 0)::float FROM t_bucking b WHERE b.status = 'AKTIF' AND NOT EXISTS (
                 SELECT 1 FROM t_penjualan p WHERE p.id_kayu = b.id_potongan AND p.is_bucking = TRUE)) AS stok_volume,
          (SELECT COUNT(*) FROM t_lhp_batang WHERE status_baris = 'DIBUCKING') AS dibucking_batang,
          (SELECT COUNT(*) FROM t_bucking WHERE tanggal_bucking = CURRENT_DATE) AS bucking_hari_ini,
          (SELECT COUNT(DISTINCT no_skshhk) FROM t_penjualan WHERE tanggal_skshhk = CURRENT_DATE) AS skshhk_hari_ini,
          (SELECT COALESCE(SUM(volume_jual), 0)::float FROM t_penjualan WHERE tanggal_skshhk = CURRENT_DATE) AS jual_hari_ini,
          (SELECT COALESCE(SUM(volume_jual), 0)::float FROM t_penjualan
             WHERE tanggal_skshhk >= DATE_TRUNC('month', CURRENT_DATE)) AS jual_bulan_ini,
          (SELECT COUNT(DISTINCT no_skshhk) FROM t_penjualan
             WHERE tanggal_skshhk >= DATE_TRUNC('month', CURRENT_DATE)) AS skshhk_bulan_ini,
          (SELECT COALESCE(json_agg(t ORDER BY t.tgl), '[]'::json) FROM (
             SELECT tanggal_skshhk::text AS tgl, SUM(volume_jual)::float AS vol
             FROM t_penjualan WHERE tanggal_skshhk >= CURRENT_DATE - 6 GROUP BY 1) t) AS trend7,
          (SELECT COALESCE(json_agg(x), '[]'::json) FROM (
             SELECT no_skshhk, MAX(pembeli) AS pembeli, SUM(volume_jual)::float AS vol,
                    COUNT(*) AS batang, MAX(tanggal_skshhk)::text AS tgl
             FROM t_penjualan WHERE tanggal_skshhk IS NOT NULL AND no_skshhk IS NOT NULL
             GROUP BY no_skshhk ORDER BY MAX(tanggal_skshhk) DESC, no_skshhk DESC LIMIT 5) x) AS terbaru
    """, one=True) or {}
    return jsonify(r)

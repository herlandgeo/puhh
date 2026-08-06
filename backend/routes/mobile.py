"""
routes/mobile.py — Endpoint khusus aplikasi Android SIPUHH Lapangan.

Ramping & hemat kuota: 1x tarik saat sinkron, tanpa paginate. HP menyimpan hasil
ke SQLite lokal (cache_batang) agar Bucking bisa pilih + validasi penuh offline.
Endpoint bucking / batch-pending / gis tetap pakai yang sudah ada.
"""
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required
from database import query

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

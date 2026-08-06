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
               panjang_m, volume_m3, kode_blok, no_lhp, status_baris
        FROM t_lhp_batang
        WHERE status_baris IN ('AKTIF', 'DIBUCKING')
        ORDER BY id_kayu
    """) or []
    return jsonify({"count": len(rows), "batang": rows})

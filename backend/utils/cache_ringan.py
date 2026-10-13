"""
utils/cache_ringan.py - Singgahan jawaban GET berumur pendek.

Basis datanya di Supabase (lintas benua): satu kueri sepele saja memakan
0,5-2,5 detik, jadi layar ringkasan yang butuh beberapa kueri terasa berat
walau datanya sedikit. Jawaban layar semacam itu disimpan sebentar di memori
proses, dan dibuang begitu ada perubahan data.

Sengaja sederhana: tanpa Redis, tanpa proses tambahan. Konsekuensinya
singgahan tidak dibagi antar worker gunicorn - itu diterima, karena yang
dikejar hanya menghindari kueri berulang dalam hitungan detik.

Pemakaian:

    @bp.route("/ringkasan")
    @industri_required()
    @singgah(detik=20)
    def ringkasan():
        ...

Setiap permintaan yang mengubah data memanggil `tandai_berubah()` (dipasang
sekali di app.py), sehingga jawaban lama langsung tak terpakai.
"""
import functools
import time

from flask import request

_isi: dict = {}
_versi: int = 0
_BATAS = 200          # jumlah kunci maksimum; singgahan ini memang kecil


def tandai_berubah():
    """Data berubah → seluruh jawaban tersimpan dianggap kedaluwarsa."""
    global _versi
    _versi += 1


def bersihkan():
    """Kosongkan singgahan (dipakai pengujian)."""
    global _isi
    _isi = {}


def _kunci():
    # jalur + querystring + pengguna: jawaban satu akun tak boleh bocor ke akun lain
    siapa = ""
    try:
        from flask_jwt_extended import get_jwt
        siapa = str((get_jwt() or {}).get("sub") or "")
    except Exception:
        siapa = ""
    return (request.path, request.query_string.decode("utf-8", "ignore"), siapa)


def singgah(detik: int = 20):
    """Simpan jawaban GET selama `detik`, selama datanya belum berubah."""
    def bungkus(fn):
        @functools.wraps(fn)
        def dalam(*a, **kw):
            if request.method != "GET":
                return fn(*a, **kw)
            kunci = _kunci()
            simpan = _isi.get(kunci)
            sekarang = time.time()
            if simpan and simpan[0] > sekarang and simpan[1] == _versi:
                return simpan[2]
            hasil = fn(*a, **kw)
            # hanya jawaban berhasil yang disimpan
            kode = hasil[1] if isinstance(hasil, tuple) and len(hasil) > 1 else 200
            if kode == 200:
                if len(_isi) >= _BATAS:
                    _isi.clear()
                _isi[kunci] = (sekarang + detik, _versi, hasil)
            return hasil
        return dalam
    return bungkus

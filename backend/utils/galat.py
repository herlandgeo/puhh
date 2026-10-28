"""
galat.py — Ubah pengecualian jadi kalimat yang aman dan bisa dipahami pengguna.

Pesan asli (nama kelas Python, teks psycopg2, jalur berkas) hanya masuk log server,
tidak dikirim ke peramban. ValueError dianggap pesan validasi yang memang ditulis
untuk pengguna, kecuali bunyinya bawaan Python (mis. "invalid literal").
"""
import logging
import re

import psycopg2

logger = logging.getLogger("sipuhh.galat")

_BAWAAN_PYTHON = re.compile(
    r"^(invalid literal|could not convert|time data|unconverted|"
    r"math domain|cannot convert|not enough values|too many values)", re.I)

_PG = {
    "23505": "Data yang sama sudah ada.",
    "23503": "Data ini masih berhubungan dengan data lain, atau data yang dirujuk tidak ada.",
    "23502": "Ada isian wajib yang masih kosong.",
    "23514": "Ada isian yang nilainya tidak sesuai aturan.",
    "22P02": "Format isian tidak valid.",
    "22007": "Format tanggal tidak valid.",
    "22008": "Tanggal di luar batas yang wajar.",
    "22001": "Ada isian yang terlalu panjang.",
    "22003": "Ada angka yang terlalu besar.",
    "57014": "Pemrosesan terlalu lama dan dihentikan. Persempit rentang datanya.",
}


def alasan(e: BaseException) -> str:
    if isinstance(e, ValueError) and not _BAWAAN_PYTHON.match(str(e)):
        return str(e) or "Isian tidak valid."
    if isinstance(e, ValueError):
        return "Format angka atau tanggal tidak valid."
    if isinstance(e, FileNotFoundError):
        return "Berkas yang dibutuhkan tidak ada di server."
    if isinstance(e, psycopg2.Error):
        if e.pgcode in _PG:
            return _PG[e.pgcode]
        return "Basis data menolak permintaan ini."
    if isinstance(e, (psycopg2.OperationalError, ConnectionError, TimeoutError)):
        return "Server tidak bisa menjangkau basis data. Coba lagi sebentar lagi."
    return "Terjadi kesalahan tak terduga. Coba lagi; bila berulang, hubungi admin."


def ramah(e: BaseException, awalan: str | None = None) -> str:
    """Catat galat lengkap ke log, kembalikan kalimat untuk pengguna."""
    logger.error("%s: %s", awalan or "Galat", e, exc_info=e)
    teks = alasan(e)
    return f"{awalan}. {teks}" if awalan else teks

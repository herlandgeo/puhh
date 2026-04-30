"""
company_config.py — konfigurasi nama perusahaan & TPK dari env.

Semua laporan resmi (LMKB, BAP, SIPASHUT, Rekap Penjualan) membaca nama
perusahaan & TPK dari file .env agar aplikasi tetap generik untuk berbagai
pemegang izin PBPH.

Env:
  COMPANY_NAME    — nama lengkap perusahaan (wajib untuk laporan resmi)
  COMPANY_SHORT   — singkatan / kode perusahaan (opsional)
  TPK_NAME        — nama TPK default (untuk header laporan)
  APP_NAME        — nama aplikasi yang ditampilkan (default: PUHH)
  APP_SUBTITLE    — subtitle aplikasi (default: Penatausahaan Hasil Hutan)
"""

import os


def company_name() -> str:
    return os.environ.get("COMPANY_NAME", "").strip() or "—"


def company_short() -> str:
    return os.environ.get("COMPANY_SHORT", "").strip() or company_name()


def tpk_name() -> str:
    return os.environ.get("TPK_NAME", "").strip() or "TPK"


def app_name() -> str:
    return os.environ.get("APP_NAME", "").strip() or "PUHH"


def app_subtitle() -> str:
    return os.environ.get("APP_SUBTITLE", "").strip() or "Penatausahaan Hasil Hutan"


def full_brand() -> str:
    c = company_name()
    return f"{app_name()} — {c}" if c != "—" else app_name()

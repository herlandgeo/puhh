"""Bangkitkan templat bawaan yang disematkan ke biner Rust (`POST /api/template/files/<k>/generate`).

Sumbernya generator Python `services/template_generator.py` (python-docx/openpyxl) — Rust tidak
menulis ulang 750 baris generator itu, cukup menyalin hasilnya. Jalankan ulang bila generator,
logo (`backend/logo_arsari.png`), atau isi templat bawaan diubah, lalu bangun ulang Rust:

    cd backend-rs && ../backend/.venv/Scripts/python tests/gen_templat_bawaan.py
"""
import pathlib
import sys

AKAR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AKAR.parent / "backend"))

from services.template_generator import (  # noqa: E402
    buat_template_bap_bapb, buat_template_bap_bastk, buat_template_lampiran_bapb,
    buat_template_rekap_penjualan, buat_template_rekap_skshhk,
)

TUJUAN = AKAR / "assets" / "templat_bawaan"
GEN = {
    "bap_bastk.docx": buat_template_bap_bastk,
    "bap_bapb.docx": buat_template_bap_bapb,
    "rekap_skshhk.docx": buat_template_rekap_skshhk,
    "rekap_penjualan.xlsx": buat_template_rekap_penjualan,
    "lampiran_bapb.xlsx": buat_template_lampiran_bapb,
}

if __name__ == "__main__":
    TUJUAN.mkdir(parents=True, exist_ok=True)
    for nama, fn in GEN.items():
        isi = fn()
        (TUJUAN / nama).write_bytes(isi)
        print(f"{nama:24s} {len(isi):>7d} byte")
    # dokumen kosong python-docx (`Document()` disimpan) — dasar BAP olahan bila templat tak ada
    from docx import Document
    Document().save(str(TUJUAN / "python_docx_kosong.docx"))
    print("python_docx_kosong.docx")

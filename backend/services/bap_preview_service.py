"""
services/bap_preview_service.py — Pratinjau & cetak BAP di browser.

Dokumen yang ditampilkan SAMA PERSIS dengan yang diunduh: berkas .docx/.xlsx
dibangkitkan dari template resmi, lalu dikonversi ke PDF oleh LibreOffice dan
digabung menjadi satu PDF. Tata letak, kop Word, font, lebar kolom, dan jumlah
halaman identik dengan hasil buka-lalu-cetak di Word/Excel.

    BASTK    → template_renderer.render_bap_bastk     (bap/BAP_BASTK.docx)
    BAPB     → template_renderer.render_bap_bapb      (bap/BAP_BAPB.docx)
    Lampiran → template_renderer.render_lampiran_bapb (bap/Lampiran_BAPB.xlsx)

Bila LibreOffice tidak tersedia (mis. aplikasi desktop tanpa LibreOffice),
`buat_bap_pdf` melempar `LibreOfficeTidakAda`; pemanggil memakai jalur HTML
sederhana (`buat_bap_html`) sebagai pengganti.
"""
import io
import logging
from html import escape

from services.office_pdf_service import (          # mesin konversi bersama
    LibreOfficeTidakAda, office_ke_pdf, soffice_path,
)
from services.template_renderer import (
    render_bap_bastk, render_bap_bapb, render_lampiran_bapb,
)
from services.zoom_pratinjau import tambah_zoom

log = logging.getLogger(__name__)

def _dokumen_bap(d: dict):
    """Tiga berkas BAP, isinya sama persis dengan tombol unduh."""
    return [
        ("BASTK.docx",    render_bap_bastk(d)),
        ("BAPB.docx",     render_bap_bapb(d)),
        ("Lampiran.xlsx", render_lampiran_bapb(_data_lampiran(d))),
    ]


def buat_bap_pdf(d: dict) -> bytes:
    """Satu PDF: BASTK + BAPB + Lampiran, tata letaknya persis berkas unduhan."""
    return office_ke_pdf(_dokumen_bap(d))


def buat_bap_html_sederhana(d: dict, unduhan=None) -> str:
    """Pratinjau BAP tanpa LibreOffice.

    Memakai renderer sendiri (services/cetak_html_service) yang membaca geometri
    asli template: ukuran kertas, margin, kop & footer beserta logonya, lebar
    kolom tabel. Bila gagal, turun ke tampilan isi sederhana.
    """
    judul = f"BAP {d.get('nomor_ba') or d.get('no_ba') or ''}".strip()
    dok = _dokumen_bap(d)
    try:
        from services.cetak_html_service import buat_halaman
        return buat_halaman(dok, judul=judul, unduhan=unduhan)
    except Exception as e:
        log.warning("Renderer cetak BAP gagal (%s: %s), pakai tampilan sederhana",
                    type(e).__name__, e)
        from services.office_pdf_service import office_ke_html_sederhana
        return office_ke_html_sederhana(dok, judul=judul, unduhan=unduhan)


def buat_bap_html_lo(d: dict, tautan_pdf: str = None, unduhan=None) -> str:
    """Versi HTML (ringan) dari ketiga berkas yang sama.

    `unduhan` = daftar (label, path) tombol unduh yang ditaruh di toolbar
    pratinjau, menggantikan tombol unduh yang dulu ada di daftar BAP.
    """
    from services.office_pdf_service import office_ke_html
    judul = f"BAP {d.get('nomor_ba') or d.get('no_ba') or ''}".strip()
    return office_ke_html(_dokumen_bap(d), judul=judul, tautan_pdf=tautan_pdf,
                          unduhan=unduhan)


def _data_lampiran(d: dict) -> dict:
    """Lampiran memakai nama kunci sendiri (lihat endpoint /bap/<id>/lampiran)."""
    return {
        "no_ba":            d.get("no_ba"),
        "nomor_ba":         d.get("nomor_ba") or d.get("no_ba"),
        "tanggal_ba":       d.get("tanggal_ba"),
        "no_skshhk":        d.get("no_skshhk") or "",
        "no_dkb":           d.get("no_dkb") or "",
        "nama_tpk":         d.get("nama_tpk") or "",
        "total_volume":     d.get("total_volume") or 0,
        "nama_pembeli":     d.get("pembeli") or "",
        "alamat_pembeli":   d.get("alamat_pembeli") or "",
        "tujuan_pembeli":   d.get("tujuan_pembeli") or d.get("pembeli") or "",
        "lokasi_bongkar":   d.get("lokasi_bongkar") or "",
        "petugas_ganisph":  d.get("pihak_pertama") or "",
        "no_reg_ganisph":   d.get("no_reg_ganisph") or "",
        "nama_pembeli_ttd": d.get("pihak_kedua") or "",
        "batang":           d.get("batang", []),
    }


# ─────────────────────────────────────────────────────────────────────────────
# Cadangan: HTML sederhana bila LibreOffice tidak ada (mis. aplikasi desktop)
# ─────────────────────────────────────────────────────────────────────────────

_CSS_CADANGAN = """
  body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; margin: 0;
         background: #e9eef3; padding: 18px; }
  .bar { display: flex; gap: 8px; align-items: center; background: #1E3A5F;
         color: #fff; padding: 8px 12px; border-radius: 8px; max-width: 210mm;
         margin: 0 auto 14px; font-size: 12px; }
  .bar b { margin-right: auto; }
  .bar button { font: inherit; padding: 5px 12px; border: 0; border-radius: 6px;
                background: #fff; color: #1E3A5F; cursor: pointer; }
  .kertas { background: #fff; width: 210mm; margin: 0 auto 16px; padding: 14mm 12mm;
            box-shadow: 0 2px 10px #0002; page-break-after: always; }
  .isi p { margin: 0 0 6px; line-height: 1.45; }
  .isi table { width: 100%; border-collapse: collapse; font-size: 9pt; margin: 8px 0; }
  .isi table td, .isi table th { border: 1px solid #000; padding: 2px 4px; }
  .peringatan { background: #fff4ce; border: 1px solid #e0c200; padding: 8px 10px;
                border-radius: 6px; max-width: 210mm; margin: 0 auto 14px; font-size: 12px; }
  @media print { body { background: #fff; padding: 0; } .bar, .peringatan { display: none; }
                 .kertas { box-shadow: none; margin: 0; width: auto; padding: 0; } }
"""


def buat_bap_html(d: dict) -> str:
    """Pratinjau cadangan dari isi .docx (tanpa tata letak Word)."""
    import mammoth

    bagian = []
    for nama, buat in (("Berita Acara Serah Terima Kayu", lambda: render_bap_bastk(d)),
                       ("Berita Acara Pengukuran Bersama", lambda: render_bap_bapb(d))):
        try:
            isi = mammoth.convert_to_html(io.BytesIO(buat())).value
        except Exception as e:
            isi = f'<p style="color:#b00">Gagal dibuat: {escape(type(e).__name__)}: {escape(str(e))}</p>'
        bagian.append(f'<section class="kertas"><div class="isi">{isi}</div></section>')

    judul = f"BAP {d.get('nomor_ba') or d.get('no_ba') or ''}".strip()
    return tambah_zoom(f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(judul)}</title><style>{_CSS_CADANGAN}</style></head>
<body>
  <div class="bar"><b>{escape(judul)} — pratinjau</b>
    <button onclick="window.print()">Cetak</button>
    <button onclick="window.close()">Tutup</button></div>
  <div class="peringatan">LibreOffice tidak terpasang di server, jadi pratinjau ini
    hanya menampilkan isi dokumen tanpa tata letak Word. Untuk hasil persis,
    unduh berkas .docx / .xlsx-nya.</div>
  {''.join(bagian)}
</body></html>""")

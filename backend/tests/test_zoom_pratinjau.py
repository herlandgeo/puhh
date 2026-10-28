"""Zoom halaman pratinjau: kontrol, CSS, dan skrip tersisip di semua templat."""
import io

import openpyxl

from services.zoom_pratinjau import KUNCI, tambah_zoom

HALAMAN = ('<!doctype html><html><head><meta charset="utf-8"><style>b{}</style></head><body>'
           '<div class="bar"><b>Judul</b><button>Cetak</button></div>'
           '<div id="lembar">isi</div></body></html>')


def _xlsx():
    wb = openpyxl.Workbook()
    wb.active["A1"] = "x"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_tambah_zoom_menyisipkan_kontrol_css_dan_skrip():
    h = tambah_zoom(HALAMAN)
    # kontrol tepat setelah judul di bar, sebelum tombol lain
    assert h.index("</b>") < h.index('id="zm-rng"') < h.index("<button>Cetak</button>")
    assert ".bar .zm" in h and "@media print" in h
    assert KUNCI in h and "wheel" in h                 # kunci yang sama dengan aplikasi; Ctrl + roda
    assert h.rstrip().endswith("</html>") and h.rfind("<script>") < h.rfind("</body>")


def test_tambah_zoom_idempoten():
    sekali = tambah_zoom(HALAMAN)
    assert tambah_zoom(sekali) == sekali
    assert sekali.count('id="zm-rng"') == 1


def test_semua_templat_pratinjau_punya_zoom():
    from services.cetak_html_service import buat_halaman
    from services.office_pdf_service import office_ke_html_sederhana

    assert 'id="zm-rng"' in buat_halaman([("a.xlsx", _xlsx())], judul="Uji")
    assert 'id="zm-rng"' in office_ke_html_sederhana([("a.xlsx", _xlsx())], judul="Uji")


def test_cetak_tetap_100_persen():
    """Zoom layar tidak boleh ikut tercetak."""
    h = tambah_zoom(HALAMAN)
    assert "zoom: 1 !important" in h

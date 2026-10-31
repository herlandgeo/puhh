"""
services/excel_print.py — setelan cetak baku untuk export Excel.

Dipakai semua laporan supaya hasil cetak (dan pratinjau PDF) seragam:
kertas A4, isi dikecilkan agar PAS SELEBAR kertas, memakai seluruh lebar
kertas (margin ramping), tercetak sampai baris terakhir termasuk total dan
tanda tangan, dan kepala tabel diulang di tiap halaman.

Catatan penting: `page_setup.fitToWidth` TIDAK berpengaruh selama
`sheet_properties.pageSetUpPr.fitToPage` belum True — baik di Excel maupun
LibreOffice. Itu sebabnya dulu tabel lebar terpotong ke halaman berikutnya.
"""
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import coordinate_to_tuple
from openpyxl.worksheet.properties import PageSetupProperties


# Banner logo di templat LMKB/SKSHHK (JPEG 345 x 141 px): emblem daunnya hanya 126 px lebar
# dengan tinggi penuh 141 px, jadi pada rasio asli (2,447) emblem tampak lonjong. Lebar
# tampil 345/126 membuat emblem tepat bulat (templat asli memakai 2,475 dan 2,77).
RASIO_BANNER_BULAT = 345 / 126


def atur_logo_tinggi(ws, tinggi_cm=2.14, rasio=RASIO_BANNER_BULAT):
    """Logo banner di templat: tinggi tetap `tinggi_cm`, lebar = tinggi x `rasio`.

    Ukuran disimpan sebagai OneCellAnchor (ext) supaya Excel menampilkan ukuran ini,
    bukan ukuran asli gambar. Rasio bawaan membuat emblem logo bulat sempurna.
    """
    from openpyxl.drawing.spreadsheet_drawing import OneCellAnchor
    from openpyxl.drawing.xdr import XDRPositiveSize2D
    from openpyxl.utils.units import cm_to_EMU

    cy = int(cm_to_EMU(tinggi_cm))
    for im in ws._images:
        cx = int(cy * rasio)
        im.anchor = OneCellAnchor(_from=im.anchor._from, ext=XDRPositiveSize2D(cx, cy))


def cetak_penuh(ws, landscape=True, kolom=None, baris_kepala=None,
                margin=0.3, margin_atas=0.4):
    """Setel satu worksheet agar tercetak penuh selebar kertas A4.

    kolom        : jumlah kolom yang dicetak (default: seluruh kolom terisi)
    baris_kepala : baris kepala tabel yang diulang tiap halaman
                   (default: diambil dari freeze_panes)
    """
    ws.page_setup.orientation = "landscape" if landscape else "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0          # 0 = boleh beberapa halaman ke bawah
    ws.page_margins.left = ws.page_margins.right = margin
    ws.page_margins.top = ws.page_margins.bottom = margin_atas

    kol = get_column_letter(kolom or ws.max_column)
    ws.print_area = f"A1:{kol}{ws.max_row}"

    if isinstance(baris_kepala, str) and ":" in baris_kepala:
        ws.print_title_rows = baris_kepala              # rentang ditentukan pemanggil
        return ws

    if baris_kepala is None and ws.freeze_panes:
        beku = ws.freeze_panes
        if not isinstance(beku, str):
            beku = beku.coordinate
        try:
            baris_kepala = coordinate_to_tuple(beku)[0] - 1
        except Exception:
            baris_kepala = None
    if baris_kepala and baris_kepala > 0:
        awal = _awal_kepala_tabel(ws, baris_kepala)
        ws.print_title_rows = f"{awal}:{baris_kepala}"
    return ws


def _awal_kepala_tabel(ws, baris_akhir, mundur_maks=3):
    """Baris pertama JUDUL KOLOM (bukan kop) yang pantas diulang tiap halaman.

    Baris 1-4 biasanya kop: nama perusahaan, judul laporan, keterangan filter —
    masing-masing satu teks yang di-merge selebar tabel. Kalau ikut diulang,
    halaman kedua dan seterusnya memuat kop tanpa logo (logonya gambar yang
    hanya ada di halaman pertama) sehingga terlihat berantakan. Judul kolom
    dikenali dari jumlah sel terisi: beberapa sel di baris yang sama.
    """
    awal = baris_akhir
    for r in range(baris_akhir, max(1, baris_akhir - mundur_maks) - 1, -1):
        terisi = sum(1 for c in ws[r] if c.value not in (None, ""))
        if terisi < 3:
            break
        awal = r
    return awal


def seragamkan_font(wb, nama_font="DIN Light", ukuran_bawaan=9):
    """Pastikan seluruh sel terisi memakai font yang sama.

    Sel yang ditulis tanpa menyetel font akan memakai bawaan Excel (Calibri 11),
    sehingga satu berkas bisa bercampur dua font. Fungsi ini menyapu seluruh sel
    terisi: nama font disamakan, ukuran bawaan Calibri 11 diturunkan ke ukuran
    isi laporan; tebal/miring/warna/garis bawah yang sudah diatur tetap dipakai.
    """
    from openpyxl.styles import Font

    # Sel KOSONG pun ikut: fontnya menentukan tinggi baris dan ukuran bawaan
    # saat berkas dibuka/dipratinjau, jadi Calibri 11 yang tertinggal membuat
    # baris lebih tinggi dan hurufnya berbeda dengan sel di sebelahnya.
    gaya_normal = wb._named_styles[0] if getattr(wb, "_named_styles", None) else None
    if gaya_normal is not None:
        gaya_normal.font = Font(name=nama_font, size=ukuran_bawaan)

    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                f = cell.font
                if f and f.name == nama_font:
                    continue
                ukuran = f.size if (f and f.size and f.size != 11) else ukuran_bawaan
                cell.font = Font(
                    name=nama_font, size=ukuran,
                    bold=f.bold if f else False,
                    italic=f.italic if f else False,
                    underline=f.underline if f else None,
                    color=f.color if f else None,
                )
    return wb

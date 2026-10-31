"""
services/industri_form_service.py - Dua formulir cetak Portal Industri.

  · ITCI.FRM.IND.01.09.00  Laporan Harian Penggunaan Kayu Bulat
      Daftar batang yang dipakai produksi pada satu tanggal. Satu halaman
      memuat dua kolom berdampingan (kiri 38 baris, kanan 38 baris) seperti
      formulir asli; nomornya berlanjut dari kiri ke kanan.

  · ITCI.FRM.IND.01.07.00  Daftar Kayu Diterima dan Diperiksa
      Daftar batang satu SKSHHK yang diterima industri, 45 baris per halaman.

Tata letak (lebar kolom, tinggi baris, posisi sel, kop, blok tanda tangan)
diambil dari berkas contoh di akar repo. Dibangun dari kode - bukan mengisi
berkas contoh - supaya data yang lebih panjang dari satu halaman tetap
tercetak rapi: tiap halaman diulang utuh beserta kop dan tanda tangannya.
"""
import datetime
import io
from pathlib import Path

from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils.cell import coordinate_to_tuple
from openpyxl.styles import Alignment, Border, Font, Side
from openpyxl.worksheet.pagebreak import Break
from openpyxl.worksheet.properties import PageSetupProperties

ASET = Path(__file__).resolve().parent.parent / "assets"
# Logo lengkap = tanda + tulisan "PT ITCI KARTIKA UTAMA", seperti kop
# formulir aslinya (336x130 px).
LOGO = ASET / "logo_itci_lengkap.png"

BULAN_ID = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
            "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

_thin = Side(style="thin")
_BOX = Border(left=_thin, right=_thin, top=_thin, bottom=_thin)


KELOMPOK_PANJANG = {"RC": "Rimba Campuran", "KI": "Kayu Indah",
                    "MR": "Meranti", "Meranti": "Meranti"}


def nama_kelompok(k):
    """Kode kelompok jenis -> nama yang dicetak di formulir."""
    if not k:
        return "-"
    return KELOMPOK_PANJANG.get(str(k).strip(), str(k).strip())


def _tgl_id(d):
    """2026-10-13 → '13 Oktober 2026'. Teks/None dibiarkan apa adanya."""
    if not d:
        return ""
    if isinstance(d, str):
        try:
            d = datetime.date.fromisoformat(d[:10])
        except ValueError:
            return d
    return "%d %s %d" % (d.day, BULAN_ID[d.month], d.year)


def _sel(ws, baris, kol, nilai=None, *, tebal=False, font="DIN Light", ukuran=11,
         garis=False, rata=None, vert="center", wrap=False, garis_bawah=None,
         fmt=None):
    c = ws.cell(row=baris, column=kol)
    if nilai is not None:
        c.value = nilai
    c.font = Font(name=font, size=ukuran, bold=tebal, underline=garis_bawah)
    c.alignment = Alignment(horizontal=rata, vertical=vert, wrap_text=wrap)
    if garis:
        c.border = _BOX
    if fmt:
        c.number_format = fmt
    return c


def _kotak(ws, r1, k1, r2, k2):
    """Garis kotak pada rentang sel. WAJIB dipanggil SETELAH _gabung.

    `merge_cells` mengganti sel selain kiri-atas dengan sel kosong tanpa gaya,
    jadi garis yang dipasang sebelum penggabungan ikut hilang. Garis dipasang
    penuh pada tiap sel karena Excel dan penampil pratinjau berbeda cara
    membaca tepi sel yang digabung; sisi dalamnya tertutup penggabungan.
    """
    for r in range(r1, r2 + 1):
        for k in range(k1, k2 + 1):
            ws.cell(row=r, column=k).border = _BOX


def _gabung(ws, r1, k1, r2, k2):
    ws.merge_cells(start_row=r1, start_column=k1, end_row=r2, end_column=k2)


def _lebar(ws, lebar: dict):
    for kol, w in lebar.items():
        ws.column_dimensions[kol].width = w


EMU_PX = 9525   # 1 piksel = 9525 EMU


def _logo(ws, jangkar, lebar_px, tinggi_px, geser_x=0, geser_y=0):
    """Logo perusahaan di kop. Berkasnya tak ada → kop tetap tercetak.

    `geser_x`/`geser_y` (piksel) menggeser gambar ke dalam kotaknya supaya
    garis kotak kop tidak tertutup gambar.
    """
    if not LOGO.exists():
        return
    img = XLImage(str(LOGO))
    img.width, img.height = lebar_px, tinggi_px
    baris, kolom = coordinate_to_tuple(jangkar)
    img.anchor = OneCellAnchor(
        _from=AnchorMarker(col=kolom - 1, colOff=int(geser_x * EMU_PX),
                           row=baris - 1, rowOff=int(geser_y * EMU_PX)),
        ext=XDRPositiveSize2D(int(lebar_px * EMU_PX), int(tinggi_px * EMU_PX)))
    ws.add_image(img)


def _simpan(wb) -> bytes:
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


def _halaman(jumlah_baris, per_halaman):
    """Banyak halaman untuk sejumlah baris (minimal satu, walau datanya kosong)."""
    if jumlah_baris <= 0:
        return 1
    return (jumlah_baris + per_halaman - 1) // per_halaman


# ════════════════════════════════════════════════════════════════════════
# ITCI.FRM.IND.01.09.00 - Laporan Harian Penggunaan Kayu Bulat
# ════════════════════════════════════════════════════════════════════════
_P_LEBAR = {"A": 2.14, "B": 6.43, "C": 15.0, "D": 19.0, "E": 21.57, "F": 2.71,
            "G": 2.14, "H": 6.43, "I": 15.0, "J": 19.0, "K": 21.57, "L": 2.71}
_P_BARIS_DATA = 38          # baris data per kolom
_P_PER_HALAMAN = _P_BARIS_DATA * 2


def buat_penggunaan_kb_xlsx(tanggal, rows, ganis=None, judul_tambahan="") -> bytes:
    """
    tanggal : date/str yang dilaporkan
    rows    : list dict - nomor_kayu, jenis, keterangan
    ganis   : dict m_petugas (nama, no_reg) penanda tangan, boleh None

    Tabelnya sepanjang datanya: satu tabel saja selama isinya masih muat (≤38
    baris), baru dipecah jadi dua kolom berdampingan bila lebih panjang, dan
    lebih dari 76 baris pindah halaman. Tiap halaman punya kop, tanggal, serta
    blok tanda tangannya sendiri.
    """
    wb = Workbook()
    ws = wb.active
    ws.title = "Penggunaan BB"
    _lebar(ws, _P_LEBAR)

    tgl = _tgl_id(tanggal)
    nama_ganis = (ganis or {}).get("nama") or "Nama GANISPH"
    no_reg = (ganis or {}).get("no_reg") or "....................."
    # jabatan ikut master petugas (mis. GANISPH PKG), bukan dipatok PKB
    jabatan_ganis = (ganis or {}).get("jabatan") or "GANISPH PKB"

    total = len(rows)
    halaman = _halaman(total, _P_PER_HALAMAN)
    # Satu tabel saja selama datanya muat; kolom kanan baru dipakai kalau
    # tidak cukup, supaya lembar yang isinya sedikit tidak separuh kosong.
    dua_kolom = total > _P_BARIS_DATA
    if total <= 0:
        per_kolom = 1
    elif not dua_kolom:
        per_kolom = total
    else:
        per_kolom = _P_BARIS_DATA
    pangkal_kolom = (2, 8) if dua_kolom else (2,)
    per_halaman = per_kolom * len(pangkal_kolom)
    # tinggi satu halaman: 8 baris kop + tabel + 8 baris blok tanda tangan
    blok = 8 + per_kolom + 8

    baris_akhir = 0
    for h in range(halaman):
        o = h * blok                                # offset baris halaman ini
        # kode formulir di tepi kanan area cetak (ikut lebar tabelnya)
        _sel(ws, o + 1, 11 if dua_kolom else 5, "ITCI.FRM.IND.01.09.00",
             rata="right")
        _logo(ws, "B%d" % (o + 1), 196, 76, geser_y=4)

        tabel_awal = o + 9
        tabel_akhir = tabel_awal + per_kolom - 1
        ttd_jabatan = tabel_akhir + 2
        ttd_nama = tabel_akhir + 7

        # kolom kiri mulai di B, kolom kanan (bila dipakai) mulai di H
        for pangkal in pangkal_kolom:
            judul = "LAPORAN HARIAN PENGGUNAAN KAYU BULAT"
            if judul_tambahan:
                judul += " - " + judul_tambahan
            _gabung(ws, o + 5, pangkal, o + 5, pangkal + 3)
            _sel(ws, o + 5, pangkal, judul, tebal=True, font="DIN", rata="center")
            _sel(ws, o + 7, pangkal, "Tanggal : %s" % tgl)

            ws.row_dimensions[o + 8].height = 20.45
            for ki, teks in enumerate(["No.", "Nomor Kayu", "Jenis Kayu", "Keterangan"]):
                _sel(ws, o + 8, pangkal + ki, teks, tebal=True, font="DIN",
                     rata="center", garis=True)

            _sel(ws, ttd_jabatan, pangkal + 3, jabatan_ganis, tebal=True,
                 font="DIN", rata="center")
            _sel(ws, ttd_nama, pangkal + 3, nama_ganis, rata="center",
                 garis_bawah="single")
            _sel(ws, ttd_nama + 1, pangkal + 3, "No. Reg. %s" % no_reg,
                 rata="center")

        # isi baris: kolom kiri dulu sampai penuh, lalu kolom kanan
        awal = h * per_halaman
        for i in range(per_halaman):
            kiri = i < per_kolom
            pangkal = 2 if kiri else 8
            if not dua_kolom and not kiri:
                break
            baris = tabel_awal + (i if kiri else i - per_kolom)
            ws.row_dimensions[baris].height = 22.15
            idx = awal + i
            r = rows[idx] if idx < total else None
            _sel(ws, baris, pangkal, (idx + 1) if r else None,
                 tebal=True, rata="center", garis=True)
            _sel(ws, baris, pangkal + 1, (r or {}).get("nomor_kayu"),
                 tebal=True, rata="center", garis=True)
            _sel(ws, baris, pangkal + 2, (r or {}).get("jenis"), rata="center",
                 garis=True)
            _sel(ws, baris, pangkal + 3, (r or {}).get("keterangan"), rata="left",
                 garis=True)

        baris_akhir = ttd_nama + 1
        if h + 1 < halaman:
            ws.row_breaks.append(Break(id=o + blok))

    ws.print_area = "A1:%s%d" % ("L" if dua_kolom else "F", baris_akhir)
    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    return _simpan(wb)


# ════════════════════════════════════════════════════════════════════════
# ITCI.FRM.IND.01.07.00 - Daftar Kayu Diterima dan Diperiksa
# ════════════════════════════════════════════════════════════════════════
_D_LEBAR = {"A": 3.33, "B": 1.0, "C": 8.89, "D": 15.33, "E": 3.33, "F": 20.0,
            "G": 19.11, "H": 17.66, "I": 16.66, "J": 15.66, "K": 6.33,
            "L": 3.66, "M": 8.0, "N": 24.55}
_D_BARIS_BLOK = 67          # satu halaman: baris 2..67 + 1 pemisah
_D_BARIS_DATA = 45          # baris 12..56


def buat_kayu_diterima_xlsx(info, rows, ganis=None, staff_nama=None,
                            staff_jabatan=None, staff_reg=None) -> bytes:
    """
    info  : dict - no_skshhk, tanggal_skshhk, lokasi, nomor_ba, tanggal_ba, pengirim
    rows  : list dict - jenis, kelompok_jenis, id_barcode, panjang_m,
            diameter_rata_cm, volume_m3, keterangan
    ganis : dict m_petugas penanda tangan ITCI
    """
    wb = Workbook()
    ws = wb.active
    ws.title = "Daftar Kayu Terima"
    _lebar(ws, _D_LEBAR)

    nama_ganis = (ganis or {}).get("nama") or "Nama GANISPH"
    no_reg = (ganis or {}).get("no_reg") or "....................."
    pengirim = info.get("pengirim") or "CV. / PT ........................"
    # Penanda tangan kiri: bisa staff lapangan, bisa GANISPH pihak pengirim —
    # nama, jabatan, dan nomor registrasinya menyesuaikan.
    staff = staff_nama or "Nama"
    jabatan_staff = staff_jabatan or "Staff Lapangan"
    jabatan_ganis = (ganis or {}).get("jabatan") or "GANISPH PKB"

    total = len(rows)
    halaman = _halaman(total, _D_BARIS_DATA)
    grand_vol = sum(float(r.get("volume_m3") or 0) for r in rows)

    for h in range(halaman):
        o = h * _D_BARIS_BLOK

        # ── kop: tiga kotak bergaris seperti formulir asli ───────────
        #   kiri  C2:F5  logo lengkap (tanda + nama perusahaan)
        #   tengah G2:J5 judul formulir + nomor/tanggal
        #   kanan  K2:N5 identitas dokumen (nomor form, terbit, revisi)
        # kop dibuat setinggi logo supaya gambarnya tidak menjorok ke baris
        # keterangan di bawahnya
        ws.row_dimensions[o + 2].height = 22
        ws.row_dimensions[o + 3].height = 22
        ws.row_dimensions[o + 4].height = 20.4
        ws.row_dimensions[o + 5].height = 20.4

        _gabung(ws, o + 2, 3, o + 5, 6)
        _kotak(ws, o + 2, 3, o + 5, 6)      # setelah digabung: garis tak hilang
        _logo(ws, "C%d" % (o + 2), 225, 87, geser_x=10, geser_y=11)

        _gabung(ws, o + 2, 7, o + 3, 10)
        _sel(ws, o + 2, 7, "PT ITCI KARTIKA UTAMA", tebal=True, font="DIN",
             ukuran=14, rata="center")
        _kotak(ws, o + 2, 7, o + 3, 10)
        _gabung(ws, o + 4, 7, o + 4, 10)
        _sel(ws, o + 4, 7, "DAFTAR KAYU DITERIMA DAN DIPERIKSA", tebal=True,
             font="DIN", ukuran=12, rata="center")
        _kotak(ws, o + 4, 7, o + 4, 10)
        _gabung(ws, o + 5, 7, o + 5, 10)
        _sel(ws, o + 5, 7, "Nomor : %s          Tanggal : %s" % (
            info.get("nomor_ba") or "...........................",
            _tgl_id(info.get("tanggal_ba")) or ".........................."),
            rata="center")
        _kotak(ws, o + 5, 7, o + 5, 10)

        kop_kanan = [("Nomor", "ITCI.FRM.IND.01.07.00"),
                     ("Tanggal Terbit", "02 Januari 2025"),
                     ("Revisi", 0),
                     ("Tanggal Revisi", "02 Januari 2025")]
        for i, (label, nilai) in enumerate(kop_kanan):
            _gabung(ws, o + 2 + i, 11, o + 2 + i, 13)
            _sel(ws, o + 2 + i, 11, label, rata="left")
            _sel(ws, o + 2 + i, 14, nilai, rata="left")
            _kotak(ws, o + 2 + i, 11, o + 2 + i, 13)
            _kotak(ws, o + 2 + i, 14, o + 2 + i, 14)

        # ── keterangan dokumen ───────────────────────────────────────
        _gabung(ws, o + 7, 3, o + 7, 4)
        _sel(ws, o + 7, 3, "Nomor & Tgl SKSKB", rata="left")
        _sel(ws, o + 7, 5, ":", rata="center")
        skshhk = info.get("no_skshhk") or "-"
        tgl_sk = _tgl_id(info.get("tanggal_skshhk"))
        _sel(ws, o + 7, 6, "%s%s" % (skshhk, "  /  " + tgl_sk if tgl_sk else ""),
             rata="left")
        _gabung(ws, o + 8, 3, o + 8, 4)
        _sel(ws, o + 8, 3, "Lokasi Pemeriksaan", rata="left")
        _sel(ws, o + 8, 5, ":", rata="center")
        _sel(ws, o + 8, 6, info.get("lokasi") or "-", rata="left")
        if halaman > 1:
            _sel(ws, o + 8, 14, "Halaman %d dari %d" % (h + 1, halaman),
                 rata="right")

        # ── kepala tabel (baris 10-11) ───────────────────────────────
        ws.row_dimensions[o + 10].height = 21.0
        ws.row_dimensions[o + 11].height = 27.6
        _gabung(ws, o + 10, 3, o + 11, 3)
        _sel(ws, o + 10, 3, "No", rata="center", garis=True)
        _gabung(ws, o + 10, 4, o + 11, 5)
        _sel(ws, o + 10, 4, "Jenis Kayu", rata="center", wrap=True, garis=True)
        _gabung(ws, o + 10, 6, o + 11, 6)
        _sel(ws, o + 10, 6, "Kelompok Jenis", rata="center", wrap=True, garis=True)
        _gabung(ws, o + 10, 7, o + 11, 8)
        _sel(ws, o + 10, 7, "Nomor Batang\n(Id Barcode)", rata="center",
             wrap=True, garis=True)
        _gabung(ws, o + 10, 9, o + 10, 13)
        _sel(ws, o + 10, 9, "Berdasarkan Fisik Diterima", rata="center", garis=True)
        _sel(ws, o + 11, 9, "Panjang\n(M)", rata="center", wrap=True, garis=True)
        _sel(ws, o + 11, 10, "Diameter\n(Cm)", rata="center", wrap=True, garis=True)
        _gabung(ws, o + 11, 11, o + 11, 13)
        _sel(ws, o + 11, 11, "Volume\n(M3)", rata="center", wrap=True, garis=True)
        _gabung(ws, o + 10, 14, o + 11, 14)
        _sel(ws, o + 10, 14, "Keterangan", rata="center", wrap=True, garis=True)
        # sel tergabung tetap perlu garis di sel kanannya
        for kol in (5, 8, 12, 13):
            _sel(ws, o + 10, kol, garis=True)
            _sel(ws, o + 11, kol, garis=True)

        # ── isi tabel ────────────────────────────────────────────────
        awal = h * _D_BARIS_DATA
        sub_vol = 0.0
        for i in range(_D_BARIS_DATA):
            baris = o + 12 + i
            idx = awal + i
            r = rows[idx] if idx < total else None
            if r:
                sub_vol += float(r.get("volume_m3") or 0)
            _sel(ws, baris, 3, (idx + 1) if r else None, rata="center", garis=True)
            _gabung(ws, baris, 4, baris, 5)
            _sel(ws, baris, 4, (r or {}).get("jenis"), rata="center", garis=True)
            _sel(ws, baris, 5, garis=True)
            _sel(ws, baris, 6,
                 nama_kelompok((r or {}).get("kelompok_jenis")) if r else None,
                 rata="center", garis=True)
            _gabung(ws, baris, 7, baris, 8)
            _sel(ws, baris, 7, (r or {}).get("id_barcode"), rata="center", garis=True)
            _sel(ws, baris, 8, garis=True)
            _sel(ws, baris, 9, (r or {}).get("panjang_m"), rata="center",
                 garis=True, fmt="0.00")
            # diameter dicetak bulat (cm), volume dua angka di belakang koma
            _sel(ws, baris, 10,
                 round(float(r["diameter_rata_cm"])) if r and r.get("diameter_rata_cm") is not None else None,
                 rata="center", garis=True, fmt="0")
            _gabung(ws, baris, 11, baris, 13)
            _sel(ws, baris, 11,
                 round(float(r["volume_m3"]), 2) if r and r.get("volume_m3") is not None else None,
                 rata="center", garis=True, fmt="0.00")
            _sel(ws, baris, 12, garis=True)
            _sel(ws, baris, 13, garis=True)
            _sel(ws, baris, 14, (r or {}).get("keterangan"), rata="left", garis=True)

        # ── baris Jumlah ─────────────────────────────────────────────
        jr = o + 57
        _gabung(ws, jr, 3, jr, 5)
        _sel(ws, jr, 3, "Jumlah" if halaman == 1 else "Jumlah halaman ini",
             rata="center", garis=True)
        for kol in (4, 5):
            _sel(ws, jr, kol, garis=True)
        _sel(ws, jr, 6, garis=True)
        _gabung(ws, jr, 7, jr, 8)
        # jumlah batang & volume halaman ini = rumus atas baris datanya
        _sel(ws, jr, 7, '=COUNT(C%d:C%d)&" batang"' % (o + 12, o + 56),
             rata="center", garis=True)
        _sel(ws, jr, 8, garis=True)
        _sel(ws, jr, 9, garis=True)
        _sel(ws, jr, 10, garis=True)
        _gabung(ws, jr, 11, jr, 13)
        _sel(ws, jr, 11, "=SUM(K%d:K%d)" % (o + 12, o + 56), tebal=True,
             rata="center", garis=True, fmt="0.00")
        for kol in (12, 13):
            _sel(ws, jr, kol, garis=True)
        ket_jml = None
        if halaman > 1 and h + 1 == halaman:
            ket_jml = "Jumlah seluruhnya: %s m³ / %d batang" % (
                ("%.2f" % grand_vol).replace(".", ","), total)
        _sel(ws, jr, 14, ket_jml, rata="left", garis=True)

        # ── tanda tangan ─────────────────────────────────────────────
        _sel(ws, o + 60, 6, pengirim, tebal=True, rata="center")
        _sel(ws, o + 60, 10, "PT ITCI Kartika Utama", tebal=True, rata="center")
        _sel(ws, o + 61, 6, jabatan_staff, rata="center")
        _sel(ws, o + 61, 10, jabatan_ganis, rata="center")
        _sel(ws, o + 66, 6, staff, rata="center", garis_bawah="single")
        _sel(ws, o + 66, 10, nama_ganis, rata="center", garis_bawah="single")
        _sel(ws, o + 67, 10, "No. Reg. %s" % no_reg, rata="center")
        if staff_reg:
            _sel(ws, o + 67, 6, "No. Reg. %s" % staff_reg, rata="center")

        if h + 1 < halaman:
            ws.row_breaks.append(Break(id=o + _D_BARIS_BLOK))

    ws.print_area = "C2:N%d" % (halaman * _D_BARIS_BLOK)
    ws.page_setup.orientation = "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    return _simpan(wb)


__all__ = ["buat_penggunaan_kb_xlsx", "buat_kayu_diterima_xlsx",
           "nama_kelompok"]

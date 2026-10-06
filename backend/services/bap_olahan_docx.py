"""
services/bap_olahan_docx.py — BAP kayu olahan dalam bentuk Word.

Dua dokumen, keduanya memakai BERKAS TEMPLATE BAP kayu bulat sebagai kerangka
(`templates/bap/BAP_BASTK.docx` dan `BAP_BAPB.docx`) supaya kop, footer alamat,
ukuran kertas, dan marginnya persis sama. Yang diganti hanya isi badan dokumen:
judul, data penjualan olahan, tabel ukuran, dan blok tanda tangan.

  · BAST  — Berita Acara Serah Terima Kayu Olahan.
            Tanda tangan dua kolom: kiri "Diterima oleh" (diketik manual),
            kanan "Diserahkan oleh" (pimpinan dari master petugas).
  · BAPB  — Berita Acara Pengukuran Bersama Produk Kayu Olahan.
            Tanda tangan tiga kolom: Pembeli · Petugas Industri · GANIS PKG-R.
"""
import copy
import datetime
import io
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.shared import Cm, Pt

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates" / "bap"

JENIS_LABEL = {"gergajian": "Kayu Gergajian", "serpih": "Kayu Serpih",
               "chipper": "Kayu Chipper"}
# dipakai pada nomor dokumen: 08/BAPKG/PBPHH-ITCIKU/0110/2026
JENIS_SINGKAT = {"gergajian": "KG", "serpih": "KS", "chipper": "KC"}

BULAN = ["", "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
         "Agustus", "September", "Oktober", "November", "Desember"]
HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]


def singkatan_produk(jenis_produksi) -> str:
    return JENIS_SINGKAT.get((jenis_produksi or "").lower(), "KO")


def nomor_bap_olahan(urut, tanggal, jenis_produksi, awalan="BAP") -> str:
    """mis. 08/BAPKG/PBPHH-ITCIKU/0110/2026."""
    tgl = _tanggal(tanggal)
    return (f"{str(urut).strip()}/{awalan}{singkatan_produk(jenis_produksi)}"
            f"/PBPHH-ITCIKU/{tgl.strftime('%d%m')}/{tgl.year}")


def _tanggal(t):
    if isinstance(t, datetime.date):
        return t
    try:
        return datetime.date.fromisoformat(str(t)[:10])
    except ValueError:
        return datetime.date.today()


def _tanggal_kata(t):
    d = _tanggal(t)
    return f"{HARI[d.weekday()]}, {d.day} {BULAN[d.month]} {d.year}"


def _tanggal_id(t):
    d = _tanggal(t)
    return f"{d.day} {BULAN[d.month]} {d.year}"


def _angka(v, desimal=4):
    try:
        return f"{float(v):,.{desimal}f}".replace(",", "·").replace(".", ",").replace("·", ".")
    except (TypeError, ValueError):
        return "-"


def _kosongkan_badan(doc):
    """Buang seluruh isi badan dokumen, sectPr (ukuran kertas & margin) tetap."""
    body = doc.element.body
    for anak in list(body):
        if anak.tag.endswith("}sectPr"):
            continue
        body.remove(anak)


def _normal(run, size=11, bold=False, italic=False, underline=False):
    """Samakan gaya run: style bawaan template ini miring, jadi di-nolkan dulu."""
    run.bold = bold
    run.italic = italic
    run.underline = underline
    run.font.size = Pt(size)
    return run


def _garis_tabel(tabel):
    """Garis kotak pada seluruh sel (style 'Table Grid' tidak selalu ada di template)."""
    tblPr = tabel._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for sisi in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{sisi}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), "6")
        el.set(qn("w:color"), "000000")
        borders.append(el)
    tblPr.append(borders)
    return tabel


def _p(doc, teks="", bold=False, size=11, align=None, italic=False, spasi_setelah=4):
    p = doc.add_paragraph()
    if align is not None:
        p.alignment = align
    p.paragraph_format.space_after = Pt(spasi_setelah)
    _normal(p.add_run(teks), size=size, bold=bold, italic=italic)
    return p


def _baris_info(doc, pasangan, lebar_label=Cm(4.2)):
    """Blok 'Label : isi' rapi memakai tabel tanpa garis."""
    t = doc.add_table(rows=0, cols=3)
    t.alignment = WD_TABLE_ALIGNMENT.LEFT
    for label, isi in pasangan:
        row = t.add_row()
        sel = row.cells
        sel[0].width = lebar_label
        sel[1].width = Cm(0.5)
        for i, teks in enumerate((label, ":", str(isi if isi not in (None, "") else "-"))):
            par = sel[i].paragraphs[0]
            par.paragraph_format.space_after = Pt(0)
            _normal(par.add_run(teks), size=11)
    return t


def _tabel_ukuran(doc, item, jenis_produksi):
    """Tabel rincian produk olahan + baris jumlah."""
    gergajian = (jenis_produksi or "").lower() == "gergajian"
    if gergajian:
        judul = ["No", "Jenis Kayu", "Kelompok", "Tebal\n(cm)", "Lebar\n(cm)",
                 "Panjang\n(m)", "Jumlah\n(keping)", "Volume\n(m³)"]
    else:
        judul = ["No", "Jenis Kayu", "Kelompok", "Volume\n(m³)", "Berat\n(ton)"]

    t = doc.add_table(rows=1, cols=len(judul))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    _garis_tabel(t)
    lebar = ([Cm(1.0), Cm(3.6), Cm(2.2), Cm(1.8), Cm(1.8), Cm(1.8), Cm(2.4), Cm(2.4)]
             if gergajian else [Cm(1.2), Cm(5.5), Cm(3.0), Cm(3.0), Cm(3.0)])
    for i, w in enumerate(lebar[:len(judul)]):
        for row in t.columns[i].cells:
            row.width = w
    for i, teks in enumerate(judul):
        sel = t.rows[0].cells[i]
        par = sel.paragraphs[0]
        par.alignment = WD_ALIGN_PARAGRAPH.CENTER
        par.paragraph_format.space_after = Pt(0)
        _normal(par.add_run(teks), size=9, bold=True)

    tot_keping = 0
    tot_vol = 0.0
    tot_ton = 0.0
    for i, x in enumerate(item, 1):
        tot_keping += int(x.get("jumlah_keping") or 0)
        tot_vol += float(x.get("volume_m3") or 0)
        tot_ton += float(x.get("berat_ton") or 0)
        if gergajian:
            nilai = [str(i), x.get("jenis_kayu") or "-", x.get("kelompok_jenis") or "-",
                     _angka(x.get("tebal_cm"), 2), _angka(x.get("lebar_cm"), 2),
                     _angka(x.get("panjang_m"), 2),
                     f"{int(x.get('jumlah_keping') or 0):,}".replace(",", "."),
                     _angka(x.get("volume_m3"))]
        else:
            nilai = [str(i), x.get("jenis_kayu") or "-", x.get("kelompok_jenis") or "-",
                     _angka(x.get("volume_m3")), _angka(x.get("berat_ton"), 2)]
        row = t.add_row()
        for ci, teks in enumerate(nilai):
            par = row.cells[ci].paragraphs[0]
            par.paragraph_format.space_after = Pt(0)
            par.alignment = (WD_ALIGN_PARAGRAPH.CENTER if ci == 0 else
                             WD_ALIGN_PARAGRAPH.RIGHT if ci >= 3 else
                             WD_ALIGN_PARAGRAPH.LEFT)
            _normal(par.add_run(teks), size=9)

    row = t.add_row()
    sel = row.cells
    sel[0].merge(sel[2])
    par = sel[0].paragraphs[0]
    par.alignment = WD_ALIGN_PARAGRAPH.CENTER
    par.paragraph_format.space_after = Pt(0)
    _normal(par.add_run("JUMLAH"), size=9, bold=True)
    nilai_akhir = ([f"{tot_keping:,}".replace(",", "."), _angka(tot_vol)] if gergajian
                   else [_angka(tot_vol), _angka(tot_ton, 2)])
    mulai = 6 if gergajian else 3
    for off, teks in enumerate(nilai_akhir):
        par = row.cells[mulai + off].paragraphs[0]
        par.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        par.paragraph_format.space_after = Pt(0)
        _normal(par.add_run(teks), size=9, bold=True)
    return t


def _blok_ttd(doc, kolom):
    """Blok tanda tangan: tiap kolom = (judul, sebutan, nama, keterangan)."""
    t = doc.add_table(rows=1, cols=len(kolom))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, (judul, sebutan, nama, ket) in enumerate(kolom):
        sel = t.rows[0].cells[i]
        baris = [(judul, False), (sebutan, False), ("", False), ("", False),
                 (nama or "", True), (ket or "", False)]
        par = sel.paragraphs[0]
        for n, (teks, tebal) in enumerate(baris):
            if n:
                par = sel.add_paragraph()
            par.alignment = WD_ALIGN_PARAGRAPH.CENTER
            par.paragraph_format.space_after = Pt(0)
            ukuran = 9 if n == 5 else (11 if n == 4 else 10)
            _normal(par.add_run(teks), size=ukuran, bold=tebal,
                    underline=bool(tebal and teks))
    return t


def _dokumen_dasar(nama_template):
    tpl = TEMPLATE_DIR / nama_template
    doc = Document(str(tpl)) if tpl.exists() else Document()
    _kosongkan_badan(doc)
    return doc


def _info_umum(d):
    """Blok keterangan kiri, urutannya sesuai permintaan pengguna."""
    return [
        ("Tanggal", _tanggal_id(d.get("tanggal_ba"))),
        ("Jenis Produksi", JENIS_LABEL.get((d.get("jenis_produksi") or "").lower(),
                                           d.get("jenis_produksi"))),
        ("TPK", d.get("nama_tpk") or d.get("kode_tpk")),
        ("No. Dokumen", d.get("no_dokumen")),
        ("Kontrak", d.get("no_po_ko")),
        ("Pembeli", d.get("pembeli")),
        ("Tujuan Bongkar", d.get("tujuan_bongkar")),
        ("Alamat Bongkar", d.get("alamat_bongkar")),
    ]


def render_bast_olahan(d: dict) -> bytes:
    """Berita Acara Serah Terima Kayu Olahan (.docx)."""
    doc = _dokumen_dasar("BAP_BASTK.docx")

    _p(doc, "BERITA ACARA", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=0)
    _p(doc, "SERAH TERIMA KAYU OLAHAN", bold=True, size=12,
       align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=0)
    _p(doc, f"No : {d.get('nomor_ba', '-')}", size=10,
       align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=10)

    # Permintaan pengguna: BAST tidak memuat daftar keterangan; cukup satu
    # kalimat yang menyebut nomor kontrak dan pembelinya.
    kontrak = d.get("no_po_ko") or "-"
    pembeli = d.get("pembeli") or "-"
    _p(doc, f"Pada hari ini {_tanggal_kata(d.get('tanggal_ba'))}, berdasarkan Kontrak / "
            f"Purchase Order No. {kontrak}, telah dilakukan serah terima produk kayu "
            f"olahan dari PT. ITCI Kartika Utama kepada {pembeli}, dengan rincian "
            f"sebagai berikut :", size=11)
    _p(doc, "", spasi_setelah=4)
    _tabel_ukuran(doc, d.get("item") or [], d.get("jenis_produksi"))
    _p(doc, "", spasi_setelah=6)
    _p(doc, "Demikian berita acara ini dibuat dengan sebenar – benarnya.", size=11)
    _p(doc, "", spasi_setelah=10)

    _blok_ttd(doc, [
        ("Diterima oleh,", d.get("pembeli") or "", d.get("pihak_kedua") or "", ""),
        ("Diserahkan oleh,", "PT. ITCI Kartika Utama", d.get("pihak_pertama") or "",
         d.get("jabatan_pertama") or ""),
    ])

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.getvalue()


def render_bapb_olahan(d: dict) -> bytes:
    """Berita Acara Pengukuran Bersama Produk Kayu Olahan (.docx)."""
    doc = _dokumen_dasar("BAP_BAPB.docx")

    _p(doc, "BERITA ACARA", bold=True, size=12, align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=0)
    produk = JENIS_LABEL.get((d.get("jenis_produksi") or "").lower(), "Kayu Olahan")
    _p(doc, f"PENGUKURAN BERSAMA PRODUK {produk.upper()}", bold=True, size=12,
       align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=0)
    _p(doc, f"No : {d.get('nomor_bapb', d.get('nomor_ba', '-'))}", size=10,
       align=WD_ALIGN_PARAGRAPH.CENTER, spasi_setelah=10)

    _p(doc, f"Pada hari ini {_tanggal_kata(d.get('tanggal_ba'))}, telah dilakukan "
            f"pengukuran bersama produk kayu olahan dengan keterangan sebagai berikut :",
       size=11)
    _baris_info(doc, _info_umum(d))
    _p(doc, "", spasi_setelah=6)
    _p(doc, "Hasil pengukuran bersama :", size=11)
    _tabel_ukuran(doc, d.get("item") or [], d.get("jenis_produksi"))
    _p(doc, "", spasi_setelah=6)
    _p(doc, "Demikian berita acara ini dibuat dengan sebenar – benarnya.", size=11)
    _p(doc, "", spasi_setelah=10)

    no_reg = d.get("no_reg_ganis_pkgr")
    _blok_ttd(doc, [
        ("Pembeli,", d.get("pembeli") or "", d.get("pihak_kedua") or "", ""),
        ("Petugas Industri,", "PT. ITCI Kartika Utama", d.get("petugas_industri") or "", ""),
        ("GANIS PKG-R,", "PT. ITCI Kartika Utama", d.get("ganis_pkgr") or "",
         f"No. Reg : {no_reg}" if no_reg else ""),
    ])

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    return buf.getvalue()

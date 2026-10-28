"""
services/office_pdf_service.py — Ubah berkas Office (.docx/.xlsx) jadi PDF.

Dipakai semua fitur "pratinjau & cetak": berkas yang SAMA dengan hasil unduhan
dikonversi LibreOffice headless, jadi tampilan di browser dan hasil cetaknya
sama dengan membuka berkasnya di Word/Excel.

Dua hal yang perlu disiapkan di server:
  · LibreOffice (paket libreoffice-writer & libreoffice-calc)
  · font dokumen — FF DIN di backend/fonts/ + fonts-crosextra-carlito (Calibri)
Tanpa font aslinya LibreOffice mengganti huruf dan tata letaknya bergeser.
"""
import io
import logging
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from services.zoom_pratinjau import tambah_zoom

log = logging.getLogger(__name__)

_KANDIDAT_SOFFICE = [
    "soffice", "libreoffice",
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
]
_TIMEOUT_KONVERSI = 180          # detik untuk seluruh berkas dalam satu panggilan

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_MIN_KOLOM = 380                 # ±6,7 mm, cukup untuk "pcs" / "m³"


class LibreOfficeTidakAda(RuntimeError):
    """LibreOffice tidak ditemukan di server."""


def soffice_path():
    """Lokasi LibreOffice, atau None bila tidak ada."""
    for k in _KANDIDAT_SOFFICE:
        if os.path.isabs(k):
            if Path(k).exists():
                return k
        else:
            found = shutil.which(k)
            if found:
                return found
    return None


def tersedia() -> bool:
    return soffice_path() is not None


# ─────────────────────────────────────────────────────────────────────────────
# Lebar kolom tabel .docx: Word autofit vs LibreOffice gridCol
#
# Berkas .docx dari docxtpl/python-docx memberi <w:tblW w:type="auto"> dengan
# gridCol seragam. Word menghitung ulang lebar kolom dari isi sel (autofit) dan
# mengabaikan angka itu; LibreOffice memakainya apa adanya, sehingga kolom lebar
# jadi sempit, teks terpotong, tinggi baris membengkak, dan dokumen tumpah ke
# halaman berikutnya. Di bawah ini autofit Word ditiru: bobot kolom = isi sel
# terpanjang, dibagi proporsional ke seluruh lebar area cetak.
# ─────────────────────────────────────────────────────────────────────────────

def _lebar_area_cetak(akar) -> int:
    for sect in akar.iter(f"{_W}sectPr"):
        pg = sect.find(f"{_W}pgSz")
        mar = sect.find(f"{_W}pgMar")
        if pg is not None and mar is not None:
            lebar = int(pg.get(f"{_W}w") or 11906)
            kiri = int(mar.get(f"{_W}left") or 1417)
            kanan = int(mar.get(f"{_W}right") or 1417)
            return max(lebar - kiri - kanan, 2000)
    return 8788                  # A4 dengan margin 30/25 mm


_DRAW = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
_MARGIN_SEL = 240          # padding kiri+kanan sel Word (±108+108) + selisih


def _teks_sel(tc) -> str:
    return "".join(t.text or "" for t in tc.iter(f"{_W}t"))


def _lebar_gambar_sel(tc) -> int:
    """Lebar gambar terbesar di dalam sel (twip), 0 bila tak ada gambar.

    Dipakai sebagai lebar MINIMUM kolom: kalau kolom lebih sempit dari logo,
    gambarnya melimpah ke sel sebelahnya dan menimpa tulisan di sana.
    """
    maks = 0
    for ext in tc.iter(f"{_DRAW}extent"):
        cx = int(ext.get("cx") or 0)          # EMU -> twip (1 twip = 635 EMU)
        maks = max(maks, cx // 635)
    for pict in tc.iter(f"{_W}pict"):         # gambar gaya lama (VML)
        for el in pict.iter():
            gaya = el.get("style") or ""
            m = re.search(r"width:\s*([\d.]+)pt", gaya)
            if m:
                maks = max(maks, int(float(m.group(1)) * 20))
    return maks + _MARGIN_SEL if maks else 0


def _min_kolom_gambar(tbl, n_kolom: int):
    """Lebar minimum tiap kolom karena gambar di dalamnya."""
    minimum = [0] * n_kolom
    for tr in tbl.findall(f"{_W}tr"):
        i = 0
        for tc in tr.findall(f"{_W}tc"):
            tcpr = tc.find(f"{_W}tcPr")
            sp = tcpr.find(f"{_W}gridSpan") if tcpr is not None else None
            span = int(sp.get(f"{_W}val")) if sp is not None else 1
            if span == 1 and i < n_kolom:
                minimum[i] = max(minimum[i], _lebar_gambar_sel(tc))
            i += span
    return minimum


def _hormati_gambar(lebar, minimum):
    """Lebarkan kolom yang memuat gambar, ambil ruang dari kolom paling lega."""
    lebar = list(lebar)
    for i, m in enumerate(minimum):
        kurang = m - lebar[i]
        if kurang <= 0:
            continue
        lebar[i] = m
        # ambil dari kolom terlebar yang tidak memuat gambar
        urut = sorted(range(len(lebar)),
                      key=lambda j: (minimum[j] > 0, -lebar[j]))
        for j in urut:
            if j == i or kurang <= 0:
                continue
            bisa = max(0, lebar[j] - max(_MIN_KOLOM, minimum[j]))
            pakai = min(bisa, kurang)
            lebar[j] -= pakai
            kurang -= pakai
            if kurang <= 0:
                break
    return lebar


def _lebar_dari_tcw(tbl, n_kolom: int):
    """Pakai w:tcW bila template memang memberi lebar berbeda-beda per kolom."""
    terbaik = None
    for tr in tbl.findall(f"{_W}tr"):
        kolom, lengkap = [], True
        for tc in tr.findall(f"{_W}tc"):
            tcpr = tc.find(f"{_W}tcPr")
            tcw = tcpr.find(f"{_W}tcW") if tcpr is not None else None
            if tcw is None or tcw.get(f"{_W}type") != "dxa":
                lengkap = False
                break
            lebar = int(tcw.get(f"{_W}w") or 0)
            sp = tcpr.find(f"{_W}gridSpan")
            span = int(sp.get(f"{_W}val")) if sp is not None else 1
            kolom.extend([lebar // span] * span)
        if lengkap and len(kolom) == n_kolom and all(k > 0 for k in kolom):
            if len(set(kolom)) > 1 and (terbaik is None or sum(kolom) > sum(terbaik)):
                terbaik = kolom      # seragam = tanda autofit Word, bukan lebar nyata
    return terbaik


def _lebar_dari_isi(tbl, n_kolom: int, lebar_total: int):
    bobot = [0] * n_kolom
    for tr in tbl.findall(f"{_W}tr"):
        i = 0
        for tc in tr.findall(f"{_W}tc"):
            tcpr = tc.find(f"{_W}tcPr")
            sp = tcpr.find(f"{_W}gridSpan") if tcpr is not None else None
            span = int(sp.get(f"{_W}val")) if sp is not None else 1
            if span == 1 and i < n_kolom:
                teks = " ".join(_teks_sel(tc).split())
                bobot[i] = max(bobot[i], min(len(teks), 20))
            i += span
    if not any(bobot):
        return [lebar_total // n_kolom] * n_kolom
    bobot = [max(b, 3) for b in bobot]
    sisa = lebar_total - _MIN_KOLOM * n_kolom
    if sisa <= 0:
        return [lebar_total // n_kolom] * n_kolom
    jml = sum(bobot)
    lebar = [_MIN_KOLOM + int(sisa * b / jml) for b in bobot]
    lebar[0] += lebar_total - sum(lebar)
    return lebar


def rapikan_tabel_docx(blob: bytes) -> bytes:
    """Tulis ulang gridCol tiap tabel (termasuk di header/footer) + layout tetap."""
    import zipfile
    from xml.etree import ElementTree as ET

    ET.register_namespace("w", _W[1:-1])
    sumber = zipfile.ZipFile(io.BytesIO(blob))
    isi = {n: sumber.read(n) for n in sumber.namelist()}

    sasaran = [n for n in isi
               if re.fullmatch(r"word/(document|header\d+|footer\d+)\.xml", n)]
    for nama in sasaran:
        akar = ET.fromstring(isi[nama])
        lebar_cetak = _lebar_area_cetak(akar)
        ubah = False
        for tbl in akar.iter(f"{_W}tbl"):
            grid = tbl.find(f"{_W}tblGrid")
            if grid is None:
                continue
            kolom_el = grid.findall(f"{_W}gridCol")
            # Urutan sumber lebar kolom:
            #   1. gridCol yang memang berbeda-beda  → lebar sengaja diatur
            #      pembuat template (mis. tabel kop/footer),
            #   2. w:tcW yang berbeda-beda,
            #   3. hitung dari isi sel (meniru autofit Word).
            grid_asli = [int(e.get(f"{_W}w") or 0) for e in kolom_el]
            lebar = None
            if all(g > 0 for g in grid_asli) and len(set(grid_asli)) > 1:
                lebar = grid_asli
            lebar = (lebar
                     or _lebar_dari_tcw(tbl, len(kolom_el))
                     or _lebar_dari_isi(tbl, len(kolom_el), lebar_cetak))
            if not lebar:
                continue
            # kolom berisi logo tidak boleh lebih sempit dari gambarnya
            lebar = _hormati_gambar(lebar, _min_kolom_gambar(tbl, len(kolom_el)))
            for el, w in zip(kolom_el, lebar):
                el.set(f"{_W}w", str(w))
            # selaraskan w:tcW tiap sel (termasuk sel gabungan) dengan gridCol baru
            for tr in tbl.findall(f"{_W}tr"):
                i = 0
                for tc in tr.findall(f"{_W}tc"):
                    tcpr = tc.find(f"{_W}tcPr")
                    if tcpr is None:
                        continue
                    sp = tcpr.find(f"{_W}gridSpan")
                    span = int(sp.get(f"{_W}val")) if sp is not None else 1
                    tcw = tcpr.find(f"{_W}tcW")
                    if tcw is not None:
                        tcw.set(f"{_W}type", "dxa")
                        tcw.set(f"{_W}w", str(sum(lebar[i:i + span]) or lebar[0]))
                    i += span
            tblpr = tbl.find(f"{_W}tblPr")
            if tblpr is not None:
                tblw = tblpr.find(f"{_W}tblW")
                if tblw is None:
                    tblw = ET.SubElement(tblpr, f"{_W}tblW")
                tblw.set(f"{_W}type", "dxa")
                tblw.set(f"{_W}w", str(sum(lebar)))
                tata = tblpr.find(f"{_W}tblLayout")
                if tata is None:
                    tata = ET.SubElement(tblpr, f"{_W}tblLayout")
                tata.set(f"{_W}type", "fixed")
            ubah = True
        if ubah:
            isi[nama] = ET.tostring(akar, encoding="UTF-8", xml_declaration=True)

    keluar = io.BytesIO()
    with zipfile.ZipFile(keluar, "w", zipfile.ZIP_DEFLATED) as z:
        for n, b in isi.items():
            z.writestr(n, b)
    return keluar.getvalue()


# ─────────────────────────────────────────────────────────────────────────────
# Konversi
# ─────────────────────────────────────────────────────────────────────────────

def _jalankan_soffice(soffice: str, berkas: list, kerja: Path):
    """Satu proses LibreOffice untuk semua berkas (start-nya ±2 detik, sekali saja)."""
    profil = (kerja / "lo-profile").as_uri()
    perintah = [
        soffice, "--headless", "--norestore", "--invisible",
        f"-env:UserInstallation={profil}",
        "--convert-to", "pdf", "--outdir", str(kerja),
    ] + [str(b) for b in berkas]
    hasil = subprocess.run(perintah, capture_output=True, timeout=_TIMEOUT_KONVERSI)
    keluaran = []
    for b in berkas:
        pdf = kerja / (b.stem + ".pdf")
        if pdf.exists():
            keluaran.append(pdf)
        else:
            log.warning("LibreOffice gagal mengubah %s: %s", b.name,
                        (hasil.stderr or hasil.stdout).decode(errors="replace")[:300])
    return keluaran


def office_ke_pdf(dokumen) -> bytes:
    """`dokumen` = [(nama_berkas, bytes), ...] → satu PDF gabungan, urut.

    Nama berkas harus berakhiran .docx / .xlsx / .doc / .xls.
    """
    soffice = soffice_path()
    if not soffice:
        raise LibreOfficeTidakAda("LibreOffice tidak terpasang di server")

    from pypdf import PdfWriter

    with tempfile.TemporaryDirectory(prefix="office_pdf_") as tmp:
        kerja = Path(tmp)
        berkas = []
        for i, (nama, data) in enumerate(dokumen, 1):
            if not data:
                continue
            aman = re.sub(r"[^A-Za-z0-9._-]+", "_", nama)
            f = kerja / f"{i:02d}-{aman}"
            if f.suffix.lower() == ".docx":
                try:
                    data = rapikan_tabel_docx(data)
                except Exception as e:      # gagal merapikan → pakai berkas asli
                    log.warning("Rapikan tabel %s gagal (%s: %s)", nama, type(e).__name__, e)
            f.write_bytes(data)
            berkas.append(f)
        if not berkas:
            raise RuntimeError("Tidak ada berkas untuk dikonversi")

        pdf_list = _jalankan_soffice(soffice, berkas, kerja)
        if not pdf_list:
            raise RuntimeError("LibreOffice tidak menghasilkan PDF")

        tulis = PdfWriter()
        for p in pdf_list:
            tulis.append(str(p))
        buf = io.BytesIO()
        tulis.write(buf)
        tulis.close()
        return buf.getvalue()


# ─────────────────────────────────────────────────────────────────────────────
# Keluaran HTML (lebih ringan & cepat dibuka daripada PDF)
#
# LibreOffice mengekspor .docx/.xlsx ke HTML lengkap dengan gaya tabel, warna,
# dan lebar kolomnya. Yang TIDAK ikut: pembagian halaman, ukuran kertas, margin,
# serta header/footer Word (kop & alamat) — itu bagian tata letak cetak yang
# hanya ada pada PDF. Gambar hasil ekspor disisipkan sebagai data URI supaya
# halamannya berdiri sendiri (satu berkas, tanpa gambar nyasar).
# ─────────────────────────────────────────────────────────────────────────────

_CSS_HTML = """
  :root { color-scheme: light; }
  body { margin: 0; padding: 18px; background: #e9eef3; color: #111;
         font-family: 'DIN Light','DIN',Calibri,Carlito,Arial,sans-serif; }
  .bar { position: sticky; top: 0; z-index: 9; display: flex; gap: 8px; align-items: center;
         background: #1E3A5F; color: #fff; padding: 8px 12px; border-radius: 8px;
         margin: 0 auto 14px; max-width: 1100px; font-size: 12px; }
  .bar b { margin-right: auto; font-weight: 600; }
  .bar a, .bar button { font: inherit; padding: 5px 12px; border: 0; border-radius: 6px;
         background: #fff; color: #1E3A5F; cursor: pointer; text-decoration: none; }
  .bar a.ghost { background: transparent; color: #fff; border: 1px solid #ffffff66; }
  .lembar { background: #fff; max-width: 1100px; margin: 0 auto 16px; padding: 24px 28px;
            box-shadow: 0 2px 10px #0002; overflow-x: auto; }
  .lembar + .lembar { page-break-before: always; }
  .lembar table { border-collapse: collapse; max-width: 100%; }
  .lembar td, .lembar th { padding: 2px 5px; }
  .lembar img { max-width: 100%; height: auto; }
  @media print {
    body { background: #fff; padding: 0; }
    .bar { display: none; }
    .lembar { box-shadow: none; margin: 0; max-width: none; padding: 0; }
  }
"""


def _inline_gambar(html: str, kerja: Path) -> str:
    """Ganti src gambar hasil ekspor LibreOffice dengan data URI."""
    import base64
    import mimetypes

    def ganti(m):
        nama = m.group(2)
        berkas = kerja / nama
        if not berkas.exists():
            return m.group(0)
        tipe = mimetypes.guess_type(nama)[0] or "image/png"
        b64 = base64.b64encode(berkas.read_bytes()).decode()
        return f'{m.group(1)}data:{tipe};base64,{b64}"'

    return re.sub(r'(<img[^>]*\ssrc=")([^":]+)"', ganti, html, flags=re.I)


def _isi_body(html: str) -> str:
    m = re.search(r"<body[^>]*>(.*)</body>", html, re.S | re.I)
    isi = m.group(1) if m else html
    # gaya dari <head> ikut dibawa supaya tabel tetap berwarna & rapi
    gaya = "\n".join(re.findall(r"<style[^>]*>.*?</style>", html, re.S | re.I))
    return gaya + isi


def pdf_ke_html(pdf: bytes, judul: str = "Pratinjau", tautan_pdf: str = None,
                unduhan=None) -> str:
    """Ubah PDF menjadi HTML yang TATA LETAKNYA SAMA PERSIS dengan PDF-nya.

    Memakai `pdftohtml -c` (poppler): tiap halaman jadi satu kotak seukuran
    kertas aslinya, berisi gambar latar halaman + teks yang diposisikan absolut.
    Jadi margin, pembagian halaman, kop/footer, dan posisi tabel ikut apa adanya
    — berbeda dengan ekspor HTML biasa yang membuang tata letak cetak.

    Zoom 1,3333 = 96/72 dpi, supaya 1 pt PDF = 1 px CSS: ukuran di layar dan
    hasil cetak browser sama dengan ukuran kertas sebenarnya (skala 1:1).
    """
    from html import escape
    import base64
    import mimetypes

    if shutil.which("pdftohtml") is None:
        raise RuntimeError("poppler-utils (pdftohtml) belum terpasang di server")

    with tempfile.TemporaryDirectory(prefix="pdf_html_") as tmp:
        kerja = Path(tmp)
        sumber = kerja / "dok.pdf"
        sumber.write_bytes(pdf)
        hasil = subprocess.run(
            # -nomerge: jangan gabungkan baris yang berdekatan jadi satu paragraf.
            # Tanpa ini dua baris alamat footer menyatu ("…ArsariJl. TB Simatupang…").
            # -dataurls: gambar langsung jadi data URI, tidak ada berkas nyasar.
            ["pdftohtml", "-c", "-s", "-noframes", "-fontfullname", "-nomerge",
             "-dataurls", "-zoom", "1.3333", str(sumber), str(kerja / "out")],
            capture_output=True, timeout=_TIMEOUT_KONVERSI)
        berkas = kerja / "out.html"
        if not berkas.exists():
            raise RuntimeError("pdftohtml gagal: "
                               + (hasil.stderr or hasil.stdout).decode(errors="replace")[:300])
        html = berkas.read_text(encoding="utf-8", errors="replace")

        # gambar latar tiap halaman disisipkan sebagai data URI
        def ganti(m):
            nama = m.group(2)
            f = kerja / nama
            if not f.exists():
                return m.group(0)
            tipe = mimetypes.guess_type(nama)[0] or "image/png"
            return f'{m.group(1)}data:{tipe};base64,{base64.b64encode(f.read_bytes()).decode()}"'

        html = re.sub(r'(<img[^>]*\ssrc=")([^":]+)"', ganti, html, flags=re.I)

    # ukuran kertas asli → dipakai @page agar cetakan browser 1:1
    lebar_mm = tinggi_mm = None
    try:
        from pypdf import PdfReader
        hal = PdfReader(io.BytesIO(pdf)).pages[0]
        lebar_mm = round(float(hal.mediabox.width) * 25.4 / 72)
        tinggi_mm = round(float(hal.mediabox.height) * 25.4 / 72)
    except Exception:
        logging.getLogger(__name__).warning("Ukuran halaman PDF tidak terbaca, pakai bawaan", exc_info=True)
    ukuran = f"size: {lebar_mm}mm {tinggi_mm}mm;" if lebar_mm else "size: A4;"

    gaya = f"""
  @page {{ {ukuran} margin: 0; }}
  html, body {{ margin: 0; padding: 0; background: #e9eef3; }}
  .bar {{ position: sticky; top: 0; z-index: 99; display: flex; gap: 8px; align-items: center;
          background: #1E3A5F; color: #fff; padding: 8px 12px; font-size: 12px;
          font-family: system-ui, Arial, sans-serif; }}
  .bar b {{ margin-right: auto; font-weight: 600; }}
  .bar a, .bar button {{ font: inherit; padding: 5px 12px; border: 0; border-radius: 6px;
          background: #fff; color: #1E3A5F; cursor: pointer; text-decoration: none; }}
  .bar a.ghost {{ background: transparent; color: #fff; border: 1px solid #ffffff66; }}
  #lembar {{ padding: 16px 0; }}
  /* tiap halaman PDF = satu kotak seukuran kertas */
  #lembar > div[id$="-div"] {{ margin: 0 auto 16px; background: #fff;
          box-shadow: 0 2px 10px #0002; overflow: hidden; }}
  @media print {{
    body {{ background: #fff; }}
    .bar {{ display: none; }}
    #lembar {{ padding: 0; }}
    #lembar > div[id$="-div"] {{ margin: 0; box-shadow: none;
            break-after: page; page-break-after: always; }}
    #lembar > div[id$="-div"]:last-child {{ break-after: auto; page-break-after: auto; }}
  }}
"""

    isi = re.search(r"<body[^>]*>(.*)</body>", html, re.S | re.I)
    isi = isi.group(1) if isi else html
    gaya_asli = "\n".join(re.findall(r"<style[^>]*>.*?</style>", html, re.S | re.I))
    # `unduhan` = [(label, path endpoint unduhan), ...]
    tombol_unduh = "".join(
        f'<button data-unduh="{escape(t)}">{escape(l)}</button>'
        for l, t in (unduhan or []))
    tombol_pdf = (f'<a class="ghost" href="{escape(tautan_pdf)}">Lihat versi PDF</a>'
                  if tautan_pdf else "")
    skrip = """
  <script>
    // Halaman ini dibuka sebagai blob, jadi tidak membawa token. Permintaan
    // unduh dikirim ke jendela aplikasi yang membukanya.
    document.querySelectorAll('[data-unduh]').forEach(function (b) {
      b.addEventListener('click', function () {
        var target = b.getAttribute('data-unduh');
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ sipuhh: 'unduh', target: target }, '*');
          var semula = b.textContent;
          b.textContent = 'Mengunduh…';
          setTimeout(function () { b.textContent = semula; }, 2500);
        } else {
          alert('Tab aplikasi SIPUHH sudah ditutup. Buka kembali pratinjau dari '
                + 'aplikasi untuk mengunduh berkasnya.');
        }
      });
    });
  </script>"""
    return tambah_zoom(f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(judul)}</title>
{gaya_asli}
<style>{gaya}</style></head>
<body>
  <div class="bar"><b>{escape(judul)}</b>
    <button onclick="window.print()">Cetak</button>
    {tombol_unduh}
    {tombol_pdf}
    <a class="ghost" href="javascript:window.close()">Tutup</a></div>
  <div id="lembar">{isi}</div>
{skrip}
</body></html>""")


def office_ke_html(dokumen, judul: str = "Pratinjau", tautan_pdf: str = None,
                   unduhan=None) -> str:
    """Berkas Office → HTML dengan tata letak cetak yang sama dengan Word/Excel.

    Jalurnya: berkas asli → PDF (LibreOffice) → HTML berposisi (pdftohtml).
    Lewat PDF dulu justru yang membuat tata letaknya persis; ekspor HTML
    langsung dari LibreOffice membuang ukuran kertas, margin, dan kop halaman.
    """
    return pdf_ke_html(office_ke_pdf(dokumen), judul=judul, tautan_pdf=tautan_pdf,
                       unduhan=unduhan)


# ─────────────────────────────────────────────────────────────────────────────
# Cadangan tanpa LibreOffice (mis. aplikasi desktop di PC tanpa LibreOffice)
#
# Isi berkas tetap ditampilkan — .xlsx dibaca openpyxl, .docx lewat mammoth —
# tetapi TANPA tata letak cetak (ukuran kertas, margin, kop/footer Word).
# Dipakai hanya sebagai jalan terakhir supaya pratinjau tidak kosong.
# ─────────────────────────────────────────────────────────────────────────────

_CSS_SEDERHANA = """
  body { font-family: 'DIN Light','DIN',Calibri,Carlito,Arial,sans-serif;
         font-size: 11px; margin: 0; padding: 16px; background: #e9eef3; color: #111; }
  .bar { position: sticky; top: 0; z-index: 9; display: flex; gap: 8px; align-items: center;
         background: #1E3A5F; color: #fff; padding: 8px 12px; border-radius: 8px;
         margin-bottom: 12px; font-size: 12px; }
  .bar b { margin-right: auto; font-weight: 600; }
  .bar button, .bar a { font: inherit; padding: 5px 12px; border: 0; border-radius: 6px;
         background: #fff; color: #1E3A5F; cursor: pointer; text-decoration: none; }
  .bar a.ghost { background: transparent; color: #fff; border: 1px solid #ffffff66; }
  .catatan { background: #fff4ce; border: 1px solid #e0c200; padding: 8px 10px;
             border-radius: 6px; margin-bottom: 12px; font-size: 12px; }
  .lembar { background: #fff; padding: 16px; border-radius: 6px; overflow-x: auto;
            box-shadow: 0 2px 10px #0002; margin-bottom: 14px; }
  table { border-collapse: collapse; font-size: 11px; }
  td, th { border: 1px solid #c8d0d8; padding: 2px 5px; white-space: pre-wrap; }
  td.r { text-align: right; } td.c { text-align: center; } td.b { font-weight: 700; }
  @media print { body { background: #fff; padding: 0; } .bar, .catatan { display: none; }
                 .lembar { box-shadow: none; padding: 0; } }
"""


def _xlsx_ke_tabel(blob: bytes) -> str:
    """Isi workbook jadi tabel HTML sederhana (nilai, sel gabung, perataan)."""
    import openpyxl
    from html import escape

    wb = openpyxl.load_workbook(io.BytesIO(blob), data_only=False)
    bagian = []
    for ws in wb.worksheets:
        span, lewati = {}, set()
        for rng in ws.merged_cells.ranges:
            span[(rng.min_row, rng.min_col)] = (rng.max_row - rng.min_row + 1,
                                                rng.max_col - rng.min_col + 1)
            for r in range(rng.min_row, rng.max_row + 1):
                for c in range(rng.min_col, rng.max_col + 1):
                    if (r, c) != (rng.min_row, rng.min_col):
                        lewati.add((r, c))
        baris = []
        for r in range(1, ws.max_row + 1):
            sel = []
            for c in range(1, ws.max_column + 1):
                if (r, c) in lewati:
                    continue
                cell = ws.cell(row=r, column=c)
                v = cell.value
                if isinstance(v, str) and v.startswith("="):
                    v = ""                       # rumus tak dihitung di luar Excel
                teks = "" if v is None else escape(str(v))
                kelas = []
                al = (cell.alignment.horizontal or "") if cell.alignment else ""
                if al == "center":
                    kelas.append("c")
                elif al == "right" or (isinstance(v, (int, float)) and not isinstance(v, bool)):
                    kelas.append("r")
                if cell.font and cell.font.bold:
                    kelas.append("b")
                rs, cs = span.get((r, c), (1, 1))
                atr = (f' rowspan="{rs}"' if rs > 1 else "") + (f' colspan="{cs}"' if cs > 1 else "")
                if kelas:
                    atr += f' class="{" ".join(kelas)}"'
                sel.append(f"<td{atr}>{teks or '&nbsp;'}</td>")
            baris.append(f"<tr>{''.join(sel)}</tr>")
        bagian.append(f'<div class="lembar"><b>{escape(ws.title)}</b>'
                      f"<table>{''.join(baris)}</table></div>")
    return "".join(bagian)


def _docx_ke_html(blob: bytes) -> str:
    import mammoth
    return f'<div class="lembar">{mammoth.convert_to_html(io.BytesIO(blob)).value}</div>'


def office_ke_html_sederhana(dokumen, judul: str = "Pratinjau", unduhan=None) -> str:
    """Pratinjau isi berkas tanpa LibreOffice (tata letak cetak tidak ikut)."""
    from html import escape

    bagian = []
    for nama, data in dokumen:
        if not data:
            continue
        try:
            if nama.lower().endswith((".xlsx", ".xlsm", ".xls")):
                bagian.append(_xlsx_ke_tabel(data))
            else:
                bagian.append(_docx_ke_html(data))
        except Exception as e:
            log.warning("Pratinjau sederhana %s gagal: %s: %s", nama, type(e).__name__, e)
            bagian.append(f'<div class="lembar" style="color:#b00">Gagal menampilkan '
                          f'{escape(nama)}: {escape(type(e).__name__)}</div>')
    if not bagian:
        raise RuntimeError("Tidak ada berkas yang bisa ditampilkan")

    tombol_unduh = "".join(f'<button data-unduh="{escape(t)}">{escape(l)}</button>'
                           for l, t in (unduhan or []))
    return tambah_zoom(f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(judul)}</title><style>{_CSS_SEDERHANA}</style></head>
<body>
  <div class="bar"><b>{escape(judul)}</b>
    <button onclick="window.print()">Cetak</button>
    {tombol_unduh}
    <a class="ghost" href="javascript:window.close()">Tutup</a></div>
  <div class="catatan">LibreOffice tidak terpasang di komputer ini, jadi pratinjau
    menampilkan isi berkas tanpa tata letak cetak (ukuran kertas, margin, kop &amp;
    footer). Untuk hasil persis, unduh berkasnya lewat tombol di atas.</div>
  {''.join(bagian)}
  <script>
    document.querySelectorAll('[data-unduh]').forEach(function (b) {{
      b.addEventListener('click', function () {{
        var t = b.getAttribute('data-unduh');
        if (window.opener && !window.opener.closed) {{
          window.opener.postMessage({{ sipuhh: 'unduh', target: t }}, '*');
        }} else if (window.parent !== window) {{
          window.parent.postMessage({{ sipuhh: 'unduh', target: t }}, '*');
        }} else {{
          alert('Buka pratinjau dari aplikasi SIPUHH untuk mengunduh berkasnya.');
        }}
      }});
    }});
  </script>
</body></html>""")

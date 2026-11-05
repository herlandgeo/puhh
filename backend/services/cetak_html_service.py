"""
services/cetak_html_service.py — Tata letak cetak tanpa LibreOffice.

Membaca GEOMETRI ASLI dari berkas yang mau dicetak, lalu menyusunnya jadi
halaman HTML ber-milimeter yang siap dicetak browser:

  .docx  → ukuran kertas & margin (w:sectPr), lebar kolom tabel (w:tblGrid),
           perataan/indent/jarak paragraf, gaya huruf tiap run, kop & footer
           beserta logonya.
  .xlsx  → ukuran kertas, orientasi, margin, lebar kolom, tinggi baris,
           sel gabung, garis, perataan, format angka, dan skala "fit to width".

Dipakai bila LibreOffice tidak tersedia (mis. aplikasi desktop). Hasilnya tidak
seketat konversi LibreOffice untuk hal rumit (teks mengalir di sekitar gambar,
bingkai), tetapi untuk formulir dan tabel laporan di aplikasi ini tata letaknya
mengikuti template — termasuk saat template diganti lewat Master > Template.
"""
import base64
import io
import logging
import re
import zipfile
from html import escape
from pathlib import Path
from xml.etree import ElementTree as ET
from services.zoom_pratinjau import tambah_zoom

log = logging.getLogger(__name__)

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"

TWIP_MM = 25.4 / 1440.0          # 1 twip  = 1/1440 inci
PT_MM = 25.4 / 72.0              # 1 pt    = 1/72 inci
EMU_MM = 25.4 / 914400.0         # 1 EMU   = 1/914400 inci

# Ukuran kertas Excel (paperSize) yang dipakai di aplikasi ini
KERTAS = {9: (210.0, 297.0), 8: (297.0, 420.0), 1: (215.9, 279.4),
          5: (215.9, 355.6), 11: (148.0, 210.0)}


def _mm(twip, skala=TWIP_MM):
    try:
        return round(float(twip) * skala, 2)
    except (TypeError, ValueError):
        return 0.0


# ═════════════════════════════════════════════════════════════════════════
# .docx
# ═════════════════════════════════════════════════════════════════════════

def _gambar_docx(zf, nama_part):
    """Peta rId → data URI untuk gambar pada satu part (document/header/footer)."""
    rels = nama_part.rsplit("/", 1)
    rels_path = f"{rels[0]}/_rels/{rels[1]}.rels"
    peta = {}
    if rels_path not in zf.namelist():
        return peta
    akar = ET.fromstring(zf.read(rels_path))
    for rel in akar:
        if "image" not in rel.get("Type", ""):
            continue
        target = rel.get("Target", "")
        jalur = ("word/" + target.replace("../", "")) if not target.startswith("/") else target[1:]
        if jalur not in zf.namelist():
            continue
        tipe = "image/png"
        if jalur.lower().endswith((".jpg", ".jpeg")):
            tipe = "image/jpeg"
        elif jalur.lower().endswith(".gif"):
            tipe = "image/gif"
        elif jalur.lower().endswith(".emf"):
            continue                 # EMF tidak bisa ditampilkan browser
        peta[rel.get("Id")] = (f"data:{tipe};base64,"
                               + base64.b64encode(zf.read(jalur)).decode())
    return peta


def _gaya_run(rpr):
    """CSS dari w:rPr."""
    if rpr is None:
        return ""
    g = []
    sz = rpr.find(f"{W}sz")
    if sz is not None and sz.get(f"{W}val"):
        g.append(f"font-size:{int(sz.get(f'{W}val')) / 2}pt")
    rf = rpr.find(f"{W}rFonts")
    if rf is not None and rf.get(f"{W}ascii"):
        g.append(f"font-family:'{rf.get(f'{W}ascii')}',sans-serif")
    # w:b / w:i tanpa atribut berarti aktif; dengan val="0"/"false" berarti
    # DIMATIKAN (menimpa gaya bawaan). Tanpa pemeriksaan ini, teks yang sengaja
    # dinormalkan tetap tampil tebal/miring di pratinjau.
    def _status(tag):
        """True = aktif, False = dimatikan eksplisit, None = tidak diatur."""
        el = rpr.find(f"{W}{tag}")
        if el is None:
            return None
        return el.get(f"{W}val", "1") not in ("0", "false", "off")

    tebal = _status("b")
    if tebal is True:
        g.append("font-weight:700")
    elif tebal is False:
        g.append("font-weight:400")
    miring = _status("i")
    if miring is True:
        g.append("font-style:italic")
    elif miring is False:
        g.append("font-style:normal")
    u = rpr.find(f"{W}u")
    if u is not None and u.get(f"{W}val", "single") != "none":
        g.append("text-decoration:underline")
    c = rpr.find(f"{W}color")
    if c is not None and c.get(f"{W}val") and c.get(f"{W}val") != "auto":
        g.append(f"color:#{c.get(f'{W}val')}")
    va = rpr.find(f"{W}vertAlign")
    if va is not None:
        if va.get(f"{W}val") == "superscript":
            g.append("vertical-align:super;font-size:70%")
        elif va.get(f"{W}val") == "subscript":
            g.append("vertical-align:sub;font-size:70%")
    return ";".join(g)


def _isi_run(run, gambar):
    bagian = []
    for el in run:
        tag = el.tag
        if tag == f"{W}t":
            bagian.append(escape(el.text or "").replace("  ", " &nbsp;"))
        elif tag == f"{W}tab":
            bagian.append('<span style="display:inline-block;width:1.25cm"></span>')
        elif tag == f"{W}br":
            bagian.append("<br>")
        elif tag in (f"{W}drawing", f"{W}pict", f"{W}object"):
            bagian.append(_gambar_di_run(el, gambar))
    teks = "".join(bagian)
    gaya = _gaya_run(run.find(f"{W}rPr"))
    return f'<span style="{gaya}">{teks}</span>' if gaya and teks else teks


def _gambar_di_run(el, gambar):
    lebar = tinggi = None
    for ext in el.iter():
        if ext.tag.endswith("}extent"):
            lebar = _mm(ext.get("cx"), EMU_MM)
            tinggi = _mm(ext.get("cy"), EMU_MM)
            break
    rid = None
    for sub in el.iter():
        for kunci in (f"{R}embed", f"{R}id", f"{R}link"):
            if sub.get(kunci):
                rid = sub.get(kunci)
                break
        if rid:
            break
    src = gambar.get(rid)
    if not src:
        return ""
    ukuran = (f'width:{lebar}mm;height:{tinggi}mm' if lebar else "max-width:100%")
    return f'<img src="{src}" style="{ukuran};vertical-align:middle">'


def _gaya_paragraf(ppr):
    if ppr is None:
        return "", False
    g = []
    jc = ppr.find(f"{W}jc")
    if jc is not None:
        peta = {"center": "center", "right": "right", "both": "justify", "left": "left"}
        g.append(f"text-align:{peta.get(jc.get(f'{W}val'), 'left')}")
    ind = ppr.find(f"{W}ind")
    if ind is not None:
        if ind.get(f"{W}left"):
            g.append(f"margin-left:{_mm(ind.get(f'{W}left'))}mm")
        if ind.get(f"{W}right"):
            g.append(f"margin-right:{_mm(ind.get(f'{W}right'))}mm")
        if ind.get(f"{W}firstLine"):
            g.append(f"text-indent:{_mm(ind.get(f'{W}firstLine'))}mm")
    sp = ppr.find(f"{W}spacing")
    if sp is not None:
        if sp.get(f"{W}before"):
            g.append(f"margin-top:{_mm(sp.get(f'{W}before'), PT_MM / 20)}mm")
        if sp.get(f"{W}after"):
            g.append(f"margin-bottom:{_mm(sp.get(f'{W}after'), PT_MM / 20)}mm")
        if sp.get(f"{W}line"):
            try:
                g.append(f"line-height:{int(sp.get(f'{W}line')) / 240:.2f}")
            except ValueError:
                pass
    return ";".join(g), ppr.find(f"{W}numPr") is not None


def _paragraf(p, gambar):
    gaya, berbutir = _gaya_paragraf(p.find(f"{W}pPr"))
    isi = "".join(_isi_run(r, gambar) for r in p.findall(f"{W}r"))
    for hl in p.findall(f"{W}hyperlink"):
        isi += "".join(_isi_run(r, gambar) for r in hl.findall(f"{W}r"))
    if not isi.strip():
        return f'<p class="kosong" style="{gaya}">&nbsp;</p>'
    tanda = '<span class="butir">• </span>' if berbutir else ""
    return f'<p style="{gaya}">{tanda}{isi}</p>'


def _garis_sel(tcpr):
    """CSS border dari w:tcBorders (fallback: ikut border tabel)."""
    if tcpr is None:
        return ""
    brd = tcpr.find(f"{W}tcBorders")
    if brd is None:
        return ""
    sisi = {"top": "top", "left": "left", "bottom": "bottom", "right": "right"}
    g = []
    for tag, css in sisi.items():
        el = brd.find(f"{W}{tag}")
        if el is None:
            continue
        val = el.get(f"{W}val", "single")
        if val in ("nil", "none"):
            g.append(f"border-{css}:0")
        else:
            tebal = max(0.5, int(el.get(f"{W}sz", "4")) / 8)
            warna = el.get(f"{W}color", "auto")
            warna = "#000" if warna in ("auto", None) else f"#{warna}"
            g.append(f"border-{css}:{tebal:.1f}pt solid {warna}")
    return ";".join(g)


def _border_css(el, sisi):
    """CSS satu sisi border dari elemen w:top/left/bottom/right/insideH/insideV."""
    if el is None:
        return None
    val = el.get(f"{W}val", "single")
    if val in ("nil", "none"):
        return f"border-{sisi}:0"
    tebal = max(0.5, int(el.get(f"{W}sz", "4") or 4) / 8)
    warna = el.get(f"{W}color", "auto")
    warna = "#000" if warna in ("auto", None, "") else f"#{warna}"
    gaya = "double" if val == "double" else "solid"
    return f"border-{sisi}:{tebal:.1f}pt {gaya} {warna}"


def _borders_tabel(tblpr):
    """(peta sisi luar, garis dalam-horisontal, garis dalam-vertikal)."""
    luar, dalam_h, dalam_v = {}, None, None
    if tblpr is None:
        return luar, dalam_h, dalam_v
    tb = tblpr.find(f"{W}tblBorders")
    if tb is None:
        return luar, dalam_h, dalam_v
    for tag, sisi in (("top", "top"), ("left", "left"), ("bottom", "bottom"), ("right", "right")):
        css = _border_css(tb.find(f"{W}{tag}"), sisi)
        if css:
            luar[sisi] = css
    ih = tb.find(f"{W}insideH")
    if ih is not None:
        dalam_h = (_border_css(ih, "top"), _border_css(ih, "bottom"))
    iv = tb.find(f"{W}insideV")
    if iv is not None:
        dalam_v = (_border_css(iv, "left"), _border_css(iv, "right"))
    return luar, dalam_h, dalam_v


def _padding_sel(tblpr):
    """Padding sel dari w:tblCellMar (bawaan Word 108 twip kiri/kanan)."""
    nilai = {"top": 0, "left": 108, "bottom": 0, "right": 108}
    if tblpr is not None:
        cm = tblpr.find(f"{W}tblCellMar")
        if cm is not None:
            for sisi in nilai:
                el = cm.find(f"{W}{sisi}")
                if el is not None and el.get(f"{W}w") is not None:
                    nilai[sisi] = int(el.get(f"{W}w") or 0)
    return "padding:" + " ".join(f"{_mm(nilai[s])}mm" for s in ("top", "right", "bottom", "left"))


def _rowspan_vmerge(baris_sel, n_baris):
    """Hitung rowspan tiap sel gabungan vertikal (w:vMerge restart → continue)."""
    span = {}
    for i, (r, kolom) in enumerate(baris_sel):
        for kol, (tc, vmerge) in kolom.items():
            if vmerge != "restart":
                continue
            n = 1
            for j in range(i + 1, n_baris):
                lanjut = baris_sel[j][1].get(kol)
                if lanjut and lanjut[1] == "continue":
                    n += 1
                else:
                    break
            span[(i, kol)] = n
    return span


def _tabel(tbl, gambar):
    grid = tbl.find(f"{W}tblGrid")
    kolom = [int(g.get(f"{W}w") or 0) for g in grid.findall(f"{W}gridCol")] if grid is not None else []
    colgroup = "".join(f'<col style="width:{_mm(w)}mm">' for w in kolom)

    tblpr = tbl.find(f"{W}tblPr")
    luar, dalam_h, dalam_v = _borders_tabel(tblpr)
    padding = _padding_sel(tblpr)

    # perataan & indentasi tabel
    margin = "margin:0"
    if tblpr is not None:
        jc = tblpr.find(f"{W}jc")
        if jc is not None and jc.get(f"{W}val") == "center":
            margin = "margin:0 auto"
        ind = tblpr.find(f"{W}tblInd")
        if ind is not None and ind.get(f"{W}w"):
            margin = f"margin-left:{_mm(ind.get(f'{W}w'))}mm"

    # kumpulkan sel per baris dulu (untuk menghitung rowspan)
    semua = []
    for tr in tbl.findall(f"{W}tr"):
        kolom_idx, isi = 0, {}
        for tc in tr.findall(f"{W}tc"):
            tcpr = tc.find(f"{W}tcPr")
            span_h = 1
            vmerge = None
            if tcpr is not None:
                sp = tcpr.find(f"{W}gridSpan")
                if sp is not None:
                    span_h = int(sp.get(f"{W}val") or 1)
                vm = tcpr.find(f"{W}vMerge")
                if vm is not None:
                    vmerge = vm.get(f"{W}val") or "continue"
            isi[kolom_idx] = (tc, vmerge, span_h)
            kolom_idx += span_h
        semua.append((tr, isi))

    rowspan = _rowspan_vmerge([(tr, {k: (v[0], v[1]) for k, v in isi.items()})
                               for tr, isi in semua], len(semua))

    baris_html = []
    for i, (tr, isi) in enumerate(semua):
        tinggi = ""
        trpr = tr.find(f"{W}trPr")
        if trpr is not None:
            h = trpr.find(f"{W}trHeight")
            if h is not None and h.get(f"{W}val"):
                aturan = h.get(f"{W}hRule", "atLeast")
                kunci = "height" if aturan == "exact" else "min-height"
                tinggi = f"{kunci}:{_mm(h.get(f'{W}val'))}mm"
        sel_html = []
        for kol in sorted(isi):
            tc, vmerge, span_h = isi[kol]
            if vmerge == "continue":
                continue                      # ikut rowspan sel di atasnya
            tcpr = tc.find(f"{W}tcPr")
            gaya = [padding, "vertical-align:top"]
            for sisi, css in luar.items():
                gaya.append(css)
            if dalam_h:
                gaya.extend([c for c in dalam_h if c])
            if dalam_v:
                gaya.extend([c for c in dalam_v if c])
            if tcpr is not None:
                va = tcpr.find(f"{W}vAlign")
                if va is not None:
                    peta = {"center": "middle", "bottom": "bottom", "top": "top"}
                    gaya.append(f"vertical-align:{peta.get(va.get(f'{W}val'), 'top')}")
                sh = tcpr.find(f"{W}shd")
                if sh is not None and sh.get(f"{W}fill") not in (None, "auto"):
                    gaya.append(f"background:#{sh.get(f'{W}fill')}")
                tepi = _garis_sel(tcpr)
                if tepi:
                    gaya.append(tepi)           # border khusus sel menimpa bawaan
            atr = ""
            if span_h > 1:
                atr += f' colspan="{span_h}"'
            rs = rowspan.get((i, kol), 1)
            if rs > 1:
                atr += f' rowspan="{rs}"'
            isi_sel = "".join(_paragraf(p, gambar) for p in tc.findall(f"{W}p")) or "&nbsp;"
            sel_html.append(f'<td{atr} style="{";".join(gaya)}">{isi_sel}</td>')
        baris_html.append(f'<tr style="{tinggi}">{"".join(sel_html)}</tr>')

    lebar_mm = _mm(sum(kolom)) or 0
    lebar_css = f"width:{lebar_mm}mm" if lebar_mm else "width:100%"
    return (f'<table style="{lebar_css};{margin};table-layout:fixed;border-collapse:collapse">'
            f"<colgroup>{colgroup}</colgroup><tbody>{''.join(baris_html)}</tbody></table>")


def _blok(elemen, gambar):
    keluar = []
    for el in elemen:
        if el.tag == f"{W}p":
            keluar.append(_paragraf(el, gambar))
        elif el.tag == f"{W}tbl":
            keluar.append(_tabel(el, gambar))
    return "".join(keluar)


def _bagian_halaman(zf, nama_part):
    if not nama_part or nama_part not in zf.namelist():
        return ""
    akar = ET.fromstring(zf.read(nama_part))
    return _blok(list(akar), _gambar_docx(zf, nama_part))


def docx_ke_html(blob: bytes, judul: str = "") -> str:
    """Satu <section class='kertas'> berisi dokumen Word dengan geometri aslinya."""
    zf = zipfile.ZipFile(io.BytesIO(blob))
    akar = ET.fromstring(zf.read("word/document.xml"))
    body = akar.find(f"{W}body")

    sect = body.find(f"{W}sectPr")
    pg = sect.find(f"{W}pgSz") if sect is not None else None
    mar = sect.find(f"{W}pgMar") if sect is not None else None
    lebar = _mm(pg.get(f"{W}w")) if pg is not None else 210.0
    tinggi = _mm(pg.get(f"{W}h")) if pg is not None else 297.0
    m_atas = _mm(mar.get(f"{W}top")) if mar is not None else 25.4
    m_bawah = _mm(mar.get(f"{W}bottom")) if mar is not None else 20.0
    m_kiri = _mm(mar.get(f"{W}left")) if mar is not None else 30.0
    m_kanan = _mm(mar.get(f"{W}right")) if mar is not None else 25.0
    m_header = _mm(mar.get(f"{W}header")) if mar is not None else 10.0
    m_footer = _mm(mar.get(f"{W}footer")) if mar is not None else 8.0

    # header/footer dari relasi sectPr
    rels = ET.fromstring(zf.read("word/_rels/document.xml.rels"))
    peta_rel = {r.get("Id"): "word/" + r.get("Target").replace("../", "") for r in rels}
    part_header = part_footer = None
    if sect is not None:
        for tag, simpan in ((f"{W}headerReference", "h"), (f"{W}footerReference", "f")):
            for ref in sect.findall(tag):
                if ref.get(f"{W}type") in (None, "default"):
                    jalur = peta_rel.get(ref.get(f"{R}id"))
                    if simpan == "h":
                        part_header = jalur
                    else:
                        part_footer = jalur

    isi = _blok([el for el in body if el.tag != f"{W}sectPr"], _gambar_docx(zf, "word/document.xml"))
    # paragraf kosong di ekor dokumen dibuang supaya tidak mendorong lembar
    # tumpah tipis ke halaman berikutnya
    isi = re.sub(r'(?:<p class="kosong"[^>]*>&nbsp;</p>\s*)+$', "", isi)
    kop = _bagian_halaman(zf, part_header)
    kaki = _bagian_halaman(zf, part_footer)

    # Kop diletakkan dalam alur dengan tinggi minimal = jarak kop ke margin atas,
    # meniru Word: bila isi kop lebih tinggi, badan dokumen ikut terdorong turun
    # (dulu kop ditempel absolut sehingga menimpa judul).
    ruang_kop = max(m_atas - m_header, 0)
    # Tinggi dikunci (bukan min-height) supaya satu lembar Word = satu halaman
    # cetak; dokumen di aplikasi ini memang dirancang muat satu halaman.
    return f"""
    <section class="kertas tetap" style="width:{lebar}mm;height:{tinggi}mm;min-height:{tinggi}mm;
             padding:{m_header}mm {m_kanan}mm {max(m_bawah, m_footer + 8)}mm {m_kiri}mm"
             data-judul="{escape(judul)}">
      <div class="kop" style="min-height:{ruang_kop}mm">{kop}</div>
      <div class="isi">{isi}</div>
      <div class="kaki" style="position:absolute;bottom:{m_footer}mm;left:{m_kiri}mm;
           right:{m_kanan}mm">{kaki}</div>
    </section>"""


# ═════════════════════════════════════════════════════════════════════════
# .xlsx
# ═════════════════════════════════════════════════════════════════════════

_FMT_ANGKA = re.compile(r"0\.(0+)")
_SEL = re.compile(r"\$?([A-Z]{1,3})\$?(\d+)")


def _hitung_rumus(ws, rumus: str, memo: dict, dalam=0):
    """Hitung rumus Excel pada berkas yang dibuat aplikasi ini.

    Didukung: SUM (sel/rentang), ROUND, dan aritmetika + - * / dengan tanda
    kurung serta rujukan sel. Rumus lain (SUMIFS, IF) menghasilkan None supaya
    selnya dibiarkan kosong, bukan menampilkan teks rumusnya.
    """
    from openpyxl.utils import column_index_from_string, get_column_letter

    if dalam > 12:
        return None
    f = (rumus or "").lstrip("=").replace(" ", "").replace("$", "")
    if not f:
        return None

    def nilai_sel(ref):
        m = _SEL.fullmatch(ref)
        if not m:
            return 0.0
        kol, bar = m.groups()
        kunci = (int(bar), column_index_from_string(kol))
        if kunci in memo:
            return memo[kunci]
        memo[kunci] = 0.0                     # jaga-jaga rujukan melingkar
        v = ws.cell(row=kunci[0], column=kunci[1]).value
        if isinstance(v, str) and v.startswith("="):
            v = _hitung_rumus(ws, v, memo, dalam + 1)
        hasil = float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0
        memo[kunci] = hasil
        return hasil

    def daftar_sel(bagian):
        """Rentang (A1:A9) atau satu sel → daftar alamat selnya."""
        if ":" in bagian:
            a1, a2 = bagian.split(":")[:2]
            m1, m2 = _SEL.fullmatch(a1), _SEL.fullmatch(a2)
            if not (m1 and m2):
                return []
            k1, b1 = m1.groups()
            k2, b2 = m2.groups()
            return [f"{get_column_letter(kol)}{bar}"
                    for kol in range(column_index_from_string(k1), column_index_from_string(k2) + 1)
                    for bar in range(int(b1), int(b2) + 1)]
        return [bagian] if _SEL.fullmatch(bagian) else []

    def jumlah(teks):
        total = 0.0
        for bagian in teks.split(","):
            sel = daftar_sel(bagian)
            if sel:
                total += sum(nilai_sel(a) for a in sel)
            else:
                try:
                    total += float(bagian)
                except ValueError:
                    pass
        return total

    def teks_sel(ref):
        m = _SEL.fullmatch(ref)
        if not m:
            return ref.strip('"').strip().lower()
        kol, bar = m.groups()
        v = ws.cell(row=int(bar), column=column_index_from_string(kol)).value
        return "" if v is None else str(v).strip().lower()

    def jumlah_bersyarat(nama, isi):
        """SUMIFS(rentang_jumlah, rentang_syarat, syarat), SUMIF, COUNTIF.

        Hanya syarat kesamaan — itu yang dipakai laporan ini, mis. baris Grand
        Total LMKB yang menjumlahkan tiap baris berlabel "Total".
        """
        arg = isi.split(",")
        if nama == "SUMIFS" and len(arg) >= 5 and len(arg) % 2 == 1:
            # beberapa syarat sekaligus: SUMIFS(jumlah, rentang1, syarat1, rentang2, syarat2, ...)
            sel_jumlah = daftar_sel(arg[0])
            pasangan = []
            for k in range(1, len(arg), 2):
                sel_s = daftar_sel(arg[k])
                if len(sel_s) != len(sel_jumlah):
                    return None
                pasangan.append((sel_s, teks_sel(arg[k + 1])))
            total = 0.0
            for i in range(len(sel_jumlah)):
                if all(teks_sel(sel_s[i]) == cari for sel_s, cari in pasangan):
                    total += nilai_sel(sel_jumlah[i])
            return total
        if nama == "SUMIFS" and len(arg) >= 3:
            r_jumlah, r_syarat, syarat = arg[0], arg[1], arg[2]
        elif nama in ("SUMIF", "COUNTIF") and len(arg) >= 2:
            r_syarat, syarat = arg[0], arg[1]
            r_jumlah = arg[2] if len(arg) > 2 else arg[0]
        else:
            return None
        sel_jumlah, sel_syarat = daftar_sel(r_jumlah), daftar_sel(r_syarat)
        if not sel_syarat or (nama != "COUNTIF" and len(sel_jumlah) != len(sel_syarat)):
            return None
        cari = teks_sel(syarat)
        total = 0.0
        for i, a in enumerate(sel_syarat):
            if teks_sel(a) != cari:
                continue
            total += 1.0 if nama == "COUNTIF" else nilai_sel(sel_jumlah[i])
        return total

    # fungsi yang tidak didukung → biarkan kosong
    if re.search(r"\b(IF|IFS|VLOOKUP|INDEX|MATCH|TEXT|CONCATENATE)\(", f, re.I):
        return None

    # 1) SUM(...) dan ROUND(...) dihitung lebih dulu, dari yang terdalam
    # SUBTOTAL(9, ...) = jumlah biasa (kode fungsi 9 dibuang)
    f = re.sub(r"SUBTOTAL\((?:9|109),", "SUM(", f, flags=re.I)
    pola_fungsi = re.compile(r"(SUMIFS|SUMIF|COUNTIF|SUM|ROUND)\(([^()]*)\)", re.I)
    batas = 0
    while True:
        m = pola_fungsi.search(f)
        if not m or batas > 30:
            break
        batas += 1
        nama, isi = m.group(1).upper(), m.group(2)
        if nama == "SUM":
            hasil = jumlah(isi)
        elif nama in ("SUMIFS", "SUMIF", "COUNTIF"):
            hasil = jumlah_bersyarat(nama, isi)
            if hasil is None:
                return None
        else:
            bagian = isi.rsplit(",", 1)
            try:
                angka = _hitung_rumus(ws, "=" + bagian[0], memo, dalam + 1) or 0.0
                hasil = round(angka, int(bagian[1])) if len(bagian) == 2 else round(angka)
            except (ValueError, TypeError):
                return None
        f = f[:m.start()] + repr(float(hasil)) + f[m.end():]

    # 2) rujukan sel → angkanya
    f = _SEL.sub(lambda m: repr(nilai_sel(m.group(0))), f)

    # 3) sisa ekspresi aritmetika (hanya angka & operator yang diizinkan)
    if not re.fullmatch(r"[0-9eE+\-*/(). ]+", f):
        return None
    try:
        return float(eval(f, {"__builtins__": {}}, {}))   # noqa: S307 - sudah disaring
    except Exception:
        return None


def _nilai_sel(cell, ws=None, memo=None):
    v = cell.value
    if v is None:
        return ""
    if isinstance(v, str) and v.startswith("="):
        if ws is None:
            return ""
        v = _hitung_rumus(ws, v, memo if memo is not None else {})
        if v is None:
            return ""
    if isinstance(v, str):
        if (cell.number_format or "") == ";;;":      # format "sembunyikan isi sel"
            return ""
        return v
    if isinstance(v, bool):
        return "YA" if v else "TIDAK"
    if isinstance(v, (int, float)):
        fmt = cell.number_format or ""
        # format akuntansi menuliskan nol sebagai "-"
        if not v and ('"-"' in fmt or '_-' in fmt or fmt.count(";") >= 2):
            return "-"
        if fmt in ("General", "@", ""):
            teks = f"{v:,.2f}" if isinstance(v, float) and v % 1 else f"{v:,.0f}"
        else:
            m = _FMT_ANGKA.search(fmt)
            desimal = len(m.group(1)) if m else 0
            teks = f"{v:,.{desimal}f}"
        return teks.replace(",", "~").replace(".", ",").replace("~", ".")
    return str(v)


def _warna(w):
    try:
        if w and w.rgb and isinstance(w.rgb, str) and len(w.rgb) == 8:
            return "#" + w.rgb[2:]
    except (AttributeError, TypeError, ValueError):
        pass  # warna tema/indeks tak punya rgb heksa
    return None


def _gaya_sel(cell, skala=1.0):
    g = []
    f = cell.font
    if f:
        if f.name:
            g.append(f"font-family:'{f.name}',sans-serif")
        if f.size:
            g.append(f"font-size:{round(float(f.size) * skala, 2)}pt")
        if f.bold:
            g.append("font-weight:700")
        if f.italic:
            g.append("font-style:italic")
        if f.underline:
            g.append("text-decoration:underline")
        c = _warna(f.color)
        if c and c != "#000000":
            g.append(f"color:{c}")
    isi = cell.fill
    if isi is not None and getattr(isi, "patternType", None) == "solid":
        c = _warna(isi.fgColor)
        if c and c.upper() not in ("#FFFFFF",):
            g.append(f"background:{c}")
    al = cell.alignment
    if al:
        if al.horizontal in ("center", "right", "left", "justify"):
            g.append(f"text-align:{al.horizontal}")
        elif isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
            g.append("text-align:right")
        if al.vertical in ("top", "center", "bottom"):
            peta = {"center": "middle", "top": "top", "bottom": "bottom"}
            g.append(f"vertical-align:{peta[al.vertical]}")
        if al.wrap_text:
            g.append("white-space:pre-wrap")
    b = cell.border
    if b:
        for sisi in ("top", "left", "bottom", "right"):
            s = getattr(b, sisi, None)
            if s is not None and s.style:
                tebal = 2 if s.style in ("medium", "thick", "double") else 1
                g.append(f"border-{sisi}:{tebal}px solid #000")
    return ";".join(g)


def _area_cetak(ws):
    """Daftar (kol1, bar1, kol2, bar2) area cetak; seluruh sheet bila tak diatur."""
    from openpyxl.utils import column_index_from_string

    area = ws.print_area
    daftar = []
    if area:
        teks = ",".join(area) if isinstance(area, (list, tuple)) else str(area)
        for bagian in teks.split(","):
            m = re.search(r"\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)", bagian)
            if m:
                daftar.append((column_index_from_string(m.group(1)), int(m.group(2)),
                               column_index_from_string(m.group(3)), int(m.group(4))))
    if not daftar:
        daftar.append((1, 1, ws.max_column, ws.max_row))
    return daftar


def xlsx_ke_html(blob: bytes, judul: str = "") -> str:
    """Tiap area cetak jadi satu lembar, dengan ukuran kertas & skala dari berkasnya."""
    import openpyxl
    from openpyxl.utils import get_column_letter

    wb = openpyxl.load_workbook(io.BytesIO(blob), data_only=False)
    lembar = []
    for ws in wb.worksheets:
        ps = ws.page_setup
        lebar_mm, tinggi_mm = KERTAS.get(ps.paperSize or 9, (210.0, 297.0))
        if (ps.orientation or "portrait") == "landscape":
            lebar_mm, tinggi_mm = tinggi_mm, lebar_mm
        pm = ws.page_margins
        m_kiri = round((pm.left or 0.3) * 25.4, 2)
        m_kanan = round((pm.right or 0.3) * 25.4, 2)
        m_atas = round((pm.top or 0.4) * 25.4, 2)
        m_bawah = round((pm.bottom or 0.4) * 25.4, 2)

        # baris kepala yang diulang Excel tiap halaman (print_title_rows).
        # Rentangnya bisa mulai di bawah baris 1 (mis. "5:6" = judul kolom saja,
        # kop tidak ikut diulang); baris sebelum rentang itu dicetak sekali.
        kepala_dari = kepala_sampai = 0
        judul_baris = ws.print_title_rows
        if judul_baris:
            m_judul = re.search(r"\$?(\d+):\$?(\d+)", str(judul_baris))
            if m_judul:
                kepala_dari = int(m_judul.group(1))
                kepala_sampai = int(m_judul.group(2))

        span, lewati = {}, set()
        for rng in ws.merged_cells.ranges:
            span[(rng.min_row, rng.min_col)] = (rng.max_row - rng.min_row + 1,
                                                rng.max_col - rng.min_col + 1)
            for r in range(rng.min_row, rng.max_row + 1):
                for c in range(rng.min_col, rng.max_col + 1):
                    if (r, c) != (rng.min_row, rng.min_col):
                        lewati.add((r, c))

        # Lebar kolom per indeks. openpyxl menyimpan satu <col min..max> di bawah huruf kolom
        # PERTAMA saja, jadi kolom lain dalam rentang itu harus diturunkan sendiri — tanpa ini
        # kolom kedua dst. (rust_xlsxwriter menggabungkan kolom berlebar sama) jatuh ke 8,43.
        from openpyxl.utils import column_index_from_string
        dim_kolom = {}
        for d in ws.column_dimensions.values():
            awal = d.min or column_index_from_string(d.index)
            for i in range(awal, (d.max or awal) + 1):
                dim_kolom[i] = d

        memo_rumus = {}          # hasil rumus dipakai ulang antar sel
        data_gambar = {}         # isi gambar, dibaca sekali per lembar
        for kol1, bar1, kol2, bar2 in _area_cetak(ws):
            # lebar kolom Excel (satuan karakter) → mm
            lebar_kol = []
            for c in range(kol1, kol2 + 1):
                d = dim_kolom.get(c)
                if d is not None and d.hidden:
                    lebar_kol.append(0.0)
                    continue
                lbr = (d.width if d is not None and d.width else 8.43)
                # Rumus Excel: px = lebar_karakter * MDW + padding (MDW 7 px utk 11 pt)
                lebar_kol.append(round((lbr * 7 + 5) * 25.4 / 96, 2))
            total_mm = sum(lebar_kol) or 1

            # "fit to width" / skala manual ditiru dengan mengalikan ukurannya
            area_cetak = lebar_mm - m_kiri - m_kanan
            skala = 1.0
            fit = getattr(ws.sheet_properties.pageSetUpPr, "fitToPage", False)
            if fit and ps.fitToWidth not in (None, 0) and total_mm > area_cetak:
                skala = area_cetak / total_mm
            elif ps.scale:
                skala = float(ps.scale) / 100.0
            if total_mm * skala > area_cetak:        # jangan sampai meluber ke kanan
                skala = area_cetak / total_mm

            lebar_kol = [round(w * skala, 2) for w in lebar_kol]
            total_mm = round(total_mm * skala, 2)
            colgroup = "".join(f'<col style="width:{w}mm">' for w in lebar_kol)

            baris, baris_kepala, baris_kop = [], [], []
            for r in range(bar1, bar2 + 1):
                rd = ws.row_dimensions.get(r)
                if rd is not None and rd.hidden:
                    continue
                # tinggi selalu ditulis (pakai tinggi baku sheet bila baris tak
                # punya setelan) supaya posisi gambar yang dihitung dari tinggi
                # baris — tanda tangan, logo — jatuh di tempat yang sama
                tinggi_baris = (rd.height if rd is not None and rd.height
                                else (ws.sheet_format.defaultRowHeight or 15))
                tinggi = f"height:{round(tinggi_baris * PT_MM * skala, 2)}mm"
                sel = []
                for c in range(kol1, kol2 + 1):
                    if (r, c) in lewati:
                        continue
                    cell = ws.cell(row=r, column=c)
                    rs, cs = span.get((r, c), (1, 1))
                    atr = (f' rowspan="{rs}"' if rs > 1 else "") + (f' colspan="{cs}"' if cs > 1 else "")
                    teks = escape(_nilai_sel(cell, ws, memo_rumus)).replace("\n", "<br>")
                    gaya_sel = _gaya_sel(cell, skala)
                    # Perilaku Excel untuk sel TANPA "wrap text": teksnya satu
                    # baris dan boleh meluber ke sel kosong di sebelahnya (ke kiri
                    # juga, untuk rata tengah/kanan). Hanya kalau tidak ada ruang
                    # kosong sama sekali teksnya dibiarkan turun baris, supaya
                    # isinya tetap terbaca dan tidak terpotong seperti di Excel.
                    bungkus = cell.alignment.wrap_text if cell.alignment else False
                    isi_sel = teks or "&nbsp;"
                    if teks and not bungkus:
                        rata = (cell.alignment.horizontal if cell.alignment else None) or ""
                        angka = (isinstance(cell.value, (int, float))
                                 and not isinstance(cell.value, bool))

                        def _kosong(kol):
                            return (1 <= kol <= kol2 and (r, kol) not in lewati
                                    and ws.cell(row=r, column=kol).value in (None, ""))

                        ruang_kanan = _kosong(c + cs)
                        ruang_kiri = _kosong(c - 1) and rata in ("center", "right")
                        if angka:
                            gaya_sel += ";white-space:nowrap;overflow:hidden"
                        elif ruang_kanan or ruang_kiri:
                            gaya_sel += ";white-space:nowrap;overflow:visible"
                        else:
                            gaya_sel += ";white-space:normal;overflow-wrap:anywhere"
                    sel.append(f'<td{atr} style="{gaya_sel}">{isi_sel}</td>')
                tr_html = f'<tr style="{tinggi}">{"".join(sel)}</tr>'
                if kepala_sampai and kepala_dari <= r <= kepala_sampai:
                    baris_kepala.append(tr_html)
                elif kepala_sampai and r < kepala_dari:
                    baris_kop.append(tr_html)        # dicetak sekali di atas
                else:
                    baris.append(tr_html)

            # gambar (logo, tanda tangan) diletakkan sesuai jangkar selnya
            tinggi_baku = ws.sheet_format.defaultRowHeight or 15

            def _tinggi_baris(r):
                rd2 = ws.row_dimensions.get(r)
                return (rd2.height if rd2 is not None and rd2.height else tinggi_baku) * PT_MM * skala

            def _titik(sel_jangkar):
                """(kolom, offset) jangkar → koordinat mm di dalam area cetak."""
                x = sum(lebar_kol[c - kol1] for c in range(kol1, (sel_jangkar.col or 0) + 1)
                        if 0 <= c - kol1 < len(lebar_kol))
                y = sum(_tinggi_baris(r) for r in range(bar1, (sel_jangkar.row or 0) + 1))
                x += (sel_jangkar.colOff or 0) * EMU_MM * skala
                y += (sel_jangkar.rowOff or 0) * EMU_MM * skala
                return x, y

            gambar = ""
            for img in getattr(ws, "_images", []):
                try:
                    jangkar = getattr(img, "anchor", None)
                    sel_dari = getattr(jangkar, "_from", None)
                    if sel_dari is not None and not (bar1 - 1 <= (sel_dari.row or 0) <= bar2):
                        continue                 # gambar milik area lain
                    # isi gambar hanya bisa dibaca sekali dari berkasnya, jadi
                    # disimpan — tanpa ini logo di area cetak kedua hilang
                    if id(img) not in data_gambar:
                        data_gambar[id(img)] = (
                            img._data() if callable(getattr(img, "_data", None)) else None)
                    data = data_gambar[id(img)]
                    if not data:
                        continue
                    b64 = base64.b64encode(data).decode()
                    jenis = (getattr(img, "format", None) or "png").lower()
                    if jenis == "jpg":
                        jenis = "jpeg"
                    kiri, atas = _titik(sel_dari) if sel_dari is not None else (0.0, 0.0)
                    # Ukuran: jangkar dua sel (TwoCellAnchor) memberi sudut kanan
                    # bawahnya; jangkar satu sel memberi ext (EMU). Lebar bawaan
                    # openpyxl adalah ukuran asli berkas — hanya cadangan terakhir.
                    ext = getattr(jangkar, "ext", None)
                    sel_ke = getattr(jangkar, "to", None)
                    if sel_ke is not None:
                        kanan, bawah = _titik(sel_ke)
                        lbr, tgi = round(kanan - kiri, 1), round(bawah - atas, 1)
                    elif ext is not None and getattr(ext, "cx", None):
                        lbr = round(ext.cx * EMU_MM * skala, 1)
                        tgi = round(ext.cy * EMU_MM * skala, 1)
                    else:
                        lbr = round((img.width or 100) * 25.4 / 96 * skala, 1)
                        tgi = round((img.height or 100) * 25.4 / 96 * skala, 1)
                    if lbr <= 0 or tgi <= 0:
                        continue
                    gambar += (f'<img src="data:image/{jenis};base64,{b64}" style="position:absolute;'
                               f'left:{round(kiri, 1)}mm;top:{round(atas, 1)}mm;'
                               f'width:{lbr}mm;height:{tgi}mm">')
                except Exception:
                    continue

            lembar.append(f"""
    <section class="kertas" style="width:{lebar_mm}mm;min-height:{tinggi_mm}mm;
             padding:{m_atas}mm {m_kanan}mm {m_bawah}mm {m_kiri}mm" data-judul="{escape(ws.title)}">
      <div class="isi" style="position:relative">
        {gambar}
        {('<table class="xl kop" style="table-layout:fixed;border-collapse:collapse;'
          'width:%smm"><colgroup>%s</colgroup><tbody>%s</tbody></table>'
          % (total_mm, colgroup, ''.join(baris_kop))) if baris_kop else ''}
        <table class="xl" style="table-layout:fixed;border-collapse:collapse;width:{total_mm}mm">
          <colgroup>{colgroup}</colgroup>
          {'<thead>' + ''.join(baris_kepala) + '</thead>' if baris_kepala else ''}
          <tbody>{''.join(baris)}</tbody>
        </table>
      </div>
    </section>""")
    return "".join(lembar)


# ═════════════════════════════════════════════════════════════════════════
# Halaman lengkap
# ═════════════════════════════════════════════════════════════════════════

_DIR_FONT = Path(__file__).resolve().parent.parent / "fonts"
# nama di CSS → berkas; nama "DIN" dipakai Excel untuk varian tebal/reguler
_BERKAS_FONT = [
    ("DIN Light", "FF_DIN_Light.otf", 400, "normal"),
    ("DIN Light", "FF_DIN_Bold.otf", 700, "normal"),
    ("DIN", "FF_DIN_Regular.otf", 400, "normal"),
    ("DIN", "FF_DIN_Bold.otf", 700, "normal"),
]
_css_font_cache = None


def _css_font() -> str:
    """@font-face DIN yang disematkan ke halaman pratinjau.

    Tanpa ini, komputer yang tidak memasang DIN memakai font pengganti yang
    jauh lebih lebar: teks melebihi lebar kolomnya dan saling menimpa, persis
    seperti laporan penarikan yang dikeluhkan. Berkas fontnya ikut dibundel
    bersama aplikasi; bila tidak ada, halaman tetap jalan dengan font cadangan.
    """
    global _css_font_cache
    if _css_font_cache is not None:
        return _css_font_cache
    bagian = []
    for nama, berkas, bobot, gaya in _BERKAS_FONT:
        p = _DIR_FONT / berkas
        try:
            b64 = base64.b64encode(p.read_bytes()).decode()
        except OSError:
            continue
        bagian.append(
            "  @font-face { font-family: '%s'; font-weight: %d; font-style: %s;"
            " src: url(data:font/otf;base64,%s) format('opentype'); }"
            % (nama, bobot, gaya, b64))
    _css_font_cache = chr(10).join(bagian)
    return _css_font_cache


_CSS = """
  /* ukuran kertas tiap lembar ditetapkan lewat @page bernama (lihat _aturan_page) */
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: #e9eef3;
               font-family: 'DIN Light','DIN',Calibri,Carlito,Arial,sans-serif; }
  .bar { position: sticky; top: 0; z-index: 99; display: flex; gap: 8px; align-items: center;
         background: #1E3A5F; color: #fff; padding: 8px 12px; font-size: 12px;
         font-family: system-ui, Arial, sans-serif; }
  .bar b { margin-right: auto; font-weight: 600; }
  .bar button, .bar a { font: inherit; padding: 5px 12px; border: 0; border-radius: 6px;
         background: #fff; color: #1E3A5F; cursor: pointer; text-decoration: none; }
  .bar a.ghost { background: transparent; color: #fff; border: 1px solid #ffffff66; }
  #lembar { padding: 16px 0; }
  .kertas { position: relative; background: #fff; margin: 0 auto 16px; box-sizing: border-box;
            box-shadow: 0 2px 10px #0002; font-size: 10.5pt; color: #000; }
  /* lembar Word dipatok satu halaman; lembar Excel boleh mengalir ke halaman
     berikutnya seperti di Excel */
  .kertas.tetap { overflow: hidden; }
  .kertas tr { break-inside: avoid; page-break-inside: avoid; }
  .kertas thead { display: table-header-group; }
  .kertas p { margin: 0 0 2pt; line-height: 1.35; }
  .kertas p.kosong { margin: 0; }
  .kertas .butir { margin-right: 2mm; }
  .kertas table { font-size: inherit; }
  .kertas td { padding: 1pt 3pt; vertical-align: middle;
                word-wrap: break-word; overflow: visible; }
  /* sel Excel: tanpa jarak atas-bawah dan line-height rapat, supaya tinggi
     baris persis seperti di Excel — kalau tidak, tiap baris bertambah beberapa
     pt dan tanda tangan/gambar yang diposisikan mutlak jadi melenceng */
  .kertas table.xl td { padding: 0 2px; line-height: 1.05; }
  .kertas img { max-width: 100%; }
  @media print {
    body { background: #fff; }
    .bar { display: none; }
    #lembar { padding: 0; }
    .kertas { margin: 0; box-shadow: none; break-after: page; page-break-after: always; }
    .kertas:last-child { break-after: auto; page-break-after: auto; }
  }
"""


def _aturan_page(html: str):
    """Beri tiap lembar @page bernama sesuai ukuran kertasnya.

    Tanpa ini peramban memakai kertas bawaannya (sering Letter), sehingga satu
    lembar A4 tumpah jadi dua halaman saat dicetak — lembar kedua tampak
    berantakan. Ukuran diambil dari lembar yang sudah dihitung dari berkasnya.
    """
    ukuran = {}

    def tandai(m):
        tetap = m.group(2) or ""
        w, h = m.group(3), m.group(4)
        nama = ukuran.setdefault((w, h), "hal%d" % (len(ukuran) + 1))
        # hanya lembar Word yang tingginya dipatok; "min-height" juga memuat
        # kata "height", jadi dicek lewat kelas .tetap — kalau tidak, lembar
        # Excel yang panjang ikut dipatok dan latar putihnya terpotong
        tinggi_tetap = "height:%smm;" % h if tetap else ""
        return '%skertas%s %s" style="width:%smm;%smin-height:%smm' % (
            m.group(1), tetap, nama, w, tinggi_tetap, h)

    html = re.sub(r'(<section class=")kertas( tetap)?" style="width:([\d.]+)mm;'
                  r'(?:height:[\d.]+mm;)?min-height:([\d.]+)mm',
                  tandai, html)
    baris = []
    for (w, h), nama in ukuran.items():
        baris.append("  @page %s { size: %smm %smm; margin: 0; }" % (nama, w, h))
        baris.append("  .kertas.%s { page: %s; }" % (nama, nama))
    return html, "\n".join(baris)


def buat_halaman(dokumen, judul: str = "Pratinjau", unduhan=None,
                 catatan: str = None) -> str:
    """`dokumen` = [(nama_berkas, bytes), ...] → satu halaman HTML siap cetak."""
    bagian = []
    for nama, data in dokumen:
        if not data:
            continue
        try:
            if nama.lower().endswith((".xlsx", ".xlsm")):
                bagian.append(xlsx_ke_html(data, nama))
            elif nama.lower().endswith(".docx"):
                # Berkas .docx memberi lebar kolom seragam (Word menghitung ulang
                # sendiri/autofit). Pakai perapihan yang sama dengan jalur PDF
                # supaya kolom lebar tidak menyempit dan teks tidak terpotong.
                try:
                    from services.office_pdf_service import rapikan_tabel_docx
                    data = rapikan_tabel_docx(data)
                except Exception as e:
                    log.warning("Rapikan tabel %s gagal (%s)", nama, type(e).__name__)
                bagian.append(docx_ke_html(data, nama))
            else:
                log.warning("Jenis berkas tidak didukung renderer: %s", nama)
        except Exception as e:
            log.warning("Render %s gagal (%s: %s)", nama, type(e).__name__, e)
            bagian.append(f'<section class="kertas" style="width:210mm;padding:20mm">'
                          f'<p style="color:#b00">Gagal menampilkan {escape(nama)}: '
                          f"{escape(type(e).__name__)}: {escape(str(e))}</p></section>")
    if not bagian:
        raise RuntimeError("Tidak ada berkas yang bisa ditampilkan")

    isi_lembar, aturan_page = _aturan_page("".join(bagian))
    tombol = "".join(f'<button data-unduh="{escape(t)}">{escape(l)}</button>'
                     for l, t in (unduhan or []))
    pita = (f'<div class="bar" style="background:#8a6d00">{escape(catatan)}</div>'
            if catatan else "")
    return tambah_zoom(f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(judul)}</title><style>{_css_font()}
{_CSS}
{aturan_page}</style></head>
<body>
  <div class="bar"><b>{escape(judul)}</b>
    <button class="jendela" onclick="window.print()">Cetak</button>
    {tombol}
    <a class="ghost jendela" href="javascript:window.close()">Tutup</a></div>
  {pita}
  <div id="lembar">{isi_lembar}</div>
  <script>
    // Di dalam aplikasi desktop halaman ini tampil sebagai bingkai yang sudah
    // punya tombol Cetak & Tutup sendiri. Tombol bawaan halaman disembunyikan
    // supaya tidak ada dua tombol yang sama (yang di bingkai yang berfungsi:
    // window.close() tidak bisa menutup bingkai).
    if (window.parent !== window) {{
      document.querySelectorAll('.bar .jendela').forEach(function (el) {{
        el.style.display = 'none';
      }});
    }}
    document.querySelectorAll('[data-unduh]').forEach(function (b) {{
      b.addEventListener('click', function () {{
        var t = b.getAttribute('data-unduh');
        var pesan = {{ sipuhh: 'unduh', target: t }};
        if (window.opener && !window.opener.closed) window.opener.postMessage(pesan, '*');
        else if (window.parent !== window) window.parent.postMessage(pesan, '*');
        else alert('Buka pratinjau dari aplikasi SIPUHH untuk mengunduh berkasnya.');
      }});
    }});
  </script>
</body></html>""")

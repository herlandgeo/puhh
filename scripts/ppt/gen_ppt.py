# -*- coding: utf-8 -*-
"""PPT Monitoring: Penyiapan Lahan (template) · LHP · Penjualan Kayu Bulat · Peta WebGIS.
Font: DIN Light."""
import json, os, datetime
from pptx import Presentation
from pptx.util import Inches as In, Pt
from pptx.dml.color import RGBColor as C
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR

SC = os.path.dirname(__file__)
D = json.load(open(os.path.join(SC, "ppt_data.json"), encoding="utf-8"))
OUT = os.environ.get("PPT_OUT", os.path.join(SC, "Monitoring_PUHH.pptx"))

FONT = "DIN Light"
NAVY, TEAL, AMBER, BLUE = C(0x1E, 0x3A, 0x5F), C(0x0D, 0x7A, 0x6E), C(0xD9, 0x77, 0x06), C(0x25, 0x63, 0xEB)
WHITE, GRAY, LIGHT, DARK = C(0xFF, 0xFF, 0xFF), C(0x64, 0x74, 0x8B), C(0xF1, 0xF5, 0xF9), C(0x0F, 0x17, 0x2A)

prs = Presentation()
prs.slide_width, prs.slide_height = In(13.333), In(7.5)
W, H = prs.slide_width, prs.slide_height
BLANK = prs.slide_layouts[6]
rid = lambda v: f"{v:,.0f}".replace(",", ".")
rid2 = lambda v: f"{v:,.2f}".replace(",", "@").replace(".", ",").replace("@", ".")


def box(s, x, y, w, h, text="", size=14, bold=False, color=DARK, align=PP_ALIGN.LEFT,
        anchor=MSO_ANCHOR.TOP, italic=False, spacing=None):
    tb = s.shapes.add_textbox(x, y, w, h)
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    lines = text.split("\n")
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        if spacing:
            p.space_after = Pt(spacing)
        r = p.add_run(); r.text = ln
        f = r.font; f.name = FONT; f.size = Pt(size); f.bold = bold; f.italic = italic
        f.color.rgb = color
    return tb


def rect(s, x, y, w, h, fill=None, line=None, lw=1):
    from pptx.enum.shapes import MSO_SHAPE
    sh = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
    sh.adjustments[0] = 0.06
    if fill:
        sh.fill.solid(); sh.fill.fore_color.rgb = fill
    else:
        sh.fill.background()
    if line:
        sh.line.color.rgb = line; sh.line.width = Pt(lw)
    else:
        sh.line.fill.background()
    sh.shadow.inherit = False
    sh.text_frame.text = ""
    return sh


def bar(s, color=TEAL, y=0, h=None):
    from pptx.enum.shapes import MSO_SHAPE
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, y, In(0.16), h or H)
    sh.fill.solid(); sh.fill.fore_color.rgb = color
    sh.line.fill.background(); sh.shadow.inherit = False
    return sh


def header(s, title, sub="", color=NAVY):
    hd = rect(s, 0, 0, W, In(1.02), fill=color)
    bar(s, TEAL, 0, In(1.02))
    box(s, In(0.55), In(0.16), In(11.5), In(0.42), title, 24, True, WHITE)
    if sub:
        box(s, In(0.55), In(0.62), In(11.5), In(0.3), sub, 11, False, C(0xB8, 0xCB, 0xE2))
    return hd


def kpi(s, x, y, w, label, value, unit="", color=TEAL):
    rect(s, x, y, w, In(1.12), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
    box(s, x + In(0.18), y + In(0.13), w - In(0.3), In(0.22), label.upper(), 9, True, GRAY)
    box(s, x + In(0.18), y + In(0.38), w - In(0.3), In(0.45), value, 22, True, color)
    if unit:
        box(s, x + In(0.18), y + In(0.84), w - In(0.3), In(0.22), unit, 9, False, GRAY)


def foot(s, txt):
    box(s, In(0.55), H - In(0.42), In(12.2), In(0.26), txt, 8.5, False, GRAY)


R = D["ringkas"]; TH = D["tahun"]
BLN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus',
       'September', 'Oktober', 'November', 'Desember']
now = datetime.datetime.now()
TGL_ID = f"{now.day} {BLN[now.month]} {now.year}"

# ── S1 Cover ───────────────────────────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=NAVY)
rect(s, 0, H - In(0.22), W, In(0.22), fill=TEAL)
box(s, In(1.0), In(2.15), In(11.3), In(0.9), "MONITORING OPERASIONAL", 40, True, WHITE)
box(s, In(1.0), In(3.05), In(11.3), In(0.55), "Penyiapan Lahan · LHP · Penjualan Kayu Bulat", 19,
    False, C(0x9D, 0xB4, 0xD4))
rect(s, In(1.0), In(3.95), In(2.2), In(0.05), fill=TEAL)
box(s, In(1.0), In(4.3), In(11.3), In(0.4), "PT. ITCI KARTIKA UTAMA", 16, True, WHITE)
box(s, In(1.0), In(4.72), In(11.3), In(0.34),
    f"Sistem Informasi Penatausahaan Hasil Hutan (SIPUHH) · Periode {TH}", 12, False, C(0x9D, 0xB4, 0xD4))
box(s, In(1.0), In(6.35), In(11.3), In(0.3),
    f"Dibuat: {TGL_ID}", 10, False, C(0x7D, 0x97, 0xBD))

# ── S2 Ringkasan ───────────────────────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=LIGHT)
header(s, "Ringkasan Kinerja", f"Tahun {TH} · data per {TGL_ID}")
x, y, w, gap = In(0.55), In(1.45), In(2.95), In(0.15)
kpi(s, x, y, w, "Produksi LHP", f"{rid2(R['lhp']['vol'])}", "m³  ·  " + rid(R['lhp']['btg']) + " batang", TEAL)
kpi(s, x + (w + gap), y, w, "Penjualan", f"{rid2(R['jual']['vol'])}", "m³  ·  " + rid(R['jual']['btg']) + " batang", BLUE)
kpi(s, x + 2 * (w + gap), y, w, "Stok Aktif", f"{rid2(R['stok']['vol'])}", "m³  ·  " + rid(R['stok']['btg']) + " batang", AMBER)
kpi(s, x + 3 * (w + gap), y, w, "Dokumen SKSHHK", rid(R['jual']['nsks']),
    f"dokumen  ·  {R['jual']['npembeli']} pembeli", NAVY)

rect(s, In(0.55), In(2.85), In(6.05), In(3.95), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(0.8), In(3.05), In(5.6), In(0.3), "PRODUKSI LHP PER BULAN (m³)", 11, True, TEAL)
s.shapes.add_picture(os.path.join(SC, "c_lhp_bulan.png"), In(0.72), In(3.45), width=In(5.7))

rect(s, In(6.75), In(2.85), In(6.05), In(3.95), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(7.0), In(3.05), In(5.6), In(0.3), "PENJUALAN KAYU BULAT PER BULAN (m³)", 11, True, BLUE)
s.shapes.add_picture(os.path.join(SC, "c_jual_bulan.png"), In(6.92), In(3.45), width=In(5.7))
foot(s, "Sumber: database SIPUHH — t_lhp_batang (LHP), t_penjualan (penjualan). Stok = batang status AKTIF.")

# ── S3 Penyiapan Lahan (TEMPLATE) ──────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=LIGHT)
header(s, "Monitoring Penyiapan Lahan", "TEMPLATE — data sementara (dummy), menunggu integrasi data lapangan")
rect(s, In(0.55), In(1.28), In(12.25), In(0.42), fill=C(0xFE, 0xF3, 0xC7), line=C(0xFD, 0xE6, 0x8A))
box(s, In(0.75), In(1.36), In(11.9), In(0.28),
    "CATATAN: Angka pada slide ini adalah DATA SEMENTARA (template). Sumber data resmi akan menyusul.",
    10, True, C(0x92, 0x40, 0x0E))
kx, kw = In(0.55), In(2.95)
kpi(s, kx, In(1.85), kw, "Target Tahunan", "1.710", "Ha", GRAY)
kpi(s, kx + In(3.10), In(1.85), kw, "Realisasi s.d Agu", "1.066", "Ha  ·  62,3% dari target", TEAL)
kpi(s, kx + In(6.20), In(1.85), kw, "Rata-rata / Bulan", "133", "Ha per bulan", BLUE)
kpi(s, kx + In(9.30), In(1.85), kw, "Sisa Target", "644", "Ha (Sep–Des)", AMBER)
rect(s, In(0.55), In(3.15), In(12.25), In(3.62), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(0.8), In(3.32), In(11.7), In(0.3), "TARGET vs REALISASI PENYIAPAN LAHAN (Ha)", 11, True, TEAL)
s.shapes.add_picture(os.path.join(SC, "c_lahan.png"), In(2.35), In(3.72), width=In(8.6))
foot(s, "Template monitoring — ganti angka dengan data realisasi lapangan (luas bukaan, jalan sarad, TPn).")

# ── S4 LHP ─────────────────────────────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=LIGHT)
header(s, "Monitoring LHP (Laporan Hasil Produksi)", f"Sumber: database SIPUHH · tahun {TH}")
kpi(s, In(0.55), In(1.32), In(2.95), "Total Volume LHP", rid2(R['lhp']['vol']), "m³", TEAL)
kpi(s, In(3.65), In(1.32), In(2.95), "Total Batang", rid(R['lhp']['btg']), "batang", TEAL)
mx = max(D["lhp_bulan"], key=lambda r: r["vol"]) if D["lhp_bulan"] else {"bln": 0, "vol": 0}
kpi(s, In(6.75), In(1.32), In(2.95), "Produksi Tertinggi", BLN[mx["bln"]] if mx["bln"] else "-",
    f"{rid2(mx['vol'])} m³", BLUE)
kpi(s, In(9.85), In(1.32), In(2.95), "Jumlah Blok RKT", str(len(D["lhp_blok"])), "blok aktif", NAVY)

rect(s, In(0.55), In(2.62), In(7.55), In(4.15), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(0.8), In(2.8), In(7.0), In(0.3), "PRODUKSI LHP PER BULAN", 11, True, TEAL)
s.shapes.add_picture(os.path.join(SC, "c_lhp_bulan.png"), In(0.72), In(3.2), width=In(7.2))

rect(s, In(8.25), In(2.62), In(4.55), In(4.15), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(8.45), In(2.8), In(4.1), In(0.3), "KOMPOSISI KELOMPOK JENIS", 11, True, TEAL)
s.shapes.add_picture(os.path.join(SC, "c_lhp_kel.png"), In(8.55), In(3.2), width=In(3.95))
yy = In(5.95)
box(s, In(8.45), yy, In(4.1), In(0.25), "PRODUKSI PER BLOK RKT", 10, True, GRAY)
for i, b in enumerate(D["lhp_blok"][:3]):
    box(s, In(8.45), yy + In(0.28) + In(0.26) * i, In(4.1), In(0.24),
        f"· {b['blok']}  —  {rid2(b['vol'])} m³ ({rid(b['btg'])} btg)", 9, False, DARK)
foot(s, "LHP = t_lhp_batang (status ≠ VOID). Volume dalam m³, dibulatkan 2 desimal.")

# ── S5 Penjualan ───────────────────────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=LIGHT)
header(s, "Monitoring Penjualan Kayu Bulat", f"Sumber: database SIPUHH · tahun {TH}")
kpi(s, In(0.55), In(1.32), In(2.95), "Total Volume Jual", rid2(R['jual']['vol']), "m³", BLUE)
kpi(s, In(3.65), In(1.32), In(2.95), "Total Batang", rid(R['jual']['btg']), "batang", BLUE)
kpi(s, In(6.75), In(1.32), In(2.95), "Dokumen SKSHHK", rid(R['jual']['nsks']), "dokumen", NAVY)
kpi(s, In(9.85), In(1.32), In(2.95), "Jumlah Pembeli", str(R['jual']['npembeli']), "mitra/buyer", AMBER)

rect(s, In(0.55), In(2.62), In(6.05), In(4.15), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(0.8), In(2.8), In(5.6), In(0.3), "PENJUALAN PER BULAN", 11, True, BLUE)
s.shapes.add_picture(os.path.join(SC, "c_jual_bulan.png"), In(0.72), In(3.25), width=In(5.7))

rect(s, In(6.75), In(2.62), In(6.05), In(4.15), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
box(s, In(7.0), In(2.8), In(5.6), In(0.3), "PENJUALAN PER MITRA / PEMBELI", 11, True, AMBER)
s.shapes.add_picture(os.path.join(SC, "c_jual_pembeli.png"), In(6.92), In(3.25), width=In(5.7))
foot(s, "Penjualan = t_penjualan (tanggal SKSHHK). Termasuk batang utuh & potongan hasil bucking.")

# ── S6 Peta WebGIS (1 slide, 1 view) ───────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=LIGHT)
header(s, "Peta WebGIS — Sebaran Blok & Petak RKT", "Seluruh layer peta dalam satu tampilan (RKT 2026 & RKT-CO 2025)")
rect(s, In(0.4), In(1.2), In(12.55), In(5.75), fill=WHITE, line=C(0xE2, 0xE8, 0xF0))
s.shapes.add_picture(os.path.join(SC, "peta_webgis.png"), In(0.55), In(1.35), width=In(12.25))
foot(s, "Sumber: layer GeoJSON WebGIS SIPUHH (t_gis_layers) — 374 petak RKT 2026 · 151 petak RKT-CO 2025.")

# ── S7 Penutup ─────────────────────────────────────────────
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, fill=NAVY)
rect(s, 0, H - In(0.22), W, In(0.22), fill=TEAL)
box(s, In(1.0), In(1.35), In(11.3), In(0.6), "Kesimpulan & Tindak Lanjut", 30, True, WHITE)
rect(s, In(1.0), In(2.1), In(2.0), In(0.05), fill=TEAL)
items = [
    f"Produksi LHP {TH} tercatat {rid2(R['lhp']['vol'])} m³ ({rid(R['lhp']['btg'])} batang).",
    f"Penjualan kayu bulat mencapai {rid2(R['jual']['vol'])} m³ melalui {rid(R['jual']['nsks'])} dokumen SKSHHK kepada {R['jual']['npembeli']} mitra.",
    f"Stok kayu aktif tersedia {rid2(R['stok']['vol'])} m³ ({rid(R['stok']['btg'])} batang) siap salur.",
    "Monitoring penyiapan lahan masih berupa template — perlu integrasi data realisasi lapangan.",
    "Pemantauan spasial blok/petak tersedia melalui WebGIS SIPUHH dan aplikasi PUHH Mobile.",
]
yy = In(2.5)
for it in items:
    box(s, In(1.05), yy, In(0.3), In(0.4), "•", 15, True, TEAL)
    box(s, In(1.4), yy, In(10.8), In(0.7), it, 13.5, False, C(0xE2, 0xE8, 0xF0))
    yy += In(0.78)
box(s, In(1.0), In(6.5), In(11.3), In(0.35), "PT. ITCI KARTIKA UTAMA  ·  SIPUHH", 12, True, WHITE)

prs.save(OUT)
print("PPT:", OUT, "| slides:", len(prs.slides.__iter__.__self__._sldIdLst))

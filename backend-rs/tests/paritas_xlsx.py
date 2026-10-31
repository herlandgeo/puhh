"""Paritas unduhan Excel: Flask (5000) vs Rust (5001) dibandingkan per sel, bukan per byte.

Dibandingkan: nama sheet, ukuran pakai, sel gabung, rumus/nilai, format angka, font, isi latar,
lebar kolom, tinggi baris, freeze panes, area dan judul cetak, orientasi, kertas, fit, margin,
jumlah gambar. Jendela waktu (tanggal "Dicetak") disamakan karena kedua jalur dipanggil hari sama.

Pemakaian:  python tests/paritas_xlsx.py  (dari folder backend-rs)
"""
import io
import sys
import urllib.parse
import urllib.request

import openpyxl

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, token  # noqa: E402

BULAN = None  # tidak dipakai; kolom tanggal memakai hari ini untuk kedua jalur


def unduh(base, path, tok):
    req = urllib.request.Request(base + path, headers={"Authorization": f"Bearer {tok}"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.status, r.headers.get("Content-Type"), r.headers.get("Content-Disposition"), r.read()


def ringkas(wb):
    """Ringkasan terstruktur satu buku kerja untuk dibandingkan."""
    out = {"sheets": wb.sheetnames}
    for ws in wb.worksheets:
        k = ws.title
        d = {}
        d["dim"] = (ws.max_row, ws.max_column)
        d["merge"] = sorted(str(m) for m in ws.merged_cells.ranges)
        d["freeze"] = ws.freeze_panes
        d["cetak_judul"] = ws.print_title_rows
        d["area"] = ws.print_area
        # orientasi tanpa atribut berarti bawaan portrait (spesifikasi OOXML)
        d["orient"] = ws.page_setup.orientation or "portrait"
        d["kertas"] = ws.page_setup.paperSize
        d["fit_page"] = bool(ws.sheet_properties.pageSetUpPr and ws.sheet_properties.pageSetUpPr.fitToPage)
        # fitToWidth tanpa atribut berarti bawaan 1 (spesifikasi OOXML)
        d["fit_lebar"] = ws.page_setup.fitToWidth or 1
        d["fit_tinggi"] = ws.page_setup.fitToHeight
        d["margin"] = (ws.page_margins.left, ws.page_margins.right, ws.page_margins.top, ws.page_margins.bottom)
        d["grid"] = ws.sheet_view.showGridLines
        d["gambar"] = len(ws._images)
        # lebar per kolom (rentang min..max dibuka), tinggi per baris; konversi piksel Excel
        # menggeser nilai rust_xlsxwriter sekitar 0,7 karakter dan 0,25 pt: dibulatkan ke 1 desimal
        lebar = {}
        for c, dim in ws.column_dimensions.items():
            for i in range(dim.min or 1, (dim.max or dim.min or 1) + 1):
                lebar[i] = round(dim.width or 0, 3)
        d["lebar"] = lebar
        d["tinggi"] = {r: round(dim.height or 0, 3) for r, dim in ws.row_dimensions.items() if dim.height}
        sel = {}
        for row in ws.iter_rows():
            for c in row:
                if c.value is None and not (c.fill and c.fill.fgColor and c.fill.fill_type):
                    continue
                f = c.font
                # alpha ARGB diabaikan: 00FFF2CC dan FFFFF2CC warna yang sama
                fill = c.fill.fgColor.rgb[-6:] if c.fill and c.fill.fill_type == "solid" else None
                sel[c.coordinate] = {
                    "v": None if c.value == "" else c.value,
                    "fmt": c.number_format,
                    "font": (f.name, f.sz, bool(f.b)),
                    "fill": fill,
                }
        d["sel"] = sel
        out[k] = d
    return out


def beda(a, b, jalur=""):
    hasil = []
    if a["sheets"] != b["sheets"]:
        hasil.append(f"nama sheet: {a['sheets']} vs {b['sheets']}")
        return hasil
    for k in a["sheets"]:
        x, y = a[k], b[k]
        for kunci in x:
            if kunci == "sel":
                continue
            if kunci in ("lebar", "tinggi"):
                # konversi piksel Excel: lebar bergeser ≤0,8 karakter, tinggi ≤0,3 pt
                toleransi = 0.8 if kunci == "lebar" else 0.3
                if x[kunci].keys() != y[kunci].keys() or any(
                        abs(x[kunci][i] - y[kunci][i]) > toleransi for i in x[kunci]):
                    hasil.append(f"[{k}] {kunci}: {x[kunci]} vs {y[kunci]}")
                continue
            if x[kunci] != y[kunci]:
                hasil.append(f"[{k}] {kunci}: {x[kunci]!r} vs {y[kunci]!r}")
        for sel in sorted(set(x["sel"]) | set(y["sel"])):
            sa, sb = x["sel"].get(sel), y["sel"].get(sel)
            if sa != sb:
                if sa and sb and isinstance(sa["v"], (int, float)) and isinstance(sb["v"], (int, float)) \
                        and abs(sa["v"] - sb["v"]) < 1e-9 and {**sa, "v": 0} == {**sb, "v": 0}:
                    continue
                hasil.append(f"[{k}] {sel}: {sa} vs {sb}")
                if len(hasil) > 40:
                    return hasil
    return hasil


def uji(nama, path, tok):
    sf, tf, df, bf = unduh(FLASK, path, tok)
    sr, tr, dr, br = unduh(RUST, path, tok)
    print(f"== {nama}")
    print(f"   status {sf} vs {sr} | type {tf == tr} | disposition {df} vs {dr}")
    if sf != 200 or sr != 200:
        return sf == sr == 200
    wa = openpyxl.load_workbook(io.BytesIO(bf))
    wb_ = openpyxl.load_workbook(io.BytesIO(br))
    ha, hb = ringkas(wa), ringkas(wb_)
    d = beda(ha, hb)
    if d:
        for line in d:
            print("   BEDA", line)
    else:
        print(f"   sama: {len(ha['sheets'])} sheet")
    return not d and df == dr and tf == tr


def main():
    tok = token("viewer")
    semua = True
    kasus = [
        ("klaim semua", "/api/penarikan/klaim/export"),
        ("klaim blok", "/api/penarikan/klaim/export?kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("klaim cari", "/api/penarikan/klaim/export?q=" + urllib.parse.quote("BC")),
        ("klaim diameter", "/api/penarikan/klaim/export?diameter=" + urllib.parse.quote("30-39 cm,20-29 cm")),
        ("klaim kosong", "/api/penarikan/klaim/export?q=TIDAK-ADA-XYZ"),
        ("rekap semua", "/api/penarikan/rekap-pengukuran/download"),
        ("rekap periode", "/api/penarikan/rekap-pengukuran/download?periode=2026-07"),
        ("rekap blok", "/api/penarikan/rekap-pengukuran/download?kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("rekap petak", "/api/penarikan/rekap-pengukuran/download?petak=C29A,C29B&tgl_dari=2026-01-01&tgl_ke=2026-12-31"),
        ("rekap petugas tak ada", "/api/penarikan/rekap-pengukuran/download?periode=2026-07&ttd_dibuat_id=999999&ttd_diperiksa_id=999998"),
        ("rekap kosong", "/api/penarikan/rekap-pengukuran/download?periode=TIDAK-ADA"),
        ("neraca semua", "/api/penarikan/neraca/download"),
        ("neraca 2025", "/api/penarikan/neraca/download?tahun=2025"),
        ("neraca 2026", "/api/penarikan/neraca/download?tahun=2026"),
        ("neraca blok", "/api/penarikan/neraca/download?kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("neraca petak", "/api/penarikan/neraca/download?petak=AAB43A,AAB43B"),
        ("neraca status", "/api/penarikan/neraca/download?tahun=2025&status=data%20kurang"),
        ("neraca status ok", "/api/penarikan/neraca/download?status=OK"),
        ("neraca kosong", "/api/penarikan/neraca/download?petak=TIDAK-ADA"),
        ("belum klaim semua", "/api/penarikan/rekap-pengukuran/belum-klaim"),
        ("belum klaim 2025", "/api/penarikan/rekap-pengukuran/belum-klaim?tahun=2025"),
        ("belum klaim blok", "/api/penarikan/rekap-pengukuran/belum-klaim?kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("belum klaim petak", "/api/penarikan/rekap-pengukuran/belum-klaim?petak=AAB43A,AAB43B"),
        ("belum klaim diameter", "/api/penarikan/rekap-pengukuran/belum-klaim?diameter=" + urllib.parse.quote("30-39 cm,60 cm Up") + "&tahun=2026"),
        ("belum klaim kosong", "/api/penarikan/rekap-pengukuran/belum-klaim?petak=TIDAK-ADA"),
        ("ukur semua", "/api/pengukuran/export"),
        ("ukur blok", "/api/pengukuran/export?blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("ukur kelompok", "/api/pengukuran/export?kelompok=Meranti&kel_diam=" + urllib.parse.quote("30-39 cm")),
        ("ukur tanggal", "/api/pengukuran/export?tgl_dari=2026-01-01&tgl_sampai=2026-06-30"),
        ("ukur tpn kosong", "/api/pengukuran/export?tpn=-&blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("ukur cari", "/api/pengukuran/export?q=C29A&kontraktor=" + urllib.parse.quote("PT Esindo Rizky Buana")),
        ("ukur kosong", "/api/pengukuran/export?q=TIDAK-ADA-XYZ"),
        ("templat penarikan", "/api/penarikan/template"),
        ("templat tidak diukur", "/api/penarikan/tidak-diukur/template"),
        ("templat pengukuran", "/api/pengukuran/template"),
        ("harian semua", "/api/laporan-harian/download?tgl_dari=2025-01-01&tgl_ke=2026-12-31"),
        ("harian blok", "/api/laporan-harian/download?tgl_dari=2025-11-01&tgl_ke=2025-11-30&kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT-CO 2025")),
        ("harian kosong", "/api/laporan-harian/download?tgl_dari=1990-01-01&tgl_ke=1990-01-31"),
        ("harian catatan", "/api/laporan-harian/download?tgl_dari=2026-12-01&tgl_ke=2026-12-31"),
    ]
    for nama, path in kasus:
        semua &= uji(nama, path, tok)
    print("\nSEMUA SAMA" if semua else "\nADA BEDA")
    sys.exit(0 if semua else 1)


if __name__ == "__main__":
    main()

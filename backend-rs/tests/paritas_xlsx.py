import os
"""Paritas unduhan Excel: Flask (5000) vs Rust (5001) dibandingkan per sel, bukan per byte.

Dibandingkan: nama sheet, ukuran pakai, sel gabung, rumus/nilai, format angka, font, isi latar,
lebar kolom, tinggi baris, freeze panes, area dan judul cetak, orientasi, kertas, fit, margin,
jumlah gambar. Jendela waktu (tanggal "Dicetak") disamakan karena kedua jalur dipanggil hari sama.

Pemakaian:  python tests/paritas_xlsx.py  (dari folder backend-rs)
"""
import io
import sys
import urllib.error
import urllib.parse
import urllib.request

import openpyxl

sys.path.insert(0, "tests")
from paritas import FLASK, RUST, token  # noqa: E402

BULAN = None  # tidak dipakai; kolom tanggal memakai hari ini untuk kedua jalur


def unduh(base, path, tok):
    req = urllib.request.Request(base + path, headers={"Authorization": f"Bearer {tok}"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.headers.get("Content-Type"), r.headers.get("Content-Disposition"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type"), None, e.read()


ABAIKAN_GAYA = os.environ.get("ABAIKAN_GAYA") == "1"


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
        d["grafik"] = len(ws._charts)
        # lebar per kolom (rentang min..max dibuka), tinggi per baris; konversi piksel Excel
        # menggeser nilai rust_xlsxwriter sekitar 0,7 karakter dan 0,25 pt: dibulatkan ke 1 desimal
        lebar = {}
        for c, dim in ws.column_dimensions.items():
            for i in range(dim.min or 1, (dim.max or dim.min or 1) + 1):
                lebar[i] = round(dim.width or 0, 3)
        d["lebar"] = lebar
        # tinggi 15 pt = bawaan lembar: rust_xlsxwriter tidak menuliskannya, jadi tak dibandingkan
        d["tinggi"] = {r: round(dim.height or 0, 3) for r, dim in ws.row_dimensions.items()
                       if dim.height and abs(dim.height - 15.0) > 0.01}
        sel = {}
        for row in ws.iter_rows():
            for c in row:
                if c.value is None and (ABAIKAN_GAYA or not (c.fill and c.fill.fgColor and c.fill.fill_type)):
                    continue
                f = c.font
                # alpha ARGB diabaikan: 00FFF2CC dan FFFFF2CC warna yang sama
                fill = None
                if c.fill and c.fill.fill_type == "solid":
                    w = c.fill.fgColor
                    # warna tema/indeks tidak punya teks RGB
                    fill = w.rgb[-6:] if isinstance(w.rgb, str) else ("tema", w.theme, round(w.tint or 0, 4), w.indexed)
                sel[c.coordinate] = {
                    "v": None if c.value == "" else c.value,
                    "fmt": c.number_format,
                    # ABAIKAN_GAYA=1: bandingkan isi/merge/tata letak saja (laporan yang digayakan ulang)
                    "font": None if ABAIKAN_GAYA else (f.name, f.sz, bool(f.b)),
                    "fill": None if ABAIKAN_GAYA else fill,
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
                # konversi piksel Excel: lebar bergeser ≤0,8 karakter, tinggi ≤0,4 pt (1 piksel = 0,75 pt)
                toleransi = 0.8 if kunci == "lebar" else 0.4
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


def nama_berkas_docx(disposisi):
    return bool(disposisi) and ".docx" in str(disposisi).lower()


def teks_docx(blob):
    """Teks tiap paragraf (w:p) pada document.xml, dengan penanda tab/baris, untuk perbandingan isi Word."""
    import re, zipfile
    xml = zipfile.ZipFile(io.BytesIO(blob)).read("word/document.xml").decode("utf-8")
    out = []
    for p in re.findall(r"<w:p[ >].*?</w:p>|<w:p/>", xml, flags=re.S):
        bagian = re.findall(r"<w:t[^>]*>([^<]*)</w:t>|(<w:tab/>)|(<w:br[^>]*/>)", p)
        # <w:t></w:t> kosong (a == "") bukan baris baru: hanya w:tab / w:br yang jadi \t / \n
        out.append("".join("\t" if b else ("\n" if c else a) for a, b, c in bagian))
    return out


def uji(nama, path, tok):
    sf, tf, df, bf = unduh(FLASK, path, tok)
    sr, tr, dr, br = unduh(RUST, path, tok)
    print(f"== {nama}")
    print(f"   status {sf} vs {sr} | type {tf == tr} | disposition {df} vs {dr}")
    if sf != 200 or sr != 200:
        return sf == sr and sf in (200, 400, 404)
    if nama_berkas_docx(df):
        ta, tb = teks_docx(bf), teks_docx(br)
        if ta == tb:
            print(f"   sama: docx {len(ta)} paragraf")
            return df == dr and tf == tr
        for i, (x, y) in enumerate(zip(ta, tb)):
            if x != y:
                print(f"   BEDA paragraf {i}: {x!r} vs {y!r}")
        if len(ta) != len(tb):
            print(f"   BEDA jumlah paragraf {len(ta)} vs {len(tb)}")
        return False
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


def uji_industri():
    """Unduhan Portal Industri (butuh akun industri/superadmin). Data panjang dibuat sementara di DB uji."""
    import psycopg2
    from paritas_tulis import URL  # menolak jalan bila bukan DB uji lokal
    tok = token("superadmin")
    q = urllib.parse.quote
    c = psycopg2.connect(URL)
    c.autocommit = True
    cur = c.cursor()
    # 1) penggunaan kayu bulat: 45 baris (dua kolom) dan 90 baris (dua halaman) pada tanggal sementara
    cur.execute("SELECT 1 FROM t_produksi WHERE tanggal IN ('2026-11-15','2026-11-16')")
    assert cur.fetchone() is None, "tanggal sementara sudah terpakai"
    ids = []
    for tgl, n in (("2026-11-15", 45), ("2026-11-16", 90)):
        cur.execute("INSERT INTO t_produksi (industri_nama, jenis_produksi, tanggal, keterangan, kode_tpk) "
                    "VALUES ('IUI PT. ITCI Kartika Utama','gergajian',%s,'UJXL','TPK-IND-KM41') RETURNING id", (tgl,))
        pid = cur.fetchone()[0]
        ids.append(pid)
        for i in range(n):
            cur.execute("INSERT INTO t_produksi_bahan (produksi_id, industri_nama, id_kayu, is_bucking, kelompok_jenis, volume_m3, no_skshhk) "
                        "VALUES (%s,'IUI PT. ITCI Kartika Utama',%s,FALSE,'Meranti',%s,'UJXL')", (pid, f"UJXL{tgl[-2:]}{i:03d}", 0.5 + i / 100))
    # 2) SKSHHK panjang: gabungkan tiga SKSHHK nyata (17+17+24 = 58 batang) lalu kembalikan
    cur.execute("SELECT id, no_skshhk FROM t_penjualan WHERE no_skshhk IN ('KB.C.6477727','KB.C.6836349')")
    asli = cur.fetchall()
    cur.execute("UPDATE t_penjualan SET no_skshhk='KB.C.7640551' WHERE no_skshhk IN ('KB.C.6477727','KB.C.6836349')")
    ok = True
    try:
        kasus = [
            ("industri dkb", "/api/industri/skshhk/KB.C.6477710/download"),
            ("industri dkb besar", "/api/industri/skshhk/KB.C.7640551/download"),
            ("industri templat gergajian", "/api/industri/produksi/template-hasil?jenis=gergajian"),
            ("industri templat chipper", "/api/industri/produksi/template-hasil?jenis=chipper"),
            ("industri templat serpih", "/api/industri/produksi/template-hasil?jenis=serpih"),
            ("industri templat bawaan", "/api/industri/produksi/template-hasil"),
            ("industri dkds", "/api/industri/dkds/2/download"),
            ("industri lmko", "/api/industri/mutasi-olahan/download?tahun=2026&bulan=8"),
            ("industri lmko kosong", "/api/industri/mutasi-olahan/download?tahun=2030&bulan=1"),
            ("industri lmko tpko", "/api/industri/mutasi-olahan/download?tahun=2026&bulan=1&tpk=TPKO-KM1"),
            ("industri lmko dasar", "/api/industri/mutasi-olahan/download?tahun=2026&bulan=99"),
            ("industri kb satu", "/api/industri/penggunaan-kb/download?tanggal=2026-07-09"),
            ("industri kb satu ttd", "/api/industri/penggunaan-kb/download?tanggal=2026-04-03&ttd_id=5"),
            ("industri kb kosong", "/api/industri/penggunaan-kb/download?tanggal=2026-01-01"),
            ("industri kb tpk", "/api/industri/penggunaan-kb/download?tanggal=2026-08-12&tpk=TPK-IND-KM41"),
            ("industri kb dua kolom", "/api/industri/penggunaan-kb/download?tanggal=2026-11-15"),
            ("industri kb dua halaman", "/api/industri/penggunaan-kb/download?tanggal=2026-11-16&ttd_id=7"),
            ("industri terima", "/api/industri/kayu-diterima/download?no_skshhk=KB.C.6477710"),
            ("industri terima tersimpan", "/api/industri/kayu-diterima/download?no_skshhk=KB.C.7203854"),
            ("industri terima param", "/api/industri/kayu-diterima/download?no_skshhk=KB.C.6988775&lokasi=" + q("Gudang A")
             + "&nomor=" + q("01/UJI") + "&tanggal=2026-05-05&pengirim=" + q("PT Uji") + "&staff=" + q("Budi")
             + "&jabatan_staff=Mandor&staff_id=3&ttd_id=5"),
            ("industri terima panjang", "/api/industri/kayu-diterima/download?no_skshhk=KB.C.7640551"),
        ]
        for nama, path in kasus:
            ok &= uji(nama, path, tok)
    finally:
        for i, n in asli:
            cur.execute("UPDATE t_penjualan SET no_skshhk=%s WHERE id=%s", (n, i))
        cur.execute("DELETE FROM t_produksi WHERE id = ANY(%s)", (ids,))
    return ok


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
        ("bucking templat", "/api/bucking/template"),
        ("bucking ekspor semua", "/api/bucking/export"),
        ("bucking ekspor status", "/api/bucking/export?status=AKTIF"),
        ("bucking ekspor terjual", "/api/bucking/export?status=TERJUAL&tgl_dari=2026-01-01&tgl_sampai=2026-12-31"),
        ("bucking ekspor cari", "/api/bucking/export?q=C503"),
        ("bucking ekspor induk", "/api/bucking/export?induk=C503"),
        ("bucking ekspor blok", "/api/bucking/export?blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2025")),
        ("bucking ekspor kosong", "/api/bucking/export?q=TIDAK-ADA-XYZ"),
        ("bap penarikan semua", "/api/penarikan/bap-excel"),
        ("jual templat", "/api/penjualan/template"),
        ("bulanan okt", "/api/laporan/rekap-bulanan/download?tahun=2026&bulan=10"),
        ("bulanan mei ttd", "/api/laporan/rekap-bulanan/download?tahun=2026&bulan=5&ttd_id=1"),
        ("bulanan des 25", "/api/laporan/rekap-bulanan/download?tahun=2025&bulan=12"),
        ("bulanan kosong", "/api/laporan/rekap-bulanan/download?tahun=1999&bulan=2"),
        ("bulanan salah", "/api/laporan/rekap-bulanan/download?bulan=13"),
        ("rekap jual okt", "/api/laporan/rekap-penjualan/download?tgl_dari=2026-10-01&tgl_ke=2026-10-31"),
        ("rekap jual ttd", "/api/laporan/rekap-penjualan/download?tgl_dari=2026-09-01&tgl_ke=2026-10-31&ttd_ganisph_id=3&ttd_kasie_id=4"),
        ("rekap jual pembeli", "/api/laporan/rekap-penjualan/download?tgl_dari=2026-01-01&tgl_ke=2026-12-31&pembeli=PT.%20Lubrisindo%20Jaya%20Gemilang"),
        ("rekap jual satu hari", "/api/laporan/rekap-penjualan/download?tgl_dari=2026-10-20&tgl_ke=2026-10-20"),
        ("rekap jual kosong", "/api/laporan/rekap-penjualan/download?tgl_dari=1999-01-01&tgl_ke=1999-01-31"),
        ("rekap jual tanpa tgl", "/api/laporan/rekap-penjualan/download"),
        ("rekap jual tgl salah", "/api/laporan/rekap-penjualan/download?tgl_dari=abc&tgl_ke=2026-01-01"),
        ("surat lmkb mei", "/api/laporan/lmkb/surat-download?tahun=2026&bulan=5"),
        ("surat lmkb feb ttd", "/api/laporan/lmkb/surat-download?tahun=2028&bulan=2&ttd_manager_id=1&ttd_kasie_id=4"),
        ("surat lmkb salah", "/api/laporan/lmkb/surat-download?bulan=13"),
        ("bap bastk 423", "/api/laporan/bap/423-BA-27102026/download"),
        ("bap bastk 416", "/api/laporan/bap/416-BA-27102026/download"),
        ("bap bapb 423", "/api/laporan/bap/423-BA-27102026/bapb"),
        ("bap bapb 419", "/api/laporan/bap/419-BA-27102026/bapb"),
        ("bap bastk none", "/api/laporan/bap/tidak-ada/download"),
        ("bap lampiran 423", "/api/laporan/bap/423-BA-27102026/lampiran"),
        ("bap lampiran 416", "/api/laporan/bap/416-BA-27102026/lampiran"),
        ("bap lampiran 419", "/api/laporan/bap/419-BA-27102026/lampiran"),
        ("bap lampiran none", "/api/laporan/bap/tidak-ada/lampiran"),
        ("rekap mutasi okt", "/api/laporan/lmkb/rekap-download?tahun=2026&bulan=10"),
        ("rekap mutasi okt ttd", "/api/laporan/lmkb/rekap-download?tahun=2026&bulan=10&ttd_ganisph_id=3&ttd_kasie_id=4"),
        ("rekap mutasi mei", "/api/laporan/lmkb/rekap-download?tahun=2026&bulan=5"),
        ("rekap mutasi nov 25", "/api/laporan/lmkb/rekap-download?tahun=2025&bulan=11&ttd_ganisph_id=2"),
        ("rekap mutasi kosong", "/api/laporan/lmkb/rekap-download?tahun=1999&bulan=3"),
        ("rekap mutasi salah", "/api/laporan/lmkb/rekap-download?bulan=0"),
        ("lmkb km88 mei", "/api/laporan/lmkb/download?tahun=2026&bulan=5&tpk=TPK-HTN-KM88"),
        ("lmkb km88 okt ttd", "/api/laporan/lmkb/download?tahun=2026&bulan=10&tpk=TPK-HTN-KM88&ttd_ganisph_id=3&ttd_kasie_id=4&no_urut=7"),
        ("lmkb km41", "/api/laporan/lmkb/download?tahun=2025&bulan=11&tpk=TPK-HTN-KM41"),
        ("lmkb antara", "/api/laporan/lmkb/download?tahun=2026&bulan=1&tpk=TPK-ANT-KM0"),
        ("lmkb tpk salah", "/api/laporan/lmkb/download?tahun=2026&bulan=1&tpk=XX"),
        ("lmkb bulan salah", "/api/laporan/lmkb/download?bulan=13"),
        ("sasaran semua", "/api/laporan/sasaran-mutu/excel"),
        ("sasaran 2026", "/api/laporan/sasaran-mutu/excel?tahun=2026"),
        ("sasaran 2025", "/api/laporan/sasaran-mutu/excel?tahun=2025"),
        ("sasaran kosong", "/api/laporan/sasaran-mutu/excel?tahun=1999"),
        ("sipashut tahun ini", "/api/laporan/sipashut/download"),
        ("sipashut 2026 mei", "/api/laporan/sipashut/download?tahun=2026&bulan=5"),
        ("sipashut 2025", "/api/laporan/sipashut/download?tahun=2025"),
        ("sipashut 2025 des", "/api/laporan/sipashut/download?tahun=2025&bulan=12"),
        ("sipashut kosong", "/api/laporan/sipashut/download?tahun=1999"),
        ("sipashut bulan salah", "/api/laporan/sipashut/download?bulan=13"),
        ("pemanenan semua", "/api/laporan/pemanenan/download"),
        ("pemanenan tahun", "/api/laporan/pemanenan/download?tahun=2026"),
        ("pemanenan bulan", "/api/laporan/pemanenan/download?tahun=2026&bulan=10"),
        ("pemanenan kosong", "/api/laporan/pemanenan/download?tahun=1999&bulan=1"),
        ("nominal semua", "/api/laporan/nominal-penjualan/download"),
        ("nominal tahun", "/api/laporan/nominal-penjualan/download?tahun=2026"),
        ("nominal bulan", "/api/laporan/nominal-penjualan/download?tahun=2026&bulan=10"),
        ("nominal kosong", "/api/laporan/nominal-penjualan/download?tahun=1999"),
        ("realisasi default", "/api/laporan/realisasi-petak/download"),
        ("realisasi 2026", "/api/laporan/realisasi-petak/download?tahun=2026&bulan=10"),
        ("realisasi 2025", "/api/laporan/realisasi-petak/download?tahun=2025&bulan=1"),
        ("realisasi kosong", "/api/laporan/realisasi-petak/download?tahun=1999"),
        ("trend 12 minggu", "/api/dashboard/trend-jual-mingguan/download"),
        ("trend 26 minggu", "/api/dashboard/trend-jual-mingguan/download?weeks_back=26"),
        ("trend tahun", "/api/dashboard/trend-jual-mingguan/download?tahun=2026"),
        ("trend bulan", "/api/dashboard/trend-jual-mingguan/download?tahun=2026&bulan=10"),
        ("trend bulan saja", "/api/dashboard/trend-jual-mingguan/download?bulan=9&weeks_back=abc"),
        ("trend kosong", "/api/dashboard/trend-jual-mingguan/download?tahun=1999"),
        ("jual dkb sks", "/api/penjualan/daftar-kayu-bulat?no_skshhk=KB.C.7837847"),
        ("jual dkb tanggal", "/api/penjualan/daftar-kayu-bulat?tgl_dari=2026-10-01&tgl_ke=2026-10-31&pembeli=berkah"),
        ("jual dkb tujuan", "/api/penjualan/daftar-kayu-bulat?tujuan=a&tgl_dari=2026-01-01"),
        ("jual dkb kosong", "/api/penjualan/daftar-kayu-bulat?no_skshhk=TIDAK-ADA"),
        ("jual ekspor tanggal", "/api/penjualan/export-excel?tgl_dari=2026-09-01&tgl_ke=2026-10-31"),
        ("jual ekspor pembeli", "/api/penjualan/export-excel?pembeli=lubrisindo&tgl_dari=2026-01-01"),
        ("jual ekspor skshhk", "/api/penjualan/export-excel?skshhk=KB.C.78"),
        ("jual ekspor cari", "/api/penjualan/export-excel?q=A1&tujuan=a"),
        ("jual ekspor kosong", "/api/penjualan/export-excel?q=TIDAK-ADA-XYZ"),
        ("jual rekap sks bulan", "/api/penjualan/rekap-skshhk/export?bulan=2026-10"),
        ("jual rekap sks ttd", "/api/penjualan/rekap-skshhk/export?bulan=2026-10&ttd_ganisph_id=3&ttd_kasie_id=4"),
        ("jual rekap sks customer", "/api/penjualan/rekap-skshhk/export?customer=berkah&kelompok_jenis=RC"),
        ("jual rekap sks lama", "/api/penjualan/rekap_skshhk/export?bulan=2026-09&customer=lubrisindo"),
        ("jual rekap sks semua", "/api/penjualan/rekap-skshhk/export"),
        ("jual rekap sks kosong", "/api/penjualan/rekap-skshhk/export?bulan=1999-01"),
        ("bap penarikan blok", "/api/penarikan/bap-excel?kode_blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2026")),
        ("bap penarikan petak", "/api/penarikan/bap-excel?id_petak=AAB43A"),
        ("bap penarikan tanggal", "/api/penarikan/bap-excel?tgl_dari=2025-01-01&tgl_ke=2026-12-31"),
        ("bap penarikan bulan", "/api/penarikan/bap-excel?bulan=3&tahun=2026"),
        ("lhp ekspor aktif", "/api/lhp/export"),
        ("lhp ekspor semua", "/api/lhp/export?status=semua"),
        ("lhp ekspor terjual", "/api/lhp/export?status=terjual&kelompok=Meranti"),
        ("lhp ekspor blok", "/api/lhp/export?status=semua&blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2025")),
        ("lhp ekspor cari", "/api/lhp/export?status=semua&q=A1&tgl_dari=2025-01-01&tgl_sampai=2026-12-31"),
        ("lhp ekspor kosong", "/api/lhp/export?q=TIDAK-ADA-XYZ"),
        ("lhp stok semua", "/api/lhp/export-stok"),
        ("lhp stok kelompok", "/api/lhp/export-stok?kelompok=RC&kelompok_diameter=" + urllib.parse.quote("30-39 cm,60 cm Up")),
        ("lhp stok blok bulan", "/api/lhp/export-stok?blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2025") + "&bulan=2025-11"),
        ("lhp stok no_lhp", "/api/lhp/export-stok?no_lhp=" + urllib.parse.quote("01/ITCIKU/LHP-KB/THPB.DPd-KUKAR-RKT-2025/2025")),
        ("lhp stok tanggal", "/api/lhp/export-stok?tgl_dari=2025-11-01&tgl_sampai=2026-12-31"),
        ("lhp stok kosong", "/api/lhp/export-stok?no_lhp=TIDAK-ADA"),
        ("lhp templat", "/api/lhp/template"),
        ("lhc templat", "/api/lhc/template"),
        ("stapel templat", "/api/stapel-meter/template"),
        ("tarif templat", "/api/master/tarif-psdh/template"),
        ("tarif templat 2027", "/api/master/tarif-psdh/template?tahun=2027"),
        ("tpn templat", "/api/master/tpn/template"),
        ("renop templat", "/api/master/rencana-operasional/template"),
        ("lhp rekap kontraktor", "/api/lhp/export-rekap-kontraktor"),
        ("lhp rekap kontraktor kelompok", "/api/lhp/export-rekap-kontraktor?kelompok=RC&kelompok_diameter=" + urllib.parse.quote("30-39 cm,60 cm Up")),
        ("lhp rekap kontraktor blok", "/api/lhp/export-rekap-kontraktor?blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2025") + "&tgl_dari=2025-01-01&tgl_sampai=2026-12-31"),
        ("lhp rekap kontraktor kosong", "/api/lhp/export-rekap-kontraktor?no_lhp=TIDAK-ADA"),
        ("lhp rekap daftar", "/api/lhp/export-rekap-daftar"),
        ("lhp rekap daftar aktif", "/api/lhp/export-rekap-daftar?status=aktif"),
        ("lhp rekap daftar blok", "/api/lhp/export-rekap-daftar?blok=" + urllib.parse.quote("THPB-KUKAR-RKT 2025")),
        ("lhp rekap daftar bulan", "/api/lhp/export-rekap-daftar?bulan=2025-11"),
        ("lhp rekap daftar tanggal", "/api/lhp/export-rekap-daftar?tgl_dari=2025-11-01&tgl_sampai=2025-12-31&ttd_ganisph_id=5&ttd_kasie_id=4"),
        ("lhp rekap daftar no lhp", "/api/lhp/export-rekap-daftar?no_lhp=" + urllib.parse.quote("01/ITCIKU/LHP-KB/THPB.DPd-KUKAR-RKT-2025/2025")),
        ("lhp rekap daftar kosong", "/api/lhp/export-rekap-daftar?no_lhp=TIDAK-ADA"),
    ]
    import os
    hanya = os.environ.get("HANYA", "").lower()
    if hanya:
        for nama, path in kasus:
            if hanya in nama.lower():
                semua &= uji(nama, path, tok)
        print("SEMUA SAMA" if semua else "ADA BEDA")
        sys.exit(0 if semua else 1)
    for nama, path in kasus:
        semua &= uji(nama, path, tok)
    tok_super = token("superadmin")
    for nama, path in [
        ("audit semua", "/api/audit/export"),
        ("audit filter", "/api/audit/export?tabel=t_lhp_batang&aksi=UPDATE&q=A1"),
        ("audit tanggal", "/api/audit/export?tgl_dari=2026-01-01&tgl_sampai=2026-12-31&aksi=INSERT"),
        ("audit kosong", "/api/audit/export?q=TIDAK-ADA-XYZ-123"),
    ]:
        semua &= uji(nama, path, tok_super)
    semua &= uji_industri()
    print("\nSEMUA SAMA" if semua else "\nADA BEDA")
    sys.exit(0 if semua else 1)


if __name__ == "__main__":
    main()

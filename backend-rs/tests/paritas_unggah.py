"""Paritas unggah Excel: berkas yang sama dikirim ke Flask (5000) dan Rust (5001) di DB uji.

Dibandingkan: status HTTP, JSON jawaban, dan isi tabel target sesudah tiap unggahan (tanpa kolom
id/created_at/updated_at). Tiap server dijalankan dari keadaan bersih: baris uji dihapus dulu.

Pemakaian (dari folder backend-rs):  python tests/paritas_unggah.py
"""
import datetime
import io
import json
import sys
import urllib.error
import urllib.request

import openpyxl
from openpyxl.styles import PatternFill

sys.path.insert(0, "tests")
import paritas_tulis as T  # noqa: E402
from paritas import FLASK, RUST, token  # noqa: E402

JENDELA = ("2026-12-01", "2026-12-31")
BATAS = "----PUHHBATAS7MA31"


def multipart(nama_berkas, isi):
    """Badan multipart/form-data dengan satu field `file` (nama_berkas None = tanpa field file)."""
    bagian = []
    if nama_berkas is not None:
        bagian.append(
            (f'--{BATAS}\r\nContent-Disposition: form-data; name="file"; filename="{nama_berkas}"\r\n'
             "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n").encode()
            + isi + b"\r\n"
        )
    else:
        bagian.append(f'--{BATAS}\r\nContent-Disposition: form-data; name="lain"\r\n\r\nx\r\n'.encode())
    bagian.append(f"--{BATAS}--\r\n".encode())
    return b"".join(bagian)


def kirim(base, jalur, tok, nama_berkas, isi):
    badan = multipart(nama_berkas, isi)
    req = urllib.request.Request(base + jalur, data=badan, method="POST")
    req.add_header("Authorization", f"Bearer {tok}")
    req.add_header("Content-Type", f"multipart/form-data; boundary={BATAS}")
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        b = e.read()
        try:
            return e.code, json.loads(b)
        except ValueError:
            return e.code, "galat server"


def buku(baris, judul=None, nama="Penarikan", gaya_kosong=0, sheet_lain_dulu=False):
    wb = openpyxl.Workbook()
    ws = wb.active
    if sheet_lain_dulu:
        ws.title = "Lain"
        ws.append(["x"])
        ws = wb.create_sheet(nama)
    else:
        ws.title = nama
    if judul is not None:
        ws.append(judul)
    for b in baris:
        ws.append(b)
    n = ws.max_row
    for r in range(n + 1, n + 1 + gaya_kosong):
        for c in range(1, 4):
            ws.cell(r, c).fill = PatternFill("solid", fgColor="E8F8F6")
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


# ── skenario unggah penarikan ───────────────────────────────────────────────────────────────
JUDUL = ["Petak", "Tanggal Tebang", "Tebangan (Pohon)", "Tanggal Penarikan", "Penarikan (Pohon)", "No. BAP", "Kontraktor", "Keterangan"]
D = datetime.datetime


def skenario_penarikan():
    return [
        ("tanpa field file", "/api/penarikan/upload", None, None, "operator"),
        ("bukan xlsx", "/api/penarikan/upload", "x.xlsx", b"ini bukan excel", "operator"),
        ("kolom wajib hilang", "/api/penarikan/upload", "x.xlsx",
         buku([["a", "b"]], judul=["Tanggal Tebang", "No. BAP"]), "operator"),
        ("oleh viewer", "/api/penarikan/upload", "x.xlsx", buku([["AAB42A", None, None, "2026-12-05"]], judul=JUDUL), "viewer"),
        ("baru", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42A", D(2026, 12, 1), 10, "2026-12-05", 8, "BAP/1", "KTR-001", "ujup a"],
            [" aab42b ", None, "12", D(2026, 12, 6), 7.9, None, "", "ujup b"],
            ["AAB43B", None, None, "2026-12-07", None, "  BAP 3  ", None, None],
        ], judul=JUDUL), "operator"),
        ("perbarui", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42A", None, 99, "2026-12-05", 88, "BAP/9", "KTR-002", "ujup a2"],
            ["AAB43B", None, None, "2026-12-07", 3, None, None, "ujup c"],
            ["AAB43C", None, None, "2026-12-08", 3, None, None, "ujup d"],
        ], judul=JUDUL), "operator"),
        ("petak tak ada", "/api/penarikan/upload", "x.xlsx", buku([["ZZZ99", None, None, "2026-12-09", 1, None, None, "ujup e"]], judul=JUDUL), "operator"),
        ("baris contoh", "/api/penarikan/upload", "x.xlsx", buku([["AAB43A", None, None, "2026-12-09", 1, None, None, "Contoh, hapus baris ini"]], judul=JUDUL), "operator"),
        ("kontraktor tak dikenal", "/api/penarikan/upload", "x.xlsx", buku([["AAB44", None, None, "2026-12-10", 1, None, "KONTRAKTOR-ASING", "ujup f"]], judul=JUDUL), "operator"),
        ("format tanggal", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42A", "01-12-2026", None, "11-12-2026", 1, None, None, "ujup g1"],
            ["AAB42B", "2026/12/02", None, "12/12/2026", 1, None, None, "ujup g2"],
            ["AAB43B", None, None, "2026/12/13", 1, None, None, "ujup g3"],
            ["AAB43C", None, None, "2026-12-14 10:30:00", 1, None, None, "ujup g4"],
            ["AAB44", None, None, "5-12-2026", 1, None, None, "ujup g5"],
            ["AAB42A", None, None, "31-02-2026", 1, None, None, "ujup g6"],
            ["AAB42A", None, None, "bukan tanggal", 1, None, None, "ujup g7"],
            ["AAB42A", None, None, 46000, 1, None, None, "ujup g8"],
            ["AAB42A", None, None, True, 1, None, None, "ujup g9"],
        ], judul=JUDUL), "operator"),
        ("angka aneh", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42A", None, "abc", "2026-12-15", "7.9", None, None, "ujup h1"],
            ["AAB42B", None, True, "2026-12-15", " 5 ", None, None, "ujup h2"],
            ["AAB43B", None, "1e2", "2026-12-15", 0, None, None, "ujup h3"],
            ["AAB43C", None, 3000000000, "2026-12-15", None, None, None, "ujup h4"],
            [5, None, None, "2026-12-15", 1, None, None, "ujup h5"],
        ], judul=JUDUL), "operator"),
        ("baris kosong bergaya", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42A", None, None, "2026-12-16", 1, None, None, "ujup i"],
            [None, None, None, None, None, None, None, None],
        ], judul=JUDUL, gaya_kosong=5), "operator"),
        ("sheet Penarikan di urutan kedua", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB42B", None, None, "2026-12-17", 4, None, None, "ujup j"]], judul=JUDUL, sheet_lain_dulu=True), "operator"),
        ("sheet tanpa nama Penarikan", "/api/penarikan/upload", "x.xlsx", buku([
            ["AAB43B", None, None, "2026-12-18", 4, None, None, "ujup k"]], judul=JUDUL, nama="Sheet1"), "operator"),
        ("judul kunci dan acak", "/api/penarikan/upload", "x.xlsx", buku([
            ["2026-12-19", "AAB43C", 6, "ujup l"]], judul=["tanggal", "ID_PETAK", "jumlah_pohon", "KETERANGAN"]), "operator"),
        ("hanya judul", "/api/penarikan/upload", "x.xlsx", buku([], judul=JUDUL), "operator"),
        ("sebelas galat", "/api/penarikan/upload", "x.xlsx", buku(
            [["ZZZ%d" % i, None, None, "2026-12-20", 1, None, None, "ujup m"] for i in range(12)], judul=JUDUL), "operator"),
    ]


def isi_penarikan(cur):
    cur.execute("""SELECT id_petak, tanggal::text, kode_blok, tanggal_tebang::text, jumlah_tebangan, jumlah_pohon,
                          luas_ha::text, volume_m3::text, no_bap, kode_kontraktor, keterangan, created_by
                   FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s ORDER BY tanggal, id_petak, keterangan""", JENDELA)
    return [list(r) for r in cur.fetchall()]


def bersih_penarikan(c):
    c.cursor().execute("DELETE FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s", JENDELA)


# ── skenario unggah kayu tidak diukur ───────────────────────────────────────────────────────
JUDUL_TDK = ["Tanggal", "Petak", "Jenis", "Jumlah (Pohon)", "Keterangan"]
JALUR_TDK = "/api/penarikan/tidak-diukur/upload"
NAMA_TDK = "Tidak Diukur"


def skenario_tdk():
    def b(baris, **kw):
        kw.setdefault("judul", JUDUL_TDK)
        kw.setdefault("nama", NAMA_TDK)
        return buku(baris, **kw)

    return [
        ("tdk tanpa field file", JALUR_TDK, None, None, "operator"),
        ("tdk bukan xlsx", JALUR_TDK, "x.xlsx", b"ini bukan excel", "operator"),
        ("tdk kolom wajib hilang", JALUR_TDK, "x.xlsx", b([["a", "b"]], judul=["Jenis", "Keterangan"]), "operator"),
        ("tdk oleh viewer", JALUR_TDK, "x.xlsx", b([["2026-12-05", "AAB42A"]]), "viewer"),
        ("tdk baru", JALUR_TDK, "x.xlsx", b([
            ["2026-12-05", "AAB42A", "Meranti Merah", 12, "ujup a"],
            [D(2026, 12, 5), " aab42b ", "", "7", "ujup b"],
            ["2026-12-06", "ZZZ99", "Bengkok", "abc", "ujup c"],
            ["2026-12-06", "AAB43B", None, None, None],
            ["2026-12-06", "AAB43C", "  gubal  ", 3.9, "  "],
        ]), "operator"),
        ("tdk perbarui", JALUR_TDK, "x.xlsx", b([
            ["2026-12-05", "AAB42A", "meranti merah", 99, "ujup a2"],
            ["2026-12-05", "aab42b", None, 5, "ujup b2"],
            ["2026-12-06", "AAB43B", "", 8, "ujup d"],
            ["2026-12-06", "AAB43C", "GUBAL", 1, "ujup e"],
            ["2026-12-06", "AAB43C", "Banir", 2, "ujup f"],
        ]), "operator"),
        ("tdk baris contoh", JALUR_TDK, "x.xlsx", b([["2026-12-09", "AAB43A", "Meranti Merah", 1, "Contoh, hapus baris ini"]]), "operator"),
        ("tdk format tanggal", JALUR_TDK, "x.xlsx", b([
            ["11-12-2026", "AAB42A", "g1", 1, "ujup g1"],
            ["12/12/2026", "AAB42B", "g2", 1, "ujup g2"],
            ["2026/12/13", "AAB43B", "g3", 1, "ujup g3"],
            ["2026-12-14 10:30:00", "AAB43C", "g4", 1, "ujup g4"],
            ["5-12-2026", "AAB44", "g5", 1, "ujup g5"],
            ["31-02-2026", "AAB42A", "g6", 1, "ujup g6"],
            ["bukan tanggal", "AAB42A", "g7", 1, "ujup g7"],
            [46000, "AAB42A", "g8", 1, "ujup g8"],
            [True, "AAB42A", "g9", 1, "ujup g9"],
        ]), "operator"),
        ("tdk angka aneh", JALUR_TDK, "x.xlsx", b([
            ["2026-12-15", "AAB42A", "h1", 7.9, "ujup h1"],
            ["2026-12-15", "AAB42B", "h2", True, "ujup h2"],
            ["2026-12-15", "AAB43B", "h3", "1e2", "ujup h3"],
            ["2026-12-15", "AAB43C", "h4", 3000000000, "ujup h4"],
            ["2026-12-15", "AAB44", "h5", None, "ujup h5"],
            ["2026-12-15", 5, "h6", -4, "ujup h6"],
        ]), "operator"),
        ("tdk baris kosong bergaya", JALUR_TDK, "x.xlsx", b([
            ["2026-12-16", "AAB42A", "i", 1, "ujup i"], [None, None, None, None, None]], gaya_kosong=5), "operator"),
        ("tdk sheet di urutan kedua", JALUR_TDK, "x.xlsx", b([["2026-12-17", "AAB42B", "j", 4, "ujup j"]], sheet_lain_dulu=True), "operator"),
        ("tdk sheet tanpa nama", JALUR_TDK, "x.xlsx", b([["2026-12-18", "AAB43B", "k", 4, "ujup k"]], nama="Sheet1"), "operator"),
        ("tdk judul kunci dan acak", JALUR_TDK, "x.xlsx", b([["AAB43C", "2026-12-19", 6, "ujup l"]],
                                                          judul=["ID_PETAK", "tanggal", "jumlah", "KETERANGAN"]), "operator"),
        ("tdk hanya judul", JALUR_TDK, "x.xlsx", b([]), "operator"),
        ("tdk sebelas galat", JALUR_TDK, "x.xlsx", b(
            [["2026-12-20", "AAB42A", "m%d" % i, 3000000000, "ujup m"] for i in range(12)]), "operator"),
    ]


def isi_tdk(cur):
    cur.execute("""SELECT tanggal::text, kode_blok, id_petak, jenis, jumlah, keterangan, created_by
                   FROM t_tidak_diukur WHERE tanggal BETWEEN %s AND %s ORDER BY tanggal, id_petak, jenis, keterangan""", JENDELA)
    return [list(r) for r in cur.fetchall()]


def bersih_tdk(c):
    c.cursor().execute("DELETE FROM t_tidak_diukur WHERE tanggal BETWEEN %s AND %s", JENDELA)




# ── skenario unggah pengukuran ──────────────────────────────────────────────────────────────
JALUR_PG = "/api/pengukuran/upload"
JUDUL_PG = ["ID Batang", "Tanggal Pengukuran", "Blok RKT", "Petak", "TPn", "Jenis", "ID Barcode", "Nomor Pohon", "Panjang (m)",
            "Diameter Pangkal (cm)", "Diameter Ujung (cm)", "Diameter Rata-Rata (cm)", "Volume (m³)", "Keterangan",
            "Kontraktor", "GR (m³)", "Persen GR (%)", "Volume GR (m³)"]


def pohon_lhc(n=40):
    """Pohon LHC yang barcode-nya belum dipakai di pengukuran; satu per jenis lebih dulu."""
    cur = T.db().cursor()
    cur.execute("""SELECT TRIM(l.id_barcode), TRIM(COALESCE(l.kode_blok,'')), TRIM(COALESCE(l.id_petak,'')),
                          COALESCE(l.no_pohon::text,''), TRIM(COALESCE(l.jenis,''))
                   FROM t_lhc l
                   WHERE l.id_barcode IS NOT NULL AND TRIM(l.id_barcode) <> ''
                     AND TRIM(l.id_barcode) NOT IN (SELECT id_barcode FROM t_lhc_pengukuran WHERE id_barcode IS NOT NULL)
                     AND l.no_pohon IS NOT NULL AND TRIM(COALESCE(l.kode_blok,'')) <> '' AND TRIM(COALESCE(l.id_petak,'')) <> ''
                   ORDER BY l.jenis, l.id_barcode LIMIT 4000""")
    semua = cur.fetchall()
    per_jenis, pilih = {}, []
    for r in semua:
        if r[4] not in per_jenis:
            per_jenis[r[4]] = r
            pilih.append(r)
    for r in semua:
        if len(pilih) >= n:
            break
        if r not in pilih:
            pilih.append(r)
    return pilih[:n]


def baris_pg(i, lhc, **o):
    """Satu baris data valid untuk pohon LHC `lhc`; nilai bisa ditimpa lewat kata kunci kolom."""
    bc, blok, petak, no, jenis = lhc
    d = dict(id=f"UJUK{i:03d}", tgl="2026-12-05", blok=blok, petak=petak, tpn=None, jenis=jenis, bc=bc, no=no,
             p=6.5, dp=48.0, du=44.0, dr=46.0, vol=None, ket=None, ktr=None, gr=None, pct=None, vgr=None)
    d.update(o)
    return [d["id"], d["tgl"], d["blok"], d["petak"], d["tpn"], d["jenis"], d["bc"], d["no"], d["p"], d["dp"], d["du"],
            d["dr"], d["vol"], d["ket"], d["ktr"], d["gr"], d["pct"], d["vgr"]]


def buku_pg(baris, judul=None, atas=0, aktif=None):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Data Pengukuran"
    for _ in range(atas):
        ws.append(["JUDUL DOKUMEN"])
    ws.append(judul if judul is not None else JUDUL_PG)
    for b in baris:
        ws.append(b)
    if aktif is not None:
        wb.create_sheet("Lain")
        wb.worksheets[1].append(["x"])
        wb.active = aktif
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def csv_pg(baris, judul=None, pemisah=";", enc="utf-8", bom=False, kutip=False):
    def sel(v):
        t = "" if v is None else str(v)
        if kutip and (pemisah in t or '"' in t or "\n" in t or kutip == "semua"):
            t = '"' + t.replace('"', '""') + '"'
        return t
    teks = "\r\n".join(pemisah.join(sel(v) for v in b) for b in [judul or JUDUL_PG] + baris) + "\r\n"
    data = teks.encode(enc)
    return (b"\xef\xbb\xbf" + data) if bom else data


def skenario_pg():
    L = pohon_lhc()
    assert len(L) >= 30, "pohon LHC uji kurang"
    ok3 = [baris_pg(1, L[0]), baris_pg(2, L[1], vol="1,25", ket="uji"), baris_pg(3, L[2], gr=0.5, pct=10)]
    lain = lambda n: n + 3  # noqa: E731
    sk = [
        ("pg tanpa field file", JALUR_PG, None, None, "operator"),
        ("pg nama berkas kosong", JALUR_PG, "", b"x", "operator"),
        ("pg ekstensi salah", JALUR_PG, "x.txt", b"x", "operator"),
        ("pg xlsx bukan zip", JALUR_PG, "x.xlsx", b"ini bukan excel", "operator"),
        ("pg xls bukan zip", JALUR_PG, "x.xls", b"ini bukan excel", "operator"),
        ("pg oleh viewer", JALUR_PG, "x.xlsx", buku_pg(ok3), "viewer"),
        ("pg xlsx tanpa header", JALUR_PG, "x.xlsx", buku_pg([["a", "b"]], judul=["foo", "bar"]), "operator"),
        ("pg xlsx hanya header", JALUR_PG, "x.xlsx", buku_pg([]), "operator"),
        ("pg kolom wajib hilang", JALUR_PG, "x.xlsx", buku_pg([[1, 2]], judul=["ID Batang", "Jenis"]), "operator"),
        ("pg csv kosong", JALUR_PG, "x.csv", b"", "operator"),
        ("pg csv baris pertama kosong", JALUR_PG, "x.csv", b"\nID Batang;Jenis\n", "operator"),
        ("pg csv hanya header", JALUR_PG, "x.csv", ("ID Batang;Jenis\n").encode(), "operator"),
        ("pg xlsx valid", JALUR_PG, "x.xlsx", buku_pg(ok3), "operator"),
        ("pg xlsx ulang (id sama)", JALUR_PG, "x.xlsx", buku_pg(ok3), "operator"),
        ("pg barcode dipakai id baru", JALUR_PG, "x.xlsx", buku_pg([baris_pg(4, L[0])]), "operator"),
        ("pg csv titik koma bom", JALUR_PG, "x.csv", csv_pg([baris_pg(10, L[3]), baris_pg(11, L[4], ket="a;b", ktr="PT; Uji")], bom=True, kutip=True), "operator"),
        ("pg csv koma kutip", JALUR_PG, "x.csv", csv_pg([baris_pg(12, L[5], ket='kata "kutip", koma')], pemisah=",", kutip="semua"), "operator"),
        ("pg csv latin1", JALUR_PG, "x.csv", csv_pg([baris_pg(13, L[6], ket="café résumé")], enc="latin-1"), "operator"),
        ("pg csv kolom ekstra", JALUR_PG, "x.csv", (";".join(JUDUL_PG) + "\n" + ";".join(str(v or "") for v in baris_pg(14, L[7])) + ";ekstra\n").encode(), "operator"),
        ("pg csv baris pendek", JALUR_PG, "x.csv", (";".join(JUDUL_PG) + "\n" + ";".join(str(v or "") for v in baris_pg(15, L[8])[:10]) + "\n").encode(), "operator"),
        ("pg header alias", JALUR_PG, "x.xlsx", buku_pg([baris_pg(20, L[9])], judul=[
            "ID_KAYU", "tgl", "blok", "petak", "tpn", "jenis kayu", "barcode", "no pohon", "panjang (m)", "d pangkal", "d ujung",
            "d rata", "vol", "keterangan", "nama kontraktor", "gr", "persen gr", "vol gr"]), "operator"),
        ("pg judul di bawah baris atas", JALUR_PG, "x.xlsx", buku_pg([baris_pg(21, L[10])], atas=3), "operator"),
        ("pg sheet aktif kedua", JALUR_PG, "x.xlsx", buku_pg([baris_pg(22, L[11])], aktif=1), "operator"),
        ("pg validasi per baris", JALUR_PG, "x.xlsx", buku_pg([
            baris_pg(30, L[12]),
            baris_pg(31, L[13], p="abc"),
            baris_pg(32, L[14], du=0),
            baris_pg(33, L[15], dp=30, du=40),
            baris_pg(34, L[16], tgl="bukan tanggal"),
            baris_pg(35, L[17], petak=None),
            baris_pg(36, L[18], p=-2),
            baris_pg(37, L[19], dr="1,5x"),
            [None] * 18,
            baris_pg(38, L[20], tgl=46000),
        ]), "operator"),
        ("pg semua baris invalid", JALUR_PG, "x.xlsx", buku_pg([baris_pg(40, L[21], p="abc"), baris_pg(41, L[22], du=0)]), "operator"),
        ("pg barcode asing batalkan", JALUR_PG, "x.xlsx", buku_pg([baris_pg(50, L[23]), baris_pg(51, L[24], bc="BARCODE-ASING-1"), baris_pg(52, L[25], bc=None)]), "operator"),
        ("pg isian beda dengan LHC", JALUR_PG, "x.xlsx", buku_pg([
            baris_pg(53, L[26], blok="BLOK LAIN"),
            baris_pg(54, L[27], petak=L[27][2] + "9"),
            baris_pg(55, L[28], jenis="Jenis Lain"),
            baris_pg(56, L[29], no="99999"),
            baris_pg(57, L[30]),
        ]), "operator"),
        ("pg anak petak dan nomor pohon setara", JALUR_PG, "x.xlsx", buku_pg([
            baris_pg(60, L[31], petak=L[31][2] + "A"),
            baris_pg(61, L[32], no=f"{L[32][3]}.0"),
            baris_pg(62, L[33], blok=L[33][1].lower(), jenis=L[33][4].upper()),
        ]), "operator"),
        ("pg tpn tak terdaftar", JALUR_PG, "x.xlsx", buku_pg([baris_pg(70, L[34], tpn="TPn-XYZ"), baris_pg(71, L[35], tpn="TPn-ABC")]), "operator"),
        ("pg tpn kode dan nama", JALUR_PG, "x.xlsx", buku_pg([baris_pg(72, L[36], tpn="tpn-01"), baris_pg(73, L[37], tpn=" TPn ")]), "operator"),
        ("pg volume dan gr", JALUR_PG, "x.xlsx", buku_pg([
            baris_pg(80, L[38], vol="abc", gr="0,25", pct=12.5),
            baris_pg(81, L[39], gr=-1, pct="x", vgr="3,3333"),
        ]), "operator"),
        ("pg galat basis data", JALUR_PG, "x.xlsx", buku_pg([baris_pg(90, L[1], bc=L[1][0] + ".01", p=99999999)]), "operator"),
    ]
    return sk


def isi_pg(cur):
    cur.execute("""SELECT id_kayu, id_barcode, tanggal_pengukuran::text, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                          panjang_m::text, diameter_pangkal_cm::text, diameter_ujung_cm::text, diameter_rata_cm::text,
                          volume_m3::text, kelompok_diameter, keterangan, kontraktor, gr::text, pct_gr::text, vol_gr::text, kode_tpn
                   FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJUK%' ORDER BY id_kayu""")
    return [list(r) for r in cur.fetchall()]


def bersih_pg(c):
    c.cursor().execute("DELETE FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJUK%'")


# ── pembaca set ukuran hasil produksi (Portal Industri): tidak menulis ke DB ───────────────────
J_GERGAJIAN = ["No. Po.KO", "Kelompok", "Jenis Kayu", "Tebal (cm)", "Lebar (cm)", "Panjang (m)", "Keping", "Keterangan"]
J_CHIPPER = ["No. Po.KO", "Volume (m3)", "Berat (ton)", "Keterangan"]
BH = "/api/industri/produksi/baca-hasil"


def skenario_baca_hasil():
    return [
        ("tanpa field file", BH, None, None, "superadmin"),
        ("bukan xlsx", BH, "x.xlsx", b"ini bukan excel", "superadmin"),
        ("oleh operator", BH, "x.xlsx", buku([["a"]], judul=J_GERGAJIAN, nama="Set Ukuran"), "operator"),
        ("judul tak dikenal", BH, "x.xlsx", buku([["a", "b"]], judul=["Foo", "Bar"], nama="Set Ukuran"), "superadmin"),
        ("gergajian baik", BH, "x.xlsx", buku([
            ["PO-1", "rimba campuran", "Meranti Merah", 3, 20, 4, 50, "k1"],
            [None, "meranti", None, "5,5", "10", 3.5, "20", None],
            ["PO-2", "KI", "Kayu Indah", " 4 ", 15, 2, 7.9, "k3"],
            [None, None, None, None, None, None, None, "Contoh, hapus baris ini"],
            [None, None, None, None, None, None, None, None],
        ], judul=J_GERGAJIAN, nama="Set Ukuran"), "superadmin"),
        ("gergajian kolom diacak", BH, "x.xlsx", buku([
            [50, 3, 20, "Rimba Campuran", 4]], judul=["keping", "tebal_cm", "LEBAR (CM)", "kelompok", "panjang_m"], nama="Set Ukuran"), "superadmin"),
        ("gergajian salah isi", BH, "x.xlsx", buku([
            ["PO-1", "Meranti", "x", "abc", 20, 4, 50, None],
            ["PO-1", "Meranti", "x", 3, None, 4, 50, None],
            ["PO-1", "Meranti", "x", 3, 20, -4, 50, None],
            ["PO-1", "Meranti", "x", 3, 20, 4, 0, None],
            ["PO-1", "Meranti", "x", 3, 20, 4, 5, "ok"],
        ], judul=J_GERGAJIAN, nama="Set Ukuran"), "superadmin"),
        ("semua salah", BH, "x.xlsx", buku([["PO", "Meranti", "x", "abc", 20, 4, 50, None]], judul=J_GERGAJIAN, nama="Set Ukuran"), "superadmin"),
        ("hanya judul", BH, "x.xlsx", buku([], judul=J_GERGAJIAN, nama="Set Ukuran"), "superadmin"),
        ("chipper baik", BH + "?jenis=chipper", "x.xlsx", buku([
            ["PO-C", 12.5, 8.4, "a"], [None, "3,5", None, None], [None, 2, 0, "b"],
            [None, None, None, "Contoh, hapus baris ini"]], judul=J_CHIPPER, nama="Set Ukuran"), "superadmin"),
        ("serpih salah isi", BH + "?jenis=serpih", "x.xlsx", buku([
            ["PO-C", None, 1, "a"], ["PO-C", "abc", 1, "b"], ["PO-C", -1, 1, "c"], ["PO-C", 0, 1, "d"]], judul=J_CHIPPER, nama="Set Ukuran"), "superadmin"),
        ("jenis tak dikenal", BH + "?jenis=ngawur", "x.xlsx", buku([
            ["PO-1", "Meranti", "x", 3, 20, 4, 50, None]], judul=J_GERGAJIAN, nama="Set Ukuran"), "superadmin"),
        ("sheet bernama lain", BH, "x.xlsx", buku([
            ["PO-1", "Meranti", "x", 3, 20, 4, 50, None]], judul=J_GERGAJIAN, nama="Sheet1"), "superadmin"),
        ("sheet Set Ukuran di urutan kedua", BH, "x.xlsx", buku([
            ["PO-1", "Meranti", "x", 3, 20, 4, 50, None]], judul=J_GERGAJIAN, nama="Set Ukuran", sheet_lain_dulu=True), "superadmin"),
        ("baris kosong bergaya", BH, "x.xlsx", buku([
            ["PO-1", "Meranti", "x", 3, 20, 4, 50, None], [None] * 8], judul=J_GERGAJIAN, nama="Set Ukuran", gaya_kosong=5), "superadmin"),
    ]


def isi_baca_hasil(cur):
    return []


def bersih_baca_hasil(c):
    pass


# ── impor LHC (tabel t_lhc, blok uji UJLHC) ─────────────────────────────────────────────────────
JUDUL_LHC = ["No. Dokumen LHC", "Tanggal LHC", "Tahun", "Blok", "ID Petak", "ID Barcode", "Nomor Pohon", "Jenis", "Diameter Cm",
             "Tinggi M", "Volume M3", "Faktor Exploitasi", "Koordinat X", "Koordinat Y"]
UL = "/api/lhc/upload"
JUDUL_PENDEK = ["Blok", "ID Petak", "ID Barcode", "Nomor Pohon", "Jenis", "Diameter Cm", "Tinggi M"]


def csv_lhc(baris, judul=JUDUL_LHC, pemisah=",", bom=False, enc="utf-8"):
    teks = "\n".join(pemisah.join("" if c is None else str(c) for c in b) for b in ([judul] if judul else []) + baris)
    return (("﻿" if bom else "") + teks).encode(enc)


def skenario_lhc():
    def r(*a):
        return list(a)

    def x(baris, judul=JUDUL_LHC):
        return buku(baris, judul=judul, nama="Data LHC")

    return [
        ("tanpa file", UL, None, None, "operator"),
        ("bukan xlsx", UL, "x.xlsx", b"ini bukan excel", "operator"),
        ("ekstensi txt", UL, "x.txt", b"a,b", "operator"),
        ("oleh viewer", UL, "x.xlsx", x([["a"]]), "viewer"),
        ("header tidak ada", UL, "x.xlsx", buku([["a", "b"], ["c", "d"]], nama="Data LHC"), "operator"),
        ("kolom wajib hilang", UL, "x.xlsx", x([["UJLHC", "1"]], ["Blok", "ID Petak"]), "operator"),
        ("hanya judul", UL, "x.xlsx", x([]), "operator"),
        ("baru", UL, "x.xlsx", x([
            r("LHC-UJ", D(2026, 12, 3), "2026", "UJLHC-1", "P1", "UJLU-001", "11", "Meranti Merah", "48,5", "22", None, None, "117,123456", "0.5"),
            r(None, "2026-12-04", None, "UJLHC-1", "P1", "UJLU-002", "12", "Bangkirai", 62, 28.5, "1,25", "0,65", None, None),
            r(None, "05/12/2026", "2026", "UJLHC-1", "P2", None, "13", "Jenis Baru Entah", 15, 10, None, None, 0, 0),
            r(None, None, None, "UJLHC-2", "P3", "UJLU-004", "14", "", 9.5, 8, None, None, None, None),
            r(None, 46000, None, "UJLHC-2", "P3", None, "15", "keruing", "35", "20", "abc", None, "x", "y"),
        ]), "operator"),
        ("barcode sudah di database", UL, "x.xlsx", x([
            r(None, None, None, "UJLHC-3", "P1", "UJLU-001", "21", "Meranti", 40, 20, None, None, None, None),
            r(None, None, None, "UJLHC-3", "P1", "UJLU-009", "22", "Meranti", 40, 20, None, None, None, None)]), "operator"),
        ("barcode ganda dalam file", UL, "x.xlsx", x([
            r(None, None, None, "UJLHC-3", "P1", "UJLU-010", "21", "Meranti", 40, 20, None, None, None, None),
            r(None, None, None, "UJLHC-3", "P1", "UJLU-010", "22", "Meranti", 40, 20, None, None, None, None)]), "operator"),
        ("sebagian salah", UL, "x.xlsx", x([
            r(None, "bukan tanggal", None, "UJLHC-4", "P1", "UJLU-020", "31", "Meranti", 40, 20, None, None, None, None),
            r(None, None, None, "UJLHC-4", "P1", "UJLU-021", "32", "Meranti", "abc", 20, None, None, None, None),
            r(None, None, None, "UJLHC-4", "P1", "UJLU-022", "33", "Meranti", 40, 0, None, None, None, None),
            r(None, None, None, "UJLHC-4", "P1", "UJLU-023", None, "Meranti", 40, 20, None, None, None, None),
            r(None, None, None, "UJLHC-4", "P1", "UJLU-024", "35", "Meranti", 40, 20, None, None, None, None),
            r(None, "2026-12-06", None, "UJLHC-4", "P1", "BC-LHC-001", "36", "Contoh", 40, 20, None, None, None, None)]), "operator"),
        ("semua salah", UL, "x.xlsx", x([
            r(None, None, None, "UJLHC-5", "P1", "UJLU-030", "41", "Meranti", "x", "y", None, None, None, None)]), "operator"),
        ("judul alias dan urutan acak", UL, "x.xlsx", x([
            ["UJLHC-6", "P9", 55, 25, "51", "Rimba", "UJLU-040", 0.7]],
            ["blok", "petak", "dbh", "tinggi", "no pohon", "jenis kayu", "barcode", "fe"]), "operator"),
        ("judul tidak di baris pertama", UL, "x.xlsx", buku(
            [["UJLHC-6", "P9", "UJLU-041", "52", "Meranti", 45, 21]], judul=JUDUL_PENDEK, nama="Data LHC", sheet_lain_dulu=True), "operator"),
        ("kolom terlalu panjang", UL, "x.xlsx", x([
            ["UJLHC-7", "P1234567890123456789012", "UJLU-050", "61", "Meranti", 45, 21]], JUDUL_PENDEK), "operator"),
        ("csv titik koma", UL, "x.csv", csv_lhc([
            [None, "2026-12-07", "2026", "UJLHC-8", "P1", "UJLU-060", "71", "Meranti", "48,5", "22", None, None, None, None],
            [None, "08-12-2026", None, "UJLHC-8", "P1", "UJLU-061", "72", "Kapur", "30", "15", "2,5", "0,6", "1,5", "2,5"]], pemisah=";"), "operator"),
        ("csv koma dengan BOM", UL, "x.csv", csv_lhc([
            [None, None, None, "UJLHC-9", "P1", "UJLU-070", "81", "Meranti", "48.5", "22", None, None, None, None]], bom=True), "operator"),
        ("csv latin-1", UL, "x.csv", csv_lhc([
            [None, None, None, "UJLHC-9", "P1", "UJLU-071", "82", "Mérante", "48.5", "22", None, None, None, None]], enc="latin-1"), "operator"),
        ("csv kosong", UL, "x.csv", b"", "operator"),
        ("csv hanya judul", UL, "x.csv", csv_lhc([]), "operator"),
        ("csv kolom berlebih", UL, "x.csv", csv_lhc([[None, None, None, "UJLHC-9", "P1", "UJLU-072", "83", "Meranti", "48.5", "22", None, None, None, None, "lebih"]]), "operator"),
    ]


def isi_lhc(cur):
    cur.execute("""SELECT no_dokumen, tanggal_lhc::text, tahun_rkt, kode_blok, id_petak, id_barcode, no_pohon, jenis,
                          kelompok_jenis, diameter_cm::text, tinggi_m::text, volume_m3::text, faktor_eksploitasi::text,
                          kelompok_diameter, sortimen, koordinat_x::text, koordinat_y::text, created_by
                   FROM t_lhc WHERE kode_blok LIKE 'UJLHC%' ORDER BY kode_blok, id_barcode NULLS FIRST, no_pohon""")
    return [tuple(x) for x in cur.fetchall()]


def bersih_lhc(c):
    c.cursor().execute("DELETE FROM t_lhc WHERE kode_blok LIKE 'UJLHC%'")


# ── unggah LHP (butuh baris pengukuran BELUM_LHP, dibuat ulang tiap jalur) ───────────────────────
JUDUL_LP = ["ID Batang", "No. LHP", "Tanggal LHP"]
ULP = "/api/lhp/upload"


def siap_lhp(c):
    cur = c.cursor()
    for i, (status, vol) in enumerate([("BELUM_LHP", 1.25), ("BELUM_LHP", 2.5), ("BELUM_LHP", 0), ("BELUM_LHP", 1),
                                       ("BELUM_LHP", 1), ("BELUM_LHP", 1), ("SUDAH_LHP", 1)], 1):
        cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm,
                                                    volume_m3, status_lhp, keterangan)
                       VALUES (%s, %s, 'UJI-LP', 'P9', 'Meranti Merah', 'Meranti', %s, 4, 30, 32, 31, %s, %s, 'k')""",
                    (f"UJLP{i:03d}", f"BCUJLP{i:03d}", i, vol, status))
    cur.execute("""INSERT INTO t_lhp_batang(id_kayu, kode_blok, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3,
                                            status_baris, sortimen)
                   VALUES ('UJLP008', 'UJI-LP', 'Meranti', 'Meranti', 4, 31, 1, 'AKTIF', 'KB')""")
    cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3)
                   VALUES ('UJLP008', 'BCUJLP008', 'UJI-LP', 'P9', 'Meranti Merah', 'Meranti', 8, 4, 30, 32, 31, 1)""")


def skenario_lhp_unggah():
    def x(baris, judul=JUDUL_LP, nama="Data LHP", **k):
        return buku(baris, judul=judul, nama=nama, **k)

    return [
        ("tanpa file", ULP, None, None, "operator"),
        ("ekstensi csv", ULP, "x.csv", b"a,b", "operator"),
        ("bukan xlsx", ULP, "x.xlsx", b"ini bukan excel", "operator"),
        ("oleh viewer", ULP, "x.xlsx", x([["UJLP001", "LHP-1", "2026-12-01"]]), "viewer"),
        ("hanya satu baris", ULP, "x.xlsx", buku([["ID Batang"]], nama="Data LHP"), "operator"),
        ("header tidak ada", ULP, "x.xlsx", buku([["a", "b", "c"], ["d", "e", "f"]], nama="Data LHP"), "operator"),
        ("tanpa kolom tanggal", ULP, "x.xlsx", x([["UJLP001", "LHP-1"]], ["ID Batang", "No. LHP"]), "operator"),
        ("sukses", ULP, "x.xlsx", x([
            [" ujlp001 ", "LHP-UJ-1", D(2026, 12, 1)],
            ["UJLP002", 55, "2026-12-02"],
            ["UJLP003", "LHP-UJ-3", "bukan tanggal"],
            [None, None, None],
            ["UJLP004", None, None],
        ]), "operator"),
        ("ulang duplikat", ULP, "x.xlsx", x([["UJLP001", "LHP-UJ-1", "2026-12-01"], ["UJLP005", "LHP-UJ-5", "20261205"]]), "operator"),
        ("id tak ada dan sudah LHP", ULP, "x.xlsx", x([
            ["TIDAK-ADA-LP", "LHP-X", "2026-12-06"], ["UJLP007", "LHP-X", "2026-12-06"], ["UJLP008", "LHP-X", "2026-12-06"]]), "operator"),
        ("semua gagal", ULP, "x.xlsx", x([["TIDAK-ADA-LP", "LHP-X", "2026-12-06"]]), "operator"),
        ("judul alias", ULP, "x.xlsx", x([["UJLP006", "LHP-UJ-6", "2026-12-07"]], ["id kayu", "nomor lhp", "tgl lhp"]), "operator"),
        ("hanya judul", ULP, "x.xlsx", x([]), "operator"),
        ("baris kosong bergaya", ULP, "x.xlsx", x([[None, None, None]], gaya_kosong=4), "operator"),
    ]


def isi_lhp_unggah(cur):
    cur.execute("""SELECT id_kayu, id_barcode, tahun_produksi, kode_blok, tpk_hutan, petak, jenis, kelompok_jenis, no_pohon,
                          panjang_m::text, diameter_pangkal_cm::text, diameter_ujung_cm::text, diameter_rata_cm::text,
                          volume_m3::text, keterangan, sortimen, no_lhp, tanggal_lhp::text, status_baris::text,
                          sumber_pengukuran_id IS NOT NULL, created_by
                   FROM t_lhp_batang WHERE id_kayu LIKE 'UJLP%' ORDER BY id_kayu""")
    a = [tuple(x) for x in cur.fetchall()]
    cur.execute("""SELECT id_kayu, status_lhp, id_lhp_kayu, tgl_lhp IS NOT NULL, created_by_lhp
                   FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJLP%' ORDER BY id_kayu""")
    return a + [tuple(x) for x in cur.fetchall()]


def bersih_lhp_unggah(c):
    cur = c.cursor()
    cur.execute("DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJLP%'")
    cur.execute("DELETE FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJLP%'")


# ── unggah bucking (fixture batang UJBX* dibuat ulang tiap jalur) ──────────────────────────────
JUDUL_BK = ["No. Batang Induk", "Tanggal Bucking", "Panjang (m)", "D. Pangkal (cm)", "D. Ujung (cm)", "D. Rata (cm)", "Volume (m³)", "Keterangan"]
UBK = "/api/bucking/upload"


def siap_bucking(c):
    cur = c.cursor()
    for kode, status, vol in (("UJBX1", "AKTIF", 5.0), ("UJBX2", "AKTIF", 1.0), ("UJBX3", "TERJUAL", 5.0), ("UJBX4", "AKTIF", 5.0),
                              ("UJBX5", "AKTIF", 5.0)):
        cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, kode_blok, jenis, kelompok_jenis, panjang_m, diameter_rata_cm,
                                                volume_m3, status_baris, sortimen)
                       VALUES (%s, %s, 'UJI-BX', 'Meranti', 'Meranti', 8, 31, %s, %s, 'KB')""",
                    (kode, None if kode == "UJBX5" else "BC" + kode, vol, status))
    cur.execute("""INSERT INTO t_bucking(id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking,
                                         panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3, status)
                   VALUES ('UJBX4', 'UJBX4.01', 'BCUJBX4.01', 1, '2026-12-01', 2, 30, 30, 30, 1.0, 'AKTIF')""")


def skenario_bucking_unggah():
    def x(baris, judul=JUDUL_BK, **k):
        return buku(baris, judul=judul, nama="Template Bucking", **k)

    return [
        ("tanpa file", UBK, None, None, "operator"),
        ("bukan xlsx", UBK, "x.xlsx", b"ini bukan excel", "operator"),
        ("oleh viewer", UBK, "x.xlsx", x([["UJBX1", "2026-12-01", 2, 31, 31, 31, None, "a"]]), "viewer"),
        ("hanya judul", UBK, "x.xlsx", x([]), "operator"),
        ("sukses", UBK, "x.xlsx", x([
            [" ujbx1 ", D(2026, 12, 2), 4, 31, 29, 30, 2.5, "satu"],
            ["UJBX1", "2026-12-03 10:00:00", 3.5, 28, 26, None, None, None],
            ["UJBX1", None, 2, None, None, 20, None, 123],
            ["UJBX5", "2026-12-04", 2, 30, 30, 30, 1, "tanpa barcode"],
            [None, None, None, None, None, None, None, None],
            ["NONE", "2026-12-04", 2, 30, 30, 30, 1, "dilewati"],
        ]), "operator"),
        ("batang tak ada", UBK, "x.xlsx", x([["TIDAK-ADA-BX", "2026-12-05", 2, 30, 30, 30, 1, "x"]]), "operator"),
        ("status bukan aktif", UBK, "x.xlsx", x([["UJBX3", "2026-12-05", 2, 30, 30, 30, 1, "x"]]), "operator"),
        ("ukuran kosong", UBK, "x.xlsx", x([["UJBX4", "2026-12-05", None, 30, 30, 30, 1, "x"], ["UJBX4", "2026-12-05", 2, None, 30, None, 1, "y"]]), "operator"),
        ("volume melebihi induk", UBK, "x.xlsx", x([["UJBX2", "2026-12-05", 2, 30, 30, 30, 0.8, "a"], ["UJBX2", "2026-12-05", 2, 30, 30, 30, 0.8, "b"]]), "operator"),
        ("lanjut urut", UBK, "x.xlsx", x([["UJBX4", "2026-12-05", 2, 30, 30, 30, 1.5, "urut berikutnya"]]), "operator"),
        ("superadmin melewati batas volume", UBK, "x.xlsx", x([["UJBX2", "2026-12-06", 2, 30, 30, 30, 9, "lebih"]]), "superadmin"),
        ("tanggal salah", UBK, "x.xlsx", x([["UJBX5", "bukan tanggal", 2, 30, 30, 30, 0.5, "x"]]), "operator"),
        ("panjang bukan angka", UBK, "x.xlsx", x([["UJBX1", "2026-12-05", "abc", 30, 30, 30, 1, "x"]]), "operator"),
    ]


def isi_bucking_unggah(cur):
    cur.execute("""SELECT id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking::text,
                          panjang_m::text, diameter_pangkal_cm::text, diameter_ujung_cm::text, diameter_rata_cm::text,
                          volume_m3::text, keterangan, status::text, created_by
                   FROM t_bucking WHERE id_batang_induk LIKE 'UJBX%' ORDER BY id_potongan""")
    a = [tuple(x) for x in cur.fetchall()]
    cur.execute("SELECT id_kayu, status_baris::text FROM t_lhp_batang WHERE id_kayu LIKE 'UJBX%' ORDER BY id_kayu")
    return a + [tuple(x) for x in cur.fetchall()]


def bersih_bucking_unggah(c):
    cur = c.cursor()
    cur.execute("DELETE FROM t_bucking WHERE id_batang_induk LIKE 'UJBX%'")
    cur.execute("DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJBX%'")


# ── unggah stapel meter (jenis uji UJST*) ───────────────────────────────────────────────────────
JUDUL_ST = ["Tanggal (YYYY-MM-DD)", "Jenis Kayu", "Panjang (m)", "Lebar (m)", "Tinggi (m)", "Volume SM (auto-hitung)", "Konversi",
            "Volume Setelah Konversi (auto-hitung)", "Keterangan"]
UST = "/api/stapel-meter/upload"


def skenario_stapel_unggah():
    def x(baris, judul=JUDUL_ST, **k):
        return buku(baris, judul=judul, nama="Stapel Meter", **k)

    return [
        ("tanpa file", UST, None, None, "operator"),
        ("ekstensi txt", UST, "x.txt", b"a", "operator"),
        ("oleh viewer", UST, "x.xlsx", x([["2026-12-01", "UJST A", 4, 1, 1, None, None, None, "a"]]), "viewer"),
        ("bukan xlsx", UST, "x.xlsx", b"ini bukan excel", "operator"),
        ("sukses", UST, "x.xlsx", x([
            ["2026-12-01", "UJST A", 4.5, 1.2, 1.0, 5.4, 0.63, 3.4, "Tumpukkan A"],
            [D(2026, 12, 2), "UJST B", 3, 1, 0.9, None, 0.5, None, 77],
            ["2026-12-03 08:00", "UJST C", 5, 1.5, 0.8, None, None, None, None],
            [46000, "UJST D", 1, 1, 1, None, 0, None, None],
            [None, None, None, None, None, None, None, None, None],
            ["2026-12-04", "UJST E", "4,5", 1, 1, None, None, None, "koma"],
            ["2026-12-04", "UJST F", 0, 1, 1, None, None, None, "nol"],
            ["2026-12-04", "", 4, 1, 1, None, None, None, "tanpa jenis"],
            [None, "UJST G", 2, 2, 2, None, 0.7, None, ""],
            ["bukan tanggal", "UJST H", 2, 2, 2, None, None, None, "tgl salah"],
        ]), "operator"),
        ("judul alias dan acak", UST, "x.xlsx", x([["UJST I", 2, 3, 2, "2026-12-05", "ket"]],
                                                  ["jenis", "panjang", "lebar", "tinggi", "tanggal", "keterangan"]), "operator"),
        ("tanpa kolom wajib", UST, "x.xlsx", x([["2026-12-06", "UJST J"]], ["Tanggal", "Jenis Kayu"]), "operator"),
        ("tanggal sebagai angka dan bool", UST, "x.xlsx", x([[True, "UJST K", 1, 1, True, None, None, None, None]]), "operator"),
        ("hanya judul", UST, "x.xlsx", x([]), "operator"),
    ]


def isi_stapel_unggah(cur):
    cur.execute("""SELECT tanggal::text, jenis, panjang::text, lebar::text, tinggi::text, volume_sm::text, konversi::text,
                          volume_konversi::text, keterangan, created_by
                   FROM t_stapel_meter WHERE jenis LIKE 'UJST%' ORDER BY jenis, tanggal""")
    return [tuple(x) for x in cur.fetchall()]


def bersih_stapel_unggah(c):
    c.cursor().execute("DELETE FROM t_stapel_meter WHERE jenis LIKE 'UJST%'")


# ── unggah master: tarif PSDH/DR, TPn, rencana operasional ──────────────────────────────────────
JUDUL_TF = ["Kode Jenis", "Nama Jenis", "Kelompok", "Sortimen", "Tahun Berlaku", "PSDH (Rp/m3)", "DR Nilai", "DR Mata Uang", "Kurs USD", "Keterangan"]
UTF = "/api/master/tarif-psdh/upload"


def _jenis_uji():
    cur = T.db().cursor()
    cur.execute("SELECT kode_jenis, nama_jenis FROM m_jenis_kayu ORDER BY kode_jenis LIMIT 3")
    return cur.fetchall()


def skenario_tarif_unggah():
    (k1, n1), (k2, n2), (k3, n3) = _jenis_uji()

    def x(baris, judul=JUDUL_TF, **k):
        return buku(baris, judul=judul, nama="Tarif PSDH DR", **k)

    return [
        ("tanpa file", UTF, None, None, "superadmin"),
        ("bukan xlsx", UTF, "x.xlsx", b"ini bukan excel", "superadmin"),
        ("oleh viewer", UTF, "x.xlsx", x([[k1, n1, "RC", "KB", 2099, 100, 200, "IDR", None, None]]), "viewer"),
        ("header tidak ada", UTF, "x.xlsx", buku([["a", "b"]], nama="Tarif PSDH DR"), "superadmin"),
        ("sukses", UTF, "x.xlsx", x([
            [k1, n1, "RC", "KB", 2099, 17920, 145000, "IDR", None, "uji a"],
            [k1, n1, "RC", "kbs", "2099", 10000, 0, "usd", 16000, None],
            [None, n2, "RC", "KBK", 2099.0, None, 5000, "XYZ", None, "pakai nama"],
            [k3, n3, "RC", "KB", 2099, None, None, "IDR", None, "kosong dilewati"],
            [None, None, None, None, None, None, None, None, None, None],
            ["ZZZ-TIDAK-ADA", "x", "RC", "KB", 2099, 1, 1, "IDR", None, None],
            [k2, n2, "RC", "SORT", 2099, 1, 1, "IDR", None, None],
            [k2, n2, "RC", "KB", "bukan tahun", 1, 1, "IDR", None, None],
            [k2, n2, "RC", "KB", None, 1, 1, "IDR", None, None],
            [k2, n2, "RC", "KB", 2099, "abc", "1,5", "IDR", None, "angka rusak"],
        ]), "superadmin"),
        ("perbarui", UTF, "x.xlsx", x([[k1, n1, "RC", "KB", 2099, 99999, 88888, "USD", 15000, "ubah"]]), "superadmin"),
        ("hanya judul", UTF, "x.xlsx", x([]), "superadmin"),
    ]


def isi_tarif_unggah(cur):
    cur.execute("""SELECT kode_jenis, sortimen, tahun_berlaku, psdh_rp::text, dr_nilai::text, dr_mata_uang, kurs_usd::text, keterangan
                   FROM m_tarif_psdh_dr WHERE tahun_berlaku = 2099 ORDER BY kode_jenis, sortimen""")
    return [tuple(x) for x in cur.fetchall()]


def bersih_tarif_unggah(c):
    c.cursor().execute("DELETE FROM m_tarif_psdh_dr WHERE tahun_berlaku = 2099")


JUDUL_TPN = ["Kode TPn", "Nama TPn", "Blok RKT", "Petak", "Lokasi"]
UTP = "/api/master/tpn/upload"


def skenario_tpn_unggah():
    def x(baris, judul=JUDUL_TPN, **k):
        return buku(baris, judul=judul, nama="TPn", **k)

    return [
        ("tanpa file", UTP, None, None, "superadmin"),
        ("bukan xlsx", UTP, "x.xlsx", b"ini bukan excel", "superadmin"),
        ("oleh viewer", UTP, "x.xlsx", x([["UJTP-1", "Satu"]]), "viewer"),
        ("header tidak ada", UTP, "x.xlsx", buku([["a", "b"]], nama="TPn"), "superadmin"),
        ("sukses", UTP, "x.xlsx", x([
            ["UJTP-1", "TPn Satu", "THPB-KUKAR-RKT 2026", "AAB42A", "Tepi jalan"],
            ["UJTP-2", "TPn Dua", None, None, None],
            ["TPN-001", "TPn Km 12", "THPB-KUKAR-RKT 2026", "AAB42A", "Tepi jalan koridor Km 12"],
            ["UJTP-3", None, None, None, None],
            [None, "Tanpa kode", None, None, None],
            [None, None, None, None, None],
            [" ujtp-4 ", " TPn Empat ", "BLOK", "P1", "Lokasi"],
        ]), "superadmin"),
        ("perbarui", UTP, "x.xlsx", x([["UJTP-1", "TPn Satu Baru", "BLOK-B", "P2", "Lokasi baru"], ["UJTP-5", "TPn Lima", None, None, None]]), "superadmin"),
        ("kolom tambahan dan alias", UTP, "x.xlsx", x([
            ["UJTP-6", "TPn Enam", "BLOK", "P3", "Lok", "117.1,0.5", "12,5", "0812"],
            ["UJTP-7", "TPn Tujuh", None, None, None, None, "abc", None]],
            ["kode", "nama", "blok", "petak", "lokasi", "koordinat", "kapasitas", "no hp"]), "superadmin"),
        ("judul di baris ketiga", UTP, "x.xlsx", buku(
            [["UJTP-8", "TPn Delapan"]], judul=JUDUL_TPN[:2], nama="TPn", sheet_lain_dulu=True), "superadmin"),
    ]


def isi_tpn_unggah(cur):
    cur.execute("""SELECT kode_tpn, nama_tpn, kode_blok, petak, lokasi, koordinat, kapasitas_m3::text, no_hp_petugas
                   FROM m_tpn WHERE kode_tpn ILIKE 'UJTP%' ORDER BY kode_tpn""")
    return [tuple(x) for x in cur.fetchall()]


def bersih_tpn_unggah(c):
    c.cursor().execute("DELETE FROM m_tpn WHERE kode_tpn ILIKE 'UJTP%'")


JUDUL_RO = ["Tahun", "Kode Blok", "Petak", "Bulan Penebangan", "Bulan Pengukuran", "Bulan LHP", "Luas (Ha)", "Rencana Pohon",
            "Rencana Volume m3", "Kontraktor", "Keterangan"]
URO = "/api/master/rencana-operasional/upload"


def skenario_renop_unggah():
    cur = T.db().cursor()
    cur.execute("SELECT kode_kontraktor, nama_kontraktor FROM m_kontraktor ORDER BY kode_kontraktor LIMIT 1")
    kk, nk = cur.fetchone()

    def x(baris, judul=JUDUL_RO, **k):
        return buku(baris, judul=judul, nama="Rencana Operasional", **k)

    return [
        ("tanpa file", URO, None, None, "superadmin"),
        ("bukan xlsx", URO, "x.xlsx", b"ini bukan excel", "superadmin"),
        ("oleh viewer", URO, "x.xlsx", x([[2099, "UJRO-1", "P1"]]), "viewer"),
        ("kolom wajib hilang", URO, "x.xlsx", x([[2099, "UJRO-1"]], ["Tahun", "Kode Blok"]), "superadmin"),
        ("sukses", URO, "x.xlsx", x([
            [2099, "UJRO-1", " p1 ", 1, 2, 3, 12.5, 180, 450.75, kk, "satu"],
            ["2099", "UJRO-1", "P2", "13", 0, "x", "5,5", "7.9", None, nk, None],
            [2099, "UJRO-2", "P3", None, None, None, None, None, None, "KTR-BARU-PANJANG-SEKALI-LEBIH-DARI-20", "tiga"],
            [None, "UJRO-2", "P4", None, None, None, None, None, None, None, None],
            [2099, None, "P5"],
            [2026, "THPB-KUKAR-RKT 2026", "AAB42A", 1, 2, 2, 12.5, 180, 450.75, "KTR-001", "Blok prioritas"],
        ]), "superadmin"),
        ("perbarui", URO, "x.xlsx", x([[2099, "UJRO-1", "P1", 4, 5, 6, 1, 2, 3, None, "ubah"]]), "superadmin"),
        ("kolom diacak", URO, "x.xlsx", x([["P9", 2099, "UJRO-3", 10]], ["Petak", "Tahun", "Kode Blok", "bulan_lhp"]), "superadmin"),
        ("tahun salah dan petak panjang", URO, "x.xlsx", x([
            ["abc", "UJRO-4", "P1"], [2099, "UJRO-4", "P" * 40]]), "superadmin"),
        ("hanya judul", URO, "x.xlsx", x([]), "superadmin"),
    ]


def isi_renop_unggah(cur):
    cur.execute("""SELECT tahun, kode_blok, petak, bulan_penebangan, bulan_pengukuran, bulan_lhp, luas_ha::text, pohon,
                          volume_m3::text, kode_kontraktor, keterangan
                   FROM m_rencana_operasional WHERE tahun = 2099
                   ORDER BY tahun, kode_blok, petak""")
    return [tuple(x) for x in cur.fetchall()]


def bersih_renop_unggah(c):
    c.cursor().execute("DELETE FROM m_rencana_operasional WHERE tahun = 2099")


# ── unggah penjualan (batang UJPU*) ──────────────────────────────────────────────────────────
JUDUL_PJ = ["ID Batang", "No. SKSHHK", "No. DKB", "Tanggal", "Pembeli", "Tujuan SKSHHK", "No. PO/Perjanjian"]
UPJ = "/api/penjualan/upload"


def siap_penjualan(c):
    cur = c.cursor()
    for kode, status, vol in (("UJPU1", "AKTIF", 2.0), ("UJPU2", "AKTIF", 1.5), ("UJPU3", "TERJUAL", 1.0), ("UJPU4", "AKTIF", 3.0),
                              ("UJPU5", "AKTIF", 0.5), ("UJPU6", "AKTIF", 0.7), ("UJPU7", "AKTIF", 0.9)):
        cur.execute("""INSERT INTO t_lhp_batang(id_kayu, id_barcode, jenis, kelompok_jenis, panjang_m, diameter_rata_cm, volume_m3, status_baris)
                       VALUES (%s, %s, 'Meranti', 'Meranti', 5, 30, %s, %s::status_batang)""", (kode, "BC" + kode, vol, status))
    cur.execute("""INSERT INTO t_bucking(id_batang_induk, id_potongan, id_barcode_potongan, no_urut_potongan, tanggal_bucking,
                                         panjang_m, diameter_rata_cm, volume_m3, status, created_by)
                   VALUES ('UJPU5', 'UJPU5.01', 'BCUJPU5.01', 1, '2026-03-01', 2, 30, 0.3, 'AKTIF', 1)""")


def skenario_penjualan_unggah():
    def x(baris, judul=JUDUL_PJ, **k):
        return buku(baris, judul=judul, nama="Template Penjualan", **k)

    return [
        ("tanpa file", UPJ, None, None, "operator"),
        ("ekstensi txt", UPJ, "x.txt", b"a", "operator"),
        ("oleh viewer", UPJ, "x.xlsx", x([["UJPU1", "UJPU-SK1", None, "2026-12-01", "Pembeli A"]]), "viewer"),
        ("bukan xlsx", UPJ, "x.xlsx", b"ini bukan excel", "operator"),
        ("header tidak ada", UPJ, "x.xlsx", buku([["a", "b"]], nama="Template Penjualan"), "operator"),
        ("hanya judul", UPJ, "x.xlsx", x([]), "operator"),
        ("sukses", UPJ, "x.xlsx", x([
            [" ujpu1 ", "UJPU-SK1", "DKB-1", "2026-12-01", "Pembeli A", "Tujuan A", "PO-1"],
            ["UJPU2", "UJPU-SK1", None, "05/12/2026", "Pembeli A", None, None],
            ["UJPU3", "UJPU-SK1", None, "2026-12-01", "Pembeli A", None, None],
            ["TIDAK-ADA-PU", "UJPU-SK1", None, "2026-12-01", "Pembeli A", None, None],
            ["UJPU4", None, None, "2026-12-01", "Pembeli A", None, None],
            ["UJPU4", "UJPU-SK2", None, D(2026, 12, 3), None, None, None],
            ["UJPU4", "UJPU-SK2", None, D(2026, 12, 3), "Pembeli B", None, None],
            ["UJPU5.01", "UJPU-SK2", None, "bukan tanggal", "Pembeli B", "Tujuan B", None],
            [None, None, None, None, None, None, None],
            ["NONE", "UJPU-SK2", None, None, "Pembeli B", None, None],
            ["BCUJPU6", "UJPU-SK3", None, 46000, "Pembeli C", None, None],
        ]), "operator"),
        ("ulang sama", UPJ, "x.xlsx", x([["UJPU1", "UJPU-SK1", None, "2026-12-01", "Pembeli A"]]), "operator"),
        ("judul alias", UPJ, "x.xlsx", x([["UJPU7", "UJPU-SK4", "2026-12-09", "Pembeli D", "Bandung"]],
                                         ["id kayu", "skshhk", "tgl jual", "pembeli", "tujuan"]), "operator"),
    ]


def isi_penjualan_unggah(cur):
    cur.execute("""SELECT id_kayu, no_skshhk, no_dkb, tanggal_skshhk::text, pembeli, tujuan_skshhk, volume_jual::text, keterangan,
                          po_perjanjian, is_bucking, created_by FROM t_penjualan WHERE id_kayu LIKE '%UJPU%' ORDER BY id_kayu""")
    a = [tuple(x) for x in cur.fetchall()]
    cur.execute("SELECT id_kayu, status_baris::text FROM t_lhp_batang WHERE id_kayu LIKE 'UJPU%' ORDER BY id_kayu")
    b = [tuple(x) for x in cur.fetchall()]
    cur.execute("SELECT id_potongan, status::text FROM t_bucking WHERE id_batang_induk LIKE 'UJPU%' ORDER BY id_potongan")
    return a + b + [tuple(x) for x in cur.fetchall()]


def bersih_penjualan_unggah(c):
    cur = c.cursor()
    cur.execute("DELETE FROM t_penjualan WHERE id_kayu LIKE '%UJPU%'")
    cur.execute("DELETE FROM t_bucking WHERE id_batang_induk LIKE 'UJPU%'")
    cur.execute("DELETE FROM t_lhp_batang WHERE id_kayu LIKE 'UJPU%'")
SUITE = {
    "penarikan": (skenario_penarikan, isi_penarikan, bersih_penarikan, "t_penarikan_kayu"),
    "tidak-diukur": (skenario_tdk, isi_tdk, bersih_tdk, "t_tidak_diukur"),
    "pengukuran": (skenario_pg, isi_pg, bersih_pg, None),
    "baca-hasil": (skenario_baca_hasil, isi_baca_hasil, bersih_baca_hasil, None),
    "lhc": (skenario_lhc, isi_lhc, bersih_lhc, 'ISI'),
    "lhp-unggah": (skenario_lhp_unggah, isi_lhp_unggah, bersih_lhp_unggah, 'ISI'),
    "bucking-unggah": (skenario_bucking_unggah, isi_bucking_unggah, bersih_bucking_unggah, 'ISI'),
    "stapel-unggah": (skenario_stapel_unggah, isi_stapel_unggah, bersih_stapel_unggah, 'ISI'),
    "tarif-unggah": (skenario_tarif_unggah, isi_tarif_unggah, bersih_tarif_unggah, 'ISI'),
    "tpn-unggah": (skenario_tpn_unggah, isi_tpn_unggah, bersih_tpn_unggah, 'ISI'),
    "renop-unggah": (skenario_renop_unggah, isi_renop_unggah, bersih_renop_unggah, 'ISI'),
    "penjualan-unggah": (skenario_penjualan_unggah, isi_penjualan_unggah, bersih_penjualan_unggah, 'ISI'),
}


SIAP = {"lhp-unggah": siap_lhp, "bucking-unggah": siap_bucking, "penjualan-unggah": siap_penjualan}


def jalankan(c, base, skenario, isi_tabel, bersih, siap=None):
    bersih(c)
    if siap:
        siap(c)
    cur = c.cursor()
    hasil = []
    for nama, jalur, berkas, isi, peran in skenario:
        tok = token(peran, "7" if peran == "operator" else "4")
        status, js = kirim(base, jalur, tok, berkas, isi)
        hasil.append((nama, status, js, isi_tabel(cur)))
    bersih(c)
    return hasil


def bandingkan(f, r):
    gagal = 0
    for (nama, sf, jf, tf), (_, sr, jr, tr) in zip(f, r):
        if sf == sr == 500:
            jf = jr = "galat server"
        beda = []
        if sf != sr:
            beda.append(f"status {sf} vs {sr}")
        if jf != jr:
            beda.append(f"jawaban {jf} vs {jr}")
        if tf != tr:
            beda.append(f"tabel {len(tf)} vs {len(tr)} baris; contoh beda: " +
                        next((f"{a} | {b}" for a, b in zip(tf, tr) if a != b), "panjang berbeda"))
        print(("BEDA " if beda else "ok   ") + f"{nama} [{sf}] {str(jf)[:150] if not beda else ''}")
        for b in beda:
            print("     ", b)
        gagal += bool(beda)
    return gagal


def main():
    T.pastikan_db_uji()
    c = T.db()
    cur = c.cursor()
    pilih = sys.argv[1:] or list(SUITE)
    total = gagal = 0
    for nama in pilih:
        skenario, isi_tabel, bersih, tabel = SUITE[nama]
        if tabel == "ISI":
            sisa = len(isi_tabel(cur))
        elif tabel is None:
            cur.execute("SELECT COUNT(*) FROM t_lhc_pengukuran WHERE id_kayu LIKE 'UJUK%'")
            sisa = cur.fetchone()[0]
        else:
            cur.execute(f"SELECT COUNT(*) FROM {tabel} WHERE tanggal BETWEEN %s AND %s", JENDELA)
            sisa = cur.fetchone()[0]
        if sisa:
            print(f"Data uji {nama} tidak kosong, berhenti.")
            sys.exit(2)
        print(f"== {nama}")
        sk = skenario()
        f = jalankan(c, FLASK, sk, isi_tabel, bersih, SIAP.get(nama))
        r = jalankan(c, RUST, sk, isi_tabel, bersih, SIAP.get(nama))
        total += len(f)
        gagal += bandingkan(f, r)
    print(f"\n{total - gagal}/{total} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

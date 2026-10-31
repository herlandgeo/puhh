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


def isi_tabel(cur):
    cur.execute("""SELECT id_petak, tanggal::text, kode_blok, tanggal_tebang::text, jumlah_tebangan, jumlah_pohon,
                          luas_ha::text, volume_m3::text, no_bap, kode_kontraktor, keterangan, created_by
                   FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s ORDER BY tanggal, id_petak, keterangan""", JENDELA)
    return [list(r) for r in cur.fetchall()]


def bersihkan(c):
    cur = c.cursor()
    cur.execute("DELETE FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s", JENDELA)


def jalankan(c, base, skenario):
    bersihkan(c)
    cur = c.cursor()
    hasil = []
    for nama, jalur, berkas, isi, peran in skenario:
        tok = token(peran, "7" if peran == "operator" else "4")
        status, js = kirim(base, jalur, tok, berkas, isi)
        hasil.append((nama, status, js, isi_tabel(cur)))
    bersihkan(c)
    return hasil


def main():
    T.pastikan_db_uji()
    c = T.db()
    cur = c.cursor()
    cur.execute("SELECT COUNT(*) FROM t_penarikan_kayu WHERE tanggal BETWEEN %s AND %s", JENDELA)
    if cur.fetchone()[0]:
        print("Jendela uji tidak kosong, berhenti.")
        sys.exit(2)
    sk = skenario_penarikan()
    f = jalankan(c, FLASK, sk)
    r = jalankan(c, RUST, sk)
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
        print(("BEDA " if beda else "ok   ") + f"{nama} [{sf}] {jf if not beda else ''}")
        for b in beda:
            print("     ", b)
        gagal += bool(beda)
    print(f"\n{len(f) - gagal}/{len(f)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

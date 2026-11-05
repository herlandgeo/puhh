"""Uji paritas /api/qr/* Flask vs Rust di DB UJI (bukan produksi!).

Baca: tpk-list, generate (json & img), generate-batch (batang, barcode, potongan, stapel,
DIBUCKING, tak dikenal), ringkas-volume (qr & pindah), riwayat, batch-pending, barcode-excel.
Tulis (skenario dijalankan di Flask, keadaan dikembalikan, lalu diulang di Rust):
scan MASUK/KELUAR, pindah TPK, batch pending (buat/ubah/kirim/hapus), konfigurasi WA.

Gambar QR tidak dibandingkan per piksel (pustaka berbeda); yang dibandingkan isi `qr_data`.

    python tests/paritas_qr.py     (Flask :5000 & Rust :5001 dengan DB uji)
"""
import io
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from paritas import FLASK, RUST, beda, minta, minta_json  # noqa: E402
from paritas_tulis import OPERATOR, SUPER, VIEWER, db, pastikan_db_uji, token  # noqa: E402

BATANG = ["C1511", "C1512", "C1513"]
DIBUCKING = "A2728"
POTONGAN = "A2559.01"
STAPEL = "SM260049"

hasil = []


def catat(nama, d):
    hasil.append((nama, d))
    print(("BEDA " if d else "ok   ") + nama + (f"\n     {d}" if d else ""))


def buang_qr(v):
    """qr_base64 → hanya awalan MIME (gambar beda pustaka)."""
    if isinstance(v, dict):
        return {k: (w.split(",")[0] if k == "qr_base64" and isinstance(w, str) else buang_qr(w)) for k, w in v.items()}
    if isinstance(v, list):
        return [buang_qr(x) for x in v]
    return v


def buang(v, kunci):
    if isinstance(v, dict):
        return {k: buang(w, kunci) for k, w in v.items() if k not in kunci}
    if isinstance(v, list):
        return [buang(x, kunci) for x in v]
    return v


def sama(nama, path, method="GET", tok=None, badan=None, abaikan=()):
    sf, jf = minta_json(FLASK, path, method, tok, badan)
    sr, jr = minta_json(RUST, path, method, tok, badan)
    if sf != sr:
        return catat(nama, f"status {sf} vs {sr} | {str(jf)[:120]} | {str(jr)[:120]}")
    if sf == 500:
        return catat(nama, None)
    jf, jr = buang(buang_qr(jf), set(abaikan)), buang(buang_qr(jr), set(abaikan))
    catat(nama, beda(jf, jr) and f"[{sf}] {beda(jf, jr)}")


def baca(v):
    tok = token(VIEWER)
    sama("tpk-list", "/api/qr/tpk-list", tok=tok)
    for i in [BATANG[0], BATANG[0].lower(), DIBUCKING, POTONGAN, STAPEL, "TIDAK-ADA-1"]:
        sama(f"generate {i}", f"/api/qr/generate/{i}", tok=tok)
    sf, tf, bf = minta(FLASK, f"/api/qr/generate/{BATANG[0]}?fmt=img", tok=tok)
    sr, tr, br = minta(RUST, f"/api/qr/generate/{BATANG[0]}?fmt=img", tok=tok)
    catat("generate fmt=img", None if (sf, tf) == (sr, tr) and br[:4] == b"\x89PNG" else f"{sf} {tf} vs {sr} {tr}")
    ids = BATANG + [DIBUCKING, POTONGAN, STAPEL, "TIDAK-ADA", " ", "1907A01ITCI0000000001259450"]
    sama("generate-batch campuran", "/api/qr/generate-batch", "POST", tok, {"ids": ids})
    sama("generate-batch kosong", "/api/qr/generate-batch", "POST", tok, {"ids": []})
    sama("generate-batch >200", "/api/qr/generate-batch", "POST", tok, {"ids": [f"X{i}" for i in range(201)]})
    for mode in ("qr", "pindah", "lain"):
        sama(f"ringkas-volume {mode}", "/api/qr/ringkas-volume", "POST", tok,
             {"ids": ids + [BATANG[0].lower(), "A2559.01", "1907A01ITCI0000000000814101.01"], "mode": mode})
    sama("ringkas-volume bukan daftar", "/api/qr/ringkas-volume", "POST", tok, {"ids": "A1"})
    for q in ["", "?limit=5", "?aksi=masuk", "?tpk=TPK-ANT-KM0", "?q=T1", "?tgl_dari=2020-01-01&tgl_ke=2030-01-01"]:
        sama(f"riwayat {q}", f"/api/qr/riwayat{q}", tok=tok)
    sama("riwayat/t122", "/api/qr/riwayat/t122", tok=tok)
    for st in ("", "?status=terkirim"):
        sama(f"batch-pending {st}", f"/api/qr/batch-pending{st}", tok=tok)
    sama("wa-config viewer ditolak", "/api/qr/wa-config", tok=tok)
    sama("scan viewer ditolak", "/api/qr/scan", "POST", tok, {"aksi": "MASUK", "id_kayu": BATANG[0]})

    import openpyxl
    q = f"/api/qr/barcode-excel?ids={BATANG[0]},{POTONGAN.lower()};X9%20{BATANG[1]}"
    sf, tf, bf = minta(FLASK, q, tok=tok)
    sr, tr, br = minta(RUST, q, tok=tok)
    def sel(b):
        ws = openpyxl.load_workbook(io.BytesIO(b)).active
        return ws.title, [[c.value for c in r] for r in ws.iter_rows()]
    catat("barcode-excel", None if (sf, tf) == (sr, tr) and sel(bf) == sel(br) else f"{sf} {tf} vs {sr} {tr}")
    sama("barcode-excel kosong", "/api/qr/barcode-excel?ids=", tok=tok)


def tulis():
    c = db()
    cur = c.cursor()
    cur.execute("SELECT id_kayu, tpk_hutan FROM t_lhp_batang WHERE id_kayu = ANY(%s)", (BATANG + [DIBUCKING, "A2559"],))
    tpk_asli = dict(cur.fetchall())
    cur.execute("SELECT COALESCE(MAX(id),0) FROM t_scan_log")
    log0 = cur.fetchone()[0]
    cur.execute("SELECT COALESCE(MAX(id),0) FROM t_qr_batch")
    batch0 = cur.fetchone()[0]

    def pulihkan():
        cur.execute("DELETE FROM t_scan_log WHERE id > %s", (log0,))
        cur.execute("DELETE FROM t_qr_batch WHERE id > %s", (batch0,))
        cur.execute("DELETE FROM m_wa_config")
        for k, v in tpk_asli.items():
            cur.execute("UPDATE t_lhp_batang SET tpk_hutan=%s WHERE id_kayu=%s", (v, k))

    def log_baru():
        cur.execute("""SELECT id_kayu, aksi::text, kode_tpk, no_skshhk, petugas, keterangan, wa_sent
                       FROM t_scan_log WHERE id > %s ORDER BY id""", (log0,))
        return cur.fetchall()

    op, sup = token(OPERATOR), token(SUPER)
    langkah = [
        ("scan MASUK", "/api/qr/scan", "POST", op, {"aksi": "masuk", "id_kayu": BATANG[0].lower(), "petugas": "Uji", "kode_tpk": "tpk-ant-km0"}),
        ("scan MASUK lagi (409)", "/api/qr/scan", "POST", op, {"aksi": "MASUK", "barcode": "1907A01ITCI0000000001259450"}),
        ("scan KELUAR", "/api/qr/scan", "POST", op, {"aksi": "KELUAR", "id_kayu": BATANG[0], "wa_target": "0812"}),
        ("scan KELUAR belum MASUK (409)", "/api/qr/scan", "POST", op, {"aksi": "KELUAR", "id_kayu": BATANG[1]}),
        ("scan aksi salah", "/api/qr/scan", "POST", op, {"aksi": "X", "id_kayu": BATANG[1]}),
        ("scan tanpa id", "/api/qr/scan", "POST", op, {"aksi": "MASUK"}),
        ("scan tak dikenal", "/api/qr/scan", "POST", op, {"aksi": "MASUK", "id_kayu": "ZZ9"}),
        ("pindah-tpk", "/api/qr/pindah-tpk", "POST", op,
         {"ids": f"{BATANG[1]}, {BATANG[2].lower()};{POTONGAN} ZZ9 {BATANG[1]} 1907A01ITCI0000000001259450",
          "kode_tpk": "tpk-ant-km0", "petugas": " Budi ", "keterangan": "uji"}),
        ("pindah-tpk sudah di sana", "/api/qr/pindah-tpk", "POST", op, {"ids": [BATANG[1]], "kode_tpk": "TPK-ANT-KM0"}),
        ("pindah-tpk tujuan salah", "/api/qr/pindah-tpk", "POST", op, {"ids": [BATANG[1]], "kode_tpk": "NGAWUR"}),
        ("pindah-tpk kosong", "/api/qr/pindah-tpk", "POST", op, {"ids": []}),
        ("riwayat setelah tulis", "/api/qr/riwayat?limit=20", "GET", op, None),
        ("batch buat", "/api/qr/batch-pending", "POST", op,
         {"ids": [BATANG[0], " c1512 ", POTONGAN, STAPEL, ""], "nama": "Uji Paritas", "pembeli": " PT X ", "tujuan": ""}),
        ("batch buat kosong", "/api/qr/batch-pending", "POST", op, {"ids": []}),
        ("wa-config kosong", "/api/qr/wa-config", "GET", sup, None),
        ("wa-test tanpa token", "/api/qr/wa-test", "POST", sup, {"nomor": "0812"}),
        ("wa-config simpan baru", "/api/qr/wa-config", "PUT", sup, {"device_id": "d1", "token": "rahasia", "aktif": False}),
        ("wa-config ubah", "/api/qr/wa-config", "PUT", sup, {"nomor_wa": "0812", "keterangan": "uji"}),
        ("wa-config baca", "/api/qr/wa-config", "GET", sup, None),
        ("wa-config operator ditolak", "/api/qr/wa-config", "PUT", op, {"aktif": True}),
    ]
    abaikan = {"log_id", "scan_at", "id", "created_at", "sent_at", "updated_at", "nama_batch"}

    def jalankan(base):
        out = []
        for nama, path, m, tok, badan in langkah:
            out.append(minta_json(base, path, m, tok, badan))
        # batch: detail, ubah, kirim, hapus (id dari jawaban "batch buat")
        bid = next(j["batch"]["id"] for (n, *_), (s, j) in zip(langkah, out) if n == "batch buat")
        for path, m, badan in [(f"/api/qr/batch-pending/{bid}", "GET", None),
                               (f"/api/qr/batch-pending/{bid}", "PUT", {"nama": "Ubah", "ids": ["a1", DIBUCKING], "tujuan": " T "}),
                               (f"/api/qr/batch-pending/{bid}", "GET", None),
                               (f"/api/qr/batch-pending/{bid}/kirim", "POST", None),
                               ("/api/qr/batch-pending?status=TERKIRIM", "GET", None),
                               (f"/api/qr/batch-pending/{bid}", "DELETE", None),
                               (f"/api/qr/batch-pending/{bid}", "DELETE", None)]:
            out.append(minta_json(base, path, m, op, badan))
        return out, log_baru()

    try:
        pulihkan()
        jf, logf = jalankan(FLASK)
        pulihkan()
        jr, logr = jalankan(RUST)
    finally:
        pulihkan()

    nama_langkah = [n for n, *_ in langkah] + ["batch detail", "batch ubah", "batch detail 2", "batch kirim",
                                               "batch daftar terkirim", "batch hapus", "batch hapus lagi (404)"]
    for nama, (sf, af), (sr, ar) in zip(nama_langkah, jf, jr):
        if sf != sr:
            catat(f"tulis: {nama}", f"status {sf} vs {sr} | {str(af)[:150]} | {str(ar)[:150]}")
            continue
        if nama == "batch daftar terkirim":  # hanya batch milik skenario ini
            af = [x for x in af if x.get("nama") == "Ubah"]
            ar = [x for x in ar if x.get("nama") == "Ubah"]
        a, b = buang(buang_qr(af), abaikan), buang(buang_qr(ar), abaikan)
        d = beda(a, b)
        catat(f"tulis: {nama}", d and f"[{sf}] {d}")
    catat("tulis: isi t_scan_log", None if logf == logr else f"{logf} vs {logr}")


def main():
    pastikan_db_uji()
    baca(None)
    tulis()
    gagal = sum(1 for _, d in hasil if d)
    print(f"\n{len(hasil) - gagal}/{len(hasil)} sama")
    sys.exit(1 if gagal else 0)


if __name__ == "__main__":
    main()

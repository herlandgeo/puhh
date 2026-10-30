"""Uji balapan generate-dari-pengukuran (python tests/balapan_gen.py; hanya DB uji): dua permintaan bersamaan, prefiks sama, data awal kosong.

Dijalankan untuk Flask (5000) dan Rust (5001) di DB uji. Dicek: tidak ada id ganda, jumlah
berhasil + gagal = jumlah yang dikirim, dan semua baris yang berhasil benar-benar ada di DB.
"""
import sys, threading, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import paritas_tulis as T
from paritas import FLASK, RUST, minta_json, token

N = 12  # pengukuran per permintaan
c = T.db()
pastikan = T.pastikan_db_uji()


def siapkan(prefix, jumlah):
    cur = c.cursor()
    ids = []
    for i in range(jumlah):
        kode = f"{prefix}P{i:02d}"
        cur.execute("""INSERT INTO t_lhc_pengukuran(id_kayu, id_barcode, kode_blok, petak, jenis, kelompok_jenis, no_pohon,
                                                    panjang_m, diameter_pangkal_cm, diameter_ujung_cm, diameter_rata_cm, volume_m3)
                       VALUES (%s, %s, 'UJI-GEN-2026', 'P1', 'Meranti Merah', 'Meranti', %s, 4, 30, 32, 31, 0) RETURNING id""",
                    (kode, "BC" + kode, i + 1))
        ids.append(cur.fetchone()[0])
    return ids


def jalankan(base, tag):
    prefix = f"UJGB{tag}"
    ids = siapkan(prefix, 2 * N)
    tok = token("operator", "7")  # akun operator nyata di DB uji (created_by FK m_user)
    hasil = {}
    gerbang = threading.Barrier(2)

    def kirim(nama, bagian):
        gerbang.wait()
        hasil[nama] = minta_json(base, "/api/lhp/generate-dari-pengukuran", "POST", tok,
                                 {"pengukuran_ids": bagian, "prefix_id": prefix, "tahun_produksi": 2025})

    t1 = threading.Thread(target=kirim, args=("a", ids[:N]))
    t2 = threading.Thread(target=kirim, args=("b", ids[N:]))
    t1.start(); t2.start(); t1.join(); t2.join()

    cur = c.cursor()
    cur.execute("SELECT id_kayu FROM t_lhp_batang WHERE id_kayu LIKE %s ORDER BY id_kayu", (prefix + "%",))
    tersimpan = [r[0] for r in cur.fetchall()]
    berhasil = sum(h[1].get("berhasil", 0) for h in hasil.values())
    gagal = sum(h[1].get("gagal", 0) for h in hasil.values())
    galat = [e["error"] for h in hasil.values() for e in h[1].get("errors", [])]
    print(f"[{'Flask' if base == FLASK else 'Rust'}] status={[h[0] for h in hasil.values()]} "
          f"berhasil={berhasil} gagal={gagal} baris_di_db={len(tersimpan)} "
          f"unik={len(set(tersimpan)) == len(tersimpan)} galat={sorted(set(galat))[:3]}")
    cur.execute("UPDATE t_lhc_pengukuran SET status_lhp='BELUM_LHP' WHERE id = ANY(%s)", (ids,))
    cur.execute("DELETE FROM t_lhp_batang WHERE id_kayu LIKE %s", (prefix + "%",))
    cur.execute("DELETE FROM t_lhc_pengukuran WHERE id = ANY(%s)", (ids,))


for ulang in range(3):
    jalankan(FLASK, f"F{ulang}")
    jalankan(RUST, f"R{ulang}")
T.bersihkan(c)
print("selesai")

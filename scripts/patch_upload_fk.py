"""
patch_upload_fk.py — Tambah auto-insert ke t_lhp_batang untuk bucking pieces
agar FK constraint terpenuhi saat upload Excel.
"""
import sys

path = r'd:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2\backend\routes\penjualan.py'

with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

print(f"File size: {len(content)} chars")

# Cari teks yang akan diganti
marker = 'Sumber dari t_bucking'
idx = content.find(marker)
if idx < 0:
    print(f"ERROR: '{marker}' not found in file!")
    sys.exit(1)

print(f"Found marker at index {idx}")
print(f"Context: {repr(content[idx:idx+150])}")

# Cari blok lama: dari "# Sumber dari t_bucking" sampai sebelum "try:"
# yang berisi INSERT INTO t_penjualan
old_block = """            # Sumber dari t_bucking"""

# Ambil baris-baris dari marker sampai menemukan "try:" + "execute"
lines = content[idx:].split('\n')
print(f"\nLines from marker:")
for i, line in enumerate(lines[:8]):
    print(f"  {i}: {repr(line)}")

# Strategi: cari dari "fk_kayu = id_kayu" (yang kedua, di else branch)
# sampai baris kosong sebelum "try:"
search_start = content.find('fk_kayu = id_kayu', content.find('fk_kayu = id_kayu') + 1)
if search_start < 0:
    print("ERROR: second 'fk_kayu = id_kayu' not found")
    sys.exit(1)

# Cari akhir baris vol = float(bck...)
vol_line_start = content.find("vol     = float(bck", search_start)
if vol_line_start < 0:
    # coba tanpa extra spaces
    vol_line_start = content.find("vol = float(bck", search_start)
if vol_line_start < 0:
    print("ERROR: vol = float(bck...) not found after second fk_kayu")
    sys.exit(1)

vol_line_end = content.find('\n', vol_line_start)
print(f"\nVol line: {repr(content[vol_line_start:vol_line_end])}")

# Insert point: right after the vol line
insert_point = vol_line_end

# Teks yang akan disisipkan
patch = '''
            # Auto-insert ke t_lhp_batang jika belum ada (FK constraint)
            if not query("SELECT 1 FROM t_lhp_batang WHERE id_kayu=%s", (id_kayu,), one=True):
                try:
                    _par = query("SELECT * FROM t_lhp_batang WHERE id_kayu=%s",
                                 (bck["id_batang_induk"],), one=True)
                    _bd = query("SELECT * FROM t_bucking WHERE id_potongan=%s",
                                (id_kayu,), one=True)
                    if _par and _bd:
                        execute("""INSERT INTO t_lhp_batang
                            (id_kayu, id_barcode, tahun_produksi, kode_blok, tahun_rkt,
                             tpk_hutan, no_urut, petak, jenis, kelompok_jenis, no_pohon,
                             panjang_m, diameter_pangkal_cm, diameter_ujung_cm,
                             diameter_rata_cm, volume_m3, keterangan, sortimen,
                             kontraktor, status_baris, no_lhp, tanggal_lhp, created_by)
                            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,
                                   'AKTIF',%s,%s,%s)
                            ON CONFLICT (id_kayu) DO NOTHING""",
                            (id_kayu, _bd.get("id_barcode_potongan"),
                             _par["tahun_produksi"], _par["kode_blok"],
                             _par["tahun_rkt"], _par["tpk_hutan"],
                             _par["no_urut"], _par["petak"],
                             _par["jenis"], _par["kelompok_jenis"],
                             _par["no_pohon"],
                             _bd["panjang_m"], _bd.get("diameter_pangkal_cm"),
                             _bd.get("diameter_ujung_cm"), _bd["diameter_rata_cm"],
                             _bd["volume_m3"],
                             "Bucking dari " + bck["id_batang_induk"],
                             _par["sortimen"], _par["kontraktor"],
                             _par["no_lhp"], _par["tanggal_lhp"],
                             _bd.get("created_by")))
                except Exception as e_lhp:
                    errors.append({"baris": row_i, "id_kayu": id_kayu,
                                   "error": f"Gagal insert ke LHP: {e_lhp}"}); continue'''

# Cek apakah patch sudah ada
if 'Auto-insert ke t_lhp_batang' in content:
    print("\nPatch sudah ada, skip.")
    sys.exit(0)

new_content = content[:insert_point] + patch + content[insert_point:]

with open(path, 'w', encoding='utf-8') as f:
    f.write(new_content)

print(f"\nPATCHED OK! New size: {len(new_content)} chars")

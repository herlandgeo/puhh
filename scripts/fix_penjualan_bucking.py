"""
fix_penjualan_bucking.py
========================
Script migrasi untuk memperbaiki data penjualan bucking yang sudah ada di DB.

Masalah: Data lama menyimpan id_kayu = ID induk (misal A2559) untuk baris bucking,
         padahal seharusnya id_kayu = ID potongan lengkap (misal A2559.02).
         Ini menyebabkan duplicate key saat upload potongan lain dari induk yang sama.

Fix:     UPDATE t_penjualan SET id_kayu = id_kayu_bucking
         WHERE is_bucking = TRUE AND id_kayu_bucking IS NOT NULL AND id_kayu != id_kayu_bucking

Cara jalankan:
    Opsi 1 (via Docker):
        docker exec sipuhh_db psql -U sipuhh_user -d sipuhh -f /tmp/fix_bucking.sql

    Opsi 2 (via script ini):
        python scripts/fix_penjualan_bucking.py

    Opsi 3 (manual CMD — copy-paste satu per satu):
        Lihat perintah di bawah.
"""
import subprocess, sys

DB_CMD = ["docker", "exec", "sipuhh_db", "psql", "-U", "sipuhh_user", "-d", "sipuhh", "-c"]

def psql(sql, label=""):
    print(f"\n{'='*60}")
    print(f"  {label}")
    print(f"{'='*60}")
    print(f"  SQL: {sql[:120]}...")
    r = subprocess.run(DB_CMD + [sql], capture_output=True, text=True)
    if r.returncode != 0:
        print(f"  ✗ ERROR: {r.stderr.strip()}")
        return False
    print(f"  ✓ OK: {r.stdout.strip()}")
    return True

print("""
╔══════════════════════════════════════════════════════════╗
║  FIX PENJUALAN BUCKING — Migrasi Data                   ║
║  Memperbaiki id_kayu dari ID induk → ID potongan         ║
╚══════════════════════════════════════════════════════════╝
""")

# Step 1: Lihat data yang bermasalah
psql("""
SELECT id, id_kayu, id_kayu_bucking, is_bucking, no_skshhk, pembeli
FROM t_penjualan
WHERE is_bucking = TRUE AND id_kayu_bucking IS NOT NULL AND id_kayu != id_kayu_bucking
ORDER BY id
""", "STEP 1: Cek data yang perlu diperbaiki")

# Step 2: Hitung jumlah
psql("""
SELECT COUNT(*) AS jumlah_perlu_fix
FROM t_penjualan
WHERE is_bucking = TRUE AND id_kayu_bucking IS NOT NULL AND id_kayu != id_kayu_bucking
""", "STEP 2: Hitung jumlah baris yang perlu fix")

# Step 3: Konfirmasi
print("\n" + "="*60)
jawab = input("  Lanjutkan UPDATE? (y/n): ").strip().lower()
if jawab != 'y':
    print("  Dibatalkan.")
    sys.exit(0)

# Step 4: Jalankan fix
psql("""
UPDATE t_penjualan
SET id_kayu = id_kayu_bucking
WHERE is_bucking = TRUE
  AND id_kayu_bucking IS NOT NULL
  AND id_kayu != id_kayu_bucking
""", "STEP 3: UPDATE id_kayu = id_kayu_bucking")

# Step 5: Verifikasi
psql("""
SELECT id, id_kayu, id_kayu_bucking, is_bucking, no_skshhk
FROM t_penjualan
WHERE is_bucking = TRUE
ORDER BY id
LIMIT 20
""", "STEP 4: Verifikasi — data bucking setelah fix")

# Step 6: Cek tidak ada duplikat
psql("""
SELECT id_kayu, is_bucking, COUNT(*) AS cnt
FROM t_penjualan
GROUP BY id_kayu, is_bucking
HAVING COUNT(*) > 1
""", "STEP 5: Cek duplikat (harusnya kosong)")

print("""
╔══════════════════════════════════════════════════════════╗
║  SELESAI!                                                ║
║                                                          ║
║  Langkah selanjutnya:                                    ║
║    1. docker restart sipuhh_backend                      ║
║    2. Upload ulang file Excel yang gagal                 ║
╚══════════════════════════════════════════════════════════╝
""")

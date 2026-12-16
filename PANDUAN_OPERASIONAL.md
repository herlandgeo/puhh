# SIPUHH v2 — Panduan Operasional
> Referensi cepat untuk operasi harian: cek status, backup, hapus data, dan update.

docker compose exec db psql -U sipuhh_user sipuhh -c "PERINTAH SQL DISINI"

---

## PRASYARAT

Semua perintah dijalankan dari direktori project:
```bash
cd "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2"
```

---

## 1. CEK STATUS SISTEM

### 1.1 Cek Docker & Services
```bash
# Lihat semua container dan statusnya
docker compose ps

# Hasil normal (semua harus "Up"):
# sipuhh_backend   Up   0.0.0.0:5000->5000/tcp
# sipuhh_db        Up   5432/tcp
# sipuhh_frontend  Up   0.0.0.0:80->80/tcp
```

### 1.2 Cek Koneksi Database
```bash
docker exec sipuhh_db pg_isready -U sipuhh_user
# Hasil normal: /var/run/postgresql:5432 - accepting connections
```

### 1.3 Cek Jumlah Data di Database
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
SELECT
  'lhp_batang'     AS tabel, COUNT(*) AS jumlah FROM t_lhp_batang   UNION ALL
  SELECT 'penjualan',         COUNT(*) FROM t_penjualan              UNION ALL
  SELECT 'bucking',           COUNT(*) FROM t_bucking                UNION ALL
  SELECT 'lhc',               COUNT(*) FROM t_lhc                    UNION ALL
  SELECT 'lhc_pengukuran',    COUNT(*) FROM t_lhc_pengukuran         UNION ALL
  SELECT 'scan_log',          COUNT(*) FROM t_scan_log               UNION ALL
  SELECT 'lmkb',              COUNT(*) FROM t_lmkb                   UNION ALL
  SELECT 'berita_acara',      COUNT(*) FROM t_berita_acara           UNION ALL
  SELECT '-- Master --',      NULL                                   UNION ALL
  SELECT 'm_user',            COUNT(*) FROM m_user                   UNION ALL
  SELECT 'm_jenis_kayu',      COUNT(*) FROM m_jenis_kayu             UNION ALL
  SELECT 'm_blok_rkt',        COUNT(*) FROM m_blok_rkt;
"
```

### 1.4 Cek Log Backend (error / activity)
```bash
# Live log (tekan Ctrl+C untuk berhenti)
docker compose logs -f backend

# 50 baris terakhir saja
docker compose logs --tail=50 backend
```

### 1.5 Cek Daftar User
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
SELECT username, role, is_active, created_at FROM m_user ORDER BY role;
"
```

### 1.6 Cek Ukuran Database
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
SELECT pg_size_pretty(pg_database_size('sipuhh')) AS ukuran_database;
"
```

---

## 2. BACKUP DATABASE

### 2.1 Backup Otomatis (Pakai Script)
```powershell
.\scripts\backup_db.ps1
# File tersimpan di: .\backups\sipuhh\*.sql.gz (cara menjadwalkan: lihat kepala berkas skrip)
```

### 2.2 Backup Manual
```bash
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
docker compose exec -T db pg_dump -U sipuhh_user sipuhh > "./backups/sipuhh_backup_$TIMESTAMP.sql"
echo "Backup selesai: ./backups/sipuhh_backup_$TIMESTAMP.sql"
```

### 2.3 Lihat Daftar Backup yang Ada
```bash
ls -lh backups/
```

### 2.4 Restore dari Backup (jika diperlukan)
```bash
# HATI-HATI: Ini menimpa data yang ada!
cat backups/sipuhh_backup_NAMA_FILE.sql | docker compose exec -T db psql -U sipuhh_user sipuhh
```

---

## 3. HAPUS DATA

> **PERINGATAN**: Selalu lakukan BACKUP terlebih dahulu sebelum menghapus data!

### 3.1 Reset SEMUA Data Transaksional (Data Bersih)
Menghapus: LHP, Penjualan, Bucking, LHC, LMKB, BAP, Scan Log, Audit Log
Mempertahankan: User, Jenis Kayu, Blok RKT (data master)

```bash
# Langkah 1: Backup dulu (lihat 2.1)

# Langkah 2: Reset data
docker compose exec -T db psql -U sipuhh_user sipuhh < scripts/reset_data_transaksional.sql
```

### 3.2 Hapus Data LHP Saja
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
BEGIN;
TRUNCATE TABLE t_scan_log   RESTART IDENTITY CASCADE;
TRUNCATE TABLE t_penjualan  RESTART IDENTITY CASCADE;
TRUNCATE TABLE t_bucking    RESTART IDENTITY CASCADE;
TRUNCATE TABLE t_lhp_batang RESTART IDENTITY CASCADE;
COMMIT;
SELECT 'lhp_batang' AS tabel, COUNT(*) FROM t_lhp_batang UNION ALL
SELECT 'penjualan',           COUNT(*) FROM t_penjualan  UNION ALL
SELECT 'bucking',             COUNT(*) FROM t_bucking;
"
```

### 3.3 Hapus Data LHC / Pengukuran Saja
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
BEGIN;
TRUNCATE TABLE t_lhc_pengukuran RESTART IDENTITY CASCADE;
TRUNCATE TABLE t_lhc_backup     RESTART IDENTITY CASCADE;
TRUNCATE TABLE t_lhc            RESTART IDENTITY CASCADE;
COMMIT;
SELECT 'lhc' AS tabel, COUNT(*) FROM t_lhc UNION ALL
SELECT 'lhc_pengukuran',   COUNT(*) FROM t_lhc_pengukuran;
"
```

### 3.4 Hapus Data Penjualan Saja
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
BEGIN;
TRUNCATE TABLE t_penjualan RESTART IDENTITY CASCADE;
COMMIT;
SELECT COUNT(*) AS sisa_penjualan FROM t_penjualan;
"
```

### 3.5 Hapus 1 Record Spesifik (by ID)
```bash
# Ganti TABLE_NAME dan ID sesuai kebutuhan
docker compose exec db psql -U sipuhh_user sipuhh -c "
DELETE FROM t_lhp_batang WHERE id = 123;
"
```

### 3.6 Hapus Audit Log Lama (lebih dari 30 hari)
```bash
docker compose exec db psql -U sipuhh_user sipuhh -c "
DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '30 days';
SELECT COUNT(*) AS sisa_audit_log FROM audit_log;
"
```

---

## 4. UPDATE DATA

### 4.1 Ganti Password User
```bash
# Ganti 'username' dan 'password_baru'
docker compose exec db psql -U sipuhh_user sipuhh -c "
UPDATE m_user
SET password_hash = crypt('PASSWORD_BARU', gen_salt('bf'))
WHERE username = 'USERNAME';
"
```

> Catatan: Jika `crypt()` tidak tersedia, gunakan script Python:
```bash
python3 -c "
import bcrypt
pw = bcrypt.hashpw(b'PASSWORD_BARU', bcrypt.gensalt()).decode()
print(f'UPDATE m_user SET password_hash = \'{pw}\' WHERE username = \'USERNAME\';')
" | docker compose exec -T db psql -U sipuhh_user sipuhh
```

### 4.2 Aktifkan / Nonaktifkan User
```bash
# Nonaktifkan user
docker compose exec db psql -U sipuhh_user sipuhh -c "
UPDATE m_user SET is_active = false WHERE username = 'USERNAME';
"

# Aktifkan kembali
docker compose exec db psql -U sipuhh_user sipuhh -c "
UPDATE m_user SET is_active = true WHERE username = 'USERNAME';
"
```

### 4.3 Ubah Role User
```bash
# Role tersedia: viewer, operator, admin, superadmin
docker compose exec db psql -U sipuhh_user sipuhh -c "
UPDATE m_user SET role = 'operator' WHERE username = 'USERNAME';
"
```

### 4.4 Update Kode / Deploy Ulang Backend
```bash
# Setelah ada perubahan file Python di backend/
docker compose restart backend

# Atau rebuild jika ada perubahan dependencies (requirements.txt)
docker compose up -d --build backend
```

### 4.5 Update Frontend (setelah perubahan React)
```bash
docker compose up -d --build frontend
```

### 4.6 Update Semua Service
```bash
docker compose up -d --build
```

---

## 5. MANAJEMEN DOCKER

### 5.1 Start / Stop Services
```bash
docker compose up -d           # Jalankan semua service
docker compose down            # Hentikan semua service
docker compose restart         # Restart semua service
docker compose restart backend # Restart backend saja
```

### 5.2 Masuk ke Container
```bash
# Masuk ke container database (PostgreSQL shell)
docker compose exec db psql -U sipuhh_user sipuhh

# Masuk ke container backend (bash shell)
docker compose exec backend bash
```

### 5.3 Bersihkan Docker (jika storage penuh)
```bash
# Hapus image/container yang tidak terpakai
docker system prune -f

# HATI-HATI: Ini menghapus volume data juga!
# docker system prune -a --volumes
```

---

## 6. TROUBLESHOOTING

### Problem: Backend tidak bisa connect ke database
```bash
# Cek apakah DB sudah running
docker compose ps
docker compose logs db

# Restart database
docker compose restart db
# Tunggu 5 detik lalu restart backend
docker compose restart backend
```

### Problem: Frontend blank / tidak bisa diakses
```bash
docker compose logs frontend
docker compose restart frontend
```

### Problem: Upload gagal / error 413
> Ukuran file melebihi batas 50MB — kompres file terlebih dahulu.

### Problem: Login gagal (401)
```bash
# Cek apakah user aktif
docker compose exec db psql -U sipuhh_user sipuhh -c "
SELECT username, role, is_active FROM m_user WHERE username = 'USERNAME';
"
```

### Problem: Database korup / perlu restore
```bash
# Stop backend dulu
docker compose stop backend frontend

# Restore dari backup
cat backups/sipuhh_backup_NAMA_FILE.sql | docker compose exec -T db psql -U sipuhh_user sipuhh

# Start kembali
docker compose start backend frontend
```

---

## RINGKASAN AKUN

| Username  | Password        | Role        | Akses                          |
|-----------|-----------------|-------------|-------------------------------|
| admin     | (rahasia)       | superadmin  | Full akses                     |
| admin_op  | Admin@12345     | admin       | Upload, Input, Print (no edit/delete) |
| preview   | Preview@12345   | viewer      | Read-only                      |

> **Ganti password default segera setelah login pertama!**

---

*Dibuat: 2026-03-27 | Proyek: SIPUHH v2*

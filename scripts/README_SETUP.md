# SIPUHH v2 — Panduan Reset Data & Setup User

## 📋 Ringkasan Masalah yang Diselesaikan

Kami telah membuat solusi lengkap untuk:

✅ **Menghapus semua data operasional** (LHP, penjualan, bucking, scan log)
✅ **Membuat user admin** dengan role yang tepat (upload/input/cetak, TIDAK bisa edit/hapus)
✅ **Membuat user preview** yang hanya bisa melihat data (read-only)
✅ **Backup database** sebelum melakukan reset (aman!)

---

## 🔧 Cara Menggunakan

### Opsi A: Master Script (RECOMMENDED - Semua Otomatis)

Di Windows, buka **Git Bash** atau **WSL** dan jalankan:

```bash
cd sipuhh_v2
bash scripts/setup_all.sh
```

Script ini akan:
1. ✓ Backup database otomatis
2. ✓ Reset semua data transaksional
3. ✓ Setup user admin dan preview

Selesai! 🎉

---

### Opsi B: Manual (Langkah demi Langkah)

Jika Anda ingin lebih kontrol, jalankan satu per satu:

#### **Step 1: Backup Database**

```bash
bash scripts/1_backup_database.sh
```

Backup akan disimpan di folder `./backups/` dengan nama seperti:
```
sipuhh_backup_20260326_102030.sql
```

#### **Step 2: Reset Data Transaksional**

```bash
bash scripts/2_reset_data.sh
```

⚠️ **PERHATIAN**: Script ini meminta konfirmasi sebelum menghapus data.
Ketik **RESET** untuk melanjutkan.

Yang dihapus:
- ❌ LHP Batang (t_lhp_batang)
- ❌ Penjualan (t_penjualan)
- ❌ Bucking & Potongan (t_bucking_potongan)
- ❌ Scan Log (t_scan_log)
- ❌ Pengukuran LHC (t_lhc_pengukuran)
- ❌ Audit Log (audit_log)

Yang dipertahankan:
- ✅ User (m_user)
- ✅ Master data (jenis kayu, blok, pembeli, dll)
- ✅ Semua tabel master lainnya

#### **Step 3: Setup User Admin & Preview**

```bash
python scripts/3_setup_users.py
```

Atau dengan URL custom (jika backend di port berbeda):

```bash
python scripts/3_setup_users.py --url http://localhost:5000
```

Script akan:
- Cek apakah ada user di sistem
- Jika belum, buat superadmin pertama
- Jika sudah, minta login superadmin
- Buat user **admin** dan **preview**

---

## 👤 User yang Akan Dibuat

### 1. Admin User
```
Username  : admin
Password  : Admin@12345
Role      : admin
Akses     : ✅ Upload data
           ✅ Input manual
           ✅ Cetak dokumen
           ❌ TIDAK bisa edit
           ❌ TIDAK bisa hapus
```

### 2. Preview User
```
Username  : preview
Password  : Preview@12345
Role      : viewer
Akses     : ✅ Melihat semua data (read-only)
           ❌ TIDAK bisa input
           ❌ TIDAK bisa edit
           ❌ TIDAK bisa hapus
```

### 3. Superadmin (jika dibuat baru)
```
Username  : superadmin (atau nama custom)
Password  : (yang Anda tentukan)
Role      : superadmin
Akses     : Semua hak akses (full admin)
```

---

## 🔐 Permission System Sudah Benar!

Sistem permission sudah built-in di backend.

Lihat `backend/utils/auth_helper.py`:

```python
def edit_required():
    """
    Decorator — memastikan user punya hak EDIT.
    Admin TIDAK bisa edit/hapus, hanya bisa upload/input/cetak.
    """
    if user_role == "admin":
        return error("Role admin tidak diizinkan melakukan operasi edit/hapus")
    # Hanya operator dan superadmin yang bisa edit
```

**Kesimpulan**: Permission sudah sesuai requirement Anda!

- ✅ Admin **HANYA** bisa upload/input/cetak
- ✅ Admin **TIDAK** bisa edit data LHP
- ✅ Admin **TIDAK** bisa menghapus penjualan
- ✅ Viewer **HANYA** bisa melihat (read-only)

---

## ⚠️ PENTING - Setelah Setup Selesai

1. **Ganti password default immediately!**
   - Login dengan admin / Admin@12345
   - Ganti password di menu pengaturan
   - Ganti password preview juga

2. **Verifikasi permission sudah bekerja:**
   - Login sebagai admin
   - Coba klik tombol Edit / Hapus → harusnya ditolak
   - Login sebagai preview
   - Coba klik tombol Input / Cetak → harusnya tidak ada

3. **Backup file sudah aman di `./backups/`**
   - Jika perlu restore: `cat backups/sipuhh_backup_XXXXXX.sql | docker compose exec -T db psql -U sipuhh_user sipuhh`

---

## 🐛 Troubleshooting

### "Tidak bisa terhubung ke backend"
```bash
# Pastikan docker compose berjalan
docker compose ps

# Jika tidak jalan, jalankan:
docker compose up -d

# Cek log
docker compose logs -f backend
```

### "Database tidak terhubung"
```bash
# Cek health database
docker compose exec db pg_isready -U sipuhh_user

# Jika error, restart database
docker compose restart db
```

### "Setup sudah dilakukan, tapi ingin setup ulang"
```bash
# Reset tabel user (hati-hati!)
docker compose exec db psql -U sipuhh_user sipuhh -c "
  TRUNCATE TABLE m_user RESTART IDENTITY CASCADE;
"
# Lalu jalankan setup users lagi
python scripts/3_setup_users.py
```

### "Lupa password user"
Superadmin bisa reset password user manapun di UI, atau:

```bash
# Reset password via database
docker compose exec db psql -U sipuhh_user sipuhh -c "
  UPDATE m_user SET password_hash='...' WHERE username='admin';
"
```

---

## 📚 File-File yang Dibuat

```
scripts/
├── 1_backup_database.sh       # Backup DB ke folder ./backups/
├── 2_reset_data.sh            # Reset data transaksional
├── 3_setup_users.py           # Setup user admin & preview
├── setup_all.sh               # Master script (jalankan ini)
└── README_SETUP.md            # File ini
```

---

## 📞 Support

Jika ada masalah:

1. Cek log backend: `docker compose logs -f backend`
2. Cek log database: `docker compose logs -f db`
3. Verifikasi `.env` file sudah di-set dengan benar

---

**✓ Setup selesai! Sistem SIPUHH v2 siap digunakan.**

*PT. ITCI Kartika Utama — Kutai Kartanegara, Kalimantan Timur*

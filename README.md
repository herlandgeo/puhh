---
title: PUHH
emoji: 🌲
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
---

# SIPUHH v2 — PT. ITCI Kartika Utama

Sistem Informasi Pengelolaan Usaha Hasil Hutan  
**Kutai Kartanegara, Kalimantan Timur**

---

## Stack Teknologi

| Layer    | Teknologi                        |
|----------|----------------------------------|
| Backend  | Flask 3.1 + Gunicorn (4 workers) |
| Database | PostgreSQL 16                    |
| Frontend | React 18 + Vite + Tailwind CSS   |
| Proxy    | Nginx (Alpine)                   |
| Deploy   | Docker Compose                   |
| Dokumen  | python-docx (.docx generator)    |
| QR       | qrcode + Pillow                  |
| WA Notif | Fonnte API                       |

---

## Struktur Direktori

```
sipuhh_v2/
├── backend/
│   ├── app.py                  # Flask app + blueprint registration
│   ├── database.py             # psycopg2 connection pool
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── routes/
│   │   ├── auth.py             # Login, refresh, user management
│   │   ├── lhp.py              # CRUD batang LHP (9 endpoint)
│   │   ├── penjualan.py        # Transaksi penjualan (11 endpoint)
│   │   ├── dashboard.py        # KPI, trend, stok, alert (6 endpoint)
│   │   ├── laporan.py          # LMKB, BAP, PSDH/DR (9 endpoint)
│   │   ├── qr.py               # QR generate + scan TPK + WA (7 endpoint)
│   │   └── master.py           # Master data CRUD (14 endpoint)
│   ├── services/
│   │   ├── lmkb_service.py     # Kalkulasi LMKB dari PostgreSQL
│   │   ├── docx_service.py     # Generator BAP + LMKB + Rekap .docx
│   │   └── qr_service.py       # QR code + Fonnte WA
│   └── utils/
│       └── auth_helper.py      # JWT + role decorator
├── frontend/
│   ├── src/
│   │   ├── App.jsx             # Router
│   │   ├── pages/
│   │   │   ├── LoginPage.jsx
│   │   │   ├── Dashboard.jsx   # KPI + chart
│   │   │   ├── LHPPage.jsx     # Tabel LHP + form + detail
│   │   │   ├── PenjualanPage.jsx # Wizard input SKSHHK
│   │   │   ├── LaporanPage.jsx # LMKB + BAP + PSDH/DR
│   │   │   ├── ScanPage.jsx    # Scan QR + riwayat + WA config
│   │   │   └── MasterPage.jsx  # CRUD master data
│   │   ├── components/
│   │   │   ├── Layout.jsx      # Sidebar + topbar
│   │   │   └── Spinner.jsx     # Spinner, Modal, Pagination, KpiCard
│   │   ├── hooks/useAuth.js    # Auth context
│   │   └── utils/
│   │       ├── api.js          # Axios + JWT auto-refresh
│   │       └── fmt.js          # Format angka, tanggal, badge
│   ├── package.json
│   ├── vite.config.js
│   └── tailwind.config.js
├── scripts/
│   ├── init_db.sql             # Schema PostgreSQL lengkap
│   └── migrate_sqlite_to_postgres.py
├── nginx/nginx.conf
├── docker-compose.yml
└── .env.example
```

---

## Cara Deploy

### 1. Clone & konfigurasi environment

```bash
git clone <repo> sipuhh_v2
cd sipuhh_v2

cp .env.example .env
nano .env
```

Isi `.env`:
```env
DB_PASSWORD=GantiPasswordKuat123
SECRET_KEY=random-string-panjang-32-karakter
JWT_SECRET_KEY=random-string-lain-32-karakter
CORS_ORIGINS=http://localhost,https://domain-anda.com
FLASK_ENV=production
```

### 2. Build frontend

```bash
cd frontend
npm install
npm run build          # output ke frontend/dist/
cd ..
```

### 3. Jalankan Docker Compose

```bash
docker compose up -d --build

# Cek status
docker compose ps
docker compose logs -f backend
```

### 4. Setup admin pertama (hanya bisa jika belum ada user)

```bash
curl -X POST http://localhost/api/auth/setup \
  -H "Content-Type: application/json" \
  -d '{
    "username":  "admin",
    "nama":      "Administrator",
    "password":  "Admin@ITCI2024!"
  }'
```

### 5. Migrasi data dari SQLite v1

```bash
docker compose exec backend python /app/../scripts/migrate_sqlite_to_postgres.py \
  --sqlite /path/to/sipuhh.db \
  --pg "postgresql://sipuhh_user:PASSWORD@db:5432/sipuhh"
```

---

## API Endpoints

### Auth — `/api/auth`
| Method | Path | Deskripsi |
|--------|------|-----------|
| POST | `/login` | Login, return access+refresh token |
| POST | `/refresh` | Refresh access token |
| POST | `/logout` | Hapus cookie token |
| GET  | `/me` | Info user yang login |
| POST | `/setup` | Setup admin pertama (sekali pakai) |
| GET  | `/users` | Daftar user (admin) |
| POST | `/user` | Tambah user (admin) |
| PUT  | `/user/<id>` | Edit user (admin) |
| PUT  | `/user/<id>/password` | Ganti password |
| DELETE | `/user/<id>` | Hapus user (superadmin) |

### LHP — `/api/lhp`
| Method | Path | Deskripsi |
|--------|------|-----------|
| GET  | `/` | List batang + filter + paginasi |
| GET  | `/stats` | Statistik ringkas |
| GET  | `/next-id` | Generate ID berikutnya |
| GET  | `/<id>` | Detail + riwayat scan |
| POST | `/` | Tambah 1 batang |
| POST | `/batch` | Input massal (max 1000) |
| PUT  | `/<id>` | Edit batang |
| DELETE | `/<id>` | Void batang |
| GET  | `/export` | Export CSV |

### Penjualan — `/api/penjualan`
| Method | Path | Deskripsi |
|--------|------|-----------|
| GET  | `/` | List transaksi + filter |
| GET  | `/stats` | Statistik penjualan |
| GET  | `/stok-live` | Stok tersedia real-time |
| GET  | `/cek-stok/<id>` | Cek 1 batang tersedia |
| GET  | `/skshhk` | Daftar semua SKSHHK |
| GET  | `/skshhk/<no>` | Detail satu SKSHHK |
| GET  | `/<id>` | Detail transaksi |
| POST | `/` | Input penjualan (single/multi) |
| PUT  | `/<id>` | Edit header |
| DELETE | `/<id>` | Batalkan transaksi |
| GET  | `/export` | Export CSV |

### Dashboard — `/api/dashboard`
`/summary` · `/trend` · `/stok` · `/pembeli` · `/aktivitas` · `/alert`

### Laporan — `/api/laporan`
`/lmkb` · `/lmkb/download` · `/bap` (GET+POST) · `/bap/<id>` · `/bap/<id>/download`  
`/psdh` · `/psdh/input` · `/rekap-skshhk/<no>/download`

### QR & Scan — `/api/qr`
`/generate/<id>` · `/scan` (POST) · `/riwayat` · `/riwayat/<id>`  
`/wa-config` (GET+PUT) · `/wa-test` (POST)

### Master — `/api/master`
`/all` · `/pembeli` · `/blok` · `/jenis` · `/tpk`

### Sistem
`/api/health` · `/api/version`

---

## Role & Hak Akses

| Role       | Level | Hak Akses |
|------------|-------|-----------|
| viewer     | 1     | Lihat semua data |
| operator   | 2     | Input LHP, penjualan, scan, laporan |
| admin      | 3     | + Edit/delete, master data, WA config |
| superadmin | 4     | + Manajemen user |

---

## Konfigurasi WhatsApp (Fonnte)

1. Daftar di [app.fonnte.com](https://app.fonnte.com)
2. Tambahkan nomor WhatsApp perangkat
3. Salin token API
4. Di SIPUHH: **QR & Scan → Konfigurasi WA** → isi token → Simpan
5. Test kirim pesan ke nomor sendiri

---

## Development Mode

```bash
# Backend (Flask dev server)
cd backend
pip install -r requirements.txt
cp ../.env.example .env  # isi DATABASE_URL
flask run --port 5000 --debug

# Frontend (Vite dev server)
cd frontend
npm install
npm run dev              # port 5173, proxy /api → :5000
```

---

## Update / Maintenance

```bash
# Update kode
git pull
docker compose build backend
docker compose up -d backend

# Rebuild frontend setelah perubahan
cd frontend && npm run build
docker compose restart nginx

# Backup database
docker compose exec db pg_dump -U sipuhh_user sipuhh > backup_$(date +%Y%m%d).sql

# Restore
cat backup_YYYYMMDD.sql | docker compose exec -T db psql -U sipuhh_user sipuhh
```

---

## Tarif PSDH/DR (Estimasi)

Tarif yang dipakai sistem untuk kalkulasi estimasi kewajiban:

| Kelompok | PSDH (Rp/m³) | DR (USD/m³) |
|----------|-------------|------------|
| Meranti  | 17.920      | 16.00      |
| RC       | 10.125      | 9.00       |

> Tarif dapat berubah sesuai peraturan KLHK. Update di `routes/laporan.py` → konstanta `TARIF`.

---

*SIPUHH v2 © 2026 — PT. ITCI Kartika Utama, Kutai Kartanegara*

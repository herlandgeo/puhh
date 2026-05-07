# SIPUHH v2 — Claude Code Guide

SIPUHH PT. ITCI Kartika Utama: LHC (cruising) → LHP (produksi) → Penjualan (SKSHHK) → Pajak (DR/PSDH).

## Stack

| Layer | Teknologi |
|---|---|
| Backend | Flask 3.1 + PostgreSQL 16, gunicorn 1 worker (no hot-reload) |
| Frontend | React 18 + Vite + Tailwind CSS, di-serve dari `frontend/dist/` |
| Proxy | Nginx port 80/443 |
| Container | Docker Compose |
| Desktop | Tauri v2 (opsional, belum aktif produksi) |

## Workflow Wajib

```bash
# Setelah ubah Python → restart wajib
docker restart sipuhh_backend

# Setelah ubah JSX/CSS → build wajib (nginx serve static)
cd frontend && npm run build
```

**Jangan edit `frontend/dist/` langsung — selalu edit `frontend/src/`.**

---

## Database Schema

### Master (`m_*`)
`m_user` (roles: superadmin/admin/operator/viewer) · `m_blok_rkt` · `m_jenis_kayu` (Meranti/RC) · `m_petugas` (jenis: ganisph/pimpinan/petugas, field: no_reg) · `m_pembeli` · `m_kontraktor` · `m_tpk` · `m_customer` (+ PO + lokasi) · `m_wa_config` · `m_app_config`

### Transaksi (`t_*`)
`t_lhc` · `t_lhc_pengukuran` · `t_lhp_batang` · `t_bucking` · `t_penjualan` · `t_berita_acara` · `t_lmkb` · `t_stapel_meter` · `t_scan_log` · `t_penarikan_kayu` · `audit_log`

### Field penting `t_lhp_batang`
`kelompok_jenis` (Meranti/RC) · `kelompok_diameter` (10-19/20-29/30-39/40-49/50-59/60 cm Up) · `sortimen` (KBK/KBS/KB) · `status_baris` (AKTIF/TERJUAL/DIBUCKING/VOID) · `gr` · `vol_gr`

### Sortimen ↔ Diameter
| Diameter | Sortimen |
|---|---|
| 10-19 cm | KBK |
| 20-29 cm | KBS |
| ≥ 30 cm | KB |

### Migrasi (Alembic)
| Versi | Isi |
|---|---|
| 0001 | Baseline schema lengkap |
| 0002 | Unique partial index penjualan-stok |
| 0003 | Tabel app_config |
| 0004 | Tabel stapel_meter |
| 0005 | Label kelompok_diameter |
| 0006 | Kolom gr/vol_gr di t_lhp_batang |

---

## Konvensi Kode

### Backend
- Semua route: `@jwt_required()`. Operasi tulis: tambah `@role_required("operator")` atau `"admin"`.
- Query helpers dari `database.py`: `query(sql, params, one=False)` · `execute(sql, params)` · `execute_returning(sql, params)` · `execute_many(sql, params)` · `transaction()` context manager.
- Export Excel via `openpyxl` langsung (bukan template). Pola: 4 baris info (rows 1-4, no fill, dark text), header rows 5-6 (navy `1E3A5F`/`2D6A9F`), data mulai row 7. Grand total fill `E0F2F1`.
- Export dengan TTD: `ttd_ganisph_id` dan `ttd_kasie_id` sebagai query param → query `m_petugas` by ID.
- Grouping data per No. LHP/SKSHHK: border `brd_top/brd_mid/brd_bot` (kiri+kanan saja di tengah, top di baris pertama, bottom di baris total grup).
- Operasi multi-statement sensitif: wajib pakai `transaction()` context manager.

### Frontend
- Halaman di `pages/`. Sub-panel besar di-extract sebagai fungsi komponen dalam file yang sama.
- API calls: `api.get/post/put/delete` dari `utils/api.js` (sudah handle JWT auto-refresh).
- Toast: `toast.error(...)` / `toast.success(...)` dari `react-hot-toast`.
- Icon: `lucide-react`, `size={13}` tombol kecil, `size={16-18}` inline.
- CSS: `card` · `btn btn-primary` · `btn btn-secondary` · `btn-sm` · `input` · `tbl` · `badge` · `badge-teal` · `badge-blue` · `num` (right-align angka).

---

## Role & Akses

| Role | Akses |
|---|---|
| `superadmin` | Semua + Query Editor + Landing Settings |
| `admin` | Master + User management + semua operator |
| `operator` | Input transaksi |
| `viewer` | Baca saja |

Dev users: `admin_op` / `preview` / `herlan`

---

## Status Pengembangan

### ✅ Sudah Selesai & Berfungsi

| Modul | File Backend | File Frontend |
|---|---|---|
| Auth JWT (login, refresh, role) | `routes/auth.py` | `LoginPage.jsx` |
| Master data (jenis, blok, pembeli, kontraktor, petugas, TPK) | `routes/master.py` | `MasterPage.jsx` |
| Customer + PO + lokasi | `routes/customer.py` | `CustomerPage.jsx` |
| LHC cruising (CRUD + CSV import + koordinat) | `routes/lhc.py` | `LHCPage.jsx` |
| Pengukuran LHC→LHP linking | `routes/pengukuran.py` | `PengukuranPage.jsx` |
| LHP produksi (CRUD + auto-generate dari LHC/pengukuran) | `routes/lhp.py` | `LHPPage.jsx` |
| Bucking (potong batang → potongan, volume conversion) | `routes/bucking.py` | `BuckingPage.jsx` |
| Penjualan SKSHHK (multi-batang, lookup stok, email) | `routes/penjualan.py` | `PenjualanPage.jsx` |
| Laporan LMKB + BAP + PSDH/DR + rekap | `routes/laporan.py`, `services/report_service.py` | `LaporanPage.jsx` |
| Stapel meter (stacked wood tracking) | `routes/stapel_meter.py` | `StapelPage.jsx` |
| Penarikan kayu | `routes/penarikan.py` | `PenarikanPage.jsx` |
| QR generation + scan + Fonnte WhatsApp | `routes/qr.py`, `services/qr_service.py` | `ScanPage.jsx` |
| WebGIS (Leaflet map, koordinat, blok filter) | `routes/gis.py` | `MapPage.jsx` |
| Dashboard KPI + trend + stok alert | `routes/dashboard.py` | `Dashboard.jsx` |
| Audit log (filter + export) | `routes/audit.py` | `AuditLogPage.jsx` |
| Query Editor SQL (superadmin) | `routes/admin.py` | `QueryEditorPage.jsx` |
| Landing page config + branding | `routes/admin.py` | `LandingSettingsPage.jsx` |
| Export Excel: LMKB, BAP, SKSHHK rekap | `services/lmkb_excel_service.py`, `bap_excel_service.py` | — |
| Export DOCX: BAP, rekap penjualan | `services/docx_service.py`, `template_renderer.py` | — |
| Template editor DOCX | `routes/template.py` | `TemplateEditorModals.jsx` |
| Rekap penjualan per pembeli | `services/rekap_penjualan_service.py` | `RekapPage.jsx` |
| Sipashut (PSDH/DR kalkulasi + export) | `services/sipashut_service.py`, `sipashut_excel_service.py` | — |
| Rate limiting login (10x/5 menit) | `extensions.py` | — |
| Atomisitas transaksi penting | `database.py` `transaction()` | — |

### 🔧 Perlu Dikembangkan Lebih Lanjut

| Item | Masalah | Lokasi |
|---|---|---|
| **`PengaturanPage.jsx`** | File 2.3 KB — hampir kosong, placeholder saja | `frontend/src/pages/PengaturanPage.jsx` |
| **Email template system** | `email_service.py` hanya 2.9 KB, tidak ada template HTML, kirim plain SMTP saja | `backend/services/email_service.py` |
| **Error logging granular** | 18+ blok `except: pass` di berbagai route — failure diam tanpa log | `routes/audit.py`, `routes/qr.py`, `routes/lhp.py`, dll. |
| **Test suite** | Zero test coverage — tidak ada unit/integration test sama sekali | Semua modul |
| **Tauri desktop build** | Scripts ada di `package.json` tapi belum aktif produksi, konfigurasi belum lengkap | `src-tauri/`, `package.json` |
| **Dokumentasi operasional** | `PANDUAN_OPERASIONAL.md` dan `PERMISSION_SYSTEM.md` ada tapi kelengkapannya belum diverifikasi | `*.md` di root |
| **Template renderer dual-mode** | `template_renderer.py` pakai file `.docx` jika ada, else fallback ke kode — jalur migrasi tidak jelas | `backend/services/template_renderer.py` |
| **Caching layer** | Tidak ada Redis/cache — semua query PostgreSQL langsung, laporan besar bisa lambat | `routes/laporan.py`, `services/report_service.py` |
| **Async task queue** | Tidak ada Celery/RQ — export laporan besar berjalan synchronous, bisa timeout | `routes/laporan.py` |
| **Rekap per blok/petak** | Belum ada rekap volume per blok RKT tersendiri | — |
| **Notifikasi WA otomatis** | Fonnte terintegrasi untuk QR scan tapi belum ada notifikasi otomatis untuk penjualan/laporan | `routes/qr.py` |

### ❌ Belum Dikerjakan

| Fitur | Keterangan |
|---|---|
| **Unit & integration tests** | Tidak ada sama sekali. Minimal perlu: auth flow, penjualan race condition, LHC→LHP generate |
| **Monitoring/health dashboard** | Hanya `/api/health` endpoint. Tidak ada Prometheus/Grafana atau error alerting |
| **Backup otomatis database** | Tidak ada cronjob/script backup PostgreSQL terjadwal |
| **Multi-TPK support** | Skema support `m_tpk` tapi UI belum handle workflow multi-TPK |
| **Versi mobile/responsive** | Frontend belum dioptimasi untuk layar kecil (< 768px) |
| **Pagination server-side** | Tabel besar (LHP, penjualan) masih load semua data — bisa lambat jika ribuan record |
| **Soft delete** | Hapus data langsung — tidak ada `is_deleted`/restore untuk recovery |
| **Reset password via email** | Auth hanya support reset by admin, tidak ada self-service email reset |
| **Import data penjualan** | Import dari Excel/CSV untuk data penjualan historis |
| **Laporan DR/PSDH per periode** | Otomasi kalkulasi tagihan pajak per bulan/kuartal dengan status bayar |
| **Log aktivitas export** | Export dokumen tidak tercatat di audit_log |

### ⚠️ Diketahui Bermasalah / Perlu Perhatian

| Issue | Detail | Lokasi |
|---|---|---|
| **`except: pass` silent failure** | 18+ blok tangkap error diam-diam. Bug tersembunyi tidak akan muncul di log | Grep: `except:\s*pass` di `backend/routes/` |
| **Gunicorn 1 worker** | Docker Compose production pakai 1 worker — bottleneck untuk request concurrent | `Dockerfile` CMD |
| **Template fallback tidak jelas** | Jika file `.docx` corrupt atau hilang, fallback ke kode generasi tanpa warning | `services/template_renderer.py:40` |
| **QR fallback chain kompleks** | Lookup QR: LHP → Bucking → Stapel meter — 3 fallback tanpa log mana yang match | `routes/qr.py:37-60` |
| **Connection pool min=1** | Pool psycopg2 min 1 conn — burst request awal bisa create connection baru yang lambat | `database.py` ThreadedConnectionPool |
| **JWT cookie secure=false di dev** | `.env` default `JWT_COOKIE_SECURE=false` — pastikan di-set `true` di production web | `.env` |

---

## Audit Security (2026-04-18, selesai 2026-04-27)

Semua 10 temuan audit telah diperbaiki:

1. ✅ `edit_required()` — ada di `backend/utils/auth_helper.py:50-73`
2. ✅ JWT config — baca dari env, `RuntimeError` jika SECRET_KEY kosong
3. ✅ `FLASK_DEBUG` — baca dari env, default false
4. ✅ Multi-statement atomisitas — `transaction()` context manager
5. ✅ Race condition penjualan — `transaction()` + unique partial index (migration 0002)
6. ✅ Race condition `generate_dari_lhc` — `transaction()` + `SELECT FOR UPDATE` + SAVEPOINT
7. ✅ Docker fallback insecure — ganti ke `:?` syntax
8. ✅ File sampah — `.gitignore` bersih
9. ✅ `.gitignore` — lengkap
10. ✅ Rate limiting login — `@limiter.limit("10 per 5 minutes")` di `routes/auth.py:38`

---

## Script Utilitas

| Script | Fungsi |
|---|---|
| `migrate_sqlite_to_postgres.py` | Migrasi data dari v1 (SQLite) ke v2 (PostgreSQL) |
| `buat_user.py` / `3_setup_users.py` | Buat akun user |
| `fix_penjualan_bucking.py` | Repair data penjualan bucking |
| `patch_upload_fk.py` | Patch foreign key upload |
| `export_itci_2026.py` | Export data ITCI 2026 ad-hoc |
| `gen_rekap_maret.py` | Generate rekap Maret ad-hoc |
| `init_db.sql` | Schema PostgreSQL lengkap (tanpa Alembic) |
| `migrate_*.sql` | Migrasi SQL incremental (pengukuran, koordinat, dll.) |

---

## Environment Variables

```env
DATABASE_URL=postgresql://...@host:5432/dbname?sslmode=require
SECRET_KEY=<64-char random>
JWT_SECRET_KEY=<64-char random>
FLASK_ENV=development|production
FLASK_DEBUG=false
JWT_COOKIE_SECURE=false   # true di production web
CORS_ORIGINS=http://localhost,http://127.0.0.1
FONNTE_TOKEN=<opsional, WhatsApp>
COMPANY_NAME=PT. ITCI KARTIKA UTAMA
TPK_NAME=TPK-ANT-KM88
```

---

## Prioritas Pengembangan Berikutnya

1. **Fix `except: pass`** — ganti dengan `logger.error()` atau minimal `print()` agar bug tidak tersembunyi
2. **Pagination server-side** di LHP dan penjualan — cegah load ribuan record
3. **Test suite minimal** — auth flow + penjualan + generate LHP
4. **Gunicorn workers** — naikkan ke 2-4 di production
5. **`PengaturanPage.jsx`** — tentukan fitur dan implementasi
6. **Backup database terjadwal** — pg_dump cronjob atau Supabase backup schedule

# SIPUHH v2 — Claude Code Guide

SIPUHH PT. ITCI Kartika Utama: LHC (cruising) → LHP (produksi) → Penjualan (SKSHHK) → Pajak (DR/PSDH).

## Stack

| Layer | Teknologi |
|---|---|
| Backend | Flask + PostgreSQL 16, gunicorn 2 workers (no hot-reload) |
| Frontend | React 18 + Vite + Tailwind CSS, di-serve dari `frontend/dist/` |
| Proxy | Nginx port 80/443 |
| Container | Docker Compose |

## Workflow Wajib

```bash
# Setelah ubah Python → restart wajib
docker restart sipuhh_backend

# Setelah ubah JSX/CSS → build wajib (nginx serve static)
cd frontend && npm run build
```

**Jangan edit `frontend/dist/` langsung — selalu edit `frontend/src/`.**

## Database Schema

### Master (`m_*`)
`m_user` (roles: superadmin/admin/operator/viewer) · `m_blok_rkt` · `m_jenis_kayu` (Meranti/RC) · `m_petugas` (jenis: ganisph/pimpinan/petugas, field: no_reg) · `m_pembeli` · `m_kontraktor` · `m_tpk` · `m_customer` (+ PO + lokasi)

### Transaksi (`t_*`)
`t_lhc` · `t_lhc_pengukuran` · `t_lhp_batang` · `t_bucking` · `t_penjualan` · `t_berita_acara` · `t_lmkb` · `t_stapel_meter` · `t_scan_log` · `audit_log`

### Field penting `t_lhp_batang`
`kelompok_jenis` (Meranti/RC) · `kelompok_diameter` (10-19/20-29/30-39/40-49/50-59/60 cm Up) · `sortimen` (KBK/KBS/KB) · `status_baris` (AKTIF/TERJUAL/DIBUCKING/VOID)

### Sortimen ↔ Diameter
| Diameter | Sortimen |
|---|---|
| 10-19 cm | KBK |
| 20-29 cm | KBS |
| ≥ 30 cm | KB |

## Konvensi Kode

### Backend
- Semua route: `@jwt_required()`. Operasi tulis: tambah `@role_required("operator")` atau `"admin"`.
- Query helpers dari `database.py`: `query(sql, params, one=False)` dan `execute(sql, params)`.
- Export Excel via `openpyxl` langsung (bukan template). Pola: 4 baris info (rows 1-4, no fill, dark text), header rows 5-6 (navy `1E3A5F`/`2D6A9F`), data mulai row 7. Grand total fill `E0F2F1`.
- Export dengan TTD: `ttd_ganisph_id` dan `ttd_kasie_id` sebagai query param → query `m_petugas` by ID.
- Grouping data per No. LHP/SKSHHK: border `brd_top/brd_mid/brd_bot` (kiri+kanan saja di tengah, top di baris pertama, bottom di baris total grup).

### Frontend
- Halaman di `pages/`. Sub-panel besar di-extract sebagai fungsi komponen dalam file yang sama.
- API calls: `api.get/post/put/delete` dari `utils/api.js` (sudah handle JWT).
- Toast: `toast.error(...)` / `toast.success(...)` dari `react-hot-toast`.
- Icon: `lucide-react`, `size={13}` tombol kecil, `size={16-18}` inline.
- CSS: `card` · `btn btn-primary` · `btn btn-secondary` · `btn-sm` · `input` · `tbl` · `badge` · `badge-teal` · `badge-blue` · `num` (right-align angka).

## Role & Akses

| Role | Akses |
|---|---|
| `superadmin` | Semua + Query Editor + Landing Settings |
| `admin` | Master + User management + semua operator |
| `operator` | Input transaksi |
| `viewer` | Baca saja |

Dev users: `admin_op` / `preview` / `herlan`

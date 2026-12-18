# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# SIPUHH v2 — Claude Code Guide

SIPUHH PT. ITCI Kartika Utama: LHC (cruising) → LHP (produksi) → Penjualan (SKSHHK) → Pajak (DR/PSDH).

## Stack

| Layer | Teknologi |
|---|---|
| Backend | **Rust** (`backend-rs/`, axum + sqlx) + PostgreSQL. Flask sudah dihapus; `backend/` kini hanya berisi templat, aset, font, `migrations/` (Alembic), `uploads/` dan skrip backup |
| Frontend | React 18 + Vite + Tailwind CSS, di-serve dari `frontend/dist/` |
| Proxy | Nginx port 80/443 |
| Container | `docker-compose.yml` (produksi; Podman/Docker). **Dev lokal tanpa container** — task VS Code, lihat *Dev* |
| Desktop | Tauri v2 — **aktif produksi** (NSIS/MSI installer Windows) |

> **Arah (keputusan 2026-10-30): backend Rust penuh menggantikan Flask — selesai 2026-11-05.** UI tetap TypeScript. Semua rute API, unduhan, pratinjau, dan pengisian templat dilayani `backend-rs/`; Rust juga menyajikan frontend (`statis.rs`) bila `FLASK_URL` tidak diset (desktop & container). Bentuk JSON, token/cookie JWT, dan CSRF tetap identik dengan Flask lama (dijaga `tests/compat.rs`). Fitur backend baru ditulis di `backend-rs/`, bukan `backend/`. Produksi memakai container (`docker-compose.yml`); dev lokal tanpa container.

## Workflow Wajib

```bash
# Setelah ubah backend-rs/ (produksi container) → bangun ulang image lalu jalankan ulang
podman compose build backend && podman compose up -d backend

# Setelah ubah JSX/CSS → build wajib (nginx serve static)
cd frontend && npm run build
```

**Jangan edit `frontend/dist/` langsung — selalu edit `frontend/src/`.**

### Dev (lokal, tanpa Docker prod)

```bash
# Backend Rust :5001 (DB uji) + Vite :5173 — lihat juga PM2 di akhir berkas
.\scripts\jalan.ps1 rust
.\scripts\jalan.ps1 vite
```

Dev URLs: backend Rust `http://127.0.0.1:5001`, frontend (Vite proxy) `http://localhost:5173`.

**Dev lokal = tanpa container (cara utama di mesin Windows ini):** VS Code → `Ctrl+Shift+P` → *Tasks: Run Task* → **Dev: semua** (`.vscode/tasks.json` → `scripts/jalan.ps1 rust|vite`): Rust `:5001` (`cargo run`; **tidak** muat ulang otomatis, mulai ulang task-nya setelah ubah `backend-rs/`), Vite `:5173` (HMR, `/api` → Rust; dijalankan `node node_modules/vite/bin/vite.js` karena `&` pada nama folder merusak shim `.bin` npm). **DB bawaan = DB UJI** (`TEST_DATABASE_URL` di `backend/.env.uji`, hanya lokal); produksi (Supabase) hanya bila sengaja `$env:SIPUHH_PROD="1"`. Sejarah: dulu Podman lalu Rancher Desktop dengan compose — ditinggalkan karena kernel WSL tanpa `nft_fib_inet` (Podman tak bisa `ports:`), Docker API pipe Podman gagal, semua distro WSL berbagi satu namespace jaringan (container lama menahan port), dan port 55433 jatuh di rentang cadangan Windows. Produksi: `docker-compose.yml` service `backend` = image `backend-rs/Dockerfile` (debian trixie: pg_dump 17 + python3 untuk `scripts/backup_db.py`; nama container tetap `sipuhh_backend`, port 5000, `./backend` dipasang ke `/app`); `Dockerfile` root (HF Space/Render, dipakai app HP) = Rust + frontend + templates/assets dalam satu image. **Web produksi = HF Space saja** (`herlan96/puhh`, remote git `hf`; juga backend app HP). Deploy = commit snapshot pohon HEAD di atas `hf/main` (`git commit-tree HEAD^{tree} -p hf/main`) lalu `git push hf <sha>:main`; LFS ikut terunggah. Image diuji dulu lokal: `docker --context desktop-linux build -t puhh-hf-uji .` (konteks bawaan "ringan" tidak bisa build; Docker Desktop perlu RAM bebas beberapa GB). `docker-compose.yml` tidak dipakai di produksi saat ini.

## Peta aturan per folder (dimuat otomatis saat bekerja di folder itu)

| Berkas | Isi |
|---|---|
| `backend-rs/CLAUDE.md` | konvensi per modul Rust: laporan & templat, persetujuan, PSDH, BA SO/SKSHHK, Rekap Bulanan, LMKB, QR, Portal Industri, Asisten AI, Plugin Aplikasi, notifikasi |
| `frontend/CLAUDE.md` | kerangka UI (pita, panel, tabel atribut, penyaring), gaya, TypeScript, ESLint/Vitest, app HP & pembaruan |
| `backend/CLAUDE.md` | migrasi Alembic (perintah + tabel 0001–0075), backup DB, masalah yang diketahui |
| `plugins/CLAUDE.md` | penunjuk ke aturan Plugin Aplikasi |
| skill `rilis-desktop` (`.claude/skills/rilis-desktop/SKILL.md`) | build installer Tauri 5 langkah, alur rilis wajib, ikon |
| skill `ukur-kecepatan` (`.claude/skills/ukur-kecepatan/`) | uji asap + kecepatan semua rute GET dengan biner rilis di DB uji, banding isi dengan versi lain (`scripts/asap.py`), uji tulis sebelum rilis |

**Rilis (ringkas, wajib):** jangan tag rilis dari branch fitur — PR ke `master` + CI hijau dulu, versi di keempat berkas sama (`node scripts/cek_versi.mjs`), deploy HF dulu baru installer desktop. Rincian langkah: skill `rilis-desktop`. Setelah ubah JSX/CSS wajib `npm run build`; jangan edit `frontend/dist/`.

## Database Schema

### Master (`m_*`)
`m_user` (roles: superadmin/admin/operator/viewer) · `m_blok_rkt` · `m_jenis_kayu` (Meranti/RC/KI) · `m_petugas` (jenis: ganisph/pimpinan/petugas, field: no_reg) · `m_kontraktor` · `m_tpk` · `m_customer` (= **Pembeli**, satu-satunya daftar pembeli; + PO + lokasi + perpanjangan; kode `PB-xxx`) · `m_pembeli` = VIEW baca-saja di atas `m_customer` (migrasi 0052; tabel lamanya `m_pembeli_arsip`) · `m_wa_config` · `m_app_config`

### Transaksi (`t_*`)
`t_lhc` · `t_lhc_pengukuran` · `t_lhp_batang` · `t_bucking` · `t_penjualan` · `t_berita_acara` · `t_lmkb` · `t_stapel_meter` · `t_stapel_meter_lhp` · `t_penjualan_stapel` · `t_scan_log` · `t_penarikan_kayu` · `t_produksi` · `t_produksi_bahan` · `t_produksi_hasil` · `t_penjualan_olahan` · `t_produksi_olahan` (legacy) · `audit_log`

> **Produksi olahan Portal Industri — flow header/detail (migration 0013):** `t_produksi` (header 1 event: `jenis_produksi` ∈ `gergajian`/`chipper`/`serpih`, `tanggal`) · `t_produksi_bahan` (batang bahan baku dikonsumsi, 1 baris/batang; `id_kayu` = `t_penjualan.id_kayu` yang masuk industri; `UNIQUE(industri_nama,id_kayu,is_bucking)` → **habis sekali pakai**) · `t_produksi_hasil` (set ukuran output, banyak baris/produksi; gergajian: `kelompok_jenis`/`jenis_kayu`/`tebal_cm`/`lebar_cm`/`panjang_m`/`jumlah_keping`, chipper/serpih: `volume_olahan_m3`+`berat_ton`). Semua di-scope `industri_nama`=`INDUSTRI_NAMA`. **Rendemen dihitung on-read** = Σ hasil / Σ bahan (TIDAK disimpan). Delete header → CASCADE bebaskan batang. Gergajian vol auto = `(tebal/100)*(lebar/100)*panjang*keping`. `t_produksi_olahan` (migration 0012) = **legacy**, tak dipakai flow baru, dibiarkan non-destruktif.

> **`t_penjualan_olahan`** (migration 0013): penjualan produk olahan oleh industri. FK `kode_pembeli` → `m_pembeli`. Kolom: `jenis_produksi`, `kelompok_jenis` (gergajian), `volume_m3`, `berat_ton`, `harga_satuan`, `nilai` (=vol×harga, dihitung backend). Stok produk = Σ `t_produksi_hasil.volume_olahan_m3` − Σ `t_penjualan_olahan.volume_m3` (per jenis+kelompok); POST tolak oversell.

> **`m_tarif_psdh_dr`** (migration 0014): tarif PNBP per **jenis × sortimen × tahun**. Kolom: `kode_jenis` FK `m_jenis_kayu`, `sortimen` (`KB`=KBB Besar / `KBS` / `KBK`), `tahun_berlaku`, `psdh_rp`, `dr_nilai`, `dr_mata_uang` (`IDR`|`USD`), `kurs_usd`. `UNIQUE(kode_jenis,sortimen,tahun_berlaku)`. Diisi via UI Master (tab Tarif PSDH/DR). Lihat bagian TARIF di bawah.

> **Kayu Stapel (3 tabel terpisah, jangan tertukar):** `t_stapel_meter` = pengukuran lapangan (volume_konversi, tumpukan); `t_stapel_meter_lhp` = yang **sudah masuk LHP** (no_lhp, total_volume — tanpa kolom jenis); `t_penjualan_stapel` = penjualan (punya `id_customer` FK + `tujuan` teks bebas + `no_po`). **Stok stapel = Σ `t_stapel_meter_lhp.total_volume` − Σ jual**, BUKAN dari `t_stapel_meter`.

### Field penting `t_lhp_batang`
`kelompok_jenis` (Meranti/RC/KI) · `kelompok_diameter` (10-19/20-29/30-39/40-49/50-59/60 cm Up) · `sortimen` (KBK/KBS/KB) · `status_baris` (AKTIF/TERJUAL/DIBUCKING/VOID) · `gr` · `vol_gr`

### Sortimen ↔ Diameter
| Diameter | Sortimen |
|---|---|
| 10-19 cm | KBK |
| 20-29 cm | KBS |
| ≥ 30 cm | KB |

### Desain kritis `t_penjualan`
`t_penjualan.id_kayu` **tidak punya FK** ke `t_lhp_batang` — kolom ini menyimpan baik `id_lhp_batang` (batang utuh) maupun `id_potongan` (hasil bucking). Flag `is_bucking` membedakan keduanya. Integritas dijaga oleh `resolve_stok()` di `backend-rs/src/penjualan.rs`, bukan FK database. **Jangan tambahkan FK `REFERENCES t_lhp_batang` pada kolom ini.**

### `t_app_config` — Key yang dipakai

| Key | Fungsi |
|---|---|
| `landing_photo_url` | URL foto background landing page |
| `landing_audio_url` | URL audio landing page |
| `landing_audio_enabled` | `"true"/"false"` |
| `github_repo` | `"owner/repo"` untuk GitHub update check (bisa URL penuh, di-normalize otomatis) |
| `github_token` | Personal Access Token GitHub (untuk repo private) |

> **Siapa pemegang skema (penting, ambigu sebelum 2026-12-10):** ada DUA jalur yang mengubah skema produksi. (1) **Alembic** (`backend/migrations`, 0001–0070) — dijalankan manual, satu-satunya jalur yang punya `downgrade`. (2) **DDL Rust saat start** (`skema_tambahan.rs`, `akses.rs`, `dokumen_iso.rs`, `industri_poko.rs`, `lap_psdh_stapel.rs`, `plugin_app.rs`, `plugin_host.rs`, `user.rs`; semuanya `IF NOT EXISTS`/idempoten) — dijalankan oleh **setiap** server/sidecar desktop yang menyala, termasuk desktop pengguna yang tersambung ke Supabase. Beberapa objek HANYA ada di jalur Rust (mis. `m_bagian`, trigger LHP↔Buku Ukur). Aturan: perubahan skema baru **wajib aditif** (tambah tabel/kolom nullable/indeks; jangan ubah tipe, ganti nama, atau hapus) karena server lama (HF) bisa berjalan di atas skema yang baru dipasang desktop versi lebih baru; perubahan yang merusak = migrasi Alembic + rilis serempak HF & desktop. Objek baru ditulis di Alembic **dan** di DDL Rust bila aplikasi tak boleh jalan tanpanya; catat di tabel ini.


## Konvensi Kode

### Backend (Rust, `backend-rs/src/`)
- Setiap handler menerima `AuthUser` (JWT wajib). Tulis: `u.butuh_role("operator"|"admin")?` atau `u.butuh_izin(&pool, "<fitur>").await?` (matriks Hak Akses `m_role_permission`, disimpan 20 dtk, `izin.rs`). `butuh_edit()` **memblokir admin (=3)** — admin adalah supervisor, bukan editor data; hanya operator dan superadmin yang bisa PUT/DELETE transaksi. Portal Industri: `butuh_industri(&pool)`. Semua di `guard.rs`/`izin.rs`.
- Akses DB lewat `db.rs`: `semua`/`semua_di`/`satu`, `semua_banyak` (banyak SELECT dalam satu perjalanan), dan untuk tulis `koneksi_tulis(pool, uid)` / `transaksi(pool, uid)` (mengisi `sipuhh.user_id` untuk trigger audit). Operasi multi-pernyataan wajib dalam `transaksi`. Nilai ke SQL selalu di-bind (`Param`/`py::sql`), cast di SQL.
- Laporan Excel: lihat *Gaya laporan seragam* di bawah (`F::lap`, total sebagai rumus).
- Export dengan TTD: `ttd_ganisph_id` dan `ttd_kasie_id` sebagai query param → query `m_petugas` by ID.


### Frontend (aturan lintas modul; sisanya di `frontend/CLAUDE.md`)
- **Kecepatan: basis data jauh.** Supabase pooler di `ap-southeast-1`; sekali perjalanan kueri 0,5–2,5 detik padahal eksekusi di server ±9 ms (diukur `EXPLAIN ANALYZE` vs waktu klien). Jadi yang menentukan bukan indeks, melainkan **jumlah kueri per layar**. Aturan: gabungkan agregat jadi satu kueri (lihat `summary` dan `stok_produk_semua` di `backend-rs/src/industri.rs`). Rust belum punya singgahan untuk layar ringkasan; yang disimpan di memori hanya data yang dibaca di setiap permintaan (matriks izin `izin.rs` dan akses bagian `akses.rs`, 20 detik). **Batas pool sengaja ramping** karena session pooler Supabase hanya 15 client: Rust `min 0, max 3, idle 15 dtk` (`main.rs`) (desktop yang menganggur melepas semua jatahnya; transaction pooler 6543 TIDAK bisa dipakai — sqlx gagal acak "prepared statement does not exist", diuji 2026-11-23), `acquire_timeout` 15 dtk, cache statement sqlx bawaan (100; dulu `0` = 3 perjalanan per kueri). Kueri dashboard `overview` di Rust dikirim dalam **satu perjalanan** (`db::semua_banyak`: banyak SELECT tanpa parameter dipisah `;`, protokol simple-query, hasil per pernyataan dengan format JSON sama dengan `semua_di`; dulu 14 perjalanan berurutan = 7–35 dtk) — bukan `try_join!` (paralel menyita seluruh pool). Pakai `semua_banyak` untuk layar ringkasan lain yang kuerinya tanpa masukan pengguna mentah. `/auth/me` = satu kueri (akun + izin + plugin, `SQL_ME`), dan `useAuth` langsung memakai sesi tersimpan (`sipuhh_me`) lalu memperbaruinya di latar (denyut `/auth/ping` pertama ditunda 8 dtk). **Koneksi putus sesaat** (os 10054, DNS 11001, baca terpotong, TLS) → `db::galat_koneksi` → 503 "Koneksi ke basis data terputus sesaat" + header `x-sipuhh-db-putus`; middleware `db::ulang_bila_putus` mengulang GET/HEAD otomatis (0,4 lalu 1,2 dtk), tulis TIDAK diulang. Pool: `max_lifetime` 10 menit, **tanpa** `test_before_acquire` (ping = +1 perjalanan per kueri; diukur 2026-12-16: dulu 4 perjalanan per kueri, kini 1–2). Rencana basi setelah DDL (0A000 "cached plan must not change result type") → `db::koneksi_basi` membuang koneksi lama di `before_acquire` dan GET diulang.
- **Nama aplikasi = `PUHH&IN`** (judul jendela Tauri, `<title>`, manifest PWA, label ikon Android; di JSX/HTML ditulis `PUHH&amp;IN`). `productName` Windows = `PUHH&IN` (sejak 2026-10-20; folder instalasi, menu Start, nama installer `PUHH&IN_3.0.4_x64-setup.exe`). Berkas utama terpasang tetap `sipuhh.exe` (nama biner Cargo, bukan productName). `installer.nsh` mencopot otomatis instalasi lama bernama `PUHH` (kunci Uninstall `PUHH`) sebelum memasang. Ada dua pemasangan `PUHH`/`PUHH&IN` berdampingan hanya bila pencopotan otomatis itu gagal. Merek tampilan di layar lain = `PUHH&IN` (di JSX/HTML ditulis `PUHH&amp;IN`); versi aplikasi (sekarang **3.0.15**) di `backend-rs/src/sistem.rs` (`APP_VERSION`, dilayani `/api/version`), `frontend/package.json` (dibaca `useUpdateCheck`), `src-tauri/tauri.conf.json`, dan `src-tauri/Cargo.toml` — keempatnya harus sama (diperiksa `node scripts/cek_versi.mjs [vX.Y.Z]` dan workflow `rilis.yml`), installer memakai angka itu (`PUHH&IN_<versi>_x64-setup.exe`). **Membagikan versi baru:** Pengaturan → Update Otomatis diisi repo `owner/repo` + token (repo privat), lalu buat GitHub Release bertag `v<versi>` (bukan draft/prerelease) dan lampirkan `PUHH&IN_<versi>_x64-setup.exe`; aplikasi terpasang membandingkan `releases/latest` dengan versinya sendiri (disimpan server 6 jam) lalu menampilkan banner berisi tautan unduh berkas `-setup.exe`. Nama teknis tetap `sipuhh`: nama biner/paket Cargo, nama container, kunci localStorage, `identifier` (`com.itci.puhh`), dan nama berkas **jangan** diganti — `identifier` menjaga data pengguna (localStorage WebView) dan paket Android; mengubahnya membuat pengguna kehilangan sesi/pengaturan.
- **Istilah baku di layar** (teks UI, bukan nama variabel/komponen): Unduh (bukan Download), Unggah (Upload), Ekspor (Export), Impor (Import), Muat ulang (Refresh), Pratinjau (Preview), Buat (Generate; "Proses" bila berarti memproses daftar ID), Tanggal (bukan Tgl), batang (bukan btg), `Volume (m³)`, keadaan kosong = "Belum ada data". **Pembeli = Customer** (satu entitas, `m_customer`; nama di layar "Pembeli", rute `/customer` dan kunci hak akses `master_customer` tetap). `m_pembeli` hanya VIEW baca-saja; tulis lewat menu Pembeli (`/api/customer`), bukan `/api/master/pembeli` (POST/PUT/DELETE sudah dihapus). `t_penjualan.id_customer` (FK, ON DELETE SET NULL) + `kode_pembeli` diisi `resolve_customer()` di `backend-rs/src/penjualan.rs` (id dari layar, lalu nama yang cocok TEPAT SATU customer); `t_penjualan.pembeli` tetap menyimpan nama saat transaksi.

### Kelas diameter & sortimen — wajib derive dari `diameter_rata_cm`

Sumber tunggal: `backend-rs/src/diameter.rs`. Jangan menulis `CASE WHEN diameter_rata_cm ...` sendiri; pakai `sql_kelas_expr(col)` / `sql_sortimen_expr(col)` (SQL untuk SELECT/GROUP BY) dan `KELAS_ORDER`. Batasnya `<= 19` / `<= 29` / `<= 39` …, **bukan** `< 20` (diameter pecahan 19,5 = KBS). App HP (`MobileKayu.tsx`) memakai batas yang sama.

**Kenapa:** kolom tersimpan `t_lhp_batang.kelompok_diameter` & `sortimen` bisa stale (mis. diameter di-edit, label lupa di-recompute). Untuk **semua hasil export** (Excel/Word/PDF) kelas & sortimen wajib derive dari `diameter_rata_cm` aktual. Aturan: ≤19 → `10-19 cm`/KBK · 20-29 → `20-29 cm`/KBS · 30-39/40-49/50-59 → `KB` · ≥60 → `60 cm Up`/KB.

Saat menambah laporan baru: pakai helper, jangan baca kolom tersimpan.

### Barcode matching — LHC ↔ Pengukuran ↔ LHP
- `t_lhc.id_barcode` = format flat (mis. `1907A01ITCI0000000000796370`).
- `t_lhc_pengukuran.id_barcode` dan `t_lhp_batang.id_barcode` = bisa flat **atau** dengan suffix `.NN` (potongan bucking).
- Match LHC↔Pengukuran: **strip** suffix `.NN` pada sisi pengukuran/LHP: `regexp_replace(p.id_barcode, '\.\d+$', '') = lhc.id_barcode`.
- Laporan pemanenan dan dashboard (LHC vs LHP) menerapkan pola ini. Pertahankan saat menambah laporan baru yang menggabungkan ketiganya.


## Testing

> **backend-rs** (satu-satunya backend sejak 2026-11-05): `cd backend-rs && cargo test --lib` (uji unit, termasuk kompatibilitas token/CSRF/role/guard dengan fixture di `tests/fixtures/` + `tests/compat.rs`). Uji terhadap DB uji lokal: skrip di `backend-rs/tests/db_uji/` (lihat README-nya: balapan jual, LHP dari pengukuran, RLS, rekap). Skrip paritas dan pembangkit Python lama (`tests/paritas*.py`, `tests/gen_*.py`) sudah dihapus bersama Flask; hasilnya (templat bawaan, kerangka pratinjau, fixture) tersimpan di repo dan diubah langsung bila perlu. Tulis di Rust wajib: `butuh_izin`/`butuh_role`, koneksi dari `db::koneksi_tulis`/`db::transaksi`, nilai di-bind + cast di SQL. Dev UI lewat Rust: `VITE_API_TARGET=http://localhost:5001`.

> **Uji tulis TIDAK BOLEH menyentuh produksi.** Task VS Code / `scripts/jalan.ps1` bawaan memakai DB uji; `$env:SIPUHH_PROD="1"` baru menyambungkannya ke Supabase (pool hanya 15 koneksi — dua server dev bisa menghabiskannya dan pengguna sungguhan kena `EMAXCONNSESSION`). Skrip di `backend-rs/tests/db_uji/` menolak jalan bila server yang dituju tidak membaca DB uji lokal. Token uji di-backdate 5 menit (jam Windows vs jam server bisa selisih → "token is not yet valid (iat)"). Pastikan tak ada server lain di :5000/:5001 sebelum menjalankan task (bind gagal diam-diam dan permintaan jatuh ke server itu — pernah mendarat di produksi).

### DB uji lokal (PostgreSQL 18 Windows)

Database `sipuhh_uji` (milik role `sipuhh_uji`) di layanan Windows `postgresql-x64-18`, `127.0.0.1:5433`; URL di `backend/.env.uji` (`TEST_DATABASE_URL`, di-ignore git). Isi = restore backup terbaru `backups/sipuhh/` (data produksi tanggal backup, termasuk hash password `m_user` — jangan dibagikan) + `alembic upgrade head` (sampai 0055).

- **Buat sekali** (perlu kata sandi superuser `postgres`): perintah di komentar `scripts/buat_db_uji.sql` (kata sandi role dibaca dari `.env.uji`).
- **Isi/isi ulang**: `.\scripts\restore_db_uji.ps1 [-Backup <file.sql.gz>]` — membuat ulang database dari nol, membuat role Supabase `NOLOGIN` yang dirujuk dump, memulihkan, lalu migrasi. Menolak jalan bila URL bukan database lokal bernama `sipuhh_uji`. Galat `pg_stat_statements`, event trigger, `log_min_messages`, `vault`, dan `backslash commands are restricted` wajar (komponen khusus Supabase); periksa hasilnya: 60 tabel public, 42 trigger audit, 39 FK, 182 indeks.
- **"Hari ini" di SQL = WITA**: `(NOW() AT TIME ZONE 'Asia/Makassar')::date`, dan kolom timestamptz dibandingkan sebagai `(kolom AT TIME ZONE 'Asia/Makassar')::date` — jangan `NOW()::date`/`kolom::date` (sesi selalu UTC). Di Rust: `db::hari_ini_wita()` (tanggal) / `db::sekarang_wita()` (jam, hanya untuk teks yang dibaca orang); jangan `chrono::Local` (HF = UTC, desktop = jam Windows). Kolom `timestamptz` diisi `NOW()`/`Utc::now()`.
- **Zona waktu DB uji = UTC** (`ALTER DATABASE sipuhh_uji SET timezone TO 'UTC'`, sudah di `restore_db_uji.ps1`), sama dengan produksi dan dengan sqlx (selalu UTC). PostgreSQL Windows memakai zona OS (Asia/Kuala_Lumpur) bila tidak diset, sehingga `CURRENT_DATE`/`::date`/`TO_CHAR` berbeda antara DB uji dan produksi. Setelah mengubahnya, mulai ulang server Rust (pool koneksi lama masih membawa zona lama).
- Port 5433 = PostgreSQL 18; **jangan** pakai 55433 — jatuh di rentang port yang dicadangkan Windows (`netsh int ipv4 show excludedportrange protocol=tcp`), rentangnya bergeser antar reboot.
- Alembic ke DB uji: set `DATABASE_URL` ke URL uji di environment lebih dulu (`load_dotenv` tidak menimpa env yang sudah ada).

### Backend — Rust

```bash
cd backend-rs && cargo test --lib     # uji unit (CI: cargo test --locked)
```

Uji yang butuh DB nyata ada di `backend-rs/tests/db_uji/` dan hanya boleh diarahkan ke DB uji lokal (lihat di atas). **CI** (`test-db.yml`, sejak 2026-12-11): skema dibangun dari nol (init_db.sql → Alembic → DDL Rust saat server menyala) di PostgreSQL 17, diisi `tests/db_uji/seed_ci.sql` (data sintetis), lalu `uji_jual_banyak`, `uji_race`, `uji_lhp_pengukuran`, `uji_rls` dijalankan. Jadi migrasi/DDL yang gagal di DB kosong juga ketahuan. Uji DB baru: data yang dibutuhkan ditambahkan ke `seed_ci.sql`. Logika murni (hitung, parser, aturan izin) diuji di modul `#[cfg(test)]` berkasnya sendiri.

---

## Role & Akses

| Role | Akses |
|---|---|
| `superadmin` | Semua + Query Editor + Landing Settings |
| `admin` | Master + User management + semua operator (tapi tidak bisa PUT/DELETE transaksi — lihat `edit_required()`) |
| `operator` | Input transaksi |
| `viewer` | Baca saja |
| `industri` | **Scoped — Portal Industri saja.** Lihat penjualan yang masuk ke industrinya (IUI ITCI). Di luar hierarki ROLE_LEVEL. |

> **Akses Portal Industri:** menu "Portal Industri" (tab pita **Industri**, `config/nav.ts` field `akses`) tampil untuk SEMUA pengguna; yang boleh masuk = role `industri`, superadmin, dan role yang dicentang fitur **Buka Portal Industri** (`portal_industri`, migrasi 0056) di Hak Akses. Penjaga: `AuthUser::butuh_industri(&pool)` (`guard.rs`). Yang belum diberi akses dialihkan ke `/akses-industri` (AKSES DITOLAK di dalam kerangka aplikasi) dan melihat ikon gembok di pita (`bolehMasuk`).

Dev users: `admin_op` / `preview` / `herlan` · industri: `industri` / `industri123`


## Script Utilitas

| Script | Fungsi |
|---|---|
| `scripts/jalan.ps1 rust\|vite` | Dev lokal (DB uji bawaan) |
| `scripts/restore_db_uji.ps1`, `buat_db_uji.sql` | Buat/isi ulang DB uji |
| `scripts/backup_db.ps1` → `backend/scripts/backup_db.py` | Backup pg_dump terjadwal |
| `scripts/cek_versi.mjs` | Periksa keempat nomor versi sama |
| `scripts/init_db.sql` | Schema PostgreSQL lengkap (tanpa Alembic) |
| `scripts/migrate_drop_penjualan_fk.sql` | Drop FK `t_penjualan_id_kayu_fkey` — jalankan bila DB dibuat dari init_db.sql lama |

---

## Environment Variables

```env
DATABASE_URL=postgresql://...@host:5432/dbname?sslmode=require
SECRET_KEY=<64-char random>
JWT_SECRET_KEY=<64-char random>
JWT_COOKIE_SECURE=false   # true di production web
CORS_ORIGINS=http://localhost,http://127.0.0.1
FONNTE_TOKEN=<opsional, WhatsApp>
COMPANY_NAME=PT. ITCI KARTIKA UTAMA
TPK_NAME=TPK-ANT-KM88
BACKUP_DIR=/tmp/sipuhh_backup   # direktori sementara untuk ZIP backup
SIPUHH_DIST=<path>              # di-set otomatis oleh Tauri (lib.rs) di desktop
```

---

## PM2 Services

Alternatif `scripts/jalan.ps1` untuk dev lokal. Konfigurasi: `ecosystem.config.cjs` (sama-sama memakai DB uji, kecuali `PM2_PROD=1`).

| Port | Nama PM2 | Tipe |
|------|----------|------|
| 5001 | puhh-5001 | Rust (binary release `backend-rs/target/release/sipuhh-backend-rs.exe`) |
| 5173 | puhh-5173 | Vite (frontend, HMR, `/api` → 5001) |

**Perintah terminal:**
```bash
pm2 start ecosystem.config.cjs   # pertama kali
pm2 start all                    # setelah itu
pm2 stop all / pm2 restart all
pm2 start puhh-5001 / pm2 stop puhh-5001
pm2 logs / pm2 status / pm2 monit
pm2 save                         # simpan daftar proses
```

**Penting:** setelah mengubah `backend-rs/`, bangun ulang dulu: `cd backend-rs && cargo build --release`, lalu `pm2 restart puhh-5001`. PM2 tidak mengompilasi ulang otomatis.

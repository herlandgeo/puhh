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

### Tauri Desktop Build Pipeline

Setiap rilis installer Windows harus urut 5 langkah — melewati satu langkah mengakibatkan perubahan tidak masuk ke app terinstal:

```bash
# 1. Build frontend (update dist/ — dikemas sebagai resource "frontend_dist/")
cd frontend && npm run build

# 2. Sidecar Rust (satu-satunya backend; API + frontend di port 5000). Berkas ini TIDAK ada di
#    git (di-ignore): setelah clone baru, langkah 2 wajib dijalankan dulu.
cd backend-rs && cargo build --release
cp backend-rs/target/release/sipuhh-backend-rs.exe frontend/src-tauri/binaries/sipuhh-backend-rs-x86_64-pc-windows-msvc.exe

# 3. Build Tauri installer. `npm run tauri build` menjalankan beforeBuildCommand `npm run build`
#    yang gagal karena '&' di nama folder merusak shim npm — dist sudah dibangun di langkah 1:
cd frontend && node node_modules/@tauri-apps/cli/tauri.js build --config '{"build":{"beforeBuildCommand":""}}'

# 4. Instal dari installer baru
# Output: frontend/src-tauri/target/release/bundle/nsis/PUHH&IN_<versi>_x64-setup.exe
# (GitHub mengganti '&' di nama aset → tampil sebagai PUHH.IN_<versi>_x64-setup.exe; banner pembaruan cukup mencari akhiran -setup.exe)
# (MSI tidak lagi dibangun: WiX tak meng-escape '&' di nama produk -> candle.exe gagal; `bundle.targets` = ["nsis"])
```

> **Tanpa Flask/PyInstaller sejak 2026-11-05.** `tauri.conf.json` mengemas satu `externalBin` (`sipuhh-backend-rs`) + resource: (TANPA `.env`: kunci ada di `%ProgramData%/PUHHIN/sipuhh.env` per komputer, JWT per instalasi `jwt.key`, lihat `docs/KUNCI_DESKTOP.md`) `backend/templates/{bap,lmkb,lmkb_industri}/`, `backend/assets/`, `backend/fonts/` (wajib ada di mesin pembangun; berlisensi, tidak di git), `frontend/dist/` → `frontend_dist/`. `lib.rs` mengirim `SIPUHH_BACKEND_DIR` (= resource/backend, baca saja), `SIPUHH_DIST`, `SIPUHH_DATA_DIR` (= app_data_dir/backend: uploads, templat yang diunggah, `_riwayat`; folder instalasi perMachine tidak bisa ditulis) dan `FLASK_URL=""`. Templat bawaan disalin ke folder data saat mulai (`lokasi::siapkan_data`, sidik `.bawaan.json`: templat bawaan rilis baru menimpa salinan yang belum diubah pengguna). **Rust TIDAK boleh lagi memakai `env!("CARGO_MANIFEST_DIR")` untuk folder data** — jalur itu hanya ada di mesin pembangun; pakai `crate::lokasi::*`.
>
> Nama proses sidecar saat terpasang = `sipuhh-backend-rs.exe` (Tauri membuang akhiran target). `installer.nsh`, `wix/tutup-aplikasi.wxs`, dan `bersihkan_sidecar_lama()` tetap juga menyasar `sipuhh-backend.exe` (sidecar Flask dari instalasi lama) supaya pemasangan ulang di atas versi lama tidak minta End Task.
>
> `lib.rs` mengirim `SIPUHH_PARENT_PID`; Rust `main.rs` `induk::awasi()` menunggu PID itu (`WaitForSingleObject`) lalu keluar, jadi jendela yang di-End Task/crash tidak meninggalkan sidecar yatim. Tauri window navigate ke `http://127.0.0.1:5000` setelah port terbuka.

#### Alur rilis (wajib, sejak 2026-12-10)

Rilis 3.0.10–3.0.12 sempat di-tag dari branch fitur tanpa CI; alur ini mencegahnya terulang.

1. Kerjakan di branch fitur → buka PR ke `master` → **Uji Frontend** + **Uji Backend Rust** hijau → merge.
2. Di `master`: naikkan versi di keempat berkas (lihat *Nama aplikasi* di bawah), lalu `node scripts/cek_versi.mjs` harus "Semua versi = X".
3. `git tag vX.Y.Z` pada commit master itu → `git push origin vX.Y.Z`. Tag memicu **Periksa Rilis** (`rilis.yml`: versi = tag, commit ada di master) dan kedua workflow uji.
4. Setelah ketiganya hijau: bangun installer (5 langkah di atas) dari commit tag itu, `gh release create vX.Y.Z <installer>`.
5. Deploy HF (web + backend app HP) dari commit yang **sama**, lalu pasang installer. Urutan: HF dulu, desktop sesudahnya — keduanya memakai satu Supabase dan DDL Rust berjalan saat start (lihat *Migrasi*), jadi server dan klien jangan berbeda versi lama-lama.

Tag yang gagal **Periksa Rilis** tidak dirilis: hapus tag (`git push origin :refs/tags/vX.Y.Z`), perbaiki, tag ulang.

#### Regenerasi Icon

Sumber: `icon puhh.jpeg` di root repo. Jika perlu regenerasi semua icon (favicon, Tauri, PWA):

```bash
# Jalankan script Pillow (Pillow 11+ required)
python gen_icons.py   # buat dulu, hapus setelah selesai
```

Icon yang di-generate: `frontend/public/favicon.ico` (multi-size), `apple-touch-icon.png` (180px), `icon-192x192.png` (PWA), `puhh-logo.png` (transparan, untuk UI sidebar), `frontend/src-tauri/icons/icon.ico` (multi-size Windows), semua PNG sizes Tauri. File `.icns` (macOS) tidak bisa di-generate dari Windows — biarkan file lama.

Setelah regenerasi icon → wajib ulangi 5 langkah build pipeline.

#### Icon Cache Windows

Setelah reinstall, icon lama bisa ter-cache. Clear dengan PowerShell:

```powershell
Stop-Process -Name explorer -Force
Remove-Item "$env:LOCALAPPDATA\IconCache.db" -Force -ErrorAction SilentlyContinue
Remove-Item "$env:LOCALAPPDATA\Microsoft\Windows\Explorer\iconcache*" -Force -ErrorAction SilentlyContinue
Start-Process explorer
```

---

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

### Migrasi (Alembic langsung — bukan Flask-Migrate)

`backend/migrations/` pakai Alembic murni (raw SQL via `op.execute()`, tanpa SQLAlchemy ORM/model). **Tidak** terinstal Flask-Migrate, jadi `flask db <cmd>` akan error `No such command 'db'`.

```bash
# Jalankan semua migrasi pending
cd backend && alembic upgrade head

# Buat file migrasi baru (kosong, isi manual di upgrade()/downgrade())
alembic revision -m "deskripsi singkat"

# Rollback satu versi
alembic downgrade -1

# Cek versi terkini di DB
alembic current
```

| Versi | Isi |
|---|---|
| 0001 | Baseline schema lengkap |
| 0002 | Unique partial index penjualan-stok |
| 0003 | Tabel app_config |
| 0004 | Tabel stapel_meter |
| 0005 | Label kelompok_diameter |
| 0006 | Kolom gr/vol_gr di t_lhp_batang |
| 0007 | Drop FK t_ba_detail.id_kayu (sama pattern dengan t_penjualan, support bucking) |
| 0008 | Tabel m_role_permission + seed 75 fitur (matrix hak akses superadmin) |
| 0009 | Tag TPK Hutan KM88 |
| 0010 | Link t_penjualan ↔ t_stapel_meter |
| 0011 | Tambah nilai `industri` ke enum `role_user` (Portal Industri) |
| 0012 | Tabel `t_produksi_olahan` (produksi kayu olahan Portal Industri — legacy) |
| 0013 | `t_produksi` + `t_produksi_bahan` + `t_produksi_hasil` + `t_penjualan_olahan` (produksi flow header/detail + penjualan produk) |
| 0014 | `m_tarif_psdh_dr` (tarif PSDH/DR per jenis × sortimen × tahun) |
| 0015–0048 | lihat berkasnya di `backend/migrations/versions/` (mis. 0042 laporan harian, 0043 kode TPn, 0046–0047 trigger audit, 0048 indeks relasi) |
| 0049 | `t_daftar_kayu_terima` (keterangan Daftar Kayu Diterima & Diperiksa per SKSHHK) |
| 0050 | `t_penggunaan_kb_dok` (penanda tangan Laporan Harian Penggunaan Kayu Bulat per tanggal) |
| 0051 | Penanda user online (`m_user.last_seen`/`last_halaman`) |
| 0052 | Satukan Pembeli & Customer: `t_penjualan.id_customer`, `m_pembeli` jadi VIEW, FK penjualan olahan → `m_customer` |
| 0053 | `m_customer_po_blok`: rincian PO/Kontrak per blok (volume + harga Meranti/RC/KI per blok, FK `m_blok_rkt`) |
| 0054 | `m_customer_perpanjangan_blok`: volume tambahan per blok pada perpanjangan kontrak |
| 0055 | Harga Meranti/RC/KI per blok pada perpanjangan (`m_customer_perpanjangan_blok.harga_*`, CHECK ≥ 0) |
| 0056 | Izin `portal_industri` ("Buka Portal Industri") di `m_role_permission`; bawaan hanya superadmin |
| 0057 | `t_tarif_psdh_lhp`: tarif PSDH/DR per No. LHP × spesies × sortimen (sumber satu-satunya estimasi laporan PSDH/DR) |
| 0058 | `t_ba_stok_opname`: isian manual BA Stok Opname per tahun (JSONB: tanggal/tempat BA, surat tugas, SK RKT, target RKTPH, tim, pimpinan, kesimpulan) |
| 0059 | `t_psdh_stapel`: tarif + billing/NTPN PSDH/DR kayu stapel per No. LHP stapel (`t_dr_psdh` ber-FK ke barcode batang, jadi stapel butuh tabel sendiri; Rust juga membuatnya bila belum ada) |
| 0064 | Alur persetujuan + DKDS/Afkir KB + angkutan: `m_persetujuan_alur` (per modul lhc/pengukuran/lhp/stapel/penarikan/plugin/sipashut/master: aktif, peninjau INT[], penyetuju INT[]; Master → **Alur Persetujuan**, superadmin), `t_persetujuan` (tulis yang DITAHAN: metode, jalur, badan mentah — JSON maupun multipart — status menunggu/ditinjau/disetujui/ditolak/dibatalkan/gagal, `riwayat` JSONB). `t_penjualan_olahan`/`t_dkds` + `identitas_alat_angkut`, `nama_driver`; `t_dkds.jenis_dokumen` DKDS\|AFKIR (kayu olahan afkir = dokumen yang sama, ikut mengurangi stok). `t_afkir_kb(_batang)` + enum `status_batang` nilai `AFKIR` (DKDS/Afkir kayu bulat aplikasi utama). SQL sumber = `backend-rs/src/skema_tambahan.rs` (Rust menjalankannya saat mulai) |
| 0063 | Penjualan produk olahan Portal Industri: `t_penjualan_olahan.no_dko` (No. DKO), `t_penjualan_olahan_item.no_po_ko` → TEXT, tabel `t_penjualan_olahan_po` (alokasi volume set ukuran per No. Po.KO). Tiap set ukuran WAJIB memilih ≥ 1 Po.KO dari produksi (`GET /api/industri/po-ko?jenis_produksi=&kode_tpk=` → produksi/terjual/sisa per Po.KO × kelompok); stok Po.KO dicatat PER KELOMPOK JENIS: Po.KO yang tidak memproduksi kelompok set ukuran ditolak, kelompok wajib bila Po.KO punya kelompok, volume dialokasikan berurutan ke Po.KO terpilih, sisa kelompok kurang = 400. Form menampilkan ringkasan Po.KO terpilih × kelompok (Produksi · Terjual · Input ini · Sisa setelah input; `RingkasanPoKo`, uji `src/utils/__tests__/poko.test.ts`). Diperiksa di dalam transaksi + `pg_advisory_xact_lock` (`backend-rs/src/industri_poko.rs`, UI `pages/industri/PilihPoKo.tsx` dengan aturan alokasi yang sama). Terjual = alokasi + penjualan lama yang hanya punya teks `no_po_ko`. DKDS tidak per Po.KO; pemeriksaan stok total (produksi − jual − DKDS) tetap berlaku lebih dulu. Rust juga menjalankan skemanya (`SQL_SKEMA`) |
| 0062 | `m_dokumen_iso`: master Dokumen ISO (No. Register, nama dokumen, revisi, tanggal terbit, tanggal revisi) per laporan, tab Master → Dokumen ISO. **SEMUA kode formulir ITCI.FRM.\* dibaca dari sini** (`backend-rs/src/dokumen_iso.rs`, daftar & tempat cetak di `BAWAAN`): kop baris 1 Rekap Daftar LHP (O:R), Penjualan DKB (L:O), Laporan Rekap Penjualan (M:S); blok kop templat LMKB X2:X4 (+ halaman stapel X45:X47, kunci `lmkb_hutan`/`lmkb_antara`/`lmkb_stapel`) & Rekap Mutasi L3:L6 ditimpa `isi_kop_templat`; header BAP .docx diganti `ganti_teks_docx` (teks bawaan templat → master); BA Stok Opname, formulir industri 01.09/01.07, daftar templat (`form_no`), dan nama berkas unduhan/lampiran email. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai templat dibiarkan. Rust membuat tabel + baris bawaan bila belum ada. Kop berbagi baris judul + register (`industri_xlsx::kop_judul_register`): rentang judul dipilih simetris dari lebar kolom (`dokumen_iso::rentang_tengah`, min 34 satuan) supaya nama perusahaan tetap di tengah halaman. Superadmin bisa menambah (`POST`, kunci `dok_<waktu>`) & menghapus (`DELETE`) dokumen; baris `BAWAAN` (dipakai laporan) tidak bisa dihapus, hanya diubah/dikosongkan. **Jangan tulis kode ITCI.FRM baru di kode** — tambah baris `BAWAAN` + panggil `dokumen_iso::ambil/no_register` |
| 0061 | Nama kontraktor baku: trigger `sipuhh_rapikan_kontraktor` di `t_lhc_pengukuran`/`t_klaim_penarikan`/`t_lhp_batang` (cocokkan ke `m_kontraktor` tanpa peduli huruf/spasi/tanda baca; kosong di Pengukuran/Klaim = `PT ITCI KARTIKA UTAMA`, master `KTR-ITCI`), ganti nama master ikut memperbarui data, data lama dirapikan. SQL sumber = `backend-rs/src/kontraktor_baku.rs` (Rust memasangnya saat mulai bila trigger belum ada) |
| 0060 | Plugin aplikasi: `m_plugin_app` (paket .puhhplugin), `m_plugin_akses` (izin per user), `t_plugin_pengajuan(_baris)` (pengajuan dari plugin; Rust juga membuatnya bila belum ada) |
| 0065 | Role Viewer/Monitor = baca semua data + riwayat (audit log, daftar user), tanpa tulis |
| 0066 | `t_ba_skshhk`: isian BA SKSHHK per No. SKSHHK (SK Direksi, TPK, tanggal, GANISPH/Petugas) |
| 0067 | Hak monitor bisa dicentang superadmin per fitur (matriks hak akses) |
| 0068 | Izin `portal_industri_tulis` (Input/Ubah/Hapus Portal Industri; bawaan admin & superadmin) |
| 0069 | `m_user.akses_terbatas`: user hanya membuka modul yang dicentang superadmin |
| 0071 | `t_mutasi_kontrak`: mutasi sisa volume kontrak Meranti/RC ke PO lain pembeli yang sama (`backend-rs/src/mutasi_kontrak.rs`, Rust juga membuatnya saat mulai). Kuota efektif PO = awal + perpanjangan + masuk − keluar (`customer::mutasi_bersih`, dipakai `rekap_po`, `po-alerts`, nominal/rencana); hanya sisa belum terjual yang boleh dipindah, jadi nominal penjualan lama tak berubah, volume pindahan berharga kontrak tujuan. Batal = ditandai (`dibatalkan_pada` + alasan), tidak dihapus. `GET/POST /api/customer/{id}/mutasi`, `POST …/mutasi/{mid}/batal` |
| 0072 | Izin `sipashut_massal` ("Ubah & Hapus Massal SIPASHUT"; bawaan hanya superadmin): `POST /api/laporan/sipashut/lapor/massal` & `…/luas-petak/realisasi/massal` {aksi: hapus\|ubah, ids, tanggal…}; tanpa izin ditolak 403 sebelum masuk alur persetujuan. Realisasi luas wajib petak dari Master → Luas Petak (`PUT …/realisasi/{id}` untuk ubah). Rust juga mengisinya (`skema_tambahan.rs`) |
| 0073 | Mutasi sisa kontrak per TAHAP: `t_mutasi_kontrak.id_pp_asal`/`id_pp_tujuan` (FK perpanjangan, NULL = kontrak awal; ON DELETE SET NULL), CHECK diganti `t_mutasi_kontrak_tahap_beda` (PO sama boleh bila tahap beda). `POST /api/customer/{id}/mutasi` menerima `id_pp_asal` + `tujuan_jenis` ada\|perpanjangan_baru\|kontrak_baru (+ `baru` {nomor, tgl_mulai, tgl_berakhir, harga_meranti_rp, harga_rc_rp, keterangan}); addendum = perpanjangan, yang baru dibuat dalam transaksi yang sama. `GET …/mutasi/tahap` = kuota ± mutasi, terjual (alokasi berurutan `bagi_tahap`), sisa per tahap. Kuota & harga nominal ikut tahap (`customer::mutasi_tahap` di `lap_nominal`), perpanjangan membawa `mutasi_meranti/rc`. Rust juga memasangnya (`SQL_SKEMA`) |
| 0074 | Isi `t_penjualan.id_customer` (+ `kode_pembeli` bila kosong) pada penjualan lama dari nama pembeli yang cocok TEPAT SATU customer (aturan `resolve_customer`). Terjual per PO di Pembeli (`rekap_po`) mencocokkan `id_customer` lebih dulu, jadi ganti nama customer tak lagi menghapus realisasi. Data saja, tanpa downgrade; Rust juga menjalankannya saat mulai (`skema_tambahan::SQL`, idempoten) |
| 0075 | Mutasi sisa kontrak LINTAS KELOMPOK: `t_mutasi_kontrak.kelompok_tujuan` (NULL = sama dengan `kelompok`). `kelompok` dikurangi di tahap asal, `kelompok_tujuan` ditambah di tahap tujuan, 1 m³ = 1 m³ (mis. sisa RC → Meranti); CHECK `t_mutasi_kontrak_beda` membolehkan tahap sama bila kelompok beda. `customer::mutasi_bersih`/`mutasi_tahap` menghitung masuk per `kelompok_tujuan`, keluar per `kelompok`. Server lama di atas skema ini salah menghitung mutasi lintas kelompok → rilis HF & desktop serempak. Rust juga memasangnya (`SQL_SKEMA`) |
| 0070 | Rapikan indeks: buang indeks ganda (`idx_t_lhc_barcode`, `idx_lhc_pengukuran_barcode`, `ix_remember_selector`, `idx_tarif_psdh_dr_lookup`, constraint `t_penjualan_id_kayu_is_bucking_key`), CHECK `t_bucking.status` ∈ AKTIF/TERJUAL/AFKIR, indeks FK `t_penjualan_olahan_po.penjualan_id` & `m_plugin_akses.user_id` |

> **Siapa pemegang skema (penting, ambigu sebelum 2026-12-10):** ada DUA jalur yang mengubah skema produksi. (1) **Alembic** (`backend/migrations`, 0001–0070) — dijalankan manual, satu-satunya jalur yang punya `downgrade`. (2) **DDL Rust saat start** (`skema_tambahan.rs`, `akses.rs`, `dokumen_iso.rs`, `industri_poko.rs`, `lap_psdh_stapel.rs`, `plugin_app.rs`, `plugin_host.rs`, `user.rs`; semuanya `IF NOT EXISTS`/idempoten) — dijalankan oleh **setiap** server/sidecar desktop yang menyala, termasuk desktop pengguna yang tersambung ke Supabase. Beberapa objek HANYA ada di jalur Rust (mis. `m_bagian`, trigger LHP↔Buku Ukur). Aturan: perubahan skema baru **wajib aditif** (tambah tabel/kolom nullable/indeks; jangan ubah tipe, ganti nama, atau hapus) karena server lama (HF) bisa berjalan di atas skema yang baru dipasang desktop versi lebih baru; perubahan yang merusak = migrasi Alembic + rilis serempak HF & desktop. Objek baru ditulis di Alembic **dan** di DDL Rust bila aplikasi tak boleh jalan tanpanya; catat di tabel ini.

> **Catatan:** Jika DB dibuat dari `init_db.sql` (bukan Alembic), jalankan `scripts/migrate_drop_penjualan_fk.sql` terlebih dahulu sebelum `alembic upgrade head`.

---

## Konvensi Kode

### Backend (Rust, `backend-rs/src/`)
- Setiap handler menerima `AuthUser` (JWT wajib). Tulis: `u.butuh_role("operator"|"admin")?` atau `u.butuh_izin(&pool, "<fitur>").await?` (matriks Hak Akses `m_role_permission`, disimpan 20 dtk, `izin.rs`). `butuh_edit()` **memblokir admin (=3)** — admin adalah supervisor, bukan editor data; hanya operator dan superadmin yang bisa PUT/DELETE transaksi. Portal Industri: `butuh_industri(&pool)`. Semua di `guard.rs`/`izin.rs`.
- Akses DB lewat `db.rs`: `semua`/`semua_di`/`satu`, `semua_banyak` (banyak SELECT dalam satu perjalanan), dan untuk tulis `koneksi_tulis(pool, uid)` / `transaksi(pool, uid)` (mengisi `sipuhh.user_id` untuk trigger audit). Operasi multi-pernyataan wajib dalam `transaksi`. Nilai ke SQL selalu di-bind (`Param`/`py::sql`), cast di SQL.
- Laporan Excel: lihat *Gaya laporan seragam* di bawah (`F::lap`, total sebagai rumus).
- Export dengan TTD: `ttd_ganisph_id` dan `ttd_kasie_id` sebagai query param → query `m_petugas` by ID.

### Frontend
- **Profil UI/UX = `.ux-profile.md`** (root): patokan audit (`vectorlab-ux-skills:ux-audit`) untuk gaya perkakas padat — tipografi ≥ 11 px, target 24 px desktop / 44 px app HP, WCAG 2.2 AA, daftar larangan. Baca sebelum mengubah tata letak, CSS, atau teks layar; jalankan `ux-audit` sebelum menyatakan pekerjaan UI selesai.
- Halaman di `pages/`. Sub-panel besar di-extract sebagai fungsi komponen dalam file yang sama.
- API calls: `api.get/post/put/delete` dari `utils/api.ts` (sudah handle JWT auto-refresh). Gunakan `{silent:true}` untuk suppress auto-toast pada expected 404 (misal: cek stok).
- Toast: `toast.error(...)` / `toast.success(...)` dari `react-hot-toast`.
- Icon: `lucide-react`, `size={13}` tombol kecil, `size={16-18}` inline.
- CSS: `card` · `btn btn-primary` · `btn btn-secondary` · `btn-sm` · `input` · `tbl` · `badge` · `badge-teal` · `badge-blue` · `num` (right-align angka).
- **Format angka/tanggal: hanya dari `utils/fmt.ts`.** `fmtVol` (2 desimal layar) · `fmtVol4` (4 desimal: Portal Industri & LMKB) · `fmtNum(n,d)` · `fmtInt` · `fmtDiam` (diameter 1–2 desimal) · `fmtRp` · `fmtTgl` (10 Mar 2026) · `fmtTglSlash` (10/03/2026) · `fmtTglSlashJam` · `fmtTglHari` · `fmtKoord`. **Tanggal "hari ini" = `tglLokal()`**, jangan `new Date().toISOString().slice(0,10)` (itu tanggal UTC: sebelum 08.00 WITA masih kemarin). Jangan tulis `toLocaleString('id-ID', {...})` baru di halaman — kalau butuh varian, tambah di `utils/fmt.ts` + uji di `src/utils/__tests__/fmt.test.ts`. Perilaku khusus (mis. nol ditulis kosong di Sipashut, 0,00 untuk kuota PO) dibungkus tipis di halaman, aturan desimalnya tetap dari `fmt.ts`.
- **Kecepatan: basis data jauh.** Supabase pooler di `ap-southeast-1`; sekali perjalanan kueri 0,5–2,5 detik padahal eksekusi di server ±9 ms (diukur `EXPLAIN ANALYZE` vs waktu klien). Jadi yang menentukan bukan indeks, melainkan **jumlah kueri per layar**. Aturan: gabungkan agregat jadi satu kueri (lihat `summary` dan `stok_produk_semua` di `backend-rs/src/industri.rs`). Rust belum punya singgahan untuk layar ringkasan; yang disimpan di memori hanya data yang dibaca di setiap permintaan (matriks izin `izin.rs` dan akses bagian `akses.rs`, 20 detik). **Batas pool sengaja ramping** karena session pooler Supabase hanya 15 client: Rust `min 0, max 3, idle 15 dtk` (`main.rs`) (desktop yang menganggur melepas semua jatahnya; transaction pooler 6543 TIDAK bisa dipakai — sqlx gagal acak "prepared statement does not exist", diuji 2026-11-23), `acquire_timeout` 15 dtk, `statement_cache_capacity(0)`. Kueri dashboard `overview` di Rust dikirim dalam **satu perjalanan** (`db::semua_banyak`: banyak SELECT tanpa parameter dipisah `;`, protokol simple-query, hasil per pernyataan dengan format JSON sama dengan `semua_di`; dulu 14 perjalanan berurutan = 7–35 dtk) — bukan `try_join!` (paralel menyita seluruh pool). Pakai `semua_banyak` untuk layar ringkasan lain yang kuerinya tanpa masukan pengguna mentah. `/auth/me` = satu kueri (akun + izin + plugin, `SQL_ME`), dan `useAuth` langsung memakai sesi tersimpan (`sipuhh_me`) lalu memperbaruinya di latar (denyut `/auth/ping` pertama ditunda 8 dtk). **Koneksi putus sesaat** (os 10054, DNS 11001, baca terpotong, TLS) → `db::galat_koneksi` → 503 "Koneksi ke basis data terputus sesaat" + header `x-sipuhh-db-putus`; middleware `db::ulang_bila_putus` mengulang GET/HEAD otomatis (0,4 lalu 1,2 dtk), tulis TIDAK diulang. Pool: `max_lifetime` 10 menit + `test_before_acquire`.
- **Simpanan service worker** (`vite.config.js` `runtimeCaching`): `/api/(penjualan|industri|produksi|audit|admin|auth|user|laporan/nominal)` = `NetworkOnly` (data usaha tak boleh tertinggal di peramban pengguna); sisanya `NetworkFirst` masa simpan **1 jam**. Bila jawaban datang dari simpanan (umur > 2 menit menurut header `Date`), `pantauDataTersimpan()` di `utils/api.ts` memberi tahu `Layout.tsx` → pita "DATA TERSIMPAN - terakhir diperbarui …".
- **Gaya perkakas** — blok `GAYA PERKAKAS` di **akhir** `src/index.css` menimpa token dan komponen dasar: netral abu-kebiruan (`--c-bg #eef1f5`, `--c-surface2 #f3f5f8`, `--c-border #d9e0e8`), aksen navy `#1e3a5f` + biru `#2563eb`, sudut 5–6 px, bayangan nyaris nol, `.btn`/`.input` ramping, `.tbl` padat tanpa baris selang-seling. Semua halaman ikut karena memakai token & kelas yang sama — **jangan** menambahkan warna/ukuran baru langsung di halaman. Mengembalikan gaya lama = hapus satu blok itu. **Dark mode** = abu-abu gelap netral tanpa rona biru (`--c-bg #1c1d20`, `--c-surface #26282c`, `--c-border #35383e`), diatur di blok `:root[data-theme="dark"]` terakhir di `index.css`; grafik Recharts memakai `var(--c-*)` untuk sumbu/grid/tooltip supaya ikut tema (jangan hard-code hex terang).
- **Nama aplikasi = `PUHH&IN`** (judul jendela Tauri, `<title>`, manifest PWA, label ikon Android; di JSX/HTML ditulis `PUHH&amp;IN`). `productName` Windows = `PUHH&IN` (sejak 2026-10-20; folder instalasi, menu Start, nama installer `PUHH&IN_3.0.4_x64-setup.exe`). Berkas utama terpasang tetap `sipuhh.exe` (nama biner Cargo, bukan productName). `installer.nsh` mencopot otomatis instalasi lama bernama `PUHH` (kunci Uninstall `PUHH`) sebelum memasang. Ada dua pemasangan `PUHH`/`PUHH&IN` berdampingan hanya bila pencopotan otomatis itu gagal. Merek tampilan di layar lain = `PUHH&IN` (di JSX/HTML ditulis `PUHH&amp;IN`); versi aplikasi (sekarang **3.0.15**) di `backend-rs/src/sistem.rs` (`APP_VERSION`, dilayani `/api/version`), `frontend/package.json` (dibaca `useUpdateCheck`), `src-tauri/tauri.conf.json`, dan `src-tauri/Cargo.toml` — keempatnya harus sama (diperiksa `node scripts/cek_versi.mjs [vX.Y.Z]` dan workflow `rilis.yml`), installer memakai angka itu (`PUHH&IN_<versi>_x64-setup.exe`). **Membagikan versi baru:** Pengaturan → Update Otomatis diisi repo `owner/repo` + token (repo privat), lalu buat GitHub Release bertag `v<versi>` (bukan draft/prerelease) dan lampirkan `PUHH&IN_<versi>_x64-setup.exe`; aplikasi terpasang membandingkan `releases/latest` dengan versinya sendiri (disimpan server 6 jam) lalu menampilkan banner berisi tautan unduh berkas `-setup.exe`. Nama teknis tetap `sipuhh`: nama biner/paket Cargo, nama container, kunci localStorage, `identifier` (`com.itci.puhh`), dan nama berkas **jangan** diganti — `identifier` menjaga data pengguna (localStorage WebView) dan paket Android; mengubahnya membuat pengguna kehilangan sesi/pengaturan.
- **Kerangka perkakas** (`Layout.tsx`): navigasi ada di **pita atas**: bar judul 36 px (logo, judul layar, tombol **Cari perintah Ctrl+K**, cari data, tema, lonceng, akun) + baris tab kelompok dengan tombol **Beranda** (ke halaman depan) di ujung kiri + isi pita + tab dokumen. Ketiganya ada di satu wadah yang **tingginya diukur `ResizeObserver`** (`tinggiKepala`), dipakai untuk `paddingTop` isi dan posisi panel — jangan kembali memakai angka tetap, pita bisa berubah tinggi saat teks tombol membungkus atau grup halaman bertambah; sidebar navigasi sudah dihapus. Sisi kiri kini **panel penyaring** (`components/PanelSamping.tsx`): halaman mengisinya lewat `usePanelSamping(node, deps)` dan panel hanya muncul bila diisi (lebar 250 px, bisa ditutup, tersimpan di `localStorage['sipuhh_panel']`). Tab pita ikut rute aktif. Di bawah 768 px pita disembunyikan dan dipakai drawer lama.
- **Bar status & Ctrl+K** (`components/BarStatus.tsx`, `components/CariPerintah.tsx`, dipasang sekali di `Layout.tsx`): bar status menempel di bawah (tinggi 24 px, `main` diberi `paddingBottom: 24`). Halaman menaruh angkanya sendiri lewat `useStatusHalaman(teks, deps)` — contoh di `PenjualanPage.tsx`. Daftar perintah Ctrl+K dibangun dari `config/nav.ts` + `canSeeNav`, jadi **jangan** tulis daftar layar kedua di `CariPerintah.tsx`.
- **Pita perintah** (`components/PitaPerintah.tsx`): halaman **mengirim** grup perintahnya ke pita di kepala layar lewat `usePitaHalaman(grup, deps)` (dipakai `PenjualanPage.tsx` dan `Dashboard.tsx`); `Layout.tsx` merendernya di sebelah grup navigasi. Jangan menggambar pita sendiri di badan halaman — ekspor default `PitaPerintah` hanya untuk purwarupa. Entri `false`/`null` diabaikan sehingga perintah bergantung hak akses cukup ditulis `hasRole('operator') && {…}`; grup dengan `render` menerima elemen bebas (mis. `TombolPratinjau`).
- **Tabel atribut** (`components/TabelAtribut.tsx`, gaya ArcGIS Pro): semua daftar data utama (LHC, Pengukuran, LHP, Bucking, Stapel, Penarikan, Penjualan, Customer, User, Audit, tab Master, tab daftar Portal Industri, Peta) memakai komponen ini — kolom nomor baris, urut per kolom, lebar kolom digeser, pilih baris Ctrl/Shift, Σ kolom `jumlah:true` di kaki, Salin (TSV ke Excel/Word). Data per halaman server → `kaki={<Halaman …/>}`. Tabel laporan berkop/rowSpan tetap `<table className="tbl">` (ikut gaya kisi lewat CSS di akhir `index.css`). Halaman yang tertanam di halaman lain (mis. `BuckingPage embedded` di LHP) mengirim `false` ke `usePitaHalaman`/`usePanelSamping`/`useStatusHalaman` supaya tidak menimpa milik induk.
- **Penyaring baku** (`components/Saring.tsx`, sejak 3.0.8): halaman data utama menaruh penyaring di panel kiri dengan urutan grup Pencarian → Periode → Lokasi → Kayu → Status → `TombolBersihkan` → Ringkasan. Pakai `KotakCari` (terapkan sendiri 400 ms, Enter seketika), `PilihSaring` (label + "Semua …"), `RentangTanggal` ("Dari tanggal"/"Sampai tanggal"), dan opsi `OPSI_KELOMPOK` (nilai DB `Meranti`/`RC`/`KI`, label panjang)/`OPSI_SORTIMEN`/`OPSI_KELAS_DIAMETER`/`OPSI_TAHUN`; chip memakai `labelOpsi`. Sub-tab (Laporan, Master, Portal, Penarikan) tetap baris `.bf` di atas tabel. Teks baku: penyaring kosong = "Semua <benda>" (huruf kecil), isian formulir belum dipilih = "— Pilih <benda> —". API `/lhp` & `/pengukuran` menerima `sortimen` (diturunkan dari diameter); `/pengukuran` juga `ada_buku_ukur=1`.
- **Buat LHP dari Pengukuran** (`POST /lhp/generate-dari-pengukuran` {pengukuran_ids, no_lhp, tanggal_lhp}) memakai `lhp_unggah::simpan` yang sama dengan unggah Excel: ID batang tetap ID pengukuran, sortimen dari diameter, kontraktor ikut, batang yang belum di Buku Ukur dilaporkan per baris (bukan menggagalkan semua). Uji: `backend-rs/tests/db_uji/uji_lhp_pengukuran.py`.
- **KPI & penyaring aktif**: angka pokok layar = `components/KpiStrip.tsx` (jalur sel bergaris, **selalu terlihat**; jangan kembali ke kartu besar/tombol "tampilkan angka"). Di Portal Industri `Kpi` (kerangka.tsx) adalah satu sel — bungkus dengan `<div className="kpi-sel">`. Penyaring yang sedang berlaku = `components/ChipFilter.tsx` (chip bisa dicabut satu-satu); `TabelAtribut` menerimanya lewat prop `chip`/`bersihkan`, `GrupPanel` punya prop `aktif={n}` (lencana jumlah). Bilah penyaring di sub-tab pakai kelas `.bf`.
- **TypeScript penuh**: seluruh `frontend/src/` sudah `.ts/.tsx` (tidak ada `.js/.jsx` lagi; `tsconfig.json` tanpa `allowJs`, `strict`, `useUnknownInCatchVariables:false` untuk pola `catch (e) { e.response?.data?.error }`). `npm run typecheck` wajib bersih dan ikut CI. Baris data API: `types/entities.ts` memuat interface per entitas (kolom persis SELECT di route; NUMERIC = `Angka` karena Flask mengirim Decimal sebagai string, tanggal = `Teks`) — sudah ada `AkunUser`, `LhpBatang`, `Customer`, `CustomerPo`, `BeritaAcara`, `Bucking`, `Lhc`, `Pengukuran`, `Penarikan`, `Penjualan`, `StapelMeter` (kolom tabel dari `information_schema`), baris daftar `PenarikanRow`/`BuckingRow`/`LhcRow`/`PenjualanRow`/`StapelRow` (kolom = SELECT route + JOIN), `types/industri.ts` (`KayuMasukRow`, `ProduksiRow`, `PenjualanOlahanRow`; agregat `::float` = number), form edit memakai `Partial<Entitas>` (mis. `Partial<StapelMeter>`), form dengan nilai awal literal dibiarkan di-infer (tanpa `<Rec>`) supaya kolom yang lupa diisi / tak direset ketahuan, serta `DaftarHalaman<T>`/`DaftarDatar<T>` (dua bentuk jawaban berhalaman); ketik panggilan dengan `api.get<…>()` supaya batasnya ikut diperiksa. Sisanya masih `Rec` (`types/data.ts`, sengaja longgar = `Record<string, any>`); ganti dengan interface khusus saat sebuah layar dirapikan. Tipe bersama diekspor dari asalnya: `Pengguna`/`NilaiAuth` (useAuth), `ItemNav` (config/nav), `Kolom<R>` (TabelAtribut generik atas tipe baris: `kunci` kolom divalidasi terhadap kolom `R`, kecuali kolom turunan yang memberi `nilai(r)`; deklarasikan susunan kolom sebagai `const kolom: (Kolom<LhcRow> | false)[] = [...]` TANPA `.filter(Boolean)` — itu menghapus tipe kontekstual dan salah ketik nama kolom lolos), `Grup`/`Tombol` (PitaPerintah), `ItemKpi`, `Chip`, `Perintah`, `OpsiKonfirmasi`, `Rentang`/`JENIS_META` (industri/kerangka). Ikon = `LucideIcon`. Impor tetap tanpa ekstensi. **`tailwind.config.js` `content` wajib memindai `ts,tsx`** — kalau tidak, kelas Tailwind di berkas `.tsx` hilang dari build produksi padahal typecheck/lint/uji/build semuanya lulus (pernah terjadi selama migrasi; ketahuan dari tangkapan layar).
- **Istilah baku di layar** (teks UI, bukan nama variabel/komponen): Unduh (bukan Download), Unggah (Upload), Ekspor (Export), Impor (Import), Muat ulang (Refresh), Pratinjau (Preview), Buat (Generate; "Proses" bila berarti memproses daftar ID), Tanggal (bukan Tgl), batang (bukan btg), `Volume (m³)`, keadaan kosong = "Belum ada data". **Pembeli = Customer** (satu entitas, `m_customer`; nama di layar "Pembeli", rute `/customer` dan kunci hak akses `master_customer` tetap). `m_pembeli` hanya VIEW baca-saja; tulis lewat menu Pembeli (`/api/customer`), bukan `/api/master/pembeli` (POST/PUT/DELETE sudah dihapus). `t_penjualan.id_customer` (FK, ON DELETE SET NULL) + `kode_pembeli` diisi `resolve_customer()` di `backend-rs/src/penjualan.rs` (id dari layar, lalu nama yang cocok TEPAT SATU customer); `t_penjualan.pembeli` tetap menyimpan nama saat transaksi.

> **PO per blok** (`m_customer_po_blok`, migrasi 0053): satu No. PO/Kontrak bisa memuat beberapa blok dengan volume & harga berbeda. Blok dipilih dari master Blok RKT (FK). `PUT /api/customer/<id>/po/<po_id>/blok` {blok:[…]} menyimpan seluruh rincian (upsert + hapus yang hilang; hanya baris yang berubah yang tercatat di audit_log); PO baru boleh membawa `blok` di `POST /po` (divalidasi SEBELUM PO dibuat). `validasi_blok()`: blok harus ada di master, tak boleh ganda, angka ≥ 0, total volume Meranti/RC ≤ volume PO (awal + perpanjangan). `rekap_po` mengirim `blok` (kontrak, harga, terjual, % per kelompok). Tiap blok juga membawa `tahap_jual` (penjualan dipecah per tahap menurut tanggal: kuota, terjual, sisa — negatif = melebihi kuota — harga, pemasukan Rp) dan `pemasukan`; `pemasukan_blok` per PO. Pelacakan memakai `_pelacakan_tahap()` + `alokasi_berurutan()` (sama dengan hitungan nominal). Pengeluaran (biaya) tidak dicatat sistem. Penjualan dari blok yang tak ada di rincian SENGAJA tidak diberi peringatan: kontrak adalah untuk pembelian kayu, bukan per blok, dan rincian blok hanya pelengkap volume/harga. **Perpanjangan** (`m_customer_perpanjangan_blok`, migrasi 0054) juga membawa blok: `POST/PUT /customer/.../perpanjangan` menerima `blok` (divalidasi sebelum menulis; total blok ≤ tambahan volume perpanjangan itu; `PUT` tanpa `blok` tetap memeriksa blok tersimpan terhadap volume baru). Kuota efektif sebuah blok = volume blok di PO (`awal_*`) + tambahan perpanjangan (`tambah_*`); blok yang hanya ada di perpanjangan tampil dengan `ada_di_po=false` (rincian; kuota & realisasinya sudah termasuk PO) dan harga mengikuti PO. **Harga dipisah per blok**: blok bervolume wajib berharga sendiri; form perpanjangan menyembunyikan harga gabungan bila ada rincian blok, form PO tetap menampilkannya sebagai harga penjualan dari blok di luar rincian. Rencana laporan Nominal = kuota PO yang sama dengan layar Pembeli (`customer::pp_tambah`). Koreksi SKSHHK (superadmin) hanya mengirim isian yang diubah; ganti No. SKSHHK ikut memindah `t_produksi_bahan.no_skshhk` dan header `t_daftar_kayu_terima`. Rekap PO di Pembeli = satu tabel per kelompok (Meranti, Rimba Campuran, Stapel bila dipakai). Form PO hanya mengedit nilai AWAL milik PO, dan batas total blok PO = volume efektif PO dikurangi yang sudah dialokasikan perpanjangan. `validasi_blok`: batas `None` = tanpa batas, `0` = batas sah. **Nominal berjenjang (berurutan)**: volume awal sebuah blok dijual dengan harga lamanya (harga blok di PO, atau harga PO) sampai habis, lalu tiap perpanjangan menurut urutan pembuatannya (`pp.id`) dengan harganya sendiri (kosong = harga awal); kelebihan di atas seluruh kuota memakai harga tahap terakhir; blok yang hanya ada di perpanjangan tidak punya tahap awal. `susun_tahap()` + `alokasi_berurutan()` (`customer.rs`, murni, diuji). Kueri penjualan memisahkan volume DALAM periode dan SEBELUM periode (`sebelum`), supaya jumlah nominal per bulan/tahun = nominal seluruh waktu; penulisan nomor PO yang beda dijadikan satu antrean (`_norm`). Tanpa perpanjangan perilakunya tetap lama (satu tahap tak terbatas). `rekap_po` mengirim `harga_tahap_<kelompok>` per blok. `nominal_penjualan_service`: penjualan dari blok berharga memakai harga blok, selain itu harga PO; item bertanda `harga_beragam` menampilkan harga rata-rata tertimbang. `t_penjualan_olahan.kode_pembeli` FK → `m_customer(kode_customer)`.
- **Zoom** (50–200 %): `hooks/useZoom` + `components/KontrolZoom` (bar status; Ctrl + roda tetikus) dipakai `Layout.tsx` (CSS `zoom` pada `.app-main`) dan Portal Industri; satu pengaturan di `localStorage['sipuhh_portal_zoom']`. Halaman pratinjau buatan backend memakai `services/zoom_pratinjau.tambah_zoom` (disisipkan di keempat templat: `pratinjau.rs`, `bap_preview_service`, `office_pdf_service` x2) dengan kunci yang sama; cetak selalu 100 %. Templat pratinjau baru wajib dibungkus `tambah_zoom`.
- **QR & Scan — total volume**: `POST /api/qr/ringkas-volume` {ids, mode: `qr`|`pindah`} menghitung total dari ID yang diketik dengan paling banyak 3 kueri (bukan satu per ID); dipakai hook `useRingkasVolume` (tunda 450 ms). Mode `pindah` = per batang, potongan ikut induknya dan dihitung sekali. `GET /qr/batch-pending` mengirim `total_volume` per batch.
- Logo app di sidebar/topnav: `<img src="/puhh-logo.png">` (transparan PNG) — **bukan** icon lucide-react.

### Arsitektur Laporan & Template

> **Gaya laporan seragam (Rust):** semua laporan di luar BAP, LMKB, dan formulir resmi Portal Industri memakai satu gaya, acuannya Klaim Penarikan & SIPASHUT: kop berlogo, header tabel biru `8FAADC` berteks hitam, baris total/subtotal kuning `FFF2CC`, tanpa pita baris, font DIN Light, total berupa rumus `SUM`. Di Rust cukup membangun sel dengan `F::lap(font, ukuran)` (`industri_xlsx.rs`) — warna lama (header gelap berteks putih, total teal) dipetakan otomatis oleh `seragam()`; laporan baru pakai `F::lap`, bukan `F::new`. Dashboard report (`dash_laporan.rs` Excel, `dash_pdf.rs` PDF lewat `printpdf` + font Helvetica bawaan) ditulis langsung dengan gaya ini.
>
> **Rumus Excel wajib ada (2026-11-10):** baris Total/Subtotal/Jumlah/Grand Total, kolom persen, jumlah batang, dan kolom turunan yang berupa identitas pasti (mis. Persediaan Akhir = Awal + Masuk − Keluar di LMKB/LMHHOK industri) ditulis sebagai **rumus** (`SUM`, `SUMIFS`, `COUNTA`, `IF(N(b)=0,…,ROUND(a/b*100,n))`, rujukan sel) — bukan angka hasil hitung server. Tulis dengan `V::RN(rumus, nilai)` / `V::RT(rumus, teks)` (`industri_xlsx.rs`, rumus + hasil tersimpan) supaya penampil tanpa hitung ulang tetap benar; di umya `set_formula(..).set_formula_result_number(..)`. Angka yang bukan identitas (nominal berjenjang per tahap harga, KPI dari kueri terpisah di Ringkasan Dashboard) tetap angka. Penghitung pratinjau (`pratinjau_xlsx.rs`) memakai hasil tersimpan `<v>` sebagai cadangan untuk rumus yang tak dikenalnya (IF/COUNTA/antar-lembar), kecuali `<v>0</v>` dan rujukan berkas luar `[1]…`.
>
> **Pratinjau (`/api/preview`) dilayani Rust** (`pratinjau.rs` + `pratinjau_docx.rs` + `pratinjau_xlsx.rs`, padanan `cetak_html_service` Flask lama): berkas sumber diambil dari endpoint unduhan lewat pintu depan Rust sendiri (`127.0.0.1:RS_PORT`), lalu .docx/.xlsx dirender ke HTML yang **persis sama** dengan renderer Flask — termasuk kekhasan openpyxl yang memengaruhi tampilan (lebar kolom bawaan 13, garis kanan/bawah sel gabung diambil dari sel kanan-bawah, `<v>-0</v>` dibaca int, penghitung rumus SUM/SUMIF(S)/COUNTIF/ROUND). Kerangka halaman (`src/pratinjau_halaman.html`) dihasilkan dari `buat_halaman` Python dengan penanda `§…§` — bila CSS/skrip pratinjau Python diubah, bangkitkan ulang. `format=pdf` (LibreOffice, `pratinjau_cadangan.rs`: satu proses `soffice`, PDF digabung lopdf; tanpa LibreOffice → 503 seperti Flask; `rapikan_tabel_docx` tidak diporting — belum diuji di mesin dev karena LibreOffice tak terpasang) dan kegagalan renderer (tampilan sederhana `office_ke_html_sederhana`, kerangka `src/pratinjau_sederhana.html`; .docx lewat `docx_html::ke_html`, .xlsx lewat umya) juga Rust. Pratinjau BAP (`/api/laporan/bap/<id>/preview`) dan BAP olahan juga Rust. Lebar dipakai untuk SEMUA kolom dalam `<col min..max>`. Beda yang disengaja dari Flask lama: Lampiran BAP tanpa garis ganda yang membelah judul ringkasan, gambar di drawing yang tak terbaca openpyxl tetap tampil.

Dua jalur output laporan:

**Excel** — dibangun dari kode dengan `rust_xlsxwriter` (laporan baru) atau mengisi templat dengan `umya-spreadsheet` (LMKB):
| Berkas | Output |
|---|---|
| `lap_lmkb_xlsx.rs` | LMKB Excel (mutasi kayu). `format=docx` di Rust = `docx_tulis::lmkb` (tak dipakai layar) |
| `bap_lampiran.rs` | Lampiran BAPB Excel |
| `lap_rekap_skshhk.rs` | Rekap SKSHHK Excel |
| `lap_sipashut.rs` | Sipashut PSDH/DR Excel |
| `lap_pemanenan.rs` | Pemanenan (LHC vs LHP) Excel |
| `dashboard_xlsx.rs` | Trend penjualan mingguan × pembeli + LineChart embed (smooth, palet identik frontend) |
| `lap_rekap_bulanan.rs` | Rekap Penjualan & Stok Kayu Bulanan, 11 sheet (dipakai endpoint `/rekap-bulanan/*`). Lihat aturan di bawah |

**Word (.docx)** — via `docxtpl.rs` yang pilih jalur:
1. Jika file `.docx` tersimpan di `backend/templates/` → diisi `docxtpl.rs` (Jinja2 lewat `minijinja`)
2. Jika tidak ada file → `docx_tulis.rs` (dibangun dari kode)

Template file dikelola via `backend-rs/src/template.rs` (8 managed templates, endpoint `/api/template/files`), yang melayani daftar/unduh berkas, `config`, `email-config` (GET/PUT), `style`, `content`, `aliases`, `variables/metadata` & `variables/preview`; `files/<k>/upload` dan `convert-markers` (marker `[NAMA]` → Jinja, `template_marker.rs`, semantik python-docx; section pertama tanpa header/footer diberi part kosong persis python-docx (`tambah_hdrftr`)) juga Rust. `files/<k>/generate`, `read-html`, `upload-html` = `template_dok.rs`: **generate** menulis templat bawaan yang disematkan di biner (`assets/templat_bawaan/`); **read-html** = `docx_html::ke_html` (port mammoth 1.9, paritas 21/21 korpus: `cargo test --lib docx_html::tests::paritas_mammoth`); **upload-html** = `docx_html::dari_html` — BUKAN tiruan htmldocx (htmldocx gagal IndexError pada colspan/rowspan sehingga templat BAP tak pernah bisa disimpan dari editor, dan membuang kop): badan diganti, gaya/penomoran/header-footer/`sectPr` templat lama dipertahankan, tabel colspan/rowspan/baris judul benar, tab → `<w:tab/>`.  **Pengisian templat .docx (BAP BASTK/BAPB, Rekap SKSHHK) = `docxtpl.rs`**: port `DocxTemplate.patch_xml` (fancy-regex) + Jinja2 (`minijinja`) + `resolve_listing` + header/footer/catatan kaki/properti inti; konteks BAP kini membawa daftar `batang` (loop `{%- for b in batang %}` di templat bawaan) seperti `_compute_bap_context`. Beda disengaja: nilai di-escape XML (docxtpl menulis `&` mentah), `fix_tables`/`fix_docpr_ids` tidak diporting. Email lampiran Rekap SKSHHK ikut memakai templat (`lap_rekap_skshhk::buat`). Simpan style/konten/alias menulis JSON persis `json.dumps(…, ensure_ascii=False)` dengan urutan kunci kiriman (`template::Urut`). **Alias kustom** (`custom_aliases`) kini juga diterapkan di konteks BAP Rust (`bap::konteks_bertipe` + `terapkan_alias`: salin variabel atau ekspresi Jinja terbatas `+ - * / // %` dan kurung; ekspresi rusak → `<error: …>`, variabel tak dikenal → `-`), jadi unduhan BAP dari Rust ikut mengisi alias. **Bantuan templat Word (Rust `template_bantu.rs`, UI `pages/master/TemplatBantu.tsx`):** (1) **Unggah = periksa + pratinjau dulu** — tombol Unggah membuka modal: berkas dipilih → `POST files/<k>/periksa` (penanda dikonversi, lalu dilaporkan variabel tak dikenal + saran nama mirip/Levenshtein, field `b.…` salah, penanda `[…]` tak dikenali, galat sintaks Jinja beserta teks paragrafnya) dan `POST files/<k>/pratinjau-uji?no_ba=|no_skshhk=` (diisi data sungguhan lewat `docxtpl`, TIDAK disimpan) tampil berdampingan → **Simpan** memanggil `/upload` biasa. Tombol **Periksa** = hal yang sama untuk templat aktif. Hanya BAP BASTK/BAPB & Rekap SKSHHK (`BISA_DIPERIKSA`). (2) **Penanda bebas** (`template_marker::penanda_ke_jinja`): tak peka huruf/spasi/tanda baca, semua variabel konteks otomatis punya penanda, sinonim (`BTG`/`VOL`/`RIMBA CAMPURAN`/`KAYU INDAH`/`KATA`/`NAMA PEMBELI`/`TANGGAL BA`), kelas diameter `30-39`/`D 30`/`60 up` → `d30`/`d60`; field baris `[B No]`, `[B Diameter]`… . Baris tabel berpenanda `[B_*]` kini diapit baris `{%tr for b in batang %}` / `{%tr endfor %}` SENDIRI — versi Flask menaruhnya di baris data sehingga docxtpl selalu gagal `unknown tag 'endfor'` (fitur loop tak pernah jalan). `GET /api/template/penanda` (JSON) + `/penanda/unduh` (Daftar Penanda Templat.docx, dibangun `docx_html::dari_html`). (4) **Riwayat versi**: setiap penulisan templat (upload, upload-html, generate, convert-markers, pulihkan) menyalin versi lama ke `backend/templates/_riwayat/<key>/<YYYYMMDD-HHMMSS>__<user>.<ext>` (30 terakhir, di-ignore git); `GET files/<k>/riwayat`, `…/riwayat/<id>/download`, `POST …/riwayat/<id>/pulihkan` (superadmin). Uji: `cargo test --lib template_` (penanda bebas, periksa, baris batang diulang).

Di frontend, `MasterPage.tsx` tab **Template Laporan** (`TabTemplateFiles`) menyediakan:
- **Edit** → buka WYSIWYG editor langsung di browser (Word-like untuk .docx, spreadsheet untuk .xlsx via SheetJS/TipTap di `TemplateEditorModals.tsx`). Jika template belum ada, auto-generate default dulu.
- **Generate** → buat file template default dari kode (mode `hybrid`)
- **Upload** → ganti file dari desktop Word/Excel
- **DL** → download untuk edit manual di desktop

TARIF PSDH/DR — **per No. LHP** (sejak 2026-11-10, migrasi 0057). Harga satuan di dokumen LHP bisa berbeda antar-LHP walau tahunnya sama, jadi tarif disimpan di `t_tarif_psdh_lhp` (`no_lhp`, `jenis` = teks spesies persis `t_lhp_batang.jenis`, `sortimen` KB/KBS/KBK, `psdh_rp`, `dr_nilai`, `dr_mata_uang` IDR|USD, `kurs_usd`; unik `(no_lhp, LOWER(TRIM(jenis)), sortimen)`, ber-trigger audit). Rust `laporan.rs` `TarifLhp`: estimasi = volume grup × tarif (bulat ties-to-even; USD × kurs, kosong = 16000). **LHP/spesies tanpa tarif = estimasi KOSONG (`null`, `tarif_source="kosong"`)** — keputusan pengguna: tidak ada tebakan dari tarif tahunan maupun dict `TARIF` lama (keduanya tidak dipakai lagi oleh laporan Rust). Per SKSHHK dihitung per LHP asal batang lalu digabung (`gabung_per_skshhk`; tarif satuan ditampilkan hanya bila sama di semua LHP-nya, `tarif_lengkap=false` bila ada LHP tanpa tarif). Simpan: `PUT /api/laporan/psdh/tarif-lhp` {no_lhp, tarif:[{jenis, sortimen, psdh_rp, dr_nilai, dr_mata_uang, kurs_usd}]} (operator+; hanya kombinasi yang ada di LHP itu; PSDH & DR kosong = hapus; satu transaksi). UI bersama `pages/laporan/TarifLhp.tsx` (`TabelTarifLhp`: salin dari LHP lain, isi kosong dari tarif tahunan) dipakai Master → Tarif PSDH/DR (tab **Per No. LHP**) dan Laporan → PSDH/DR (**Tarif & Bayar per LHP**, tarif + billing satu modal). `m_tarif_psdh_dr` (jenis × sortimen × tahun, migrasi 0014) kini hanya **acuan pengisian** (tab Tarif Tahunan). **Excel** (`backend-rs/src/lap_psdh.rs`): templat `GET /laporan/psdh/tarif-lhp/template?lingkup=belum|semua&tahun=&no_lhp=` (baris No. LHP × spesies × sortimen, batang/volume & tarif tersimpan terisi); unggah `POST /laporan/psdh/tarif-lhp/upload[?uji=1]` — `uji=1` hanya memeriksa (status baru/ubah/sama, galat per baris, estimasi), tanpa `uji` ditulis satu transaksi dan **satu galat = tidak ada yang disimpan**; baris PSDH & DR kosong dilewati (tidak menghapus). Templat juga memuat **NTPN PSDH / Tanggal Bayar PSDH / NTPN DR / Tanggal Bayar DR** (berlaku per No. LHP: cukup diisi di satu baris, isian beda antar-baris satu LHP = galat; sel kosong = nilai lama dipertahankan) → ditulis ke `t_dr_psdh` semua batang LHP itu (baris yang belum ada dibuat); kolom dikenali dari judulnya, templat lama (Keterangan di kolom 12) tetap terbaca. Jawaban unggah membawa `bayar[]` (baru/lama per LHP) + `ringkas.bayar_lhp`. Header dikenali dari sel A `No. LHP` (bukan sekadar memuat 'LHP' — baris catatan templat juga memuatnya). UI: `ModalUnggahTarif` (pop-up 3 langkah) di Master per LHP & Laporan PSDH/DR. **Laporan/rekap** `GET /laporan/psdh/download?tahun=&status=Belum|Bayar&no_lhp=` = 3 lembar gaya seragam (kop logo, header 8FAADC, total FFF2CC, total rumus SUM/SUMIFS): Rekap per LHP, Rincian per LHP (subtotal per LHP + grand total), Rekap per Spesies (+ ringkasan kelompok × sortimen). Tombol Pratinjau (`/api/preview?target=`) & Ekspor memakai URL yang sama (`urlLaporanPsdh`). Nomor LHP di data dipisah per sortimen (LHP-KB/KBS/KBK).

**PSDH/DR — tab & lembar tambahan (2026-11-11):** layar Laporan → PSDH/DR punya tiga tab: Per No. LHP (Produksi), Per SKSHHK (Penjualan), **Stapel** (`lap_psdh_stapel.rs`: `GET/PUT /api/laporan/psdh/stapel`, satu baris per No. LHP stapel, volume = Σ `t_stapel_meter_lhp.total_volume`, estimasi = volume × tarif `t_psdh_stapel`, tanpa tarif = kosong). Unduhan `/laporan/psdh/download` = 5 lembar: Rekap per LHP (+ NTPN & tanggal bayar PSDH/DR), Rincian per LHP (judul grup memuat NTPN & tanggal), Rekap per Spesies, **Per SKSHHK (Penjualan)** (`laporan::daftar_skshhk`, sumber sama dengan layar; tahun = tahun SKSHHK; + rekap per pembeli SUMIFS; dilewati bila `no_lhp` diisi), **Stapel**. Tabel layar tidak lagi diganti spinner saat memuat ulang (baris lama diredupkan) dan `html { scrollbar-gutter: stable }` — penyebab tabel "bergetar".

### Alur persetujuan input (`backend-rs/src/persetujuan.rs`, `pages/PersetujuanPage.tsx`, `pages/master/TabAlurPersetujuan.tsx`)

Middleware `persetujuan::tahan` (lapisan di luar `catat_aktivitas`): POST/PUT/PATCH/DELETE ke rute modul yang **aktif** (`modul_jalur`: `/api/lhc`, `/api/pengukuran`, `/api/lhp`+`/api/bucking`+`/api/afkir-kb` = lhp, `/api/stapel-meter`, `/api/penarikan`, `/api/laporan/sipashut/lapor|luas-petak` + `/api/laporan-harian` = sipashut, `/api/master`) oleh selain superadmin (role ≥ operator) disimpan ke `t_persetujuan` dan dijawab **202** `{menunggu_persetujuan:true, id_persetujuan, pesan}`. Dikecualikan: POST baca-saja (`BACA_SAJA`: resolve/lookup/cari-bulk) dan `?uji=1`. Alur: menunggu → Tinjau (peninjau; dilewati bila modul tanpa peninjau) → Setujui (penyetuju) / Tolak (catatan wajib); pengaju bisa Batal. **Setujui = permintaan asli DIPUTAR ULANG lewat router aplikasi** (`pasang_router` di `main.rs`, `tower::oneshot`, token akses baru atas nama pengaju, penanda `Diputar` melewati middleware) — validasi, trigger audit & aturan stok sama persis dengan input langsung; jawaban non-2xx → status `gagal` (bisa dicoba lagi / ditolak). Pengaju tak bisa meninjau/menyetujui miliknya sendiri; superadmin selalu peninjau+penyetuju semua modul. Modul `plugin` tidak lewat middleware: daftarnya menentukan siapa yang boleh Periksa/Setujui/Tolak di `/plugin?tab=review` (`plugin_host::butuh_peran`). Rute: `GET /api/persetujuan?lingkup=tugas|saya|riwayat`, `GET /persetujuan/peran`, `GET/PUT /persetujuan/alur` (superadmin), `GET /persetujuan/{id}`, `POST …/{id}/tinjau|setujui|tolak|batal`. Lonceng: `/api/notifikasi` membawa `setuju_tugas` & `setuju_diputus`. Frontend: `api.ts` mengenali 202 (`menungguPersetujuan(res)`), menampilkan toast ⏳ dan **meredam `toast.success` halaman selama 3 dtk** (supaya tidak tertulis "berhasil disimpan"). Uji: `cargo test --lib persetujuan`.

### LHP ↔ Buku Ukur ↔ Pengukuran (trigger, `skema_tambahan.rs`, 2026-11-24)
- `trg_lhp_wajib_bu` (BEFORE INSERT `t_lhp_batang`): batang LHP baru WAJIB sudah ada di `t_buku_ukur`; LHP lama tidak diperiksa. Pesan `RAISE … P0001` diteruskan apa adanya (400) oleh `db::galat_db`/`galat::ramah_sqlx`.
- `trg_lhp_sinkron_ukur` + `trg_ukur_ikut_lhp`: `t_lhc_pengukuran.status_lhp` selalu mengikuti LHP non-VOID (cocok `id_kayu` ATAU `id_barcode`) dari jalur input mana pun; data lama dirapikan saat Rust mulai. Status Buku Ukur dihitung dari LHP juga (pengukuran.rs).
- Laporan → PSDH/DR tab Per No. LHP ikut menampilkan LHP stapel (lencana Stapel, tombol membuka modal stapel).
- Zoom: `.app-main`/`.wd-kertas` diberi `maxWidth` = lebar ÷ faktor zoom, supaya zoom out melebarkan tabel.

### DKDS / Afkir kayu bulat (`backend-rs/src/afkir_kb.rs`, `pages/AfkirKbPage.tsx`, rute `/afkir-kb`)
Dokumen DKDS atau AFKIR berisi batang LHP utuh / potongan bucking (sekali pakai). Batang/potongan → status `AFKIR` (keluar dari stok `AKTIF`, tak bisa dijual); hapus dokumen → kembali `AKTIF`. Hanya AKTIF yang boleh masuk (DIBUCKING → masukkan potongannya). `POST /api/afkir-kb/resolve {ids}` (baca saja), `GET/POST /api/afkir-kb`, `GET/PUT/DELETE /api/afkir-kb/{id}`. Laporan mengeluarkannya dari stok sejak tanggal dokumen: **LMKB** (layar = kolom keluar; Excel = kolom DKDS untuk dokumen DKDS, kolom WO untuk AFKIR; `lap_lmkb::keluar_afkir`, saldo awal ikut), **BA Stok Opname** (`Data::afkir`, kolom "DKDS / Kayu Afkir / Selisih Bucking" = `Data::lain`, paragraf VII.b dan baris ringkasan layar), **Rekap Bulanan** (stok).

### Bagian user & harga perpanjangan (3.0.12)
- **Bagian** (`m_bagian` {nama, terbatas, modul[]}, `m_user.bagian` FK ON UPDATE CASCADE / ON DELETE SET NULL; `akses.rs`). Daftar bagian = Master Data → **Bagian** (`pages/master/TabBagian.tsx`, superadmin: `POST /api/bagian`, `PATCH|DELETE /api/bagian/{nama}`); batasan modul per bagian = `components/AksesBagian.tsx` di User → Hak Akses (`PUT /api/bagian`); bagian user dipilih di form Tambah/Edit User (`bagian` di `POST/PUT /api/auth/user`, superadmin, divalidasi ke master) atau tombol perisai. Batasan milik user (`akses_terbatas`) mengalahkan batasan bagian; role tetap menentukan hak tulis.
- **Harga perpanjangan** (`m_customer_perpanjangan.harga_meranti_rp/harga_rc_rp`): berlaku untuk volume tambahannya, setelah volume sebelumnya habis (`lap_nominal::hitung`). Penjualan dari blok yang dirinci tetap memakai harga blok.
- **Ruang kerja per bagian** (`config/bagian.ts`: menu + antrean per nama bagian; `components/RuangKerja.tsx` di Dashboard; tab pita pertama): hitungan antrean = `GET /api/tugas` (`notifikasi.rs`, satu kueri). `belum_klaim` masih menghitung seluruh data lama (batas tanggal belum diputuskan).
- **Penjualan ↔ kontrak (2026-12-10):** `/customer/dropdown` hanya mengirim PO berstatus Aktif (+ `blok` per PO); No. Kontrak/No. PO lama di kartu pembeli tidak lagi ditawarkan. `POST /penjualan` menolak `po_perjanjian` yang cocok PO pembeli berstatus Selesai/Nonaktif (`po_tidak_aktif`; teks yang tak terdaftar tetap boleh) dan menerima `po_perjanjian` per batang: form memilih PO bawaan = satu-satunya kontrak aktif pembeli yang memuat blok batang itu. Koreksi salah input: `PUT /api/penjualan/skshhk/{no}` {ids?, no_skshhk, no_dkb, tanggal_skshhk, id_customer/pembeli, po_perjanjian} **superadmin saja**, semua baris SKSHHK atau `ids` terpilih (Detail SKSHHK → Koreksi data); tidak memeriksa status PO (data lama boleh memakai kontrak yang kini selesai).
- **Lacak Kayu** (`/lacak-kayu?q=`, `backend-rs/src/lacak.rs`, `pages/LacakKayuPage.tsx`): satu kueri `GET /api/lacak-kayu?q=` (ID batang, barcode, ID potongan, atau barcode pohon) → LHC, pengukuran, buku ukur, klaim, LHP, PSDH/DR, bucking, scan, penjualan, afkir, produksi industri. Barcode dicocokkan tanpa akhiran `.NN`.
- **Rencana vs Realisasi** (Laporan → Internal, `?tab=rencana`; `backend-rs/src/lap_rencana.rs`, `pages/laporan/TabRencanaRealisasi.tsx`): satu kueri `GET /api/laporan/rencana-realisasi?tahun=`. Rencana = `m_rencana_operasional` tahun itu (pohon/volume/luas, bulan ukur/LHP) + potensi LHC per blok; realisasi seluruh waktu (ukur, LHP non-VOID, jual & stok, potongan bucking ikut blok/petak induk). Petak dicocokkan UPPER/TRIM; petak ber-realisasi di luar rencana tetap tampil. `susut_vol` = induk DIBUCKING − Σ potongan (`susut_ids` tertaut ke Lacak Kayu), `afkir_vol` = batang/potongan AFKIR, sehingga LHP = jual + stok + susut + afkir. Status petak (`statusPetak`, diuji `rencana.test.ts`): terlambat bila bulan rencana sudah lewat tanpa realisasi. `LaporanPage` kini memakai `useTabUrl`.
- Tanggal dari API berbentuk `Fri, 05 Dec 2025 00:00:00 GMT`: isian tanggal pakai `tglInput`, jangan `slice(0,10)`.

### Suara (`utils/sound.ts`)
Sukses (setiap tulis non-silent + unggah/unduh), gagal (setiap toast galat dari `api.ts`), tertunda (202 persetujuan), notifikasi (id belum-dibaca baru di lonceng, `useNotifikasi`). POST pencarian (`BUKAN_INPUT` di `api.ts`) tidak berbunyi. Matikan/hidupkan: tombol **Suara** di panel lonceng (`localStorage['sipuhh_suara']`).

### Asisten AI & Plugin (`backend-rs/src/asisten.rs`, `components/AsistenAI.tsx`, `components/PengaturanAsisten.tsx`)

Tombol ✦ di bar judul membuka panel chat. **Hanya baca, dijamin server — bukan oleh perintah ke model:** alat yang diberikan ke model hanya `lihat_skema`, `jalankan_sql`, `buat_berkas` (ekspor SELECT ke .xlsx/.csv, ≤ 8 lembar × 100 rb baris, disimpan di memori 1 jam hanya untuk pembuatnya, `GET /api/asisten/berkas/{id}`; model hanya menerima ringkasan jumlah baris), dan kueri plugin; setiap SQL lewat `admin_query::periksa` (satu SELECT, kata kunci tulis/DDL ditolak) + daftar `RAHASIA` (`m_user`, `t_app_config`, `m_wa_config`, katalog `pg_*`, `current_setting`, kata yang memuat PASSWORD/TOKEN/SECRET/API_KEY), lalu dijalankan di transaksi `READ ONLY` + `statement_timeout` 15 dtk yang selalu di-rollback; hasil ≤ 200 baris/40 rb karakter. `POST /api/asisten/chat` {pesan:[{role,teks}]} menjalankan putaran alat di server (maks. 10) dan mengirim `jawaban` + `langkah` (SQL yang dijalankan, tampil di panel). **Multi-penyedia** (daftar `PENYEDIA` di `asisten.rs`): Anthropic, OpenAI, Google Gemini, OpenRouter, DeepSeek, Groq, Ollama (lokal, tanpa kunci), Kustom (URL dasar bebas). Dua protokol lewat HTTP mentah (`Percakapan`): Anthropic Messages (`anthropic-version: 2026-10-21`; `output_config.effort=medium` hanya untuk model Claude 5.5, `fallbacks:"default"` + beta `server-side-fallback-2026-07-01` untuk Opus/Sonnet 5.5, `cache_control` otomatis) dan Chat Completions gaya OpenAI untuk sisanya (alat diubah `alat_openai`; pesan asisten dikirim balik tanpa field khusus penyedia, `tool_calls` utuh). Model = teks bebas (`model_sah`) + saran + `POST /api/asisten/models` {provider, api_key?, base_url?} (daftar dari `/models` penyedia). Konfigurasi di `t_app_config`: `ai_provider`, `ai_model`, `ai_url_<penyedia>` (kosong = bawaan), kunci per penyedia (`ai_api_key` untuk Anthropic — kunci lama tetap terbaca, `ai_key_<penyedia>` untuk lainnya; cadangan env `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/`GEMINI_API_KEY`/`OPENROUTER_API_KEY`/`DEEPSEEK_API_KEY`/`GROQ_API_KEY`; tak pernah dikirim ke peramban), `ai_aktif`, `ai_role_min`, `ai_plugins` JSON. Pengaturan → Asisten AI & Plugin (superadmin; `GET/PUT /api/asisten/config`). **Plugin = JSON deklaratif, tanpa kode** (`POST /api/asisten/plugin`, `DELETE /api/asisten/plugin/{id}`): `id`, `nama`, `instruksi` (ditambahkan ke prompt sistem), `kueri[]` (SELECT berparameter `:nama` → `$n`, di-bind sebagai teks; cast sendiri mis. `:n::int`; divalidasi sama dengan SQL model saat dipasang), `saran[]`. Role industri tertolak (guard global). Uji: `cargo test --lib asisten`.

**Plugin Pemasaran — dashboard & realisasi (1.1.16):** `nominal-penjualan` kini mengirim `rencana_nominal`/`total_rencana_nominal` (Rp, `lap_nominal::nilai_kuota`: tiap tahap kuota × harganya) di samping `total_rencana` (m³), plus `tgl_mulai`/`tgl_berakhir` per PO; grafik "Nominal per buyer" memakai nilai kontrak PO yang berlaku pada tahun terpilih (`rencanaBuyer`). Tab Rencana & Realisasi memecah PO seperti daftar Kontrak (`pecahKontrak`): baris kontrak awal + tiap perpanjangan (volume kepala perpanjangan), realisasi diisi berurutan, kelebihan di baris terakhir.

### Plugin Aplikasi (`backend-rs/src/plugin_app.rs`, `plugin_host.rs`, `pages/plugin/*`, `plugins/`)

**Plugin aplikasi ≠ plugin Asisten AI.** Plugin = berkas paket **`.puhhplugin`** (ZIP: `manifest.json` + satu `index.html` mandiri), dipasang superadmin di Pengaturan → Plugin Aplikasi → **Tambah dari berkas** (`POST /api/plugin-app/unggah[?uji=1]`; `uji=1` = periksa + tampilkan layanan yang diminta), disimpan di `m_plugin_app.paket` (PostgreSQL, supaya semua komputer mendapatkannya) + salinan `{dir_data}/plugins/<id>.json` (dibuka offline). Izin per user `m_plugin_akses` (`PUT /api/plugin-app/{id}/akses`); superadmin selalu boleh. `/auth/me` & login mengirim `plugins` (id); menu **Plugin** (`/plugin`, `nav.ts` `plugin:'*'`) tampil bila user punya plugin atau superadmin. **Isolasi:** `PluginHost.tsx` memuat halaman di iframe `srcDoc` + `sandbox` TANPA `allow-same-origin`; server menyisipkan CSP paling awal di `<head>` (`connect-src 'none'`, skrip/gaya hanya inline — `sisipkan_csp`). Satu-satunya akses data = jembatan `postMessage` → `POST /api/plugin-host/{id}/{metode}`, dan server menolak metode yang layanannya tidak ada di `manifest.layanan`. Layanan (`LAYANAN`): `info`, `penyimpanan` (dokumen JSON per plugin×user di SQLite `{dir_data}/plugins/host.sqlite`), `lhc` (sinkron per blok online; cari/ambil dari salinan), `master`, `pengajuan:pengukuran`, `kayu` (`plugin_kayu.rs`: `kayu.cari {ids}` = batang Pengukuran + pohon LHC menurut ID batang/barcode, satu kueri, baca saja; offline → salinan SQLite tabel `kayu` di `host.sqlite` yang diisi `kayu.sinkron` (±240 rb baris, otomatis bila kosong); `kayu.status`; `kayu.qr {ids}` = PNG QR untuk pratinjau label, tanpa DB), `printer` (`plugin_printer.rs`: ZPL diteruskan ke Zebra Browser Print `127.0.0.1:9100` di komputer yang sama, hanya bila `sistem::desktop()`; dipakai plugin `plugins/printer-label`: template Label PHL dibangun dari ukuran label, logo diunggah lalu diubah ke `^GFA` di peramban lewat penanda `{{logo_kiri:LxT}}`/`{{logo_svlk:LxT}}`, margin = `^LH`, gap ditambahkan ke `^LL` untuk media continuous, salinan = `^PQ`; ketiga QR berisi barcode batang; ukuran bawaan 3×3 inch (76,2 mm); tata letak `TATA` (pecahan label) dipakai ZPL dan pratinjau kanvas sekaligus; teks digambar Times New Roman lewat kanvas → `^GFA` (penanda `{{teks:LxT:tebal|isi}}`), jadi cetakan = pratinjau; ukuran diukur dari contoh label PT ITCI (QR 25 modul: besar ≈ 28 %, tengah ≈ 21 % lebar); template Label PHL tanpa penanda `^FXPHL2` diperbarui otomatis saat dibuka; garis tepi = pengaturan `tepi` (`^GB` ditambahkan ke setiap label, bukan dari template); logo bawaan `logo-kemenhut.png`/`logo-svlk.png` hitam di atas transparan, ikut paket lewat `build.mjs`). `PluginHost.tsx` memberi iframe `color-scheme` sesuai tema aplikasi, jadi `prefers-color-scheme` plugin mengikuti tema aplikasi. Plugin tidak bisa menulis tabel utama: pengajuan masuk `t_plugin_pengajuan(_baris)` → superadmin (layar `/plugin`, Review) **Periksa** (`ditinjau`, validasi = `unggah_pengukuran::proses(uji=true)` + cek id_kayu sudah ada) → **Setujui** (hanya bila ditinjau & lolos; ditulis `proses(uji=false)`) atau **Tolak** (catatan wajib). Pengaju bisa tarik selama belum diputus. Offline: JWT diverifikasi tanpa DB, izin dari cache SQLite (≤30 hari), PostgreSQL gagal → 30 dtk berikutnya langsung offline (`GAGAL_PADA`); `useAuth` memakai sesi terakhir (`localStorage['sipuhh_me']`) bila `/auth/me` gagal bukan 401. Tambah kemampuan plugin = tambah layanan di `plugin_host.rs` + `LAYANAN`. **Status pemakaian pohon:** `lhc.sinkron` membawa per pohon daftar barcode batang yang sudah ada di Pengukuran (`pakai_ukur`) & LHP (`pakai_lhp`, non-VOID), dicocokkan dengan barcode pohon (akhiran `.NN` dibuang); `lhc.cari {pakai: belum|sudah}`. Review superadmin memeriksa ulang LANGSUNG ke basis data (`cek_pemakaian`: belum / pengukuran / lhp / bentrok). `id_barcode` di `t_lhc_pengukuran` & `t_lhp_batang` UNIK dan unggah Pengukuran lama melewatkan barcode ganda diam-diam sebagai "duplikat" — karena itu `periksa_lengkap` (dipakai Periksa & Setujui) menggagalkan baris bentrok. **Kelola plugin ada di menu Plugin** (`/plugin?tab=kelola`, superadmin; Pengaturan hanya berisi tautan ke sana), bersama tab Plugin saya & Review pengajuan. **Terpasang per perangkat:** setiap `GET /api/plugin-app` saat online menyimpan izin user untuk semua plugin (`plugin_host::simpan_izin_semua`) dan memasang/memperbarui salinan `{dir_data}/plugins/<id>.json` plugin berizin yang belum ada/versinya lama (latar belakang, `di_perangkat:false` selama itu); salinan plugin yang dicopot di server dihapus. Offline (DB gagal ≤ 8 dtk) → daftar dari salinan perangkat + izin tersimpan (`offline:true`). Tahap pengajuan ditampilkan `components/DaftarLangkah.tsx` (daftar bernomor 1 → 4, gaya `.lk-*` di akhir `index.css`; plugin Data Ukur punya salinannya sendiri di `gaya.css` karena iframe terkurung). Plugin TIDAK disematkan di aplikasi: paket siap pasang ada di `plugins/paket/` (hasil `node build.mjs`), dipasang lewat Tambah dari berkas (opsi `izin_semua=1`). Galat basis data dicatat ke `{dir_data}/log/galat-db.log` (`db::catat_galat`, digilir > 1 MB) — di desktop: `%APPDATA%\com.itci.puhh\backend\log\galat-db.log`.

**Plugin Data Ukur** (`plugins/data-ukur/`, port aplikasi `D:\HERLAN\Data Ukur App`): TypeScript + React, `src/puhh.ts` = SDK, `src/hitung.ts` = rumus `compute_ukur_row` lama (D rata floor, %gr, vol gr, volume; ukuran bersih kosong ikut kotor termasuk panjang — beda disengaja), diuji `frontend/src/utils/__tests__/dataUkur.test.ts`. Bangun: `node build.mjs` (esbuild & React dari `frontend/node_modules`, ZIP ditulis sendiri) → `plugins/paket/data-ukur-<versi>.puhhplugin`. Panduan membuat plugin: `plugins/README.md`. Uji: `cargo test --lib plugin_`.

### BA SKSHHK — `backend-rs/src/lap_ba_skshhk.rs`, `pages/laporan/TabBASKSHHK.tsx`

BA Penerbitan SKSHHK & BA Pemeriksaan Kayu Bulat = berkas formulir SOP asli (`assets/templat_bawaan/ba_skshhk_{penerbitan,pemeriksaan}.docx`, run kode di kop disatukan) yang badannya ditulis ulang dengan pPr formulir (butir 1./2. numId 1, a./b./c. numId 2, tabel Meranti/Rimba Campuran/Kayu Indah, JUMLAH hanya di Pemeriksaan); kode kop & nama berkas dari Dokumen ISO (`ba_skshhk_penerbitan`, `ba_skshhk_pemeriksaan`). Lampiran .xlsx dibangun meniru formulir (logo `ba_skshhk_logo.jpeg`, kepala 3 tingkat, Total, Petugas). Uji: `cargo test --lib ba_skshhk` (`BA_SKSHHK_KELUAR=<folder>` menulis berkasnya).

### BA Stok Opname (ITCI.FRM.PUH.01.12.00) — `backend-rs/src/lap_ba_so.rs`, `pages/laporan/TabBAStokOpname.tsx`

Laporan → Wajib Pemerintah → **BA Stok Opname**. `GET /api/laporan/ba-stok-opname?tahun=` (isian + ringkasan), `PUT` (isian, operator+, migrasi 0058; tahun tanpa isian membawa tim/pimpinan/tempat dari tahun sebelumnya), `GET …/download?tahun=` = Excel dibangun dari kode (bukan mengisi berkas templat): lembar **BA** (I–V, VIII–IX, tanda tangan), **VI.** (jumlah keseluruhan), **VII.** (stok per lokasi × tahun produksi), **Stock** (mutasi bulanan per tahun produksi × TPK), **PSDH-DR** (per triwulan × sortimen × kelompok), **List <TPK>** (daftar pemeriksa persediaan + billing). Total memakai rumus Excel dengan nilai tersimpan (pratinjau ikut benar).
- **Satuan = batang LHP.** Batang DIBUCKING dihitung sebagai batang induknya (volume LHP) dan keluar pada SKSHHK PERTAMA potongannya — konvensi BA SO 2025 manual (stok Meranti produksi 2024 = 70 btg / 108,30 m³). Dengan itu SO awal + LHP − SKSHHK = stok akhir tanpa kolom penyesuaian. Diverifikasi terhadap BA SO 2025 yang ditandatangani: SO 2024 1.517/2.414,00, LHP 2025 5.381/10.787,65, stok 31 Des 2025 5.978/11.586,74 — semuanya sama persis.
- Tahun produksi = tahun `tanggal_lhp`. Non batang = stapel (`t_stapel_meter_lhp`, Rimba Campuran), penjualan stapel FIFO ke LHP stapel tertua; blok stapel dari segmen ke-4 No. LHP yang sama dengan LHP batang (`kunci_lhp`). Batang/stapel tanpa TPK → TPK batang terbanyak.
- Tujuan SKSHHK memuat "TPK" = "ke TPK Antara", selainnya "ke PBPHH". DKDS/kayu afkir kayu bulat (`t_afkir_kb`) keluar pada tanggal dokumennya, di kolom pengurangan lain-lain bersama selisih bucking. TPn "belum di-LHP-kan" = pengukuran ≤ akhir tahun tanpa LHP ber-barcode sama.
- PSDH/DR = volume grup LHP × tarif per No. LHP (`TarifLhp`, sama dengan laporan PSDH/DR); realisasi = LHP yang sudah ber-NTPN (`t_dr_psdh`). LHP tanpa tarif tidak dijumlah dan dicatat.
- Lembar BA memakai `Ba::jaga` (perkiraan tinggi baris) supaya tabel tidak terbelah antar halaman.

### Rekap Bulanan (`backend-rs/src/lap_rekap_bulanan.rs`) — aturan periode & konsistensi

Endpoint `/api/laporan/rekap-bulanan/download?tahun=&bulan=&ttd_id=` (+ `/preview`). 11 sheet meniru file referensi "Laporan Penjualan & Stok Kayu (Bulan X 20YY).xlsx". Diverifikasi terhadap kode + DB uji 2026-12-10 (stok = status AKTIF, Grand Total jual sama di semua lembar untuk Nov 2026 & Des 2025).

| Sheet | Isi | Periode jual |
|---|---|---|
| `Penj_<Bln>_<yy>_1` | per pembeli (industri dulu) + stok per tahun produksi | bulan itu saja |
| `Penj_Jan_<Bln>_<yy>_2` | idem | 1 Jan – akhir bulan |
| `Penj_Th_Sampai_<Bln>_<yy>_3` | idem | seluruh waktu s/d akhir bulan |
| `Jual_Per_Diameter_4` | Meranti/RC × 6 kelas diameter: jual, stok | seluruh waktu s/d akhir bulan |
| `Jual_Per_Tahun_5` | per **tahun transaksi** (`jual_tahun`) × kelompok, kolom Industri | idem |
| `Jual_Per_Mitra_Kayu_Bulat_6` | per Buyer / PO: jual, PO, sisa; stok global satu blok di bawah | idem |
| `Jual_Per_Mitra_Stapelmeter_7` | stapel per Buyer → PO | idem |
| `Jual_PerTahun_Prod_8` | per **tahun produksi** (`prod_tahun` = tahun `tanggal_lhp`) × blok: industri, jual, stok | idem |
| `Stok_Kayu_Jenis_Diameter_9` | stok per jenis × diameter | posisi akhir bulan |
| `Prod_Ukur_10`, `Prod_LHP_11` | produksi pengukuran / LHP blok RKT tahun itu (+ RKT-CO tahun lalu): s/d bulan lalu & bulan ini | — |

- Lembar 1–2 SENGAJA bukan kumulatif penuh; lembar 3–9 kumulatif **sejak awal data** sampai akhir bulan (filter `tanggal_skshhk <= akhir_bulan`, bukan sejak 1 Januari). Jangan ganti dengan `DATE_TRUNC('month')`.
- **Grand Total jual WAJIB identik** di lembar 3, 4, 5, 6, 8 (semua dari `ambil_data`, kecuali lembar 3 dari `jual_buyer`). Kelas 10-19 cm wajib ada (`KELAS6`); total ditulis sebagai rumus `SUM` atas sel, `volume_jual` tersimpan 2 desimal sehingga tidak ada selisih pembulatan. Batang tanpa diameter tidak masuk kelas mana pun di lembar 4 (saat ini 0 baris).
- Kolom "Industri" = pembeli IUI PT. ITCI Kartika Utama (`is_industri`, kata kunci sama dengan Portal Industri).
- **Stapel (lembar 7)**: hanya PO terdaftar di `m_customer_po` dengan kuota stapel > 0; penjualan dikelompokkan per customer (`id_customer`), `tujuan` hanya cadangan nama. Stok = Σ `t_stapel_meter_lhp.total_volume` − jual RC pada PO yang tampil, ditaruh di baris RC; Grand Total stok diambil sekali. Batas yang diketahui: LHP stapel dianggap Rimba Campuran semua, jadi jual stapel Meranti dan jual tanpa PO terdaftar TIDAK mengurangi stok (di DB uji per 2026-12-10 keduanya nol).
- **Stok** = batang non-VOID yang belum terjual/di-bucking pada tanggal itu **+** potongan bucking yang belum terjual (diameter/volume potongan, kelompok/jenis/blok/tahun dari induk). Batang/potongan yang masuk dokumen DKDS/Afkir (`t_afkir_kb_batang`) keluar dari stok sejak tanggal dokumennya. Hasilnya sama dengan status AKTIF bila dihitung untuk hari ini.

### Kelas diameter & sortimen — wajib derive dari `diameter_rata_cm`

Sumber tunggal: `backend-rs/src/diameter.rs`. Jangan menulis `CASE WHEN diameter_rata_cm ...` sendiri; pakai `sql_kelas_expr(col)` / `sql_sortimen_expr(col)` (SQL untuk SELECT/GROUP BY) dan `KELAS_ORDER`. Batasnya `<= 19` / `<= 29` / `<= 39` …, **bukan** `< 20` (diameter pecahan 19,5 = KBS). App HP (`MobileKayu.tsx`) memakai batas yang sama.

**Kenapa:** kolom tersimpan `t_lhp_batang.kelompok_diameter` & `sortimen` bisa stale (mis. diameter di-edit, label lupa di-recompute). Untuk **semua hasil export** (Excel/Word/PDF) kelas & sortimen wajib derive dari `diameter_rata_cm` aktual. Aturan: ≤19 → `10-19 cm`/KBK · 20-29 → `20-29 cm`/KBS · 30-39/40-49/50-59 → `KB` · ≥60 → `60 cm Up`/KB.

Saat menambah laporan baru: pakai helper, jangan baca kolom tersimpan.

### Barcode matching — LHC ↔ Pengukuran ↔ LHP
- `t_lhc.id_barcode` = format flat (mis. `1907A01ITCI0000000000796370`).
- `t_lhc_pengukuran.id_barcode` dan `t_lhp_batang.id_barcode` = bisa flat **atau** dengan suffix `.NN` (potongan bucking).
- Match LHC↔Pengukuran: **strip** suffix `.NN` pada sisi pengukuran/LHP: `regexp_replace(p.id_barcode, '\.\d+$', '') = lhc.id_barcode`.
- Laporan pemanenan dan dashboard (LHC vs LHP) menerapkan pola ini. Pertahankan saat menambah laporan baru yang menggabungkan ketiganya.

### `resolve_stok` & `cek_stok` — `backend-rs/src/penjualan.rs`
- `resolve_stok(id_kayu)` mendukung lookup by **id_kayu OR id_barcode** (batang utuh) dan **id_potongan OR id_barcode_potongan** (bucking). Selalu pakai `id_db = rec["id_kayu"]` (canonical dari DB) untuk semua INSERT/UPDATE — jangan pakai input asli user karena bisa berupa barcode.
- `cek_stok` endpoint: jika batang `status_baris='DIBUCKING'`, kembalikan `potongan_aktif: [{id, vol}]` + `tersedia: false`. Frontend pakai ini untuk tampilkan tombol "Ganti dengan potongan".

### QR batch → Penjualan — DIBUCKING auto-substitusi
- Potongan aktif (`backend-rs/src/qr.rs`): query `t_bucking WHERE id_batang_induk=%s AND status='AKTIF'`.
- `generate_qr_batch` dan `detail_batch_pending`: tambah key `potongan_aktif` ke result jika `status_baris='DIBUCKING'`.
- `ScanPage.tsx` `kirimPenjualan` (TabGenerateQR + BatchPendingTab): expand DIBUCKING → potongan IDs via `flatMap` sebelum tulis ke `sessionStorage('sipuhh_qr_ids')`.
- **Rust (`backend-rs/src/qr.rs`) melayani seluruh `/api/qr/*`**. Pencarian banyak ID (generate-batch, detail batch, pindah TPK) memakai ≤ 4 kueri untuk seluruh daftar, bukan per ID; tulisan pindah TPK = satu `UPDATE … ANY` + satu `INSERT … unnest WITH ORDINALITY` (urutan KELUAR→MASUK per batang tetap). Gambar QR dibuat crate `qrcode` + `png` (koreksi M, kotak 10 px, tepi 2): ukuran sama dengan Flask, pola piksel bisa beda (mask/segmen), isi terbaca identik — dijaga uji `qr_terbaca_kembali` (dekoder `rqrr`). Excel barcode bergaya seragam (header `8FAADC`).

### LMKB — perilaku kritis
- **Keterangan & total (Excel):** `lap_lmkb_xlsx.rs` mengisi Keterangan (Z11:AA13: KBK/KBS/KB → `N pcs,` / `M m³`) sebagai **TEKS** hasil hitung Python (`_isi_keterangan`, format Indonesia), bukan rumus; sel bantu & labelnya di sebelah TTD (I35:M37 dan I59:I61) DIKOSONGKAN. Jangan tulis catatan rumus di kolom Keterangan. `_rapikan_total` menyalin format & perataan baris data ke baris Total/Grand Total/Jumlah stapel (format kolom Stock Akhir Pcs template berbeda dari total → angka bergeser). `lap_lmkb_industri.rs`: Keterangan LMKB = stok akhir per sortimen (T14:T16 `KBK/KBS/KB : N btg, V m³`, 4 desimal), KET LMHHOK dibiarkan kosong seperti laporan yang dilaporkan (teks rumus per baris dibuang 2026-12-11 atas permintaan pengguna); baris Total/Jumlah disejajarkan (`_sejajarkan`), catatan lepas 'perkiraan STOK' (AE33) dibuang.
- **Bucking UNION approach** (`lap_lmkb_xlsx.rs` `d_bck`): potongan di-group by `_DIAM_BCK` (diameter potongan, `+1`), batang induk by `_DIAM_LOG` (diameter induk, `−1`). **Harus identik** dengan `lap_lmkb.rs` (UI). Jangan kembalikan ke net approach grouped by induk — akan beda per-baris dengan UI.
- **Stapel masuk LHP** (`_query_stapel`): `masuk` dan `sa_in` dari `t_stapel_meter_lhp.total_volume` (SUDAH LHP), bukan `t_stapel_meter` (pengukuran lapangan). `t_stapel_meter_lhp` tidak punya kolom jenis → semua volume diperlakukan **Rimba Campuran**. Pola sama di `lap_rekap_bulanan.rs`.

### Pemanenan service — driver & sumber data
`backend-rs/src/lap_pemanenan.rs` **didriver oleh `t_lhc_pengukuran`** (filter `tanggal_pengukuran`), bukan `t_lhp_batang`. Ini agar pohon yang sudah diukur (pengukuran) muncul di laporan meski belum formal LHP.
- Kolom **"LHP Batang"** = `COUNT(*)` dari `t_lhc_pengukuran` per base_barcode.
- Kolom **"LHP Vol"** = `SUM(volume_m3)` dari `t_lhc_pengukuran` per base_barcode.
- Kolom **"LHC Vol"** = dari `t_lhc` (inventori pohon, fallback ke pengukuran volume jika tidak ada di LHC).
- Tanggal "LHP" = `tanggal_pengukuran` min/max. **Tidak** query `t_lhp_batang` sama sekali.

### Rekap Penarikan & Pengukuran — berbasis KLAIM
`backend-rs/src/penarikan.rs` `rekap_klaim` (endpoint `/penarikan/rekap-pengukuran` + `/download`) membangun rekap dari **`t_klaim_penarikan`**, bukan dari seluruh `t_lhc_pengukuran`: rekap baru ada setelah klaim diinput. Susunan **periode klaim → blok → petak**; Excel (`backend-rs/src/penarikan.rs`) = satu sheet per periode + blok. Per petak: pohon (barcode induk unik, potongan `.NN` dihitung sekali), batang, volume, bucking (baris klaim berupa potongan), kontraktor, Laporan Penarikan (pohon, `t_penarikan_kayu`; NULL bila belum diinput) dan **Selisih = penarikan − pohon diklaim sampai periode itu (kumulatif)**. Hanya 2 kueri (data + daftar periode). Kolom lama (Sudah/Belum klaim, Balance, Tidak Diukur, Keterangan, filter tahun/diameter/status klaim) sengaja dibuang; daftar batang BELUM klaim tetap lewat `/rekap-pengukuran/belum-klaim`. Kolom A Excel selebar 12 supaya logo muat dan nama perusahaan di kolom B tidak menumpuk logo.

### LHC import — skip baris contoh
`backend-rs/src/lhc.rs` upload sengaja **hanya** skip baris dengan `id_barcode in {"BC-LHC-001","BC-LHC-002"}`. Jangan kembalikan filter lama yang skip kalau `kode_blok=THPB-KUKAR-RKT-2025` atau `jenis=Meranti Merah/Bangkirai` — nilai-nilai itu adalah data produksi nyata yang dulu salah dianggap dummy template. Duplikasi tetap dijaga oleh cek `id_barcode` vs file & DB di bawahnya.

---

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

### Frontend — ESLint + Vitest

```bash
cd frontend
npm run lint    # eslint.config.js (flat config)
npm test        # vitest run, uji di src/utils/__tests__/
```

- `eslint.config.js` sengaja hanya memasang aturan penanda bug: `no-undef`, aturan Hooks, `no-unused-vars`, dan larangan `confirm()`/`alert()` bawaan peramban (pakai `useConfirm()` / `toast`). Aturan gaya plugin react-hooks v7 dimatikan dengan alasan tertulis di berkasnya.
- `react/jsx-uses-vars` **wajib menyala** — tanpa itu komponen yang hanya dipakai sebagai tag JSX (mis. `<Icon />` dari prop `icon: Icon`) dilaporkan "tidak terpakai", dan menghapusnya merusak layar.
- Peringatan `react-hooks/exhaustive-deps` (45 sisa) dibiarkan sebagai sinyal; CI hanya gagal pada galat.
- CI: `.github/workflows/test-frontend.yml` (lint + typecheck + uji + build) dan `test-rust.yml` (`cargo test --locked`) berjalan di **setiap push ke branch mana pun, setiap tag `v*`**, dan PR; `rilis.yml` memeriksa tag rilis. `test-backend.yml` (pytest Flask) sudah dihapus bersama Flask.

### Backend — Rust

```bash
cd backend-rs && cargo test --lib     # uji unit (CI: cargo test --locked)
```

Uji yang butuh DB nyata ada di `backend-rs/tests/db_uji/` dan hanya boleh diarahkan ke DB uji lokal (lihat di atas). Logika murni (hitung, parser, aturan izin) diuji di modul `#[cfg(test)]` berkasnya sendiri.

---

## Backup Database Terjadwal

DB = Supabase remote (pooler). Backup via `pg_dump` yang terpasang di Windows (PostgreSQL 18; `DATABASE_URL` dari `backend/.env`), output `.sql.gz` di-rotasi.

- Script: `backend/scripts/backup_db.py` — `pg_dump --no-owner --no-privileges` → gzip → simpan `BACKUP_DIR/sipuhh_YYYYMMDD_HHMMSS.sql.gz`, rotasi simpan `BACKUP_KEEP` terbaru (default 14). Exit 0/1/2.
- Persist ke host: compose mount `./backups:/backup` + env `BACKUP_DIR`/`BACKUP_KEEP`. File muncul di `./backups/` (gitignored).
- Manual: `powershell -ExecutionPolicy Bypass -File scripts/backup_db.ps1`
- Terjadwal (Windows host): `scripts/backup_db.ps1` (menjalankan `backup_db.py` tanpa container + log ke `backups/backup.log`). Registrasi sekali via Task Scheduler — perintah `schtasks /Create` ada di header `.ps1` (default harian 02:00).
- **Restore**: `gunzip -c backups/sipuhh/sipuhh_*.sql.gz | psql "<DATABASE_URL>"` (pakai psql ≥15; dump pg_dump 17 berisi `\restrict`/`\unrestrict`). Atau via `podman compose exec`.
- **Catatan:** `pg_dump --data-only` TIDAK dipakai (dump penuh schema+data agar self-contained). Setelah recreate container (`podman compose up -d backend`) mount/env baru aktif.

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

### Notifikasi (lonceng bar judul)
`GET /api/notifikasi` (`backend-rs/src/notifikasi.rs`, SATU kueri) + `hooks/useNotifikasi.ts` (saat mulai, lalu tiap 2 menit selama tab terlihat): pengajuan plugin menunggu keputusan (superadmin → `/plugin?tab=review`), pengajuan milik user yang disetujui/ditolak 14 hari terakhir, Pengukuran > 30 hari belum LHP (`/pengukuran?belum_lhp=1`), No. LHP tanpa tarif PSDH/DR, nama kontraktor Pengukuran yang tidak ada di master (operator+). "Dibaca" = id di `localStorage['sipuhh_notif_dibaca']`; peringatan Kontrak/PO tetap dari `/customer/po-alerts` di bawahnya. Tambah jenis notifikasi = tambah kolom di `SQL` + `susunNotif`.

### User online (superadmin)
Aplikasi mengirim denyut `POST /api/auth/ping` {halaman} tiap 60 dtk (`hooks/useAuth.tsx`, berhenti saat tab tersembunyi); server menulis `m_user.last_seen`/`last_halaman` paling cepat sekali per 25 dtk (migrasi 0051; kolom juga dibuat otomatis oleh `_pastikan_kolom_online`). `GET /api/auth/online` (**superadmin saja**) = user Aktif dengan denyut < 180 dtk; `UserPage` memolingnya tiap 30 dtk → kolom **Online** (titik hijau + layar yang dibuka) dan KPI "Online Sekarang". `/api/auth/ping` DIKECUALIKAN dari audit log (`LEWATI` di `aktivitas.rs`) dan dari batasan akses (`akses.rs`) — jangan dihapus, kalau tidak audit log terkena tiap menit per akun.

### Pembaruan aplikasi & app HP
- **Cek pembaruan = server** (`backend-rs/src/sistem.rs` `/api/update-check`, wajib login, hasil disimpan 6 jam): server bertanya ke GitHub Releases dengan token dari `t_app_config`; peramban/HP TIDAK pernah menerima token. `/api/version` publik dan sengaja hanya `{app, version, company}` — dulu ikut mengirim `github_repo` + `github_token` ke siapa pun tanpa login. Versi terpasang = `APP_VERSION` di `backend-rs/src/sistem.rs` (harus sama dengan `package.json`, dst.). `hooks/useUpdateCheck.ts` membandingkan dengan `CURRENT_VERSION`; `UpdateBanner` mengarah langsung ke berkas pemasang (`.exe/.msi` Windows, `.apk` Android) bila rilis melampirkannya, jika tidak ke halaman rilis. Banner tampil di `Layout` (bukan Portal Industri) dan sebagai notifikasi di app HP. **Pengaturan → Pembaruan Aplikasi → "Cek pembaruan sekarang"** (semua pengguna) memanggil `/api/update-check?segar=1` (melewati simpanan 6 jam server, jawaban membawa `galat` bila GitHub gagal) lewat `cekPembaruanSekarang()` lalu memperbarui banner seketika (event `sipuhh:update-cek`). **Tautan luar di desktop:** WebView Tauri mengabaikan `target="_blank"` dan halaman 127.0.0.1 tak punya API Tauri → pakai `utils/bukaTautan.ts` (`bukaTautan`/`klikTautanLuar`): `POST /api/sistem/buka-tautan` {url} membuat sidecar membuka peramban bawaan (`rundll32 url.dll`, hanya https, hanya bila `SIPUHH_PARENT_PID` diset); di web → 404 → `window.open`.
- **App HP** (`src/mobile/`, Tauri Android, build `npm run android:build`): bilah bawah **Beranda · Kayu · Kontrak · Peta** (gaya `hp-*` di akhir `index.css`). **Beranda** = hero ala halaman depan (foto Pengaturan Landing, `meta.landing_foto`) + pintas Stok/Bucking/Penjualan/Peta + ringkasan `GET /api/mobile/beranda` (SATU kueri: stok, stok per kelompok, jual hari/bulan ini, bucking hari ini, tren 7 hari, `terbaru` = SKSHHK bulan ini + 7 hari terakhir; disimpan `meta.beranda_cache` untuk offline). Ketuk batang grafik 7 hari = daftar SKSHHK hari itu; kartu "SKSHHK bulan ini" bisa Daftar / Per pembeli. **Kayu** (`MobileKayu.tsx`) = sub-tab Stok (dari cache `batang` IndexedDB: AKTIF + potongan belum terjual, rekap kelompok × sortimen, cari) · Bucking · Penjualan. **Peta** (`MobilePeta.tsx`) = isi sama dengan Peta desktop: `/gis/petak-geojson` + `/gis/monitoring` (disimpan `gis.petak`/`gis.monitoring` saat sinkron), choropleth Ukur/LHP/Jual, saring blok, peta dasar Topo/Satelit/OSM; ringan: `preferCanvas`, satu lapis GeoJSON, label hanya zoom ≥ 13 & ≤ 150, popup disusun saat dibuka. **Kontrak** (`MobileKontrak.tsx`) = realisasi semua PO aktif Meranti/RC (terjual/kuota, %, sisa, hari tersisa; saring ≥ 85 % / ≤ 14 hari) dari `GET /customer/po-alerts?semua=1&pct=0&days=100000` (`semua=1` = termasuk PO yang sudah penuh; `pct=0&days` besar supaya backend lama tetap mengirim semua), disimpan `meta.kontrak_cache`. Blok yang hanya ada di rincian perpanjangan (mis. TPTJ) **termasuk** kuota & realisasi PO induknya (sejak 2026-12-10; dulu entri sendiri sehingga realisasi PO tampak turun): `pp_tambah` = GREATEST(volume kepala perpanjangan, Σ blok khusus perpanjangan); `po-alerts` satu entri per PO (`blok` selalu null); desktop menampilkan blok itu hanya di kartu Rincian per blok. **Sinkron/Unduh peta** menampilkan progres (`sync.ts` `LaporProgres`, `BilahProgres` di `MobileApp.tsx`): persen per langkah + MB diterima (server sering tanpa Content-Length). Label peta: zoom ≥ 14, ≤ 40, petak ≥ 48 px, bawaan mati (`sipuhh_hp_label`). **Login HP**: login menyimpan token perangkat (`remember`, `localStorage['sipuhh_ingat']`, 90 hari); token akses (8 jam) yang habis ditukar otomatis lewat `/auth/quick-login` di `utils/api.ts` (`segarkanHp`), validator diputar tiap pakai; Keluar mencabutnya (`/auth/forget-device`). **Notifikasi** = lonceng di header → `notifikasi.ts` menyusun daftar dari keadaan yang sudah diketahui app (kiriman gagal/menunggu, cache lapangan kosong/usang >24 jam, pembaruan, SKSHHK baru); "dibaca" = satu cap waktu di `meta.notif_dibaca_ts`. Belum ada notifikasi dorong (FCM) — itu butuh layanan terpisah. Setelah mengubah `src/mobile/`, bangun ulang APK (`android:build`); build desktop tidak memuatnya.

### Ukuran aplikasi
Sejak sidecar PyInstaller dilepas (2026-11-05) installer = cangkang Tauri + sidecar Rust + resource (templat ±4,5 MB, font, frontend). Ukuran sidecar dijaga dengan tidak menambah crate berat tanpa alasan; periksa `cargo tree` sebelum menambah dependensi.

### Pemuatan (loading) — satu bahasa visual
`ld-*` di akhir `index.css`: `.ld-cincin` (cincin bergradien, dipakai `Spinner`), `.ld-bar` (batang mengalir di tepi atas), `LayarMuat`/`KartuMuat` (`components/LayarMuat.tsx`, fallback Suspense & cek sesi), `.ld-baris` (kerangka bergelombang; baris `memuat` `TabelAtribut`). Layar pertama sebelum React siap = blok `.boot` di `index.html`; splash desktop = `splash_js()` di `src-tauri/src/lib.rs` (logo disematkan dari `src-tauri/src/splash_logo.b64`, PNG 192 px base64 dari `puhh-logo.png`; regenerasi bila logo berubah). Keduanya sengaja **putih bersih + logo + batang tipis, tanpa teks** — ubah bersama. Judul jendela Tauri sengaja kosong.

### Portal Industri (`backend-rs/src/industri.rs`, `pages/IndustriPortal.tsx`)

Akun role `industri` (mis. IUI PT. ITCI Kartika Utama) login & lihat **hanya** kayu yang masuk ke mereka (penjualan dengan pembeli industri). Endpoint `/api/industri/*`: `summary`, `penjualan` (paginated), `trend`, `skshhk/<no>/download` (DKB Excel). Semua `@industri_required()` + scope WHERE via `utils.industri.industri_where()` (parameterized LIKE keyword) — tak bisa di-bypass query param.

Tab: **Ringkasan · Kayu Masuk · Produksi · Penjualan · Rekap · DKDS · LMKB · BAP Olahan · Trend**.

> **Struktur berkas:** `pages/IndustriPortal.tsx` hanya kerangka (kepala, pilihan TPK, tab) — tiap tab ada di `pages/industri/Tab*.tsx` dan dimuat `lazy()`. Pembantu bersama (`TpkCtx`/`useTpk`, `pTpk`, `pTgl`, `FilterTanggal`, `Kpi`, `Loading`, `JENIS_META`, `KELOMPOK_OPT`) di `pages/industri/kerangka.tsx`. Jangan kembalikan ke satu berkas; angka volume portal tetap 4 desimal (`fmtVol4`).

**Tata letak Portal Industri = gaya Microsoft Word** (`pages/IndustriPortal.tsx` + blok `PORTAL INDUSTRI` di akhir `index.css`, kelas `wd-*`): bar judul biru → tab pita (tombol biru Beranda → landing page `/`, lalu tab portal; garis bawah pada tab aktif) → badan pita bergrup berlabel (Lokasi/TPK, Dokumen, Tampilan, Perintah) → area kerja abu-abu berisi **lembar putih** → bar status dengan penggeser zoom (50–200 %, tersimpan di `localStorage['sipuhh_portal_zoom']`, Ctrl+roda tetikus ikut mengubahnya; memakai CSS `zoom`, bukan `transform`, supaya modal `position:fixed` di dalam lembar tak bergeser). `BarStatus` menerima `layar`/`kanan`. Cetak (`window.print()`) menyembunyikan pita dan bar status. **Pita berganti isi per tab**: tab memanggil `usePitaHalaman([...])` (sama dengan layar utama; portal dibungkus `PitaProvider`) dan `GrupKonteks` merendernya di sebelah grup global — sudah dipakai DKDS (Buat DKDS, Muat ulang, Cetak LMKO), BAP Olahan (Buat BAP, Muat ulang), dan LMKB (menu Cetak laporan). Tombol yang dipindah ke pita DIHAPUS dari badan lembar. `?tab=dkds` membuka tab tertentu. **Kasie. PUHH & PHH** (tab LMKB) = `m_petugas.jenis='pimpinan'` yang Aktif, terpilih otomatis yang pertama; GANISPH = `jenis='ganisph'` (`/industri/petugas-list` kini hanya mengembalikan petugas Aktif). Biru Word hanya di bar judul & tab File. Periksa tanpa masuk: `/pratinjau-portal?tema=terang|gelap`.

**Tab Produksi** (`TabProduksi`): akun industri input produksi kayu olahan (gergajian/chipper/serpih) ke tabel flow baru (`t_produksi` + `t_produksi_bahan` + `t_produksi_hasil`, migration 0013 — BUKAN `t_produksi_olahan` lama). Alur: tempel/scan **banyak ID batang** di textarea → `POST /bahan-baku/resolve` (kelompokkan per kelompok jenis; tandai invalid: *tidak ditemukan* / *sudah dipakai produksi* / *duplikat*) → tambah **banyak set ukuran** hasil → `POST /produksi` (`transaction()`, insert header+bahan+hasil; `UNIQUE` jaga habis-sekali-pakai → 409 bila batang dipakai ulang). Endpoint (semua `@industri_required`, scope `industri_nama`): `POST /bahan-baku/resolve`, `GET/POST /produksi`, `GET /produksi/<id>` (detail bahan+hasil), `DELETE /produksi/<id>` (CASCADE), `GET /produksi/ringkasan`. Volume/kelompok bahan baku diambil otoritatif dari DB (re-resolve), jangan percaya kiriman client.

**Tab Penjualan** (`TabPenjualan`): jual produk olahan → `t_penjualan_olahan`. Endpoint: `GET /pembeli-list` (m_pembeli), `GET/POST /penjualan-olahan`, `DELETE /penjualan-olahan/<id>`, `GET /penjualan-olahan/ringkasan`. POST soft-check stok (produced−sold ≥ qty per jenis+kelompok) tolak oversell; `nilai` dihitung backend.

**BAP Olahan** (`/industri/bap-olahan/<id>/download` = BAST, `/bapb`): Rust `industri_bap_docx.rs` membangun ulang badan templat `templates/bap/BAP_BASTK.docx`/`BAP_BAPB.docx` dengan XML yang sama persis dengan keluaran python-docx (`backend-rs/src/industri_bap_docx.rs`): lebar kolom bawaan = (lebar halaman − margin)/kolom, baris data memakai lebar bawaan (hanya baris judul berlebar Cm), `w:tblBorders` di akhir `w:tblPr`. `/preview` = `pratinjau.rs` `pratinjau_bap_olahan`.

**Formulir cetak resmi** (`backend-rs/src/industri_dok.rs`, dibangun dari kode — bukan mengisi berkas contoh, supaya data >1 halaman tetap rapi: tiap halaman diulang utuh beserta kop & tanda tangannya):
- **ITCI.FRM.IND.01.09.00 — Laporan Harian Penggunaan Kayu Bulat** (tab Produksi, `LaporanPenggunaanKB.tsx`): batang yang dipakai produksi pada satu tanggal (dari `t_produksi_bahan` JOIN `t_produksi`). Kolom "Nomor Kayu" diisi **ID batang** (`t_produksi_bahan.id_kayu`, mis. `A1163`), bukan barcode panjang; nomor pohon dipakai bila ID batang kosong. Volume di keterangan 2 desimal. **Panjang tabel mengikuti data**: satu tabel saja selama isinya muat (≤38 baris), kolom kanan baru dipakai bila lebih panjang, >76 baris pindah halaman; blok tanda tangan ikut naik dan kode formulir pindah ke tepi kanan area cetak. Endpoint `GET /industri/penggunaan-kb[?tanggal=&tpk=]` (JSON + `dokumen` tersimpan), `POST /industri/penggunaan-kb` (simpan/ubah penanda tangan per tanggal, tabel `t_penggunaan_kb_dok`, migration 0050), `/penggunaan-kb/download[&ttd_id=]` (tanpa `ttd_id` → pakai yang tersimpan).
- **ITCI.FRM.IND.01.07.00 — Daftar Kayu Diterima dan Diperiksa** (tab Kayu Masuk, `DaftarKayuDiterima.tsx`): batang satu SKSHHK + ukuran fisik, 45 baris/halaman, baris Jumlah per halaman. Volume 2 desimal, diameter bulat. Kolom **Keterangan = kondisi kayu** dari `t_lhp_batang.keterangan` (mis. `BAIK : 0`, `Growong : 8`); nilai sampah `#N/A` tidak dicetak. Endpoint `GET /industri/kayu-diterima?no_skshhk=`, `POST /industri/kayu-diterima` (simpan/ubah keterangan), `GET /kayu-diterima/download`.
  **Keterangan dokumen disimpan** di `t_daftar_kayu_terima` (migration 0049, `UNIQUE(industri_nama,no_skshhk)` → satu baris per SKSHHK, POST = upsert): nomor & tanggal daftar, lokasi pemeriksaan, pengirim, penanda tangan kiri (`staff_id` dari `m_petugas` **atau** `staff_nama`+`jabatan_staff` diketik sendiri) dan GANISPH (`ttd_id`). Saat mencetak, urutan nilai = parameter di URL → yang tersimpan → bawaan dari data kayunya, jadi cetak tanpa parameter tetap memakai isian terakhir.
- Logo kop dari `backend/assets/logo_itci.png` (**bukan** `templates/`). Kelompok jenis dicetak panjang (`RC` → `Rimba Campuran`) lewat `nama_kelompok()`. Pratinjau+cetak jalan karena `/api/preview` termasuk prefix yang boleh diakses role `industri`.

**Tab Rekap** (`TabRekap`): `GET /rekap?tahun=&bulan=` → stok bahan baku per kelompok (kayu masuk − dikonsumsi) · stok produk per jenis+kelompok (**diproduksi − terjual − DKDS**, kolom "Dikirim DKDS") · produksi & penjualan bulan lalu/bulan ini/s.d bulan ini. Angkanya **wajib sama dengan LMKB/LMHHOK** (`/industri/lmkb/download`): stok bahan = Persediaan Akhir LMKB, stok produk per TPK = Persediaan Akhir LMHHOK (DKDS = kolom lain-lain), alur bulan ini = kolom produksi/penjualan LMHHOK (diperiksa 2026-11-05).

> **Stok produk olahan = SATU definisi: produksi − penjualan olahan − DKDS** (sama dengan Persediaan Akhir LMHHOK). Sumber tunggal: Rust `industri::{produksi_olahan, keluar_olahan, stok_bersih}`. Dipakai `/stok-produk`, ringkasan produksi, cek stok saat **jual** (`_stok_produk_detail`), dan cek stok saat membuat/mengubah **DKDS** (`stok_olahan`). Sebelum 2026-11-05 cek jual mengabaikan DKDS dan cek DKDS mengabaikan penjualan → kayu yang sama bisa keluar dua kali. Jangan menulis kueri stok olahan baru di tempat lain.

**LMKB Portal Industri** (`/industri/lmkb/download?jenis=kb|hhok|tpko|surat`) dilayani Rust (`lap_lmkb_industri.rs`, templat `templates/lmkb_industri/`). umya-spreadsheet tidak mengenal `shrinkToFit`: sel KET diberi lewat `tmpl::tambah_shrink` (tambal `styles.xml`). Templat LMHHOK sheet "4" memuat logo yang tak terbaca openpyxl → unduhan April dari Flask tanpa logo, Rust lengkap (disengaja).

> **Portal juga memakai `BarStatus` + `CariPerintah`**: `CariPerintah` menerima prop `daftar` (dipakai portal dengan `TAB_PORTAL`, satu daftar untuk tombol tab dan Ctrl+K sekaligus), dan portal dibungkus `StatusProvider` sendiri karena tidak memakai `Layout.tsx`.

Guard `guard_industri` (`backend-rs/src/guard.rs`) mengizinkan semua method di prefix `/api/industri` (POST/DELETE aman).

**Keamanan berlapis:**
1. `industri` SENGAJA di luar `ROLE_LEVEL` → `butuh_role()`/`butuh_edit()` otomatis menolak (level 0).
2. **Guard global** `guard_industri` (`backend-rs/src/guard.rs`, lapisan middleware): role industri hanya boleh `/api/industri` + `/api/auth` + health/version. **Wajib** karena banyak endpoint internal hanya meminta login tanpa `butuh_role` — tanpa guard, industri bisa baca data internal.
3. Frontend: `App.tsx` redirect industri ke `/industri`, role lain ke `/dashboard`; login (`LoginPage.tsx`) redirect by role.

Scope = `utils.industri.INDUSTRI_KEYWORDS` (`"itci kartika"`, `"iui pt. itci"`, `"iui itci"`) — dipakai bersama oleh rekap bulanan (`rekap_bulanan_service` helper → kolom Industri di `rekap_bulanan11_service`) & portal. Saat ini 1 industri (hardcode keyword). Multi-industri butuh field per-akun.

**Bootstrap admin pertama** (DB kosong, belum ada user): `POST /api/auth/setup` `{username, nama, password}` (`backend-rs/src/user.rs:256`). Otomatis ditolak 403 setelah ada user `status='Aktif'`. Backup/restore DB lokal: `podman compose exec db pg_dump -U <user> <db> > backup.sql` / `cat backup.sql | podman compose exec -T db psql -U <user> <db>`.

---

## Status Pengembangan

### ✅ Sudah Selesai & Berfungsi

| Modul | File Backend | File Frontend |
|---|---|---|
| Auth JWT (login, refresh, role) | `backend-rs/src/user.rs` | `LoginPage.tsx` |
| Master data (jenis, blok, pembeli, kontraktor, petugas, TPK) | `backend-rs/src/master.rs` | `MasterPage.tsx` |
| Customer + PO + lokasi | `backend-rs/src/customer.rs` | `CustomerPage.tsx` |
| LHC cruising (CRUD + CSV import + koordinat) | `backend-rs/src/lhc.rs` | `LHCPage.tsx` |
| Pengukuran LHC→LHP linking + export Excel "Daftar Kayu Bulat Pengukuran" | `backend-rs/src/pengukuran.rs` `/export` | `PengukuranPage.tsx` |
| LHP produksi (CRUD + auto-generate dari LHC/pengukuran) | `backend-rs/src/lhp.rs` | `LHPPage.tsx` |
| Bucking (potong batang → potongan, volume conversion) | `backend-rs/src/bucking.rs` | `BuckingPage.tsx` |
| Penjualan SKSHHK (multi-batang, lookup stok, DIBUCKING expand) | `backend-rs/src/penjualan.rs` | `PenjualanPage.tsx` |
| Laporan LMKB + BAP + PSDH/DR + rekap | `backend-rs/src/laporan.rs`, `backend-rs/src/laporan.rs` | `LaporanPage.tsx` |
| Stapel meter (stacked wood tracking) | `backend-rs/src/stapel.rs` | `StapelPage.tsx` |
| Penarikan kayu | `backend-rs/src/penarikan.rs` | `PenarikanPage.tsx` |
| QR generation + scan + Fonnte WhatsApp | `backend-rs/src/qr.rs`, `backend-rs/src/qr.rs` | `ScanPage.tsx` |
| WebGIS (Leaflet map, koordinat, blok filter) | `backend-rs/src/gis.rs` | `MapPage.tsx` |
| Dashboard KPI + trend + stok alert | `backend-rs/src/dashboard.rs` | `Dashboard.tsx` |
| Trend penjualan mingguan × pembeli (chart "Bln W1, W2..." + ReferenceLine bulan + Excel download data+chart 1 file) | `backend-rs/src/dashboard.rs` `/trend-jual-mingguan[/download]`, `backend-rs/src/dashboard_xlsx.rs` | `Dashboard.tsx` `TrendMingguanCard` |
| Audit log (filter + export) | `backend-rs/src/audit.rs` | `AuditLogPage.tsx` |
| Query Editor SQL (superadmin) | `backend-rs/src/admin.rs` | `QueryEditorPage.tsx` |
| Landing page config + branding | `backend-rs/src/admin.rs` | `LandingSettingsPage.tsx` |
| Landing page publik | — | `LandingPage.tsx` |
| User management (CRUD akun) | `backend-rs/src/admin.rs` | `UserPage.tsx` |
| Backup + GitHub update config + app config | `backend-rs/src/admin.rs` `/admin/config/github` | `PengaturanPage.tsx` |
| Backup DB terjadwal (pg_dump→gzip→rotasi, persist host, Task Scheduler) | `backend/scripts/backup_db.py`, `scripts/backup_db.ps1` | — |
| Email laporan ke pembeli/pihak terkait | `backend-rs/src/email.rs` | — |
| Export Excel: LMKB, BAP, SKSHHK rekap | `backend-rs/src/lap_lmkb_xlsx.rs`, `bap_lampiran.rs`, `lap_rekap_skshhk.rs` | — |
| Export DOCX: BAP, rekap penjualan | `backend-rs/src/docx_tulis.rs`, `docxtpl.rs` | — |
| Template editor DOCX | `backend-rs/src/template.rs` | `TemplateEditorModals.tsx` |
| Rekap penjualan per pembeli | `backend-rs/src/lap_rekap_penjualan.rs` | `laporan/TabRekapPenjualan.tsx` |
| Sipashut (PSDH/DR kalkulasi + export) | `backend-rs/src/lap_sipashut.rs`, `lap_sipashut.rs` | — |
| LMKB service (logika mutasi kayu) | `backend-rs/src/lap_lmkb.rs` | — |
| Template DOCX generator | `backend-rs/src/template_dok.rs`, `backend-rs/src/docxtpl.rs` | — |
| Rate limiting login | `backend-rs/src/auth.rs` (`Limiter`) | — |
| Atomisitas transaksi penting | `backend-rs/src/db.rs` `transaksi()` | — |
| Error logging (except:pass → logger.error/warning di routes) | `backend-rs/src/admin.rs`, `lhp.rs`, `master.rs`, `penjualan.rs` | — |
| Barcode lookup penjualan + canonical id_db (resolve_stok) | `backend-rs/src/penjualan.rs` | `PenjualanPage.tsx` |
| DIBUCKING handling: cek_stok return potongan_aktif, QR batch auto-substitusi, penjualan modal expand | `backend-rs/src/penjualan.rs`, `backend-rs/src/qr.rs` | `PenjualanPage.tsx`, `ScanPage.tsx` |
| LMKB Excel bucking UNION approach (identik UI) + stapel dari t_stapel_meter_lhp | `backend-rs/src/lap_lmkb_xlsx.rs` | — |
| Pemanenan driven t_lhc_pengukuran; LHP col dari pengukuran volume | `backend-rs/src/lap_pemanenan.rs` | — |
| GitHub release update alert (cek versi, banner, dismiss per-versi) | `backend-rs/src/sistem.rs` (`/api/version`, `/api/update-check`) + `admin.rs` | `hooks/useUpdateCheck.ts`, `components/UpdateBanner.tsx` |
| Tauri desktop installer (NSIS, sidecar Rust, icon Windows) | `backend-rs/src/main.rs` (sidecar) | `src-tauri/src/lib.rs` |
| Icon PUHH (favicon, PWA, Tauri, sidebar logo) | — | `public/favicon.ico`, `puhh-logo.png`, `src-tauri/icons/` |
| Pagination server-side (page/per_page, cap 200; sort di-whitelist) | `backend-rs/src/{penjualan,lhp,lhc,stapel,pengukuran}.rs` | masing-masing Page.tsx |
| CSRF double-submit (JWT cookie + header X-CSRF-TOKEN) | `backend-rs/src/guard.rs` | `utils/api.ts` interceptor |
| ErrorBoundary (lapis app + page, auto-reset per route) | — | `components/ErrorBoundary.tsx`, `main.tsx`, `Layout.tsx` |
| Portal Industri (role scoped: summary, kayu masuk, trend, DKB download) | `backend-rs/src/industri.rs`, `guard.rs` `guard_industri` | `pages/IndustriPortal.tsx` |
| Portal Industri — Tab Produksi flow baru (bahan baku input ID batang habis-sekali-pakai, multi set ukuran, rendemen on-read) | `backend-rs/src/industri.rs` `/bahan-baku/resolve`, `/produksi*`, migration 0013 | `IndustriPortal.tsx` `TabProduksi` |
| Portal Industri — Tab Penjualan produk olahan + Tab Rekap (stok bahan baku/produk, produksi & jual per periode) | `backend-rs/src/industri.rs` `/penjualan-olahan*`, `/rekap`, `/pembeli-list`, migration 0013 | `IndustriPortal.tsx` `TabPenjualan`, `TabRekap` |
| Portal Industri — formulir cetak ITCI.FRM.IND.01.09.00 (Laporan Harian Penggunaan Kayu Bulat) & 01.07.00 (Daftar Kayu Diterima dan Diperiksa) | `backend-rs/src/industri_dok.rs`, `backend-rs/src/industri.rs` `/penggunaan-kb*`, `/kayu-diterima*` | `industri/LaporanPenggunaanKB.tsx`, `industri/DaftarKayuDiterima.tsx` |
| Tarif PSDH/DR per No. LHP × spesies × sortimen (estimasi laporan; tanpa tarif = kosong) + tarif tahunan sebagai acuan | `backend-rs/src/laporan.rs` `TarifLhp`, `PUT /laporan/psdh/tarif-lhp`, migration 0057 (0014 acuan) | `laporan/TarifLhp.tsx`, `master/TabTarif.tsx`, `laporan/TabPSDH.tsx` |
| BA Stok Opname (ITCI.FRM.PUH.01.12.00): BA, VI, VII, Stock bulanan, PSDH-DR triwulan, daftar persediaan per TPK + isian manual per tahun | `backend-rs/src/lap_ba_so.rs`, migration 0058 | `laporan/TabBAStokOpname.tsx` |

### 🔧 Perlu Dikembangkan Lebih Lanjut

| Item | Masalah | Lokasi |
|---|---|---|
| **Email template system** | `backend-rs/src/email.rs` hanya HTML sederhana tanpa sistem templat. **Rust kini melayani semua email** (`/api/laporan/email-status|kirim-email`, `/api/penjualan/email-status|email-config|email-test|kirim-email`, `/api/template/email-config/test`) lewat `lettre` (STARTTLS bila `use_tls`, selain itu TLS langsung; akar CA = webpki-roots). Lampiran memakai handler unduhan Rust yang sama (LMKB, Rekap Penjualan, BAP) dan `docx_tulis::rekap_skshhk` (Rekap SKSHHK .docx). | `backend-rs/src/email.rs` |
| **Error logging granular** | 6 blok `except: pass` tersisa di `backend/routes/` — semua pola "try-next" intentional (date format loop & encoding loop); bukan silent failure. Services sudah dicek (2026-10-29). | `backend-rs/src/pengukuran.rs:134,219,356`, `backend-rs/src/lhc.rs:140,205,307` |
| **Perluas test coverage** | Ada baseline (`backend/tests/`, 57 test: diameter, auth helper, login, decorator role/edit). Belum cover: penjualan race-condition end-to-end, LHC→LHP generate, export services | `backend/tests/` |
| **Dokumentasi operasional** | `PANDUAN_OPERASIONAL.md` dan `PERMISSION_SYSTEM.md` ada tapi kelengkapannya belum diverifikasi | `*.md` di root |
| **Template renderer dual-mode** | `docxtpl.rs` pakai file `.docx` jika ada, else fallback ke kode — jalur migrasi tidak jelas | `backend-rs/src/docxtpl.rs` |
| **Caching layer** | Tidak ada Redis/cache — semua query PostgreSQL langsung, laporan besar bisa lambat | `backend-rs/src/laporan.rs`, `backend-rs/src/laporan.rs` |
| **Async task queue** | Tidak ada Celery/RQ — export laporan besar berjalan synchronous, bisa timeout | `backend-rs/src/laporan.rs` |
| **Rekap per blok/petak** | Belum ada rekap volume per blok RKT tersendiri | — |
| **Notifikasi WA otomatis** | Fonnte terintegrasi untuk QR scan tapi belum ada notifikasi otomatis untuk penjualan/laporan | `backend-rs/src/qr.rs` |

### ❌ Belum Dikerjakan

| Fitur | Keterangan |
|---|---|
| **Integration test DB nyata** | Sebagian ada di `backend-rs/tests/db_uji/` (`uji_race.py`, `uji_jual_banyak.py`, `uji_lhp_pengukuran.py`), dijalankan manual ke DB uji, belum di CI. Perlu: race-condition double-sell end-to-end, generate LHP dari LHC dengan fixture DB |
| **Monitoring/health dashboard** | Hanya `/api/health` endpoint. Tidak ada Prometheus/Grafana atau error alerting |
| **Multi-TPK support** | Skema support `m_tpk` tapi UI belum handle workflow multi-TPK |
| **Versi mobile/responsive** | Frontend belum dioptimasi untuk layar kecil (< 768px) |
| **Soft delete** | Hapus data langsung — tidak ada `is_deleted`/restore untuk recovery |
| **Reset password via email** | Auth hanya support reset by admin, tidak ada self-service email reset |
| **Import data penjualan** | Import dari Excel/CSV untuk data penjualan historis |
| **Laporan DR/PSDH per periode** | Otomasi kalkulasi tagihan pajak per bulan/kuartal dengan status bayar |
| **Log aktivitas export** | Export dokumen tidak tercatat di audit_log |

### ⚠️ Diketahui Bermasalah / Perlu Perhatian

| Issue | Detail | Lokasi |
|---|---|---|
| **`except: pass` sisa** | 6 blok tersisa di `backend-rs/src/pengukuran.rs` dan `backend-rs/src/lhc.rs` — semua pola "try-next" (date format/encoding loop), intentional, bukan bug. Cek services jika perlu. | `backend-rs/src/pengukuran.rs`, `backend-rs/src/lhc.rs` |
| **Template fallback tidak jelas** | Jika file `.docx` corrupt atau hilang, fallback ke kode generasi tanpa warning | `backend-rs/src/docxtpl.rs:40` |
| **QR fallback chain kompleks** | Lookup QR: LHP → Bucking → Stapel meter — 3 fallback tanpa log mana yang match | `backend-rs/src/qr.rs:37-60` |
| **Connection pool min=1** | Pool Rust min 0, max 3, idle 15 dtk demi batas 15 client Supabase — burst request awal bisa membuat koneksi baru yang lambat | `backend-rs/src/main.rs` |
| **JWT cookie secure=false di dev** | `.env` default `JWT_COOKIE_SECURE=false` — pastikan di-set `true` di production web | `.env` |
| **icon.icns tidak diperbarui** | File `.icns` (macOS) masih default Tauri — Pillow tidak support generate `.icns` di Windows | `src-tauri/icons/icon.icns` |
| **Sequence id PK desync setelah restore** | Insert via UI gagal `duplicate key value violates unique constraint "<table>_pkey"`. Sequence tertinggal data hasil restore/import manual. Fix per tabel: `SELECT setval('<tabel>_id_seq', COALESCE((SELECT MAX(id) FROM <tabel>),0)+1, false);` (utamanya `t_lhc_id_seq`, `t_lhp_batang_id_seq`, `t_lhc_pengukuran_id_seq`, `t_penjualan_id_seq`, `t_bucking_id_seq`). | semua `t_*_id_seq` |

---

## Audit Security (2026-04-18, selesai 2026-04-27)

Semua 10 temuan audit telah diperbaiki:

1. ✅ `edit_required()` — ada di `guard.rs:50-73`
2. ✅ JWT config — baca dari env, `RuntimeError` jika SECRET_KEY kosong
3. ✅ `FLASK_DEBUG` — baca dari env, default false
4. ✅ Multi-statement atomisitas — `transaction()` context manager
5. ✅ Race condition penjualan — `transaction()` + unique partial index (migration 0002)
6. ✅ Race condition `generate_dari_lhc` — `transaction()` + `SELECT FOR UPDATE` + SAVEPOINT
7. ✅ Docker fallback insecure — ganti ke `:?` syntax
8. ✅ File sampah — `.gitignore` bersih
9. ✅ `.gitignore` — lengkap
10. ✅ Rate limiting login — `@limiter.limit("10 per 5 minutes")` di `backend-rs/src/user.rs:38`

---

## Script Utilitas

| Script | Fungsi |
|---|---|
| `scripts/jalan.ps1 rust\|vite` | Dev lokal (DB uji bawaan) |
| `scripts/restore_db_uji.ps1`, `buat_db_uji.sql` | Buat/isi ulang DB uji |
| `scripts/backup_db.ps1` → `backend/scripts/backup_db.py` | Backup pg_dump terjadwal |
| `scripts/cek_versi.mjs` | Periksa keempat nomor versi sama |
| `scripts/init_db.sql` | Schema PostgreSQL lengkap (tanpa Alembic) |
| `scripts/migrate_drop_penjualan_fk.sql` | Drop FK `t_penjualan_id_kayu_fkey` — jalankan bila DB dibuat dari init_db.sql lama |
| `migrate_sqlite_to_postgres.py`, `buat_user.py`, `fix_penjualan_bucking.py`, `patch_upload_fk.py`, `gen_rekap_maret.py` | Skrip lama sekali pakai (Python), tidak dipakai aplikasi |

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

## Prioritas Pengembangan Berikutnya

1. **Email template HTML** — `email.rs` masih plain SMTP, belum ada template HTML
2. ~~Cek `except: pass` di `backend/services/`~~ — selesai 2026-10-29: sisa 3 blok sengaja (parse angka gagal di `cetak_html_service`, warna tema `_warna`); fallback template BAPB & `qrcode` hilang kini tercatat di log
3. **Isi tarif PSDH/DR per No. LHP** — via Master → Tarif PSDH/DR → Per No. LHP (atau Laporan → PSDH/DR → Tarif & Bayar), sesuai harga satuan di dokumen LHP. LHP yang belum diisi estimasinya kosong. Migrasi 0057 perlu dijalankan di produksi (`alembic upgrade head`)
4. **Perluas test** — race-condition penjualan + generate LHP (butuh fixture DB; baseline sudah ada)
5. **Backup offsite** — backup lokal `./backups/` sudah jalan; pertimbang upload ke cloud (S3/rclone) untuk disaster recovery
6. **Sipashut — verifikasi lebih lanjut** — kalkulasi penjualan Mei 2026 sudah diverifikasi benar (316 btg / 464.40 m³ grand total KBS-KB60); issues lain belum dispesifikasi user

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

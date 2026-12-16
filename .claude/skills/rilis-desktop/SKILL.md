---
name: rilis-desktop
description: Langkah build installer Windows Tauri PUHH&IN (5 langkah), alur rilis wajib (tag, CI, HF lalu desktop), regenerasi ikon dan ukuran aplikasi. Pakai saat membangun installer, merilis versi, atau mengganti ikon.
---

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

### Ukuran aplikasi
Sejak sidecar PyInstaller dilepas (2026-11-05) installer = cangkang Tauri + sidecar Rust + resource (templat ±4,5 MB, font, frontend). Ukuran sidecar dijaga dengan tidak menambah crate berat tanpa alasan; periksa `cargo tree` sebelum menambah dependensi.

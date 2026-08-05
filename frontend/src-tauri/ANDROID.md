# SIPUHH Lapangan — Build Android (Tauri v2)

App Android untuk lapangan: **Bucking · Kirim Penjualan (pending) · Peta GPS**, offline-first.
Saat online konek ke backend publik `https://herlan96-puhh.hf.space` (auth Bearer). Tanpa
sidecar Flask (beda dengan desktop).

## Prasyarat (mesin build)

| Butuh | Status di mesin ini |
|---|---|
| Android SDK (`ANDROID_HOME`) | ✅ `C:\Android\Sdk` |
| JDK 17 (`JAVA_HOME`) | ✅ `jdk-17` |
| NDK | ✅ `C:\Android\Sdk\ndk\28.2.13676358` |
| Rust + target Android | ✅ `aarch64/armv7/i686/x86_64-linux-android` |
| Env `NDK_HOME` | ⚠️ set sebelum build (lihat bawah) |

```powershell
# PowerShell — set sekali per sesi (atau simpan permanen di System Env)
$env:NDK_HOME = "C:\Android\Sdk\ndk\28.2.13676358"
$env:ANDROID_HOME = "C:\Android\Sdk"
```

### ⚠️ WAJIB: aktifkan Windows Developer Mode

Build Android menaruh `.so` ke `jniLibs` lewat **symbolic link**. Tanpa izin ini build
GAGAL: *"Creation symbolic link is not allowed for this system"*. Aktifkan sekali:

**Settings → Privacy & security → For developers → Developer Mode = ON** (lalu restart terminal).
Alternatif: jalankan terminal **as Administrator**.


## Sekali: init project Android

```bash
cd frontend
npm run android:init      # = tauri android init  → buat src-tauri/gen/android
```

Setelah init, **tambah izin lokasi** di `src-tauri/gen/android/app/src/main/AndroidManifest.xml`
(INTERNET sudah otomatis). Di dalam `<manifest>` sebelum `<application>`:

```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
```

GPS pakai `navigator.geolocation` (didukung Android WebView). Jika prompt lokasi tak muncul,
pastikan izin runtime lokasi app di-allow di Settings HP.

## Dev (HP via USB, hot-reload)

```bash
# aktifkan USB debugging di HP, colok USB
cd frontend
npm run android:dev       # = tauri android dev  (mode mobile: VITE_MOBILE=1)
```

## Build APK rilis

```bash
cd frontend
npm run android:build     # = tauri android build --apk
# Output APK:
#   src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
```

APK release perlu **ditandatangani** sebelum dipasang. Cepat (debug sign) untuk uji internal:
`tauri android build --apk --debug` menghasilkan APK debug ter-sign otomatis.

## Catatan

- **Mode build:** Android WAJIB `--mode mobile` (di-set otomatis lewat `beforeBuildCommand`
  di `tauri.android.conf.json`). Ini yang mengaktifkan `VITE_MOBILE=1` +
  `VITE_API_URL=https://herlan96-puhh.hf.space` (`frontend/.env.mobile`).
- **CORS:** backend sudah mengizinkan origin `http(s)://tauri.localhost`
  ([backend/app.py](../../backend/app.py)). Deploy backend terbaru ke HF Space agar berlaku.
- **Desktop tak terpengaruh:** sidecar Flask hanya jalan di build desktop
  (`#[cfg(desktop)]` di `src/lib.rs`); Android skip & muat `index.html` bundel.
- **Data offline:** IndexedDB (cache batang + antrean outbox + GeoJSON). Sinkron manual
  (tombol Sinkron) atau otomatis saat kembali online.

# Rilis 3.0.7 (keamanan)

Installer: `frontend/src-tauri/target/release/bundle/nsis/PUHH&IN_3.0.7_x64-setup.exe`
SHA-256: `46a2a50bdded36abe1429cfcb28b34d8023b105d16945de10e48dc25888f39f7`

## Sebelum menerbitkan

1. Cadangkan basis data produksi dengan `pg_dump` (`scripts/backup_db.ps1` masih memanggil container lama). Versi ini menambah kolom `m_user.sesi_sejak`
   dan CHECK `ck_wajar_*` / `ck_tgl_*` saat pertama kali dijalankan.
2. Periksa Master > Hak Akses. Sekarang ditegakkan server: peran tanpa centang kehilangan fungsinya
   (unduhan LMKB, BAP, SIPASHUT, Rekap SKSHHK, Pemanenan, PSDH/DR, Trend; tulis penjualan, penarikan, dst.).
3. Uji di SATU komputer: simpan salinan `C:\Program Files\PUHH&IN\sipuhh.env`, pasang dengan pilihan
   "copot dulu", pastikan `C:\ProgramData\PUHHIN\sipuhh.env` ada dan aplikasi bisa masuk.
4. Periksa data lewat Query Editor (hasil 27 dan sekitar 40):
   `SELECT left(conname,8) AS jenis, count(*) FROM pg_constraint WHERE left(conname,8) IN ('ck_wajar','ck_tgl_m','ck_tgl_t') GROUP BY 1`

## Catatan untuk pengguna

Perbaikan keamanan.
- Masuk ulang satu kali setelah memasang. Pengguna lapangan: lakukan saat masih ada sinyal.
- Ganti kata sandi sekarang mengeluarkan semua perangkat lain.
- Cadangan basis data hanya untuk superadmin.
- Batang yang sudah dibucking tidak bisa di-VOID sebelum potongannya dihapus.
- Produksi yang hasilnya sudah terjual/dikirim tidak bisa dihapus.
- BAP hanya bisa disunting pembuatnya atau superadmin.

## Sesudah semua komputer 3.0.7

Ikuti `docs/KUNCI_DESKTOP.md` langkah 3-7 (hapus installer lama, ganti semua kunci). Selama masih ada
versi lama yang berjalan, Asisten AI versi lama bisa memberi lagi hak baca tabel konfigurasi email.

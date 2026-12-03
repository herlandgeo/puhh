# Kunci basis data aplikasi desktop

Sejak versi setelah 3.0.6 installer TIDAK memuat kunci. Tiap komputer membaca
`C:\ProgramData\PUHHIN\sipuhh.env`; kunci JWT dibuat sendiri per pengguna Windows
(`%APPDATA%\com.itci.puhh\backend\jwt.key`).

- Naik versi: installer menyalin `sipuhh.env` lama dari folder program. Tidak ada yang perlu dilakukan;
  pengguna hanya perlu masuk ulang satu kali (pengguna lapangan: lakukan saat masih ada sinyal).
- Komputer baru: kirim berkas `sipuhh.env` lewat jalur aman (bukan grup/email umum), isinya cukup:

      DATABASE_URL=<alamat Supabase>
      JWT_COOKIE_SECURE=false

- Mencopot aplikasi tidak menghapus berkas ini. Hapus manual bila komputer berpindah tangan.

## Urutan merilis dan mengganti kunci

1. Naikkan versi di kelima tempat (minimal 3.0.7), bangun frontend, sidecar, dan installer, lalu terbitkan.
   Server menolak membagikan installer <= 3.0.6.
2. Pastikan semua komputer sudah memakai versi baru.
3. Hapus lampiran installer lama (<= 3.0.6) dari GitHub Releases dan folder bersama.
4. Di Supabase ganti sandi basis data; buat JWT_SECRET_KEY dan SECRET_KEY baru (64 karakter acak).
5. Pada saat yang sama perbarui: `backend/.env`, rahasia HF Space / `.env` NAS, dan
   `C:\ProgramData\PUHHIN\sipuhh.env` di tiap komputer. Desktop yang belum diperbarui terputus.
   Bagian komputer pembangun dikerjakan `scripts\ganti_kunci.ps1` (PowerShell Administrator, setelah sandi
   Supabase di-reset): menguji sandi baru dengan psql dulu (gagal = tidak ada yang diubah), menulis
   `backend\.env` (salinan lama `.env.lama-<waktu>`), `sipuhh.env` komputer ini, berkas untuk komputer lain
   di `%USERPROFILE%\kunci-puhh\`, lalu menyalin `DATABASE_URL` dan `JWT_SECRET_KEY` untuk rahasia HF
   ke clipboard. Salin ulang nilai dari `backend\.env` dengan
   `(Select-String -Path backend\.env -Pattern '^JWT_SECRET_KEY=(.+)').Matches[0].Groups[1].Value | Set-Clipboard`.

   **Blokir Supabase (`ECIRCUITBREAKER too many authentication failures`)**: begitu sandi diganti, semua
   klien yang masih memakai sandi lama (HF Space, desktop yang terbuka) terus mencoba, dan pooler menolak
   SEMUA sambungan baru, termasuk yang sandinya benar. Karena itu, SEBELUM reset sandi: Pause HF Space dan
   tutup PUHH&IN di semua komputer. Bila terlanjur terblokir: hentikan sumbernya (Logs > Pooler di Supabase
   menunjukkan IP-nya), tunggu; pada 2026-12-02 lepas sekitar 10 menit setelah sumbernya berhenti. HF yang
   rahasianya salah tempel juga menahan blokir: periksa `/api/health` (`db: connected`) setelah Restart.
   Desktop yang belum diberi `sipuhh.env` baru jangan dibuka.

6. Ganti juga token Fonnte, sandi SMTP, token GitHub, dan kunci API Asisten AI (tersimpan di basis data,
   jadi bisa dibaca oleh siapa pun yang pernah memegang sandi basis data), serta sandi akun superadmin.
7. Hapus baris `SIPUHH_DEBUG_DB=1` dari semua `.env` produksi (menampilkan galat basis data mentah).

## Batas yang masih ada

Desktop masih tersambung langsung ke basis data sebagai pemilik. Siapa pun yang bisa membuka komputer
terpasang bisa membaca sandi itu dan melewati peran, persetujuan, dan audit. Ini baru hilang bila desktop
lewat server pusat (NAS).

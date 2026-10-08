# Akses SIPUHH lewat HTTPS

Sejak Oktober 2026 layanan web SIPUHH dilayani lewat HTTPS, dan cookie sesi
dikunci dengan atribut `Secure` sehingga tidak bisa dibaca di jaringan.

## Alamat

| Keperluan | Alamat |
|---|---|
| Dari komputer server | `https://localhost` |
| Dari komputer lain di jaringan kantor | `https://192.168.3.67` |
| Aplikasi desktop (PUHH) | tidak berubah — memakai backend bawaannya di `127.0.0.1:5000` |

Alamat lama `http://...` tetap bisa dibuka: permintaan otomatis dialihkan ke
HTTPS. Hanya `/api/health` yang tetap dilayani lewat HTTP, karena dipakai
skrip pemantauan.

## Memasang sertifikat di komputer pengguna (sekali per komputer)

Sertifikatnya diterbitkan sendiri (self-signed), jadi peramban akan
memperingatkan "Not secure" sampai sertifikat itu dipercaya. Jalankan di
**PowerShell biasa** pada komputer yang akan dipakai:

```powershell
# salin dulu berkas nginx\certs\sipuhh.crt dari komputer server
Import-Certificate -FilePath "C:\path\ke\sipuhh.crt" -CertStoreLocation Cert:\CurrentUser\Root
```

Windows menampilkan dialog peringatan keamanan — pilih **Yes**. Setelah itu
tutup dan buka kembali peramban; gembok akan muncul tanpa peringatan.

Tanpa langkah ini aplikasi tetap bisa dipakai: cukup pilih **Advanced →
Proceed** sekali di peramban. Peringatan itu muncul karena sertifikatnya buatan
sendiri, bukan karena sambungannya tidak terenkripsi.

## Memperbarui sertifikat

Sertifikat berlaku sampai **7 Oktober 2029**. Untuk menerbitkan ulang:

```bash
cd "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2"
MSYS_NO_PATHCONV=1 openssl req -x509 -nodes -newkey rsa:2048 -days 1095 \
  -keyout nginx/certs/sipuhh.key -out nginx/certs/sipuhh.crt \
  -subj "/C=ID/ST=Kalimantan Timur/L=Penajam/O=PT ITCI Kartika Utama/CN=sipuhh.local" \
  -addext "subjectAltName=DNS:localhost,DNS:sipuhh.local,IP:127.0.0.1,IP:192.168.3.67"
docker compose restart nginx
```

Kalau alamat IP server berubah, ganti `IP:192.168.3.67` pada perintah di atas
lalu pasang ulang sertifikatnya di tiap komputer pengguna.

## Catatan teknis

- Kunci privat (`nginx/certs/sipuhh.key`) sengaja tidak masuk repositori.
- Cookie `Secure` dinyalakan lewat `JWT_COOKIE_SECURE_WEB` di `docker-compose.yml`
  (bawaan `true`). Berkas `.env` tetap `JWT_COOKIE_SECURE=false` karena dipakai
  sidecar aplikasi desktop yang berjalan di HTTP lokal — kalau disamakan, login
  di aplikasi desktop akan gagal.
- `CORS_ORIGINS` sudah memuat alamat HTTPS; tambahkan alamat baru di `.env`
  bila nanti dipakai nama domain lain.
- Sertifikat resmi (Let's Encrypt) bisa dipakai bila server kelak punya nama
  domain publik; cukup ganti berkas `.crt`/`.key` dan muat ulang nginx.

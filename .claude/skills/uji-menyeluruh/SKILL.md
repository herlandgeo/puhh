---
name: uji-menyeluruh
description: Uji dan ukur SELURUH aplikasi PUHH&IN - kode (tsc, lint, vitest, cargo test), semua rute API (waktu, kueri, 5xx), semua uji tulis DB, dan semua layar/tab di peramban. Pakai saat pengguna minta "uji semua", "ukur semua", "cek seluruh aplikasi", atau sebelum rilis yang menyentuh banyak bagian. Untuk kecepatan/rute GET saja pakai ukur-kecepatan.
---

# Uji menyeluruh PUHH&IN

Semua terhadap **DB uji** di server sendiri `:5002`. Jangan sentuh :5000/:5001 (milik pengguna) dan jangan pernah produksi.
`S` = folder scratchpad sesi, `R` = root repo (`cygpath -m "$PWD"`).

## 1. Kode (tanpa server)

```bash
cd frontend   # '&' di nama folder merusak shim npm: panggil lewat node
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js .
node node_modules/vitest/vitest.mjs run
cd ../backend-rs && cargo test --lib && cargo build --release
cd .. && node scripts/cek_versi.mjs
```

"Access is denied" di akhir build = :5001 memakai berkasnya; biner baru ada di `target/release/deps/sipuhh_backend_rs.exe` (cek jamnya).

## 2. Server uji (dengan tampilan)

```bash
(cd frontend && node node_modules/vite/bin/vite.js build --outDir "$S/dist-uji" --emptyOutDir)   # jangan timpa frontend/dist
cd backend && DATABASE_URL="$(grep ^TEST_DATABASE_URL .env.uji | cut -d= -f2- | tr -d '"\r')" RS_PORT=5002 \
  JWT_COOKIE_SECURE=false FLASK_URL= SIPUHH_DIST="$S/dist-uji" ../backend-rs/target/release/deps/sipuhh_backend_rs.exe
```

Jalankan di latar, tunggu `/api/rs/health` 200.

## 3. API: semua rute GET

```bash
python -I -X utf8 .claude/skills/ukur-kecepatan/scripts/asap.py --hitung-kueri
```

Catat 5xx, rute paling lambat, dan kueri per permintaan (tiap perjalanan ke Supabase 0,5-2,5 dtk; >5 patut dicurigai).

## 4. Uji tulis

```bash
for f in uji_race uji_jual_banyak uji_batal uji_lhp_pengukuran uji_rls uji_carry_over; do
  python -I -X utf8 backend-rs/tests/db_uji/$f.py "$R" http://127.0.0.1:5002; echo "exit=$?"; done
```

Semua `exit=0` dan mencetak `LULUS` (uji_rls tidak mencetak LULUS: tabel rahasia harus `InsufficientPrivilege`).

## 5. Semua layar

1. `python -I -X utf8 .claude/skills/uji-menyeluruh/scripts/akun.py "$R" aktif "$S"` lalu masuk di `http://127.0.0.1:5002/login`.
2. Di `/dashboard`, jalankan isi `scripts/layar.js` lewat javascript_tool (membuka semua layar dan tab; tidak menulis apa pun).
3. Tunggu ±2 menit, baca `window.__uji`: laporkan baris dengan `galat`, `rusak`, `macet`, atau `pindah`, dan layar paling lambat.
   `rusak` pada layar yang memang kosong (mis. `/lacak-kayu` sebelum mencari) dicek dengan tangkapan layar.
4. Layar atau tab baru harus ditambahkan ke daftar `TAB`/`PORTAL` di `layar.js`.

## 6. Alur yang diubah

Membuka layar tidak membuktikan tombolnya benar. Untuk fitur yang baru diubah, jalankan alurnya di layar seperti pengguna
(simpan, edit, pindah, hapus), lalu periksa datanya di DB uji: yang berubah benar, yang lain tidak berubah, dan bisa dikembalikan.
Tambahkan cek itu ke skrip `backend-rs/tests/db_uji/`.

## 7. Bersihkan dan laporkan

`akun.py "$R" nonaktif "$S"`, hapus `$S/sandi_uji.txt`, hentikan server :5002 milik sendiri, tutup tab.
Laporan: tabel singkat per bagian, temuan, dan **yang tidak diuji** (rute POST/PUT/DELETE di luar uji tulis, rute `{id}`,
tombol di layar, peran selain superadmin, app HP, installer, Supabase sungguhan).

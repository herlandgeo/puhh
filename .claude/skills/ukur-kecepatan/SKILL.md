---
name: ukur-kecepatan
description: Ukur kecepatan dan lakukan uji asap PUHH&IN sebelum rilis atau setelah mengubah kueri/pool/endpoint — semua rute GET backend Rust dengan biner rilis terhadap DB uji (status, ms, ukuran, gzip, jumlah kueri per permintaan) dan bandingkan isi jawaban dengan versi lain rute demi rute. Pakai skill ini saat pengguna minta "ukur kecepatan", "cek layak rilis", "uji asap", "bandingkan dengan versi lama", setelah PR perbaikan kecepatan, sebelum menaikkan versi/tag, atau saat layar terasa lambat.
---

# Ukur kecepatan & uji asap PUHH&IN

Pedoman umum (kenapa jumlah perjalanan DB yang menentukan, cara merancang) ada di skill global `bangun-cepat`. Skill ini = cara mengukurnya di repo ini.

## 1. Bangun biner rilis — dan pastikan memang baru

```powershell
cd backend-rs; cargo build --release
```

PM2 `puhh-5001` menjalankan `target/release/sipuhh-backend-rs.exe`; selama ia jalan berkas itu terkunci, build gagal di langkah salin akhir ("Access is denied") dan biner lama tetap dipakai. Biner baru tetap ada di `target/release/deps/sipuhh_backend_rs.exe` — pakai itu, atau `pm2 stop puhh-5001` dulu. Selalu cek waktu berkas biner lebih baru dari sumbernya. Jangan ukur dengan build debug: lebih lambat dan PDF tidak dimampatkan (27 KB → 189 KB).

## 2. Jalankan server uji di :5002 (DB uji, bukan produksi)

Pastikan :5002 kosong (`netstat -ano | findstr :5002`), lalu dari folder `backend/`:

```bash
cd backend && DATABASE_URL="$(grep ^TEST_DATABASE_URL .env.uji | cut -d= -f2- | tr -d '"\r')" \
  RS_PORT=5002 JWT_COOKIE_SECURE=false ../backend-rs/target/release/deps/sipuhh_backend_rs.exe
```

Jalankan di latar (run_in_background), tunggu `/api/rs/health` 200. PM2 :5001 (versi terpasang, juga DB uji) jangan disentuh — ia berguna sebagai pembanding "versi lama". Hentikan server :5002 milikmu sendiri setelah selesai.

## 3. Uji asap + kecepatan

```bash
python -I -X utf8 .claude/skills/ukur-kecepatan/scripts/asap.py                      # semua rute GET
python -I -X utf8 .claude/skills/ukur-kecepatan/scripts/asap.py --banding http://127.0.0.1:5001
python -I -X utf8 .claude/skills/ukur-kecepatan/scripts/asap.py --rute laporan --ulang 3
python -I -X utf8 .claude/skills/ukur-kecepatan/scripts/asap.py --hitung-kueri         # lambat: ±1 dtk/rute
```

Skrip membaca semua `.route("…", get(…))` di `backend-rs/src` (tanpa `{id}`; rute layanan luar/berefek samping dilewati), membuat token superadmin dari DB uji, menambahkan `tahun`/`bulan` data LHP terakhir (`bulan` = `YYYY-MM` untuk daftar `/api/lhp`, `/api/bucking`, `/api/penjualan`, `/api/stapel-meter`, sama dengan isian bulan di layar; angka untuk rute lain — `BULAN_YM` di skrip), lalu mencetak rute paling lambat, ringkasan status, JSON besar tanpa gzip, galat 5xx, dan (dengan `--banding`) rute yang isinya berbeda. Keluar 1 bila ada 5xx. Ia menolak jalan bila token ditolak (server tidak membaca DB uji/kunci lokal). `-X utf8` wajib: konsol Windows cp1252 gagal mencetak `→`/`≥`.

Membaca hasil:
- **Waktu di DB uji lokal tidak mewakili produksi** (Supabase 0,5–2,5 dtk per perjalanan). Yang bermakna: `--hitung-kueri` (transaksi per permintaan; target 1–2 per layar) dan perbandingan relatif antar-versi. Angka kueri bisa berisik bila PM2/peramban lain sedang memakai DB uji.
- **Perbedaan isi yang wajar** (bukan regresi): `version`/`status`/`health` (nomor versi), `gis/points` (urutan `ORDER BY … LIMIT` tak tetap), semua unduhan/ekspor Excel, Word, PDF (isi zip & tanggal di `core.xml` berubah tiap unduhan — ukuran sama atau selisih beberapa byte), PDF debug vs rilis. Rute laporan yang memang diubah PR ikut berbeda. Selain itu, selidiki. Contoh 3.0.17 vs 3.0.16: 222 rute, 17 beda, semuanya golongan di atas.
- Status 400 di kedua versi = rute butuh parameter lain; bukan galat.

## 4. Uji tulis (bukan kecepatan, tapi wajib sebelum rilis)

```bash
cd backend-rs/tests/db_uji
for f in uji_race.py uji_jual_banyak.py uji_batal.py uji_lhp_pengukuran.py uji_rls.py; do
  python -I -X utf8 $f "<root repo>" http://127.0.0.1:5002; done
```

Semuanya harus mencetak `LULUS` (uji_rls: `asisten_baca` ditolak untuk tabel rahasia).

## 5. Pratinjau laporan

Untuk laporan Excel yang diubah, cocokkan angka layar dengan `/api/preview?target=<url unduhan>`: rumus tanpa hasil tersimpan atau kriteria SUMIFS `"<="&n` bisa tampil 0/kosong di pratinjau walau Excel benar (aturan `V::RN` di `backend-rs/CLAUDE.md`).

## Laporan ke pengguna

Tabel singkat: rute diuji, status, 5xx baru, rute paling lambat, kueri per layar (bila diukur), beda isi vs versi lama (dengan alasan tiap beda), hasil uji tulis, dan yang **tidak** diuji (rute `{id}`, layanan luar, Supabase sungguhan, installer/APK).

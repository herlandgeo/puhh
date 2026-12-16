# Uji tulis ke DB uji lokal

Hanya untuk `sipuhh_uji` (127.0.0.1:5433). Setiap skrip menolak jalan bila `TEST_DATABASE_URL` bukan DB itu,
dan memulihkan data yang dibuatnya. Jalankan dari akar repo, dengan server Rust yang membaca DB uji:

```bash
# server uji: cd backend && DATABASE_URL=<TEST_DATABASE_URL> RS_PORT=5011 ../backend-rs/target/debug/sipuhh-backend-rs.exe
python backend-rs/tests/db_uji/uji_jual_banyak.py . http://127.0.0.1:5011   # simpan SKSHHK banyak batang + jalur cadangan
python backend-rs/tests/db_uji/uji_batal.py . http://127.0.0.1:5011        # batal penjualan: batang & potongan kembali AKTIF, alasan di audit_log
python backend-rs/tests/db_uji/uji_race.py . http://127.0.0.1:5011          # DKDS ganda & bucking-vs-jual serentak
python backend-rs/tests/db_uji/uji_rls.py .                                 # RLS semua tabel + policy asisten_baca
python backend-rs/tests/db_uji/paritas_rekap.py .                           # rekap LHC/Pengukuran/LHP: :5001 vs :5011
python backend-rs/tests/db_uji/uji_saring_rekap.py . http://127.0.0.1:5011 # penyaring: total daftar = rekap = ringkasan (baca saja)
```

Butuh `pip install pyjwt psycopg2 requests`. Di Windows set `PYTHONIOENCODING=utf-8`.

-- Membuat role + database untuk DB UJI lokal di PostgreSQL 18 Windows. Jalankan SEKALI,
-- sebagai superuser `postgres`, dari folder proyek (PowerShell). Kata sandi diambil dari
-- backend\.env.uji sehingga tidak perlu diketik:
--
--   $pw = ((Get-Content backend\.env.uji | Where-Object { $_ -match '^TEST_DATABASE_URL=' }) -replace '.*sipuhh_uji:([^@]*)@.*', '$1')
--   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -p 5433 -U postgres -v pw="$pw" -f scripts\buat_db_uji.sql
--
-- Role hanya berhak atas database sipuhh_uji miliknya (CREATEDB/CREATEROLE dibutuhkan
-- scripts\restore_db_uji.ps1 untuk membuat ulang database dan role Supabase yang dirujuk dump).
-- Database lain di server ini tidak disentuh.
CREATE ROLE sipuhh_uji LOGIN CREATEDB CREATEROLE PASSWORD :'pw';
CREATE DATABASE sipuhh_uji OWNER sipuhh_uji;

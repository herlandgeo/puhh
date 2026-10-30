# Isi ulang DB UJI (PostgreSQL 18 Windows, database sipuhh_uji) dari backup terbaru di
# backups/sipuhh/, lalu `alembic upgrade head`.
#
#   .\scripts\restore_db_uji.ps1                       # backup terbaru
#   .\scripts\restore_db_uji.ps1 -Backup <file.sql.gz>
#
# Prasyarat (sekali): role + database dibuat dengan perintah di komentar scripts/buat_db_uji.sql.
# HANYA menyentuh database sipuhh_uji milik role sipuhh_uji (dibuat ulang dari nol); menolak
# jalan bila URL di backend\.env.uji bukan database lokal bernama sipuhh_uji.
# Dump = data produksi pada tanggal backup, termasuk hash password m_user: jangan dibagikan.
param([string]$Backup)

$ErrorActionPreference = 'Continue'   # stderr program native bukan galat fatal; periksa $LASTEXITCODE
$root = Split-Path $PSScriptRoot -Parent

# ── URL uji + pengaman ──
$f = Join-Path $root 'backend\.env.uji'
$baris = Get-Content $f | Where-Object { $_ -match '^TEST_DATABASE_URL=' } | Select-Object -First 1
if (-not $baris) { throw 'TEST_DATABASE_URL tidak ada di backend\.env.uji.' }
$url = $baris.Substring($baris.IndexOf('=') + 1).Trim()
$u = [Uri]$url
$db = $u.AbsolutePath.TrimStart('/')
if ($u.Host -notin '127.0.0.1', 'localhost' -or $db -ne 'sipuhh_uji') {
    throw "Menolak: DB uji harus lokal dan bernama sipuhh_uji (dapat: $($u.Host)/$db)."
}
$userinfo = $u.UserInfo.Split(':', 2)
$env:PGPASSWORD = [Uri]::UnescapeDataString($userinfo[1])
$pguser = $userinfo[0]; $pghost = $u.Host; $pgport = $u.Port

$psql = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object { [int]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'bin\psql.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $psql) { throw 'psql.exe tidak ditemukan di C:\Program Files\PostgreSQL.' }

function Psql([string]$basis, [string]$sql) {
    $out = & $psql -h $pghost -p $pgport -U $pguser -d $basis -v ON_ERROR_STOP=1 -qAt -c $sql 2>&1
    if ($LASTEXITCODE -ne 0) { throw "psql gagal ($basis): $out" }
    $out
}

if (-not $Backup) {
    $Backup = (Get-ChildItem (Join-Path $root 'backups\sipuhh') -Filter 'sipuhh_*.sql.gz' |
        Sort-Object Name -Descending | Select-Object -First 1).FullName
}
if (-not (Test-Path $Backup)) { throw "Backup tidak ditemukan: $Backup" }
Psql postgres 'SELECT 1' | Out-Null   # uji koneksi + kata sandi lebih awal
Write-Host "Memulihkan $db dari $(Split-Path $Backup -Leaf) ..."

# Database dibuat ulang dari nol (aman: hanya sipuhh_uji milik role ini).
Psql postgres "DROP DATABASE IF EXISTS $db WITH (FORCE)" | Out-Null
Psql postgres "CREATE DATABASE $db OWNER $pguser" | Out-Null
# Zona waktu UTC seperti produksi (Supabase) dan sqlx (selalu UTC). Tanpa ini PostgreSQL Windows memakai
# zona OS (mis. Asia/Kuala_Lumpur) dan CURRENT_DATE / ::date / TO_CHAR berbeda antara Flask dan Rust.
Psql postgres "ALTER DATABASE $db SET timezone TO 'UTC'" | Out-Null

# Role Supabase yang dirujuk dump (tidak ada di postgres biasa). Role bersifat global di klaster,
# NOLOGIN tanpa hak apa pun -> tidak memengaruhi database lain.
foreach ($r in 'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin',
               'supabase_auth_admin', 'supabase_storage_admin', 'supabase_functions_admin',
               'supabase_realtime_admin', 'pgbouncer', 'dashboard_user') {
    Psql postgres "DO `$`$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='$r') THEN CREATE ROLE $r NOLOGIN; END IF; END `$`$" | Out-Null
}

# gunzip -> berkas sementara -> psql (tanpa bergantung pada gzip di PATH)
$sql = Join-Path $env:TEMP 'sipuhh_uji_dump.sql'
$in = [IO.File]::OpenRead($Backup); $gz = New-Object IO.Compression.GZipStream($in, [IO.Compression.CompressionMode]::Decompress)
$out = [IO.File]::Create($sql); $gz.CopyTo($out); $out.Close(); $gz.Close(); $in.Close()
try {
    # Galat terkait vault/supabase wajar (ekstensi Supabase tidak ada di sini).
    $log = & $psql -h $pghost -p $pgport -U $pguser -d $db -q -v ON_ERROR_STOP=0 -f $sql 2>&1
    $log | ForEach-Object { "$_" } | Where-Object { $_ -match 'ERROR' -and $_ -notmatch 'vault' } |
        Select-Object -First 15 | ForEach-Object { Write-Host "  $_" }
} finally { Remove-Item $sql -ErrorAction SilentlyContinue }

$n = Psql $db "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"
Write-Host "Tabel public setelah pemulihan: $n"
if ([int]$n -lt 20) { throw 'Pemulihan tampak gagal (tabel terlalu sedikit).' }

# Migrasi sesudah tanggal backup (DATABASE_URL dipaksa ke DB uji).
Write-Host 'alembic upgrade head ...'
$env:DATABASE_URL = $url
Push-Location (Join-Path $root 'backend')
try { & .\.venv\Scripts\python.exe -m alembic upgrade head 2>&1 | ForEach-Object { "$_" } | Select-Object -Last 6 }
finally { Pop-Location }
Write-Host ('Versi alembic: ' + (Psql $db 'SELECT version_num FROM alembic_version'))

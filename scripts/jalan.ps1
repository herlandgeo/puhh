# Jalankan satu layanan dev LANGSUNG di Windows (tanpa container), dipanggil oleh task VS Code
# (.vscode/tasks.json) atau manual:
#
#   .\scripts\jalan.ps1 flask   # Flask :5000 (venv backend, --debug, muat ulang otomatis)
#   .\scripts\jalan.ps1 rust    # Rust  :5001 (berdiri sendiri; $env:SIPUHH_FLASK='1' = jalur tak dikenal -> Flask :5000)
#   .\scripts\jalan.ps1 vite    # Vite  :5173 (HMR; /api -> Rust :5001)
#
# DB BAWAAN = DB UJI (TEST_DATABASE_URL di backend/.env.uji, hanya 127.0.0.1/localhost).
# Produksi (Supabase, DATABASE_URL di backend/.env) HANYA bila sengaja:  $env:SIPUHH_PROD = "1"
# Alasan: uji tulis pernah mendarat di produksi; pool Supabase hanya 15 koneksi.
param([Parameter(Mandatory)][ValidateSet('flask', 'rust', 'vite')][string]$Layanan)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

function Url-Uji {
    $f = Join-Path $root 'backend\.env.uji'
    if (-not (Test-Path $f)) { throw "backend\.env.uji tidak ada (butuh TEST_DATABASE_URL)." }
    $baris = Get-Content $f | Where-Object { $_ -match '^TEST_DATABASE_URL=' } | Select-Object -First 1
    if (-not $baris) { throw 'TEST_DATABASE_URL tidak ada di backend\.env.uji.' }
    $url = $baris.Substring($baris.IndexOf('=') + 1).Trim()
    $uri = [Uri]$url
    if ($uri.Host -notin '127.0.0.1', 'localhost') { throw "DB uji harus lokal, bukan $($uri.Host)." }
    $url
}

if ($env:SIPUHH_PROD -eq '1') {
    Write-Warning 'MODE PRODUKSI: terhubung ke Supabase produksi. Tulis = data asli.'
} elseif ($Layanan -ne 'vite') {
    $env:DATABASE_URL = Url-Uji           # menimpa DATABASE_URL di .env (load_dotenv tidak menimpa env)
    Write-Host ("DB: " + ([Uri]$env:DATABASE_URL).Authority + ([Uri]$env:DATABASE_URL).AbsolutePath)
}
$env:JWT_COOKIE_SECURE = 'false'

switch ($Layanan) {
    'flask' {
        Set-Location (Join-Path $root 'backend')
        # pratinjau (/api/preview) mengambil berkas dari server Rust supaya sama dengan unduhannya
        $env:SIPUHH_RS_URL = 'http://127.0.0.1:5001'
        # bukan run_server.py: ia membunuh proses apa pun yang memakai port 5000
        & .\.venv\Scripts\python.exe -m flask --app app run --host 127.0.0.1 --port 5000 --debug
    }
    'rust' {
        Set-Location (Join-Path $root 'backend')     # cwd backend/ supaya .env terbaca
        # Flask hanya untuk uji paritas: jalur yang tak dikenal Rust diteruskan bila diminta
        $env:FLASK_URL = if ($env:SIPUHH_FLASK -eq '1') { 'http://127.0.0.1:5000' } else { '' }
        $env:RS_PORT = '5001'
        & cargo run --manifest-path ..\backend-rs\Cargo.toml
    }
    'vite' {
        Set-Location (Join-Path $root 'frontend')
        $env:VITE_API_TARGET = if ($env:SIPUHH_API) { $env:SIPUHH_API } else { 'http://127.0.0.1:5001' }
        # node langsung: '&' pada nama folder merusak shim .bin npm di Windows
        & node node_modules\vite\bin\vite.js --host localhost --port 5173 --strictPort
    }
}

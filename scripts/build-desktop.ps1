# build-desktop.ps1
# Build SIPUHH desktop app (.exe installer) terhubung ke Supabase
# Jalankan dari root project: .\scripts\build-desktop.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent

# Python311 — Python utama yang akan digunakan untuk build
$PY = "C:\Users\Herlan\AppData\Local\Programs\Python\Python311\python.exe"

Write-Host ""
Write-Host "=== SIPUHH Desktop Build ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray

# ── Preflight ────────────────────────────────────────────────
Write-Host ""
Write-Host "[0/7] Preflight check..." -ForegroundColor Yellow

if (-not (Test-Path $PY)) {
    Write-Host "  ERROR: Python311 tidak ditemukan di $PY" -ForegroundColor Red
    exit 1
}
Write-Host "  Python: $PY" -ForegroundColor Green

$envFile = "$root\backend\.env"
if (-not (Test-Path $envFile)) {
    Write-Host "  ERROR: backend\.env tidak ditemukan!" -ForegroundColor Red
    exit 1
}
$dbUrl = (Get-Content $envFile | Where-Object { $_ -match "^DATABASE_URL=" }) -replace "^DATABASE_URL=",""
if ($dbUrl -like "*PROJECT_REF*" -or $dbUrl -like "*PASSWORD*" -or $dbUrl.Length -lt 20) {
    Write-Host "  ERROR: DATABASE_URL masih placeholder!" -ForegroundColor Red
    exit 1
}
Write-Host "  .env: OK" -ForegroundColor Green

if (-not (Get-Command "cargo" -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: Rust tidak ditemukan. Install dari https://rustup.rs/" -ForegroundColor Red
    exit 1
}
Write-Host "  Cargo: OK" -ForegroundColor Green

if (-not (Get-Command "npm" -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: npm tidak ditemukan." -ForegroundColor Red
    exit 1
}
Write-Host "  npm: OK" -ForegroundColor Green

# ── Step 1: Install requirements ke Python311 ────────────────
Write-Host ""
Write-Host "[1/7] Install Python requirements..." -ForegroundColor Yellow
& $PY -m pip install -r "$root\backend\requirements.txt" --quiet
if (-not $?) { throw "pip install requirements gagal" }
& $PY -m pip install pyinstaller --upgrade --quiet
if (-not $?) { throw "pip install pyinstaller gagal" }

# Verifikasi Flask terinstall
& $PY -c "import flask" 2>&1 | Out-Null
if (-not $?) { throw "Flask tidak terinstall! Cek requirements.txt" }
Write-Host "  Requirements: OK" -ForegroundColor Green

# ── Step 2: Build React frontend ────────────────────────────
Write-Host ""
Write-Host "[2/7] Build React frontend..." -ForegroundColor Yellow
Set-Location "$root\frontend"
$env:VITE_API_URL = ""
npm run build
if (-not $?) { throw "npm run build gagal" }

if (-not (Test-Path "$root\frontend\dist\index.html")) {
    throw "npm build selesai tapi frontend/dist/index.html tidak ditemukan!"
}
Write-Host "  React build: OK (index.html verified)" -ForegroundColor Green

# ── Step 3: Build Flask sidecar dengan PyInstaller ──────────
Write-Host ""
Write-Host "[3/7] Build Flask sidecar (PyInstaller)..." -ForegroundColor Yellow
Set-Location "$root\backend"
& $PY -m PyInstaller sipuhh-backend.spec --noconfirm
if (-not $?) { throw "PyInstaller gagal" }

$sidecarExe = "$root\backend\dist\sipuhh-backend-x86_64-pc-windows-msvc.exe"
if (Test-Path $sidecarExe) {
    $mb = [math]::Round((Get-Item $sidecarExe).Length / 1048576, 0)
    Write-Host "  Sidecar: OK ($mb MB)" -ForegroundColor Green
} else {
    throw "Sidecar exe tidak ditemukan setelah build"
}

# ── Step 4: Copy sidecar ke Tauri binaries/ ─────────────────
Write-Host ""
Write-Host "[4/7] Copy sidecar ke src-tauri/binaries/..." -ForegroundColor Yellow
$binDir = "$root\frontend\src-tauri\binaries"
$dest   = "$binDir\sipuhh-backend-x86_64-pc-windows-msvc.exe"
if (-not (Test-Path $binDir)) { New-Item -ItemType Directory -Path $binDir | Out-Null }
Copy-Item $sidecarExe $dest -Force
Write-Host "  Copied ke binaries/" -ForegroundColor Green

# ── Step 5: Generate icons ───────────────────────────────────
Write-Host ""
Write-Host "[5/7] Generate Tauri icons..." -ForegroundColor Yellow
Set-Location "$root\frontend"

# Gunakan logo_arsari.png dari backend sebagai icon utama
$logoSrc  = "$root\backend\logo_arsari.png"
$logoDest = "$root\frontend\public\logo.png"
if (Test-Path $logoSrc) {
    Copy-Item $logoSrc $logoDest -Force
    Write-Host "  Logo: copied logo_arsari.png ke public/" -ForegroundColor Green
}

$logo = "$root\frontend\public\logo.png"
if (Test-Path $logo) {
    npx tauri icon $logo
    Write-Host "  Icons: OK (dari logo_arsari.png)" -ForegroundColor Green
} else {
    Write-Host "  WARNING: logo.png tidak ada, pakai icon default." -ForegroundColor DarkYellow
}

# ── Step 6: Build Tauri ──────────────────────────────────────
Write-Host ""
Write-Host "[6/7] Build Tauri installer..." -ForegroundColor Yellow
Set-Location "$root\frontend"
npx tauri build
if (-not $?) { throw "tauri build gagal" }

# ── Step 7: Output ───────────────────────────────────────────
Write-Host ""
Write-Host "=== Build Selesai! ===" -ForegroundColor Green
$bundle = "$root\frontend\src-tauri\target\release\bundle"
Write-Host "Installer:" -ForegroundColor Cyan
Get-ChildItem -Recurse $bundle -Include "*.exe","*.msi" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike "sipuhh-backend*" } |
    ForEach-Object {
        $mb = [math]::Round($_.Length / 1048576, 0)
        Write-Host ("  " + $_.FullName + "  (" + $mb + " MB)") -ForegroundColor White
    }

Write-Host ""
Write-Host "Distribusi: copy installer ke laptop target, jalankan, internet wajib aktif." -ForegroundColor Cyan

Set-Location $root

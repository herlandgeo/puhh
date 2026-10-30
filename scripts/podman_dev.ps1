# Jalankan lingkungan pengembangan SIPUHH di Podman (Vite :5173 -> Rust :5001 -> Flask :5000).
#
#   .\scripts\podman_dev.ps1            # nyalakan (build image backend bila belum ada)
#   .\scripts\podman_dev.ps1 -Build     # paksa build ulang image Flask (requirements/Dockerfile berubah)
#   .\scripts\podman_dev.ps1 -BuildRs   # build ulang image Rust (setelah ubah backend-rs/) lalu ganti containernya
#   .\scripts\podman_dev.ps1 -Stop      # matikan container dev
#   .\scripts\podman_dev.ps1 -Logs      # ikuti log frontend + backend
#
# Catatan mesin ini (lihat compose.podman-dev.yml):
# - `podman build`/`run` harus --network host (bridge gagal: nftables tanpa nft_fib_inet).
# - Docker API pipe (win-sshproxy) gagal start, jadi `podman compose` memakai podman-compose
#   (PODMAN_COMPOSE_PROVIDER) yang bicara lewat CLI podman.
# - Container ber-restart `always` + podman-restart.service di machine -> naik sendiri saat
#   machine dinyalakan.
param([switch]$Build, [switch]$BuildRs, [switch]$Stop, [switch]$Logs)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$compose = Join-Path $root 'compose.podman-dev.yml'
$image = 'localhost/sipuhh-backend:dev'
$imageRs = 'localhost/sipuhh-backend-rs:dev'

if (-not $env:PODMAN_COMPOSE_PROVIDER) {
    $pc = Join-Path $env:APPDATA 'Python\Python311\Scripts\podman-compose.exe'
    if (-not (Test-Path $pc)) {
        python -m pip install --user -q podman-compose
    }
    $env:PODMAN_COMPOSE_PROVIDER = $pc
}

if ($Stop) { podman compose -f $compose down; exit $LASTEXITCODE }
if ($Logs) { podman logs -f --tail 50 sipuhh_frontend; exit 0 }

# Machine menyala?
$state = podman machine inspect --format '{{.State}}' 2>$null
if ($state -ne 'running') { podman machine start | Out-Null }

# Disk D: di machine (9p) kadang putus -> "Input/output error". Pasang ulang bila perlu.
$cek = podman machine ssh "ls /mnt/d >/dev/null 2>&1 && echo ok" 2>$null
if ($cek -ne 'ok') {
    Write-Host 'Memasang ulang /mnt/d di machine...'
    podman machine ssh "sudo umount -l /mnt/d; sudo mount -t drvfs 'D:\\' /mnt/d -o metadata,uid=1000,gid=1000"
}

# Container ikut naik saat machine boot (sekali saja, idempoten).
podman machine ssh "sudo systemctl enable podman-restart.service >/dev/null 2>&1" | Out-Null

$ada = podman image exists $image; $ada = ($LASTEXITCODE -eq 0)
if ($Build -or -not $ada) {
    podman build --network host -t $image (Join-Path $root 'backend')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

podman image exists $imageRs; $adaRs = ($LASTEXITCODE -eq 0)
if ($BuildRs -or -not $adaRs) {
    podman build --network host -t $imageRs (Join-Path $root 'backend-rs')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # container lama masih memakai image lama -> buat ulang
    if ($BuildRs) { podman rm -f sipuhh_backend_rs | Out-Null }
}

if ($env:SIPUHH_PROD -eq '1') { Write-Warning 'MODE PRODUKSI: container terhubung ke Supabase produksi. Tulis = data asli.' }
else { Write-Host 'DB: uji lokal (sipuhh_db_uji :55433). Produksi: $env:SIPUHH_PROD="1".' }
podman start sipuhh_db_uji 2>$null | Out-Null

podman compose -f $compose up -d
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host 'Menunggu http://localhost:5173 ...'
for ($i = 0; $i -lt 90; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://localhost:5173/ | Out-Null; break } catch { Start-Sleep 2 }
}
Write-Host 'UI  : http://localhost:5173'
Write-Host 'Rust: http://localhost:5001/api/rs/health (pintu depan)'
Write-Host 'API : http://localhost:5000/api/health (Flask)'
Write-Host ('DB  : ' + ((podman logs --tail 20 sipuhh_backend_rs 2>$null | Select-String '^DB:' | Select-Object -Last 1)))

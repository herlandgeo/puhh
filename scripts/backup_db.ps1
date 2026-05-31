<#
backup_db.ps1 — Wrapper backup DB untuk Windows Task Scheduler.
Memanggil script pg_dump DI DALAM container (pg_dump + DATABASE_URL ada di sana).
Hasil .sql.gz tersimpan di .\backups (bind-mount ./backups:/backup di compose).

Registrasi sekali (Task Scheduler, tiap hari 02:00) — jalankan di PowerShell admin:

  $repo = "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2"
  schtasks /Create /TN "SIPUHH Backup DB" /SC DAILY /ST 02:00 /RL HIGHEST /F `
    /TR "powershell -ExecutionPolicy Bypass -File `"$repo\scripts\backup_db.ps1`""

Uji manual:  powershell -ExecutionPolicy Bypass -File scripts\backup_db.ps1
Lihat task:  schtasks /Query /TN "SIPUHH Backup DB"
Hapus task:  schtasks /Delete /TN "SIPUHH Backup DB" /F
#>

$ErrorActionPreference = "Stop"
$container = "sipuhh_backend"

# Folder log di samping backups
$repoRoot = Split-Path -Parent $PSScriptRoot
$logDir   = Join-Path $repoRoot "backups"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$logFile  = Join-Path $logDir "backup.log"
$ts       = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

function Write-Log($msg) {
    "$ts  $msg" | Tee-Object -FilePath $logFile -Append
}

# Pastikan container jalan
$running = docker ps --filter "name=$container" --filter "status=running" --format "{{.Names}}"
if ($running -ne $container) {
    Write-Log "GAGAL: container '$container' tidak berjalan"
    exit 1
}

Write-Log "mulai backup via docker exec $container"
docker exec $container python scripts/backup_db.py
$code = $LASTEXITCODE

if ($code -eq 0) {
    Write-Log "SUKSES (exit 0)"
} else {
    Write-Log "GAGAL (exit $code)"
}
exit $code

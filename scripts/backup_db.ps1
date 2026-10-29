<#
backup_db.ps1 - Wrapper backup DB untuk Windows Task Scheduler.
Memanggil script pg_dump DI DALAM container (pg_dump + DATABASE_URL ada di sana).
Hasil .sql.gz tersimpan di .\backups (bind-mount ./backups:/backup di compose),
lalu disalin ke folder cermin di luar folder proyek.

Registrasi sekali (Task Scheduler, tiap hari 02:00) - jalankan di PowerShell:

  $repo = "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2"
  $aksi    = New-ScheduledTaskAction -Execute "powershell.exe" `
             -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\backup_db.ps1`"" `
             -WorkingDirectory $repo
  $pemicu  = New-ScheduledTaskTrigger -Daily -At 02:00
  $setelan = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
             -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName "SIPUHH Backup DB" -Action $aksi -Trigger $pemicu -Settings $setelan

  (-StartWhenAvailable: kalau komputer mati jam 02:00, backup dijalankan
   begitu komputer menyala lagi.)

Uji manual:  powershell -ExecutionPolicy Bypass -File scripts\backup_db.ps1
Lihat task:  Get-ScheduledTaskInfo -TaskName "SIPUHH Backup DB"
Hapus task:  Unregister-ScheduledTask -TaskName "SIPUHH Backup DB" -Confirm:$false

Folder cermin diatur lewat environment variable SIPUHH_BACKUP_MIRROR;
bila tidak diisi, dipakai D:\SIPUHH_Backup.
#>

$ErrorActionPreference = "Stop"
$container = "sipuhh_backend"
$simpanCermin = 14          # berkas terbaru yang disimpan di folder cermin

# Folder log di samping backups
$repoRoot = Split-Path -Parent $PSScriptRoot
$logDir   = Join-Path $repoRoot "backups"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$logFile  = Join-Path $logDir "backup.log"

function Write-Log($msg) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$ts  $msg" | Tee-Object -FilePath $logFile -Append
}

# Podman (pengganti Docker Desktop). Task Scheduler bisa jalan tanpa PATH Podman -> pakai path terpasang.
$podman = (Get-Command podman -ErrorAction SilentlyContinue).Source
if (-not $podman) { $podman = "$env:LOCALAPPDATA\Programs\Podman\podman.exe" }

# Pastikan container jalan
$running = & $podman ps --filter "name=$container" --filter "status=running" --format "{{.Names}}"
if ($running -ne $container) {
    Write-Log "GAGAL: container '$container' tidak berjalan"
    exit 1
}

Write-Log "mulai backup via podman exec $container"
& $podman exec $container python scripts/backup_db.py
$code = $LASTEXITCODE

if ($code -ne 0) {
    Write-Log "GAGAL (exit $code)"
    exit $code
}

# -- Salinan kedua -------------------------------------------------------
# Backup yang hanya ada di satu folder ikut hilang kalau folder proyeknya
# terhapus; salinan ini memberi satu lapis lagi di luar folder proyek.
$cermin = $env:SIPUHH_BACKUP_MIRROR
if (-not $cermin) { $cermin = "D:\SIPUHH_Backup" }

try {
    if (-not (Test-Path $cermin)) { New-Item -ItemType Directory -Path $cermin -Force | Out-Null }
    $terbaru = Get-ChildItem (Join-Path $logDir "sipuhh") -Filter "*.sql.gz" -ErrorAction Stop |
               Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($terbaru) {
        Copy-Item $terbaru.FullName -Destination $cermin -Force
        $mb = [math]::Round($terbaru.Length / 1MB, 2)
        Write-Log "salinan ke $cermin : $($terbaru.Name) ($mb MB)"

        # rotasi folder cermin
        Get-ChildItem $cermin -Filter "*.sql.gz" |
            Sort-Object LastWriteTime -Descending |
            Select-Object -Skip $simpanCermin |
            ForEach-Object { Remove-Item $_.FullName -Force; Write-Log "rotasi cermin: hapus $($_.Name)" }
    } else {
        Write-Log "PERINGATAN: tidak ada berkas backup untuk disalin"
    }
} catch {
    # Salinan gagal tidak membatalkan backup utama yang sudah sukses,
    # tetapi tetap dicatat supaya ketahuan saat log diperiksa.
    Write-Log "PERINGATAN: salinan ke $cermin gagal - $($_.Exception.Message)"
}

# -- Cadangan riwayat kode ----------------------------------------------
# git bundle berisi SELURUH riwayat commit dalam satu berkas. Berguna kalau
# folder proyek hilang sebelum sempat didorong ke server kode.
try {
    $bundle = Join-Path $cermin ("sipuhh_kode_" + (Get-Date -Format "yyyyMMdd") + ".bundle")
    Push-Location $repoRoot
    git bundle create $bundle --all 2>&1 | Out-Null
    $kode = $LASTEXITCODE
    Pop-Location
    if ($kode -eq 0) {
        $mb = [math]::Round((Get-Item $bundle).Length / 1MB, 1)
        Write-Log "bundle riwayat kode: $(Split-Path $bundle -Leaf) ($mb MB)"
        Get-ChildItem $cermin -Filter "*.bundle" |
            Sort-Object LastWriteTime -Descending |
            Select-Object -Skip 3 |
            ForEach-Object { Remove-Item $_.FullName -Force; Write-Log "rotasi bundle: hapus $($_.Name)" }
    } else {
        Write-Log "PERINGATAN: git bundle gagal (exit $kode)"
    }
} catch {
    Write-Log "PERINGATAN: git bundle gagal - $($_.Exception.Message)"
}

Write-Log "SUKSES (exit 0)"
exit 0

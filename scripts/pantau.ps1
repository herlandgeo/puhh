<#
pantau.ps1 - Pemeriksaan kesehatan SIPUHH, dijalankan terjadwal.

Memeriksa tiga hal yang kalau diam-diam rusak baru ketahuan saat sudah
merepotkan:
  1. server web menjawab dan tersambung ke basis data (/api/health)
  2. backup basis data tidak basi (lebih tua dari 36 jam)
  3. ruang kosong disk tempat backup
Alamat server: environment variable SIPUHH_PANTAU_URL; bila kosong dipakai HF Space.

Hasilnya ditulis ke backups\pantau.log. Bila ada masalah dan FONNTE_TOKEN
beserta WA_PENGAWAS diisi di .env, satu pesan WhatsApp dikirim. Tanpa itu
skrip tetap berjalan; catatannya ada di log.

Registrasi sekali (tiap 30 menit):

  $repo = "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\PUHH&IN"
  $aksi    = New-ScheduledTaskAction -Execute "powershell.exe" `
             -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\pantau.ps1`"" `
             -WorkingDirectory $repo
  $pemicu  = New-ScheduledTaskTrigger -Once -At (Get-Date) `
             -RepetitionInterval (New-TimeSpan -Minutes 30)
  $setelan = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
             -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName "SIPUHH Pantau" -Action $aksi -Trigger $pemicu -Settings $setelan

Uji manual:  powershell -ExecutionPolicy Bypass -File scripts\pantau.ps1
#>

$ErrorActionPreference = "Continue"
$repoRoot = Split-Path -Parent $PSScriptRoot
$logFile  = Join-Path $repoRoot "backups\pantau.log"
$alamat   = $env:SIPUHH_PANTAU_URL
if (-not $alamat) { $alamat = "https://herlan96-puhh.hf.space/api/health" }
$batasBackupJam = 36
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$jedaUlangMenit = 180      # masalah yang sama tidak dikabari berulang-ulang

if (-not (Test-Path (Split-Path $logFile))) {
    New-Item -ItemType Directory -Path (Split-Path $logFile) -Force | Out-Null
}

function Write-Log($pesan) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$ts  $pesan" | Tee-Object -FilePath $logFile -Append
}

$masalah = @()

# 1. server web -----------------------------------------------------------
$ringkas = ""
try {
    # HF Space yang tidur butuh waktu bangun
    $jawab = Invoke-RestMethod -Uri $alamat -TimeoutSec 90
    $ringkas = "web=$($jawab.status) db=$($jawab.db)"
    if ($jawab.status -ne "ok") { $masalah += "server web: status $($jawab.status), basis data $($jawab.db)" }
} catch {
    $masalah += "server web tidak menjawab di $alamat"
}

# 2. backup ---------------------------------------------------------------
$terbaru = Get-ChildItem (Join-Path $repoRoot "backups\sipuhh") -Filter "*.sql.gz" -ErrorAction SilentlyContinue |
           Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $terbaru) {
    $masalah += "backup: belum ada berkas"
} else {
    $umurJam = [math]::Round(((Get-Date) - $terbaru.LastWriteTime).TotalHours, 1)
    $ringkas += " backup=$($terbaru.Name) ($umurJam jam)"
    # umur sengaja tidak ikut di pesan: pesan yang sama tidak dikirim berulang
    if ($umurJam -gt $batasBackupJam) { $masalah += "backup lebih dari $batasBackupJam jam ($($terbaru.Name))" }
}

# 3. ruang disk -----------------------------------------------------------
try {
    $drive = (Get-Item $repoRoot).PSDrive.Name
    $sisaGB = [math]::Round((Get-PSDrive $drive).Free / 1GB, 1)
    $ringkas += " disk=${sisaGB}GB"
    if ($sisaGB -lt 5) { $masalah += "ruang disk $drive tinggal $sisaGB GB" }
} catch { }

# hasil -------------------------------------------------------------------
if ($masalah.Count -eq 0) {
    Write-Log "OK  $ringkas"
    exit 0
}

$pesan = "SIPUHH bermasalah:`n- " + ($masalah -join "`n- ")
Write-Log "MASALAH  $($masalah -join ' | ')"

# Pemberitahuan WhatsApp, kalau dikonfigurasi di .env
$envFile = Join-Path $repoRoot ".env"
$token = $null; $tujuan = $null
if (Test-Path $envFile) {
    foreach ($baris in Get-Content $envFile) {
        if ($baris -match '^\s*FONNTE_TOKEN\s*=\s*(.+)$') { $token  = $Matches[1].Trim() }
        if ($baris -match '^\s*WA_PENGAWAS\s*=\s*(.+)$')   { $tujuan = $Matches[1].Trim() }
    }
}
if (-not $token -or -not $tujuan) {
    Write-Log "       (pemberitahuan WA dilewati: FONNTE_TOKEN / WA_PENGAWAS belum diisi di .env)"
    exit 1
}

# jangan mengirim pesan yang sama berulang-ulang
$penandaFile = Join-Path $repoRoot "backups\pantau_terakhir.txt"
$sidik = ($masalah -join "|")
if (Test-Path $penandaFile) {
    $lama = Get-Content $penandaFile -Raw -ErrorAction SilentlyContinue
    $umur = (Get-Date) - (Get-Item $penandaFile).LastWriteTime
    if ($lama.Trim() -eq $sidik -and $umur.TotalMinutes -lt $jedaUlangMenit) {
        Write-Log "       (pemberitahuan ditahan, masalah sama belum $jedaUlangMenit menit)"
        exit 1
    }
}
try {
    Invoke-RestMethod -Uri "https://api.fonnte.com/send" -Method Post `
        -Headers @{ Authorization = $token } `
        -Body @{ target = $tujuan; message = $pesan } -TimeoutSec 30 | Out-Null
    Set-Content -Path $penandaFile -Value $sidik -Encoding utf8
    Write-Log "       pemberitahuan WhatsApp dikirim ke $tujuan"
} catch {
    Write-Log "       GAGAL mengirim WhatsApp: $($_.Exception.Message)"
}
exit 1

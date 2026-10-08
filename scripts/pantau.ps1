<#
pantau.ps1 - Pemeriksaan kesehatan SIPUHH, dijalankan terjadwal.

Memeriksa empat hal yang kalau diam-diam rusak baru ketahuan saat sudah
merepotkan:
  1. container Docker berjalan dan sehat
  2. aplikasi menjawab (/api/health/rinci)
  3. backup basis data tidak basi (lebih tua dari 36 jam)
  4. ruang kosong disk tempat backup

Hasilnya ditulis ke backups\pantau.log. Bila ada masalah dan FONNTE_TOKEN
beserta WA_PENGAWAS diisi di .env, satu pesan WhatsApp dikirim. Tanpa itu
skrip tetap berjalan; catatannya ada di log.

Registrasi sekali (tiap 30 menit):

  $repo = "D:\ARSARI\ITCIKU\PUHH DAN PHH\PUHH\DATABASE PUHH\sipuhh_v2"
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
$alamat   = "http://localhost/api/health/rinci"
$jedaUlangMenit = 180      # masalah yang sama tidak dikabari berulang-ulang

if (-not (Test-Path (Split-Path $logFile))) {
    New-Item -ItemType Directory -Path (Split-Path $logFile) -Force | Out-Null
}

function Write-Log($pesan) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$ts  $pesan" | Tee-Object -FilePath $logFile -Append
}

$masalah = @()

# 1. container ------------------------------------------------------------
try {
    $container = docker ps --filter "name=sipuhh_" --format "{{.Names}}|{{.Status}}"
    foreach ($nama in @("sipuhh_backend", "sipuhh_nginx")) {
        $baris = $container | Where-Object { $_ -like "$nama|*" }
        if (-not $baris) {
            $masalah += "container $nama tidak berjalan"
        } elseif ($baris -like "*unhealthy*") {
            $masalah += "container $nama unhealthy"
        }
    }
} catch {
    $masalah += "tidak bisa memeriksa Docker: $($_.Exception.Message)"
}

# 2-3. aplikasi & backup --------------------------------------------------
$ringkas = ""
try {
    $jawab = Invoke-RestMethod -Uri $alamat -TimeoutSec 20
    $ringkas = "db=$($jawab.basis_data.status) backup=$($jawab.backup.status)"
    if ($jawab.basis_data.status -ne "ok") {
        $masalah += "basis data: $($jawab.basis_data.pesan)"
    }
    if ($jawab.backup.status -eq "basi") {
        $masalah += "backup terakhir $($jawab.backup.umur_jam) jam lalu ($($jawab.backup.berkas))"
    } elseif ($jawab.backup.status -ne "ok") {
        $masalah += "backup: $($jawab.backup.status)"
    } else {
        $ringkas += " ($($jawab.backup.berkas), $($jawab.backup.umur_jam) jam)"
    }
} catch {
    $masalah += "aplikasi tidak menjawab di $alamat"
}

# 4. ruang disk -----------------------------------------------------------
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

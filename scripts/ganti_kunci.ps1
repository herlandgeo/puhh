#Requires -RunAsAdministrator
<#
Ganti kunci produksi (docs/KUNCI_DESKTOP.md langkah 4-5, bagian komputer ini).
Jalankan SETELAH sandi basis data di-reset di dasbor Supabase:

    powershell -ExecutionPolicy Bypass -File scripts\ganti_kunci.ps1

Yang dikerjakan:
  - Menguji sandi baru dengan psql lebih dulu; gagal = tidak ada yang diubah.
  - backend\.env: sandi di DATABASE_URL diganti, SECRET_KEY & JWT_SECRET_KEY baru (64 hex),
    baris SIPUHH_DEBUG_DB dibuang. Salinan lama: backend\.env.lama-<waktu> (hapus setelah semua jalan).
  - C:\ProgramData\PUHHIN\sipuhh.env komputer ini ditulis ulang: hanya DATABASE_URL + JWT_COOKIE_SECURE.
  - %USERPROFILE%\kunci-puhh\sipuhh.env: berkas untuk komputer lain (bagikan lewat flashdisk, lalu hapus).
  - Menyalin nilai rahasia HF Space ke clipboard satu per satu.
Sandi tidak pernah ditampilkan di layar.
#>
$ErrorActionPreference = 'Stop'
$akar = Split-Path -Parent $PSScriptRoot
$envBackend = Join-Path $akar 'backend\.env'
$envDesktop = Join-Path $env:ProgramData 'PUHHIN\sipuhh.env'
$folderBagi = Join-Path $env:USERPROFILE 'kunci-puhh'
$utf8 = New-Object System.Text.UTF8Encoding($false)   # tanpa BOM: dotenv membaca BOM sebagai bagian nama kunci

function Buat-Hex64 {
    $b = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    -join ($b | ForEach-Object { $_.ToString('x2') })
}

$teks = [IO.File]::ReadAllText($envBackend)
$pola = '(?m)^(DATABASE_URL=postgres(?:ql)?://[^:/@\s]+:)[^@\r\n]*(@[^\r\n]*)'
if ($teks -notmatch $pola) { throw "DATABASE_URL di $envBackend tidak dikenali; tidak ada yang diubah." }

$aman = Read-Host 'Sandi basis data BARU dari Supabase' -AsSecureString
$aman2 = Read-Host 'Ulangi sandi' -AsSecureString
$sandi = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($aman))
$sandi2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($aman2))
if (-not $sandi -or $sandi -ne $sandi2) { throw 'Sandi kosong atau tidak sama; tidak ada yang diubah.' }
$sandiUrl = [uri]::EscapeDataString($sandi)

$baru = [regex]::Replace($teks, $pola, { param($m) $m.Groups[1].Value + $sandiUrl + $m.Groups[2].Value })
$jwt = Buat-Hex64
$baru = [regex]::Replace($baru, '(?m)^SECRET_KEY=[^\r\n]*', "SECRET_KEY=$(Buat-Hex64)")
$baru = [regex]::Replace($baru, '(?m)^JWT_SECRET_KEY=[^\r\n]*', "JWT_SECRET_KEY=$jwt")
$baru = [regex]::Replace($baru, '(?m)^SIPUHH_DEBUG_DB=[^\r\n]*\r?\n?', '')
$url = [regex]::Match($baru, '(?m)^DATABASE_URL=([^\r\n]*)').Groups[1].Value

$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
if (Test-Path $psql) {
    $hasil = & $psql $url -tAc 'select 1' 2>&1
    if ("$hasil".Trim() -ne '1') { throw "Sambungan dengan sandi baru GAGAL; tidak ada yang diubah.`n$hasil" }
    Write-Host 'Sambungan ke basis data dengan sandi baru: OK' -ForegroundColor Green
} else { Write-Warning 'psql tidak ditemukan; sambungan tidak diuji.' }

$cap = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item $envBackend "$envBackend.lama-$cap"
[IO.File]::WriteAllText($envBackend, $baru, $utf8)

$isiDesktop = "DATABASE_URL=$url`r`nJWT_COOKIE_SECURE=false`r`n"
New-Item -ItemType Directory -Force (Split-Path $envDesktop) | Out-Null
[IO.File]::WriteAllText($envDesktop, $isiDesktop, $utf8)
New-Item -ItemType Directory -Force $folderBagi | Out-Null
[IO.File]::WriteAllText((Join-Path $folderBagi 'sipuhh.env'), $isiDesktop, $utf8)

Write-Host "Ditulis: $envBackend (lama: .env.lama-$cap)"
Write-Host "Ditulis: $envDesktop"
Write-Host "Ditulis: $folderBagi\sipuhh.env  (untuk komputer lain)"
Write-Host ''
Write-Host 'Rahasia HF Space (Settings > Variables and secrets):' -ForegroundColor Cyan
Set-Clipboard -Value $url
Read-Host 'DATABASE_URL sudah di clipboard. Tempel ke rahasia DATABASE_URL, simpan, lalu tekan Enter'
Set-Clipboard -Value $jwt
Read-Host 'JWT_SECRET_KEY sudah di clipboard. Tempel ke rahasia JWT_SECRET_KEY, simpan, lalu tekan Enter'
Set-Clipboard -Value ' '
Write-Host 'Selesai. Clipboard dikosongkan.' -ForegroundColor Green

; Hook NSIS: tutup aplikasi & sidecar backend sebelum pasang/copot.
;
; Tanpa ini pemasangan ulang gagal dengan pesan "file sedang dipakai" dan
; pengguna harus End Task "sipuhh-backend" lewat Task Manager — sidecar Flask
; tetap hidup kalau jendela ditutup paksa atau aplikasi crash.
;
; PENTING: di folder instalasi sidecar bernama "sipuhh-backend.exe" (Tauri
; membuang akhiran target saat menyalin: /oname=sipuhh-backend.exe di
; installer.nsi). Nama panjangnya hanya dipakai saat pengembangan. Keduanya
; harus ditutup, kalau tidak taskkill-nya tidak pernah kena sasaran.
;
; Nama produk berubah dari "PUHH" menjadi "PUHH&IN": berkas utama kini
; "PUHH&IN.exe" (versi lama "PUHH.exe"), jadi keduanya ditutup. Instalasi lama
; bernama "PUHH" dicopot otomatis (data pengguna tetap: identifier tak berubah),
; supaya tidak muncul dua aplikasi di menu Start.
;
; Kunci basis data TIDAK ikut installer (audit keamanan D). sipuhh.env berada di
; %ProgramData%\PUHHIN, di luar folder instalasi supaya bertahan saat dicopot/dipasang ulang.
; Instalasi lama menyimpannya di folder program dan pencopotnya menghapus berkas itu SEBELUM
; bagian pemasangan berjalan, jadi disalin sejak jendela installer muncul (GUIINIT) dan sekali
; lagi di PREINSTALL (mode senyap tanpa jendela). Berkas yang sudah ada tidak ditimpa.
!include LogicLib.nsh
!define MUI_CUSTOMFUNCTION_GUIINIT SimpanEnvLama

!macro SALIN_ENV ASAL
  ReadEnvStr $R9 ProgramData
  ${If} $R9 != ""
  ${AndIf} ${FileExists} "${ASAL}\sipuhh.env"
  ${AndIfNot} ${FileExists} "$R9\PUHHIN\sipuhh.env"
    CreateDirectory "$R9\PUHHIN"
    CopyFiles /SILENT "${ASAL}\sipuhh.env" "$R9\PUHHIN\sipuhh.env"
  ${EndIf}
!macroend

Function SimpanEnvLama
  !insertmacro SALIN_ENV "$INSTDIR"
  !insertmacro SALIN_ENV "$PROGRAMFILES64\PUHH"
FunctionEnd

; salinan lama di folder program dibuang setelah tersalin
!macro NSIS_HOOK_POSTINSTALL
  ReadEnvStr $R9 ProgramData
  ${If} ${FileExists} "$R9\PUHHIN\sipuhh.env"
    Delete "$INSTDIR\sipuhh.env"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SALIN_ENV "$INSTDIR"
  DetailPrint "Menutup PUHH yang sedang berjalan..."
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-x86_64-pc-windows-msvc.exe"'
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-rs.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-rs-x86_64-pc-windows-msvc.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH&IN.exe"'
  Pop $0
  Sleep 1200

  ; Copot instalasi lama "PUHH" (bila ada), diam-diam. "_?=" membuat pencopot
  ; berjalan di tempat dan ditunggu sampai selesai; sisa berkasnya dibersihkan manual.
  ReadRegStr $R0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\PUHH" "UninstallString"
  ${If} $R0 != ""
    ReadRegStr $R1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\PUHH" "InstallLocation"
    ${If} $R1 == ""
      StrCpy $R1 "$PROGRAMFILES64\PUHH"
    ${EndIf}
    !insertmacro SALIN_ENV "$R1"
    DetailPrint "Mencopot PUHH versi lama..."
    ExecWait '$R0 /S _?=$R1'
    Delete "$R1\uninstall.exe"
    RMDir "$R1"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Menutup PUHH yang sedang berjalan..."
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-x86_64-pc-windows-msvc.exe"'
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-rs.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-rs-x86_64-pc-windows-msvc.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH&IN.exe"'
  Pop $0
  Sleep 1200
!macroend

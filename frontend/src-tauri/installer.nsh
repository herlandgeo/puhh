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
!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Menutup PUHH yang sedang berjalan..."
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-x86_64-pc-windows-msvc.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH.exe"'
  Pop $0
  Sleep 1200
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Menutup PUHH yang sedang berjalan..."
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "sipuhh-backend-x86_64-pc-windows-msvc.exe"'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM "PUHH.exe"'
  Pop $0
  Sleep 1200
!macroend

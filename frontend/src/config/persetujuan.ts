/** Nama modul alur persetujuan (sama dengan `MODUL` di backend-rs/src/persetujuan.rs). */
export const NAMA_MODUL: Record<string, string> = {
  lhc: 'LHC',
  pengukuran: 'Pengukuran',
  lhp: 'LHP & Stok',
  stapel: 'Stapel Meter',
  penarikan: 'Penarikan Kayu',
  plugin: 'Plugin',
  sipashut: 'Laporan (SIPASHUT/Luasan/Harian)',
  master: 'Master Data',
}

export const STATUS_PERSETUJUAN: Record<string, [kelas: string, label: string]> = {
  menunggu: ['badge-blue', 'Menunggu'],
  ditinjau: ['badge-amber', 'Ditinjau'],
  disetujui: ['badge-green', 'Disetujui'],
  ditolak: ['badge-red', 'Ditolak'],
  dibatalkan: ['badge-gray', 'Dibatalkan'],
  gagal: ['badge-red', 'Gagal masuk'],
}

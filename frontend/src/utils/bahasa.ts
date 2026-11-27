/**
 * Bahasa tampilan (Indonesia / English), disimpan per peramban di localStorage.
 *
 * Kamus diindeks dengan teks Indonesia asli: `t('Persetujuan')` → 'Approvals' bila bahasa English,
 * dan teks yang belum ada di kamus tetap Indonesia. Tambah terjemahan = tambah baris di EN.
 * Mengganti bahasa memuat ulang halaman (teks yang sudah dirender tidak ikut berubah).
 */

export type Bahasa = 'id' | 'en'

const KUNCI = 'sipuhh_bahasa'

const EN: Record<string, string> = {
  // grup & tab navigasi (config/nav.ts)
  'Dashboard': 'Dashboard',
  'Produksi': 'Production',
  'Penjualan': 'Sales',
  'Laporan & Peta': 'Reports & Map',
  'Plugin': 'Plugins',
  'Industri': 'Industry',
  'Data Master': 'Master Data',
  'Persetujuan': 'Approvals',
  'Pengaturan': 'Settings',
  // item navigasi
  'LHC': 'LHC',
  'Pengukuran': 'Measurement',
  'LHP & Stok': 'LHP & Stock',
  'Stapel Meter': 'Stapel Meter',
  'Penarikan Kayu': 'Log Haulage',
  'DKDS / Afkir Kayu': 'DKDS / Rejected Logs',
  'QR & Scan': 'QR & Scan',
  'Laporan': 'Reports',
  'Monitoring Spasial': 'Spatial Monitoring',
  'Portal Industri': 'Industry Portal',
  'Pembeli': 'Buyers',
  'Manajemen User': 'User Management',
  'Audit Log': 'Audit Log',
  'Pengaturan Sistem': 'System Settings',
  'Query Editor': 'Query Editor',
  'Landing Page': 'Landing Page',
  // judul dropdown
  'Menu Utama': 'Main Menu',
  'Beranda': 'Home',
}

export function bahasaAktif(): Bahasa {
  try {
    return localStorage.getItem(KUNCI) === 'en' ? 'en' : 'id'
  } catch {
    return 'id'
  }
}

export function simpanBahasa(b: Bahasa): void {
  try {
    localStorage.setItem(KUNCI, b)
  } catch {
    /* penyimpanan diblokir: bahasa tetap Indonesia */
  }
  window.location.reload()
}

/** Terjemahan teks; tanpa padanan (atau bahasa Indonesia) dikembalikan apa adanya. */
export function t(teks: string): string {
  return bahasaAktif() === 'en' ? (EN[teks] ?? teks) : teks
}

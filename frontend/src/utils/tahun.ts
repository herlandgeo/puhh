/**
 * utils/tahun.ts — sumber tunggal daftar tahun untuk semua dropdown.
 *
 * Sebelumnya tiap halaman menulis sendiri, mis. [2024,2025,2026] — akibatnya
 * begitu ganti tahun, sebagian menu tidak bisa memilih tahun berjalan.
 * Sekarang selalu dihitung dari tahun sekarang.
 */

/** Tahun data paling awal di sistem (LHC/LHP pertama). */
export const TAHUN_MULAI = 2024

/**
 * Daftar tahun, terbaru lebih dulu.
 * `kedepan`: berapa tahun ke depan ikut ditawarkan (default 1, untuk RKT)
 * `dari`: tahun paling awal (default TAHUN_MULAI)
 */
export function tahunOptions(
  { kedepan = 1, dari = TAHUN_MULAI }: { kedepan?: number; dari?: number } = {},
): number[] {
  const akhir = new Date().getFullYear() + kedepan
  const awal  = Math.min(dari, akhir)
  const out: number[] = []
  for (let y = akhir; y >= awal; y--) out.push(y)
  return out
}

/** Daftar tahun mundur N tahun dari sekarang (tanpa tahun depan). */
export function tahunTerakhir(n = 5): number[] {
  const kini = new Date().getFullYear()
  return Array.from({ length: n }, (_, i) => kini - i)
}

export const BULAN_NAMA = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                           'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

/**
 * Rumus Data Ukur — padanan `hitung()` di backend-rs/src/plugin_data_ukur.rs (uji vektor sama).
 * Dipakai untuk pratinjau langsung di formulir; angka yang disimpan & diajukan dihitung server.
 */
export interface Ukuran { p: number; dp: number; du: number; gr: number }
export interface HasilUkur { dr: number; pct_gr: number; vol_gr: number; vol: number; ket: string }

const bulat = (x: number, d: number) => { const f = 10 ** d; return Math.round(x * f) / f }

const angkaIndo = (v: number) =>
  v === 0 ? '0' : Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',')

export function hitung({ p, dp, du, gr }: Ukuran): HasilUkur {
  const dr = dp > 0 || du > 0 ? Math.floor((dp + du) / 2) : 0
  const pct_gr = dr > 0 && gr > 0 ? bulat((4 / Math.PI) * (gr / dr) ** 2 * 100, 1) : 0
  const luas = (Math.PI / 4) * (dr / 100) ** 2 * p
  const volGr = luas * (pct_gr / 100)
  return {
    dr, pct_gr,
    vol_gr: bulat(volGr, 2),
    vol: bulat(luas - volGr, 2),
    ket: pct_gr === 0 ? 'Baik:0' : `Gerowong : ${angkaIndo(pct_gr)}`,
  }
}

export function kelasDiameter(d: number): string {
  if (d >= 60) return '60 cm Up'
  if (d >= 50) return '50-59 cm'
  if (d >= 40) return '40-49 cm'
  if (d >= 30) return '30-39 cm'
  if (d >= 20) return '20-29 cm'
  if (d > 0) return '10-19 cm'
  return '-'
}

export function sortimen(d: number): string {
  if (d >= 30) return 'KB'
  if (d >= 20) return 'KBS'
  if (d > 0) return 'KBK'
  return '-'
}

/** Angka dari isian formulir ('8,5' boleh); kosong/tidak sah = null. */
export function angka(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Ukuran bersih yang kosong mengikuti ukuran kotor (termasuk panjang). */
export function ukuranBersih(f: Record<string, unknown>): Ukuran {
  const k = (n: string) => angka(f[n]) ?? 0
  return {
    p: angka(f.p_bersih) || k('p_kotor'),
    dp: angka(f.dp_bersih) ?? k('dp_kotor'),
    du: angka(f.du_bersih) ?? k('du_kotor'),
    gr: angka(f.gr_bersih) ?? k('gr_kotor'),
  }
}

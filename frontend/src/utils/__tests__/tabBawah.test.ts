import { describe, it, expect } from 'vitest'
import { pilihTabBawah } from '../../components/TabBawah'
import { ALL_NAV } from '../../config/nav'

describe('pilihTabBawah', () => {
  it('semua boleh: empat tujuan utama dengan label pendek', () => {
    expect(pilihTabBawah(ALL_NAV, () => true).map(t => [t.it.to, t.label])).toEqual([
      ['/dashboard', 'Dashboard'], ['/lhp', 'Kayu'], ['/penjualan', 'Penjualan'], ['/map', 'Peta'],
    ])
  })
  it('tujuan utama yang tak boleh diganti layar lain yang boleh, maksimal 4', () => {
    const boleh = new Set(['/dashboard', '/lhc', '/pengukuran', '/laporan', '/scan'])
    const t = pilihTabBawah(ALL_NAV, it => boleh.has(it.to)).map(x => x.it.to)
    expect(t[0]).toBe('/dashboard')
    expect(t).toHaveLength(4)
    expect(t.every(x => boleh.has(x))).toBe(true)
  })
  it('tanpa akses apa pun = kosong (Menu tetap ada di bilah)', () => {
    expect(pilihTabBawah(ALL_NAV, () => false)).toEqual([])
  })
})

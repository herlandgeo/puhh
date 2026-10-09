// Dropdown tahun pernah dipatok [2024,2025,2026] di tiap halaman, sehingga
// begitu tahun berganti, tahun berjalan tidak bisa dipilih. Uji ini memastikan
// daftarnya selalu dihitung dari tahun sekarang.
import { describe, it, expect } from 'vitest'
import { tahunOptions, tahunTerakhir, TAHUN_MULAI, BULAN_NAMA } from '../tahun'

const KINI = new Date().getFullYear()

describe('tahunOptions', () => {
  it('memuat tahun berjalan dan satu tahun ke depan (untuk RKT)', () => {
    const t = tahunOptions()
    expect(t).toContain(KINI)
    expect(t[0]).toBe(KINI + 1)
  })
  it('urut dari terbaru ke terlama, berakhir di tahun data pertama', () => {
    const t = tahunOptions()
    expect(t[t.length - 1]).toBe(TAHUN_MULAI)
    expect([...t].sort((a, b) => b - a)).toEqual(t)
  })
  it('kedepan 0 berarti tidak menawarkan tahun depan', () => {
    expect(tahunOptions({ kedepan: 0 })[0]).toBe(KINI)
  })
  it('tidak pernah kosong walau "dari" lebih besar dari tahun sekarang', () => {
    expect(tahunOptions({ kedepan: 0, dari: KINI + 5 })).toEqual([KINI])
  })
})

describe('tahunTerakhir', () => {
  it('N tahun mundur tanpa tahun depan', () => {
    expect(tahunTerakhir(3)).toEqual([KINI, KINI - 1, KINI - 2])
  })
})

describe('BULAN_NAMA', () => {
  it('berindeks 1-12 agar cocok dengan nomor bulan', () => {
    expect(BULAN_NAMA[1]).toBe('Januari')
    expect(BULAN_NAMA[12]).toBe('Desember')
    expect(BULAN_NAMA).toHaveLength(13)
  })
})

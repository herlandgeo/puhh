// Aturan alokasi No. Po.KO di form penjualan olahan = aturan server (backend-rs/src/industri_poko.rs tests).
import { describe, it, expect } from 'vitest'
import { alokasiSemua, bermasalah, type PoKo } from '../../pages/industri/PilihPoKo'

const k = (kelompok_jenis: string, produksi: number, terjual: number) => ({ kelompok_jenis, produksi, terjual, sisa: produksi - terjual })
const DAFTAR: PoKo[] = [
  { no_po_ko: 'A', produksi: 15, terjual: 4, sisa: 11, per_kelompok: [k('Meranti', 10, 4), k('RC', 5, 0)] },
  { no_po_ko: 'B', produksi: 3, terjual: 1, sisa: 2, per_kelompok: [k('Meranti', 3, 1)] },
]

describe('alokasiSemua (No. Po.KO per kelompok jenis)', () => {
  it('berurutan, set berikutnya memakai sisa yang tersisa', () => {
    const [a, b, c] = alokasiSemua(DAFTAR, [
      { po: ['A', 'B'], kel: 'Meranti', vol: 7 },
      { po: ['B'], kel: 'Meranti', vol: 2 },
      { po: ['A'], kel: 'RC', vol: 5 },
    ])
    expect(a.alokasi).toEqual([['A', 6], ['B', 1]])
    expect(b.kurang).toBe(1)
    expect(bermasalah(b, 2)).toBe(true)
    expect(c.alokasi).toEqual([['A', 5]])     // kelompok lain di Po.KO yang sama tidak terpengaruh
    expect(bermasalah(c, 5)).toBe(false)
  })
  it('menolak Po.KO yang tidak memproduksi kelompok itu & kelompok kosong', () => {
    const [a, b, c] = alokasiSemua(DAFTAR, [
      { po: ['B'], kel: 'RC', vol: 0.1 },
      { po: ['A'], kel: '', vol: 0.1 },
      { po: [], kel: 'RC', vol: 0.1 },
    ])
    expect(a.salah).toContain('tidak memproduksi')
    expect(b.salah).toContain('Pilih Kelompok Jenis')
    expect(c.kosong && bermasalah(c, 0.1)).toBe(true)
  })
})

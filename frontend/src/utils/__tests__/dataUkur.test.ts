import { describe, expect, it } from 'vitest'
import { hitung, kelasDiameter, sortimen, ukuranBersih } from '../../../../plugins/data-ukur/src/hitung'

// Vektor sama dengan uji Rust plugin_data_ukur::tests
describe('rumus Data Ukur', () => {
  it('gerowong & volume sama dengan aplikasi lama', () => {
    expect(hitung({ p: 8, dp: 62, du: 56, gr: 10 })).toEqual({ dr: 59, pct_gr: 3.7, vol_gr: 0.08, vol: 2.11, ket: 'Gerowong : 3,7' })
    const b = hitung({ p: 8, dp: 69, du: 56, gr: 0 })
    expect([b.dr, b.vol, b.ket]).toEqual([62, 2.42, 'Baik:0'])
    expect(hitung({ p: 0, dp: 0, du: 0, gr: 0 }).vol).toBe(0)
  })
  it('kelas & sortimen', () => {
    expect([kelasDiameter(19), sortimen(19)]).toEqual(['10-19 cm', 'KBK'])
    expect([kelasDiameter(29), sortimen(29)]).toEqual(['20-29 cm', 'KBS'])
    expect([kelasDiameter(60), sortimen(60)]).toEqual(['60 cm Up', 'KB'])
  })
  it('ukuran bersih kosong mengikuti kotor', () => {
    expect(ukuranBersih({ p_bersih: '8,0', dp_kotor: 50, du_kotor: 40, gr_kotor: '' })).toEqual({ p: 8, dp: 50, du: 40, gr: 0 })
    expect(ukuranBersih({ p_kotor: 8.2, dp_kotor: 50, du_kotor: 40 }).p).toBe(8.2)
  })
})

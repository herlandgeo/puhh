import { describe, expect, it } from 'vitest'
import { statusPetak } from '../../pages/laporan/TabRencanaRealisasi'

const kini = new Date(2026, 5, 15) // Juni 2026
const p = (x: object) => ({ di_rencana: true, bln_ukur: 3, bln_lhp: 4, ukur_btg: null, lhp_btg: null, lhp_vol: null, ro_vol: 100, ...x })

describe('statusPetak', () => {
  it('di luar rencana', () => expect(statusPetak(p({ di_rencana: false }), 2026, kini)).toBe('Di luar rencana'))
  it('bulan ukur lewat tanpa ukur', () => expect(statusPetak(p({}), 2026, kini)).toBe('Terlambat ukur'))
  it('sudah ukur, bulan LHP lewat', () => expect(statusPetak(p({ ukur_btg: 5 }), 2026, kini)).toBe('Terlambat LHP'))
  it('sudah LHP bila >= 90% rencana', () => expect(statusPetak(p({ ukur_btg: 5, lhp_btg: 5, lhp_vol: 90 }), 2026, kini)).toBe('Sudah LHP'))
  it('LHP sedikit, bulan LHP lewat = terlambat', () => expect(statusPetak(p({ ukur_btg: 5, lhp_btg: 1, lhp_vol: 2.6 }), 2026, kini)).toBe('Terlambat LHP'))
  it('LHP sedikit, bulan belum tiba = berjalan', () => expect(statusPetak(p({ bln_lhp: 9, ukur_btg: 5, lhp_btg: 1, lhp_vol: 30 }), 2026, kini)).toBe('LHP berjalan'))
  it('bulan rencana belum tiba', () => expect(statusPetak(p({ bln_ukur: 9, bln_lhp: 10 }), 2026, kini)).toBe('Belum'))
  it('tahun depan belum terlambat', () => expect(statusPetak(p({}), 2027, kini)).toBe('Belum'))
})

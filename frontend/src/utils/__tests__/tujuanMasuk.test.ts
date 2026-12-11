import { describe, it, expect } from 'vitest'
import { tujuanSetelahMasuk } from '../tujuanMasuk'

describe('tujuanSetelahMasuk', () => {
  it('kembali ke modul internal', () => expect(tujuanSetelahMasuk('operator', '/lhc')).toBe('/lhc'))
  it('tanpa ke = bawaan', () => {
    expect(tujuanSetelahMasuk('operator', null)).toBe('/')
    expect(tujuanSetelahMasuk('operator', null, '/dashboard')).toBe('/dashboard')
  })
  it('industri selalu ke portal', () => expect(tujuanSetelahMasuk('industri', '/lhc')).toBe('/industri'))
  it('menolak tujuan luar', () => {
    for (const ke of ['//evil.example', '/\\evil.example', 'https://evil.example', 'lhc'])
      expect(tujuanSetelahMasuk('operator', ke)).toBe('/')
  })
})

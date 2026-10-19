import { describe, it, expect } from 'vitest'
import { inisial, waktuRelatif } from '../loginHistory'

describe('inisial', () => {
  it('ambil huruf depan nama pertama dan terakhir', () => {
    expect(inisial('Herlan Saputra')).toBe('HS')
    expect(inisial('  budi   santoso  ')).toBe('BS')
  })
  it('satu kata jadi satu huruf', () => {
    expect(inisial('admin')).toBe('A')
  })
  it('nama kosong tidak membuat layar error', () => {
    expect(inisial('')).toBe('?')
    expect(inisial()).toBe('?')
  })
})

describe('waktuRelatif', () => {
  const HARI = 86400000
  it('hari ini, kemarin, lalu jumlah hari', () => {
    expect(waktuRelatif(Date.now())).toBe('hari ini')
    expect(waktuRelatif(Date.now() - HARI)).toBe('kemarin')
    expect(waktuRelatif(Date.now() - 5 * HARI)).toBe('5 hari lalu')
  })
  it('lebih dari sebulan ditulis tanggalnya', () => {
    expect(waktuRelatif(Date.now() - 40 * HARI)).toMatch(/\d{2} \w+ \d{4}/)
  })
  it('tanpa waktu login hasilnya kosong', () => {
    expect(waktuRelatif(null)).toBe('')
  })
})

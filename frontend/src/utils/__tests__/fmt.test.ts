// Angka di layar dibandingkan dengan dokumen resmi, jadi jumlah desimal dan
// pemisah ribuan bukan selera: 2 desimal untuk volume layar, 4 desimal untuk
// LMKB dan Portal Industri. Uji ini menjaga aturan itu tidak bergeser diam-diam.
import { describe, it, expect } from 'vitest'
import { fmtBulan, fmtAngka, fmtVol, fmtVol4, fmtNum, fmtDiam, fmtInt, fmtRp,
         fmtTgl, fmtTglJam, fmtTglSlash, fmtTglSlashJam, fmtTglHari, fmtKoord, tglLokal, fmtBulanPanjang, hariIni } from '../fmt'

describe('fmtAngka', () => {
  it('pakai titik ribuan dan koma desimal (format Indonesia)', () => {
    expect(fmtAngka(1234.56)).toBe('1.234,56')
  })
  it('kosong jadi tanda hubung, bukan NaN', () => {
    expect(fmtAngka(null)).toBe('-')
    expect(fmtAngka('')).toBe('-')
  })
  it('nol tetap ditampilkan, bukan dianggap kosong', () => {
    expect(fmtAngka(0)).toBe('0,00')
  })
  it('membulatkan ke desimal yang diminta', () => {
    expect(fmtAngka(1.005, 2)).toBe('1,01')
    expect(fmtAngka(0.12345, 4)).toBe('0,1235')
  })
})

describe('volume', () => {
  it('layar 2 desimal', () => {
    expect(fmtVol(12.3456)).toBe('12,35')
  })
  it('LMKB / Portal Industri 4 desimal', () => {
    expect(fmtVol4(12.3456)).toBe('12,3456')
    expect(fmtVol4(0.5)).toBe('0,5000')
  })
})

describe('fmtInt dan fmtRp', () => {
  it('batang dihitung bulat tanpa desimal', () => {
    expect(fmtInt(1234.7)).toBe('1.235')
    expect(fmtInt(null)).toBe('-')
  })
  it('rupiah tanpa desimal dan berawalan Rp', () => {
    expect(fmtRp(1500000)).toBe('Rp 1.500.000')
    expect(fmtRp(null)).toBe('-')
  })
})

describe('tanggal', () => {
  it('tanggal pendek Indonesia', () => {
    expect(fmtTgl('2026-03-10')).toBe('10 Mar 2026')
  })
  it('tanggal kosong jadi tanda hubung', () => {
    expect(fmtTgl('')).toBe('-')
    expect(fmtTglJam(null)).toBe('-')
  })
  it('jam dua digit', () => {
    expect(fmtTglJam('2026-03-10T09:05:00')).toBe('10 Mar 2026 09:05')
  })
})

describe('fmtNum dan fmtDiam', () => {
  it('fmtNum tanpa desimal kecuali diminta', () => {
    expect(fmtNum(1234)).toBe('1.234')
    expect(fmtNum(12.345, 2)).toBe('12,35')
  })
  it('diameter satu desimal wajib, dua bila datanya dua', () => {
    expect(fmtDiam(31)).toBe('31,0')
    expect(fmtDiam(31.5)).toBe('31,5')
    expect(fmtDiam(31.45)).toBe('31,45')
    expect(fmtDiam(null)).toBe('-')
  })
})

describe('tanggal varian', () => {
  it('bergaris miring untuk tabel padat', () => {
    expect(fmtTglSlash('2026-03-10')).toBe('10/03/2026')
    expect(fmtTglSlash(null)).toBe('-')
  })
  it('bergaris miring dengan jam untuk log', () => {
    expect(fmtTglSlashJam('2026-03-10T14:32:00')).toBe('10/03/2026 14:32')
  })
  it('laporan harian menyebut hari', () => {
    expect(fmtTglHari('2026-03-10')).toMatch(/^\w+, 10 Mar 2026$/)
  })
})

describe('fmtKoord', () => {
  it('enam angka di belakang koma', () => {
    expect(fmtKoord(116.8)).toBe('116.800000')
    expect(fmtKoord(null)).toBe('-')
  })
})

describe('fmtBulan', () => {
  it('YYYY-MM jadi nama bulan pendek', () => {
    expect(fmtBulan('2026-11')).toBe('Nov 2026')
    expect(fmtBulan('2026-01-15')).toBe('Jan 2026')
  })
  it('kosong = "-", bentuk lain apa adanya', () => {
    expect(fmtBulan(null)).toBe('-')
    expect(fmtBulan('Triwulan 1')).toBe('Triwulan 1')
  })
})

describe('tglLokal', () => {
  it('memakai tanggal kalender lokal, bukan UTC', () => {
    // 1 Des 00:30 waktu lokal: toISOString() di zona UTC+8 masih 30 Nov
    expect(tglLokal(new Date(2026, 11, 1, 0, 30))).toBe('2026-12-01')
    expect(tglLokal(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('fmtBulanPanjang', () => {
  it('nama bulan lengkap + tahun', () => {
    expect(fmtBulanPanjang(new Date(2026, 2, 1))).toBe('Maret 2026')
    expect(fmtBulanPanjang(new Date(2025, 11, 1))).toBe('Desember 2025')
  })
})

describe('hariIni', () => {
  it('memakai tanggal lokal, bukan UTC', () => {
    expect(hariIni(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05')
    expect(hariIni(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })
})

import { describe, expect, it } from 'vitest'
import { teksProgres } from '../progres'

describe('teksProgres', () => {
  it('persen bila total diketahui', () => expect(teksProgres('unduh', 50, 200)).toBe('Mengunduh… 25%'))
  it('unggah penuh = menunggu server', () => expect(teksProgres('unggah', 10, 10)).toContain('diproses server'))
  it('tanpa total = MB', () => expect(teksProgres('unduh', 1572864)).toBe('Mengunduh… 1,5 MB'))
})

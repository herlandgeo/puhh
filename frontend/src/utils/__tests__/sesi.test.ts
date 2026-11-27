// Offline tidak boleh mengusir pengguna ke halaman login. Hanya penolakan server yang boleh.
import { describe, it, expect } from 'vitest'
import { nasibRefresh } from '../sesi'

describe('nasibRefresh', () => {
  it('penolakan server → login', () => {
    expect(nasibRefresh(401)).toBe('login')
    expect(nasibRefresh(403)).toBe('login')
    expect(nasibRefresh(422)).toBe('login')
  })
  it('tak terjawab (offline) atau galat server → tahan sesi', () => {
    expect(nasibRefresh(undefined)).toBe('tahan')
    expect(nasibRefresh(0)).toBe('tahan')
    expect(nasibRefresh(500)).toBe('tahan')
    expect(nasibRefresh(503)).toBe('tahan')
  })
})

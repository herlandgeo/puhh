// Pesan galat di layar: alasan server dipakai bila ada; offline harus dijelaskan, bukan "Gagal menyimpan" saja.
import { describe, it, expect } from 'vitest'
import { pesanGalat } from '../galat'

describe('pesanGalat', () => {
  it('memakai alasan dari server', () => {
    expect(pesanGalat({ config: {}, response: { data: { error: 'Volume melebihi batang' } } }, 'Gagal menyimpan')).toBe('Volume melebihi batang')
  })
  it('respons tanpa alasan → teks cadangan', () => {
    expect(pesanGalat({ config: {}, response: { data: {} } }, 'Gagal menyimpan')).toBe('Gagal menyimpan')
  })
  it('tanpa respons (offline) → jelaskan koneksi, bukan teks cadangan', () => {
    expect(pesanGalat({ config: {}, code: 'ERR_NETWORK' }, 'Gagal menyimpan')).toBe('Tidak bisa menghubungi server. Periksa internet Anda.')
    expect(pesanGalat({ config: {}, code: 'ECONNABORTED' }, 'Gagal')).toBe('Server terlalu lama menjawab. Coba lagi.')
  })
  it('galat bukan HTTP → teks cadangan', () => {
    expect(pesanGalat(new Error('kode salah'), 'Gagal memuat')).toBe('Gagal memuat')
  })
})

import { describe, expect, it } from 'vitest'
import { RUANG_KERJA, TUGAS, ruangKerja, tugasBagian } from '../../config/bagian'

describe('ruang kerja per bagian', () => {
  it('setiap rute ada di menu (salah ketik tidak hilang diam-diam)', () => {
    for (const [nama, { rute }] of Object.entries(RUANG_KERJA)) {
      expect(ruangKerja(nama).map(i => i.to), nama).toEqual(rute)
    }
  })
  it('antrean: hanya yang berisi, dan tiap bagian punya antrean yang dikenal', () => {
    expect(tugasBagian('Pemasaran', { po_lewat: 2, po_segera_berakhir: 0, siap_lhp: 9 }).map(x => [x.kunci, x.jumlah])).toEqual([['po_lewat', 2]])
    const semua = Object.fromEntries(Object.keys(TUGAS).map(k => [k, 1]))
    for (const nama of Object.keys(RUANG_KERJA)) expect(tugasBagian(nama, semua).every(x => x.teks), nama).toBe(true)
  })
  it('tanpa bagian atau bagian buatan sendiri: tidak ada tab tambahan', () => {
    expect(ruangKerja(null)).toEqual([])
    expect(ruangKerja('Bagian Baru')).toEqual([])
  })
})

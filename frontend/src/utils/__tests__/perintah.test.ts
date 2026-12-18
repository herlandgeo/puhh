import { describe, it, expect, beforeEach, vi } from 'vitest'
import { perintahPita, catatTerakhir, bacaTerakhir, urutTerakhir, layakLacak, saring, type ItemPerintah } from '../perintah'

const fn = () => {}

describe('perintahPita', () => {
  it('mengambil tombol utama & kecil, melewati yang nonaktif/tanpa aksi/null', () => {
    const p = perintahPita([
      { label: 'Tambah', utama: { teks: 'Input\nSKSHHK', aksi: fn }, kecil: [{ teks: 'Unggah', aksi: fn }, false, { teks: 'Mati', aksi: fn, nonaktif: true }] },
      null,
      { label: 'Cetak', render: null, kecil: [{ teks: 'Tanpa aksi' }] },
    ])
    expect(p.map(x => [x.label, x.jalur])).toEqual([
      ['Input SKSHHK', 'Perintah · Tambah'],
      ['Unggah', 'Perintah · Tambah'],
    ])
  })
})

describe('layar terakhir', () => {
  // lingkungan uji = node: localStorage diganti tiruan berbasis Map
  beforeEach(() => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } })
  })

  it('terbaru di depan, tanpa ganda, maksimal 5', () => {
    for (const k of ['a', 'b', 'c', 'a', 'd', 'e', 'f']) catatTerakhir(k)
    expect(bacaTerakhir()).toEqual(['f', 'e', 'd', 'a', 'c'])
  })

  it('isi rusak dibaca sebagai kosong', () => {
    localStorage.setItem('sipuhh_perintah_terakhir', '{bukan json')
    expect(bacaTerakhir()).toEqual([])
  })

  it('urutTerakhir menaikkan layar terakhir dan menandainya', () => {
    const d: ItemPerintah[] = ['x', 'y', 'z'].map(k => ({ kunci: k, label: k, jalur: 'G', jalan: fn }))
    const u = urutTerakhir(d, ['z', 'hilang', 'x'])
    expect(u.map(p => p.kunci)).toEqual(['z', 'x', 'y'])
    expect(u[0].jalur).toBe('Terakhir · G')
    expect(u[2].jalur).toBe('G')
  })
})

describe('layakLacak', () => {
  it('butuh ≥ 3 karakter dan angka', () => {
    expect(layakLacak('A1163')).toBe(true)
    expect(layakLacak(' 12 ')).toBe(false)
    expect(layakLacak('penjualan')).toBe(false)
  })
})

describe('saring', () => {
  const d: ItemPerintah[] = [['LHC', 'Produksi'], ['LHP & Stok', 'Produksi'], ['Penjualan', 'Penjualan'], ['Rekap LHP', 'Laporan']]
    .map(([label, jalur]) => ({ kunci: label, label, jalur, jalan: fn }))

  it('awalan label mengalahkan pencocokan longgar', () => {
    expect(saring(d, 'lhp').map(p => p.label)).toEqual(['LHP & Stok', 'Rekap LHP', 'LHC'])
  })
  it('pencocokan longgar tetap jalan', () => {
    expect(saring(d, 'pjl').map(p => p.label)).toEqual(['Penjualan'])
  })
  it('kata kunci kosong = semua, urutan asli', () => {
    expect(saring(d, ' ').map(p => p.label)).toEqual(['LHC', 'LHP & Stok', 'Penjualan', 'Rekap LHP'])
  })
})

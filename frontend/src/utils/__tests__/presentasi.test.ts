import { describe, expect, it } from 'vitest'
import { iou, kenaHapus, petaCoret } from '../../components/Presentasi'

const lebar = (s: string) => s.length * 10

describe('penghapus coretan presentasi', () => {
  const garis = { jenis: 'garis' as const, stabilo: false, token: '--c-danger', titik: [[100, 100], [200, 100]] as [number, number][] }
  const teks = { jenis: 'teks' as const, token: '--c-blue', x: 300, y: 300, isi: 'Stok' }

  it('mengenai garis di dekat titiknya', () => {
    expect(kenaHapus(garis, 105, 110, lebar)).toBe(true)
    expect(kenaHapus(garis, 150, 160, lebar)).toBe(false)
  })
  it('mengenai bagian tengah ruas, bukan hanya titik ujungnya', () => {
    expect(kenaHapus(garis, 150, 108, lebar)).toBe(true)
  })
  it('stabilo lebih tebal, jangkauan hapus lebih lebar', () => {
    expect(kenaHapus({ ...garis, stabilo: true }, 100, 120, lebar)).toBe(true)
    expect(kenaHapus(garis, 100, 120, lebar)).toBe(false)
  })
  it('mengenai teks di dalam kotaknya (baseline di y)', () => {
    expect(kenaHapus(teks, 320, 290, lebar)).toBe(true)
    expect(kenaHapus(teks, 400, 290, lebar)).toBe(false)
    expect(kenaHapus(teks, 320, 340, lebar)).toBe(false)
  })

  it('bentuk: garis/panah per ruas, kotak per sisi, elips per keliling', () => {
    const b = (bentuk: 'garis' | 'panah' | 'kotak' | 'elips') =>
      ({ jenis: 'bentuk' as const, bentuk, token: '--c-danger', x1: 100, y1: 100, x2: 300, y2: 200 })
    expect(kenaHapus(b('panah'), 200, 152, lebar)).toBe(true)
    expect(kenaHapus(b('garis'), 200, 190, lebar)).toBe(false)
    expect(kenaHapus(b('kotak'), 200, 102, lebar)).toBe(true)
    expect(kenaHapus(b('kotak'), 200, 150, lebar)).toBe(false)   // tengah kotak kosong
    expect(kenaHapus(b('elips'), 300, 150, lebar)).toBe(true)   // ujung kanan
    expect(kenaHapus(b('elips'), 200, 150, lebar)).toBe(false)  // pusat
  })

})

describe('pemetaan coretan saat isi digulir dan di-zoom', () => {
  const isi = {} as Element
  // digambar pada zoom 1,25 saat kotak isi di (100, 50), tanpa gulir dalam
  const g = { el: null, ex: 0, ey: 0, isi, kiri: 100, atas: 50, z: 1.25, dalam: [], sx: 0, sy: 0 }
  const layar = (m: { tx: number; ty: number; k: number }, x: number, y: number) => [m.tx + m.k * x, m.ty + m.k * y]

  it('tanpa perubahan = posisi semula', () => {
    expect(layar(petaCoret(g, 1.25, { left: 100, top: 50 }, { x: 0, y: 0 })!, 300, 200)).toEqual([300, 200])
  })
  it('gulir halaman (kotak isi naik 120, geser kiri 40) ikut bergeser', () => {
    expect(layar(petaCoret(g, 1.25, { left: 60, top: -70 }, { x: 0, y: 0 })!, 300, 200)).toEqual([260, 80])
  })
  it('zoom 1,25 → 2,5: jarak dari pojok isi ikut dua kali lipat', () => {
    // titik 200 px dari kiri isi di layar → 400 px setelah zoom dua kali
    expect(layar(petaCoret(g, 2.5, { left: 100, top: 50 }, { x: 0, y: 0 })!, 300, 200)).toEqual([500, 350])
  })
  it('gulir area di dalam isi dikali zoom', () => {
    const d = { ...g, sy: 10 }
    expect(layar(petaCoret(d, 1.25, { left: 100, top: 50 }, { x: 0, y: 30 })!, 300, 200)).toEqual([300, 175])
  })
  it('isi sudah tidak ada (pindah layar) = tidak digambar', () => {
    expect(petaCoret(g, 1.25, null, { x: 0, y: 0 })).toBeNull()
  })
  it('tambatan elemen: ikut posisi elemen walau susunan halaman berubah', () => {
    // digambar 10 px kanan-bawah dari kartu di (200, 100); kartu pindah ke (40, 300) & zoom 1,25 → 2,5
    const e = { ...g, el: isi, ex: 200, ey: 100 }
    expect(layar(petaCoret(e, 2.5, { left: 0, top: 0 }, { x: 0, y: 0 }, { left: 40, top: 300 })!, 210, 110)).toEqual([60, 320])
  })
})

describe('pilihan elemen tambatan', () => {
  const k = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h })
  it('kartu yang dilingkari lebih pas daripada kartu tetangga dan jalur besar', () => {
    const lingkar = k(500, 80, 200, 60)
    const kartu = k(480, 60, 200, 120), tetangga = k(280, 60, 200, 120), jalur = k(20, 30, 1000, 150)
    expect(iou(kartu, lingkar)).toBeGreaterThan(iou(tetangga, lingkar))
    expect(iou(kartu, lingkar)).toBeGreaterThan(iou(jalur, lingkar))
  })
  it('tidak bersentuhan = 0', () => expect(iou(k(0, 0, 10, 10), k(20, 20, 5, 5))).toBe(0))
})

/**
 * SDK plugin PUHH&IN — memanggil layanan bawaan aplikasi dari dalam iframe ter-sandbox.
 *
 * Plugin TIDAK bisa memakai fetch/jaringan (CSP connect-src 'none'). Semua akses data lewat
 * `postMessage` ke halaman induk, yang meneruskannya ke server; server hanya mengizinkan layanan
 * yang tercantum di `manifest.json` → `layanan`. Salin berkas ini ke plugin lain apa adanya.
 */

export class GalatPuhh extends Error {
  status: number
  constructor(pesan: string, status: number) { super(pesan); this.status = status }
  /** 503 = server basis data tidak terjangkau (offline) */
  get offline() { return this.status === 503 || this.status === 0 }
}

type Tunggu = { ok: (v: unknown) => void; gagal: (e: GalatPuhh) => void; t: ReturnType<typeof setTimeout> }
const antre = new Map<number, Tunggu>()
let nomor = 0

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window.parent) return
  const m = e.data
  if (!m || m.puhh !== 'hasil' || !antre.has(m.id)) return
  const w = antre.get(m.id)!
  antre.delete(m.id)
  clearTimeout(w.t)
  if (m.ok) w.ok(m.data)
  else w.gagal(new GalatPuhh(m.error || 'Gagal', m.status ?? 0))
})

/** Panggil satu metode layanan, mis. `panggil('lhc.cari', {cari: '1225001'})`. */
export function panggil<T = unknown>(metode: string, arg: Record<string, unknown> = {}, batasMs = 120_000): Promise<T> {
  return new Promise<T>((ok, gagal) => {
    const id = ++nomor
    const t = setTimeout(() => { antre.delete(id); gagal(new GalatPuhh('Aplikasi tidak menjawab', 0)) }, batasMs)
    antre.set(id, { ok: ok as (v: unknown) => void, gagal, t })
    window.parent.postMessage({ puhh: 'rpc', id, metode, arg }, '*')
  })
}

export interface Dok<T> { id: string; data: T; diubah: string }
export interface Pohon {
  id_barcode: string; kode_blok: string | null; petak: string | null; no_pohon: string | null
  jenis: string | null; kelompok_jenis: string | null; diameter: number | null; volume: number | null
  /** barcode batang (dengan akhiran potongan) yang sudah ada di Pengukuran / LHP saat Sinkron LHC */
  pakai_ukur: string | null; pakai_lhp: string | null
  status_pakai: 'belum' | 'pengukuran' | 'lhp'
}
export interface StatusHost { online: boolean; lhc: number; lhc_belum: number; sinkron_terakhir: string | null; blok: string[] }
export interface Pengajuan {
  id: number; no_pengajuan: string; tujuan: string; status: 'diajukan' | 'ditinjau' | 'disetujui' | 'ditolak'
  jumlah: number; volume: string | number; diajukan_pada: string; catatan: string | null; hasil_pesan: string | null; ref: string[] | null
}

export interface DetailPengajuan {
  pengajuan: Pick<Pengajuan, 'id' | 'no_pengajuan' | 'tujuan' | 'status' | 'jumlah' | 'volume' | 'diajukan_pada' | 'catatan' | 'hasil_pesan'>
    & { ditinjau_pada: string | null; diputus_pada: string | null }
  /** salinan baris (format kolom Pengukuran) saat diajukan */
  baris: Record<string, unknown>[]
}

export const puhh = {
  info: {
    pengguna: () => panggil<{ id: string; nama: string | null; role: string | null }>('info.pengguna'),
    status: () => panggil<StatusHost>('info.status'),
  },
  /** Penyimpanan dokumen JSON di perangkat (SQLite, bisa offline), terpisah per plugin & per user. */
  simpan: {
    daftar: <T>(koleksi: string) => panggil<Dok<T>[]>('penyimpanan.daftar', { koleksi }),
    ambil: <T>(koleksi: string, id: string) => panggil<T | null>('penyimpanan.ambil', { koleksi, id }),
    tulis: <T>(koleksi: string, data: T, id?: string) => panggil<{ id: string }>('penyimpanan.simpan', { koleksi, id, data }),
    hapus: (koleksi: string, id: string) => panggil<{ dihapus: number }>('penyimpanan.hapus', { koleksi, id }),
  },
  lhc: {
    blok: () => panggil<{ kode_blok: string; pohon: number; tahun: string | null }[]>('lhc.blok'),
    sinkron: (blok: string[]) => panggil<{ lhc: number; belum: number; jenis: number; tpn: number; kontraktor: number }>('lhc.sinkron', { blok }),
    /** kelas: '10' (10–19 cm) … '50' (50–59 cm), '60' (≥ 60 cm) */
    /** pakai: '' semua · 'belum' belum di Pengukuran/LHP · 'sudah' */
    cari: (q: { cari?: string; blok?: string; petak?: string; jenis?: string; kelas?: string; pakai?: string; batas?: number }) => panggil<Pohon[]>('lhc.cari', q),
    ambil: (barcode: string) => panggil<Pohon | null>('lhc.ambil', { barcode }),
    /** isi daftar pilihan dari salinan LHC: blok [kode], petak [blok, petak], jenis [jenis, kelompok] */
    pilihan: () => panggil<{ blok: [string, null][]; petak: [string, string][]; jenis: [string, string | null][] }>('lhc.pilihan'),
  },
  master: {
    jenis: () => panggil<[string, string][]>('master.jenis'),
    tpn: () => panggil<[string, string | null][]>('master.tpn'),
    kontraktor: () => panggil<[string, null][]>('master.kontraktor'),
  },
  pengajuan: {
    kirim: (tujuan: string, baris: Record<string, unknown>[], ref: string[]) =>
      panggil<{ id: number; no_pengajuan: string; jumlah: number }>('pengajuan.kirim', { tujuan, baris, ref }),
    daftar: () => panggil<Pengajuan[]>('pengajuan.daftar'),
    ambil: (id: number) => panggil<DetailPengajuan>('pengajuan.ambil', { id }),
    tarik: (id: number) => panggil<{ ditarik: boolean }>('pengajuan.tarik', { id }),
  },
}

/**
 * Minta induk membuka isi di tab baru (pop-up): PDF biner (base64) atau HTML (teks).
 * Plugin tak bisa membuka jendela sendiri karena sandbox; induk yang membuka dan menyisipkan CSP untuk HTML.
 */
export function bukaDiTab(isi: { base64: string; tipe: string } | { teks: string; tipe: 'text/html' }) {
  window.parent.postMessage({ puhh: 'buka', ...isi }, '*')
}

/** Simpan berkas biner (base64) sebagai unduhan. */
export function unduhBiner(nama: string, base64: string, tipe: string) {
  const bin = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bin], { type: tipe }))
  const a = document.createElement('a')
  a.href = url; a.download = nama; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Unduh teks sebagai berkas (iframe diizinkan mengunduh). */
export function unduhTeks(nama: string, isi: string, mime = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['﻿' + isi], { type: mime }))
  const a = document.createElement('a')
  a.href = url; a.download = nama; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

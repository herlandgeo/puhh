// Notifikasi dalam aplikasi (HP). Tanpa layanan dorong (FCM): daftar disusun dari keadaan
// yang SUDAH diketahui aplikasi - antrean kirim, umur cache, pembaruan, dan SKSHHK baru -
// lalu ditandai "sudah dibaca" lewat satu cap waktu di penyimpanan lokal.
import { outboxAll, metaGet, metaSet } from './store'
import { fmtVol } from '../utils/fmt'
import type { InfoPembaruan } from '../hooks/useUpdateCheck'

export type Tingkat = 'info' | 'peringatan' | 'galat'
export interface Notifikasi {
  id: string
  tingkat: Tingkat
  judul: string
  isi: string
  /** true = belum dibaca (ikut dihitung di lencana lonceng) */
  baru: boolean
  /** tab tujuan bila diketuk */
  buka?: 'penjualan' | 'bucking' | 'beranda'
}

export interface SkshhkRingkas { no_skshhk: string; pembeli: string | null; vol: number; batang: number; tgl: string }

const CACHE_USANG_JAM = 24
const KUNCI_DIBACA = 'notif_dibaca_ts'

export async function waktuDibaca(): Promise<string> {
  return ((await metaGet(KUNCI_DIBACA)) as string | null) || ''
}
export function tandaiDibaca(ts = new Date().toISOString()) { return metaSet(KUNCI_DIBACA, ts) }

/** `terbaru` = SKSHHK dari /mobile/beranda (terbaru dulu), hanya lima pertama yang dicantumkan; yang tanggalnya >= hari terakhir dibaca dianggap baru. */
export async function susunNotifikasi(opsi: {
  online: boolean
  pembaruan: InfoPembaruan | null
  terbaru: SkshhkRingkas[]
  hariDibaca: string
}): Promise<Notifikasi[]> {
  const hasil: Notifikasi[] = []
  const entri = await outboxAll().catch(() => [])
  const gagal = entri.filter(o => o.status === 'ERROR')
  const antre = entri.filter(o => o.status === 'PENDING')

  if (gagal.length) {
    hasil.push({ id: 'outbox-gagal', tingkat: 'galat', baru: true, buka: 'penjualan',
      judul: `${gagal.length} kiriman gagal`,
      isi: (gagal[0].err || 'Periksa data lalu kirim ulang.').slice(0, 140) })
  }
  if (antre.length) {
    hasil.push({ id: 'outbox-antre', tingkat: 'peringatan', baru: true,
      judul: `${antre.length} kiriman menunggu`,
      isi: opsi.online ? 'Ketuk Sinkron untuk mengirim sekarang.' : 'Akan terkirim otomatis begitu sinyal kembali.' })
  }

  const tarik = (await metaGet('last_pull')) as string | null
  if (!tarik) {
    hasil.push({ id: 'cache-kosong', tingkat: 'peringatan', baru: true,
      judul: 'Data lapangan belum diunduh', isi: 'Sinkron sekali saat online agar Bucking & Peta bisa dipakai tanpa sinyal.' })
  } else {
    const jam = (Date.now() - new Date(tarik).getTime()) / 3600000
    if (jam > CACHE_USANG_JAM) {
      hasil.push({ id: 'cache-usang', tingkat: 'peringatan', baru: true,
        judul: 'Data lapangan sudah lama', isi: `Terakhir diperbarui ${Math.floor(jam / 24) >= 1 ? Math.floor(jam / 24) + ' hari' : Math.floor(jam) + ' jam'} lalu. Sinkron untuk data terbaru.` })
    }
  }

  if (opsi.pembaruan) {
    hasil.push({ id: 'pembaruan-' + opsi.pembaruan.version, tingkat: 'info', baru: true,
      judul: `Versi ${opsi.pembaruan.version} tersedia`, isi: 'Pasang pembaruan untuk fitur dan perbaikan terbaru.' })
  }

  // SKSHHK terbaru selalu dicantumkan (lima terakhir); hanya yang lebih baru dari hari terakhir
  // dibaca yang menambah lencana - cap waktunya hari, jadi yang terbit di hari yang sama tak dihitung ulang.
  const hariBaca = opsi.hariDibaca.slice(0, 10)
  for (const s of opsi.terbaru.slice(0, 5)) {
    hasil.push({ id: 'jual-' + s.no_skshhk, tingkat: 'info', baru: !hariBaca || s.tgl > hariBaca, buka: 'beranda',
      judul: `SKSHHK ${s.no_skshhk}`,
      isi: `${s.pembeli || '-'} · ${s.batang} batang · ${fmtVol(s.vol)} m³ · ${s.tgl}` })
  }
  return hasil
}

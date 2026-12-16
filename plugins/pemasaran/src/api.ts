/**
 * Lapisan layanan plugin: satu-satunya tempat yang memanggil SDK (`puhh.ts`).
 * Bentuk jawaban mengikuti endpoint JSON aplikasi yang dibaca lewat layanan `pemasaran`.
 */
import { bukaDiTab, panggil, unduhBiner } from './puhh'
import type { Angka, BuyerInput, LaporanPemasaran, Perpanjangan, BlokPp, PoRealisasi, StokData } from './domain/pemasaran'

export interface Buyer extends BuyerInput {
  id: number; status: string | null; nilai_kontrak: Angka; volume_kontrak_meranti_m3: Angka
  volume_kontrak_rc_m3: Angka; no_po: string | null; tgl_po: string | null; keterangan: string | null
}

export interface Po {
  id: number; id_customer: number; no_po_kontrak: string; tgl_mulai: string | null; tgl_berakhir: string | null
  volume_meranti_m3: Angka; volume_rc_m3: Angka; volume_stapel_meranti_m3: Angka; volume_stapel_rc_m3: Angka
  harga_meranti_rp: Angka; harga_rc_rp: Angka; harga_ki_rp: Angka; keterangan: string | null; status: string | null
}

export interface PsdhRow {
  no_skshhk: string | null; pembeli: string | null; kelompok_jenis: string | null; jenis: string | null
  sortimen: string | null; jumlah_batang: number; volume_m3: Angka; estimasi_psdh_idr: Angka; estimasi_dr_idr: Angka
  status_psdh: string | null; status_dr: string | null; tanggal_skshhk: string | null
}
export interface PsdhData { rows: PsdhRow[]; summary: Record<string, Angka> }

export interface RekapPembeli {
  pembeli: string | null; batang: number; volume: Angka; meranti_volume: Angka; rc_volume: Angka; jml_skshhk: number
}
export interface RekapBulan { bulan: string; batang: number; volume: Angka; jml_skshhk: number }
export interface RekapData {
  summary: Record<string, Angka>; per_pembeli: RekapPembeli[]; per_bulan: RekapBulan[]
}

/** Satu PO di hitungan nominal. `total_rencana` = kuota (m³); `total_rencana_nominal` = nilai kuota (Rp). */
export interface NominalPo {
  no_po: string; status: string; tgl_mulai: string | null; tgl_berakhir: string | null
  total_rencana: Angka; total_rencana_nominal?: Angka; total_vol: Angka; total_nominal: Angka
}
export interface NominalBuyer {
  id_customer: number; customer: string | null; total_vol: Angka; total_nominal: Angka; total_rencana: Angka
  total_rencana_nominal?: Angka; pos?: NominalPo[]
}
export interface NominalData {
  customers: NominalBuyer[]; grand_total_vol: Angka; grand_total_nominal: Angka; grand_total_rencana: Angka
  grand_total_rencana_nominal?: Angka
}

export interface BapRow {
  /** kunci pratinjau/unduhan BAP (`/api/laporan/bap/{id_ba}/preview`) */
  id_ba: string; nomor_ba: string | null; jenis_ba: string | null; tanggal_ba: string | null
  pihak_pertama: string | null; pihak_kedua: string | null; jumlah_batang: number; total_volume_m3: Angka; status: string | null
}

/** Detail BA dari Laporan BAP (`/api/laporan/bap/{id_ba}`, JSON yang sama dengan layar aplikasi). */
export interface BapDetail {
  no_ba: string; nomor_ba: string | null; jenis_ba: string | null; tanggal_ba: string | null; status: string | null
  kode_tpk: string | null; pihak_pertama: string | null; no_reg_ganisph: string | null; pihak_kedua: string | null
  pembeli: string | null; no_skshhk: string | null; total_batang: Angka; total_volume: Angka
  perihal: string | null; alamat_pembeli: string | null; tujuan_pembeli: string | null; lokasi_bongkar: string | null
  batang: {
    id_kayu: string | null; id_barcode: string | null; jenis: string | null; kelompok_jenis: string | null
    diameter_pangkal_cm: Angka | null; diameter_ujung_cm: Angka | null; diameter_rata_cm: Angka | null
    panjang_m: Angka | null; volume_m3: Angka | null; keterangan: string | null
  }[]
}

export interface PengajuanSaya {
  id: number; modul: string; ringkasan: string; status: string; diajukan_pada: string
  diputus_nama: string | null; catatan: string | null; hasil_status: number | null
}

/** Hasil kirim tulisan: menunggu persetujuan (bukan langsung tersimpan). */
/** Mutasi sisa volume kontrak ke PO lain buyer yang sama (`/api/customer/{id}/mutasi`); batal = ditandai, bukan dihapus. */
export interface MutasiKontrak {
  id: number; id_po_asal: number; no_po_asal: string; id_po_tujuan: number; no_po_tujuan: string
  /** tahap: perpanjangan/addendum (null = kontrak awal) */
  id_pp_asal: number | null; judul_pp_asal: string | null; id_pp_tujuan: number | null; judul_pp_tujuan: string | null
  /** kelompok yang dikurangi di asal; `kelompok_tujuan` = yang ditambah di tujuan (lintas kelompok, mis. RC → Meranti) */
  kelompok: 'Meranti' | 'RC'; kelompok_tujuan: 'Meranti' | 'RC'; volume_m3: number; tanggal: string; keterangan: string | null; dibuat_nama: string | null
  dibatalkan_pada: string | null; dibatalkan_oleh: string | null; alasan_batal: string | null
}
export interface Diajukan { id_persetujuan: number; status: string; pesan: string }
/** Satu tahap kontrak (kontrak awal PO atau satu perpanjangan) dengan kuota ± mutasi, terjual & sisa. */
export interface TahapKontrak {
  id_po: number; no_po_kontrak: string; id_pp: number | null; judul: string | null; status: string
  tgl_mulai: string | null; tgl_berakhir: string | null; harga_meranti: number | null; harga_rc: number | null
  kap_meranti: number; kap_rc: number; terjual_meranti: number; terjual_rc: number; sisa_meranti: number; sisa_rc: number
}

/** Berkas dari server: pratinjau HTML sebagai teks, atau berkas biner dalam base64. */
export type Berkas =
  | { tipe: 'html'; teks: string }
  | { tipe: string; nama: string; base64: string }


export const api = {
  unduh: (jalur: string) => panggil<Berkas>('pemasaran.unduh', { jalur }),
  /** Pratinjau HTML berkas unduhan (sama dengan tombol Pratinjau aplikasi utama). */
  pratinjau: (target: string) => panggil<Berkas>('pemasaran.unduh', { jalur: '/api/preview', target }),
  stok: (batas = 500, min = 40) => panggil<StokData>('pemasaran.stok', { batas, min }),
  ajukan: (metode: 'POST' | 'PUT', jalur: string, badan: Record<string, unknown>) =>
    panggil<Diajukan>('pemasaran.ajukan', { metode, jalur, badan }),

  buyers: () => panggil<Buyer[]>('pemasaran.baca', { jalur: '/api/customer' }),
  po: (idBuyer: number) => panggil<Po[]>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/po` }),
  blok: () => panggil<{ kode_blok: string }[]>('pemasaran.baca', { jalur: '/api/customer/blok-list' }),
  blokPo: (idBuyer: number, idPo: number) =>
    panggil<BlokPp[]>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/po/${idPo}/blok` }),
  perpanjangan: (idBuyer: number, idPo: number) =>
    panggil<Perpanjangan[]>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/po/${idPo}/perpanjangan` }),
  psdh: (tglDari: string, tglKe: string) =>
    panggil<PsdhData>('pemasaran.baca', { jalur: `/api/laporan/psdh?tgl_dari=${tglDari}&tgl_ke=${tglKe}` }),
  rekap: (tahun: number) => panggil<RekapData>('pemasaran.baca', { jalur: `/api/penjualan/rekap?tahun=${tahun}` }),
  nominal: (tahun: number) => panggil<NominalData>('pemasaran.baca', { jalur: `/api/laporan/nominal-penjualan?tahun=${tahun}` }),
  bap: () => panggil<BapRow[]>('pemasaran.baca', { jalur: '/api/laporan/bap' }),
  bapDetail: (idBa: string) => panggil<BapDetail>('pemasaran.baca', { jalur: `/api/laporan/bap/${encodeURIComponent(idBa)}` }),
  /** PDF dari data laporan yang tampil di layar (isinya dikirim apa adanya) */
  pdf: (laporan: LaporanPemasaran) => panggil<Berkas>('pemasaran.pdf', { laporan }),
  mutasiKontrak: (idBuyer: number) => panggil<MutasiKontrak[]>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/mutasi` }),
  tahapKontrak: (idBuyer: number) => panggil<TahapKontrak[]>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/mutasi/tahap` }),
  rekapPo: (idBuyer: number) => panggil<{ per_po: PoRealisasi[] }>('pemasaran.baca', { jalur: `/api/customer/${idBuyer}/rekap_po` }),
  pengajuan: () => panggil<{ data: PengajuanSaya[] }>('pemasaran.baca', { jalur: '/api/persetujuan?lingkup=saya&modul=pemasaran' }),
}

/** Unduh berkas biner dari server (Excel, PDF, Word) ke perangkat. */
export async function unduhKeFile(jalur: string): Promise<void> {
  const b = await api.unduh(jalur)
  if ('teks' in b) throw new Error('Yang diterima pratinjau, bukan berkas unduhan')
  unduhBiner(b.nama, b.base64, b.tipe)
}

/** Buka berkas biner (PDF) di tab baru lewat induk aplikasi. */
export async function bukaBerkasDiTab(jalur: string): Promise<void> {
  const b = await api.unduh(jalur)
  if ('teks' in b) throw new Error('Yang diterima pratinjau, bukan berkas PDF')
  bukaDiTab({ base64: b.base64, tipe: b.tipe })
}

/** Buka pratinjau HTML berkas unduhan di tab baru lewat induk aplikasi. */
export async function bukaPratinjauDiTab(target: string): Promise<void> {
  const b = await api.pratinjau(target)
  if (!('teks' in b)) throw new Error('Pratinjau tidak tersedia untuk berkas ini')
  bukaDiTab({ teks: b.teks, tipe: 'text/html' })
}

/** Unduh PDF laporan pemasaran (isi = data yang tampil di layar). */
export async function unduhPdfLaporan(laporan: LaporanPemasaran): Promise<void> {
  const b = await api.pdf(laporan)
  if ('teks' in b) throw new Error('Yang diterima bukan PDF')
  unduhBiner(b.nama, b.base64, b.tipe)
}

/** Buka PDF laporan pemasaran di tab baru. */
export async function bukaPdfLaporan(laporan: LaporanPemasaran): Promise<void> {
  const b = await api.pdf(laporan)
  if ('teks' in b) throw new Error('Yang diterima bukan PDF')
  bukaDiTab({ base64: b.base64, tipe: b.tipe })
}


/**
 * Baris jawaban Portal Industri (routes/industri.py). Kolom persis SELECT-nya;
 * agregat `::float` dikirim sebagai angka (bukan string seperti NUMERIC mentah).
 */
import type { DaftarHalaman, Teks } from './entities'

export type { DaftarHalaman }

/** GET /industri/penjualan - satu baris = satu SKSHHK (kayu masuk) */
export interface KayuMasukRow {
  no_skshhk: string
  no_dkb: string | null
  tanggal_skshhk: Teks | null
  batang: number
  volume: number | null
  /** jumlah batang per TPK, mis. { "TPK-IND-KM41": 12 } */
  per_tpk: Record<string, number> | null
}

export type JenisProduksi = 'gergajian' | 'chipper' | 'serpih'

/** GET /industri/produksi - satu baris = satu kejadian produksi (header) */
export interface ProduksiRow {
  id: number
  jenis_produksi: JenisProduksi
  tanggal: Teks
  keterangan: string | null
  created_by: string | number | null
  created_at: Teks
  /** true = stok awal, bukan hasil produksi (tak dihitung rendemen) */
  saldo_awal: boolean | null
  kode_tpk: string | null
  bahan_baku_m3: number
  batang: number
  volume_olahan_m3: number
  berat_ton: number
  hasil_count: number
  rendemen: number | null
}

/** GET /industri/penjualan-olahan - satu baris = satu dokumen (digabung per no_dokumen) */
export interface PenjualanOlahanRow {
  kunci: string
  id: number
  ids: number[]
  tanggal: Teks
  jenis_produksi: JenisProduksi
  /** null bila dokumen berisi lebih dari satu kelompok */
  kelompok_jenis: string | null
  kode_pembeli: string | null
  pembeli: string | null
  no_dokumen: string | null
  no_dko?: string | null
  no_po_customer?: string | null
  volume_m3: number
  berat_ton: number
  harga_satuan: number | null
  nilai: number
  tujuan_bongkar: string | null
  alamat_bongkar: string | null
  alat_angkut?: string | null
  jenis_kendaraan?: string | null
  identitas_alat_angkut?: string | null
  nama_driver?: string | null
  keterangan: string | null
  created_by: string | number | null
  kode_tpk: string | null
  created_at: Teks
  jml_dokumen: number
  jml_item: number
}

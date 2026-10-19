/**
 * Bentuk baris yang dikirim API (kolom persis seperti SELECT di backend/routes).
 *
 * - Kolom NUMERIC Postgres dikirim Flask sebagai string ("256.8700"), kolom
 *   INTEGER sebagai angka, jadi nilai desimal bertipe `Angka` (number | string)
 *   dan dibaca lewat Number() / fmtVol().
 * - DATE/TIMESTAMPTZ dikirim sebagai teks (ISO atau format HTTP "Thu, 23 Jul 2026 …"),
 *   dibaca lewat fmtTgl*(). Bertipe `Teks`.
 * - Kolom yang boleh NULL ditulis `| null`.
 *
 * Tambah interface baru hanya dari SELECT/route yang benar-benar ada; jangan
 * menebak. Bila sebuah layar membaca kolom yang belum tercantum, tsc akan
 * menolaknya - periksa route-nya, lalu tambahkan kolom itu di sini.
 */

/** NUMERIC dari Postgres: string dari API, number bila dihitung di layar. */
export type Angka = number | string
/** DATE/TIMESTAMPTZ sebagai teks. */
export type Teks = string

/** Jawaban daftar berhalaman (lhp, lhc, penjualan, ...). */
export interface DaftarHalaman<T> {
  data: T[]
  pagination: { page: number; per_page: number; total: number; total_pages: number }
}

export type RoleUser = 'viewer' | 'operator' | 'admin' | 'superadmin' | 'industri'
export type StatusAktif = 'Aktif' | 'Nonaktif'

/** GET /auth/users */
export interface AkunUser {
  id: number
  username: string
  nama: string
  jabatan: string | null
  no_hp: string | null
  role: RoleUser
  status: StatusAktif
  last_login: Teks | null
  created_at: Teks
}

export type StatusBatang = 'AKTIF' | 'TERJUAL' | 'DIBUCKING' | 'VOID'

/** GET /lhp (data[]) - t_lhp_batang */
export interface LhpBatang {
  id_kayu: string
  id_barcode: string | null
  tahun_produksi: number | null
  kode_blok: string | null
  petak: string | null
  jenis: string
  kelompok_jenis: 'Meranti' | 'RC' | 'KI'
  no_pohon: number | null
  panjang_m: Angka
  diameter_pangkal_cm: Angka | null
  diameter_ujung_cm: Angka | null
  diameter_rata_cm: Angka
  volume_m3: Angka
  gr: Angka | null
  pct_gr: Angka | null
  vol_gr: Angka | null
  kelompok_diameter: string | null
  sortimen: 'KBK' | 'KBS' | 'KB' | null
  kontraktor: string | null
  status_baris: StatusBatang
  keterangan: string | null
  no_lhp: string | null
  tanggal_lhp: Teks | null
  sumber_pengukuran_id: number | null
  created_at: Teks
  updated_at: Teks
}

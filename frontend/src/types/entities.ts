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

export type RoleUser = 'viewer' | 'monitor' | 'operator' | 'admin' | 'superadmin' | 'industri'
export type StatusAktif = 'Aktif' | 'Nonaktif'

/** GET /auth/users */
export interface AkunUser {
  bagian?: Teks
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

// ── Dari information_schema (kolom tabel apa adanya; route yang JOIN/menghitung
//    menambah kolom turunan - tuliskan sebagai interface turunan, jangan di sini) ──

/** m_customer (GET /customer) */
export interface Customer {
  id: number
  kode_customer: string
  nama_customer: string
  alamat: string | null
  no_iui: string | null
  no_kontrak: string | null
  no_po: string | null
  no_hp: string | null
  email: string | null
  status: string
  created_at: Teks
  no_siup: string | null
  no_npwp: string | null
  tgl_kontrak: Teks | null
  tgl_kontrak_berakhir: Teks | null
  nilai_kontrak: Angka | null
  tgl_po: Teks | null
  kota: string | null
  provinsi: string | null
  no_fax: string | null
  nama_pic: string | null
  jabatan_pic: string | null
  hp_pic: string | null
  keterangan: string | null
  updated_at: Teks
  volume_kontrak_meranti_m3: Angka | null
  volume_kontrak_rc_m3: Angka | null
}

/** m_customer_po */
export interface CustomerPo {
  id: number
  id_customer: number
  no_po_kontrak: string
  volume_meranti_m3: Angka | null
  volume_rc_m3: Angka | null
  tgl_mulai: Teks | null
  tgl_berakhir: Teks | null
  status: string
  keterangan: string | null
  created_at: Teks
  updated_at: Teks
  volume_stapel_meranti_m3: Angka | null
  volume_stapel_rc_m3: Angka | null
  harga_meranti_rp: Angka | null
  harga_rc_rp: Angka | null
  harga_ki_rp: Angka | null
}

/** t_berita_acara */
export interface BeritaAcara {
  id: number
  no_ba: string
  tanggal_ba: Teks
  jenis_ba: string | null
  kode_tpk: string | null
  petugas_p2lhp: string | null
  total_batang: number | null
  total_volume: Angka | null
  keterangan: string | null
  file_path: string | null
  created_at: Teks
  created_by: number | null
  nomor_ba: string | null
  perihal: string | null
  pihak_pertama: string | null
  pihak_kedua: string | null
  status: string | null
  alamat_pembeli: string | null
  lokasi_bongkar: string | null
  tujuan_pembeli: string | null
  jabatan_pertama: string | null
  petugas_industri: string | null
  ganis_pkgr: string | null
  no_reg_ganis_pkgr: string | null
  no_kontrak: string | null
}

/** t_bucking (potongan hasil bucking) */
export interface Bucking {
  id: number
  id_batang_induk: string
  id_potongan: string
  id_barcode_potongan: string | null
  no_urut_potongan: number
  panjang_m: Angka
  diameter_pangkal_cm: Angka | null
  diameter_ujung_cm: Angka | null
  diameter_rata_cm: Angka
  volume_m3: Angka
  keterangan: string | null
  status: string
  created_by: number | null
  created_at: Teks
  updated_at: Teks
  tanggal_bucking: Teks | null
}

/** t_lhc (inventori pohon cruising) */
export interface Lhc {
  id: number
  no_dokumen: string | null
  tanggal_lhc: Teks | null
  tahun_rkt: string | null
  kode_blok: string | null
  id_petak: string | null
  id_barcode: string | null
  no_pohon: string | null
  jenis: string | null
  kelompok_jenis: string | null
  diameter_cm: Angka | null
  tinggi_m: Angka | null
  volume_m3: Angka | null
  faktor_eksploitasi: Angka | null
  kelompok_diameter: string | null
  sortimen: string | null
  koordinat_x: Angka | null
  koordinat_y: Angka | null
  keterangan: string | null
  created_by: number | null
  created_at: Teks
}

/** t_lhc_pengukuran (buku ukur / pengukuran batang) */
export interface Pengukuran {
  id: number
  id_kayu: string
  id_barcode: string | null
  tanggal_pengukuran: Teks | null
  kode_blok: string | null
  petak: string | null
  jenis: string | null
  kelompok_jenis: string | null
  no_pohon: string | null
  panjang_m: Angka | null
  diameter_pangkal_cm: Angka | null
  diameter_ujung_cm: Angka | null
  diameter_rata_cm: Angka | null
  volume_m3: Angka | null
  kelompok_diameter: string | null
  keterangan: string | null
  status_lhp: string | null
  id_lhp_kayu: string | null
  tgl_lhp: Teks | null
  created_by_lhp: number | null
  created_at: Teks
  kontraktor: string | null
  gr: Angka | null
  pct_gr: Angka | null
  vol_gr: Angka | null
  kode_tpn: string | null
}

/** t_penarikan_kayu */
export interface Penarikan {
  id: number
  kode_blok: string | null
  id_petak: string | null
  tanggal: Teks
  luas_ha: Angka | null
  jumlah_pohon: number | null
  volume_m3: Angka | null
  keterangan: string | null
  no_bap: string | null
  kode_kontraktor: string | null
  created_by: string | null
  created_at: Teks
  updated_at: Teks
  tanggal_tebang: Teks | null
  jumlah_tebangan: number | null
}

/** t_penjualan (satu baris = satu batang/potongan dalam SKSHHK) */
export interface Penjualan {
  id: number
  id_kayu: string
  id_kayu_bucking: string | null
  no_skshhk: string | null
  no_dkb: string | null
  tanggal_skshhk: Teks | null
  kode_pembeli: string | null
  pembeli: string | null
  tujuan_skshhk: string | null
  volume_jual: Angka | null
  is_bucking: boolean | null
  keterangan: string | null
  po_perjanjian: string | null
  created_at: Teks
  created_by: number | null
  alat_angkut: string | null
  jenis_kendaraan: string | null
}

/** t_stapel_meter (pengukuran kayu stapel di lapangan) */
export interface StapelMeter {
  id: number
  tanggal: Teks
  jenis: string
  panjang: Angka
  lebar: Angka
  tinggi: Angka
  volume_sm: Angka
  konversi: Angka
  volume_konversi: Angka
  keterangan: string | null
  created_by: number | null
  created_at: Teks
  updated_at: Teks
  kelompok_jenis: string | null
  id_stapel: string | null
  id_barcode: string | null
}

// ── Baris daftar (kolom persis SELECT di route; JOIN ditulis eksplisit) ──

/** Jawaban daftar dengan total/page di tingkat atas (penarikan, lhc, pengukuran). */
export interface DaftarDatar<T> {
  data: T[]
  total: number
  page: number
  per_page: number
  total_pages?: number
}

/** GET /penarikan: t_penarikan_kayu + nama blok & kontraktor */
export type PenarikanRow = Penarikan & { nama_blok: string | null; nama_kontraktor: string | null }

/** GET /bucking: potongan + data batang induk */
export type BuckingRow = Pick<Bucking,
  'id' | 'id_batang_induk' | 'id_potongan' | 'id_barcode_potongan' | 'no_urut_potongan' | 'tanggal_bucking' |
  'panjang_m' | 'diameter_pangkal_cm' | 'diameter_ujung_cm' | 'diameter_rata_cm' | 'volume_m3' | 'keterangan' |
  'status' | 'created_at'> & {
  jenis: string
  kelompok_jenis: string
  kode_blok: string | null
  petak: string | null
  barcode_induk: string | null
}

/** GET /lhc: kelas diameter & sortimen dihitung dari diameter_cm (bukan kolom tersimpan) */
export type LhcRow = Pick<Lhc,
  'id' | 'no_dokumen' | 'tanggal_lhc' | 'tahun_rkt' | 'kode_blok' | 'id_petak' | 'id_barcode' | 'no_pohon' | 'jenis' |
  'kelompok_jenis' | 'diameter_cm' | 'tinggi_m' | 'volume_m3' | 'faktor_eksploitasi' | 'kelompok_diameter' |
  'sortimen' | 'koordinat_x' | 'koordinat_y' | 'created_at'>

/** GET /penjualan: baris penjualan + data batang (atau potongan bila is_bucking) */
export type PenjualanRow = Pick<Penjualan,
  'id' | 'id_kayu' | 'no_skshhk' | 'no_dkb' | 'tanggal_skshhk' | 'pembeli' | 'tujuan_skshhk' | 'volume_jual' |
  'keterangan' | 'po_perjanjian' | 'created_at' | 'is_bucking'> & {
  /** id batang INDUK bila baris ini potongan bucking */
  id_kayu_bucking: string | null
  jenis: string | null
  kelompok_jenis: string | null
  kelompok_diameter: string | null
  diameter_rata_cm: Angka | null
  panjang_m: Angka | null
  kode_blok: string | null
}

/** GET /stapel-meter (dan /stapel-meter/lhp, /penjualan: kolom yang tak ada berisi null) */
export type StapelRow = Pick<StapelMeter,
  'id' | 'id_stapel' | 'id_barcode' | 'tanggal' | 'kelompok_jenis' | 'jenis' | 'panjang' | 'lebar' | 'tinggi' |
  'volume_sm' | 'konversi' | 'volume_konversi' | 'keterangan' | 'created_at'>

/** GET /industri/petugas-list (m_petugas yang Aktif): penanda tangan laporan */
export interface Petugas {
  id: number
  nama: string
  jabatan: string | null
  /** pimpinan = Kasie/Manager (kanan), ganisph = GANISPH (kiri, punya no_reg) */
  jenis: 'pimpinan' | 'ganisph' | 'petugas'
  no_reg: string | null
}

/** GET /auth/online (superadmin): user dengan denyut < batas_detik */
export interface UserOnline {
  id: number
  username: string
  nama: string
  role: RoleUser
  last_seen: Teks
  /** path layar yang sedang dibuka, mis. "/penjualan" */
  last_halaman: string | null
  detik_lalu: number
}

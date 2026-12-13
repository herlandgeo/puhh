/**
 * Domain plugin Pemasaran: tipe data, aturan validasi, dan fungsi murni (tanpa React / SDK).
 * Diuji di frontend/src/utils/__tests__/pemasaran.test.ts.
 */

/** Angka dari server: NUMERIC bisa berupa number atau teks desimal. */
export type Angka = number | string | null

export const angka = (v: Angka | undefined): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : (v ?? 0)
  return Number.isFinite(n) ? n : 0
}

// ── Stok kayu ≥ 40 cm ──────────────────────────────────────────

export const DIAMETER_MIN = 40

export interface StokTotal { batang: number; volume: Angka; dari_bucking: number }
export interface StokKelompok { kelompok_jenis: string; asal: 'batang' | 'bucking'; batang: number; volume: Angka }
export interface StokKelas { kelas: string; batang: number; volume: Angka }
export interface StokBatang {
  id: string; asal: 'batang' | 'bucking'; kelompok_jenis: string | null; no_lhp: string | null
  id_barcode: string | null; diameter: Angka; volume: Angka
}
/** Stok satu rentang diameter (dipakai untuk 30–39 cm, terpisah dari total 40 cm up). */
export interface StokRentang { total: StokTotal; per_kelompok: StokKelompok[]; per_kelas: StokKelas[] }

export interface StokData extends StokRentang {
  diameter_min: number; batang: StokBatang[]; batas: number
  /** stok 30–39 cm: ditampilkan terpisah dari total 40 cm up */
  kelas_30: StokRentang
}

/** Kelas diameter yang ditampilkan, berurutan. Kelas kosong tetap muncul (nol). */
export const KELAS_DIAMETER = ['40-49 cm', '50-59 cm', '60 cm up'] as const

export function lengkapiKelas(rows: StokKelas[]): { kelas: string; batang: number; volume: number }[] {
  return KELAS_DIAMETER.map(k => {
    const r = rows.find(x => x.kelas === k)
    return { kelas: k, batang: r?.batang ?? 0, volume: angka(r?.volume) }
  })
}

/** Gabungkan batang utuh dan bucking per kelompok jenis (satu baris per kelompok). */
export function ringkasPerKelompok(rows: StokKelompok[]): { kelompok: string; batang: number; batangUtuh: number; dariBucking: number; volume: number }[] {
  const peta = new Map<string, { kelompok: string; batang: number; batangUtuh: number; dariBucking: number; volume: number }>()
  for (const r of rows) {
    const cur = peta.get(r.kelompok_jenis) ?? { kelompok: r.kelompok_jenis, batang: 0, batangUtuh: 0, dariBucking: 0, volume: 0 }
    cur.batang += r.batang
    cur.volume += angka(r.volume)
    if (r.asal === 'bucking') cur.dariBucking += r.batang
    else cur.batangUtuh += r.batang
    peta.set(r.kelompok_jenis, cur)
  }
  return [...peta.values()].sort((a, b) => a.kelompok.localeCompare(b.kelompok))
}

/** Saring daftar batang menurut teks (id, barcode, No. LHP) — tanpa membedakan huruf. */
export function saringBatang(rows: StokBatang[], cari: string): StokBatang[] {
  const q = cari.trim().toLowerCase()
  if (!q) return rows
  return rows.filter(b => [b.id, b.id_barcode, b.no_lhp].some(x => (x ?? '').toLowerCase().includes(q)))
}

// ── Buyers & kontrak ───────────────────────────────────────────

export interface BuyerInput {
  kode_customer: string; nama_customer: string; alamat?: string; kota?: string; provinsi?: string
  nama_pic?: string; jabatan_pic?: string; hp_pic?: string; email?: string
  no_npwp?: string; no_siup?: string; no_iui?: string; no_kontrak?: string
  tgl_kontrak?: string; tgl_kontrak_berakhir?: string
}

export interface PoInput {
  no_po_kontrak: string; tgl_mulai: string; tgl_berakhir: string
  volume_meranti_m3: string; volume_rc_m3: string
  harga_meranti_rp: string; harga_rc_rp: string; harga_ki_rp: string; keterangan?: string
}

export type Galat = Partial<Record<string, string>>

export function validasiBuyer(i: BuyerInput): Galat {
  const g: Galat = {}
  if (!i.kode_customer.trim()) g.kode_customer = 'Kode buyer wajib diisi'
  if (!i.nama_customer.trim()) g.nama_customer = 'Nama buyer wajib diisi'
  return g
}

/** Volume & harga wajib ≥ 0 (kosong dianggap 0); tanggal berakhir tidak boleh sebelum mulai. */
export function validasiPo(i: PoInput): Galat {
  const g: Galat = {}
  if (!i.no_po_kontrak.trim()) g.no_po_kontrak = 'No. PO/Kontrak wajib diisi'
  for (const k of ['volume_meranti_m3', 'volume_rc_m3', 'harga_meranti_rp', 'harga_rc_rp', 'harga_ki_rp'] as const) {
    const v = i[k].trim() === '' ? 0 : Number(i[k].replace(',', '.'))
    if (!Number.isFinite(v) || v < 0) g[k] = 'Harus angka ≥ 0'
  }
  if (i.tgl_mulai && i.tgl_berakhir && i.tgl_berakhir < i.tgl_mulai) g.tgl_berakhir = 'Tanggal berakhir sebelum tanggal mulai'
  return g
}

export interface HargaInput { harga_meranti_rp: string; harga_rc_rp: string; harga_ki_rp: string }

/** Harga per m³ untuk perubahan harga PO: harus angka ≥ 0. */
export function validasiHarga(i: HargaInput): Galat {
  const g: Galat = {}
  for (const k of ['harga_meranti_rp', 'harga_rc_rp', 'harga_ki_rp'] as const) {
    const v = Number(i[k].replace(',', '.'))
    if (i[k].trim() === '' || !Number.isFinite(v) || v < 0) g[k] = 'Harga harus angka ≥ 0'
  }
  return g
}

/** Isi badan permintaan tulis untuk PO baru (angka dikirim sebagai angka, kosong = 0). */
export function badanPo(i: PoInput): Record<string, unknown> {
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
  return {
    no_po_kontrak: i.no_po_kontrak.trim(),
    tgl_mulai: i.tgl_mulai || null,
    tgl_berakhir: i.tgl_berakhir || null,
    volume_meranti_m3: n(i.volume_meranti_m3),
    volume_rc_m3: n(i.volume_rc_m3),
    harga_meranti_rp: n(i.harga_meranti_rp),
    harga_rc_rp: n(i.harga_rc_rp),
    harga_ki_rp: n(i.harga_ki_rp),
    keterangan: i.keterangan?.trim() || null,
  }
}

/** Isi formulir dari PO tersimpan (untuk Ubah PO): angka jadi teks, kosong tetap kosong. */
export function poKeInput(p: {
  no_po_kontrak: string; tgl_mulai: string | null; tgl_berakhir: string | null
  volume_meranti_m3: Angka; volume_rc_m3: Angka; harga_meranti_rp: Angka; harga_rc_rp: Angka; harga_ki_rp: Angka
  keterangan: string | null
}): PoInput {
  const t = (v: Angka) => (v === null || v === '' ? '' : String(angka(v)))
  return {
    no_po_kontrak: p.no_po_kontrak ?? '', tgl_mulai: tglInput(p.tgl_mulai), tgl_berakhir: tglInput(p.tgl_berakhir),
    volume_meranti_m3: t(p.volume_meranti_m3), volume_rc_m3: t(p.volume_rc_m3),
    harga_meranti_rp: t(p.harga_meranti_rp), harga_rc_rp: t(p.harga_rc_rp), harga_ki_rp: t(p.harga_ki_rp),
    keterangan: p.keterangan ?? '',
  }
}

/** Tanggal dari server ("Fri, 05 Dec 2025 00:00:00 GMT" atau ISO) → YYYY-MM-DD untuk isian tanggal. */
export function tglInput(s?: string | null): string {
  if (!s) return ''
  if (/^\d{4}-/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

// ── Perpanjangan / addendum kontrak ────────────────────────────

/** Satu perpanjangan PO (`/api/customer/{id}/po/{po}/perpanjangan`): menambah masa & volume kontrak. */
export interface Perpanjangan {
  id: number; id_po: number; judul: string; tgl_mulai: string | null; tgl_berakhir: string | null
  volume_meranti_m3: Angka; volume_rc_m3: Angka; keterangan: string | null
  harga_meranti_rp?: Angka; harga_rc_rp?: Angka
  blok?: BlokPp[]
}

/** Kolom angka satu baris rincian blok: tambahan volume dan tarif per kelompok jenis. */
export const KOLOM_BLOK = [
  'volume_meranti_m3', 'volume_rc_m3', 'volume_ki_m3', 'harga_meranti_rp', 'harga_rc_rp', 'harga_ki_rp',
] as const
export type BlokPp = { kode_blok: string; keterangan?: string | null } & Partial<Record<(typeof KOLOM_BLOK)[number], Angka>>
export type BlokPpInput = { kode_blok: string; keterangan: string } & Record<(typeof KOLOM_BLOK)[number], string>

export interface PerpanjanganInput {
  judul: string; tgl_mulai: string; tgl_berakhir: string; volume_meranti_m3: string; volume_rc_m3: string; keterangan: string
  harga_meranti_rp: string; harga_rc_rp: string
  blok: BlokPpInput[]
}

export const blokKosong = (): BlokPpInput => ({
  kode_blok: '', keterangan: '', volume_meranti_m3: '', volume_rc_m3: '', volume_ki_m3: '',
  harga_meranti_rp: '', harga_rc_rp: '', harga_ki_rp: '',
})

export function ppKeInput(p?: Perpanjangan): PerpanjanganInput {
  const t = (v?: Angka) => (v === undefined || v === null || v === '' ? '' : String(angka(v)))
  return {
    blok: blokKeInput(p?.blok ?? []),
    judul: p?.judul ?? '', tgl_mulai: tglInput(p?.tgl_mulai), tgl_berakhir: tglInput(p?.tgl_berakhir),
    volume_meranti_m3: p ? t(p.volume_meranti_m3) : '', volume_rc_m3: p ? t(p.volume_rc_m3) : '', keterangan: p?.keterangan ?? '',
    harga_meranti_rp: t(p?.harga_meranti_rp), harga_rc_rp: t(p?.harga_rc_rp),
  }
}

export function validasiPerpanjangan(i: PerpanjanganInput): Galat {
  const g: Galat = {}
  if (!i.judul.trim()) g.judul = 'Judul wajib diisi (mis. Addendum I)'
  for (const k of ['volume_meranti_m3', 'volume_rc_m3'] as const) {
    const v = i[k].trim() === '' ? 0 : Number(i[k].replace(',', '.'))
    if (!Number.isFinite(v) || v < 0) g[k] = 'Harus angka ≥ 0'
  }
  if (i.tgl_mulai && i.tgl_berakhir && i.tgl_berakhir < i.tgl_mulai) g.tgl_berakhir = 'Tanggal berakhir sebelum tanggal mulai'
  // sama dengan pemeriksaan server, supaya tidak baru gagal saat disetujui
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
  for (const [h, v] of [['harga_meranti_rp', 'volume_meranti_m3'], ['harga_rc_rp', 'volume_rc_m3']] as const) {
    if (!(n(i[h]) >= 0)) g[h] = 'Angka ≥ 0, tanpa titik ribuan'
    else if (n(i[h]) > 0 && !(n(i[v]) > 0)) g[h] = 'Harga baru berlaku untuk volume tambahan: isi tambahan volumenya'
  }
  const galatBlok = validasiBlok(i.blok, n(i.volume_meranti_m3), n(i.volume_rc_m3))
  if (galatBlok) g.blok = galatBlok
  return g
}

/** Rincian blok; batas = volume yang tidak boleh dilampaui total per blok (null = tanpa batas). */
/** Harga tiap blok berbeda: blok yang bervolume di suatu kelompok wajib punya harga kelompok itu sendiri. */
export function blokTanpaHarga(blok: BlokPpInput[]): string | undefined {
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
  const b = blok.find(b => (['meranti', 'rc', 'ki'] as const).some(k => n(b[`volume_${k}_m3`]) > 0 && !(n(b[`harga_${k}_rp`]) > 0)))
  return b ? `Isi harga per kelompok untuk blok ${b.kode_blok}` : undefined
}

export function validasiBlok(blok: BlokPpInput[], batasMeranti: number | null, batasRc: number | null): string | undefined {
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
  const kode = blok.map(b => b.kode_blok)
  if (kode.some(k => !k)) return 'Pilih blok pada setiap baris, atau hapus barisnya'
  if (new Set(kode).size !== kode.length) return 'Blok yang sama ditulis dua kali'
  if (blok.some(b => KOLOM_BLOK.some(k => !(n(b[k]) >= 0)))) return 'Volume dan harga blok harus angka ≥ 0'
  for (const [k, nama, batas] of [['volume_meranti_m3', 'Meranti', batasMeranti], ['volume_rc_m3', 'RC', batasRc]] as const) {
    if (batas !== null && blok.length && blok.reduce((s, b) => s + n(b[k]), 0) > batas + 1e-6) return `Total volume ${nama} per blok melebihi volume ${nama}`
  }
}

export const blokKeInput = (blok: BlokPp[]): BlokPpInput[] => blok.map(b => ({
  ...blokKosong(),
  ...Object.fromEntries(KOLOM_BLOK.map(k => [k, b[k] === undefined || b[k] === null || b[k] === '' ? '' : String(angka(b[k] as Angka))])),
  kode_blok: b.kode_blok, keterangan: b.keterangan ?? '',
}))

export const badanBlok = (blok: BlokPpInput[]) => blok.map(b => ({
  kode_blok: b.kode_blok, keterangan: b.keterangan || null,
  ...Object.fromEntries(KOLOM_BLOK.map(k => [k, b[k].trim() === '' ? null : Number(b[k].replace(',', '.'))])),
}))

/** Badan tulis perpanjangan (kosong = 0 / null). `blok` mengganti seluruh rincian tersimpan. */
export function badanPerpanjangan(i: PerpanjanganInput): Record<string, unknown> {
  const n = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))
  return {
    judul: i.judul.trim(), tgl_mulai: i.tgl_mulai || null, tgl_berakhir: i.tgl_berakhir || null,
    volume_meranti_m3: n(i.volume_meranti_m3), volume_rc_m3: n(i.volume_rc_m3), keterangan: i.keterangan.trim() || null,
    harga_meranti_rp: n(i.harga_meranti_rp) || null, harga_rc_rp: n(i.harga_rc_rp) || null,
    blok: badanBlok(i.blok),
  }
}

// ── Realisasi & rencana kontrak ────────────────────────────────

/** Satu PO dari rekap kontrak (layanan `pemasaran.baca` → /api/customer/{id}/rekap_po). */
export interface PoRealisasi {
  id: number; no_po_kontrak: string; tgl_mulai: string | null; tgl_berakhir: string | null; status_po: string | null
  volume_kontrak_meranti: Angka; volume_meranti: Angka; volume_kontrak_rc: Angka; volume_rc: Angka
  /** volume PO tanpa perpanjangan (kontrak awal) */
  volume_kontrak_meranti_awal?: Angka; volume_kontrak_rc_awal?: Angka
  harga_meranti_rp: Angka; harga_rc_rp: Angka; pemasukan_blok: Angka
  blok?: BlokRealisasi[]
  /** penjualan kayu olahan Portal Industri yang memilih PO ini (bagian Meranti/RC sudah termasuk volume_meranti/volume_rc) */
  olahan_volume?: Angka; olahan_nilai?: Angka
  /** nominal seluruh penjualan PO ini (termasuk kayu olahan) dan harga yang berlaku per kelompok */
  pemasukan?: Angka; harga_meranti_efektif?: Angka; harga_rc_efektif?: Angka
}

/** Rincian blok PO; `ada_di_po=false` = blok yang hanya ada di perpanjangan (kuotanya termasuk kuota PO). */
export interface BlokRealisasi {
  kode_blok: string; ada_di_po: boolean
  volume_meranti_m3: Angka; terjual_meranti: Angka; volume_rc_m3: Angka; terjual_rc: Angka
  harga_meranti_rp: Angka; harga_rc_rp: Angka; pemasukan: Angka
}

/** Baris realisasi per PO. Blok yang hanya ada di perpanjangan sudah termasuk kuota & realisasi PO
 *  (server), jadi tidak dipecah lagi; harga = harga yang berlaku, pemasukan = seluruh pemasukan PO. */
export function realisasiPo(rows: PoRealisasi[]): PoRealisasi[] {
  return rows.map(p => ({
    ...p, pemasukan_blok: angka(p.pemasukan ?? p.pemasukan_blok),
    harga_meranti_rp: p.harga_meranti_efektif ?? p.harga_meranti_rp,
    harga_rc_rp: p.harga_rc_efektif ?? p.harga_rc_rp,
  }))
}

/** Sisa kontrak (tidak pernah negatif): kontrak dikurangi realisasi. */
export function sisaKontrak(kontrak: Angka, realisasi: Angka): number {
  return Math.max(0, angka(kontrak) - angka(realisasi))
}

/** Persen tercapai 0–100 (kontrak 0 → 0). */
export function persenTercapai(realisasi: Angka, kontrak: Angka): number {
  const k = angka(kontrak)
  return k > 0 ? Math.min(100, (angka(realisasi) / k) * 100) : 0
}

/** Satu baris tabel realisasi: kontrak awal PO atau satu perpanjangan, seperti daftar di menu Kontrak. */
export interface BarisKontrak {
  kunci: string; label: string; awal: boolean; tgl_mulai: string | null; tgl_berakhir: string | null
  kontrak_meranti: number; kontrak_rc: number; realisasi_meranti: number; realisasi_rc: number
  harga_meranti: number; harga_rc: number
}

/** Pecah satu PO menjadi baris kontrak awal + tiap perpanjangan (volume kepala perpanjangan, sama dengan
 *  daftar Kontrak). Realisasi PO dialokasikan berurutan: kontrak awal dulu, lalu perpanjangan menurut
 *  urutannya; kelebihan di atas seluruh kuota masuk baris terakhir. Harga perpanjangan kosong = harga PO. */
export function pecahKontrak(po: PoRealisasi, pp: Perpanjangan[]): BarisKontrak[] {
  const baris: BarisKontrak[] = [{
    kunci: `po-${po.id}`, label: po.no_po_kontrak, awal: true, tgl_mulai: po.tgl_mulai, tgl_berakhir: po.tgl_berakhir,
    kontrak_meranti: angka(po.volume_kontrak_meranti_awal), kontrak_rc: angka(po.volume_kontrak_rc_awal),
    realisasi_meranti: 0, realisasi_rc: 0, harga_meranti: angka(po.harga_meranti_rp), harga_rc: angka(po.harga_rc_rp),
  }, ...[...pp].sort((a, b) => a.id - b.id).map(x => ({
    kunci: `pp-${x.id}`, label: `↳ ${x.judul}`, awal: false, tgl_mulai: x.tgl_mulai, tgl_berakhir: x.tgl_berakhir,
    kontrak_meranti: angka(x.volume_meranti_m3), kontrak_rc: angka(x.volume_rc_m3), realisasi_meranti: 0, realisasi_rc: 0,
    harga_meranti: angka(x.harga_meranti_rp) || angka(po.harga_meranti_rp), harga_rc: angka(x.harga_rc_rp) || angka(po.harga_rc_rp),
  }))]
  const isi = (sisa: number, kuota: 'kontrak_meranti' | 'kontrak_rc', real: 'realisasi_meranti' | 'realisasi_rc') => {
    baris.forEach((b, i) => {
      const ambil = i === baris.length - 1 ? sisa : Math.min(sisa, b[kuota])
      b[real] = ambil
      sisa -= ambil
    })
  }
  isi(angka(po.volume_meranti), 'kontrak_meranti', 'realisasi_meranti')
  isi(angka(po.volume_rc), 'kontrak_rc', 'realisasi_rc')
  return baris
}

/** Nilai rencana satu baris kontrak = sisa volume × harga baris itu (Rp). */
export function rencanaBaris(b: BarisKontrak): number {
  return sisaKontrak(b.kontrak_meranti, b.realisasi_meranti) * b.harga_meranti + sisaKontrak(b.kontrak_rc, b.realisasi_rc) * b.harga_rc
}

/** Ringkasan semua baris kontrak (kontrak = awal + perpanjangan, seperti daftar Kontrak); pemasukan dari server per PO. */
export function ringkasKontrak(baris: BarisKontrak[], pemasukan: number) {
  const t = { kontrak: 0, realisasi: 0, sisa: 0, pemasukan, rencana: 0 }
  for (const b of baris) {
    t.kontrak += b.kontrak_meranti + b.kontrak_rc
    t.realisasi += b.realisasi_meranti + b.realisasi_rc
    t.sisa += sisaKontrak(b.kontrak_meranti, b.realisasi_meranti) + sisaKontrak(b.kontrak_rc, b.realisasi_rc)
    t.rencana += rencanaBaris(b)
  }
  return { ...t, persen: persenTercapai(t.realisasi, t.kontrak) }
}

/** PO berlaku pada tahun itu bila masa berlakunya beririsan dengan tahun (tanggal kosong = berlaku). */
export function poBerlaku(po: { tgl_mulai: string | null; tgl_berakhir: string | null }, tahun: number): boolean {
  return (!po.tgl_mulai || po.tgl_mulai.slice(0, 10) <= `${tahun}-12-31`) && (!po.tgl_berakhir || po.tgl_berakhir.slice(0, 10) >= `${tahun}-01-01`)
}

/** Nilai kontrak (Rp) seorang buyer untuk tahun itu: Σ nilai kuota PO yang berlaku pada tahun itu. */
export function rencanaBuyer(c: { pos?: { tgl_mulai: string | null; tgl_berakhir: string | null; total_rencana_nominal?: Angka }[] }, tahun: number): number {
  return (c.pos ?? []).filter(p => poBerlaku(p, tahun)).reduce((s, p) => s + angka(p.total_rencana_nominal), 0)
}

/** Mutasi stok per bulan (semua kelompok jenis dijumlah). Bucking = potongan masuk − batang induk keluar. */
export function mutasiBulanan(rows: { bulan: string; awal: number; masuk_lhp: number; masuk_bucking: number; keluar_jual: number; keluar_bucking: number; keluar_afkir: number; akhir: number }[]) {
  const per = new Map<string, { bulan: string; label: string; awal: number; masuk: number; bucking: number; jual: number; afkir: number; akhir: number }>()
  for (const r of rows) {
    const b = per.get(r.bulan) ?? { bulan: r.bulan, label: BULAN_SINGKAT[Number(r.bulan.slice(5, 7)) - 1] ?? r.bulan, awal: 0, masuk: 0, bucking: 0, jual: 0, afkir: 0, akhir: 0 }
    b.awal += r.awal; b.masuk += r.masuk_lhp; b.bucking += r.masuk_bucking - r.keluar_bucking
    b.jual += r.keluar_jual; b.afkir += r.keluar_afkir; b.akhir += r.akhir
    per.set(r.bulan, b)
  }
  return [...per.values()].sort((a, b) => a.bulan.localeCompare(b.bulan))
}

// ── Laporan (PDF & Excel) ──────────────────────────────────────

/** Isi laporan = data yang tampil di layar Pemasaran (satu sumber untuk Excel dan PDF). */
export interface LaporanPemasaran {
  tahun: number; dibuat: string
  stok40: LaporanStok; stok30: LaporanStok
  bulan: { bulan: string; volume: number }[]
  /** rencana = nilai kontrak (Rp) PO yang berlaku pada tahun itu */
  nominal: { volume: number; nominal: number; rencana: number }
  buyer: { buyer: string; nominal_jt: number; rencana_jt: number }[]
  mutasi: ReturnType<typeof mutasiBulanan>
  pembeli: { pembeli: string; meranti: number; rc: number }[]
}
export interface LaporanStok {
  batang: number; volume: number; dari_bucking: number
  kelas: { kelas: string; batang: number; volume: number }[]
  kelompok: { kelompok: string; batang_utuh: number; dari_bucking: number; batang: number; volume: number }[]
}

const BULAN_SINGKAT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

function laporanStok(total: StokTotal, kelas: { kelas: string; batang: number; volume: number }[], kelompok: StokKelompok[]): LaporanStok {
  const rk = ringkasPerKelompok(kelompok)
  return {
    batang: angka(total.batang), volume: angka(total.volume), dari_bucking: angka(total.dari_bucking),
    kelas: kelas.map(k => ({ kelas: k.kelas, batang: k.batang, volume: k.volume })),
    kelompok: rk.map(k => ({ kelompok: k.kelompok, batang_utuh: k.batangUtuh, dari_bucking: k.dariBucking, batang: k.batang, volume: k.volume })),
  }
}

/** Susun laporan dari data yang sudah dimuat di layar Dashboard. */
export function bangunLaporan(i: {
  tahun: number; dibuat: string; stok: StokData
  bulan: { bulan: string; volume: Angka }[]
  nominal: { grand_total_vol: Angka; grand_total_nominal: Angka; customers: { customer: string | null; total_nominal: Angka; pos?: { tgl_mulai: string | null; tgl_berakhir: string | null; total_rencana_nominal?: Angka }[] }[] }
  pembeli: { pembeli: string | null; meranti_volume: Angka; rc_volume: Angka; volume: Angka }[]
  mutasi?: Parameters<typeof mutasiBulanan>[0]
}): LaporanPemasaran {
  const kelas40 = lengkapiKelas(i.stok.per_kelas)
  const kelas30 = i.stok.kelas_30.per_kelas
    .filter(k => k.kelas === '30-39 cm')
    .map(k => ({ kelas: k.kelas, batang: k.batang, volume: angka(k.volume) }))
  const bulan = BULAN_SINGKAT.map((label, k) => {
    const kunci = `${i.tahun}-${String(k + 1).padStart(2, '0')}`
    const baris = i.bulan.find(b => b.bulan === kunci)
    return { bulan: label, volume: angka(baris?.volume) }
  })
  return {
    tahun: i.tahun, dibuat: i.dibuat,
    stok40: laporanStok(i.stok.total, kelas40, i.stok.per_kelompok),
    stok30: laporanStok(i.stok.kelas_30.total, kelas30.length ? kelas30 : [{ kelas: '30-39 cm', batang: 0, volume: 0 }], i.stok.kelas_30.per_kelompok),
    bulan,
    nominal: {
      volume: angka(i.nominal.grand_total_vol), nominal: angka(i.nominal.grand_total_nominal),
      rencana: i.nominal.customers.reduce((s, c) => s + rencanaBuyer(c, i.tahun), 0),
    },
    buyer: nominalPerBuyer(i.nominal.customers, i.tahun),
    mutasi: mutasiBulanan(i.mutasi ?? []),
    pembeli: [...i.pembeli]
      .sort((a, b) => angka(b.volume) - angka(a.volume))
      .slice(0, 8)
      .map(p => ({ pembeli: p.pembeli ?? '—', meranti: angka(p.meranti_volume), rc: angka(p.rc_volume) })),
  }
}

/** 8 buyer teratas (nominal atau nilai kontrak terbesar) dalam juta Rp; buyer tanpa keduanya dibuang. */
export function nominalPerBuyer(customers: { customer: string | null; total_nominal: Angka; pos?: { tgl_mulai: string | null; tgl_berakhir: string | null; total_rencana_nominal?: Angka }[] }[], tahun: number) {
  return customers
    .map(c => ({ buyer: c.customer ?? '—', nominal_jt: angka(c.total_nominal) / 1e6, rencana_jt: rencanaBuyer(c, tahun) / 1e6 }))
    .filter(b => b.nominal_jt > 0 || b.rencana_jt > 0)
    .sort((a, b) => Math.max(b.nominal_jt, b.rencana_jt) - Math.max(a.nominal_jt, a.rencana_jt))
    .slice(0, 8)
}

// ── Format ─────────────────────────────────────────────────────

export const fmtAngka = (v: Angka | undefined, desimal = 2): string =>
  angka(v).toLocaleString('id-ID', { minimumFractionDigits: desimal, maximumFractionDigits: desimal })

export const fmtRp = (v: Angka | undefined): string => `Rp ${angka(v).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/** "2026-03-10" atau ISO → "10 Mar 2026"; kosong → "—". */
export function fmtTgl(s: string | null | undefined): string {
  if (!s) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${Number(m[3])} ${BULAN[Number(m[2]) - 1]} ${m[1]}`
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return `${d.getUTCDate()} ${BULAN[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** Daftar tahun untuk penyaring laporan: tahun berjalan mundur sampai 2024. */
export function daftarTahun(sekarang: number): number[] {
  const out: number[] = []
  for (let y = sekarang; y >= 2024; y--) out.push(y)
  return out
}

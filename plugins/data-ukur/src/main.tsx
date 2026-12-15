/**
 * Plugin "Data Ukur Kayu Bulat" — dibangun jadi `plugins/paket/data-ukur-<versi>.puhhplugin` oleh `build.mjs`.
 *
 * Data ukur disimpan di perangkat (layanan `penyimpanan`, koleksi `ukur`) sehingga bisa diisi offline.
 * Pohon dicocokkan dengan salinan LHC (layanan `lhc`). Pilihan TPn / jenis / kontraktor dari master
 * (disalin saat Sinkron LHC). Baris draf diajukan ke Pengukuran (`pengajuan:pengukuran`); statusnya
 * diperbarui dari daftar pengajuan: ditolak → kembali draf + catatan, disetujui → "Masuk Pengukuran".
 */
import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as XLSX from 'xlsx-js-style'
import { puhh, GalatPuhh, unduhTeks, type Dok, type DetailPengajuan, type Pohon, type Pengajuan, type StatusHost } from './puhh'
import { hitung, kelasDiameter, sortimen, angka, ukuranBersih } from './hitung'

type Status = 'draf' | 'diajukan' | 'masuk'
interface Ukur {
  id_batang: string; tanggal: string; potongan?: string; id_barcode?: string
  kode_blok?: string | null; petak?: string | null; no_pohon?: string | null; jenis?: string | null; kelompok_jenis?: string | null
  /** petak lapangan: isian manual (berbeda dengan `petak` yang diambil dari LHC) */
  petak_lapangan?: string | null
  diameter_lhc?: number | null
  /** status pemakaian pohon saat dipilih (dari Sinkron LHC) */
  status_pakai?: string | null; pakai_ukur?: string | null; pakai_lhp?: string | null
  jenis_lapangan?: string; kode_tpn?: string; kontraktor?: string; catatan?: string
  p_kotor?: string; dp_kotor?: string; du_kotor?: string; gr_kotor?: string
  p_bersih?: string; dp_bersih?: string; du_bersih?: string; gr_bersih?: string
  status: Status; pengajuan_id?: number | null; no_pengajuan?: string | null; catatan_review?: string | null
}
type Baris = Dok<Ukur>
interface Master {
  tpn: [string, string | null][]; jenis: [string, string][]; kontraktor: string[]
  blok: string[]; petak: [string, string][]; jenisLhc: [string, string | null][]
}
const MASTER_KOSONG: Master = { tpn: [], jenis: [], kontraktor: [], blok: [], petak: [], jenisLhc: [] }
const KOL = 'ukur'
const KELAS = [['10', '10–19 cm'], ['20', '20–29 cm'], ['30', '30–39 cm'], ['40', '40–49 cm'], ['50', '50–59 cm'], ['60', '≥ 60 cm']]

const pesan = (e: unknown) => (e instanceof GalatPuhh ? e.message : String(e))
const fmt = (n: number, d = 2) => n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d })
// tanggal kalender perangkat (WITA), bukan UTC: sebelum 08.00 toISOString() masih kemarin
const tglHariIni = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const ub = (u: Ukur) => ukuranBersih(u as unknown as Record<string, unknown>)

function barcodeBatang(dasar: string | undefined, potongan: string | undefined) {
  const b = (dasar || '').replace(/\+/g, '').trim()
  const n = Number(potongan)
  return b && Number.isInteger(n) && n >= 1 && n <= 9 ? `${b}.0${n}` : b
}

/** Baris ukur → kolom templat Pengukuran (diperiksa ulang server saat review). */
function keBarisPengukuran(u: Ukur) {
  const b = ub(u)
  const h = hitung(b)
  return {
    id_batang: u.id_batang, tanggal_pengukuran: u.tanggal, blok_rkt: u.kode_blok || '', petak: u.petak || '',
    petak_lapangan: u.petak_lapangan || '',
    kode_tpn: u.kode_tpn || '', jenis: u.jenis || '', id_barcode: barcodeBatang(u.id_barcode, u.potongan),
    no_pohon: u.no_pohon || '', panjang: b.p, diameter_pangkal: b.dp, diameter_ujung: b.du, diameter_rata: h.dr,
    volume: h.vol, keterangan: h.ket, kontraktor: u.kontraktor || '', gr: b.gr || '', pct_gr: h.pct_gr, vol_gr: h.vol_gr,
  }
}

const daftarBc = (t?: string | null) => (t || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean)
const dasarBc = (t?: string | null) => (t || '').trim().toUpperCase().replace(/\.\d+$/, '')

/** Data pohon dari LHC ke baris ukur (termasuk status pemakaiannya). */
const dariPohon = (p: Pohon): Partial<Ukur> => ({
  id_barcode: p.id_barcode, kode_blok: p.kode_blok, petak: p.petak, no_pohon: p.no_pohon, jenis: p.jenis,
  kelompok_jenis: p.kelompok_jenis, diameter_lhc: p.diameter, status_pakai: p.status_pakai, pakai_ukur: p.pakai_ukur, pakai_lhp: p.pakai_lhp,
})
const TANPA_POHON: Partial<Ukur> = { id_barcode: '', kode_blok: null, petak: null, no_pohon: null, jenis: null, kelompok_jenis: null,
  diameter_lhc: null, status_pakai: null, pakai_ukur: null, pakai_lhp: null }

/** Keterangan pemakaian pohon untuk baris ini: barcode batang persis sudah ada = bentrok (id_barcode unik). */
function cekPakai(u: Ukur): { bentrok: string; info: string } {
  const bc = barcodeBatang(u.id_barcode, u.potongan).toUpperCase()
  if (!bc) return { bentrok: '', info: '' }
  if (daftarBc(u.pakai_lhp).includes(bc)) return { bentrok: `Barcode ${bc} sudah ada di LHP`, info: '' }
  if (daftarBc(u.pakai_ukur).includes(bc)) return { bentrok: `Barcode ${bc} sudah ada di Pengukuran`, info: '' }
  const lain = [...daftarBc(u.pakai_ukur), ...daftarBc(u.pakai_lhp)]
  return { bentrok: '', info: lain.length ? `Pohon ini sudah punya batang lain: ${lain.join(', ')} — pastikan potongannya berbeda` : '' }
}

const LABEL_PAKAI: Record<string, string> = { belum: 'Belum digunakan', pengukuran: 'Sudah diukur', lhp: 'Sudah di LHP' }
function StatusPakai({ s, draf }: { s?: string | null; draf?: string[] }) {
  return <>
    {s && <span className={`lencana l-${s}`}>{LABEL_PAKAI[s] || s}</span>}
    {!!draf?.length && <span className="lencana l-draflain" title={`Dipakai draf: ${draf.join(', ')}`}> draf {draf.join(', ')}</span>}
  </>
}

/** Pemeriksaan satu baris ukur (formulir & unggah Excel memakai aturan yang sama). Kosong = sah. */
function periksaUkur(u: Ukur, semua: Baris[], idSendiri?: string): string {
  if (!u.id_batang?.trim()) return 'No. batang wajib diisi'
  if (/\s/.test(u.id_batang.trim())) return `No. batang "${u.id_batang.trim()}" tidak boleh memakai spasi`
  if (!/^\d{4}-\d{2}-\d{2}$/.test(u.tanggal || '')) return 'Tanggal wajib diisi (dd/mm/yyyy)'
  if (!(angka(u.p_kotor) || angka(u.p_bersih))) return 'Panjang wajib diisi'
  if (!angka(u.dp_kotor) || !angka(u.du_kotor)) return 'Diameter pangkal & ujung (kotor) wajib diisi'
  const b = ub(u)
  if (b.dp < b.du) return `Diameter pangkal (${b.dp}) lebih kecil dari ujung (${b.du})`
  if (u.potongan && !/^[1-9]$/.test(String(u.potongan).trim())) return 'Potongan harus 1–9 atau kosong'
  const id = u.id_batang.trim().toUpperCase()
  if (semua.some(x => x.id !== idSendiri && x.data.status !== 'masuk' && x.data.id_batang.toUpperCase() === id)) return `No. batang ${u.id_batang} sudah ada`
  const bc = barcodeBatang(u.id_barcode, u.potongan).toUpperCase()
  if (bc && semua.some(x => x.id !== idSendiri && x.data.status !== 'masuk' && barcodeBatang(x.data.id_barcode, x.data.potongan).toUpperCase() === bc))
    return `Barcode batang ${bc} sudah dipakai baris lain di daftar Anda (isi Potongan bila ini potongan lain)`
  return ''
}

/** Lengkapi data pohon dari salinan LHC (barcode wajib terdaftar bila diisi). */
/** Jenis harus PERSIS sama dengan Master > Jenis Kayu (huruf besar/kecil), sama dengan pemeriksaan server. */
function cekJenis(jenis: string | null | undefined, master: [string, string][]): string {
  const j = (jenis || '').trim()
  if (!j || !master.length || master.some(([n]) => n.trim() === j)) return ''
  const saran = master.find(([n]) => n.trim().toLowerCase() === j.toLowerCase())
  return saran ? `Jenis "${j}" tidak sama dengan master (huruf besar/kecil) — seharusnya "${saran[0].trim()}"`
    : `Jenis "${j}" tidak ada di Master > Jenis Kayu`
}

async function lengkapiLhc(u: Ukur, masterJenis: [string, string][] = []): Promise<Ukur | string> {
  if (!u.id_barcode?.trim()) return { ...u, ...TANPA_POHON }
  const p = await puhh.lhc.ambil(u.id_barcode.trim()).catch(() => null)
  if (!p) return `Barcode ${u.id_barcode} tidak ada di LHC tersimpan (sinkronkan bloknya dulu)`
  const hasil = { ...u, ...dariPohon(p) }
  const gJenis = cekJenis(hasil.jenis, masterJenis)
  if (gJenis) return gJenis
  const { bentrok } = cekPakai(hasil)
  return bentrok || hasil
}

// ── komponen kecil ───────────────────────────────────────────

function Modal({ judul, children, tutup, lebar = 720 }: { judul: string; children: React.ReactNode; tutup: () => void; lebar?: number }) {
  return (
    <div className="latar" onMouseDown={e => e.target === e.currentTarget && tutup()}>
      <div className="modal" style={{ maxWidth: lebar }}>
        <div className="modal-kepala"><b>{judul}</b><button className="btn tipis" onClick={tutup}>✕</button></div>
        <div className="modal-isi">{children}</div>
      </div>
    </div>
  )
}

const TAHAP: [string, string][] = [['Draf', 'di perangkat'], ['Diajukan', 'menunggu review'], ['Direview', 'superadmin'], ['Disetujui', 'masuk Pengukuran']]
/** Daftar proses bernomor 1 → 4 (padanan `components/DaftarLangkah.tsx` aplikasi). */
function BarProses({ status }: { status: string }) {
  const tolak = status === 'ditolak'
  const aktif = tolak ? 3 : status === 'disetujui' ? 4 : ({ draf: 0, diajukan: 1, ditinjau: 2 } as Record<string, number>)[status] ?? 0
  return (
    <ol className="lk">
      {TAHAP.map(([t, ket], i) => {
        const k = i < aktif ? 'selesai' : i === aktif ? (tolak ? 'gagal' : 'aktif') : 'nanti'
        return (
          <li key={t} className={`lk-item lk-${k}`}>
            {i > 0 && <span className="lk-garis"><span className="lk-isi" /></span>}
            <span className="lk-bulat">{k === 'selesai' ? '✓' : k === 'gagal' ? '✕' : i + 1}</span>
            <span className="lk-label">{k === 'gagal' ? 'Ditolak' : t}</span>
            <span className="lk-ket">{ket}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Kolom tabel data ukur (urutannya = urutan sel di baris), kunci = kunci urut. */
const KOLOM_URUT: [string, string, boolean][] = [
  ['status', 'Status', false], ['id_batang', 'No. Batang', false], ['tanggal', 'Tanggal', false], ['id_barcode', 'ID Barcode', false],
  ['pakai', 'Status pohon', false], ['petak', 'Petak', false], ['no_pohon', 'Pohon', false], ['jenis', 'Jenis (LHC)', false],
  ['p', 'P (m)', true], ['dr', 'D rata', true], ['pct', '% Gr', true], ['vol', 'Volume (m³)', true], ['sortimen', 'Sortimen', false],
  ['catatan_review', 'Catatan review', false],
]

/** Nilai pengurutan satu baris menurut kunci kolom (angka dihitung dari ukuran bersih). */
function nilaiUrut(b: Baris, k: string): unknown {
  const u = b.data
  const h = hitung(ub(u))
  switch (k) {
    case 'pakai': return u.status === 'masuk' ? '' : (LABEL_PAKAI[u.status_pakai || ''] || u.status_pakai || '')
    case 'p': return ub(u).p
    case 'dr': return h.dr
    case 'pct': return h.pct_gr
    case 'vol': return h.vol
    case 'sortimen': return sortimen(h.dr)
    case 'id_barcode': return barcodeBatang(u.id_barcode, u.potongan)
    default: return u[k as keyof Ukur]
  }
}

/** Pembanding: kosong selalu di akhir; angka dibandingkan sebagai angka, teks secara alami. */
function banding(a: unknown, b: unknown): number {
  if (a == null || a === '') return b == null || b === '' ? 0 : 1
  if (b == null || b === '') return -1
  const na = Number(a), nb = Number(b)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return String(a).localeCompare(String(b), 'id', { numeric: true })
}

const LABEL: Record<string, string> = { draf: 'Draf', diajukan: 'Diajukan', masuk: 'Masuk Pengukuran', ditinjau: 'Direview', disetujui: 'Disetujui', ditolak: 'Ditolak' }
const Lencana = ({ s }: { s: string }) => <span className={`lencana l-${s}`}>{LABEL[s] || s}</span>

/** Daftar pilihan; nilai lama yang tidak ada di master tetap ditampilkan. */
function Pilih({ nilai, ubah, opsi, kosong = '— pilih —' }: { nilai?: string; ubah: (v: string) => void; opsi: [string, string][]; kosong?: string }) {
  const ada = !nilai || opsi.some(([v]) => v === nilai)
  return (
    <select className="input" value={nilai || ''} onChange={e => ubah(e.target.value)}>
      <option value="">{kosong}</option>
      {!ada && <option value={nilai}>{nilai} (tidak di master)</option>}
      {opsi.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
}

/** Isian terakhir per kolom (nilai tak kosong terbaru) untuk form ukur baru. */
const KOLOM_ISIAN = ['tanggal', 'kode_tpn', 'kontraktor', 'jenis_lapangan', 'kode_blok', 'petak', 'jenis'] as const
type Isian = Partial<Record<(typeof KOLOM_ISIAN)[number], string>>
function isianTerakhir(baris: Baris[]): Isian {
  const urut = [...baris].sort((a, b) => b.diubah.localeCompare(a.diubah))
  const hasil: Isian = {}
  for (const k of KOLOM_ISIAN) {
    const v = urut.find(b => b.data[k])?.data[k]
    if (v) hasil[k] = v
  }
  return hasil
}

/** Kolom form yang masih kosong diisi dari isian terakhir; yang sudah terisi tidak disentuh. */
const LABEL_ISIAN: Partial<Record<(typeof KOLOM_ISIAN)[number], string>> = { tanggal: 'Tanggal', kode_tpn: 'TPn', kontraktor: 'Kontraktor', jenis_lapangan: 'Jenis lapangan' }
function isiKosong(u: Ukur, isian: Isian): Partial<Ukur> {
  const hasil: Partial<Ukur> = {}
  for (const k of ['tanggal', 'kode_tpn', 'kontraktor', 'jenis_lapangan'] as const) if (!u[k] && isian[k]) hasil[k] = isian[k]
  return hasil
}

// ── aplikasi ─────────────────────────────────────────────────

function App() {
  const [st, setSt] = useState<StatusHost | null>(null)
  const [baris, setBaris] = useState<Baris[]>([])
  const [master, setMaster] = useState<Master>(MASTER_KOSONG)
  const [pengajuan, setPengajuan] = useState<Pengajuan[] | null>(null)
  const [tab, setTab] = useState<'ukur' | 'pengajuan'>('ukur')
  const [pilih, setPilih] = useState<Set<string>>(new Set())
  const [form, setForm] = useState<{ id?: string; data: Ukur } | null>(null)
  const [detail, setDetail] = useState<Pengajuan | null>(null)
  const [sinkron, setSinkron] = useState(false)
  const [info, setInfo] = useState<{ teks: string; galat?: boolean } | null>(null)
  const [cari, setCari] = useState('')
  // urut per kolom seperti Tabel Atribut: klik = naik → turun → mati
  const [urut, setUrut] = useState<{ kunci: string | null; arah: 1 | -1 }>({ kunci: null, arah: 1 })
  const klikUrut = (k: string) => setUrut(u => u.kunci !== k ? { kunci: k, arah: 1 } : u.arah === 1 ? { kunci: k, arah: -1 } : { kunci: null, arah: 1 })

  const kabar = (teks: string, galat = false) => { setInfo({ teks, galat }); setTimeout(() => setInfo(null), 5000) }

  const muatMaster = useCallback(async () => {
    try {
      const [tpn, jenis, kontraktor, p] = await Promise.all([puhh.master.tpn(), puhh.master.jenis(), puhh.master.kontraktor(), puhh.lhc.pilihan()])
      setMaster({ tpn, jenis, kontraktor: kontraktor.map(k => k[0]), blok: p.blok.map(b => b[0]), petak: p.petak, jenisLhc: p.jenis })
    } catch { /* master kosong sampai sinkron */ }
  }, [])

  const muat = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([puhh.info.status(), puhh.simpan.daftar<Ukur>(KOL)])
      setSt(s); setBaris(d)
      if (s.online) await selaraskan(d)
    } catch (e) { kabar(pesan(e), true) }
  }, [])

  /** Status pengajuan di server → status baris di perangkat. */
  const selaraskan = async (d: Baris[]) => {
    let daftar: Pengajuan[]
    try { daftar = await puhh.pengajuan.daftar() } catch { return }
    setPengajuan(daftar)
    const peta = new Map(daftar.map(p => [p.id, p]))
    let berubah = false
    for (const b of d) {
      if (!b.data.pengajuan_id) continue
      const p = peta.get(b.data.pengajuan_id)
      // baris yang sudah masuk hanya berubah bila superadmin mengembalikannya ke draf (status 'ditolak')
      if (b.data.status === 'masuk' && p?.status === 'ditolak') {
        await puhh.simpan.tulis(KOL, { ...b.data, status: 'draf', catatan_review: p.catatan }, b.id); berubah = true; continue
      }
      if (b.data.status !== 'diajukan') continue
      const baru: Ukur | null = !p ? { ...b.data, status: 'draf', pengajuan_id: null, no_pengajuan: null }
        : p.status === 'ditolak' ? { ...b.data, status: 'draf', catatan_review: p.catatan }
        : p.status === 'disetujui' ? { ...b.data, status: 'masuk' } : null
      if (baru) { await puhh.simpan.tulis(KOL, baru, b.id); berubah = true }
    }
    if (berubah) setBaris(await puhh.simpan.daftar<Ukur>(KOL))
  }

  useEffect(() => { muat(); muatMaster() }, [muat, muatMaster])

  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase()
    const hasil = baris
      .filter(b => !q || [b.data.id_batang, b.data.id_barcode, b.data.petak, b.data.jenis].some(x => (x || '').toLowerCase().includes(q)))
      .sort((a, b) => (b.data.tanggal || '').localeCompare(a.data.tanggal || '') || b.diubah.localeCompare(a.diubah))
    if (!urut.kunci) return hasil
    const k = urut.kunci
    return [...hasil].sort((a, b) => banding(nilaiUrut(a, k), nilaiUrut(b, k)) * urut.arah)
  }, [baris, cari, urut])
  const isian = useMemo(() => isianTerakhir(baris), [baris])
  const draf = baris.filter(b => b.data.status === 'draf')
  const totalVol = tampil.reduce((s, b) => s + hitung(ub(b.data)).vol, 0)

  const ajukan = async () => {
    const ids = [...pilih].filter(id => draf.some(b => b.id === id))
    const pilihan = (ids.length ? draf.filter(b => ids.includes(b.id)) : draf).filter(b => b.data.id_barcode)
    if (!pilihan.length) { kabar('Tidak ada baris draf yang sudah dicocokkan dengan LHC', true); return }
    if (!confirm(`Ajukan ${pilihan.length} baris ke Pengukuran? Baris yang diajukan tidak bisa diubah sampai diputus superadmin.`)) return
    try {
      const r = await puhh.pengajuan.kirim('pengukuran', pilihan.map(b => keBarisPengukuran(b.data)), pilihan.map(b => b.id))
      for (const b of pilihan) await puhh.simpan.tulis(KOL, { ...b.data, status: 'diajukan', pengajuan_id: r.id, no_pengajuan: r.no_pengajuan, catatan_review: null }, b.id)
      kabar(`Pengajuan ${r.no_pengajuan} terkirim (${r.jumlah} batang)`)
      setPilih(new Set()); await muat(); setTab('pengajuan')
    } catch (e) { kabar(pesan(e), true) }
  }

  const hapus = async (b: Baris) => {
    if (!confirm(`Hapus baris ${b.data.id_batang} dari perangkat?`)) return
    await puhh.simpan.hapus(KOL, b.id); muat()
  }

  const tarik = async (p: Pengajuan) => {
    if (!confirm(`Tarik pengajuan ${p.no_pengajuan}? Barisnya kembali menjadi draf.`)) return
    try {
      await puhh.pengajuan.tarik(p.id)
      for (const b of baris.filter(x => x.data.pengajuan_id === p.id))
        await puhh.simpan.tulis(KOL, { ...b.data, status: 'draf', pengajuan_id: null, no_pengajuan: null }, b.id)
      kabar('Pengajuan ditarik'); muat()
    } catch (e) { kabar(pesan(e), true) }
  }

  const ekspor = () => {
    const kolom = ['id_batang', 'tanggal', 'potongan', 'id_barcode', 'kode_blok', 'petak', 'no_pohon', 'jenis', 'jenis_lapangan', 'kode_tpn', 'kontraktor',
      'p_kotor', 'dp_kotor', 'du_kotor', 'gr_kotor', 'p_bersih', 'dp_bersih', 'du_bersih', 'gr_bersih', 'status'] as const
    const sel = (v: unknown) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
    const isi = [[...kolom, 'd_rata', 'pct_gr', 'volume', 'sortimen'].join(';'),
      ...tampil.map(b => {
        const h = hitung(ub(b.data))
        return [...kolom.map(k => sel(b.data[k])), h.dr, String(h.pct_gr).replace('.', ','), String(h.vol).replace('.', ','), sortimen(h.dr)].join(';')
      })].join('\r\n')
    unduhTeks(`Data Ukur ${tglHariIni()}.csv`, isi)
  }

  return (
    <div className="hal">
      <div className="kepala">
        <div>
          <div className="judul">Data Ukur Kayu Bulat</div>
          <div className="redup">
            {st ? <>{st.online ? <span className="titik hijau" /> : <span className="titik kuning" />}{st.online ? 'Online' : 'Offline — data tetap tersimpan di perangkat'}
              {' · '}LHC tersimpan {st.lhc.toLocaleString('id-ID')} pohon ({(st.lhc_belum ?? 0).toLocaleString('id-ID')} belum digunakan){st.sinkron_terakhir ? ` (sinkron ${st.sinkron_terakhir})` : ' (belum sinkron)'}</> : 'Memuat…'}
          </div>
        </div>
        <div className="aksi">
          <button className="btn" onClick={() => setSinkron(true)} disabled={!st?.online}>⟳ Sinkron LHC</button>
          <button className="btn" onClick={ekspor} disabled={!tampil.length}>⤓ Ekspor CSV</button>
          <button className="btn" onClick={ajukan} disabled={!st?.online || !draf.length}>➤ {pilih.size ? `Ajukan ${pilih.size} terpilih` : 'Ajukan semua draf'}</button>
          <button className="btn utama" onClick={() => setForm({ data: { id_batang: '', tanggal: isian.tanggal || tglHariIni(), kode_tpn: isian.kode_tpn, kontraktor: isian.kontraktor, jenis_lapangan: isian.jenis_lapangan, status: 'draf' } })}>＋ Tambah ukur</button>
        </div>
      </div>
      {info && <div className={`kabar ${info.galat ? 'galat' : ''}`}>{info.teks}</div>}

      <div className="tab">
        <button className={tab === 'ukur' ? 'aktif' : ''} onClick={() => setTab('ukur')}>Data ukur ({baris.length})</button>
        <button className={tab === 'pengajuan' ? 'aktif' : ''} onClick={() => { setTab('pengajuan'); muat() }}>Pengajuan saya</button>
      </div>

      {tab === 'ukur' && (
        <>
          <div className="baris-alat">
            <input className="input" placeholder="Cari no. batang / barcode / petak / jenis" value={cari} onChange={e => setCari(e.target.value)} />
            <span className="redup">{tampil.length} batang · {fmt(totalVol)} m³ · klik baris draf untuk mengubah</span>
          </div>
          <div className="tabel-wadah">
            <table className="tabel">
              <thead><tr>
                <th><input type="checkbox" checked={pilih.size > 0 && pilih.size === draf.length}
                  onChange={e => setPilih(e.target.checked ? new Set(draf.map(b => b.id)) : new Set())} /></th>
                {KOLOM_URUT.map(([k, l, num]) => (
                  <th key={k} className={`${num ? 'num ' : ''}sortir`} onClick={() => klikUrut(k)}>
                    {l}{urut.kunci === k ? (urut.arah === 1 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
                <th />
              </tr></thead>
              <tbody>
                {tampil.length === 0 && <tr><td colSpan={16} className="kosong">
                  {st?.lhc ? 'Belum ada data. Klik Tambah ukur.' : 'Sinkronkan LHC dulu (butuh koneksi), lalu tambah data ukur.'}</td></tr>}
                {tampil.map(b => {
                  const u = b.data
                  const h = hitung(ub(u))
                  const bisaUbah = u.status === 'draf'
                  return (
                    <tr key={b.id} className={bisaUbah ? 'bisa-klik' : ''} title={bisaUbah ? 'Klik untuk mengubah' : ''}
                      onClick={() => bisaUbah && setForm({ id: b.id, data: u })}>
                      <td onClick={e => e.stopPropagation()}>{bisaUbah && <input type="checkbox" checked={pilih.has(b.id)}
                        onChange={e => setPilih(p => { const n = new Set(p); if (e.target.checked) n.add(b.id); else n.delete(b.id); return n })} />}</td>
                      <td><Lencana s={u.status} /></td>
                      <td>{u.id_batang}</td><td>{u.tanggal}</td>
                      <td className="mono">{u.id_barcode ? barcodeBatang(u.id_barcode, u.potongan) : <span className="lencana l-draf">belum cocok LHC</span>}</td>
                      <td title={cekPakai(u).info}>{u.status === 'masuk' ? null : <StatusPakai s={u.status_pakai} />}</td>
                      <td>{u.petak}</td><td>{u.no_pohon}</td><td>{u.jenis}</td>
                      <td className="num">{fmt(ub(u).p)}</td>
                      <td className="num">{h.dr}</td><td className="num">{h.pct_gr}</td><td className="num">{fmt(h.vol)}</td>
                      <td>{sortimen(h.dr)}</td>
                      <td className="merah">{u.catatan_review}</td>
                      <td className="nowrap" onClick={e => e.stopPropagation()}>
                        {u.status !== 'diajukan' && <button className="btn tipis" onClick={() => hapus(b)}>Hapus</button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'pengajuan' && (
        <div className="daftar">
          {!st?.online && <div className="kabar galat">Offline — daftar pengajuan butuh koneksi.</div>}
          {pengajuan?.length === 0 && <div className="redup">Belum ada pengajuan.</div>}
          {(pengajuan || []).map(p => (
            <div key={p.id} className="kartu">
              <div className="kartu-kepala">
                <b className="mono">{p.no_pengajuan}</b><Lencana s={p.status} />
                <span>{p.jumlah} batang · {fmt(Number(p.volume))} m³</span>
                <span className="redup">{new Date(p.diajukan_pada).toLocaleString('id-ID')}</span>
                <span className="isi" />
                <button className="btn tipis" onClick={() => setDetail(p)}>Detail</button>
                {['diajukan', 'ditinjau'].includes(p.status) && <button className="btn tipis" onClick={() => tarik(p)}>Tarik</button>}
              </div>
              <BarProses status={p.status} />
              {p.catatan && <div className="merah">Catatan superadmin: {p.catatan}</div>}
              {p.hasil_pesan && <div className="redup">{p.hasil_pesan}</div>}
            </div>
          ))}
        </div>
      )}

      {form && <ModalUkur awal={form} semua={baris} master={master} isian={isian} tutup={() => setForm(null)}
        tersimpan={t => { setForm(null); if (t) kabar(t); muat() }} />}
      {detail && <ModalDetailPengajuan p={detail} tutup={() => setDetail(null)} />}
      {sinkron && <ModalSinkron awal={st?.blok || []} tutup={() => setSinkron(false)}
        selesai={t => { setSinkron(false); kabar(t); muat(); muatMaster() }} />}
    </div>
  )
}

// ── detail pengajuan (tab Pengajuan saya) ────────────────────

const KOLOM_DETAIL: [string, string, boolean][] = [
  ['id_batang', 'No. Batang', false], ['tanggal_pengukuran', 'Tanggal', false], ['id_barcode', 'ID Barcode', false],
  ['blok_rkt', 'Blok', false], ['petak', 'Petak', false], ['no_pohon', 'Pohon', false], ['jenis', 'Jenis', false],
  ['panjang', 'P (m)', true], ['diameter_pangkal', 'D pangkal', true], ['diameter_ujung', 'D ujung', true],
  ['diameter_rata', 'D rata', true], ['volume', 'Volume (m³)', true], ['keterangan', 'Keterangan', false], ['kontraktor', 'Kontraktor', false],
]
const waktu = (t: string | null | undefined) => (t ? new Date(t).toLocaleString('id-ID') : '-')

/** Isi pengajuan: kepala + baris sebagaimana diajukan (tetap ada walau sudah disetujui/ditolak). */
function ModalDetailPengajuan({ p, tutup }: { p: Pengajuan; tutup: () => void }) {
  const [data, setData] = useState<DetailPengajuan | null>(null)
  const [galat, setGalat] = useState('')
  useEffect(() => { puhh.pengajuan.ambil(p.id).then(setData).catch(e => setGalat(pesan(e))) }, [p.id])
  const total = (data?.baris || []).reduce((s, b) => s + (Number(b.volume) || 0), 0)
  return (
    <Modal judul={`Detail ${p.no_pengajuan}`} tutup={tutup} lebar={1040}>
      {galat && <div className="kabar galat">{galat}</div>}
      {!data && !galat && <div className="redup">Memuat…</div>}
      {data && (
        <>
          <div className="kartu-kepala">
            <Lencana s={data.pengajuan.status} />
            <span>{data.baris.length} batang · {fmt(Number(data.pengajuan.volume))} m³ · tujuan {data.pengajuan.tujuan}</span>
          </div>
          <BarProses status={data.pengajuan.status} />
          <div className="redup">Diajukan {waktu(data.pengajuan.diajukan_pada)}
            {data.pengajuan.ditinjau_pada && ` · Direview ${waktu(data.pengajuan.ditinjau_pada)}`}
            {data.pengajuan.diputus_pada && ` · Diputus ${waktu(data.pengajuan.diputus_pada)}`}</div>
          {data.pengajuan.catatan && <div className="merah">Catatan superadmin: {data.pengajuan.catatan}</div>}
          {data.pengajuan.hasil_pesan && <div className="redup">{data.pengajuan.hasil_pesan}</div>}
          <div className="pilihan tinggi">
            <table className="tabel">
              <thead><tr>{KOLOM_DETAIL.map(([k, l, num]) => <th key={k} className={num ? 'num' : ''}>{l}</th>)}</tr></thead>
              <tbody>{data.baris.map((b, i) => (
                <tr key={i}>{KOLOM_DETAIL.map(([k, , num]) => {
                  const v = b[k]
                  const kosong = v === '' || v == null
                  return <td key={k} className={num ? 'num' : ''}>{num && !kosong ? fmt(Number(v), k === 'volume' ? 4 : 2) : String(v ?? '')}</td>
                })}</tr>
              ))}</tbody>
            </table>
          </div>
          <div className="redup">Total volume <b>{fmt(total, 4)}</b> m³</div>
        </>
      )}
      <div className="kaki"><button className="btn" onClick={tutup}>Tutup</button></div>
    </Modal>
  )
}

// ── tambah / ubah ukur: satu pop-up, dua cara ───────────────

function ModalUkur({ awal, semua, master, isian, tutup, tersimpan }: {
  awal: { id?: string; data: Ukur }; semua: Baris[]; master: Master; isian: Isian; tutup: () => void; tersimpan: (t?: string) => void
}) {
  const [cara, setCara] = useState<'manual' | 'excel'>('manual')
  return (
    <Modal judul={awal.id ? `Ubah ukur ${awal.data.id_batang}` : 'Tambah data ukur'} tutup={tutup} lebar={920}>
      {!awal.id && (
        <div className="tab">
          <button className={cara === 'manual' ? 'aktif' : ''} onClick={() => setCara('manual')}>✎ Isi manual</button>
          <button className={cara === 'excel' ? 'aktif' : ''} onClick={() => setCara('excel')}>⇪ Unggah Excel</button>
        </div>
      )}
      {cara === 'manual'
        ? <FormUkur awal={awal} semua={semua} master={master} isian={isian} tutup={tutup} tersimpan={() => tersimpan()} />
        : <UnggahExcel semua={semua} master={master} tutup={tutup} tersimpan={tersimpan} />}
    </Modal>
  )
}

function FormUkur({ awal, semua, master, isian, tutup, tersimpan }: {
  awal: { id?: string; data: Ukur }; semua: Baris[]; master: Master; isian: Isian; tutup: () => void; tersimpan: () => void
}) {
  const tambahan = isiKosong(awal.data, isian)
  const [f, setF] = useState<Ukur>({ ...awal.data, ...tambahan })
  const [galat, setGalat] = useState('')
  const [cariPohon, setCariPohon] = useState(!awal.data.id_barcode)
  const set = (k: keyof Ukur, v: string) => setF(x => ({ ...x, [k]: v }))

  const kotor = hitung({ p: angka(f.p_kotor) ?? 0, dp: angka(f.dp_kotor) ?? 0, du: angka(f.du_kotor) ?? 0, gr: angka(f.gr_kotor) ?? 0 })
  const bersih = hitung(ub(f))
  const pakai = cekPakai(f)
  const drafLain = semua.filter(b => b.id !== awal.id && b.data.status !== 'masuk' && f.id_barcode && dasarBc(b.data.id_barcode) === dasarBc(f.id_barcode)).map(b => b.data.id_batang)

  const simpan = async () => {
    setGalat('')
    const g = periksaUkur({ ...f, id_batang: f.id_batang.trim() }, semua, awal.id)
    if (g) return setGalat(g)
    const lengkap = await lengkapiLhc({ ...f, id_batang: f.id_batang.trim(), status: 'draf' }, master.jenis)
    if (typeof lengkap === 'string') return setGalat(lengkap)
    const info = cekPakai(lengkap).info
    if (info && !confirm(`${info}.\n\nTetap simpan?`)) return
    try { await puhh.simpan.tulis(KOL, lengkap, awal.id); tersimpan() } catch (e) { setGalat(pesan(e)) }
  }

  const inp = (k: keyof Ukur, label: string, ph = '') => (
    <label className="isian"><span>{label}</span><input className="input num" inputMode="decimal" value={(f[k] as string) ?? ''} placeholder={ph} onChange={e => set(k, e.target.value)} /></label>
  )
  return (
    <>
      <div className="kisi4">
        <label className="isian"><span>No. Batang *</span><input className="input" value={f.id_batang} placeholder="mis. C1303" onChange={e => set('id_batang', e.target.value)} /></label>
        <label className="isian"><span>Tanggal *</span><input type="date" className="input" value={f.tanggal} onChange={e => set('tanggal', e.target.value)} /></label>
        <label className="isian"><span>Petak lapangan</span><input className="input" value={f.petak_lapangan ?? ''} placeholder="isi manual" onChange={e => set('petak_lapangan', e.target.value)} /></label>
        <label className="isian"><span>Potongan</span><input className="input" value={f.potongan ?? ''} placeholder="kosong / 1–4" onChange={e => set('potongan', e.target.value)} /></label>
        <label className="isian"><span>TPn</span>
          <Pilih nilai={f.kode_tpn} ubah={v => set('kode_tpn', v)} opsi={master.tpn.map(([k, n]) => [k, n && n !== k ? `${k} — ${n}` : k])} /></label>
        <label className="isian"><span>Jenis lapangan</span>
          <Pilih nilai={f.jenis_lapangan} ubah={v => set('jenis_lapangan', v)} opsi={master.jenis.map(([n, k]) => [n, `${n}${k ? ` (${k})` : ''}`])} /></label>
        <label className="isian"><span>Kontraktor</span>
          <Pilih nilai={f.kontraktor} ubah={v => set('kontraktor', v)} opsi={master.kontraktor.map(k => [k, k])} /></label>
        <label className="isian lebar2"><span>Catatan</span><input className="input" value={f.catatan ?? ''} onChange={e => set('catatan', e.target.value)} /></label>
      </div>
      {Object.keys(tambahan).length > 0 && <div className="peringatan">Kolom yang masih kosong diisi dari isian sebelumnya: {Object.keys(tambahan).map(k => LABEL_ISIAN[k as keyof typeof LABEL_ISIAN]).join(', ')}. Ubah bila perlu.</div>}
      {(master.tpn.length === 0 || master.kontraktor.length === 0) &&<div className="redup">Daftar TPn/jenis/kontraktor diambil dari master saat Sinkron LHC.</div>}

      <fieldset>
        <legend>Pohon LHC</legend>
        {f.id_barcode && !cariPohon ? (
          <div className="pohon-terpilih">
            <div className="pt-isi">
              <div><span>ID Barcode</span><b className="mono">{f.id_barcode}{f.potongan ? ` · potongan ${f.potongan}` : ''}</b></div>
              <div><span>Blok</span><b>{f.kode_blok || '-'}</b></div>
              <div><span>Petak</span><b>{f.petak || '-'}</b></div>
              <div><span>No. Pohon</span><b>{f.no_pohon || '-'}</b></div>
              <div><span>Jenis</span><b>{f.jenis || '-'}{f.kelompok_jenis ? ` (${f.kelompok_jenis})` : ''}</b></div>
              <div><span>Diameter LHC</span><b>{f.diameter_lhc != null ? `${f.diameter_lhc} cm` : '-'}</b></div>
              <div className="pt-status"><span>Status pemakaian (saat Sinkron LHC)</span><b><StatusPakai s={f.status_pakai} draf={drafLain} /></b></div>
            </div>
            <div className="aksi">
              <button className="btn tipis" onClick={() => setCariPohon(true)}>Ganti pohon</button>
              <button className="btn tipis" onClick={() => setF(x => ({ ...x, ...TANPA_POHON }))}>Lepas</button>
            </div>
          </div>
        ) : (
          <CariPohon master={master} semua={semua} idSendiri={awal.id} isian={isian} pilih={p => {
            setF(x => ({ ...x, ...dariPohon(p) }))
            setCariPohon(false)
          }} batal={f.id_barcode ? () => setCariPohon(false) : undefined} />
        )}
        {f.id_barcode && !cariPohon && (pakai.bentrok || pakai.info) && <div className={pakai.bentrok ? 'kabar galat' : 'peringatan'}>{pakai.bentrok || pakai.info}</div>}
      </fieldset>

      <div className="kisi2">
        <fieldset>
          <legend>Ukuran kotor</legend>
          <div className="kisi4">{inp('p_kotor', 'Panjang (m)')}{inp('dp_kotor', 'D pangkal (cm)')}{inp('du_kotor', 'D ujung (cm)')}{inp('gr_kotor', 'Gerowong (cm)')}</div>
          <div className="redup">D rata {kotor.dr} cm · {kotor.ket} · Volume <b>{fmt(kotor.vol)}</b> m³</div>
        </fieldset>
        <fieldset>
          <legend>Ukuran bersih (kosong = ikut kotor)</legend>
          <div className="kisi4">{inp('p_bersih', 'Panjang (m)', f.p_kotor)}{inp('dp_bersih', 'D pangkal (cm)', f.dp_kotor)}{inp('du_bersih', 'D ujung (cm)', f.du_kotor)}{inp('gr_bersih', 'Gerowong (cm)', f.gr_kotor)}</div>
          <div className="redup">D rata {bersih.dr} cm · {kelasDiameter(bersih.dr)} · {sortimen(bersih.dr)} · {bersih.ket} · Volume <b>{fmt(bersih.vol)}</b> m³</div>
        </fieldset>
      </div>
      {galat && <div className="kabar galat">{galat}</div>}
      <div className="kaki"><button className="btn" onClick={tutup}>Batal</button><button className="btn utama" onClick={simpan}>Simpan</button></div>
    </>
  )
}

/** Cari pohon di salinan LHC menurut blok, petak, jenis, kelas diameter (+ barcode/no. pohon). */
function CariPohon({ master, semua, idSendiri, isian, pilih, batal }: {
  master: Master; semua: Baris[]; idSendiri?: string; isian?: Isian; pilih: (p: Pohon) => void; batal?: () => void
}) {
  // blok/petak/jenis dari pohon terakhir diisikan sebagai filter awal
  const [q, setQ] = useState({
    blok: isian?.kode_blok || (master.blok.length === 1 ? master.blok[0] : ''), petak: isian?.petak || '', jenis: isian?.jenis || '',
    kelas: '', pakai: 'belum', cari: '',
  })
  // pohon yang sudah dipakai draf lain di perangkat ini
  const draf = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const b of semua) {
      if (b.id === idSendiri || b.data.status === 'masuk' || !b.data.id_barcode) continue
      const k = dasarBc(b.data.id_barcode)
      m.set(k, [...(m.get(k) || []), b.data.id_batang])
    }
    return m
  }, [semua, idSendiri])
  const [hasil, setHasil] = useState<Pohon[] | null>(null)
  const set = (k: keyof typeof q, v: string) => setQ(x => ({ ...x, [k]: v, ...(k === 'blok' ? { petak: '' } : {}) }))
  const petak = master.petak.filter(([b]) => !q.blok || b === q.blok).map(([, p]) => p)
  const petakUnik = [...new Set(petak)]

  useEffect(() => {
    if (!q.blok && !q.petak && !q.jenis && !q.cari.trim()) { setHasil(null); return }
    // pencarian barcode/no. pohon langsung mencari semua status
    const t = setTimeout(() => { puhh.lhc.cari({ ...q, pakai: q.cari.trim() ? '' : q.pakai, batas: 200 }).then(setHasil).catch(() => setHasil([])) }, 250)
    return () => clearTimeout(t)
  }, [q])

  return (
    <div className="cari-pohon">
      <div className="kisi6">
        <label className="isian"><span>Blok</span><Pilih nilai={q.blok} ubah={v => set('blok', v)} opsi={master.blok.map(b => [b, b])} kosong="Semua blok" /></label>
        <label className="isian"><span>Petak</span><Pilih nilai={q.petak} ubah={v => set('petak', v)} opsi={petakUnik.map(p => [p, p])} kosong="Semua petak" /></label>
        <label className="isian"><span>Jenis</span><Pilih nilai={q.jenis} ubah={v => set('jenis', v)} opsi={master.jenisLhc.map(([j]) => [j, j])} kosong="Semua jenis" /></label>
        <label className="isian"><span>Kelompok diameter</span><Pilih nilai={q.kelas} ubah={v => set('kelas', v)} opsi={KELAS as [string, string][]} kosong="Semua" /></label>
        <label className="isian"><span>Status</span><Pilih nilai={q.pakai} ubah={v => set('pakai', v)} opsi={[['belum', 'Belum digunakan'], ['sudah', 'Sudah digunakan']]} kosong="Semua" /></label>
        <label className="isian"><span>Barcode / no. pohon</span><input className="input" value={q.cari} onChange={e => set('cari', e.target.value)} placeholder="ketik sebagian" /></label>
      </div>
      {master.blok.length === 0 && <div className="redup">Belum ada LHC di perangkat — klik Sinkron LHC dulu.</div>}
      {hasil && (
        <div className="pilihan tinggi">
          <table className="tabel">
            <thead><tr><th>ID Barcode</th><th>Blok</th><th>Petak</th><th>Pohon</th><th>Jenis</th><th className="num">Diameter</th><th>Status</th><th /></tr></thead>
            <tbody>
              {hasil.length === 0 && <tr><td colSpan={8} className="kosong">Tidak ada pohon yang cocok</td></tr>}
              {hasil.map(p => (
                <tr key={p.id_barcode} className="bisa-klik" onClick={() => pilih(p)}>
                  <td className="mono">{p.id_barcode}</td><td>{p.kode_blok}</td><td>{p.petak}</td><td>{p.no_pohon}</td>
                  <td>{p.jenis}{p.kelompok_jenis ? <span className="redup"> · {p.kelompok_jenis}</span> : null}</td>
                  <td className="num">{p.diameter ?? '-'} cm</td>
                  <td title={[p.pakai_ukur && `Pengukuran: ${p.pakai_ukur}`, p.pakai_lhp && `LHP: ${p.pakai_lhp}`].filter(Boolean).join('\n')}>
                    <StatusPakai s={p.status_pakai} draf={draf.get(dasarBc(p.id_barcode))} /></td>
                  <td><button className="btn tipis">Pilih</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasil && hasil.length >= 200 && <div className="redup">Menampilkan 200 pohon pertama — persempit pencarian.</div>}
      <div className="redup">Status pemakaian menurut Sinkron LHC terakhir; superadmin memeriksa ulang dengan data terbaru saat review.</div>
      {batal && <div><button className="btn tipis" onClick={batal}>Batal ganti</button></div>}
    </div>
  )
}

// ── unggah Excel ─────────────────────────────────────────────

const KOLOM_XLS: [keyof Ukur, string][] = [
  ['id_batang', 'No. Batang'], ['tanggal', 'Tanggal (dd/mm/yyyy)'], ['potongan', 'Potongan'], ['id_barcode', 'ID Barcode'],
  ['petak_lapangan', 'Petak Lapangan'], ['kode_tpn', 'TPn'], ['jenis_lapangan', 'Jenis Lapangan'], ['kontraktor', 'Kontraktor'],
  ['p_kotor', 'P Kotor (m)'], ['dp_kotor', 'Dp Kotor (cm)'], ['du_kotor', 'Du Kotor (cm)'], ['gr_kotor', 'Gr Kotor (cm)'],
  ['p_bersih', 'P Bersih (m)'], ['dp_bersih', 'Dp Bersih (cm)'], ['du_bersih', 'Du Bersih (cm)'], ['gr_bersih', 'Gr Bersih (cm)'],
  ['catatan', 'Catatan'],
]
const normJudul = (t: string) => t.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '')

function unduhTemplat(master: Master) {
  const kepala = KOLOM_XLS.map(([, l]) => l)
  const contoh = ['C1303', '11/11/2026', '', '1907A01ITCI0000000001225001', 'PL-01', master.tpn[0]?.[0] || '', master.jenis[0]?.[0] || '',
    master.kontraktor[0] || '', 8.2, 70, 57, '', 8, 69, 56, '', '']
  const ws = XLSX.utils.aoa_to_sheet([kepala, contoh])
  ws['!cols'] = kepala.map((k, i) => ({ wch: i === 3 ? 30 : Math.max(12, k.length + 2) }))
  const gaya = { font: { bold: true }, fill: { fgColor: { rgb: '8FAADC' } }, alignment: { horizontal: 'center', wrapText: true } }
  kepala.forEach((_, i) => { const a = XLSX.utils.encode_cell({ r: 0, c: i }); if (ws[a]) ws[a].s = gaya })
  const petunjuk = XLSX.utils.aoa_to_sheet([
    ['Petunjuk pengisian'],
    ['• Satu baris = satu batang. Baris 2 di lembar Data Ukur hanya contoh — hapus atau timpa.'],
    ['• Wajib: No. Batang, Tanggal, Panjang (kotor atau bersih), Dp & Du kotor.'],
    ['• ID Barcode = barcode pohon di LHC (tanpa .01); isi Potongan 1–4 untuk potongan. Sinkronkan LHC bloknya dulu.'],
    ['• Petak Lapangan = isian manual dari lapangan. Berbeda dengan Petak, yang diambil otomatis dari LHC.'],
    ['• Ukuran bersih yang kosong mengikuti ukuran kotor.'],
    ['• TPn, Jenis Lapangan, Kontraktor sebaiknya sama dengan daftar di lembar Master.'],
  ])
  petunjuk['!cols'] = [{ wch: 110 }]
  const panjang = Math.max(master.tpn.length, master.jenis.length, master.kontraktor.length)
  const mst = XLSX.utils.aoa_to_sheet([['TPn', 'Jenis Lapangan', 'Kontraktor'],
    ...Array.from({ length: panjang }, (_, i) => [master.tpn[i]?.[0] || '', master.jenis[i]?.[0] || '', master.kontraktor[i] || ''])])
  mst['!cols'] = [{ wch: 14 }, { wch: 26 }, { wch: 34 }]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Data Ukur')
  XLSX.utils.book_append_sheet(wb, petunjuk, 'Petunjuk')
  XLSX.utils.book_append_sheet(wb, mst, 'Master')
  const isi = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const url = URL.createObjectURL(new Blob([isi], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a'); a.href = url; a.download = 'Template Data Ukur.xlsx'; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function tglDariSel(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000)
    return d.toISOString().slice(0, 10)
  }
  const t = String(v ?? '').trim()
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return t
}

interface BarisXls { nomor: number; data: Ukur; galat: string }

function UnggahExcel({ semua, master, tutup, tersimpan }: { semua: Baris[]; master: Master; tutup: () => void; tersimpan: (t?: string) => void }) {
  const [baris, setBaris] = useState<BarisXls[] | null>(null)
  const [nama, setNama] = useState('')
  const [sibuk, setSibuk] = useState(false)
  const [galat, setGalat] = useState('')

  const baca = async (berkas: File) => {
    setGalat(''); setBaris(null); setNama(berkas.name); setSibuk(true)
    try {
      const wb = XLSX.read(await berkas.arrayBuffer(), { type: 'array', cellDates: true })
      const ws = wb.Sheets['Data Ukur'] || wb.Sheets[wb.SheetNames[0]]
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' })
      const iKepala = aoa.findIndex(r => r.some(c => normJudul(String(c)) === 'nobatang'))
      if (iKepala < 0) throw new Error('Kolom "No. Batang" tidak ditemukan — pakai templat dari tombol Unduh templat')
      const peta = new Map<number, keyof Ukur>()
      aoa[iKepala].forEach((c, i) => {
        const k = KOLOM_XLS.find(([, l]) => normJudul(l) === normJudul(String(c)))
        if (k) peta.set(i, k[0])
      })
      const hasil: BarisXls[] = []
      const sudah: Baris[] = [...semua]
      for (let r = iKepala + 1; r < aoa.length; r++) {
        const sel = aoa[r]
        if (!sel.some(c => String(c ?? '').trim() !== '')) continue
        const u: Ukur = { id_batang: '', tanggal: '', status: 'draf' }
        peta.forEach((k, i) => {
          const v = sel[i]
          ;(u as unknown as Record<string, string>)[k] = k === 'tanggal' ? tglDariSel(v) : String(v ?? '').trim()
        })
        u.id_batang = u.id_batang.trim()
        let g = periksaUkur(u, sudah)
        let data = u
        if (!g) {
          const l = await lengkapiLhc(u, master.jenis)
          if (typeof l === 'string') g = l
          else data = l
        }
        if (!g) sudah.push({ id: `xls-${r}`, data, diubah: '' })
        hasil.push({ nomor: r + 1, data, galat: g })
      }
      if (!hasil.length) throw new Error('Tidak ada baris data di berkas')
      setBaris(hasil)
    } catch (e) { setGalat(e instanceof Error ? e.message : pesan(e)) }
    finally { setSibuk(false) }
  }

  const sah = (baris || []).filter(b => !b.galat)
  const simpan = async () => {
    setSibuk(true)
    try {
      for (const b of sah) await puhh.simpan.tulis(KOL, b.data)
      tersimpan(`${sah.length} baris dari ${nama} tersimpan sebagai draf`)
    } catch (e) { setGalat(pesan(e)) } finally { setSibuk(false) }
  }

  return (
    <>
      <div className="unggah-kepala">
        <button className="btn" onClick={() => unduhTemplat(master)}>⤓ Unduh templat Excel</button>
        <label className="btn utama">⇪ Pilih berkas Excel
          <input type="file" accept=".xlsx,.xls" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) baca(f) }} />
        </label>
        <span className="redup">{nama || 'Isi templat lalu pilih berkasnya. Baris yang valid disimpan sebagai draf.'}</span>
      </div>
      {sibuk && !baris && <div className="redup">Membaca berkas…</div>}
      {galat && <div className="kabar galat">{galat}</div>}
      {baris && (
        <>
          <div className="redup"><b>{sah.length}</b> baris siap disimpan · <b className="merah">{baris.length - sah.length}</b> baris bermasalah (dilewati)</div>
          <div className="pilihan tinggi">
            <table className="tabel">
              <thead><tr><th>Baris</th><th>No. Batang</th><th>Tanggal</th><th>ID Barcode</th><th>Jenis (LHC)</th><th className="num">Volume (m³)</th><th>Keterangan</th></tr></thead>
              <tbody>{baris.map(b => (
                <tr key={b.nomor}>
                  <td>{b.nomor}</td><td>{b.data.id_batang}</td><td>{b.data.tanggal}</td>
                  <td className="mono">{b.data.id_barcode || '-'}</td><td>{b.data.jenis || '-'}</td>
                  <td className="num">{b.galat ? '' : fmt(hitung(ub(b.data)).vol)}</td>
                  <td>{b.galat ? <span className="merah">{b.galat}</span> : <><span className="lencana l-masuk">OK</span> <StatusPakai s={b.data.status_pakai} />
                    {cekPakai(b.data).info && <div className="redup">{cekPakai(b.data).info}</div>}</>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      <div className="kaki"><button className="btn" onClick={tutup}>Batal</button>
        <button className="btn utama" onClick={simpan} disabled={sibuk || !sah.length}>Simpan {sah.length || ''} baris sebagai draf</button></div>
    </>
  )
}

// ── sinkron ──────────────────────────────────────────────────

function ModalSinkron({ awal, tutup, selesai }: { awal: string[]; tutup: () => void; selesai: (t: string) => void }) {
  const [blok, setBlok] = useState<{ kode_blok: string; pohon: number; tahun: string | null }[] | null>(null)
  const [pilih, setPilih] = useState<Set<string>>(new Set(awal))
  const [sibuk, setSibuk] = useState(false)
  const [galat, setGalat] = useState('')
  useEffect(() => { puhh.lhc.blok().then(setBlok).catch(e => setGalat(pesan(e))) }, [])
  const jalan = async () => {
    setSibuk(true)
    try { const r = await puhh.lhc.sinkron([...pilih]); selesai(`LHC tersimpan di perangkat: ${r.lhc.toLocaleString('id-ID')} pohon — ${r.belum.toLocaleString('id-ID')} belum digunakan, ${(r.lhc - r.belum).toLocaleString('id-ID')} sudah di Pengukuran/LHP`) }
    catch (e) { setGalat(pesan(e)) } finally { setSibuk(false) }
  }
  return (
    <Modal judul="Sinkron LHC ke perangkat" tutup={tutup} lebar={560}>
      <div className="redup">Pilih blok yang akan diukur. LHC blok terpilih (beserta status sudah/belum digunakan di Pengukuran & LHP) + master TPn/jenis/kontraktor disimpan di perangkat supaya tetap jalan tanpa internet. Sinkron ulang untuk memperbarui status.</div>
      {galat && <div className="kabar galat">{galat}</div>}
      {!blok ? !galat && <div className="redup">Memuat…</div> : (
        <div className="pilihan tinggi">
          {blok.map(b => (
            <label key={b.kode_blok} className="opsi">
              <input type="checkbox" checked={pilih.has(b.kode_blok)} onChange={e => setPilih(p => { const n = new Set(p); if (e.target.checked) n.add(b.kode_blok); else n.delete(b.kode_blok); return n })} />
              <span>{b.kode_blok}</span><span>{b.tahun}</span><span className="num">{Number(b.pohon).toLocaleString('id-ID')} pohon</span>
            </label>
          ))}
        </div>
      )}
      <div className="kaki"><button className="btn" onClick={tutup}>Tutup</button>
        <button className="btn utama" onClick={jalan} disabled={sibuk || !pilih.size}>{sibuk ? 'Menyinkronkan…' : 'Sinkron'}</button></div>
    </Modal>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

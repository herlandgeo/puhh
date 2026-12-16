/**
 * Pembantu bersama seluruh tab Portal Industri: pilihan TPK, parameter
 * permintaan, filter tanggal, dan kartu angka.
 */
import { createContext, useContext, type ReactNode } from 'react'
import { Hammer, Boxes, Scissors, type LucideIcon } from 'lucide-react'
import { KartuMuat } from '../../components/LayarMuat'
import { useAuth } from '../../hooks/useAuth'
import type { Rec } from '../../types/data'
import { tglLokal } from '../../utils/fmt'

export interface Rentang { dari?: string; ke?: string }
export type JenisProduksi = 'gergajian' | 'chipper' | 'serpih'

// ── TPK ────────────────────────────────────────────────────────────────────
// Satu pilihan TPK berlaku untuk seluruh tab. Kosong = semua TPK.
export const TpkCtx = createContext<{ tpk: string; daftar: Rec[] }>({ tpk: '', daftar: [] })

export const useTpk = () => useContext(TpkCtx)

export const TPK_SIMPAN = 'sipuhh_industri_tpk'

// Monitor hanya melihat Portal Industri: tombol tulis dinonaktifkan (server tetap menolak POST/PUT/DELETE).
export const useBisaTulis = () => useAuth().user?.role !== 'monitor'

// TPK bawaan menurut jenis produk: gergajian di TPK Industri, serpih/chipper di TPKO.
export const tpkBawaan = (jenis: string) => (jenis === 'gergajian' ? 'TPK-IND-KM41' : 'TPKO-KM1')

export const namaTpk = (daftar: Rec[], kode: string | null | undefined) => daftar.find(t => t.kode_tpk === kode)?.nama_tpk || kode || '-'

// parameter permintaan: tpk hanya dikirim bila dipilih
export const pTpk = (tpk: string, lain: Rec = {}): Rec => (tpk ? { ...lain, tpk } : lain)

/** Sisipkan tgl_dari/tgl_ke ke parameter permintaan, yang kosong dibuang. */
export const pTgl = (rentang: Rentang = {}, lain: Rec = {}): Rec => ({
  ...lain,
  ...(rentang.dari ? { tgl_dari: rentang.dari } : {}),
  ...(rentang.ke ? { tgl_ke: rentang.ke } : {}),
})

/** Pilihan rentang tanggal dengan pintasan bulan ini / 3 bulan / tahun ini. */
export function FilterTanggal({ nilai, onUbah, label = 'Periode' }: {
  nilai: Rentang
  onUbah: (r: Rentang) => void
  label?: string
}) {
  const hariIni = new Date()
  const iso = tglLokal
  const pintasan: [string, () => Rentang][] = [
    ['Bulan ini', () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth(), 1)), ke: iso(hariIni) })],
    ['3 bulan',   () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth() - 2, 1)), ke: iso(hariIni) })],
    ['Tahun ini', () => ({ dari: `${hariIni.getFullYear()}-01-01`, ke: iso(hariIni) })],
  ]
  const aktif = nilai.dari || nilai.ke
  return (
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label={label}>
      <div>
        <label className="label">Dari tanggal</label>
        <input type="date" className="input" value={nilai.dari || ''}
          onChange={e => onUbah({ ...nilai, dari: e.target.value })} />
      </div>
      <div>
        <label className="label">Sampai tanggal</label>
        <input type="date" className="input" value={nilai.ke || ''}
          onChange={e => onUbah({ ...nilai, ke: e.target.value })} />
      </div>
      {pintasan.map(([teks, buat]) => (
        <button key={teks} type="button" className="btn btn-secondary btn-sm"
          onClick={() => onUbah(buat())}>{teks}</button>
      ))}
      {aktif && (
        <button type="button" className="btn btn-secondary btn-sm"
          onClick={() => onUbah({ dari: '', ke: '' })}>Semua tanggal</button>
      )}
    </div>
  )
}

// ─── Produksi Kayu Olahan ───────────────────────────────────────────────────
export const JENIS_META: Record<JenisProduksi | string, { label: string; icon: LucideIcon; color: string; desc: string }> = {
  gergajian: { label: 'Kayu Gergajian', icon: Hammer,   color: 'var(--t-oranye-tx2)', desc: 'Kayu bulat digergaji jadi papan/balok' },
  chipper:   { label: 'Chipper',        icon: Boxes,    color: 'var(--t-teal-kuat)', desc: 'Kayu diproses mesin chipper jadi serpih' },
  serpih:    { label: 'Serpih Kayu',    icon: Scissors, color: 'var(--t-ungu-kuat)', desc: 'Produksi serpih kayu' },
}

export const KELOMPOK_OPT = ['Meranti', 'RC']

// ─── Rekap ───────────────────────────────────────────────────────────────────
export const BULAN_NAMA = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export function Kpi({ label, value, icon: Icon, color, sub }: {
  label: ReactNode
  value: ReactNode
  icon?: LucideIcon
  color?: string
  sub?: ReactNode
}) {
  // Sel jalur KPI; dibungkus <div className="kpi-sel"> oleh tab pemakainya.
  return (
    <div>
      <div className="k">
        {Icon && <Icon size={12} style={{ color }} />}
        {label}
      </div>
      <div className="v" style={{ color }}>{value}</div>
      {sub && <div className="s">{sub}</div>}
    </div>
  )
}

export function Loading() {
  return <KartuMuat />
}

/** Pilihan isian angkutan (bisa diketik bebas lewat datalist). */
export const ALAT_ANGKUT_OPT = ['Angkutan Darat', 'Angkutan Sungai', 'Angkutan Laut']
export const JENIS_KENDARAAN_OPT = ['TRUCK', 'TRUCK FUSO', 'LOGGING', 'PICK UP', 'PONTON', 'TONGKANG', 'KAPAL']

/**
 * Empat isian angkutan bersama untuk Penjualan olahan & DKDS/Afkir (migrasi 0064):
 * alat angkut (moda), jenis kendaraan, identitas alat angkut (No. polisi/lambung), nama pengemudi.
 * Dirender sebagai sel-sel grid milik form induknya.
 */
export function IsianAngkut({ h, set }: { h: Rec; set: (k: string, v: string) => void }) {
  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <>
      <div><label style={lbl}>Alat Angkut</label>
        <input className="input" list="opsi-alat-angkut" value={h.alat_angkut || ''} onChange={e => set('alat_angkut', e.target.value)} placeholder="Darat / Sungai / Laut…" />
        <datalist id="opsi-alat-angkut">{ALAT_ANGKUT_OPT.map(k => <option key={k} value={k} />)}</datalist></div>
      <div><label style={lbl}>Jenis Kendaraan</label>
        <input className="input" list="opsi-jenis-kendaraan" value={h.jenis_kendaraan || ''} onChange={e => set('jenis_kendaraan', e.target.value.toUpperCase())} placeholder="TRUCK / TONGKANG…" />
        <datalist id="opsi-jenis-kendaraan">{JENIS_KENDARAAN_OPT.map(k => <option key={k} value={k} />)}</datalist></div>
      <div><label style={lbl}>Identitas Alat Angkut</label>
        <input className="input font-mono" value={h.identitas_alat_angkut || ''} onChange={e => set('identitas_alat_angkut', e.target.value.toUpperCase())} placeholder="No. polisi / nama kapal…" /></div>
      <div><label style={lbl}>Nama Pengemudi</label>
        <input className="input" value={h.nama_driver || ''} onChange={e => set('nama_driver', e.target.value)} placeholder="Driver / nakhoda…" /></div>
    </>
  )
}

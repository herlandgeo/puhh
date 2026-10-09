/**
 * Pembantu bersama seluruh tab Portal Industri: pilihan TPK, parameter
 * permintaan, filter tanggal, dan kartu angka.
 */
import { createContext, useContext } from 'react'
import { RefreshCw, Hammer, Boxes, Scissors } from 'lucide-react'

// ── TPK ────────────────────────────────────────────────────────────────────
// Satu pilihan TPK berlaku untuk seluruh tab. Kosong = semua TPK.
export const TpkCtx = createContext({ tpk: '', daftar: [] })

export const useTpk = () => useContext(TpkCtx)

export const TPK_SIMPAN = 'sipuhh_industri_tpk'

// TPK bawaan menurut jenis produk: gergajian di TPK Industri, serpih/chipper di TPKO.
export const tpkBawaan = (jenis) => (jenis === 'gergajian' ? 'TPK-IND-KM41' : 'TPKO-KM1')

export const namaTpk = (daftar, kode) => daftar.find(t => t.kode_tpk === kode)?.nama_tpk || kode || '-'

// parameter permintaan: tpk hanya dikirim bila dipilih
export const pTpk = (tpk, lain = {}) => (tpk ? { ...lain, tpk } : lain)

/** Sisipkan tgl_dari/tgl_ke ke parameter permintaan, yang kosong dibuang. */
export const pTgl = (rentang = {}, lain = {}) => ({
  ...lain,
  ...(rentang.dari ? { tgl_dari: rentang.dari } : {}),
  ...(rentang.ke ? { tgl_ke: rentang.ke } : {}),
})

/** Pilihan rentang tanggal dengan pintasan bulan ini / 3 bulan / tahun ini. */
export function FilterTanggal({ nilai, onUbah, label = 'Periode' }) {
  const hariIni = new Date()
  const iso = d => d.toISOString().slice(0, 10)
  const pintasan = [
    ['Bulan ini', () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth(), 1)), ke: iso(hariIni) })],
    ['3 bulan',   () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth() - 2, 1)), ke: iso(hariIni) })],
    ['Tahun ini', () => ({ dari: `${hariIni.getFullYear()}-01-01`, ke: iso(hariIni) })],
  ]
  const aktif = nilai.dari || nilai.ke
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="label">{label} — dari</label>
        <input type="date" className="input" value={nilai.dari || ''}
          onChange={e => onUbah({ ...nilai, dari: e.target.value })} />
      </div>
      <div>
        <label className="label">sampai</label>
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
export const JENIS_META = {
  gergajian: { label: 'Kayu Gergajian', icon: Hammer,   color: '#b45309', desc: 'Kayu bulat digergaji jadi papan/balok' },
  chipper:   { label: 'Chipper',        icon: Boxes,    color: '#0d9488', desc: 'Kayu diproses mesin chipper jadi serpih' },
  serpih:    { label: 'Serpih Kayu',    icon: Scissors, color: '#7c3aed', desc: 'Produksi serpih kayu' },
}

export const KELOMPOK_OPT = ['Meranti', 'RC']

// ─── Rekap ───────────────────────────────────────────────────────────────────
export const BULAN_NAMA = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export function Kpi({ label, value, icon: Icon, color, sub }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{label}</div>
        <Icon size={16} style={{ color }} />
      </div>
      <div className="font-bold font-mono text-xl mt-1" style={{ color }}>{value}</div>
      {sub && <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>{sub}</div>}
    </div>
  )
}

export function Loading() {
  return (
    <div className="card p-8 text-center">
      <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
      <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Memuat…</div>
    </div>
  )
}

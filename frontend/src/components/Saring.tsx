// Kontrol penyaring baku untuk panel kiri (usePanelSamping) dan baris penyaring sub-tab.
// Satu sumber untuk teks "Semua …", nilai kelompok/sortimen/kelas diameter, dan label tanggal,
// supaya semua halaman menulis hal yang sama dengan cara yang sama.
import { useEffect, useState } from 'react'
import api from '../utils/api'

export type Opsi = string | { value: string; label: string }

/** Nilai = yang tersimpan di basis data (Meranti/RC/KI), label = nama panjang. */
export const OPSI_KELOMPOK: Opsi[] = [
  { value: 'Meranti', label: 'Meranti' },
  { value: 'RC', label: 'Rimba Campuran' },
  { value: 'KI', label: 'Kayu Indah' },
]
export const OPSI_SORTIMEN: Opsi[] = [
  { value: 'KBK', label: 'KBK (10-19 cm)' },
  { value: 'KBS', label: 'KBS (20-29 cm)' },
  { value: 'KB', label: 'KB (30 cm ke atas)' },
]
export const OPSI_KELAS_DIAMETER: Opsi[] = ['10-19 cm', '20-29 cm', '30-39 cm', '40-49 cm', '50-59 cm', '60 cm Up']
export const OPSI_TAHUN: Opsi[] = Array.from({ length: 6 }, (_, i) => String(new Date().getFullYear() - i))

/** Label panjang untuk chip penyaring ("RC" → "Rimba Campuran"). */
export const labelOpsi = (opsi: Opsi[], v: string) =>
  opsi.map(o => (typeof o === 'string' ? { value: o, label: o } : o)).find(o => o.value === v)?.label ?? v

let blokTerpakai: Promise<string[]> | null = null
/** Blok yang punya data (LHP/Pengukuran), dimuat sekali per sesi untuk semua halaman. */
export function useBlokTerpakai() {
  const [blok, setBlok] = useState<string[]>([])
  useEffect(() => {
    blokTerpakai ??= api.get('/master/blok-terpakai').then(r => (r.data || []) as string[]).catch(() => { blokTerpakai = null; return [] })
    let hidup = true
    blokTerpakai.then(b => { if (hidup) setBlok(b) })
    return () => { hidup = false }
  }, [])
  return blok
}

export function PilihSaring({ label, semua, value, onChange, opsi }: {
  label: string; semua: string; value: string; onChange: (v: string) => void; opsi: Opsi[]
}) {
  return (
    <label className="pf-medan">
      <span className="pf-label">{label}</span>
      <select className="input" value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{semua}</option>
        {/* API ada yang mengirim angka (mis. daftar tahun): apa pun yang bukan objek dipakai apa adanya */}
        {opsi.map(o => typeof o === 'object'
          ? <option key={o.value} value={o.value}>{o.label}</option>
          : <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  )
}

export function RentangTanggal({ dari, sampai, onDari, onSampai }: {
  dari: string; sampai: string; onDari: (v: string) => void; onSampai: (v: string) => void
}) {
  return (
    <>
      <label className="pf-medan">
        <span className="pf-label">Dari tanggal</span>
        <input type="date" className="input" value={dari} onChange={e => onDari(e.target.value)} />
      </label>
      <label className="pf-medan">
        <span className="pf-label">Sampai tanggal</span>
        <input type="date" className="input" value={sampai} onChange={e => onSampai(e.target.value)} />
      </label>
    </>
  )
}

/** Kotak cari yang menerapkan sendiri setelah berhenti mengetik (Enter = seketika). */
export function KotakCari({ value, onCari, placeholder, tunda = 400 }: {
  value: string; onCari: (v: string) => void; placeholder: string; tunda?: number
}) {
  const [teks, setTeks] = useState(value)
  useEffect(() => { setTeks(value) }, [value])
  useEffect(() => {
    if (teks === value) return
    const t = setTimeout(() => onCari(teks), tunda)
    return () => clearTimeout(t)
  }, [teks])  // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input aria-label="Pencarian" type="search" className="input" placeholder={placeholder} value={teks}
      onChange={e => setTeks(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onCari(teks) } }} />
  )
}

export function TombolBersihkan({ onClick, aktif }: { onClick: () => void; aktif: number }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm w-full" onClick={onClick} disabled={!aktif}>
      Bersihkan penyaring{aktif ? ` (${aktif})` : ''}
    </button>
  )
}

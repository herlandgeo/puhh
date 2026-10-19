/**
 * Jalur KPI — angka pokok satu layar dalam satu baris sel bergaris (gaya
 * "indicator" perkakas), selalu terlihat, tidak memakan satu layar penuh.
 *
 *   <KpiStrip items={[
 *     { label: 'Total Volume', nilai: '256,87 m³', sub: '120 batang', warna: 'var(--c-accent2)', ikon: Package, aksi: () => nav('/lhp') },
 *     ...
 *   ]} />
 *
 * Item `false`/`null` diabaikan, jadi KPI bergantung hak akses cukup ditulis
 * `bisa && { … }`. `memuat` menampilkan strip kosong bergaris putus-putus.
 */
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export interface ItemKpi {
  label: ReactNode
  nilai?: ReactNode
  sub?: ReactNode
  warna?: string
  ikon?: LucideIcon
  aksi?: () => void
  judul?: string
}

export default function KpiStrip({ items = [], memuat = false, className = '' }: {
  items?: (ItemKpi | false | null | undefined)[]
  memuat?: boolean
  className?: string
}) {
  const dipakai = items.filter((it): it is ItemKpi => !!it)
  if (!dipakai.length) return null
  return (
    <div className={`kpi-sel ${memuat ? 'kpi-muat' : ''} ${className}`}>
      {dipakai.map((it, i) => {
        const Ikon = it.ikon
        const isi = (
          <>
            <div className="k">
              {Ikon && <Ikon size={12} style={{ color: it.warna || 'var(--c-accent2)' }} />}
              {it.label}
            </div>
            <div className="v" style={it.warna ? { color: it.warna } : undefined}>
              {it.nilai ?? '-'}
            </div>
            {it.sub && <div className="s">{it.sub}</div>}
          </>
        )
        return it.aksi
          ? <button key={i} type="button" className="kpi-aksi" onClick={it.aksi} title={it.judul || `Buka ${it.label}`}>{isi}</button>
          : <div key={i}>{isi}</div>
      })}
    </div>
  )
}

/** Satu sel KPI berdiri sendiri (dipakai Portal Industri di dalam `.kpi-sel`). */
export function KpiSel({ label, nilai, sub, warna, ikon: Ikon }: Omit<ItemKpi, 'aksi' | 'judul'>) {
  return (
    <div>
      <div className="k">
        {Ikon && <Ikon size={12} style={{ color: warna || 'var(--c-accent2)' }} />}
        {label}
      </div>
      <div className="v" style={warna ? { color: warna } : undefined}>{nilai ?? '-'}</div>
      {sub && <div className="s">{sub}</div>}
    </div>
  )
}

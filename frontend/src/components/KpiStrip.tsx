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
 * `rincian` = tabel kecil yang muncul saat angkanya disorot (kartu sorot), diisi dari
 * data yang SUDAH dimuat halaman — jangan menambah kueri hanya untuk rincian.
 */
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import Sorot from './KartuSorot'
import { fmtInt, fmtVol } from '../utils/fmt'

/** Satu tabel rincian: `kolom` = judul kolom; kolom ke-2 dst rata kanan (angka). */
export interface RincianKpi {
  judul?: ReactNode
  kolom: ReactNode[]
  baris: ReactNode[][]
  total?: ReactNode[]
  catatan?: ReactNode
}

export interface ItemKpi {
  label: ReactNode
  nilai?: ReactNode
  sub?: ReactNode
  warna?: string
  ikon?: LucideIcon
  aksi?: () => void
  judul?: string
  /** tabel yang muncul saat angka disorot; tanpa baris = tidak ada kartu */
  rincian?: (RincianKpi | false | null | undefined)[]
}

/**
 * Rincian baku "nama · batang · volume" dari baris rekap yang sudah dimuat
 * (`batang` & `volume` boleh string NUMERIC). `batas` = baris teratas saja, sisanya digabung
 * "Lainnya" supaya total tetap sama dengan angka KPI.
 */
export function rincianBV(rows: Record<string, unknown>[] | null | undefined, kunci: string, kolom: string,
  { judul, batas, nama }: { judul?: ReactNode; batas?: number; nama?: (v: unknown) => ReactNode } = {}): RincianKpi | null {
  if (!rows?.length) return null
  const n = (v: unknown) => Number(v) || 0
  const atas = batas && rows.length > batas ? rows.slice(0, batas) : rows
  const sisa = rows.slice(atas.length)
  const baris: ReactNode[][] = atas.map(r => [nama ? nama(r[kunci]) : String(r[kunci] ?? '-'), fmtInt(n(r.batang)), fmtVol(n(r.volume))])
  if (sisa.length) baris.push([`Lainnya (${sisa.length})`, fmtInt(sisa.reduce((t, r) => t + n(r.batang), 0)), fmtVol(sisa.reduce((t, r) => t + n(r.volume), 0))])
  return {
    judul, kolom: [kolom, 'Batang', 'Volume (m³)'], baris,
    total: rows.length > 1 ? ['Jumlah', fmtInt(rows.reduce((t, r) => t + n(r.batang), 0)), fmtVol(rows.reduce((t, r) => t + n(r.volume), 0))] : undefined,
  }
}

const sel = (v: ReactNode, j: number) => <td key={j} className={j ? 'num' : undefined}>{v}</td>

function KartuRincian({ label, rincian }: { label: ReactNode; rincian: RincianKpi[] }) {
  return (
    <div>
      <div className="ks-kepala"><b>{label}</b></div>
      {rincian.map((r, i) => (
        <div key={i}>
          {r.judul && <div className="ks-sub">{r.judul}</div>}
          <table className="ks-tabel">
            <thead><tr>{r.kolom.map((k, j) => <th key={j} className={j ? 'num' : undefined}>{k}</th>)}</tr></thead>
            <tbody>{r.baris.map((b, n) => <tr key={n}>{b.map(sel)}</tr>)}</tbody>
            {r.total && <tfoot><tr>{r.total.map(sel)}</tr></tfoot>}
          </table>
          {r.catatan && <div className="ks-kosong">{r.catatan}</div>}
        </div>
      ))}
    </div>
  )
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
        const rincian = (it.rincian ?? []).filter((r): r is RincianKpi => !!r && r.baris.length > 0)
        const nilai = it.nilai ?? '-'
        const bersorot = rincian.length > 0 && !memuat
        const judulAksi = it.judul || `Buka ${typeof it.label === 'string' ? it.label : ''}`.trim()
        const kepala = (
          <>
            {Ikon && <Ikon size={12} style={{ color: it.warna || 'var(--c-accent2)' }} />}
            {it.label}
          </>
        )
        const isi = (
          <>
            {/* sel ber-aksi + rincian: tombolnya hanya label, supaya pemicu kartu tidak bersarang di dalam tombol */}
            {it.aksi && bersorot
              ? <button type="button" className="k kpi-label-aksi" onClick={e => { e.stopPropagation(); it.aksi?.() }} title={judulAksi}>{kepala}</button>
              : <div className="k">{kepala}</div>}
            <div className="v" style={it.warna ? { color: it.warna } : undefined}>
              {bersorot
                ? <Sorot label={typeof it.label === 'string' ? `Rincian ${it.label}` : 'Rincian'}
                    isi={() => <KartuRincian label={it.label} rincian={rincian} />}>{nilai}</Sorot>
                : nilai}
            </div>
            {it.sub && <div className="s">{it.sub}</div>}
          </>
        )
        if (it.aksi && bersorot) return <div key={i} className="kpi-aksi" onClick={it.aksi}>{isi}</div>
        return it.aksi
          ? <button key={i} type="button" className="kpi-aksi" onClick={it.aksi} title={judulAksi}>{isi}</button>
          : <div key={i}>{isi}</div>
      })}
    </div>
  )
}

/** Satu sel KPI berdiri sendiri (dipakai Portal Industri di dalam `.kpi-sel`). */
export function KpiSel({ label, nilai, sub, warna, ikon: Ikon }: Omit<ItemKpi, 'aksi' | 'judul' | 'rincian'>) {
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

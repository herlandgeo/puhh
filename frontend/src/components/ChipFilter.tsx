/**
 * Chip penyaring aktif — baris tipis di atas tabel yang menunjukkan penyaring
 * apa saja yang sedang berlaku, masing-masing bisa dicabut satu per satu
 * (gaya "definition query" perkakas). Tanpa penyaring aktif, tidak menampilkan apa-apa.
 *
 *   <ChipFilter chip={[
 *     { label: 'Blok', nilai: filter.blok, hapus: () => setFilter(f => ({ ...f, blok: '' })) },
 *     { label: 'Tanggal', nilai: dari && `${dari} s/d ${ke}`, hapus: … },
 *   ]} bersihkan={reset} />
 *
 * Entri tanpa `nilai` diabaikan. TabelAtribut menerima prop yang sama (`chip`,
 * `bersihkan`) dan meletakkannya di antara bilah alat dan kisi.
 */
import { X, Filter } from 'lucide-react'

export interface Chip {
  label: string
  nilai: unknown
  hapus?: () => void
}
type ChipBoleh = Chip | false | null | undefined

export default function ChipFilter({ chip = [], bersihkan }: { chip?: ChipBoleh[]; bersihkan?: (() => void) | null }) {
  const aktif = chip.filter((c): c is Chip => !!c && c.nilai !== '' && c.nilai != null && c.nilai !== false)
  if (!aktif.length) return null
  return (
    <div className="cf-baris">
      <Filter size={12} style={{ color: 'var(--c-accent2)', flexShrink: 0 }} />
      <span className="cf-judul">Penyaring:</span>
      {aktif.map((c, i) => (
        <span key={i} className="cf-chip">
          <span className="cf-l">{c.label}</span>
          <b>{String(c.nilai)}</b>
          {c.hapus && (
            <button type="button" onClick={c.hapus} title={`Cabut penyaring ${c.label}`}><X size={10} /></button>
          )}
        </span>
      ))}
      {bersihkan && aktif.length > 1 && (
        <button type="button" className="cf-bersih" onClick={bersihkan}>Bersihkan semua</button>
      )}
    </div>
  )
}

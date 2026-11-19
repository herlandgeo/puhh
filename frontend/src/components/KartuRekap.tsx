import type { ReactElement } from 'react'
import type { Rec } from '../types/data'

/** Kartu rekap seragam (LHC, Penarikan): judul kecil di header, catatan di kanan, isi berupa tabel `tbl`. */
export default function KartuRekap({ judul, catatan, children }: { judul: string; catatan?: string; children: ReactElement | ReactElement[] }) {
  return (
    <section className="card overflow-hidden">
      <header className="px-4 py-2.5 flex items-baseline justify-between gap-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
        <h3 className="font-display font-bold text-xs uppercase tracking-widest" style={{ color: 'var(--c-text2)' }}>{judul}</h3>
        {catatan && <span className="text-xs" style={{ color: 'var(--c-text3)' }}>{catatan}</span>}
      </header>
      {children}
    </section>
  )
}

/** Persentase bagian terhadap total, `-` bila total nol. */
export const persen = (bagian: number, total: number) => total > 0 ? ((bagian / total) * 100).toFixed(1) + '%' : '-'

/** Jumlah satu kolom numerik dari daftar baris. */
export const jumlahKolom = (rows: Rec[], k: string) => rows.reduce((a: number, r: Rec) => a + Number(r[k] || 0), 0)

/**
 * Lebar kolom yang bisa digeser untuk tabel `.tbl` biasa (tabel yang tidak memakai TabelAtribut).
 *
 *   const { th, td, pegangan } = useLebarKolom('psdh_lhp', { no_lhp: 340 })
 *   <th style={th('no_lhp')}>No. LHP{pegangan('no_lhp')}</th>
 *   <td className="truncate" style={td('no_lhp')} title={...}>…</td>
 *
 * Pegangan memakai gaya `.ta-geser` yang sama dengan TabelAtribut. Klik ganda = kembali ke lebar bawaan.
 * Lebar disimpan per pengguna di localStorage (`sipuhh_lebar_<kunci>`); gagal simpan diabaikan.
 */
import { useEffect, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'

const MIN = 60

export function useLebarKolom(kunci: string, bawaan: Record<string, number>) {
  const simpan = `sipuhh_lebar_${kunci}`
  const [lebar, setLebar] = useState<Record<string, number>>(() => {
    try { return { ...bawaan, ...JSON.parse(localStorage.getItem(simpan) || '{}') } } catch { return { ...bawaan } }
  })

  useEffect(() => {
    try { localStorage.setItem(simpan, JSON.stringify(lebar)) } catch { /* mode privat / penyimpanan diblokir */ }
  }, [simpan, lebar])

  const mulai = (e: ReactMouseEvent, k: string) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX
    const w0 = lebar[k] ?? bawaan[k] ?? 120
    const gerak = (ev: MouseEvent) => setLebar(l => ({ ...l, [k]: Math.max(MIN, w0 + ev.clientX - x0) }))
    const lepas = () => {
      window.removeEventListener('mousemove', gerak)
      window.removeEventListener('mouseup', lepas)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', gerak)
    window.addEventListener('mouseup', lepas)
  }

  const w = (k: string) => lebar[k] ?? bawaan[k] ?? 120
  /** Gaya `<th>`: lebar. Posisi untuk pegangan diatur CSS (`.tbl th:has(> .ta-geser)`), supaya
   *  header lengket (`position: sticky`) di dalam kartu tidak tertimpa. */
  const th = (k: string): CSSProperties => ({ width: w(k), minWidth: w(k) })
  /** Gaya `<td>`: dibatasi lebar kolom (pakai bersama kelas `truncate`). */
  const td = (k: string): CSSProperties => ({ width: w(k), maxWidth: w(k) })
  const pegangan = (k: string) => (
    <span className="ta-geser" title="Geser untuk mengubah lebar kolom (klik ganda: lebar bawaan)"
      onMouseDown={e => mulai(e, k)} onClick={e => e.stopPropagation()}
      onDoubleClick={() => setLebar(l => ({ ...l, [k]: bawaan[k] ?? 120 }))} />
  )
  return { th, td, pegangan }
}

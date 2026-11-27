/**
 * Panel samping (dok kiri) — tempat penyaring dan ringkasan satu layar.
 *
 * Navigasi sudah pindah ke pita di atas, jadi ruang kiri dipakai untuk hal
 * yang dipandang terus-menerus saat bekerja: periode, pembeli, TPK, dan
 * angka ringkas. Panel hanya muncul bila halamannya mengisi, dan bisa
 * ditutup — layar sempit tetap lega.
 *
 * Halaman memakainya begini:
 *
 *   usePanelSamping(
 *     <>
 *       <GrupPanel label="Periode"> … </GrupPanel>
 *     </>, [filter])
 */
import { createContext, useContext, useEffect, useMemo, useState,
         type DependencyList, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

type NilaiPanel = { isi: ReactNode; setIsi: Dispatch<SetStateAction<ReactNode>> }
const PanelCtx = createContext<NilaiPanel>({ isi: null, setIsi: () => {} })

export function PanelProvider({ children }: { children: ReactNode }) {
  const [isi, setIsi] = useState<ReactNode>(null)
  const nilai = useMemo(() => ({ isi, setIsi }), [isi])
  return <PanelCtx.Provider value={nilai}>{children}</PanelCtx.Provider>
}

export function usePanelSamping(node: ReactNode | false, deps: DependencyList = []) {
  const { setIsi } = useContext(PanelCtx)
  useEffect(() => {
    // `false` = halaman ini tertanam di halaman lain; panel milik induknya.
    if (node === false) return
    setIsi(() => node)
    return () => setIsi(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export function useIsiPanel() {
  return useContext(PanelCtx).isi
}

/** Dipakai kerangka untuk mengosongkan panel saat berpindah halaman. */
export function useResetPanel() {
  return useContext(PanelCtx).setIsi
}

/** Satu kelompok isian di dalam panel, bisa dilipat. */
export function GrupPanel({ label, anak, children, bawaanBuka = true, aktif = 0 }: {
  label: ReactNode
  anak?: ReactNode
  children?: ReactNode
  bawaanBuka?: boolean
  /** jumlah penyaring aktif di grup ini (lencana) */
  aktif?: number
}) {
  const [buka, setBuka] = useState(bawaanBuka)
  return (
    <div>
      <button type="button" onClick={() => setBuka(b => !b)} aria-expanded={buka}
        style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', minHeight: 24,
                 fontSize: 11.5, fontWeight: 700, color: 'var(--c-text)',
                 background: 'transparent', marginBottom: 4 }}>
        {buka ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {label}
        {aktif > 0 && <span className="pf-lencana" title="Penyaring aktif">{aktif}</span>}
      </button>
      {buka && (
        <div style={{ paddingLeft: 14, display: 'flex', flexDirection: 'column', gap: 5 }}>
          {anak || children}
        </div>
      )}
    </div>
  )
}

/** Baris ringkasan angka di dasar panel. */
export function RingkasPanel({ label, nilai, tebal }: { label: ReactNode; nilai: ReactNode; tebal?: boolean }) {
  return (
    <div style={{ display: 'flex', fontSize: 12, padding: '1px 0' }}>
      <span style={{ color: 'var(--c-text2)' }}>{label}</span>
      <span style={{ marginLeft: 'auto', fontFamily: "'JetBrains Mono', monospace",
                     fontWeight: tebal ? 700 : 500, color: 'var(--c-text)' }}>{nilai}</span>
    </div>
  )
}

/**
 * Pita perintah — perintah satu layar dikelompokkan menurut tujuannya, dengan
 * label grup di bawahnya (pola aplikasi perkakas: ArcGIS Pro, RustGIS).
 *
 * Alasannya: deretan tombol kecil sejajar memaksa operator membaca satu per
 * satu untuk menemukan perintah. Dikelompokkan dan diberi label, perintah
 * yang jarang dipakai tetap terlihat tanpa mengganggu yang sering dipakai.
 *
 * Halaman MENGIRIM grupnya ke pita di kepala layar:
 *
 *   usePitaHalaman([
 *     { label: 'Tambah',
 *       utama: { ikon: Plus, teks: 'Input\nSKSHHK', aksi: () => setModal('tambah') },
 *       kecil: [{ ikon: Upload, teks: 'Upload Excel', aksi: () => setModal('upload') }] },
 *     { label: 'Cetak', render: <TombolPratinjau … /> },
 *   ], [deps])
 *
 * Grup dengan `render` menerima elemen apa pun (mis. tombol pratinjau yang
 * punya menu sendiri). Entri bernilai null diabaikan, jadi perintah yang
 * tergantung hak akses cukup ditulis `hasRole('operator') && { … }`.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState,
         type CSSProperties, type DependencyList, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'

export interface Tombol {
  ikon?: LucideIcon
  teks: string
  aksi?: () => void
  judul?: string
  nonaktif?: boolean
  aktif?: boolean
}
export interface Grup {
  label: string
  utama?: Tombol | false | null
  kecil?: (Tombol | false | null | undefined)[]
  render?: ReactNode
}
type GrupBoleh = Grup | false | null | undefined

const PitaCtx = createContext<{ grup: GrupBoleh[]; setGrup: (g: GrupBoleh[]) => void }>({ grup: [], setGrup: () => {} })

export function PitaProvider({ children }: { children: ReactNode }) {
  const [grup, setGrup] = useState<GrupBoleh[]>([])
  const nilai = useMemo(() => ({ grup, setGrup }), [grup])
  return <PitaCtx.Provider value={nilai}>{children}</PitaCtx.Provider>
}

/** Pasang grup perintah halaman ke pita di kepala layar. */
export function usePitaHalaman(grup: GrupBoleh[] | false | null, deps: DependencyList = []) {
  const { setGrup } = useContext(PitaCtx)
  useEffect(() => {
    // `false` = halaman ini tertanam di halaman lain; pita milik induknya.
    if (grup === false) return
    setGrup(grup || [])
    return () => setGrup([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export function useGrupHalaman() {
  return useContext(PitaCtx).grup
}

/** Dipakai kerangka untuk mengosongkan pita saat berpindah halaman. */
export function useResetPita() {
  return useContext(PitaCtx).setGrup
}

/** Pecah daftar tombol kecil jadi kolom berisi maksimal tiga. */
function kolomKecil(kecil: Grup['kecil']): Tombol[][] {
  const isi = (kecil || []).filter((k): k is Tombol => !!k)
  const out: Tombol[][] = []
  for (let i = 0; i < isi.length; i += 3) out.push(isi.slice(i, i + 3))
  return out
}

/** Satu grup di dalam pita: tombol besar, kolom tombol kecil, atau elemen bebas. */
export function GrupPita({ grup, akhir }: { grup: Grup; akhir?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', padding: '0 8px',
                  flexShrink: 0,
                  borderRight: akhir ? 'none' : '1px solid var(--c-border)' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flex: 1, minWidth: 0 }}>
        {grup.utama && <TombolBesar {...grup.utama} />}
        {grup.render}
        {/* Tiga tombol kecil per kolom: lebih dari itu meluber keluar pita,
            jadi sisanya pindah ke kolom berikutnya dalam grup yang sama. */}
        {kolomKecil(grup.kecil).map((kolom, i) => (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 1,
                                justifyContent: 'center' }}>
            {kolom.map(k => <TombolKecil key={k.teks} {...k} />)}
          </div>
        ))}
      </div>
      <div style={{ textAlign: 'center', fontSize: 11, letterSpacing: '.02em',
                    color: 'var(--c-text3)', padding: '1px 0 3px' }}>
        {grup.label}
      </div>
    </div>
  )
}

/**
 * Baris pita yang digeser kiri-kanan bila isinya lebih lebar dari layar, alih-alih
 * menyusutkan atau menurunkan tombol. Panah muncul hanya di sisi yang masih berisi;
 * roda tetikus (tanpa Ctrl) ikut menggeser. `gaya` berlaku untuk baris flex di dalamnya.
 */
export function GeserPita({ children, gaya, latar = 'var(--c-surface)' }:
  { children: ReactNode; gaya?: CSSProperties; latar?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [sisi, setSisi] = useState({ kiri: false, kanan: false })

  // tanpa deps: isi pita berganti per halaman, lebar anak harus diamati ulang
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ukur = () => {
      const kiri = el.scrollLeft > 1, kanan = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setSisi(p => (p.kiri === kiri && p.kanan === kanan ? p : { kiri, kanan }))
    }
    ukur()
    const ro = new ResizeObserver(ukur)
    ro.observe(el)
    for (const c of Array.from(el.children)) ro.observe(c)
    el.addEventListener('scroll', ukur, { passive: true })
    return () => { ro.disconnect(); el.removeEventListener('scroll', ukur) }
  })

  const geser = (arah: number) => {
    const el = ref.current
    if (el) el.scrollBy({ left: arah * el.clientWidth * 0.7, behavior: 'smooth' })
  }
  const panah = (arah: -1 | 1) => (
    <button type="button" onClick={() => geser(arah)}
      aria-label={arah < 0 ? 'Geser pita ke kiri' : 'Geser pita ke kanan'}
      title={arah < 0 ? 'Geser ke kiri' : 'Geser ke kanan'}
      style={{ position: 'absolute', top: 0, bottom: 0, [arah < 0 ? 'left' : 'right']: 0, zIndex: 2,
               width: 28, display: 'flex', alignItems: 'center',
               justifyContent: arah < 0 ? 'flex-start' : 'flex-end', padding: '0 4px',
               border: 'none', cursor: 'pointer', color: 'var(--c-accent)',
               background: `linear-gradient(to ${arah < 0 ? 'right' : 'left'}, ${latar} 60%, transparent)` }}>
      {arah < 0 ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
    </button>
  )

  return (
    <div style={{ position: 'relative', minWidth: 0, flex: 1 }}>
      <div ref={ref}
        onWheel={e => {
          const el = ref.current
          if (el && !e.ctrlKey && e.deltaY && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY
        }}
        style={{ display: 'flex', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', ...gaya }}>
        {children}
      </div>
      {sisi.kiri && panah(-1)}
      {sisi.kanan && panah(1)}
    </div>
  )
}

/** Dipakai bila sebuah panel ingin menampilkan pita sendiri (mis. purwarupa). */
export default function PitaPerintah({ grup = [] }: { grup?: GrupBoleh[] }) {
  const dipakai = grup.filter((g): g is Grup => !!g)
  if (!dipakai.length) return null
  return (
    <div className="card" style={{ padding: '6px 4px 0', display: 'flex',
                                   alignItems: 'stretch', flexWrap: 'wrap' }}>
      {dipakai.map((g, i) => (
        <GrupPita key={g.label || i} grup={g} akhir={i === dipakai.length - 1} />
      ))}
    </div>
  )
}

export function TombolBesar({ ikon: Ikon, teks, aksi, aktif, judul, nonaktif }: Tombol) {
  return (
    <button onClick={aksi} title={judul || String(teks).replace('\n', ' ')} disabled={nonaktif}
      style={{ width: 68, minWidth: 56, height: 54, display: 'flex', flexDirection: 'column',
               alignItems: 'center', justifyContent: 'center',
               gap: 2, padding: '4px 2px', borderRadius: 6, fontSize: 11, lineHeight: 1.1,
               whiteSpace: 'pre-line', cursor: nonaktif ? 'not-allowed' : 'pointer',
               opacity: nonaktif ? .5 : 1, color: 'var(--c-text)',
               background: aktif ? 'var(--c-side-active)' : 'transparent',
               border: `1px solid ${aktif ? 'var(--c-border)' : 'transparent'}` }}>
      {Ikon && <Ikon size={20} style={{ color: 'var(--c-accent)' }} />}
      {teks}
    </button>
  )
}

export function TombolKecil({ ikon: Ikon, teks, aksi, judul, nonaktif }: Tombol) {
  return (
    <button onClick={aksi} title={judul || teks} disabled={nonaktif}
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px', minHeight: 24,
               borderRadius: 5, fontSize: 11.5, color: 'var(--c-text)',
               background: 'transparent', cursor: nonaktif ? 'not-allowed' : 'pointer',
               opacity: nonaktif ? .5 : 1, whiteSpace: 'nowrap',
               overflow: 'hidden', textOverflow: 'ellipsis' }}>
      {Ikon && <Ikon size={13} style={{ color: 'var(--c-accent2)' }} />} {teks}
    </button>
  )
}

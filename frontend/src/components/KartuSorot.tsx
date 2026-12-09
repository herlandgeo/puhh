/**
 * Kartu sorot — kartu ringkas yang muncul saat sebuah kode (mis. ID batang) disorot.
 * Tetikus: buka setelah 350 ms, tetap terbuka selama kursor pindah ke kartunya.
 * Keyboard: fokus (Tab) membuka, Esc menutup. Sentuh: ketuk membuka/menutup.
 * Kartu dirender di `document.body` (posisi tetap) supaya tidak terpotong kisi tabel
 * yang bergulir dan tidak ikut `zoom` area kerja.
 *
 *   <Sorot isi={() => <KartuBatang id="A1163" />}>A1163</Sorot>
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Simpanan isi kartu (2 menit) supaya menyorot ulang terasa seketika; galat tidak disimpan. */
const SIMPAN_MS = 120_000
const simpanan = new Map<string, { t: number; janji: Promise<unknown> }>()
export function ambilSimpan<T>(kunci: string, muat: () => Promise<T>): Promise<T> {
  const ada = simpanan.get(kunci)
  if (ada && Date.now() - ada.t < SIMPAN_MS) return ada.janji as Promise<T>
  const janji = muat()
  janji.catch(() => simpanan.delete(kunci))
  simpanan.set(kunci, { t: Date.now(), janji })
  return janji
}

const TUNDA_BUKA = 350
const TUNDA_TUTUP = 150
const LEBAR = 340

type Posisi = { left: number; top?: number; bottom?: number; maxHeight: number }

function posisiDari(el: HTMLElement): Posisi {
  const r = el.getBoundingClientRect()
  const left = Math.max(8, Math.min(r.left, window.innerWidth - LEBAR - 8))
  const bawah = window.innerHeight - r.bottom - 14, atas = r.top - 14
  // di bawah kode bila muat (±360 px), selain itu di sisi yang lebih lega; sisanya digulir di dalam kartu
  return bawah >= 360 || bawah >= atas
    ? { left, top: r.bottom + 6, maxHeight: bawah }
    : { left, bottom: window.innerHeight - r.top + 6, maxHeight: atas }
}

export default function Sorot({ isi, children, label }: {
  isi: () => ReactNode
  children: ReactNode
  /** teks untuk pembaca layar, mis. "Ringkasan batang A1163" */
  label?: string
}) {
  const jangkar = useRef<HTMLSpanElement>(null)
  const kartu = useRef<HTMLDivElement>(null)
  const pewaktu = useRef<number | undefined>(undefined)
  const sentuh = useRef(false)
  const [pos, setPos] = useState<Posisi | null>(null)

  const atur = (fn: () => void, ms: number) => { window.clearTimeout(pewaktu.current); pewaktu.current = window.setTimeout(fn, ms) }
  const buka = () => { if (jangkar.current) setPos(posisiDari(jangkar.current)) }
  const tutup = () => { window.clearTimeout(pewaktu.current); setPos(null) }

  useEffect(() => () => window.clearTimeout(pewaktu.current), [])
  // posisi kartu tetap: begitu halaman/kisi bergulir, kartu tidak lagi menempel pada kodenya
  useEffect(() => {
    if (!pos) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') tutup() }
    const gulir = (e: Event) => { if (!kartu.current?.contains(e.target as Node)) tutup() }
    window.addEventListener('scroll', gulir, true)
    window.addEventListener('resize', tutup)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('scroll', gulir, true)
      window.removeEventListener('resize', tutup)
      window.removeEventListener('keydown', esc)
    }
  }, [pos])

  return (
    <>
      <span ref={jangkar} className="sorot" tabIndex={0} aria-label={label} aria-haspopup="dialog"
        onPointerDown={e => { sentuh.current = e.pointerType !== 'mouse' }}
        onMouseEnter={() => { if (!sentuh.current) atur(buka, TUNDA_BUKA) }}
        onMouseLeave={() => atur(tutup, TUNDA_TUTUP)}
        onFocus={() => { if (!sentuh.current) buka() }}
        onBlur={() => atur(tutup, TUNDA_TUTUP)}
        onClick={() => { if (sentuh.current) { if (pos) tutup(); else buka() } }}>
        {children}
      </span>
      {pos && createPortal(
        <div ref={kartu} className="kartu-sorot" role="dialog" aria-label={label}
          style={{ ...pos, width: LEBAR }}
          onMouseEnter={() => window.clearTimeout(pewaktu.current)}
          onMouseLeave={() => atur(tutup, TUNDA_TUTUP)}
          // tombol di dalam kartu: fokus pindah ke sini, jangan tutup
          onFocus={() => window.clearTimeout(pewaktu.current)}
          onBlur={() => atur(tutup, TUNDA_TUTUP)}>
          {isi()}
        </div>,
        document.body,
      )}
    </>
  )
}

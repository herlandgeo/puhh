/**
 * Tombol "pratinjau & cetak" untuk berkas yang bisa diunduh.
 *
 * Satu gaya untuk seluruh aplikasi: tombol ikon seukuran tombol kecil di
 * sebelahnya (btn-sm), tidak menyusut di layar sempit, dan sejajar vertikal
 * dengan tombol unduh. Letakkan TEPAT SEBELUM tombol unduh pasangannya.
 *
 * Dua bentuk pemakaian:
 *  · satu dokumen  → `target`
 *  · banyak dokumen → `pilihan=[{label, target, judul}]`; tombolnya tetap SATU,
 *    daftar dokumen muncul setelah diklik. Ini supaya tidak ada deretan ikon
 *    printer serupa yang membingungkan.
 *
 * Selama berkas disiapkan, ikonnya berubah jadi putaran tunggu — pembuatan
 * laporan besar bisa beberapa detik.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Printer, Loader2, ChevronDown } from 'lucide-react'
import { bukaPratinjau } from '../utils/preview'

/** Jalur berkas (atau fungsi yang menghasilkannya saat diklik), diteruskan ke bukaPratinjau. */
type Target = Parameters<typeof bukaPratinjau>[0] | (() => Parameters<typeof bukaPratinjau>[0])
export interface PilihanPratinjau { label: string; target: Target; judul?: string }

const nilai = (t: Target) => (typeof t === 'function' ? t() : t)

export default function TombolPratinjau({
  target,
  pilihan = null,             // [{label, target, judul}] → satu tombol, banyak dokumen
  judul = 'Pratinjau & cetak (tab baru)',
  label = 'Pratinjau',        // teks default; pakai label={null} untuk ikon saja
                              // (mis. di dalam baris tabel yang sempit)
  ukuran = 13,
  disabled = false,
  kelas = '',                 // tambahan opsional, mis. 'ml-auto' / 'self-end'
}: {
  target?: Target
  pilihan?: PilihanPratinjau[] | null
  judul?: string
  label?: string | null
  ukuran?: number
  disabled?: boolean
  kelas?: string
}) {
  const [sibuk, setSibuk] = useState(false)
  const [buka, setBuka] = useState(false)
  const bungkusRef = useRef<HTMLDivElement>(null)
  // Di pita yang bisa digeser (overflow-x) menu absolut terpotong → pakai fixed di bawah tombol.
  const [posisi, setPosisi] = useState<CSSProperties | null>(null)

  useEffect(() => {
    if (!buka) return
    const tutup = (e: MouseEvent) => { if (!bungkusRef.current?.contains(e.target as Node)) setBuka(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setBuka(false) }
    // pita digeser/halaman bergulir → posisi fixed basi, tutup saja
    const gulir = (e: Event) => { if (posisi && !(e.target instanceof Node && bungkusRef.current?.contains(e.target))) setBuka(false) }
    document.addEventListener('mousedown', tutup)
    window.addEventListener('keydown', esc)
    window.addEventListener('scroll', gulir, true)
    return () => {
      document.removeEventListener('mousedown', tutup)
      window.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', gulir, true)
    }
  }, [buka, posisi])

  const bukaTutup = () => {
    const el = bungkusRef.current
    if (!buka && el?.closest('[data-pita-geser]')) {
      const r = el.getBoundingClientRect()
      setPosisi({ position: 'fixed', top: r.bottom + 4, right: Math.max(4, window.innerWidth - r.right) })
    } else if (!buka) setPosisi(null)
    setBuka(b => !b)
  }

  async function tampilkan(t: Target | undefined) {
    if (t === undefined) return
    setSibuk(true)
    try { await bukaPratinjau(nilai(t)) } finally { setSibuk(false) }
  }

  // btn-primary + btn-secondary bersamaan = latar primary, teks secondary (tak terbaca di tema terang)
  const varian = /\bbtn-primary\b/.test(kelas || '') ? 'btn-primary' : 'btn-secondary'
  const dasar = `btn ${varian} btn-sm shrink-0 inline-flex items-center justify-center gap-1`
  const ikon = sibuk
    ? <Loader2 size={ukuran} className="animate-spin"/>
    : <Printer size={ukuran}/>

  // ── satu dokumen ──────────────────────────────────────────────────────
  if (!pilihan?.length) {
    return (
      <button
        type="button"
        title={judul}
        aria-label={judul}
        disabled={disabled || sibuk}
        className={`${dasar} ${label ? '' : 'px-2'} ${kelas}`.trim()}
        onClick={e => { e.stopPropagation(); tampilkan(target) }}>
        {ikon}{label ? <span>{label}</span> : null}
      </button>
    )
  }

  // ── banyak dokumen: satu tombol, dokumen dipilih setelah diklik ───────
  return (
    <div className="relative shrink-0" ref={bungkusRef}>
      <button
        type="button"
        title={judul}
        aria-label={judul}
        aria-haspopup="menu"
        aria-expanded={buka}
        disabled={disabled || sibuk}
        className={`${dasar} ${kelas}`.trim()}
        onClick={e => { e.stopPropagation(); bukaTutup() }}>
        {ikon}<span>{label || 'Pratinjau & Cetak'}</span><ChevronDown size={12}/>
      </button>
      {buka && (
        <div role="menu"
          className="absolute right-0 mt-1 z-50 min-w-[230px] rounded-lg overflow-hidden"
          style={{background:'var(--c-surface)',border:'1px solid var(--c-border)',
                  boxShadow:'0 10px 24px #0003', ...posisi}}>
          <div className="px-3 py-2 text-[11px] uppercase tracking-widest"
            style={{color:'var(--c-text2)',borderBottom:'1px solid var(--c-border)'}}>
            Pilih dokumen
          </div>
          {pilihan.map((p, i) => (
            <button key={i} type="button" role="menuitem"
              className="w-full text-left px-3 py-2 text-xs hover:opacity-80"
              style={{color:'var(--c-text)'}}
              onClick={e => { e.stopPropagation(); setBuka(false); tampilkan(p.target) }}>
              <span className="font-semibold">{p.label}</span>
              {p.judul ? (
                <span className="block text-[11px] mt-0.5" style={{color:'var(--c-text2)'}}>
                  {p.judul}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

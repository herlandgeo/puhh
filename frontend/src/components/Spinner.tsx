// ── Spinner ────────────────────────────────────
import { createPortal } from 'react-dom'
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { usePopupTutup } from '../hooks/usePopupTutup'
import { useJebakFokus } from '../hooks/useJebakFokus'
import type { LucideIcon } from 'lucide-react'

export default function Spinner({ size = 24, className = '' }: { size?: number; className?: string }) {
  // Cincin bergradien (kelas .ld-cincin di index.css); tebal garis mengikuti ukuran.
  return (
    <span className={`ld-cincin ${className}`} role="status" aria-label="Memuat"
      style={{ ['--s' as string]: `${size}px`, ['--t' as string]: `${Math.max(2, Math.round(size / 11))}px`, display: 'inline-block' }} />
  )
}

// ── Pagination ────────────────────────────────
export function Pagination({ page, totalPages, onChange }: {
  page: number
  totalPages: number
  onChange: (p: number) => void
}) {
  if (totalPages <= 1) return null
  const pages: (number | '...')[] = []
  const delta = 2
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= page - delta && i <= page + delta)) {
      pages.push(i)
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...')
    }
  }
  return (
    <div className="flex items-center gap-1 justify-end mt-4">
      <button className="page-btn" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
      {pages.map((p, i) =>
        p === '...'
          ? <span key={i} className="page-btn border-0 text-[var(--c-text2)]">…</span>
          : <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => onChange(p)}>{p}</button>
      )}
      <button className="page-btn" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>›</button>
    </div>
  )
}

// ── Modal ─────────────────────────────────────
export function Modal({ open, onClose, title, children, width = 'max-w-lg' }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children?: ReactNode
  /** kelas Tailwind lebar maksimum, mis. 'max-w-3xl' */
  width?: string
}) {
  const idJudul = useId()
  const kotak = useRef<HTMLDivElement>(null)
  usePopupTutup(onClose, open)
  useJebakFokus(kotak, open)
  if (!open) return null
  // Portal ke body: kebal terhadap ancestor ber-transform (mis. animasi page-enter)
  // yang membuat position:fixed ter-anchor ke halaman, bukan viewport.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} />
      <div ref={kotak} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={idJudul} className={`relative card w-full ${width} max-h-[90vh] flex flex-col shadow-2xl`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--c-border)] flex-shrink-0">
          <h2 id={idJudul} className="font-display font-bold text-lg tracking-wide text-[var(--c-text)]">{title}</h2>
          <button onClick={onClose} aria-label="Tutup" className="text-[var(--c-text2)] hover:text-[var(--c-text)] text-lg leading-none">✕</button>
        </div>
        <div className="overflow-y-auto flex-1 p-5">{children}</div>
      </div>
    </div>,
    document.body
  )
}

// ── EmptyState ────────────────────────────────
export function EmptyState({ msg = 'Belum ada data' }: { msg?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-[var(--c-text2)]">
      <div className="text-4xl mb-3 opacity-30">⌀</div>
      <p className="font-mono text-sm">{msg}</p>
    </div>
  )
}

// ── FormField ─────────────────────────────────
export function Field({ label, children, hint }: { label: ReactNode; children?: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      {/* label membungkus kontrol: terikat tanpa id, klik label memfokuskan isian */}
      <label className="block">
        <span className="label">{label}</span>
        {children}
      </label>
      {hint && <p className="text-[11px] text-[var(--c-text2)] mt-1">{hint}</p>}
    </div>
  )
}

// ── KPI Card ──────────────────────────────────
export function KpiCard({ label, value, sub, icon: Icon, accent = false, loading = false }: {
  label: ReactNode
  value: ReactNode
  sub?: ReactNode
  icon?: LucideIcon
  accent?: boolean
  loading?: boolean
}) {
  return (
    <div className={`card p-4 ${accent ? 'border-amber-500/50' : ''}`}>
      <div className="flex items-start justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[var(--c-text2)] mb-1">{label}</div>
          {loading
            ? <div className="skeleton h-8 w-24 mb-1" />
            : <div className={`font-display text-2xl font-bold ${accent ? 'text-amber-400' : 'text-[var(--c-text)]'}`}>{value}</div>
          }
          {sub && <div className="text-xs text-[var(--c-text2)] mt-0.5">{sub}</div>}
        </div>
        {Icon && (
          <div className={`p-2 rounded ${accent ? 'bg-amber-500/10' : 'bg-forest-800/50'}`}>
            <Icon size={20} className={accent ? 'text-amber-400' : 'text-[var(--c-text2)]'} />
          </div>
        )}
      </div>
    </div>
  )
}

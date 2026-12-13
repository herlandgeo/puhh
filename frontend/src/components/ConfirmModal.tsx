import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from 'react'
import { useJebakFokus } from '../hooks/useJebakFokus'
import { AlertTriangle, AlertCircle, Info } from 'lucide-react'

export type VarianKonfirmasi = 'danger' | 'warn' | 'info'
export interface OpsiKonfirmasi {
  title?: string
  message?: ReactNode
  confirmText?: string
  cancelText?: string
  variant?: VarianKonfirmasi
  /** label isian teks wajib (mis. alasan batal); hanya lewat useMintaAlasan */
  isian?: string
}
type FungsiKonfirmasi = (opts?: string | OpsiKonfirmasi) => Promise<boolean>
type Buka = (opts?: string | OpsiKonfirmasi) => Promise<string | false>
type Keadaan = Required<Omit<OpsiKonfirmasi, 'isian'>> & { isian?: string; resolve: (v: string | false) => void }

const ConfirmCtx = createContext<Buka | null>(null)

const VARIANT: Record<VarianKonfirmasi, { color: string; bg: string; icon: typeof Info; btn: string }> = {
  danger: { color: '#ef4444', bg: 'rgba(239,68,68,0.1)', icon: AlertTriangle, btn: 'bg-red-600 hover:bg-red-700 text-white' },
  warn:   { color: '#f59e0b', bg: 'rgba(245,158,11,0.1)', icon: AlertCircle,   btn: 'bg-amber-600 hover:bg-amber-700 text-white' },
  info:   { color: '#3b82f6', bg: 'rgba(59,130,246,0.1)', icon: Info,          btn: 'bg-blue-600 hover:bg-blue-700 text-white' },
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Keadaan | null>(null)
  const kotak = useRef<HTMLDivElement>(null)
  const idJudul = useId(), idPesan = useId(), idIsian = useId()
  const [teks, setTeks] = useState('')
  useJebakFokus(kotak, !!state)

  const buka = useCallback<Buka>((opts) => new Promise<string | false>((resolve) => {
    setTeks('')
    const o: OpsiKonfirmasi = typeof opts === 'string' ? { message: opts } : (opts || {})
    setState({
      title:       o.title       || 'Konfirmasi',
      message:     o.message     || 'Anda yakin?',
      // tombol diawali kata kerja: ikut judul ("Hapus BAP?" → "Hapus BAP")
      confirmText: o.confirmText || o.title?.replace(/\?\s*$/, '') || 'Lanjutkan',
      cancelText:  o.cancelText  || 'Batal',
      variant:     o.variant     || 'danger',
      isian:       o.isian,
      resolve,
    })
  }), [])

  const close = (val: boolean) => {
    state?.resolve(val ? teks.trim() || '' : false)
    setState(null)
  }

  const v = (state && VARIANT[state.variant]) || VARIANT.danger
  const Icon = v.icon

  return (
    <ConfirmCtx.Provider value={buka}>
      {children}
      {state && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(false) } }}>
          <div className="absolute inset-0 bg-black/70" onClick={() => close(false)} />
          <div ref={kotak} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby={idJudul} aria-describedby={idPesan}
            className="relative card w-full max-w-sm shadow-2xl overflow-hidden animate-in">
            <div className="p-5">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                  style={{ background: v.bg, color: v.color }}>
                  <Icon size={20}/>
                </div>
                <div className="flex-1 min-w-0">
                  <h3 id={idJudul} className="font-display font-bold text-base mb-1" style={{ color: 'var(--c-text)' }}>
                    {state.title}
                  </h3>
                  <p id={idPesan} className="text-sm whitespace-pre-line" style={{ color: 'var(--c-text2)' }}>
                    {state.message}
                  </p>
                  {state.isian != null && (
                    <div className="mt-3">
                      <label htmlFor={idIsian} className="label">{state.isian}</label>
                      <textarea id={idIsian} className="input w-full" rows={2} value={teks} data-fokus-awal=""
                        onChange={e => setTeks(e.target.value)} />
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex gap-2 px-5 py-3 justify-end"
              style={{ background: 'var(--c-surface2)', borderTop: '1px solid var(--c-border)' }}>
              <button onClick={() => close(false)} data-fokus-awal={state.variant === 'danger' && state.isian == null ? '' : undefined}
                className="px-4 py-1.5 rounded text-sm font-medium border transition-colors"
                style={{ borderColor: 'var(--c-border)', color: 'var(--c-text2)' }}>
                {state.cancelText}
              </button>
              <button onClick={() => close(true)} disabled={state.isian != null && !teks.trim()}
                data-fokus-awal={state.variant === 'danger' || state.isian != null ? undefined : ''}
                className={`px-4 py-1.5 rounded text-sm font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${v.btn}`}>
                {state.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmCtx.Provider>
  )
}

function useBuka() {
  const ctx = useContext(ConfirmCtx)
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>')
  return ctx
}

export function useConfirm(): FungsiKonfirmasi {
  const buka = useBuka()
  return useCallback<FungsiKonfirmasi>(async (opts) => (await buka(opts)) !== false, [buka])
}

/** Dialog konfirmasi dengan isian teks wajib; hasil = teks, atau null bila dibatalkan. */
export function useMintaAlasan() {
  const buka = useBuka()
  return useCallback(async (opts: OpsiKonfirmasi & { isian: string }) => {
    const v = await buka(opts)
    return v === false ? null : v
  }, [buka])
}

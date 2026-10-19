/**
 * Pembantu bersama seluruh tab Master: format angka & kerangka kartu form.
 */

import type { ReactNode } from 'react'

export { fmtNum as fmt, fmtVol as fmtV } from '../../utils/fmt'

export function FormCard({ title, children, onClose }: { title: ReactNode; children?: ReactNode; onClose: () => void }) {
  return (
    <div className="card p-4" style={{ border:'2px solid var(--c-accent2)' }}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display font-bold text-sm" style={{ color:'var(--c-accent)' }}>{title}</h3>
        <button onClick={onClose} className="text-xs" style={{ color:'var(--c-text2)' }}>Batal ✕</button>
      </div>
      {children}
    </div>
  )
}

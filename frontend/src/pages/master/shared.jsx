/**
 * Pembantu bersama seluruh tab Master: format angka & kerangka kartu form.
 */


export const fmt  = (n,d=0) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})
export const fmtV = (n) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
export function FormCard({ title, children, onClose }) {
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

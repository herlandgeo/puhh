import { Download, X } from 'lucide-react'
import type { InfoPembaruan } from '../hooks/useUpdateCheck'
import { klikPembaruan } from '../hooks/useUpdateCheck'

export default function UpdateBanner({ updateInfo, onDismiss }: {
  updateInfo: InfoPembaruan | null
  onDismiss: () => void
}) {
  if (!updateInfo) return null
  return (
    <div style={{
      background: 'var(--c-accent)',
      color: '#fff',
      fontSize: 12,
      fontWeight: 500,
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '7px 20px',
      borderBottom: '1px solid rgba(255,255,255,0.10)',
      letterSpacing: '0.01em',
    }}>
      <Download size={13} style={{ flexShrink: 0 }} />
      <span>
        Versi terbaru{' '}
        <strong style={{ fontWeight: 700 }}>v{updateInfo.version}</strong>{' '}
        tersedia -{' '}
        <a
          href={updateInfo.unduh || updateInfo.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={klikPembaruan}
          style={{ color: '#a7f3d0', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 2 }}
        >
          {updateInfo.unduh ? 'Unduh pembaruan' : 'Lihat di GitHub Releases'}
        </a>
      </span>
      <button
        onClick={onDismiss}
        title="Tutup"
        style={{
          marginLeft: 'auto', background: 'transparent', border: 'none',
          color: 'rgba(255,255,255,0.65)', cursor: 'pointer', padding: '2px 4px',
          display: 'flex', alignItems: 'center', borderRadius: 4,
          flexShrink: 0,
        }}
      >
        <X size={13} />
      </button>
    </div>
  )
}

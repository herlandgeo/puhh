import { ZOOM_MAX, ZOOM_MIN } from '../hooks/useZoom'

/** Penggeser zoom untuk bar status: − [geser] + [nilai %]. Klik nilai untuk kembali ke 100 %. */
export default function KontrolZoom({ zoom, setZoom }: { zoom: number; setZoom: (z: number) => void }) {
  return (
    <span className="wd-zoom" title="Ctrl + roda tetikus juga mengubah zoom">
      <button type="button" onClick={() => setZoom(zoom - 10)} disabled={zoom <= ZOOM_MIN} aria-label="Perkecil">−</button>
      <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={10} value={zoom} aria-label="Zoom"
        onChange={e => setZoom(Number(e.target.value))} />
      <button type="button" onClick={() => setZoom(zoom + 10)} disabled={zoom >= ZOOM_MAX} aria-label="Perbesar">+</button>
      <button type="button" style={{ width: 'auto', padding: '0 5px' }} onClick={() => setZoom(100)}
        title="Kembalikan ke 100 %">{zoom}%</button>
    </span>
  )
}

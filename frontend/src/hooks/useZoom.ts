import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export const ZOOM_MIN = 50
export const ZOOM_MAX = 200
/** Satu pengaturan zoom dipakai aplikasi utama, Portal Industri, dan halaman pratinjau. */
export const ZOOM_SIMPAN = 'sipuhh_portal_zoom'

const batasi = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z)))
const baca = () => {
  try { return batasi(Number(localStorage.getItem(ZOOM_SIMPAN)) || 100) } catch { return 100 }
}

/**
 * Zoom isi halaman (50–200 %), tersimpan di localStorage. Ctrl + roda tetikus di atas `area`
 * ikut mengubahnya, seperti di Word. Pakai CSS `zoom` (bukan `transform`) pada isi supaya
 * modal `position: fixed` di dalamnya tidak bergeser.
 */
export function useZoom(area: RefObject<HTMLElement | null>) {
  const [zoom, setZoomState] = useState(baca)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom

  const setZoom = useCallback((z: number) => {
    const v = batasi(z)
    setZoomState(v)
    try { localStorage.setItem(ZOOM_SIMPAN, String(v)) } catch { /* abaikan */ }
  }, [])

  useEffect(() => {
    const el = area.current
    if (!el) return
    const roda = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom(zoomRef.current + (e.deltaY < 0 ? 10 : -10))
    }
    el.addEventListener('wheel', roda, { passive: false })
    return () => el.removeEventListener('wheel', roda)
  }, [area, setZoom])

  return { zoom, setZoom }
}

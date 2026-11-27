import api from './api'

/**
 * Buka tautan luar (mis. berkas pemasang pembaruan) di peramban bawaan.
 * Di aplikasi desktop, WebView Tauri mengabaikan `target="_blank"`, jadi sidecar backend
 * (`POST /api/sistem/buka-tautan`) yang membukanya. Di peramban biasa / server web endpoint itu
 * menjawab 404 → dibuka dengan `window.open`.
 */
export async function bukaTautan(url: string): Promise<void> {
  try {
    await api.post('/sistem/buka-tautan', { url }, { silent: true })
    return
  } catch { /* bukan desktop, atau gagal: pakai peramban */ }
  const w = window.open(url, '_blank', 'noopener,noreferrer')
  if (!w) window.location.href = url
}

/** onClick untuk `<a href target="_blank">`: cegah navigasi bawaan, buka lewat `bukaTautan`. */
export function klikTautanLuar(e: { preventDefault: () => void; currentTarget: { href: string } }) {
  e.preventDefault()
  void bukaTautan(e.currentTarget.href)
}

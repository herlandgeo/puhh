/**
 * Pratinjau & cetak berkas unduhan.
 *
 * `/api/preview?target=...` memanggil endpoint unduhan yang sama, lalu
 * menyajikannya sebagai halaman siap cetak. Tombol unduh berkas asli ada DI
 * DALAM halaman pratinjau itu.
 *
 * Dua kondisi tampilan:
 *  · Browser biasa  → dibuka di tab baru.
 *  · Aplikasi desktop (Tauri) → `window.open` diblokir webview, jadi pratinjau
 *    ditampilkan sebagai lapisan (iframe) di dalam jendela aplikasi. Tanpa ini
 *    tidak ada apa pun yang muncul saat tombol pratinjau ditekan.
 *
 * Halaman pratinjau tidak membawa token (blob/iframe), jadi permintaan unduh
 * dikirim lewat postMessage ke aplikasi; `unduhBerkas` di sini yang menjalankan.
 */
import api from './api'
import toast from 'react-hot-toast'
import { teksProgres } from './progres'

/** Unduh berkas lewat api (JWT ikut) lalu picu simpan dari blob. */
export async function unduhBerkas(path: string) {
  const rel = path.startsWith('/api/') ? path.slice(4) : path
  try {
    const resp  = await api.get(rel, { responseType: 'blob' })
    const cd    = resp.headers?.['content-disposition'] || ''
    const m     = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
    const fname = m ? decodeURIComponent(m[1].trim()) : 'dokumen_sipuhh'
    const url = URL.createObjectURL(resp.data)
    const a   = document.createElement('a')
    a.href = url; a.download = fname; a.click()
    URL.revokeObjectURL(url)
    toast.success(`Berhasil diunduh: ${fname}`)
  } catch { /* toast ditampilkan oleh api.js */ }
}

// Satu pendengar untuk semua pratinjau (tab maupun iframe).
let pendengarAktif = false
function pasangPendengar() {
  if (pendengarAktif) return
  pendengarAktif = true
  window.addEventListener('message', ev => {
    const d = ev.data
    if (d && d.sipuhh === 'unduh' && typeof d.target === 'string'
        && d.target.startsWith('/api/')) {
      unduhBerkas(d.target)
    }
  })
}

/** Lapisan pratinjau di dalam jendela aplikasi (dipakai bila tab baru diblokir). */
function tampilkanDiDalam(url: string, judul = 'Pratinjau') {
  const lama = document.getElementById('sipuhh-pratinjau')
  if (lama) lama.remove()

  const bungkus = document.createElement('div')
  bungkus.id = 'sipuhh-pratinjau'
  bungkus.style.cssText =
    'position:fixed;inset:0;z-index:9999;background:#0b1220cc;display:flex;' +
    'flex-direction:column;backdrop-filter:blur(2px)'

  const bar = document.createElement('div')
  bar.style.cssText =
    'display:flex;gap:8px;align-items:center;background:#1E3A5F;color:#fff;' +
    'padding:8px 12px;font:12px system-ui'
  const judulEl = document.createElement('b')
  judulEl.textContent = judul
  judulEl.style.cssText = 'margin-right:auto;font-weight:600'

  const bikinTombol = (teks: string, aksi: any, hantu = false) => {
    const b = document.createElement('button')
    b.textContent = teks
    b.style.cssText = 'font:inherit;padding:5px 12px;border:0;border-radius:6px;cursor:pointer;' +
      (hantu ? 'background:transparent;color:#fff;border:1px solid #ffffff66'
             : 'background:#fff;color:#1E3A5F')
    b.onclick = aksi
    return b
  }

  const bingkai = document.createElement('iframe')
  bingkai.src = url
  bingkai.style.cssText = 'flex:1;border:0;background:#e9eef3;width:100%'

  bar.append(
    judulEl,
    bikinTombol('Cetak', () => {
      try { bingkai.contentWindow!.focus(); bingkai.contentWindow!.print() }
      catch { window.print() }
    }),
    bikinTombol('Tutup', () => bungkus.remove(), true),
  )
  bungkus.append(bar, bingkai)
  document.body.appendChild(bungkus)

  const escTutup = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { bungkus.remove(); window.removeEventListener('keydown', escTutup) }
  }
  window.addEventListener('keydown', escTutup)
  return bungkus
}

/** Buka hasil (blob) di tab baru; kalau diblokir, tampilkan di dalam aplikasi. */
function sajikan(tab: Window | null, url: string, judul: string) {
  if (tab && !tab.closed) {
    try {
      tab.location.href = url
      return
    } catch { /* lanjut ke lapisan dalam aplikasi */ }
  }
  const lain = window.open(url, '_blank')
  if (!lain) tampilkanDiDalam(url, judul)
}

function bukaTabKosong() {
  let tab = null
  try { tab = window.open('', '_blank') } catch { tab = null }
  if (tab) {
    try {
      tab.document.write(
        '<title>Menyiapkan pratinjau…</title>'
        + '<body style="font:14px system-ui;padding:24px;color:#334">'
        + '<b id="p">Menyiapkan pratinjau dokumen…</b><br><small>Berkasnya dibuat ulang seperti '
        + 'saat diunduh, lalu ditampilkan.</small></body>')
    } catch { /* biarkan */ }
  }
  return tab
}

/** Persen unduh juga ditulis di tab pratinjau: pengguna sedang melihat tab itu, bukan aplikasinya. */
const lapor = (tab: Window | null) => (e: { loaded: number; total?: number }) => {
  try {
    const el = tab?.document.getElementById('p')
    if (el) el.textContent = teksProgres('unduh', e.loaded, e.total)
  } catch { /* tab sudah ditutup */ }
}

async function pesanGagal(e: any) {
  const blob = e?.response?.data
  if (blob instanceof Blob) {
    try {
      const txt = JSON.parse(await blob.text())
      if (txt?.error) { toast.error(txt.error); return true }
    } catch { /* toast umum dari api.js */ }
  }
  return false
}

export async function bukaPratinjau(target: any, format = '') {
  pasangPendengar()
  const tab = bukaTabKosong()
  try {
    const path = target.startsWith('/api/') ? target.slice(4) : target
    const resp = await api.get('/preview', {
      params: {
        target: path.startsWith('/') ? `/api${path}` : `/api/${path}`,
        ...(format ? { format } : {}),
      },
      responseType: 'blob',
      noSuccessToast: true,       // pratinjau bukan unduhan
      onDownloadProgress: lapor(tab),
    })
    const tipe = resp.data?.type || 'application/pdf'
    const url  = URL.createObjectURL(new Blob([resp.data], { type: tipe }))
    sajikan(tab, url, 'Pratinjau & Cetak')
    setTimeout(() => URL.revokeObjectURL(url), 300000)
  } catch (e) {
    tab?.close()
    await pesanGagal(e)
  }
}

/** Pratinjau untuk endpoint yang sudah menyajikan halamannya sendiri (mis. BAP). */
export async function bukaPratinjauLangsung(path: string, judul = 'Pratinjau & Cetak') {
  pasangPendengar()
  const tab = bukaTabKosong()
  try {
    const rel  = path.startsWith('/api/') ? path.slice(4) : path
    const resp = await api.get(rel, { responseType: 'blob', noSuccessToast: true, onDownloadProgress: lapor(tab) })
    const tipe = resp.data?.type || 'text/html'
    const url  = URL.createObjectURL(new Blob([resp.data], { type: tipe }))
    sajikan(tab, url, judul)
    setTimeout(() => URL.revokeObjectURL(url), 300000)
  } catch (e) {
    tab?.close()
    await pesanGagal(e)
  }
}

export default bukaPratinjau

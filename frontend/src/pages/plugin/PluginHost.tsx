/**
 * Menjalankan satu plugin aplikasi (paket .puhhplugin) — rute `/plugin/:id`.
 *
 * Halaman plugin dimuat ke iframe `sandbox` TANPA `allow-same-origin` (asal-usul buram: tidak bisa
 * membaca token, cookie, atau localStorage aplikasi) dan server menyisipkan CSP `connect-src 'none'`
 * (plugin tidak bisa memanggil jaringan apa pun). Satu-satunya jalan ke data adalah jembatan di bawah:
 *
 *   plugin → parent.postMessage({puhh:'rpc', id, metode, arg})
 *   induk  → POST /api/plugin-host/{plugin}/{metode} {arg}   (server memeriksa izin + manifest.layanan)
 *   induk  → iframe.postMessage({puhh:'hasil', id, ok, data | error})
 *
 * SDK plugin (`plugins/<id>/src/puhh.ts`) membungkus protokol ini.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, WifiOff } from 'lucide-react'
import api from '../../utils/api'
import LayarMuat from '../../components/LayarMuat'
import { tinggiVh } from '../../utils/tinggi'
import { sisipkanCsp } from '../../utils/htmlAman'
import toast from 'react-hot-toast'

// Tema aplikasi (<html data-theme>) diteruskan ke iframe lewat `color-scheme`, supaya
// prefers-color-scheme di dalam plugin mengikuti tema aplikasi, bukan tema Windows.
const ikutTema = (ubah: () => void) => {
  const o = new MutationObserver(ubah)
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => o.disconnect()
}
const temaApp = () => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')

interface Halaman { manifest: { id: string; nama: string; versi: string }; html: string; offline: boolean }

export default function PluginHost() {
  const { id = '' } = useParams()
  const [hal, setHal] = useState<Halaman | null>(null)
  const [galat, setGalat] = useState('')
  const bingkai = useRef<HTMLIFrameElement>(null)
  const tema = useSyncExternalStore(ikutTema, temaApp)

  useEffect(() => {
    setHal(null); setGalat('')
    api.get<Halaman>(`/plugin-app/${encodeURIComponent(id)}/halaman`, { silent: true })
      .then(r => setHal(r.data))
      .catch(e => setGalat(e.response?.data?.error || 'Plugin tidak dapat dibuka'))
  }, [id])

  useEffect(() => {
    const dengar = async (e: MessageEvent) => {
      const w = bingkai.current?.contentWindow
      if (!w || e.source !== w) return          // hanya dari iframe plugin ini
      const m = e.data
      // pratinjau di tab baru (PDF biner atau HTML). Plugin tak bisa membuka jendela sendiri (sandbox),
      // jadi induk yang membuka; HTML diberi CSP ketat supaya skrip dari isinya tak berjalan.
      if (m?.puhh === 'buka' && (typeof m.base64 === 'string' || typeof m.teks === 'string')) {
        // desktop: WebView tak membuka blob lewat window.open, jadi sidecar yang membuka berkasnya
        // tipe TIDAK diambil dari plugin: biner selalu PDF, teks selalu HTML ber-CSP (blob seasal dengan aplikasi)
        const pdf = typeof m.base64 === 'string'
        const tipe = pdf ? 'application/pdf' : 'text/html'
        const teks = pdf ? '' : sisipkanCsp(String(m.teks))
        if (await api.post('/sistem/buka-berkas', { ...(pdf ? { base64: m.base64 } : { teks }), tipe }, { silent: true }).then(() => true, () => false)) return
        const bagian = pdf
          ? [Uint8Array.from(atob(m.base64), c => c.charCodeAt(0))]
          : [teks]
        const url = URL.createObjectURL(new Blob(bagian, { type: tipe }))
        // pesan dari iframe tak membawa klik pengguna, jadi peramban bisa memblokir pop-up:
        // bila diblokir, pemberitahuan berisi tombol yang membukanya dengan klik
        if (!window.open(url, '_blank')) {
          toast((t) => (
            <span className="flex items-center gap-2">
              Pratinjau siap.
              <button className="btn btn-primary btn-sm" onClick={() => { toast.dismiss(t.id); window.open(url, '_blank') }}>Buka pratinjau</button>
            </span>
          ), { duration: 120_000 })
        }
        setTimeout(() => URL.revokeObjectURL(url), 600_000)
        return
      }
      if (!m || m.puhh !== 'rpc' || typeof m.metode !== 'string' || !/^[a-z]+\.[a-z_]+$/.test(m.metode)) return
      const balas = (isi: Record<string, unknown>) => w.postMessage({ puhh: 'hasil', id: m.id, ...isi }, '*')
      try {
        const { data } = await api.post(`/plugin-host/${encodeURIComponent(id)}/${m.metode}`, { arg: m.arg ?? {} },
          // unduhan berkas plugin ikut menampilkan persen
          { silent: true, progres: /unduh|pdf/.test(String(m.metode)) })
        balas({ ok: true, data: data.data })
      } catch (err) {
        balas({ ok: false, status: err.response?.status ?? 0, error: err.response?.data?.error || 'Tidak dapat menghubungi aplikasi' })
      }
    }
    window.addEventListener('message', dengar)
    return () => window.removeEventListener('message', dengar)
  }, [id])

  if (galat) return (
    <div className="p-4"><div className="card p-4 text-sm space-y-2">
      <b>Plugin tidak dapat dibuka.</b> <div style={{ color: 'var(--c-text2)' }}>{galat}</div>
      <Link to="/plugin" className="btn btn-secondary btn-sm"><ArrowLeft size={13} /> Daftar plugin</Link>
    </div></div>
  )
  if (!hal) return <LayarMuat />
  return (
    <div className="p-2 flex flex-col gap-1">
      {hal.offline && (
        <div className="text-[11px] flex items-center gap-1 px-2" style={{ color: 'var(--c-warning, var(--t-oranye-tx2))' }}>
          <WifiOff size={12} /> Server tidak terjangkau — plugin dibuka dari salinan di perangkat.
        </div>
      )}
      <iframe ref={bingkai} title={hal.manifest.nama} srcDoc={hal.html}
        sandbox="allow-scripts allow-forms allow-modals allow-downloads"
        className="w-full rounded border border-[var(--c-border)]"
        style={{ height: tinggiVh(110), background: 'var(--c-bg)', colorScheme: tema }} />
    </div>
  )
}

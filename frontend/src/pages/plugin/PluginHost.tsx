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
import { useEffect, useRef, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, WifiOff } from 'lucide-react'
import api from '../../utils/api'
import LayarMuat from '../../components/LayarMuat'
import { tinggiVh } from '../../utils/tinggi'

interface Halaman { manifest: { id: string; nama: string; versi: string }; html: string; offline: boolean }

export default function PluginHost() {
  const { id = '' } = useParams()
  const [hal, setHal] = useState<Halaman | null>(null)
  const [galat, setGalat] = useState('')
  const bingkai = useRef<HTMLIFrameElement>(null)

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
      if (!m || m.puhh !== 'rpc' || typeof m.metode !== 'string' || !/^[a-z]+\.[a-z_]+$/.test(m.metode)) return
      const balas = (isi: Record<string, unknown>) => w.postMessage({ puhh: 'hasil', id: m.id, ...isi }, '*')
      try {
        const { data } = await api.post(`/plugin-host/${encodeURIComponent(id)}/${m.metode}`, { arg: m.arg ?? {} }, { silent: true })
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
        <div className="text-[11px] flex items-center gap-1 px-2" style={{ color: 'var(--c-warning, #b45309)' }}>
          <WifiOff size={12} /> Server tidak terjangkau — plugin dibuka dari salinan di perangkat.
        </div>
      )}
      <iframe ref={bingkai} title={hal.manifest.nama} srcDoc={hal.html}
        sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups"
        className="w-full rounded border border-[var(--c-border)]"
        style={{ height: tinggiVh(110), background: '#fff' }} />
    </div>
  )
}

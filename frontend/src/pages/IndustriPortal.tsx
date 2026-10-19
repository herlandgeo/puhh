/**
 * Portal Industri - kerangka bergaya Microsoft Word: bar judul biru, tab pita,
 * badan pita bergrup, area kerja abu-abu berisi lembar putih (bisa di-zoom),
 * dan bar status. Tab portal = tab pita; isi tab tampil di atas lembar.
 *
 * Isi tiap tab ada di berkas sendiri di pages/industri/. Dulu seluruhnya satu
 * berkas 2.700 baris; dipecah supaya orang kedua bisa mengerjakan satu tab
 * tanpa membaca semuanya, dan tiap tab terunduh hanya saat dibuka.
 */
import { useState, useEffect, useRef, lazy, Suspense, type ReactNode } from 'react'
import { useAuth } from '../hooks/useAuth'
import api from '../utils/api'
import { LogOut, Package, Layers, FileSpreadsheet, TrendingUp, FileText, Hammer, Warehouse, ShoppingCart,
         MapPin, Printer, RefreshCw, Search, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react'
import { TpkCtx, TPK_SIMPAN, namaTpk, Loading } from './industri/kerangka'
import CariPerintah from '../components/CariPerintah'
import BarStatus, { StatusProvider } from '../components/BarStatus'
import type { Rec } from '../types/data'

const TabMonitoring  = lazy(() => import('./industri/TabMonitoring'))
const TabKayuMasuk   = lazy(() => import('./industri/TabKayuMasuk'))
const TabProduksi    = lazy(() => import('./industri/TabProduksi'))
const TabPenjualan   = lazy(() => import('./industri/TabPenjualan'))
const TabRekap       = lazy(() => import('./industri/TabRekap'))
const TabDKDS        = lazy(() => import('./industri/TabDKDS'))
const TabLMKB        = lazy(() => import('./industri/TabLMKB'))
const TabBAPIndustri = lazy(() => import('./industri/TabBAPIndustri'))
const TabTrend       = lazy(() => import('./industri/TabTrend'))

// Satu daftar tab dipakai bersama tab pita dan pencarian perintah Ctrl+K,
// supaya namanya tidak berbeda di dua tempat.
const TAB_PORTAL: [string, string, LucideIcon][] = [
  ['ringkasan', 'Monitoring', Layers],
  ['kayu', 'Kayu Masuk', Package],
  ['produksi', 'Produksi', Hammer],
  ['penjualan', 'Penjualan', ShoppingCart],
  ['rekap', 'Rekap', Warehouse],
  ['dkds', 'DKDS Olahan', FileText],
  ['lmkb', 'LMKB', FileSpreadsheet],
  ['bap', 'BAP Olahan', FileText],
  ['trend', 'Trend', TrendingUp],
]

const ZOOM_SIMPAN = 'sipuhh_portal_zoom'
const ZOOM_MIN = 50
const ZOOM_MAX = 200

/** Satu kelompok di badan pita, berlabel di bawahnya (seperti grup pita Word). */
function Grup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="wd-grup" role="group" aria-label={label}>
      <div className="wd-isi">{children}</div>
      <div className="wd-label">{label}</div>
    </div>
  )
}

function Tombol({ ikon: Ikon, teks, aksi, nonaktif, judul }: {
  ikon: LucideIcon; teks: string; aksi: () => void; nonaktif?: boolean; judul?: string
}) {
  return (
    <button type="button" className="wd-tombol" onClick={aksi} disabled={nonaktif} title={judul || teks.replace('\n', ' ')}>
      <Ikon size={22} />
      <span style={{ whiteSpace: 'pre-line' }}>{teks}</span>
    </button>
  )
}

export default function IndustriPortal() {
  const { user, logout } = useAuth()
  const [tab, setTab] = useState('ringkasan')
  const [muat, setMuat] = useState(0)          // naik = isi tab dipasang ulang (Muat ulang)
  const [menuFile, setMenuFile] = useState(false)
  const [zoom, setZoomState] = useState(() => {
    try { return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(localStorage.getItem(ZOOM_SIMPAN)) || 100)) } catch { return 100 }
  })
  const setZoom = (z: number) => {
    const v = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z)))
    setZoomState(v)
    try { localStorage.setItem(ZOOM_SIMPAN, String(v)) } catch { /* abaikan */ }
  }
  const [tpk, setTpkState] = useState(() => {
    try { return localStorage.getItem(TPK_SIMPAN) || '' } catch { return '' }
  })
  const [daftarTpk, setDaftarTpk] = useState<Rec[]>([])
  useEffect(() => {
    api.get('/industri/tpk-list').then(r => setDaftarTpk(r.data || [])).catch(() => {})
  }, [])
  const setTpk = (v: string) => {
    setTpkState(v)
    try { localStorage.setItem(TPK_SIMPAN, v) } catch { /* abaikan */ }
  }

  // Ctrl + roda tetikus = zoom lembar, seperti di Word
  const kerjaRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  useEffect(() => {
    const el = kerjaRef.current
    if (!el) return
    const roda = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom(zoomRef.current + (e.deltaY < 0 ? 10 : -10))
    }
    el.addEventListener('wheel', roda, { passive: false })
    return () => el.removeEventListener('wheel', roda)
  }, [])

  // menu File ditutup bila klik di luarnya
  useEffect(() => {
    if (!menuFile) return
    const tutup = () => setMenuFile(false)
    window.addEventListener('mousedown', tutup)
    return () => window.removeEventListener('mousedown', tutup)
  }, [menuFile])

  const perintah = TAB_PORTAL.map(([key, label, Icon]) => ({
    kunci: key, label, jalur: 'Portal Industri', ikon: Icon, jalan: () => setTab(key),
  })).concat([{ kunci: 'keluar', label: 'Keluar', jalur: 'Akun', ikon: LogOut, jalan: logout }])

  const namaTab = TAB_PORTAL.find(t => t[0] === tab)?.[1] || 'Portal Industri'

  return (
    <StatusProvider>
    <div className="wd-root" style={{ paddingBottom: 24 }}>
      <CariPerintah daftar={perintah} />
      <div className="wd-status">
        <BarStatus layar={namaTab} kanan={
          <span className="wd-zoom" title="Ctrl + roda tetikus juga mengubah zoom">
            <button type="button" onClick={() => setZoom(zoom - 10)} aria-label="Perkecil">−</button>
            <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={10} value={zoom} aria-label="Zoom"
              onChange={e => setZoom(Number(e.target.value))} />
            <button type="button" onClick={() => setZoom(zoom + 10)} aria-label="Perbesar">+</button>
            <button type="button" style={{ width: 'auto', padding: '0 5px' }} onClick={() => setZoom(100)}>{zoom}%</button>
          </span>
        } />
      </div>

      {/* Bar judul biru */}
      <header className="wd-judul">
        <img src="/puhh-logo.png" alt="" />
        <span className="wd-nama">PUHH&amp;IN v.3 — Portal Industri · {user?.nama || 'IUI PT. ITCI Kartika Utama'}</span>
        <button type="button" onClick={logout} title="Keluar"><LogOut size={13} /> Keluar</button>
      </header>

      {/* Tab pita: File + tab portal */}
      <nav className="wd-tab" role="tablist" aria-label="Portal Industri">
        <div style={{ position: 'relative' }} onMouseDown={e => e.stopPropagation()}>
          <button type="button" className="wd-file" onClick={() => setMenuFile(m => !m)}>File</button>
          {menuFile && (
            <div className="wd-menu">
              <button type="button" onClick={() => { setMenuFile(false); window.print() }}><Printer size={14} /> Cetak halaman</button>
              <button type="button" onClick={() => { setMenuFile(false); setMuat(n => n + 1) }}><RefreshCw size={14} /> Muat ulang data</button>
              <button type="button" onClick={logout}><LogOut size={14} /> Keluar</button>
            </div>
          )}
        </div>
        {TAB_PORTAL.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>

      {/* Badan pita */}
      <section className="wd-pita" aria-label="Perintah">
        <Grup label="Lokasi">
          <MapPin size={16} style={{ color: 'var(--c-accent)' }} />
          <select className="input" style={{ width: 200, fontSize: 12 }} value={tpk}
            onChange={e => setTpk(e.target.value)} title="Tampilkan data untuk TPK tertentu">
            <option value="">Semua TPK</option>
            {daftarTpk.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
        </Grup>
        <Grup label="Dokumen">
          <Tombol ikon={RefreshCw} teks={'Muat\nulang'} aksi={() => setMuat(n => n + 1)} />
          <Tombol ikon={Printer} teks="Cetak" aksi={() => window.print()} judul="Cetak halaman yang sedang dibuka" />
        </Grup>
        <Grup label="Tampilan">
          <Tombol ikon={ZoomIn} teks="Perbesar" aksi={() => setZoom(zoom + 10)} nonaktif={zoom >= ZOOM_MAX} />
          <Tombol ikon={ZoomOut} teks="Perkecil" aksi={() => setZoom(zoom - 10)} nonaktif={zoom <= ZOOM_MIN} />
        </Grup>
        <Grup label="Perintah">
          <Tombol ikon={Search} teks={'Cari\nperintah'} aksi={() => window.dispatchEvent(new Event('puhh:cari-perintah'))} judul="Cari perintah (Ctrl+K)" />
        </Grup>
      </section>

      {/* Area kerja abu-abu + lembar */}
      <TpkCtx.Provider value={{ tpk, daftar: daftarTpk }}>
      <div className="wd-kerja" ref={kerjaRef}>
        <div className="wd-kertas" role="tabpanel" style={{ zoom: zoom / 100 }}>
          {tpk && (
            <div className="mb-3 rounded px-3 py-2 text-xs flex items-center gap-2"
              style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', color: '#0369a1' }}>
              <MapPin size={13} />
              Menampilkan data <b>{namaTpk(daftarTpk, tpk)}</b> saja.
              <button className="ml-auto underline" onClick={() => setTpk('')}>Tampilkan semua TPK</button>
            </div>
          )}
          {/* key: isi dipasang ulang saat TPK diganti / Muat ulang supaya tak ada angka lama tertinggal */}
          <div key={`${tpk || 'semua'}-${muat}`} className="space-y-3">
            <Suspense fallback={<Loading />}>
            {tab === 'ringkasan' && <TabMonitoring />}
            {tab === 'kayu' && <TabKayuMasuk />}
            {tab === 'produksi' && <TabProduksi />}
            {tab === 'penjualan' && <TabPenjualan />}
            {tab === 'rekap' && <TabRekap />}
            {tab === 'dkds' && <TabDKDS />}
            {tab === 'lmkb' && <TabLMKB />}
            {tab === 'bap' && <TabBAPIndustri />}
            {tab === 'trend' && <TabTrend />}
            </Suspense>
          </div>
        </div>
      </div>
      </TpkCtx.Provider>
    </div>
    </StatusProvider>
  )
}

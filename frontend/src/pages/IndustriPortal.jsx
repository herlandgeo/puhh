/**
 * Portal Industri - kerangka: kepala, pilihan TPK, dan tab.
 *
 * Isi tiap tab ada di berkas sendiri di pages/industri/. Dulu seluruhnya satu
 * berkas 2.700 baris; dipecah supaya orang kedua bisa mengerjakan satu tab
 * tanpa membaca semuanya, dan tiap tab terunduh hanya saat dibuka.
 */
import { useState, useEffect, lazy, Suspense } from 'react'
import { useAuth } from '../hooks/useAuth.jsx'
import api from '../utils/api'
import { LogOut, Factory, Package, Layers, FileSpreadsheet, TrendingUp,
         FileText, Hammer, Warehouse, ShoppingCart, MapPin } from 'lucide-react'
import { TpkCtx, TPK_SIMPAN, namaTpk, Loading } from './industri/kerangka'
import CariPerintah from '../components/CariPerintah'
import BarStatus, { StatusProvider } from '../components/BarStatus'

const TabMonitoring  = lazy(() => import('./industri/TabMonitoring'))
const TabKayuMasuk   = lazy(() => import('./industri/TabKayuMasuk'))
const TabProduksi    = lazy(() => import('./industri/TabProduksi'))
const TabPenjualan   = lazy(() => import('./industri/TabPenjualan'))
const TabRekap       = lazy(() => import('./industri/TabRekap'))
const TabDKDS        = lazy(() => import('./industri/TabDKDS'))
const TabLMKB        = lazy(() => import('./industri/TabLMKB'))
const TabBAPIndustri = lazy(() => import('./industri/TabBAPIndustri'))
const TabTrend       = lazy(() => import('./industri/TabTrend'))

// Satu daftar tab dipakai bersama tombol tab dan pencarian perintah Ctrl+K,
// supaya namanya tidak berbeda di dua tempat.
const TAB_PORTAL = [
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

export default function IndustriPortal() {
  const { user, logout } = useAuth()
  const [tab, setTab] = useState('ringkasan')
  const [tpk, setTpkState] = useState(() => {
    try { return localStorage.getItem(TPK_SIMPAN) || '' } catch { return '' }
  })
  const [daftarTpk, setDaftarTpk] = useState([])
  useEffect(() => {
    api.get('/industri/tpk-list').then(r => setDaftarTpk(r.data || [])).catch(() => {})
  }, [])
  const setTpk = (v) => {
    setTpkState(v)
    try { localStorage.setItem(TPK_SIMPAN, v) } catch { /* abaikan */ }
  }

  const perintah = TAB_PORTAL.map(([key, label, Icon]) => ({
    kunci: key, label, jalur: 'Portal Industri', ikon: Icon, jalan: () => setTab(key),
  })).concat([{ kunci: 'keluar', label: 'Keluar', jalur: 'Akun', ikon: LogOut, jalan: logout }])

  return (
    <StatusProvider>
    <div className="min-h-screen" style={{ background: 'var(--c-bg)', paddingBottom: 24 }}>
      <CariPerintah daftar={perintah} />
      <BarStatus />
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-3"
        style={{ background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)' }}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{ background: 'var(--c-accent)', color: '#fff' }}>
            <Factory size={20} />
          </div>
          <div>
            <div className="font-display font-bold text-sm" style={{ color: 'var(--c-text)' }}>
              Portal Industri
            </div>
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
              {user?.nama || 'IUI PT. ITCI Kartika Utama'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <MapPin size={15} style={{ color: 'var(--c-accent)' }} />
          <select className="input text-sm" style={{ width: 200 }} value={tpk}
            onChange={e => setTpk(e.target.value)} title="Tampilkan data untuk TPK tertentu">
            <option value="">Semua TPK</option>
            {daftarTpk.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
          <button className="btn btn-secondary btn-sm" onClick={logout}>
            <LogOut size={14} /> Keluar
          </button>
        </div>
      </header>

      {/* Tabs */}
      <div className="flex gap-1 p-1 mx-4 mt-4 rounded-xl w-fit"
        style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
        {TAB_PORTAL.map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all flex items-center gap-1.5"
            style={{
              background: tab === key ? 'var(--c-surface)' : 'transparent',
              color: tab === key ? 'var(--c-accent)' : 'var(--c-text2)',
              boxShadow: tab === key ? 'var(--shadow-sm)' : 'none',
            }}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      <TpkCtx.Provider value={{ tpk, daftar: daftarTpk }}>
      {tpk && (
        <div className="mx-4 mt-3 rounded-lg px-3 py-2 text-xs flex items-center gap-2"
          style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', color: '#0369a1' }}>
          <MapPin size={13} />
          Menampilkan data <b>{namaTpk(daftarTpk, tpk)}</b> saja.
          <button className="ml-auto underline" onClick={() => setTpk('')}>Tampilkan semua TPK</button>
        </div>
      )}
      {/* key: tab dipasang ulang saat TPK diganti supaya tak ada angka lama tertinggal */}
      <main key={tpk || 'semua'} className="p-4 space-y-4">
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
      </main>
      </TpkCtx.Provider>
    </div>
    </StatusProvider>
  )
}

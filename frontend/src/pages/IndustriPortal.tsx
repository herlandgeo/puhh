/**
 * Portal Industri - kerangka: kepala, pilihan TPK, dan tab.
 *
 * Isi tiap tab ada di berkas sendiri di pages/industri/. Dulu seluruhnya satu
 * berkas 2.700 baris; dipecah supaya orang kedua bisa mengerjakan satu tab
 * tanpa membaca semuanya, dan tiap tab terunduh hanya saat dibuka.
 */
import { useState, useEffect, lazy, Suspense } from 'react'
import { useAuth } from '../hooks/useAuth'
import api from '../utils/api'
import { LogOut, Factory, Package, Layers, FileSpreadsheet, TrendingUp,
         FileText, Hammer, Warehouse, ShoppingCart, MapPin, type LucideIcon } from 'lucide-react'
import { TpkCtx, TPK_SIMPAN, namaTpk, Loading } from './industri/kerangka'
import CariPerintah from '../components/CariPerintah'
import BarStatus, { StatusProvider } from '../components/BarStatus'
import { GrupPita, TombolBesar } from '../components/PitaPerintah'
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

// Satu daftar tab dipakai bersama tombol tab dan pencarian perintah Ctrl+K,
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

export default function IndustriPortal() {
  const { user, logout } = useAuth()
  const [tab, setTab] = useState('ringkasan')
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

  const perintah = TAB_PORTAL.map(([key, label, Icon]) => ({
    kunci: key, label, jalur: 'Portal Industri', ikon: Icon, jalan: () => setTab(key),
  })).concat([{ kunci: 'keluar', label: 'Keluar', jalur: 'Akun', ikon: LogOut, jalan: logout }])

  return (
    <StatusProvider>
    <div className="min-h-screen" style={{ background: 'var(--c-bg)', paddingBottom: 24 }}>
      <CariPerintah daftar={perintah} />
      <BarStatus />
      {/* Bar judul — sama dengan kerangka aplikasi utama */}
      <header className="flex items-center gap-2 px-3"
        style={{ height: 36, background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)' }}>
        <img src="/puhh-logo.png" alt="" style={{ width: 20, height: 20 }} />
        <b style={{ fontSize: 12.5, color: 'var(--c-text)' }}>PUHH&amp;IN v.3</b>
        <span style={{ fontSize: 12, color: 'var(--c-text3)' }}>›</span>
        <span className="flex items-center gap-1.5" style={{ fontSize: 12, color: 'var(--c-text)' }}>
          <Factory size={13} style={{ color: 'var(--c-accent)' }} /> Portal Industri
        </span>
        <span className="hidden sm:inline" style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>
          · {user?.nama || 'IUI PT. ITCI Kartika Utama'}
        </span>
        <div className="flex-1" />
        <MapPin size={13} style={{ color: 'var(--c-accent)' }} />
        <select className="input" style={{ width: 190, padding: '2px 6px', fontSize: 12 }} value={tpk}
          onChange={e => setTpk(e.target.value)} title="Tampilkan data untuk TPK tertentu">
          <option value="">Semua TPK</option>
          {daftarTpk.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
        </select>
        <button className="ta-alat" onClick={logout} title="Keluar">
          <LogOut size={13} /> <span>Keluar</span>
        </button>
      </header>

      {/* Pita: tab portal sebagai tombol besar, gaya Word / ArcGIS Pro */}
      <div style={{ background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)',
                    padding: '6px 4px 0', display: 'flex', overflowX: 'auto' }}>
        <GrupPita akhir grup={{
          label: 'Portal Industri',
          render: (
            <div style={{ display: 'flex', gap: 2 }}>
              {TAB_PORTAL.map(([key, label, Icon]) => (
                <TombolBesar key={key} ikon={Icon} teks={label} aktif={tab === key} aksi={() => setTab(key)} />
              ))}
            </div>
          ),
        }} />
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
      <main key={tpk || 'semua'} className="p-3 space-y-3">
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

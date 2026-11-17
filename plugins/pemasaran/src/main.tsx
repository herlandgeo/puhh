/**
 * Plugin "Pemasaran" — dibangun jadi `plugins/paket/pemasaran-<versi>.puhhplugin` oleh `build.mjs`.
 *
 * Susunan (clean architecture, arah ketergantungan ke dalam):
 *   views/ & ui.tsx  →  api.ts  →  puhh.ts (SDK)
 *   domain/pemasaran.ts  (murni: tipe, validasi, format; tanpa React/SDK, diuji)
 */
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { panggil } from './puhh'
import DashboardView from './views/DashboardView'
import KontrakView from './views/KontrakView'
import RealisasiView from './views/RealisasiView'
import LaporanView from './views/LaporanView'
import PengajuanView from './views/PengajuanView'
import StokView from './views/StokView'
import { DIAMETER_MIN } from './domain/pemasaran'

type Tab = 'dashboard' | 'stok' | 'kontrak' | 'realisasi' | 'laporan' | 'pengajuan'
const TAB: { kunci: Tab; label: string }[] = [
  { kunci: 'dashboard', label: 'Dashboard' },
  { kunci: 'stok', label: `Stok ≥ ${DIAMETER_MIN} cm` },
  { kunci: 'kontrak', label: 'Pembeli & Kontrak' },
  { kunci: 'realisasi', label: 'Realisasi & Rencana' },
  { kunci: 'laporan', label: 'Laporan' },
  { kunci: 'pengajuan', label: 'Pengajuan saya' },
]

function App() {
  const [tab, setTab] = useState<Tab>('dashboard')
  const [nama, setNama] = useState<string | null>(null)

  useEffect(() => {
    panggil<{ nama: string | null }>('info.pengguna').then(p => setNama(p.nama)).catch(() => setNama(null))
  }, [])

  return (
    <div className="hal">
      <header className="kepala">
        <div>
          <div className="judul">Pemasaran</div>
          <div className="redup">Stok kayu, buyers & kontrak, serta informasi penjualan{nama ? ` · ${nama}` : ''}</div>
        </div>
        <div className="aturan-persetujuan">Input kontrak & harga menunggu persetujuan.</div>
      </header>
      <nav className="tab" role="tablist">
        {TAB.map(t => (
          <button key={t.kunci} role="tab" aria-selected={tab === t.kunci} className={tab === t.kunci ? 'aktif' : ''} onClick={() => setTab(t.kunci)}>
            {t.label}
          </button>
        ))}
      </nav>
      {tab === 'dashboard' && <DashboardView />}
      {tab === 'stok' && <StokView />}
      {tab === 'kontrak' && <KontrakView />}
      {tab === 'realisasi' && <RealisasiView />}
      {tab === 'laporan' && <LaporanView />}
      {tab === 'pengajuan' && <PengajuanView />}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

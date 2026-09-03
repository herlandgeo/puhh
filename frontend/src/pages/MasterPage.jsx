import { useState } from 'react'
import { Layers, TreePine, Building2, Users, Truck, FileText, Receipt, MapPin, CalendarDays } from 'lucide-react'
import { useAuth } from '../hooks/useAuth.jsx'
import { TabBlok } from './master/TabBlok'
import { TabRencanaOp } from './master/TabRencanaOp'
import { TabBatasPetak } from './master/TabBatasPetak'
import { TabJenis } from './master/TabJenis'
import { TabTarif } from './master/TabTarif'
import { TabLuasPetak } from './master/TabLuasPetak'
import { TabPembeli } from './master/TabPembeli'
import { TabTPK } from './master/TabTPK'
import { TabTPn } from './master/TabTPn'
import { TabKontraktor } from './master/TabKontraktor'
import { TabPetugas } from './master/TabPetugas'
import { TabTemplate } from './master/TabTemplate'

const TABS = [
  { id:'blok',       label:'Blok RKT',        icon:Layers },
  { id:'jenis',      label:'Jenis Kayu',       icon:TreePine },
  { id:'tarif',      label:'Tarif PSDH/DR',    icon:Receipt },
  { id:'luaspetak',  label:'Luas Petak',       icon:Layers },
  { id:'batespetak', label:'Batas Petak (GeoJSON)', icon:MapPin },
  { id:'rencanaop',  label:'Rencana Operasional', icon:CalendarDays },
  { id:'pembeli',    label:'Pembeli',          icon:Users },
  { id:'tpk',        label:'TPK',              icon:Building2 },
  { id:'tpn',        label:'TPn',              icon:MapPin },
  { id:'kontraktor', label:'Kontraktor',       icon:Truck },
  { id:'petugas',    label:'Pimpinan & Petugas', icon:Users },
  { id:'template',   label:'Template Laporan', icon:FileText, minRole:'superadmin' },
]
export default function MasterPage() {
  const { hasRole } = useAuth()
  const [tab, setTab] = useState('blok')
  const visibleTabs = TABS.filter(t => !t.minRole || hasRole(t.minRole))
  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide" style={{ color:'var(--c-text)' }}>MASTER DATA</h1>
        <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Kelola data referensi sistem</p>
      </div>
      <div className="flex flex-col md:flex-row gap-4 items-start">
        {/* Rail vertikal kiri */}
        <div className="card p-2 w-full md:w-56 shrink-0 flex md:flex-col gap-0.5 overflow-x-auto md:overflow-visible md:sticky md:top-[74px]">
          {visibleTabs.map(t => {
            const active = tab === t.id
            return (
              <button key={t.id} onClick={() => setTab(t.id)}
                className="flex items-center gap-2.5 rounded-lg text-sm font-medium transition-colors shrink-0"
                style={{
                  padding: '9px 12px', textAlign: 'left', whiteSpace: 'nowrap',
                  color: active ? 'var(--c-side-active-text)' : 'var(--c-text2)',
                  background: active ? 'var(--c-side-active)' : 'transparent',
                  fontWeight: active ? 600 : 500,
                }}
                onMouseEnter={e => { if (!active) e.currentTarget.style.background = 'var(--c-side-hover)' }}
                onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
                <t.icon size={15} style={{ flexShrink: 0 }} /> {t.label}
              </button>
            )
          })}
        </div>

        {/* Konten kanan */}
        <div className="flex-1 min-w-0 w-full">
          {tab === 'blok'       && <TabBlok />}
          {tab === 'jenis'      && <TabJenis />}
          {tab === 'tarif'      && <TabTarif />}
          {tab === 'luaspetak'  && <TabLuasPetak />}
          {tab === 'batespetak' && <TabBatasPetak />}
          {tab === 'rencanaop'  && <TabRencanaOp />}
          {tab === 'pembeli'    && <TabPembeli />}
          {tab === 'tpk'        && <TabTPK />}
          {tab === 'tpn'        && <TabTPn />}
          {tab === 'kontraktor' && <TabKontraktor />}
          {tab === 'petugas'    && <TabPetugas />}
          {tab === 'template'   && <TabTemplate />}
        </div>
      </div>
    </div>
  )
}

// ── BLOK RKT ────────────────────────────────────────────

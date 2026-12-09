import { useTabUrl } from '../hooks/useTabUrl'
import { Layers, TreePine, Building2, Users, Truck, FileText, Receipt, MapPin, CalendarDays, FileBadge, ShieldCheck, Network } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import { usePanelSamping, GrupPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { TabBlok } from './master/TabBlok'
import { TabRencanaOp } from './master/TabRencanaOp'
import { TabBatasPetak } from './master/TabBatasPetak'
import { TabJenis } from './master/TabJenis'
import { TabTarif } from './master/TabTarif'
import { TabLuasPetak } from './master/TabLuasPetak'
import { TabTPK } from './master/TabTPK'
import { TabTPn } from './master/TabTPn'
import { TabKontraktor } from './master/TabKontraktor'
import { TabDokumenIso } from './master/TabDokumenIso'
import { TabPetugas } from './master/TabPetugas'
import { TabTemplate } from './master/TabTemplate'
import { TabAlurPersetujuan } from './master/TabAlurPersetujuan'
import { TabBagian } from './master/TabBagian'

const TABS = [
  { id:'blok',       label:'Blok RKT',        icon:Layers },
  { id:'jenis',      label:'Jenis Kayu',       icon:TreePine },
  { id:'tarif',      label:'Tarif PSDH/DR',    icon:Receipt },
  { id:'luaspetak',  label:'Luas Petak',       icon:Layers },
  { id:'batespetak', label:'Batas Petak (GeoJSON)', icon:MapPin },
  { id:'rencanaop',  label:'Rencana Operasional', icon:CalendarDays },
  { id:'tpk',        label:'TPK',              icon:Building2 },
  { id:'tpn',        label:'TPn',              icon:MapPin },
  { id:'kontraktor', label:'Kontraktor',       icon:Truck },
  { id:'dokiso',     label:'Dokumen ISO',      icon:FileBadge },
  { id:'petugas',    label:'Pimpinan & Petugas', icon:Users },
  { id:'bagian',     label:'Bagian',           icon:Network, minRole:'superadmin' },
  { id:'template',   label:'Template Laporan', icon:FileText, minRole:'superadmin' },
  { id:'persetujuan', label:'Alur Persetujuan', icon:ShieldCheck, minRole:'superadmin' },
]
export default function MasterPage() {
  const { hasRole } = useAuth()
  const [tab, setTab] = useTabUrl('blok', ['blok','jenis','tarif','luaspetak','batespetak','rencanaop','tpk','tpn','kontraktor','dokiso','petugas','bagian','template','persetujuan'])
  const visibleTabs = TABS.filter(t => !t.minRole || hasRole(t.minRole))
  const aktif = visibleTabs.find(t => t.id === tab)

  // Daftar master tampil di panel kiri seperti katalog ArcGIS Pro.
  usePanelSamping(
    <GrupPanel label="Katalog master">
      {visibleTabs.map(t => {
        const pilih = tab === t.id
        return (
          <button key={t.id} onClick={() => setTab(t.id)}
            style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '4px 6px', borderRadius: 4,
                     fontSize: 12, textAlign: 'left', whiteSpace: 'nowrap',
                     color: pilih ? 'var(--c-side-active-text)' : 'var(--c-text)',
                     background: pilih ? 'var(--c-side-active)' : 'transparent', fontWeight: pilih ? 600 : 400 }}>
            <t.icon size={13} style={{ color: 'var(--c-accent2)', flexShrink: 0 }} /> {t.label}
          </button>
        )
      })}
    </GrupPanel>,
    [tab, visibleTabs.length])

  useStatusHalaman(`Master data · ${aktif?.label || ''}`, [aktif])

  return (
    <div className="page-enter space-y-3">
      <div className="flex flex-col gap-3 items-start">
        {/* Daftar master di layar sempit (panel kiri tersembunyi) */}
        <select className="input md:hidden" value={tab} onChange={e => setTab(e.target.value)}>
          {visibleTabs.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>

        {/* Konten kanan */}
        <div className="flex-1 min-w-0 w-full">
          {tab === 'blok'       && <TabBlok />}
          {tab === 'jenis'      && <TabJenis />}
          {tab === 'tarif'      && <TabTarif />}
          {tab === 'luaspetak'  && <TabLuasPetak />}
          {tab === 'batespetak' && <TabBatasPetak />}
          {tab === 'rencanaop'  && <TabRencanaOp />}
          {tab === 'tpk'        && <TabTPK />}
          {tab === 'tpn'        && <TabTPn />}
          {tab === 'kontraktor' && <TabKontraktor />}
          {tab === 'dokiso' && <TabDokumenIso />}
          {tab === 'petugas'    && <TabPetugas />}
          {tab === 'bagian' && hasRole('superadmin') && <TabBagian />}
          {tab === 'template'   && <TabTemplate />}
          {tab === 'persetujuan' && hasRole('superadmin') && <TabAlurPersetujuan />}
        </div>
      </div>
    </div>
  )
}

// ── BLOK RKT ────────────────────────────────────────────

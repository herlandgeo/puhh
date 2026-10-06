import { useState } from 'react'
import { Download, FileText, ClipboardList, Receipt, Mail, BarChart2, Layers, Target, FileBarChart, Wallet, CalendarDays } from 'lucide-react'
/* 10 laporan dikelompokkan menurut PERUNTUKANNYA, bukan urutan pembuatan:
   - wajib   : dokumen yang dikirim/dilaporkan ke instansi
   - internal: rekap untuk kebutuhan manajemen sendiri
   - lain    : penunjang & pengiriman  */
import { TabLMKB } from './laporan/TabLMKB'
import { TabRekapPenjualan } from './laporan/TabRekapPenjualan'
import { TabNominal } from './laporan/TabNominal'
import { TabRekapBulanan } from './laporan/TabRekapBulanan'
import { TabBAP } from './laporan/TabBAP'
import { TabPSDH } from './laporan/TabPSDH'
import { TabKirimEmail } from './laporan/TabKirimEmail'
import { TabSIPASHUT } from './laporan/TabSipashut'
import { TabStapelMeter } from './laporan/TabStapelMeter'
import { TabSasaranMutu } from './laporan/TabSasaranMutu'
import { TabHarian } from './laporan/TabHarian'

const TAB_GROUPS = [
  { id:'wajib', title:'Wajib Pemerintah',
    desc:'Dokumen resmi yang dilaporkan ke instansi',
    tabs:[
      { id:'lmkb',     label:'LMKB',     icon: FileText,      desc:'Laporan Mutasi Kayu Bulat per TPK' },
      { id:'sipashut', label:'SIPASHUT', icon: BarChart2,     desc:'Produksi & penjualan kayu bulat' },
      { id:'psdh',     label:'PSDH/DR',  icon: Receipt,       desc:'Hitungan PNBP per jenis & sortimen' },
      { id:'bap',      label:'BAP',      icon: ClipboardList, desc:'Berita Acara Pemeriksaan' },
    ]},
  { id:'internal', title:'Internal',
    desc:'Rekap untuk kebutuhan manajemen',
    tabs:[
      { id:'rekap',         label:'Rekap Penjualan',   icon: Download,    desc:'Rekap per pembeli / SKSHHK' },
      { id:'nominal',       label:'Nominal Penjualan', icon: Wallet,      desc:'Nilai rupiah penjualan' },
      { id:'rekap_bulanan', label:'Rekap Bulanan',     icon: FileBarChart,desc:'Penjualan & stok, 11 sheet' },
      { id:'sasaran_mutu',  label:'Sasaran Mutu',      icon: Target,      desc:'Capaian target mutu' },
      { id:'harian',        label:'Kegiatan Harian',   icon: CalendarDays,desc:'Produksi per hari + catatan lapangan' },
    ]},
  { id:'lain', title:'Lainnya',
    desc:'Penunjang & pengiriman dokumen',
    tabs:[
      { id:'stapel', label:'Stapel Meter', icon: Layers, desc:'Laporan kayu stapel' },
      { id:'email',  label:'Kirim Email',  icon: Mail,   desc:'Kirim laporan ke pembeli' },
    ]},
]
const TABS = TAB_GROUPS.flatMap(g => g.tabs)
export default function LaporanPage() {
  const [tab, setTab] = useState('lmkb')

  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide">LAPORAN</h1>
        <p className="text-xs text-[var(--c-text2)]">
          {TABS.length} laporan ·{' '}
          {TAB_GROUPS.map(g => `${g.title} (${g.tabs.length})`).join(' · ')}
        </p>
      </div>

      {/* Tab Nav — dikelompokkan menurut peruntukan */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 border-b border-[var(--c-border)]">
        {TAB_GROUPS.map(g => (
          <div key={g.id} className="flex flex-col">
            <span className="px-1 text-[10px] font-bold uppercase tracking-wider"
              style={{ color:'var(--c-text3)' }} title={g.desc}>{g.title}</span>
            <div className="flex gap-1">
              {g.tabs.map(({id, label, icon:Icon, desc}) => (
                <button key={id} title={desc}
                  className={`flex items-center gap-2 px-3.5 py-2 text-sm font-medium border-b-2 transition-colors
                    ${tab===id
                      ? 'border-amber-400 text-amber-400'
                      : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
                  onClick={() => setTab(id)}
                >
                  <Icon size={14}/> {label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Keterangan laporan aktif */}
      {(() => {
        const g = TAB_GROUPS.find(gr => gr.tabs.some(t => t.id === tab))
        const t = TABS.find(x => x.id === tab)
        if (!g || !t) return null
        return (
          <p className="text-xs -mt-1" style={{ color:'var(--c-text3)' }}>
            <span className="font-semibold" style={{ color:'var(--c-text2)' }}>{g.title}</span>
            {' › '}{t.label} — {t.desc}
          </p>
        )
      })()}

      {tab === 'lmkb'          && <TabLMKB  />}
      {tab === 'rekap'         && <TabRekapPenjualan />}
      {tab === 'nominal'       && <TabNominal />}
      {tab === 'rekap_bulanan' && <TabRekapBulanan />}
      {tab === 'sipashut'      && <TabSIPASHUT />}
      {tab === 'bap'      && <TabBAP   />}
      {tab === 'psdh'         && <TabPSDH  />}
      {tab === 'sasaran_mutu' && <TabSasaranMutu />}
      {tab === 'email'        && <TabKirimEmail />}
      {tab === 'stapel'       && <TabStapelMeter />}
      {tab === 'harian'       && <TabHarian />}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB LMKB
// ════════════════════════════════════════════════════════

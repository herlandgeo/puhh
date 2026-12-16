import { useTabUrl } from '../hooks/useTabUrl'
import { usePitaHalaman, TombolBesar } from '../components/PitaPerintah'
import { useStatusHalaman } from '../components/BarStatus'
import { Download, FileText, ClipboardList, ClipboardCheck, Receipt, Mail, BarChart2, Layers, Target, FileBarChart, Wallet, CalendarDays, TrendingUp } from 'lucide-react'
/* 12 laporan dikelompokkan menurut PERUNTUKANNYA, bukan urutan pembuatan:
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
import { TabBAStokOpname } from './laporan/TabBAStokOpname'
import { TabBASKSHHK } from './laporan/TabBASKSHHK'
import { TabRencanaRealisasi } from './laporan/TabRencanaRealisasi'
import { TabMonevPuhh } from './laporan/TabMonevPuhh'

const TAB_GROUPS = [
  { id:'wajib', title:'Wajib Pemerintah',
    desc:'Dokumen resmi yang dilaporkan ke instansi',
    tabs:[
      { id:'lmkb',     label:'LMKB',     icon: FileText,      desc:'Laporan Mutasi Kayu Bulat per TPK' },
      { id:'sipashut', label:'SIPASHUT', icon: BarChart2,     desc:'Produksi & penjualan kayu bulat' },
      { id:'psdh',     label:'PSDH/DR',  icon: Receipt,       desc:'Hitungan PNBP per jenis & sortimen' },
      { id:'bap',      label:'BAP',      icon: ClipboardList, desc:'Berita Acara Pemeriksaan' },
      { id:'ba_so',    label:'BA Stok Opname', icon: ClipboardCheck, desc:'BA Pemeriksaan Stock Opname (ITCI.FRM.PUH.01.12.00)' },
      { id:'ba_skshhk', label:'BA SKSHHK', icon: ClipboardCheck, desc:'BA Penerbitan & Pemeriksaan SKSHHK + Lampiran (ITCI.FRM.PUH.01.07.00 / 01.08.00)' },
    ]},
  { id:'internal', title:'Internal',
    desc:'Rekap untuk kebutuhan manajemen',
    tabs:[
      { id:'rekap',         label:'Rekap Penjualan',   icon: Download,    desc:'Rekap per pembeli / SKSHHK' },
      { id:'nominal',       label:'Nominal Penjualan', icon: Wallet,      desc:'Nilai rupiah penjualan' },
      { id:'rekap_bulanan', label:'Rekap Bulanan',     icon: FileBarChart,desc:'Penjualan & stok, 11 sheet' },
      { id:'rencana',       label:'Rencana & Realisasi', icon: TrendingUp, desc:'Rencana Operasional per blok/petak dibanding ukur, LHP, jual, stok' },
      { id:'monev',         label:'Monev PUHH',        icon: ClipboardCheck, desc:'Monitoring & Evaluasi PUHH: rencana tebang & pengukuran per petak (ITCI.FRM.PUH.01.11.00)' },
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
  const [tab, setTab] = useTabUrl('lmkb', TABS.map(x => x.id))
  const g = TAB_GROUPS.find(gr => gr.tabs.some(t => t.id === tab))
  const t = TABS.find(x => x.id === tab)

  // Pita: tiap peruntukan laporan jadi satu grup berlabel, gaya Word/ArcGIS Pro.
  usePitaHalaman(TAB_GROUPS.map(gr => ({
    label: gr.title,
    render: (
      <div style={{ display: 'flex', gap: 2 }}>
        {gr.tabs.map(x => (
          <TombolBesar key={x.id} ikon={x.icon} teks={x.label.replace(' ', String.fromCharCode(10))}
            judul={x.desc} aktif={tab === x.id} aksi={() => setTab(x.id)} />
        ))}
      </div>
    ),
  })), [tab])

  useStatusHalaman(g && t ? `${g.title} › ${t.label} — ${t.desc}` : '', [tab])

  return (
    <div className="page-enter space-y-3">
      {/* Judul dokumen aktif, seperti tab dokumen ArcGIS */}
      {g && t && (
        <div className="lap-judul">
          <t.icon size={15} style={{ color: 'var(--c-accent2)' }} />
          <b>{t.label}</b>
          <span>{t.desc}</span>
        </div>
      )}

      {tab === 'lmkb'          && <TabLMKB  />}
      {tab === 'rekap'         && <TabRekapPenjualan />}
      {tab === 'nominal'       && <TabNominal />}
      {tab === 'rekap_bulanan' && <TabRekapBulanan />}
      {tab === 'sipashut'      && <TabSIPASHUT />}
      {tab === 'bap'      && <TabBAP   />}
      {tab === 'psdh'         && <TabPSDH  />}
      {tab === 'sasaran_mutu' && <TabSasaranMutu />}
      {tab === 'rencana'      && <TabRencanaRealisasi />}
      {tab === 'monev'        && <TabMonevPuhh />}
      {tab === 'email'        && <TabKirimEmail />}
      {tab === 'stapel'       && <TabStapelMeter />}
      {tab === 'harian'       && <TabHarian />}
      {tab === 'ba_so'        && <TabBAStokOpname />}
      {tab === 'ba_skshhk'    && <TabBASKSHHK />}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB LMKB
// ════════════════════════════════════════════════════════

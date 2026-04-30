import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, Legend,
  PieChart, Pie, Cell, ComposedChart, Line
} from 'recharts'
import {
  TreePine, ShoppingCart, BarChart2, AlertTriangle,
  TrendingUp, Package, FileCheck, Layers, ArrowRight,
  FileText, Activity, Download, Scissors, AlertCircle,
  RefreshCw, FileSpreadsheet, Truck, ChevronRight,
  Database, ClipboardList, Zap, MapPin, Calendar,
  BarChart as BarChartIcon
} from 'lucide-react'
import api from '../utils/api'

/* ── Formatters ─────────────────────────────────────────── */
const fmt    = (n, d=0) => n == null ? '—' : Number(n).toLocaleString('id-ID', { minimumFractionDigits:d, maximumFractionDigits:d })
const fmtV   = (n)      => n == null ? '—' : Number(n).toLocaleString('id-ID', { minimumFractionDigits:2, maximumFractionDigits:2 })
const fmtDate= (s)      => { if (!s) return '—'; try { return new Date(s).toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}) } catch { return s } }
const fmtDT  = (s)      => { if (!s) return '—'; try { return new Date(s).toLocaleString('id-ID',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}) } catch { return s } }

const BULAN_NAMES = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']

/* ── Color Palette ──────────────────────────────────────── */
const C = {
  teal:   '#0d7a6e', tealL:  '#e8f8f6', tealD: '#0a5c53',
  blue:   '#1a6fc4', blueL:  '#dbeafe',
  amber:  '#d97706', amberL: '#fffbeb',
  green:  '#16a34a', greenL: '#f0fdf4',
  red:    '#dc2626', redL:   '#fef2f2',
  purple: '#7c3aed', purpleL:'#f3e8ff',
  slate:  '#475569',
  orange: '#ea580c', orangeL:'#fff7ed',
  indigo: '#4f46e5', indigoL:'#eef2ff',
}

/* ── Tooltip ────────────────────────────────────────────── */
const TIP = {
  contentStyle:{ background:'#0f172a', border:'1px solid #1e293b', borderRadius:8, fontSize:11, padding:'8px 12px' },
  labelStyle:  { color:'#94a3b8', fontFamily:'monospace', marginBottom:4 },
  itemStyle:   { color:'#e2e8f0', fontSize:11 },
}

/* ── Download helper ────────────────────────────────────── */
async function downloadBlob(url, fallbackName) {
  const res = await api.get(url, { responseType: 'blob' })
  const cd  = res.headers['content-disposition'] || ''
  const fname = cd.split('filename=')[1]?.replace(/"/g,'') || fallbackName
  const a = document.createElement('a')
  a.href = URL.createObjectURL(res.data)
  a.download = fname
  a.click()
  URL.revokeObjectURL(a.href)
}

/* ── KPI Card ──────────────────────────────────────────── */
function KPI({ label, value, sub, color, icon: Icon, onClick, pulse, badge }) {
  return (
    <div onClick={onClick}
      className={`card p-4 flex flex-col gap-2 transition-all duration-200 ${onClick ? 'cursor-pointer hover:shadow-lg hover:-translate-y-0.5' : ''}`}>
      <div className="flex items-start justify-between">
        <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 relative"
          style={{ background: color + '18', color }}>
          <Icon size={17} />
          {pulse && <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full animate-pulse" style={{ background: '#ef4444' }} />}
        </div>
      </div>
      <div>
        <div className="font-bold text-2xl font-mono leading-tight" style={{ color: 'var(--c-text)' }}>{value}</div>
        <div className="text-xs font-semibold mt-0.5" style={{ color: 'var(--c-text2)' }}>{label}</div>
        {sub && <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>{sub}</div>}
      </div>
      {badge && (
        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold w-fit"
          style={{ background: badge.color + '18', color: badge.color, border: `1px solid ${badge.color}40` }}>
          {badge.label}
        </div>
      )}
    </div>
  )
}

/* ── Progress bar ───────────────────────────────────────── */
function ProgressBar({ value, max, color = C.teal, label, sublabel }) {
  const pct = max > 0 ? Math.min(100, Math.round(value / max * 100)) : 0
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span style={{ color: 'var(--c-text2)' }}>{label}</span>
        <span className="font-bold font-mono" style={{ color }}>{pct}%</span>
      </div>
      <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--c-border)' }}>
        <div className="h-full rounded-full transition-all duration-700"
          style={{ width: `${pct}%`, background: `linear-gradient(90deg,${color},${color}bb)` }} />
      </div>
      {sublabel && <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{sublabel}</div>}
    </div>
  )
}

/* ── Pipeline PUHH ──────────────────────────────────────── */
function PipelinePUHH({ summary, navigate }) {
  if (!summary) return null
  const lhc = summary.lhc || {}
  const steps = [
    { label:'LHC / Cruising',  desc:'Inventarisasi Pohon',   icon:TreePine,   color:C.teal,
      route:'/lhc', nilai:fmt(lhc.lhc_total)+' pohon', sub:fmtV(lhc.lhc_volume)+' m³',
      badge:lhc.lhc_belum_lhp>0?{label:`${lhc.lhc_belum_lhp} belum LHP`,color:C.amber}:{label:'Sudah diproses',color:C.green} },
    { label:'LHP Produksi',    desc:'Laporan Hasil Produksi', icon:FileCheck,  color:C.blue,
      route:'/lhp', nilai:fmt(summary.total_batang)+' batang', sub:fmtV(summary.total_volume)+' m³',
      badge:summary.stok_batang>0?{label:`Stok: ${fmt(summary.stok_batang)} btg`,color:C.green}:null },
    { label:'Bucking',         desc:'Pemotongan / Olah',      icon:Scissors,   color:C.orange,
      route:'/lhp', nilai:fmt(summary.dibucking_batang||0)+' batang', sub:'Batang yang dibucking', badge:null },
    { label:'Penjualan',       desc:'SKSHHK / Angkutan',      icon:ShoppingCart, color:C.purple,
      route:'/penjualan', nilai:fmt(summary.penjualan_total?.total_transaksi)+' transaksi',
      sub:fmtV(summary.penjualan_total?.total_volume)+' m³', badge:null },
  ]
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
          Alur Sistem PUHH
        </h2>
        <div className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium"
          style={{ background:C.teal+'15', color:C.teal }}>
          <MapPin size={11}/> PT. ITCI Kartika Utama
        </div>
      </div>
      <div className="flex items-stretch gap-0 overflow-x-auto">
        {steps.map((s, i) => (
          <div key={s.label} className="flex items-stretch flex-1 min-w-0">
            <div onClick={() => navigate(s.route)}
              className="flex-1 rounded-xl p-4 cursor-pointer transition-all hover:shadow-md hover:-translate-y-0.5"
              style={{ background:s.color+'0d', border:`2px solid ${s.color}25` }}>
              <div className="flex items-center gap-2 mb-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background:s.color, color:'#fff' }}>
                  <s.icon size={15}/>
                </div>
                <div>
                  <div className="font-bold text-xs leading-tight" style={{ color:s.color }}>{s.label}</div>
                  <div className="text-xs" style={{ color:'var(--c-text3)' }}>{s.desc}</div>
                </div>
              </div>
              <div className="font-bold text-base font-mono" style={{ color:'var(--c-text)' }}>{s.nilai}</div>
              <div className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{s.sub}</div>
              {s.badge && (
                <div className="mt-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold"
                  style={{ background:s.badge.color+'18', color:s.badge.color, border:`1px solid ${s.badge.color}40` }}>
                  {s.badge.label}
                </div>
              )}
            </div>
            {i < steps.length-1 && (
              <div className="flex items-center px-1.5 flex-shrink-0">
                <ChevronRight size={16} style={{ color:'var(--c-text3)' }}/>
              </div>
            )}
          </div>
        ))}
      </div>
      {lhc.lhc_total > 0 && (
        <div className="mt-4 pt-4 grid grid-cols-2 gap-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <ProgressBar value={lhc.lhc_sudah_lhp||0} max={lhc.lhc_total} color={C.teal}
            label="Progress LHC → LHP"
            sublabel={`${lhc.lhc_sudah_lhp||0} / ${lhc.lhc_total} pohon diproses`}/>
          <ProgressBar value={summary.terjual_batang||0} max={summary.total_batang||0} color={C.purple}
            label="Progress LHP → Penjualan"
            sublabel={`${fmt(summary.terjual_batang)} / ${fmt(summary.total_batang)} batang terjual`}/>
        </div>
      )}
    </div>
  )
}

/* ── Rekap Stok per Jenis × Kelompok Diameter ───────────── */
function StokRekapTable({ data, loading }) {
  if (loading) return (
    <div className="card p-4">
      <div className="font-bold text-xs uppercase tracking-widest mb-3" style={{ color:'var(--c-text2)' }}>
        Rekap Stok Kayu per Jenis & Kelompok Diameter
      </div>
      <div className="text-center py-8 text-xs" style={{ color:'var(--c-text3)' }}>Memuat…</div>
    </div>
  )
  if (!data?.length) return null

  // Group by kelompok_jenis → kelompok_diameter → jenis
  const grouped = {}
  let grandBatang = 0, grandVol = 0
  data.forEach(r => {
    const kg = r.kelompok_jenis || '—'
    const kd = r.kelompok_diameter || '—'
    if (!grouped[kg]) grouped[kg] = { rows:[], total_batang:0, total_vol:0 }
    if (!grouped[kg][kd]) grouped[kg][kd] = { rows:[], total_batang:0, total_vol:0 }
    grouped[kg][kd].rows.push(r)
    grouped[kg][kd].total_batang += Number(r.stok_batang||0)
    grouped[kg][kd].total_vol    += Number(r.stok_volume||0)
    grouped[kg].total_batang += Number(r.stok_batang||0)
    grouped[kg].total_vol    += Number(r.stok_volume||0)
    grandBatang += Number(r.stok_batang||0)
    grandVol    += Number(r.stok_volume||0)
  })

  const KG_COLOR = { Meranti: C.teal, RC: C.blue, KI: C.orange }

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
          Rekap Stok Kayu per Jenis &amp; Kelompok Diameter
        </h2>
        <div className="flex items-center gap-3 text-xs" style={{ color:'var(--c-text3)' }}>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background:C.green }}/>LHP Aktif
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background:C.orange }}/>Bucking (belum terjual)
          </span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Kelompok Jenis</th>
              <th>Kelas Diameter</th>
              <th>Jenis Kayu</th>
              <th className="num">Stok LHP (btg)</th>
              <th className="num">Stok BCK (btg)</th>
              <th className="num">Total Stok (btg)</th>
              <th className="num">Volume (m³)</th>
              <th className="num">% dari Total</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(grouped).map(([kg, kgData]) => {
              const color = KG_COLOR[kg] || C.slate
              return Object.entries(kgData).filter(([k]) => k !== 'rows' && k !== 'total_batang' && k !== 'total_vol').map(([kd, kdData]) => (
                [
                  ...kdData.rows.map((r, ri) => (
                    <tr key={`${kg}-${kd}-${ri}`} className="hover:opacity-90">
                      {ri === 0 && kd === Object.keys(kgData).filter(k => k !== 'rows' && k !== 'total_batang' && k !== 'total_vol')[0]
                        ? <td rowSpan={kgData.total_batang} className="font-bold text-xs align-top" style={{ color, background: color+'08' }}>
                            {kg}
                          </td>
                        : ri === 0 ? <td rowSpan={kdData.rows.length} style={{ display:'none' }}/> : null}
                      {ri === 0 && (
                        <td rowSpan={kdData.rows.length} className="text-xs font-semibold align-top"
                          style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                          {kd}
                        </td>
                      )}
                      <td className="text-xs">{r.jenis}</td>
                      <td className="num font-mono text-xs">{fmt(r.lhp_batang)}</td>
                      <td className="num font-mono text-xs" style={{ color: Number(r.bck_batang)>0 ? C.orange : 'var(--c-text3)' }}>
                        {fmt(r.bck_batang)}
                      </td>
                      <td className="num font-mono font-bold text-xs">{fmt(r.stok_batang)}</td>
                      <td className="num font-mono text-xs">{fmtV(r.stok_volume)}</td>
                      <td className="num text-xs" style={{ color:'var(--c-text3)' }}>
                        {grandVol > 0 ? (Number(r.stok_volume)/grandVol*100).toFixed(1)+'%' : '—'}
                      </td>
                    </tr>
                  )),
                  // Subtotal kelas diameter
                  <tr key={`${kg}-${kd}-sub`} style={{ background:color+'08' }}>
                    <td></td>
                    <td className="text-xs font-bold" style={{ color }}>Subtotal {kd}</td>
                    <td className="num font-mono font-bold text-xs" style={{ color }}>{fmt(kdData.total_batang)}</td>
                    <td></td>
                    <td className="num font-mono font-bold text-xs" style={{ color }}>{fmt(kdData.total_batang)}</td>
                    <td className="num font-mono text-xs" style={{ color }}>{fmtV(kdData.total_vol)}</td>
                    <td></td>
                  </tr>
                ]
              )).flat()
            })}
            {/* Grand Total */}
            <tr style={{ background:'var(--c-surface2)' }}>
              <td colSpan={5} className="font-bold text-xs" style={{ color:'var(--c-text)' }}>GRAND TOTAL</td>
              <td className="num font-mono font-bold" style={{ color:C.teal }}>{fmt(grandBatang)}</td>
              <td className="num font-mono font-bold" style={{ color:C.teal }}>{fmtV(grandVol)}</td>
              <td className="num font-bold text-xs" style={{ color:C.teal }}>100%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ── Tahun Produksi Section ─────────────────────────────── */
function TahunProduksiSection({ perTahun, jualTahun, stokBckTahun, loading }) {
  if (loading) return (
    <div className="card p-4">
      <div className="font-bold text-xs uppercase tracking-widest mb-3" style={{ color:'var(--c-text2)' }}>
        Produksi &amp; Penjualan per Tahun Produksi
      </div>
      <div className="text-center py-8 text-xs" style={{ color:'var(--c-text3)' }}>Memuat…</div>
    </div>
  )
  if (!perTahun?.length) return null

  // Merge data: per tahun + kelompok_jenis gabungan
  const tahunMap = {}
  perTahun.forEach(r => {
    const th = r.tahun_produksi
    if (!tahunMap[th]) tahunMap[th] = { tahun_produksi: th, total_batang:0, total_volume:0, stok_batang:0, terjual_batang:0, dibucking_batang:0, terjual_volume:0, dibucking_volume:0, byKelompok:{} }
    tahunMap[th].total_batang    += Number(r.total_batang||0)
    tahunMap[th].total_volume    += Number(r.total_volume||0)
    tahunMap[th].stok_batang     += Number(r.stok_lhp_batang||0)
    tahunMap[th].terjual_batang  += Number(r.terjual_batang||0)
    tahunMap[th].terjual_volume  += Number(r.terjual_volume||0)
    tahunMap[th].dibucking_batang+= Number(r.dibucking_batang||0)
    tahunMap[th].dibucking_volume+= Number(r.dibucking_volume||0)
    tahunMap[th].byKelompok[r.kelompok_jenis] = r
  })

  // Add penjualan data
  jualTahun?.forEach(r => {
    if (tahunMap[r.tahun_produksi]) {
      const kg = r.kelompok_jenis
      if (!tahunMap[r.tahun_produksi].byKelompok[kg]) tahunMap[r.tahun_produksi].byKelompok[kg] = {}
      tahunMap[r.tahun_produksi].byKelompok[kg].batang_terjual  = r.batang_terjual
      tahunMap[r.tahun_produksi].byKelompok[kg].volume_terjual  = r.volume_terjual
      tahunMap[r.tahun_produksi].byKelompok[kg].skshhk          = r.skshhk
    }
  })

  // Add bucking stok
  stokBckTahun?.forEach(r => {
    if (tahunMap[r.tahun_produksi]) {
      tahunMap[r.tahun_produksi].stok_batang += Number(r.stok_bck_batang||0)
    }
  })

  const rows = Object.values(tahunMap).sort((a,b) => b.tahun_produksi - a.tahun_produksi)

  // Chart data: per tahun
  const chartData = rows.map(r => ({
    tahun: String(r.tahun_produksi),
    Produksi: Number(r.total_volume),
    Terjual:  Number(r.terjual_volume),
    Stok:     Number(r.total_volume) - Number(r.terjual_volume) - Number(r.dibucking_volume),
  }))

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
          Produksi &amp; Penjualan per Tahun Produksi
        </h2>
        <div className="flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full"
          style={{ background:C.indigoL, color:C.indigo }}>
          <Calendar size={11}/> Berdasarkan tanggal LHP
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chart */}
        <div className="lg:col-span-1">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData} margin={{ top:0, right:0, left:-20, bottom:0 }}>
              <CartesianGrid stroke="var(--c-border)" strokeDasharray="3 3" vertical={false}/>
              <XAxis dataKey="tahun" tick={{ fill:'var(--c-text3)', fontSize:11 }} tickLine={false} axisLine={false}/>
              <YAxis tick={{ fill:'var(--c-text3)', fontSize:9 }} tickLine={false} axisLine={false}/>
              <Tooltip {...TIP} formatter={v => [Number(v).toFixed(2)+' m³']}/>
              <Legend wrapperStyle={{ fontSize:10, color:'var(--c-text2)' }}/>
              <Bar dataKey="Produksi" fill={C.teal}   radius={[3,3,0,0]}/>
              <Bar dataKey="Terjual"  fill={C.purple} radius={[3,3,0,0]}/>
              <Bar dataKey="Stok"     fill={C.green}  radius={[3,3,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Table */}
        <div className="lg:col-span-2 overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Thn Produksi</th>
                <th>Kelompok</th>
                <th className="num">Total Produksi (btg)</th>
                <th className="num">Volume (m³)</th>
                <th className="num">Stok Aktif (btg)</th>
                <th className="num">Terjual (btg)</th>
                <th className="num">Terjual (m³)</th>
                <th className="num">Dibucking (btg)</th>
                <th className="num">% Terjual</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const kelompoks = Object.entries(row.byKelompok)
                return kelompoks.map(([kg, kd], ki) => {
                  const color = kg==='RC' ? C.blue : kg==='KI' ? C.orange : C.teal
                  const pct   = row.total_batang > 0 ? (row.terjual_batang/row.total_batang*100).toFixed(0) : 0
                  return (
                    <tr key={`${row.tahun_produksi}-${kg}`}>
                      {ki===0 && (
                        <td rowSpan={kelompoks.length} className="font-bold text-center" style={{ color:C.indigo }}>
                          {row.tahun_produksi}
                        </td>
                      )}
                      <td>
                        <span className="px-1.5 py-0.5 rounded text-xs font-bold"
                          style={{ background:color+'18', color }}>
                          {kg}
                        </span>
                      </td>
                      <td className="num font-mono text-xs">{fmt(kd.total_batang)}</td>
                      <td className="num font-mono text-xs">{fmtV(kd.total_volume)}</td>
                      <td className="num font-mono font-bold text-xs" style={{ color:C.green }}>
                        {fmt(kd.stok_lhp_batang)}
                      </td>
                      <td className="num font-mono text-xs" style={{ color:C.purple }}>{fmt(kd.terjual_batang)}</td>
                      <td className="num font-mono text-xs" style={{ color:C.purple }}>{fmtV(kd.terjual_volume)}</td>
                      <td className="num font-mono text-xs" style={{ color:C.orange }}>{fmt(kd.dibucking_batang)}</td>
                      {ki===0 && (
                        <td rowSpan={kelompoks.length} className="num font-bold" style={{ color:C.purple }}>
                          {pct}%
                        </td>
                      )}
                    </tr>
                  )
                })
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

/* ── Report Download Section ────────────────────────────── */
function LaporanSection({ pembeliList }) {
  const now = new Date()
  const [activeTab, setActiveTab] = useState(0)
  const [opTahun, setOpTahun]     = useState(now.getFullYear())
  const [opBulan, setOpBulan]     = useState(now.getMonth()+1)
  const [opLoading, setOpLoading] = useState({ excel:false, pdf:false })
  const [lmkbTahun, setLmkbTahun]   = useState(now.getFullYear())
  const [lmkbBulan, setLmkbBulan]   = useState(now.getMonth()+1)
  const [lmkbTpk,   setLmkbTpk]     = useState('TPK-ANT-KM88')
  const [lmkbLoading, setLmkbLoading] = useState(false)
  const [rpTglDari, setRpTglDari] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0,10))
  const [rpTglKe,   setRpTglKe]   = useState(now.toISOString().slice(0,10))
  const [rpPembeli, setRpPembeli] = useState('')
  const [rpLoading, setRpLoading] = useState(false)
  const [errMsg,    setErrMsg]    = useState('')

  const tahunOpts = []
  for (let y = now.getFullYear(); y >= now.getFullYear()-5; y--) tahunOpts.push(y)

  const handleErr = (e, label) => {
    const msg = e?.response?.data?.error || e?.message || 'Gagal download'
    setErrMsg(`${label}: ${msg}`)
    setTimeout(() => setErrMsg(''), 5000)
  }

  const downloadOp = async (fmt) => {
    setErrMsg('')
    setOpLoading(l => ({ ...l, [fmt]: true }))
    try {
      await downloadBlob(`/dashboard/report/${fmt}?tahun=${opTahun}&bulan=${opBulan}`,
        `Laporan_PUHH_${BULAN_NAMES[opBulan]}_${opTahun}.${fmt==='excel'?'xlsx':'pdf'}`)
    } catch(e) { handleErr(e, 'Laporan Operasional') }
    finally { setOpLoading(l => ({ ...l, [fmt]: false })) }
  }

  const downloadLmkb = async () => {
    setErrMsg('')
    setLmkbLoading(true)
    try {
      await downloadBlob(
        `/laporan/lmkb/download?tahun=${lmkbTahun}&bulan=${lmkbBulan}&tpk=${encodeURIComponent(lmkbTpk)}&format=xlsx`,
        `LMKB_${lmkbTpk}_${BULAN_NAMES[lmkbBulan]}_${lmkbTahun}.xlsx`)
    } catch(e) { handleErr(e, 'LMKB') }
    finally { setLmkbLoading(false) }
  }

  const downloadRp = async () => {
    if (!rpTglDari || !rpTglKe) { setErrMsg('Isi tanggal dari dan tanggal ke'); return }
    setErrMsg('')
    setRpLoading(true)
    try {
      const params = new URLSearchParams({ tgl_dari: rpTglDari, tgl_ke: rpTglKe })
      if (rpPembeli) params.append('pembeli', rpPembeli)
      await downloadBlob(`/laporan/rekap-penjualan/download?${params}`,
        `Rekap_Penjualan_${(rpPembeli||'Semua').replace(/\s+/g,'_')}_${rpTglKe.replace(/-/g,'')}.xlsx`)
    } catch(e) { handleErr(e, 'Rekap Penjualan') }
    finally { setRpLoading(false) }
  }

  const tabs = [
    { label:'Lap. Operasional', icon:ClipboardList, color:C.teal },
    { label:'LMKB',             icon:Database,      color:C.blue },
    { label:'Rekap Penjualan',  icon:FileSpreadsheet, color:C.purple },
  ]

  const InputCls = "text-xs px-3 py-2 rounded-lg border font-medium"
  const InputSt  = { background:'var(--c-surface)', border:'1px solid var(--c-border)', color:'var(--c-text)' }

  return (
    <div className="card overflow-hidden">
      <div className="flex" style={{ borderBottom:'1px solid var(--c-border)' }}>
        <div className="flex-shrink-0 flex items-center px-4 py-3 gap-2 border-r" style={{ borderColor:'var(--c-border)' }}>
          <Download size={15} style={{ color:C.teal }}/>
          <span className="font-bold text-xs uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>Unduh Laporan</span>
        </div>
        {tabs.map((t,i) => (
          <button key={i} onClick={() => setActiveTab(i)}
            className="flex items-center gap-2 px-4 py-3 text-xs font-semibold transition-all"
            style={{
              color: activeTab===i ? t.color : 'var(--c-text2)',
              background: activeTab===i ? t.color+'10' : 'transparent',
              borderBottom: activeTab===i ? `2px solid ${t.color}` : '2px solid transparent',
            }}>
            <t.icon size={13}/> {t.label}
          </button>
        ))}
      </div>

      <div className="p-5">
        {errMsg && (
          <div className="mb-3 p-2.5 rounded-lg text-xs font-semibold"
            style={{ background:C.redL, color:C.red, border:`1px solid ${C.red}30` }}>
            ⚠ {errMsg}
          </div>
        )}

        {/* Tab 0: Laporan Operasional */}
        {activeTab===0 && (
          <div>
            <p className="text-xs mb-4" style={{ color:'var(--c-text2)' }}>
              Laporan operasional lengkap: Ringkasan KPI · Rekap LHP per Kelas Diameter & Blok · Rekap Penjualan · Stok per Jenis.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Bulan</label>
                <select value={opBulan} onChange={e => setOpBulan(Number(e.target.value))} className={InputCls} style={InputSt}>
                  {BULAN_NAMES.slice(1).map((b,i) => <option key={i+1} value={i+1}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Tahun</label>
                <select value={opTahun} onChange={e => setOpTahun(Number(e.target.value))} className={InputCls} style={InputSt}>
                  {tahunOpts.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <button onClick={() => downloadOp('excel')} disabled={opLoading.excel}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90 hover:shadow disabled:opacity-60"
                style={{ background:C.green, color:'#fff' }}>
                {opLoading.excel ? <RefreshCw size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>}
                Excel (.xlsx)
              </button>
              <button onClick={() => downloadOp('pdf')} disabled={opLoading.pdf}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90 hover:shadow disabled:opacity-60"
                style={{ background:C.red, color:'#fff' }}>
                {opLoading.pdf ? <RefreshCw size={13} className="animate-spin"/> : <FileText size={13}/>}
                PDF
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {[
                { icon:Database,     label:'Sheet 1', desc:'Ringkasan KPI',              color:C.teal },
                { icon:Layers,       label:'Sheet 2', desc:'Rekap LHP Kelas & Blok',     color:C.blue },
                { icon:ShoppingCart, label:'Sheet 3', desc:'Rekap Penjualan per Pembeli', color:C.purple },
                { icon:BarChartIcon, label:'Sheet 4', desc:'Stok & Bucking',             color:C.orange },
              ].map(({ icon:Icon, label, desc, color }) => (
                <div key={label} className="flex items-center gap-2 p-2.5 rounded-lg"
                  style={{ background:color+'0d', border:`1px solid ${color}20` }}>
                  <Icon size={13} style={{ color }}/>
                  <div>
                    <div className="font-bold" style={{ color }}>{label}</div>
                    <div style={{ color:'var(--c-text3)' }}>{desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 1: LMKB */}
        {activeTab===1 && (
          <div>
            <p className="text-xs mb-4" style={{ color:'var(--c-text2)' }}>
              Laporan Mutasi Kayu Bulat (LMKB) format resmi KLHK. Berisi saldo awal, pemasukan, pengeluaran, dan saldo akhir per jenis kayu.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Bulan</label>
                <select value={lmkbBulan} onChange={e => setLmkbBulan(Number(e.target.value))} className={InputCls} style={InputSt}>
                  {BULAN_NAMES.slice(1).map((b,i) => <option key={i+1} value={i+1}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Tahun</label>
                <select value={lmkbTahun} onChange={e => setLmkbTahun(Number(e.target.value))} className={InputCls} style={InputSt}>
                  {tahunOpts.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>TPK</label>
                <select value={lmkbTpk} onChange={e => setLmkbTpk(e.target.value)} className={InputCls} style={InputSt}>
                  {['TPK-ANT-KM88','TPK-HTN-KM88','TPK-HTN-KM41'].map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <button onClick={downloadLmkb} disabled={lmkbLoading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90 hover:shadow disabled:opacity-60"
                style={{ background:C.blue, color:'#fff' }}>
                {lmkbLoading ? <RefreshCw size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>}
                Unduh LMKB (.xlsx)
              </button>
            </div>
            <div className="mt-3 p-2.5 rounded-lg text-xs" style={{ background:C.blueL, color:C.blue }}>
              <strong>Catatan:</strong> Gunakan template resmi KLHK. Pastikan data stok dan penjualan bulan tersebut sudah lengkap.
            </div>
          </div>
        )}

        {/* Tab 2: Rekap Penjualan */}
        {activeTab===2 && (
          <div>
            <p className="text-xs mb-4" style={{ color:'var(--c-text2)' }}>
              Rekap penjualan berdasarkan rentang tanggal SKSHHK. Dapat difilter per pembeli.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Tanggal Dari</label>
                <input type="date" value={rpTglDari} onChange={e => setRpTglDari(e.target.value)} className={InputCls} style={InputSt}/>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Tanggal Ke</label>
                <input type="date" value={rpTglKe} onChange={e => setRpTglKe(e.target.value)} className={InputCls} style={InputSt}/>
              </div>
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color:'var(--c-text2)' }}>Pembeli</label>
                <select value={rpPembeli} onChange={e => setRpPembeli(e.target.value)} className={InputCls} style={{ ...InputSt, minWidth:160 }}>
                  <option value="">— Semua Pembeli —</option>
                  {pembeliList.map(p => <option key={p.pembeli} value={p.pembeli}>{p.pembeli}</option>)}
                </select>
              </div>
              <button onClick={downloadRp} disabled={rpLoading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all hover:opacity-90 hover:shadow disabled:opacity-60"
                style={{ background:C.purple, color:'#fff' }}>
                {rpLoading ? <RefreshCw size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>}
                Unduh Rekap (.xlsx)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ── Aktivitas Feed ─────────────────────────────────────── */
function AktivitasFeed({ aktivitas, loading }) {
  if (!loading && !aktivitas.length) return null
  const TIPE_COLOR = { JUAL:C.green, SCAN_MASUK:C.teal, SCAN_KELUAR:C.amber }
  const TIPE_LABEL = { JUAL:'Penjualan', SCAN_MASUK:'Scan Masuk', SCAN_KELUAR:'Scan Keluar' }
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="font-bold text-xs uppercase tracking-widest flex items-center gap-2" style={{ color:'var(--c-text2)' }}>
          <Zap size={13}/> Aktivitas Terkini
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full" style={{ background:'var(--c-border)', color:'var(--c-text3)' }}>
          {loading ? '…' : aktivitas.length+' aktivitas'}
        </span>
      </div>
      {loading ? (
        <div className="text-center py-4 text-xs" style={{ color:'var(--c-text3)' }}>Memuat…</div>
      ) : (
        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {aktivitas.map((a, i) => {
            const color = TIPE_COLOR[a.tipe] || C.slate
            return (
              <div key={i} className="flex items-center gap-3 p-2.5 rounded-lg"
                style={{ background:color+'08', border:`1px solid ${color}18` }}>
                <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0"
                  style={{ background:color+'20', color }}>
                  {a.tipe==='JUAL' ? <ShoppingCart size={11}/> : a.tipe==='SCAN_MASUK' ? <Truck size={11}/> : <Activity size={11}/>}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold truncate" style={{ color:'var(--c-text)' }}>
                    <span className="px-1.5 py-0.5 rounded text-xs mr-1.5" style={{ background:color+'20', color }}>
                      {TIPE_LABEL[a.tipe]||a.tipe}
                    </span>
                    {a.id_kayu}
                  </div>
                  <div className="text-xs truncate mt-0.5" style={{ color:'var(--c-text3)' }}>
                    {a.pembeli||a.no_skshhk} · {a.jenis||'—'}
                    {a.nilai ? ` · ${fmtV(a.nilai)} m³` : ''}
                  </div>
                </div>
                <div className="text-xs flex-shrink-0" style={{ color:'var(--c-text3)' }}>{fmtDT(a.waktu)}</div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ══════════════════════════════════════════════════════════
   MAIN DASHBOARD
   ══════════════════════════════════════════════════════════ */
export default function Dashboard() {
  const navigate = useNavigate()
  const now = new Date()

  const [summary,    setSummary]    = useState(null)
  const [trend,      setTrend]      = useState({ penjualan:[], lhp_bulanan:[], lhc_bulanan:[] })
  const [stok,       setStok]       = useState({ per_blok_kelompok:[], per_jenis_top20:[], lhc_per_blok:[] })
  const [stokRekap,  setStokRekap]  = useState(null)
  const [pembeli,    setPembeli]    = useState([])
  const [alerts,     setAlerts]     = useState([])
  const [aktivitas,  setAktivitas]  = useState([])
  const [pembeliList,setPembeliList]= useState([])
  const [loading,    setLoading]    = useState(true)
  const [lastRefresh,setLastRefresh]= useState(now)

  const loadData = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get('/dashboard/summary'),
      api.get('/dashboard/trend?bulan=12'),
      api.get('/dashboard/stok'),
      api.get('/dashboard/stok-rekap'),
      api.get('/dashboard/pembeli'),
      api.get('/dashboard/alert'),
      api.get('/dashboard/aktivitas?limit=20'),
      api.get('/laporan/rekap-penjualan/pembeli'),
    ]).then(([s, t, stk, sr, p, al, ak, pbl]) => {
      setSummary(s.data)
      setTrend(t.data)
      setStok(stk.data)
      setStokRekap(sr.data)
      setPembeli(p.data)
      setAlerts(al.data.alerts || [])
      setAktivitas(ak.data || [])
      setPembeliList(pbl.data || [])
      setLastRefresh(new Date())
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { loadData() }, [loadData])

  /* ── Computed chart data ─────────────────────────────── */
  const trendGabung = (() => {
    const map = {}
    const add = (arr, key) => arr.forEach(r => {
      if (!map[r.bulan]) map[r.bulan] = { bulan: r.bulan }
      map[r.bulan][key] = Number(r.volume || 0)
    })
    add(trend.lhc_bulanan||[], 'LHC')
    add(trend.lhp_bulanan||[], 'LHP')
    add(trend.penjualan  ||[], 'Penjualan')
    return Object.values(map).sort((a,b) => a.bulan.localeCompare(b.bulan))
  })()

  const blokData = (() => {
    const map = {}
    ;(stok.per_blok_kelompok||[]).forEach(r => {
      const key = (r.blok||'—').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')
      if (!map[key]) map[key] = { blok:key, Meranti:0, RC:0, KI:0 }
      const g = r.kelompok_jenis==='RC' ? 'RC' : r.kelompok_jenis==='KI' ? 'KI' : 'Meranti'
      map[key][g] += Number(r.stok_batang||0)
    })
    return Object.values(map)
  })()

  const pieData = pembeli.slice(0,5).map(p => ({ name:p.pembeli, value:Number(p.total_volume||0) }))
  const PIE_COLORS = [C.teal, C.blue, C.purple, C.orange, C.green]

  /* ── Derived ─────────────────────────────────────────── */
  const lhc       = summary?.lhc || {}
  const lhcTotal  = Number(lhc.lhc_total || 0)
  const lhpTotal  = Number(summary?.total_batang || 0)
  const selisih   = lhcTotal - Number(lhc.lhc_sudah_lhp || 0)
  const pctLHP    = lhcTotal > 0 ? Math.min(100, Math.round((lhc.lhc_sudah_lhp || 0) / lhcTotal * 100)) : 0
  const pctJual   = lhpTotal > 0 ? Math.min(100, Math.round((summary?.terjual_batang || 0) / lhpTotal * 100)) : 0
  // Penjualan total: utuh + bucking digabung
  const jualTotal = Number(summary?.terjual_batang || 0)
  const jualVol   = Number(summary?.penjualan_total?.total_volume || 0)
  const bckTotal  = Number(summary?.dibucking_batang || 0)
  const bckStok   = Number(summary?.stok_bck_batang || 0)

  /* ── Render ─────────────────────────────────────────── */
  return (
    <div className="page-enter space-y-5">

      {/* ══ HEADER ═══════════════════════════════════════ */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{ color:'var(--c-text)' }}>DASHBOARD</h1>
          <p className="text-xs mt-0.5 flex items-center gap-2" style={{ color:'var(--c-text2)' }}>
            <span>PT. ITCI Kartika Utama</span>
            <span style={{ color:'var(--c-text3)' }}>·</span>
            <span className="font-mono">{lastRefresh.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Makassar'})} WITA</span>
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={loadData} disabled={loading}
            className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-all hover:opacity-80 disabled:opacity-50"
            style={{ background:'var(--c-surface2)', color:'var(--c-text2)', border:'1px solid var(--c-border)' }}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Refresh
          </button>
        </div>
      </div>

      {/* ══ ALERTS ═══════════════════════════════════════ */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((a,i) => (
            <div key={i} onClick={() => a.link && navigate(a.link)}
              className={`flex items-center gap-3 p-3 rounded-xl text-sm ${a.link?'cursor-pointer hover:opacity-90':''}`}
              style={{
                background:a.level==='warning'?'#fffbeb':'var(--c-surface2)',
                border:`1px solid ${a.level==='warning'?'#fde047':'var(--c-border)'}`,
                color:a.level==='warning'?'#92400e':'var(--c-text2)',
              }}>
              <AlertTriangle size={15} className="flex-shrink-0"
                style={{ color:a.level==='warning'?C.amber:'var(--c-text3)' }}/>
              <span className="flex-1 text-xs">{a.pesan}</span>
              {a.link && <ArrowRight size={13}/>}
            </div>
          ))}
        </div>
      )}

      {/* ══ ALUR SISTEM PUHH ═════════════════════════════ */}
      {!loading && <PipelinePUHH summary={summary} navigate={navigate}/>}

      {/* ══ KPI UTAMA — simpel & fokus ═══════════════════ */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* LHP Realisasi */}
        <div className="card p-4 cursor-pointer hover:shadow-lg hover:-translate-y-0.5 transition-all"
          onClick={() => navigate('/lhp')}>
          <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-2" style={{ background:C.blue+'18', color:C.blue }}>
            <FileCheck size={17}/>
          </div>
          <div className="font-bold text-2xl font-mono" style={{ color:'var(--c-text)' }}>
            {loading ? '…' : fmt(lhpTotal)}
          </div>
          <div className="text-xs font-semibold mt-0.5" style={{ color:'var(--c-text2)' }}>LHP Realisasi</div>
          <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>
            {fmtV(summary?.total_volume)} m³ · {fmt(summary?.jumlah_blok)} blok
          </div>
        </div>

        {/* Bucking */}
        <div className="card p-4 cursor-pointer hover:shadow-lg hover:-translate-y-0.5 transition-all"
          onClick={() => navigate('/lhp')}>
          <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-2" style={{ background:C.orange+'18', color:C.orange }}>
            <Scissors size={17}/>
          </div>
          <div className="font-bold text-2xl font-mono" style={{ color:'var(--c-text)' }}>
            {loading ? '…' : fmt(bckTotal)}
          </div>
          <div className="text-xs font-semibold mt-0.5" style={{ color:'var(--c-text2)' }}>Bucking</div>
          <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>
            {fmt(bckStok)} btg potongan stok
          </div>
        </div>

        {/* Penjualan Total (utuh + bucking digabung) */}
        <div className="card p-4 cursor-pointer hover:shadow-lg hover:-translate-y-0.5 transition-all"
          onClick={() => navigate('/penjualan')}>
          <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-2" style={{ background:C.purple+'18', color:C.purple }}>
            <ShoppingCart size={17}/>
          </div>
          <div className="font-bold text-2xl font-mono" style={{ color:'var(--c-text)' }}>
            {loading ? '…' : fmt(jualTotal)}
          </div>
          <div className="text-xs font-semibold mt-0.5" style={{ color:'var(--c-text2)' }}>Penjualan Total</div>
          <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>
            {fmtV(jualVol)} m³ · {fmt(summary?.penjualan_total?.total_skshhk)} SKSHHK
          </div>
          <div className="text-xs mt-0.5 font-medium" style={{ color:C.purple }}>
            Utuh + Bucking
          </div>
        </div>

        {/* Stok Aktif */}
        <div className="card p-4 cursor-pointer hover:shadow-lg hover:-translate-y-0.5 transition-all"
          onClick={() => navigate('/lhp')}>
          <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-2" style={{ background:C.green+'18', color:C.green }}>
            <Package size={17}/>
          </div>
          <div className="font-bold text-2xl font-mono" style={{ color:'var(--c-text)' }}>
            {loading ? '…' : fmt(summary?.stok_batang)}
          </div>
          <div className="text-xs font-semibold mt-0.5" style={{ color:'var(--c-text2)' }}>Stok Aktif</div>
          <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>
            {fmtV(summary?.stok_volume)} m³ tersedia
          </div>
        </div>
      </div>

      {/* ══ PROGRESS LHC vs LHP + PENJUALAN ═════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Progress LHC → LHP */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
              Progress LHC → LHP
            </h2>
            <div className="font-bold text-2xl font-mono" style={{ color:C.teal }}>{pctLHP}%</div>
          </div>
          <div className="h-3 rounded-full overflow-hidden mb-3" style={{ background:'var(--c-border)' }}>
            <div className="h-full rounded-full transition-all duration-700"
              style={{ width:`${pctLHP}%`, background:`linear-gradient(90deg,${C.teal},${C.tealD})` }}/>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="font-bold text-base font-mono" style={{ color:C.teal }}>{fmt(lhcTotal)}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Total LHC</div>
            </div>
            <div>
              <div className="font-bold text-base font-mono" style={{ color:C.green }}>{fmt(lhc.lhc_sudah_lhp||0)}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Sudah LHP</div>
            </div>
            <div>
              <div className="font-bold text-base font-mono" style={{ color:selisih>0?C.amber:'var(--c-text3)' }}>
                {selisih > 0 ? `−${fmt(selisih)}` : '0'}
              </div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Selisih / Belum</div>
            </div>
          </div>
          {selisih > 0 && (
            <div className="mt-3 px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2"
              style={{ background:C.amber+'12', color:C.amber, border:`1px solid ${C.amber}30` }}>
              <AlertTriangle size={12}/>
              {fmt(selisih)} pohon LHC belum masuk LHP
            </div>
          )}
          <button onClick={() => navigate('/lhp')} className="w-full mt-3 btn btn-primary btn-sm">
            <FileCheck size={13}/> Proses LHP →
          </button>
        </div>

        {/* Progress Penjualan */}
        <div className="card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
              Progress Penjualan
            </h2>
            <div className="font-bold text-2xl font-mono" style={{ color:C.purple }}>{pctJual}%</div>
          </div>
          <div className="h-3 rounded-full overflow-hidden mb-3" style={{ background:'var(--c-border)' }}>
            <div className="h-full rounded-full transition-all duration-700"
              style={{ width:`${pctJual}%`, background:`linear-gradient(90deg,${C.purple},${C.indigo})` }}/>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <div className="font-bold text-base font-mono" style={{ color:C.blue }}>{fmt(lhpTotal)}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Total LHP</div>
            </div>
            <div>
              <div className="font-bold text-base font-mono" style={{ color:C.purple }}>{fmt(jualTotal)}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Terjual</div>
            </div>
            <div>
              <div className="font-bold text-base font-mono" style={{ color:C.green }}>{fmt(summary?.stok_lhp_batang||0)}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>Stok LHP</div>
            </div>
          </div>
          <div className="mt-3 pt-3 border-t" style={{ borderColor:'var(--c-border)' }}>
            <div className="flex justify-between text-xs">
              <span style={{ color:'var(--c-text2)' }}>Volume terjual</span>
              <span className="font-bold font-mono" style={{ color:C.purple }}>{fmtV(jualVol)} m³</span>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span style={{ color:'var(--c-text2)' }}>Bulan ini</span>
              <span className="font-bold font-mono" style={{ color:C.teal }}>
                {fmt(summary?.bulan_ini?.batang||0)} btg · {fmtV(summary?.bulan_ini?.volume)} m³
              </span>
            </div>
          </div>
          <button onClick={() => navigate('/penjualan')} className="w-full mt-3 btn btn-secondary btn-sm">
            <ShoppingCart size={13}/> Lihat Penjualan →
          </button>
        </div>
      </div>

      {/* ══ CHARTS — Tren + Distribusi ═══════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Tren 12 bulan */}
        <div className="card p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
              Tren Volume 12 Bulan (m³)
            </h2>
            <BarChart2 size={15} style={{ color:'var(--c-text2)' }}/>
          </div>
          {trendGabung.length > 0 ? (
            <ResponsiveContainer width="100%" height={210}>
              <AreaChart data={trendGabung} margin={{ top:0, right:0, left:-20, bottom:0 }}>
                <defs>
                  {[['lhpG',C.blue],['jualG',C.purple]].map(([id,color]) => (
                    <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%"  stopColor={color} stopOpacity={0.35}/>
                      <stop offset="95%" stopColor={color} stopOpacity={0.02}/>
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid stroke="var(--c-border)" strokeDasharray="3 3" vertical={false}/>
                <XAxis dataKey="bulan" tick={{ fill:'var(--c-text3)', fontSize:10, fontFamily:'monospace' }} tickLine={false} axisLine={false}/>
                <YAxis tick={{ fill:'var(--c-text3)', fontSize:10 }} tickLine={false} axisLine={false}/>
                <Tooltip {...TIP} formatter={v => [Number(v).toFixed(2)+' m³']}/>
                <Legend wrapperStyle={{ fontSize:11, color:'var(--c-text2)' }}/>
                <Area type="monotone" dataKey="LHP"      stroke={C.blue}   strokeWidth={2} fill="url(#lhpG)"  dot={false}/>
                <Area type="monotone" dataKey="Penjualan" stroke={C.purple} strokeWidth={2} fill="url(#jualG)" dot={false}/>
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-52 flex items-center justify-center text-sm" style={{ color:'var(--c-text2)' }}>
              {loading ? 'Memuat…' : 'Belum ada data tren'}
            </div>
          )}
        </div>

        {/* Distribusi Penjualan */}
        <div className="card p-4">
          <h2 className="font-display font-bold text-sm uppercase tracking-widest mb-3" style={{ color:'var(--c-text2)' }}>
            Distribusi Penjualan
          </h2>
          {pieData.length > 0 ? (<>
            <ResponsiveContainer width="100%" height={150}>
              <PieChart>
                <Pie data={pieData} cx="50%" cy="50%" outerRadius={62} innerRadius={30} dataKey="value" paddingAngle={2}>
                  {pieData.map((_,i) => <Cell key={i} fill={PIE_COLORS[i%PIE_COLORS.length]}/>)}
                </Pie>
                <Tooltip {...TIP} formatter={v => [fmtV(v)+' m³','Volume']}/>
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-1 mt-2">
              {pieData.map((d,i) => (
                <div key={i} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5">
                    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background:PIE_COLORS[i%PIE_COLORS.length] }}/>
                    <span className="truncate max-w-[100px]" style={{ color:'var(--c-text2)' }}>{d.name}</span>
                  </div>
                  <span className="font-mono font-bold" style={{ color:'var(--c-text)' }}>{fmtV(d.value)} m³</span>
                </div>
              ))}
            </div>
          </>) : (
            <div className="h-48 flex items-center justify-center text-sm" style={{ color:'var(--c-text2)' }}>
              {loading ? 'Memuat…' : 'Belum ada data'}
            </div>
          )}
        </div>
      </div>

      {/* ══ STATUS LHC + PEMBELI ════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Status LHC */}
        <div className="card p-4">
          <div className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color:'var(--c-text2)' }}>
            Status Data LHC
          </div>
          <div className="space-y-2.5">
            {[
              { l:'Total Terukur', v:fmt(lhcTotal)+' pohon',                   c:'var(--c-text)' },
              { l:'Sudah LHP',     v:fmt(lhc.lhc_sudah_lhp||0)+' pohon',       c:C.green },
              { l:'Belum LHP',     v:fmt(selisih)+' pohon',                     c:selisih>0?C.amber:'var(--c-text3)' },
              { l:'Blok Aktif',    v:fmt(lhc.lhc_blok)+' blok',                c:C.teal },
            ].map(({l,v,c}) => (
              <div key={l} className="flex justify-between items-center">
                <span className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</span>
                <span className="text-xs font-bold font-mono" style={{ color:c }}>{v}</span>
              </div>
            ))}
          </div>
          <button onClick={() => navigate('/lhp')} className="w-full mt-4 btn btn-primary btn-sm">
            <FileCheck size={13}/> Generate LHP →
          </button>
        </div>

        {/* Rekap Pembeli */}
        <div className="card p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display font-bold text-sm uppercase tracking-widest" style={{ color:'var(--c-text2)' }}>
              Rekap Per Pembeli
            </h2>
            <button onClick={() => navigate('/penjualan')} className="text-xs flex items-center gap-1 hover:underline" style={{ color:C.teal }}>
              Lihat semua <ArrowRight size={12}/>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Pembeli</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume m³</th>
                  <th className="num">SKSHHK</th>
                  <th className="num">Tgl Terakhir</th>
                </tr>
              </thead>
              <tbody>
                {loading
                  ? <tr><td colSpan={5} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
                  : pembeli.length===0
                    ? <tr><td colSpan={5} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data penjualan</td></tr>
                    : pembeli.slice(0,6).map((p,i) => (
                      <tr key={i}>
                        <td className="font-medium text-xs">{p.pembeli}</td>
                        <td className="num font-mono">{fmt(p.total_batang)}</td>
                        <td className="num font-mono font-bold">{fmtV(p.total_volume)}</td>
                        <td className="num font-mono">{p.total_skshhk}</td>
                        <td className="num text-xs">{fmtDate(p.tgl_terakhir)}</td>
                      </tr>
                    ))
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ══ AKTIVITAS TERKINI ════════════════════════════ */}
      <AktivitasFeed aktivitas={aktivitas} loading={loading}/>

      {/* ══ LAPORAN & UNDUH ══════════════════════════════ */}
      <LaporanSection pembeliList={pembeliList}/>

    </div>
  )
}

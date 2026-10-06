import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend, ComposedChart, Line, PieChart, Pie, Cell,
  LineChart, ReferenceLine
} from 'recharts'
import {
  TreePine, ShoppingCart, Package, Scissors,
  RefreshCw, FileSpreadsheet, FileText, Activity, MapPin, Layers
} from 'lucide-react'
import api from '../utils/api'
import TombolPratinjau from '../components/TombolPratinjau'

const fmt   = (n) => n == null ? '-' : Number(n).toLocaleString('id-ID', { maximumFractionDigits: 0 })
const fmtV  = (n) => n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDt = (s) => { if (!s) return '-'; try { return new Date(s).toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}) } catch { return s } }

const BULAN_NAMES = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']

const C = {
  teal:'#0d7a6e', blue:'#1a6fc4', amber:'#d97706', red:'#dc2626',
  slate:'#475569', violet:'#7c3aed',
}

const KELOMPOK_COLOR = { Meranti:'#0d7a6e', RC:'#1a6fc4', KI:'#d97706' }

export default function Dashboard() {
  const nav = useNavigate()
  const [data, setData]       = useState(null)
  const [loading, setLoading] = useState(true)
  const [dl, setDl] = useState(null)
  // Filter dashboard - default kosong = total keseluruhan
  const [fTahun, setFTahun] = useState('')
  const [fBulan, setFBulan] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = {}
      if (fTahun) params.tahun = fTahun
      if (fBulan) params.bulan = fBulan
      const { data } = await api.get('/dashboard/overview', { params })
      setData(data)
    } finally { setLoading(false) }
  }, [fTahun, fBulan])

  useEffect(() => { load() }, [load])

  const doDownload = async (kind) => {
    const t = fTahun ? +fTahun : new Date().getFullYear()
    const b = fBulan ? +fBulan : new Date().getMonth()+1
    setDl(kind)
    try {
      const res = await api.get(`/dashboard/report/${kind}`, {
        params: { tahun: t, bulan: b },
        responseType: 'blob'
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `PUHH_Laporan_PUHH_${BULAN_NAMES[b]}_${t}.${kind === 'excel' ? 'xlsx' : 'pdf'}`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      console.error(e)
    } finally { setDl(null) }
  }

  if (loading || !data) {
    return (
      <div className="card p-8 text-center">
        <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
        <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat dashboard…</div>
      </div>
    )
  }

  const k = data.kpi || {}
  const p = data.penjualan || {}
  const filterActive = !!(fTahun || fBulan)
  const bulanIni = filterActive
    ? (fBulan ? BULAN_NAMES[+fBulan] : 'Periode')
    : BULAN_NAMES[new Date().getMonth()+1]
  const tahunIni = filterActive ? (fTahun || 'Semua Tahun') : new Date().getFullYear()

  const trendMerged = mergeTrend(data.trend_lhp || [], data.trend_jual || [])

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap gap-3 items-end justify-between">
        <div>
          <h1 className="font-display font-bold text-2xl" style={{ color:'var(--c-text)' }}>Dashboard</h1>
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>
            Ringkasan operasional SIPUHH · {fmtDt(new Date())}
          </div>
        </div>
        <div className="flex gap-2 items-end">
          <button className="btn btn-secondary btn-sm" disabled={dl==='excel'} onClick={()=>doDownload('excel')}>
            {dl==='excel' ? <RefreshCw size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>} Excel
          </button>
          <button className="btn btn-secondary btn-sm" disabled={dl==='pdf'} onClick={()=>doDownload('pdf')}>
            {dl==='pdf' ? <RefreshCw size={13} className="animate-spin"/> : <FileText size={13}/>} PDF
          </button>
          <button className="btn btn-primary btn-sm" onClick={load}>
            <RefreshCw size={13}/> Refresh
          </button>
        </div>
      </div>

      {/* Filter periode */}
      <div className="card p-3 flex flex-wrap gap-2 items-center">
        <span className="text-xs font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>Filter:</span>
        <select className="input w-auto text-sm" value={fTahun} onChange={e=>setFTahun(e.target.value)}>
          <option value="">Semua Tahun</option>
          {Array.from({length: 8}, (_,i)=> new Date().getFullYear()-i).map(y=>(
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <select className="input w-auto text-sm" value={fBulan} onChange={e=>setFBulan(e.target.value)}>
          <option value="">Semua Bulan</option>
          {BULAN_NAMES.slice(1).map((b,i)=> <option key={i+1} value={i+1}>{b}</option>)}
        </select>
        {(fTahun || fBulan) && (
          <button className="btn btn-secondary btn-sm" onClick={()=>{ setFTahun(''); setFBulan('') }}>
            Reset
          </button>
        )}
        <span className="text-xs ml-auto" style={{ color:'var(--c-text3)' }}>
          {(!fTahun && !fBulan) ? 'Menampilkan total keseluruhan' :
            `Filter aktif: ${fBulan ? BULAN_NAMES[+fBulan]+' ' : ''}${fTahun || 'semua tahun'}`}
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
        <KpiCard icon={<TreePine size={18}/>} color={C.teal} label="Stok Aktif"
          value={`${fmtV(k.stok_volume)} m³`} sub={`${fmt(k.stok_batang)} batang`} onClick={()=>nav('/lhp')}/>
        <KpiCard icon={<Package size={18}/>} color={C.blue} label="LHP Total"
          value={`${fmtV(k.lhp_total_volume)} m³`} sub={`${fmt(k.lhp_total_batang)} batang · ${k.jumlah_lhp} LHP`}/>
        <KpiCard icon={<ShoppingCart size={18}/>} color={C.amber}
          label={filterActive ? `Penjualan ${fBulan ? BULAN_NAMES[+fBulan]+' ' : ''}${fTahun||''}`.trim() : 'Penjualan Bulan Ini'}
          value={`${fmtV(p.bulan_volume)} m³`} sub={`${fmt(p.bulan_batang)} batang · ${p.bulan_skshhk||0} SKSHHK`} onClick={()=>nav('/penjualan')}/>
        <KpiCard icon={<Activity size={18}/>} color={C.violet}
          label={filterActive ? `Penjualan ${fBulan ? BULAN_NAMES[+fBulan]+' ' : ''}${fTahun||''}`.trim() : 'Penjualan Keseluruhan'}
          value={`${fmtV(p.total_volume)} m³`}
          sub={`${fmt(p.total_batang)} batang · ${p.total_skshhk||0} SKSHHK · ${p.tahun_pembeli||0} pembeli`}/>
        <KpiCard icon={<Scissors size={18}/>} color={C.slate}
          label={filterActive ? `Bucking ${fBulan ? BULAN_NAMES[+fBulan]+' ' : ''}${fTahun||''}`.trim() : 'Stok Bucking Keseluruhan'}
          value={`${fmtV(k.bck_unsold_volume)} m³`} sub={`${fmt(k.bck_unsold_batang)} batang`} onClick={()=>nav('/bucking')}/>
      </div>

      {/* Status LHP */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-4 items-center justify-between">
          <div className="text-sm font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
            Status Batang LHP
          </div>
          <div className="text-xs" style={{ color:'var(--c-text3)' }}>
            % Terjual: <span className="font-bold" style={{ color:'var(--c-accent)' }}>{k.pct_terjual}%</span>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <StatusBar label="Aktif"      val={k.lhp_aktif_batang}     tot={k.lhp_total_batang} color={C.teal}/>
          <StatusBar label="Terjual"    val={k.lhp_terjual_batang}   tot={k.lhp_total_batang} color={C.amber}/>
          <StatusBar label="Dibucking"  val={k.lhp_dibucking_batang} tot={k.lhp_total_batang} color={C.slate}/>
          <StatusBar label="Total"      val={k.lhp_total_batang}     tot={k.lhp_total_batang} color={C.blue}/>
        </div>
      </div>

      {/* Trend chart */}
      <div className="card p-4">
        <div className="text-sm font-semibold uppercase tracking-wider mb-3" style={{ color:'var(--c-text2)' }}>
          Trend 12 Bulan - LHP vs Penjualan (m³)
        </div>
        {trendMerged.length === 0 ? (
          <div className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
        ) : (
          <ResponsiveContainer width="100%" height={280}>
            <ComposedChart data={trendMerged}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb"/>
              <XAxis dataKey="bulan" tick={{ fontSize:11 }}/>
              <YAxis tick={{ fontSize:11 }}/>
              <Tooltip formatter={(v)=>fmtV(v)+' m³'}/>
              <Legend wrapperStyle={{ fontSize:12 }}/>
              <Bar dataKey="lhp_vol"  name="LHP"       fill={C.teal}/>
              <Line type="monotone" dataKey="jual_vol" name="Penjualan" stroke={C.amber} strokeWidth={2.5} dot={{ r:3 }}/>
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Trend Penjualan Mingguan per Pembeli */}
      <TrendMingguanCard/>

      {/* LHC vs LHP - hanya batang yang sudah di-LHP-kan */}
      <LhcVsLhpCard data={data.lhc_vs_lhp}/>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Stok per Kelompok Jenis */}
        <div className="card p-4">
          <div className="text-sm font-semibold uppercase tracking-wider mb-3" style={{ color:'var(--c-text2)' }}>
            <Layers size={14} className="inline mr-1"/> Stok per Kelompok Jenis
          </div>
          {(data.stok_kelompok||[]).length === 0 ? (
            <div className="text-center py-6 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
          ) : (
            <div className="grid grid-cols-2 gap-4 items-center">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie data={data.stok_kelompok} dataKey="volume" nameKey="kelompok_jenis"
                       innerRadius={45} outerRadius={75} paddingAngle={2}>
                    {data.stok_kelompok.map((r,i)=>(
                      <Cell key={i} fill={KELOMPOK_COLOR[r.kelompok_jenis] || C.slate}/>
                    ))}
                  </Pie>
                  <Tooltip formatter={(v)=>fmtV(v)+' m³'}/>
                </PieChart>
              </ResponsiveContainer>
              <table className="tbl text-xs">
                <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Vol (m³)</th></tr></thead>
                <tbody>
                  {data.stok_kelompok.map((r,i)=>(
                    <tr key={i}>
                      <td><span className="badge" style={{ background:KELOMPOK_COLOR[r.kelompok_jenis]+'22', color:KELOMPOK_COLOR[r.kelompok_jenis] }}>{r.kelompok_jenis}</span></td>
                      <td className="num font-mono">{fmt(r.batang)}</td>
                      <td className="num font-mono">{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Stok per Diameter */}
        <div className="card p-4">
          <div className="text-sm font-semibold uppercase tracking-wider mb-3" style={{ color:'var(--c-text2)' }}>
            Stok per Kelompok Diameter
          </div>
          {(data.stok_diameter||[]).length === 0 ? (
            <div className="text-center py-6 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data.stok_diameter} layout="vertical" margin={{ left:24 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb"/>
                <XAxis type="number" tick={{ fontSize:11 }}/>
                <YAxis dataKey="kelompok_diameter" type="category" tick={{ fontSize:11 }} width={80}/>
                <Tooltip formatter={(v)=>fmtV(v)+' m³'}/>
                <Bar dataKey="volume" name="Volume (m³)" fill={C.blue}/>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Pembeli */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            <ShoppingCart size={14} className="inline mr-1"/> Top Pembeli
          </div>
          <table className="tbl">
            <thead><tr><th>Pembeli</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">SKSHHK</th></tr></thead>
            <tbody>
              {(data.top_pembeli||[]).length === 0 ? (
                <tr><td colSpan={4} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : data.top_pembeli.map((r,i)=>(
                <tr key={i}>
                  <td className="text-xs font-semibold">{r.pembeli}</td>
                  <td className="num font-mono">{fmt(r.batang)}</td>
                  <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                  <td className="num">{fmt(r.skshhk)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Stok per Blok */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            <MapPin size={14} className="inline mr-1"/> Stok Aktif per Blok RKT (Top 10)
          </div>
          <table className="tbl">
            <thead><tr><th>Blok</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
            <tbody>
              {(data.stok_blok||[]).length === 0 ? (
                <tr><td colSpan={3} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : data.stok_blok.map((r,i)=>(
                <tr key={i}>
                  <td className="font-mono text-xs">{r.blok}</td>
                  <td className="num font-mono">{fmt(r.batang)}</td>
                  <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function KpiCard({ icon, color, label, value, sub, onClick }) {
  const variant = (() => {
    if (!color) return ''
    const c = color.toLowerCase()
    if (c.includes('1a6f') || c.includes('blue') || c.startsWith('#1a6') || c.startsWith('#3b8')) return 'kpi-blue'
    if (c.includes('d97') || c.includes('f59') || c.includes('amber') || c.includes('warn')) return 'kpi-amber'
    if (c.includes('dc26') || c.includes('ef44') || c.includes('danger') || c.includes('red')) return 'kpi-danger'
    return ''
  })()
  return (
    <div className={`kpi ${variant} ${onClick ? 'cursor-pointer' : ''}`}
      onClick={onClick}>
      <div className="flex items-center gap-2 mb-1.5">
        <div className="flex items-center justify-center w-7 h-7 rounded-lg"
          style={{ color, background: `${color}15` }}>{icon}</div>
        <div className="text-[10px] uppercase tracking-wider font-bold" style={{ color:'var(--c-text3)' }}>{label}</div>
      </div>
      <div className="font-display font-bold text-2xl leading-tight" style={{ color }}>{value}</div>
      <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>{sub}</div>
    </div>
  )
}

function StatusBar({ label, val, tot, color }) {
  const pct = tot > 0 ? (val/tot)*100 : 0
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span style={{ color:'var(--c-text2)' }}>{label}</span>
        <span className="font-mono font-bold" style={{ color }}>{fmt(val)}</span>
      </div>
      <div className="h-2 rounded overflow-hidden" style={{ background:'var(--c-surface2)' }}>
        <div className="h-full" style={{ width:pct+'%', background:color }}/>
      </div>
      <div className="text-xs mt-0.5 text-right font-mono" style={{ color:'var(--c-text3)' }}>{pct.toFixed(1)}%</div>
    </div>
  )
}

function LhcVsLhpCard({ data }) {
  const t = data?.total || {}
  const rows = data?.kelompok || []
  const lhcV = Number(t.lhc_volume || 0)
  const lhpV = Number(t.lhp_volume || 0)
  const selisih = Number(t.selisih_volume || 0)
  const pctSusut = lhcV > 0 ? (selisih / lhcV) * 100 : 0
  return (
    <div className="card p-4">
      <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
        <div className="text-sm font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
          <Layers size={14} className="inline mr-1"/> LHC vs LHP <span className="font-normal normal-case" style={{ color:'var(--c-text3)' }}>(LHC yang sudah masuk Pengukuran - match ID Barcode strip .NN)</span>
        </div>
        <div className="text-xs" style={{ color:'var(--c-text3)' }}>
          Susut: <span className="font-bold font-mono" style={{ color: selisih > 0 ? C.red : C.teal }}>
            {fmtV(selisih)} m³ ({pctSusut.toFixed(2)}%)
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
        <MiniStat label="Pohon (LHC)" value={fmt(t.lhc_pohon)} color={C.blue}/>
        <MiniStat label="Batang (LHP)" value={fmt(t.lhp_batang)} color={C.teal}/>
        <MiniStat label="Volume LHC" value={fmtV(t.lhc_volume) + ' m³'} color={C.blue}/>
        <MiniStat label="Volume LHP" value={fmtV(t.lhp_volume) + ' m³'} color={C.teal}/>
        <MiniStat label="Selisih" value={fmtV(selisih) + ' m³'} color={selisih > 0 ? C.red : C.teal}/>
      </div>
      {rows.length === 0 ? (
        <div className="text-center py-4 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada LHC yang di-LHP-kan</div>
      ) : (
        <table className="tbl text-xs">
          <thead><tr>
            <th>Kelompok</th>
            <th className="num">Pohon LHC</th><th className="num">Batang LHP</th>
            <th className="num">Vol LHC (m³)</th><th className="num">Vol LHP (m³)</th>
            <th className="num">Selisih (m³)</th><th className="num">% Susut</th>
          </tr></thead>
          <tbody>
            {rows.map((r,i)=>{
              const sL = Number(r.lhc_volume||0)
              const sS = Number(r.selisih_volume||0)
              const pct = sL > 0 ? (sS/sL)*100 : 0
              return (
                <tr key={i}>
                  <td><span className="badge" style={{ background:(KELOMPOK_COLOR[r.kelompok_jenis]||C.slate)+'22', color:KELOMPOK_COLOR[r.kelompok_jenis]||C.slate }}>{r.kelompok_jenis||'-'}</span></td>
                  <td className="num font-mono">{fmt(r.lhc_pohon)}</td>
                  <td className="num font-mono">{fmt(r.lhp_batang)}</td>
                  <td className="num font-mono">{fmtV(r.lhc_volume)}</td>
                  <td className="num font-mono">{fmtV(r.lhp_volume)}</td>
                  <td className="num font-mono font-bold" style={{ color: sS > 0 ? C.red : C.teal }}>{fmtV(sS)}</td>
                  <td className="num font-mono" style={{ color: sS > 0 ? C.red : C.teal }}>{pct.toFixed(2)}%</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

function MiniStat({ label, value, color }) {
  return (
    <div className="rounded p-2" style={{ background:'var(--c-surface2)' }}>
      <div className="text-xs uppercase tracking-wider" style={{ color:'var(--c-text3)' }}>{label}</div>
      <div className="font-display font-bold text-lg font-mono" style={{ color }}>{value}</div>
    </div>
  )
}

function mergeTrend(lhp, jual) {
  const m = new Map()
  for (const r of lhp)  m.set(r.bulan, { bulan:r.bulan, lhp_vol: Number(r.volume||0), jual_vol: 0 })
  for (const r of jual) {
    const x = m.get(r.bulan) || { bulan:r.bulan, lhp_vol: 0 }
    x.jual_vol = Number(r.volume||0)
    m.set(r.bulan, x)
  }
  return Array.from(m.values()).sort((a,b)=>a.bulan.localeCompare(b.bulan))
}

// Color palette utk multi-line pembeli
const PEMBELI_COLORS = [
  '#0d7a6e','#d97706','#1a6fc4','#dc2626','#7c3aed','#059669','#db2777','#ea580c',
  '#0891b2','#65a30d','#9333ea','#e11d48','#0284c7','#ca8a04','#16a34a','#c026d3',
]

function TrendMingguanCard() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(0)  // 0 = semua bulan dalam tahun
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(false)
  const [dl, setDl] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setD(null)
    try {
      const params = { tahun }
      if (bulan) params.bulan = bulan
      const { data } = await api.get('/dashboard/trend-jual-mingguan', { params })
      setD(data)
    } catch { /* noop */ }
    finally  { setLoading(false) }
  }, [tahun, bulan])

  useEffect(() => { load() }, [load])

  const urlUnduh = () => `/api/dashboard/trend-jual-mingguan/download?${
    new URLSearchParams(Object.entries({ tahun, bulan })
      .filter(([, v]) => v !== '' && v != null))}`

  const download = async () => {
    setDl(true)
    try {
      const params = { tahun }
      if (bulan) params.bulan = bulan
      const res = await api.get('/dashboard/trend-jual-mingguan/download',
        { params, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      const suf = `_${tahun}${bulan ? `_b${String(bulan).padStart(2,'0')}` : ''}`
      a.download = `PUHH_Trend_Penjualan_Mingguan${suf}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } finally { setDl(false) }
  }

  const pembeli = d?.pembeli || []
  const rows    = d?.rows || []

  // Backend sudah kirim label "Mei W1" + bulan_lbl "Mei 25"
  const chartRows = rows.map(r => ({ ...r, __bulan: r.bulan_lbl || '' }))

  return (
    <div className="card p-4">
      <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
        <div className="text-sm font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
          <Activity size={14} className="inline mr-1"/> Trend Penjualan per Pembeli (m³) <span className="font-normal normal-case" style={{ color:'var(--c-text3)' }}>· chart bulanan · Excel detail mingguan</span>
        </div>
        <div className="flex gap-2 items-center">
          <select className="input w-auto text-sm" value={bulan}
            onChange={e=>setBulan(Number(e.target.value))}>
            <option value={0}>Semua Bulan</option>
            {BULAN_NAMES.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
          <select className="input w-auto text-sm" value={tahun}
            onChange={e=>setTahun(Number(e.target.value))}>
            {Array.from({length: 8}, (_,i)=> now.getFullYear()-i).map(y=>(
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <TombolPratinjau disabled={!rows.length}
            target={urlUnduh}/>
        </div>
      </div>
      {loading ? (
        <div className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>
          <RefreshCw size={18} className="animate-spin inline mr-2"/> Memuat…
        </div>
      ) : rows.length === 0 ? (
        <div className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
      ) : (
        <ResponsiveContainer width="100%" height={360}>
          <LineChart data={chartRows} margin={{ top:24, right:24, left:0, bottom:28 }}>
            <defs>
              {pembeli.map((p, i) => {
                const col = PEMBELI_COLORS[i % PEMBELI_COLORS.length]
                return (
                  <linearGradient key={p} id={`g-${i}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%"   stopColor={col} stopOpacity={0.55}/>
                    <stop offset="100%" stopColor={col} stopOpacity={1}/>
                  </linearGradient>
                )
              })}
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0"/>
            <XAxis dataKey="label" tick={{ fontSize:10, fill:'#475569' }}
              interval={0} angle={-40} textAnchor="end" height={62}
              tickLine={false} axisLine={{ stroke:'#cbd5e1' }}/>
            <YAxis tick={{ fontSize:11, fill:'#475569' }}
              tickLine={false} axisLine={{ stroke:'#cbd5e1' }}/>
            <Tooltip
              contentStyle={{ background:'#0f172a', border:'none', borderRadius:8, padding:'8px 10px' }}
              labelStyle={{ color:'#f1f5f9', fontWeight:600, fontSize:11 }}
              itemStyle={{ color:'#e2e8f0', fontSize:11 }}
              formatter={(v)=>fmtV(v)+' m³'}
              labelFormatter={(l, payload)=>{
                const b = payload?.[0]?.payload?.__bulan
                return b ? `${l} · ${b}` : l
              }}/>
            <Legend wrapperStyle={{ fontSize:11, paddingTop:8 }} iconType="circle"/>
            {chartRows.map((r, idx) => {
              if (idx === 0) return null
              if (r.__bulan !== chartRows[idx-1].__bulan) {
                return <ReferenceLine key={`sep-${idx}`} x={r.label}
                  stroke="#cbd5e1" strokeDasharray="3 5"
                  label={{ value:r.__bulan, position:'top', fontSize:10, fill:'#475569', fontWeight:600 }}/>
              }
              return null
            })}
            {pembeli.map((p, i) => (
              <Line key={p} type="monotone" dataKey={p} name={p}
                stroke={`url(#g-${i})`}
                strokeWidth={2.5}
                dot={{ r:3, strokeWidth:2, stroke:'#fff', fill:PEMBELI_COLORS[i % PEMBELI_COLORS.length] }}
                activeDot={{ r:6, strokeWidth:2, stroke:'#fff' }}
                isAnimationActive={true} animationDuration={600}/>
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

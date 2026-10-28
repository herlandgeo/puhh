import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend, ComposedChart, Line, PieChart, Pie, Cell,
} from 'recharts'
import {
  TreePine, ShoppingCart, Package, Scissors,
  RefreshCw, FileSpreadsheet, FileText, Activity, MapPin, Layers
} from 'lucide-react'
import api from '../utils/api'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TombolPratinjau from '../components/TombolPratinjau'
import KpiStrip from '../components/KpiStrip'
import ChipFilter from '../components/ChipFilter'

import { fmtInt as fmt, fmtVol as fmtV } from '../utils/fmt'

import type { Rec } from '../types/data'
import Spinner from '../components/Spinner'
import { KartuMuat } from '../components/LayarMuat'
const BULAN_NAMES = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']

const C = {
  teal:'#0d7a6e', blue:'#1a6fc4', amber:'#d97706', red:'#dc2626',
  slate:'#475569', violet:'#7c3aed',
}

const KELOMPOK_COLOR: Record<string, string> = { Meranti:'#0d7a6e', RC:'#1a6fc4', KI:'#d97706' }

export default function Dashboard() {
  const nav = useNavigate()
  const [data, setData]       = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [dl, setDl] = useState<string | null>(null)
  // Filter dashboard - default kosong = total keseluruhan
  const [fTahun, setFTahun] = useState('')
  const [fBulan, setFBulan] = useState('')
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params: Rec = {}
      if (fTahun) params.tahun = fTahun
      if (fBulan) params.bulan = fBulan
      const { data } = await api.get('/dashboard/overview', { params })
      setData(data)
    } finally { setLoading(false) }
  }, [fTahun, fBulan])

  useEffect(() => { load() }, [load])

  const doDownload = async (kind: 'excel' | 'pdf') => {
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

  // Nilai turunan dihitung sebelum kemungkinan keluar lebih awal, supaya
  // hook di bawahnya selalu dipanggil dengan urutan yang sama.
  const k = data?.kpi || {}
  const p = data?.penjualan || {}
  const filterActive = !!(fTahun || fBulan)

  // Perintah halaman dikirim ke pita di kepala layar
  usePitaHalaman([
        { label: 'Tampilan',
          utama: { ikon: RefreshCw, teks: 'Muat\nulang', aksi: load },
          kecil: [
            { ikon: TreePine, teks: 'Stok kayu bulat', aksi: () => nav('/lhp') },
            { ikon: ShoppingCart, teks: 'Penjualan', aksi: () => nav('/penjualan') },
            { ikon: Scissors, teks: 'Bucking', aksi: () => nav('/bucking') },
          ] },
        { label: 'Periode',
          kecil: [
            { ikon: Activity, teks: 'Seluruh data',
              aksi: () => { setFTahun(''); setFBulan('') } },
            { ikon: Activity, teks: 'Tahun ini',
              aksi: () => { setFTahun(String(new Date().getFullYear())); setFBulan('') } },
            { ikon: Activity, teks: 'Bulan ini',
              aksi: () => { setFTahun(String(new Date().getFullYear()));
                            setFBulan(String(new Date().getMonth() + 1)) } },
          ] },
        { label: 'Laporan',
          utama: { ikon: FileSpreadsheet, teks: 'Laporan\nExcel', aksi: () => doDownload('excel'),
                   nonaktif: dl === 'excel' },
          kecil: [
            { ikon: FileText, teks: 'Laporan PDF', aksi: () => doDownload('pdf'), nonaktif: dl === 'pdf' },
          ] },
      ], [dl, fTahun, fBulan])

  // Penyaring periode menetap di panel kiri; angka pokoknya ikut ditampilkan
  // supaya tetap terbaca saat tabel di kanan digulir.
  usePanelSamping(
    <>
      <GrupPanel label="Periode" aktif={(fTahun ? 1 : 0) + (fBulan ? 1 : 0)}>
        <label style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>Tahun</label>
        <select className="input" value={fTahun} onChange={e => setFTahun(e.target.value)}>
          <option value="">Semua tahun</option>
          {Array.from({ length: 8 }, (_, i) => new Date().getFullYear() - i).map(y => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <label style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>Bulan</label>
        <select className="input" value={fBulan} onChange={e => setFBulan(e.target.value)}>
          <option value="">Semua bulan</option>
          {BULAN_NAMES.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
        </select>
        {(fTahun || fBulan) && (
          <button className="btn btn-secondary btn-sm" style={{ marginTop: 4 }}
            onClick={() => { setFTahun(''); setFBulan('') }}>Tampilkan semua</button>
        )}
      </GrupPanel>
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Stok aktif" nilai={`${fmtV(k.stok_volume)} m³`} />
        <RingkasPanel label="LHP total" nilai={`${fmtV(k.lhp_total_volume)} m³`} />
        <RingkasPanel label="Terjual" nilai={`${fmtV(p.total_volume)} m³`} tebal />
        <RingkasPanel label="Stok bucking" nilai={`${fmtV(k.bck_unsold_volume)} m³`} />
        <RingkasPanel label="Batang LHP" nilai={fmt(k.lhp_total_batang)} />
      </GrupPanel>
    </>,
    [fTahun, fBulan, data])

  useStatusHalaman(
    `${filterActive ? (fBulan ? BULAN_NAMES[+fBulan] + ' ' : '') + (fTahun || 'semua tahun')
                    : 'seluruh data'} · stok ${fmtV(k.stok_volume)} m³ · ` +
    `terjual ${fmtV(p.total_volume)} m³`,
    [fTahun, fBulan, data])


  if (loading || !data) {
    return (
      <div className="space-y-3" role="status" aria-live="polite">
        <div className="ld-kpi">{[0, 1, 2, 3].map(i => (
          <div key={i}><span className="ld-baris" style={{ width: '45%' }} /><span className="ld-baris" style={{ width: '70%', height: 20 }} /><span className="ld-baris" style={{ width: '55%' }} /></div>))}</div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <KartuMuat judul="Memuat dashboard" /><KartuMuat judul="Menyiapkan grafik" />
        </div>
      </div>
    )
  }


  const trendMerged = mergeTrend(data.trend_lhp || [], data.trend_jual || [])


  return (
    <div className="space-y-4">
      {/* Chip periode aktif + KPI utama (selalu terlihat) */}
      <div className="card overflow-hidden">
        <ChipFilter
          chip={[
            { label: 'Tahun', nilai: fTahun, hapus: () => setFTahun('') },
            { label: 'Bulan', nilai: fBulan && BULAN_NAMES[+fBulan], hapus: () => setFBulan('') },
          ]}
          bersihkan={() => { setFTahun(''); setFBulan('') }} />
        <KpiStrip items={[
          { label: 'Stok Aktif', ikon: TreePine, warna: C.teal, nilai: `${fmtV(k.stok_volume)} m³`,
            sub: `${fmt(k.stok_batang)} batang`, aksi: () => nav('/lhp') },
          { label: 'LHP Total', ikon: Package, warna: C.blue, nilai: `${fmtV(k.lhp_total_volume)} m³`,
            sub: `${fmt(k.lhp_total_batang)} batang · ${k.jumlah_lhp} LHP` },
          { label: filterActive ? `Penjualan ${fBulan ? BULAN_NAMES[+fBulan] + ' ' : ''}${fTahun || ''}`.trim() : 'Penjualan Bulan Ini',
            ikon: ShoppingCart, warna: C.amber, nilai: `${fmtV(p.bulan_volume)} m³`,
            sub: `${fmt(p.bulan_batang)} batang · ${p.bulan_skshhk || 0} SKSHHK`, aksi: () => nav('/penjualan') },
          { label: filterActive ? 'Penjualan (periode)' : 'Penjualan Keseluruhan',
            ikon: Activity, warna: C.violet, nilai: `${fmtV(p.total_volume)} m³`,
            sub: `${fmt(p.total_batang)} btg · ${p.total_skshhk || 0} SKSHHK · ${p.tahun_pembeli || 0} pembeli` },
          { label: filterActive ? 'Bucking (periode)' : 'Stok Bucking', ikon: Scissors, warna: C.slate,
            nilai: `${fmtV(k.bck_unsold_volume)} m³`, sub: `${fmt(k.bck_unsold_batang)} batang`, aksi: () => nav('/bucking') },
        ]} />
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
                    {data.stok_kelompok.map((r: Rec,i: number)=>(
                      <Cell key={i} fill={KELOMPOK_COLOR[r.kelompok_jenis] || C.slate}/>
                    ))}
                  </Pie>
                  <Tooltip formatter={(v)=>fmtV(v)+' m³'}/>
                </PieChart>
              </ResponsiveContainer>
              <table className="tbl text-xs">
                <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Vol (m³)</th></tr></thead>
                <tbody>
                  {data.stok_kelompok.map((r: Rec,i: number)=>(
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
              ) : data.top_pembeli.map((r: Rec,i: number)=>(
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
              ) : data.stok_blok.map((r: Rec,i: number)=>(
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

function StatusBar({ label, val, tot, color }: { label: string; val: number; tot: number; color: string }) {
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

function LhcVsLhpCard({ data }: { data: Rec }) {
  const t = data?.total || {}
  const rows = data?.kelompok || []
  const lhcV = Number(t.lhc_volume || 0)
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
      <KpiStrip className="mb-3" items={[
        { label: 'Pohon (LHC)', nilai: fmt(t.lhc_pohon), warna: C.blue },
        { label: 'Batang (LHP)', nilai: fmt(t.lhp_batang), warna: C.teal },
        { label: 'Volume LHC', nilai: fmtV(t.lhc_volume) + ' m³', warna: C.blue },
        { label: 'Volume LHP', nilai: fmtV(t.lhp_volume) + ' m³', warna: C.teal },
        { label: 'Selisih', nilai: fmtV(selisih) + ' m³', warna: selisih > 0 ? C.red : C.teal },
      ]} />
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
            {rows.map((r: Rec,i: number)=>{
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

function mergeTrend(lhp: Rec[], jual: Rec[]) {
  const m = new Map()
  for (const r of lhp)  m.set(r.bulan, { bulan:r.bulan, lhp_vol: Number(r.volume||0), jual_vol: 0 })
  for (const r of jual) {
    const x = m.get(r.bulan) || { bulan:r.bulan, lhp_vol: 0 }
    x.jual_vol = Number(r.volume||0)
    m.set(r.bulan, x)
  }
  return Array.from(m.values()).sort((a,b)=>a.bulan.localeCompare(b.bulan))
}

// Palet kategorikal: 6 slot pertama dari palet acuan skill dataviz (urut tetap, lolos uji buta warna).
const WARNA_PEMBELI = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300']
const WARNA_LAINNYA = '#9aa3ad'
const MAKS_SERI = WARNA_PEMBELI.length

function hashNama(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return h >>> 0
}

// Warna mengikuti pembeli, bukan urutan: nama di-hash ke slot; bentrokan digeser ke slot kosong.
function petaWarna(daftar: string[]): Record<string, string> {
  const dipakai = new Set<number>()
  const hasil: Record<string, string> = {}
  for (const nama of [...daftar].sort()) {
    let slot = hashNama(nama) % MAKS_SERI
    for (let n = 0; n < MAKS_SERI && dipakai.has(slot); n++) slot = (slot + 1) % MAKS_SERI
    dipakai.add(slot)
    hasil[nama] = WARNA_PEMBELI[slot]
  }
  return hasil
}

// Baris backend = satu minggu (sudah dipivot per pembeli). Dijumlah per bulan, atau tetap per minggu.
// Seri dikunci s0..s5 (bukan nama pembeli) karena nama mengandung titik, yang dibaca Recharts sebagai path.
function agregatTrend(rows: Rec[], pembeli: string[], perMinggu: boolean, warna: Record<string, string>) {
  const totalPer: Record<string, number> = {}
  for (const p of pembeli) totalPer[p] = rows.reduce((a, r) => a + Number(r[p] || 0), 0)
  const urut = [...pembeli].sort((a, b) => totalPer[b] - totalPer[a])
  const tampil = urut.slice(0, MAKS_SERI)
  const sisa = urut.slice(MAKS_SERI)

  const seri = tampil.map((nama, i) => ({ key: `s${i}`, nama, warna: warna[nama] }))
  if (sisa.length) seri.push({ key: 'lain', nama: `Lainnya (${sisa.length} pembeli)`, warna: WARNA_LAINNYA })

  const grup = new Map<string, Rec>()
  for (const r of rows) {
    const k = perMinggu ? r.label : r.bulan_lbl
    if (!grup.has(k)) grup.set(k, { label: k, total: 0 })
    const g = grup.get(k)!
    tampil.forEach((nama, i) => {
      const v = Number(r[nama] || 0)
      g[`s${i}`] = (g[`s${i}`] || 0) + v
      g.total += v
    })
    if (sisa.length) {
      const v = sisa.reduce((a, n) => a + Number(r[n] || 0), 0)
      g.lain = (g.lain || 0) + v
      g.total += v
    }
  }
  return { data: Array.from(grup.values()), seri }
}

function TrendMingguanCard() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(0)  // 0 = semua bulan dalam tahun
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setD(null)
    try {
      const params: Rec = { tahun }
      if (bulan) params.bulan = bulan
      const { data } = await api.get('/dashboard/trend-jual-mingguan', { params })
      setD(data)
    } catch { /* noop */ }
    finally  { setLoading(false) }
  }, [tahun, bulan])

  useEffect(() => { load() }, [load])

  const urlUnduh = () => `/api/dashboard/trend-jual-mingguan/download?${
    new URLSearchParams(Object.entries({ tahun, bulan })
      .filter(([, v]) => v != null && String(v) !== '').map(([k, v]) => [k, String(v)]))}`


  const pembeli = d?.pembeli || []
  const rows    = d?.rows || []
  // Tanpa bulan: satu batang per bulan. Dengan bulan: satu batang per minggu di bulan itu.
  const perMinggu = !!bulan
  const warna = petaWarna(pembeli)
  const { data: dataChart, seri } = agregatTrend(rows, pembeli, perMinggu, warna)
  const totalPeriode = dataChart.reduce((a, g) => a + (g.total as number), 0)

  return (
    <div className="card p-4">
      <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
        <div className="text-sm font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
          <Activity size={14} className="inline mr-1"/> Trend Penjualan per Pembeli (m³) <span className="font-normal normal-case" style={{ color:'var(--c-text3)' }}>· {perMinggu ? 'per minggu' : 'per bulan'} · detail mingguan di Excel</span>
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
        <KartuMuat />
      ) : rows.length === 0 ? (
        <div className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
      ) : (
        <>
          <div className="text-xs mb-1" style={{ color:'var(--c-text3)' }}>
            Total {bulan ? BULAN_NAMES[bulan] + ' ' + tahun : tahun} · <span className="font-bold" style={{ color:'var(--c-text)' }}>{fmtV(totalPeriode)} m³</span>
          </div>
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={dataChart} margin={{ top:8, right:12, left:0, bottom:4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false}/>
              <XAxis dataKey="label" tick={{ fontSize:11, fill:'#475569' }}
                tickLine={false} axisLine={{ stroke:'#cbd5e1' }}/>
              <YAxis tick={{ fontSize:11, fill:'#475569' }} width={56}
                tickLine={false} axisLine={false} tickFormatter={(v)=>fmt(v)}/>
              <Tooltip
                cursor={{ fill:'#f1f5f9' }}
                contentStyle={{ background:'#0f172a', border:'none', borderRadius:8, padding:'8px 10px' }}
                labelStyle={{ color:'#f1f5f9', fontWeight:600, fontSize:11 }}
                itemStyle={{ color:'#e2e8f0', fontSize:11 }}
                formatter={(v, nama)=>[fmtV(v)+' m³', nama]}
                labelFormatter={(l)=>String(l)}/>
              {seri.map((s, i) => (
                <Bar key={s.key} dataKey={s.key} name={s.nama} stackId="pembeli"
                  fill={s.warna} stroke="#fff" strokeWidth={2}
                  radius={i === seri.length - 1 ? [3, 3, 0, 0] : 0}
                  isAnimationActive={false}/>
              ))}
            </BarChart>
          </ResponsiveContainer>
          {/* Keterangan = legenda + label langsung. Teks memakai warna tinta; swatch hanya penanda. */}
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs" aria-label="Keterangan pembeli">
            {seri.map(sr => (
              <li key={sr.key} className="flex items-center gap-1.5">
                <span aria-hidden style={{ width:10, height:10, borderRadius:2, background:sr.warna, flexShrink:0 }}/>
                <span style={{ color:'var(--c-text)' }}>{sr.nama}</span>
                <span className="font-mono" style={{ color:'var(--c-text2)' }}>
                  {fmtV(dataChart.reduce((acc, g) => acc + ((g[sr.key] as number) || 0), 0))} m³
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

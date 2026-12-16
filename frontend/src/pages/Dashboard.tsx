import { useEffect, useState, useCallback } from 'react'
import RuangKerja from '../components/RuangKerja'
import { useNavigate } from 'react-router-dom'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend, PieChart, Pie, Cell, LabelList,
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
import KpiStrip, { rincianBV } from '../components/KpiStrip'
import { OPSI_KELOMPOK, labelOpsi } from '../components/Saring'
import ChipFilter from '../components/ChipFilter'

import { fmtInt as fmt, fmtVol as fmtV, fmtNum, fmtBulan } from '../utils/fmt'

import type { Rec } from '../types/data'
import Spinner from '../components/Spinner'
import { KartuMuat } from '../components/LayarMuat'
const BULAN_NAMES = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']

const C = {
  teal:'var(--t-grafik-teal)', blue:'var(--t-grafik-biru)', amber:'var(--c-warn)', red:'var(--c-danger)',
  slate:'var(--t-grafik-slate)', violet:'var(--t-ungu-kuat)',
}

const KELOMPOK_COLOR: Record<string, string> = { Meranti:'var(--t-grafik-teal)', RC:'var(--t-grafik-biru)', KI:'var(--c-warn)' }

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
  // kartu tren mingguan baru tampil setelah overview selesai: permintaannya dimulai sekarang, bersamaan
  useEffect(() => { mulaiTrend({ tahun: new Date().getFullYear() }) }, [])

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
        <label className="pf-label">Tahun</label>
        <select aria-label="Tahun" className="input" value={fTahun}
          onChange={e => { setFTahun(e.target.value); if (!e.target.value) setFBulan('') }}>
          <option value="">Semua tahun</option>
          {Array.from({ length: 8 }, (_, i) => new Date().getFullYear() - i).map(y => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <label className="pf-label">Bulan</label>
        <select aria-label="Bulan" className="input" value={fBulan} disabled={!fTahun} title={fTahun ? '' : 'Pilih tahun dulu'}
          onChange={e => setFBulan(e.target.value)}>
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


  const trendMerged = mergeTrend(data.trend_stok || [], data.trend_lhp || [], data.trend_jual || [])


  return (
    <div className="space-y-4">
      {/* Chip periode aktif + KPI utama (selalu terlihat) */}
      <div className="card overflow-hidden">
        <ChipFilter
          chip={[
            { label: 'Tahun', nilai: fTahun, hapus: () => { setFTahun(''); setFBulan('') } },
            { label: 'Bulan', nilai: fBulan && BULAN_NAMES[+fBulan], hapus: () => setFBulan('') },
          ]}
          bersihkan={() => { setFTahun(''); setFBulan('') }} />
        <RuangKerja/>
        <KpiStrip items={[
          { label: 'Stok Aktif', ikon: TreePine, warna: C.teal, nilai: `${fmtV(k.stok_volume)} m³`,
            sub: `${fmt(k.stok_batang)} batang`, aksi: () => nav('/lhp'),
            rincian: [
              rincianBV(data.stok_kelompok, 'kelompok_jenis', 'Kelompok', { nama: v => labelOpsi(OPSI_KELOMPOK, String(v ?? '')) }),
              rincianBV(data.stok_diameter, 'kelompok_diameter', 'Kelas diameter'),
            ] },
          { label: 'LHP Total', ikon: Package, warna: C.blue, nilai: `${fmtV(k.lhp_total_volume)} m³`,
            sub: `${fmt(k.lhp_total_batang)} batang · ${k.jumlah_lhp} LHP`,
            // per blok; server lama (tanpa `lhp_blok`) tetap memunculkan kartu dengan rincian per status
            rincian: [rincianBV(data.lhp_blok, 'blok', 'Blok',
              { judul: `${fmt(k.jumlah_lhp)} dokumen LHP dari ${fmt(k.jumlah_blok)} blok` }) ?? {
              kolom: ['Status batang', 'Batang'],
              baris: ([['Aktif', k.lhp_aktif_batang], ['Terjual', k.lhp_terjual_batang], ['Dibucking', k.lhp_dibucking_batang]] as [string, number][])
                .filter(([, n]) => Number(n) > 0).map(([l, n]) => [l, fmt(n)]),
              total: ['Jumlah', fmt(k.lhp_total_batang)],
              catatan: `${fmt(k.jumlah_lhp)} dokumen LHP dari ${fmt(k.jumlah_blok)} blok`,
            }] },
          { label: filterActive ? `Penjualan ${fBulan ? BULAN_NAMES[+fBulan] + ' ' : ''}${fTahun || ''}`.trim() : 'Penjualan Bulan Ini',
            ikon: ShoppingCart, warna: C.amber, nilai: `${fmtV(p.bulan_volume)} m³`,
            sub: `${fmt(p.bulan_batang)} batang · ${p.bulan_skshhk || 0} SKSHHK`, aksi: () => nav('/penjualan'),
            rincian: [rincianBV([...(data.trend_jual || [])].reverse().slice(0, 6), 'bulan', 'Bulan',
              { judul: '6 bulan terakhir (tanpa penyaring periode)', nama: v => fmtBulan(v as string) })] },
          { label: filterActive ? 'Penjualan (periode)' : 'Penjualan Keseluruhan',
            ikon: Activity, warna: C.violet, nilai: `${fmtV(p.total_volume)} m³`,
            sub: `${fmt(p.total_batang)} batang · ${p.total_skshhk || 0} SKSHHK · ${p.tahun_pembeli || 0} pembeli`,
            rincian: [rincianBV(data.top_pembeli, 'pembeli', 'Pembeli', { judul: (data.top_pembeli?.length ?? 0) >= 10 ? '10 pembeli teratas menurut volume' : undefined, batas: 5 })] },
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
        <div className="text-sm font-semibold uppercase tracking-wider mb-1" style={{ color:'var(--c-text2)' }}>
          Trend 12 Bulan - Stok Kayu & Penjualan (m³)
        </div>
        <div className="text-xs mb-3" style={{ color:'var(--c-text3)' }}>
          Stok akhir bulan termasuk potongan bucking; lapisan biru di atas = LHP bulan itu.
        </div>
        {trendMerged.length === 0 ? (
          <div className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
        ) : (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={trendMerged} barGap={8} barCategoryGap="18%" margin={{ top:18, right:8, left:0, bottom:0 }}>
              <CartesianGrid stroke="var(--c-border)" strokeDasharray="2 4" vertical={false}/>
              <XAxis dataKey="bulan" tick={TIK} tickLine={false} axisLine={{ stroke:'var(--c-border2)' }}
                tickFormatter={(v)=>fmtBulan(v)}/>
              <YAxis tick={TIK} width={56} tickLine={false} axisLine={false} tickCount={5} tickFormatter={(v)=>fmt(v)}/>
              <Tooltip cursor={{ fill:'var(--c-blue3)' }} content={<TooltipStok/>}/>
              <Legend wrapperStyle={{ fontSize:12 }}/>
              <Bar dataKey="stok_lama" name="Stok kayu" stackId="stok" fill={C.teal} maxBarSize={30} isAnimationActive={false}/>
              <Bar dataKey="stok_lhp" name="LHP" stackId="stok" fill={C.blue} maxBarSize={30} isAnimationActive={false}>
                {/* label di puncak tumpukan = total stok akhir bulan */}
                <LabelList dataKey="stok_total" position="top" fontSize={9} fill="var(--c-text2)"
                  formatter={(v: unknown) => fmtNum(Number(v), 2)}/>
              </Bar>
              <Bar dataKey="jual_vol" name="Penjualan" fill={C.amber} maxBarSize={30} isAnimationActive={false}>
                <LabelList dataKey="jual_vol" position="top" fontSize={9} fill="var(--c-text2)"
                  formatter={(v: unknown) => fmtNum(Number(v), 2)}/>
              </Bar>
            </BarChart>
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
                      <td><span className="badge" style={{ background:`color-mix(in srgb, ${KELOMPOK_COLOR[r.kelompok_jenis]} 13%, transparent)`, color:KELOMPOK_COLOR[r.kelompok_jenis] }}>{r.kelompok_jenis}</span></td>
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
                <CartesianGrid strokeDasharray="3 3" stroke="var(--c-border)"/>
                <XAxis type="number" tick={TIK}/>
                <YAxis dataKey="kelompok_diameter" type="category" tick={TIK} width={80}/>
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
            <MapPin size={14} className="inline mr-1"/> Stok Aktif per Blok RKT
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

/** LHC vs LHP per blok: pohon LHC yang batangnya sudah masuk LHP (barcode LHP tanpa akhiran .NN = barcode LHC). */
function LhcVsLhpCard({ data }: { data: Rec }) {
  const t = data?.total || {}
  const rows: Rec[] = data?.blok || []
  const persen = (lhc: unknown, sel: unknown) => Number(lhc) > 0 ? (Number(sel) / Number(lhc)) * 100 : 0
  const warna = (v: unknown) => Number(v) > 0 ? C.red : C.teal
  return (
    <div className="card p-4">
      <div className="text-sm font-semibold mb-1" style={{ color:'var(--c-text)' }}>
        <Layers size={14} className="inline mr-1"/> LHC & LHP per Blok
      </div>
      <div className="text-xs mb-3" style={{ color:'var(--c-text3)' }}>
        Pohon LHC yang batangnya sudah masuk LHP. Selisih = volume LHC − volume LHP.
      </div>
      {rows.length === 0 ? (
        <div className="text-center py-4 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</div>
      ) : (
        <table className="tbl text-xs">
          <thead><tr>
            <th>Blok</th>
            <th className="num">Pohon LHC</th><th className="num">Volume LHC (m³)</th>
            <th className="num">Batang LHP</th><th className="num">Volume LHP (m³)</th>
            <th className="num">Selisih (m³)</th><th className="num">Selisih (%)</th>
          </tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.blok}>
                <td className="whitespace-nowrap">{r.blok}</td>
                <td className="num font-mono">{fmt(r.lhc_pohon)}</td>
                <td className="num font-mono">{fmtV(r.lhc_volume)}</td>
                <td className="num font-mono">{fmt(r.lhp_batang)}</td>
                <td className="num font-mono">{fmtV(r.lhp_volume)}</td>
                <td className="num font-mono" style={{ color: warna(r.selisih_volume) }}>{fmtV(r.selisih_volume)}</td>
                <td className="num font-mono" style={{ color: warna(r.selisih_volume) }}>{fmtNum(persen(r.lhc_volume, r.selisih_volume), 2)}%</td>
              </tr>
            ))}
            {rows.length > 1 && (
              <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                <td>Jumlah</td>
                <td className="num font-mono">{fmt(t.lhc_pohon)}</td>
                <td className="num font-mono">{fmtV(t.lhc_volume)}</td>
                <td className="num font-mono">{fmt(t.lhp_batang)}</td>
                <td className="num font-mono">{fmtV(t.lhp_volume)}</td>
                <td className="num font-mono" style={{ color: warna(t.selisih_volume) }}>{fmtV(t.selisih_volume)}</td>
                <td className="num font-mono" style={{ color: warna(t.selisih_volume) }}>{fmtNum(persen(t.lhc_volume, t.selisih_volume), 2)}%</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  )
}

interface BarisTrend { bulan: string; stok_lama: number; stok_lhp: number; stok_total: number; lhp_vol: number; jual_vol: number }

// Sumbu bulan = 12 bulan dari `trend_stok` (selalu lengkap); LHP & penjualan diisi 0 bila kosong.
function mergeTrend(stok: Rec[], lhp: Rec[], jual: Rec[]): BarisTrend[] {
  const vol = (rows: Rec[]) => new Map(rows.map(r => [r.bulan, Number(r.volume || 0)]))
  const l = vol(lhp), j = vol(jual)
  return stok.map(r => {
    const stok_lama = Number(r.stok_lama || 0), stok_lhp = Number(r.stok_lhp || 0)
    return { bulan: r.bulan, stok_lama, stok_lhp, stok_total: stok_lama + stok_lhp,
             lhp_vol: l.get(r.bulan) || 0, jual_vol: j.get(r.bulan) || 0 }
  })
}

function TooltipStok({ active, payload }: { active?: boolean; payload?: { payload: BarisTrend }[] }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  const baris: [string, number, string?][] = [
    ['Stok akhir bulan', r.stok_total],
    ['LHP masuk', r.lhp_vol, C.blue],
    ['Penjualan', r.jual_vol, C.amber],
  ]
  return (
    <div style={{ background:'var(--c-surface3)', border:'1px solid var(--c-border2)', borderRadius:6, padding:'6px 10px', fontSize:11 }}>
      <div style={{ color:'var(--c-text)', fontWeight:600, marginBottom:2 }}>{fmtBulan(r.bulan)}</div>
      <table><tbody>{baris.map(([lbl, v, w]) => (
        <tr key={lbl}>
          <td style={{ color: w || 'var(--c-text2)', whiteSpace:'pre', paddingRight:12 }}>{lbl}</td>
          <td className="num" style={{ color:'var(--c-text)', fontVariantNumeric:'tabular-nums' }}>{fmtV(v)} m³</td>
        </tr>))}</tbody></table>
    </div>
  )
}

// Baris = satu minggu (bila bulan dipilih) atau satu bulan (`bulanan` dari backend, dihitung dari
// tanggal SKSHHK). Jangan menjumlah minggu menjadi bulan: satu minggu bisa melintasi dua bulan.
function agregatTrend(rows: Rec[], pembeli: string[]) {
  const grup = new Map<string, { label: string; total: number; per: Record<string, number> }>()
  for (const r of rows) {
    const k: string = r.label
    if (!grup.has(k)) grup.set(k, { label: k, total: 0, per: {} })
    const g = grup.get(k)!
    for (const p of pembeli) {
      const v = Number(r[p] || 0)
      g.per[p] = (g.per[p] || 0) + v
      g.total += v
    }
  }
  return Array.from(grup.values())
}

const TIK = { fontSize: 11, fill: 'var(--c-text2)' }

// trend mingguan yang sudah diminta lebih dulu oleh Dashboard (dipakai sekali oleh kartu)
let trendAwal: { kunci: string, janji: Promise<Rec> } | null = null
function mintaTrend(params: Rec): Promise<Rec> {
  return api.get('/dashboard/trend-jual-mingguan', { params }).then(r => r.data)
}
function mulaiTrend(params: Rec) {
  const janji = mintaTrend(params)
  janji.catch(() => {})
  trendAwal = { kunci: JSON.stringify(params), janji }
}
function ambilTrend(params: Rec): Promise<Rec> {
  const awal = trendAwal
  trendAwal = null
  return awal?.kunci === JSON.stringify(params) ? awal.janji : mintaTrend(params)
}

function TrendMingguanCard() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(0)  // 0 = semua bulan dalam tahun
  const [pilih, setPilih] = useState<string | null>(null)  // pembeli yang disorot
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setD(null)
    try {
      const params: Rec = { tahun }
      if (bulan) params.bulan = bulan
      setD(await ambilTrend(params))
    } catch { /* noop */ }
    finally  { setLoading(false) }
  }, [tahun, bulan])

  useEffect(() => { load() }, [load])

  const urlUnduh = () => `/api/dashboard/trend-jual-mingguan/download?${
    new URLSearchParams(Object.entries({ tahun, bulan })
      .filter(([, v]) => v != null && String(v) !== '').map(([k, v]) => [k, String(v)]))}`

  const pembeli: string[] = d?.pembeli || []
  const rows: Rec[]       = d?.rows || []
  // Tanpa bulan: satu batang per bulan. Dengan bulan: satu batang per minggu di bulan itu.
  const perMinggu = !!bulan
  const grup = agregatTrend(perMinggu ? rows : (d?.bulanan || []), pembeli)
  const aktif = pilih && pembeli.includes(pilih) ? pilih : null

  // Peringkat pembeli (kanan) dan batang (kiri) dari satu sumber yang sama.
  const peringkat = pembeli
    .map(nama => ({ nama, vol: grup.reduce((a, g) => a + (g.per[nama] || 0), 0) }))
    .sort((a, b) => b.vol - a.vol)
  const totalSemua = peringkat.reduce((a, r) => a + r.vol, 0)
  const terbesar = peringkat[0]?.vol || 0
  const dataChart = grup.map(g => ({ label: g.label, nilai: aktif ? (g.per[aktif] || 0) : g.total }))
  const totalTampil = aktif ? (peringkat.find(r => r.nama === aktif)?.vol || 0) : totalSemua
  const rata = dataChart.length ? totalTampil / dataChart.length : 0
  const puncak = dataChart.reduce((m, r) => (r.nilai > m.nilai ? r : m), { label: '-', nilai: 0 })
  const satuan = perMinggu ? 'minggu' : 'bulan'

  return (
    <div className="card p-4">
      <div className="flex flex-wrap gap-2 items-center justify-between mb-3">
        <div className="text-sm font-semibold uppercase tracking-wider" style={{ color:'var(--c-text2)' }}>
          <Activity size={14} className="inline mr-1"/> Trend Penjualan per Pembeli (m³) <span className="font-normal normal-case" style={{ color:'var(--c-text3)' }}>· per {satuan} · detail mingguan di Excel</span>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <select className="input text-sm shrink-0" style={{ width: 'auto' }} value={bulan}
            onChange={e=>setBulan(Number(e.target.value))}>
            <option value={0}>Semua Bulan</option>
            {BULAN_NAMES.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
          <select className="input text-sm shrink-0" style={{ width: 'auto' }} value={tahun}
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
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-5">
          {/* Kiri: volume per bulan/minggu. Satu warna; yang disorot pembeli terpilih. */}
          <div>
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-2">
              <div>
                <div className="text-xs" style={{ color:'var(--c-text3)' }}>{aktif || 'Semua pembeli'}</div>
                <div className="text-xl font-bold font-mono leading-tight">{fmtV(totalTampil)} <span className="text-xs font-normal" style={{ color:'var(--c-text2)' }}>m³</span></div>
              </div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>
                Rata-rata per {satuan} <span className="font-mono font-semibold" style={{ color:'var(--c-text)' }}>{fmtV(rata)}</span>
              </div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>
                Tertinggi <span className="font-semibold" style={{ color:'var(--c-text)' }}>{puncak.label}</span> · <span className="font-mono">{fmtV(puncak.nilai)}</span>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={dataChart} margin={{ top:20, right:8, left:0, bottom:0 }}>
                <CartesianGrid stroke="var(--c-border)" strokeDasharray="2 4" vertical={false}/>
                <XAxis dataKey="label" tick={TIK} tickLine={false} axisLine={{ stroke:'var(--c-border2)' }}/>
                <YAxis tick={TIK} width={48} tickLine={false} axisLine={false}
                  tickCount={5} tickFormatter={(v)=>fmt(v)}/>
                <Tooltip
                  cursor={{ fill:'var(--c-blue3)' }}
                  contentStyle={{ background:'var(--c-surface3)', border:'1px solid var(--c-border2)', borderRadius:6, padding:'6px 10px' }}
                  labelStyle={{ color:'var(--c-text)', fontWeight:600, fontSize:11 }}
                  itemStyle={{ color:'var(--c-text2)', fontSize:11 }}
                  formatter={(v)=>[fmtV(v)+' m³', aktif || 'Semua pembeli']}/>
                <Bar dataKey="nilai" fill="var(--c-blue2)" radius={[3, 3, 0, 0]} maxBarSize={44}
                  isAnimationActive={false}>
                  <LabelList dataKey="nilai" position="top" fontSize={10} fill="var(--c-text2)"
                    formatter={(v: unknown) => Number(v) > 0 ? fmtV(Number(v)) : ''}/>
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Kanan: peringkat pembeli. Klik untuk menyorot trennya; klik lagi untuk kembali ke semua. */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-semibold uppercase tracking-wider" style={{ color:'var(--c-text3)' }}>Pembeli</div>
              {aktif && (
                <button className="text-xs underline" style={{ color:'var(--c-blue)' }}
                  onClick={() => setPilih(null)}>Tampilkan semua</button>
              )}
            </div>
            <ul className="space-y-1" style={{ maxHeight: 300, overflowY: 'auto' }}>
              {peringkat.map(r => {
                const sorot = r.nama === aktif
                const redup = !!aktif && !sorot
                return (
                  <li key={r.nama}>
                    <button type="button" onClick={() => setPilih(sorot ? null : r.nama)}
                      aria-pressed={sorot}
                      className="w-full text-left rounded px-2 py-1.5"
                      style={{
                        background: sorot ? 'var(--c-blue3)' : 'transparent',
                        opacity: redup ? 0.55 : 1,
                        border: '1px solid ' + (sorot ? 'var(--c-blue)' : 'transparent'),
                      }}>
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="truncate font-semibold" title={r.nama}>{r.nama}</span>
                        <span className="font-mono shrink-0">{fmtV(r.vol)}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <div className="flex-1 h-1.5 rounded-full" style={{ background:'var(--c-border)' }}>
                          <div className="h-full rounded-full"
                            style={{ width: `${terbesar > 0 ? (r.vol / terbesar) * 100 : 0}%`, background:'var(--c-blue2)' }}/>
                        </div>
                        <span className="text-[11px] font-mono w-11 text-right" style={{ color:'var(--c-text2)' }}>
                          {fmtNum(totalSemua > 0 ? (r.vol / totalSemua) * 100 : 0, 1)}%
                        </span>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

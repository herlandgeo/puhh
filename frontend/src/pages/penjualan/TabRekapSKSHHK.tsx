/**
 * Rekap SKSHHK: batang & volume KBS / KBB per jenis kayu tiap SKSHHK + Excel.
 * Tetap tab Penjualan; dipisah ke berkas sendiri supaya PenjualanPage tidak terlalu besar.
 */
import { useState, useEffect, useCallback } from 'react'
import { Search, RefreshCw, FileText } from 'lucide-react'
import api from '../../utils/api'
import Spinner from '../../components/Spinner'
import TombolPratinjau from '../../components/TombolPratinjau'
import { fmtVol as fmtV, fmtTglSlash as fmtTgl, fmtBulan } from '../../utils/fmt'
import type { Rec } from '../../types/data'

/** 36 bulan terakhir, terbaru dulu */
const bulanOpts = (() => {
  const now = new Date(), opts = []
  for (let i = 0; i < 36; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const val = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`
    opts.push({ val, lbl: fmtBulan(val) })
  }
  return opts
})()

export function TabRekapSKSHHK() {
  const [fil,      setFil]      = useState({ bulan:'', customer:'', kelompok_jenis:'' })
  const [inputCust,setInputCust]= useState('')
  const [rows,     setRows]     = useState<Rec[]>([])
  const [totals,   setTotals]   = useState<Rec>({})
  const [loading,  setLoading]  = useState(true)
  const BULAN = bulanOpts

  const load = useCallback(async (f = fil) => {
    setLoading(true)
    try {
      const params: Rec = {}
      if (f.bulan)          params.bulan          = f.bulan
      if (f.customer)       params.customer       = f.customer
      if (f.kelompok_jenis) params.kelompok_jenis = f.kelompok_jenis
      const { data } = await api.get('/penjualan/rekap_skshhk', { params })
      setRows(data.rows || [])
      setTotals(data.totals || {})
    } catch { setRows([]); setTotals({}) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load({ bulan:'', customer:'', kelompok_jenis:'' }) }, [])

  const applyFilter = () => {
    const f = { ...fil, customer: inputCust }
    setFil(f); load(f)
  }
  const resetFilter = () => {
    const f = { bulan:'', customer:'', kelompok_jenis:'' }
    setFil(f); setInputCust(''); load(f)
  }

  // querystring rekap SKSHHK - dipakai tombol pratinjau & unduhan
  const qsRekapSks = () => {
    const p = new URLSearchParams({ format: 'excel' })
    if (fil.bulan)          p.set('bulan',          fil.bulan)
    if (fil.customer)       p.set('customer',       fil.customer)
    if (fil.kelompok_jenis) p.set('kelompok_jenis', fil.kelompok_jenis)
    return p.toString()
  }


  const bulanLabel = fil.bulan ? fmtBulan(fil.bulan) : 'Semua bulan'

  return (
    <div className="space-y-4">
      {/* Penyaring: baris .bf seperti tab Laporan lain */}
      <div className="bf p-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="label" htmlFor="rs-bulan">Bulan</label>
            <select id="rs-bulan" className="input" value={fil.bulan}
              onChange={e => setFil(f=>({...f, bulan:e.target.value}))}>
              <option value="">Semua bulan</option>
              {BULAN.map(o=><option key={o.val} value={o.val}>{o.lbl}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="rs-pembeli">Pembeli</label>
            <input id="rs-pembeli" className="input" placeholder="Nama pembeli…"
              value={inputCust} onChange={e=>setInputCust(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&applyFilter()}/>
          </div>
          <div>
            <label className="label" htmlFor="rs-kelompok">Kelompok Jenis</label>
            <select id="rs-kelompok" className="input" value={fil.kelompok_jenis}
              onChange={e=>setFil(f=>({...f,kelompok_jenis:e.target.value}))}>
              <option value="">Semua kelompok jenis</option>
              <option value="Meranti">Meranti</option>
              <option value="RC">Rimba Campuran</option>
            </select>
          </div>
        </div>
        <div className="flex gap-2 mt-3">
          <button onClick={applyFilter} disabled={loading} className="btn btn-primary btn-sm">
            {loading ? <RefreshCw size={13} className="animate-spin"/> : <Search size={13}/>} Tampilkan
          </button>
          <button onClick={resetFilter} className="btn btn-secondary btn-sm">Bersihkan</button>
          <div className="flex-1"/>
          <button onClick={()=>window.print()} className="btn btn-secondary btn-sm" title="Cetak / PDF">
            <FileText size={13}/> PDF
          </button>
          <TombolPratinjau kelas="btn-primary" label="Excel" disabled={rows.length === 0}
            judul="Pratinjau & cetak Rekap SKSHHK — tombol unduh ada di dalamnya"
            target={() => `/api/penjualan/rekap-skshhk/export?${qsRekapSks()}`}/>
        </div>
      </div>

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <span className="font-semibold text-sm" style={{color:'var(--c-text)'}}>
              KBS &amp; KBB per jenis kayu
            </span>
            <span className="ml-3 text-xs" style={{color:'var(--c-text3)'}}>
              Periode: {bulanLabel}{fil.customer ? ` · ${fil.customer}` : ''}{fil.kelompok_jenis ? ` · ${fil.kelompok_jenis}` : ''}
            </span>
          </div>
          {rows.length>0 && <span className="text-xs" style={{color:'var(--c-text3)'}}>{rows.length} baris</span>}
        </div>

        {loading ? (
          <div className="p-10 text-center">
            <Spinner size={32} className="ld-tengah mb-2" />
            <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat data…</div>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm" style={{color:'var(--c-text2)'}}>Belum ada data yang cocok dengan penyaring.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2} className="ctr">Tanggal</th>
                  <th rowSpan={2}>Pembeli</th>
                  <th rowSpan={2} className="ctr">No. SKSHHK</th>
                  <th rowSpan={2} className="ctr">Kelompok</th>
                  <th rowSpan={2}>Jenis kayu</th>
                  <th colSpan={2} className="ctr">KBS (Ø 20-29 cm)</th>
                  <th colSpan={2} className="ctr">KBB (Ø ≥ 30 cm)</th>
                  <th colSpan={2} className="ctr">Total</th>
                </tr>
                <tr>
                  <th className="num">Batang</th><th className="num">Volume (m³)</th>
                  <th className="num">Batang</th><th className="num">Volume (m³)</th>
                  <th className="num">Batang</th><th className="num">Volume (m³)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r,i)=>{
                  const bks = Number(r.batang_kbs||0), vks = Number(r.volume_kbs||0)
                  const bkb = Number(r.batang_kbb||0), vkb = Number(r.volume_kbb||0)
                  return (
                    <tr key={i}>
                      <td className="ctr font-mono text-xs" style={{color:'var(--c-text2)'}}>{fmtTgl(r.tanggal)}</td>
                      <td className="font-medium" style={{maxWidth:180,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}} title={r.customer}>{r.customer}</td>
                      <td className="ctr font-mono text-xs" style={{color:'var(--c-accent)'}}>{r.no_skshhk}</td>
                      <td className="ctr" style={{whiteSpace:'nowrap'}}>{r.kelompok_jenis==='Meranti'
                        ? <span className="badge badge-teal">Meranti</span>
                        : <span className="badge badge-blue">{r.kelompok_jenis==='RC' ? 'Rimba Campuran' : r.kelompok_jenis}</span>}</td>
                      <td>{r.jenis_kayu}</td>
                      <td className="num font-mono">{bks||'-'}</td>
                      <td className="num font-mono">{bks?fmtV(vks):'-'}</td>
                      <td className="num font-mono">{bkb||'-'}</td>
                      <td className="num font-mono">{bkb?fmtV(vkb):'-'}</td>
                      <td className="num font-mono font-bold">{Number(r.total_batang||0)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(Number(r.total_volume||0))}</td>
                    </tr>
                  )
                })}
                <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                  <td colSpan={5} className="ctr">Total</td>
                  <td className="num font-mono">{totals.batang_kbs??0}</td>
                  <td className="num font-mono">{fmtV(totals.volume_kbs)}</td>
                  <td className="num font-mono">{totals.batang_kbb??0}</td>
                  <td className="num font-mono">{fmtV(totals.volume_kbb)}</td>
                  <td className="num font-mono">{totals.total_batang??0}</td>
                  <td className="num font-mono" style={{color:'var(--c-accent)'}}>{fmtV(totals.total_volume)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {rows.length>0 && (
          <div className="px-5 py-2 text-xs" style={{color:'var(--c-text3)',borderTop:'1px solid var(--c-border)'}}>
            KBS = Kayu Bulat Sedang (Ø 20-29 cm) &nbsp;·&nbsp; KBB = Kayu Bulat Besar (Ø ≥ 30 cm)
          </div>
        )}
      </div>
    </div>
  )
}

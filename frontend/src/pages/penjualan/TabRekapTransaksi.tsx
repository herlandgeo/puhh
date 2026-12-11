/**
 * Rekapitulasi penjualan di layar: kelompok jenis × diameter, pembeli, blok RKT, bulan, PO.
 * Tetap tab Penjualan; dipisah ke berkas sendiri supaya PenjualanPage tidak terlalu besar.
 */
import { useState, useEffect, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import api from '../../utils/api'
import Spinner from '../../components/Spinner'
import SorotPo from '../../components/KartuPo'
import { fmtVol as fmtV, fmtNum as fmtN } from '../../utils/fmt'
import type { Rec } from '../../types/data'

export function TabRekapTransaksi() {
  const [rekap,    setRekap]    = useState<Rec | null>(null)
  const [loading,  setLoading]  = useState(true)
  const [filters,  setFilters]  = useState({ tgl_dari:'', tgl_ke:'', pembeli:'', bulan:'' })

  const load = async (f=filters) => {
    setLoading(true)
    try {
      const { data } = await api.get('/penjualan/rekap', { params: f })
      setRekap(data)
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  const TH = ({title}: { title: ReactNode }) => (
    <div className="px-4 py-2 font-semibold text-sm"
      style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>{title}</div>
  )

  return (
    <div className="space-y-4">
      {/* Penyaring: baris .bf seperti tab Laporan lain */}
      <div className="bf">
        <div className="flex flex-wrap gap-3 items-end">
          <label className="flex flex-col gap-0.5"><span className="pf-label">Bulan</span>
            <input className="input w-auto" type="month" value={filters.bulan}
              onChange={e => setFilters(f=>({...f,bulan:e.target.value}))}/></label>
          <label className="flex flex-col gap-0.5"><span className="pf-label">atau dari tanggal</span>
            <input className="input w-auto" type="date" value={filters.tgl_dari}
              onChange={e => setFilters(f=>({...f,tgl_dari:e.target.value}))}/></label>
          <label className="flex flex-col gap-0.5"><span className="pf-label">sampai tanggal</span>
            <input className="input w-auto" type="date" value={filters.tgl_ke}
              onChange={e => setFilters(f=>({...f,tgl_ke:e.target.value}))}/></label>
          <label className="flex flex-col gap-0.5"><span className="pf-label">Pembeli</span>
            <input className="input" style={{maxWidth:200}} placeholder="Semua pembeli" value={filters.pembeli}
              onChange={e => setFilters(f=>({...f,pembeli:e.target.value}))}/></label>
          <button className="btn btn-primary btn-sm" onClick={() => load(filters)}><Search size={13}/> Terapkan</button>
          <button className="btn btn-secondary btn-sm" onClick={() => { const f={tgl_dari:'',tgl_ke:'',pembeli:'',bulan:''}; setFilters(f); load(f) }}>Bersihkan</button>
        </div>
      </div>

      {loading ? (
        <div className="card p-8 text-center">
          <Spinner size={32} className="ld-tengah mb-2" />
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
        </div>
      ) : !rekap ? <div className="card p-8 text-center text-sm" style={{ color:'var(--c-text2)' }}>Rekapitulasi gagal dimuat. Tekan Terapkan untuk mencoba lagi.</div> : (<>

        {/* Rekap Kelompok Jenis x Diameter */}
        <div className="card overflow-hidden">
          <TH title="Rekapitulasi Per Kelompok Jenis & Kelompok Diameter"/>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Kelompok Jenis</th><th>Kelompok Diameter</th>
                <th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th>
              </tr></thead>
              <tbody>{(() => {
                const data = rekap.per_kelompok_diameter || []
                if (!data.length) return <tr><td colSpan={5} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                const groups: Rec = {}
                data.forEach((r: Rec) => { if (!groups[r.kelompok_jenis]) groups[r.kelompok_jenis]=[]; groups[r.kelompok_jenis].push(r) })
                const totalVol = data.reduce((a: number,r: Rec)=>a+Number(r.volume),0)
                const rows = []
                Object.entries(groups).forEach(([kel, items]) => {
                  const subtotBtg = items.reduce((a: number,r: Rec)=>a+Number(r.batang),0)
                  const subtotVol = items.reduce((a: number,r: Rec)=>a+Number(r.volume),0)
                  items.forEach((r: Rec, i: number) => rows.push(
                    <tr key={`${kel}-${r.kel_diam}`} style={{ borderTop:i===0?'2px solid var(--c-border)':undefined }}>
                      {i===0 && <td rowSpan={items.length+1} className="align-middle font-bold"
                        style={{ borderRight:'1px solid var(--c-border)', verticalAlign:'middle' }}>
                        {kel==='Meranti'?<span className="badge badge-teal">Meranti</span>:<span className="badge badge-blue">RC</span>}
                      </td>}
                      <td className="text-xs font-mono" style={{color:'var(--c-text2)'}}>{r.kel_diam}</td>
                      <td className="num font-mono">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                      <td className="num text-xs font-mono" style={{color:'var(--c-text2)'}}>
                        {totalVol>0?((r.volume/totalVol)*100).toFixed(1)+'%':'-'}
                      </td>
                    </tr>
                  ))
                  rows.push(<tr key={`${kel}-sub`} style={{background:'var(--c-surface2)',fontWeight:700,borderTop:'1px solid var(--c-border)'}}>
                    <td className="text-xs uppercase font-bold" style={{color:'var(--c-text2)'}}>Total {kel}</td>
                    <td className="num font-mono font-bold">{fmtN(subtotBtg)}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(subtotVol)}</td>
                    <td className="num font-mono" style={{color:'var(--c-text2)'}}>{totalVol>0?((subtotVol/totalVol)*100).toFixed(1)+'%':'-'}</td>
                  </tr>)
                })
                const gt = data.reduce((a: Rec,r: Rec)=>({batang:a.batang+Number(r.batang),vol:a.vol+Number(r.volume)}),{batang:0,vol:0})
                rows.push(<tr key="gt" style={{background:'var(--c-accent3)',fontWeight:700,borderTop:'2px solid var(--c-accent2)'}}>
                  <td className="font-bold text-xs uppercase" style={{color:'var(--c-accent)'}}>TOTAL</td>
                  <td className="font-bold text-xs uppercase" style={{color:'var(--c-accent)'}}>KESELURUHAN</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtN(gt.batang)}</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(gt.vol)}</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>100%</td>
                </tr>)
                return rows
              })()}</tbody>
            </table>
          </div>
        </div>



        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per Pembeli */}
          <div className="card overflow-hidden">
            <TH title="Per Pembeli - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Pembeli</th>
                    {typeof rekap.per_pembeli?.[0]?.jml_skshhk !== 'undefined' && (
                      <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    )}
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)',borderBottom:'2px solid var(--t-hijau-garis)'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)',borderBottom:'2px solid var(--t-biru-garis)'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_pembeli?.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                  ) : rekap.per_pembeli?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.pembeli}</td>
                      {typeof r.jml_skshhk !== 'undefined' && (
                        <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                      )}
                      <td className="num font-mono text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtN(r.meranti_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtV(r.meranti_volume)}</td>
                      <td className="num font-mono text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtN(r.rc_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtV(r.rc_volume)}</td>
                      <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                  {rekap.per_pembeli?.length > 0 && (
                    <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                      <td className="text-xs uppercase" style={{color:'var(--c-text2)'}}>
                        Total {rekap.per_pembeli?.length} Pembeli
                      </td>
                      {typeof rekap.per_pembeli?.[0]?.jml_skshhk !== 'undefined' && <td/>}
                      <td className="num font-mono text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtN(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+(r.meranti_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtV(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+Number(r.meranti_volume||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtN(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+(r.rc_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtV(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+Number(r.rc_volume||0),0))}</td>
                      <td className="num font-mono font-bold">{fmtN(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+Number(r.batang||0),0))}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_pembeli?.reduce((a: number,r: Rec)=>a+Number(r.volume||0),0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per Blok */}
          <div className="card overflow-hidden">
            <TH title="Per Blok RKT - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Blok RKT</th>
                    <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)',borderBottom:'2px solid var(--t-hijau-garis)'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)',borderBottom:'2px solid var(--t-biru-garis)'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_blok?.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                  ) : rekap.per_blok?.map((r: Rec,i: number) => {
                    const blokLabel = (r.kode_blok||'-')
                    const totPct = rekap.per_blok?.reduce((a: number,x: Rec)=>a+Number(x.volume||0),0)
                    const pct = totPct > 0 ? ((Number(r.volume||0)/totPct)*100).toFixed(1) : '0.0'
                    return (
                      <tr key={i}>
                        <td>
                          <div className="font-mono font-bold text-xs" style={{color:'var(--c-accent)'}}>{blokLabel}</div>
                          <div className="text-xs" style={{color:'var(--c-text3)'}}>{pct}% dari total</div>
                        </td>
                        <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                        <td className="num font-mono text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtN(r.meranti_batang||0)}</td>
                        <td className="num font-mono font-bold text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtV(r.meranti_volume)}</td>
                        <td className="num font-mono text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtN(r.rc_batang||0)}</td>
                        <td className="num font-mono font-bold text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtV(r.rc_volume)}</td>
                        <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                        <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                      </tr>
                    )
                  })}
                  {rekap.per_blok?.length > 0 && (
                    <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                      <td className="text-xs uppercase" style={{color:'var(--c-text2)'}}>Total {rekap.per_blok?.length} Blok</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.jml_skshhk||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtN(rekap.per_blok?.reduce((a: number,r: Rec)=>a+(r.meranti_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtV(rekap.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.meranti_volume||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtN(rekap.per_blok?.reduce((a: number,r: Rec)=>a+(r.rc_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtV(rekap.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.rc_volume||0),0))}</td>
                      <td className="num font-mono font-bold">{fmtN(rekap.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.batang||0),0))}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.volume||0),0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per Bulan */}
          <div className="card overflow-hidden">
            <TH title="Per Bulan"/>
            <table className="tbl">
              <thead><tr><th>Bulan</th><th className="num">SKSHHK</th><th className="num">Batang</th><th className="num">Volume</th><th className="num">Meranti</th><th className="num">RC</th></tr></thead>
              <tbody>
                {rekap.per_bulan?.length===0 ? (
                  <tr><td colSpan={6} className="text-center py-4" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                ) : rekap.per_bulan?.map((r: Rec,i: number) => (
                  <tr key={i}>
                    <td className="font-mono text-xs">{r.bulan}</td>
                    <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                    <td className="num font-mono">{fmtN(r.batang)}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.meranti_volume)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.rc_volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Per PO / Perjanjian */}
        {rekap.per_po?.length > 0 && (
          <div className="card overflow-hidden">
            <TH title="Per PO / Nomor Perjanjian - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>No. PO / Perjanjian</th>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Pembeli</th>
                    <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)',borderBottom:'2px solid var(--t-hijau-garis)'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)',borderBottom:'2px solid var(--t-biru-garis)'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Batang</th>
                    <th className="num text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_po?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td className="text-xs font-mono font-bold" style={{color:'var(--c-accent)',maxWidth:200}}><SorotPo no={r.po_perjanjian}>{r.po_perjanjian||'-'}</SorotPo></td>
                      <td className="text-xs">{r.pembeli}</td>
                      <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                      <td className="num font-mono text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtN(r.meranti_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'var(--t-hijau-bg)',color:'var(--t-hijau-tx)'}}>{fmtV(r.meranti_volume)}</td>
                      <td className="num font-mono text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtN(r.rc_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'var(--t-biru-bg)',color:'var(--t-biru-tx)'}}>{fmtV(r.rc_volume)}</td>
                      <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                  <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                    <td colSpan={2} className="text-xs uppercase" style={{color:'var(--c-text2)'}}>
                      Total {rekap.per_po?.length} PO/Perjanjian
                    </td>
                    <td className="num font-mono">{fmtN(rekap.per_po?.reduce((a: number,r: Rec)=>a+Number(r.jml_skshhk||0),0))}</td>
                    <td className="num font-mono text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtN(rekap.per_po?.reduce((a: number,r: Rec)=>a+(r.meranti_batang||0),0))}</td>
                    <td className="num font-mono font-bold text-xs" style={{color:'var(--t-hijau-tx)'}}>{fmtV(rekap.per_po?.reduce((a: number,r: Rec)=>a+Number(r.meranti_volume||0),0))}</td>
                    <td className="num font-mono text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtN(rekap.per_po?.reduce((a: number,r: Rec)=>a+(r.rc_batang||0),0))}</td>
                    <td className="num font-mono font-bold text-xs" style={{color:'var(--t-biru-tx)'}}>{fmtV(rekap.per_po?.reduce((a: number,r: Rec)=>a+Number(r.rc_volume||0),0))}</td>
                    <td className="num font-mono font-bold">{fmtN(rekap.per_po?.reduce((a: number,r: Rec)=>a+Number(r.batang||0),0))}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_po?.reduce((a: number,r: Rec)=>a+Number(r.volume||0),0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>)}
    </div>
  )
}

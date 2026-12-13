/**
 * Nominal Penjualan - nilai rupiah penjualan (internal).
 */
import React, { useState, useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import api from '../../utils/api'
import { fmtVol, fmtRp } from '../../utils/fmt'
import Spinner, { EmptyState } from '../../components/Spinner'
import { tahunOptions } from '../../utils/tahun'
import TombolPratinjau from '../../components/TombolPratinjau'
import type { Rec } from '../../types/data'

export function TabNominal() {
  const [tahun, setTahun] = useState('')          // '' = semua tahun (filter opsional)
  const [bulan, setBulan] = useState('')          // '' = setahun
  const [data, setData]   = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)

  const BULAN_N = ['Semua Bulan','Januari','Februari','Maret','April','Mei','Juni',
    'Juli','Agustus','September','Oktober','November','Desember']
  const TAHUN_OPT = tahunOptions()

  const _params = () => ({ ...(tahun ? { tahun } : {}), ...(tahun && bulan ? { bulan } : {}) })

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/nominal-penjualan', { params: _params() })
      setData(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load()   }, [tahun, bulan]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const urlUnduh = () => {
    const p = new URLSearchParams(
      Object.entries(_params()).filter(([, v]) => v !== '' && v != null))
    return `/api/laporan/nominal-penjualan/download?${p}`
  }

  const KEL_LBL: Record<string, string> = { Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah' }

  return (
    <div className="space-y-4">
      <div className="bf p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Tahun <span className="font-normal" style={{color:'var(--c-text3)'}}>(opsional)</span></label>
          <select className="input" value={tahun} onChange={e=>setTahun(e.target.value)}>
            <option value="">Semua tahun</option>
            {TAHUN_OPT.map(y=><option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Bulan</label>
          <select className="input" value={bulan} onChange={e=>setBulan(e.target.value)} disabled={!tahun}>
            {BULAN_N.map((n,i)=><option key={i} value={i===0?'':i}>{n}</option>)}
          </select>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
        </button>
        <div className="flex-1" />
        <TombolPratinjau disabled={!data}
          target={urlUnduh}/>
      </div>

      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
      : !data || data.customers.length===0 ? (
        <EmptyState msg="Belum ada penjualan pada periode ini" />
      ) : (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between" style={{borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)'}}>
            <span className="font-bold text-sm">Nominal Penjualan per Pembeli &amp; PO/Kontrak</span>
            <span className="text-sm font-mono font-bold" style={{color:'var(--c-accent)'}}>
              Total: Rp {fmtRp(data.grand_total_nominal)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Pembeli / PO</th><th>Kelompok</th>
                <th className="num">Rencana (m³)</th><th className="num">Realisasi (m³)</th>
                <th className="num">Harga (Rp/m³)</th><th className="num">Nominal (Rp)</th>
              </tr></thead>
              <tbody>
                {data.customers.map((c: Rec, ci: number)=>(
                  <React.Fragment key={ci}>
                    <tr style={{background:'var(--c-surface2)'}}>
                      <td className="font-bold" colSpan={2}>{c.customer}</td>
                      <td className="num font-bold font-mono">{fmtVol(c.total_rencana)}</td>
                      <td className="num font-bold font-mono">{fmtVol(c.total_vol)}</td>
                      <td></td>
                      <td className="num font-bold font-mono">{fmtRp(c.total_nominal)}</td>
                    </tr>
                    {c.pos.map((po: Rec, pi: number)=>(
                      <React.Fragment key={pi}>
                        <tr>
                          <td className="text-xs" style={{paddingLeft:20, fontStyle:'italic', color: po.matched?'var(--c-text2)':'var(--c-danger)'}} colSpan={2}>
                            {po.no_po}
                            {po.status && po.status!=='-' && (
                              <span className="ml-2 px-1.5 py-0.5 rounded text-[11px] not-italic font-semibold" style={{
                                background: po.status==='Aktif'?'#dcfce7':po.status==='Selesai'?'#e0e7ff':'#f1f5f9',
                                color: po.status==='Aktif'?'#166534':po.status==='Selesai'?'#3730a3':'var(--t-abu-tx2)'
                              }}>{po.status}</span>
                            )}
                          </td>
                          <td className="num font-mono text-xs">{fmtVol(po.total_rencana)}</td>
                          <td className="num font-mono text-xs">{fmtVol(po.total_vol)}</td>
                          <td></td>
                          <td className="num font-mono text-xs font-semibold">{fmtRp(po.total_nominal)}</td>
                        </tr>
                        {po.items.map((it: Rec, ii: number)=>(
                          <tr key={ii} style={{color:'var(--c-text2)'}}>
                            <td style={{paddingLeft:36}} className="text-xs">{KEL_LBL[it.kelompok]||it.kelompok}</td>
                            <td className="text-xs">{it.kelompok}</td>
                            <td className="num font-mono text-xs">{it.rencana?fmtVol(it.rencana):'-'}</td>
                            <td className="num font-mono text-xs">{fmtVol(it.volume)}</td>
                            <td className="num font-mono text-xs">{it.harga?fmtRp(it.harga):'-'}</td>
                            <td className="num font-mono text-xs">{it.nominal?fmtRp(it.nominal):'-'}</td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </React.Fragment>
                ))}
                <tr style={{background:'var(--c-accent-bg, var(--t-teal-bg))'}}>
                  <td className="font-bold" colSpan={2}>GRAND TOTAL</td>
                  <td className="num font-bold font-mono">{fmtVol(data.grand_total_rencana)}</td>
                  <td className="num font-bold font-mono">{fmtVol(data.grand_total_vol)}</td>
                  <td></td>
                  <td className="num font-bold font-mono">{fmtRp(data.grand_total_nominal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="text-xs" style={{color:'var(--c-text3)'}}>
        Nominal = volume terjual per kelompok × harga PO. Atur harga di <b>Pembeli → PO/Kontrak</b>.
        Penjualan yang PO-nya tak cocok masuk baris <b>"(PO tidak terdaftar)"</b>.
      </p>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB REKAP BULANAN (8 sheet: Penjualan + Stok Kayu)
// ════════════════════════════════════════════════════════
// Kontrol upload gambar tanda tangan (dipakai bersama config global rekap_ttd_signature).

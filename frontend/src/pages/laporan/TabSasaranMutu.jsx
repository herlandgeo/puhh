/**
 * Sasaran Mutu - capaian target mutu (internal).
 */
import { useState, useEffect } from 'react'
import { Download, RefreshCw, FileSpreadsheet } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { tahunOptions } from '../../utils/tahun'
import TombolPratinjau from '../../components/TombolPratinjau'

export function TabSasaranMutu() {
  const now = new Date()
  const [tahun,   setTahun]   = useState(now.getFullYear())
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(false)
  const [sub,     setSub]     = useState('penarikan_vs_lhc')

  function fmtN2(v) {
    const n = parseFloat(v)
    if (isNaN(n) || v === null || v === undefined) return '-'
    return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  function fmtPct(v) {
    if (v === null || v === undefined) return '-'
    const n = parseFloat(v)
    return isNaN(n) ? '-' : `${n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
  }
  function pctColor(v) {
    if (v === null || v === undefined) return 'var(--c-text2)'
    const n = parseFloat(v)
    if (isNaN(n)) return 'var(--c-text2)'
    if (n >= 90) return '#22c55e'
    if (n >= 70) return '#f59e0b'
    return '#ef4444'
  }

  const load = async () => {
    setLoading(true)
    try {
      const { data: d } = await api.get('/laporan/sasaran-mutu', { params: { tahun } })
      setData(d)
    } catch { toast.error('Gagal memuat data sasaran mutu') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [tahun])

  const SUB_TABS = [
    { id: 'penarikan_vs_lhc',       label: 'Penarikan vs LHC' },
    { id: 'lhc_vs_lhp',             label: 'LHC vs LHP' },
    { id: 'penarikan_vs_pengukuran', label: 'Penarikan vs Pengukuran' },
    { id: 'pengukuran_vs_lhp',       label: 'Pengukuran vs LHP' },
    { id: 'lhc_vs_lhp_petak',        label: 'LHC vs LHP (Petak)' },
  ]

  const handleDownloadExcel = async () => {
    try {
      const res = await api.get('/laporan/sasaran-mutu/excel', {
        params: { tahun },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `PUHH_Sasaran_Mutu_${tahun || 'Semua'}_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('File Excel berhasil diunduh')
    } catch { toast.error('Gagal mengunduh Excel') }
  }

  return (
    <div className="space-y-4">
      {/* Header filter */}
      <div className="card p-4 flex items-end gap-4 flex-wrap">
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Tahun</label>
          <select className="input text-sm" style={{ width: 100 }}
            value={tahun} onChange={e => setTahun(e.target.value)}>
            {tahunOptions().map(y => <option key={y}>{y}</option>)}
          </select>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat Ulang
        </button>
        <TombolPratinjau label="Pratinjau & Cetak"
          disabled={loading || !data}
          target={() => `/api/laporan/sasaran-mutu/excel${tahun ? `?tahun=${tahun}` : ''}`}/>
      </div>

      {/* Sub tabs */}
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {SUB_TABS.map(st => (
          <button key={st.id}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors
              ${sub === st.id
                ? 'border-teal-400 text-teal-400'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
            onClick={() => setSub(st.id)}>
            {st.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="text-center py-12">
          <RefreshCw size={24} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }} />
        </div>
      )}

      {/* ── Perbandingan 1: Penarikan vs LHC ── */}
      {!loading && sub === 'penarikan_vs_lhc' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Penarikan Kayu vs Data LHC (Cruising)
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi penarikan terhadap potensi inventarisasi
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th rowSpan={2} className="num">Luas (ha)</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Penarikan Kayu</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband1?.length ? (
                  <tr><td colSpan={9} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband1.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.luas_ha ? fmtN2(r.luas_ha) : '-'}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono">{r.tarik_pohon ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>{fmtN2(r.tarik_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {/* Total row */}
                  {(() => {
                    const tot = data.perband1.reduce((a, r) => ({
                      lhc_pohon:   a.lhc_pohon   + (r.lhc_pohon || 0),
                      lhc_vol:     a.lhc_vol     + parseFloat(r.lhc_vol   || 0),
                      tarik_pohon: a.tarik_pohon + (r.tarik_pohon || 0),
                      tarik_vol:   a.tarik_vol   + parseFloat(r.tarik_vol || 0),
                    }), { lhc_pohon: 0, lhc_vol: 0, tarik_pohon: 0, tarik_vol: 0 })
                    const pPhn = tot.lhc_pohon ? +(tot.tarik_pohon / tot.lhc_pohon * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol   ? +(tot.tarik_vol   / tot.lhc_vol   * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={3} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_pohon}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono">{tot.tarik_pohon}</td>
                        <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>{fmtN2(tot.tarik_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 2: LHC vs LHP ── */}
      {!loading && sub === 'lhc_vs_lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data LHC (Cruising) vs LHP (Produksi)
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi produksi terhadap potensi inventarisasi
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband2?.length ? (
                  <tr><td colSpan={7} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband2.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_pohon ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {/* Total row */}
                  {(() => {
                    const tot = data.perband2.reduce((a, r) => ({
                      lhc_pohon: a.lhc_pohon + (r.lhc_pohon || 0),
                      lhc_vol:   a.lhc_vol   + parseFloat(r.lhc_vol  || 0),
                      lhp_pohon: a.lhp_pohon + (r.lhp_pohon || 0),
                      lhp_vol:   a.lhp_vol   + parseFloat(r.lhp_vol  || 0),
                    }), { lhc_pohon: 0, lhc_vol: 0, lhp_pohon: 0, lhp_vol: 0 })
                    const pPhn = tot.lhc_pohon ? +(tot.lhp_pohon / tot.lhc_pohon * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol   ? +(tot.lhp_vol   / tot.lhc_vol   * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_pohon}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.lhp_pohon}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.lhp_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 3: Penarikan vs Pengukuran (per petak) ── */}
      {!loading && sub === 'penarikan_vs_pengukuran' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Penarikan Kayu vs Pengukuran
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang terukur terhadap pohon yang ditarik, per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Penarikan Kayu</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Pengukuran</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang/Pohon</th>
                  <th className="num">Volume</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband3?.length ? (
                  <tr><td colSpan={8} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband3.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.tarik_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.tarik_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.ukur_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.ukur_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband3.reduce((a, r) => ({
                      t_phn: a.t_phn + (r.tarik_pohon || 0),
                      t_vol: a.t_vol + parseFloat(r.tarik_vol || 0),
                      u_btg: a.u_btg + (r.ukur_batang || 0),
                      u_vol: a.u_vol + parseFloat(r.ukur_vol  || 0),
                    }), { t_phn: 0, t_vol: 0, u_btg: 0, u_vol: 0 })
                    const pPhn = tot.t_phn ? +(tot.u_btg / tot.t_phn * 100).toFixed(2) : null
                    const pVol = tot.t_vol ? +(tot.u_vol / tot.t_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={2} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.t_phn}</td>
                        <td className="num font-mono">{fmtN2(tot.t_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.u_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.u_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 4: Pengukuran vs LHP per petak ── */}
      {!loading && sub === 'pengukuran_vs_lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Pengukuran vs LHP (Produksi) - Per Petak
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang LHP terhadap batang yang diukur, per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Pengukuran</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband4?.length ? (
                  <tr><td colSpan={8} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband4.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.ukur_batang ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.ukur_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_batang) }}>
                        {fmtPct(r.persen_batang)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband4.reduce((a, r) => ({
                      u_btg: a.u_btg + (r.ukur_batang || 0),
                      u_vol: a.u_vol + parseFloat(r.ukur_vol || 0),
                      h_btg: a.h_btg + (r.lhp_batang  || 0),
                      h_vol: a.h_vol + parseFloat(r.lhp_vol  || 0),
                    }), { u_btg: 0, u_vol: 0, h_btg: 0, h_vol: 0 })
                    const pBtg = tot.u_btg ? +(tot.h_btg / tot.u_btg * 100).toFixed(2) : null
                    const pVol = tot.u_vol ? +(tot.h_vol / tot.u_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={2} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.u_btg}</td>
                        <td className="num font-mono">{fmtN2(tot.u_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.h_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.h_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pBtg) }}>{fmtPct(pBtg)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 5: LHC vs LHP per petak ── */}
      {!loading && sub === 'lhc_vs_lhp_petak' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan LHC (Cruising) vs LHP (Produksi) - Per Petak
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang LHP terhadap pohon LHC per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th rowSpan={2} className="num">Luas (ha)</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon/Batang</th>
                  <th className="num">Volume</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband5?.length ? (
                  <tr><td colSpan={9} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband5.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.luas_ha ? fmtN2(r.luas_ha) : '-'}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband5.reduce((a, r) => ({
                      lhc_phn: a.lhc_phn + (r.lhc_pohon || 0),
                      lhc_vol: a.lhc_vol + parseFloat(r.lhc_vol || 0),
                      lhp_btg: a.lhp_btg + (r.lhp_batang || 0),
                      lhp_vol: a.lhp_vol + parseFloat(r.lhp_vol || 0),
                    }), { lhc_phn: 0, lhc_vol: 0, lhp_btg: 0, lhp_vol: 0 })
                    const pPhn = tot.lhc_phn ? +(tot.lhp_btg / tot.lhc_phn * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol ? +(tot.lhp_vol / tot.lhc_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={3} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_phn}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.lhp_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.lhp_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Legend */}
      {!loading && data && (
        <div className="card p-3">
          <div className="text-xs text-[var(--c-text2)] mb-2 font-semibold">Keterangan Warna %</div>
          <div className="flex gap-4 text-xs flex-wrap">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#22c55e' }}></span>
              ≥ 90% (Baik)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#f59e0b' }}></span>
              70-89% (Cukup)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#ef4444' }}></span>
              &lt; 70% (Kurang)
            </span>
            <span className="text-[var(--c-text3)] ml-2">
              Alur data: LHC → Penarikan → Pengukuran → LHP
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

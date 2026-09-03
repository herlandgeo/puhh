/**
 * Laporan kayu stapel (lainnya).
 */
import { useState, useEffect } from 'react'
import { RefreshCw, BarChart2, Layers } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export function TabStapelMeter() {
  const fmtV2  = n => n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits:2, maximumFractionDigits:2 })
  const fmtTgl2 = s => { if (!s) return '-'; try { const d = new Date(s); return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}` } catch { return s } }

  const [tabSub,     setTabSub]     = useState('pengukuran')
  const [pengukuran, setPengukuran] = useState(null)
  const [lhpData,    setLhpData]    = useState(null)
  const [penjualan,  setPenjualan]  = useState(null)
  const [rekap,      setRekap]      = useState(null)
  const [loading,    setLoading]    = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const [r1, r2, r3, r4] = await Promise.all([
        api.get('/stapel-meter', { params: { per_page: 200 } }),
        api.get('/stapel-meter/lhp', { params: { per_page: 200 } }),
        api.get('/stapel-meter/penjualan', { params: { per_page: 200 } }),
        api.get('/stapel-meter/rekap'),
      ])
      setPengukuran(r1.data); setLhpData(r2.data)
      setPenjualan(r3.data);  setRekap(r4.data)
    } catch { toast.error('Gagal memuat data Stapel Meter') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      {/* KPI */}
      {rekap && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { l:'Total Volume SM',        v: fmtV2(rekap.summary?.total_volume_sm)       + ' m³', c:'var(--c-accent)' },
            { l:'Volume Setelah Konversi', v: fmtV2(rekap.summary?.total_volume_konversi) + ' m³', c:'var(--c-blue)' },
            { l:'Volume LHP Stapel',      v: fmtV2(rekap.summary?.total_lhp_volume)      + ' m³', c:'#d97706' },
            { l:'Volume Terjual Stapel',  v: fmtV2(rekap.summary?.total_jual_volume)     + ' m³', c:'#22c55e' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background: c + '18', color: c }}>
                <BarChart2 size={15}/>
              </div>
              <div>
                <div className="font-bold text-sm font-mono" style={{ color:'var(--c-text)' }}>{v}</div>
                <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Info */}
      <div className="rounded-xl p-3 flex items-center gap-3" style={{ background:'#f0f9ff', border:'1px solid #bae6fd' }}>
        <Layers size={18} style={{ color:'#0284c7' }} className="flex-shrink-0"/>
        <div className="text-sm" style={{ color:'#0c4a6e' }}>
          <strong>Stapel Meter</strong> - Volume dihitung dari dimensi tumpukan (P×L×T).
          Konversi default: <strong>0,63</strong>.
        </div>
      </div>

      {/* Sub-tab */}
      <div className="flex flex-wrap gap-1 items-center justify-between">
        <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
          {[
            { key:'pengukuran', label:'Pengukuran Stapel' },
            { key:'lhp',        label:'LHP Stapel' },
            { key:'penjualan',  label:'Penjualan Stapel' },
            { key:'rekap_jenis',label:'Rekap Per Jenis' },
          ].map(({ key, label }) => (
            <button key={key} onClick={() => setTabSub(key)}
              className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
              style={{ background:tabSub===key?'var(--c-surface)':'transparent',
                       color:tabSub===key?'var(--c-accent)':'var(--c-text2)',
                       boxShadow:tabSub===key?'var(--shadow-sm)':'none' }}>
              {label}
            </button>
          ))}
        </div>
        <button onClick={load} disabled={loading} className="btn btn-secondary btn-sm">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Refresh
        </button>
      </div>

      {/* Pengukuran Stapel */}
      {tabSub === 'pengukuran' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Data Pengukuran Stapel Meter
            <span className="ml-2 text-xs font-normal">({pengukuran?.pagination?.total || 0} data)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Tanggal</th><th>Jenis</th>
                <th className="num">P (m)</th><th className="num">L (m)</th><th className="num">T (m)</th>
                <th className="num">Vol. SM (m³)</th><th className="num">Konversi</th>
                <th className="num">Vol. Konversi (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={8} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !pengukuran?.data?.length ? <tr><td colSpan={8} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                : <>
                  {pengukuran.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs font-medium">{r.jenis}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.panjang)}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.lebar)}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.tinggi)}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(r.volume_sm)}</td>
                      <td className="num font-mono text-xs">{r.konversi}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.volume_konversi)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={5} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(pengukuran.data.reduce((a,r)=>a+Number(r.volume_sm||0),0))}</td>
                    <td></td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(pengukuran.data.reduce((a,r)=>a+Number(r.volume_konversi||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* LHP Stapel */}
      {tabSub === 'lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            LHP Stapel Meter
            <span className="ml-2 text-xs font-normal">({lhpData?.pagination?.total || 0} data)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>No. LHP</th><th>Tanggal</th><th>Tumpukkan</th>
                <th>Lokasi / Petak</th><th className="num">Total Volume (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={5} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !lhpData?.data?.length ? <tr><td colSpan={5} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada LHP Stapel</td></tr>
                : <>
                  {lhpData.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_lhp}</td>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs">{r.tumpukkan || '-'}</td>
                      <td className="text-xs">{r.lokasi_petak || '-'}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.total_volume)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={4} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(lhpData.data.reduce((a,r)=>a+Number(r.total_volume||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Penjualan Stapel */}
      {tabSub === 'penjualan' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Penjualan Stapel Meter
            <span className="ml-2 text-xs font-normal">({penjualan?.pagination?.total || 0} transaksi)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>No. SKSHHK</th><th>No. DKB</th><th>Tanggal</th>
                <th>Tujuan</th><th>Jenis</th><th className="num">Volume (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={6} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !penjualan?.data?.length ? <tr><td colSpan={6} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada penjualan stapel</td></tr>
                : <>
                  {penjualan.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_skshhk}</td>
                      <td className="font-mono text-xs">{r.no_dkb || '-'}</td>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs">{r.tujuan || '-'}</td>
                      <td className="text-xs font-medium">{r.jenis}</td>
                      <td className="num font-mono font-bold" style={{ color:'#22c55e' }}>{fmtV2(r.volume)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={5} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'#22c55e' }}>{fmtV2(penjualan.data.reduce((a,r)=>a+Number(r.volume||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Rekap per jenis ── */}
      {tabSub === 'rekap_jenis' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Stapel Meter Per Jenis
          </div>
          <table className="tbl">
            <thead><tr>
              <th>Jenis Kayu</th><th className="num">Cacah</th>
              <th className="num">Volume SM (m³)</th><th className="num">Vol. Setelah Konversi (m³)</th>
            </tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={4} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
              : !rekap?.per_jenis?.length ? <tr><td colSpan={4} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              : <>
                {rekap.per_jenis.map((r, i) => (
                  <tr key={i}>
                    <td className="font-medium text-xs">{r.jenis}</td>
                    <td className="num font-mono">{r.cacah}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(r.volume_sm)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.volume_konversi)}</td>
                  </tr>
                ))}
                <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                  <td className="num font-mono">{rekap.per_jenis.reduce((a,r)=>a+Number(r.cacah||0),0)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(rekap.per_jenis.reduce((a,r)=>a+Number(r.volume_sm||0),0))}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(rekap.per_jenis.reduce((a,r)=>a+Number(r.volume_konversi||0),0))}</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB SASARAN MUTU
// ════════════════════════════════════════════════════════

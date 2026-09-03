/**
 * RekapPage.jsx - Rekapitulasi Penjualan per SKSHHK
 * Kolom: Tanggal, Customer, No.SKSHHK, Kelompok Jenis, Jenis Kayu,
 *        Batang KBS, Volume KBS, Batang KBB, Volume KBB
 * Filter: Bulan, Customer, Kelompok Jenis
 * Export: Excel (backend) | PDF (print)
 */
import { useState, useEffect, useRef } from 'react'
import { Search, RefreshCw, FileSpreadsheet, Printer, BarChart3 } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'

const fmtV  = v => v == null ? '-' : Number(v).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtTgl = s => {
  if (!s) return '-'
  try {
    const [y,m,d] = s.split('-')
    return `${d}/${m}/${y}`
  } catch { return s }
}

function bulanOptions() {
  const now = new Date()
  const opts = []
  for (let i = 0; i < 24; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const val = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`
    const lbl = d.toLocaleString('id-ID', { month: 'long', year: 'numeric' })
    opts.push({ val, lbl })
  }
  return opts
}

export default function RekapPage() {
  const [filters, setFilters] = useState({
    bulan: '',
    customer: '',
    kelompok_jenis: '',
  })
  const [applied, setApplied]   = useState(null)
  const [data,    setData]      = useState(null)
  const [loading, setLoading]   = useState(false)
  const [exporting, setExporting] = useState(false)
  const printRef = useRef()

  const setF = (k, v) => setFilters(f => ({ ...f, [k]: v }))

  const load = async (f = applied || filters) => {
    setLoading(true)
    setApplied(f)
    try {
      const params = {}
      if (f.bulan)          params.bulan          = f.bulan
      if (f.customer)       params.customer       = f.customer
      if (f.kelompok_jenis) params.kelompok_jenis = f.kelompok_jenis
      const res = await api.get('/penjualan/rekap_skshhk', { params })
      setData(res.data)
    } catch { setData(null) }
    finally { setLoading(false) }
  }

  useEffect(() => { load(filters) }, [])

  const handleExportExcel = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams({ format: 'excel' })
      if (applied?.bulan)          params.set('bulan',          applied.bulan)
      if (applied?.customer)       params.set('customer',       applied.customer)
      if (applied?.kelompok_jenis) params.set('kelompok_jenis', applied.kelompok_jenis)
      const token = localStorage.getItem('access_token') || sessionStorage.getItem('access_token')
      const res = await fetch(`/api/penjualan/rekap-skshhk/export?${params}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `PUHH_Rekap_SKSHHK_${applied?.bulan || 'Semua'}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal export Excel') }
    finally { setExporting(false) }
  }

  const handlePrint = () => window.print()

  const rows   = data?.rows   || []
  const totals = data?.totals || {}
  const BULAN_OPTS = bulanOptions()

  // Label bulan terpilih
  const bulanLabel = BULAN_OPTS.find(o => o.val === applied?.bulan)?.lbl || applied?.bulan || 'Semua'

  return (
    <div className="page-enter space-y-5">
      {/* ── PRINT STYLE ─────────────────────────────── */}
      <style>{`
        @media print {
          body > *:not(#rekap-print-root) { display: none !important; }
          #rekap-print-root { display: block !important; }
          .no-print { display: none !important; }
          .print-table { font-size: 8pt; }
          .print-table th, .print-table td { padding: 3px 5px !important; }
        }
      `}</style>

      {/* ── HEADER ──────────────────────────────────── */}
      <div className="flex items-start justify-between gap-3 no-print">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{ color: 'var(--c-text)' }}>
            REKAP PENJUALAN
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--c-text2)' }}>
            Rekapitulasi per SKSHHK - Batang &amp; Volume KBS / KBB
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={handlePrint} className="btn btn-secondary btn-sm" title="Cetak / Simpan PDF">
            <Printer size={13}/> PDF
          </button>
          <button onClick={handleExportExcel} disabled={exporting || rows.length === 0} className="btn btn-primary btn-sm">
            {exporting ? <RefreshCw size={13} className="animate-spin"/> : <FileSpreadsheet size={13}/>}
            {' '}Excel
          </button>
        </div>
      </div>

      {/* ── FILTER ──────────────────────────────────── */}
      <div className="card p-4 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="label">Bulan</label>
            <select className="input" value={filters.bulan} onChange={e => setF('bulan', e.target.value)}>
              <option value="">- Semua Bulan -</option>
              {BULAN_OPTS.map(o => (
                <option key={o.val} value={o.val}>{o.lbl}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Customer</label>
            <input className="input" placeholder="Nama customer…" value={filters.customer}
              onChange={e => setF('customer', e.target.value)}
              onKeyDown={e => e.key === 'Enter' && load(filters)}/>
          </div>
          <div>
            <label className="label">Kelompok Jenis</label>
            <select className="input" value={filters.kelompok_jenis} onChange={e => setF('kelompok_jenis', e.target.value)}>
              <option value="">- Semua -</option>
              <option value="Meranti">Meranti</option>
              <option value="RC">RC</option>
            </select>
          </div>
        </div>
        <div className="flex gap-2 mt-3">
          <button onClick={() => load(filters)} disabled={loading} className="btn btn-primary btn-sm">
            {loading ? <RefreshCw size={13} className="animate-spin"/> : <Search size={13}/>} Tampilkan
          </button>
          <button onClick={() => {
            const reset = { bulan:'', customer:'', kelompok_jenis:'' }
            setFilters(reset); load(reset)
          }} className="btn btn-secondary btn-sm">Reset</button>
        </div>
      </div>

      {/* ── TABEL ───────────────────────────────────── */}
      <div id="rekap-print-root" className="card overflow-hidden" ref={printRef}>
        {/* Print header */}
        <div className="px-5 py-3 border-b" style={{ borderColor: 'var(--c-border)' }}>
          <div className="font-bold text-base" style={{ color: 'var(--c-text)' }}>
            REKAPITULASI PENJUALAN PER SKSHHK
          </div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--c-text2)' }}>
            Periode: {bulanLabel}
            {applied?.customer ? ` | Customer: ${applied.customer}` : ''}
            {applied?.kelompok_jenis ? ` | Kelompok: ${applied.kelompok_jenis}` : ''}
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center">
            <RefreshCw size={28} className="animate-spin mx-auto mb-3" style={{ color: 'var(--c-text3)' }}/>
            <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Memuat data…</div>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center">
            <BarChart3 size={40} className="mx-auto mb-3" style={{ color: 'var(--c-text3)' }}/>
            <div className="text-sm font-semibold" style={{ color: 'var(--c-text2)' }}>Tidak ada data</div>
            <div className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>Coba ubah filter periode atau customer</div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="print-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                {/* Baris group header */}
                <tr style={{ background: '#1e3a5f' }}>
                  <th colSpan={4} style={thStyle('#1e3a5f', 'center')}>IDENTITAS</th>
                  <th colSpan={2} style={thStyle('#2563eb', 'center')}>KBS (Ø 20-29 cm)</th>
                  <th colSpan={2} style={thStyle('#1d4ed8', 'center')}>KBB (Ø ≥ 30 cm)</th>
                  <th colSpan={2} style={thStyle('#1e3a5f', 'center')}>TOTAL</th>
                </tr>
                {/* Baris kolom detail */}
                <tr style={{ background: '#2d4a6e' }}>
                  {['Tanggal','Customer','No. SKSHHK','Kelompok Jenis',
                    'Batang','Volume (m³)','Batang','Volume (m³)',
                    'Batang','Volume (m³)'].map((h, i) => (
                    <th key={i} style={{
                      ...thStyle('#2d4a6e', i >= 4 ? 'right' : i === 0 ? 'center' : 'left'),
                      fontSize: 11, padding: '6px 8px'
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const bks = Number(r.batang_kbs  || 0)
                  const vks = Number(r.volume_kbs  || 0)
                  const bkb = Number(r.batang_kbb  || 0)
                  const vkb = Number(r.volume_kbb  || 0)
                  const tb  = Number(r.total_batang || 0)
                  const tv  = Number(r.total_volume || 0)
                  return (
                    <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#f8fafc', borderTop: '1px solid #e2e8f0' }}>
                      <td style={tdStyle('center')}>{fmtTgl(r.tanggal)}</td>
                      <td style={tdStyle('left')}>{r.customer}</td>
                      <td style={{ ...tdStyle('center'), fontFamily: 'monospace', fontSize: 11 }}>{r.no_skshhk}</td>
                      <td style={tdStyle('center')}>
                        <span style={{
                          display: 'inline-block', padding: '1px 6px', borderRadius: 9999, fontSize: 10, fontWeight: 600,
                          background: r.kelompok_jenis === 'Meranti' ? '#ede9fe' : '#e0f2fe',
                          color:      r.kelompok_jenis === 'Meranti' ? '#6d28d9'  : '#0369a1',
                        }}>{r.kelompok_jenis}</span>
                      </td>
                      {/* KBS */}
                      <td style={{ ...tdStyle('right'), color: bks ? '#2563eb' : '#94a3b8' }}>{bks || '-'}</td>
                      <td style={{ ...tdStyle('right'), color: bks ? '#2563eb' : '#94a3b8', fontFamily: 'monospace' }}>{bks ? fmtV(vks) : '-'}</td>
                      {/* KBB */}
                      <td style={{ ...tdStyle('right'), color: bkb ? '#1d4ed8' : '#94a3b8' }}>{bkb || '-'}</td>
                      <td style={{ ...tdStyle('right'), color: bkb ? '#1d4ed8' : '#94a3b8', fontFamily: 'monospace' }}>{bkb ? fmtV(vkb) : '-'}</td>
                      {/* Total */}
                      <td style={{ ...tdStyle('right'), fontWeight: 600 }}>{tb}</td>
                      <td style={{ ...tdStyle('right'), fontFamily: 'monospace', fontWeight: 600 }}>{fmtV(tv)}</td>
                    </tr>
                  )
                })}

                {/* Baris TOTAL */}
                <tr style={{ borderTop: '2px solid #1e3a5f', background: '#f0f4f8', fontWeight: 700 }}>
                  <td colSpan={4} style={{ ...tdStyle('center'), fontWeight: 700, color: '#1e3a5f', fontSize: 11 }}>
                    TOTAL - {rows.length} baris
                  </td>
                  <td style={{ ...tdStyle('right'), color: '#2563eb', fontWeight: 700 }}>{totals.batang_kbs ?? 0}</td>
                  <td style={{ ...tdStyle('right'), color: '#2563eb', fontFamily: 'monospace', fontWeight: 700 }}>{fmtV(totals.volume_kbs)}</td>
                  <td style={{ ...tdStyle('right'), color: '#1d4ed8', fontWeight: 700 }}>{totals.batang_kbb ?? 0}</td>
                  <td style={{ ...tdStyle('right'), color: '#1d4ed8', fontFamily: 'monospace', fontWeight: 700 }}>{fmtV(totals.volume_kbb)}</td>
                  <td style={{ ...tdStyle('right'), fontWeight: 700 }}>{totals.total_batang ?? 0}</td>
                  <td style={{ ...tdStyle('right'), fontFamily: 'monospace', fontWeight: 700 }}>{fmtV(totals.total_volume)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Footer info */}
        {rows.length > 0 && (
          <div className="px-5 py-2 text-xs no-print" style={{ color: 'var(--c-text3)', borderTop: '1px solid var(--c-border)' }}>
            {rows.length} baris data &nbsp;·&nbsp;
            KBS: Kayu Bulat Sedang (Ø 20-29 cm) &nbsp;·&nbsp;
            KBB: Kayu Bulat Besar (Ø ≥ 30 cm)
          </div>
        )}
      </div>
    </div>
  )
}

// Helper styles
function thStyle(bg='#1e3a5f', align='left') {
  return {
    padding: '8px 10px',
    textAlign: align,
    color: '#fff',
    fontWeight: 700,
    background: bg,
    whiteSpace: 'nowrap',
    fontSize: 11,
  }
}
function tdStyle(align='left') {
  return {
    padding: '5px 8px',
    textAlign: align,
    color: 'var(--c-text)',
    verticalAlign: 'middle',
    fontSize: 11,
  }
}

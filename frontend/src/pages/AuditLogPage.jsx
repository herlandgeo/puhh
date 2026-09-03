/**
 * AuditLogPage.jsx - Riwayat perubahan data (admin+)
 */
import { useState, useEffect } from 'react'
import {
  ClipboardList, Search, RefreshCw, ChevronLeft, ChevronRight,
  Plus, Pencil, Trash2, Eye, X, Download, Activity,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'

const AKSI_STYLE = {
  INSERT: { bg:'rgba(0,200,117,0.10)',  color:'#00c875', border:'rgba(0,200,117,0.25)',  icon: Plus,   label:'Insert' },
  UPDATE: { bg:'rgba(59,142,246,0.10)', color:'#60aaff', border:'rgba(59,142,246,0.25)', icon: Pencil, label:'Update' },
  DELETE: { bg:'rgba(255,69,112,0.10)', color:'#ff4570', border:'rgba(255,69,112,0.25)', icon: Trash2, label:'Delete' },
}

function AksiBadge({ aksi }) {
  const s = AKSI_STYLE[aksi] || AKSI_STYLE.UPDATE
  const Icon = s.icon
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold"
      style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}` }}>
      <Icon size={11}/> {s.label}
    </span>
  )
}

function DetailModal({ entry, onClose }) {
  if (!entry) return null
  const lama = entry.data_lama
  const baru = entry.data_baru

  const allKeys = [...new Set([
    ...(lama ? Object.keys(lama) : []),
    ...(baru ? Object.keys(baru) : []),
  ])].sort()

  const isDiff = (k) => {
    const a = lama?.[k]
    const b = baru?.[k]
    return JSON.stringify(a) !== JSON.stringify(b)
  }

  const fmt = v => v == null ? <span style={{ color:'var(--c-text3)' }}>-</span>
                  : typeof v === 'object' ? JSON.stringify(v)
                  : String(v)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onClose}/>
      <div className="relative card w-full max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-5 py-3"
          style={{ borderBottom:'1px solid var(--c-border)' }}>
          <div>
            <h3 className="font-display font-bold text-base" style={{ color:'var(--c-text)' }}>
              Audit #{entry.id}
            </h3>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              {entry.tabel} · {entry.record_id || '-'} ·{' '}
              <AksiBadge aksi={entry.aksi}/>
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--c-surface2)]">
            <X size={16}/>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <div style={{ color:'var(--c-text3)' }}>User</div>
              <div className="font-medium">{entry.user_nama || '-'} <span className="font-mono" style={{ color:'var(--c-text2)' }}>({entry.username || '-'})</span></div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>Waktu</div>
              <div className="font-mono">{new Date(entry.created_at).toLocaleString('id-ID')}</div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>IP Address</div>
              <div className="font-mono">{entry.ip_address || '-'}</div>
            </div>
            <div>
              <div style={{ color:'var(--c-text3)' }}>Record ID</div>
              <div className="font-mono">{entry.record_id || '-'}</div>
            </div>
          </div>

          {allKeys.length > 0 && (
            <div>
              <h4 className="font-display font-bold text-xs uppercase tracking-wide mb-2" style={{ color:'var(--c-accent)' }}>
                Perubahan Data
              </h4>
              <div className="card overflow-hidden">
                <table className="tbl text-xs">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Sebelum</th>
                      <th>Sesudah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allKeys.map(k => {
                      const diff = isDiff(k)
                      return (
                        <tr key={k} style={diff ? { background:'rgba(255,179,0,0.07)' } : {}}>
                          <td className="font-mono font-semibold">{k}</td>
                          <td className="font-mono" style={{ color: diff ? 'var(--c-danger)' : 'var(--c-text2)' }}>
                            {fmt(lama?.[k])}
                          </td>
                          <td className="font-mono" style={{ color: diff ? 'var(--c-success)' : 'var(--c-text2)' }}>
                            {fmt(baru?.[k])}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function AuditLogPage() {
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [page, setPage]       = useState(1)
  const [pagination, setPagination] = useState({ total:0, total_pages:1 })
  const [tables, setTables]   = useState([])
  const [detail, setDetail]   = useState(null)
  const [stats, setStats]     = useState(null)
  const [exporting, setExporting] = useState(false)

  const [filters, setFilters] = useState({
    q:'', tabel:'', aksi:'', tgl_dari:'', tgl_sampai:'', per_page:50,
  })
  const [inputQ, setInputQ] = useState('')

  const load = async (pg = page) => {
    setLoading(true)
    try {
      const params = { page: pg, ...filters }
      Object.keys(params).forEach(k => { if (!params[k]) delete params[k] })
      const { data } = await api.get('/audit', { params })
      setRows(data.data)
      setPagination({ total: data.total, total_pages: data.total_pages })
      setPage(data.page)
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => {
    api.get('/audit/tables').then(r => setTables(r.data)).catch(() => {})
    api.get('/audit/stats').then(r => setStats(r.data)).catch(() => {})
  }, [])
  useEffect(() => { load(1) }, [filters])

  const applySearch = (e) => { e.preventDefault(); setFilters(f => ({ ...f, q: inputQ })) }
  const resetFilter = () => {
    setFilters({ q:'', tabel:'', aksi:'', tgl_dari:'', tgl_sampai:'', per_page:50 })
    setInputQ('')
  }

  const loadDetail = async (id) => {
    try {
      const { data } = await api.get(`/audit/${id}`)
      setDetail(data)
    } catch {}
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      const params = { ...filters }
      Object.keys(params).forEach(k => { if (!params[k]) delete params[k] })
      const res = await api.get('/audit/export', { params, responseType:'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a'); a.href = url
      a.download = `PUHH_Audit_Log_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('Export berhasil')
    } catch { toast.error('Gagal export') } finally { setExporting(false) }
  }

  return (
    <div className="page-enter space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2" style={{ color:'var(--c-text)' }}>
            <ClipboardList size={22}/> Audit Log
          </h1>
          <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
            Riwayat perubahan data di sistem (insert, update, delete).
          </p>
        </div>
        <button onClick={exportExcel} disabled={exporting} className="btn btn-secondary btn-sm">
          <Download size={13} className={exporting ? 'animate-bounce' : ''}/>
          {exporting ? 'Mengekspor…' : 'Export Excel'}
        </button>
      </div>

      {/* Stats strip */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label:'Hari Ini',    val:stats.hari_ini,     color:'#0d7a6e' },
            { label:'7 Hari',      val:stats.minggu_ini,   color:'#1a6fc4' },
            { label:'Total Insert',val:stats.total_insert, color:'#16a34a' },
            { label:'Total Update',val:stats.total_update, color:'#1e40af' },
            { label:'Total Delete',val:stats.total_delete, color:'#dc2626' },
          ].map(({ label, val, color }) => (
            <div key={label} className="card p-3">
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>{label}</div>
              <div className="font-display font-bold text-xl mt-0.5" style={{ color }}>
                {(val || 0).toLocaleString('id-ID')}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="card p-3 space-y-2">
        <form onSubmit={applySearch} className="flex flex-wrap gap-2 items-end">
          <div className="flex-1 min-w-[220px]">
            <label className="label">Cari</label>
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
              <input className="input pl-8" placeholder="Record ID / tabel…"
                value={inputQ} onChange={e => setInputQ(e.target.value)}/>
            </div>
          </div>
          <div className="min-w-[140px]">
            <label className="label">Tabel</label>
            <select className="input" value={filters.tabel}
              onChange={e => setFilters(f => ({ ...f, tabel: e.target.value }))}>
              <option value="">Semua</option>
              {tables.map(t => <option key={t.tabel} value={t.tabel}>{t.tabel} ({t.jumlah})</option>)}
            </select>
          </div>
          <div className="min-w-[120px]">
            <label className="label">Aksi</label>
            <select className="input" value={filters.aksi}
              onChange={e => setFilters(f => ({ ...f, aksi: e.target.value }))}>
              <option value="">Semua</option>
              <option value="INSERT">Insert</option>
              <option value="UPDATE">Update</option>
              <option value="DELETE">Delete</option>
            </select>
          </div>
          <div>
            <label className="label">Dari</label>
            <input type="date" className="input" value={filters.tgl_dari}
              onChange={e => setFilters(f => ({ ...f, tgl_dari: e.target.value }))}/>
          </div>
          <div>
            <label className="label">Sampai</label>
            <input type="date" className="input" value={filters.tgl_sampai}
              onChange={e => setFilters(f => ({ ...f, tgl_sampai: e.target.value }))}/>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary btn-sm"><Search size={13}/> Cari</button>
            <button type="button" onClick={resetFilter} className="btn btn-secondary btn-sm">
              <RefreshCw size={13}/> Reset
            </button>
          </div>
        </form>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <table className="tbl">
          <thead>
            <tr>
              <th>ID</th>
              <th>Waktu</th>
              <th>User</th>
              <th>Tabel</th>
              <th>Record</th>
              <th>Aksi</th>
              <th>IP</th>
              <th className="ctr">Detail</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Tidak ada log</td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-xs">{r.id}</td>
                <td className="text-xs font-mono">
                  {new Date(r.created_at).toLocaleString('id-ID', { dateStyle:'short', timeStyle:'medium' })}
                </td>
                <td className="text-xs">
                  <div className="font-medium">{r.user_nama || '-'}</div>
                  <div className="font-mono" style={{ color:'var(--c-text3)' }}>{r.username || '-'}</div>
                </td>
                <td className="font-mono text-xs">{r.tabel}</td>
                <td className="font-mono text-xs">{r.record_id || '-'}</td>
                <td><AksiBadge aksi={r.aksi}/></td>
                <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.ip_address || '-'}</td>
                <td>
                  <div className="flex justify-center">
                    <button onClick={() => loadDetail(r.id)} title="Lihat detail"
                      className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-accent)' }}>
                      <Eye size={13}/>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pagination.total_pages > 1 && (
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-xs" style={{ color:'var(--c-text2)' }}>
            Halaman {page} dari {pagination.total_pages}
          </div>
          <div className="flex gap-1">
            <button disabled={page <= 1} onClick={() => load(page - 1)} className="btn btn-secondary btn-sm">
              <ChevronLeft size={13}/>
            </button>
            <button disabled={page >= pagination.total_pages} onClick={() => load(page + 1)} className="btn btn-secondary btn-sm">
              <ChevronRight size={13}/>
            </button>
          </div>
        </div>
      )}

      <DetailModal entry={detail} onClose={() => setDetail(null)}/>
    </div>
  )
}

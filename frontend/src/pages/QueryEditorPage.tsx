/**
 * QueryEditorPage - Superadmin only SQL editor
 */
import { useState, useEffect, useRef, type KeyboardEvent } from 'react'
import {
  Play, Download, RefreshCw, Database, Table2,
  ChevronRight, ChevronDown, Copy, Trash2, FileSpreadsheet,
  Terminal, AlertCircle, CheckCircle2, X, Info
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat, pesanGalat } from '../utils/api'

import { fmtInt as fmt } from '../utils/fmt'

import type { Rec } from '../types/data'
import { tinggiVh } from '../utils/tinggi'
/* ── Table Browser (sidebar) ──────────────────────────────── */
function TableBrowser({ tables, onSelect }: { tables: Rec[]; onSelect: (t: string, col: string | null) => void }) {
  const [expanded, setExpanded] = useState<Rec>({})
  const toggle = (name: string) => setExpanded(e => ({ ...e, [name]: !e[name] }))

  return (
    <div className="h-full overflow-y-auto">
      <div className="px-3 py-2 text-xs font-bold uppercase tracking-widest"
        style={{ color: 'var(--c-text3)', borderBottom: '1px solid var(--c-border)' }}>
        {tables.length} Tabel
      </div>
      {tables.map((t: Rec) => (
        <div key={t.name}>
          <button
            onClick={() => toggle(t.name)}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-[var(--c-surface2)] transition-colors text-left"
            style={{ color: 'var(--c-text)' }}>
            {expanded[t.name]
              ? <ChevronDown size={11} style={{ color: 'var(--c-text3)', flexShrink: 0 }}/>
              : <ChevronRight size={11} style={{ color: 'var(--c-text3)', flexShrink: 0 }}/>}
            <Table2 size={11} style={{ color: 'var(--c-accent)', flexShrink: 0 }}/>
            <span className="font-mono truncate flex-1">{t.name}</span>
            <span className="text-[11px] flex-shrink-0" style={{ color: 'var(--c-text3)' }}>
              {t.col_count}
            </span>
          </button>
          {expanded[t.name] && (
            <div className="pl-8 pb-1">
              {(t.columns || []).map((c: Rec) => (
                <button key={c.name}
                  onClick={() => onSelect(t.name, c.name)}
                  className="w-full flex items-center gap-2 px-2 py-1 text-[11px] hover:bg-[var(--c-surface2)] text-left rounded"
                  style={{ color: 'var(--c-text2)' }}>
                  <span className="font-mono flex-1">{c.name}</span>
                  <span className="text-[11px] flex-shrink-0" style={{ color: 'var(--c-text3)' }}>
                    {c.type?.replace('character varying', 'varchar').slice(0, 12)}
                  </span>
                </button>
              ))}
              <button
                onClick={() => onSelect(t.name, null)}
                className="w-full text-left px-2 py-1 text-[11px] rounded transition-colors"
                style={{ color: 'var(--c-accent)' }}>
                SELECT * FROM {t.name} LIMIT 100
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

/* ── Result Table ─────────────────────────────────────────── */
function ResultTable({ rows, count, elapsed, dipotong }: { rows: Rec[]; count: number; elapsed: number | null; dipotong: boolean }) {
  if (!rows) return null

  if (rows.length === 0) return (
    <div className="flex flex-col items-center justify-center py-12 text-sm"
      style={{ color: 'var(--c-text2)' }}>
      <Database size={28} className="mb-2" style={{ color: 'var(--c-text3)' }}/>
      Query sukses - tidak ada data dikembalikan
    </div>
  )

  const headers = Object.keys(rows[0])

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-3 px-4 py-2 text-xs flex-shrink-0"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <CheckCircle2 size={12} style={{ color: 'var(--c-success)' }}/>
        <span style={{ color: 'var(--c-text2)' }}>
          <strong style={{ color: 'var(--c-text)' }}>{fmt(count)}</strong> baris
          {dipotong && <span className="ml-2" style={{ color: 'var(--c-warning, var(--t-oranye-tx2))' }}>• dipotong: hanya {fmt(count)} baris pertama ditampilkan (batas layar)</span>}
          {elapsed != null && <span className="ml-2" style={{ color: 'var(--c-text3)' }}>• {elapsed}ms</span>}
        </span>
      </div>
      <div className="flex-1 overflow-auto">
        <table className="tbl" style={{ fontSize: 11 }}>
          <thead>
            <tr>
              <th style={{ width: 36, textAlign: 'center', padding: '6px 8px', fontFamily: 'monospace' }}>#</th>
              {headers.map(h => (
                <th key={h} style={{ whiteSpace: 'nowrap', padding: '6px 10px', fontFamily: 'monospace' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row: Rec, i: number) => (
              <tr key={i}>
                <td style={{ textAlign: 'center', fontFamily: 'monospace', color: 'var(--c-text3)', padding: '4px 8px' }}>
                  {i + 1}
                </td>
                {headers.map(h => (
                  <td key={h} style={{ whiteSpace: 'nowrap', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', padding: '4px 10px', fontFamily: 'monospace' }}
                    title={row[h] != null ? String(row[h]) : ''}>
                    {row[h] == null
                      ? <span style={{ color: 'var(--c-text3)', fontStyle: 'italic' }}>NULL</span>
                      : String(row[h])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ── Main Page ────────────────────────────────────────────── */
export default function QueryEditorPage() {
  const [sql,       setSql]     = useState('SELECT * FROM m_user ORDER BY id LIMIT 100')
  const [result,    setResult]  = useState<Rec[] | null>(null)
  const [error,     setError]   = useState<string | null>(null)
  const [loading,   setLoading] = useState(false)
  const [elapsed,   setElapsed] = useState<number | null>(null)
  const [dipotong,  setDipotong] = useState(false)
  const [tables,    setTables]  = useState<Rec[]>([])
  const [exporting, setExporting] = useState(false)
  const [limit,     setLimit]   = useState(5000)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    api.get('/admin/tables')
      .then(r => setTables(r.data.tables || []))
      .catch(() => {})
  }, [])

  const run = async () => {
    if (!sql.trim()) return
    setLoading(true); setError(null); setResult(null)
    const t0 = Date.now()
    try {
      const { data } = await api.post('/admin/query', { sql, limit })
      setResult(data.rows)
      setDipotong(!!data.dipotong)
      setElapsed(Date.now() - t0)
    } catch (err) {
      setError(pesanGalat(err, 'Query gagal'))
    } finally { setLoading(false) }
  }

  const doExport = async (fmt: string) => {
    if (!sql.trim()) return
    setExporting(true)
    try {
      if (fmt === 'csv') {
        const { data } = await api.post('/admin/query/export', { sql, format: 'csv', limit: 50000 }, { responseType: 'blob' })
        const url = URL.createObjectURL(data)
        const a = document.createElement('a'); a.href = url; a.download = 'PUHH_Query_Result.csv'; a.click()
        URL.revokeObjectURL(url)
      } else {
        const res = await api.post('/admin/query/export', { sql, format: 'xlsx', limit: 50000 }, { responseType: 'blob' })
        const url = URL.createObjectURL(res.data)
        const a = document.createElement('a'); a.href = url; a.download = 'PUHH_Query_Result.xlsx'; a.click()
        URL.revokeObjectURL(url)
      }
      toast.success('Berkas berhasil diunduh')
    } catch (err) {
      tampilGalat(err, 'Ekspor gagal')
    } finally { setExporting(false) }
  }

  const insertToEditor = (table: string, col: string | null) => {
    if (!col) {
      setSql(`SELECT * FROM ${table} LIMIT 100`)
    } else {
      const sel = textRef.current
      if (sel) {
        const start = sel.selectionStart
        const newSql = sql.slice(0, start) + col + sql.slice(sel.selectionEnd)
        setSql(newSql)
      }
    }
  }

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); run() }
    if (e.key === 'Tab') {
      e.preventDefault()
      const s = e.currentTarget.selectionStart
      const newSql = sql.slice(0, s) + '  ' + sql.slice(e.currentTarget.selectionEnd)
      setSql(newSql)
      setTimeout(() => { e.currentTarget.selectionStart = e.currentTarget.selectionEnd = s + 2 }, 0)
    }
  }

  return (
    <div className="page-enter" style={{ height: tinggiVh(90), display: 'flex', flexDirection: 'column', gap: 0 }}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide flex items-center gap-2" style={{ color: 'var(--c-text)' }}>
            <Terminal size={20}/> Query Editor
          </h1>
          <p className="text-xs mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--c-text2)' }}>
            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold"
              style={{ background: 'var(--t-merah-bg)', color: 'var(--t-merah-tx2)', border: '1px solid var(--t-merah-garis)' }}>
              SUPERADMIN ONLY
            </span>
            Hanya SELECT · Ctrl+Enter untuk eksekusi · Max {fmt(limit)} baris
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select className="input text-xs py-1.5 w-28" value={limit} onChange={e => setLimit(+e.target.value)}>
            {[100, 500, 1000, 5000, 10000].map(n => (
              <option key={n} value={n}>{fmt(n)} baris</option>
            ))}
          </select>
          {result && (
            <>
              <button onClick={() => doExport('csv')} disabled={exporting}
                className="btn btn-secondary btn-sm gap-1.5">
                <Download size={12}/> CSV
              </button>
              <button onClick={() => doExport('xlsx')} disabled={exporting}
                className="btn btn-secondary btn-sm gap-1.5"
                style={{ color: 'var(--c-success)', borderColor: 'var(--c-success)' }}>
                <FileSpreadsheet size={12}/> Excel
              </button>
            </>
          )}
        </div>
      </div>

      {/* Workspace */}
      <div className="flex gap-3 flex-1 min-h-0">
        {/* Sidebar tabel */}
        <div className="card flex-shrink-0 overflow-hidden" style={{ width: 220 }}>
          <div className="flex items-center gap-2 px-3 py-2 text-xs font-bold"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            <Database size={12}/> Browser Tabel
          </div>
          <TableBrowser tables={tables} onSelect={insertToEditor}/>
        </div>

        {/* Editor + Result */}
        <div className="flex flex-col flex-1 min-w-0 gap-3">
          {/* Editor */}
          <div className="card overflow-hidden flex-shrink-0" style={{ height: 200 }}>
            <div className="flex items-center justify-between px-3 py-2"
              style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
              <span className="text-xs font-bold flex items-center gap-1.5" style={{ color: 'var(--c-text2)' }}>
                <Terminal size={12}/> SQL
              </span>
              <div className="flex gap-2">
                <button onClick={() => { setSql(''); setResult(null); setError(null) }}
                  className="flex items-center gap-1 text-xs px-2 py-1 rounded" style={{ color: 'var(--c-text3)' }}>
                  <Trash2 size={11}/> Hapus
                </button>
                <button onClick={() => { navigator.clipboard.writeText(sql); toast.success('SQL disalin') }}
                  className="flex items-center gap-1 text-xs px-2 py-1 rounded" style={{ color: 'var(--c-text3)' }}>
                  <Copy size={11}/> Salin
                </button>
                <button onClick={run} disabled={loading || !sql.trim()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all"
                  style={{ background: 'var(--c-accent)', color: '#fff', opacity: (loading || !sql.trim()) ? 0.6 : 1 }}>
                  {loading
                    ? <><RefreshCw size={11} className="animate-spin"/> Menjalankan…</>
                    : <><Play size={11}/> Jalankan (Ctrl+Enter)</>}
                </button>
              </div>
            </div>
            <textarea
              ref={textRef}
              value={sql}
              onChange={e => setSql(e.target.value)}
              onKeyDown={handleKey}
              spellCheck={false}
              className="w-full h-full resize-none outline-none font-mono text-xs p-3"
              style={{
                height: 'calc(100% - 42px)',
                background: 'var(--c-surface)',
                color: 'var(--c-text)',
                lineHeight: 1.6,
              }}
              placeholder="SELECT * FROM m_user LIMIT 100&#10;&#10;Ctrl+Enter untuk eksekusi"
            />
          </div>

          {/* Info bar */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs"
            style={{ background: 'var(--t-oranye-bg)', border: '1px solid var(--t-kuning-garis2)', color: 'var(--t-oranye-tx)' }}>
            <Info size={12}/>
            Hanya statement SELECT yang diizinkan. Kata kunci INSERT, UPDATE, DELETE, DROP, dll. diblokir otomatis.
          </div>

          {/* Error */}
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl text-sm"
              style={{ background: 'var(--t-merah-bg)', border: '1px solid var(--t-merah-garis)', color: 'var(--t-merah-tx2)' }}>
              <AlertCircle size={15} className="flex-shrink-0 mt-0.5"/>
              <div>
                <div className="font-bold text-xs mb-0.5">Query Error</div>
                <div className="font-mono text-xs break-all">{error}</div>
              </div>
              <button aria-label="Tutup pesan galat" title="Tutup pesan galat" onClick={() => setError(null)} className="ml-auto flex-shrink-0">
                <X size={14}/>
              </button>
            </div>
          )}

          {/* Result */}
          <div className="card flex-1 min-h-0 overflow-hidden">
            {loading ? (
              <div className="flex flex-col items-center justify-center h-full" style={{ color: 'var(--c-text2)' }}>
                <RefreshCw size={24} className="animate-spin mb-2" style={{ color: 'var(--c-accent)' }}/>
                <div className="text-sm">Menjalankan query…</div>
              </div>
            ) : result ? (
              <ResultTable rows={result} count={result.length} elapsed={elapsed} dipotong={dipotong}/>
            ) : !error ? (
              <div className="flex flex-col items-center justify-center h-full" style={{ color: 'var(--c-text3)' }}>
                <Database size={32} className="mb-3" style={{ color: 'var(--c-border)' }}/>
                <div className="text-sm">Tulis query SQL lalu klik Jalankan</div>
                <div className="text-xs mt-1">atau klik nama tabel di sidebar kiri</div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

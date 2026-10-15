import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Upload, Download, Search, Trash2, RefreshCw, FileText,
  TreePine, BarChart2, CheckCircle2, XCircle, ChevronLeft,
  ChevronRight, X, LayoutGrid, List, AlertCircle, TrendingUp,
  Calendar, Building2, BookOpen, Plus, Edit2, Save, Layers, MapPin, History
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'
import TombolPratinjau from '../components/TombolPratinjau'
import HistoryModal from '../components/HistoryModal'

// ── Format helpers ────────────────────────────────────────
import { fmtNum as fmt, fmtVol as fmtV, fmtDiam as fmtD } from '../utils/fmt'

// ── Warna kelompok diameter ───────────────────────────────
const KEL_DIAM_COLOR = {
  '10-19 cm': { bg:'#f1f5f9', text:'#475569', border:'#cbd5e1' },
  '20-29 cm': { bg:'#fefce8', text:'#854d0e', border:'#fde047' },
  '30-39 cm': { bg:'#eff6ff', text:'#1d4ed8', border:'#93c5fd' },
  '40-49 cm': { bg:'#f0fdf4', text:'#15803d', border:'#86efac' },
  '50-59 cm': { bg:'#fff7ed', text:'#c2410c', border:'#fdba74' },
  '60 cm Up': { bg:'#fdf4ff', text:'#7e22ce', border:'#d8b4fe' },
}

function BadgeKelDiam({ val }) {
  const c = KEL_DIAM_COLOR[val] || { bg:'#f1f5f9', text:'#475569', border:'#cbd5e1' }
  return (
    <span className="badge text-xs" style={{ background: c.bg, color: c.text, border:`1px solid ${c.border}` }}>
      {val || '-'}
    </span>
  )
}
function BadgeKelompok({ val }) {
  return val === 'Meranti'
    ? <span className="badge badge-teal">{val}</span>
    : <span className="badge badge-blue">{val}</span>
}

// ══════════════════════════════════════════════════════════
// UPLOAD MODAL
// ══════════════════════════════════════════════════════════
function UploadModal({ onClose, onSuccess }) {
  const [dragging, setDragging] = useState(false)
  const [file,     setFile]     = useState(null)
  const [loading,  setLoading]  = useState(false)
  const [result,   setResult]   = useState(null)
  const inputRef = useRef()

  const handleFile = f => {
    if (!f) return
    if (!f.name.toLowerCase().match(/\.(xlsx|xls|csv)$/)) { toast.error('File harus .xlsx atau .csv'); return }
    setFile(f); setResult(null)
  }

  const handleDrop = e => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]) }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const { data } = await api.post('/pengukuran/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      setResult({ ok: true, ...data })
    } catch (err) {
      setResult({ ok: false, msg: err.response?.data?.error || 'Upload gagal', detail: err.response?.data })
    } finally { setLoading(false) }
  }

  const doTemplate = async () => {
    const res = await api.get('/pengukuran/template', { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href = url; a.download = 'template_pengukuran.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Upload Data Pengukuran</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Format CSV · Auto-detect kelompok jenis & kelompok diameter</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>

        <div className="p-6 space-y-4">

          {/* Download template */}
          <button onClick={doTemplate}
            className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
            style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
            <Download size={20} className="flex-shrink-0"/>
            <div>
              <div className="font-bold text-sm">Download Template Excel (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">
                13 kolom siap isi · Berwarna · Ada petunjuk · Support upload .xlsx & .csv
              </div>
            </div>
          </button>

          {/* Info auto-detect */}
          <div className="rounded-xl p-3 space-y-2"
            style={{ background:'#fffbeb', border:'1px solid #fde68a' }}>
            <div className="text-xs font-bold" style={{ color:'#92400e' }}>⚡ Auto-generate saat upload:</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs" style={{ color:'#78350f' }}>
              <div>• <b>Kelompok Jenis</b> - dari nama jenis kayu</div>
              <div>• <b>KBK</b> - diameter 10-19 cm</div>
              <div>• <b>Volume</b> - dihitung otomatis jika kosong</div>
              <div>• <b>KBS</b> - diameter 20-29 cm</div>
              
              <div>• <b>KB (40-49)</b> - diameter 40-49 cm</div>
              <div>• <b>KB (50-59)</b> - diameter 50-59 cm</div>
              <div>• <b>KB (60 Up)</b> - diameter ≥ 60 cm</div>
            </div>
          </div>

          {/* Drop zone */}
          {!result && (
            <div
              onDragOver={e => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-all"
              style={{
                borderColor: dragging ? 'var(--c-accent2)' : file ? 'var(--c-success)' : 'var(--c-border)',
                background:  dragging ? 'var(--c-accent3)' : file ? 'var(--c-success-bg)' : 'var(--c-surface2)',
              }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={e => handleFile(e.target.files[0])} />
              {file ? (
                <>
                  <CheckCircle2 size={36} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                  <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{file.name}</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>
                    {(file.size/1024).toFixed(1)} KB · Klik untuk ganti
                  </div>
                </>
              ) : (
                <>
                  <Upload size={36} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Drag & drop file Excel atau CSV di sini</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>atau klik untuk pilih file (.xlsx / .csv)</div>
                </>
              )}
            </div>
          )}

          {/* Hasil */}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{
                background: result.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                border: `1px solid ${result.ok ? '#86efac' : '#fca5a5'}`
              }}>
              <div className="flex items-center gap-2">
                {result.ok
                  ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/>
                  : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color: result.ok ? 'var(--c-success)' : 'var(--c-danger)' }}>
                  {result.ok ? result.pesan : result.msg}
                </span>
              </div>
              {result.ok && (
                <div className="grid grid-cols-4 gap-2">
                  {[
                    ['Berhasil', result.berhasil, 'var(--c-success)'],
                    ['Duplikat', result.duplikat || 0, 'var(--c-warn)'],
                    ['Gagal',    result.gagal,    'var(--c-danger)'],
                    ['Total',    result.total_baris, 'var(--c-text2)'],
                  ].map(([l,v,c]) => (
                    <div key={l} className="text-center p-2 rounded-lg" style={{ background:'rgba(255,255,255,0.7)' }}>
                      <div className="font-bold text-lg font-mono" style={{ color:c }}>{v}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {result.duplikat_ids?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1.5" style={{ color:'var(--c-warn)' }}>
                    ID Duplikat ({result.duplikat_ids.length} ditampilkan):
                  </div>
                  <div className="max-h-32 overflow-y-auto flex flex-wrap gap-1">
                    {result.duplikat_ids.map((id,i) => (
                      <span key={i} className="font-mono text-xs px-2 py-0.5 rounded"
                        style={{ background:'rgba(217,119,6,0.1)', color:'#92400e', border:'1px solid #fde68a' }}>
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {result.detail_error?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1.5" style={{ color:'var(--c-danger)' }}>Detail Error:</div>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {result.detail_error.slice(0,8).map((e,i) => (
                      <div key={i} className="text-xs px-2 py-1 rounded" style={{ background:'rgba(239,68,68,0.08)', color:'var(--c-danger)' }}>
                        Baris {e.baris} [{e.id_batang}]: {Array.isArray(e.error)?e.error.join(' · '):e.error}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          {!result && (
            <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
              {loading ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</> : <><Upload size={14}/> Upload Sekarang</>}
            </button>
          )}
          {result?.ok && (
            <button onClick={() => { onSuccess(); onClose() }} className="btn btn-primary">
              <LayoutGrid size={14}/> Lihat Rekapitulasi
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// HAPUS BULK PANEL (inline, bukan modal)
// ══════════════════════════════════════════════════════════
function HapusBulkPanel({ onSuccess, onClose }) {
  const confirmDialog = useConfirm()
  const [inputVal, setInputVal] = useState('')
  const [queue,    setQueue]    = useState([])   // IDs siap dihapus
  const [loading,  setLoading]  = useState(false)
  const inputRef = useRef()

  const parseIds = t => [...new Set(
    t.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
  )]

  const tambah = () => {
    const ids = parseIds(inputVal)
    if (!ids.length) return
    setQueue(q => [...new Set([...q, ...ids])])
    setInputVal('')
    inputRef.current?.focus()
  }

  const hapusDariQueue = id => setQueue(q => q.filter(x => x !== id))

  const doHapus = async () => {
    if (!queue.length) return
    const ok = await confirmDialog({
      title:       'Konfirmasi Hapus',
      message:     `Yakin menghapus ${queue.length} ID Batang dari data pengukuran? Aksi ini tidak dapat dibatalkan.`,
      confirmText: `Hapus ${queue.length} Data`,
    })
    if (!ok) return
    setLoading(true)
    try {
      const { data } = await api.delete('/pengukuran/hapus-bulk', {
        data: { id_list: queue }
      })
      toast.success(`${data.terhapus} data berhasil dihapus`)
      setQueue([])
      setInputVal('')
      onSuccess()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Gagal menghapus data')
    } finally { setLoading(false) }
  }

  return (
    <div className="card overflow-hidden" style={{ border:'1.5px solid rgba(239,68,68,0.3)' }}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3"
        style={{ background:'rgba(239,68,68,0.05)', borderBottom:'1px solid rgba(239,68,68,0.15)' }}>
        <div className="flex items-center gap-2">
          <Trash2 size={14} style={{ color:'var(--c-danger)' }}/>
          <span className="font-semibold text-sm" style={{ color:'var(--c-danger)' }}>
            Hapus Data Pengukuran - Input ID Batang
          </span>
        </div>
        <button onClick={onClose} className="p-1 rounded-lg opacity-60 hover:opacity-100"
          style={{ color:'var(--c-danger)' }}><X size={15}/></button>
      </div>

      <div className="p-4 space-y-3">

        {/* Input + Tambah */}
        <div className="space-y-1.5">
          <label className="label">
            ID Batang
            <span className="font-normal ml-1" style={{ color:'var(--c-text3)' }}>
              - ketik atau paste (pisah enter / koma), lalu klik Tambah
            </span>
          </label>
          <div className="flex gap-2 items-start">
            <textarea
              ref={inputRef}
              className="input font-mono text-xs flex-1"
              rows={4}
              placeholder={"BTG-2025-001\nBTG-2025-002, BTG-2025-003\n..."}
              value={inputVal}
              onChange={e => setInputVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); tambah() } }}
              style={{ resize:'none' }}
            />
            <button onClick={tambah} disabled={!inputVal.trim()}
              className="btn btn-secondary btn-sm flex-shrink-0 self-end">
              <Plus size={13}/> Tambah
            </button>
          </div>
          <p className="text-xs" style={{ color:'var(--c-text3)' }}>
            Tip: tekan <kbd className="px-1 rounded text-xs"
              style={{ border:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>Enter</kbd> untuk tambah cepat
          </p>
        </div>

        {/* Antrian (queue) */}
        {queue.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
                Antrian Hapus ({queue.length} ID)
              </span>
              <button onClick={() => setQueue([])}
                className="text-xs hover:underline" style={{ color:'var(--c-danger)' }}>
                Bersihkan Semua
              </button>
            </div>
            <div className="rounded-xl overflow-hidden" style={{ border:'1px solid var(--c-border)', maxHeight:220, overflowY:'auto' }}>
              {queue.map((id, i) => (
                <div key={id} className="flex items-center justify-between px-3 py-1.5"
                  style={{ borderBottom: i < queue.length-1 ? '1px solid var(--c-border)' : 'none',
                           background:'var(--c-surface)' }}>
                  <span className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{id}</span>
                  <button onClick={() => hapusDariQueue(id)}
                    className="p-0.5 rounded hover:opacity-70 flex-shrink-0" style={{ color:'var(--c-danger)' }}>
                    <X size={13}/>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tombol Hapus */}
        <div className="flex justify-end">
          <button onClick={doHapus} disabled={!queue.length || loading}
            className="btn btn-danger">
            {loading
              ? <><RefreshCw size={13} className="animate-spin"/> Menghapus…</>
              : <><Trash2 size={13}/> Hapus {queue.length > 0 ? `${queue.length} Data` : 'Data'}</>}
          </button>
        </div>

      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// PANEL REKAPITULASI
// ══════════════════════════════════════════════════════════
function rekapBulanOptions() {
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
const REKAP_BULAN_OPTS = rekapBulanOptions()

function RekapPanel({ blokFilter }) {
  const [rekap,      setRekap]     = useState(null)
  const [loading,    setLoading]   = useState(true)
  const [mode,       setMode]      = useState('bulan')   // 'bulan' | 'rentang'
  const [bulan,      setBulan]     = useState('')
  const [tglDari,    setTglDari]   = useState('')
  const [tglSampai,  setTglSampai] = useState('')
  const [kelompok,   setKelompok]  = useState('')

  const buildParams = useCallback(() => {
    const params = { blok: blokFilter }
    if (kelompok) params.kelompok = kelompok
    if (mode === 'bulan' && bulan) {
      const [y, m] = bulan.split('-')
      const lastDay = new Date(Number(y), Number(m), 0).getDate()
      params.tgl_dari   = `${bulan}-01`
      params.tgl_sampai = `${bulan}-${String(lastDay).padStart(2,'0')}`
    } else if (mode === 'rentang') {
      if (tglDari)   params.tgl_dari   = tglDari
      if (tglSampai) params.tgl_sampai = tglSampai
    }
    return params
  }, [blokFilter, mode, bulan, tglDari, tglSampai, kelompok])

  const load = useCallback(() => {
    setLoading(true)
    api.get('/pengukuran/rekap', { params: buildParams() })
      .then(r => setRekap(r.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [buildParams])

  useEffect(() => { load() }, [load])

  const handleReset = () => {
    setBulan(''); setTglDari(''); setTglSampai(''); setKelompok('')
  }

  const hasFilter = bulan || tglDari || tglSampai || kelompok
  const s = rekap?.summary

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4 space-y-3">
        {/* Mode toggle */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex gap-1 rounded-lg overflow-hidden text-xs" style={{ border: '1px solid var(--c-border)' }}>
            {[['bulan','Per Bulan'],['rentang','Rentang Tanggal']].map(([val, lbl]) => (
              <button key={val} onClick={() => setMode(val)}
                className={`px-3 py-1.5 font-medium transition-colors ${mode === val ? 'bg-[var(--c-accent)] text-white' : 'text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}>
                {lbl}
              </button>
            ))}
          </div>
          <div className="flex gap-1 rounded-lg overflow-hidden text-xs" style={{ border: '1px solid var(--c-border)' }}>
            {['', 'Meranti', 'RC'].map(k => (
              <button key={k} onClick={() => setKelompok(k)}
                className={`px-3 py-1.5 font-medium transition-colors ${kelompok === k ? 'bg-[var(--c-accent)] text-white' : 'text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}>
                {k || 'Semua'}
              </button>
            ))}
          </div>
          {hasFilter && (
            <button onClick={handleReset} className="btn btn-secondary btn-sm">Reset</button>
          )}
          {loading && <RefreshCw size={13} className="animate-spin" style={{ color: 'var(--c-text3)' }}/>}
        </div>

        {/* Date inputs */}
        {mode === 'bulan' ? (
          <div className="flex items-center gap-2 flex-wrap">
            <select className="input w-auto text-sm" value={bulan} onChange={e => setBulan(e.target.value)}>
              <option value="">- Semua Bulan -</option>
              {REKAP_BULAN_OPTS.map(o => <option key={o.val} value={o.val}>{o.lbl}</option>)}
            </select>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <div>
              <label className="label">Dari Tanggal</label>
              <input type="date" className="input text-sm" value={tglDari}
                onChange={e => setTglDari(e.target.value)}/>
            </div>
            <div>
              <label className="label">Sampai Tanggal</label>
              <input type="date" className="input text-sm" value={tglSampai}
                onChange={e => setTglSampai(e.target.value)}/>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="card p-8 text-center">
          <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
        </div>
      ) : !rekap ? null : (<>
      {/* Summary KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { l:'Total Batang',  v:fmt(s?.total_batang),       icon:TreePine,  c:'var(--c-accent)' },
          { l:'Total Volume',  v:fmtV(s?.total_volume)+' m³',icon:BarChart2, c:'var(--c-blue)' },
          { l:'Meranti',       v:fmtV(s?.meranti_volume)+' m³',icon:TrendingUp,c:'#0d9488' },
          { l:'RC',            v:fmtV(s?.rc_volume)+' m³',   icon:TrendingUp, c:'#2563eb' },
          { l:'Jml Jenis',     v:fmt(s?.jumlah_jenis),       icon:FileText,  c:'var(--c-warn)' },
        ].map(({ l,v,icon:Icon,c }) => (
          <div key={l} className="card p-3 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ background:c+'18', color:c }}>
              <Icon size={15}/>
            </div>
            <div>
              <div className="font-bold text-sm font-mono leading-tight" style={{ color:'var(--c-text)' }}>{v}</div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Rekap Per Kelompok Jenis */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
          Rekapitulasi Per Kelompok Jenis
        </div>
        <table className="tbl">
          <thead>
            <tr>
              <th>Kelompok Jenis</th>
              <th className="num">Batang</th>
              <th className="num">Volume (m³)</th>
              <th className="num">Avg Diameter (cm)</th>
              <th className="num">%</th>
            </tr>
          </thead>
          <tbody>
            {(() => {
              const rows = rekap.per_kelompok||[]
              if (!rows.length) return <tr><td colSpan={5} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              const totalB = rows.reduce((a,r)=>a+Number(r.batang),0)
              return (<>
                {rows.map((r,i) => (
                  <tr key={i}>
                    <td><BadgeKelompok val={r.kelompok_jenis}/></td>
                    <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                    <td className="num font-mono">{fmtV(r.volume)}</td>
                    <td className="num font-mono">{fmtD(r.avg_diameter)}</td>
                    <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                      {totalB > 0 ? ((r.batang/totalB)*100).toFixed(1)+'%' : '-'}
                    </td>
                  </tr>
                ))}
                <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                  <td className="font-bold text-xs uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>Total</td>
                  <td className="num font-mono font-bold">{fmt(totalB)}</td>
                  <td className="num font-mono font-bold">{fmtV(rows.reduce((a,r)=>a+Number(r.volume),0))}</td>
                  <td className="num font-mono">-</td>
                  <td className="num font-mono">100%</td>
                </tr>
              </>)
            })()}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Rekap Kelompok Diameter */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Kelompok Diameter
          </div>
          <table className="tbl">
            <thead>
              <tr>
                <th>Kelompok</th>
                <th>Rentang</th>
                <th className="num">Batang</th>
                <th className="num">Volume (m³)</th>
                <th className="num">%</th>
              </tr>
            </thead>
            <tbody>
              {rekap.kel_diam.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : (() => {
                const totalB = rekap.kel_diam.reduce((a,r) => a+Number(r.batang),0)
                const RENTANG = {
                  '10-19 cm':'10-19 cm','20-29 cm':'20-29 cm',
                  '30-39 cm':'30-39 cm','40-49 cm':'40-49 cm',
                  '50-59 cm':'50-59 cm','60 cm Up':'≥ 60 cm',
                }
                return rekap.kel_diam.map(r => (
                  <tr key={r.kelompok_diameter}>
                    <td><BadgeKelDiam val={r.kelompok_diameter}/></td>
                    <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{RENTANG[r.kelompok_diameter]||'-'}</td>
                    <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                    <td className="num font-mono">{fmtV(r.volume)}</td>
                    <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                      {totalB > 0 ? ((r.batang/totalB)*100).toFixed(1)+'%' : '-'}
                    </td>
                  </tr>
                ))
              })()}
              {rekap.kel_diam.length > 0 && (
                <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                  <td colSpan={2} className="font-bold text-xs uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>Total</td>
                  <td className="num font-mono font-bold">{fmt(rekap.kel_diam.reduce((a,r)=>a+Number(r.batang),0))}</td>
                  <td className="num font-mono font-bold">{fmtV(rekap.kel_diam.reduce((a,r)=>a+Number(r.volume),0))}</td>
                  <td className="num font-mono">100%</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Rekap Per Jenis */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Top 15 Jenis Kayu
          </div>
          <div className="overflow-y-auto" style={{ maxHeight:'320px' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Jenis</th>
                  <th>Kelompok</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                </tr>
              </thead>
              <tbody>
                {rekap.per_jenis.length === 0 ? (
                  <tr><td colSpan={4} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                ) : rekap.per_jenis.map((r,i) => (
                  <tr key={i}>
                    <td className="font-medium text-xs">{r.jenis}</td>
                    <td><BadgeKelompok val={r.kelompok_jenis}/></td>
                    <td className="num font-mono">{fmt(r.batang)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Rekap Per Blok */}
      {rekap.per_blok.length > 1 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Per Blok RKT
          </div>
          <table className="tbl">
            <thead>
              <tr><th>Blok RKT</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">Jml Jenis</th></tr>
            </thead>
            <tbody>
              {rekap.per_blok.map((r,i) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{r.kode_blok}</td>
                  <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                  <td className="num font-mono">{fmtV(r.volume)}</td>
                  <td className="num">{r.jenis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Rekap Per Bulan */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider flex items-center gap-2"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            <Calendar size={14}/> Rekapitulasi Per Bulan
          </div>
          <div className="overflow-y-auto" style={{ maxHeight:'300px' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Bulan</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">%</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const rows = rekap.per_bulan || []
                  if (!rows.length) return (
                    <tr><td colSpan={4} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  )
                  const totalB = rows.reduce((a,r) => a + Number(r.batang), 0)
                  return (<>
                    {rows.map((r,i) => (
                      <tr key={i}>
                        <td className="font-mono text-xs">{r.bulan_label}</td>
                        <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                        <td className="num font-mono">{fmtV(r.volume)}</td>
                        <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                          {totalB > 0 ? ((r.batang / totalB) * 100).toFixed(1) + '%' : '-'}
                        </td>
                      </tr>
                    ))}
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td className="font-bold text-xs uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(totalB)}</td>
                      <td className="num font-mono font-bold">{fmtV(rows.reduce((a,r) => a + Number(r.volume), 0))}</td>
                      <td className="num font-mono">100%</td>
                    </tr>
                  </>)
                })()}
              </tbody>
            </table>
          </div>
        </div>

        {/* Rekap Per Kontraktor */}
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider flex items-center gap-2"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            <Building2 size={14}/> Rekapitulasi Per Kontraktor
          </div>
          <div className="overflow-y-auto" style={{ maxHeight:'300px' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Kontraktor</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">%</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const rows = rekap.per_kontraktor || []
                  if (!rows.length) return (
                    <tr><td colSpan={4} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  )
                  const totalB = rows.reduce((a,r) => a + Number(r.batang), 0)
                  return (<>
                    {rows.map((r,i) => (
                      <tr key={i}>
                        <td className="text-xs font-medium">{r.kontraktor}</td>
                        <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                        <td className="num font-mono">{fmtV(r.volume)}</td>
                        <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                          {totalB > 0 ? ((r.batang / totalB) * 100).toFixed(1) + '%' : '-'}
                        </td>
                      </tr>
                    ))}
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td className="font-bold text-xs uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(totalB)}</td>
                      <td className="num font-mono font-bold">{fmtV(rows.reduce((a,r) => a + Number(r.volume), 0))}</td>
                      <td className="num font-mono">100%</td>
                    </tr>
                  </>)
                })()}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </>)}
    </div>
  )
}

function bukuUkurBulanOptions() {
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

// ══════════════════════════════════════════════════════════
// BUKU UKUR TAB
// ══════════════════════════════════════════════════════════
function BukuUkurPanel({ canEdit }) {
  const confirmDialog = useConfirm()

  // ── Lookup multi-ID ──
  const [lookupText,    setLookupText]    = useState('')
  const [lookupResults, setLookupResults] = useState(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [batchForm,     setBatchForm]     = useState({ no_buku_ukur: '', tanggal: '' })
  const [addingBatch,   setAddingBatch]   = useState(false)

  // ── CRUD list ──
  const [rows,    setRows]    = useState([])
  const [total,   setTotal]   = useState(0)
  const [page,    setPage]    = useState(1)
  const [pages,   setPages]   = useState(1)
  const [loading, setLoading] = useState(false)
  const [rekap,   setRekap]   = useState(null)
  const [filters, setFilters] = useState({ q: '', status: '', bulan: '', per_page: 50 })
  const [inputQ,  setInputQ]  = useState('')
  const [form,    setForm]    = useState(null)
  const [editRow, setEditRow] = useState(null)
  const [saving,  setSaving]  = useState(false)

  const emptyForm = { id_batang: '', no_buku_ukur: '', tanggal: '', keterangan: '' }

  const load = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const apiParams = { page: pg, ...filters }
      if (filters.bulan) {
        const [y, m] = filters.bulan.split('-')
        const lastDay = new Date(Number(y), Number(m), 0).getDate()
        apiParams.tgl_dari   = `${filters.bulan}-01`
        apiParams.tgl_sampai = `${filters.bulan}-${String(lastDay).padStart(2,'0')}`
        delete apiParams.bulan
      }
      const [r1, r2] = await Promise.all([
        api.get('/pengukuran/buku-ukur', { params: apiParams }),
        api.get('/pengukuran/buku-ukur/rekap'),
      ])
      setRows(r1.data.data); setTotal(r1.data.total)
      setPages(r1.data.total_pages); setRekap(r2.data)
    } catch {} finally { setLoading(false) }
  }, [page, filters])

  useEffect(() => { load() }, [load])

  const applySearch = (e) => { e.preventDefault(); setFilters(f => ({ ...f, q: inputQ })); setPage(1) }
  const resetFilter = () => { setFilters({ q: '', status: '', bulan: '', per_page: 50 }); setInputQ(''); setPage(1) }

  const doLookup = async () => {
    const ids = lookupText.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
    if (!ids.length) { toast.error('Masukkan minimal 1 ID Batang'); return }
    setLookupLoading(true)
    try {
      const { data } = await api.post('/pengukuran/buku-ukur/lookup', { ids })
      setLookupResults(data)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal mencari data')
    } finally { setLookupLoading(false) }
  }

  const doAddBatch = async () => {
    const foundIds = (lookupResults || []).filter(r => r.ditemukan).map(r => r.data.id_kayu)
    if (!foundIds.length) { toast.error('Tidak ada data yang ditemukan'); return }
    if (!batchForm.no_buku_ukur) { toast.error('No. Buku Ukur wajib diisi'); return }
    if (!batchForm.tanggal)      { toast.error('Tanggal wajib diisi'); return }
    setAddingBatch(true)
    try {
      const { data: res } = await api.post('/pengukuran/buku-ukur/batch', { ids: foundIds, ...batchForm })
      const msg = `${res.inserted} batang berhasil ditambahkan` +
        (res.skipped ? `, ${res.skipped} dilewati (sudah ada)` : '')
      toast.success(msg)
      setLookupResults(null); setLookupText(''); setBatchForm({ no_buku_ukur: '', tanggal: '' })
      load(1)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menambahkan batch')
    } finally { setAddingBatch(false) }
  }

  const addFromLookup = (item) => {
    const d = item.data
    setForm({
      id_batang:    d?.id_kayu || item.id_cari,
      no_buku_ukur: '',
      tanggal:      d?.tanggal_pengukuran || '',
      keterangan:   d ? `${d.jenis || ''} | Blok: ${d.kode_blok || ''}`.trim() : '',
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const doSave = async () => {
    const d = editRow || form
    if (!d?.id_batang || !d?.no_buku_ukur) { toast.error('ID Batang dan No Buku Ukur wajib diisi'); return }
    setSaving(true)
    try {
      if (d.id) {
        await api.put(`/pengukuran/buku-ukur/${d.id}`, d)
        toast.success('Data berhasil diubah')
        setEditRow(null)
      } else {
        await api.post('/pengukuran/buku-ukur', d)
        toast.success('Buku Ukur berhasil ditambahkan')
        setForm(null)
      }
      load(1)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id) => {
    if (!await confirmDialog({ title: 'Hapus Buku Ukur', message: 'Hapus data ini?', confirmText: 'Ya, Hapus' })) return
    await api.delete(`/pengukuran/buku-ukur/${id}`)
    toast.success('Data dihapus')
    load()
  }

  const StatusBadge = ({ v }) => v === 'sudah_lhp'
    ? <span className="badge badge-teal text-xs">Sudah LHP</span>
    : <span className="badge text-xs" style={{ background: '#fffbeb', color: '#854d0e', border: '1px solid #fde68a' }}>Belum LHP</span>

  const LookupBadge = ({ ditemukan }) => ditemukan
    ? <span className="badge badge-teal text-xs"><CheckCircle2 size={10}/> Ditemukan</span>
    : <span className="badge text-xs" style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fca5a5' }}><XCircle size={10}/> Tidak Ditemukan</span>

  return (
    <div className="space-y-4">
      {/* ── Info kualitas data & cakupan terhadap LHP ── */}
      {rekap && (rekap.total_lhp != null) && (
        <div className="card p-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs" style={{ color: 'var(--c-text2)' }}>
          <span>Cakupan Buku Ukur: <b style={{ color: 'var(--c-text)' }}>{rekap.total}</b> dari <b style={{ color: 'var(--c-text)' }}>{rekap.total_lhp}</b> batang LHP
            {rekap.total_lhp ? ` (${Math.round(rekap.total / rekap.total_lhp * 100)}%)` : ''}</span>
          <span>Sisa belum masuk buku ukur: <b style={{ color: '#d97706' }}>{Math.max(0, (rekap.total_lhp || 0) - (rekap.total || 0))}</b> batang</span>
          {rekap.duplikat > 0 && (
            <span style={{ color: '#b45309' }}>
              ⚠ {rekap.duplikat} baris duplikat terdeteksi (dari {rekap.baris_tersimpan} baris tersimpan) — sudah diabaikan dari perhitungan
            </span>
          )}
        </div>
      )}

      {/* ── Rekap KPI ── */}
      {rekap && (
        <div className="grid grid-cols-3 gap-3">
          {[
            { l: 'Total Buku Ukur (batang unik)', v: rekap.total, c: 'var(--c-accent)' },
            { l: 'Sudah LHP',       v: rekap.sudah_lhp,   c: '#16a34a' },
            { l: 'Belum LHP',       v: rekap.belum_lhp,   c: '#d97706' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: c + '18', color: c }}>
                <BookOpen size={14}/>
              </div>
              <div>
                <div className="font-bold text-lg font-mono" style={{ color: c }}>{v}</div>
                <div className="text-xs" style={{ color: 'var(--c-text2)' }}>{l}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Cari ID Batang (multi-input lookup) ── */}
      <div className="card p-4 space-y-3" style={{ border: '2px solid var(--c-accent2)' }}>
        <div className="font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
          <Search size={13} className="inline mr-1.5"/>Cari ID Batang di Data Pengukuran
        </div>
        <div className="text-xs" style={{ color: 'var(--c-text3)' }}>
          Masukkan satu atau banyak ID Batang (pisahkan dengan baris baru / koma / titik koma). ID berakhiran .01/.02 otomatis dicari dari ID induknya.
        </div>
        <textarea
          className="input font-mono text-xs"
          rows={4}
          placeholder={"BTG-001\nBTG-002\nBTG-003.01"}
          value={lookupText}
          onChange={e => setLookupText(e.target.value)}
          style={{ resize: 'vertical' }}
        />
        <div className="flex gap-2">
          <button onClick={doLookup} disabled={lookupLoading} className="btn btn-primary btn-sm">
            {lookupLoading
              ? <><RefreshCw size={12} className="animate-spin"/> Mencari…</>
              : <><Search size={12}/> Cari Data</>}
          </button>
          {lookupResults && (
            <button onClick={() => { setLookupResults(null); setLookupText('') }} className="btn btn-secondary btn-sm">
              Reset
            </button>
          )}
        </div>

        {/* Lookup Results */}
        {lookupResults && (
          <>
          <div className="overflow-x-auto rounded-lg" style={{ border: '1px solid var(--c-border)' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>ID Batang Dicari</th>
                  <th className="ctr">Status</th>
                  <th>Jenis</th>
                  <th>Blok / Petak</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Ø (cm)</th>
                  <th>Status LHP</th>
                  {canEdit && <th className="ctr">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {lookupResults.map((item, i) => (
                  <tr key={i} style={{ background: item.ditemukan ? '' : '#fef2f255' }}>
                    <td className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>
                      {item.id_cari}
                    </td>
                    <td className="ctr"><LookupBadge ditemukan={item.ditemukan}/></td>
                    <td className="text-xs">{item.data?.jenis || '-'}</td>
                    <td className="text-xs font-mono">{item.data ? `${item.data.kode_blok || '-'} / ${item.data.petak || '-'}` : '-'}</td>
                    <td className="num text-xs font-mono">{item.data?.volume_m3 ?? '-'}</td>
                    <td className="num text-xs font-mono">{item.data?.diameter_rata_cm ?? '-'}</td>
                    <td>
                      {item.data
                        ? item.data.status_lhp === 'SUDAH_LHP'
                          ? <span className="badge badge-teal text-xs">Sudah LHP</span>
                          : <span className="badge text-xs" style={{ background: '#fffbeb', color: '#854d0e', border: '1px solid #fde68a' }}>Belum LHP</span>
                        : <span className="text-xs" style={{ color: 'var(--c-text3)' }}>-</span>}
                    </td>
                    {canEdit && (
                      <td className="ctr">
                        {item.ditemukan && (
                          <button onClick={() => addFromLookup(item)}
                            className="btn btn-primary btn-sm px-2 text-xs">
                            <Plus size={10}/> Tambah
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-2 text-xs flex gap-4" style={{ borderTop: '1px solid var(--c-border)', color: 'var(--c-text3)' }}>
              <span>Total: {lookupResults.length}</span>
              <span style={{ color: '#16a34a' }}>Ditemukan: {lookupResults.filter(r => r.ditemukan).length}</span>
              <span style={{ color: '#dc2626' }}>Tidak Ditemukan: {lookupResults.filter(r => !r.ditemukan).length}</span>
            </div>
          </div>

          {/* Panel Tambah Semua */}
          {canEdit && lookupResults.some(r => r.ditemukan) && (
            <div className="rounded-xl p-4 space-y-3 mt-1"
              style={{ background:'var(--c-accent3)', border:'2px solid var(--c-accent)' }}>
              <div className="font-bold text-sm flex items-center gap-1.5" style={{ color:'var(--c-accent)' }}>
                <Plus size={14}/>
                Tambah Semua yang Ditemukan ({lookupResults.filter(r => r.ditemukan).length} batang)
              </div>
              <div className="text-xs" style={{ color:'var(--c-text2)' }}>
                Input No. Buku Ukur dan Tanggal yang sama untuk semua batang yang ditemukan di atas.
                Status LHP akan otomatis menyesuaikan data pengukuran.
              </div>
              <div className="flex flex-wrap gap-3 items-end">
                <div>
                  <label className="label">No. Buku Ukur *</label>
                  <input className="input font-mono" placeholder="BU-2026-001"
                    value={batchForm.no_buku_ukur}
                    onChange={e => setBatchForm(f => ({...f, no_buku_ukur: e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Tanggal *</label>
                  <input type="date" className="input" value={batchForm.tanggal}
                    onChange={e => setBatchForm(f => ({...f, tanggal: e.target.value}))}/>
                </div>
                <button onClick={doAddBatch} disabled={addingBatch} className="btn btn-primary btn-sm">
                  {addingBatch
                    ? <><RefreshCw size={12} className="animate-spin"/> Menambahkan…</>
                    : <><Plus size={12}/> Tambah Semua ({lookupResults.filter(r => r.ditemukan).length})</>}
                </button>
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {/* ── Form tambah / edit ── */}
      {form && canEdit && (
        <div className="card p-4 space-y-3" style={{ border: '2px solid var(--c-accent)' }}>
          <div className="font-bold text-sm" style={{ color: 'var(--c-accent)' }}>Tambah Buku Ukur Baru</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">ID Batang *</label>
              <input className="input font-mono" placeholder="misal: BTG-001" value={form.id_batang}
                onChange={e => setForm(f => ({ ...f, id_batang: e.target.value }))}/>
            </div>
            <div>
              <label className="label">No Buku Ukur *</label>
              <input className="input font-mono" placeholder="misal: BU-2026-001" value={form.no_buku_ukur}
                onChange={e => setForm(f => ({ ...f, no_buku_ukur: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tanggal</label>
              <input type="date" className="input" value={form.tanggal}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div className="sm:col-span-3">
              <label className="label">Keterangan</label>
              <input className="input" placeholder="Opsional" value={form.keterangan}
                onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={doSave} disabled={saving} className="btn btn-primary btn-sm">
              {saving ? 'Menyimpan…' : <><Save size={13}/> Simpan</>}
            </button>
          </div>
        </div>
      )}

      {/* ── Tombol tambah manual ── */}
      {canEdit && !form && !editRow && (
        <button onClick={() => setForm({ ...emptyForm })} className="btn btn-secondary btn-sm">
          <Plus size={13}/> Tambah Manual
        </button>
      )}

      {/* ── Filter & tabel list ── */}
      <div className="card p-4">
        <form onSubmit={applySearch} className="flex flex-wrap gap-3">
          <div className="flex-1 min-w-40 relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--c-text3)' }}/>
            <input className="input pl-9" placeholder="Cari ID Batang, No Buku Ukur…"
              value={inputQ} onChange={e => setInputQ(e.target.value)}/>
          </div>
          <select className="input w-auto" value={filters.bulan}
            onChange={e => { setFilters(f => ({ ...f, bulan: e.target.value })); setPage(1) }}>
            <option value="">- Semua Bulan -</option>
            {bukuUkurBulanOptions().map(o => (
              <option key={o.val} value={o.val}>{o.lbl}</option>
            ))}
          </select>
          <select className="input w-auto" value={filters.status}
            onChange={e => { setFilters(f => ({ ...f, status: e.target.value })); setPage(1) }}>
            <option value="">Semua Status</option>
            <option value="sudah_lhp">Sudah LHP</option>
            <option value="belum_lhp">Belum LHP</option>
          </select>
          <button type="submit" className="btn btn-primary btn-sm">Cari</button>
          <button type="button" onClick={resetFilter} className="btn btn-secondary btn-sm">Reset</button>
        </form>
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
          <span className="text-xs font-semibold" style={{ color: 'var(--c-text2)' }}>
            {loading ? 'Memuat…' : `${total} data`}
          </span>
          <span className="text-xs" style={{ color: 'var(--c-text3)' }}>Hal {page}/{pages}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>ID Batang</th>
                <th>No Buku Ukur</th>
                <th>Tanggal</th>
                <th>Status LHP</th>
                <th>Keterangan</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={canEdit ? 6 : 5} className="text-center py-10">
                  <RefreshCw size={18} className="animate-spin mx-auto mb-2" style={{ color: 'var(--c-text3)' }}/>
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canEdit ? 6 : 5} className="text-center py-12">
                  <BookOpen size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada data Buku Ukur</div>
                </td></tr>
              ) : rows.map(r => (
                editRow?.id === r.id ? (
                  <tr key={r.id} style={{ background: 'var(--c-accent3)' }}>
                    <td><input className="input input-sm font-mono" value={editRow.id_batang}
                      onChange={e => setEditRow(d => ({ ...d, id_batang: e.target.value }))}/></td>
                    <td><input className="input input-sm font-mono" value={editRow.no_buku_ukur}
                      onChange={e => setEditRow(d => ({ ...d, no_buku_ukur: e.target.value }))}/></td>
                    <td><input type="date" className="input input-sm" value={editRow.tanggal || ''}
                      onChange={e => setEditRow(d => ({ ...d, tanggal: e.target.value }))}/></td>
                    <td><StatusBadge v={editRow.status}/></td>
                    <td><input className="input input-sm" value={editRow.keterangan || ''}
                      onChange={e => setEditRow(d => ({ ...d, keterangan: e.target.value }))}/></td>
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={doSave} disabled={saving} className="btn btn-primary btn-sm px-2">
                          <Save size={11}/>
                        </button>
                        <button onClick={() => setEditRow(null)} className="btn btn-secondary btn-sm px-2">
                          <X size={11}/>
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={r.id}>
                    <td className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>{r.id_batang}</td>
                    <td className="font-mono text-xs">{r.no_buku_ukur}</td>
                    <td className="text-xs font-mono" style={{ color: 'var(--c-text2)' }}>{r.tanggal || '-'}</td>
                    <td><StatusBadge v={r.status}/></td>
                    <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                    {canEdit && (
                      <td className="ctr">
                        <div className="flex gap-1 justify-center">
                          <button onClick={() => setEditRow({ ...r })} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-accent)' }}>
                            <Edit2 size={12}/>
                          </button>
                          <button onClick={() => doDelete(r.id)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-danger)' }}>
                            <Trash2 size={12}/>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                )
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-4" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button className="page-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              let p = pages <= 7 ? i + 1 : page <= 4 ? i + 1 : page >= pages - 3 ? pages - 6 + i : page - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button className="page-btn" disabled={page >= pages} onClick={() => setPage(p => p + 1)}><ChevronRight size={14}/></button>
          </div>
        )}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// HALAMAN UTAMA
// ══════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════
// STAPEL METER PANEL
// ══════════════════════════════════════════════════════════
function StapelMeterPanel({ canEdit }) {
  const confirmDialog = useConfirm()
  const KONVERSI_DEFAULT = 0.63

  const [rows,    setRows]    = useState([])
  const [total,   setTotal]   = useState(0)
  const [page,    setPage]    = useState(1)
  const [pages,   setPages]   = useState(1)
  const [loading, setLoading] = useState(false)
  const [rekap,   setRekap]   = useState(null)
  const [q,       setQ]       = useState('')
  const [inputQ,  setInputQ]  = useState('')
  const [form,    setForm]    = useState(null)   // null = tutup, {} = tambah, {id,...} = edit
  const [saving,  setSaving]  = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [uploadFile, setUploadFile] = useState(null)
  const [uploadResult, setUploadResult] = useState(null)
  const [uploading, setUploading] = useState(false)

  const emptyForm = {
    tanggal: new Date().toISOString().slice(0, 10),
    jenis: '', panjang: '', lebar: '', tinggi: '',
    konversi: KONVERSI_DEFAULT, keterangan: ''
  }

  const calcVolume = (f) => {
    const p = parseFloat(f.panjang) || 0
    const l = parseFloat(f.lebar)   || 0
    const t = parseFloat(f.tinggi)  || 0
    const k = parseFloat(f.konversi) || KONVERSI_DEFAULT
    const vsm = Math.round(p * l * t * 100) / 100
    const vkv = Math.round(vsm * k * 100) / 100
    return { volume_sm: vsm, volume_konversi: vkv }
  }

  const load = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const [r1, r2] = await Promise.all([
        api.get('/stapel-meter', { params: { page: pg, q, per_page: 50 } }),
        api.get('/stapel-meter/rekap'),
      ])
      setRows(r1.data.data); setTotal(r1.data.pagination.total)
      setPages(r1.data.pagination.total_pages); setRekap(r2.data)
    } catch {} finally { setLoading(false) }
  }, [page, q])

  useEffect(() => { load() }, [load])

  const applySearch = (e) => { e.preventDefault(); setQ(inputQ); setPage(1) }

  const doSave = async () => {
    const d = form
    if (!d.tanggal || !d.jenis) { toast.error('Tanggal & Jenis wajib diisi'); return }
    if (!(parseFloat(d.panjang) > 0) || !(parseFloat(d.lebar) > 0) || !(parseFloat(d.tinggi) > 0)) {
      toast.error('Panjang, Lebar, Tinggi harus > 0'); return
    }
    setSaving(true)
    try {
      if (d.id) {
        await api.put(`/stapel-meter/${d.id}`, d)
        toast.success('Data berhasil diubah')
      } else {
        await api.post('/stapel-meter', d)
        toast.success('Data berhasil ditambahkan')
      }
      setForm(null); load(1)
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id) => {
    if (!await confirmDialog({ title:'Hapus Data Stapel', message:'Hapus data ini?', confirmText:'Ya, Hapus' })) return
    await api.delete(`/stapel-meter/${id}`)
    toast.success('Data dihapus'); load(1)
  }

  const doTemplate = async () => {
    const res = await api.get('/stapel-meter/template', { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href = url; a.download = 'PUHH_Template_Stapel_Meter.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  const doUpload = async () => {
    if (!uploadFile) return
    setUploading(true)
    const fd = new FormData(); fd.append('file', uploadFile)
    try {
      const { data } = await api.post('/stapel-meter/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      setUploadResult({ ok: true, ...data })
      load(1)
    } catch (err) {
      setUploadResult({ ok: false, msg: err.response?.data?.error || 'Upload gagal' })
    } finally { setUploading(false) }
  }

  const computed = form ? calcVolume(form) : null

  return (
    <div className="space-y-4">
      {/* Rekap KPI */}
      {rekap && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { l:'Volume SM',        v: fmtV(rekap.summary?.total_volume_sm) + ' m³',        c:'var(--c-accent)' },
            { l:'Volume Konversi',  v: fmtV(rekap.summary?.total_volume_konversi) + ' m³',  c:'var(--c-blue)' },
            { l:'Volume LHP',       v: fmtV(rekap.summary?.total_lhp_volume) + ' m³',       c:'#d97706' },
            { l:'Volume Terjual',   v: fmtV(rekap.summary?.total_jual_volume) + ' m³',      c:'#22c55e' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background: c + '18', color: c }}>
                <BarChart2 size={15}/>
              </div>
              <div>
                <div className="font-bold text-sm font-mono leading-tight" style={{ color:'var(--c-text)' }}>{v}</div>
                <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap gap-2 items-center">
        <form onSubmit={applySearch} className="flex gap-2 flex-1 min-w-48">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
            <input className="input pl-9 text-sm" placeholder="Cari jenis…"
              value={inputQ} onChange={e => setInputQ(e.target.value)}/>
          </div>
          <button type="submit" className="btn btn-secondary btn-sm"><Search size={13}/></button>
        </form>
        {canEdit && <>
          <button onClick={doTemplate} className="btn btn-secondary btn-sm"><Download size={13}/> Template</button>
          <button onClick={() => { setShowUpload(true); setUploadResult(null); setUploadFile(null) }}
            className="btn btn-secondary btn-sm"><Upload size={13}/> Upload</button>
          <button onClick={() => setForm({ ...emptyForm })} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah
          </button>
        </>}
      </div>

      {/* Upload modal */}
      {showUpload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
          <div className="w-full max-w-md rounded-2xl overflow-hidden"
            style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
            <div className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
              <div className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Upload Stapel Meter</div>
              <button onClick={() => setShowUpload(false)} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
            </div>
            <div className="p-6 space-y-4">
              <button onClick={doTemplate}
                className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
                style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
                <Download size={20} className="flex-shrink-0"/>
                <div>
                  <div className="font-bold text-sm">Download Template Excel (.xlsx)</div>
                  <div className="text-xs opacity-75">Tanggal · Jenis · P×L×T · Konversi</div>
                </div>
              </button>
              {!uploadResult && (
                <div onClick={() => document.getElementById('stapel-upload-input').click()}
                  className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-all"
                  style={{ borderColor: uploadFile ? 'var(--c-success)' : 'var(--c-border)', background: uploadFile ? 'var(--c-success-bg)' : 'var(--c-surface2)' }}>
                  <input id="stapel-upload-input" type="file" accept=".xlsx,.xls" className="hidden"
                    onChange={e => { setUploadFile(e.target.files[0]); setUploadResult(null) }}/>
                  {uploadFile
                    ? <><CheckCircle2 size={32} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                        <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{uploadFile.name}</div></>
                    : <><Upload size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                        <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih file .xlsx</div></>}
                </div>
              )}
              {uploadResult && (
                <div className="rounded-xl p-4"
                  style={{ background: uploadResult.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                    border:`1px solid ${uploadResult.ok ? '#86efac' : '#fca5a5'}` }}>
                  <div className="flex items-center gap-2 font-bold text-sm"
                    style={{ color: uploadResult.ok ? 'var(--c-success)' : 'var(--c-danger)' }}>
                    {uploadResult.ok ? <CheckCircle2 size={18}/> : <XCircle size={18}/>}
                    {uploadResult.ok ? uploadResult.pesan : uploadResult.msg}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
              <button onClick={() => setShowUpload(false)} className="btn btn-secondary">Tutup</button>
              {!uploadResult && (
                <button onClick={doUpload} disabled={!uploadFile || uploading} className="btn btn-primary">
                  {uploading ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</> : <><Upload size={14}/> Upload</>}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Form tambah/edit inline */}
      {form && (
        <div className="card p-5 space-y-4" style={{ border:'2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <div className="font-display font-bold text-sm" style={{ color:'var(--c-accent)' }}>
              <Layers size={15} className="inline mr-1.5"/>{form.id ? 'Edit' : 'Tambah'} Data Stapel Meter
            </div>
            <button onClick={() => setForm(null)} className="p-1 rounded" style={{ color:'var(--c-text2)' }}><X size={15}/></button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input w-full" value={form.tanggal}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div className="col-span-2 lg:col-span-2">
              <label className="label">Jenis Kayu *</label>
              <input className="input w-full" placeholder="cth: Meranti Merah, Bangkirai…"
                value={form.jenis} onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Konversi</label>
              <input type="number" step="0.01" className="input w-full" value={form.konversi}
                onChange={e => setForm(f => ({ ...f, konversi: e.target.value }))}/>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">Panjang (m) *</label>
              <input type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.panjang} onChange={e => setForm(f => ({ ...f, panjang: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lebar (m) *</label>
              <input type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.lebar} onChange={e => setForm(f => ({ ...f, lebar: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tinggi (m) *</label>
              <input type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.tinggi} onChange={e => setForm(f => ({ ...f, tinggi: e.target.value }))}/>
            </div>
          </div>
          {/* Auto-calculated volumes */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl p-3" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
              <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>Volume SM (P×L×T)</div>
              <div className="font-bold font-mono text-lg" style={{ color:'var(--c-accent)' }}>
                {fmtV(computed?.volume_sm)} m³
              </div>
              <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>= ROUND(P×L×T, 2)</div>
            </div>
            <div className="rounded-xl p-3" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
              <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>Volume Setelah Konversi</div>
              <div className="font-bold font-mono text-lg" style={{ color:'var(--c-blue)' }}>
                {fmtV(computed?.volume_konversi)} m³
              </div>
              <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>= ROUND(Volume SM × {form.konversi || KONVERSI_DEFAULT}, 2)</div>
            </div>
          </div>
          <div>
            <label className="label">Keterangan</label>
            <input className="input w-full" placeholder="Opsional"
              value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary">Batal</button>
            <button onClick={doSave} disabled={saving} className="btn btn-primary">
              {saving ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</> : <><Save size={14}/> Simpan</>}
            </button>
          </div>
        </div>
      )}

      {/* Tabel data */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            {loading ? 'Memuat…' : `${total} data stapel meter`}
          </span>
          <span className="text-xs" style={{ color:'var(--c-text3)' }}>Hal {page}/{pages}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Jenis</th>
                <th className="num">P (m)</th>
                <th className="num">L (m)</th>
                <th className="num">T (m)</th>
                <th className="num">Vol. SM (m³)</th>
                <th className="num">Konversi</th>
                <th className="num">Vol. Konversi (m³)</th>
                <th>Keterangan</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={canEdit ? 10 : 9} className="text-center py-10">
                  <RefreshCw size={18} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canEdit ? 10 : 9} className="text-center py-12">
                  <Layers size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data Stapel Meter</div>
                  {canEdit && <div className="text-xs mt-1" style={{ color:'var(--c-text3)' }}>Klik "Tambah" atau "Upload" untuk memulai</div>}
                </td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.tanggal || '-'}</td>
                  <td className="font-medium text-xs">{r.jenis}</td>
                  <td className="num font-mono text-xs">{fmtD(r.panjang)}</td>
                  <td className="num font-mono text-xs">{fmtD(r.lebar)}</td>
                  <td className="num font-mono text-xs">{fmtD(r.tinggi)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_sm)}</td>
                  <td className="num font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.konversi}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV(r.volume_konversi)}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                  {canEdit && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r, panjang: String(r.panjang), lebar: String(r.lebar), tinggi: String(r.tinggi), konversi: String(r.konversi) })}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-accent)' }}>
                          <Edit2 size={12}/>
                        </button>
                        <button onClick={() => doDelete(r.id)}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-danger)' }}>
                          <Trash2 size={12}/>
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-4" style={{ borderTop:'1px solid var(--c-border)' }}>
            <button className="page-btn" disabled={page <= 1} onClick={() => { setPage(p => p - 1) }}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              const tp = pages; const pp = page
              let p = tp <= 7 || pp <= 4 ? i + 1 : pp >= tp - 3 ? tp - 6 + i : pp - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button className="page-btn" disabled={page >= pages} onClick={() => { setPage(p => p + 1) }}><ChevronRight size={14}/></button>
          </div>
        )}
      </div>

      {/* Rekap per jenis */}
      {rekap?.per_jenis?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Per Jenis
          </div>
          <table className="tbl">
            <thead><tr>
              <th>Jenis</th>
              <th className="num">Cacah</th>
              <th className="num">Volume SM (m³)</th>
              <th className="num">Volume Konversi (m³)</th>
            </tr></thead>
            <tbody>
              {rekap.per_jenis.map((r, i) => (
                <tr key={i}>
                  <td className="font-medium text-xs">{r.jenis}</td>
                  <td className="num font-mono">{r.cacah}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_sm)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV(r.volume_konversi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function PengukuranPage() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [tab, setTab]         = useState('data')   // 'data' | 'rekap' | 'buku_ukur'
  const [data, setData]       = useState([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal]     = useState(0)
  const [page, setPage]       = useState(1)
  const [pages, setPages]     = useState(1)
  const [showUpload,    setShowUpload]    = useState(false)
  const [showHapusPanel, setShowHapusPanel] = useState(false)
  const [filters, setFilters] = useState({ q:'', blok:'', kelompok:'', kel_diam:'', kontraktor:'', tpn:'', tgl_dari:'', tgl_sampai:'', per_page:50 })
  const [inputQ, setInputQ]         = useState('')
  const [quickTahun, setQuickTahun] = useState('')
  const [quickBulan, setQuickBulan] = useState('')
  const [opts, setOpts]             = useState({ blok: [], kontraktor: [], tahun: [], tpn: [] })
  const [setTpnRow, setSetTpnRow]   = useState(null)   // baris yang sedang diatur TPn-nya
  const [riwayatRow, setRiwayatRow] = useState(null)   // baris yang riwayatnya dibuka

  useEffect(() => {
    api.get('/pengukuran/options').then(r => setOpts(r.data)).catch(() => {})
  }, [])

  const BULAN_OPTS = [
    ['01','Januari'],['02','Februari'],['03','Maret'],['04','April'],
    ['05','Mei'],['06','Juni'],['07','Juli'],['08','Agustus'],
    ['09','September'],['10','Oktober'],['11','November'],['12','Desember'],
  ]

  const applyQuickDate = (tahun, bulan) => {
    if (!tahun) {
      setFilters(f => ({ ...f, tgl_dari: '', tgl_sampai: '' }))
      return
    }
    const y = parseInt(tahun)
    if (bulan) {
      const m = parseInt(bulan)
      const lastDay = new Date(y, m, 0).getDate()
      setFilters(f => ({ ...f, tgl_dari: `${y}-${bulan}-01`, tgl_sampai: `${y}-${bulan}-${lastDay}` }))
    } else {
      setFilters(f => ({ ...f, tgl_dari: `${y}-01-01`, tgl_sampai: `${y}-12-31` }))
    }
    setPage(1)
  }

  const fetchData = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const { data: res } = await api.get('/pengukuran', { params: { page: pg, ...filters } })
      setData(res.data); setTotal(res.total); setPages(res.total_pages)
    } catch {} finally { setLoading(false) }
  }, [page, filters])

  useEffect(() => { fetchData() }, [fetchData])

  // Perintah dan penyaring layar ini dikirim ke kepala layar.
  usePitaHalaman([
    { label: 'Tampilan',
      utama: { ikon: List, teks: 'Data\nPengukuran', aktif: tab === 'data', aksi: () => setTab('data') },
      kecil: [
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => fetchData(page) },
        { ikon: LayoutGrid, teks: 'Rekapitulasi', aksi: () => setTab('rekap') },
        { ikon: BookOpen, teks: 'Buku ukur', aksi: () => setTab('buku_ukur') },
        { ikon: Layers, teks: 'Stapel meter', aksi: () => setTab('stapel') },
      ] },
    hasRole('operator') && { label: 'Tambah',
      utama: { ikon: Upload, teks: 'Unggah\npengukuran', aksi: () => setShowUpload(true) },
    },
  ], [tab, page, hasRole])

  usePanelSamping(
    <>
      <GrupPanel label="Pencarian">
        <input className="input" placeholder="Barcode, petak, kontraktor…"
          value={inputQ} onChange={e => setInputQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') setFilters(f => ({ ...f, q: inputQ })) }} />
      </GrupPanel>
      <GrupPanel label="Penyaring">
        <label style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>Blok</label>
        <select className="input" value={filters.blok}
          onChange={e => setFilters(f => ({ ...f, blok: e.target.value }))}>
          <option value="">Semua blok</option>
          {(opts.blok || []).map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <label style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>Kontraktor</label>
        <select className="input" value={filters.kontraktor}
          onChange={e => setFilters(f => ({ ...f, kontraktor: e.target.value }))}>
          <option value="">Semua kontraktor</option>
          {(opts.kontraktor || []).map(k => <option key={k} value={k}>{k}</option>)}
        </select>
        <label style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>Tanggal</label>
        <input type="date" className="input" value={filters.tgl_dari}
          onChange={e => setFilters(f => ({ ...f, tgl_dari: e.target.value }))} />
        <input type="date" className="input" value={filters.tgl_sampai}
          onChange={e => setFilters(f => ({ ...f, tgl_sampai: e.target.value }))} />
      </GrupPanel>
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Baris tampil" nilai={fmt(total)} />
        <RingkasPanel label="Halaman" nilai={`${page} / ${pages}`} />
      </GrupPanel>
    </>,
    [inputQ, filters, opts, total, page, pages])

  useStatusHalaman(`${fmt(total)} baris · halaman ${page} dari ${pages}`, [total, page, pages])

  const applySearch = (e) => { e.preventDefault(); setFilters(f=>({...f,q:inputQ})); setPage(1) }
  const resetFilter = () => {
    setFilters({q:'',blok:'',kelompok:'',kel_diam:'',kontraktor:'',tgl_dari:'',tgl_sampai:'',belum_buku_ukur:'',belum_lhp:'',per_page:50})
    setInputQ(''); setQuickTahun(''); setQuickBulan(''); setPage(1)
  }
  const doDelete = async (id) => {
    if (!await confirmDialog({ title: 'Hapus Data', message: 'Hapus data ini?', confirmText: 'Ya, Hapus' })) return
    await api.delete(`/pengukuran/${id}`)
    fetchData()
  }

  // querystring dari filter aktif - dipakai tombol unduh maupun pratinjau
  const qsFilter = (f) => new URLSearchParams(
    Object.entries(f || {}).filter(([, v]) => v !== '' && v != null && v !== false))


  const KEL_DIAM_OPTS = ['10-19 cm','20-29 cm','30-39 cm','40-49 cm','50-59 cm','60 cm Up']

  return (
    <div className="page-enter space-y-5">
      {showUpload && (
        <UploadModal
          onClose={() => setShowUpload(false)}
          onSuccess={() => { setTab('rekap'); setPage(1); fetchData(1) }}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{ color:'var(--c-text)' }}>
            DATA PENGUKURAN
          </h1>
          <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
            LHC - Laporan Hasil Cruising · Upload CSV · Auto-generate kelompok
          </p>
        </div>
        <div className="flex gap-2 flex-shrink-0">
          <button onClick={() => fetchData()} className="btn btn-secondary btn-sm">
            <RefreshCw size={13}/> Refresh
          </button>
          {hasRole('operator') && (
            <>
              <button
                onClick={() => { setShowHapusPanel(p => !p); setTab('data') }}
                className="btn btn-sm"
                style={{
                  background: showHapusPanel ? 'var(--c-danger)' : 'rgba(239,68,68,0.1)',
                  color:      showHapusPanel ? '#fff' : 'var(--c-danger)',
                  border:     '1px solid rgba(239,68,68,0.3)',
                }}>
                <Trash2 size={13}/> {showHapusPanel ? 'Tutup Panel Hapus' : 'Hapus Data'}
              </button>
              <button onClick={() => setShowUpload(true)} className="btn btn-primary btn-sm">
                <Upload size={13}/> Upload
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── TAB REKAP ── */}
      {tab === 'rekap' && <RekapPanel blokFilter={filters.blok} />}

      {/* ── TAB BUKU UKUR ── */}
      {tab === 'buku_ukur' && <BukuUkurPanel canEdit={hasRole('operator')} />}

      {/* ── TAB STAPEL METER ── */}
      {tab === 'stapel' && <StapelMeterPanel canEdit={hasRole('operator')} />}

      {/* ── TAB DATA ── */}
      {tab === 'data' && (
        <>
          {/* Panel Hapus Bulk */}
          {showHapusPanel && hasRole('operator') && (
            <HapusBulkPanel
              onSuccess={() => { fetchData(1); setPage(1) }}
              onClose={() => setShowHapusPanel(false)}
            />
          )}

          {/* Filter */}
          <div className="card p-4 space-y-3">
            <form onSubmit={applySearch} className="flex flex-wrap gap-3">
              <div className="flex-1 min-w-48 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
                <input className="input pl-9" placeholder="Cari ID, jenis, petak, blok…"
                  value={inputQ} onChange={e => setInputQ(e.target.value)}/>
              </div>
              <select className="input w-auto" value={filters.blok}
                onChange={e => { setFilters(f=>({...f,blok:e.target.value})); setPage(1) }}>
                <option value="">Semua Blok RKT</option>
                {opts.blok.map(b => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
              <select className="input w-auto" value={filters.kelompok}
                onChange={e => { setFilters(f=>({...f,kelompok:e.target.value})); setPage(1) }}>
                <option value="">Semua Kelompok</option>
                <option value="Meranti">Meranti</option>
                <option value="RC">RC</option>
              </select>
              <select className="input w-auto" value={filters.kel_diam}
                onChange={e => { setFilters(f=>({...f,kel_diam:e.target.value})); setPage(1) }}>
                <option value="">Semua Kel. Diameter</option>
                {KEL_DIAM_OPTS.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
              <select className="input w-auto max-w-[200px]" value={filters.kontraktor}
                onChange={e => { setFilters(f=>({...f,kontraktor:e.target.value})); setPage(1) }}>
                <option value="">Semua Kontraktor</option>
                {opts.kontraktor.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
              <select className="input w-auto max-w-[200px]" value={filters.tpn}
                title="TPn tempat kayu dikumpulkan (master TPn)"
                onChange={e => { setFilters(f=>({...f,tpn:e.target.value})); setPage(1) }}>
                <option value="">Semua TPn</option>
                <option value="-">TPn belum diisi</option>
                {(opts.tpn || []).map(t => (
                  <option key={t.kode_tpn} value={t.kode_tpn}>
                    {t.kode_tpn}{t.nama_tpn ? ` — ${t.nama_tpn}` : ''}
                  </option>
                ))}
              </select>
              <select className="input w-auto" value={filters.per_page}
                onChange={e => { setFilters(f=>({...f,per_page:+e.target.value})); setPage(1) }}>
                {[25,50,100,200].map(n=><option key={n} value={n}>{n}/hal</option>)}
              </select>
              <button type="button"
                className={`btn btn-sm ${filters.belum_buku_ukur ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => { setFilters(f=>({...f, belum_buku_ukur: f.belum_buku_ukur ? '' : '1'})); setPage(1) }}>
                Belum Buku Ukur
              </button>
              <button type="button"
                className={`btn btn-sm ${filters.belum_lhp ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => { setFilters(f=>({...f, belum_lhp: f.belum_lhp ? '' : '1'})); setPage(1) }}>
                Belum LHP
              </button>
              <button type="submit" className="btn btn-primary btn-sm">Cari</button>
              <button type="button" onClick={resetFilter} className="btn btn-secondary btn-sm">Reset</button>
            </form>

            {/* Filter Tanggal */}
            <div className="flex flex-wrap items-center gap-3 pt-2" style={{ borderTop:'1px solid var(--c-border)' }}>
              <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color:'var(--c-text2)' }}>
                <Calendar size={13}/> Tanggal Ukur
              </span>

              {/* Quick: Tahun */}
              <select className="input w-auto" value={quickTahun}
                onChange={e => {
                  const t = e.target.value
                  setQuickTahun(t); setQuickBulan('')
                  applyQuickDate(t, '')
                }}>
                <option value="">Semua Tahun</option>
                {opts.tahun.map(t => <option key={t} value={t}>{t}</option>)}
              </select>

              {/* Quick: Bulan - aktif hanya saat tahun dipilih */}
              <select className="input w-auto" value={quickBulan}
                disabled={!quickTahun}
                onChange={e => {
                  const b = e.target.value
                  setQuickBulan(b)
                  applyQuickDate(quickTahun, b)
                }}
                style={{ opacity: quickTahun ? 1 : 0.45 }}>
                <option value="">Semua Bulan</option>
                {BULAN_OPTS.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
              </select>

              <span className="text-xs" style={{ color:'var(--c-text3)' }}>atau rentang:</span>

              {/* Rentang bebas */}
              <div className="flex items-center gap-2">
                <input type="date" className="input w-auto" value={filters.tgl_dari}
                  onChange={e => {
                    setQuickTahun(''); setQuickBulan('')
                    setFilters(f=>({...f, tgl_dari: e.target.value})); setPage(1)
                  }}/>
                <span className="text-xs" style={{ color:'var(--c-text3)' }}>s/d</span>
                <input type="date" className="input w-auto" value={filters.tgl_sampai}
                  onChange={e => {
                    setQuickTahun(''); setQuickBulan('')
                    setFilters(f=>({...f, tgl_sampai: e.target.value})); setPage(1)
                  }}/>
              </div>

              {/* Badge aktif */}
              {(filters.tgl_dari || filters.tgl_sampai) && (
                <span className="badge badge-teal text-xs flex items-center gap-1">
                  <Calendar size={10}/>
                  {filters.tgl_dari || '…'} - {filters.tgl_sampai || '…'}
                  <button className="ml-1 opacity-70 hover:opacity-100"
                    onClick={() => { setFilters(f=>({...f,tgl_dari:'',tgl_sampai:''})); setQuickTahun(''); setQuickBulan(''); setPage(1) }}>
                    <X size={10}/>
                  </button>
                </span>
              )}
            </div>
          </div>

          {/* Tabel */}
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
              <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
                {loading ? 'Memuat…' : `${fmt(total)} data`}
              </span>
              <div className="flex items-center gap-3">
                <TombolPratinjau
                  target={() => `/api/pengukuran/export?${qsFilter(filters)}`}/>
                <span className="text-xs" style={{ color:'var(--c-text3)' }}>Hal {page}/{pages}</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>ID Batang</th>
                    <th>Tgl Ukur</th>
                    <th>Blok RKT</th>
                    <th>Petak</th>
                    <th>TPn</th>
                    <th>Jenis</th>
                    <th>Kelompok</th>
                    <th>ID Barcode</th>
                    <th className="num">No Pohon</th>
                    <th className="num">Panjang</th>
                    <th className="num">D.Pangkal</th>
                    <th className="num">D.Ujung</th>
                    <th className="num">D.Rata</th>
                    <th className="num">Volume m³</th>
                    <th>Kel. Diameter</th>
                    <th className="num">GR m³</th>
                    <th className="num">% GR</th>
                    <th className="num">Vol GR</th>
                    <th>Ket.</th>
                    {hasRole('operator') && <th className="ctr">Aksi</th>}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={hasRole('operator')?20:19} className="text-center py-12">
                      <RefreshCw size={22} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                      <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat data…</div>
                    </td></tr>
                  ) : data.length === 0 ? (
                    <tr><td colSpan={hasRole('operator')?20:19} className="text-center py-14">
                      <TreePine size={36} className="mx-auto mb-3" style={{ color:'var(--c-text3)' }}/>
                      <div className="font-semibold text-sm mb-1" style={{ color:'var(--c-text2)' }}>Belum ada data pengukuran</div>
                      <div className="text-xs mb-4" style={{ color:'var(--c-text3)' }}>Upload file CSV untuk mulai menambah data</div>
                      {hasRole('operator') && (
                        <button onClick={()=>setShowUpload(true)} className="btn btn-primary btn-sm">
                          <Upload size={13}/> Upload CSV Sekarang
                        </button>
                      )}
                    </td></tr>
                  ) : data.map(row => (
                    <tr key={row.id}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{row.id_kayu}</td>
                      <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{row.tanggal_pengukuran || '-'}</td>
                      <td className="text-xs" style={{ color:'var(--c-text2)' }}>
                        {(row.kode_blok||'')}
                      </td>
                      <td className="font-mono">{row.petak}</td>
                      <td className="text-xs">
                        {row.kode_tpn
                          ? <span className="badge badge-teal">{row.kode_tpn}</span>
                          : <span style={{ color:'var(--c-text3)' }}>-</span>}
                      </td>
                      <td className="font-medium text-xs">{row.jenis}</td>
                      <td><BadgeKelompok val={row.kelompok_jenis}/></td>
                      <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{row.id_barcode||'-'}</td>
                      <td className="num font-mono">{row.no_pohon}</td>
                      <td className="num font-mono">{fmtD(row.panjang_m)}</td>
                      <td className="num font-mono">{fmtD(row.diameter_pangkal_cm)}</td>
                      <td className="num font-mono">{fmtD(row.diameter_ujung_cm)}</td>
                      <td className="num font-mono font-bold">{fmtD(row.diameter_rata_cm)}</td>
                      <td className="num font-mono">{fmtV(row.volume_m3)}</td>
                      <td><BadgeKelDiam val={row.kelompok_diameter}/></td>
                      <td className="num font-mono text-xs" style={{ color:'var(--c-text2)' }}>{row.gr != null ? fmtV(row.gr) : '-'}</td>
                      <td className="num font-mono text-xs" style={{ color:'var(--c-text2)' }}>{row.pct_gr != null ? fmtD(row.pct_gr)+'%' : '-'}</td>
                      <td className="num font-mono text-xs" style={{ color:'var(--c-text2)' }}>{row.vol_gr != null ? fmtV(row.vol_gr) : '-'}</td>
                      <td className="text-xs" style={{ color:'var(--c-text2)' }}>{row.keterangan||'-'}</td>
                      {hasRole('operator') && (
                        <td className="ctr">
                          <div className="flex items-center justify-center gap-1">
                            <button onClick={() => setRiwayatRow(row)} title="Riwayat perubahan"
                              className="btn btn-secondary btn-sm px-2">
                              <History size={12}/>
                            </button>
                            <button onClick={() => setSetTpnRow(row)} title="Setel TPn"
                              className="btn btn-secondary btn-sm px-2">
                              <MapPin size={12}/>
                            </button>
                            <button onClick={() => doDelete(row.id)} className="btn btn-danger btn-sm px-2">
                              <Trash2 size={12}/>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {riwayatRow && (
              <HistoryModal tabel="t_lhc_pengukuran" recordId={riwayatRow.id}
                label={riwayatRow.id_kayu} onClose={() => setRiwayatRow(null)}/>
            )}

            {setTpnRow && (
              <ModalSetTpn row={setTpnRow} daftar={opts.tpn || []}
                onClose={() => setSetTpnRow(null)}
                onSaved={() => { setSetTpnRow(null); fetchData(page) }}/>
            )}

            {/* Pagination */}
            {pages > 1 && (
              <div className="flex items-center justify-center gap-2 p-4"
                style={{ borderTop:'1px solid var(--c-border)' }}>
                <button className="page-btn" disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={14}/></button>
                {Array.from({length:Math.min(7,pages)},(_,i)=>{
                  let p = pages<=7 ? i+1 : page<=4 ? i+1 : page>=pages-3 ? pages-6+i : page-3+i
                  return <button key={p} className={`page-btn ${page===p?'active':''}`} onClick={()=>setPage(p)}>{p}</button>
                })}
                <button className="page-btn" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}><ChevronRight size={14}/></button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}


/** Setel TPn satu baris pengukuran; pilihannya dari master TPn. */
function ModalSetTpn({ row, daftar, onClose, onSaved }) {
  const [kode, setKode] = useState(row.kode_tpn || '')
  const [simpan, setSimpan] = useState(false)

  async function kirim() {
    setSimpan(true)
    try {
      await api.put('/pengukuran/set-tpn', { ids: [row.id], kode_tpn: kode })
      toast.success(kode ? `TPn diisi ${kode}` : 'TPn dikosongkan')
      onSaved()
    } catch { /* pesan dari api.js */ } finally { setSimpan(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'#0b1220cc' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card w-full max-w-md">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{ borderBottom:'1px solid var(--c-border)' }}>
          <b className="font-display text-sm">SETEL TPn</b>
          <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={13}/></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="text-xs" style={{ color:'var(--c-text2)' }}>
            Batang <b>{row.id_kayu}</b> · {row.kode_blok} / {row.petak}
          </div>
          <div>
            <label className="label">TPn</label>
            <select className="input" value={kode} onChange={e => setKode(e.target.value)}>
              <option value="">- Tanpa TPn -</option>
              {daftar.map(t => (
                <option key={t.kode_tpn} value={t.kode_tpn}>
                  {t.kode_tpn}{t.nama_tpn ? ` — ${t.nama_tpn}` : ''}
                </option>
              ))}
            </select>
            {!daftar.length && (
              <div className="text-xs mt-1" style={{ color:'var(--c-warn, #b45309)' }}>
                Master TPn masih kosong — isi dulu lewat Master &gt; TPn.
              </div>
            )}
          </div>
        </div>
        <div className="px-5 py-3 flex justify-end gap-2" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>Batal</button>
          <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan}>Simpan</button>
        </div>
      </div>
    </div>
  )
}

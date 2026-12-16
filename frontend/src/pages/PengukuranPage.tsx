import { useState, useEffect, useRef, useCallback, type FormEvent, type DragEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTabUrl } from '../hooks/useTabUrl'
import {
  Upload, Download, Search, Trash2, RefreshCw, FileText,
  TreePine, BarChart2, CheckCircle2, XCircle, ChevronLeft,
  ChevronRight, X, LayoutGrid, List, AlertCircle, TrendingUp,
  Calendar, Building2, BookOpen, Plus, Edit2, Save, Layers, MapPin, History, Ruler
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import { usePitaHalaman } from '../components/PitaPerintah'
import KpiStrip from '../components/KpiStrip'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { KotakCari, PilihSaring, RentangTanggal, TombolBersihkan, OPSI_KELOMPOK, OPSI_SORTIMEN, OPSI_KELAS_DIAMETER, labelOpsi } from '../components/Saring'
import TabelAtribut, {Halaman, type Kolom } from '../components/TabelAtribut'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import TombolPratinjau from '../components/TombolPratinjau'
import HistoryModal from '../components/HistoryModal'

// ── Format helpers ────────────────────────────────────────
import { fmtNum as fmt, fmtVol as fmtV, fmtDiam as fmtD, tglLokal, fmtBulanPanjang } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { DaftarDatar, Pengukuran, StapelMeter } from '../types/entities'
import Spinner from '../components/Spinner'
import { usePopupTutup } from '../hooks/usePopupTutup'
// ── Warna kelompok diameter ───────────────────────────────
const KEL_DIAM_COLOR: Record<string, Rec> = {
  '10-19 cm': { bg:'var(--t-abu-bg)', text:'var(--t-abu-tx)', border:'var(--t-abu-garis)' },
  '20-29 cm': { bg:'var(--t-kuning-bg2)', text:'var(--t-kuning-tx)', border:'var(--t-kuning-garis)' },
  '30-39 cm': { bg:'var(--t-biru-bg)', text:'var(--t-biru-tx2)', border:'var(--t-biru-garis)' },
  '40-49 cm': { bg:'var(--t-hijau-bg)', text:'var(--t-hijau-tx2)', border:'var(--t-hijau-garis)' },
  '50-59 cm': { bg:'var(--t-oranye-bg2)', text:'var(--t-oranye-tx3)', border:'var(--t-oranye-garis2)' },
  '60 cm Up': { bg:'var(--t-fuchsia-bg)', text:'var(--t-ungu-tx)', border:'var(--t-ungu-garis)' },
}

function BadgeKelDiam({ val }: { val: any }) {
  const c = KEL_DIAM_COLOR[val] || { bg:'var(--t-abu-bg)', text:'var(--t-abu-tx)', border:'var(--t-abu-garis)' }
  return (
    <span className="badge text-xs" style={{ background: c.bg, color: c.text, border:`1px solid ${c.border}` }}>
      {val || '-'}
    </span>
  )
}
function BadgeKelompok({ val }: { val: any }) {
  return val === 'Meranti'
    ? <span className="badge badge-teal">{val}</span>
    : <span className="badge badge-blue">{val}</span>
}

// ══════════════════════════════════════════════════════════
// UPLOAD MODAL
// ══════════════════════════════════════════════════════════
function UploadModal({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [dragging, setDragging] = useState(false)
  const [file,     setFile]     = useState<File | null>(null)
  const [loading,  setLoading]  = useState(false)
  const [result,   setResult]   = useState<Rec | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFile = (f: any) => {
    if (!f) return
    if (!f.name.toLowerCase().match(/\.(xlsx|xls|csv)$/)) { toast.error('Berkas harus .xlsx atau .csv'); return }
    setFile(f); setResult(null)
  }

  const handleDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files?.[0]) }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      // berkas besar ke DB jauh bisa > 60 dtk bawaan; timeout di klien tak membatalkan sisipan di server
      const { data } = await api.post('/pengukuran/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000 })
      setResult({ ok: true, ...data })
    } catch (err) {
      const d = err.response?.data || {}
      setResult({ ...d, ok: false, msg: d.error || 'Unggah gagal' })
    } finally { setLoading(false) }
  }

  const doTemplate = async () => {
    const res = await api.get('/pengukuran/template', { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href = url; a.download = 'template_pengukuran.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Unggah Data Pengukuran</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Format CSV · Auto-detect kelompok jenis & kelompok diameter</p>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>

        <div className="p-6 space-y-4">

          {/* Download template */}
          <button onClick={doTemplate}
            className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
            style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
            <Download size={20} className="flex-shrink-0"/>
            <div>
              <div className="font-bold text-sm">Unduh Template Excel (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">
                13 kolom siap isi · Berwarna · Ada petunjuk · Support upload .xlsx & .csv
              </div>
            </div>
          </button>

          {/* Info auto-detect */}
          <div className="rounded-xl p-3 space-y-2"
            style={{ background:'var(--t-oranye-bg)', border:'1px solid var(--t-kuning-garis2)' }}>
            <div className="text-xs font-bold" style={{ color:'var(--t-oranye-tx)' }}>⚡ Auto-generate saat upload:</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs" style={{ color:'var(--t-oranye-tx)' }}>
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
                onChange={e => handleFile(e.target.files?.[0])} />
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
                  <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Seret & lepas berkas Excel atau CSV di sini</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>atau klik untuk pilih berkas (.xlsx / .csv)</div>
                </>
              )}
            </div>
          )}

          {/* Hasil */}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{
                background: result.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                border: `1px solid ${result.ok ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}`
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
                    {result.duplikat_ids.map((id: string,i: number) => (
                      <span key={i} className="font-mono text-xs px-2 py-0.5 rounded"
                        style={{ background:'rgba(217,119,6,0.1)', color:'var(--t-oranye-tx)', border:'1px solid var(--t-kuning-garis2)' }}>
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {result.ringkas_kolom && (
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(result.ringkas_kolom).map(([kolom, n]) => (
                    <span key={kolom} className="text-xs font-bold px-2 py-0.5 rounded-full"
                      style={{ background:'rgba(239,68,68,0.12)', color:'var(--c-danger)' }}>
                      {kolom}: {String(n)} baris
                    </span>
                  ))}
                </div>
              )}
              {!result.ok && result.tip && (
                <div className="text-xs" style={{ color:'var(--c-text2)' }}>{result.tip}</div>
              )}
              {result.detail_error?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1.5" style={{ color:'var(--c-danger)' }}>
                    Detail galat{result.total_error > result.detail_error.length
                      ? ` (${result.detail_error.length} dari ${result.total_error} baris)` : ''}:
                  </div>
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {result.detail_error.map((e: Rec,i: number) => (
                      <div key={i} className="text-xs px-2 py-1 rounded" style={{ background:'rgba(239,68,68,0.08)', color:'var(--c-danger)' }}>
                        <b>Baris {e.baris}</b> [{e.id_batang}]{e.id_barcode ? ` · ${e.id_barcode}` : ''}: {Array.isArray(e.error)?e.error.join(' · '):e.error}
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
              {loading ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</> : <><Upload size={14}/> Unggah Sekarang</>}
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
function HapusBulkPanel({ onSuccess, onClose }: { onSuccess: (...args: any[]) => any; onClose: (...args: any[]) => any }) {
  const confirmDialog = useConfirm()
  const [inputVal, setInputVal] = useState('')
  const [queue,    setQueue]    = useState<string[]>([])   // IDs siap dihapus
  const [loading,  setLoading]  = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const parseIds = (t: string): string[] => [...new Set<string>(
    t.split(/[\n,;]+/).map((s: string) => s.trim()).filter(Boolean)
  )]

  const tambah = () => {
    const ids = parseIds(inputVal)
    if (!ids.length) return
    setQueue(q => [...new Set<string>([...q, ...ids])])
    setInputVal('')
    inputRef.current?.focus()
  }

  const hapusDariQueue = (id: string) => setQueue(q => q.filter(x => x !== id))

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
      tampilGalat(e, 'Gagal menghapus data')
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
        <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1 rounded-lg opacity-60 hover:opacity-100"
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
                  <button aria-label="Hapus dari antrean" title="Hapus dari antrean" onClick={() => hapusDariQueue(id)}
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
    const lbl = fmtBulanPanjang(d)
    opts.push({ val, lbl })
  }
  return opts
}
const REKAP_BULAN_OPTS = rekapBulanOptions()

function RekapPanel({ blokFilter, blokOpts, belumLhpAwal, belumBukuAwal }: { blokFilter: string; blokOpts: string[]; belumLhpAwal: boolean; belumBukuAwal: boolean }) {
  // blok & status dipilih di sini (panel kiri hanya untuk tab Data); awalnya ikut pilihan tab Data
  const [blok,       setBlok]      = useState(blokFilter)
  const [belumLhp,   setBelumLhp]  = useState(belumLhpAwal)
  const [belumBuku,  setBelumBuku] = useState(belumBukuAwal)
  const [rekap,      setRekap]     = useState<Rec | null>(null)
  const [loading,    setLoading]   = useState(true)
  const [mode,       setMode]      = useState('bulan')   // 'bulan' | 'rentang'
  const [bulan,      setBulan]     = useState('')
  const [tglDari,    setTglDari]   = useState('')
  const [tglSampai,  setTglSampai] = useState('')
  const [kelompok,   setKelompok]  = useState('')

  const buildParams = useCallback(() => {
    const params: Rec = { blok }
    if (kelompok) params.kelompok = kelompok
    if (belumLhp) params.belum_lhp = '1'
    if (belumBuku) params.belum_buku_ukur = '1'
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
  }, [blok, mode, bulan, tglDari, tglSampai, kelompok, belumLhp, belumBuku])

  const load = useCallback(() => {
    setLoading(true)
    api.get('/pengukuran/rekap', { params: buildParams() })
      .then(r => setRekap(r.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [buildParams])

  useEffect(() => { load() }, [load])

  const handleReset = () => {
    setBulan(''); setTglDari(''); setTglSampai(''); setKelompok(''); setBlok(''); setBelumLhp(false); setBelumBuku(false)
  }

  const hasFilter = bulan || tglDari || tglSampai || kelompok || blok || belumLhp || belumBuku
  const s = rekap?.summary

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4 space-y-3">
        {/* Mode toggle */}
        <div className="flex items-center gap-3 flex-wrap">
          <select className="input w-auto text-sm" value={blok} onChange={e => setBlok(e.target.value)}>
            <option value="">Semua blok RKT</option>
            {blokOpts.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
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
          <label className="flex items-center gap-1.5 text-xs cursor-pointer">
            <input type="checkbox" checked={belumLhp} onChange={() => setBelumLhp(v => !v)}/> Belum LHP
          </label>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer">
            <input type="checkbox" checked={belumBuku} onChange={() => setBelumBuku(v => !v)}/> Belum Buku Ukur
          </label>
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
          <Spinner size={32} className="ld-tengah mb-2" />
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
        </div>
      ) : !rekap ? null : (<>
      {/* Summary KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { l:'Total Batang',  v:fmt(s?.total_batang),       icon:TreePine,  c:'var(--c-accent)' },
          { l:'Total Volume',  v:fmtV(s?.total_volume)+' m³',icon:BarChart2, c:'var(--c-blue)' },
          { l:'Meranti',       v:fmtV(s?.meranti_volume)+' m³',icon:TrendingUp,c:'var(--t-teal-kuat)' },
          { l:'RC',            v:fmtV(s?.rc_volume)+' m³',   icon:TrendingUp, c:'var(--c-blue)' },
          { l:'Jml Jenis',     v:fmt(s?.jumlah_jenis),       icon:FileText,  c:'var(--c-warn)' },
        ].map(({ l,v,icon:Icon,c }) => (
          <div key={l} className="card p-3 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ background:`color-mix(in srgb, ${c} 9%, transparent)`, color:c }}>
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
              const totalB = rows.reduce((a: number,r: Rec)=>a+Number(r.batang),0)
              return (<>
                {rows.map((r: Rec,i: number) => (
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
                  <td className="num font-mono font-bold">{fmtV(rows.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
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
                const totalB = rekap.kel_diam.reduce((a: number,r: Rec) => a+Number(r.batang),0)
                const RENTANG: Record<string, string> = {
                  '10-19 cm':'10-19 cm','20-29 cm':'20-29 cm',
                  '30-39 cm':'30-39 cm','40-49 cm':'40-49 cm',
                  '50-59 cm':'50-59 cm','60 cm Up':'≥ 60 cm',
                }
                return rekap.kel_diam.map((r: Rec) => (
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
                  <td className="num font-mono font-bold">{fmt(rekap.kel_diam.reduce((a: number,r: Rec)=>a+Number(r.batang),0))}</td>
                  <td className="num font-mono font-bold">{fmtV(rekap.kel_diam.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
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
                ) : rekap.per_jenis.map((r: Rec,i: number) => (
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
              {rekap.per_blok.map((r: Rec,i: number) => (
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

      {/* Rekap Per Petak */}
      {rekap.per_petak?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Per Petak
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Blok RKT</th><th>Petak</th>
                  <th className="num">Batang</th><th className="num">Meranti</th><th className="num">RC</th>
                  <th className="num">Jml Jenis</th><th className="num">Volume (m³)</th><th className="num">%</th>
                </tr>
              </thead>
              <tbody>
                {rekap.per_petak.map((r: Rec, i: number) => (
                  <tr key={r.kode_blok + '|' + r.petak + '|' + i}>
                    <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_blok}</td>
                    <td className="font-mono text-xs">{r.petak}</td>
                    <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                    <td className="num font-mono">{fmt(r.meranti_batang)}</td>
                    <td className="num font-mono">{fmt(r.rc_batang)}</td>
                    <td className="num">{r.jenis}</td>
                    <td className="num font-mono">{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs" style={{ color:'var(--c-text2)' }}>
                      {(() => { const t = rekap.per_petak.reduce((a: number, x: Rec) => a + Number(x.volume || 0), 0); return t > 0 ? ((Number(r.volume || 0) / t) * 100).toFixed(1) + '%' : '-' })()}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                  <td className="text-xs uppercase" colSpan={2}>Total</td>
                  <td className="num font-mono">{fmt(rekap.per_petak.reduce((a: number, r: Rec) => a + Number(r.batang || 0), 0))}</td>
                  <td className="num font-mono">{fmt(rekap.per_petak.reduce((a: number, r: Rec) => a + Number(r.meranti_batang || 0), 0))}</td>
                  <td className="num font-mono">{fmt(rekap.per_petak.reduce((a: number, r: Rec) => a + Number(r.rc_batang || 0), 0))}</td>
                  <td></td>
                  <td className="num font-mono">{fmtV(rekap.per_petak.reduce((a: number, r: Rec) => a + Number(r.volume || 0), 0))}</td>
                  <td className="num font-mono">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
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
                  const totalB = rows.reduce((a: number,r: Rec) => a + Number(r.batang), 0)
                  return (<>
                    {rows.map((r: Rec,i: number) => (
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
                      <td className="num font-mono font-bold">{fmtV(rows.reduce((a: number,r: Rec) => a + Number(r.volume), 0))}</td>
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
                  const totalB = rows.reduce((a: number,r: Rec) => a + Number(r.batang), 0)
                  return (<>
                    {rows.map((r: Rec,i: number) => (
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
                      <td className="num font-mono font-bold">{fmtV(rows.reduce((a: number,r: Rec) => a + Number(r.volume), 0))}</td>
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
    const lbl = fmtBulanPanjang(d)
    opts.push({ val, lbl })
  }
  return opts
}

// ══════════════════════════════════════════════════════════
// BUKU UKUR TAB
// ══════════════════════════════════════════════════════════
function BukuUkurPanel({ canEdit }: { canEdit?: boolean }) {
  const confirmDialog = useConfirm()

  // ── Lookup multi-ID ──
  const [lookupText,    setLookupText]    = useState('')
  const [lookupResults, setLookupResults] = useState<Rec | null>(null)
  const [lookupLoading, setLookupLoading] = useState(false)
  const [batchForm,     setBatchForm]     = useState({ no_buku_ukur: '', tanggal: '' })
  const [addingBatch,   setAddingBatch]   = useState(false)

  // ── CRUD list ──
  const [rows,    setRows]    = useState<Rec[]>([])
  const [total,   setTotal]   = useState(0)
  const [page,    setPage]    = useState(1)
  const [pages,   setPages]   = useState(1)
  const [loading, setLoading] = useState(false)
  const [rekap,   setRekap]   = useState<Rec | null>(null)
  const [rekapNo, setRekapNo] = useState<Rec[]>([])
  const [filters, setFilters] = useState({ q: '', status: '', bulan: '', per_page: 50 })
  const [inputQ,  setInputQ]  = useState('')
  const [form,    setForm]    = useState<Rec | null>(null)
  const [editRow, setEditRow] = useState<Rec | null>(null)
  const [saving,  setSaving]  = useState(false)

  const emptyForm = { id_batang: '', no_buku_ukur: '', tanggal: '', keterangan: '' }

  const load = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const apiParams: Rec = { page: pg, ...filters }
      if (filters.bulan) {
        const [y, m] = filters.bulan.split('-')
        const lastDay = new Date(Number(y), Number(m), 0).getDate()
        apiParams.tgl_dari   = `${filters.bulan}-01`
        apiParams.tgl_sampai = `${filters.bulan}-${String(lastDay).padStart(2,'0')}`
        delete apiParams.bulan
      }
      const [r1, r2, r3] = await Promise.all([
        api.get('/pengukuran/buku-ukur', { params: apiParams }),
        api.get('/pengukuran/buku-ukur/rekap'),
        api.get('/pengukuran/buku-ukur/rekap-no'),
      ])
      setRows(r1.data.data); setTotal(r1.data.total)
      setPages(r1.data.total_pages); setRekap(r2.data); setRekapNo(r3.data || [])
    } catch {} finally { setLoading(false) }
  }, [page, filters])

  useEffect(() => { load() }, [load])

  const applySearch = (e: FormEvent) => { e.preventDefault(); setFilters(f => ({ ...f, q: inputQ })); setPage(1) }
  const resetFilter = () => { setFilters({ q: '', status: '', bulan: '', per_page: 50 }); setInputQ(''); setPage(1) }

  const doLookup = async () => {
    const ids = lookupText.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)
    if (!ids.length) { toast.error('Masukkan minimal 1 ID Batang'); return }
    setLookupLoading(true)
    try {
      const { data } = await api.post('/pengukuran/buku-ukur/lookup', { ids })
      setLookupResults(data)
    } catch (err) {
      tampilGalat(err, 'Gagal mencari data')
    } finally { setLookupLoading(false) }
  }

  const doAddBatch = async () => {
    const foundIds = (lookupResults || []).filter((r: Rec) => r.ditemukan).map((r: Rec) => r.data.id_kayu)
    if (!foundIds.length) { toast.error('Tidak ada batang yang ditemukan'); return }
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
      tampilGalat(err, 'Gagal menambahkan batch')
    } finally { setAddingBatch(false) }
  }

  const addFromLookup = (item: any) => {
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
      tampilGalat(err, 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id: string) => {
    if (!await confirmDialog({ title: 'Hapus Buku Ukur', message: 'Hapus data ini?', confirmText: 'Ya, Hapus' })) return
    await api.delete(`/pengukuran/buku-ukur/${id}`)
    toast.success('Data dihapus')
    load()
  }

  const StatusBadge = ({ v }: { v: any }) => v === 'sudah_lhp'
    ? <span className="badge badge-teal text-xs">Sudah LHP</span>
    : <span className="badge text-xs" style={{ background: 'var(--t-oranye-bg)', color: 'var(--t-kuning-tx)', border: '1px solid var(--t-kuning-garis2)' }}>Belum LHP</span>

  const LookupBadge = ({ ditemukan }: { ditemukan: any }) => ditemukan
    ? <span className="badge badge-teal text-xs"><CheckCircle2 size={10}/> Ditemukan</span>
    : <span className="badge text-xs" style={{ background: 'var(--t-merah-bg)', color: 'var(--c-danger)', border: '1px solid var(--t-merah-garis)' }}><XCircle size={10}/> Tidak Ditemukan</span>

  return (
    <div className="space-y-4">
      {loading && <div className="ld-bar" />}
      {loading && !rekap && (
        <div className="card p-3 flex items-center gap-2 text-xs" style={{ color: 'var(--c-text2)' }}>
          <Spinner size={14} /> Memuat Buku Ukur…
        </div>
      )}
      {/* ── Info kualitas data & cakupan terhadap LHP ── */}
      {rekap && (rekap.total_lhp != null) && (
        <div className="card p-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs" style={{ color: 'var(--c-text2)' }}>
          <span>Cakupan Buku Ukur: <b style={{ color: 'var(--c-text)' }}>{rekap.total}</b> dari <b style={{ color: 'var(--c-text)' }}>{rekap.total_lhp}</b> batang LHP
            {rekap.total_lhp ? ` (${Math.round(rekap.total / rekap.total_lhp * 100)}%)` : ''}</span>
          <span>Sisa belum masuk buku ukur: <b style={{ color: 'var(--c-warn)' }}>{Math.max(0, (rekap.total_lhp || 0) - (rekap.total || 0))}</b> batang</span>
          {rekap.duplikat > 0 && (
            <span style={{ color: 'var(--t-oranye-tx2)' }}>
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
            { l: 'Sudah LHP',       v: rekap.sudah_lhp,   c: 'var(--c-success)' },
            { l: 'Belum LHP',       v: rekap.belum_lhp,   c: 'var(--c-warn)' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background:`color-mix(in srgb, ${c} 9%, transparent)`, color: c }}>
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

      {/* ── Rekap per No. Buku Ukur (klik baris = saring daftar) ── */}
      {rekapNo.length > 0 && (
        <TabelAtribut
          judul="Rekap per No. Buku Ukur (klik ganda untuk menyaring daftar)"
          kolom={[
            { kunci: 'no_buku_ukur', label: 'No. Buku Ukur', lebar: 300,
              render: (r: Rec) => <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{r.no_buku_ukur}</span> },
            { kunci: 'tanggal_awal', label: 'Tanggal', lebar: 170,
              nilai: (r: Rec) => r.tanggal_awal === r.tanggal_akhir ? (r.tanggal_awal || '-') : `${r.tanggal_awal || '…'} s/d ${r.tanggal_akhir || '…'}` },
            { kunci: 'batang', label: 'Batang', lebar: 75, num: true, nilai: (r: Rec) => Number(r.batang) || 0, format: fmt, jumlah: true },
            { kunci: 'sudah_lhp', label: 'Sudah LHP', lebar: 85, num: true, nilai: (r: Rec) => Number(r.sudah_lhp) || 0, format: fmt, jumlah: true },
            { kunci: 'belum_lhp', label: 'Belum LHP', lebar: 85, num: true, nilai: (r: Rec) => Number(r.belum_lhp) || 0, format: fmt, jumlah: true },
            { kunci: 'volume_meranti', label: 'Vol. Meranti (m³)', lebar: 115, num: true, nilai: (r: Rec) => Number(r.volume_meranti) || 0, format: fmtV, jumlah: true },
            { kunci: 'volume_rc', label: 'Vol. RC (m³)', lebar: 100, num: true, nilai: (r: Rec) => Number(r.volume_rc) || 0, format: fmtV, jumlah: true },
            { kunci: 'volume', label: 'Volume (m³)', lebar: 100, num: true, nilai: (r: Rec) => Number(r.volume) || 0, format: fmtV, jumlah: true },
          ]}
          baris={rekapNo} kunciBaris="no_buku_ukur"
          onKlikGanda={(r: Rec) => { setInputQ(r.no_buku_ukur); setFilters(f => ({ ...f, q: r.no_buku_ukur })); setPage(1) }}
        />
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
                {lookupResults.map((item: Rec, i: number) => (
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
                          : <span className="badge text-xs" style={{ background: 'var(--t-oranye-bg)', color: 'var(--t-kuning-tx)', border: '1px solid var(--t-kuning-garis2)' }}>Belum LHP</span>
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
              <span style={{ color: 'var(--c-success)' }}>Ditemukan: {lookupResults.filter((r: Rec) => r.ditemukan).length}</span>
              <span style={{ color: 'var(--c-danger)' }}>Tidak Ditemukan: {lookupResults.filter((r: Rec) => !r.ditemukan).length}</span>
            </div>
          </div>

          {/* Panel Tambah Semua */}
          {canEdit && lookupResults.some((r: Rec) => r.ditemukan) && (
            <div className="rounded-xl p-4 space-y-3 mt-1"
              style={{ background:'var(--c-accent3)', border:'2px solid var(--c-accent)' }}>
              <div className="font-bold text-sm flex items-center gap-1.5" style={{ color:'var(--c-accent)' }}>
                <Plus size={14}/>
                Tambah Semua yang Ditemukan ({lookupResults.filter((r: Rec) => r.ditemukan).length} batang)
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
                    : <><Plus size={12}/> Tambah Semua ({lookupResults.filter((r: Rec) => r.ditemukan).length})</>}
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
                  <Spinner size={26} className="ld-tengah mb-2" />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canEdit ? 6 : 5} className="text-center py-12">
                  <BookOpen size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada data Buku Ukur</div>
                </td></tr>
              ) : rows.map(r => (
                editRow && editRow.id === r.id ? (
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
                        <button aria-label="Simpan" title="Simpan" onClick={doSave} disabled={saving} className="btn btn-primary btn-sm px-2">
                          <Save size={11}/>
                        </button>
                        <button aria-label="Batal" title="Batal" onClick={() => setEditRow(null)} className="btn btn-secondary btn-sm px-2">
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
                          <button aria-label="Ubah" title="Ubah" onClick={() => setEditRow({ ...r })} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-accent)' }}>
                            <Edit2 size={12}/>
                          </button>
                          <button aria-label="Hapus" title="Hapus" onClick={() => doDelete(r.id)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-danger)' }}>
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
            <button aria-label="Halaman sebelumnya" title="Halaman sebelumnya" className="page-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              let p = pages <= 7 ? i + 1 : page <= 4 ? i + 1 : page >= pages - 3 ? pages - 6 + i : page - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button aria-label="Halaman berikutnya" title="Halaman berikutnya" className="page-btn" disabled={page >= pages} onClick={() => setPage(p => p + 1)}><ChevronRight size={14}/></button>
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
function StapelMeterPanel({ canEdit }: { canEdit?: boolean }) {
  const confirmDialog = useConfirm()
  const KONVERSI_DEFAULT = 0.63

  const [rows,    setRows]    = useState<Rec[]>([])
  const [total,   setTotal]   = useState(0)
  const [page,    setPage]    = useState(1)
  const [pages,   setPages]   = useState(1)
  const [loading, setLoading] = useState(false)
  const [rekap,   setRekap]   = useState<Rec | null>(null)
  const [q,       setQ]       = useState('')
  const [inputQ,  setInputQ]  = useState('')
  const [form,    setForm]    = useState<Partial<StapelMeter> | null>(null)   // null = tutup, {} = tambah, {id,...} = edit
  const [saving,  setSaving]  = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadResult, setUploadResult] = useState<Rec | null>(null)
  const [uploading, setUploading] = useState(false)

  const emptyForm = {
    tanggal: tglLokal(),
    jenis: '', panjang: '', lebar: '', tinggi: '',
    konversi: KONVERSI_DEFAULT, keterangan: ''
  }

  const calcVolume = (f: any) => {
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

  const applySearch = (e: FormEvent) => { e.preventDefault(); setQ(inputQ); setPage(1) }

  const doSave = async () => {
    const d = form
    if (!d) return
    if (!d.tanggal || !d.jenis) { toast.error('Tanggal & Jenis wajib diisi'); return }
    if (!(parseFloat(String(d.panjang)) > 0) || !(parseFloat(String(d.lebar)) > 0) || !(parseFloat(String(d.tinggi)) > 0)) {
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
      tampilGalat(err, 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id: string) => {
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
      setUploadResult({ ok: false, msg: err.response?.data?.error || 'Unggah gagal' })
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
            { l:'Volume LHP',       v: fmtV(rekap.summary?.total_lhp_volume) + ' m³',       c:'var(--c-warn)' },
            { l:'Volume Terjual',   v: fmtV(rekap.summary?.total_jual_volume) + ' m³',      c:'#22c55e' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background:`color-mix(in srgb, ${c} 9%, transparent)`, color: c }}>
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
          <button aria-label="Cari" title="Cari" type="submit" className="btn btn-secondary btn-sm"><Search size={13}/></button>
        </form>
        {canEdit && <>
          <button onClick={doTemplate} className="btn btn-secondary btn-sm"><Download size={13}/> Template</button>
          <button onClick={() => { setShowUpload(true); setUploadResult(null); setUploadFile(null) }}
            className="btn btn-secondary btn-sm"><Upload size={13}/> Unggah</button>
          <button onClick={() => setForm({ ...emptyForm })} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah
          </button>
        </>}
      </div>

      {/* Upload modal */}
      {showUpload && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
          <div className="w-full max-w-md rounded-2xl overflow-hidden"
            style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
            <div className="flex items-center justify-between px-6 py-4"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
              <div className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Unggah Stapel Meter</div>
              <button aria-label="Tutup" title="Tutup" onClick={() => setShowUpload(false)} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
            </div>
            <div className="p-6 space-y-4">
              <button onClick={doTemplate}
                className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
                style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
                <Download size={20} className="flex-shrink-0"/>
                <div>
                  <div className="font-bold text-sm">Unduh Template Excel (.xlsx)</div>
                  <div className="text-xs opacity-75">Tanggal · Jenis · P×L×T · Konversi</div>
                </div>
              </button>
              {!uploadResult && (
                <div onClick={() => document.getElementById('stapel-upload-input')?.click()}
                  className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-all"
                  style={{ borderColor: uploadFile ? 'var(--c-success)' : 'var(--c-border)', background: uploadFile ? 'var(--c-success-bg)' : 'var(--c-surface2)' }}>
                  <input id="stapel-upload-input" type="file" accept=".xlsx,.xls" className="hidden"
                    onChange={e => { setUploadFile(e.target.files?.[0] ?? null); setUploadResult(null) }}/>
                  {uploadFile
                    ? <><CheckCircle2 size={32} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                        <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{uploadFile.name}</div></>
                    : <><Upload size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                        <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih berkas .xlsx</div></>}
                </div>
              )}
              {uploadResult && (
                <div className="rounded-xl p-4"
                  style={{ background: uploadResult.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                    border:`1px solid ${uploadResult.ok ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}` }}>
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
                  {uploading ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</> : <><Upload size={14}/> Unggah</>}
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
            <button aria-label="Tutup" title="Tutup" onClick={() => setForm(null)} className="p-1 rounded" style={{ color:'var(--c-text2)' }}><X size={15}/></button>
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
              value={form.keterangan ?? ''} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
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
                  <Spinner size={26} className="ld-tengah mb-2" />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canEdit ? 10 : 9} className="text-center py-12">
                  <Layers size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data Stapel Meter</div>
                  {canEdit && <div className="text-xs mt-1" style={{ color:'var(--c-text3)' }}>Klik "Tambah" atau "Unggah" untuk memulai</div>}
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
                        <button aria-label="Ubah" title="Ubah" onClick={() => setForm({ ...r, panjang: String(r.panjang), lebar: String(r.lebar), tinggi: String(r.tinggi), konversi: String(r.konversi) })}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-accent)' }}>
                          <Edit2 size={12}/>
                        </button>
                        <button aria-label="Hapus" title="Hapus" onClick={() => doDelete(r.id)}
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
            <button aria-label="Halaman sebelumnya" title="Halaman sebelumnya" className="page-btn" disabled={page <= 1} onClick={() => { setPage(p => p - 1) }}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              const tp = pages; const pp = page
              let p = tp <= 7 || pp <= 4 ? i + 1 : pp >= tp - 3 ? tp - 6 + i : pp - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button aria-label="Halaman berikutnya" title="Halaman berikutnya" className="page-btn" disabled={page >= pages} onClick={() => { setPage(p => p + 1) }}><ChevronRight size={14}/></button>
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
              {(rekap?.per_jenis || []).map((r: Rec, i: number) => (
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


// Edit data ukur (superadmin). Volume, vol GR & kelas diameter dihitung ulang server, dan batang
// LHP hasil pengukuran ini ikut diperbarui.
const KOLOM_UKUR: [keyof Pengukuran, string, string?][] = [
  ['id_kayu', 'ID Batang'], ['id_barcode', 'ID Barcode'], ['tanggal_pengukuran', 'Tanggal pengukuran', 'date'], ['kode_blok', 'Blok'],
  ['petak', 'Petak'], ['no_pohon', 'No. Pohon'], ['jenis', 'Jenis'], ['kelompok_jenis', 'Kelompok jenis'],
  ['panjang_m', 'Panjang (m)', 'number'], ['diameter_pangkal_cm', 'Diameter pangkal (cm)', 'number'],
  ['diameter_ujung_cm', 'Diameter ujung (cm)', 'number'], ['diameter_rata_cm', 'Diameter rata (cm)', 'number'],
  ['pct_gr', '% GR', 'number'], ['kontraktor', 'Kontraktor'], ['keterangan', 'Keterangan'],
]

function ModalEditPengukuran({ row, onClose, onSuccess }: { row: Pengukuran; onClose: () => void; onSuccess: () => void }) {
  const awal = Object.fromEntries(KOLOM_UKUR.map(([k, , t]) => {
    const v = row[k] == null ? '' : String(row[k])
    return [k, t === 'date' ? v.slice(0, 10) : v]
  }))
  const [form, setForm] = useState<Record<string, string>>(awal)
  const [simpan, setSimpan] = useState(false)

  async function kirim(e: FormEvent) {
    e.preventDefault()
    const ubah = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== awal[k]).map(([k, v]) => [k, v === '' ? null : v]))
    if (!Object.keys(ubah).length) { onClose(); return }
    setSimpan(true)
    try {
      const { data } = await api.put(`/pengukuran/${row.id}`, ubah)
      toast.success(data?.lhp_diperbarui ? `Pengukuran & batang LHP ${row.id_lhp_kayu || ''} diperbarui` : 'Pengukuran diperbarui')
      onSuccess(); onClose()
    } catch { /* toast galat dari api.ts */ } finally { setSimpan(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <form onSubmit={kirim} className="w-full max-w-2xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Edit Pengukuran {row.id_kayu}</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              Volume dihitung ulang otomatis{row.id_lhp_kayu ? ` · batang LHP ${row.id_lhp_kayu} ikut diperbarui` : ''}
            </p>
          </div>
          <button aria-label="Tutup" title="Tutup" type="button" onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>
        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65vh] overflow-y-auto">
          {KOLOM_UKUR.map(([k, label, tipe]) => (
            <label key={k} className="text-xs space-y-1" style={{ color:'var(--c-text2)' }}>
              <span>{label}</span>
              <input className="input w-full" value={form[k]} type={tipe || 'text'} step={tipe === 'number' ? 'any' : undefined}
                onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))}/>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button type="button" onClick={onClose} className="btn btn-secondary">Batal</button>
          <button type="submit" disabled={simpan} className="btn btn-primary">
            {simpan ? <RefreshCw size={14} className="animate-spin"/> : <Save size={14}/>} Simpan
          </button>
        </div>
      </form>
    </div>
  )
}

export default function PengukuranPage() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [tab, setTab]         = useTabUrl('data', ['data','rekap','buku_ukur','stapel'])   // 'data' | 'rekap' | 'buku_ukur' | 'stapel', tersimpan di ?tab=
  const [data, setData]       = useState<Pengukuran[]>([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal]     = useState(0)
  const [page, setPage]       = useState(1)
  const [pages, setPages]     = useState(1)
  const [showUpload,    setShowUpload]    = useState(false)
  const [showHapusPanel, setShowHapusPanel] = useState(false)
  // ?belum_lhp=1 (dari lonceng notifikasi) langsung menyaring batang yang belum masuk LHP
  const [filters, setFilters] = useState(() => ({ q:'', blok:'', kelompok:'', kel_diam:'', kontraktor:'', tpn:'', sortimen:'', tgl_dari:'', tgl_sampai: new URLSearchParams(window.location.search).get('tgl_sampai') || '', belum_buku_ukur:'', belum_lhp: new URLSearchParams(window.location.search).get('belum_lhp') === '1' ? '1' : '', per_page:50 }))
  // tautan lonceng diklik saat halaman ini sudah terbuka: komponen tidak dipasang ulang, baca lagi URL-nya
  const [urlParams] = useSearchParams()
  const urlBelumLhp = urlParams.get('belum_lhp'), urlTglSampai = urlParams.get('tgl_sampai')
  useEffect(() => {
    if (urlBelumLhp !== '1') return
    setFilters(f => ({ ...f, belum_lhp: '1', tgl_sampai: urlTglSampai || f.tgl_sampai }))
    setPage(1)
  }, [urlBelumLhp, urlTglSampai])
  const [quickTahun, setQuickTahun] = useState('')
  const [quickBulan, setQuickBulan] = useState('')
  const [opts, setOpts]             = useState<{ blok: string[]; kontraktor: string[]; tahun: string[]; tpn: Rec[] }>({ blok: [], kontraktor: [], tahun: [], tpn: [] })
  const [setTpnRow, setSetTpnRow]   = useState<Rec | null>(null)   // baris yang sedang diatur TPn-nya
  const [riwayatRow, setRiwayatRow] = useState<Rec | null>(null)   // baris yang riwayatnya dibuka
  const [editRow, setEditRow]       = useState<Pengukuran | null>(null)

  useEffect(() => {
    api.get('/pengukuran/options').then(r => setOpts(r.data)).catch(() => {})
  }, [])

  const BULAN_OPTS = [
    ['01','Januari'],['02','Februari'],['03','Maret'],['04','April'],
    ['05','Mei'],['06','Juni'],['07','Juli'],['08','Agustus'],
    ['09','September'],['10','Oktober'],['11','November'],['12','Desember'],
  ]

  const applyQuickDate = (tahun: any, bulan: any) => {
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
      const { data: res } = await api.get<DaftarDatar<Pengukuran>>('/pengukuran', { params: { page: pg, ...filters } })
      setData(res.data); setTotal(res.total); setPages(res.total_pages ?? 1)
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
    hasRole('operator') && { label: 'Data',
      utama: { ikon: Upload, teks: 'Unggah\npengukuran', aksi: () => setShowUpload(true) },
      kecil: [
        { ikon: Trash2, teks: showHapusPanel ? 'Tutup panel hapus' : 'Hapus data',
          aksi: () => { setShowHapusPanel(p => !p); setTab('data') } },
      ] },
    { label: 'Cetak & Ekspor',
      render: <TombolPratinjau target={() => `/api/pengukuran/export?${qsFilter(filters)}`}/> },
  ], [tab, page, hasRole, showHapusPanel, filters])

  // panel hanya untuk tab Data: Rekap, Buku Ukur & Stapel punya penyaringnya sendiri
  const setF = (k: string) => (v: string) => { setFilters(f => ({ ...f, [k]: v })); setPage(1) }
  const setTgl = (k: 'tgl_dari' | 'tgl_sampai') => (v: string) => { setQuickTahun(''); setQuickBulan(''); setF(k)(v) }
  const nAktif = [filters.q, filters.blok, filters.tpn, filters.kelompok, filters.sortimen, filters.kel_diam, filters.kontraktor,
    filters.belum_buku_ukur, filters.belum_lhp, filters.tgl_dari || filters.tgl_sampai].filter(Boolean).length
  // panel hanya untuk tab Data: Rekap, Buku Ukur & Stapel punya penyaringnya sendiri
  usePanelSamping(tab === 'data' ? (
    <>
      <GrupPanel label="Pencarian" aktif={filters.q ? 1 : 0}>
        <KotakCari value={filters.q} onCari={setF('q')} placeholder="ID, jenis, petak, blok…" />
      </GrupPanel>
      <GrupPanel label="Periode" aktif={(filters.tgl_dari || filters.tgl_sampai) ? 1 : 0}>
        <PilihSaring label="Tahun ukur" semua="Semua tahun" value={quickTahun} opsi={opts.tahun || []}
          onChange={t => { setQuickTahun(t); setQuickBulan(''); applyQuickDate(t, '') }} />
        {quickTahun && (
          <PilihSaring label="Bulan" semua="Semua bulan" value={quickBulan} opsi={BULAN_OPTS.map(([value, label]) => ({ value, label }))}
            onChange={b => { setQuickBulan(b); applyQuickDate(quickTahun, b) }} />
        )}
        <RentangTanggal dari={filters.tgl_dari} sampai={filters.tgl_sampai} onDari={setTgl('tgl_dari')} onSampai={setTgl('tgl_sampai')} />
      </GrupPanel>
      <GrupPanel label="Lokasi" aktif={[filters.blok, filters.tpn].filter(Boolean).length}>
        <PilihSaring label="Blok" semua="Semua blok" value={filters.blok} onChange={setF('blok')} opsi={opts.blok || []} />
        <PilihSaring label="TPn" semua="Semua TPn" value={filters.tpn} onChange={setF('tpn')}
          opsi={[{ value: '-', label: 'TPn belum diisi' },
            ...(opts.tpn || []).map(t => ({ value: t.kode_tpn, label: `${t.kode_tpn}${t.nama_tpn ? ` — ${t.nama_tpn}` : ''}` }))]} />
      </GrupPanel>
      <GrupPanel label="Kayu" aktif={[filters.kelompok, filters.sortimen, filters.kel_diam].filter(Boolean).length}>
        <PilihSaring label="Kelompok" semua="Semua kelompok" value={filters.kelompok} onChange={setF('kelompok')} opsi={OPSI_KELOMPOK} />
        <PilihSaring label="Sortimen" semua="Semua sortimen" value={filters.sortimen} onChange={setF('sortimen')} opsi={OPSI_SORTIMEN} />
        <PilihSaring label="Kelas diameter" semua="Semua kelas diameter" value={filters.kel_diam} onChange={setF('kel_diam')} opsi={OPSI_KELAS_DIAMETER} />
      </GrupPanel>
      <GrupPanel label="Status" aktif={[filters.kontraktor, filters.belum_buku_ukur, filters.belum_lhp].filter(Boolean).length}>
        <PilihSaring label="Kontraktor" semua="Semua kontraktor" value={filters.kontraktor} onChange={setF('kontraktor')} opsi={opts.kontraktor || []} />
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color:'var(--c-text2)' }}>
          <input type="checkbox" checked={!!filters.belum_buku_ukur} onChange={() => setF('belum_buku_ukur')(filters.belum_buku_ukur ? '' : '1')}/>
          Belum buku ukur
        </label>
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color:'var(--c-text2)' }}>
          <input type="checkbox" checked={!!filters.belum_lhp} onChange={() => setF('belum_lhp')(filters.belum_lhp ? '' : '1')}/>
          Belum LHP
        </label>
      </GrupPanel>
      <TombolBersihkan onClick={resetFilter} aktif={nAktif} />
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Baris" nilai={fmt(total)} tebal />
        <RingkasPanel label="Halaman" nilai={`${page} / ${pages}`} />
      </GrupPanel>
    </>
  ) : null,
    [tab, filters, opts, total, page, pages, quickTahun, quickBulan])

  useStatusHalaman(`${fmt(total)} baris · halaman ${page} dari ${pages}`, [total, page, pages])

  function resetFilter() {
    setFilters({q:'',blok:'',kelompok:'',kel_diam:'',sortimen:'',kontraktor:'',tpn:'',tgl_dari:'',tgl_sampai:'',belum_buku_ukur:'',belum_lhp:'',per_page:50})
    setQuickTahun(''); setQuickBulan(''); setPage(1)
  }
  async function doDelete(id: string) {
    if (!await confirmDialog({ title: 'Hapus Data', message: 'Hapus data ini?', confirmText: 'Ya, Hapus' })) return
    await api.delete(`/pengukuran/${id}`)
    fetchData()
  }

  // querystring dari filter aktif - dipakai tombol unduh maupun pratinjau
  function qsFilter(f: any) {
    return new URLSearchParams(
      Object.entries(f || {}).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => [k, String(v)]))
  }

  const kolom: (Kolom<Pengukuran> | false)[] = [
    { kunci: 'id_kayu', label: 'ID Batang', lebar: 135, sorot: 'batang',
      render: (r: any) => <span className="font-mono font-bold" style={{ color:'var(--c-accent)' }}>{r.id_kayu}</span> },
    { kunci: 'tanggal_pengukuran', label: 'Tanggal Ukur', lebar: 110 },
    { kunci: 'kode_blok', label: 'Blok RKT', lebar: 180 },
    { kunci: 'petak', label: 'Petak', lebar: 70 },
    { kunci: 'kode_tpn', label: 'TPn', lebar: 75,
      render: (r: any) => r.kode_tpn ? <span className="badge badge-teal">{r.kode_tpn}</span> : '' },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'kelompok_jenis', label: 'Kelompok', lebar: 85, render: (r: any) => <BadgeKelompok val={r.kelompok_jenis}/> },
    { kunci: 'id_barcode', label: 'ID Barcode', lebar: 235 },
    { kunci: 'no_pohon', label: 'No Pohon', lebar: 80, num: true },
    { kunci: 'panjang_m', label: 'Panjang', lebar: 75, num: true, format: fmtD },
    { kunci: 'diameter_pangkal_cm', label: 'D.Pangkal', lebar: 85, num: true, format: fmtD },
    { kunci: 'diameter_ujung_cm', label: 'D.Ujung', lebar: 78, num: true, format: fmtD },
    { kunci: 'diameter_rata_cm', label: 'D.Rata', lebar: 75, num: true, format: fmtD },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 95, num: true, nilai: (r: any) => Number(r.volume_m3) || 0,
      format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'kelompok_diameter', label: 'Kel. Diameter', lebar: 100, render: (r: any) => <BadgeKelDiam val={r.kelompok_diameter}/> },
    { kunci: 'gr', label: 'GR m³', lebar: 70, num: true, format: (v: any) => v != null ? fmtV(v) : '' },
    { kunci: 'pct_gr', label: '% GR', lebar: 60, num: true, format: (v: any) => v != null ? fmtD(v) + '%' : '' },
    { kunci: 'vol_gr', label: 'Vol GR', lebar: 75, num: true, nilai: (r: any) => r.vol_gr != null ? Number(r.vol_gr) : null,
      format: (v: any) => v != null ? fmtV(v) : '', jumlah: true, labelJumlah: 'Vol GR' },
    { kunci: 'keterangan', label: 'Ket.', lebar: 140 },
    hasRole('operator') && { kunci: 'aksi', label: 'Aksi', lebar: 95, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => setRiwayatRow(r)} title="Riwayat perubahan" className="ta-alat"><History size={12}/></button>
          {hasRole('superadmin') && (
            <button onClick={() => setEditRow(r)} title="Edit data ukur" className="ta-alat"><Edit2 size={12}/></button>
          )}
          <button onClick={() => setSetTpnRow(r)} title="Setel TPn" className="ta-alat"><MapPin size={12}/></button>
          <button onClick={() => doDelete(r.id)} title="Hapus" className="ta-alat" style={{ color:'var(--c-danger)' }}><Trash2 size={12}/></button>
        </span>) },
  ]

  const volHal = data.reduce((a, r) => a + (Number(r.volume_m3) || 0), 0)

  return (
    <div className="page-enter space-y-3">
      <KpiStrip memuat={loading} items={[
        { label: 'Total Pengukuran', ikon: Ruler, warna: 'var(--c-accent2)', nilai: fmt(total), sub: 'sesuai penyaring' },
        { label: 'Volume (halaman ini)', nilai: `${fmtV(volHal)} m³`, sub: `${data.length} batang tampil` },
        { label: 'Halaman', nilai: `${page} / ${pages}` },
      ]} />
      {showUpload && (
        <UploadModal
          onClose={() => setShowUpload(false)}
          onSuccess={() => { setTab('rekap'); setPage(1); fetchData(1) }}
        />
      )}

      {/* ── TAB REKAP ── */}
      {tab === 'rekap' && <RekapPanel blokFilter={filters.blok} blokOpts={opts.blok || []}
        belumLhpAwal={!!filters.belum_lhp} belumBukuAwal={!!filters.belum_buku_ukur} />}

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

          <TabelAtribut
            chip={[
              { label: 'Cari', nilai: filters.q, hapus: () => setF('q')('') },
              { label: 'Blok', nilai: filters.blok, hapus: () => { setFilters(f => ({ ...f, blok: '' })); setPage(1) } },
              { label: 'Sortimen', nilai: filters.sortimen, hapus: () => setF('sortimen')('') },
              { label: 'Kelompok', nilai: filters.kelompok && labelOpsi(OPSI_KELOMPOK, filters.kelompok), hapus: () => { setFilters(f => ({ ...f, kelompok: '' })); setPage(1) } },
              { label: 'Kelas diameter', nilai: filters.kel_diam, hapus: () => { setFilters(f => ({ ...f, kel_diam: '' })); setPage(1) } },
              { label: 'Kontraktor', nilai: filters.kontraktor, hapus: () => { setFilters(f => ({ ...f, kontraktor: '' })); setPage(1) } },
              { label: 'TPn', nilai: filters.tpn === '-' ? 'belum diisi' : filters.tpn, hapus: () => { setFilters(f => ({ ...f, tpn: '' })); setPage(1) } },
              { label: 'Belum buku ukur', nilai: filters.belum_buku_ukur && 'ya', hapus: () => { setFilters(f => ({ ...f, belum_buku_ukur: '' })); setPage(1) } },
              { label: 'Belum LHP', nilai: filters.belum_lhp && 'ya', hapus: () => { setFilters(f => ({ ...f, belum_lhp: '' })); setPage(1) } },
              { label: 'Tanggal ukur', nilai: (filters.tgl_dari || filters.tgl_sampai) && `${filters.tgl_dari || '…'} s/d ${filters.tgl_sampai || '…'}`,
                hapus: () => { setFilters(f => ({ ...f, tgl_dari: '', tgl_sampai: '' })); setQuickTahun(''); setQuickBulan(''); setPage(1) } },
            ]} bersihkan={resetFilter}
           
            judul="Data pengukuran"
            kolom={kolom} baris={data} kunciBaris="id"
            memuat={loading} kosong="Belum ada data pengukuran"
            nomorAwal={(page - 1) * filters.per_page}
            kaki={<Halaman hal={page} jumlahHal={pages} total={total} onHal={setPage}
                    perHal={filters.per_page} onPerHal={n => { setFilters(f=>({...f,per_page:n})); setPage(1) }} />}
          />

            {editRow && (
              <ModalEditPengukuran row={editRow} onClose={() => setEditRow(null)} onSuccess={() => fetchData(page)}/>
            )}

            {riwayatRow && (
              <HistoryModal tabel="t_lhc_pengukuran" recordId={riwayatRow.id}
                label={riwayatRow.id_kayu} onClose={() => setRiwayatRow(null)}/>
            )}

            {setTpnRow && (
              <ModalSetTpn row={setTpnRow} daftar={opts.tpn || []}
                onClose={() => setSetTpnRow(null)}
                onSaved={() => { setSetTpnRow(null); fetchData(page) }}/>
            )}

        </>
      )}
    </div>
  )
}


/** Setel TPn satu baris pengukuran; pilihannya dari master TPn. */
function ModalSetTpn({ row, daftar, onClose, onSaved }: { row: Rec; daftar: any; onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any }) {
  usePopupTutup(onClose)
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
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'#0b1220cc' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card w-full max-w-md">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{ borderBottom:'1px solid var(--c-border)' }}>
          <b className="font-display text-sm">SETEL TPn</b>
          <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={13}/></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="text-xs" style={{ color:'var(--c-text2)' }}>
            Batang <b>{row.id_kayu}</b> · {row.kode_blok} / {row.petak}
          </div>
          <div>
            <label className="label">TPn</label>
            <select className="input" value={kode} onChange={e => setKode(e.target.value)}>
              <option value="">- Tanpa TPn -</option>
              {daftar.map((t: Rec) => (
                <option key={t.kode_tpn} value={t.kode_tpn}>
                  {t.kode_tpn}{t.nama_tpn ? ` — ${t.nama_tpn}` : ''}
                </option>
              ))}
            </select>
            {!daftar.length && (
              <div className="text-xs mt-1" style={{ color:'var(--c-warn, var(--t-oranye-tx2))' }}>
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

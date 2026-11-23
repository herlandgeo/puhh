import { useState, useEffect, useRef, useCallback, type FormEvent, type DragEvent } from 'react'
import { useTabUrl } from '../hooks/useTabUrl'
import {
  Upload, Download, Search, Trash2, RefreshCw, TreePine,
  BarChart2, CheckCircle2, XCircle, ChevronLeft, ChevronRight,
  X, LayoutGrid, List, FileText, AlertTriangle, MapPin
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import KpiStrip from '../components/KpiStrip'
import KartuRekap, { persen, jumlahKolom } from '../components/KartuRekap'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut, {Halaman, type Kolom } from '../components/TabelAtribut'

// ── Format helpers ───────────────────────────────────────
import { fmtVol as fmtV, fmtNum as fmtN, fmtDiam as fmtD, fmtKoord } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { DaftarDatar, LhcRow } from '../types/entities'
import Spinner from '../components/Spinner'
import { usePopupTutup } from '../hooks/usePopupTutup'
// ── Badges ───────────────────────────────────────────────
const KEL_DIAM_C: Record<string, Rec> = {
  '10-19 cm': {bg:'var(--t-abu-bg)',tx:'var(--t-abu-tx)',bd:'var(--t-abu-garis)'},
  '20-29 cm': {bg:'var(--t-kuning-bg2)',tx:'var(--t-kuning-tx)',bd:'var(--t-kuning-garis)'},
  '30-39 cm': {bg:'var(--t-biru-bg)',tx:'var(--t-biru-tx2)',bd:'var(--t-biru-garis)'},
  '40-49 cm': {bg:'var(--t-hijau-bg)',tx:'var(--t-hijau-tx2)',bd:'var(--t-hijau-garis)'},
  '50-59 cm': {bg:'var(--t-oranye-bg2)',tx:'var(--t-oranye-tx3)',bd:'var(--t-oranye-garis2)'},
  '60 cm Up': {bg:'var(--t-fuchsia-bg)',tx:'var(--t-ungu-tx)',bd:'var(--t-ungu-garis)'},
}
const BadgeDiam = ({v}: { v: any }) => {
  const c = KEL_DIAM_C[v]||{bg:'var(--t-abu-bg)',tx:'var(--t-abu-tx)',bd:'var(--t-abu-garis)'}
  return <span className="badge text-xs" style={{background:c.bg,color:c.tx,border:`1px solid ${c.bd}`}}>{v||'-'}</span>
}
const BadgeJenis = ({v}: { v: any }) => v==='Meranti'
  ? <span className="badge badge-teal text-xs">{v}</span>
  : <span className="badge badge-blue text-xs">{v}</span>
const BadgeSortimen = ({v}: { v: any }) => {
  const c = v==='KB'?{bg:'var(--t-hijau-bg)',tx:'var(--t-hijau-tx)'}:v==='KBK'?{bg:'var(--t-kuning-bg)',tx:'var(--t-oranye-tx)'}:v==='KBS'?{bg:'var(--t-hijau-bg3)',tx:'var(--t-hijau-tx4)'}:{bg:'var(--t-abu-bg)',tx:'var(--t-abu-tx)'}
  return <span className="badge text-xs" style={{background:c.bg,color:c.tx}}>{v||'-'}</span>
}

// ══════════════════════════════════════════════════════════
// UPLOAD MODAL - tampilan baru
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
    if (!f.name.toLowerCase().match(/\.(xlsx|xls|csv)$/)) {
      toast.error('File harus .xlsx, .xls, atau .csv'); return
    }
    setFile(f); setResult(null)
  }
  const handleDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files?.[0]) }

  const doTemplate = async () => {
    try {
      const res = await api.get('/lhc/template', {responseType:'blob'})
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_LHC.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch {}
  }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const {data} = await api.post('/lhc/upload', fd, {headers:{'Content-Type':'multipart/form-data'}})
      setResult({ok: data.ok === true, ...data})
    } catch(err) {
      const d = err.response?.data || {}
      setResult({
        ok: false,
        pesan:        d.error || 'Unggah gagal',
        berhasil:     d.berhasil || 0,
        gagal:        d.gagal || 0,
        total_baris:  d.total_baris || 0,
        detail_error: d.detail_error || [],
        detail_db:    d.detail_db || null,
      })
    } finally { setLoading(false) }
  }

  const isOk   = result?.ok === true
  const hasWarn = isOk && (result?.gagal ?? 0) > 0

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(8px)'}}>
      <div className="w-full max-w-lg rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'0 25px 60px rgba(0,0,0,0.25)'}}>

        {/* ── Header ── */}
        <div className="px-6 py-5" style={{background:'linear-gradient(135deg,var(--c-accent),#0fa896)',position:'relative'}}>
          <button onClick={onClose}
            className="absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center"
            style={{background:'rgba(255,255,255,0.2)',color:'#fff'}}>
            <X size={16}/>
          </button>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{background:'rgba(255,255,255,0.2)'}}>
              <Upload size={20} color="#fff"/>
            </div>
            <div>
              <h2 className="font-display font-bold text-lg text-white">Unggah Data LHC</h2>
              <p className="text-xs text-white/70 mt-0.5">Inventarisasi pohon berdiri · Excel (.xlsx) atau CSV</p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Download template */}
          <button onClick={doTemplate}
            className="w-full flex items-center gap-3.5 p-4 rounded-xl text-left transition-all hover:shadow-md"
            style={{background:'var(--c-accent3)',border:'2px dashed var(--c-accent2)'}}>
            <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{background:'var(--c-accent)',color:'#fff'}}>
              <Download size={16}/>
            </div>
            <div>
              <div className="font-bold text-sm" style={{color:'var(--c-accent)'}}>Unduh Template Excel</div>
              <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>
                14 kolom: No.Dokumen · Tanggal · Tahun · Blok · ID Petak · ID Barcode · No.Pohon · Jenis · Diameter · Tinggi · Volume · Faktor E · Koordinat X · Koordinat Y
              </div>
            </div>
          </button>

          {/* Info auto-generate */}
          <div className="rounded-xl p-3.5" style={{background:'var(--t-oranye-bg)',border:'1px solid #fde068'}}>
            <div className="text-xs font-bold mb-2" style={{color:'var(--t-oranye-tx)'}}>⚡ Auto-generate setelah upload:</div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs" style={{color:'#78350f'}}>
              <span>• Kelompok Jenis (Meranti / RC)</span>
              <span>• Volume = ¼πD²T × FE (jika kosong)</span>
              <span>• Kelompok Diameter (10-19 cm - 60 cm Up)</span>
              <span>• Sortimen (KB / KBK / KBS)</span>
            </div>
          </div>

          {/* Drop zone - hanya tampil saat belum ada result */}
          {!result && (
            <div
              onDragOver={e=>{e.preventDefault();setDragging(true)}}
              onDragLeave={()=>setDragging(false)}
              onDrop={handleDrop}
              onClick={()=>inputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-7 text-center cursor-pointer transition-all"
              style={{
                borderColor: dragging?'var(--c-accent)':file?'var(--c-success)':'var(--c-border)',
                background:  dragging?'var(--c-accent3)':file?'var(--t-hijau-bg)':'var(--c-surface2)',
                transform: dragging?'scale(1.01)':'scale(1)',
              }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={e=>handleFile(e.target.files?.[0])}/>
              {file ? (
                <div className="space-y-1">
                  <CheckCircle2 size={32} className="mx-auto" style={{color:'var(--c-success)'}}/>
                  <div className="font-bold text-sm" style={{color:'var(--c-success)'}}>{file.name}</div>
                  <div className="text-xs" style={{color:'var(--c-text2)'}}>
                    {(file.size/1024).toFixed(1)} KB · klik untuk ganti file
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Upload size={32} className="mx-auto" style={{color:'var(--c-text3)'}}/>
                  <div className="font-bold text-sm" style={{color:'var(--c-text)'}}>
                    Drag & drop file Excel atau CSV di sini
                  </div>
                  <div className="text-xs" style={{color:'var(--c-text2)'}}>atau klik untuk pilih file</div>
                </div>
              )}
            </div>
          )}

          {/* ── Hasil upload ── */}
          {result && (
            <div className="rounded-xl overflow-hidden"
              style={{border:`2px solid ${isOk && !hasWarn?'var(--t-hijau-garis)':hasWarn?'var(--t-kuning-garis)':'var(--t-merah-garis)'}`}}>
              {/* Status bar */}
              <div className="px-4 py-3 flex items-center gap-3"
                style={{background: isOk && !hasWarn?'var(--c-success)':hasWarn?'#d97706':'var(--c-danger)'}}>
                {isOk
                  ? <CheckCircle2 size={20} color="#fff"/>
                  : <XCircle      size={20} color="#fff"/>}
                <span className="font-bold text-sm text-white">
                  {result.pesan || (isOk?'Unggah berhasil':'Unggah gagal')}
                </span>
              </div>
              {/* Angka */}
              {result.berhasil != null && (
                <div className="grid grid-cols-3 divide-x" style={{borderTop:'1px solid var(--c-border)'}}>
                  {[
                    {l:'Berhasil', v:result.berhasil??0, c:'var(--c-success)'},
                    {l:'Gagal',    v:result.gagal??0,    c:(result.gagal??0)>0?'var(--c-danger)':'var(--c-text3)'},
                    {l:'Total',    v:result.total_baris??0, c:'var(--c-text2)'},
                  ].map(({l,v,c})=>(
                    <div key={l} className="text-center py-3 px-2" style={{background:'var(--c-surface2)'}}>
                      <div className="font-bold text-2xl font-mono" style={{color:c}}>{v}</div>
                      <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {/* Detail error / duplikat barcode */}
              {result.detail_error?.length > 0 && (
                <div className="p-3 space-y-1.5 max-h-44 overflow-y-auto" style={{background:'var(--c-surface)'}}>
                  <div className="text-xs font-bold" style={{color:'var(--c-danger)'}}>
                    {result.error || `${result.detail_error.length} data bermasalah:`}
                  </div>
                  {result.detail_error.map((e: Rec,i: number)=>(
                    <div key={i} className="flex items-start gap-2 text-xs px-3 py-2 rounded-lg"
                      style={{background:'var(--t-merah-bg)',color:'var(--t-merah-tx2)'}}>
                      <XCircle size={12} className="flex-shrink-0 mt-0.5"/>
                      <div>
                        {e.baris && e.baris!=='-' && <span className="font-bold">Baris {e.baris} </span>}
                        {e.no_pohon && <span>[Pohon {e.no_pohon}] </span>}
                        {e.id_barcode && (
                          <span className="font-mono font-bold" style={{color:'#dc2626'}}>
                            📌 {e.id_barcode} -{' '}
                          </span>
                        )}
                        <span>{(e.error||[]).join(' · ')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {result.detail_db && (
                <div className="px-3 py-2 text-xs font-mono break-all"
                  style={{background:'#fff1f2',color:'#9f1239',borderTop:'1px solid #fca5a5'}}>
                  ⚙ {result.detail_db}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Footer ── */}
        <div className="flex items-center justify-between px-5 py-4"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={()=>{setFile(null);setResult(null)}} className="btn btn-secondary btn-sm"
            style={{display: result?'':'none'}}>
            Unggah Lagi
          </button>
          <div className="flex gap-2 ml-auto">
            <button onClick={onClose} className="btn btn-secondary">Tutup</button>
            {!result && (
              <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
                {loading
                  ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</>
                  : <><Upload size={14}/> Unggah Sekarang</>}
              </button>
            )}
            {result?.ok && (
              <button onClick={()=>{onSuccess();onClose()}} className="btn btn-primary">
                <LayoutGrid size={14}/> Lihat Data
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// HAPUS BLOK MODAL - tampilan baru
// ══════════════════════════════════════════════════════════
function HapusBlokModal({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [blokList, setBlokList] = useState<Rec[]>([])
  const [selected, setSelected] = useState<Rec | null>(null) // object blok terpilih
  const [konfirm,  setKonfirm]  = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [loadList, setLoadList] = useState(true)

  useEffect(() => {
    api.get('/lhc/blok-list')
      .then(r => setBlokList(r.data))
      .catch(()=>{})
      .finally(()=>setLoadList(false))
  }, [])

  const handleSelect = (blok: any) => {
    setSelected(blok === selected ? null : blok)
    setKonfirm(false)
  }

  const doHapus = async () => {
    if (!selected) return
    setLoading(true)
    try {
      const {data} = await api.delete('/lhc/hapus-blok', {data:{kode_blok:selected.kode_blok}})
      onSuccess(data.pesan || `Data blok ${selected.kode_blok} berhasil dihapus`)
      onClose()
    } catch(e) {
    } finally { setLoading(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(8px)'}}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'0 25px 60px rgba(0,0,0,0.25)'}}>

        {/* Header */}
        <div className="px-6 py-5 flex items-center justify-between"
          style={{background:'var(--t-merah-bg)',borderBottom:'2px solid var(--t-merah-garis)'}}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{background:'var(--c-danger)',color:'#fff'}}>
              <Trash2 size={18}/>
            </div>
            <div>
              <h2 className="font-display font-bold text-base" style={{color:'var(--c-danger)'}}>
                Hapus Data per Blok
              </h2>
              <p className="text-xs mt-0.5" style={{color:'var(--t-merah-tx)'}}>
                Data yang dihapus tidak dapat dikembalikan
              </p>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center"
            style={{background:'rgba(239,68,68,0.1)',color:'var(--c-danger)'}}>
            <X size={16}/>
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* List blok */}
          <div>
            <div className="text-xs font-bold uppercase tracking-wide mb-2" style={{color:'var(--c-text2)'}}>
              Pilih Blok yang akan dihapus
            </div>
            {loadList ? (
              <div className="text-center py-6">
                <Spinner size={28} className="ld-tengah" />
              </div>
            ) : blokList.length === 0 ? (
              <div className="text-center py-6 text-sm" style={{color:'var(--c-text2)'}}>
                Tidak ada data LHC
              </div>
            ) : (
              <div className="space-y-2 max-h-52 overflow-y-auto">
                {blokList.map(b => (
                  <button key={b.kode_blok}
                    onClick={() => handleSelect(b)}
                    className="w-full text-left p-3.5 rounded-xl transition-all"
                    style={{
                      background: selected?.kode_blok===b.kode_blok
                        ? 'var(--t-merah-bg)' : 'var(--c-surface2)',
                      border: `2px solid ${selected?.kode_blok===b.kode_blok
                        ? 'var(--c-danger)' : 'var(--c-border)'}`,
                    }}>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-bold text-sm font-mono" style={{
                          color: selected?.kode_blok===b.kode_blok?'var(--c-danger)':'var(--c-text)'
                        }}>
                          {b.kode_blok}
                        </div>
                        <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>
                          {Number(b.pohon).toLocaleString('id-ID')} pohon ·&nbsp;
                          {Number(b.volume).toFixed(2)} m³
                          {b.tgl_awal ? ` · ${b.tgl_awal}` : ''}
                        </div>
                      </div>
                      <div className="w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0"
                        style={{
                          borderColor: selected?.kode_blok===b.kode_blok?'var(--c-danger)':'var(--c-border)',
                          background:  selected?.kode_blok===b.kode_blok?'var(--c-danger)':'transparent',
                        }}>
                        {selected?.kode_blok===b.kode_blok && (
                          <div className="w-2 h-2 rounded-full bg-white"/>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Konfirmasi - muncul saat blok dipilih */}
          {selected && (
            <div className="rounded-xl p-4" style={{background:'var(--t-merah-bg)',border:'1px solid var(--t-merah-garis)'}}>
              <div className="flex items-start gap-2 mb-3">
                <AlertTriangle size={16} style={{color:'var(--c-danger)'}} className="flex-shrink-0 mt-0.5"/>
                <div className="text-sm font-semibold" style={{color:'var(--c-danger)'}}>
                  Akan menghapus <strong>{Number(selected.pohon).toLocaleString('id-ID')} pohon</strong> dari blok{' '}
                  <span className="font-mono">{selected.kode_blok}</span>
                </div>
              </div>
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div
                  onClick={()=>setKonfirm(k=>!k)}
                  className="w-5 h-5 rounded flex items-center justify-center flex-shrink-0 transition-all"
                  style={{
                    background: konfirm?'var(--c-danger)':'#fff',
                    border:`2px solid ${konfirm?'var(--c-danger)':'#fca5a5'}`,
                  }}>
                  {konfirm && <span className="text-white text-xs font-bold">✓</span>}
                </div>
                <span className="text-sm" style={{color:'#7f1d1d'}}>
                  Ya, saya mengerti data ini akan dihapus permanen
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-between items-center px-5 py-4"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={onClose} className="btn btn-secondary">Batal</button>
          <button
            onClick={doHapus}
            disabled={!selected || !konfirm || loading}
            className="btn font-bold px-5 py-2.5 rounded-xl transition-all"
            style={{
              background: selected && konfirm ? 'var(--c-danger)' : '#e5e7eb',
              color:      selected && konfirm ? '#fff' : '#9ca3af',
              cursor:     selected && konfirm ? 'pointer' : 'not-allowed',
            }}>
            {loading
              ? <><RefreshCw size={14} className="animate-spin inline mr-1.5"/> Menghapus…</>
              : <><Trash2 size={14} className="inline mr-1.5"/> Hapus Permanen</>}
          </button>
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// REKAP PANEL
// ══════════════════════════════════════════════════════════

function RekapPanel({ filters }: { filters: { blok: string; kelompok: string; kel_diam: string; sortimen: string; tahun: string } }) {
  const [rekap,   setRekap]   = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [galat,   setGalat]   = useState('')
  // penyaring yang sama dengan daftar LHC; hanya perubahan nilainya yang memicu muat ulang
  const params = { blok: filters.blok, kelompok: filters.kelompok, kel_diam: filters.kel_diam, sortimen: filters.sortimen, tahun: filters.tahun }
  const kunci = JSON.stringify(params)

  useEffect(() => {
    setLoading(true); setGalat('')
    api.get('/lhc/rekap', { params })
      .then(r => setRekap(r.data))
      .catch(() => setGalat('Rekapitulasi gagal dimuat. Coba lagi.'))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kunci])

  if (loading) return (
    <div className="card p-8 text-center">
      <Spinner size={32} className="ld-tengah mb-2" />
      <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Memuat rekapitulasi…</div>
    </div>
  )
  if (galat) return <div className="card p-4 text-sm" style={{ color: 'var(--c-danger, #dc2626)' }}>{galat}</div>
  if (!rekap) return null

  const s = rekap.summary
  const blok = (rekap.per_blok_summary || []) as Rec[]
  const kelompok = (rekap.per_kelompok || []) as Rec[]
  const sortimen = (rekap.per_sortimen || []) as Rec[]
  const jenis = (rekap.per_jenis || []) as Rec[]
  const kelDiam = (rekap.per_kel_diam || []) as Rec[]
  const RENT: Record<string, string> = { '10-19 cm': '10-19', '20-29 cm': '20-29', '30-39 cm': '30-39', '40-49 cm': '40-49', '50-59 cm': '50-59', '60 cm Up': '≥60' }
  const totVolBlok = jumlahKolom(blok, 'volume')
  const totVolKel = jumlahKolom(kelompok, 'volume')
  const totVolDiam = jumlahKolom(kelDiam, 'volume')
  const grupDiam: Record<string, Rec[]> = {}
  for (const r of kelDiam) { if (!grupDiam[r.kelompok_diameter]) grupDiam[r.kelompok_diameter] = []; grupDiam[r.kelompok_diameter].push(r) }
  const grupSort: Record<string, Rec[]> = {}
  for (const r of sortimen) { if (!grupSort[r.sortimen]) grupSort[r.sortimen] = []; grupSort[r.sortimen].push(r) }

  return (
    <div className="space-y-4">
      <KpiStrip items={[
        { label: 'Total volume', nilai: fmtV(s?.total_volume) + ' m³', sub: fmtN(s?.total_pohon) + ' pohon', warna: 'var(--c-accent)' },
        { label: 'Meranti', nilai: fmtV(s?.meranti_volume) + ' m³', sub: fmtN(s?.meranti_pohon) + ' pohon', warna: '#0d9488' },
        { label: 'RC', nilai: fmtV(s?.rc_volume) + ' m³', sub: fmtN(s?.rc_pohon) + ' pohon', warna: '#2563eb' },
        { label: 'Rata-rata diameter', nilai: fmtD(s?.avg_diameter) + ' cm', sub: 'tinggi ' + fmtD(s?.avg_tinggi) + ' m · FE ' + fmtD(s?.avg_fe) },
        { label: 'Cakupan', nilai: fmtN(s?.jumlah_blok) + ' blok', sub: fmtN(s?.jumlah_jenis) + ' jenis' },
      ]} />

      {blok.length > 0 && (
        <KartuRekap judul="Per blok RKT" catatan={fmtN(blok.length) + ' blok'}>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Blok RKT</th>
                  <th className="num">Petak</th>
                  <th className="num">Pohon</th>
                  <th className="num">Meranti</th>
                  <th className="num">RC</th>
                  <th className="num" title="Diameter 10–19 cm">KBK</th>
                  <th className="num" title="Diameter 20–29 cm">KBS</th>
                  <th className="num" title="Diameter 30 cm ke atas">KB</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">%</th>
                </tr>
              </thead>
              <tbody>
                {blok.map(r => (
                  <tr key={r.kode_blok}>
                    <td className="font-mono text-xs font-bold" style={{ color: 'var(--c-accent)' }}>{r.kode_blok}</td>
                    <td className="num font-mono text-xs">{fmtN(r.jumlah_petak)}</td>
                    <td className="num font-mono">{fmtN(r.pohon)}</td>
                    <td className="num font-mono">{fmtN(r.meranti_pohon)}</td>
                    <td className="num font-mono">{fmtN(r.rc_pohon)}</td>
                    <td className="num font-mono text-xs">{fmtN(r.kbk)}</td>
                    <td className="num font-mono text-xs">{fmtN(r.kbs)}</td>
                    <td className="num font-mono text-xs">{fmtN(r.kb)}</td>
                    <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), totVolBlok)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                  <td className="text-xs uppercase">Total</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'jumlah_petak'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'pohon'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'meranti_pohon'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'rc_pohon'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'kbk'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'kbs'))}</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(blok, 'kb'))}</td>
                  <td className="num font-mono" style={{ color: 'var(--c-accent)' }}>{fmtV(totVolBlok)}</td>
                  <td className="num font-mono">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </KartuRekap>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <KartuRekap judul="Per kelompok jenis">
          <table className="tbl">
            <thead><tr><th>Kelompok</th><th className="num">Pohon</th><th className="num">Volume (m³)</th><th className="num">%</th></tr></thead>
            <tbody>
              {kelompok.length === 0
                ? <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                : kelompok.map(r => (
                  <tr key={r.kelompok_jenis}>
                    <td><BadgeJenis v={r.kelompok_jenis} /></td>
                    <td className="num font-mono">{fmtN(r.pohon)}</td>
                    <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), totVolKel)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </KartuRekap>

        <KartuRekap judul="Per sortimen">
          <table className="tbl">
            <thead><tr><th>Sortimen</th><th>Jenis</th><th className="num">Pohon</th><th className="num">Volume (m³)</th></tr></thead>
            <tbody>
              {sortimen.length === 0
                ? <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                : Object.entries(grupSort).flatMap(([srt, rows]) => rows.map((r, i) => (
                  <tr key={srt + r.kelompok_jenis}>
                    {i === 0 && <td rowSpan={rows.length} className="align-top"><BadgeSortimen v={srt} /></td>}
                    <td><BadgeJenis v={r.kelompok_jenis} /></td>
                    <td className="num font-mono">{fmtN(r.pohon)}</td>
                    <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                  </tr>
                )))}
            </tbody>
          </table>
        </KartuRekap>

        <KartuRekap judul="Top 15 jenis">
          <div className="overflow-y-auto" style={{ maxHeight: 280 }}>
            <table className="tbl">
              <thead><tr><th>Jenis</th><th className="num">Pohon</th><th className="num">Volume (m³)</th></tr></thead>
              <tbody>
                {jenis.length === 0
                  ? <tr><td colSpan={3} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                  : jenis.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <div className="font-medium text-xs">{r.jenis}</div>
                        <BadgeJenis v={r.kelompok_jenis} />
                      </td>
                      <td className="num font-mono">{fmtN(r.pohon)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </KartuRekap>
      </div>

      <KartuRekap judul="Kelompok diameter × kelompok jenis" catatan="rentang diameter dalam cm">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Kelompok diameter</th><th>Rentang (cm)</th><th>Kelompok jenis</th>
                <th className="num">Pohon</th><th className="num">Volume (m³)</th><th className="num">%</th>
              </tr>
            </thead>
            <tbody>
              {kelDiam.length === 0
                ? <tr><td colSpan={6} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                : Object.entries(grupDiam).flatMap(([kd, rows]) => rows.map((r, i) => (
                  <tr key={kd + r.kelompok_jenis}>
                    {i === 0 && <td rowSpan={rows.length} className="align-top"><BadgeDiam v={kd} /></td>}
                    {i === 0 && <td rowSpan={rows.length} className="align-top font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{RENT[kd]}</td>}
                    <td><BadgeJenis v={r.kelompok_jenis} /></td>
                    <td className="num font-mono">{fmtN(r.pohon)}</td>
                    <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), totVolDiam)}</td>
                  </tr>
                )))}
            </tbody>
            {kelDiam.length > 0 && (
              <tfoot>
                <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                  <td colSpan={3} className="text-xs uppercase">Total</td>
                  <td className="num font-mono">{fmtN(jumlahKolom(kelDiam, 'pohon'))}</td>
                  <td className="num font-mono" style={{ color: 'var(--c-accent)' }}>{fmtV(totVolDiam)}</td>
                  <td className="num font-mono">100%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </KartuRekap>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// MAIN PAGE
// ══════════════════════════════════════════════════════════
const TAHUN_OPTS = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i)
const KEL_DIAM_OPTS = ['10-19 cm','20-29 cm','30-39 cm','40-49 cm','50-59 cm','60 cm Up']
const SORTIMEN_OPTS = ['KB','KBK','KBS','Kayu Bakar','Limbah']

export default function LHCPage() {
  const { hasRole }                       = useAuth()
  const confirmDialog                     = useConfirm()
  const [tab, setTab]                     = useTabUrl('data', ['data','rekap'])
  const [data, setData]                   = useState<LhcRow[]>([])
  const [loading, setLoading]             = useState(true)
  const [total, setTotal]                 = useState(0)
  const [page, setPage]                   = useState(1)
  const [pages, setPages]                 = useState(1)
  const [showUpload, setShowUpload]       = useState(false)
  const [showHapusBlok, setShowHapusBlok] = useState(false)
  const [toast, setToast]                 = useState('')
  const [filters, setFilters]             = useState({q:'',blok:'',kelompok:'',kel_diam:'',sortimen:'',tahun:'',per_page:50})
  const [inputQ, setInputQ]               = useState('')
  const [bloks, setBloks]                 = useState<string[]>([])

  useEffect(() => {
    api.get('/lhc/blok-list').then(r => setBloks((r.data || []).map((b: Rec) => b.kode_blok))).catch(() => {})
  }, [])

  const showToast = (msg: string) => { setToast(msg); setTimeout(()=>setToast(''),4000) }

  const fetchData = useCallback(async (pg=page) => {
    setLoading(true)
    try {
      const {data:res} = await api.get<DaftarDatar<LhcRow>>('/lhc', {params:{page:pg,...filters}})
      setData(res.data); setTotal(res.total); setPages(res.total_pages ?? 1)
    } catch {} finally { setLoading(false) }
  }, [page, filters])

  useEffect(() => { fetchData() }, [fetchData])

  const applySearch = (e: FormEvent) => { e.preventDefault(); setFilters(f=>({...f,q:inputQ})); setPage(1) }
  const resetFilter = () => { setFilters({q:'',blok:'',kelompok:'',kel_diam:'',sortimen:'',tahun:'',per_page:50}); setInputQ(''); setPage(1) }

  const doDelete = async (id: string) => {
    if (!await confirmDialog({ title: 'Hapus Data Pohon', message: 'Hapus data pohon ini?', confirmText: 'Ya, Hapus' })) return
    try { await api.delete(`/lhc/${id}`); fetchData() }
    catch {}
  }

  usePitaHalaman([
    { label: 'Navigasi',
      utama: { ikon: List, teks: 'Data\nLHC', aktif: tab === 'data', aksi: () => setTab('data') },
      kecil: [
        { ikon: LayoutGrid, teks: 'Rekapitulasi', aksi: () => setTab('rekap') },
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => fetchData() },
      ] },
    (hasRole('operator') || hasRole('admin')) && { label: 'Data',
      utama: hasRole('operator') && { ikon: Upload, teks: 'Unggah\nExcel/CSV', aksi: () => setShowUpload(true) },
      kecil: [
        hasRole('admin') && { ikon: Trash2, teks: 'Hapus per blok', aksi: () => setShowHapusBlok(true) },
      ] },
  ], [tab, fetchData])

  usePanelSamping(
    <>
      <GrupPanel label="Pencarian">
        <form onSubmit={applySearch} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <input aria-label="Pencarian" className="input" placeholder="Cari jenis, petak, no pohon…"
            value={inputQ} onChange={e=>setInputQ(e.target.value)}/>
          <button type="submit" className="btn btn-primary btn-sm"><Search size={13}/> Cari</button>
        </form>
      </GrupPanel>
      <GrupPanel label="Penyaring" aktif={[filters.tahun, filters.blok, filters.kelompok, filters.kel_diam, filters.sortimen].filter(Boolean).length}>
        <select aria-label="Tahun" className="input" value={filters.tahun}
          onChange={e=>{setFilters(f=>({...f,tahun:e.target.value}));setPage(1)}}>
          <option value="">Semua tahun</option>
          {TAHUN_OPTS.map(t=><option key={t} value={String(t)}>{t}</option>)}
        </select>
        <select aria-label="Blok" className="input" value={filters.blok}
          onChange={e=>{setFilters(f=>({...f,blok:e.target.value}));setPage(1)}}>
          <option value="">Semua blok</option>
          {bloks.map(b=><option key={b} value={b}>{b}</option>)}
        </select>
        <select aria-label="Kelompok jenis" className="input" value={filters.kelompok}
          onChange={e=>{setFilters(f=>({...f,kelompok:e.target.value}));setPage(1)}}>
          <option value="">Semua kelompok</option>
          <option value="Meranti">Meranti</option>
          <option value="RC">RC</option>
        </select>
        <select aria-label="Kelas diameter" className="input" value={filters.kel_diam}
          onChange={e=>{setFilters(f=>({...f,kel_diam:e.target.value}));setPage(1)}}>
          <option value="">Semua kelas diameter</option>
          {KEL_DIAM_OPTS.map(k=><option key={k} value={k}>{k}</option>)}
        </select>
        <select aria-label="Sortimen" className="input" value={filters.sortimen}
          onChange={e=>{setFilters(f=>({...f,sortimen:e.target.value}));setPage(1)}}>
          <option value="">Semua sortimen</option>
          {SORTIMEN_OPTS.map(k=><option key={k} value={k}>{k}</option>)}
        </select>
        <button type="button" onClick={resetFilter} className="btn btn-secondary btn-sm">Bersihkan penyaring</button>
      </GrupPanel>
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Pohon" nilai={fmtN(total)} tebal />
        <RingkasPanel label="Halaman" nilai={`${page} / ${pages}`} />
      </GrupPanel>
    </>,
    [inputQ, filters, total, page, pages])

  useStatusHalaman(`${fmtN(total)} pohon · halaman ${page} dari ${pages}`, [total, page, pages])

  const kolom: (Kolom<LhcRow> | false)[] = [
    { kunci: 'no_dokumen', label: 'No. Dokumen', lebar: 130 },
    { kunci: 'tanggal_lhc', label: 'Tanggal LHC', lebar: 105 },
    { kunci: 'kode_blok', label: 'Blok', lebar: 150 },
    { kunci: 'id_petak', label: 'ID Petak', lebar: 80 },
    { kunci: 'id_barcode', label: 'ID Barcode', lebar: 200 },
    { kunci: 'no_pohon', label: 'No Pohon', lebar: 75, num: true },
    { kunci: 'jenis', label: 'Jenis', lebar: 140 },
    { kunci: 'kelompok_jenis', label: 'Kelompok', lebar: 90, render: (r: any) => <BadgeJenis v={r.kelompok_jenis}/> },
    { kunci: 'diameter_cm', label: 'Ø cm', lebar: 65, num: true, format: fmtD },
    { kunci: 'tinggi_m', label: 'T m', lebar: 60, num: true, format: fmtD },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 100, num: true, nilai: (r: any) => Number(r.volume_m3) || 0,
      format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'kelompok_diameter', label: 'Kel. Diam', lebar: 90, render: (r: any) => <BadgeDiam v={r.kelompok_diameter}/> },
    { kunci: 'sortimen', label: 'Sortimen', lebar: 80, render: (r: any) => <BadgeSortimen v={r.sortimen}/> },
    { kunci: 'faktor_eksploitasi', label: 'FE', lebar: 60, num: true, nilai: (r: any) => r.faktor_eksploitasi || '0.700' },
    { kunci: 'koord', label: 'Koordinat', lebar: 190,
      nilai: (r: any) => (r.koordinat_x && r.koordinat_y ? `${fmtKoord(r.koordinat_x)}, ${fmtKoord(r.koordinat_y)}` : '') },
    hasRole('operator') && { kunci: 'aksi', label: 'Aksi', lebar: 55, urut: false, salin: false, tengah: true, nilai: () => '',
      render: (r: any) => (
        <button onClick={e=>{ e.stopPropagation(); doDelete(r.id) }} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}>
          <Trash2 size={12}/>
        </button>) },
  ]

  const volHal = data.reduce((a, r) => a + (Number(r.volume_m3) || 0), 0)
  const bagian = data.reduce((m: Record<string, number>, r) => { const k = r.kelompok_jenis ?? '-'; m[k] = (m[k] || 0) + 1; return m }, {})

  return (
    <div className="page-enter space-y-3">
      <KpiStrip memuat={loading} items={[
        { label: 'Total Pohon', ikon: TreePine, warna: 'var(--c-accent2)', nilai: fmtN(total), sub: 'sesuai penyaring' },
        { label: 'Volume (halaman ini)', nilai: `${fmtV(volHal)} m³`, sub: `${data.length} pohon tampil` },
        { label: 'Meranti', warna: '#0d9488', nilai: fmtN(bagian.Meranti || 0), sub: 'pohon di halaman' },
        { label: 'RC', warna: '#2563eb', nilai: fmtN(bagian.RC || 0), sub: 'pohon di halaman' },
      ]} />
      {/* Modals */}
      {showUpload && (
        <UploadModal
          onClose={()=>setShowUpload(false)}
          onSuccess={()=>{ setTab('rekap'); fetchData(1) }}
        />
      )}
      {showHapusBlok && (
        <HapusBlokModal
          onClose={()=>setShowHapusBlok(false)}
          onSuccess={(msg: string)=>{ showToast(msg); fetchData(1) }}
        />
      )}
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl font-semibold text-sm"
          style={{background:'var(--c-success)',color:'#fff',boxShadow:'0 8px 32px rgba(0,0,0,0.2)'}}>
          ✓ {toast}
        </div>
      )}

      {tab==='rekap' && <RekapPanel filters={filters}/>}

      {tab==='data' && (
        <TabelAtribut
          chip={[
            { label: 'Cari', nilai: filters.q, hapus: () => { setFilters(f => ({ ...f, q: '' })); setInputQ(''); setPage(1) } },
            { label: 'Kelompok', nilai: filters.kelompok, hapus: () => { setFilters(f => ({ ...f, kelompok: '' })); setPage(1) } },
            { label: 'Kelas diameter', nilai: filters.kel_diam, hapus: () => { setFilters(f => ({ ...f, kel_diam: '' })); setPage(1) } },
            { label: 'Tahun', nilai: filters.tahun, hapus: () => { setFilters(f => ({ ...f, tahun: '' })); setPage(1) } },
            { label: 'Sortimen', nilai: filters.sortimen, hapus: () => { setFilters(f => ({ ...f, sortimen: '' })); setPage(1) } },
          ]} bersihkan={resetFilter}
         
          judul="Data LHC — pohon berdiri"
          kolom={kolom} baris={data} kunciBaris="id"
          memuat={loading} kosong="Belum ada data LHC"
          nomorAwal={(page - 1) * filters.per_page}
          kaki={<Halaman hal={page} jumlahHal={pages} total={total} onHal={setPage}
                  perHal={filters.per_page} onPerHal={n=>{setFilters(f=>({...f,per_page:n}));setPage(1)}} />}
        />
      )}
    </div>
  )
}

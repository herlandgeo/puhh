import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Upload, Download, Search, Trash2, RefreshCw, TreePine,
  BarChart2, CheckCircle2, XCircle, ChevronLeft, ChevronRight,
  X, LayoutGrid, List, FileText, AlertTriangle, MapPin
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'

// ── Format helpers ───────────────────────────────────────
const fmtV  = n => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
const fmtN  = (n,d=0) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})
const fmtD  = n => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:1,maximumFractionDigits:2})
const fmtKoord = n => n==null?'-':Number(n).toFixed(6)

// ── Badges ───────────────────────────────────────────────
const KEL_DIAM_C = {
  '10-19 cm': {bg:'#f1f5f9',tx:'#475569',bd:'#cbd5e1'},
  '20-29 cm': {bg:'#fefce8',tx:'#854d0e',bd:'#fde047'},
  '30-39 cm': {bg:'#eff6ff',tx:'#1d4ed8',bd:'#93c5fd'},
  '40-49 cm': {bg:'#f0fdf4',tx:'#15803d',bd:'#86efac'},
  '50-59 cm': {bg:'#fff7ed',tx:'#c2410c',bd:'#fdba74'},
  '60 cm Up': {bg:'#fdf4ff',tx:'#7e22ce',bd:'#d8b4fe'},
}
const BadgeDiam = ({v}) => {
  const c = KEL_DIAM_C[v]||{bg:'#f1f5f9',tx:'#475569',bd:'#cbd5e1'}
  return <span className="badge text-xs" style={{background:c.bg,color:c.tx,border:`1px solid ${c.bd}`}}>{v||'-'}</span>
}
const BadgeJenis = ({v}) => v==='Meranti'
  ? <span className="badge badge-teal text-xs">{v}</span>
  : <span className="badge badge-blue text-xs">{v}</span>
const BadgeSortimen = ({v}) => {
  const c = v==='KB'?{bg:'#f0fdf4',tx:'#166534'}:v==='KBK'?{bg:'#fef9c3',tx:'#92400e'}:v==='KBS'?{bg:'#ecfdf5',tx:'#065f46'}:{bg:'#f1f5f9',tx:'#475569'}
  return <span className="badge text-xs" style={{background:c.bg,color:c.tx}}>{v||'-'}</span>
}

// ══════════════════════════════════════════════════════════
// UPLOAD MODAL - tampilan baru
// ══════════════════════════════════════════════════════════
function UploadModal({ onClose, onSuccess }) {
  const [dragging, setDragging] = useState(false)
  const [file,     setFile]     = useState(null)
  const [loading,  setLoading]  = useState(false)
  const [result,   setResult]   = useState(null)
  const inputRef = useRef()

  const handleFile = f => {
    if (!f) return
    if (!f.name.toLowerCase().match(/\.(xlsx|xls|csv)$/)) {
      toast.error('File harus .xlsx, .xls, atau .csv'); return
    }
    setFile(f); setResult(null)
  }
  const handleDrop = e => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]) }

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
        pesan:        d.error || 'Upload gagal',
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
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
              <h2 className="font-display font-bold text-lg text-white">Upload Data LHC</h2>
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
              <div className="font-bold text-sm" style={{color:'var(--c-accent)'}}>Download Template Excel</div>
              <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>
                14 kolom: No.Dokumen · Tanggal · Tahun · Blok · ID Petak · ID Barcode · No.Pohon · Jenis · Diameter · Tinggi · Volume · Faktor E · Koordinat X · Koordinat Y
              </div>
            </div>
          </button>

          {/* Info auto-generate */}
          <div className="rounded-xl p-3.5" style={{background:'#fffbeb',border:'1px solid #fde068'}}>
            <div className="text-xs font-bold mb-2" style={{color:'#92400e'}}>⚡ Auto-generate setelah upload:</div>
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
                background:  dragging?'var(--c-accent3)':file?'#f0fdf4':'var(--c-surface2)',
                transform: dragging?'scale(1.01)':'scale(1)',
              }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={e=>handleFile(e.target.files[0])}/>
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
              style={{border:`2px solid ${isOk && !hasWarn?'#86efac':hasWarn?'#fde047':'#fca5a5'}`}}>
              {/* Status bar */}
              <div className="px-4 py-3 flex items-center gap-3"
                style={{background: isOk && !hasWarn?'var(--c-success)':hasWarn?'#d97706':'var(--c-danger)'}}>
                {isOk
                  ? <CheckCircle2 size={20} color="#fff"/>
                  : <XCircle      size={20} color="#fff"/>}
                <span className="font-bold text-sm text-white">
                  {result.pesan || (isOk?'Upload berhasil':'Upload gagal')}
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
                  {result.detail_error.map((e,i)=>(
                    <div key={i} className="flex items-start gap-2 text-xs px-3 py-2 rounded-lg"
                      style={{background:'#fef2f2',color:'#991b1b'}}>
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
            Upload Lagi
          </button>
          <div className="flex gap-2 ml-auto">
            <button onClick={onClose} className="btn btn-secondary">Tutup</button>
            {!result && (
              <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
                {loading
                  ? <><RefreshCw size={14} className="animate-spin"/> Mengupload…</>
                  : <><Upload size={14}/> Upload Sekarang</>}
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
function HapusBlokModal({ onClose, onSuccess }) {
  const [blokList, setBlokList] = useState([])
  const [selected, setSelected] = useState(null) // object blok terpilih
  const [konfirm,  setKonfirm]  = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [loadList, setLoadList] = useState(true)

  useEffect(() => {
    api.get('/lhc/blok-list')
      .then(r => setBlokList(r.data))
      .catch(()=>{})
      .finally(()=>setLoadList(false))
  }, [])

  const handleSelect = (blok) => {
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(8px)'}}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'0 25px 60px rgba(0,0,0,0.25)'}}>

        {/* Header */}
        <div className="px-6 py-5 flex items-center justify-between"
          style={{background:'#fef2f2',borderBottom:'2px solid #fca5a5'}}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{background:'var(--c-danger)',color:'#fff'}}>
              <Trash2 size={18}/>
            </div>
            <div>
              <h2 className="font-display font-bold text-base" style={{color:'var(--c-danger)'}}>
                Hapus Data per Blok
              </h2>
              <p className="text-xs mt-0.5" style={{color:'#b91c1c'}}>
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
                <RefreshCw size={20} className="animate-spin mx-auto" style={{color:'var(--c-text3)'}}/>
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
                        ? '#fef2f2' : 'var(--c-surface2)',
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
                          {Number(b.volume).toFixed(4)} m³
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
            <div className="rounded-xl p-4" style={{background:'#fef2f2',border:'1px solid #fca5a5'}}>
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
function RekapPanel({ blokFilter }) {
  const [rekap,   setRekap]   = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get('/lhc/rekap', {params:{blok:blokFilter}})
      .then(r=>setRekap(r.data)).catch(()=>{}).finally(()=>setLoading(false))
  }, [blokFilter])

  if (loading) return (
    <div className="card p-8 text-center">
      <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{color:'var(--c-text3)'}}/>
      <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat rekapitulasi…</div>
    </div>
  )
  if (!rekap) return null

  const s    = rekap.summary
  const RENT = {'10-19 cm':'10-19','20-29 cm':'20-29','30-39 cm':'30-39','40-49 cm':'40-49','50-59 cm':'50-59','60 cm Up':'≥60'}

  return (
    <div className="space-y-4">
      {/* ── KPI volume cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {l:'Total Volume',   v:s?.total_volume,   n:s?.total_pohon,   c:'var(--c-accent)',  sub:'pohon terdata'},
          {l:'Volume Meranti', v:s?.meranti_volume, n:s?.meranti_pohon, c:'#0d9488',          sub:'pohon Meranti'},
          {l:'Volume RC',      v:s?.rc_volume,      n:s?.rc_pohon,      c:'#2563eb',          sub:'pohon RC'},
          {l:'Rata-rata',      v:null,              n:null,             c:'#d97706',          sub:'stats'},
        ].map(({l,v,n,c,sub},i) => i < 3 ? (
          <div key={l} className="card p-4 space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>{l}</div>
            <div className="font-bold font-mono leading-none" style={{color:c,fontSize:'1.5rem'}}>
              {fmtV(v)}
            </div>
            <div className="text-xs font-bold font-mono" style={{color:'var(--c-text3)'}}>m³</div>
            <div className="text-xs" style={{color:'var(--c-text2)'}}>
              {fmtN(n)} {sub}
            </div>
          </div>
        ) : (
          <div key={l} className="card p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Statistik</div>
            <div className="space-y-1.5">
              {[
                {lbl:'Avg Diameter', v:`${fmtD(s?.avg_diameter)} cm`},
                {lbl:'Avg Tinggi',   v:`${fmtD(s?.avg_tinggi)} m`},
                {lbl:'Avg FE',       v:fmtD(s?.avg_fe)},
                {lbl:'Jml Jenis',    v:fmtN(s?.jumlah_jenis)},
              ].map(({lbl,v})=>(
                <div key={lbl} className="flex justify-between">
                  <span className="text-xs" style={{color:'var(--c-text2)'}}>{lbl}</span>
                  <span className="text-xs font-bold font-mono" style={{color:'var(--c-text)'}}>{v}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* ── Rekap Per Blok ── */}
      {rekap.per_blok_summary?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-xs uppercase tracking-widest"
            style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)',color:'var(--c-text2)'}}>
            Rekapitulasi per Blok RKT
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Blok RKT</th>
                  <th className="num">Petak</th>
                  <th className="num">Total Pohon</th>
                  <th className="num">Meranti</th>
                  <th className="num">RC</th>
                  <th className="num">10-19 cm</th>
                  <th className="num">20-29 cm</th>
                  <th className="num">≥30 cm</th>
                  <th className="num" style={{color:'var(--c-accent)',minWidth:'120px'}}>Volume M3</th>
                </tr>
              </thead>
              <tbody>
                {rekap.per_blok_summary.map((r,i)=>(
                  <tr key={i}>
                    <td className="font-mono text-xs font-bold" style={{color:'var(--c-accent)'}}>{r.kode_blok}</td>
                    <td className="num font-mono">{fmtN(r.jumlah_petak)}</td>
                    <td className="num font-mono font-bold">{fmtN(r.pohon)}</td>
                    <td className="num"><span className="badge badge-teal text-xs">{fmtN(r.meranti_pohon)}</span></td>
                    <td className="num"><span className="badge badge-blue text-xs">{fmtN(r.rc_pohon)}</span></td>
                    <td className="num font-mono text-xs" style={{color:'#475569'}}>{fmtN(r.kbk)}</td>
                    <td className="num font-mono text-xs" style={{color:'#854d0e'}}>{fmtN(r.kbs)}</td>
                    <td className="num font-mono text-xs" style={{color:'#166534'}}>{fmtN(r.kb)}</td>
                    <td className="num">
                      <div className="font-bold font-mono text-base" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</div>
                      <div className="text-xs" style={{color:'var(--c-text3)'}}>m³</div>
                    </td>
                  </tr>
                ))}
                {/* Total */}
                {(() => {
                  const tp = rekap.per_blok_summary.reduce((a,r)=>a+Number(r.pohon||0),0)
                  const tv = rekap.per_blok_summary.reduce((a,r)=>a+Number(r.volume||0),0)
                  return (
                    <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                      <td className="font-bold text-xs uppercase" style={{color:'var(--c-text2)'}}>TOTAL</td>
                      <td className="num">-</td>
                      <td className="num font-mono font-bold">{fmtN(tp)}</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok_summary.reduce((a,r)=>a+Number(r.meranti_pohon||0),0))}</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok_summary.reduce((a,r)=>a+Number(r.rc_pohon||0),0))}</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok_summary.reduce((a,r)=>a+Number(r.kbk||0),0))}</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok_summary.reduce((a,r)=>a+Number(r.kbs||0),0))}</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok_summary.reduce((a,r)=>a+Number(r.kb||0),0))}</td>
                      <td className="num">
                        <div className="font-bold font-mono text-base" style={{color:'var(--c-accent)'}}>{fmtV(tv)}</div>
                        <div className="text-xs" style={{color:'var(--c-text3)'}}>m³</div>
                      </td>
                    </tr>
                  )
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── 3 kolom: Kelompok Jenis, Sortimen, Top Jenis ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-xs uppercase tracking-widest"
            style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)',color:'var(--c-text2)'}}>
            Per Kelompok Jenis
          </div>
          <table className="tbl">
            <thead><tr><th>Kelompok</th><th className="num">Pohon</th><th className="num">Volume M3</th></tr></thead>
            <tbody>
              {rekap.per_kelompok.length===0
                ? <tr><td colSpan={3} className="text-center py-6" style={{color:'var(--c-text2)'}}>-</td></tr>
                : rekap.per_kelompok.map(r=>(
                  <tr key={r.kelompok_jenis}>
                    <td><BadgeJenis v={r.kelompok_jenis}/></td>
                    <td className="num font-mono font-bold">{fmtN(r.pohon)}</td>
                    <td className="num">
                      <div className="font-bold font-mono" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-xs uppercase tracking-widest"
            style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)',color:'var(--c-text2)'}}>
            Per Sortimen
          </div>
          <table className="tbl">
            <thead><tr><th>Sortimen</th><th>Jenis</th><th className="num">Pohon</th><th className="num">Volume M3</th></tr></thead>
            <tbody>
              {rekap.per_sortimen.length===0
                ? <tr><td colSpan={4} className="text-center py-6" style={{color:'var(--c-text2)'}}>-</td></tr>
                : (() => {
                    const grouped = {}
                    rekap.per_sortimen.forEach(r=>{
                      if(!grouped[r.sortimen])grouped[r.sortimen]={rows:[]}
                      grouped[r.sortimen].rows.push(r)
                    })
                    return Object.entries(grouped).flatMap(([sort,g])=>
                      g.rows.map((r,i)=>(
                        <tr key={sort+r.kelompok_jenis}>
                          {i===0&&<td rowSpan={g.rows.length} className="align-top"><BadgeSortimen v={sort}/></td>}
                          <td><BadgeJenis v={r.kelompok_jenis}/></td>
                          <td className="num font-mono">{fmtN(r.pohon)}</td>
                          <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                        </tr>
                      ))
                    )
                  })()}
            </tbody>
          </table>
        </div>

        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-xs uppercase tracking-widest"
            style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)',color:'var(--c-text2)'}}>
            Top 15 Jenis
          </div>
          <div className="overflow-y-auto" style={{maxHeight:'240px'}}>
            <table className="tbl">
              <thead><tr><th>Jenis</th><th className="num">Pohon</th><th className="num">Volume M3</th></tr></thead>
              <tbody>
                {rekap.per_jenis.length===0
                  ? <tr><td colSpan={3} className="text-center py-6" style={{color:'var(--c-text2)'}}>-</td></tr>
                  : rekap.per_jenis.map((r,i)=>(
                    <tr key={i}>
                      <td>
                        <div className="font-medium text-xs">{r.jenis}</div>
                        <BadgeJenis v={r.kelompok_jenis}/>
                      </td>
                      <td className="num font-mono">{fmtN(r.pohon)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── Rekap Kelompok Diameter ── */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 font-display font-bold text-xs uppercase tracking-widest"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)',color:'var(--c-text2)'}}>
          Rekapitulasi Kelompok Diameter × Kelompok Jenis
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Kelompok Diameter</th><th>Rentang (cm)</th><th>Kelompok Jenis</th>
                <th className="num">Pohon</th>
                <th className="num" style={{color:'var(--c-accent)'}}>Volume M3</th>
                <th className="num">%</th>
              </tr>
            </thead>
            <tbody>
              {rekap.per_kel_diam.length === 0
                ? <tr><td colSpan={6} className="text-center py-6" style={{color:'var(--c-text2)'}}>-</td></tr>
                : (() => {
                    const totalVol = rekap.per_kel_diam.reduce((a,r)=>a+Number(r.volume),0)
                    const grouped  = {}
                    rekap.per_kel_diam.forEach(r=>{
                      if(!grouped[r.kelompok_diameter])grouped[r.kelompok_diameter]=[]
                      grouped[r.kelompok_diameter].push(r)
                    })
                    return [
                      ...Object.entries(grouped).flatMap(([kd,rows])=>
                        rows.map((r,i)=>(
                          <tr key={kd+r.kelompok_jenis}>
                            {i===0&&<td rowSpan={rows.length} className="align-top font-bold"><BadgeDiam v={kd}/></td>}
                            {i===0&&<td rowSpan={rows.length} className="align-top text-xs font-mono" style={{color:'var(--c-text2)'}}>{RENT[kd]}</td>}
                            <td><BadgeJenis v={r.kelompok_jenis}/></td>
                            <td className="num font-mono font-bold">{fmtN(r.pohon)}</td>
                            <td className="num">
                              <div className="font-bold font-mono" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</div>
                            </td>
                            <td className="num text-xs font-mono" style={{color:'var(--c-text2)'}}>
                              {totalVol>0?((r.volume/totalVol)*100).toFixed(1)+'%':'-'}
                            </td>
                          </tr>
                        ))
                      ),
                      // Total row
                      <tr key="total" style={{background:'var(--c-surface2)',fontWeight:700}}>
                        <td colSpan={3} className="text-xs uppercase font-bold" style={{color:'var(--c-text2)'}}>TOTAL</td>
                        <td className="num font-mono font-bold">{fmtN(rekap.per_kel_diam.reduce((a,r)=>a+Number(r.pohon),0))}</td>
                        <td className="num">
                          <div className="font-bold font-mono" style={{color:'var(--c-accent)'}}>
                            {fmtV(rekap.per_kel_diam.reduce((a,r)=>a+Number(r.volume),0))}
                          </div>
                        </td>
                        <td className="num font-mono">100%</td>
                      </tr>
                    ]
                  })()}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// MAIN PAGE
// ══════════════════════════════════════════════════════════
const KEL_DIAM_OPTS = ['10-19 cm','20-29 cm','30-39 cm','40-49 cm','50-59 cm','60 cm Up']
const SORTIMEN_OPTS = ['KB','KBK','KBS','Kayu Bakar','Limbah']

export default function LHCPage() {
  const { hasRole }                       = useAuth()
  const confirmDialog                     = useConfirm()
  const [tab, setTab]                     = useState('data')
  const [data, setData]                   = useState([])
  const [loading, setLoading]             = useState(true)
  const [total, setTotal]                 = useState(0)
  const [page, setPage]                   = useState(1)
  const [pages, setPages]                 = useState(1)
  const [showUpload, setShowUpload]       = useState(false)
  const [showHapusBlok, setShowHapusBlok] = useState(false)
  const [toast, setToast]                 = useState('')
  const [filters, setFilters]             = useState({q:'',blok:'',kelompok:'',kel_diam:'',sortimen:'',per_page:50})
  const [inputQ, setInputQ]               = useState('')

  const showToast = msg => { setToast(msg); setTimeout(()=>setToast(''),4000) }

  const fetchData = useCallback(async (pg=page) => {
    setLoading(true)
    try {
      const {data:res} = await api.get('/lhc', {params:{page:pg,...filters}})
      setData(res.data); setTotal(res.total); setPages(res.total_pages)
    } catch {} finally { setLoading(false) }
  }, [page, filters])

  useEffect(() => { fetchData() }, [fetchData])

  const applySearch = e => { e.preventDefault(); setFilters(f=>({...f,q:inputQ})); setPage(1) }
  const resetFilter = () => { setFilters({q:'',blok:'',kelompok:'',kel_diam:'',sortimen:'',per_page:50}); setInputQ(''); setPage(1) }

  const doDelete = async id => {
    if (!await confirmDialog({ title: 'Hapus Data Pohon', message: 'Hapus data pohon ini?', confirmText: 'Ya, Hapus' })) return
    try { await api.delete(`/lhc/${id}`); fetchData() }
    catch {}
  }

  return (
    <div className="page-enter space-y-5">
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
          onSuccess={msg=>{ showToast(msg); fetchData(1) }}
        />
      )}
      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl font-semibold text-sm"
          style={{background:'var(--c-success)',color:'#fff',boxShadow:'0 8px 32px rgba(0,0,0,0.2)'}}>
          ✓ {toast}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{color:'var(--c-text)'}}>DATA LHC</h1>
          <p className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>
            Laporan Hasil Cruising - Inventarisasi pohon berdiri di hutan
          </p>
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          <button onClick={()=>fetchData()} className="btn btn-secondary btn-sm">
            <RefreshCw size={13}/> Refresh
          </button>
          {hasRole('admin') && (
            <button onClick={()=>setShowHapusBlok(true)}
              className="btn btn-sm font-semibold"
              style={{background:'#fef2f2',color:'var(--c-danger)',border:'1px solid #fca5a5'}}>
              <Trash2 size={13} className="inline mr-1"/>Hapus per Blok
            </button>
          )}
          {hasRole('operator') && (
            <button onClick={()=>setShowUpload(true)} className="btn btn-primary btn-sm">
              <Upload size={13}/> Upload Excel/CSV
            </button>
          )}
        </div>
      </div>

      {/* Tab switcher */}
      <div className="flex gap-1 p-1 rounded-xl w-fit"
        style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
        {[{key:'data',icon:List,label:'Data LHC'},{key:'rekap',icon:LayoutGrid,label:'Rekapitulasi'}].map(({key,icon:Icon,label})=>(
          <button key={key} onClick={()=>setTab(key)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all"
            style={{
              background:key===tab?'var(--c-surface)':'transparent',
              color:     key===tab?'var(--c-accent)':'var(--c-text2)',
              boxShadow: key===tab?'var(--shadow-sm)':'none',
            }}>
            <Icon size={14}/>{label}
          </button>
        ))}
      </div>

      {tab==='rekap' && <RekapPanel blokFilter={filters.blok}/>}

      {tab==='data' && (
        <>
          {/* Filter */}
          <div className="card p-4">
            <form onSubmit={applySearch} className="flex flex-wrap gap-3">
              <div className="flex-1 min-w-40 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{color:'var(--c-text3)'}}/>
                <input className="input pl-9" placeholder="Cari jenis, petak, no pohon…"
                  value={inputQ} onChange={e=>setInputQ(e.target.value)}/>
              </div>
              <select className="input w-auto" value={filters.kelompok}
                onChange={e=>{setFilters(f=>({...f,kelompok:e.target.value}));setPage(1)}}>
                <option value="">Semua Kelompok</option>
                <option value="Meranti">Meranti</option>
                <option value="RC">RC</option>
              </select>
              <select className="input w-auto" value={filters.kel_diam}
                onChange={e=>{setFilters(f=>({...f,kel_diam:e.target.value}));setPage(1)}}>
                <option value="">Semua Kel. Diam</option>
                {KEL_DIAM_OPTS.map(k=><option key={k} value={k}>{k}</option>)}
              </select>
              <select className="input w-auto" value={filters.sortimen}
                onChange={e=>{setFilters(f=>({...f,sortimen:e.target.value}));setPage(1)}}>
                <option value="">Semua Sortimen</option>
                {SORTIMEN_OPTS.map(k=><option key={k} value={k}>{k}</option>)}
              </select>
              <select className="input w-auto" value={filters.per_page}
                onChange={e=>{setFilters(f=>({...f,per_page:+e.target.value}));setPage(1)}}>
                {[25,50,100,200].map(n=><option key={n} value={n}>{n}/hal</option>)}
              </select>
              <button type="submit" className="btn btn-primary btn-sm">Cari</button>
              <button type="button" onClick={resetFilter} className="btn btn-secondary btn-sm">Reset</button>
            </form>
          </div>

          {/* Tabel */}
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3"
              style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
              <span className="text-xs font-semibold" style={{color:'var(--c-text2)'}}>
                {loading?'Memuat…':`${fmtN(total)} pohon`}
              </span>
              <span className="text-xs" style={{color:'var(--c-text3)'}}>Hal {page}/{pages}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>No. Dokumen</th>
                    <th>Tgl LHC</th>
                    <th>Blok</th>
                    <th>ID Petak</th>
                    <th>ID Barcode</th>
                    <th className="num">No Pohon</th>
                    <th>Jenis</th>
                    <th>Kelompok</th>
                    <th className="num">Ø cm</th>
                    <th className="num">T m</th>
                    <th className="num" style={{color:'var(--c-accent)',minWidth:'110px'}}>Volume M3</th>
                    <th>Kel. Diam</th>
                    <th>Sortimen</th>
                    <th className="num">FE</th>
                    <th className="ctr" title="Koordinat X,Y"><MapPin size={13}/></th>
                    {hasRole('operator') && <th className="ctr">Aksi</th>}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={16} className="text-center py-12">
                      <RefreshCw size={22} className="animate-spin mx-auto mb-2" style={{color:'var(--c-text3)'}}/>
                      <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat data…</div>
                    </td></tr>
                  ) : data.length===0 ? (
                    <tr><td colSpan={16} className="text-center py-14">
                      <TreePine size={36} className="mx-auto mb-3" style={{color:'var(--c-text3)'}}/>
                      <div className="font-semibold text-sm mb-1" style={{color:'var(--c-text2)'}}>Belum ada data LHC</div>
                      {hasRole('operator') && (
                        <button onClick={()=>setShowUpload(true)} className="btn btn-primary btn-sm mt-2">
                          <Upload size={13}/> Upload Excel Sekarang
                        </button>
                      )}
                    </td></tr>
                  ) : data.map(row=>(
                    <tr key={row.id}>
                      <td className="font-mono text-xs" style={{color:'var(--c-accent)'}}>{row.no_dokumen||'-'}</td>
                      <td className="text-xs font-mono" style={{color:'var(--c-text2)'}}>{row.tanggal_lhc||'-'}</td>
                      <td className="text-xs" style={{color:'var(--c-text2)'}}>
                        {(row.kode_blok||'').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')}
                      </td>
                      <td className="font-mono font-bold">{row.id_petak||'-'}</td>
                      <td className="font-mono text-xs" style={{color:'var(--c-text3)'}}>{row.id_barcode||'-'}</td>
                      <td className="num font-mono font-bold">{row.no_pohon}</td>
                      <td className="font-medium text-xs">{row.jenis}</td>
                      <td><BadgeJenis v={row.kelompok_jenis}/></td>
                      <td className="num font-mono font-bold">{fmtD(row.diameter_cm)}</td>
                      <td className="num font-mono">{fmtD(row.tinggi_m)}</td>
                      <td className="num">
                        <div className="font-bold font-mono" style={{color:'var(--c-accent)',fontSize:'0.9rem'}}>
                          {fmtV(row.volume_m3)}
                        </div>
                        <div className="text-xs" style={{color:'var(--c-text3)'}}>m³</div>
                      </td>
                      <td><BadgeDiam v={row.kelompok_diameter}/></td>
                      <td><BadgeSortimen v={row.sortimen}/></td>
                      <td className="num text-xs font-mono" style={{color:'var(--c-text3)'}}>
                        {row.faktor_eksploitasi||'0.700'}
                      </td>
                      <td className="ctr">
                        {row.koordinat_x && row.koordinat_y
                          ? <span title={`X:${fmtKoord(row.koordinat_x)} Y:${fmtKoord(row.koordinat_y)}`}>
                              <MapPin size={13} style={{color:'var(--c-accent)'}}/>
                            </span>
                          : <span style={{color:'var(--c-text3)',fontSize:'10px'}}>-</span>}
                      </td>
                      {hasRole('operator') && (
                        <td className="ctr">
                          <button onClick={()=>doDelete(row.id)} className="btn btn-danger btn-sm px-2">
                            <Trash2 size={12}/>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pages>1 && (
              <div className="flex items-center justify-center gap-2 p-4"
                style={{borderTop:'1px solid var(--c-border)'}}>
                <button className="page-btn" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>
                  <ChevronLeft size={14}/>
                </button>
                {Array.from({length:Math.min(7,pages)},(_,i)=>{
                  let p=pages<=7?i+1:page<=4?i+1:page>=pages-3?pages-6+i:page-3+i
                  return <button key={p} className={`page-btn ${page===p?'active':''}`} onClick={()=>setPage(p)}>{p}</button>
                })}
                <button className="page-btn" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>
                  <ChevronRight size={14}/>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

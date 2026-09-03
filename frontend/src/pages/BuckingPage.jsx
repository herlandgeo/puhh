import { useEffect, useState, useCallback, useRef } from 'react'
import {
  Search, Download, RefreshCw, Trash2, CheckCircle2, XCircle,
  ChevronLeft, ChevronRight, Upload, X, Plus, Scissors, AlertCircle,
  FileSpreadsheet, Calendar, History,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'
import HistoryModal from '../components/HistoryModal'

const fmt  = (n,d=0) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})
const fmtV = (n)     => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
const fmtD = (n)     => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:1,maximumFractionDigits:2})

function BadgeStatus({ val }) {
  const map = {
    AKTIF:   { bg:'#f0fdf4', color:'#166534', border:'#86efac' },
    TERJUAL: { bg:'#eff6ff', color:'#1e40af', border:'#93c5fd' },
    VOID:    { bg:'#fef2f2', color:'#991b1b', border:'#fca5a5' },
  }
  const s = map[val] || { bg:'#f1f5f9', color:'#475569', border:'#cbd5e1' }
  return <span className="badge text-xs" style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}` }}>{val}</span>
}

// ══════════════════════════════════════════════════════════
// MODAL INPUT MANUAL BUCKING
// ══════════════════════════════════════════════════════════
function ModalBucking({ onClose, onSuccess }) {
  const [idInduk, setIdInduk]   = useState('')
  const [batang,  setBatang]    = useState(null)
  const [loading, setLoading]   = useState(false)
  const [saving,  setSaving]    = useState(false)
  const [error,   setError]     = useState('')
  const [result,  setResult]    = useState(null)
  const [tglBucking, setTglBucking] = useState(new Date().toISOString().slice(0,10))
  const [potongan, setPotongan] = useState([
    { panjang_m:'', diameter_pangkal_cm:'', diameter_ujung_cm:'', diameter_rata_cm:'', volume_m3:'', keterangan:'' },
    { panjang_m:'', diameter_pangkal_cm:'', diameter_ujung_cm:'', diameter_rata_cm:'', volume_m3:'', keterangan:'' },
  ])

  const cariInput = useRef()

  const cariBatang = async () => {
    if (!idInduk.trim()) return
    setLoading(true); setError(''); setBatang(null)
    try {
      const { data } = await api.get(`/bucking/batang/${idInduk.trim().toUpperCase()}`)
      setBatang(data)
    } catch (e) {
      setError(e.response?.data?.error || 'Batang tidak ditemukan')
    } finally { setLoading(false) }
  }

  const updatePotongan = (i, field, val) => {
    const arr = [...potongan]
    arr[i] = { ...arr[i], [field]: val }
    // Auto D.rata = (pangkal + ujung) / 2 jika keduanya terisi
    if ((field === 'diameter_pangkal_cm' || field === 'diameter_ujung_cm')) {
      const dp = parseFloat(field === 'diameter_pangkal_cm' ? val : arr[i].diameter_pangkal_cm) || 0
      const du = parseFloat(field === 'diameter_ujung_cm'   ? val : arr[i].diameter_ujung_cm)   || 0
      if (dp > 0 && du > 0) {
        arr[i].diameter_rata_cm = Math.floor((dp + du) / 2).toString()
      }
    }
    // Auto-hitung volume: V = D_rata² × π / 40000 × Panjang, round 2
    if (['diameter_pangkal_cm','diameter_ujung_cm','diameter_rata_cm','panjang_m'].includes(field)) {
      const dr = parseFloat(arr[i].diameter_rata_cm) || 0
      const p  = parseFloat(arr[i].panjang_m) || 0
      if (dr > 0 && p > 0) {
        arr[i].volume_m3 = (dr * dr * 0.7854 / 10000 * p).toFixed(2)
      }
    }
    setPotongan(arr)
  }

  const tambahPotongan = () => setPotongan([...potongan,
    { panjang_m:'', diameter_pangkal_cm:'', diameter_ujung_cm:'', diameter_rata_cm:'', volume_m3:'', keterangan:'' }
  ])

  const hapusPotongan = (i) => { if (potongan.length > 2) setPotongan(potongan.filter((_,idx)=>idx!==i)) }

  const totalVolPot = potongan.reduce((a,p) => a + (parseFloat(p.volume_m3)||0), 0)
  const volInduk    = parseFloat(batang?.batang?.volume_m3 || 0)
  const sisaVol     = volInduk - totalVolPot

  const simpan = async () => {
    if (!batang) return
    const valid = potongan.filter(p => p.panjang_m && p.diameter_rata_cm)
    if (valid.length < 1) { setError('Minimal 1 potongan dengan panjang dan diameter rata'); return }
    setSaving(true); setError('')
    try {
      const { data } = await api.post('/bucking', {
        id_batang_induk: idInduk.trim().toUpperCase(),
        tanggal_bucking: tglBucking,
        potongan: valid.map(p => ({...p, tanggal_bucking: tglBucking})),
      })
      setResult(data)
      if (data.ok) setTimeout(onSuccess, 1500)
    } catch (e) {
      setError(e.response?.data?.error || 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.6)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg flex items-center gap-2" style={{ color:'var(--c-text)' }}>
              <Scissors size={18} style={{ color:'var(--c-accent)' }}/> Input Bucking Manual
            </h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Pecah 1 batang LHP menjadi beberapa potongan</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Cari batang */}
          <div className="card p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>Batang Induk</div>
            <div className="flex gap-2">
              <input ref={cariInput} className="input flex-1 font-mono uppercase"
                placeholder="Masukkan ID Batang (contoh: K1)"
                value={idInduk} onChange={e => setIdInduk(e.target.value.toUpperCase())}
                onKeyDown={e => e.key==='Enter' && cariBatang()}/>
              <button onClick={cariBatang} disabled={loading} className="btn btn-primary">
                {loading ? <RefreshCw size={14} className="animate-spin"/> : <Search size={14}/>} Cari
              </button>
            </div>
            {error && <div className="text-xs font-semibold px-3 py-2 rounded-lg"
              style={{ background:'var(--c-danger-bg)', color:'var(--c-danger)' }}>✗ {error}</div>}
            {batang && (
              <div className="rounded-xl p-3 space-y-2" style={{ background:'var(--c-accent3)', border:'1px solid var(--c-accent2)' }}>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  {[
                    ['ID Batang',    batang.batang.id_kayu],
                    ['Jenis',        batang.batang.jenis],
                    ['Blok',         (batang.batang.kode_blok||'').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')],
                    ['Status',       batang.batang.status_baris],
                    ['Panjang',      fmtD(batang.batang.panjang_m)+' m'],
                    ['D. Pangkal',   fmtD(batang.batang.diameter_pangkal_cm)+' cm'],
                    ['D. Ujung',     fmtD(batang.batang.diameter_ujung_cm)+' cm'],
                    ['D. Rata-rata', fmtD(batang.batang.diameter_rata_cm)+' cm'],
                    ['Volume Induk', fmtV(batang.batang.volume_m3)+' m³'],
                    ['Potongan Ada', batang.potongan.length+' buah'],
                    ['Volume',       fmtV(batang.sisa_volume)+' m³'],
                  ].map(([l,v]) => (
                    <div key={l}>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                      <div className="font-bold font-mono text-sm" style={{ color:'var(--c-accent)' }}>{v}</div>
                    </div>
                  ))}
                </div>
                {/* Baris selisih volume */}
                <div className="flex items-center justify-between mt-2 pt-2 text-xs font-bold"
                  style={{ borderTop:'1px solid var(--c-accent2)' }}>
                  <span style={{ color:'var(--c-text2)' }}>Selisih Volume (Induk − Total Potongan):</span>
                  <span className="font-mono" style={{ color: (totalVolPot - batang.batang.volume_m3) > 0.01 ? 'var(--c-danger)' : 'var(--c-text)' }}>
                    {fmtV(totalVolPot - batang.batang.volume_m3)} m³
                  </span>
                </div>
                {batang.potongan.length > 0 && (
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>
                    Potongan existing: {batang.potongan.map(p => p.id_potongan).join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Tanggal Bucking */}
          {batang && (
            <div className="card p-4">
              <label className="label text-xs">Tanggal Bucking *</label>
              <input className="input w-auto" type="date" value={tglBucking}
                onChange={e => setTglBucking(e.target.value)}/>
            </div>
          )}

          {/* Input potongan */}
          {batang && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color:'var(--c-text2)' }}>
                  Potongan ({potongan.length} buah)
                </div>
                {/* Volume check */}
                <div className="text-xs font-mono px-3 py-1 rounded-full"
                  style={{ background: sisaVol < -0.01 ? 'var(--c-danger-bg)' : 'var(--c-success-bg)',
                           color: sisaVol < -0.01 ? 'var(--c-danger)' : 'var(--c-success)' }}>
                  Total: {fmtV(totalVolPot)} m³ / {fmtV(volInduk)} m³
                  {sisaVol < -0.01 && ' ⚠ Melebihi volume induk!'}
                </div>
              </div>

              {potongan.map((p, i) => {
                const urut = (batang.potongan.length + i + 1).toString().padStart(2,'0')
                return (
                  <div key={i} className="card p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-sm font-mono" style={{ color:'var(--c-accent)' }}>
                        Potongan {idInduk}.{urut}
                      </div>
                      {potongan.length > 2 && (
                        <button onClick={() => hapusPotongan(i)} className="btn btn-danger btn-sm px-2">
                          <Trash2 size={12}/>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {[
                        ['panjang_m',           'Panjang (m) *',       'number'],
                        ['diameter_pangkal_cm', 'D. Pangkal (cm)',      'number'],
                        ['diameter_ujung_cm',   'D. Ujung (cm)',        'number'],
                        ['diameter_rata_cm',    'D. Rata-rata (cm) *',  'number'],
                        ['volume_m3',           'Volume m³ (kosong=auto)', 'number'],
                        ['keterangan',          'Keterangan',           'text'],
                      ].map(([field, label, type]) => (
                        <div key={field}>
                          <label className="label text-xs">{label}</label>
                          <input className="input text-sm" type={type} step="0.01"
                            value={p[field]} placeholder={field==='volume_m3'?'Auto':''}
                            onChange={e => updatePotongan(i, field, e.target.value)}/>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}

              <button onClick={tambahPotongan} className="btn btn-secondary btn-sm w-full">
                <Plus size={14}/> Tambah Potongan
              </button>
            </div>
          )}

          {result && (
            <div className="rounded-xl p-4" style={{
              background: result.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
              border: `1px solid ${result.ok ? '#86efac' : '#fca5a5'}`
            }}>
              <div className="flex items-center gap-2 font-bold text-sm"
                style={{ color: result.ok ? 'var(--c-success)' : 'var(--c-danger)' }}>
                {result.ok ? <CheckCircle2 size={18}/> : <XCircle size={18}/>}
                {result.ok ? `Berhasil! ${result.inserted} potongan disimpan: ${result.inserted_ids?.join(', ')}` : 'Gagal menyimpan'}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 flex-shrink-0"
          style={{ borderTop:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          {batang && !result && (
            <button onClick={simpan} disabled={saving} className="btn btn-primary">
              {saving ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</> : <><Scissors size={14}/> Simpan Bucking</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}


// ══════════════════════════════════════════════════════════
// MODAL UPLOAD EXCEL
// ══════════════════════════════════════════════════════════
function ModalUploadBucking({ onClose, onSuccess }) {
  const [file,    setFile]    = useState(null)
  const [loading, setLoading] = useState(false)
  const [result,  setResult]  = useState(null)
  const inputRef = useRef()

  const doTemplate = async () => {
    const res = await api.get('/bucking/template', { responseType:'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href=url; a.download='PUHH_Template_Bucking.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    const fd = new FormData(); fd.append('file', file)
    try {
      const { data } = await api.post('/bucking/upload', fd, {
        headers: { 'Content-Type':'multipart/form-data' },
        validateStatus: s => s < 500,
      })
      setResult(data)
      if ((data.inserted||0) > 0) setTimeout(onSuccess, 1500)
    } catch (e) {
      setResult({ ok:false, msg: e.response?.data?.error||'Upload gagal', error_detail:[] })
    } finally { setLoading(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Upload Excel Bucking</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Batch bucking dari file Excel</p>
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
              <div className="font-bold text-sm">Download Template Excel Bucking (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">7 kolom: No.Batang Induk · Panjang · D.Pangkal · D.Ujung · D.Rata · Volume · Keterangan</div>
            </div>
          </button>

          {/* Aturan */}
          <div className="rounded-xl p-3 text-xs space-y-1"
            style={{ background:'#fef9c3', border:'1px solid #fde047', color:'#854d0e' }}>
            <div className="font-bold">⚠️ Aturan:</div>
            <div>• Kolom wajib: <strong>No. Batang Induk, Panjang, D. Rata-rata</strong></div>
            <div>• Volume kosong = dihitung otomatis dari D. Rata × Panjang</div>
            <div>• ID potongan otomatis: K1.01, K1.02, dst dari barcode induk</div>
            <div>• Satu batang bisa muncul beberapa baris (masing-masing = 1 potongan)</div>
          </div>

          {/* File picker */}
          {!result && (
            <div onClick={() => inputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer"
              style={{ borderColor: file?'var(--c-success)':'var(--c-border)', background: file?'var(--c-success-bg)':'var(--c-surface2)' }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden"
                onChange={e => { setFile(e.target.files[0]); setResult(null) }}/>
              {file ? (
                <>
                  <CheckCircle2 size={36} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                  <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{file.name}</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>{(file.size/1024).toFixed(1)} KB · Klik untuk ganti</div>
                </>
              ) : (
                <>
                  <Upload size={36} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih file Excel</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>.xlsx saja</div>
                </>
              )}
            </div>
          )}

          {/* Hasil */}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{ background: result.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                       border:`1px solid ${result.ok?'#86efac':'#fca5a5'}` }}>
              <div className="flex items-center gap-2">
                {result.ok ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/> : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color: result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.ok ? `Upload berhasil! ${result.inserted} potongan disimpan` : result.msg || 'Upload gagal'}
                </span>
              </div>
              {result.ok && (
                <div className="grid grid-cols-2 gap-2">
                  {[['Potongan Baru', result.inserted,'var(--c-success)'],['Error',result.errors,'var(--c-danger)']].map(([l,v,c])=>(
                    <div key={l} className="text-center p-2 rounded-lg" style={{ background:'rgba(255,255,255,0.7)' }}>
                      <div className="font-bold text-lg font-mono" style={{ color:c }}>{v}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {result.error_detail?.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {result.error_detail.map((e,i) => (
                    <div key={i} className="text-xs px-2 py-1.5 rounded"
                      style={{ background:'rgba(239,68,68,0.08)', color:'var(--c-danger)' }}>
                      <span className="font-bold">Baris {e.baris} [{e.id_induk}]:</span> {e.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          {!result && (
            <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
              {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Upload size={14}/> Upload Sekarang</>}
            </button>
          )}
          {result?.ok && (
            <button onClick={() => { onSuccess(); onClose() }} className="btn btn-primary">
              Lihat Data
            </button>
          )}
        </div>
      </div>
    </div>
  )
}


// ══════════════════════════════════════════════════════════
// HALAMAN UTAMA BUCKING
// ══════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════
// PANEL REKAPITULASI
// ══════════════════════════════════════════════════════════
function RekapBucking() {
  const [rekap,   setRekap]   = useState(null)
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ bulan:'', tgl_dari:'', tgl_sampai:'' })

  const load = async (f = filters) => {
    setLoading(true)
    try {
      const { data } = await api.get('/bucking/rekap', { params: f })
      setRekap(data)
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  if (loading) return (
    <div className="card p-8 text-center">
      <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
      <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
    </div>
  )
  if (!rekap) return null

  const TblHeader = ({ title }) => (
    <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
      style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
      {title}
    </div>
  )

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text2)' }}>Bulan</div>
            <input className="input w-auto" type="month" value={filters.bulan}
              onChange={e => setFilters(f=>({...f, bulan:e.target.value}))}/>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text2)' }}>Dari Tanggal</div>
            <input className="input w-auto" type="date" value={filters.tgl_dari}
              onChange={e => setFilters(f=>({...f, tgl_dari:e.target.value}))}/>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text2)' }}>Sampai Tanggal</div>
            <input className="input w-auto" type="date" value={filters.tgl_sampai}
              onChange={e => setFilters(f=>({...f, tgl_sampai:e.target.value}))}/>
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => load(filters)}>
            <Search size={13}/> Terapkan
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => {
            const f = { bulan:'', tgl_dari:'', tgl_sampai:'' }
            setFilters(f); load(f)
          }}>Reset</button>
        </div>
      </div>

      {/* Rekap Gabungan: Kelompok Jenis x Kelompok Diameter */}
      <div className="card overflow-hidden">
        <TblHeader title="Rekapitulasi Per Kelompok Jenis & Kelompok Diameter"/>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Kelompok Jenis</th>
                <th>Kelompok Diameter</th>
                <th className="num">Batang</th>
                <th className="num">Vol. Induk (m³)</th>
                <th className="num">Vol. Potongan (m³)</th>
                <th className="num">Selisih (m³)</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const data = rekap.per_kelompok_diameter || []
                if (data.length === 0) return (
                  <tr><td colSpan={6} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                )
                // Group by kelompok_jenis
                const groups = {}
                data.forEach(r => {
                  if (!groups[r.kelompok_jenis]) groups[r.kelompok_jenis] = []
                  groups[r.kelompok_jenis].push(r)
                })
                const rows = []
                Object.entries(groups).forEach(([kel, items]) => {
                  const totalBtg = items.reduce((a,r)=>a+Number(r.batang),0)
                  const totalInduk = items.reduce((a,r)=>a+Number(r.volume_induk),0)
                  const totalPot = items.reduce((a,r)=>a+Number(r.volume_potongan),0)
                  const totalSelisih = items.reduce((a,r)=>a+Number(r.selisih),0)
                  items.forEach((r, i) => {
                    rows.push(
                      <tr key={`${kel}-${r.kel_diam}`}
                        style={{ borderTop: i===0 ? '2px solid var(--c-border)' : undefined }}>
                        {i === 0 && (
                          <td rowSpan={items.length + 1} className="align-top font-bold"
                            style={{ borderRight:'1px solid var(--c-border)', verticalAlign:'middle' }}>
                            {kel==='Meranti'
                              ? <span className="badge badge-teal">Meranti</span>
                              : <span className="badge badge-blue">RC</span>}
                          </td>
                        )}
                        <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{r.kel_diam}</td>
                        <td className="num font-mono">{fmt(r.batang)}</td>
                        <td className="num font-mono">{fmtV(r.volume_induk)}</td>
                        <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_potongan)}</td>
                        <td className="num font-mono" style={{ color: r.selisih > 0.01 ? 'var(--c-danger)' : 'var(--c-text2)' }}>
                          {fmtV(r.selisih)}
                        </td>
                      </tr>
                    )
                  })
                  // Subtotal row per kelompok jenis
                  rows.push(
                    <tr key={`${kel}-total`}
                      style={{ background:'var(--c-surface2)', fontWeight:700, borderTop:'1px solid var(--c-border)' }}>
                      <td className="text-xs uppercase font-bold" style={{ color:'var(--c-text2)' }}>Total {kel}</td>
                      <td className="num font-mono font-bold">{fmt(totalBtg)}</td>
                      <td className="num font-mono font-bold">{fmtV(totalInduk)}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(totalPot)}</td>
                      <td className="num font-mono font-bold" style={{ color: totalSelisih > 0.01 ? 'var(--c-danger)' : 'var(--c-text2)' }}>
                        {fmtV(totalSelisih)}
                      </td>
                    </tr>
                  )
                })
                // Grand total
                const gt = data.reduce((a,r)=>({
                  batang: a.batang+Number(r.batang),
                  vol_induk: a.vol_induk+Number(r.volume_induk),
                  vol_pot: a.vol_pot+Number(r.volume_potongan),
                  selisih: a.selisih+Number(r.selisih),
                }), {batang:0,vol_induk:0,vol_pot:0,selisih:0})
                rows.push(
                  <tr key="grand-total"
                    style={{ background:'var(--c-accent3)', fontWeight:700, borderTop:'2px solid var(--c-accent2)' }}>
                    <td className="font-bold text-xs uppercase" style={{ color:'var(--c-accent)' }}>TOTAL</td>
                    <td className="font-bold text-xs uppercase" style={{ color:'var(--c-accent)' }}>KESELURUHAN</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmt(gt.batang)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(gt.vol_induk)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(gt.vol_pot)}</td>
                    <td className="num font-mono font-bold" style={{ color: gt.selisih > 0.01 ? 'var(--c-danger)' : 'var(--c-accent)' }}>
                      {fmtV(gt.selisih)}
                    </td>
                  </tr>
                )
                return rows
              })()}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per Batang Detail */}
      <div className="card overflow-hidden">
        <TblHeader title="Detail Per Batang Induk"/>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>ID Batang</th><th>Jenis</th><th>Blok</th><th>Kel. Diam</th>
              <th>Tgl Bucking</th>
              <th className="num">Jml Pot.</th>
              <th className="num">Vol. Induk</th>
              <th className="num">Vol. Potongan</th>
              <th className="num">Selisih</th>
            </tr></thead>
            <tbody>
              {rekap.per_batang?.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : rekap.per_batang?.map((r,i) => (
                <tr key={i}>
                  <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.id_batang_induk}</td>
                  <td className="text-xs">{r.jenis||'-'}</td>
                  <td className="text-xs font-mono">{(r.kode_blok||'').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')}</td>
                  <td className="text-xs">{r.kelompok_diameter||'-'}</td>
                  <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{r.tgl_bucking||'-'}</td>
                  <td className="num font-mono">{fmt(r.jml_potongan)}</td>
                  <td className="num font-mono">{fmtV(r.volume_induk)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_potongan)}</td>
                  <td className="num font-mono" style={{ color: r.selisih > 0.01 ? 'var(--c-danger)' : 'var(--c-text2)' }}>
                    {fmtV(r.selisih)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Per Blok */}
        <div className="card overflow-hidden">
          <TblHeader title="Per Blok RKT"/>
          <table className="tbl">
            <thead><tr>
              <th>Blok</th><th className="num">Batang</th><th className="num">Potongan</th>
              <th className="num">Vol. Induk</th><th className="num">Vol. Potongan</th>
            </tr></thead>
            <tbody>
              {rekap.per_blok?.map((r,i) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{(r.blok||'-').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')}</td>
                  <td className="num font-mono">{fmt(r.batang)}</td>
                  <td className="num font-mono">{fmt(r.potongan)}</td>
                  <td className="num font-mono">{fmtV(r.volume_induk)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_potongan)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Per Bulan */}
        <div className="card overflow-hidden">
          <TblHeader title="Per Bulan"/>
          <table className="tbl">
            <thead><tr><th>Bulan</th><th className="num">Batang</th><th className="num">Potongan</th><th className="num">Volume</th></tr></thead>
            <tbody>
              {rekap.per_bulan?.length === 0 ? (
                <tr><td colSpan={4} className="text-center py-4" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : rekap.per_bulan?.map((r,i) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{r.bulan}</td>
                  <td className="num font-mono">{fmt(r.batang)}</td>
                  <td className="num font-mono">{fmt(r.potongan)}</td>
                  <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}


export default function BuckingPage({ embedded = false }) {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [data,    setData]    = useState([])
  const [loading, setLoading] = useState(true)
  const [page,    setPage]    = useState(1)
  const [pagination, setPagination] = useState({ total:0, total_pages:1 })
  const [stats,   setStats]   = useState(null)
  const [filter,  setFilter]  = useState({ q:'', blok:'', status:'', tgl_dari:'', tgl_sampai:'' })
  const [inputQ,  setInputQ]  = useState('')
  const [showManual, setShowManual] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [tab,       setTab]       = useState('data')
  const [exporting, setExporting] = useState(false)
  const [showHistory,  setShowHistory]  = useState(false)
  const [historyRec,   setHistoryRec]   = useState(null)

  const load = useCallback(async (p=1) => {
    setLoading(true)
    try {
      const { data: res } = await api.get('/bucking', { params: { page:p, per_page:50, ...filter } })
      setData(res.data)
      setPagination(res.pagination)
    } catch {} finally { setLoading(false) }
  }, [filter])

  const loadStats = async () => {
    try {
      const { data } = await api.get('/bucking/stats')
      setStats(data)
    } catch {}
  }

  useEffect(() => { load(1); loadStats() }, [load])

  const hapus = async (id, id_pot) => {
    if (!await confirmDialog({ title: 'Hapus Potongan', message: `Hapus potongan ${id_pot}?`, confirmText: 'Ya, Hapus' })) return
    try {
      await api.delete(`/bucking/${id}`)
      load(page); loadStats()
    } catch {}
  }

  const onRefresh = () => { load(1); loadStats() }

  const doExport = async () => {
    setExporting(true)
    try {
      const res = await api.get('/bucking/export', { params: filter, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href    = url
      a.download = `PUHH_Data_Bucking_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch { toast.error('Gagal export data') } finally { setExporting(false) }
  }

  return (
    <div className={embedded ? 'space-y-4' : 'page-enter space-y-4'}>
      {showManual && <ModalBucking onClose={() => setShowManual(false)} onSuccess={onRefresh}/>}
      {showUpload && <ModalUploadBucking onClose={() => setShowUpload(false)} onSuccess={onRefresh}/>}

      {/* Header - hanya tampil jika standalone (bukan embedded) */}
      {!embedded && (
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display font-bold text-2xl tracking-wide flex items-center gap-2" style={{ color:'var(--c-text)' }}>
              <Scissors size={22} style={{ color:'var(--c-accent)' }}/> BUCKING
            </h1>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              Pemecahan batang LHP menjadi potongan-potongan siap jual
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={onRefresh} className="btn btn-secondary btn-sm">
              <RefreshCw size={13}/> Refresh
            </button>
            {hasRole('operator') && (
              <>
                <button onClick={() => setShowUpload(true)} className="btn btn-secondary btn-sm">
                  <Upload size={13}/> Upload Excel
                </button>
                <button onClick={() => setShowManual(true)} className="btn btn-primary btn-sm">
                  <Scissors size={13}/> Input Bucking
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Toolbar jika embedded */}
      {embedded && (
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            Pemecahan batang LHP menjadi potongan-potongan siap jual
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={onRefresh} className="btn btn-secondary btn-sm">
              <RefreshCw size={13}/> Refresh
            </button>
            {hasRole('operator') && (
              <>
                <button onClick={() => setShowUpload(true)} className="btn btn-secondary btn-sm">
                  <Upload size={13}/> Upload Excel
                </button>
                <button onClick={() => setShowManual(true)} className="btn btn-primary btn-sm">
                  <Scissors size={13}/> Input Bucking
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { l:'Batang Dibucking',  v:fmt(stats.total_batang_dibucking), c:'var(--c-accent)' },
            { l:'Total Potongan',    v:fmt(stats.total_potongan),         c:'var(--c-blue)' },
            { l:'Total Volume',      v:fmtV(stats.total_volume)+' m³',   c:'var(--c-blue)' },
            { l:'Potongan Aktif',    v:fmt(stats.potongan_aktif),         c:'#16a34a' },
            { l:'Potongan Terjual',  v:fmt(stats.potongan_terjual),       c:'#7c3aed' },
          ].map(({ l,v,c }) => (
            <div key={l} className="card p-3">
              <div className="font-bold text-sm font-mono" style={{ color:c }}>{v}</div>
              <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>{l}</div>
            </div>
          ))}
        </div>
      )}

      {/* Tab switcher */}
      <div className="flex gap-1 p-1 rounded-xl w-fit"
        style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[{key:'data',label:'Data Bucking'},{key:'rekap',label:'Rekapitulasi'}].map(({key,label}) => (
          <button key={key} onClick={() => setTab(key)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all"
            style={{ background:tab===key?'var(--c-surface)':'transparent',
                     color:tab===key?'var(--c-accent)':'var(--c-text2)',
                     boxShadow:tab===key?'var(--shadow-sm)':'none' }}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'rekap' && <RekapBucking />}
      {tab === 'data' && <>

      {/* Filter */}
      <div className="card p-4 space-y-3">
        {/* Baris 1: pencarian + status */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-48">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
            <input className="input pl-9" placeholder="Cari ID potongan, batang induk…"
              value={inputQ} onChange={e => setInputQ(e.target.value)}
              onKeyDown={e => e.key==='Enter' && (setFilter(f=>({...f,q:inputQ})),setPage(1))}/>
          </div>
          <select className="input w-auto" value={filter.status}
            onChange={e => { setFilter(f=>({...f,status:e.target.value})); setPage(1) }}>
            <option value="">Semua Status</option>
            <option value="AKTIF">Aktif</option>
            <option value="TERJUAL">Terjual</option>
            <option value="VOID">Void</option>
          </select>
          <button className="btn btn-primary btn-sm"
            onClick={() => { setFilter(f=>({...f,q:inputQ})); setPage(1) }}>
            <Search size={13}/> Cari
          </button>
          <button className="btn btn-secondary btn-sm"
            onClick={() => { setFilter({q:'',blok:'',status:'',tgl_dari:'',tgl_sampai:''}); setInputQ(''); setPage(1) }}>
            Reset
          </button>
        </div>
        {/* Baris 2: filter tanggal + export */}
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <div className="text-xs mb-1 flex items-center gap-1" style={{ color:'var(--c-text2)' }}>
              <Calendar size={11}/> Dari Tanggal
            </div>
            <input className="input w-auto" type="date" value={filter.tgl_dari}
              onChange={e => { setFilter(f=>({...f,tgl_dari:e.target.value})); setPage(1) }}/>
          </div>
          <div>
            <div className="text-xs mb-1 flex items-center gap-1" style={{ color:'var(--c-text2)' }}>
              <Calendar size={11}/> Sampai Tanggal
            </div>
            <input className="input w-auto" type="date" value={filter.tgl_sampai}
              onChange={e => { setFilter(f=>({...f,tgl_sampai:e.target.value})); setPage(1) }}/>
          </div>
          {(filter.tgl_dari || filter.tgl_sampai) && (
            <div className="text-xs px-2 py-1 rounded-lg font-medium self-end mb-0.5"
              style={{ background:'var(--c-accent3)', color:'var(--c-accent)', border:'1px solid var(--c-accent2)' }}>
              {filter.tgl_dari && filter.tgl_sampai
                ? `${filter.tgl_dari} s/d ${filter.tgl_sampai}`
                : filter.tgl_dari ? `≥ ${filter.tgl_dari}` : `≤ ${filter.tgl_sampai}`}
            </div>
          )}
          <div className="flex-1"/>
          <button onClick={doExport} disabled={exporting} className="btn btn-secondary btn-sm"
            title="Export ke Excel sesuai filter aktif">
            {exporting
              ? <><RefreshCw size={13} className="animate-spin"/> Mengexport…</>
              : <><FileSpreadsheet size={13}/> Export Excel</>}
          </button>
        </div>
      </div>

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            {loading ? 'Memuat…' : `${fmt(pagination.total)} potongan`}
          </span>
          <span className="text-xs" style={{ color:'var(--c-text3)' }}>
            Hal {page}/{pagination.total_pages}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>ID Potongan</th>
                <th>Batang Induk</th>
                <th>ID Barcode</th>
                <th>Jenis</th>
                <th>Blok / Petak</th>
                <th>Tgl Bucking</th>
                <th className="num">Urut</th>
                <th className="num">Panjang (m)</th>
                <th className="num">D.Pangkal</th>
                <th className="num">D.Ujung</th>
                <th className="num">D.Rata (cm)</th>
                <th className="num">Volume m³</th>
                <th>Status</th>
                <th>Ket.</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={15} className="text-center py-12">
                  <RefreshCw size={22} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat data…</div>
                </td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={15} className="text-center py-14">
                  <Scissors size={36} className="mx-auto mb-3" style={{ color:'var(--c-text3)' }}/>
                  <div className="font-semibold text-sm mb-1" style={{ color:'var(--c-text2)' }}>Belum ada data bucking</div>
                  {hasRole('operator') && (
                    <button onClick={() => setShowManual(true)} className="btn btn-primary btn-sm mt-2">
                      <Scissors size={13}/> Input Bucking Pertama
                    </button>
                  )}
                </td></tr>
              ) : data.map(row => (
                <tr key={row.id}>
                  <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{row.id_potongan}</td>
                  <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{row.id_batang_induk}</td>
                  <td className="font-mono text-xs" style={{ color:'var(--c-text3)' }}>{row.id_barcode_potongan||'-'}</td>
                  <td className="font-medium text-xs">{row.jenis||'-'}</td>
                  <td className="text-xs">
                    <div>{(row.kode_blok||'').replace('THPB-KUKAR-','').replace('TPTJ-KUKAR-','')}</div>
                    <div style={{ color:'var(--c-text2)' }}>Petak {row.petak||'-'}</div>
                  </td>
                  <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{row.tanggal_bucking||'-'}</td>
                  <td className="num font-mono">{row.no_urut_potongan}</td>
                  <td className="num font-mono">{fmtD(row.panjang_m)}</td>
                  <td className="num font-mono">{fmtD(row.diameter_pangkal_cm)}</td>
                  <td className="num font-mono">{fmtD(row.diameter_ujung_cm)}</td>
                  <td className="num font-mono font-bold">{fmtD(row.diameter_rata_cm)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(row.volume_m3)}</td>
                  <td><BadgeStatus val={row.status}/></td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{row.keterangan||'-'}</td>
                  <td className="ctr">
                    <div className="flex gap-1 justify-center">
                      <button onClick={() => { setHistoryRec(row); setShowHistory(true) }}
                        className="btn btn-secondary btn-sm px-2" title="Riwayat">
                        <History size={12}/>
                      </button>
                      {hasRole('operator') && row.status !== 'TERJUAL' && (
                        <button onClick={() => hapus(row.id, row.id_potongan)}
                          className="btn btn-danger btn-sm px-2"><Trash2 size={12}/></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pagination.total_pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-4"
            style={{ borderTop:'1px solid var(--c-border)' }}>
            <button className="page-btn" disabled={page<=1} onClick={() => { setPage(p=>p-1); load(page-1) }}>
              <ChevronLeft size={14}/>
            </button>
            {Array.from({ length: Math.min(7, pagination.total_pages) }, (_,i) => {
              let p = pagination.total_pages<=7||page<=4 ? i+1
                    : page>=pagination.total_pages-3 ? pagination.total_pages-6+i
                    : page-3+i
              return (
                <button key={p} className={`page-btn ${page===p?'active':''}`}
                  onClick={() => { setPage(p); load(p) }}>{p}</button>
              )
            })}
            <button className="page-btn" disabled={page>=pagination.total_pages}
              onClick={() => { setPage(p=>p+1); load(page+1) }}>
              <ChevronRight size={14}/>
            </button>
          </div>
        )}
      </div>
    </> }
      {showHistory && historyRec && (
        <HistoryModal tabel="t_bucking" recordId={historyRec.id_potongan}
          label={historyRec.id_potongan} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}

import { useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import {
  Search, Download, RefreshCw, Trash2, CheckCircle2, XCircle,
  ChevronLeft, ChevronRight, Upload, X, Plus, Scissors, AlertCircle,
  FileSpreadsheet, Calendar, History,
} from 'lucide-react'
import api, { pesanGalat } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import KpiStrip from '../components/KpiStrip'
import HistoryModal from '../components/HistoryModal'
import TombolPratinjau from '../components/TombolPratinjau'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut, {Halaman, type Kolom } from '../components/TabelAtribut'

import { fmtNum as fmt, fmtVol as fmtV, fmtDiam as fmtD } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { BuckingRow, DaftarHalaman } from '../types/entities'
import Spinner from '../components/Spinner'
import { tinggiVh } from '../utils/tinggi'
import { usePopupTutup } from '../hooks/usePopupTutup'
function BadgeStatus({ val }: { val: string }) {
  const map: Record<string, Rec> = {
    AKTIF:   { bg:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', border:'var(--t-hijau-garis)' },
    TERJUAL: { bg:'var(--t-biru-bg)', color:'var(--t-biru-tx)', border:'var(--t-biru-garis)' },
    VOID:    { bg:'var(--t-merah-bg)', color:'var(--t-merah-tx2)', border:'var(--t-merah-garis)' },
  }
  const s = map[val] || { bg:'var(--t-abu-bg)', color:'var(--t-abu-tx)', border:'var(--t-abu-garis)' }
  return <span className="badge text-xs" style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}` }}>{val}</span>
}

// ══════════════════════════════════════════════════════════
// MODAL INPUT MANUAL BUCKING
// ══════════════════════════════════════════════════════════
function ModalBucking({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [idInduk, setIdInduk]   = useState('')
  const [batang,  setBatang]    = useState<Rec | null>(null)
  const [loading, setLoading]   = useState(false)
  const [saving,  setSaving]    = useState(false)
  const [error,   setError]     = useState('')
  const [result,  setResult]    = useState<Rec | null>(null)
  const [tglBucking, setTglBucking] = useState(new Date().toISOString().slice(0,10))
  const [potongan, setPotongan] = useState([
    { panjang_m:'', diameter_pangkal_cm:'', diameter_ujung_cm:'', diameter_rata_cm:'', volume_m3:'', keterangan:'' },
    { panjang_m:'', diameter_pangkal_cm:'', diameter_ujung_cm:'', diameter_rata_cm:'', volume_m3:'', keterangan:'' },
  ])

  const cariInput = useRef<HTMLInputElement>(null)

  const cariBatang = async () => {
    if (!idInduk.trim()) return
    setLoading(true); setError(''); setBatang(null)
    try {
      const { data } = await api.get(`/bucking/batang/${idInduk.trim().toUpperCase()}`)
      setBatang(data)
    } catch (e) {
      setError(pesanGalat(e, 'Batang tidak ditemukan'))
    } finally { setLoading(false) }
  }

  const updatePotongan = (i: number, field: string, val: any) => {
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

  const hapusPotongan = (i: number) => { if (potongan.length > 2) setPotongan(potongan.filter((_,idx)=>idx!==i)) }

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
      setError(pesanGalat(e, 'Gagal menyimpan'))
    } finally { setSaving(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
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
                    ['Blok',         (batang.batang.kode_blok||'')],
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
                    Potongan existing: {batang.potongan.map((p: Rec) => p.id_potongan).join(', ')}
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
                            value={(p as Rec)[field]} placeholder={field==='volume_m3'?'Auto':''}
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
              border: `1px solid ${result.ok ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}`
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
function ModalUploadBucking({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [file,    setFile]    = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [result,  setResult]  = useState<Rec | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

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
      setResult({ ok:false, msg: e.response?.data?.error||'Unggah gagal', error_detail:[] })
    } finally { setLoading(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Unggah Excel Bucking</h2>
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
              <div className="font-bold text-sm">Unduh Template Excel Bucking (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">7 kolom: No.Batang Induk · Panjang · D.Pangkal · D.Ujung · D.Rata · Volume · Keterangan</div>
            </div>
          </button>

          {/* Aturan */}
          <div className="rounded-xl p-3 text-xs space-y-1"
            style={{ background:'var(--t-kuning-bg)', border:'1px solid var(--t-kuning-garis)', color:'var(--t-kuning-tx)' }}>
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
                onChange={e => { setFile(e.target.files?.[0] ?? null); setResult(null) }}/>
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
                       border:`1px solid ${result.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}` }}>
              <div className="flex items-center gap-2">
                {result.ok ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/> : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color: result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.ok ? `Unggah berhasil! ${result.inserted} potongan disimpan` : result.msg || 'Unggah gagal'}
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
                  {result.error_detail.map((e: Rec,i: number) => (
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
              {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Upload size={14}/> Unggah Sekarang</>}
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
  const [rekap,   setRekap]   = useState<Rec | null>(null)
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
      <Spinner size={32} className="ld-tengah mb-2" />
      <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
    </div>
  )
  if (!rekap) return null

  const TblHeader = ({ title }: { title: ReactNode }) => (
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
                const groups: Rec = {}
                data.forEach((r: Rec) => {
                  if (!groups[r.kelompok_jenis]) groups[r.kelompok_jenis] = []
                  groups[r.kelompok_jenis].push(r)
                })
                const rows: ReactNode[] = []
                Object.entries(groups as Record<string, Rec[]>).forEach(([kel, items]) => {
                  const totalBtg = items.reduce((a: number,r: Rec)=>a+Number(r.batang),0)
                  const totalInduk = items.reduce((a: number,r: Rec)=>a+Number(r.volume_induk),0)
                  const totalPot = items.reduce((a: number,r: Rec)=>a+Number(r.volume_potongan),0)
                  const totalSelisih = items.reduce((a: number,r: Rec)=>a+Number(r.selisih),0)
                  items.forEach((r: Rec, i: number) => {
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
                const gt = data.reduce((a: Rec,r: Rec)=>({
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
              <th>Tanggal Bucking</th>
              <th className="num">Jml Pot.</th>
              <th className="num">Vol. Induk</th>
              <th className="num">Vol. Potongan</th>
              <th className="num">Selisih</th>
            </tr></thead>
            <tbody>
              {rekap.per_batang?.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              ) : rekap.per_batang?.map((r: Rec,i: number) => (
                <tr key={i}>
                  <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.id_batang_induk}</td>
                  <td className="text-xs">{r.jenis||'-'}</td>
                  <td className="text-xs font-mono">{(r.kode_blok||'')}</td>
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
              {rekap.per_blok?.map((r: Rec,i: number) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{(r.blok||'-')}</td>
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
              ) : rekap.per_bulan?.map((r: Rec,i: number) => (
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
  const [data,    setData]    = useState<BuckingRow[]>([])
  const [loading, setLoading] = useState(true)
  const [page,    setPage]    = useState(1)
  const [pagination, setPagination] = useState({ total:0, total_pages:1 })
  const [stats,   setStats]   = useState<Rec | null>(null)
  const [filter,  setFilter]  = useState({ q:'', blok:'', status:'', tgl_dari:'', tgl_sampai:'' })
  const [inputQ,  setInputQ]  = useState('')
  const [showManual, setShowManual] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [tab,       setTab]       = useState('data')
  const [showHistory,  setShowHistory]  = useState(false)
  const [historyRec,   setHistoryRec]   = useState<Rec | null>(null)

  const load = useCallback(async (p=1) => {
    setLoading(true)
    try {
      const { data: res } = await api.get<DaftarHalaman<BuckingRow>>('/bucking', { params: { page:p, per_page:50, ...filter } })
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

  const hapus = async (id: string, id_pot: any) => {
    if (!await confirmDialog({ title: 'Hapus Potongan', message: `Hapus potongan ${id_pot}?`, confirmText: 'Ya, Hapus' })) return
    try {
      await api.delete(`/bucking/${id}`)
      load(page); loadStats()
    } catch {}
  }

  const onRefresh = () => { load(1); loadStats() }

  // querystring dari filter aktif - dipakai tombol unduh maupun pratinjau
  const qsFilter = (f: any) => new URLSearchParams(
    Object.entries(f || {}).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => [k, String(v)]))

  const keHal = (p: any) => { setPage(p); load(p) }
  const cari = () => { setFilter(f => ({ ...f, q: inputQ })); setPage(1) }
  const bersihkan = () => { setFilter({q:'',blok:'',status:'',tgl_dari:'',tgl_sampai:''}); setInputQ(''); setPage(1) }

  // Saat tertanam di LHP, pita & panel tetap milik LHP (nilai false = lewati).
  usePitaHalaman(embedded ? false : [
    { label: 'Tampilan',
      utama: { ikon: Scissors, teks: 'Data\nBucking', aktif: tab === 'data', aksi: () => setTab('data') },
      kecil: [
        { ikon: FileSpreadsheet, teks: 'Rekapitulasi', aksi: () => setTab('rekap') },
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: onRefresh },
      ] },
    hasRole('operator') && { label: 'Tambah',
      utama: { ikon: Plus, teks: 'Input\nBucking', aksi: () => setShowManual(true) },
      kecil: [{ ikon: Upload, teks: 'Unggah Excel', aksi: () => setShowUpload(true) }] },
    { label: 'Cetak & Ekspor',
      render: <TombolPratinjau target={() => `/api/bucking/export?${qsFilter(filter)}`}/> },
  ], [embedded, tab, filter])

  // tertanam = panel milik induk; tab Rekap punya isinya sendiri → panel disembunyikan
  usePanelSamping(embedded ? false : tab !== 'data' ? null : (
    <>
      <GrupPanel label="Pencarian">
        <input aria-label="Pencarian" className="input" placeholder="ID potongan, batang induk…"
          value={inputQ} onChange={e => setInputQ(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && cari()}/>
        <button className="btn btn-primary btn-sm" onClick={cari}><Search size={13}/> Cari</button>
      </GrupPanel>
      <GrupPanel label="Penyaring" aktif={[filter.status, filter.tgl_dari, filter.tgl_sampai].filter(Boolean).length}>
        <select aria-label="Status" className="input" value={filter.status}
          onChange={e => { setFilter(f=>({...f,status:e.target.value})); setPage(1) }}>
          <option value="">Semua status</option>
          <option value="AKTIF">Aktif</option>
          <option value="TERJUAL">Terjual</option>
          <option value="VOID">Void</option>
        </select>
        <label className="pf-label">Dari tanggal</label>
        <input aria-label="Dari tanggal" className="input" type="date" value={filter.tgl_dari}
          onChange={e => { setFilter(f=>({...f,tgl_dari:e.target.value})); setPage(1) }}/>
        <label className="pf-label">Sampai tanggal</label>
        <input aria-label="Sampai tanggal" className="input" type="date" value={filter.tgl_sampai}
          onChange={e => { setFilter(f=>({...f,tgl_sampai:e.target.value})); setPage(1) }}/>
        <button className="btn btn-secondary btn-sm" onClick={bersihkan}>Bersihkan penyaring</button>
      </GrupPanel>
      {stats && (
        <GrupPanel label="Ringkasan">
          <RingkasPanel label="Batang dibucking" nilai={fmt(stats.total_batang_dibucking)} />
          <RingkasPanel label="Total potongan" nilai={fmt(stats.total_potongan)} />
          <RingkasPanel label="Potongan aktif" nilai={fmt(stats.potongan_aktif)} />
          <RingkasPanel label="Potongan terjual" nilai={fmt(stats.potongan_terjual)} />
          <RingkasPanel label="Volume" nilai={`${fmtV(stats.total_volume)} m³`} tebal />
        </GrupPanel>
      )}
    </>
  ), [embedded, tab, inputQ, filter, stats])

  useStatusHalaman(embedded ? false : `${fmt(pagination.total)} potongan · halaman ${page} dari ${pagination.total_pages}`,
    [embedded, pagination, page])

  const kolom: (Kolom<BuckingRow> | false)[] = [
    { kunci: 'id_potongan', label: 'ID Potongan', lebar: 110,
      render: (r: any) => <span className="font-mono font-bold" style={{ color:'var(--c-accent)' }}>{r.id_potongan}</span> },
    { kunci: 'id_batang_induk', label: 'Batang Induk', lebar: 100 },
    { kunci: 'id_barcode_potongan', label: 'ID Barcode', lebar: 200 },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'kode_blok', label: 'Blok', lebar: 150 },
    { kunci: 'petak', label: 'Petak', lebar: 65 },
    { kunci: 'tanggal_bucking', label: 'Tanggal Bucking', lebar: 120 },
    { kunci: 'no_urut_potongan', label: 'Urut', lebar: 50, num: true },
    { kunci: 'panjang_m', label: 'Panjang (m)', lebar: 85, num: true, format: fmtD },
    { kunci: 'diameter_pangkal_cm', label: 'D.Pangkal', lebar: 75, num: true, format: fmtD },
    { kunci: 'diameter_ujung_cm', label: 'D.Ujung', lebar: 70, num: true, format: fmtD },
    { kunci: 'diameter_rata_cm', label: 'D.Rata (cm)', lebar: 85, num: true, format: fmtD },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 95, num: true, nilai: (r: any) => Number(r.volume_m3) || 0,
      format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'status', label: 'Status', lebar: 85, render: (r: any) => <BadgeStatus val={r.status}/> },
    { kunci: 'keterangan', label: 'Ket.', lebar: 120 },
    { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => { setHistoryRec(r); setShowHistory(true) }} className="ta-alat" title="Riwayat"><History size={12}/></button>
          {hasRole('operator') && r.status !== 'TERJUAL' && (
            <button onClick={() => hapus(r.id, r.id_potongan)} className="ta-alat" title="Hapus" style={{ color:'var(--c-danger)' }}><Trash2 size={12}/></button>
          )}
        </span>) },
  ]

  return (
    <div className={embedded ? 'space-y-3' : 'page-enter space-y-3'}>
      {stats && (
        <KpiStrip items={[
          { label: 'Batang Dibucking', ikon: Scissors, warna: 'var(--c-accent2)', nilai: fmt(stats.total_batang_dibucking) },
          { label: 'Total Potongan', nilai: fmt(stats.total_potongan) },
          { label: 'Total Volume', nilai: `${fmtV(stats.total_volume)} m³` },
          { label: 'Potongan Aktif', warna: '#16a34a', nilai: fmt(stats.potongan_aktif) },
          { label: 'Potongan Terjual', warna: '#7c3aed', nilai: fmt(stats.potongan_terjual) },
        ]} />
      )}
      {showManual && <ModalBucking onClose={() => setShowManual(false)} onSuccess={onRefresh}/>}
      {showUpload && <ModalUploadBucking onClose={() => setShowUpload(false)} onSuccess={onRefresh}/>}

      {/* Toolbar jika embedded */}
      {embedded && (
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            Pemecahan batang LHP menjadi potongan-potongan siap jual
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={onRefresh} className="btn btn-secondary btn-sm">
              <RefreshCw size={13}/> Muat ulang
            </button>
            {hasRole('operator') && (
              <>
                <button onClick={() => setShowUpload(true)} className="btn btn-secondary btn-sm">
                  <Upload size={13}/> Unggah Excel
                </button>
                <button onClick={() => setShowManual(true)} className="btn btn-primary btn-sm">
                  <Scissors size={13}/> Input Bucking
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab hanya saat tertanam; berdiri sendiri, tab ada di pita */}
      {embedded && (
        <div className="flex gap-1 p-1 rounded-lg w-fit"
          style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
          {[{key:'data',label:'Data Bucking'},{key:'rekap',label:'Rekapitulasi'}].map(({key,label}) => (
            <button key={key} onClick={() => setTab(key)}
              className="px-3 py-1 rounded text-xs font-semibold"
              style={{ background:tab===key?'var(--c-surface)':'transparent',
                       color:tab===key?'var(--c-accent)':'var(--c-text2)' }}>
              {label}
            </button>
          ))}
        </div>
      )}

      {tab === 'rekap' && <RekapBucking />}
      {tab === 'data' && <>

      {/* Penyaring ringkas hanya saat tertanam — berdiri sendiri ada di panel kiri */}
      {embedded && (
        <div className="flex flex-wrap gap-2 items-center">
          <input className="input" style={{ width: 220 }} placeholder="Cari ID potongan, batang induk…"
            value={inputQ} onChange={e => setInputQ(e.target.value)}
            onKeyDown={e => e.key==='Enter' && cari()}/>
          <select className="input w-auto" value={filter.status}
            onChange={e => { setFilter(f=>({...f,status:e.target.value})); setPage(1) }}>
            <option value="">Semua status</option>
            <option value="AKTIF">Aktif</option>
            <option value="TERJUAL">Terjual</option>
            <option value="VOID">Void</option>
          </select>
          <input className="input w-auto" type="date" value={filter.tgl_dari} title="Dari tanggal"
            onChange={e => { setFilter(f=>({...f,tgl_dari:e.target.value})); setPage(1) }}/>
          <input className="input w-auto" type="date" value={filter.tgl_sampai} title="Sampai tanggal"
            onChange={e => { setFilter(f=>({...f,tgl_sampai:e.target.value})); setPage(1) }}/>
          <button className="btn btn-primary btn-sm" onClick={cari}><Search size={13}/> Cari</button>
          <button className="btn btn-secondary btn-sm" onClick={bersihkan}>Reset</button>
          <div className="flex-1"/>
          <TombolPratinjau target={() => `/api/bucking/export?${qsFilter(filter)}`}/>
        </div>
      )}

      <TabelAtribut
        chip={[
          { label: 'Cari', nilai: filter.q, hapus: () => { setFilter(f => ({ ...f, q: '' })); setInputQ(''); setPage(1) } },
          { label: 'Status', nilai: filter.status, hapus: () => { setFilter(f => ({ ...f, status: '' })); setPage(1) } },
          { label: 'Tanggal', nilai: (filter.tgl_dari || filter.tgl_sampai) && `${filter.tgl_dari || '…'} s/d ${filter.tgl_sampai || '…'}`,
            hapus: () => { setFilter(f => ({ ...f, tgl_dari: '', tgl_sampai: '' })); setPage(1) } },
        ]} bersihkan={bersihkan}
       
        judul="Data bucking — potongan"
        kolom={kolom} baris={data} kunciBaris="id"
        memuat={loading} kosong="Belum ada data bucking"
        nomorAwal={(page - 1) * 50}
        tinggi={embedded ? tinggiVh(360) : undefined}
        gayaBaris={r => r.status === 'VOID' ? { opacity: .55 } : undefined}
        kaki={<Halaman hal={page} jumlahHal={pagination.total_pages} total={pagination.total} onHal={keHal} />}
      />
    </> }
      {showHistory && historyRec && (
        <HistoryModal tabel="t_bucking" recordId={historyRec.id_potongan}
          label={historyRec.id_potongan} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}

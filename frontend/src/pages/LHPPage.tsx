import React, { useEffect, useState, useCallback, useRef, type CSSProperties, type FormEvent } from 'react'
import { useTabUrl } from '../hooks/useTabUrl'
import {
  Search, Plus, Download, RefreshCw, Eye, Trash2,
  FileCheck, ArrowRight, CheckCircle2, XCircle, ChevronLeft,
  ChevronRight, TreePine, AlertCircle, Layers, Upload, X,
  Scissors, Package, BarChart3, Edit2, Save, BarChart2,
  FileSpreadsheet, Calendar, History, ChevronDown,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import BuckingPage from './BuckingPage'
import HistoryModal from '../components/HistoryModal'
import KpiStrip from '../components/KpiStrip'
import TombolPratinjau from '../components/TombolPratinjau'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut, {Halaman, type Kolom } from '../components/TabelAtribut'
import { useConfirm } from '../components/ConfirmModal'

// querystring dari objek filter (nilai kosong dibuang) - dipakai semua tombol
// pratinjau di halaman ini
function qsFilter(f: any) {
  return new URLSearchParams(
    Object.entries(f || {}).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => [k, String(v)]))
}

// ── Format helpers ──────────────────────────────────────
import { fmtNum as fmt, fmtVol as fmtV, fmtDiam as fmtD } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { LhpBatang, DaftarHalaman } from '../types/entities'
import Spinner from '../components/Spinner'
import { usePopupTutup } from '../hooks/usePopupTutup'
// Daftar blok LENGKAP dari data nyata (LHP+pengukuran) — bukan hardcode.
function useBlokOptions() {
  const [blok, setBlok] = useState<string[]>([])
  useEffect(() => { api.get('/master/blok-terpakai').then(r => setBlok(r.data || [])).catch(() => {}) }, [])
  return blok
}

function BadgeStatus({ val }: { val: any }) {
  const map: Record<string, Rec> = {
    AKTIF:   { bg:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', border:'var(--t-hijau-garis)', label:'AKTIF' },
    TERJUAL: { bg:'var(--t-biru-bg)', color:'var(--t-biru-tx)', border:'var(--t-biru-garis)', label:'TERJUAL' },
    VOID:    { bg:'var(--t-merah-bg)', color:'var(--t-merah-tx2)', border:'var(--t-merah-garis)', label:'VOID' },
  }
  const s = map[val] || { bg:'var(--t-abu-bg)', color:'var(--t-abu-tx)', border:'var(--t-abu-garis)', label:val }
  return <span className="badge text-xs" style={{ background:s.bg, color:s.color, border:`1px solid ${s.border}` }}>{s.label}</span>
}
function BadgeKelompok({ val }: { val: any }) {
  return val==='Meranti'
    ? <span className="badge badge-teal">{val}</span>
    : <span className="badge badge-blue">{val}</span>
}
function BadgeLhc({ val }: { val: any }) {
  return val==='SUDAH_LHP'
    ? <span className="badge text-xs" style={{ background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', border:'1px solid var(--t-hijau-garis)' }}>✓ LHP</span>
    : <span className="badge text-xs" style={{ background:'var(--t-kuning-bg)', color:'var(--t-kuning-tx)', border:'1px solid var(--t-kuning-garis)' }}>Belum LHP</span>
}

// ══════════════════════════════════════════════════════
// MODAL GENERATE DARI LHC
// ══════════════════════════════════════════════════════
function ModalGeneratePengukuran({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [step, setStep]         = useState(1)   // 1=filter&pilih, 2=konfig, 3=hasil
  const [loading, setLoading]   = useState(false)
  const [data, setData]         = useState<Rec[]>([])
  const [summary, setSummary]   = useState<Rec[]>([])
  const [selected, setSelected] = useState(new Set())
  const [blokFilter, setBlokFilter] = useState('')
  const [blokList, setBlokList] = useState<Rec[]>([])
  const [result, setResult]     = useState<Rec | null>(null)
  const [konfig, setKonfig]     = useState({
    no_lhp: '',
    tanggal_lhp: new Date().toISOString().slice(0,10),
    tahun_produksi: new Date().getFullYear(),
    tpk_hutan: 'TPK-HTN-KM88',
    prefix_id: `A${String(new Date().getFullYear()).slice(2)}`,
    kontraktor: '',
  })

  // Load blok list dari master
  useEffect(() => {
    api.get('/master/dropdown').then(r => setBlokList(r.data.blok || [])).catch(()=>{})
    loadLHC()
  }, [])

  const [cariPengukuran, setCariPengukuran] = useState('')

  const loadLHC = async (blok='', cari='') => {
    setLoading(true)
    try {
      const { data: res } = await api.get('/pengukuran', {
        params: { blok, q: cari, per_page: 200, kelompok: '' }
      })
      // Load semua halaman
      let allData = res.data || []
      const totalPages = res.total_pages || 1
      for (let p = 2; p <= Math.min(totalPages, 50); p++) {
        const { data: r2 } = await api.get('/pengukuran', {
          params: { blok, q: cari, per_page: 200, page: p }
        })
        allData = [...allData, ...(r2.data || [])]
      }
      setData(allData.filter((r: Rec) => r.status_lhp === 'BELUM_LHP' || !r.status_lhp))
      setSummary([])
    } catch {} finally { setLoading(false) }
  }

  const toggleAll = () => {
    if (selected.size === data.length) setSelected(new Set())
    else setSelected(new Set(data.map(r => r.id)))
  }
  const toggle = (id: string) => {
    const s = new Set(selected)
    s.has(id) ? s.delete(id) : s.add(id)
    setSelected(s)
  }

  const doGenerate = async () => {
    if (selected.size === 0) return
    setLoading(true)
    try {
      const { data: res } = await api.post('/lhp/generate-dari-pengukuran', {
        pengukuran_ids: [...selected],
        ...konfig,
      })
      setResult(res)
      setStep(3)
    } catch (err) {
      setResult({ ok:false, pesan: err.response?.data?.error || 'Gagal generate' })
      setStep(3)
    } finally { setLoading(false) }
  }

  // Rekap yang dipilih
  const selectedRows  = data.filter(r => selected.has(r.id))
  const totalVolPilih = selectedRows.reduce((a,r) => a + Number(r.volume_m3||0), 0)

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.6)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>
              Buat LHP dari Data Pengukuran
            </h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              Pilih Data Pengukuran yang akan dibuatkan Laporan Hasil Produksi (LHP)
            </p>
          </div>
          {/* Step indicator */}
          <div className="flex items-center gap-2 text-xs">
            {['Pilih Data','Konfigurasi','Selesai'].map((s,i) => (
              <div key={i} className="flex items-center gap-1">
                <div className="w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs"
                  style={{
                    background: step>i+1?'var(--c-accent)': step===i+1?'var(--c-accent)':'var(--c-surface2)',
                    color: step>=i+1?'#fff':'var(--c-text3)',
                    border: `2px solid ${step>=i+1?'var(--c-accent)':'var(--c-border)'}`
                  }}>
                  {step>i+1?'✓':i+1}
                </div>
                <span style={{ color: step===i+1?'var(--c-accent)':'var(--c-text3)' }}>{s}</span>
                {i<2 && <ArrowRight size={12} style={{ color:'var(--c-text3)' }}/>}
              </div>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">

          {/* ── STEP 1: Pilih data ── */}
          {step === 1 && (
            <div className="p-5 space-y-4">
              {/* Filter */}
              <div className="flex gap-3 flex-wrap">
                <select className="input w-auto flex-1"
                  value={blokFilter}
                  onChange={e => { setBlokFilter(e.target.value); loadLHC(e.target.value, cariPengukuran) }}>
                  <option value="">Semua Blok RKT</option>
                  {blokList.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
                </select>
                <input className="input flex-1" placeholder="Cari no batang / ID barcode..."
                  value={cariPengukuran}
                  onChange={e => setCariPengukuran(e.target.value)}
                  onKeyDown={e => e.key==='Enter' && loadLHC(blokFilter, cariPengukuran)}/>
                <button className="btn btn-primary btn-sm" onClick={() => loadLHC(blokFilter, cariPengukuran)}>
                  <Search size={13}/> Cari
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => { setCariPengukuran(''); loadLHC(blokFilter, '') }}>
                  <RefreshCw size={13}/> Muat ulang
                </button>
              </div>

              {/* Summary per blok */}
              {summary.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {summary.filter(s => s.belum_lhp > 0).slice(0,4).map((s,i) => (
                    <div key={i} className="rounded-xl p-3 cursor-pointer transition-all"
                      style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
                      onClick={() => { setBlokFilter(s.kode_blok); loadLHC(s.kode_blok) }}>
                      <div className="text-xs font-bold truncate" style={{ color:'var(--c-text)' }}>
                        {s.kode_blok}
                      </div>
                      <div className="text-lg font-bold font-mono" style={{ color:'var(--c-accent)' }}>{s.belum_lhp}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>belum LHP</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Tabel pilih */}
              <div className="rounded-xl overflow-hidden" style={{ border:'1px solid var(--c-border)' }}>
                <div className="flex items-center justify-between px-4 py-2.5"
                  style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>
                  <label className="flex items-center gap-2 cursor-pointer text-sm font-semibold"
                    style={{ color:'var(--c-text)' }}>
                    <input type="checkbox" checked={selected.size===data.length && data.length>0}
                      onChange={toggleAll} className="w-4 h-4 accent-teal-600"/>
                    Pilih Semua ({data.length})
                  </label>
                  {selected.size > 0 && (
                    <div className="text-xs font-semibold px-3 py-1 rounded-full"
                      style={{ background:'var(--c-accent3)', color:'var(--c-accent)' }}>
                      {selected.size} dipilih · {fmtV(totalVolPilih)} m³
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto max-h-64">
                  {loading ? (
                    <div className="p-8 text-center">
                      <Spinner size={28} className="ld-tengah mb-2" />
                      <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat data LHC…</div>
                    </div>
                  ) : data.length === 0 ? (
                    <div className="p-8 text-center">
                      <CheckCircle2 size={28} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                      <div className="text-sm font-semibold" style={{ color:'var(--c-text2)' }}>Semua data LHC sudah jadi LHP</div>
                    </div>
                  ) : (
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th className="w-8"></th>
                          <th>ID Batang LHC</th>
                          <th>Blok / Petak</th>
                          <th>Jenis</th>
                          <th>Kelompok</th>
                          <th className="num">D.Rata (cm)</th>
                          <th className="num">Panjang (m)</th>
                          <th className="num">Volume m³</th>
                          <th>Kel. Diam</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.map(r => (
                          <tr key={r.id} className={selected.has(r.id)?'selected':''} onClick={() => toggle(r.id)}
                            style={{ cursor:'pointer', background: selected.has(r.id)?'var(--c-accent3)':'' }}>
                            <td onClick={e=>e.stopPropagation()}>
                              <input type="checkbox" checked={selected.has(r.id)}
                                onChange={() => toggle(r.id)} className="w-4 h-4 accent-teal-600"/>
                            </td>
                            <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.id_kayu}</td>
                            <td className="text-xs">
                              <div className="font-medium">{(r.kode_blok||'')}</div>
                              <div style={{ color:'var(--c-text2)' }}>Petak {r.petak}</div>
                            </td>
                            <td className="text-xs font-medium">{r.jenis}</td>
                            <td><BadgeKelompok val={r.kelompok_jenis}/></td>
                            <td className="num font-mono">{fmtD(r.diameter_rata_cm)}</td>
                            <td className="num font-mono">{fmtD(r.panjang_m)}</td>
                            <td className="num font-mono font-bold">{fmtV(r.volume_m3)}</td>
                            <td><span className="text-xs" style={{ color:'var(--c-text2)' }}>{r.kelompok_diameter}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ── STEP 2: Konfigurasi ── */}
          {step === 2 && (
            <div className="p-6 space-y-4 max-w-lg mx-auto">
              <div className="rounded-xl p-4" style={{ background:'var(--c-accent3)', border:'1px solid var(--c-accent2)' }}>
                <div className="text-sm font-bold" style={{ color:'var(--c-accent)' }}>
                  {selected.size} batang dipilih · Volume: {fmtV(totalVolPilih)} m³
                </div>
              </div>
              <div className="space-y-3">
                <div>
		  <div>
                  <label className="label">No. LHP *</label>
                  <input className="input" placeholder="Contoh: LHP-2025-001"
                    value={konfig.no_lhp}
                    onChange={e => setKonfig(k=>({...k,no_lhp:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Tanggal LHP *</label>
                  <input className="input" type="date" value={konfig.tanggal_lhp}
                    onChange={e => setKonfig(k=>({...k,tanggal_lhp:e.target.value}))}/>
                </div>
                  <label className="label">Tahun Produksi *</label>
                  <input className="input" type="number" value={konfig.tahun_produksi}
                    onChange={e => setKonfig(k=>({...k,tahun_produksi:+e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Prefix ID Kayu *</label>
                  <input className="input" value={konfig.prefix_id}
                    onChange={e => setKonfig(k=>({...k,prefix_id:e.target.value.toUpperCase()}))}/>
                  <p className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>
                    Contoh: A25 → ID kayu: A250001, A250002, …
                  </p>
                </div>
                <div>
                  <label className="label">TPK Hutan</label>
                  <input className="input" value={konfig.tpk_hutan}
                    onChange={e => setKonfig(k=>({...k,tpk_hutan:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Kontraktor</label>
                  <input className="input" placeholder="Nama kontraktor (opsional)"
                    value={konfig.kontraktor}
                    onChange={e => setKonfig(k=>({...k,kontraktor:e.target.value}))}/>
                </div>
              </div>
            </div>
          )}

          {/* ── STEP 3: Hasil ── */}
          {step === 3 && result && (
            <div className="p-6 space-y-4">
              <div className="rounded-xl p-5 text-center"
                style={{
                  background: result.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                  border: `1px solid ${result.ok ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}`
                }}>
                {result.ok
                  ? <CheckCircle2 size={40} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                  : <XCircle size={40} className="mx-auto mb-2" style={{ color:'var(--c-danger)' }}/>}
                <div className="font-bold text-base" style={{ color: result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.pesan}
                </div>
              </div>
              {result.ok && result.data?.length > 0 && (
                <div className="rounded-xl overflow-hidden" style={{ border:'1px solid var(--c-border)' }}>
                  <div className="px-4 py-2.5 font-bold text-xs uppercase tracking-wide"
                    style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                    Data LHP yang berhasil dibuat
                  </div>
                  <div className="overflow-x-auto max-h-48">
                    <table className="tbl">
                      <thead><tr><th>ID LHP (Baru)</th><th>Jenis</th></tr></thead>
                      <tbody>
                        {result.data.map((r: Rec,i: number) => (
                          <tr key={i}>
                            <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.id_kayu}</td>
                            <td className="text-xs">{r.jenis}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {result.errors?.length > 0 && (
                <div className="space-y-1">
                  {result.errors.map((e: Rec,i: number) => (
                    <div key={i} className="text-xs px-3 py-1.5 rounded-lg" style={{ background:'var(--c-danger-bg)', color:'var(--c-danger)' }}>
                      LHC #{e.lhc_id}: {e.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-between px-6 py-4 flex-shrink-0"
          style={{ borderTop:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          <div className="flex gap-2">
            {step === 1 && (
              <button onClick={() => setStep(2)} disabled={selected.size===0} className="btn btn-primary">
                Lanjut Konfigurasi <ArrowRight size={14}/>
              </button>
            )}
            {step === 2 && (
              <>
                <button onClick={() => setStep(1)} className="btn btn-secondary">← Kembali</button>
                <button onClick={doGenerate} disabled={loading} className="btn btn-primary">
                  {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><FileCheck size={14}/> Buat LHP</>}
                </button>
              </>
            )}
            {step === 3 && result?.ok && (
              <button onClick={() => { onSuccess(); onClose() }} className="btn btn-primary">
                <Layers size={14}/> Lihat Data LHP
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}


// ══════════════════════════════════════════════════════
// HALAMAN UTAMA LHP
// ══════════════════════════════════════════════════════
const KELOMPOK_JENIS = ['Meranti','RC']

function RekapLHPPanel() {
  const blokOpts = useBlokOptions()
  const [rekap,        setRekap]        = useState<Rec | null>(null)
  const [loading,      setLoading]      = useState(true)
  const [filters,      setFilters]      = useState({ no_lhp:'', blok:'', bulan:'', tgl_dari:'', tgl_sampai:'', status:'semua' })
  const [noLhpList,    setNoLhpList]    = useState<Rec[]>([])
  const [ganisphList,  setGanisphList]  = useState<Rec[]>([])
  const [pimpinanList, setPimpinanList] = useState<Rec[]>([])
  const [ttd,          setTtd]          = useState({ ttd_ganisph_id:'', ttd_kasie_id:'' })

  const load = async (f = filters) => {
    setLoading(true)
    try {
      const { data } = await api.get('/lhp/rekap', { params: f })
      setRekap(data)
      setNoLhpList(data.no_lhp_list || [])
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => {
    load()
    api.get('/master/petugas', { params: { jenis: 'ganisph' } })
      .then(r => setGanisphList(r.data || [])).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'pimpinan' } })
      .then(r => setPimpinanList(r.data || [])).catch(() => {})
  }, [])



  const KEL_DIAM_COLOR: Record<string, Rec> = {
    '10-19 cm': { bg:'var(--t-abu-bg)', text:'var(--t-abu-tx)', border:'var(--t-abu-garis)' },
    '20-29 cm': { bg:'var(--t-kuning-bg2)', text:'var(--t-kuning-tx)', border:'var(--t-kuning-garis)' },
    '30-39 cm': { bg:'var(--t-biru-bg)', text:'var(--t-biru-tx2)', border:'var(--t-biru-garis)' },
    '40-49 cm': { bg:'var(--t-hijau-bg)', text:'var(--t-hijau-tx2)', border:'var(--t-hijau-garis)' },
    '50-59 cm': { bg:'var(--t-oranye-bg2)', text:'var(--t-oranye-tx3)', border:'var(--t-oranye-garis2)' },
    '60 cm Up': { bg:'var(--t-fuchsia-bg)', text:'var(--t-ungu-tx)', border:'var(--t-ungu-garis)' },
  }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-3">
          <select className="input w-auto" value={filters.status}
            onChange={e => setFilters(f=>({...f,status:e.target.value}))}>
            <option value="semua">Semua Status</option>
            <option value="AKTIF">AKTIF</option>
            <option value="TERJUAL">TERJUAL</option>
            <option value="DIBUCKING">DIBUCKING</option>
          </select>
          <select className="input w-auto" value={filters.no_lhp}
            onChange={e => setFilters(f=>({...f,no_lhp:e.target.value}))}>
            <option value="">Semua No. LHP</option>
            {noLhpList.map(r => <option key={r.no_lhp} value={r.no_lhp}>{r.no_lhp} ({r.tanggal_lhp||'-'})</option>)}
          </select>
          <select className="input w-auto" value={filters.blok}
            onChange={e => setFilters(f=>({...f,blok:e.target.value}))}>
            <option value="">Semua Blok</option>
            {blokOpts.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <input className="input w-auto" type="month" value={filters.bulan} placeholder="Filter bulan"
            onChange={e => setFilters(f=>({...f,bulan:e.target.value}))}/>
          <input className="input w-auto" type="date" value={filters.tgl_dari} placeholder="Dari tanggal"
            onChange={e => setFilters(f=>({...f,tgl_dari:e.target.value}))}/>
          <input className="input w-auto" type="date" value={filters.tgl_sampai} placeholder="Sampai tanggal"
            onChange={e => setFilters(f=>({...f,tgl_sampai:e.target.value}))}/>
          <button className="btn btn-primary btn-sm" onClick={() => load(filters)}>
            <Search size={13}/> Terapkan
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => { const f={no_lhp:'',blok:'',bulan:'',tgl_dari:'',tgl_sampai:'',status:'semua'}; setFilters(f); load(f) }}>
            Reset
          </button>
        </div>

        {/* Penandatangan Export */}
        <div className="flex flex-wrap gap-3 items-end pt-3 mt-1"
          style={{ borderTop:'1px solid var(--c-border)' }}>
          <span className="text-xs font-semibold self-center" style={{ color:'var(--c-text2)' }}>
            Penandatangan:
          </span>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text3)' }}>GANISPH</div>
            <select className="input w-auto text-xs" value={ttd.ttd_ganisph_id}
              onChange={e => setTtd(t=>({...t, ttd_ganisph_id: e.target.value}))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {ganisphList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text3)' }}>Kasie / Pimpinan</div>
            <select className="input w-auto text-xs" value={ttd.ttd_kasie_id}
              onChange={e => setTtd(t=>({...t, ttd_kasie_id: e.target.value}))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {pimpinanList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <TombolPratinjau kelas="btn-secondary" label="Rekap Daftar LHP"
            judul="Pratinjau & cetak Rekap Daftar LHP — tombol unduh ada di dalamnya"
            target={() => `/api/lhp/export-rekap-daftar?${qsFilter({ ...filters, ...ttd })}`}/>
        </div>
      </div>

      {loading ? (
        <div className="card p-8 text-center">
          <Spinner size={32} className="ld-tengah mb-2" />
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
        </div>
      ) : !rekap ? null : (
        <>
          {/* Per No. LHP */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
              Rekapitulasi Per No. LHP
            </div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>No. LHP</th>
                    <th>Tanggal LHP</th>
                    <th className="num">Batang</th>
                    <th className="num">Volume (m³)</th>
                    <th className="num">Meranti</th>
                    <th className="num">RC</th>
                    <th className="num">Jml Blok</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_no_lhp?.length === 0 ? (
                    <tr><td colSpan={7} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : rekap.per_no_lhp?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_lhp||'-'}</td>
                      <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.tanggal_lhp||'-'}</td>
                      <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                      <td className="num font-mono">{fmtV(r.volume)}</td>
                      <td className="num font-mono text-xs">{fmtV(r.meranti_volume)}</td>
                      <td className="num font-mono text-xs">{fmtV(r.rc_volume)}</td>
                      <td className="num">{r.jumlah_blok||'-'}</td>
                    </tr>
                  ))}
                  {rekap.per_no_lhp?.length > 0 && (
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td colSpan={2} className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(rekap.per_no_lhp?.reduce((a: number,r: Rec)=>a+Number(r.batang),0))}</td>
                      <td className="num font-mono font-bold">{fmtV(rekap.per_no_lhp?.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
                      <td className="num font-mono">{fmtV(rekap.per_no_lhp?.reduce((a: number,r: Rec)=>a+Number(r.meranti_volume||0),0))}</td>
                      <td className="num font-mono">{fmtV(rekap.per_no_lhp?.reduce((a: number,r: Rec)=>a+Number(r.rc_volume||0),0))}</td>
                      <td></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Per Kelompok Jenis */}
            <div className="card overflow-hidden">
              <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
                style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                Per Kelompok Jenis
              </div>
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">Avg D (cm)</th><th className="num">%</th></tr></thead>
                <tbody>
                  {rekap.per_kelompok?.length === 0 ? (
                    <tr><td colSpan={5} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (() => {
                    const tot = rekap.per_kelompok?.reduce((a: number,r: Rec)=>a+Number(r.batang),0)||0
                    return rekap.per_kelompok?.map((r: Rec,i: number) => (
                      <tr key={i}>
                        <td>{r.kelompok_jenis==='Meranti'
                          ? <span className="badge badge-teal">Meranti</span>
                          : <span className="badge badge-blue">RC</span>}</td>
                        <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                        <td className="num font-mono">{fmtV(r.volume)}</td>
                        <td className="num font-mono">{fmtD(r.avg_diameter)}</td>
                        <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                          {tot>0?((r.batang/tot)*100).toFixed(1)+'%':'-'}
                        </td>
                      </tr>
                    ))
                  })()}
                  {rekap.per_kelompok?.length > 0 && (
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(rekap.per_kelompok?.reduce((a: number,r: Rec)=>a+Number(r.batang),0))}</td>
                      <td className="num font-mono font-bold">{fmtV(rekap.per_kelompok?.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
                      <td></td><td className="num font-mono">100%</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Per Kelompok Diameter */}
            <div className="card overflow-hidden">
              <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
                style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                Per Kelompok Diameter
              </div>
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th></tr></thead>
                <tbody>
                  {rekap.per_diameter?.length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (() => {
                    const tot = rekap.per_diameter?.reduce((a: number,r: Rec)=>a+Number(r.batang),0)||0
                    return rekap.per_diameter?.map((r: Rec,i: number) => {
                      const c = KEL_DIAM_COLOR[r.kelompok_diameter]||{bg:'var(--t-abu-bg)',text:'var(--t-abu-tx)',border:'var(--t-abu-garis)'}
                      return (
                        <tr key={i}>
                          <td><span className="badge text-xs" style={{ background:c.bg, color:c.text, border:`1px solid ${c.border}` }}>{r.kelompok_diameter}</span></td>
                          <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                          <td className="num font-mono">{fmtV(r.volume)}</td>
                          <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                            {tot>0?((r.batang/tot)*100).toFixed(1)+'%':'-'}
                          </td>
                        </tr>
                      )
                    })
                  })()}
                  {rekap.per_diameter?.length > 0 && (
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(rekap.per_diameter?.reduce((a: number,r: Rec)=>a+Number(r.batang),0))}</td>
                      <td className="num font-mono font-bold">{fmtV(rekap.per_diameter?.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
                      <td className="num font-mono">100%</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per Blok */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
              Per Blok RKT
            </div>
            <table className="tbl">
              <thead><tr><th>Blok RKT</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">Jumlah LHP</th><th className="num">Vol. Meranti</th><th className="num">Vol. RC</th></tr></thead>
              <tbody>
                {rekap.per_blok?.length === 0 ? (
                  <tr><td colSpan={6} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                ) : rekap.per_blok?.map((r: Rec,i: number) => (
                  <tr key={i}>
                    <td className="font-mono text-xs">{r.blok||'-'}</td>
                    <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                    <td className="num font-mono">{fmtV(r.volume)}</td>
                    <td className="num">{fmt(r.jumlah_lhp)||'-'}</td>
                    <td className="num font-mono text-xs">{fmtV(r.meranti_volume)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.rc_volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Per Kontraktor */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
              Rekapitulasi Per Kontraktor
            </div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Kontraktor</th>
                    <th className="num">Batang</th>
                    <th className="num">Volume (m³)</th>
                    <th className="num">Meranti (batang / m³)</th>
                    <th className="num">RC (batang / m³)</th>
                    <th className="num">KI (batang / m³)</th>
                    <th className="num">Avg D (cm)</th>
                    <th className="num">Jml LHP</th>
                    <th className="num">Jml Blok</th>
                    <th className="num">% Vol</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_kontraktor?.length === 0 || !rekap.per_kontraktor ? (
                    <tr><td colSpan={10} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (() => {
                    const totVol = rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.volume||0),0)
                    return rekap.per_kontraktor.map((r: Rec,i: number) => (
                      <tr key={i}>
                        <td className="font-semibold text-xs">{r.kontraktor||'-'}</td>
                        <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                        <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                        <td className="num font-mono text-xs">{fmt(r.meranti_batang)} / {fmtV(r.meranti_volume)}</td>
                        <td className="num font-mono text-xs">{fmt(r.rc_batang)} / {fmtV(r.rc_volume)}</td>
                        <td className="num font-mono text-xs">{fmt(r.ki_batang)} / {fmtV(r.ki_volume)}</td>
                        <td className="num font-mono">{fmtD(r.avg_diameter)}</td>
                        <td className="num">{fmt(r.jumlah_lhp)||'-'}</td>
                        <td className="num">{fmt(r.jumlah_blok)||'-'}</td>
                        <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                          {totVol>0?((Number(r.volume)/totVol)*100).toFixed(1)+'%':'-'}
                        </td>
                      </tr>
                    ))
                  })()}
                  {rekap.per_kontraktor?.length > 0 && (
                    <tr style={{ background:'var(--c-surface2)', fontWeight:'700' }}>
                      <td className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>Total</td>
                      <td className="num font-mono font-bold">{fmt(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.batang),0))}</td>
                      <td className="num font-mono font-bold">{fmtV(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.volume),0))}</td>
                      <td className="num font-mono text-xs">
                        {fmt(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.meranti_batang||0),0))} / {fmtV(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.meranti_volume||0),0))}
                      </td>
                      <td className="num font-mono text-xs">
                        {fmt(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.rc_batang||0),0))} / {fmtV(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.rc_volume||0),0))}
                      </td>
                      <td className="num font-mono text-xs">
                        {fmt(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.ki_batang||0),0))} / {fmtV(rekap.per_kontraktor.reduce((a: number,r: Rec)=>a+Number(r.ki_volume||0),0))}
                      </td>
                      <td></td><td></td><td></td>
                      <td className="num font-mono">100%</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per Bulan */}
          {rekap.per_bulan?.length > 0 && (
            <div className="card overflow-hidden">
              <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
                style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                Per Bulan
              </div>
              <table className="tbl">
                <thead><tr><th>Bulan</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">Jumlah LHP</th></tr></thead>
                <tbody>
                  {rekap.per_bulan?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td className="font-mono text-xs">{r.bulan}</td>
                      <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                      <td className="num font-mono">{fmtV(r.volume)}</td>
                      <td className="num">{fmt(r.jumlah_lhp)||'-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function UploadLHPModal({ onClose, onSuccess }: { onClose: (...args: any[]) => any; onSuccess: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [file,    setFile]    = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [result,  setResult]  = useState<Rec | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const doTemplate = async () => {
    const res = await api.get('/lhp/template', { responseType: 'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href = url; a.download = 'PUHH_Template_LHP.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    const fd = new FormData(); fd.append('file', file)
    try {
      const { data } = await api.post('/lhp/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        validateStatus: s => s < 500
      })
      if (data.ok || (data.inserted||0) > 0) {
        setResult({ ok: true, inserted: data.inserted||0, skipped: data.skipped||0,
          errors: data.errors||0, error_detail: data.error_detail||[] })
        if ((data.inserted||0) > 0) setTimeout(onSuccess, 1500)
      } else {
        setResult({ ok: false, msg: data.error || data.pesan || 'Unggah gagal',
          skipped: data.skipped||0, error_detail: data.error_detail||[] })
      }
    } catch (err) {
      setResult({ ok: false, msg: err.response?.data?.error || 'Unggah gagal', error_detail: [] })
    } finally { setLoading(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-2xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Unggah Excel LHP</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Data harus cocok 100% dengan Data Pengukuran</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>
        <div className="p-6 space-y-4">
          <button onClick={doTemplate}
            className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
            style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
            <Download size={20} className="flex-shrink-0"/>
            <div>
              <div className="font-bold text-sm">Unduh Template Excel LHP (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">12 kolom · No.LHP & Tanggal LHP · Validasi otomatis vs Data Pengukuran</div>
            </div>
          </button>
          <div className="rounded-xl p-3 text-xs space-y-1"
            style={{ background:'var(--t-kuning-bg)', border:'1px solid var(--t-kuning-garis)', color:'var(--t-kuning-tx)' }}>
            <div className="font-bold">⚠️ Aturan validasi:</div>
            <div>• Template: 3 kolom - <strong>ID Batang · No. LHP · Tanggal LHP</strong></div>
            <div>• ID Batang harus ada di Data Pengukuran (contoh: K1, A001, dsb)</div>
            <div>• Data lain (Jenis, Volume, Blok, dll) diambil otomatis dari Data Pengukuran</div>
            <div>• Baris yang tidak cocok akan ditolak dan dijelaskan alasannya</div>
          </div>
          {!result && (
            <div
              onClick={() => inputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition-all"
              style={{ borderColor: file ? 'var(--c-success)' : 'var(--c-border)', background: file ? 'var(--c-success-bg)' : 'var(--c-surface2)' }}>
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
                  <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih file Excel LHP</div>
                  <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>.xlsx saja</div>
                </>
              )}
            </div>
          )}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{ background: result.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)', border:`1px solid ${result.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}` }}>
              <div className="flex items-center gap-2">
                {result.ok ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/> : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color: result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.ok
                    ? `Unggah berhasil! ${result.inserted} data baru diinsert`
                    : result.msg || result.error}
                </span>
              </div>
              {(result.ok || result.skipped > 0) && (
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ['Insert Baru', result.inserted||0, 'var(--c-success)'],
                    ['Dilewati (duplikat)', result.skipped||0, '#d97706'],
                    ['Error', result.errors||0, 'var(--c-danger)'],
                  ].map(([l,v,c])=>(
                    <div key={l} className="text-center p-2 rounded-lg" style={{ background:'rgba(255,255,255,0.7)' }}>
                      <div className="font-bold text-lg font-mono" style={{ color:c }}>{v}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {result.error_detail?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1.5" style={{ color:'var(--c-danger)' }}>
                    Detail ({result.error_detail.length} baris bermasalah):
                  </div>
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {result.error_detail.map((e: Rec,i: number)=>(
                      <div key={i} className="text-xs px-2 py-1.5 rounded" style={{ background:'rgba(239,68,68,0.08)', color:'var(--c-danger)' }}>
                        <span className="font-bold">{e.id_batang||`Baris ${e.baris}`}:</span> {e.error}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          {!result && <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
            {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Upload size={14}/> Unggah Sekarang</>}
          </button>}
          {result?.ok && <button onClick={() => { onSuccess(); onClose() }} className="btn btn-primary"><Layers size={14}/> Lihat Data LHP</button>}
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// EDIT SATU BATANG (superadmin). LHP hanya mengisi ID Batang, No. LHP & tanggal; data ukur batang
// yang berasal dari Pengukuran diedit di Pengukuran lalu disalin ke LHP, jadi keduanya selalu sama.
// ══════════════════════════════════════════════════════
const KOLOM_LHP: [keyof LhpBatang, string, string?][] = [
  ['id_kayu', 'ID Batang'], ['no_lhp', 'No. LHP'], ['tanggal_lhp', 'Tanggal LHP', 'date'],
]
// Hanya untuk batang tanpa pengukuran asal (tidak ada tempat lain untuk mengeditnya).
const KOLOM_UKUR_LHP: [keyof LhpBatang, string, string?][] = [
  ['id_barcode', 'ID Barcode'], ['kode_blok', 'Blok'], ['petak', 'Petak'], ['no_pohon', 'No. Pohon'],
  ['jenis', 'Jenis'], ['kelompok_jenis', 'Kelompok jenis'], ['panjang_m', 'Panjang (m)', 'number'],
  ['diameter_pangkal_cm', 'Diameter pangkal (cm)', 'number'], ['diameter_ujung_cm', 'Diameter ujung (cm)', 'number'],
  ['diameter_rata_cm', 'Diameter rata (cm)', 'number'], ['pct_gr', '% GR', 'number'],
  ['kontraktor', 'Kontraktor'], ['keterangan', 'Keterangan'],
]

function ModalEditLHP({ batang, onClose, onSuccess }: { batang: LhpBatang; onClose: () => void; onSuccess: () => void }) {
  const KOLOM_EDIT = batang.sumber_pengukuran_id ? KOLOM_LHP : [...KOLOM_LHP, ...KOLOM_UKUR_LHP]
  const awal = Object.fromEntries(KOLOM_EDIT.map(([k]) => [k, batang[k] == null ? '' : String(batang[k]).slice(0, k === 'tanggal_lhp' ? 10 : undefined)]))
  const [form, setForm] = useState<Record<string, string>>(awal)
  const [simpan, setSimpan] = useState(false)

  async function kirim(e: FormEvent) {
    e.preventDefault()
    const ubah = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== awal[k]).map(([k, v]) => [k, v === '' ? null : v]))
    if (!Object.keys(ubah).length) { onClose(); return }
    setSimpan(true)
    try {
      const { data } = await api.put(`/lhp/${batang.id_kayu}`, ubah)
      const idBaru = data?.batang?.id_kayu || batang.id_kayu
      toast.success(data?.ikut_pengukuran
        ? `Batang ${idBaru} & data pengukurannya diperbarui` : `Batang ${idBaru} diperbarui`)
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
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Edit Batang {batang.id_kayu}</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
              {batang.sumber_pengukuran_id
                ? 'Data ukur diedit di menu Pengukuran · ID Batang ikut diganti di pengukurannya'
                : 'Volume dihitung ulang otomatis'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>
        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65vh] overflow-y-auto">
          {KOLOM_EDIT.map(([k, label, tipe]) => (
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

// ══════════════════════════════════════════════════════
// INPUT / HAPUS LHP PER ID BATANG
// ══════════════════════════════════════════════════════
const pisahId = (t: string): string[] =>
  [...new Set(t.split(/[\n,;\t]+/).map(s => s.trim().toUpperCase()).filter(Boolean))]

function PanelIdBatangLHP({ mode, onClose, onSuccess }: { mode: 'input' | 'hapus'; onClose: () => void; onSuccess: () => void }) {
  const confirmDialog = useConfirm()
  const [teks, setTeks]       = useState('')
  const [noLhp, setNoLhp]     = useState('')
  const [tgl, setTgl]         = useState('')
  const [cek, setCek]         = useState<Rec | null>(null)   // hasil cari (mode hapus)
  const [hasil, setHasil]     = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)
  const ids = pisahId(teks)
  const hapus = mode === 'hapus'
  const warna = hapus ? 'var(--c-danger)' : 'var(--c-accent)'

  const doInput = async () => {
    if (!ids.length) { toast.error('Masukkan minimal 1 ID Batang'); return }
    if (!noLhp.trim()) { toast.error('No. LHP wajib diisi'); return }
    if (!tgl) { toast.error('Tanggal LHP wajib diisi'); return }
    setLoading(true)
    try {
      const { data, status } = await api.post('/lhp/input-id', { ids, no_lhp: noLhp.trim(), tanggal_lhp: tgl },
        { validateStatus: s => s < 500 })
      if (status === 202) return
      setHasil(data)
      if ((data.inserted || 0) > 0) { toast.success(data.pesan); onSuccess(); setTeks('') }
      else toast.error(data.error || data.pesan || 'Tidak ada data yang disimpan')
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') } finally { setLoading(false) }
  }

  const doCari = async () => {
    if (!ids.length) { toast.error('Masukkan minimal 1 ID Batang'); return }
    setLoading(true)
    try {
      const { data } = await api.post('/lhp/cari-bulk', { id_list: ids })
      setCek(data); setHasil(null)
    } catch (e) { tampilGalat(e, 'Gagal mencari') } finally { setLoading(false) }
  }

  const bisaHapus: Rec[] = (cek?.found || []).filter((r: Rec) => !r.alasan_tolak)
  const doHapus = async () => {
    if (!bisaHapus.length) return
    const ok = await confirmDialog({
      title: 'Hapus Data LHP',
      message: `Hapus permanen ${bisaHapus.length} batang dari LHP? Data pengukurannya kembali "Belum LHP" sehingga bisa diinput ulang.`,
      confirmText: `Hapus ${bisaHapus.length} Batang`,
    })
    if (!ok) return
    setLoading(true)
    try {
      const { data, status } = await api.delete('/lhp/hapus-bulk', { data: { id_list: bisaHapus.map(r => r.id_kayu) } })
      if (status === 202) return
      setHasil({ inserted: 0, error_detail: data.ditolak || [] })
      toast.success(`${data.terhapus} batang dihapus`)
      setCek(null); setTeks(''); onSuccess()
    } catch (e) { tampilGalat(e, 'Gagal menghapus') } finally { setLoading(false) }
  }

  return (
    <div className="card overflow-hidden" style={{ border: `1.5px solid ${warna}` }}>
      <div className="flex items-center justify-between px-4 py-2.5" style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-semibold text-sm flex items-center gap-2" style={{ color: warna }}>
          {hapus ? <><Trash2 size={14}/> Hapus Data LHP — Input ID Batang</> : <><Plus size={14}/> Input LHP — ID Batang, No. LHP & Tanggal</>}
        </span>
        <button onClick={onClose} className="p-1 rounded-lg opacity-60 hover:opacity-100"><X size={15}/></button>
      </div>
      <div className="p-4 space-y-3">
        <div>
          <label className="label">ID Batang <span className="font-normal" style={{ color: 'var(--c-text3)' }}>— ketik / tempel, pisah baris baru atau koma ({ids.length} ID)</span></label>
          <textarea className="input font-mono text-xs" rows={5} value={teks} placeholder={'A001\nA002, A003'}
            onChange={e => { setTeks(e.target.value); setCek(null) }} style={{ resize: 'vertical' }}/>
          {!hapus && <p className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>ID harus ada di Data Pengukuran dan belum LHP; data lain (jenis, ukuran, volume, blok) diambil dari pengukuran.</p>}
        </div>

        {!hapus && (
          <div className="flex flex-wrap gap-3 items-end">
            <div><label className="label">No. LHP *</label>
              <input className="input font-mono" value={noLhp} onChange={e => setNoLhp(e.target.value)}/></div>
            <div><label className="label">Tanggal LHP *</label>
              <input type="date" className="input" value={tgl} onChange={e => setTgl(e.target.value)}/></div>
            <button onClick={doInput} disabled={loading || !ids.length} className="btn btn-primary btn-sm">
              {loading ? <><RefreshCw size={12} className="animate-spin"/> Menyimpan…</> : <><Save size={12}/> Simpan {ids.length || ''} Batang</>}
            </button>
          </div>
        )}

        {hapus && (
          <div className="flex gap-2">
            <button onClick={doCari} disabled={loading || !ids.length} className="btn btn-secondary btn-sm">
              {loading && !cek ? <><RefreshCw size={12} className="animate-spin"/> Mencari…</> : <><Search size={12}/> Periksa</>}
            </button>
            {cek && (
              <button onClick={doHapus} disabled={loading || !bisaHapus.length} className="btn btn-danger btn-sm">
                <Trash2 size={12}/> Hapus {bisaHapus.length} Batang
              </button>
            )}
          </div>
        )}

        {hapus && cek && (
          <div className="rounded-lg overflow-auto" style={{ border: '1px solid var(--c-border)', maxHeight: 280 }}>
            <table className="tbl">
              <thead><tr><th>ID Batang</th><th>No. LHP</th><th>Tanggal</th><th>Jenis</th><th className="num">Volume (m³)</th><th>Status</th><th>Keterangan</th></tr></thead>
              <tbody>
                {cek.found.map((r: Rec) => (
                  <tr key={r.id_kayu}>
                    <td className="font-mono font-bold">{r.id_kayu}</td><td>{r.no_lhp || '-'}</td><td>{r.tanggal_lhp || '-'}</td>
                    <td>{r.jenis || '-'}</td><td className="num">{fmtV(r.volume_m3)}</td><td>{r.status_baris}</td>
                    <td style={{ color: r.alasan_tolak ? 'var(--c-danger)' : 'var(--c-success)' }}>{r.alasan_tolak || 'Bisa dihapus'}</td>
                  </tr>
                ))}
                {cek.not_found.map((id: string) => (
                  <tr key={id}><td className="font-mono font-bold">{id}</td><td colSpan={6} style={{ color: 'var(--c-text3)' }}>Tidak ditemukan di LHP</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {hasil && hasil.error_detail?.length > 0 && (
          <div>
            <div className="text-xs font-bold mb-1" style={{ color: 'var(--c-danger)' }}>{hasil.error_detail.length} ID tidak diproses:</div>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {hasil.error_detail.map((e: Rec, i: number) => (
                <div key={i} className="text-xs px-2 py-1 rounded" style={{ background: 'rgba(239,68,68,0.08)', color: 'var(--c-danger)' }}>
                  <span className="font-bold font-mono">{e.id_batang}</span>: {e.error}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// PANEL STOK KAYU
// ══════════════════════════════════════════════════════
function StokKayuPanel() {
  const blokOpts = useBlokOptions()
  const [data,            setData]            = useState<Rec | null>(null)
  const [loading,         setLoading]         = useState(true)
  const [filter,          setFilter]          = useState({ blok:'', kelompok:'', kelompok_diameter:'', no_lhp:'', bulan:'', tgl_dari:'', tgl_sampai:'' })
  const [noLhpList,       setNoLhpList]       = useState<Rec[]>([])
  const [pageB,           setPageB]           = useState(1)
  const [pageP,           setPageP]           = useState(1)
  const [bukaKelDiam,     setBukaKelDiam]     = useState(false)
  const refKelDiam = useRef<HTMLDivElement>(null)

  // tutup dropdown kelas diameter saat klik di luar
  useEffect(() => {
    if (!bukaKelDiam) return
    const onKlik = (e: MouseEvent) => {
      if (refKelDiam.current && !refKelDiam.current.contains(e.target as Node)) setBukaKelDiam(false)
    }
    document.addEventListener('mousedown', onKlik)
    return () => document.removeEventListener('mousedown', onKlik)
  }, [bukaKelDiam])
  const [ganisphList,     setGanisphList]     = useState<Rec[]>([])
  const [pimpinanList,    setPimpinanList]    = useState<Rec[]>([])
  const [ttdStok,         setTtdStok]         = useState({ ttd_ganisph_id:'', ttd_kasie_id:'' })
  const [subTab,          setSubTab]          = useState('batang') // 'batang' | 'potongan' | 'blok' | 'kontraktor'
  const [stapelStok,      setStapelStok]      = useState<Rec | null>(null)

  const load = async (f = filter, pb = pageB, pp = pageP) => {
    setLoading(true)
    try {
      const { data: res } = await api.get('/lhp/stok', {
        params: { ...f, page_b: pb, page_p: pp }
      })
      setData(res)
      setNoLhpList(res.no_lhp_list || [])
    } catch {} finally { setLoading(false) }
  }

  useEffect(() => {
    load()
    api.get('/stapel-meter/stok-petak').then(r => setStapelStok(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } })
      .then(r => setGanisphList(r.data || [])).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'pimpinan' } })
      .then(r => setPimpinanList(r.data || [])).catch(() => {})
  }, [])

  const applyFilter = () => { setPageB(1); setPageP(1); load(filter, 1, 1) }
  const resetFilter = () => {
    const f = { blok:'', kelompok:'', kelompok_diameter:'', no_lhp:'', bulan:'', tgl_dari:'', tgl_sampai:'' }
    setFilter(f); setPageB(1); setPageP(1); load(f, 1, 1)
  }



  const KEL_DIAM_COLOR: Record<string, Rec> = {
    '10-19 cm': { bg:'var(--t-abu-bg)', text:'var(--t-abu-tx)', border:'var(--t-abu-garis)' },
    '20-29 cm': { bg:'var(--t-kuning-bg2)', text:'var(--t-kuning-tx)', border:'var(--t-kuning-garis)' },
    '30-39 cm': { bg:'var(--t-biru-bg)', text:'var(--t-biru-tx2)', border:'var(--t-biru-garis)' },
    '40-49 cm': { bg:'var(--t-hijau-bg)', text:'var(--t-hijau-tx2)', border:'var(--t-hijau-garis)' },
    '50-59 cm': { bg:'var(--t-oranye-bg2)', text:'var(--t-oranye-tx3)', border:'var(--t-oranye-garis2)' },
    '60 cm Up': { bg:'var(--t-fuchsia-bg)', text:'var(--t-ungu-tx)', border:'var(--t-ungu-garis)' },
  }

  const s = data?.summary

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Blok RKT</div>
            <select className="input w-auto" value={filter.blok}
              onChange={e => setFilter(f=>({...f,blok:e.target.value}))}>
              <option value="">Semua Blok</option>
              {blokOpts.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Kelompok Jenis</div>
            <select className="input w-auto" value={filter.kelompok}
              onChange={e => setFilter(f=>({...f,kelompok:e.target.value}))}>
              <option value="">Semua</option>
              {KELOMPOK_JENIS.map(k => <option key={k}>{k}</option>)}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Kel. Diameter</div>
            {/* Dropdown pilihan ganda; kosong = semua kelas.
                Nilai disimpan sebagai teks dipisah koma agar parameter API tetap sederhana. */}
            <div ref={refKelDiam} style={{ position:'relative' }}>
              {(() => {
                const dipilih = (filter.kelompok_diameter || '').split(',').filter(Boolean)
                const ringkas = dipilih.length === 0 ? 'Semua'
                  : dipilih.length === 1 ? dipilih[0]
                  : `${dipilih.length} kelas dipilih`
                return (
                  <>
                    <button type="button" className="input w-auto flex items-center gap-2"
                      style={{ minWidth: 170, justifyContent:'space-between', cursor:'pointer' }}
                      onClick={() => setBukaKelDiam(o => !o)}>
                      <span style={{ color: dipilih.length ? 'var(--c-text)' : 'var(--c-text2)' }}>
                        {ringkas}
                      </span>
                      <ChevronDown size={13} style={{ opacity:.6, flexShrink:0 }}/>
                    </button>

                    {bukaKelDiam && (
                      <div style={{
                        position:'absolute', top:'calc(100% + 4px)', left:0, zIndex:60,
                        minWidth:210, padding:8, borderRadius:10,
                        background:'var(--c-surface)', border:'1px solid var(--c-border)',
                        boxShadow:'0 10px 24px rgba(0,0,0,.14)',
                      }}>
                        <div className="flex items-center justify-between mb-1.5 px-1">
                          <span style={{ fontSize:10, fontWeight:700, letterSpacing:'.06em',
                                         textTransform:'uppercase', color:'var(--c-text3)' }}>
                            Pilih kelas
                          </span>
                          {dipilih.length > 0 && (
                            <button type="button"
                              onClick={() => setFilter(f => ({ ...f, kelompok_diameter: '' }))}
                              style={{ fontSize:10, fontWeight:600, color:'var(--c-accent)' }}>
                              bersihkan
                            </button>
                          )}
                        </div>
                        {Object.keys(KEL_DIAM_COLOR).map(k => {
                          const aktif = dipilih.includes(k)
                          const c = KEL_DIAM_COLOR[k] || { bg:'var(--t-abu-bg)', text:'var(--t-abu-tx)', border:'var(--t-abu-garis)' }
                          return (
                            <label key={k}
                              className="flex items-center gap-2 cursor-pointer select-none"
                              style={{ padding:'5px 6px', borderRadius:7, fontSize:12,
                                       background: aktif ? c.bg : 'transparent',
                                       color: aktif ? c.text : 'var(--c-text)',
                                       fontWeight: aktif ? 700 : 500 }}>
                              <input type="checkbox" checked={aktif}
                                style={{ accentColor: c.text, width:13, height:13 }}
                                onChange={() => setFilter(f => {
                                  const kini = (f.kelompok_diameter || '').split(',').filter(Boolean)
                                  const pil  = kini.includes(k) ? kini.filter(x => x !== k) : [...kini, k]
                                  const urut = Object.keys(KEL_DIAM_COLOR).filter(x => pil.includes(x))
                                  return { ...f, kelompok_diameter: urut.join(',') }
                                })}/>
                              {k}
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </>
                )
              })()}
            </div>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>No. LHP</div>
            <select className="input w-auto" value={filter.no_lhp}
              onChange={e => setFilter(f=>({...f,no_lhp:e.target.value}))}>
              <option value="">Semua LHP</option>
              {noLhpList.map(r => <option key={r.no_lhp} value={r.no_lhp}>{r.no_lhp}</option>)}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Bulan</div>
            <input className="input w-auto" type="month" value={filter.bulan}
              onChange={e => setFilter(f=>({...f,bulan:e.target.value, tgl_dari:'', tgl_sampai:''}))}/>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Dari Tanggal</div>
            <input className="input w-auto" type="date" value={filter.tgl_dari}
              onChange={e => setFilter(f=>({...f,tgl_dari:e.target.value, bulan:''}))}/>
          </div>
          <div>
            <div className="text-xs mb-1 font-semibold" style={{ color:'var(--c-text2)' }}>Sampai Tanggal</div>
            <input className="input w-auto" type="date" value={filter.tgl_sampai}
              onChange={e => setFilter(f=>({...f,tgl_sampai:e.target.value, bulan:''}))}/>
          </div>
          <button className="btn btn-primary btn-sm" onClick={applyFilter}>
            <Search size={13}/> Terapkan
          </button>
          <button className="btn btn-secondary btn-sm" onClick={resetFilter}>Reset</button>
          <button className="btn btn-secondary btn-sm" onClick={() => load(filter, pageB, pageP)}>
            <RefreshCw size={13}/>
          </button>
          <TombolPratinjau
            target={() => `/api/lhp/export-stok?${qsFilter(filter)}`}/>
        </div>

        {/* Penandatangan Export Rekap */}
        <div className="flex flex-wrap gap-3 items-end pt-3 mt-1"
          style={{ borderTop:'1px solid var(--c-border)' }}>
          <span className="text-xs font-semibold self-center" style={{ color:'var(--c-text2)' }}>
            Penandatangan Rekap:
          </span>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text3)' }}>GANISPH</div>
            <select className="input w-auto text-xs" value={ttdStok.ttd_ganisph_id}
              onChange={e => setTtdStok(t=>({...t, ttd_ganisph_id: e.target.value}))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {ganisphList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color:'var(--c-text3)' }}>Kasie / Pimpinan</div>
            <select className="input w-auto text-xs" value={ttdStok.ttd_kasie_id}
              onChange={e => setTtdStok(t=>({...t, ttd_kasie_id: e.target.value}))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {pimpinanList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <TombolPratinjau kelas="btn-secondary" label="Rekap LHP"
            judul="Pratinjau & cetak Rekap Daftar LHP — tombol unduh ada di dalamnya"
            target={() => `/api/lhp/export-rekap-daftar?${qsFilter({ ...filter, ...ttdStok })}`}/>
          <TombolPratinjau
            target={() => `/api/lhp/export-rekap-kontraktor?${qsFilter(filter)}`}/>
        </div>
      </div>

      {/* KPI Cards */}
      {s && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Total semua batang */}
          <div className="card p-4">
            <div className="text-xs font-bold uppercase tracking-wide mb-1" style={{ color:'var(--c-text2)' }}>Total Stok Kayu</div>
            <div className="font-bold font-mono text-2xl" style={{ color:'var(--c-accent)' }}>{fmt(s.grand_total_batang)}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>batang + potongan (status AKTIF)</div>
            <div className="flex gap-4 mt-2 pt-2" style={{ borderTop:'1px solid var(--c-border)' }}>
              <div>
                <div className="text-xs" style={{ color:'var(--c-text3)' }}>Batang Utuh</div>
                <div className="font-mono font-bold text-sm" style={{ color:'#0d9488' }}>{fmt(s.batang_utuh?.total_batang)}</div>
              </div>
              <div>
                <div className="text-xs" style={{ color:'var(--c-text3)' }}>Potongan</div>
                <div className="font-mono font-bold text-sm" style={{ color:'#7c3aed' }}>{fmt(s.potongan?.total_potongan)}</div>
              </div>
            </div>
          </div>
          {/* Total semua volume */}
          <div className="card p-4">
            <div className="text-xs font-bold uppercase tracking-wide mb-1" style={{ color:'var(--c-text2)' }}>Volume Total Stok Kayu</div>
            <div className="font-bold font-mono text-2xl" style={{ color:'#0d9488' }}>{fmtV(s.grand_total_volume)}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>m³ (batang + potongan)</div>
            <div className="flex gap-4 mt-2 pt-2" style={{ borderTop:'1px solid var(--c-border)' }}>
              <div>
                <div className="text-xs" style={{ color:'var(--c-text3)' }}>Batang Utuh</div>
                <div className="font-mono font-bold text-sm" style={{ color:'#0d9488' }}>{fmtV(s.batang_utuh?.total_volume)} m³</div>
              </div>
              <div>
                <div className="text-xs" style={{ color:'var(--c-text3)' }}>Potongan</div>
                <div className="font-mono font-bold text-sm" style={{ color:'#2563eb' }}>{fmtV(s.potongan?.total_volume)} m³</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex gap-1 p-1 rounded-xl w-fit"
        style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[
          { key:'batang',      label:'Batang Utuh LHP' },
          { key:'potongan',    label:'Potongan Bucking' },
          { key:'rekap',       label:'Rekap Jenis & Diameter' },
          { key:'blok',        label:'Per Blok' },
          { key:'kontraktor',  label:'Per Kontraktor' },
        ].map(({ key, label }) => (
          <button key={key} onClick={() => setSubTab(key)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
            style={{
              background: subTab===key ? 'var(--c-surface)' : 'transparent',
              color: subTab===key ? 'var(--c-accent)' : 'var(--c-text2)',
              boxShadow: subTab===key ? 'var(--shadow-sm)' : 'none',
            }}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card p-8 text-center">
          <Spinner size={32} className="ld-tengah mb-2" />
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat stok kayu…</div>
        </div>
      ) : !data ? null : (<>

      {/* Tabel Batang Utuh */}
      {subTab === 'batang' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
            <div>
              <span className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Stok Batang Utuh (LHP Aktif)</span>
              <span className="ml-2 text-xs" style={{ color:'var(--c-text2)' }}>{fmt(data.pagination?.batang?.total)} batang</span>
            </div>
            <div className="flex items-center gap-2 text-xs" style={{ color:'var(--c-text3)' }}>
              Hal {pageB}/{data.pagination?.batang?.total_pages}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>ID Batang</th>
                  <th>Jenis</th>
                  <th>Kelompok</th>
                  <th>Blok / Petak</th>
                  <th>No. LHP</th>
                  <th>Tanggal LHP</th>
                  <th className="num">Panjang (m)</th>
                  <th className="num">D. Rata (cm)</th>
                  <th className="num">Volume m³</th>
                  <th>Kel. Diam</th>
                </tr>
              </thead>
              <tbody>
                {data.batang?.length === 0 ? (
                  <tr><td colSpan={10} className="text-center py-10" style={{ color:'var(--c-text2)' }}>
                    <Package size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                    Tidak ada stok batang utuh
                  </td></tr>
                ) : data.batang?.map((r: Rec,i: number) => {
                  const c = KEL_DIAM_COLOR[r.kelompok_diameter]||{bg:'var(--t-abu-bg)',text:'var(--t-abu-tx)',border:'var(--t-abu-garis)'}
                  return (
                    <tr key={i}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.id_kayu}</td>
                      <td className="text-xs font-medium">{r.jenis||'-'}</td>
                      <td>
                        {r.kelompok_jenis==='Meranti'
                          ? <span className="badge badge-teal">Meranti</span>
                          : <span className="badge badge-blue">RC</span>}
                      </td>
                      <td className="text-xs">
                        <div>{(r.kode_blok||'')}</div>
                        <div style={{ color:'var(--c-text2)' }}>Petak {r.petak||'-'}</div>
                      </td>
                      <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.no_lhp||'-'}</td>
                      <td className="text-xs font-mono" style={{ color:'var(--c-text3)' }}>{r.tanggal_lhp||'-'}</td>
                      <td className="num font-mono">{fmtD(r.panjang_m)}</td>
                      <td className="num font-mono font-bold">{fmtD(r.diameter_rata_cm)}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume_m3)}</td>
                      <td>
                        <span className="text-xs badge" style={{ background:c.bg, color:c.text, border:`1px solid ${c.border}` }}>
                          {r.kelompok_diameter||'-'}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.pagination?.batang?.total_pages > 1 && (
            <div className="flex items-center justify-center gap-2 p-4"
              style={{ borderTop:'1px solid var(--c-border)' }}>
              <button className="page-btn" disabled={pageB<=1}
                onClick={() => { setPageB(p=>p-1); load(filter, pageB-1, pageP) }}>
                <ChevronLeft size={14}/>
              </button>
              {Array.from({length:Math.min(7,data.pagination.batang.total_pages)},(_,i)=>{
                const tp = data.pagination.batang.total_pages
                let p = tp<=7||pageB<=4 ? i+1 : pageB>=tp-3 ? tp-6+i : pageB-3+i
                return <button key={p} className={`page-btn ${pageB===p?'active':''}`}
                  onClick={() => { setPageB(p); load(filter, p, pageP) }}>{p}</button>
              })}
              <button className="page-btn" disabled={pageB>=data.pagination.batang.total_pages}
                onClick={() => { setPageB(p=>p+1); load(filter, pageB+1, pageP) }}>
                <ChevronRight size={14}/>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tabel Potongan Bucking */}
      {subTab === 'potongan' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
            <div>
              <span className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Stok Potongan Bucking (Aktif)</span>
              <span className="ml-2 text-xs" style={{ color:'var(--c-text2)' }}>{fmt(data.pagination?.potongan?.total)} potongan</span>
            </div>
            <div className="text-xs" style={{ color:'var(--c-text3)' }}>
              Hal {pageP}/{data.pagination?.potongan?.total_pages}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>ID Potongan</th>
                  <th>Batang Induk</th>
                  <th>Jenis</th>
                  <th>Kelompok</th>
                  <th>Blok</th>
                  <th>No. LHP</th>
                  <th>Tanggal Bucking</th>
                  <th className="num">Panjang (m)</th>
                  <th className="num">D. Rata (cm)</th>
                  <th className="num">Volume m³</th>
                  <th>Kel. Diam</th>
                </tr>
              </thead>
              <tbody>
                {data.potongan?.length === 0 ? (
                  <tr><td colSpan={11} className="text-center py-10" style={{ color:'var(--c-text2)' }}>
                    <Scissors size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                    Tidak ada stok potongan bucking
                  </td></tr>
                ) : data.potongan?.map((r: Rec,i: number) => {
                  const c = KEL_DIAM_COLOR[r.kelompok_diameter]||{bg:'var(--t-abu-bg)',text:'var(--t-abu-tx)',border:'var(--t-abu-garis)'}
                  return (
                    <tr key={i}>
                      <td className="font-mono font-bold text-xs" style={{ color:'#7c3aed' }}>{r.id_potongan}</td>
                      <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.id_batang_induk}</td>
                      <td className="text-xs">{r.jenis||'-'}</td>
                      <td>
                        {r.kelompok_jenis==='Meranti'
                          ? <span className="badge badge-teal">Meranti</span>
                          : <span className="badge badge-blue">RC</span>}
                      </td>
                      <td className="text-xs font-mono">{r.nama_blok || (r.kode_blok||'-')}</td>
                      <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{r.no_lhp||'-'}</td>
                      <td className="text-xs font-mono" style={{ color:'var(--c-text3)' }}>{r.tanggal_bucking||'-'}</td>
                      <td className="num font-mono">{fmtD(r.panjang_m)}</td>
                      <td className="num font-mono font-bold">{fmtD(r.diameter_rata_cm)}</td>
                      <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmtV(r.volume_m3)}</td>
                      <td>
                        <span className="text-xs badge" style={{ background:c.bg, color:c.text, border:`1px solid ${c.border}` }}>
                          {r.kelompok_diameter||'-'}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.pagination?.potongan?.total_pages > 1 && (
            <div className="flex items-center justify-center gap-2 p-4"
              style={{ borderTop:'1px solid var(--c-border)' }}>
              <button className="page-btn" disabled={pageP<=1}
                onClick={() => { setPageP(p=>p-1); load(filter, pageB, pageP-1) }}>
                <ChevronLeft size={14}/>
              </button>
              {Array.from({length:Math.min(7,data.pagination.potongan.total_pages)},(_,i)=>{
                const tp = data.pagination.potongan.total_pages
                let p = tp<=7||pageP<=4 ? i+1 : pageP>=tp-3 ? tp-6+i : pageP-3+i
                return <button key={p} className={`page-btn ${pageP===p?'active':''}`}
                  onClick={() => { setPageP(p); load(filter, pageB, p) }}>{p}</button>
              })}
              <button className="page-btn" disabled={pageP>=data.pagination.potongan.total_pages}
                onClick={() => { setPageP(p=>p+1); load(filter, pageB, pageP+1) }}>
                <ChevronRight size={14}/>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Rekap Kelompok Jenis × Diameter */}
      {subTab === 'rekap' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-bold text-sm"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Per Kelompok Jenis &amp; Kelompok Diameter - Batang Utuh + Potongan Bucking (Stok AKTIF)
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2} style={{ verticalAlign:'bottom' }}>Kelompok Jenis</th>
                  <th rowSpan={2} style={{ verticalAlign:'bottom' }}>Kelompok Diameter</th>
                  <th colSpan={2} className="ctr text-xs" style={{ background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', borderBottom:'2px solid var(--t-hijau-garis)' }}>Batang Utuh</th>
                  <th colSpan={2} className="ctr text-xs" style={{ background:'#fdf4ff', color:'#7e22ce', borderBottom:'2px solid #d8b4fe' }}>Potongan Bucking</th>
                  <th colSpan={2} className="ctr text-xs" style={{ borderBottom:'2px solid var(--c-border)' }}>Total</th>
                  <th rowSpan={2} className="num" style={{ verticalAlign:'bottom' }}>%</th>
                </tr>
                <tr>
                  <th className="num text-xs" style={{ background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)' }}>Btg</th>
                  <th className="num text-xs" style={{ background:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)' }}>Vol (m³)</th>
                  <th className="num text-xs" style={{ background:'#fdf4ff', color:'#7e22ce' }}>Pot</th>
                  <th className="num text-xs" style={{ background:'#fdf4ff', color:'#7e22ce' }}>Vol (m³)</th>
                  <th className="num text-xs">Btg+Pot</th>
                  <th className="num text-xs">Vol (m³)</th>
                </tr>
              </thead>
              <tbody>{(() => {
                const rows = data?.per_kelompok_diameter || []
                if (!rows.length) return <tr><td colSpan={9} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                const groups: Rec = {}
                rows.forEach((r: Rec) => { if (!groups[r.kelompok_jenis]) groups[r.kelompok_jenis]=[]; groups[r.kelompok_jenis].push(r) })
                const totalVol = rows.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0)+Number(r.vol_potongan||0),0)
                const out = []
                Object.entries(groups).forEach(([kel, items]) => {
                  const sB  = items.reduce((a: number,r: Rec)=>a+Number(r.batang||0),0)
                  const sVB = items.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0),0)
                  const sP  = items.reduce((a: number,r: Rec)=>a+Number(r.potongan||0),0)
                  const sVP = items.reduce((a: number,r: Rec)=>a+Number(r.vol_potongan||0),0)
                  items.forEach((r: Rec, i: number) => {
                    const rv = Number(r.vol_batang||0)+Number(r.vol_potongan||0)
                    out.push(
                      <tr key={`${kel}-${r.kel_diam}`} style={{ borderTop:i===0?'2px solid var(--c-border)':undefined }}>
                        {i===0 && <td rowSpan={items.length+1} className="align-middle font-bold"
                          style={{ borderRight:'1px solid var(--c-border)', verticalAlign:'middle' }}>
                          {kel==='Meranti'?<span className="badge badge-teal">Meranti</span>:<span className="badge badge-blue">RC</span>}
                        </td>}
                        <td><span className="badge text-xs" style={{
                          background: KEL_DIAM_COLOR[r.kel_diam]?.bg||'var(--t-abu-bg)',
                          color: KEL_DIAM_COLOR[r.kel_diam]?.text||'var(--t-abu-tx)',
                          border: `1px solid ${KEL_DIAM_COLOR[r.kel_diam]?.border||'var(--t-abu-garis)'}`
                        }}>{r.kel_diam||'-'}</span></td>
                        <td className="num font-mono text-xs" style={{ color:'var(--t-hijau-tx)' }}>{fmt(r.batang)}</td>
                        <td className="num font-mono text-xs" style={{ color:'var(--t-hijau-tx)' }}>{fmtV(r.vol_batang)}</td>
                        <td className="num font-mono text-xs" style={{ color:'var(--t-ungu-tx)' }}>{fmt(r.potongan)}</td>
                        <td className="num font-mono text-xs" style={{ color:'var(--t-ungu-tx)' }}>{fmtV(r.vol_potongan)}</td>
                        <td className="num font-mono font-bold">{fmt(Number(r.batang||0)+Number(r.potongan||0))}</td>
                        <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(rv)}</td>
                        <td className="num text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                          {totalVol>0?((rv/totalVol)*100).toFixed(1)+'%':'-'}
                        </td>
                      </tr>
                    )
                  })
                  const sv = sVB+sVP
                  out.push(<tr key={`${kel}-sub`} style={{ background:'var(--c-surface2)', fontWeight:700, borderTop:'1px solid var(--c-border)' }}>
                    <td className="text-xs uppercase font-bold" style={{ color:'var(--c-text2)' }}>Total {kel}</td>
                    <td className="num font-mono" style={{ color:'var(--t-hijau-tx)' }}>{fmt(sB)}</td>
                    <td className="num font-mono" style={{ color:'var(--t-hijau-tx)' }}>{fmtV(sVB)}</td>
                    <td className="num font-mono" style={{ color:'var(--t-ungu-tx)' }}>{fmt(sP)}</td>
                    <td className="num font-mono" style={{ color:'var(--t-ungu-tx)' }}>{fmtV(sVP)}</td>
                    <td className="num font-mono font-bold">{fmt(sB+sP)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(sv)}</td>
                    <td className="num font-mono" style={{ color:'var(--c-text2)' }}>{totalVol>0?((sv/totalVol)*100).toFixed(1)+'%':'-'}</td>
                  </tr>)
                })
                const gt = rows.reduce((a: Rec,r: Rec)=>({
                  b:a.b+Number(r.batang||0), vb:a.vb+Number(r.vol_batang||0),
                  p:a.p+Number(r.potongan||0), vp:a.vp+Number(r.vol_potongan||0)
                }),{b:0,vb:0,p:0,vp:0})
                out.push(<tr key="gt" style={{ background:'var(--c-accent3)', fontWeight:700, borderTop:'2px solid var(--c-accent2)' }}>
                  <td className="font-bold text-xs uppercase" style={{ color:'var(--c-accent)' }}>TOTAL KESELURUHAN</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--t-hijau-tx)' }}>{fmt(gt.b)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--t-hijau-tx)' }}>{fmtV(gt.vb)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--t-ungu-tx)' }}>{fmt(gt.p)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--t-ungu-tx)' }}>{fmtV(gt.vp)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmt(gt.b+gt.p)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(gt.vb+gt.vp)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>100%</td>
                </tr>)
                return out
              })()}</tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per Blok */}
      {subTab === 'blok' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Per jenis batang */}
            <div className="card overflow-hidden">
              <div className="px-4 py-3 font-bold text-sm"
                style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                Batang Utuh per Kelompok Jenis
              </div>
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume m³</th></tr></thead>
                <tbody>
                  {data.per_jenis_batang?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td>{r.kelompok_jenis==='Meranti'
                        ? <span className="badge badge-teal">Meranti</span>
                        : <span className="badge badge-blue">RC</span>}</td>
                      <td className="num font-mono font-bold">{fmt(r.batang)}</td>
                      <td className="num font-mono" style={{ color:'var(--c-accent)' }}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Per jenis potongan */}
            <div className="card overflow-hidden">
              <div className="px-4 py-3 font-bold text-sm"
                style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                Potongan Bucking per Kelompok Jenis
              </div>
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Potongan</th><th className="num">Volume m³</th></tr></thead>
                <tbody>
                  {data.per_jenis_potongan?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td>{r.kelompok_jenis==='Meranti'
                        ? <span className="badge badge-teal">Meranti</span>
                        : <span className="badge badge-blue">RC</span>}</td>
                      <td className="num font-mono font-bold">{fmt(r.potongan)}</td>
                      <td className="num font-mono" style={{ color:'#7c3aed' }}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {/* Per blok */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-bold text-sm"
              style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
              Stok per Blok RKT
            </div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Blok RKT</th>
                    <th className="num">Batang Utuh</th>
                    <th className="num">Vol. Batang (m³)</th>
                    <th className="num">Potongan</th>
                    <th className="num">Vol. Potongan (m³)</th>
                    <th className="num">Total Volume (m³)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.per_blok?.length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-6" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : data.per_blok?.map((r: Rec,i: number) => (
                    <tr key={i}>
                      <td className="font-mono text-xs">{r.nama_blok || (r.kode_blok||'-')}</td>
                      <td className="num font-mono font-bold">{fmt(r.batang_utuh)}</td>
                      <td className="num font-mono" style={{ color:'var(--c-accent)' }}>{fmtV(r.vol_batang)}</td>
                      <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmt(r.potongan)}</td>
                      <td className="num font-mono" style={{ color:'#7c3aed' }}>{fmtV(r.vol_potongan)}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-text)' }}>
                        {fmtV(Number(r.vol_batang||0)+Number(r.vol_potongan||0))}
                      </td>
                    </tr>
                  ))}
                  {data.per_blok?.length > 0 && (
                    <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                      <td className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>TOTAL</td>
                      <td className="num font-mono font-bold">{fmt(data.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.batang_utuh||0),0))}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(data.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0),0))}</td>
                      <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmt(data.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.potongan||0),0))}</td>
                      <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmtV(data.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.vol_potongan||0),0))}</td>
                      <td className="num font-mono font-bold">{fmtV(data.per_blok?.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0)+Number(r.vol_potongan||0),0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Stok Stapel Meter per Lokasi/Petak */}
      {subTab === 'blok' && stapelStok && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
            <span className="font-bold text-sm" style={{ color:'var(--c-text2)' }}>Stok Stapel Meter per Lokasi / Petak</span>
            <div className="flex gap-4 text-xs font-mono" style={{ color:'var(--c-text3)' }}>
              <span>LHP: <strong style={{ color:'var(--c-accent)' }}>{fmtV(stapelStok.total_lhp)} m³</strong></span>
              <span>Terjual: <strong style={{ color:'#dc2626' }}>{fmtV(stapelStok.total_jual)} m³</strong></span>
              <span>Sisa: <strong style={{ color:'#16a34a' }}>{fmtV(stapelStok.stok_sisa)} m³</strong></span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Lokasi / Petak</th>
                  <th className="num">Jumlah LHP</th>
                  <th className="num">Total Volume LHP (m³)</th>
                </tr>
              </thead>
              <tbody>
                {(!stapelStok.per_petak || stapelStok.per_petak.length === 0) ? (
                  <tr><td colSpan={3} className="text-center py-4" style={{ color:'var(--c-text2)' }}>Belum ada data LHP Stapel</td></tr>
                ) : stapelStok.per_petak.map((r: Rec, i: number) => (
                  <tr key={i}>
                    <td className="font-mono text-xs">{r.lokasi_petak}</td>
                    <td className="num font-mono">{fmt(r.jumlah_lhp)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(r.total_lhp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per Kontraktor */}
      {subTab === 'kontraktor' && (
        <div className="space-y-4">
          {/* Rekap kelas diameter per kontraktor, dirinci per kelompok jenis */}
          {(() => {
            const dia   = data?.per_kontraktor_diameter || []
            const kelas = data?.kelas_diameter_urut || ['10-19 cm','20-29 cm','30-39 cm','40-49 cm','50-59 cm','60 cm Up']
            if (!dia.length) return null

            const LBL_JENIS: Record<string, string> = { Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah', '-':'Tidak dicatat' }
            const URUT_JENIS = ['Meranti','RC','KI','-']

            // kontraktor -> jenis -> kelas -> baris
            const peta: Rec = {}
            dia.forEach((r: Rec) => {
              const k = r.kontraktor || '(Tidak dicatat)'
              const j = r.kelompok_jenis || '-'
              peta[k] = peta[k] || {}
              peta[k][j] = peta[k][j] || {}
              peta[k][j][r.kelas_diameter] = r
            })
            const daftarKtr = Object.keys(peta).sort()
            const urutJenis = (js: any) => js.slice().sort(
              (a: any,b: any) => (URUT_JENIS.indexOf(a) + 1 || 99) - (URUT_JENIS.indexOf(b) + 1 || 99))

            // penjumlahan sekumpulan baris jadi {btg, vol} per kelas
            const jumlahkan = (brs: any) => brs.reduce(
              (a: any,r: any) => ({ btg: a.btg + Number(r?.total_batang||0), vol: a.vol + Number(r?.total_volume||0) }),
              { btg:0, vol:0 })

            const totKelas = kelas.map((kd: string) => jumlahkan(dia.filter((r: Rec) => r.kelas_diameter === kd)))
            const totSemua = jumlahkan(dia)

            const grs   = '1px solid var(--c-border)'
            const grsTb = '2px solid var(--c-border)'
            const sel: CSSProperties   = { border: grs, padding: '6px 10px', fontSize: 12, whiteSpace: 'nowrap' }
            const selNo: CSSProperties = { ...sel, textAlign: 'right', fontFamily: "'JetBrains Mono', monospace" }
            const thDsr: CSSProperties = { ...sel, textAlign: 'center', fontFamily: "'Poppins', sans-serif",
                            fontSize: 11, fontWeight: 700, letterSpacing: '0.04em',
                            color: 'var(--c-text2)', background: 'var(--c-surface2)' }
            // dua kolom kiri tetap terlihat saat tabel digeser ke samping
            const kolKtr: CSSProperties   = { position:'sticky', left: 0,   zIndex: 2, minWidth: 200 }
            const kolJenis: CSSProperties = { position:'sticky', left: 200, zIndex: 2, minWidth: 130,
                               borderRight: grsTb }

            // satu baris angka: sel per kelas + kolom Total
            const barisAngka = (ambil: any, bg: any, tebal: any) => {
              const brs = kelas.map(ambil)
              const tot = jumlahkan(brs)
              return (
                <>
                  {brs.map((r: Rec,ix: number) => (
                    <React.Fragment key={ix}>
                      <td style={{ ...selNo, borderLeft: grsTb, background: bg,
                                   fontWeight: tebal ? 700 : 400 }}>
                        {r ? fmt(r.total_batang) : '–'}
                      </td>
                      <td style={{ ...selNo, background: bg, color:'var(--c-accent)',
                                   fontWeight: tebal ? 700 : 400 }}>
                        {r ? fmtV(r.total_volume) : '–'}
                      </td>
                    </React.Fragment>
                  ))}
                  <td style={{ ...selNo, borderLeft: grsTb, fontWeight: 700,
                               background:'var(--c-accent3)' }}>{fmt(tot.btg)}</td>
                  <td style={{ ...selNo, fontWeight: 700, color:'var(--c-accent)',
                               background:'var(--c-accent3)' }}>{fmtV(tot.vol)}</td>
                </>
              )
            }

            return (
              <div className="card overflow-hidden">
                <div className="px-4 py-3 font-bold text-sm"
                  style={{ background:'var(--c-surface2)', borderBottom:'2px solid var(--c-accent)',
                           color:'var(--c-accent)' }}>
                  Rekap Kelas Diameter per Kontraktor
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                    <thead>
                      <tr>
                        <th rowSpan={2} style={{ ...thDsr, ...kolKtr, textAlign:'left', zIndex: 3 }}>
                          Kontraktor
                        </th>
                        <th rowSpan={2} style={{ ...thDsr, ...kolJenis, textAlign:'left', zIndex: 3 }}>
                          Kelompok Jenis
                        </th>
                        {kelas.map((kd: string) => (
                          <th key={kd} colSpan={2} style={{ ...thDsr, borderLeft: grsTb }}>{kd}</th>
                        ))}
                        <th colSpan={2} style={{ ...thDsr, borderLeft: grsTb,
                                                 background:'var(--c-accent3)', color:'var(--c-accent)' }}>
                          Total
                        </th>
                      </tr>
                      <tr>
                        {kelas.map((kd: string) => (
                          <React.Fragment key={kd}>
                            <th style={{ ...thDsr, borderLeft: grsTb, fontSize: 10 }}>Btg</th>
                            <th style={{ ...thDsr, fontSize: 10 }}>m³</th>
                          </React.Fragment>
                        ))}
                        <th style={{ ...thDsr, borderLeft: grsTb, fontSize: 10,
                                     background:'var(--c-accent3)', color:'var(--c-accent)' }}>Btg</th>
                        <th style={{ ...thDsr, fontSize: 10,
                                     background:'var(--c-accent3)', color:'var(--c-accent)' }}>m³</th>
                      </tr>
                    </thead>

                    <tbody>
                      {daftarKtr.map(ktr => {
                        const jenisAda = urutJenis(Object.keys(peta[ktr]))
                        const bgKtr    = 'var(--c-surface3)'
                        const bgJenis  = 'var(--c-surface)'
                        return (
                          <React.Fragment key={ktr}>
                            {/* baris ringkas: seluruh jenis digabung */}
                            <tr>
                              <td rowSpan={jenisAda.length + 1}
                                style={{ ...sel, ...kolKtr, background: bgKtr, fontWeight: 700,
                                         verticalAlign: 'middle', borderTop: grsTb }}>
                                {ktr}
                              </td>
                              <td style={{ ...sel, ...kolJenis, background: bgKtr, fontWeight: 700,
                                           borderTop: grsTb }}>
                                Jumlah
                              </td>
                              {barisAngka((kd: any) => {
                                const brs = jenisAda.map((j: number) => peta[ktr][j][kd]).filter(Boolean)
                                if (!brs.length) return null
                                const t = jumlahkan(brs)
                                return { total_batang: t.btg, total_volume: t.vol }
                              }, bgKtr, true)}
                            </tr>

                            {/* rincian per kelompok jenis */}
                            {jenisAda.map((j: number) => (
                              <tr key={j}>
                                <td style={{ ...sel, ...kolJenis, background: bgJenis }}>
                                  {LBL_JENIS[j] || j}
                                </td>
                                {barisAngka((kd: any) => peta[ktr][j][kd], bgJenis, false)}
                              </tr>
                            ))}
                          </React.Fragment>
                        )
                      })}

                      {/* total seluruh kontraktor */}
                      <tr>
                        <td colSpan={2}
                          style={{ ...sel, ...kolKtr, minWidth: 330, background:'var(--c-surface3)',
                                   borderTop: grsTb, borderRight: grsTb, fontWeight: 800, fontSize: 11,
                                   textTransform:'uppercase', letterSpacing:'0.06em',
                                   color:'var(--c-text2)' }}>
                          Total Seluruh Kontraktor
                        </td>
                        {totKelas.map((t: Rec,ix: number) => (
                          <React.Fragment key={ix}>
                            <td style={{ ...selNo, borderLeft: grsTb, borderTop: grsTb,
                                         fontWeight: 800, background:'var(--c-surface3)' }}>{fmt(t.btg)}</td>
                            <td style={{ ...selNo, borderTop: grsTb, fontWeight: 800,
                                         color:'var(--c-accent)', background:'var(--c-surface3)' }}>{fmtV(t.vol)}</td>
                          </React.Fragment>
                        ))}
                        <td style={{ ...selNo, borderLeft: grsTb, borderTop: grsTb, fontWeight: 800,
                                     background:'var(--c-accent3)' }}>{fmt(totSemua.btg)}</td>
                        <td style={{ ...selNo, borderTop: grsTb, fontWeight: 800,
                                     color:'var(--c-accent)', background:'var(--c-accent3)' }}>{fmtV(totSemua.vol)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })()}

          {(() => {
            const rows = data?.per_kontraktor || []
            if (!rows.length) return (
              <div className="card p-8 text-center text-sm" style={{ color:'var(--c-text2)' }}>
                Belum ada data kontraktor
              </div>
            )
            // Group by kontraktor → kelompok_jenis → blok rows
            const grouped: Rec = {}
            rows.forEach((r: Rec) => {
              const k = r.kontraktor || '(Tidak dicatat)'
              const j = r.kelompok_jenis || '-'
              if (!grouped[k]) grouped[k] = {}
              if (!grouped[k][j]) grouped[k][j] = []
              grouped[k][j].push(r)
            })
            return Object.entries(grouped as Record<string, Record<string, Rec[]>>).map(([ktk, jenisList]) => {
              const totalBatang = Object.values(jenisList).flat().reduce((a: number,r: Rec)=>a+Number(r.batang_utuh||0)+Number(r.potongan||0),0)
              const totalVol = Object.values(jenisList).flat().reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0)+Number(r.vol_potongan||0),0)
              return (
                <div key={ktk} className="card overflow-hidden">
                  {/* Kontraktor header */}
                  <div className="px-4 py-3 flex items-center justify-between"
                    style={{ background:'var(--c-surface2)', borderBottom:'2px solid var(--c-accent)' }}>
                    <div className="font-bold text-sm" style={{ color:'var(--c-accent)' }}>
                      Kontraktor: {ktk}
                    </div>
                    <div className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                      Total: {fmt(totalBatang)} btg &nbsp;·&nbsp; {fmtV(totalVol)} m³
                    </div>
                  </div>
                  {Object.entries(jenisList).map(([jenis, blokRows]) => {
                    const jBatang = blokRows.reduce((a: number,r: Rec)=>a+Number(r.batang_utuh||0)+Number(r.potongan||0),0)
                    const jVol    = blokRows.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0)+Number(r.vol_potongan||0),0)
                    return (
                      <div key={jenis}>
                        {/* Jenis sub-header */}
                        <div className="px-4 py-2 flex items-center gap-3"
                          style={{ background:'var(--c-surface3)', borderBottom:'1px solid var(--c-border)' }}>
                          {jenis === 'Meranti'
                            ? <span className="badge badge-teal">Meranti</span>
                            : <span className="badge badge-blue">{jenis}</span>}
                          <span className="text-xs font-mono" style={{ color:'var(--c-text3)' }}>
                            {fmt(jBatang)} btg &nbsp;·&nbsp; {fmtV(jVol)} m³
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="tbl">
                            <thead>
                              <tr>
                                <th>Blok RKT</th>
                                <th className="num">Batang Utuh</th>
                                <th className="num">Vol. Batang (m³)</th>
                                <th className="num">Potongan</th>
                                <th className="num">Vol. Potongan (m³)</th>
                                <th className="num">Total Volume (m³)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {blokRows.map((r: Rec,i: number) => (
                                <tr key={i}>
                                  <td className="font-mono text-xs">{r.nama_blok || r.kode_blok || '-'}</td>
                                  <td className="num font-mono font-bold">{fmt(r.batang_utuh)}</td>
                                  <td className="num font-mono" style={{ color:'var(--c-accent)' }}>{fmtV(r.vol_batang)}</td>
                                  <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmt(r.potongan)}</td>
                                  <td className="num font-mono" style={{ color:'#7c3aed' }}>{fmtV(r.vol_potongan)}</td>
                                  <td className="num font-mono font-bold">
                                    {fmtV(Number(r.vol_batang||0)+Number(r.vol_potongan||0))}
                                  </td>
                                </tr>
                              ))}
                              <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                                <td className="text-xs uppercase" style={{ color:'var(--c-text2)' }}>Subtotal</td>
                                <td className="num font-mono font-bold">{fmt(blokRows.reduce((a: number,r: Rec)=>a+Number(r.batang_utuh||0),0))}</td>
                                <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV(blokRows.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0),0))}</td>
                                <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmt(blokRows.reduce((a: number,r: Rec)=>a+Number(r.potongan||0),0))}</td>
                                <td className="num font-mono font-bold" style={{ color:'#7c3aed' }}>{fmtV(blokRows.reduce((a: number,r: Rec)=>a+Number(r.vol_potongan||0),0))}</td>
                                <td className="num font-mono font-bold">{fmtV(blokRows.reduce((a: number,r: Rec)=>a+Number(r.vol_batang||0)+Number(r.vol_potongan||0),0))}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })
          })()}
        </div>
      )}
      </>)}
    </div>
  )
}

// ══════════════════════════════════════════════════════
// STAPEL METER LHP PANEL
// ══════════════════════════════════════════════════════
function StapelLHPPanel({ canEdit }: { canEdit?: boolean }) {
  const konfirmasi = useConfirm()
  const fmtV2 = fmtV

  const [rows,    setRows]    = useState<Rec[]>([])
  const [total,   setTotal]   = useState(0)
  const [page,    setPage]    = useState(1)
  const [pages,   setPages]   = useState(1)
  const [loading, setLoading] = useState(false)
  const [q,       setQ]       = useState('')
  const [inputQ,  setInputQ]  = useState('')
  const [form,    setForm]    = useState<Rec | null>(null)
  const [saving,  setSaving]  = useState(false)
  const [summary, setSummary] = useState<Rec | null>(null)

  const emptyForm = {
    no_lhp: '', tanggal: new Date().toISOString().slice(0, 10),
    tumpukkan: '', lokasi_petak: '', total_volume: '', keterangan: ''
  }

  const loadSummary = useCallback(async () => {
    try {
      const { data } = await api.get('/stapel-meter/lhp/summary')
      setSummary(data)
    } catch {}
  }, [])

  const load = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/lhp', { params: { page: pg, q, per_page: 50 } })
      setRows(data.data); setTotal(data.pagination.total); setPages(data.pagination.total_pages)
    } catch {} finally { setLoading(false) }
  }, [page, q])

  useEffect(() => { load(); loadSummary() }, [load, loadSummary])

  const applySearch = (e: FormEvent) => { e.preventDefault(); setQ(inputQ); setPage(1) }

  const doSave = async () => {
    const d = form
    if (!d) return
    if (!d.no_lhp || !d.tanggal) { toast.error('Nomor LHP & Tanggal wajib diisi'); return }
    if (!(parseFloat(d.total_volume) > 0)) { toast.error('Total Volume harus > 0'); return }
    setSaving(true)
    try {
      if (d.id) {
        await api.put(`/stapel-meter/lhp/${d.id}`, d)
        toast.success('Data berhasil diubah')
      } else {
        await api.post('/stapel-meter/lhp', d)
        toast.success('LHP Stapel berhasil ditambahkan')
      }
      setForm(null); load(1); loadSummary()
    } catch (err) {
      tampilGalat(err, 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id: string) => {
    if (!await konfirmasi({ title: 'Hapus LHP Stapel',
        message: 'Hapus data LHP Stapel ini?', confirmText: 'Ya, hapus' })) return
    await api.delete(`/stapel-meter/lhp/${id}`)
    toast.success('Data dihapus'); load(1); loadSummary()
  }

  const sm = summary?.summary

  return (
    <div className="space-y-4">
      {/* Summary KPI */}
      {sm && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            { label:'Total LHP',      val: Number(sm.total_lhp).toLocaleString('id-ID'),     sub:'entri',      c:'var(--c-accent)' },
            { label:'Nomor LHP',      val: Number(sm.total_no_lhp).toLocaleString('id-ID'),  sub:'no. LHP',    c:'#0284c7' },
            { label:'Total Volume',   val: fmtV2(sm.total_volume),                           sub:'m³ stapel',  c:'#16a34a' },
          ].map(({ label, val, sub, c }) => (
            <div key={label} className="card p-4">
              <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>{label}</div>
              <div className="font-bold font-mono text-xl" style={{ color: c }}>{val}</div>
              <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>{sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Per No LHP */}
      {summary?.per_lhp?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5 text-xs font-bold uppercase tracking-widest"
            style={{ borderBottom:'1px solid var(--c-border)', color:'var(--c-text2)', background:'var(--c-surface2)' }}>
            Rekap Per No LHP
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>No. LHP</th>
                <th className="num">Tumpukkan</th>
                <th className="num">Volume (m³)</th>
              </tr></thead>
              <tbody>
                {(summary?.per_lhp || []).map((r: Rec, i: number) => (
                  <tr key={i}>
                    <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_lhp || '-'}</td>
                    <td className="num font-mono">{Number(r.tumpukkan).toLocaleString('id-ID')}</td>
                    <td className="num font-mono font-bold" style={{ color:'#16a34a' }}>{fmtV2(r.volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap gap-2 items-center">
        <form onSubmit={applySearch} className="flex gap-2 flex-1 min-w-48">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
            <input className="input pl-9 text-sm" placeholder="Cari No LHP, tumpukkan, lokasi…"
              value={inputQ} onChange={e => setInputQ(e.target.value)}/>
          </div>
          <button type="submit" className="btn btn-secondary btn-sm"><Search size={13}/></button>
        </form>
        {canEdit && (
          <button onClick={() => setForm({ ...emptyForm })} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah LHP Stapel
          </button>
        )}
      </div>

      {/* Form tambah/edit */}
      {form && (
        <div className="card p-5 space-y-4" style={{ border:'2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <div className="font-display font-bold text-sm" style={{ color:'var(--c-accent)' }}>
              <Layers size={15} className="inline mr-1.5"/>{form.id ? 'Edit' : 'Tambah'} LHP Stapel Meter
            </div>
            <button onClick={() => setForm(null)} className="p-1 rounded" style={{ color:'var(--c-text2)' }}><X size={15}/></button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="label">Nomor LHP *</label>
              <input className="input w-full" placeholder="cth: LHP-SM-001"
                value={form.no_lhp} onChange={e => setForm(f => ({ ...f, no_lhp: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input w-full" value={form.tanggal}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tumpukkan</label>
              <input className="input w-full" placeholder="cth: Tumpukkan A"
                value={form.tumpukkan} onChange={e => setForm(f => ({ ...f, tumpukkan: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lokasi / Petak</label>
              <input className="input w-full" placeholder="cth: Petak 001"
                value={form.lokasi_petak} onChange={e => setForm(f => ({ ...f, lokasi_petak: e.target.value }))}/>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Total Volume (m³) *</label>
              <input type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.total_volume} onChange={e => setForm(f => ({ ...f, total_volume: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Keterangan</label>
              <input className="input w-full" placeholder="Opsional"
                value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary">Batal</button>
            <button onClick={doSave} disabled={saving} className="btn btn-primary">
              {saving ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</> : <><Save size={14}/> Simpan</>}
            </button>
          </div>
        </div>
      )}

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            {loading ? 'Memuat…' : `${total} LHP Stapel Meter`}
          </span>
          <span className="text-xs" style={{ color:'var(--c-text3)' }}>Hal {page}/{pages}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. LHP</th>
                <th>Tanggal</th>
                <th>Tumpukkan</th>
                <th>Lokasi / Petak</th>
                <th className="num">Total Volume (m³)</th>
                <th>Keterangan</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={canEdit ? 7 : 6} className="text-center py-10">
                  <Spinner size={26} className="ld-tengah mb-2" />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={canEdit ? 7 : 6} className="text-center py-12">
                  <Layers size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color:'var(--c-text2)' }}>Belum ada LHP Stapel Meter</div>
                </td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_lhp}</td>
                  <td className="font-mono text-xs">{r.tanggal || '-'}</td>
                  <td className="text-xs">{r.tumpukkan || '-'}</td>
                  <td className="text-xs">{r.lokasi_petak || '-'}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>
                    {r.total_volume != null ? Number(r.total_volume).toLocaleString('id-ID', { minimumFractionDigits:2, maximumFractionDigits:2 }) : '-'}
                  </td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                  {canEdit && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r, total_volume: String(r.total_volume) })}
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
            <button className="page-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              const tp = pages; const pp = page
              let p = tp <= 7 || pp <= 4 ? i + 1 : pp >= tp - 3 ? tp - 6 + i : pp - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button className="page-btn" disabled={page >= pages} onClick={() => setPage(p => p + 1)}><ChevronRight size={14}/></button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function LHPPage() {
  const { hasRole } = useAuth()
  const blokOpts = useBlokOptions()
  const [rows,    setRows]    = useState<LhpBatang[]>([])
  const [pg,      setPg]      = useState({ page:1, per_page:50, total:0, total_pages:1 })
  const [perPage, setPerPage] = useState(50)
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState({ q:'', blok:'', kelompok:'', status:'AKTIF', sort:'id_kayu', dir:'asc', tgl_dari:'', tgl_sampai:'' })
  // teks cari baru dipakai saat Enter/Cari (sama dengan layar lain), bukan tiap ketikan
  const [inputQ, setInputQ] = useState('')
  const urutMuat = useRef(0)
  const [showGenerate, setShowGenerate] = useState(false)
  const [showUpload,   setShowUpload]   = useState(false)
  const [panelId,      setPanelId]      = useState<'input' | 'hapus' | null>(null)
  const [tab,         setTab]          = useTabUrl('data', ['data','rekap','stok','stapel_lhp','bucking'])
  const [lhcCount, setLhcCount] = useState(0)
  const [stats, setStats] = useState<Rec | null>(null)
  const [showHistory,  setShowHistory]  = useState(false)
  const [historyRec,   setHistoryRec]   = useState<Rec | null>(null)
  const [editRec,      setEditRec]      = useState<LhpBatang | null>(null)
  const konfirmasi = useConfirm()

  // Stats KPI (semua status non-void)
  useEffect(() => {
    api.get('/lhp/rekap', { params: { status: 'semua' } })
      .then(r => setStats(r.data?.summary))
      .catch(() => {})
  }, [])

  // Stats pending LHC
  useEffect(() => {
    api.get('/pengukuran/rekap')
      .then(r => {
        const belum = r.data?.per_blok?.reduce((a: number,b: Rec)=>a+Number(b.belum_lhp||0),0)||0
        setLhcCount(belum)
      })
      .catch(()=>{})
  }, [])

  const load = useCallback(async (page = 1) => {
    // penyaring berganti cepat → jawaban lama yang datang belakangan tak boleh menimpa yang baru
    const ke = ++urutMuat.current
    setLoading(true)
    try {
      const { data } = await api.get<DaftarHalaman<LhpBatang>>('/lhp', { params: { page, per_page:perPage, ...filter } })
      if (ke !== urutMuat.current) return
      setRows(data.data)
      setPg(data.pagination)
    } catch {} finally { if (ke === urutMuat.current) setLoading(false) }
  }, [filter, perPage])

  useEffect(() => { load(1) }, [load])


  // Perintah layar ini dikirim ke pita di kepala layar; yang tidak berkaitan
  // dengan LHP tidak ikut muncul di sini.
  usePitaHalaman([
    { label: 'Tampilan',
      utama: { ikon: Package, teks: 'Daftar\nLHP', aktif: tab === 'data', aksi: () => setTab('data') },
      kecil: [
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => load(pg.page) },
        { ikon: BarChart2, teks: 'Rekapitulasi', aksi: () => setTab('rekap') },
        { ikon: Layers, teks: 'Stok kayu', aksi: () => setTab('stok') },
      ] },
    { label: 'Kayu lain',
      kecil: [
        { ikon: Scissors, teks: 'Bucking', aksi: () => setTab('bucking') },
        { ikon: Layers, teks: 'Stapel LHP', aksi: () => setTab('stapel_lhp') },
      ] },
    hasRole('operator') && { label: 'Tambah',
      utama: { ikon: Plus, teks: lhcCount > 0 ? `Buat\nLHP (${lhcCount > 99 ? '99+' : lhcCount})` : 'Buat dari\npengukuran',
               aksi: () => setShowGenerate(true) },
      kecil: [
        { ikon: Upload, teks: 'Unggah Excel', aksi: () => setShowUpload(true) },
        { ikon: Plus, teks: 'Input per ID batang', aksi: () => { setTab('data'); setPanelId('input') } },
        { ikon: Trash2, teks: 'Hapus per ID batang', aksi: () => { setTab('data'); setPanelId('hapus') } },
      ] },
    { label: 'Cetak & Ekspor',
      render: <TombolPratinjau target={() => `/api/lhp/export?${qsFilter(filter)}`}/> },
  ], [tab, pg.page, hasRole, lhcCount, filter])

  // Penyaring menetap di panel kiri supaya tabel memakai seluruh lebar layar.
  // panel hanya untuk tab Data: tab lain punya penyaringnya sendiri di isi halaman
  usePanelSamping(tab === 'data' ? (
    <>
      <GrupPanel label="Pencarian">
        <input aria-label="Pencarian" className="input" placeholder="ID batang, barcode, no. LHP…"
          value={inputQ} onChange={e => setInputQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') setFilter(f => ({ ...f, q: inputQ.trim() })) }} />
        <button className="btn btn-primary btn-sm" onClick={() => setFilter(f => ({ ...f, q: inputQ.trim() }))}>
          <Search size={13} /> Cari
        </button>
      </GrupPanel>
      <GrupPanel label="Penyaring" aktif={[filter.blok, filter.kelompok, filter.status !== 'AKTIF' ? 1 : 0].filter(Boolean).length}>
        <label className="pf-label">Blok</label>
        <select aria-label="Blok" className="input" value={filter.blok}
          onChange={e => setFilter(f => ({ ...f, blok: e.target.value }))}>
          <option value="">Semua blok</option>
          {(blokOpts || []).map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <label className="pf-label">Kelompok jenis</label>
        <select aria-label="Kelompok jenis" className="input" value={filter.kelompok}
          onChange={e => setFilter(f => ({ ...f, kelompok: e.target.value }))}>
          <option value="">Semua kelompok</option>
          <option value="Meranti">Meranti</option>
          <option value="RC">Rimba Campuran</option>
          <option value="KI">Kayu Indah</option>
        </select>
        <label className="pf-label">Status</label>
        <select aria-label="Status" className="input" value={filter.status}
          onChange={e => setFilter(f => ({ ...f, status: e.target.value }))}>
          <option value="AKTIF">Aktif</option>
          <option value="TERJUAL">Terjual</option>
          <option value="DIBUCKING">Dibucking</option>
          <option value="VOID">Void</option>
          <option value="semua">Semua status</option>
        </select>
      </GrupPanel>
      <GrupPanel label="Tanggal LHP" aktif={(filter.tgl_dari || filter.tgl_sampai) ? 1 : 0}>
        <label className="pf-label">Dari</label>
        <input aria-label="Dari tanggal" className="input" type="date" value={filter.tgl_dari}
          onChange={e => setFilter(f=>({...f,tgl_dari:e.target.value}))}/>
        <label className="pf-label">Sampai</label>
        <input aria-label="Sampai tanggal" className="input" type="date" value={filter.tgl_sampai}
          onChange={e => setFilter(f=>({...f,tgl_sampai:e.target.value}))}/>
        <button className="btn btn-secondary btn-sm"
          onClick={() => { setInputQ(''); setFilter({q:'',blok:'',kelompok:'',status:'AKTIF',sort:'id_kayu',dir:'asc',tgl_dari:'',tgl_sampai:''}) }}>
          Bersihkan penyaring
        </button>
      </GrupPanel>
      <GrupPanel label="Hasil penyaring">
        <RingkasPanel label="Baris tampil" nilai={fmt(pg.total)} tebal />
      </GrupPanel>
      <GrupPanel label="Keseluruhan (tanpa penyaring)">
        <RingkasPanel label="Batang LHP" nilai={fmt(stats?.total_batang)} />
        <RingkasPanel label="Jumlah LHP" nilai={fmt(stats?.jumlah_lhp)} />
        <RingkasPanel label="Vol. Meranti" nilai={`${fmtV(stats?.meranti_volume)} m³`} />
        <RingkasPanel label="Vol. RC" nilai={`${fmtV(stats?.rc_volume)} m³`} />
        <RingkasPanel label="Volume" nilai={`${fmtV(stats?.total_volume)} m³`} tebal />
        <RingkasPanel label="Belum LHP" nilai={fmt(lhcCount)} />
      </GrupPanel>
    </>
  ) : null,
    [tab, inputQ, filter, blokOpts, pg.total, stats, lhcCount, load])

  useStatusHalaman(
    `${fmt(pg.total)} baris · ${fmtV(stats?.total_volume)} m³` +
    (filter.status ? ` · status ${filter.status.toLowerCase()}` : ''),
    [pg.total, stats, filter.status])

  const kolom: (Kolom<LhpBatang> | false)[] = [
    { kunci: 'id_kayu', label: 'ID Batang', lebar: 100,
      render: (r: any) => <span className="font-mono font-bold" style={{ color:'var(--c-accent)' }}>{r.id_kayu}</span> },
    { kunci: 'id_barcode', label: 'ID Barcode', lebar: 200 },
    { kunci: 'kode_blok', label: 'Blok', lebar: 150 },
    { kunci: 'petak', label: 'Petak', lebar: 65 },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'kelompok_jenis', label: 'Kelompok', lebar: 85, render: (r: any) => <BadgeKelompok val={r.kelompok_jenis}/> },
    { kunci: 'no_pohon', label: 'No Pohon', lebar: 75, num: true },
    { kunci: 'panjang_m', label: 'Panjang', lebar: 70, num: true, format: fmtD },
    { kunci: 'diameter_rata_cm', label: 'D.Rata (cm)', lebar: 85, num: true, format: fmtD },
    { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 95, num: true, nilai: (r: any) => Number(r.volume_m3) || 0,
      format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'kelompok_diameter', label: 'Kel. Diam', lebar: 85 },
    { kunci: 'status_baris', label: 'Status', lebar: 90, render: (r: any) => <BadgeStatus val={r.status_baris}/> },
    { kunci: 'sumber', label: 'Sumber', lebar: 75, nilai: (r: any) => (r.sumber_lhc_id ? 'dari LHC' : 'manual') },
    { kunci: 'aksi', label: 'Aksi', lebar: 95, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => { setHistoryRec(r); setShowHistory(true) }} className="ta-alat" title="Riwayat"><History size={12}/></button>
          {hasRole('superadmin') && (
            <button onClick={() => setEditRec(r)} className="ta-alat" title="Edit batang"><Edit2 size={12}/></button>
          )}
          {hasRole('superadmin') && r.status_baris === 'VOID' && (
            <button onClick={() => handlePulihkan(r.id_kayu)} className="ta-alat" title="Pulihkan ke AKTIF"
              style={{ color:'var(--c-success)' }}><RefreshCw size={12}/></button>
          )}
          {hasRole('superadmin') && r.status_baris === 'VOID' && (
            <button onClick={() => handleHapusVoid(r.id_kayu)} className="ta-alat" title="Hapus permanen"
              style={{ color:'var(--c-danger)' }}><Trash2 size={12}/></button>
          )}
          {hasRole('admin') && r.status_baris !== 'TERJUAL' && r.status_baris !== 'VOID' && (
            <button onClick={() => handleVoid(r.id_kayu)} className="ta-alat" title="Void" style={{ color:'var(--c-danger)' }}><Trash2 size={12}/></button>
          )}
        </span>) },
  ]

  async function handleVoid(id_kayu: any) {
    const alasan = window.prompt(`Alasan void batang ${id_kayu}:`)
    if (alasan === null) return
    try {
      await api.delete(`/lhp/${id_kayu}`, { data: { alasan } })
      load(pg.page)
    } catch {}
  }

  // Hapus permanen (bukan void) supaya ID bisa diinput ulang; pengukuran asalnya kembali "belum LHP".
  async function handleHapusVoid(id_kayu: string) {
    if (!await konfirmasi({ title: 'Hapus permanen', variant: 'danger', confirmText: 'Ya, hapus',
      message: `Hapus batang ${id_kayu} secara permanen? Pengukuran asalnya kembali berstatus belum LHP.` })) return
    try {
      const { data } = await api.delete('/lhp/hapus-bulk', { data: { id_list: [id_kayu] } })
      if (data?.terhapus) { toast.success(`Batang ${id_kayu} dihapus permanen`); load(pg.page) }
      else toast.error(data?.ditolak?.[0]?.error || `Batang ${id_kayu} tidak bisa dihapus`)
    } catch {}
  }

  async function handlePulihkan(id_kayu: string) {
    if (!await konfirmasi({ title: 'Pulihkan batang', message: `Kembalikan batang ${id_kayu} dari VOID ke AKTIF?`, variant: 'info' })) return
    try {
      await api.post(`/lhp/${id_kayu}/pulihkan`)
      toast.success(`Batang ${id_kayu} kembali AKTIF`)
      load(pg.page)
    } catch {}
  }

  return (
    <div className="page-enter space-y-3">
      <KpiStrip items={[
        { label: 'Total Batang', ikon: Package, warna: 'var(--c-accent2)', nilai: fmt(stats?.total_batang), sub: 'semua produksi' },
        { label: 'Total Volume', nilai: `${fmtV(stats?.total_volume)} m³`, sub: 'diproduksi' },
        { label: 'Jumlah LHP', warna: '#d97706', nilai: fmt(stats?.jumlah_lhp), sub: 'dokumen LHP' },
        { label: 'Vol. Meranti', warna: '#0d9488', nilai: `${fmtV(stats?.meranti_volume)} m³` },
        { label: 'Vol. RC', warna: '#2563eb', nilai: `${fmtV(stats?.rc_volume)} m³` },
      ]} />
      {showUpload && (
        <UploadLHPModal

          onClose={() => setShowUpload(false)}
          onSuccess={() => load(1)}
        />
      )}
      {showGenerate && (
        <ModalGeneratePengukuran
          onClose={() => setShowGenerate(false)}
          onSuccess={() => { load(1); setLhcCount(0) }}
        />
      )}

      {tab === 'rekap'      && <RekapLHPPanel />}
      {tab === 'stok'       && <StokKayuPanel />}
      {tab === 'bucking'    && <BuckingPage embedded />}
      {tab === 'stapel_lhp' && <StapelLHPPanel canEdit={hasRole('operator')} />}

      {tab === 'data' && <>
      {panelId && (
        <PanelIdBatangLHP key={panelId} mode={panelId} onClose={() => setPanelId(null)}
          onSuccess={() => { load(1); api.get('/lhp/rekap', { params: { status: 'semua' } }).then(r => setStats(r.data?.summary)).catch(() => {}) }} />
      )}

      {/* Banner LHC pending */}
      {lhcCount > 0 && (
        <div className="rounded-xl p-3.5 flex items-center gap-3"
          style={{ background:'var(--t-oranye-bg)', border:'1px solid var(--t-kuning-garis2)' }}>
          <AlertCircle size={18} style={{ color:'#d97706' }} className="flex-shrink-0"/>
          <div className="text-sm" style={{ color:'var(--t-oranye-tx)' }}>
            Ada <strong>{lhcCount} data Pengukuran</strong> yang belum dibuatkan LHP.
            Klik <strong>"Buat LHP"</strong> untuk memprosesnya.
          </div>
        </div>
      )}

      <TabelAtribut
        chip={[
          { label: 'Cari', nilai: filter.q, hapus: () => { setInputQ(''); setFilter(f => ({ ...f, q: '' })) } },
          { label: 'Blok', nilai: filter.blok, hapus: () => setFilter(f => ({ ...f, blok: '' })) },
          { label: 'Kelompok', nilai: filter.kelompok, hapus: () => setFilter(f => ({ ...f, kelompok: '' })) },
          { label: 'Status', nilai: filter.status !== 'AKTIF' && (filter.status || 'semua'), hapus: () => setFilter(f => ({ ...f, status: 'AKTIF' })) },
          { label: 'Tanggal LHP', nilai: (filter.tgl_dari || filter.tgl_sampai) && `${filter.tgl_dari || '…'} s/d ${filter.tgl_sampai || '…'}`,
            hapus: () => setFilter(f => ({ ...f, tgl_dari: '', tgl_sampai: '' })) },
        ]} bersihkan={() => { setInputQ(''); setFilter({ q:'', blok:'', kelompok:'', status:'AKTIF', sort:'id_kayu', dir:'asc', tgl_dari:'', tgl_sampai:'' }) }}
       
        judul={`Data LHP — ${filter.status && filter.status !== 'semua' ? filter.status.toLowerCase() : 'semua status'}`}
        kolom={kolom} baris={rows} kunciBaris="id_kayu"
        memuat={loading} kosong="Belum ada data LHP"
        nomorAwal={(pg.page - 1) * perPage}
        gayaBaris={r => r.status_baris === 'VOID' ? { opacity: .55 } : undefined}
        kaki={<Halaman hal={pg.page} jumlahHal={pg.total_pages} total={pg.total} onHal={load}
                perHal={perPage} onPerHal={setPerPage} />}
      />
         </>}
      {editRec && <ModalEditLHP batang={editRec} onClose={() => setEditRec(null)} onSuccess={() => load(pg.page)} />}
      {showHistory && historyRec && (
        <HistoryModal tabel="t_lhp_batang" recordId={historyRec.id_kayu}
          label={historyRec.id_kayu} onClose={() => setShowHistory(false)} />
      )}
        </div>
  )
}

/**
 * StapelPage.jsx - Stapel Meter (kayu tumpukan)
 * Tab: Pengukuran | LHP | Penjualan (PO)
 */
import { useState, useEffect, useCallback } from 'react'
import {
  Layers, Plus, Edit2, Trash2, RefreshCw, Search,
  CheckCircle2, AlertCircle, ChevronLeft, ChevronRight,
  Download, FileSpreadsheet, QrCode, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import KpiStrip from '../components/KpiStrip'
import { usePitaHalaman, TombolBesar } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { KotakCari, PilihSaring, TombolBersihkan, OPSI_KELOMPOK } from '../components/Saring'
import TabelAtribut, { Halaman } from '../components/TabelAtribut'

const KELOMPOK = ['Meranti', 'RC']
import { fmtVol as fmtV2, fmtTglSlash as fmtTgl, tglLokal, fmtBulanPanjang } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { StapelMeter } from '../types/entities'
import { tinggiVh } from '../utils/tinggi'
function bulanOptions() {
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
const BULAN_OPTS = bulanOptions()

/* ══════════════════════════════════════════════════════
   TAB 1 - Pengukuran Stapel
══════════════════════════════════════════════════════ */
/** Penyaring tab stapel di panel kiri (pola baku) + ringkasan stapel yang sama di semua tab. */
type SaringRekap = { bulan: string; kelompok: string }
type PropTab = { rekap: Rec | null; setSaring: (s: SaringRekap) => void }

function usePanelStapel(rekap: Rec | null, setSaring: PropTab['setSaring'], q: string, setQ: (v: string) => void, bulan: string, setBulan: (v: string) => void,
                        cari: string, kelompok?: { v: string; set: (v: string) => void }) {
  const nAktif = [q, bulan, kelompok?.v].filter(Boolean).length
  // ringkasan stapel ikut bulan & kelompok tab yang aktif
  useEffect(() => { setSaring({ bulan, kelompok: kelompok?.v || '' }) }, [bulan, kelompok?.v]) // eslint-disable-line react-hooks/exhaustive-deps -- setSaring = setState, tetap
  usePanelSamping(
    <>
      <GrupPanel label="Pencarian" aktif={q ? 1 : 0}>
        <KotakCari value={q} onCari={setQ} placeholder={cari} />
      </GrupPanel>
      <GrupPanel label="Periode" aktif={bulan ? 1 : 0}>
        <PilihSaring label="Bulan" semua="Semua bulan" value={bulan} onChange={setBulan} opsi={BULAN_OPTS.map(o => ({ value: o.val, label: o.lbl }))} />
      </GrupPanel>
      {kelompok && (
        <GrupPanel label="Kayu" aktif={kelompok.v ? 1 : 0}>
          <PilihSaring label="Kelompok" semua="Semua kelompok" value={kelompok.v} onChange={kelompok.set} opsi={OPSI_KELOMPOK.slice(0, 2)} />
        </GrupPanel>
      )}
      <TombolBersihkan aktif={nAktif} onClick={() => { setQ(''); setBulan(''); kelompok?.set('') }} />
      {rekap && (
        <GrupPanel label="Ringkasan stapel">
          <RingkasPanel label="Volume SM" nilai={`${fmtV2(rekap.summary?.total_volume_sm)} m³`} />
          <RingkasPanel label="Volume konversi" nilai={`${fmtV2(rekap.summary?.total_volume_konversi)} m³`} />
          <RingkasPanel label="Total LHP" nilai={`${fmtV2(rekap.summary?.total_lhp_volume)} m³`} tebal />
          <RingkasPanel label="Total terjual" nilai={`${fmtV2(rekap.summary?.total_jual_volume)} m³`} tebal />
        </GrupPanel>
      )}
    </>,
    [rekap, q, bulan, kelompok?.v])
}

function TabPengukuran({ rekap, setSaring }: PropTab) {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]         = useState<Rec[]>([])
  const [loading, setLoading]   = useState(true)
  const [q, setQ]               = useState('')
  const [kelompok, setKelompok] = useState('')
  const [bulan, setBulan]       = useState('')
  const [page, setPage]         = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]         = useState<Partial<StapelMeter> | null>(null)
  const [saving, setSaving]     = useState(false)

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter', { params: { q, kelompok, bulan, page: p, per_page: 20 } })
      setRows(data.data || [])
      setTotalPages(data.pagination?.total_pages || 1)
    } catch { toast.error('Gagal memuat data') }
    finally { setLoading(false) }
  }, [q, kelompok, bulan, page])

  // Setiap pengubah penyaring sudah mengembalikan halaman ke 1, jadi satu efek = satu permintaan.
  useEffect(() => { load(page) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const initForm = (row: Rec | null = null) => setForm(row ? { ...row } : {
    tanggal: tglLokal(),
    kelompok_jenis: 'Meranti', jenis: '', panjang: '', lebar: '', tinggi: '',
    konversi: 0.63, keterangan: '',
  })

  const handleSave = async () => {
    const f = form
    if (!f) return
    if (!f.jenis || !f.tanggal || !f.panjang || !f.lebar || !f.tinggi)
      return toast.error('Tanggal, Jenis, Panjang, Lebar, Tinggi wajib diisi')
    setSaving(true)
    try {
      if (f.id) {
        await api.put(`/stapel-meter/${f.id}`, f)
        toast.success('Data diperbarui')
      } else {
        const { data } = await api.post('/stapel-meter', f)
        toast.success(`Tersimpan · ID: ${data.id_stapel}`)
      }
      setForm(null); load(1); setPage(1)
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row: Rec) => {
    if (!await confirmDialog({ title: 'Hapus Data Stapel', message: `Hapus tumpukan ${row.id_stapel || `#${row.id}`}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { tampilGalat(e, 'Gagal menghapus') }
  }

  const vsm  = (f: Rec) => f.panjang && f.lebar && f.tinggi ? (parseFloat(f.panjang) * parseFloat(f.lebar) * parseFloat(f.tinggi)).toFixed(2) : '-'
  const vkov = (f: Rec) => f.panjang && f.lebar && f.tinggi ? (parseFloat(f.panjang) * parseFloat(f.lebar) * parseFloat(f.tinggi) * parseFloat(f.konversi || 0.63)).toFixed(2) : '-'

  usePanelStapel(rekap, setSaring, q, v => { setQ(v); setPage(1) }, bulan, v => { setBulan(v); setPage(1) }, 'Cari ID, jenis, keterangan…', { v: kelompok, set: v => { setKelompok(v); setPage(1) } })
  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="flex-1"/>
        {canEdit && (
          <button onClick={() => initForm()} className="btn btn-primary btn-sm">
            <Plus size={13}/> Input Tumpukan
          </button>
        )}
        <button aria-label="Muat ulang" title="Muat ulang" onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>

      {/* Form */}
      {form && (
        <div className="card p-5 space-y-4" style={{ border: '2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
              {form.id ? `Edit Tumpukan ${form.id_stapel}` : 'Input Tumpukan Baru'}
            </h3>
            <button aria-label="Tutup" title="Tutup" onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input" value={form.tanggal || ''}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Kelompok Jenis *</label>
              <select className="input" value={form.kelompok_jenis || ''}
                onChange={e => setForm(f => ({ ...f, kelompok_jenis: e.target.value }))}>
                {KELOMPOK.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran (RC)' : k}</option>)}
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="label">Jenis Kayu *</label>
              <input className="input" placeholder="Meranti Merah, Ulin…" value={form.jenis || ''}
                onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Panjang (m) *</label>
              <input type="number" step="0.01" className="input" value={form.panjang || ''}
                onChange={e => setForm(f => ({ ...f, panjang: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lebar (m) *</label>
              <input type="number" step="0.01" className="input" value={form.lebar || ''}
                onChange={e => setForm(f => ({ ...f, lebar: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tinggi (m) *</label>
              <input type="number" step="0.01" className="input" value={form.tinggi || ''}
                onChange={e => setForm(f => ({ ...f, tinggi: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Konversi</label>
              <input type="number" step="0.01" className="input" value={form.konversi ?? 0.63}
                onChange={e => setForm(f => ({ ...f, konversi: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Vol SM (hitung otomatis)</label>
              <input className="input font-mono" readOnly value={vsm(form)} style={{ background: 'var(--c-surface2)', color: 'var(--c-accent)' }}/>
            </div>
            <div>
              <label className="label">Vol Konversi</label>
              <input className="input font-mono" readOnly value={vkov(form)} style={{ background: 'var(--c-surface2)', color: 'var(--c-accent)' }}/>
            </div>
            <div className="sm:col-span-3">
              <label className="label">Keterangan</label>
              <input className="input" value={form.keterangan || ''}
                onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={handleSave} disabled={saving} className="btn btn-primary btn-sm">
              {saving ? 'Menyimpan…' : form.id ? 'Simpan Perubahan' : 'Simpan'}
            </button>
          </div>
        </div>
      )}

      <TabelAtribut
        judul="Pengukuran tumpukan" kunciBaris="id"
        kolom={[
    { kunci: 'id_stapel', label: 'ID Stapel', lebar: 130, nilai: r => r.id_stapel || `#${r.id}`, render: r => <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{r.id_stapel || `#${r.id}`}</span> },
    { kunci: 'id_barcode', label: 'Barcode', lebar: 150 },
    { kunci: 'tanggal', label: 'Tanggal', lebar: 90, format: fmtTgl },
    { kunci: 'kelompok_jenis', label: 'Kelompok', lebar: 85, render: r => r.kelompok_jenis ? (
        <span className="badge"
          style={{ background: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent3)' : 'var(--c-warn-bg)',
                   color: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent)' : 'var(--t-oranye-tx)' }}>
          {r.kelompok_jenis}
        </span>) : '' },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'plt', label: 'P × L × T (m)', lebar: 120, nilai: r => `${r.panjang} × ${r.lebar} × ${r.tinggi}` },
    { kunci: 'volume_sm', label: 'Vol SM', lebar: 90, num: true, nilai: r => Number(r.volume_sm) || 0, format: fmtV2, jumlah: true, labelJumlah: 'Vol SM' },
    { kunci: 'volume_konversi', label: 'Vol Konv.', lebar: 90, num: true, nilai: r => Number(r.volume_konversi) || 0, format: fmtV2, jumlah: true, labelJumlah: 'Vol Konv.' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 150 },
    canEdit && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => initForm(r)} title="Edit" className="ta-alat"><Edit2 size={12}/></button>
          <button onClick={() => handleDelete(r)} title="Hapus" className="ta-alat" style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button>
        </span>) },
  ]}
        baris={rows} memuat={loading} kosong="Belum ada data tumpukan"
        tinggi={tinggiVh(340)}
        kaki={<Halaman hal={page} jumlahHal={totalPages} onHal={setPage} />}
      />
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   TAB 2 - LHP Stapel
══════════════════════════════════════════════════════ */
function TabLHP({ rekap, setSaring }: PropTab) {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [bulan, setBulan]     = useState('')
  const [page, setPage]       = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]       = useState<Rec | null>(null)
  const [saving, setSaving]   = useState(false)

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/lhp', { params: { q, bulan, page: p, per_page: 20 } })
      setRows(data.data || [])
      setTotalPages(data.pagination?.total_pages || 1)
    } catch {} finally { setLoading(false) }
  }, [q, bulan, page])

  useEffect(() => { load(page) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const initForm = (row: Rec | null = null) => setForm(row ? { ...row } : {
    no_lhp: '', tanggal: tglLokal(),
    tumpukkan: '', lokasi_petak: '', total_volume: '', keterangan: '',
  })

  const handleSave = async () => {
    const f = form
    if (!f) return
    if (!f.no_lhp || !f.tanggal || !f.total_volume) return toast.error('No LHP, Tanggal, dan Total Volume wajib diisi')
    setSaving(true)
    try {
      if (f.id) { await api.put(`/stapel-meter/lhp/${f.id}`, f); toast.success('LHP diperbarui') }
      else       { await api.post('/stapel-meter/lhp', f); toast.success('LHP disimpan') }
      setForm(null); load(1); setPage(1)
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row: Rec) => {
    if (!await confirmDialog({ title: 'Hapus LHP', message: `Hapus LHP ${row.no_lhp}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/lhp/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { tampilGalat(e, 'Gagal menghapus') }
  }

  usePanelStapel(rekap, setSaring, q, v => { setQ(v); setPage(1) }, bulan, v => { setBulan(v); setPage(1) }, 'Cari No LHP, tumpukkan, petak…')
  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="flex-1"/>
        {canEdit && <button onClick={() => initForm()} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah LHP</button>}
        <button aria-label="Muat ulang" title="Muat ulang" onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>

      {form && (
        <div className="card p-5 space-y-4" style={{ border: '2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
              {form.id ? 'Edit LHP' : 'Tambah LHP Stapel'}
            </h3>
            <button aria-label="Tutup" title="Tutup" onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">No LHP *</label>
              <input className="input font-mono" value={form.no_lhp || ''}
                onChange={e => setForm(f => ({ ...f, no_lhp: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input" value={form.tanggal || ''}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Total Volume (m³) *</label>
              <input type="number" step="0.01" className="input" value={form.total_volume || ''}
                onChange={e => setForm(f => ({ ...f, total_volume: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Nama Tumpukkan</label>
              <input className="input" value={form.tumpukkan || ''}
                onChange={e => setForm(f => ({ ...f, tumpukkan: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lokasi Petak</label>
              <input className="input" value={form.lokasi_petak || ''}
                onChange={e => setForm(f => ({ ...f, lokasi_petak: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Keterangan</label>
              <input className="input" value={form.keterangan || ''}
                onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={handleSave} disabled={saving} className="btn btn-primary btn-sm">
              {saving ? 'Menyimpan…' : form.id ? 'Simpan Perubahan' : 'Simpan'}
            </button>
          </div>
        </div>
      )}

      <TabelAtribut
        judul="LHP stapel" kunciBaris="id"
        kolom={[
    { kunci: 'no_lhp', label: 'No LHP', lebar: 140, sorot: 'lhp', render: r => <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{r.no_lhp}</span> },
    { kunci: 'tanggal', label: 'Tanggal', lebar: 90, format: fmtTgl },
    { kunci: 'tumpukkan', label: 'Tumpukkan', lebar: 110 },
    { kunci: 'lokasi_petak', label: 'Lokasi Petak', lebar: 120 },
    { kunci: 'total_volume', label: 'Total Volume (m³)', lebar: 120, num: true, nilai: r => Number(r.total_volume) || 0, format: fmtV2, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 160 },
    canEdit && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => initForm(r)} title="Edit" className="ta-alat"><Edit2 size={12}/></button>
          <button onClick={() => handleDelete(r)} title="Hapus" className="ta-alat" style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button>
        </span>) },
  ]}
        baris={rows} memuat={loading} kosong="Belum ada LHP stapel"
        tinggi={tinggiVh(340)}
        kaki={<Halaman hal={page} jumlahHal={totalPages} onHal={setPage} />}
      />
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   TAB 3 - Penjualan / PO Stapel
══════════════════════════════════════════════════════ */
function TabPenjualan({ rekap, setSaring }: PropTab) {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [bulan, setBulan]     = useState('')
  const [page, setPage]       = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]       = useState<Rec | null>(null)
  const [saving, setSaving]   = useState(false)
  const [stapelOpts, setStapelOpts] = useState<Rec[]>([])

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/penjualan', { params: { q, bulan, page: p, per_page: 20 } })
      setRows(data.data || [])
      setTotalPages(data.pagination?.total_pages || 1)
    } catch {} finally { setLoading(false) }
  }, [q, bulan, page])

  useEffect(() => { load(page) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  // Load list stapel meter untuk dropdown
  useEffect(() => {
    if (!form) return
    api.get('/stapel-meter', { params: { per_page: 200 } })
      .then(({ data }) => setStapelOpts(data.data || []))
      .catch(() => {})
  }, [form])

  const initForm = (row: Rec | null = null) => setForm(row ? { ...row } : {
    no_skshhk: '', no_dkb: '', no_po: '',
    tanggal: tglLokal(),
    tujuan: '', alamat: '', lokasi_bongkar: '',
    kelompok_jenis: 'Meranti', jenis: '', volume: '', keterangan: '',
    id_stapel_meter: '',
  })

  const handleSave = async () => {
    const f = form
    if (!f) return
    if (!f.no_skshhk || !f.tanggal || !f.jenis || !f.volume) return toast.error('No SKSHHK, Tanggal, Jenis, Volume wajib diisi')
    setSaving(true)
    try {
      if (f.id) { await api.put(`/stapel-meter/penjualan/${f.id}`, f); toast.success('Penjualan diperbarui') }
      else       { await api.post('/stapel-meter/penjualan', f); toast.success('Penjualan disimpan') }
      setForm(null); load(1); setPage(1)
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row: Rec) => {
    if (!await confirmDialog({ title: 'Hapus Penjualan', message: `Hapus penjualan ${row.no_skshhk}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/penjualan/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { tampilGalat(e, 'Gagal menghapus') }
  }

  usePanelStapel(rekap, setSaring, q, v => { setQ(v); setPage(1) }, bulan, v => { setBulan(v); setPage(1) }, 'Cari No SKSHHK, PO, tujuan, jenis…')
  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="flex-1"/>
        {canEdit && <button onClick={() => initForm()} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah PO</button>}
        <button aria-label="Muat ulang" title="Muat ulang" onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>

      {form && (
        <div className="card p-5 space-y-4" style={{ border: '2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
              {form.id ? 'Edit Penjualan' : 'Tambah Penjualan / PO Stapel'}
            </h3>
            <button aria-label="Tutup" title="Tutup" onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="label">No SKSHHK *</label>
              <input className="input font-mono" value={form.no_skshhk || ''}
                onChange={e => setForm(f => ({ ...f, no_skshhk: e.target.value }))}/>
            </div>
            <div>
              <label className="label">No DKB</label>
              <input className="input font-mono" value={form.no_dkb || ''}
                onChange={e => setForm(f => ({ ...f, no_dkb: e.target.value }))}/>
            </div>
            <div>
              <label className="label">No PO</label>
              <input className="input font-mono" value={form.no_po || ''}
                onChange={e => setForm(f => ({ ...f, no_po: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input" value={form.tanggal || ''}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Kelompok Jenis</label>
              <select className="input" value={form.kelompok_jenis || ''}
                onChange={e => setForm(f => ({ ...f, kelompok_jenis: e.target.value }))}>
                <option value="">- Pilih -</option>
                {KELOMPOK.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran (RC)' : k}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Jenis Kayu *</label>
              <input className="input" value={form.jenis || ''}
                onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}/>
            </div>
            <div className="sm:col-span-2">
              <label className="label">Tumpukan Stapel Meter</label>
              <select className="input"
                value={form.id_stapel_meter || ''}
                onChange={e => {
                  const id = e.target.value
                  const sm = stapelOpts.find(s => String(s.id) === String(id))
                  setForm(f => ({
                    ...f,
                    id_stapel_meter: id || '',
                    ...(sm ? {
                      jenis:  sm.jenis  || f?.jenis,
                      volume: sm.volume_konversi || sm.volume_sm || f?.volume,
                    } : {}),
                  }))
                }}>
                <option value="">- (Opsional) Pilih Tumpukan -</option>
                {stapelOpts.map(s => (
                  <option key={s.id} value={s.id}>
                    #{s.id} · {s.tanggal} · {s.jenis} · {s.panjang}×{s.lebar}×{s.tinggi} · {s.volume_konversi} m³
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Volume (m³) *</label>
              <input type="number" step="0.01" className="input" value={form.volume || ''}
                onChange={e => setForm(f => ({ ...f, volume: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Tujuan</label>
              <input className="input" value={form.tujuan || ''}
                onChange={e => setForm(f => ({ ...f, tujuan: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lokasi Bongkar</label>
              <input className="input" value={form.lokasi_bongkar || ''}
                onChange={e => setForm(f => ({ ...f, lokasi_bongkar: e.target.value }))}/>
            </div>
            <div className="sm:col-span-3">
              <label className="label">Alamat</label>
              <input className="input" value={form.alamat || ''}
                onChange={e => setForm(f => ({ ...f, alamat: e.target.value }))}/>
            </div>
            <div className="sm:col-span-3">
              <label className="label">Keterangan</label>
              <input className="input" value={form.keterangan || ''}
                onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={handleSave} disabled={saving} className="btn btn-primary btn-sm">
              {saving ? 'Menyimpan…' : form.id ? 'Simpan Perubahan' : 'Simpan'}
            </button>
          </div>
        </div>
      )}

      <TabelAtribut
        judul="Penjualan / PO stapel" kunciBaris="id"
        kolom={[
    { kunci: 'no_skshhk', label: 'No SKSHHK', lebar: 150, render: r => <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{r.no_skshhk}</span> },
    { kunci: 'no_po', label: 'No PO', lebar: 120, sorot: 'po' },
    { kunci: 'tanggal', label: 'Tanggal', lebar: 90, format: fmtTgl },
    { kunci: 'kelompok_jenis', label: 'Kelompok', lebar: 85, render: r => r.kelompok_jenis ? (
        <span className="badge"
          style={{ background: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent3)' : 'var(--c-warn-bg)',
                   color: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent)' : 'var(--t-oranye-tx)' }}>
          {r.kelompok_jenis}
        </span>) : '' },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'tujuan', label: 'Tujuan', lebar: 180 },
    { kunci: 'volume', label: 'Volume (m³)', lebar: 100, num: true, nilai: r => Number(r.volume) || 0, format: fmtV2, jumlah: true, labelJumlah: 'Volume' },
    canEdit && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => initForm(r)} title="Edit" className="ta-alat"><Edit2 size={12}/></button>
          <button onClick={() => handleDelete(r)} title="Hapus" className="ta-alat" style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button>
        </span>) },
  ]}
        baris={rows} memuat={loading} kosong="Belum ada penjualan stapel"
        tinggi={tinggiVh(340)}
        kaki={<Halaman hal={page} jumlahHal={totalPages} onHal={setPage} />}
      />
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   MAIN PAGE
══════════════════════════════════════════════════════ */
const TABS = [
  { id: 'pengukuran', label: 'Pengukuran Tumpukan', teks: 'Pengukuran\ntumpukan', ikon: Layers },
  { id: 'lhp',        label: 'LHP Stapel',          teks: 'LHP\nstapel',          ikon: FileSpreadsheet },
  { id: 'penjualan',  label: 'Penjualan / PO',      teks: 'Penjualan\n/ PO',      ikon: QrCode },
]

export default function StapelPage() {
  const [tab, setTab] = useState('pengukuran')
  const [rekap, setRekap] = useState<Rec | null>(null)
  const [saring, setSaring] = useState<SaringRekap>({ bulan: '', kelompok: '' })

  useEffect(() => {
    api.get('/stapel-meter/rekap', { params: saring }).then(({ data }) => setRekap(data)).catch(() => {})
  }, [saring])

  usePitaHalaman([
    { label: 'Tampilan',
      render: (
        <div style={{ display: 'flex', gap: 2 }}>
          {TABS.map(t => (
            <TombolBesar key={t.id} ikon={t.ikon} teks={t.teks} aktif={tab === t.id} aksi={() => setTab(t.id)} />
          ))}
        </div>
      ) },
  ], [tab])



  useStatusHalaman(`Stapel meter · ${TABS.find(t => t.id === tab)?.label}`, [tab])

  return (
    <div className="page-enter space-y-3">
      {rekap && (
        <KpiStrip items={[
          { label: 'Total Volume SM', ikon: Layers, warna: 'var(--c-accent2)', nilai: `${fmtV2(rekap.summary?.total_volume_sm)} m³` },
          { label: 'Volume Konversi', nilai: `${fmtV2(rekap.summary?.total_volume_konversi)} m³` },
          { label: 'Total LHP', warna: 'var(--c-warn)', nilai: `${fmtV2(rekap.summary?.total_lhp_volume)} m³` },
          { label: 'Total Terjual', warna: 'var(--c-success)', nilai: `${fmtV2(rekap.summary?.total_jual_volume)} m³` },
        ]} />
      )}
      {tab === 'pengukuran' && <TabPengukuran rekap={rekap} setSaring={setSaring} />}
      {tab === 'lhp'        && <TabLHP rekap={rekap} setSaring={setSaring} />}
      {tab === 'penjualan'  && <TabPenjualan rekap={rekap} setSaring={setSaring} />}
    </div>
  )
}

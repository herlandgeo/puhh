/**
 * StapelPage.jsx — Stapel Meter (kayu tumpukan)
 * Tab: Pengukuran | LHP | Penjualan (PO)
 */
import { useState, useEffect, useCallback } from 'react'
import {
  Layers, Plus, Edit2, Trash2, RefreshCw, Search,
  CheckCircle2, AlertCircle, ChevronLeft, ChevronRight,
  Download, FileSpreadsheet, QrCode, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'

const KELOMPOK = ['Meranti', 'RC']
const fmtV2    = n => n == null ? '—' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtTgl   = s => { if (!s) return '—'; const d = new Date(s); return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}` }

function bulanOptions() {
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
const BULAN_OPTS = bulanOptions()

/* ── Pagination helper ── */
function Pager({ page, totalPages, onChange }) {
  if (totalPages <= 1) return null
  return (
    <div className="flex items-center gap-1 justify-center mt-3">
      <button onClick={() => onChange(page - 1)} disabled={page <= 1}
        className="btn btn-secondary btn-sm px-2 py-1"><ChevronLeft size={13}/></button>
      <span className="text-xs px-2" style={{ color: 'var(--c-text2)' }}>{page} / {totalPages}</span>
      <button onClick={() => onChange(page + 1)} disabled={page >= totalPages}
        className="btn btn-secondary btn-sm px-2 py-1"><ChevronRight size={13}/></button>
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   TAB 1 — Pengukuran Stapel
══════════════════════════════════════════════════════ */
function TabPengukuran() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]         = useState([])
  const [loading, setLoading]   = useState(true)
  const [q, setQ]               = useState('')
  const [kelompok, setKelompok] = useState('')
  const [bulan, setBulan]       = useState('')
  const [page, setPage]         = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]         = useState(null)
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

  useEffect(() => { load(1); setPage(1) }, [q, kelompok, bulan])
  useEffect(() => { load(page) }, [page])

  const initForm = (row = null) => setForm(row ? { ...row } : {
    tanggal: new Date().toISOString().slice(0, 10),
    kelompok_jenis: 'Meranti', jenis: '', panjang: '', lebar: '', tinggi: '',
    konversi: 0.63, keterangan: '',
  })

  const handleSave = async () => {
    const f = form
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
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row) => {
    if (!await confirmDialog({ title: 'Hapus Data Stapel', message: `Hapus tumpukan ${row.id_stapel || `#${row.id}`}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal menghapus') }
  }

  const vsm  = f => f.panjang && f.lebar && f.tinggi ? (parseFloat(f.panjang) * parseFloat(f.lebar) * parseFloat(f.tinggi)).toFixed(2) : '—'
  const vkov = f => f.panjang && f.lebar && f.tinggi ? (parseFloat(f.panjang) * parseFloat(f.lebar) * parseFloat(f.tinggi) * parseFloat(f.konversi || 0.63)).toFixed(2) : '—'

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg overflow-hidden" style={{ border: '1px solid var(--c-border)' }}>
          {['', ...KELOMPOK].map(k => (
            <button key={k} onClick={() => setKelompok(k)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${kelompok === k ? 'bg-[var(--c-accent)] text-white' : 'text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}>
              {k || 'Semua'}
            </button>
          ))}
        </div>
        <select className="input w-auto text-sm" value={bulan} onChange={e => { setBulan(e.target.value); setPage(1) }}>
          <option value="">— Semua Bulan —</option>
          {BULAN_OPTS.map(o => <option key={o.val} value={o.val}>{o.lbl}</option>)}
        </select>
        <div className="flex-1 min-w-[180px] relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--c-text3)' }}/>
          <input className="input pl-8 text-sm" placeholder="Cari ID, jenis, keterangan…"
            value={q} onChange={e => setQ(e.target.value)}/>
        </div>
        {canEdit && (
          <button onClick={() => initForm()} className="btn btn-primary btn-sm">
            <Plus size={13}/> Input Tumpukan
          </button>
        )}
        <button onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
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
            <button onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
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

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead>
              <tr>
                <th>ID Stapel</th>
                <th>Tanggal</th>
                <th>Kelompok</th>
                <th>Jenis</th>
                <th className="ctr">P × L × T (m)</th>
                <th className="num">Vol SM</th>
                <th className="num">Vol Konv.</th>
                <th>Keterangan</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="text-center py-10"><RefreshCw size={16} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }}/></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-10 text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada data tumpukan</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td>
                    <div className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>{r.id_stapel || `#${r.id}`}</div>
                    {r.id_barcode && r.id_barcode !== r.id_stapel && (
                      <div className="font-mono text-[10px]" style={{ color: 'var(--c-text3)' }}>{r.id_barcode}</div>
                    )}
                  </td>
                  <td>{fmtTgl(r.tanggal)}</td>
                  <td>
                    {r.kelompok_jenis && (
                      <span className="badge text-xs font-bold"
                        style={{
                          background: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent3)' : 'var(--c-warn-bg)',
                          color:      r.kelompok_jenis === 'Meranti' ? 'var(--c-accent)'  : 'var(--c-warn)',
                          border:     '1px solid ' + (r.kelompok_jenis === 'Meranti' ? 'var(--c-accent2)' : 'var(--c-warn)'),
                        }}>
                        {r.kelompok_jenis}
                      </span>
                    )}
                  </td>
                  <td>{r.jenis}</td>
                  <td className="text-center font-mono text-[11px]">{r.panjang} × {r.lebar} × {r.tinggi}</td>
                  <td className="num font-mono">{fmtV2(r.volume_sm)}</td>
                  <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV2(r.volume_konversi)}</td>
                  <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '—'}</td>
                  {canEdit && (
                    <td>
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => initForm(r)} title="Edit"
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-accent)' }}>
                          <Edit2 size={12}/>
                        </button>
                        <button onClick={() => handleDelete(r)} title="Hapus"
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-danger)' }}>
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
        <Pager page={page} totalPages={totalPages} onChange={setPage}/>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   TAB 2 — LHP Stapel
══════════════════════════════════════════════════════ */
function TabLHP() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [bulan, setBulan]     = useState('')
  const [page, setPage]       = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]       = useState(null)
  const [saving, setSaving]   = useState(false)

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/lhp', { params: { q, bulan, page: p, per_page: 20 } })
      setRows(data.data || [])
      setTotalPages(data.pagination?.total_pages || 1)
    } catch {} finally { setLoading(false) }
  }, [q, bulan, page])

  useEffect(() => { load(1); setPage(1) }, [q, bulan])
  useEffect(() => { load(page) }, [page])

  const initForm = (row = null) => setForm(row ? { ...row } : {
    no_lhp: '', tanggal: new Date().toISOString().slice(0, 10),
    tumpukkan: '', lokasi_petak: '', total_volume: '', keterangan: '',
  })

  const handleSave = async () => {
    const f = form
    if (!f.no_lhp || !f.tanggal || !f.total_volume) return toast.error('No LHP, Tanggal, dan Total Volume wajib diisi')
    setSaving(true)
    try {
      if (f.id) { await api.put(`/stapel-meter/lhp/${f.id}`, f); toast.success('LHP diperbarui') }
      else       { await api.post('/stapel-meter/lhp', f); toast.success('LHP disimpan') }
      setForm(null); load(1); setPage(1)
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row) => {
    if (!await confirmDialog({ title: 'Hapus LHP', message: `Hapus LHP ${row.no_lhp}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/lhp/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal menghapus') }
  }

  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto text-sm" value={bulan} onChange={e => { setBulan(e.target.value); setPage(1) }}>
          <option value="">— Semua Bulan —</option>
          {BULAN_OPTS.map(o => <option key={o.val} value={o.val}>{o.lbl}</option>)}
        </select>
        <div className="flex-1 min-w-[180px] relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--c-text3)' }}/>
          <input className="input pl-8 text-sm" placeholder="Cari No LHP, tumpukkan, petak…"
            value={q} onChange={e => setQ(e.target.value)}/>
        </div>
        {canEdit && <button onClick={() => initForm()} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah LHP</button>}
        <button onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>

      {form && (
        <div className="card p-5 space-y-4" style={{ border: '2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
              {form.id ? 'Edit LHP' : 'Tambah LHP Stapel'}
            </h3>
            <button onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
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

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead>
              <tr>
                <th>No LHP</th><th>Tanggal</th><th>Tumpukkan</th>
                <th>Lokasi Petak</th><th className="num">Total Volume</th>
                <th>Keterangan</th>{canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center py-10"><RefreshCw size={16} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }}/></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-10 text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada LHP stapel</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td><span className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>{r.no_lhp}</span></td>
                  <td>{fmtTgl(r.tanggal)}</td>
                  <td>{r.tumpukkan || '—'}</td>
                  <td>{r.lokasi_petak || '—'}</td>
                  <td className="num font-mono font-bold">{fmtV2(r.total_volume)} m³</td>
                  <td style={{ color: 'var(--c-text2)' }}>{r.keterangan || '—'}</td>
                  {canEdit && (
                    <td>
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => initForm(r)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-accent)' }}><Edit2 size={12}/></button>
                        <button onClick={() => handleDelete(r)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} totalPages={totalPages} onChange={setPage}/>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   TAB 3 — Penjualan / PO Stapel
══════════════════════════════════════════════════════ */
function TabPenjualan() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const canEdit = hasRole('operator')

  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ]             = useState('')
  const [bulan, setBulan]     = useState('')
  const [page, setPage]       = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [form, setForm]       = useState(null)
  const [saving, setSaving]   = useState(false)
  const [stapelOpts, setStapelOpts] = useState([])

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/penjualan', { params: { q, bulan, page: p, per_page: 20 } })
      setRows(data.data || [])
      setTotalPages(data.pagination?.total_pages || 1)
    } catch {} finally { setLoading(false) }
  }, [q, bulan, page])

  useEffect(() => { load(1); setPage(1) }, [q, bulan])
  useEffect(() => { load(page) }, [page])

  // Load list stapel meter untuk dropdown
  useEffect(() => {
    if (!form) return
    api.get('/stapel-meter', { params: { per_page: 200 } })
      .then(({ data }) => setStapelOpts(data.data || []))
      .catch(() => {})
  }, [form])

  const initForm = (row = null) => setForm(row ? { ...row } : {
    no_skshhk: '', no_dkb: '', no_po: '',
    tanggal: new Date().toISOString().slice(0, 10),
    tujuan: '', alamat: '', lokasi_bongkar: '',
    kelompok_jenis: 'Meranti', jenis: '', volume: '', keterangan: '',
    id_stapel_meter: '',
  })

  const handleSave = async () => {
    const f = form
    if (!f.no_skshhk || !f.tanggal || !f.jenis || !f.volume) return toast.error('No SKSHHK, Tanggal, Jenis, Volume wajib diisi')
    setSaving(true)
    try {
      if (f.id) { await api.put(`/stapel-meter/penjualan/${f.id}`, f); toast.success('Penjualan diperbarui') }
      else       { await api.post('/stapel-meter/penjualan', f); toast.success('Penjualan disimpan') }
      setForm(null); load(1); setPage(1)
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const handleDelete = async (row) => {
    if (!await confirmDialog({ title: 'Hapus Penjualan', message: `Hapus penjualan ${row.no_skshhk}?`, confirmText: 'Hapus', variant: 'danger' })) return
    try { await api.delete(`/stapel-meter/penjualan/${row.id}`); toast.success('Dihapus'); load(page) }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal menghapus') }
  }

  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <select className="input w-auto text-sm" value={bulan} onChange={e => { setBulan(e.target.value); setPage(1) }}>
          <option value="">— Semua Bulan —</option>
          {BULAN_OPTS.map(o => <option key={o.val} value={o.val}>{o.lbl}</option>)}
        </select>
        <div className="flex-1 min-w-[180px] relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--c-text3)' }}/>
          <input className="input pl-8 text-sm" placeholder="Cari No SKSHHK, PO, tujuan, jenis…"
            value={q} onChange={e => setQ(e.target.value)}/>
        </div>
        {canEdit && <button onClick={() => initForm()} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah PO</button>}
        <button onClick={() => load(page)} className="btn btn-secondary btn-sm" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/>
        </button>
      </div>

      {form && (
        <div className="card p-5 space-y-4" style={{ border: '2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
              {form.id ? 'Edit Penjualan' : 'Tambah Penjualan / PO Stapel'}
            </h3>
            <button onClick={() => setForm(null)} style={{ color: 'var(--c-text3)' }}><X size={15}/></button>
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
                <option value="">— Pilih —</option>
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
                      jenis:  sm.jenis  || f.jenis,
                      volume: sm.volume_konversi || sm.volume_sm || f.volume,
                    } : {}),
                  }))
                }}>
                <option value="">— (Opsional) Pilih Tumpukan —</option>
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

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead>
              <tr>
                <th>No SKSHHK</th><th>No PO</th><th>Tanggal</th>
                <th>Kelompok</th><th>Jenis</th><th>Tujuan</th>
                <th className="num">Volume</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="text-center py-10"><RefreshCw size={16} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }}/></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-10 text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada penjualan stapel</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td><span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{r.no_skshhk}</span></td>
                  <td><span className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{r.no_po || '—'}</span></td>
                  <td>{fmtTgl(r.tanggal)}</td>
                  <td>
                    {r.kelompok_jenis && (
                      <span className="badge text-xs"
                        style={{
                          background: r.kelompok_jenis === 'Meranti' ? 'var(--c-accent3)' : 'var(--c-warn-bg)',
                          color:      r.kelompok_jenis === 'Meranti' ? 'var(--c-accent)'  : 'var(--c-warn)',
                        }}>
                        {r.kelompok_jenis}
                      </span>
                    )}
                  </td>
                  <td>{r.jenis}</td>
                  <td style={{ color: 'var(--c-text2)' }}>{r.tujuan || '—'}</td>
                  <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV2(r.volume)} m³</td>
                  {canEdit && (
                    <td>
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => initForm(r)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-accent)' }}><Edit2 size={12}/></button>
                        <button onClick={() => handleDelete(r)} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} totalPages={totalPages} onChange={setPage}/>
      </div>
    </div>
  )
}

/* ══════════════════════════════════════════════════════
   MAIN PAGE
══════════════════════════════════════════════════════ */
const TABS = [
  { id: 'pengukuran', label: 'Pengukuran Tumpukan' },
  { id: 'lhp',        label: 'LHP Stapel'          },
  { id: 'penjualan',  label: 'Penjualan / PO'       },
]

export default function StapelPage() {
  const [tab, setTab] = useState('pengukuran')
  const [rekap, setRekap] = useState(null)

  useEffect(() => {
    api.get('/stapel-meter/rekap').then(({ data }) => setRekap(data)).catch(() => {})
  }, [])

  return (
    <div className="page-enter space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--c-text)' }}>
            <Layers size={22}/> Stapel Meter
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--c-text2)' }}>
            Kayu tumpukan non-batang · Meranti & Rimba Campuran
          </p>
        </div>
      </div>

      {/* Rekap strip */}
      {rekap && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Total Volume SM',      val: fmtV2(rekap.summary?.total_volume_sm)       + ' m³' },
            { label: 'Volume Konversi',      val: fmtV2(rekap.summary?.total_volume_konversi) + ' m³' },
            { label: 'Total LHP',            val: fmtV2(rekap.summary?.total_lhp_volume)      + ' m³' },
            { label: 'Total Terjual',        val: fmtV2(rekap.summary?.total_jual_volume)     + ' m³' },
          ].map(({ label, val }) => (
            <div key={label} className="card p-3 text-center">
              <div className="font-display font-bold text-lg leading-none" style={{ color: 'var(--c-accent)' }}>{val}</div>
              <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {TABS.map(t => (
          <button key={t.id}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors
              ${tab === t.id
                ? 'border-[var(--c-accent)] text-[var(--c-accent)]'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
            onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'pengukuran' && <TabPengukuran />}
      {tab === 'lhp'        && <TabLHP />}
      {tab === 'penjualan'  && <TabPenjualan />}
    </div>
  )
}

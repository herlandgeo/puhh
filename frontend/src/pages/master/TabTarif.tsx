/**
 * Master Tarif PSDH/DR per jenis x sortimen x tahun.
 */
import { useState, useEffect, useRef, type ChangeEvent } from 'react'
import { Plus, Edit2, Trash2, RefreshCw, Download, Upload, Save, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmt } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

const SORTIMEN_META = [
  ['KB',  'KB - Kayu Bulat Besar (≥30 cm)'],
  ['KBS', 'KBS - Kayu Bulat Sedang (20-29 cm)'],
  ['KBK', 'KBK - Kayu Bulat Kecil (≤19 cm)'],
]
const SORTIMEN_LBL: Record<string, string> = { KB:'KB (Besar)', KBS:'KBS (Sedang)', KBK:'KBK (Kecil)' }
export function TabTarif() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]     = useState<Rec[]>([])
  const [jenisList, setJenis] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]     = useState<Rec | null>(null)
  const [tahun, setTahun]   = useState('')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/master/tarif-psdh', { params: tahun ? { tahun } : {} })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun])
  useEffect(() => { api.get('/master/jenis').then(r => setJenis(r.data)).catch(() => {}) }, [])

  const handleSave = async (d: Rec) => {
    if (!d.kode_jenis) return toast.error('Pilih jenis kayu')
    if (!d.tahun_berlaku) return toast.error('Isi tahun berlaku')
    try {
      await api.post('/master/tarif-psdh', d)
      toast.success('Tarif tersimpan')
      setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }

  const handleDelete = async (r: Rec) => {
    if (!(await confirmDialog({
      title: 'Hapus Tarif',
      message: `Hapus tarif ${r.nama_jenis} · ${r.sortimen} · ${r.tahun_berlaku}?`,
      confirmText: 'Ya, Hapus',
    }))) return
    try { await api.delete(`/master/tarif-psdh/${r.id}`); load() } catch {}
  }

  const thisYear = new Date().getFullYear()
  const blank = () => ({
    kode_jenis:'', sortimen:'KB', tahun_berlaku:thisYear,
    psdh_rp:'', dr_nilai:'', dr_mata_uang:'IDR', kurs_usd:'', keterangan:'',
  })

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/master/tarif-psdh/template', {
        params: tahun ? { tahun } : {}, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `PUHH_Template_Tarif_PSDH_DR_${tahun || thisYear}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const { data } = await api.post('/master/tarif-psdh/upload', fd,
        { headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true })
      const nErr = (data.errors || []).length
      toast.success(`${data.tersimpan} tarif tersimpan · ${data.dilewati} baris kosong dilewati${nErr ? ` · ${nErr} error` : ''}`)
      if (nErr) data.errors.slice(0, 3).forEach((x: Rec) => toast.error(`Baris ${x.row}: ${x.error}`))
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Gagal upload') }
    finally { setUploading(false) }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <label className="text-xs" style={{ color:'var(--c-text2)' }}>Filter Tahun</label>
          <select className="input w-auto" value={tahun} onChange={e => setTahun(e.target.value)}>
            <option value="">Semua</option>
            {Array.from({ length: 8 }, (_, i) => thisYear - i + 1).map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={downloadTemplate} className="btn btn-secondary btn-sm">
            <Download size={13}/> Template Excel
          </button>
          {hasRole('admin') && (
            <>
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={handleUpload} />
              <button onClick={() => fileRef.current?.click()} disabled={uploading} className="btn btn-secondary btn-sm">
                {uploading ? <RefreshCw size={13} className="animate-spin"/> : <Upload size={13}/>} Upload Excel
              </button>
              <button onClick={() => setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Tarif</button>
            </>
          )}
        </div>
      </div>

      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>Tarif per <b>jenis × sortimen × tahun</b>. Diambil tarif dengan tahun berlaku ≤ tahun transaksi (terbaru). DR: pilih <b>IDR</b> (2025+) atau <b>USD</b> (data lama, diisi kurs). Jenis/sortimen tanpa tarif memakai estimasi fallback lama & ditandai di laporan PSDH.</span>
      </div>

      {form && (
        <FormCard title={'Tambah / Ubah Tarif PSDH-DR'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="label">Jenis Kayu *</label>
              <select className="input" value={form.kode_jenis} onChange={e => setForm(f => ({ ...f, kode_jenis: e.target.value }))}>
                <option value="">- Pilih -</option>
                {jenisList.map(j => <option key={j.kode_jenis} value={j.kode_jenis}>{j.nama_jenis} ({j.kelompok})</option>)}
              </select>
            </div>
            <div>
              <label className="label">Sortimen *</label>
              <select className="input" value={form.sortimen} onChange={e => setForm(f => ({ ...f, sortimen: e.target.value }))}>
                {SORTIMEN_META.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Tahun Berlaku *</label>
              <input type="number" className="input font-mono" value={form.tahun_berlaku}
                onChange={e => setForm(f => ({ ...f, tahun_berlaku: e.target.value }))} />
            </div>
            <div>
              <label className="label">PSDH (Rp/m³)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.psdh_rp}
                onChange={e => setForm(f => ({ ...f, psdh_rp: e.target.value }))} placeholder="0" />
            </div>
            <div>
              <label className="label">DR Mata Uang</label>
              <select className="input" value={form.dr_mata_uang} onChange={e => setForm(f => ({ ...f, dr_mata_uang: e.target.value }))}>
                <option value="IDR">IDR (Rp/m³)</option>
                <option value="USD">USD (US$/m³)</option>
              </select>
            </div>
            <div>
              <label className="label">DR Nilai ({form.dr_mata_uang}/m³)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.dr_nilai}
                onChange={e => setForm(f => ({ ...f, dr_nilai: e.target.value }))} placeholder="0" />
            </div>
            {form.dr_mata_uang === 'USD' && (
              <div>
                <label className="label">Kurs USD→Rp</label>
                <input type="number" step="0.01" className="input font-mono" value={form.kurs_usd}
                  onChange={e => setForm(f => ({ ...f, kurs_usd: e.target.value }))} placeholder="16000 (default)" />
              </div>
            )}
            <div className="md:col-span-2">
              <label className="label">Keterangan</label>
              <input className="input" value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))} placeholder="No. SK / Permendag…" />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={() => handleSave(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}

      <div>
        <div>
          <TabelAtribut
            judul="Tarif PSDH/DR" kunciBaris="id"
            kolom={[
    { kunci: 'nama_jenis', label: 'Jenis', lebar: 170 },
    { kunci: 'kelompok', label: 'Kelompok', lebar: 90 },
    { kunci: 'sortimen', label: 'Sortimen', lebar: 100, format: v => SORTIMEN_LBL[v] || v },
    { kunci: 'tahun_berlaku', label: 'Tahun', lebar: 60, tengah: true },
    { kunci: 'psdh_rp', label: 'PSDH (Rp/m³)', lebar: 110, num: true, format: v => fmt(v) },
    { kunci: 'dr_nilai', label: 'DR', lebar: 150, num: true, render: r => <>{fmt(r.dr_nilai, r.dr_mata_uang === 'USD' ? 2 : 0)} <span style={{ color:'var(--c-text3)' }}>{r.dr_mata_uang}{r.dr_mata_uang === 'USD' && r.kurs_usd ? ` @${fmt(r.kurs_usd)}` : ''}</span></> },
    { kunci: 'keterangan', label: 'Ket.', lebar: 180 },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({ ...r, psdh_rp: r.psdh_rp ?? '', dr_nilai: r.dr_nilai ?? '', kurs_usd: r.kurs_usd ?? '' })} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>handleDelete(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
            baris={rows} memuat={loading} tinggi={tinggiVh(330)}
          />
        </div>
      </div>
    </div>
  )
}

// ── LUAS PETAK (rencana) ────────────────────────────────

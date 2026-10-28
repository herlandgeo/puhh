/**
 * Master TPn.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Save, Info, Download, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmt } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

export function TabTPn() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows] = useState<Rec[]>([])
  const [blokList, setBlokList] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpn'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const handleSave = async (d: Rec) => {
    if (!d.kode_tpn || !d.nama_tpn) return toast.error('Kode & Nama TPn wajib diisi')
    try {
      if (d._edit) await api.put(`/master/tpn/${d.kode_tpn}`, d)
      else         await api.post('/master/tpn', d)
      toast.success('TPn tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r: Rec) => {
    if (!(await confirmDialog({ title:'Hapus TPn', message:`Hapus "${r.nama_tpn}"?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/master/tpn/${r.kode_tpn}`); load() } catch {}
  }
  const blank = () => ({ kode_tpn:'', nama_tpn:'', kode_blok:'', petak:'', lokasi:'', koordinat:'', kapasitas_m3:'', no_hp_petugas:'' })

  const unduhTemplate = async () => {
    try {
      const res = await api.get('/master/tpn/template', { responseType:'blob' })
      const url = URL.createObjectURL(new Blob([res.data]))
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_TPn.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const unggah = async (file: File | null | undefined) => {
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      const { data } = await api.post('/master/tpn/upload', fd)
      toast.success(`TPn: ${data.baru} baru, ${data.diperbarui} diperbarui`)
      if (data.galat?.length) toast.error(data.galat[0])
      load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal mengunggah') }
  }

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>TPn = Tempat Penimbunan kayu (biasanya di petak, sebelum ke TPK). Master terpisah dari TPK.</span>
      </div>
      {hasRole('admin') && (
        <div className="flex justify-end gap-2">
          <button onClick={unduhTemplate} className="btn btn-secondary btn-sm">
            <Download size={13}/> Template
          </button>
          <label className="btn btn-secondary btn-sm cursor-pointer mb-0">
            <Upload size={13}/> Unggah Excel
            <input type="file" accept=".xlsx" className="hidden"
              onChange={e => { unggah(e.target.files?.[0]); e.target.value = '' }}/>
          </label>
          <button onClick={()=>setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah TPn</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit TPn':'Tambah TPn'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode TPn *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_tpn} onChange={e=>setForm(f=>({...f,kode_tpn:e.target.value}))} placeholder="Contoh: TPN-01"/></div>
            <div><label className="label">Nama TPn *</label>
              <input className="input" value={form.nama_tpn} onChange={e=>setForm(f=>({...f,nama_tpn:e.target.value}))}/></div>
            <div><label className="label">Blok RKT</label>
              <select className="input" value={form.kode_blok||''} onChange={e=>setForm(f=>({...f,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>{blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
              </select></div>
            <div><label className="label">Petak</label>
              <input className="input" value={form.petak||''} onChange={e=>setForm(f=>({...f,petak:e.target.value}))}/></div>
            <div><label className="label">Kapasitas m³</label>
              <input className="input" type="number" value={form.kapasitas_m3||''} onChange={e=>setForm(f=>({...f,kapasitas_m3:e.target.value}))}/></div>
            <div><label className="label">Koordinat</label>
              <input className="input" value={form.koordinat||''} onChange={e=>setForm(f=>({...f,koordinat:e.target.value}))} placeholder="lat, long"/></div>
            <div className="col-span-2 md:col-span-2"><label className="label">Lokasi</label>
              <input className="input" value={form.lokasi||''} onChange={e=>setForm(f=>({...f,lokasi:e.target.value}))}/></div>
            <div><label className="label">No. HP Petugas</label>
              <input className="input" value={form.no_hp_petugas||''} onChange={e=>setForm(f=>({...f,no_hp_petugas:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}
      <div>
        <div>
          <TabelAtribut
            judul="TPn" kunciBaris="kode_tpn"
            kolom={[
    { kunci: 'kode_tpn', label: 'Kode', lebar: 110, render: r => <b className="font-mono" style={{ color:'var(--c-accent)' }}>{r.kode_tpn}</b> },
    { kunci: 'nama_tpn', label: 'Nama TPn', lebar: 180 },
    { kunci: 'blok_petak', label: 'Blok/Petak', lebar: 200, nilai: r => r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '' },
    { kunci: 'lokasi', label: 'Lokasi', lebar: 180 },
    { kunci: 'kapasitas_m3', label: 'Kapasitas m³', lebar: 100, num: true, format: v => v ? fmt(v) : '' },
    { kunci: 'status', label: 'Status', lebar: 85, render: r => r.status==='Aktif'?<span className="badge badge-teal">Aktif</span>:<span className="badge" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span> },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({...r,_edit:true})} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>hapus(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
            baris={rows} memuat={loading} tinggi={tinggiVh(330)}
          />
        </div>
      </div>
    </div>
  )
}

// ── KONTRAKTOR ──────────────────────────────────────────

/**
 * Master Pimpinan & Petugas (Ganis PH).
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2 } from 'lucide-react'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

const JENIS_OPTS = [
  { value:'pimpinan', label:'Pimpinan' },
  { value:'ganisph',  label:'GANISPH'  },
  { value:'petugas',  label:'Petugas'  },
]
export function TabPetugas() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState<Rec | null>(null)
  const [filter, setFilter]   = useState('semua')

  const load = async () => {
    setLoading(true)
    try {
      const params = filter !== 'semua' ? { jenis: filter } : {}
      const { data } = await api.get('/master/petugas', { params })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [filter]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const handleSave = async (d: Rec) => {
    try {
      if (d._edit) await api.put(`/master/petugas/${d.id}`, d)
      else         await api.post('/master/petugas', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (id: number) => {
    if (!(await confirmDialog({
      title: 'Nonaktifkan Petugas',
      message: 'Petugas ini akan ditandai Nonaktif. Lanjutkan?',
      confirmText: 'Ya, Nonaktifkan',
    }))) return
    try { await api.delete(`/master/petugas/${id}`); load() }
    catch {}
  }

  const emptyForm = { nama:'', jabatan:'', jenis:'ganisph', no_reg:'', status:'Aktif' }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1">
          {['semua','pimpinan','ganisph','petugas'].map(j => (
            <button key={j} onClick={()=>setFilter(j)}
              className={`px-3 py-1 text-xs rounded font-medium border transition-colors ${
                filter===j
                  ? 'border-[var(--c-accent)] text-[var(--c-accent)] bg-[var(--c-accent2)]'
                  : 'border-[var(--c-border)] text-[var(--c-text2)] hover:text-[var(--c-text)]'
              }`}>
              {j.charAt(0).toUpperCase()+j.slice(1)}
            </button>
          ))}
        </div>
        {hasRole('admin') && (
          <button onClick={()=>setForm(emptyForm)} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah
          </button>
        )}
      </div>

      {form && (
        <FormCard title={form._edit?'Edit Petugas':'Tambah Petugas'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label">Nama *</label>
              <input className="input" value={form.nama}
                onChange={e=>setForm(f=>({...f,nama:e.target.value}))} />
            </div>
            <div>
              <label className="label">Jabatan *</label>
              <input className="input" value={form.jabatan}
                onChange={e=>setForm(f=>({...f,jabatan:e.target.value}))} />
            </div>
            <div>
              <label className="label">Jenis *</label>
              <select className="input" value={form.jenis}
                onChange={e=>setForm(f=>({...f,jenis:e.target.value,no_reg:e.target.value!=='ganisph'?'':f?.no_reg}))}>
                {JENIS_OPTS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {form.jenis === 'ganisph' && (
              <div className="col-span-2">
                <label className="label">No. Register GANISPH</label>
                <input className="input font-mono" placeholder="23250016453"
                  value={form.no_reg||''}
                  onChange={e=>setForm(f=>({...f,no_reg:e.target.value}))} />
              </div>
            )}
            {form._edit && (
              <div>
                <label className="label">Status</label>
                <select className="input" value={form.status}
                  onChange={e=>setForm(f=>({...f,status:e.target.value}))}>
                  <option>Aktif</option>
                  <option>Nonaktif</option>
                </select>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="card overflow-hidden">
        <TabelAtribut
          judul="Pimpinan & petugas" kunciBaris="id"
          kolom={[
    { kunci: 'nama', label: 'Nama', lebar: 200 },
    { kunci: 'jabatan', label: 'Jabatan', lebar: 200 },
    { kunci: 'jenis', label: 'Jenis', lebar: 90, render: r => <span className={`badge ${r.jenis==='pimpinan' ? 'badge-teal' : r.jenis==='ganisph' ? 'badge-yellow' : ''}`} style={r.jenis==='petugas'?{background:'var(--t-abu-bg)',color:'var(--t-abu-tx2)'}:{}}>{r.jenis}</span> },
    { kunci: 'no_reg', label: 'No. Reg', lebar: 130 },
    { kunci: 'status', label: 'Status', lebar: 85, render: r => r.status==='Aktif'?<span className="badge badge-teal">Aktif</span>:<span className="badge" style={{background:'var(--t-abu-bg)',color:'var(--t-abu-tx2)'}}>Nonaktif</span> },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({...r,_edit:true})} className="ta-alat" title="Edit"><Edit2 size={12}/></button>{r.status==='Aktif' && <button onClick={()=>handleDelete(r.id)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button>}</span>) },
  ]}
          baris={rows} memuat={loading} tinggi={tinggiVh(330)}
        />
      </div>
    </div>
  )
}

// ── TEMPLATE LAPORAN ────────────────────────────────────────

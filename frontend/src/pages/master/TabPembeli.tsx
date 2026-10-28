/**
 * Master Pembeli.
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

export function TabPembeli() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/pembeli'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d: Rec) => {
    try {
      if (d._edit) await api.put(`/master/pembeli/${d.kode_pembeli}`, d)
      else         await api.post('/master/pembeli', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (kode: string, nama: string) => {
    if (!(await confirmDialog({
      title: 'Nonaktifkan Pembeli',
      message: `Nonaktifkan pembeli "${nama}"?`,
      confirmText: 'Ya, Nonaktifkan',
    }))) return
    try { await api.delete(`/master/pembeli/${kode}`); load() }
    catch {}
  }

  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_pembeli:'',nama_pembeli:'',alamat:'',no_iui:'',no_hp:'',email:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Pembeli</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit Pembeli':'Tambah Pembeli'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}>
              <label className="label">Kode Pembeli *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_pembeli}
                onChange={e=>setForm(f=>({...f,kode_pembeli:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama *</label>
              <input className="input" value={form.nama_pembeli} onChange={e=>setForm(f=>({...f,nama_pembeli:e.target.value}))}/>
            </div>
            <div className="col-span-2">
              <label className="label">Alamat</label>
              <input className="input" value={form.alamat} onChange={e=>setForm(f=>({...f,alamat:e.target.value}))}/>
            </div>
            <div>
              <label className="label">No IUI</label>
              <input className="input" value={form.no_iui} onChange={e=>setForm(f=>({...f,no_iui:e.target.value}))}/>
            </div>
            <div>
              <label className="label">No HP</label>
              <input className="input" value={form.no_hp} onChange={e=>setForm(f=>({...f,no_hp:e.target.value}))}/>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <TabelAtribut
          judul="Pembeli" kunciBaris="kode_pembeli"
          kolom={[
    { kunci: 'kode_pembeli', label: 'Kode', lebar: 90 },
    { kunci: 'nama_pembeli', label: 'Nama Pembeli', lebar: 230 },
    { kunci: 'alamat', label: 'Alamat', lebar: 230 },
    { kunci: 'no_iui', label: 'No IUI', lebar: 140 },
    { kunci: 'no_hp', label: 'No HP', lebar: 120 },
    { kunci: 'status', label: 'Status', lebar: 85, render: r => r.status==='Aktif'?<span className="badge badge-teal">Aktif</span>:<span className="badge" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span> },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({...r,_edit:true})} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>handleDelete(r.kode_pembeli,r.nama_pembeli)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
          baris={rows} memuat={loading} tinggi={tinggiVh(330)}
        />
      </div>
    </div>
  )
}

// ── TPK ─────────────────────────────────────────────────

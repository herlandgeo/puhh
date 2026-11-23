/**
 * Master Kontraktor.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2 } from 'lucide-react'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { FormCard } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

export function TabKontraktor() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/kontraktor'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d: Rec) => {
    try {
      if (d._edit) await api.put(`/master/kontraktor/${d.kode_kontraktor}`, d)
      else         await api.post('/master/kontraktor', d)
      setForm(null); load()
    } catch {}
  }

  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_kontraktor:'',nama_kontraktor:'',no_kontrak:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Kontraktor</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit Kontraktor':'Tambah Kontraktor'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_kontraktor} onChange={e=>setForm(f=>({...f,kode_kontraktor:e.target.value}))}/></div>
            <div><label className="label">Nama *</label>
              <input className="input" value={form.nama_kontraktor} onChange={e=>setForm(f=>({...f,nama_kontraktor:e.target.value}))}/></div>
            <div className="col-span-2"><label className="label">No Kontrak</label>
              <input className="input" value={form.no_kontrak} onChange={e=>setForm(f=>({...f,no_kontrak:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <TabelAtribut
          judul="Kontraktor" kunciBaris="kode_kontraktor"
          kolom={[
    { kunci: 'kode_kontraktor', label: 'Kode', lebar: 100 },
    { kunci: 'nama_kontraktor', label: 'Nama Kontraktor', lebar: 240 },
    { kunci: 'no_kontrak', label: 'No Kontrak', lebar: 180 },
    { kunci: 'status', label: 'Status', lebar: 85, render: r => r.status==='Aktif'?<span className="badge badge-teal">Aktif</span>:<span className="badge" style={{background:'var(--t-abu-bg)',color:'var(--t-abu-tx2)'}}>Nonaktif</span> },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 55, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({...r,_edit:true})} className="ta-alat" title="Edit"><Edit2 size={12}/></button></span>) },
  ]}
          baris={rows} memuat={loading} tinggi={tinggiVh(330)}
        />
      </div>
    </div>
  )
}

// ── PIMPINAN & PETUGAS ──────────────────────────────────────

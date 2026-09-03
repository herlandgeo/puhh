/**
 * Master Kontraktor.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2 } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { FormCard } from './shared'

export function TabKontraktor() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/kontraktor'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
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
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama Kontraktor</th><th>No Kontrak</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={5} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_kontraktor}>
                <td className="font-mono text-xs">{r.kode_kontraktor}</td>
                <td className="font-medium">{r.nama_kontraktor}</td>
                <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{r.no_kontrak||'-'}</td>
                <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                {hasRole('admin') && <td className="ctr"><button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── PIMPINAN & PETUGAS ──────────────────────────────────────

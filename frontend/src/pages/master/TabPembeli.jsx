/**
 * Master Pembeli.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2 } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard } from './shared'

export function TabPembeli() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/pembeli'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/pembeli/${d.kode_pembeli}`, d)
      else         await api.post('/master/pembeli', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (kode, nama) => {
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
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama Pembeli</th><th>Alamat</th><th>No IUI</th><th>No HP</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_pembeli}>
                <td className="font-mono text-xs">{r.kode_pembeli}</td>
                <td className="font-medium text-sm">{r.nama_pembeli}</td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.alamat||'-'}</td>
                <td className="text-xs font-mono">{r.no_iui||'-'}</td>
                <td className="text-xs font-mono">{r.no_hp||'-'}</td>
                <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                {hasRole('admin') && (
                  <td className="ctr flex gap-1 justify-center">
                    <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                    <button onClick={()=>handleDelete(r.kode_pembeli,r.nama_pembeli)} className="btn btn-danger btn-sm px-2"><Trash2 size={12}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TPK ─────────────────────────────────────────────────

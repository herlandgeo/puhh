/**
 * Master Pimpinan & Petugas (Ganis PH).
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2 } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard } from './shared'

const JENIS_OPTS = [
  { value:'pimpinan', label:'Pimpinan' },
  { value:'ganisph',  label:'GANISPH'  },
  { value:'petugas',  label:'Petugas'  },
]
export function TabPetugas() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState(null)
  const [filter, setFilter]   = useState('semua')

  const load = async () => {
    setLoading(true)
    try {
      const params = filter !== 'semua' ? { jenis: filter } : {}
      const { data } = await api.get('/master/petugas', { params })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [filter])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/petugas/${d.id}`, d)
      else         await api.post('/master/petugas', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (id) => {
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
                onChange={e=>setForm(f=>({...f,jenis:e.target.value,no_reg:e.target.value!=='ganisph'?'':f.no_reg}))}>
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
        <table className="tbl">
          <thead>
            <tr>
              <th>Nama</th>
              <th>Jabatan</th>
              <th>Jenis</th>
              <th>No. Reg</th>
              <th>Status</th>
              {hasRole('admin') && <th className="ctr">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="font-medium">{r.nama}</td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.jabatan}</td>
                <td>
                  <span className={`badge text-xs ${
                    r.jenis==='pimpinan' ? 'badge-teal' :
                    r.jenis==='ganisph'  ? 'badge-yellow' : ''
                  }`} style={r.jenis==='petugas'?{background:'#f1f5f9',color:'#64748b'}:{}}>
                    {r.jenis}
                  </span>
                </td>
                <td className="font-mono text-xs">{r.no_reg || '-'}</td>
                <td>{r.status==='Aktif'
                  ? <span className="badge badge-teal text-xs">Aktif</span>
                  : <span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}
                </td>
                {hasRole('admin') && (
                  <td className="ctr">
                    <div className="flex gap-1 justify-center">
                      <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2">
                        <Edit2 size={12}/>
                      </button>
                      {r.status==='Aktif' && (
                        <button onClick={()=>handleDelete(r.id)} className="btn btn-secondary btn-sm px-2"
                          style={{ color:'#ef4444' }}>
                          <Trash2 size={12}/>
                        </button>
                      )}
                    </div>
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

// ── TEMPLATE LAPORAN ────────────────────────────────────────

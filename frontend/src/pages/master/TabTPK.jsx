/**
 * Master TPK.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2 } from 'lucide-react'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { FormCard, fmt } from './shared'

export function TabTPK() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpk'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/tpk/${d.kode_tpk}`, d)
      else         await api.post('/master/tpk', d)
      setForm(null); load()
    } catch {}
  }

  // Stats per TPK dari scan log
  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_tpk:'',nama_tpk:'',jenis_tpk:'Antara',lokasi:'',kapasitas_m3:'',no_hp_petugas:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah TPK</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit TPK':'Tambah TPK'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode TPK *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_tpk} onChange={e=>setForm(f=>({...f,kode_tpk:e.target.value}))}/></div>
            <div><label className="label">Nama TPK *</label>
              <input className="input" value={form.nama_tpk} onChange={e=>setForm(f=>({...f,nama_tpk:e.target.value}))}/></div>
            <div><label className="label">Jenis</label>
              <select className="input" value={form.jenis_tpk} onChange={e=>setForm(f=>({...f,jenis_tpk:e.target.value}))}>
                <option>Hutan</option><option>Antara</option><option>Industri</option></select></div>
            <div><label className="label">Kapasitas m³</label>
              <input className="input" type="number" value={form.kapasitas_m3} onChange={e=>setForm(f=>({...f,kapasitas_m3:e.target.value}))}/></div>
            <div className="col-span-2"><label className="label">Lokasi</label>
              <input className="input" value={form.lokasi} onChange={e=>setForm(f=>({...f,lokasi:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama TPK</th><th>Jenis</th><th>Lokasi</th><th className="num">Kapasitas m³</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_tpk}>
                <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_tpk}</td>
                <td className="font-medium text-sm">{r.nama_tpk}</td>
                <td><span className="badge badge-blue text-xs">{r.jenis_tpk}</span></td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.lokasi||'-'}</td>
                <td className="num font-mono">{r.kapasitas_m3 ? fmt(r.kapasitas_m3) : '-'}</td>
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

// ── TPn (Tempat Penimbunan) ─────────────────────────────

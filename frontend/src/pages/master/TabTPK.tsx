/**
 * Master TPK.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2 } from 'lucide-react'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { FormCard, fmt } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

export function TabTPK() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpk'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d: Rec) => {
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
        <TabelAtribut
          judul="TPK" kunciBaris="kode_tpk"
          kolom={[
    { kunci: 'kode_tpk', label: 'Kode', lebar: 120, render: r => <b className="font-mono" style={{ color:'var(--c-accent)' }}>{r.kode_tpk}</b> },
    { kunci: 'nama_tpk', label: 'Nama TPK', lebar: 200 },
    { kunci: 'jenis_tpk', label: 'Jenis', lebar: 90 },
    { kunci: 'lokasi', label: 'Lokasi', lebar: 200 },
    { kunci: 'kapasitas_m3', label: 'Kapasitas m³', lebar: 100, num: true, format: v => v ? fmt(v) : '' },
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

// ── TPn (Tempat Penimbunan) ─────────────────────────────

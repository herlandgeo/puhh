/**
 * Master Blok RKT.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Database } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { FormCard, fmt, fmtV } from './shared'

export function TabBlok() {
  const { hasRole } = useAuth()
  const [rows, setRows]   = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/blok'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const {data} = await api.post('/master/blok/sync-dari-pengukuran')
      toast.success(data.jumlah > 0 ? `${data.jumlah} blok baru ditambahkan` : 'Semua blok sudah sinkron')
      load()
    } catch {} finally { setSyncing(false) }
  }

  const handleSave = async (d) => {
    try {
      if (d._edit) { await api.put(`/master/blok/${d.kode_blok}`, d) }
      else         { await api.post('/master/blok', d) }
      setForm(null); load()
    } catch {}
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        {hasRole('admin') && (
          <>
            <button onClick={handleSync} disabled={syncing} className="btn btn-secondary btn-sm">
              <Database size={13}/> {syncing?'Sinkronisasi…':'Sync dari LHC'}
            </button>
            <button onClick={() => setForm({kode_blok:'',nama_blok:'',tahun_rkt:'2025',jenis_hutan:'THPB',luas_ha:''})}
              className="btn btn-primary btn-sm"><Plus size={13}/> Tambah</button>
          </>
        )}
      </div>

      {form && (
        <FormCard title={form._edit ? 'Edit Blok' : 'Tambah Blok'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}>
              <label className="label">Kode Blok *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_blok}
                onChange={e=>setForm(f=>({...f,kode_blok:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama Blok *</label>
              <input className="input" value={form.nama_blok} onChange={e=>setForm(f=>({...f,nama_blok:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Tahun RKT</label>
              <input className="input" value={form.tahun_rkt} onChange={e=>setForm(f=>({...f,tahun_rkt:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Luas (Ha)</label>
              <input className="input" type="number" value={form.luas_ha} onChange={e=>setForm(f=>({...f,luas_ha:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Jenis Hutan</label>
              <select className="input" value={form.jenis_hutan} onChange={e=>setForm(f=>({...f,jenis_hutan:e.target.value}))}>
                <option>THPB</option><option>TPTJ</option><option>HTI</option>
              </select>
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
          <thead>
            <tr>
              <th>Kode Blok</th>
              <th>Nama</th>
              <th>Tahun</th>
              <th>Jenis</th>
              <th className="num">Luas Ha</th>
              <th className="num">LHC</th>
              <th className="num">Belum LHP</th>
              <th className="num">LHP</th>
              <th className="num">Vol LHP (m³)</th>
              <th>Status</th>
              {hasRole('admin') && <th className="ctr">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={11} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.map(r => (
              <tr key={r.kode_blok}>
                <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_blok}</td>
                <td className="text-xs">{r.nama_blok}</td>
                <td className="font-mono">{r.tahun_rkt}</td>
                <td><span className="badge badge-teal text-xs">{r.jenis_hutan||'-'}</span></td>
                <td className="num font-mono">{r.luas_ha ? fmt(r.luas_ha,2) : '-'}</td>
                <td className="num font-mono">{fmt(r.lhc_total)}</td>
                <td className="num font-mono" style={{ color: r.lhc_belum>0?'#d97706':'' }}>{fmt(r.lhc_belum)}</td>
                <td className="num font-mono font-bold">{fmt(r.lhp_total)}</td>
                <td className="num font-mono">{fmtV(r.lhp_volume)}</td>
                <td>
                  {r.status==='Aktif'
                    ? <span className="badge badge-teal text-xs">Aktif</span>
                    : <span className="badge text-xs" style={{ background:'#f1f5f9',color:'#64748b' }}>Nonaktif</span>}
                </td>
                {hasRole('admin') && (
                  <td className="ctr">
                    <button onClick={() => setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2">
                      <Edit2 size={12}/>
                    </button>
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

// ── JENIS KAYU ──────────────────────────────────────────
// ── Rencana Operasional (blok/petak dari LHC + bulan) ────

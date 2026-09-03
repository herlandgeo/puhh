/**
 * Master Jenis Kayu.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, RefreshCw, CheckCircle, XCircle, Database } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { FormCard } from './shared'

export function TabJenis() {
  const { hasRole, user } = useAuth()
  const isSuper = user?.role === 'superadmin'
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/jenis'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const {data} = await api.post('/master/jenis/sync-dari-pengukuran')
      toast.success(data.jumlah > 0
        ? `${data.jumlah} jenis baru ditambahkan`
        : 'Semua jenis kayu sudah sinkron')
      load()
    } catch {} finally { setSyncing(false) }
  }

  const [syncKel, setSyncKel] = useState(false)
  const handleSyncKelompok = async () => {
    setSyncKel(true)
    try {
      const {data} = await api.post('/master/jenis/sync-kelompok')
      toast.success(data.total > 0
        ? `Kelompok diselaraskan ke ${data.total} data transaksi`
        : 'Semua data sudah sesuai master')
    } catch {} finally { setSyncKel(false) }
  }

  const handleSave = async (d) => {
    if (!d.kode_jenis?.trim()) return toast.error('Kode wajib diisi')
    if (!d.nama_jenis?.trim()) return toast.error('Nama jenis wajib diisi')
    try {
      if (d._edit) {
        // Pakai kode LAMA di URL (kode bisa berubah), kirim data baru di body.
        const { data } = await api.put(`/master/jenis/${d._origKode || d.kode_jenis}`, d)
        if (data.propagated_total > 0)
          toast.success(`Kelompok diterapkan ke ${data.propagated_total} data (LHC, pengukuran, dll)`)
      } else {
        await api.post('/master/jenis', d)
      }
      setForm(null); load()
    } catch {}
  }

  const meranti = rows.filter(r=>r.kelompok==='Meranti')
  const rc      = rows.filter(r=>r.kelompok==='RC')

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        {isSuper && (
          <button onClick={handleSyncKelompok} disabled={syncKel} className="btn btn-secondary btn-sm"
            title="Selaraskan kelompok jenis di semua data transaksi ke master">
            <RefreshCw size={13} className={syncKel?'animate-spin':''}/> {syncKel?'Menyelaraskan…':'Sync Kelompok ke Data'}
          </button>
        )}
        {hasRole('admin') && (
          <>
            <button onClick={handleSync} disabled={syncing} className="btn btn-secondary btn-sm">
              <Database size={13}/> {syncing?'Sinkronisasi…':'Sync dari LHC'}
            </button>
            <button onClick={() => setForm({kode_jenis:'',nama_jenis:'',kelompok:'Meranti',tarif_psdh:'',tarif_dr:''})}
              className="btn btn-primary btn-sm"><Plus size={13}/> Tambah</button>
          </>
        )}
      </div>

      {form && (
        <FormCard title={form._edit?'Edit Jenis':'Tambah Jenis'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Kode *</label>
              <input className="input" value={form.kode_jenis}
                onChange={e=>setForm(f=>({...f,kode_jenis:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama Jenis *</label>
              <input className="input" value={form.nama_jenis} onChange={e=>setForm(f=>({...f,nama_jenis:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Kelompok *</label>
              <select className="input" value={form.kelompok} onChange={e=>setForm(f=>({...f,kelompok:e.target.value}))}>
                <option>Meranti</option><option>RC</option><option>KI</option>
              </select>
            </div>
            <div>
              <label className="label">Tarif PSDH</label>
              <input className="input" type="number" value={form.tarif_psdh} onChange={e=>setForm(f=>({...f,tarif_psdh:e.target.value}))}/>
            </div>
          </div>
          {form._edit && (
            <div className="mt-3 text-xs px-3 py-2 rounded-lg" style={{ background:'#fef3c7', color:'#92400e', border:'1px solid #fcd34d' }}>
              ⚠ Mengubah <b>Kelompok</b> akan diterapkan ke <b>semua data</b> (LHC, Pengukuran, LHP, Penjualan, Stapel, dll) untuk jenis ini. Hanya superadmin.
            </div>
          )}
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[['Meranti', meranti, '#0d7a6e'], ['RC', rc, '#1a6fc4']].map(([kel, list, color]) => (
          <div key={kel} className="card overflow-hidden">
            <div className="px-4 py-3 font-bold text-sm" style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)', color }}>
              {kel} - {list.length} jenis
            </div>
            <table className="tbl">
              <thead><tr><th>Kode</th><th>Nama Jenis</th><th>Status</th>{isSuper&&<th className="ctr">Aksi</th>}</tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={4} className="text-center py-4 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
                : list.map(r => (
                  <tr key={r.kode_jenis}>
                    <td className="font-mono text-xs">{r.kode_jenis}</td>
                    <td className="text-sm font-medium">{r.nama_jenis}</td>
                    <td>{r.status==='Aktif'?<CheckCircle size={14} style={{color:'var(--c-success)'}} className="mx-auto"/>:<XCircle size={14} style={{color:'var(--c-danger)'}} className="mx-auto"/>}</td>
                    {isSuper && <td className="ctr"><button onClick={()=>setForm({...r,_edit:true,_origKode:r.kode_jenis})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── TARIF PSDH/DR ───────────────────────────────────────

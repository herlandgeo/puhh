/**
 * Master TPn.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Save, Info, Download, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmt } from './shared'

export function TabTPn() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows] = useState([])
  const [blokList, setBlokList] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpn'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const handleSave = async (d) => {
    if (!d.kode_tpn || !d.nama_tpn) return toast.error('Kode & Nama TPn wajib diisi')
    try {
      if (d._edit) await api.put(`/master/tpn/${d.kode_tpn}`, d)
      else         await api.post('/master/tpn', d)
      toast.success('TPn tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r) => {
    if (!(await confirmDialog({ title:'Hapus TPn', message:`Hapus "${r.nama_tpn}"?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/master/tpn/${r.kode_tpn}`); load() } catch {}
  }
  const blank = () => ({ kode_tpn:'', nama_tpn:'', kode_blok:'', petak:'', lokasi:'', koordinat:'', kapasitas_m3:'', no_hp_petugas:'' })

  const unduhTemplate = async () => {
    try {
      const res = await api.get('/master/tpn/template', { responseType:'blob' })
      const url = URL.createObjectURL(new Blob([res.data]))
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_TPn.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const unggah = async (file) => {
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      const { data } = await api.post('/master/tpn/upload', fd)
      toast.success(`TPn: ${data.baru} baru, ${data.diperbarui} diperbarui`)
      if (data.galat?.length) toast.error(data.galat[0])
      load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal mengunggah') }
  }

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>TPn = Tempat Penimbunan kayu (biasanya di petak, sebelum ke TPK). Master terpisah dari TPK.</span>
      </div>
      {hasRole('admin') && (
        <div className="flex justify-end gap-2">
          <button onClick={unduhTemplate} className="btn btn-secondary btn-sm">
            <Download size={13}/> Template
          </button>
          <label className="btn btn-secondary btn-sm cursor-pointer mb-0">
            <Upload size={13}/> Upload Excel
            <input type="file" accept=".xlsx" className="hidden"
              onChange={e => { unggah(e.target.files?.[0]); e.target.value = '' }}/>
          </label>
          <button onClick={()=>setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah TPn</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit TPn':'Tambah TPn'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode TPn *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_tpn} onChange={e=>setForm(f=>({...f,kode_tpn:e.target.value}))} placeholder="Contoh: TPN-01"/></div>
            <div><label className="label">Nama TPn *</label>
              <input className="input" value={form.nama_tpn} onChange={e=>setForm(f=>({...f,nama_tpn:e.target.value}))}/></div>
            <div><label className="label">Blok RKT</label>
              <select className="input" value={form.kode_blok||''} onChange={e=>setForm(f=>({...f,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>{blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
              </select></div>
            <div><label className="label">Petak</label>
              <input className="input" value={form.petak||''} onChange={e=>setForm(f=>({...f,petak:e.target.value}))}/></div>
            <div><label className="label">Kapasitas m³</label>
              <input className="input" type="number" value={form.kapasitas_m3||''} onChange={e=>setForm(f=>({...f,kapasitas_m3:e.target.value}))}/></div>
            <div><label className="label">Koordinat</label>
              <input className="input" value={form.koordinat||''} onChange={e=>setForm(f=>({...f,koordinat:e.target.value}))} placeholder="lat, long"/></div>
            <div className="col-span-2 md:col-span-2"><label className="label">Lokasi</label>
              <input className="input" value={form.lokasi||''} onChange={e=>setForm(f=>({...f,lokasi:e.target.value}))}/></div>
            <div><label className="label">No. HP Petugas</label>
              <input className="input" value={form.no_hp_petugas||''} onChange={e=>setForm(f=>({...f,no_hp_petugas:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Kode</th><th>Nama TPn</th><th>Blok/Petak</th><th>Lokasi</th><th className="num">Kapasitas m³</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
              : rows.length === 0 ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada TPn - klik "Tambah TPn".</td></tr>
              : rows.map(r => (
                <tr key={r.kode_tpn}>
                  <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_tpn}</td>
                  <td className="font-medium text-sm">{r.nama_tpn}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.lokasi||'-'}</td>
                  <td className="num font-mono">{r.kapasitas_m3 ? fmt(r.kapasitas_m3) : '-'}</td>
                  <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                  {hasRole('admin') && <td className="ctr"><div className="flex gap-1 justify-center">
                    <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                    <button onClick={()=>hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={12}/></button>
                  </div></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── KONTRAKTOR ──────────────────────────────────────────

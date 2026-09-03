/**
 * Master Luas Petak.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Save, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmtV } from './shared'

export function TabLuasPetak() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]   = useState([])
  const [blokList, setBlokList] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState(null)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/master/luas-petak'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const save = async (d) => {
    if (!d.kode_blok || !d.petak) return toast.error('Blok & petak wajib diisi')
    try {
      await api.post('/master/luas-petak', d)
      toast.success('Luas rencana tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r) => {
    if (!(await confirmDialog({ title:'Hapus Luas Petak', message:`Hapus rencana petak ${r.kode_blok} / ${r.petak}?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/master/luas-petak/${r.id}`); load() } catch {}
  }
  const blank = () => ({ kode_blok:'', petak:'', luas_rencana_ha:'', keterangan:'' })

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>Luas <b>rencana</b> per petak. Realisasi & alert (melebihi rencana) ada di <b>Laporan → SIPASHUT → Luasan per Petak</b> yang menarik data rencana dari sini.</span>
      </div>
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={() => setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Luas Petak</button>
        </div>
      )}
      {form && (
        <FormCard title="Set / Ubah Luas Rencana Petak" onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="label">Blok *</label>
              <select className="input" value={form.kode_blok} onChange={e => setForm(f=>({...f,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>
                {blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
              </select>
            </div>
            <div><label className="label">Petak *</label><input className="input" value={form.petak} onChange={e => setForm(f=>({...f,petak:e.target.value}))} placeholder="Kode petak"/></div>
            <div><label className="label">Luas Rencana (ha)</label><input type="number" step="0.0001" className="input font-mono" value={form.luas_rencana_ha} onChange={e => setForm(f=>({...f,luas_rencana_ha:e.target.value}))} placeholder="0"/></div>
            <div><label className="label">Keterangan</label><input className="input" value={form.keterangan||''} onChange={e => setForm(f=>({...f,keterangan:e.target.value}))} placeholder="Opsional…"/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={() => save(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Blok</th><th>Petak</th><th className="num">Luas Rencana (ha)</th><th>Keterangan</th>{hasRole('admin') && <th className="ctr">Aksi</th>}</tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="text-center py-6 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data - klik "Tambah Luas Petak".</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="text-sm">{r.kode_blok}</td>
                  <td className="text-sm font-medium">{r.petak}</td>
                  <td className="num font-mono">{fmtV(r.luas_rencana_ha)}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                  {hasRole('admin') && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r })} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                        <button onClick={() => hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={12}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── PEMBELI ─────────────────────────────────────────────

/**
 * Master Luas Petak.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Save, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmtV } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

export function TabLuasPetak() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]   = useState<Rec[]>([])
  const [blokList, setBlokList] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState<Rec | null>(null)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/master/luas-petak'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const save = async (d: Rec) => {
    if (!d.kode_blok || !d.petak) return toast.error('Blok & petak wajib diisi')
    try {
      await api.post('/master/luas-petak', d)
      toast.success('Luas rencana tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r: Rec) => {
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
      <div>
        <div>
          <TabelAtribut
            judul="Luas petak" kunciBaris="id"
            kolom={[
    { kunci: 'kode_blok', label: 'Blok', lebar: 180 },
    { kunci: 'petak', label: 'Petak', lebar: 80 },
    { kunci: 'luas_rencana_ha', label: 'Luas Rencana (ha)', lebar: 130, num: true, nilai: r => Number(r.luas_rencana_ha)||0, format: fmtV, jumlah: true, labelJumlah: 'Luas' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 220 },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({ ...r })} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>hapus(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
            baris={rows} memuat={loading} tinggi={tinggiVh(330)}
          />
        </div>
      </div>
    </div>
  )
}

// ── PEMBELI ─────────────────────────────────────────────

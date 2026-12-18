/**
 * Master Blok RKT.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Database, ArrowRightLeft, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { menungguPersetujuan } from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { CarryOverBlok } from './CarryOverBlok'
import { FormCard, fmt, fmtV } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

export function TabBlok() {
  const { hasRole } = useAuth()
  const [rows, setRows]   = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState<Rec | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [co, setCo] = useState(false)
  const konfirmasi = useConfirm()

  const hapus = async (r: Rec) => {
    if (!(await konfirmasi({ title: 'Hapus Blok', message: `Hapus blok "${r.kode_blok}"? Hanya bisa bila blok tidak punya data sama sekali.`, confirmText: 'Ya, Hapus' }))) return
    try {
      const res = await api.delete(`/master/blok/${encodeURIComponent(r.kode_blok)}`)
      if (!menungguPersetujuan(res)) toast.success('Blok dihapus')
      load()
    } catch {}
  }

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/blok'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const {data} = await api.post('/master/blok/sync')
      toast.success(data.jumlah > 0 ? `${data.jumlah} blok baru ditambahkan: ${data.ditambahkan.join(', ')}` : 'Semua blok sudah sinkron')
      load()
    } catch {} finally { setSyncing(false) }
  }

  const handleSave = async (d: Rec) => {
    if (!d.kode_blok?.trim() && !d._edit) return toast.error('Kode Blok wajib diisi')
    if (!d.nama_blok?.trim()) return toast.error('Nama Blok wajib diisi')
    // Hanya kolom yang bisa diubah yang dikirim; kolom turunan (LHC/LHP) tidak ikut.
    const { kode_blok, nama_blok, tahun_rkt, luas_ha, jenis_hutan, status } = d
    const isi = { kode_blok, nama_blok, tahun_rkt, luas_ha, jenis_hutan, status }
    try {
      if (d._edit) { await api.put(`/master/blok/${d.kode_blok}`, isi) }
      else         { await api.post('/master/blok', isi) }
      setForm(null); load()
    } catch {}
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        {hasRole('admin') && (
          <>
            <button onClick={handleSync} disabled={syncing} className="btn btn-secondary btn-sm">
              <Database size={13}/> {syncing?'Sinkronisasi…':'Sync dari LHC/LHP/Renop'}
            </button>
            <button onClick={() => setCo(true)} className="btn btn-secondary btn-sm"><ArrowRightLeft size={13}/> Carry Over</button>
            <button onClick={() => setForm({kode_blok:'',nama_blok:'',tahun_rkt:String(new Date().getFullYear()),jenis_hutan:'THPB',luas_ha:''})}
              className="btn btn-primary btn-sm"><Plus size={13}/> Tambah</button>
          </>
        )}
      </div>

      {co && <CarryOverBlok blok={rows} onClose={() => setCo(false)} onSelesai={() => { setCo(false); load() }}/>}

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
              <select className="input" value={form.jenis_hutan ?? ''} onChange={e=>setForm(f=>({...f,jenis_hutan:e.target.value}))}>
                {/* Blok lama yang belum punya jenis tampil kosong, tidak diam-diam berubah jadi THPB */}
                {!form.jenis_hutan && <option value="">— Belum diisi —</option>}
                <option>THPB</option><option>TPTJ</option><option>HTI</option>
              </select>
            </div>
            {form._edit && (
              <div>
                <label className="label">Status</label>
                <select className="input" value={form.status ?? 'Aktif'} onChange={e=>setForm(f=>({...f,status:e.target.value}))}>
                  <option>Aktif</option><option>Nonaktif</option>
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
        <TabelAtribut
          judul="Blok RKT" kunciBaris="kode_blok"
          kolom={[
    { kunci: 'kode_blok', label: 'Kode Blok', lebar: 170, render: r => <b className="font-mono" style={{ color:'var(--c-accent)' }}>{r.kode_blok}</b> },
    { kunci: 'nama_blok', label: 'Nama', lebar: 170 },
    { kunci: 'tahun_rkt', label: 'Tahun', lebar: 60 },
    { kunci: 'jenis_hutan', label: 'Jenis', lebar: 70 },
    { kunci: 'luas_ha', label: 'Luas Ha', lebar: 80, num: true, format: v => v == null || v === '' ? '' : fmt(v,2) },
    { kunci: 'pohon_lhc', label: 'LHC', lebar: 70, num: true, nilai: r => Number(r.pohon_lhc)||0, format: v => fmt(v), jumlah: true },
    { kunci: 'lhc_total', label: 'Ukur', lebar: 70, num: true, nilai: r => Number(r.lhc_total)||0, format: v => fmt(v), jumlah: true },
    { kunci: 'lhc_belum', label: 'Belum LHP', lebar: 80, num: true, nilai: r => Number(r.lhc_belum)||0, format: v => fmt(v), jumlah: true },
    { kunci: 'lhp_total', label: 'LHP', lebar: 70, num: true, nilai: r => Number(r.lhp_total)||0, format: v => fmt(v), jumlah: true },
    { kunci: 'lhp_volume', label: 'Vol LHP (m³)', lebar: 100, num: true, nilai: r => Number(r.lhp_volume)||0, format: fmtV, jumlah: true, labelJumlah: 'Vol LHP' },
    { kunci: 'status', label: 'Status', lebar: 85, render: r => r.status==='Aktif'?<span className="badge badge-teal">Aktif</span>:<span className="badge" style={{background:'var(--t-abu-bg)',color:'var(--t-abu-tx2)'}}>Nonaktif</span> },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({...r,_edit:true})} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>hapus(r)} className="ta-alat" title="Hapus" aria-label={`Hapus ${r.kode_blok}`} style={{ color: 'var(--c-danger)' }}><Trash2 size={12}/></button></span>) },
  ]}
          baris={rows} memuat={loading} tinggi={tinggiVh(330)}
        />
      </div>
    </div>
  )
}

// ── JENIS KAYU ──────────────────────────────────────────
// ── Rencana Operasional (blok/petak dari LHC + bulan) ────

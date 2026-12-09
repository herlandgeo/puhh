/**
 * Master Bagian (akses.rs `/api/bagian`). Daftar bagian/departemen untuk user; modul yang boleh dibuka
 * tiap bagian diatur di User → Hak Akses.
 */
import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Save, Info } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard } from './shared'
import { tinggiVh } from '../../utils/tinggi'

interface Bagian { nama: string; terbatas: boolean; modul: string[]; jumlah_user: number }
interface Form { nama: string; lama?: string }

export function TabBagian() {
  const confirmDialog = useConfirm()
  const [rows, setRows] = useState<Bagian[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Form | null>(null)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get<{ bagian: Bagian[] }>('/bagian'); setRows(data.bagian) }
    catch (e) { tampilGalat(e, 'Gagal memuat bagian') } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const simpan = async (f: Form) => {
    const nama = f.nama.trim()
    if (!nama) return toast.error('Nama bagian wajib diisi')
    try {
      if (f.lama) await api.patch(`/bagian/${encodeURIComponent(f.lama)}`, { nama })
      else        await api.post('/bagian', { nama })
      toast.success('Bagian tersimpan'); setForm(null); load()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
  }
  const hapus = async (r: Bagian) => {
    const anggota = r.jumlah_user ? `\n${r.jumlah_user} user di bagian ini akan menjadi tanpa bagian.` : ''
    if (!(await confirmDialog({ title: 'Hapus Bagian', message: `Hapus "${r.nama}"?${anggota}`, confirmText: 'Ya, Hapus' }))) return
    try { await api.delete(`/bagian/${encodeURIComponent(r.nama)}`); toast.success('Bagian dihapus'); load() }
    catch (e) { tampilGalat(e, 'Gagal menghapus') }
  }

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0" />
        <span>Bagian dipilih saat menambah atau mengubah user. Modul yang boleh dibuka tiap bagian diatur di User → Hak Akses.</span>
      </div>
      <div className="flex justify-end">
        <button onClick={() => setForm({ nama: '' })} className="btn btn-primary btn-sm"><Plus size={13} /> Tambah Bagian</button>
      </div>
      {form && (
        <FormCard title={form.lama ? 'Ganti Nama Bagian' : 'Tambah Bagian'} onClose={() => setForm(null)}>
          <form onSubmit={e => { e.preventDefault(); simpan(form) }}>
            <label className="label" htmlFor="nama-bagian">Nama bagian *</label>
            <input id="nama-bagian" className="input" style={{ maxWidth: 360 }} maxLength={60} autoFocus
              value={form.nama} onChange={e => setForm({ ...form, nama: e.target.value })} />
            <div className="flex justify-end gap-2 mt-3">
              <button type="button" onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
              <button type="submit" className="btn btn-primary btn-sm"><Save size={13} /> Simpan</button>
            </div>
          </form>
        </FormCard>
      )}
      <TabelAtribut
        judul="Bagian" kunciBaris="nama"
        kolom={[
          { kunci: 'nama', label: 'Nama Bagian', lebar: 260 },
          { kunci: 'jumlah_user', label: 'Jumlah User', lebar: 110, num: true, jumlah: true },
          { kunci: 'terbatas', label: 'Akses Modul', lebar: 160, nilai: r => r.terbatas ? `Dibatasi (${r.modul.length} modul)` : 'Semua modul' },
          { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
            render: r => (
              <span className="flex gap-1" onClick={e => e.stopPropagation()}>
                <button onClick={() => setForm({ nama: r.nama, lama: r.nama })} className="ta-alat" title="Ganti nama" aria-label={`Ganti nama ${r.nama}`}><Edit2 size={12} /></button>
                <button onClick={() => hapus(r)} className="ta-alat" title="Hapus" aria-label={`Hapus ${r.nama}`} style={{ color: 'var(--c-danger)' }}><Trash2 size={12} /></button>
              </span>
            ) },
        ]}
        baris={rows} memuat={loading} tinggi={tinggiVh(330)}
      />
    </div>
  )
}

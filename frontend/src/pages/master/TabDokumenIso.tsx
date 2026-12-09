/**
 * Master → Dokumen ISO: No. Register, nama dokumen, revisi, tanggal terbit & revisi per laporan.
 * Semua kode formulir ITCI.FRM.* yang dicetak aplikasi (kop Excel/pratinjau, kop templat LMKB &
 * Rekap Mutasi, header BAP, formulir Portal Industri, nama berkas) dibaca dari sini — lihat
 * backend-rs/src/dokumen_iso.rs. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai
 * di templat dibiarkan.
 * Ubah: admin & superadmin. Tambah & hapus: superadmin. Baris "Dipakai laporan" (bawaan) tidak bisa
 * dihapus karena kodenya dicetak laporan; dokumen tambahan bebas diubah/dihapus.
 */
import { useState, useEffect } from 'react'
import { Edit2, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TabelAtribut, { type Kolom } from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard } from './shared'
import { fmtTgl, fmtTglSlashJam } from '../../utils/fmt'
import { tinggiVh } from '../../utils/tinggi'

interface DokumenIso {
  kunci: string
  laporan: string
  nama_dokumen: string | null
  no_register: string | null
  revisi: string | null
  tgl_terbit: string | null
  tgl_revisi: string | null
  keterangan: string | null
  diperbarui_pada: string | null
  /** dipakai laporan (tidak bisa dihapus) */
  bawaan?: boolean
}

type Form = DokumenIso & { _baru?: boolean }

const KOSONG: Form = {
  kunci: '', laporan: '', nama_dokumen: '', no_register: '', revisi: '00', tgl_terbit: '', tgl_revisi: '',
  keterangan: '', diperbarui_pada: null, _baru: true,
}

export function TabDokumenIso() {
  const { hasRole } = useAuth()
  const bolehUbah = hasRole('admin')
  const superadmin = hasRole('superadmin')
  const konfirmasi = useConfirm()
  const [rows, setRows] = useState<DokumenIso[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<Form | null>(null)
  const [sibuk, setSibuk] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get<DokumenIso[]>('/master/dokumen-iso'); setRows(data) }
    catch { /* toast otomatis */ } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const simpan = async () => {
    if (!form) return
    if (form._baru && !form.laporan?.trim()) return toast.error('Nama laporan / penggunaan wajib diisi')
    if (form._baru && !form.no_register?.trim()) return toast.error('No. Register wajib diisi')
    setSibuk(true)
    try {
      if (form._baru) await api.post('/master/dokumen-iso', form)
      else await api.put(`/master/dokumen-iso/${form.kunci}`, form)
      toast.success(form._baru ? 'Dokumen ISO ditambahkan' : 'Dokumen ISO disimpan')
      setForm(null); load()
    } catch { /* toast otomatis */ } finally { setSibuk(false) }
  }

  const hapus = async (r: DokumenIso) => {
    if (!await konfirmasi({
      title: 'Hapus dokumen ISO?', message: `${r.no_register || '-'} — ${r.laporan} akan dihapus dari master.`,
      confirmText: 'Hapus', variant: 'danger',
    })) return
    try { await api.delete(`/master/dokumen-iso/${r.kunci}`); toast.success('Dokumen ISO dihapus'); load() }
    catch { /* toast otomatis */ }
  }

  const isi = (k: keyof DokumenIso) => (e: { target: { value: string } }) => setForm(f => f && ({ ...f, [k]: e.target.value }))

  const kolom: (Kolom<DokumenIso> | false)[] = [
    { kunci: 'laporan', label: 'Laporan / Penggunaan', lebar: 280,
      render: r => <span>{r.laporan}{r.bawaan && <span className="badge badge-teal ml-1" style={{ fontSize: 11 }}>Dipakai laporan</span>}</span> },
    { kunci: 'no_register', label: 'No. Register', lebar: 180, render: r => <span className="font-mono">{r.no_register || '-'}</span> },
    { kunci: 'nama_dokumen', label: 'Nama Dokumen', lebar: 250 },
    { kunci: 'revisi', label: 'Revisi', lebar: 65 },
    { kunci: 'tgl_terbit', label: 'Tanggal Terbit', lebar: 115, nilai: r => r.tgl_terbit ? fmtTgl(r.tgl_terbit) : '' },
    { kunci: 'tgl_revisi', label: 'Tanggal Revisi', lebar: 115, nilai: r => r.tgl_revisi ? fmtTgl(r.tgl_revisi) : '' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 200 },
    { kunci: 'diperbarui_pada', label: 'Diperbarui', lebar: 140, nilai: r => r.diperbarui_pada ? fmtTglSlashJam(r.diperbarui_pada) : '' },
    bolehUbah && { kunci: 'kunci', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}>
        <button onClick={() => setForm({ ...r })} className="ta-alat" title="Ubah"><Edit2 size={12} /></button>
        {superadmin && (
          <button onClick={() => hapus(r)} className="ta-alat" disabled={r.bawaan}
            title={r.bawaan ? 'Dipakai laporan — tidak bisa dihapus. Kosongkan No. Register bila tidak ingin dicetak.' : 'Hapus'}>
            <Trash2 size={12} /></button>
        )}
      </span>) },
  ]

  const bawaan = !!form && !form._baru && !!form.bawaan
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <p className="text-xs flex-1" style={{ color: 'var(--c-text2)' }}>
          Kode formulir ISO yang dicetak di laporan (kop Excel/pratinjau, kop templat LMKB &amp; Rekap Mutasi, header BAP, formulir Portal Industri)
          dan di nama berkas unduhan diambil dari sini. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai di templat dibiarkan.
          Baris bertanda <b>Dipakai laporan</b> tidak bisa dihapus.
        </p>
        {superadmin && (
          <button onClick={() => setForm({ ...KOSONG })} className="btn btn-primary btn-sm whitespace-nowrap">
            <Plus size={13} /> Tambah Dokumen ISO</button>
        )}
      </div>
      {form && (
        <FormCard title={form._baru ? 'Tambah Dokumen ISO' : `Ubah Dokumen ISO — ${form.laporan}`} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={`col-span-2 ${bawaan ? 'opacity-60' : ''}`}><label className="label">Laporan / Penggunaan {form._baru && '*'}</label>
              <input className="input" value={form.laporan || ''} onChange={isi('laporan')} disabled={bawaan}
                title={bawaan ? 'Baris bawaan: menunjukkan laporan yang mencetak kode ini' : ''}
                placeholder="mis. Formulir Pemeriksaan Kayu Olahan" /></div>
            <div><label className="label">No. Register {form._baru && '*'}</label>
              <input className="input font-mono" value={form.no_register || ''} onChange={isi('no_register')} placeholder="ITCI.FRM.PUH.01.17.00" /></div>
            <div><label className="label">Revisi</label>
              <input className="input" value={form.revisi || ''} onChange={isi('revisi')} placeholder="00" /></div>
            <div className="col-span-2"><label className="label">Nama Dokumen</label>
              <input className="input" value={form.nama_dokumen || ''} onChange={isi('nama_dokumen')} /></div>
            <div><label className="label">Tanggal Terbit</label>
              <input type="date" className="input" value={form.tgl_terbit || ''} onChange={isi('tgl_terbit')} /></div>
            <div><label className="label">Tanggal Revisi</label>
              <input type="date" className="input" value={form.tgl_revisi || ''} onChange={isi('tgl_revisi')} /></div>
            <div className="col-span-2"><label className="label">Keterangan</label>
              <input className="input" value={form.keterangan || ''} onChange={isi('keterangan')} /></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={simpan} disabled={sibuk} className="btn btn-primary btn-sm">{form._baru ? 'Tambah' : 'Simpan'}</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <TabelAtribut judul="Dokumen ISO" kunciBaris="kunci" kolom={kolom} baris={rows} memuat={loading} tinggi={tinggiVh(330)} />
      </div>
    </div>
  )
}

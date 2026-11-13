/**
 * Master → Dokumen ISO: No. Register, nama dokumen, revisi, tanggal terbit & revisi per laporan.
 * Semua kode formulir ITCI.FRM.* yang dicetak aplikasi (kop Excel/pratinjau, kop templat LMKB &
 * Rekap Mutasi, header BAP, formulir Portal Industri, nama berkas) dibaca dari sini — lihat
 * backend-rs/src/dokumen_iso.rs. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai
 * di templat dibiarkan. Ubah: admin & superadmin.
 */
import { useState, useEffect } from 'react'
import { Edit2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TabelAtribut, { type Kolom } from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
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
}

export function TabDokumenIso() {
  const { hasRole } = useAuth()
  const bolehUbah = hasRole('admin')
  const [rows, setRows] = useState<DokumenIso[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<DokumenIso | null>(null)
  const [sibuk, setSibuk] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get<DokumenIso[]>('/master/dokumen-iso'); setRows(data) }
    catch { /* toast otomatis */ } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const simpan = async () => {
    if (!form) return
    setSibuk(true)
    try {
      await api.put(`/master/dokumen-iso/${form.kunci}`, form)
      toast.success('Dokumen ISO disimpan')
      setForm(null); load()
    } catch { /* toast otomatis */ } finally { setSibuk(false) }
  }
  const isi = (k: keyof DokumenIso) => (e: { target: { value: string } }) => setForm(f => f && ({ ...f, [k]: e.target.value }))

  const kolom: (Kolom<DokumenIso> | false)[] = [
    { kunci: 'laporan', label: 'Laporan', lebar: 260 },
    { kunci: 'no_register', label: 'No. Register', lebar: 180, render: r => <span className="font-mono">{r.no_register || '-'}</span> },
    { kunci: 'nama_dokumen', label: 'Nama Dokumen', lebar: 260 },
    { kunci: 'revisi', label: 'Revisi', lebar: 70 },
    { kunci: 'tgl_terbit', label: 'Tanggal Terbit', lebar: 115, nilai: r => r.tgl_terbit ? fmtTgl(r.tgl_terbit) : '' },
    { kunci: 'tgl_revisi', label: 'Tanggal Revisi', lebar: 115, nilai: r => r.tgl_revisi ? fmtTgl(r.tgl_revisi) : '' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 200 },
    { kunci: 'diperbarui_pada', label: 'Diperbarui', lebar: 140, nilai: r => r.diperbarui_pada ? fmtTglSlashJam(r.diperbarui_pada) : '' },
    bolehUbah && { kunci: 'kunci', label: 'Aksi', lebar: 55, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}>
        <button onClick={() => setForm({ ...r })} className="ta-alat" title="Ubah"><Edit2 size={12} /></button></span>) },
  ]

  return (
    <div className="space-y-3">
      <p className="text-xs" style={{ color: 'var(--c-text2)' }}>
        Kode formulir ISO yang dicetak di laporan (kop Excel/pratinjau, kop templat LMKB &amp; Rekap Mutasi, header BAP, formulir Portal Industri)
        dan di nama berkas unduhan diambil dari sini. No. Register kosong = tidak dicetak; tanggal/revisi kosong = nilai di templat dibiarkan.
      </p>
      {form && (
        <FormCard title={`Ubah Dokumen ISO — ${form.laporan}`} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">No. Register</label>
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
            <button onClick={simpan} disabled={sibuk} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <TabelAtribut judul="Dokumen ISO" kunciBaris="kunci" kolom={kolom} baris={rows} memuat={loading} tinggi={tinggiVh(330)} />
      </div>
    </div>
  )
}

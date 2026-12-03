/**
 * Laporan Kegiatan / Harian.
 *
 * Satu baris per tanggal: angka produksi diambil otomatis dari transaksi
 * (LHC, pengukuran, LHP, bucking, penarikan, penjualan, stapel) dan tidak bisa
 * diketik; catatan lapangan (kegiatan, cuaca, tenaga kerja, alat, kendala)
 * diisi manual lewat tombol di baris tanggalnya.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  CalendarDays, CloudSun, Pencil, Plus, RefreshCw, Trash2, Users, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth'
import TombolPratinjau from '../../components/TombolPratinjau'
import { useConfirm } from '../../components/ConfirmModal'

const KOLOM = [
  ['lhc', 'LHC'], ['pengukuran', 'Pengukuran'], ['lhp', 'LHP'], ['bucking', 'Bucking'],
  ['penarikan', 'Penarikan'], ['penjualan', 'Penjualan'], ['stapel', 'Stapel'],
]

import { fmtInt, fmtVol, fmtTglHari as fmtTgl } from '../../utils/fmt'

import type { Rec } from '../../types/data'
import { usePopupTutup } from '../../hooks/usePopupTutup'
// Laporan harian: nol ditulis '-' supaya baris tanpa kegiatan terlihat kosong,
// bukan seolah-olah ada angka nol yang dihitung.
const fmtN = (n: any) => (n ? fmtInt(n) : '-')
const fmtV = (v: any) => (v ? fmtVol(v) : '-')

const awalBulan = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10)
}

export function TabHarian() {
  const konfirmasi = useConfirm()
  const { hasRole } = useAuth()
  const [dari, setDari]   = useState(awalBulan())
  const [ke, setKe]       = useState(new Date().toISOString().slice(0, 10))
  const [blok, setBlok]   = useState('')
  const [data, setData]   = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)
  const [form, setForm]   = useState<Rec | null>(null)

  const qs = useMemo(() => {
    const p = new URLSearchParams({ tgl_dari: dari, tgl_ke: ke })
    if (blok) p.set('kode_blok', blok)
    return p.toString()
  }, [dari, ke, blok])

  async function muat() {
    setLoading(true)
    try {
      const { data: d } = await api.get(`/laporan-harian?${qs}`)
      setData(d)
    } finally { setLoading(false) }
  }
  useEffect(() => { muat() }, [])          // muat pertama; selanjutnya lewat tombol

  async function hapusCatatan(c: Rec) {
    if (!await konfirmasi({ title: 'Hapus catatan',
        message: 'Hapus catatan kegiatan ini?', confirmText: 'Ya, hapus' })) return
    try {
      await api.delete(`/laporan-harian/catatan/${c.id}`)
      toast.success('Catatan dihapus')
      muat()
    } catch { /* pesan dari api.js */ }
  }

  const baris = data?.baris || []
  const total = data?.total || {}

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="label">Dari Tanggal</label>
            <input type="date" className="input" value={dari} onChange={e => setDari(e.target.value)} />
          </div>
          <div>
            <label className="label">Sampai</label>
            <input type="date" className="input" value={ke} onChange={e => setKe(e.target.value)} />
          </div>
          <div>
            <label className="label">Blok (opsional)</label>
            <input className="input" value={blok} placeholder="mis. THPB-KUKAR-RKT 2026"
              onChange={e => setBlok(e.target.value)} />
          </div>
          <button className="btn btn-primary btn-sm" onClick={muat} disabled={loading}>
            {loading ? <RefreshCw size={13} className="animate-spin" /> : <CalendarDays size={13} />} Tampilkan
          </button>
          <div className="flex-1" />
          {hasRole('operator') && (
            <button className="btn btn-secondary btn-sm"
              onClick={() => setForm({ tanggal: new Date().toISOString().slice(0, 10) })}>
              <Plus size={13} /> Catatan Kegiatan
            </button>
          )}
          <TombolPratinjau
            judul="Pratinjau & cetak Laporan Harian — tombol unduh ada di dalamnya"
            target={() => `/api/laporan-harian/download?${qs}`}/>
        </div>
      </div>

      <div className="card overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th rowSpan={2}>Tanggal</th>
              {KOLOM.map(([k, label]) => <th key={k} colSpan={2} className="text-center">{label}</th>)}
              <th rowSpan={2} style={{ minWidth: 260 }}>Kegiatan & Catatan Lapangan</th>
            </tr>
            <tr>
              {KOLOM.map(([k]) => [
                <th key={k + 'b'} className="num text-[10px]">Btg</th>,
                <th key={k + 'v'} className="num text-[10px]">m³</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {baris.map((b: Rec) => (
              <tr key={b.tanggal}>
                <td className="text-xs whitespace-nowrap">{fmtTgl(b.tanggal)}</td>
                {KOLOM.map(([k]) => [
                  <td key={k + 'b'} className="num text-xs">{fmtN(b[k].jumlah)}</td>,
                  <td key={k + 'v'} className="num text-xs">{fmtV(b[k].volume)}</td>,
                ])}
                <td className="text-xs">
                  {(b.catatan || []).map((c: Rec) => (
                    <div key={c.id} className="mb-1 flex items-start gap-1">
                      <div className="flex-1">
                        {(c.kode_blok || c.petak) && (
                          <span className="badge badge-blue mr-1">
                            {[c.kode_blok, c.petak].filter(Boolean).join(' / ')}
                          </span>
                        )}
                        <b>{c.kegiatan || '-'}</b>
                        <div style={{ color: 'var(--c-text2)' }}>
                          {c.cuaca && <span className="mr-2"><CloudSun size={11} className="inline" /> {c.cuaca}</span>}
                          {c.tenaga_kerja != null && <span className="mr-2"><Users size={11} className="inline" /> {c.tenaga_kerja} orang</span>}
                          {c.alat && <span className="mr-2">Alat: {c.alat}</span>}
                          {c.kendala && <span className="mr-2">Kendala: {c.kendala}</span>}
                          {c.catatan && <span>{c.catatan}</span>}
                        </div>
                      </div>
                      {hasRole('operator') && (
                        <>
                          <button className="btn btn-secondary btn-sm px-1" title="Sunting"
                            onClick={() => setForm({ ...c, tanggal: b.tanggal })}>
                            <Pencil size={11} />
                          </button>
                          <button className="btn btn-secondary btn-sm px-1" title="Hapus"
                            onClick={() => hapusCatatan(c)}>
                            <Trash2 size={11} />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  {hasRole('operator') && (
                    <button className="btn btn-secondary btn-sm"
                      onClick={() => setForm({ tanggal: b.tanggal })}>
                      <Plus size={11} /> Tambah
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!baris.length && (
              <tr><td colSpan={KOLOM.length * 2 + 2} className="text-center text-xs py-6"
                style={{ color: 'var(--c-text2)' }}>
                {loading ? 'Memuat…' : 'Tidak ada kegiatan pada rentang ini'}
              </td></tr>
            )}
          </tbody>
          {baris.length > 0 && (
            <tfoot>
              <tr style={{ background: 'var(--c-surface2)' }}>
                <td className="text-xs font-bold">TOTAL</td>
                {KOLOM.map(([k]) => [
                  <td key={k + 'b'} className="num text-xs font-bold">{fmtN(total[k]?.jumlah)}</td>,
                  <td key={k + 'v'} className="num text-xs font-bold">{fmtV(total[k]?.volume)}</td>,
                ])}
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {form && <ModalCatatan awal={form} onClose={() => setForm(null)}
        onSaved={() => { setForm(null); muat() }} />}
    </div>
  )
}

function ModalCatatan({ awal, onClose, onSaved }: { awal: Rec; onClose: () => void; onSaved: () => void }) {
  usePopupTutup(onClose)
  const [f, setF] = useState({
    tanggal: awal.tanggal || new Date().toISOString().slice(0, 10),
    kode_blok: awal.kode_blok || '', petak: awal.petak || '',
    kegiatan: awal.kegiatan || '', cuaca: awal.cuaca || '',
    tenaga_kerja: awal.tenaga_kerja ?? '', alat: awal.alat || '',
    kendala: awal.kendala || '', catatan: awal.catatan || '',
  })
  const [simpan, setSimpan] = useState(false)
  const ubah = (k: string, v: any) => setF(x => ({ ...x, [k]: v }))

  async function kirim() {
    if (!f.tanggal) { toast.error('Tanggal wajib diisi'); return }
    setSimpan(true)
    try {
      await api.post('/laporan-harian/catatan', f)
      toast.success('Catatan tersimpan')
      onSaved()
    } catch { /* pesan dari api.js */ } finally { setSimpan(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: '#0b1220cc' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card w-full max-w-xl max-h-[90vh] overflow-auto">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--c-border)' }}>
          <b className="font-display text-sm">CATATAN KEGIATAN HARIAN</b>
          <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={13} /></button>
        </div>
        <div className="p-5 grid grid-cols-2 gap-3">
          <div>
            <label className="label">Tanggal</label>
            <input type="date" className="input" value={f.tanggal}
              onChange={e => ubah('tanggal', e.target.value)} />
          </div>
          <div>
            <label className="label">Cuaca</label>
            <input className="input" value={f.cuaca} placeholder="Cerah / Hujan siang"
              onChange={e => ubah('cuaca', e.target.value)} />
          </div>
          <div>
            <label className="label">Blok</label>
            <input className="input" value={f.kode_blok}
              onChange={e => ubah('kode_blok', e.target.value)} />
          </div>
          <div>
            <label className="label">Petak</label>
            <input className="input" value={f.petak} onChange={e => ubah('petak', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">Kegiatan</label>
            <input className="input" value={f.kegiatan}
              placeholder="mis. Penebangan petak AAB42A, penarikan ke TPn"
              onChange={e => ubah('kegiatan', e.target.value)} />
          </div>
          <div>
            <label className="label">Tenaga Kerja (orang)</label>
            <input className="input" type="number" min="0" value={f.tenaga_kerja}
              onChange={e => ubah('tenaga_kerja', e.target.value)} />
          </div>
          <div>
            <label className="label">Alat</label>
            <input className="input" value={f.alat} placeholder="Chainsaw, Excavator"
              onChange={e => ubah('alat', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">Kendala</label>
            <input className="input" value={f.kendala}
              onChange={e => ubah('kendala', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">Catatan Lain</label>
            <textarea className="input" rows={3} value={f.catatan}
              onChange={e => ubah('catatan', e.target.value)} />
          </div>
          <div className="col-span-2 text-xs" style={{ color: 'var(--c-text2)' }}>
            Catatan disimpan per tanggal + blok + petak; mengisi ulang kombinasi
            yang sama akan memperbarui catatan yang ada.
          </div>
        </div>
        <div className="px-5 py-3 flex justify-end gap-2" style={{ borderTop: '1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>Batal</button>
          <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan}>
            {simpan ? <RefreshCw size={13} className="animate-spin" /> : <Plus size={13} />} Simpan
          </button>
        </div>
      </div>
    </div>
  )
}

export default TabHarian

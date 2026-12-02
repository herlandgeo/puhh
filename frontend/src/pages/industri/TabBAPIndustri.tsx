/**
 * Portal Industri — tab BAP Penjualan Kayu Olahan.
 *
 * Berita acara serah terima untuk satu penjualan kayu olahan: rinciannya set
 * ukuran yang dijual (tebal × lebar × panjang × keping), bukan batang kayu
 * bulat. Satu penjualan hanya boleh punya satu BAP — dijaga backend.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  FileText, Pencil, Plus, RefreshCw, Search, Trash2, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import TombolPratinjau from '../../components/TombolPratinjau'
import { usePitaHalaman } from '../../components/PitaPerintah'
import { useBisaTulis } from './kerangka'
import { useConfirm } from '../../components/ConfirmModal'

const JENIS_LABEL: Record<string, string> = { gergajian: 'Kayu Gergajian', serpih: 'Kayu Serpih', chipper: 'Kayu Chipper' }

import { fmtTgl, fmtVol4 as fmtVol, fmtInt as fmtN } from '../../utils/fmt'

import type { Rec } from '../../types/data'
import { usePopupTutup } from '../../hooks/usePopupTutup'
export default function TabBAPIndustri() {
  const konfirmasi = useConfirm()
  const [rows, setRows] = useState<Rec[]>([])
  const [loading, setLoading] = useState(false)
  const [cari, setCari] = useState('')
  const [form, setForm] = useState<Rec | null>(null)

  async function muat() {
    setLoading(true)
    try {
      const { data } = await api.get('/industri/bap-olahan')
      setRows(Array.isArray(data) ? data : [])
    } finally { setLoading(false) }
  }
  useEffect(() => { muat() }, [])

  const tampil = useMemo(() => {
    const kw = cari.trim().toLowerCase()
    if (!kw) return rows
    return rows.filter(r => `${r.id_ba} ${r.nomor_ba} ${r.no_dokumen || ''} ${r.pembeli || ''}`
      .toLowerCase().includes(kw))
  }, [rows, cari])

  async function hapus(r: Rec) {
    if (!await konfirmasi({ title: 'Hapus BAP',
        message: `Hapus BAP ${r.nomor_ba}? Dokumen tidak bisa dikembalikan.`,
        confirmText: 'Ya, hapus' })) return
    try {
      await api.delete(`/industri/bap-olahan/${encodeURIComponent(r.id_ba)}`)
      toast.success('BAP dihapus')
      muat()
    } catch { /* pesan dari api.js */ }
  }

  // Perintah tab ini tampil di pita (gaya Word), bukan di badan lembar
  const bisaTulis = useBisaTulis()
  usePitaHalaman([{
    label: 'BAP Olahan',
    utama: bisaTulis && { ikon: Plus, teks: 'Buat\nBAP', aksi: () => setForm({}) },
    kecil: [{ ikon: RefreshCw, teks: 'Muat ulang', aksi: muat, nonaktif: loading }],
  }], [loading])

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 mr-auto">
            <FileText size={18} style={{ color: 'var(--c-accent)' }} />
            <div>
              <div className="font-display font-bold text-sm">BAP PENJUALAN KAYU OLAHAN</div>
              <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
                Berita acara serah terima produk olahan beserta rincian ukurannya
              </div>
            </div>
          </div>
          <div className="relative">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--c-text2)' }} />
            <input className="input pl-7 text-sm" style={{ width: 240 }} value={cari}
              placeholder="Cari no. BA, dokumen, pembeli…"
              onChange={e => setCari(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="card overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>No. BA</th><th>Nomor Dokumen BA</th><th>Tanggal</th>
              <th>No. Dokumen Angkut</th><th>Pembeli</th><th>Jenis</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th>
              <th>Status</th><th style={{ width: 230 }}>Dokumen</th>
            </tr>
          </thead>
          <tbody>
            {tampil.map(r => (
              <tr key={r.id_ba}>
                <td className="font-mono text-xs">{r.id_ba}</td>
                <td className="text-xs">{r.nomor_ba}</td>
                <td className="text-xs">{fmtTgl(r.tanggal_ba)}</td>
                <td className="text-xs">{r.no_dokumen || '-'}</td>
                <td className="text-xs">{r.pembeli || '-'}</td>
                <td className="text-xs">{JENIS_LABEL[r.jenis_produksi] || r.jenis_produksi || '-'}</td>
                <td className="num">{fmtN(r.jumlah_keping)}</td>
                <td className="num">{fmtVol(r.volume_m3)}</td>
                <td><span className="badge badge-blue">{r.status}</span></td>
                <td>
                  <div className="flex gap-1 flex-wrap">
                    <TombolPratinjau
                      label="Pratinjau & Cetak"
                      judul="Pratinjau BAST + BAPB; tombol unduh ada di dalam pratinjau"
                      target={`/api/industri/bap-olahan/${encodeURIComponent(r.id_ba)}/preview`}/>
                    {r.status === 'Draft' && (<>
                      <button className="btn btn-secondary btn-sm" title="Sunting BAP"
                        disabled={!bisaTulis} onClick={() => setForm({ ...r, _edit: true })}>
                        <Pencil size={12} />
                      </button>
                      <button className="btn btn-secondary btn-sm" title="Hapus BAP"
                        disabled={!bisaTulis} onClick={() => hapus(r)}>
                        <Trash2 size={12} />
                      </button>
                    </>)}
                  </div>
                </td>
              </tr>
            ))}
            {!tampil.length && (
              <tr><td colSpan={10} className="text-center text-xs py-6"
                style={{ color: 'var(--c-text2)' }}>
                {loading ? 'Memuat…' : 'Belum ada BAP kayu olahan'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {form && <ModalBuatBAP awal={form} onClose={() => setForm(null)}
        onSaved={() => { setForm(null); muat() }} />}
    </div>
  )
}

/** Form buat/sunting BAP: pilih penjualan olahan, nomor BA, dan para pihak. */
function ModalBuatBAP({ awal = {}, onClose, onSaved }: { awal?: Rec; onClose: () => void; onSaved: () => void }) {
  usePopupTutup(onClose)
  const sunting = !!awal._edit
  const [daftar, setDaftar] = useState<Rec[]>([])
  const [petugas, setPetugas] = useState<Rec[]>([])
  const [kontrak, setKontrak] = useState<Rec[]>([])
  const [simpan, setSimpan] = useState(false)
  const [f, setF] = useState({
    penjualan_id: awal.penjualan_id || '',
    nomor_urut: String(awal.id_ba || '').split('-BAO-')[0] || '',
    tanggal_ba: (awal.tanggal_ba ? new Date(awal.tanggal_ba) : new Date())
      .toISOString().slice(0, 10),
    pihak_pertama: awal.pihak_pertama || '', jabatan_pertama: awal.jabatan_pertama || '',
    pihak_kedua: awal.pihak_kedua || '',
    petugas_industri: awal.petugas_industri || '', ganis_pkgr: awal.ganis_pkgr || '',
    no_reg_ganis_pkgr: awal.no_reg_ganis_pkgr || '', no_kontrak: awal.no_kontrak || '',
    tujuan_bongkar: awal.tujuan_bongkar || '', alamat_bongkar: awal.alamat_bongkar || '',
    keterangan: '',
  })
  const ubah = (k: string, v: any) => setF(x => ({ ...x, [k]: v }))

  useEffect(() => {
    api.get('/industri/bap-olahan/penjualan-tersedia')
      .then(({ data }) => setDaftar(Array.isArray(data) ? data : []))
      .catch(() => {})
    api.get('/industri/petugas')
      .then(({ data }) => setPetugas(Array.isArray(data) ? data : []))
      .catch(() => {})
  }, [])

  const pimpinan = petugas.filter(p => p.jenis === 'pimpinan')
  const ganis = petugas.filter(p => p.jenis === 'ganisph')

  const dipilih = daftar.find(x => String(x.id) === String(f.penjualan_id))
  const pembeli = dipilih?.pembeli || awal.pembeli || ''

  useEffect(() => {
    if (!pembeli) { setKontrak([]); return }
    api.get('/industri/kontrak-list', { params: { pembeli }, silent: true })
      .then(({ data }) => setKontrak(Array.isArray(data) ? data : []))
      .catch(() => setKontrak([]))
  }, [pembeli])

  // pembeli & lokasi bongkar diambil dari penjualannya supaya tidak diketik ulang
  useEffect(() => {
    if (!dipilih) return
    setF(x => ({
      ...x,
      pihak_kedua:    x.pihak_kedua    || dipilih.pembeli || '',
      tujuan_bongkar: x.tujuan_bongkar || dipilih.tujuan_bongkar || '',
    }))
  }, [f.penjualan_id])     // eslint-disable-line react-hooks/exhaustive-deps

  async function kirim() {
    if ((!f.penjualan_id && !sunting) || !f.nomor_urut || !f.pihak_pertama || !f.pihak_kedua) {
      toast.error('Penjualan, nomor urut, penyerah, dan penerima wajib diisi')
      return
    }
    setSimpan(true)
    try {
      if (sunting) {
        await api.put(`/industri/bap-olahan/${encodeURIComponent(awal.id_ba)}`, f)
        toast.success('BAP diperbarui')
      } else {
        await api.post('/industri/bap-olahan', f)
        toast.success('BAP dibuat')
      }
      onSaved()
    } catch { /* pesan dari api.js */ } finally { setSimpan(false) }
  }

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: '#0b1220cc' }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="card w-full max-w-2xl max-h-[90vh] overflow-auto">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--c-border)' }}>
          <b className="font-display text-sm">
            {sunting ? 'SUNTING BAP KAYU OLAHAN' : 'BUAT BAP PENJUALAN KAYU OLAHAN'}
          </b>
          <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={13} /></button>
        </div>
        <div className="p-5 grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="label">Penjualan Kayu Olahan</label>
            <select className="input" value={f.penjualan_id} disabled={sunting}
              onChange={e => ubah('penjualan_id', e.target.value)}>
              <option value="">— Pilih penjualan —</option>
              {daftar.map(s => (
                <option key={s.id} value={s.id} disabled={s.ada_bap && !sunting}>
                  {fmtTgl(s.tanggal)} — {s.no_dokumen || 'tanpa no. dokumen'} — {s.pembeli}
                  {' '}({JENIS_LABEL[s.jenis_produksi] || s.jenis_produksi}, {fmtN(s.keping)} keping / {fmtVol(s.volume_m3)} m³)
                  {s.ada_bap ? ' — sudah ada BAP' : ''}
                </option>
              ))}
            </select>
            {dipilih && (
              <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>
                Tujuan bongkar: {dipilih.tujuan_bongkar || '-'} · TPK {dipilih.kode_tpk || '-'}
              </div>
            )}
          </div>
          <div>
            <label className="label">Nomor Urut BA</label>
            <input className="input" value={f.nomor_urut} placeholder="mis. 12"
              onChange={e => ubah('nomor_urut', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">No. Kontrak / PO (master)</label>
            <select className="input" value={f.no_kontrak}
              onChange={e => ubah('no_kontrak', e.target.value)}>
              <option value="">— Pilih kontrak —</option>
              {kontrak.map(k => (
                <option key={k.no_kontrak} value={k.no_kontrak}>
                  {k.no_kontrak}{k.pemilik ? ` — ${k.pemilik}` : ''}
                  {k.status ? ` (${k.status})` : ''}
                </option>
              ))}
            </select>
            {!kontrak.length && pembeli && (
              <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>
                Belum ada kontrak untuk {pembeli} di master — nomor pada BAP akan
                memakai No. Po.KO dari data penjualannya.
              </div>
            )}
          </div>
          <div>
            <label className="label">Tanggal BA</label>
            <input type="date" className="input" value={f.tanggal_ba}
              onChange={e => ubah('tanggal_ba', e.target.value)} />
          </div>
          <div>
            <label className="label">Diserahkan oleh (pimpinan)</label>
            <select className="input"
              value={pimpinan.find(p => p.nama === f.pihak_pertama)?.id || ''}
              onChange={e => {
                const p = pimpinan.find(x => String(x.id) === e.target.value)
                setF(v => ({ ...v, pihak_pertama: p?.nama || '', jabatan_pertama: p?.jabatan || '' }))
              }}>
              <option value="">— Pilih pimpinan —</option>
              {pimpinan.map(p => (
                <option key={p.id} value={p.id}>{p.nama} — {p.jabatan}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Diterima oleh (ketik manual)</label>
            <input className="input" value={f.pihak_kedua}
              placeholder="Nama penerima di pihak pembeli"
              onChange={e => ubah('pihak_kedua', e.target.value)} />
          </div>
          <div>
            <label className="label">Petugas Industri (BA Pengukuran)</label>
            <select className="input"
              value={petugas.find(p => p.nama === f.petugas_industri)?.id || ''}
              onChange={e => {
                const p = petugas.find(x => String(x.id) === e.target.value)
                ubah('petugas_industri', p?.nama || '')
              }}>
              <option value="">— Pilih petugas —</option>
              {petugas.map(p => (
                <option key={p.id} value={p.id}>{p.nama} — {p.jabatan}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">GANIS PKG-R (BA Pengukuran)</label>
            <select className="input"
              value={ganis.find(p => p.nama === f.ganis_pkgr)?.id || ''}
              onChange={e => {
                const p = ganis.find(x => String(x.id) === e.target.value)
                setF(v => ({ ...v, ganis_pkgr: p?.nama || '', no_reg_ganis_pkgr: p?.no_reg || '' }))
              }}>
              <option value="">— Pilih GANIS —</option>
              {ganis.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` — ${p.no_reg}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Tujuan Bongkar</label>
            <input className="input" value={f.tujuan_bongkar}
              onChange={e => ubah('tujuan_bongkar', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">Alamat Bongkar (kosongkan = ikut data penjualan)</label>
            <input className="input" value={f.alamat_bongkar}
              onChange={e => ubah('alamat_bongkar', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className="label">Keterangan</label>
            <input className="input" value={f.keterangan}
              onChange={e => ubah('keterangan', e.target.value)} />
          </div>
        </div>
        <div className="px-5 py-3 flex justify-end gap-2"
          style={{ borderTop: '1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" onClick={onClose}>Batal</button>
          <button className="btn btn-primary btn-sm" onClick={kirim} disabled={simpan}>
            {simpan ? <RefreshCw size={13} className="animate-spin" /> : <Plus size={13} />} Simpan
          </button>
        </div>
      </div>
    </div>
  )
}

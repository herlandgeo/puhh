/**
 * Daftar Kayu Diterima dan Diperiksa (ITCI.FRM.IND.01.07.00).
 *
 * Satu SKSHHK = satu daftar. Isinya batang yang benar-benar masuk industri
 * beserta ukuran fisiknya; yang diketik petugas hanya keterangan dokumen
 * (nomor & tanggal berita acara, lokasi pemeriksaan, penanda tangan).
 */
import { useEffect, useState } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { ClipboardCheck, Download, RefreshCw, X } from 'lucide-react'
import TombolPratinjau from '../../components/TombolPratinjau'
import { fmtVol4 as fmtV, fmtInt as fmtN, fmtVol as fmtT } from '../../utils/fmt'

export default function DaftarKayuDiterima({ noSkshhk, onClose }) {
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)
  const [dl, setDl] = useState(false)
  const [petugas, setPetugas] = useState([])
  const [form, setForm] = useState({
    lokasi: '', nomor_ba: '', tanggal_ba: '', pengirim: '', staff: '', ttd_id: '',
  })

  useEffect(() => {
    api.get('/industri/petugas-list').then(r => setPetugas(r.data || [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!noSkshhk) return
    setLoading(true)
    api.get('/industri/kayu-diterima', { params: { no_skshhk: noSkshhk } })
      .then(r => {
        setD(r.data)
        const h = r.data?.header || {}
        setForm(f => ({
          ...f,
          lokasi: h.lokasi || '',
          pengirim: h.pengirim || '',
          tanggal_ba: (h.tanggal_skshhk || '').slice(0, 10),
        }))
      })
      .catch(() => toast.error('Gagal memuat daftar kayu'))
      .finally(() => setLoading(false))
  }, [noSkshhk])

  const params = () => {
    const p = new URLSearchParams({ no_skshhk: noSkshhk })
    Object.entries(form).forEach(([k, v]) => { if (v) p.set(k, v) })
    return p
  }
  const urlUnduh = () => `/api/industri/kayu-diterima/download?${params()}`

  const unduh = async () => {
    setDl(true)
    try {
      const res = await api.get(`/industri/kayu-diterima/download?${params()}`,
        { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `Daftar_Kayu_Diterima_${noSkshhk.replace(/[/\\]/g, '_')}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch { /* toast dari api.js */ } finally { setDl(false) }
  }

  if (!noSkshhk) return null
  const rows = d?.data || []
  const h = d?.header || {}
  const rk = d?.ringkasan || {}

  const isi = (k) => e => setForm(f => ({ ...f, [k]: e.target.value }))

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-auto"
      style={{ background: 'rgba(0,0,0,.45)' }}>
      <div className="card w-full" style={{ maxWidth: 1000, marginTop: 24 }}>
        <div className="px-4 py-3 flex items-center gap-2"
          style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
          <ClipboardCheck size={16} style={{ color: 'var(--c-accent)' }} />
          <div className="mr-auto">
            <div className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
              Daftar Kayu Diterima dan Diperiksa
            </div>
            <div className="text-xs" style={{ color: 'var(--c-text3)' }}>
              ITCI.FRM.IND.01.07.00 · SKSHHK {noSkshhk}
            </div>
          </div>
          <TombolPratinjau target={urlUnduh} judul="Pratinjau & cetak daftar kayu" />
          <button className="btn btn-primary btn-sm" onClick={unduh} disabled={dl || !rows.length}>
            {dl ? <RefreshCw size={13} className="animate-spin" /> : <Download size={13} />} Unduh
          </button>
          <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={13} /></button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Dua isian ini mengisi baris "Nomor : ...  Tanggal : ..." di kop formulir */}
          <div>
            <label className="label">Nomor daftar (diterima &amp; diperiksa)</label>
            <input className="input" value={form.nomor_ba} onChange={isi('nomor_ba')}
              placeholder="dikosongkan → titik-titik di formulir" />
          </div>
          <div>
            <label className="label">Tanggal diterima &amp; diperiksa</label>
            <input type="date" className="input" value={form.tanggal_ba} onChange={isi('tanggal_ba')} />
          </div>
          <div>
            <label className="label">Lokasi pemeriksaan</label>
            <input className="input" value={form.lokasi} onChange={isi('lokasi')} />
          </div>
          <div>
            <label className="label">Penerima / pengirim (kiri)</label>
            <input className="input" value={form.pengirim} onChange={isi('pengirim')} />
          </div>
          <div>
            <label className="label">Nama staff lapangan</label>
            <input className="input" value={form.staff} onChange={isi('staff')}
              placeholder="dikosongkan → 'Nama'" />
          </div>
          <div>
            <label className="label">Tanda tangan (GANISPH)</label>
            <select className="input" value={form.ttd_id} onChange={isi('ttd_id')}>
              <option value="">— pilih petugas —</option>
              {petugas.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="px-4 pb-2 text-xs flex flex-wrap gap-4" style={{ color: 'var(--c-text2)' }}>
          <span>No. DKB <b style={{ color: 'var(--c-text)' }}>{h.no_dkb || '-'}</b></span>
          <span><b style={{ color: 'var(--c-text)' }}>{fmtN(rk.batang || 0)}</b> batang</span>
          <span><b style={{ color: 'var(--c-text)' }}>{fmtV(rk.volume_m3 || 0)}</b> m³</span>
        </div>

        <div className="overflow-x-auto" style={{ maxHeight: 380 }}>
          <table className="tbl">
            <thead>
              <tr><th>No</th><th>Jenis Kayu</th><th>Kelompok</th><th>Nomor Batang</th>
                <th className="num">Panjang (m)</th><th className="num">Diameter (cm)</th>
                <th className="num">Volume (m³)</th><th>Sortimen</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Memuat…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8" style={{ color: 'var(--c-text2)' }}>Tidak ada batang</td></tr>
              ) : rows.map((r, i) => (
                <tr key={i}>
                  <td className="num">{i + 1}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kelompok_jenis || '-'}</td>
                  <td className="font-mono text-xs">{r.id_barcode}</td>
                  <td className="num font-mono">{fmtT(r.panjang_m)}</td>
                  <td className="num font-mono">{fmtT(r.diameter_rata_cm)}</td>
                  <td className="num font-mono">{fmtV(r.volume_m3)}</td>
                  <td className="text-xs">{r.sortimen || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

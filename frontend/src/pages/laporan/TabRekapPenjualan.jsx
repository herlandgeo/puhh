/**
 * Rekap Penjualan per pembeli / SKSHHK (internal).
 */
import { useState, useEffect } from 'react'
import { Download, FileText } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { TtdSignatureUpload } from './TtdSignatureUpload'
import TombolPratinjau from '../../components/TombolPratinjau'

export function TabRekapPenjualan() {
  const now = new Date()
  const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`
  const today = now.toISOString().slice(0,10)

  const [tglDari,      setTglDari]      = useState(firstOfMonth)
  const [tglKe,        setTglKe]        = useState(today)
  const [pembeli,      setPembeli]      = useState('')
  const [pembelihList, setPembeliList]  = useState([])
  const [ganisphList,  setGanisphList]  = useState([])
  const [pimpinanList, setPimpinanList] = useState([])
  const [ttd,          setTtd]          = useState({ ttd_ganisph_id: '', ttd_kasie_id: '' })
  const [loading,      setLoading]      = useState(false)

  useEffect(() => {
    api.get('/laporan/rekap-penjualan/pembeli').then(r => setPembeliList(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisphList(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'pimpinan' } }).then(r => setPimpinanList(r.data)).catch(() => {})
  }, [])

  // URL unduhan dipakai bersama tombol pratinjau supaya isinya pasti sama
  const urlUnduh = () => {
    const params = new URLSearchParams({ tgl_dari: tglDari, tgl_ke: tglKe })
    if (pembeli)            params.set('pembeli', pembeli)
    if (ttd.ttd_ganisph_id) params.set('ttd_ganisph_id', ttd.ttd_ganisph_id)
    if (ttd.ttd_kasie_id)   params.set('ttd_kasie_id',   ttd.ttd_kasie_id)
    return `/api/laporan/rekap-penjualan/download?${params}`
  }

  const download = async () => {
    if (!tglDari || !tglKe) return toast.error('Pilih periode terlebih dahulu')
    setLoading(true)
    try {
      const params = new URLSearchParams({ tgl_dari: tglDari, tgl_ke: tglKe })
      if (pembeli)            params.set('pembeli', pembeli)
      if (ttd.ttd_ganisph_id) params.set('ttd_ganisph_id', ttd.ttd_ganisph_id)
      if (ttd.ttd_kasie_id)   params.set('ttd_kasie_id',   ttd.ttd_kasie_id)
      const res = await api.get(`/laporan/rekap-penjualan/download?${params}`, {
        responseType: 'blob'
      })
      const url  = URL.createObjectURL(res.data)
      const safe = (pembeli || 'Semua').replace(/[/\\. ]/g,'-').slice(0,30)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `PUHH_Rekap_Penjualan_${safe}_${tglKe.replace(/-/g,'')}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch {
      toast.error('Gagal mengunduh rekap penjualan')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4 space-y-3">
        <div className="text-sm font-semibold text-[var(--c-text2)] uppercase tracking-wider">
          Filter Rekap Penjualan
        </div>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tanggal Dari</label>
            <input type="date" className="input w-36"
              value={tglDari} onChange={e => setTglDari(e.target.value)} />
          </div>
          <div>
            <label className="label">Tanggal Sampai</label>
            <input type="date" className="input w-36"
              value={tglKe} onChange={e => setTglKe(e.target.value)} />
          </div>
          <div>
            <label className="label">Pembeli</label>
            <select className="input w-56" value={pembeli} onChange={e => setPembeli(e.target.value)}>
              <option value="">- Semua Pembeli -</option>
              {pembelihList.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Penandatangan */}
        <div className="flex flex-wrap gap-3 items-end pt-3 mt-1"
          style={{ borderTop: '1px solid var(--c-border)' }}>
          <span className="text-xs font-semibold self-center" style={{ color: 'var(--c-text2)' }}>
            Penandatangan:
          </span>
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--c-text3)' }}>GANISPH</div>
            <select className="input w-auto text-xs" value={ttd.ttd_ganisph_id}
              onChange={e => setTtd(t => ({ ...t, ttd_ganisph_id: e.target.value }))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {ganisphList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--c-text3)' }}>Kasie / Pimpinan</div>
            <select className="input w-auto text-xs" value={ttd.ttd_kasie_id}
              onChange={e => setTtd(t => ({ ...t, ttd_kasie_id: e.target.value }))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {pimpinanList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <TombolPratinjau target={urlUnduh} kelas="self-end" disabled={!tglDari || !tglKe}/>
        </div>

        <TtdSignatureUpload />
      </div>

      {/* Info card */}
      <div className="card p-4 border-amber-500/20 bg-amber-900/10">
        <div className="flex gap-3 items-start">
          <FileText size={28} className="text-amber-400 mt-0.5 shrink-0"/>
          <div>
            <div className="font-semibold text-amber-400 mb-1">Format Rekap Penjualan</div>
            <ul className="text-xs text-[var(--c-text2)] space-y-0.5 list-disc list-inside">
              <li>Per baris: 1 SKSHHK × Kelompok Jenis (Meranti / RC)</li>
              <li>Kolom diameter: ≤19, 20-29, 30-39, 40-49, 50-59, ≥60 cm (Batang + m³)</li>
              <li>Subtotal per kelompok jenis + Grand Total</li>
              <li>Output: Excel (.xlsx) siap cetak landscape</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB NOMINAL PENJUALAN (per Customer & PO/Kontrak)
// ════════════════════════════════════════════════════════

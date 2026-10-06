/**
 * Rekap Bulanan - penjualan & stok kayu, 11 sheet (internal).
 */
import { useState, useEffect } from 'react'
import { Download, Eye, FileBarChart } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { tahunOptions } from '../../utils/tahun'
import { TtdSignatureUpload } from './TtdSignatureUpload'
import TombolPratinjau from '../../components/TombolPratinjau'

export function TabRekapBulanan() {
  const now = new Date()
  const [tahun,    setTahun]   = useState(now.getFullYear())
  const [bulan,    setBulan]   = useState(now.getMonth() + 1)
  const [ttdId,    setTtdId]   = useState('')
  const [petugas,  setPetugas] = useState([])
  const [loading,  setLoading] = useState(false)
  const [prev,     setPrev]    = useState(null)   // {sheets:[{name,rows}]}
  const [prevLoad, setPrevLoad] = useState(false)
  const [prevSheet, setPrevSheet] = useState(0)

  const BULAN_NM = ['','Januari','Februari','Maret','April','Mei','Juni',
                    'Juli','Agustus','September','Oktober','November','Desember']

  useEffect(() => {
    api.get('/laporan/petugas').then(r => setPetugas(r.data || [])).catch(() => {})
  }, [])

  const preview = async () => {
    setPrevLoad(true)
    try {
      const params = new URLSearchParams({ tahun, bulan })
      if (ttdId) params.set('ttd_id', ttdId)
      const { data } = await api.get(`/laporan/rekap-bulanan/preview?${params}`)
      setPrev(data); setPrevSheet(0)
    } catch { toast.error('Gagal memuat preview') }
    finally { setPrevLoad(false) }
  }

  // URL unduhan dipakai bersama tombol pratinjau supaya isinya pasti sama
  const urlUnduh = () => {
    const params = new URLSearchParams({ tahun, bulan })
    if (ttdId) params.set('ttd_id', ttdId)
    return `/api/laporan/rekap-bulanan/download?${params}`
  }

  const download = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ tahun, bulan })
      if (ttdId) params.set('ttd_id', ttdId)
      const res = await api.get(`/laporan/rekap-bulanan/download?${params}`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href    = url
      a.download = `PUHH_Rekap_Bulanan_${BULAN_NM[bulan]}_${tahun}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch {
      toast.error('Gagal generate rekap bulanan')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-3">
        <div className="text-sm font-semibold text-[var(--c-text2)] uppercase tracking-wider">
          Rekap Penjualan & Stok Kayu Bulanan (11 Sheet)
        </div>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tahun</label>
            <select className="input w-24" value={tahun} onChange={e => setTahun(+e.target.value)}>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Bulan</label>
            <select className="input w-36" value={bulan} onChange={e => setBulan(+e.target.value)}>
              {BULAN_NM.slice(1).map((n, i) => <option key={i+1} value={i+1}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Tanda Tangan (opsional)</label>
            <select className="input w-72 text-xs" value={ttdId} onChange={e => setTtdId(e.target.value)}>
              <option value="">- Default: Subrata / Plt Manager Pemasaran -</option>
              {petugas.map(p => (
                <option key={p.id} value={p.id}>
                  {p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}
                </option>
              ))}
            </select>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={preview} disabled={prevLoad}>
            {prevLoad ? <><Spinner size={14}/> Memuat…</> : <><Eye size={13}/> Preview</>}
          </button>
          <TombolPratinjau target={urlUnduh} kelas="self-end"
            judul="Pratinjau & cetak Excel 11 sheet (tab baru)"/>
        </div>

        <TtdSignatureUpload />
      </div>

      {prev && (
        <Modal open title={`Preview Rekap ${BULAN_NM[prev.bulan]} ${prev.tahun}`} onClose={() => setPrev(null)} width="max-w-5xl">
          <div className="flex gap-1 flex-wrap mb-3">
            {prev.sheets.map((s, i) => (
              <button key={i} onClick={() => setPrevSheet(i)}
                className="px-2 py-1 rounded text-xs font-medium"
                style={{
                  background: prevSheet === i ? 'var(--c-accent)' : 'var(--c-surface2)',
                  color: prevSheet === i ? '#fff' : 'var(--c-text2)',
                  border: '1px solid var(--c-border)',
                }}>
                {i + 1}. {s.name}
              </button>
            ))}
          </div>
          <div className="overflow-auto" style={{ maxHeight: '62vh' }}>
            {(() => {
              const rows = prev.sheets[prevSheet]?.rows || []
              // baris pertama non-kosong = judul; baris ke-2/3 header kolom.
              return (
                <table className="text-sm" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    {rows.map((row, ri) => {
                      const isTitle = ri === 0
                      const isTotal = row.some(c => typeof c === 'string' && /grand total|sub total|total/i.test(c))
                      return (
                        <tr key={ri} style={{
                          borderBottom: '1px solid var(--c-border)',
                          background: isTotal ? 'var(--c-surface2)' : undefined,
                          fontWeight: isTitle || isTotal ? 700 : 400,
                        }}>
                          {row.map((c, ci) => {
                            const isFormula = typeof c === 'string' && c.startsWith('=')
                            const isNum = typeof c === 'number'
                            return (
                              <td key={ci} style={{
                                padding: isTitle ? '8px 8px' : '5px 8px',
                                whiteSpace: 'nowrap',
                                textAlign: isNum ? 'right' : 'left',
                                fontFamily: isNum ? 'monospace' : undefined,
                                color: isFormula ? 'var(--c-text3)' : (isTitle ? 'var(--c-accent)' : 'var(--c-text)'),
                                fontSize: isTitle ? 14 : 13,
                              }}>
                                {isNum ? c.toLocaleString('id-ID', { minimumFractionDigits: c % 1 !== 0 ? 2 : 0, maximumFractionDigits: 2 })
                                  : isFormula ? '—' : String(c)}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )
            })()}
          </div>
          <div className="text-[11px] mt-2" style={{ color: 'var(--c-text3)' }}>
            Preview data — subtotal/total sudah dihitung. Baris tanda tangan & format persis di file Excel.
          </div>
        </Modal>
      )}

      <div className="card p-4 border-amber-500/20 bg-amber-900/10">
        <div className="flex gap-3 items-start">
          <FileBarChart size={28} className="text-amber-400 mt-0.5 shrink-0"/>
          <div>
            <div className="font-semibold text-amber-400 mb-1">Isi Workbook</div>
            <ul className="text-xs text-[var(--c-text2)] space-y-0.5 list-disc list-inside">
              <li><b>1. Penj Bulan Ini</b> · Penjualan bulan ini per Mitra/Buyer + Stok Akhir</li>
              <li><b>2. Penj Jan s/d Bulan</b> · Penjualan Januari s/d bulan ini per Mitra</li>
              <li><b>3. Penj s/d Bulan (Total)</b> · Penjualan kumulatif seluruh tahun</li>
              <li><b>4. Jual per Diameter</b> · Penjualan & Stok per Kelas Diameter × Kelompok</li>
              <li><b>5. Jual per Tahun</b> · Volume Industri vs Penjualan per tahun jual</li>
              <li><b>6. Jual per Mitra (Kayu Bulat)</b> · Per Mitra/PO: Jual, Stok, PO, Sisa</li>
              <li><b>7. Jual per Mitra (Stapelmeter)</b> · Stapel per Mitra/PO</li>
              <li><b>8. Jual per Tahun Produksi</b> · Per Tahun Produksi (Blok): Industri/Jual/Stok</li>
              <li><b>9. Stok Jenis & Diameter</b> · Stok per Jenis (spesies) × Diameter (matrix)</li>
              <li><b>10. Prod Pengukuran</b> · Pengukuran per Blok: s/d bln lalu · bln ini · s/d</li>
              <li><b>11. Prod LHP</b> · LHP per Blok: s/d bln lalu · bln ini · s/d</li>
            </ul>
            <div className="text-[10px] text-[var(--c-text3)] mt-2">
              Setiap sheet dilengkapi blok TTD "Dibuat Oleh".
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}


// ════════════════════════════════════════════════════════
// TAB BAP
// ════════════════════════════════════════════════════════

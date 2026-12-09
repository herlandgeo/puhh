/**
 * Rekap Bulanan - penjualan & stok kayu, 11 sheet (internal).
 */
import { useState, useEffect } from 'react'
import { FileBarChart } from 'lucide-react'
import api from '../../utils/api'
import { tahunOptions } from '../../utils/tahun'
import { TtdSignatureUpload } from './TtdSignatureUpload'
import TombolPratinjau from '../../components/TombolPratinjau'
import type { Rec } from '../../types/data'

export function TabRekapBulanan() {
  const now = new Date()
  const [tahun,    setTahun]   = useState(now.getFullYear())
  const [bulan,    setBulan]   = useState(now.getMonth() + 1)
  const [ttdId,    setTtdId]   = useState('')
  const [petugas,  setPetugas] = useState<Rec[]>([])

  const BULAN_NM = ['','Januari','Februari','Maret','April','Mei','Juni',
                    'Juli','Agustus','September','Oktober','November','Desember']

  useEffect(() => {
    api.get('/laporan/petugas').then(r => setPetugas(r.data || [])).catch(() => {})
  }, [])

  // URL unduhan dipakai bersama tombol pratinjau supaya isinya pasti sama
  const urlUnduh = () => {
    const params = new URLSearchParams({ tahun: String(tahun), bulan: String(bulan) })
    if (ttdId) params.set('ttd_id', ttdId)
    return `/api/laporan/rekap-bulanan/download?${params}`
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-3">
        <div className="text-sm font-semibold text-[var(--c-text2)] uppercase tracking-wider">
          Rekap Penjualan & Stok Kayu Bulanan (11 Sheet)
        </div>
        <div className="bf p-3 flex flex-wrap items-end gap-3">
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
              <option value="">— Bawaan: Subrata / Plt Manager Pemasaran —</option>
              {petugas.map(p => (
                <option key={p.id} value={p.id}>
                  {p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}
                </option>
              ))}
            </select>
          </div>
          <TombolPratinjau target={urlUnduh} kelas="self-end"
            judul="Pratinjau & cetak Excel 11 sheet (tab baru)"/>
        </div>

        <TtdSignatureUpload />
      </div>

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
            <div className="text-[11px] text-[var(--c-text3)] mt-2">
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

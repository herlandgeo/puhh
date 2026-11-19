/** Rekap penjualan & stok bulanan: unduh Excel (seluruh sheet rekap). */
import { useState } from 'react'
import { bukaPratinjauDiTab, unduhKeFile } from '../api'
import { Pesan } from '../ui'

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export default function RekapBulananView({ tahun }: { tahun: number }) {
  const [bulan, setBulan] = useState(new Date().getMonth() + 1)
  const [sibuk, setSibuk] = useState(false)
  const [galat, setGalat] = useState<string | null>(null)
  const [kabar, setKabar] = useState<string | null>(null)

  async function unduh() {
    setSibuk(true); setGalat(null); setKabar(null)
    try {
      await unduhKeFile(`/api/laporan/rekap-bulanan/download?tahun=${tahun}&bulan=${bulan}`)
      setKabar(`Rekap ${BULAN[bulan - 1]} ${tahun} diunduh.`)
    } catch (e) {
      setGalat(e instanceof Error ? e.message : 'Gagal mengunduh Excel')
    } finally {
      setSibuk(false)
    }
  }

  async function pratinjau() {
    setSibuk(true); setGalat(null); setKabar(null)
    try {
      await bukaPratinjauDiTab(`/api/laporan/rekap-bulanan/download?tahun=${tahun}&bulan=${bulan}`)
    } catch (e) {
      setGalat(e instanceof Error ? e.message : 'Gagal memuat pratinjau')
    } finally {
      setSibuk(false)
    }
  }

  return (
    <div className="tampil">
      <div className="baris-alat">
        <label className="pilih-tahun">Bulan
          <select className="input" value={bulan} onChange={e => setBulan(Number(e.target.value))}>
            {BULAN.map((b, i) => <option key={b} value={i + 1}>{b}</option>)}
          </select>
        </label>
        <span className="redup">Tahun {tahun}, kumulatif s.d. akhir {BULAN[bulan - 1]}.</span>
        <div className="dorong" />
        <button className="btn" disabled={sibuk} onClick={pratinjau}>Pratinjau</button>
        <button className="btn utama" disabled={sibuk} onClick={unduh}>{sibuk ? 'Mengunduh…' : 'Unduh Excel'}</button>
      </div>
      {galat && <Pesan jenis="galat">{galat}</Pesan>}
      {kabar && <Pesan jenis="kabar">{kabar}</Pesan>}
      <p className="redup">Excel berisi seluruh sheet rekap: penjualan per buyer, per diameter, per tahun, stok, dan produksi.</p>
    </div>
  )
}

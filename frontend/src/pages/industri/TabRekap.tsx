/**
 * Portal Industri - tab Rekap: stok bahan baku dan produk per periode.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { Package, Boxes, MapPin } from 'lucide-react'
import { tahunOptions } from '../../utils/tahun'
import { fmtVol4 as fmtV, fmtInt as fmtN, fmtVol as fmtT, fmtVol as fmtKB, fmtTgl } from '../../utils/fmt'
import { useTpk, namaTpk, pTgl, FilterTanggal, JENIS_META, BULAN_NAMA, Kpi, Loading, type Rentang } from './kerangka'
import type { Rec } from '../../types/data'

export default function TabRekap() {
  const { tpk, daftar } = useTpk()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [rentang, setRentang] = useState<Rentang>({ dari: '', ke: '' })
  const pakaiRentang = Boolean(rentang.dari || rentang.ke)
  // Tanpa pilihan TPK di portal, rekap ditampilkan terpisah untuk setiap TPK.
  const tpkList = tpk ? [tpk] : daftar.map(t => t.kode_tpk)

  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto" value={bulan} disabled={pakaiRentang}
            onChange={e => setBulan(Number(e.target.value))}>
            {BULAN_NAMA.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
          </select>
          <select className="input w-auto" value={tahun} disabled={pakaiRentang}
            onChange={e => setTahun(Number(e.target.value))}>
            {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <span className="text-xs" style={{ color: 'var(--c-text3)' }}>
            {pakaiRentang
              ? 'memakai rentang tanggal di bawah; pilihan bulan dinonaktifkan'
              : 'angka stok kumulatif s.d akhir bulan terpilih'}
          </span>
        </div>
        <FilterTanggal nilai={rentang} onUbah={setRentang} label="Atau rentang tanggal" />
      </div>
      {tpkList.map(kode => (
        <RekapTpk key={kode + tahun + bulan + (rentang.dari || '') + (rentang.ke || '')}
          kode={kode} tahun={tahun} bulan={bulan} rentang={rentang}
          nama={namaTpk(daftar, kode)} />
      ))}
    </div>
  )
}

function RekapTpk({ kode, nama, tahun, bulan, rentang = {} }: {
  kode: string
  nama: string
  tahun: number
  bulan: number
  rentang?: Rentang
}) {
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get('/industri/rekap', { params: pTgl(rentang, { tpk: kode, tahun, bulan }) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat rekap ' + nama))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kode, tahun, bulan, rentang.dari, rentang.ke])

  const rentangAktif = Boolean(rentang.dari || rentang.ke)
  // s.d lalu + ini = s.d ini (sejak 1 Januari), sama dengan Rekap Bulanan aplikasi utama
  const judulIni = rentangAktif ? 'Periode Ini' : `Bulan Ini (${BULAN_NAMA[bulan]})`
  const judulLalu = rentangAktif ? 'Sebelum Periode' : 'Bulan Lalu'
  const kelLabel = (k: string) => k === 'Meranti' ? 'Meranti' : k === 'RC' ? 'Rimba Campuran' : k
  const totBahan = (d?.stok_bahan_baku || []).reduce((a: number, r: Rec) => a + (r.stok || 0), 0)
  const totProd = (d?.stok_produk || []).reduce((a: number, r: Rec) => a + (r.stok || 0), 0)

  return (
    <div className="space-y-4 rounded-xl p-3" style={{ border: '2px solid var(--c-border)' }}>
      <div className="flex flex-wrap items-center gap-2 font-bold" style={{ color: 'var(--c-accent)' }}>
        <MapPin size={16} /> {nama}
        {d?.periode && (
          <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>
            · periode {fmtTgl(d.periode.dari)} s.d {fmtTgl(d.periode.sampai)} · kumulatif sejak {fmtTgl(d.periode.awal_tahun)}
          </span>
        )}
      </div>
      {loading && !d ? <Loading /> : (
        <>
          <div className="kpi-sel">
            <Kpi label="Stok Bahan Baku" value={`${fmtKB(totBahan)} m³`} icon={Package} color="var(--c-accent)" />
            <Kpi label="Stok Produk Olahan" value={`${fmtV(totProd)} m³`} icon={Boxes} color="var(--t-teal-kuat)" />
          </div>

          {/* Stok bahan baku per kelompok */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-bold" style={{ color: 'var(--c-text)' }}>Stok Bahan Baku per Kelompok Jenis</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Kayu Masuk (m³)</th><th className="num">Dipakai Produksi (m³)</th><th className="num">Stok (m³)</th></tr></thead>
                <tbody>
                  {(d?.stok_bahan_baku || []).length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (d?.stok_bahan_baku || []).map((r: Rec, i: number) => (
                    <tr key={i}>
                      <td>{kelLabel(r.kelompok)}</td>
                      <td className="num font-mono">{fmtKB(r.masuk)}</td>
                      <td className="num font-mono">{fmtKB(r.dipakai)}</td>
                      <td className="num font-mono font-bold">{fmtKB(r.stok)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stok produk per jenis + kelompok */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-bold" style={{ color: 'var(--c-text)' }}>Stok Produk Olahan (per Jenis + Kelompok)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis Produksi</th><th>Kelompok</th><th className="num">Diproduksi (m³)</th><th className="num">Terjual (m³)</th><th className="num" title="Dikeluarkan lewat DKDS (sama dengan kolom lain-lain LMHHOK)">Dikirim DKDS (m³)</th><th className="num">Stok (m³)</th><th className="num">Stok Berat (ton)</th></tr></thead>
                <tbody>
                  {(d?.stok_produk || []).length === 0 ? (
                    <tr><td colSpan={7} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (d?.stok_produk || []).map((r: Rec, i: number) => (
                    <tr key={i}>
                      <td className="capitalize">{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="text-xs">{r.kelompok === '-' ? '-' : kelLabel(r.kelompok)}</td>
                      <td className="num font-mono">{fmtV(r.produksi)}</td>
                      <td className="num font-mono">{fmtV(r.terjual)}</td>
                      <td className="num font-mono">{fmtV(r.dkds)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.stok)}</td>
                      <td className="num font-mono">{r.berat_stok ? fmtT(r.berat_stok) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Produksi periode */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-bold" style={{ color: 'var(--c-text)' }}>Produksi (Volume Olahan m³)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis</th><th className="num">s.d {judulLalu}</th><th className="num">{judulIni}</th><th className="num">s.d {judulIni}</th></tr></thead>
                <tbody>
                  {(d?.produksi_periode || []).map((r: Rec, i: number) => (
                    <tr key={i}>
                      <td>{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="num font-mono">{fmtV(r.sd_bulan_lalu)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.bulan_ini)}</td>
                      <td className="num font-mono">{fmtV(r.sd_bulan_ini)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Penjualan periode */}
          <div className="card overflow-hidden">
            <div className="px-4 py-3 font-bold" style={{ color: 'var(--c-text)' }}>Penjualan Produk (Volume m³)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis</th><th className="num">s.d {judulLalu}</th><th className="num">{judulIni}</th><th className="num">s.d {judulIni}</th><th className="num">Nilai s.d {judulIni}</th></tr></thead>
                <tbody>
                  {(d?.penjualan_periode || []).map((r: Rec, i: number) => (
                    <tr key={i}>
                      <td>{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="num font-mono">{fmtV(r.sd_bulan_lalu)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.bulan_ini)}</td>
                      <td className="num font-mono">{fmtV(r.sd_bulan_ini)}</td>
                      <td className="num font-mono">{r.nilai_sd ? `Rp ${fmtN(Math.round(r.nilai_sd))}` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

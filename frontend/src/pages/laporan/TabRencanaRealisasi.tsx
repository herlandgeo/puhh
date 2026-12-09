/**
 * Rencana vs Realisasi per blok/petak (backend `lap_rencana.rs`, satu kueri).
 * Rencana = Master → Rencana Operasional (tahun dipilih) + potensi LHC; realisasi seluruh waktu.
 */
import { Fragment, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import api, { tampilGalat } from '../../utils/api'
import Spinner from '../../components/Spinner'
import { fmtVol, fmtInt, fmtNum } from '../../utils/fmt'

export interface BarisRencana {
  blok: string; petak?: string; di_rencana?: boolean
  ro_pohon: number | null; ro_vol: number | null; ro_luas: number | null
  ro_petak?: number; petak_diukur?: number; lhc_pohon?: number | null; lhc_vol?: number | null
  bln_ukur?: number | null; bln_lhp?: number | null
  ukur_btg: number | null; ukur_vol: number | null; lhp_btg: number | null; lhp_vol: number | null
  jual_vol: number | null; stok_vol: number | null
  susut_vol?: number | null; susut_ids?: string[] | null; afkir_vol?: number | null
}
interface Data { tahun_ada: number[]; blok: BarisRencana[]; petak: BarisRencana[] }

const BLN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const pct = (a: number | null | undefined, b: number | null | undefined) => (b ? `${fmtNum(((a ?? 0) / b) * 100, 1)}%` : '-')
const v = (n: number | null | undefined) => (n ? fmtVol(n) : '-')

/** Volume LHP ≥ 90 % rencana = petak dianggap selesai. */
const AMBANG_SELESAI = 0.9

/** Keterangan petak: terlambat bila bulan rencana sudah lewat tapi realisasinya belum cukup. */
export function statusPetak(p: Pick<BarisRencana, 'di_rencana' | 'bln_ukur' | 'bln_lhp' | 'ukur_btg' | 'lhp_btg' | 'lhp_vol' | 'ro_vol'>, tahun: number, kini = new Date()): string {
  if (!p.di_rencana) return 'Di luar rencana'
  const bln = tahun < kini.getFullYear() ? 13 : tahun > kini.getFullYear() ? 0 : kini.getMonth() + 1
  if (!p.ukur_btg && p.bln_ukur && p.bln_ukur < bln) return 'Terlambat ukur'
  const selesai = p.ro_vol ? (p.lhp_vol ?? 0) >= p.ro_vol * AMBANG_SELESAI : !!p.lhp_btg
  if (!selesai && p.bln_lhp && p.bln_lhp < bln) return p.ukur_btg ? 'Terlambat LHP' : 'Terlambat ukur'
  return selesai ? 'Sudah LHP' : p.lhp_btg ? 'LHP berjalan' : p.ukur_btg ? 'Sudah diukur' : 'Belum'
}
const WARNA: Record<string, string> = { 'Terlambat ukur': 'badge-red', 'Terlambat LHP': 'badge-amber', 'Sudah LHP': 'badge-teal', 'LHP berjalan': 'badge-blue', 'Sudah diukur': 'badge-blue' }

export function TabRencanaRealisasi() {
  const [tahun, setTahun] = useState(new Date().getFullYear())
  const [data, setData] = useState<Data | null>(null)
  const [memuat, setMemuat] = useState(false)
  const [buka, setBuka] = useState<string | null>(null)

  const [muatUlang, setMuatUlang] = useState(0)
  useEffect(() => {
    let batal = false // jawaban tahun lama yang datang terlambat diabaikan
    setMemuat(true)
    api.get<Data>('/laporan/rencana-realisasi', { params: { tahun }, silent: true })
      .then(r => { if (!batal) setData(r.data) }).catch(e => { if (!batal) tampilGalat(e, 'Gagal memuat rencana') })
      .finally(() => { if (!batal) setMemuat(false) })
    return () => { batal = true }
  }, [tahun, muatUlang])

  const tahunOpsi = Array.from(new Set([...(data?.tahun_ada ?? []), tahun])).sort((a, b) => b - a)

  return (
    <div className="space-y-3">
      <div className="bf flex gap-2 items-center">
        <select className="input" style={{ width: 110 }} value={tahun} onChange={e => setTahun(+e.target.value)}>
          {tahunOpsi.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button className="btn btn-secondary btn-sm" onClick={() => setMuatUlang(n => n + 1)}><RefreshCw size={13} /> Muat ulang</button>
      </div>
      <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
        Rencana dari Master → Rencana Operasional {tahun}; realisasi dihitung seluruh waktu untuk blok tersebut. Klik blok untuk melihat petak. LHP = Jual + Stok + Susut Potong + Afkir; klik ID batang untuk melacaknya.
      </div>

      {memuat && !data ? <Spinner /> : !data?.blok.length ? (
        <div className="card text-center">Belum ada data. Isi dulu Master → Rencana Operasional tahun {tahun}.</div>
      ) : (
        <div className="card overflow-x-auto" style={{ opacity: memuat ? 0.6 : 1 }}>
          <table className="tbl whitespace-nowrap">
            <thead>
              <tr><th rowSpan={2}>Blok / Petak</th><th colSpan={3}>Rencana Operasional</th><th colSpan={2}>Potensi LHC</th>
                <th colSpan={3}>Pengukuran</th><th colSpan={3}>LHP</th><th colSpan={2}>Penjualan</th><th rowSpan={2}>Stok (m³)</th><th rowSpan={2} title="Volume batang induk dikurangi volume potongannya">Susut Potong (m³)</th><th rowSpan={2}>Afkir (m³)</th><th rowSpan={2}>Keterangan</th></tr>
              <tr><th>Pohon</th><th>Volume (m³)</th><th>Luas (ha)</th><th>Pohon</th><th>Volume (m³)</th>
                <th>Batang</th><th>Volume (m³)</th><th>% Rencana</th><th>Batang</th><th>Volume (m³)</th><th>% Rencana</th>
                <th>Volume (m³)</th><th>% LHP</th></tr>
            </thead>
            <tbody>
              {data.blok.map(b => {
                const terbuka = buka === b.blok
                return (
                  <Fragment key={b.blok}>
                    <tr style={{ cursor: 'pointer', fontWeight: 600 }} onClick={() => setBuka(terbuka ? null : b.blok)}>
                      <td>{terbuka ? <ChevronDown size={13} className="inline" /> : <ChevronRight size={13} className="inline" />} {b.blok}</td>
                      <td className="num">{fmtInt(b.ro_pohon)}</td><td className="num">{v(b.ro_vol)}</td><td className="num">{v(b.ro_luas)}</td>
                      <td className="num">{fmtInt(b.lhc_pohon)}</td><td className="num">{v(b.lhc_vol)}</td>
                      <td className="num">{fmtInt(b.ukur_btg)}</td><td className="num">{v(b.ukur_vol)}</td><td className="num">{pct(b.ukur_vol, b.ro_vol)}</td>
                      <td className="num">{fmtInt(b.lhp_btg)}</td><td className="num">{v(b.lhp_vol)}</td><td className="num">{pct(b.lhp_vol, b.ro_vol)}</td>
                      <td className="num">{v(b.jual_vol)}</td><td className="num">{pct(b.jual_vol, b.lhp_vol)}</td>
                      <td className="num">{v(b.stok_vol)}</td>
                      <td className="num">{v(b.susut_vol)}</td><td className="num">{v(b.afkir_vol)}</td>
                      <td>{b.petak_diukur} dari {b.ro_petak} petak rencana sudah diukur</td>
                    </tr>
                    {terbuka && data.petak.filter(p => p.blok === b.blok).map(p => {
                      const st = statusPetak(p, tahun)
                      return (
                        <tr key={p.petak}>
                          <td style={{ paddingLeft: 28 }}>{p.petak || '(tanpa petak)'}
                            {p.bln_ukur ? <span className="text-xs" style={{ color: 'var(--c-text2)' }}> · ukur {BLN[p.bln_ukur]}, LHP {BLN[p.bln_lhp ?? 0] || '-'}</span> : null}</td>
                          <td className="num">{fmtInt(p.ro_pohon)}</td><td className="num">{v(p.ro_vol)}</td><td className="num">{v(p.ro_luas)}</td>
                          <td /><td />
                          <td className="num">{fmtInt(p.ukur_btg)}</td><td className="num">{v(p.ukur_vol)}</td><td className="num">{pct(p.ukur_vol, p.ro_vol)}</td>
                          <td className="num">{fmtInt(p.lhp_btg)}</td><td className="num">{v(p.lhp_vol)}</td><td className="num">{pct(p.lhp_vol, p.ro_vol)}</td>
                          <td className="num">{v(p.jual_vol)}</td><td className="num">{pct(p.jual_vol, p.lhp_vol)}</td>
                          <td className="num">{v(p.stok_vol)}</td>
                          <td className="num">{v(p.susut_vol)}
                            {p.susut_ids?.map(id => <Link key={id} to={`/lacak-kayu?q=${encodeURIComponent(id)}`} className="ml-1 text-xs hover:underline" style={{ color: 'var(--c-accent)' }}>{id}</Link>)}</td>
                          <td className="num">{v(p.afkir_vol)}</td>
                          <td><span className={`badge ${WARNA[st] ?? ''}`}>{st}</span></td>
                        </tr>
                      )
                    })}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

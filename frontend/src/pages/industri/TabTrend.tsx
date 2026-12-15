/**
 * Portal Industri - tab Trend: kayu masuk, diolah, dan dijual pada satu sumbu bulan.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts'
import { fmtVol as fmtT, fmtVol4 as fmtV, fmtRp, fmtInt } from '../../utils/fmt'
import { tahunOptions } from '../../utils/tahun'
import { useTpk, pTpk, Loading, JENIS_META } from './kerangka'
import type { Rec } from '../../types/data'

// Tiga kegiatan pada satu sumbu bulan supaya alurnya terbaca berurutan:
// bahan baku masuk -> diolah -> produknya dijual.
const SERI_TREND = [
  { key: 'masuk',    nama: 'Kayu Masuk',       warna: '#2D6A9F',              fmt: fmtT },
  { key: 'produksi', nama: 'Hasil Produksi',   warna: 'var(--t-teal-kuat)',   fmt: fmtV },
  { key: 'jual',     nama: 'Penjualan Olahan', warna: 'var(--t-oranye-tx2)',  fmt: fmtV },
]
const FMT_SERI: Record<string, (n: number) => string> = Object.fromEntries(SERI_TREND.map(s => [s.key, s.fmt]))

export default function TabTrend() {
  const { tpk } = useTpk()
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [seri, setSeri] = useState(() => SERI_TREND.map(s => s.key))
  const [tahun, setTahun] = useState(String(new Date().getFullYear()))
  const [jenis, setJenis] = useState('')

  useEffect(() => {
    setLoading(true)
    api.get('/industri/trend', { params: { ...pTpk(tpk), tahun: tahun || undefined, jenis: jenis || undefined } })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat trend'))
      .finally(() => setLoading(false))
  }, [tahun, jenis]) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti (key di IndustriPortal)

  const saring = (
    <div className="card p-3 flex flex-wrap items-center gap-2">
      <select className="input w-auto" value={tahun} onChange={e => setTahun(e.target.value)} aria-label="Tahun">
        <option value="">Semua tahun</option>
        {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
      </select>
      <select className="input w-auto" value={jenis} onChange={e => setJenis(e.target.value)} aria-label="Jenis produksi">
        <option value="">Semua jenis produksi</option>
        {Object.entries(JENIS_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
      </select>
      {jenis && <span className="text-xs" style={{ color: 'var(--c-text3)' }}>Kayu masuk tidak dipisah per jenis produksi (tetap seluruh kayu masuk).</span>}
    </div>
  )
  if (loading && !d) return <div className="space-y-4">{saring}<Loading /></div>
  const data = (d || []).map((r: Rec) => ({ ...r, label: r.bulan }))
  const jml = (k: string) => data.reduce((a: number, r: Rec) => a + (Number(r[k]) || 0), 0)
  const nilai = jml('jual_nilai')
  const toggle = (k: string) => setSeri(v => v.includes(k) ? v.filter(x => x !== k) : [...v, k])

  // Rendemen: hasil produksi dibanding bahan baku yang DIPAKAI produksi (bukan kayu masuk)
  const rendemen = jml('bahan') ? jml('produksi') / jml('bahan') * 100 : null

  return (
    <div className="space-y-4" style={{ opacity: loading ? .6 : 1 }}>
      {saring}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {SERI_TREND.map(s => (
          <div key={s.key} className="card p-3">
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>{s.nama}</div>
            <div className="font-mono font-bold text-lg mt-1" style={{ color: s.warna }}>
              {s.fmt(jml(s.key))} m³
            </div>
          </div>
        ))}
        <div className="card p-3">
          <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Rendemen</div>
          <div className="font-mono font-bold text-lg mt-1" style={{ color: 'var(--c-text)' }}>
            {rendemen == null ? '-' : `${fmtT(rendemen)}%`}
          </div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
            hasil ÷ bahan baku dipakai ({fmtT(jml('bahan'))} m³)
          </div>
        </div>
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
            Trend Kayu Masuk, Produksi & Penjualan per Bulan
          </div>
          <div className="flex gap-2">
            {SERI_TREND.map(s => (
              <button key={s.key} onClick={() => toggle(s.key)}
                className="badge text-xs" style={{
                  cursor: 'pointer',
                  background: seri.includes(s.key) ? s.warna : 'transparent',
                  color: seri.includes(s.key) ? '#fff' : 'var(--c-text2)',
                  border: `1px solid ${s.warna}`,
                }}>
                {s.nama}
              </button>
            ))}
          </div>
        </div>

        {data.length === 0 ? (
          <div className="text-center py-10 text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada data</div>
        ) : (
          <ResponsiveContainer width="100%" height={340}>
            <ComposedChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--c-border)" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} unit=" m³" width={70} />
              <Tooltip
                formatter={(v, n, it) => [`${(FMT_SERI[String(it.dataKey)] ?? fmtV)(v as number)} m³`, n]}
                labelFormatter={l => `Bulan ${l}`} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {seri.includes('masuk') && (
                <Bar dataKey="masuk" name="Kayu Masuk" fill="#2D6A9F" radius={[4, 4, 0, 0]} />
              )}
              {seri.includes('produksi') && (
                <Bar dataKey="produksi" name="Hasil Produksi" fill="var(--t-teal-kuat)" radius={[4, 4, 0, 0]} />
              )}
              {seri.includes('jual') && (
                <Line type="monotone" dataKey="jual" name="Penjualan Olahan"
                  stroke="var(--t-oranye-tx2)" strokeWidth={2.2} dot={{ r: 3 }} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm"
          style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
          Rincian per Bulan
          {nilai > 0 && (
            <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>
              {' · '}nilai penjualan {fmtRp(nilai)}
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>Bulan</th>
              <th className="num">Kayu Masuk (m³)</th>
              <th className="num">SKSHHK</th>
              <th className="num">Bahan Baku Dipakai (m³)</th>
              <th className="num">Hasil Produksi (m³)</th>
              <th className="num">Rendemen</th>
              <th className="num">Kali Produksi</th>
              <th className="num">Penjualan Olahan (m³)</th>
              <th className="num">Nilai (Rp)</th>
            </tr></thead>
            <tbody>
              {data.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-8" style={{ color: 'var(--c-text2)' }}>
                  Belum ada data
                </td></tr>
              ) : data.map((r: Rec) => (
                <tr key={r.bulan}>
                  <td className="font-mono text-xs font-semibold">{r.bulan}</td>
                  <td className="num font-mono">{r.masuk ? fmtT(r.masuk) : '-'}</td>
                  <td className="num font-mono">{r.skshhk || '-'}</td>
                  <td className="num font-mono">{r.bahan ? fmtT(r.bahan) : '-'}</td>
                  <td className="num font-mono" style={{ color: 'var(--t-teal-kuat)' }}>
                    {r.produksi ? fmtV(r.produksi) : '-'}
                  </td>
                  <td className="num font-mono">{r.bahan ? `${fmtT(r.produksi / r.bahan * 100)}%` : '-'}</td>
                  <td className="num font-mono">{r.produksi_kali || '-'}</td>
                  <td className="num font-mono" style={{ color: 'var(--t-oranye-tx2)' }}>
                    {r.jual ? fmtV(r.jual) : '-'}
                  </td>
                  <td className="num font-mono">
                    {r.jual_nilai ? fmtInt(r.jual_nilai) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

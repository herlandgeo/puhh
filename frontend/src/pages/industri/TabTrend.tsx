/**
 * Portal Industri - tab Trend: kayu masuk, diolah, dan dijual pada satu sumbu bulan.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts'
import { fmtVol as fmtT, fmtRp, fmtInt } from '../../utils/fmt'
import { useTpk, pTpk, Loading } from './kerangka'
import type { Rec } from '../../types/data'

// Tiga kegiatan pada satu sumbu bulan supaya alurnya terbaca berurutan:
// bahan baku masuk -> diolah -> produknya dijual.
const SERI_TREND = [
  { key: 'masuk',    nama: 'Kayu Masuk',       warna: '#2D6A9F' },
  { key: 'produksi', nama: 'Hasil Produksi',   warna: 'var(--t-teal-kuat)' },
  { key: 'jual',     nama: 'Penjualan Olahan', warna: 'var(--t-oranye-tx2)' },
]

export default function TabTrend() {
  const { tpk } = useTpk()
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  const [seri, setSeri] = useState(() => SERI_TREND.map(s => s.key))

  useEffect(() => {
    api.get('/industri/trend', { params: pTpk(tpk) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat trend'))
      .finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti (key di IndustriPortal)

  if (loading) return <Loading />
  const data = (d || []).map((r: Rec) => ({ ...r, label: r.bulan }))
  const jml = (k: string) => data.reduce((a: number, r: Rec) => a + (Number(r[k]) || 0), 0)
  const nilai = jml('jual_nilai')
  const toggle = (k: string) => setSeri(v => v.includes(k) ? v.filter(x => x !== k) : [...v, k])

  // Rendemen keseluruhan: hasil produksi dibanding bahan baku yang masuk.
  const rendemen = jml('masuk') ? jml('produksi') / jml('masuk') * 100 : null

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {SERI_TREND.map(s => (
          <div key={s.key} className="card p-3">
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>{s.nama}</div>
            <div className="font-mono font-bold text-lg mt-1" style={{ color: s.warna }}>
              {fmtT(jml(s.key))} m³
            </div>
          </div>
        ))}
        <div className="card p-3">
          <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Rendemen</div>
          <div className="font-mono font-bold text-lg mt-1" style={{ color: 'var(--c-text)' }}>
            {rendemen == null ? '-' : `${fmtT(rendemen)}%`}
          </div>
          <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
            hasil ÷ bahan baku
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
                formatter={(v, n) => [`${fmtT(v as number)} m³`, n]}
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
              <th className="num">Hasil Produksi (m³)</th>
              <th className="num">Kali Produksi</th>
              <th className="num">Penjualan Olahan (m³)</th>
              <th className="num">Nilai (Rp)</th>
            </tr></thead>
            <tbody>
              {data.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-8" style={{ color: 'var(--c-text2)' }}>
                  Belum ada data
                </td></tr>
              ) : data.map((r: Rec) => (
                <tr key={r.bulan}>
                  <td className="font-mono text-xs font-semibold">{r.bulan}</td>
                  <td className="num font-mono">{r.masuk ? fmtT(r.masuk) : '-'}</td>
                  <td className="num font-mono">{r.skshhk || '-'}</td>
                  <td className="num font-mono" style={{ color: 'var(--t-teal-kuat)' }}>
                    {r.produksi ? fmtT(r.produksi) : '-'}
                  </td>
                  <td className="num font-mono">{r.produksi_kali || '-'}</td>
                  <td className="num font-mono" style={{ color: 'var(--t-oranye-tx2)' }}>
                    {r.jual ? fmtT(r.jual) : '-'}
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

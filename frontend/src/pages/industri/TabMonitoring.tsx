/**
 * Portal Industri - tab Monitoring: ringkasan bahan baku, produksi, penjualan.
 */
import { useState, useEffect, type CSSProperties } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { Package, Layers, TrendingUp, FileText, Hammer, Boxes, Warehouse, ShoppingCart } from 'lucide-react'
import { fmtVol4 as fmtV, fmtVol as fmtKB, fmtInt as fmtN, fmtVol as fmtT, fmtTglSlash } from '../../utils/fmt'
import { useTpk, namaTpk, pTpk, JENIS_META, BULAN_NAMA, Kpi, Loading } from './kerangka'
import type { Rec } from '../../types/data'

export default function TabMonitoring() {
  const { tpk, daftar } = useTpk()
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.get('/industri/summary', { params: pTpk(tpk) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat monitoring'))
      .finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- tab dipasang ulang saat TPK berganti (key di IndustriPortal)

  if (loading) return <Loading />
  if (!d) return null
  const s = d.summary || {}
  const prod = d.produksi || {}, jual = d.penjualan || {}
  const namaBulan = BULAN_NAMA[d.bulan || new Date().getMonth() + 1]
  const rp = (n: number) => (n ? `Rp ${fmtN(Math.round(n))}` : 'Rp 0')

  return (
    <div className="space-y-4">
      {/* Stok & produksi */}
      <div className="kpi-sel">
        <Kpi label="Stok Bahan Baku" value={`${fmtKB(d.stok_bahan_baku)} m³`} icon={Package}
          color="var(--c-accent)" sub="kayu bulat siap olah" />
        <Kpi label="Stok Produk Olahan" value={`${fmtV(d.stok_produk)} m³`} icon={Boxes}
          color="var(--t-teal-kuat)" sub="siap jual, termasuk saldo awal" />
        <Kpi label="Produksi Bulan Ini" value={`${fmtV(prod.bulan_ini)} m³`} icon={Hammer}
          color="var(--t-oranye-tx2)" sub={namaBulan} />
        <Kpi label="Total Produksi" value={`${fmtV(prod.total)} m³`} icon={Layers}
          color="var(--t-ungu-kuat)" sub={prod.rendemen != null ? `rendemen ${fmtT(prod.rendemen)}%` : 'rendemen -'} />
      </div>

      {/* Penjualan & kayu masuk */}
      <div className="kpi-sel">
        <Kpi label="Penjualan Bulan Ini" value={`${fmtV(jual.bulan_ini)} m³`} icon={ShoppingCart}
          color="var(--c-danger)" sub={namaBulan} />
        <Kpi label="Nilai Penjualan" value={rp(jual.total_nilai)} icon={TrendingUp}
          color="#059669" sub={`total ${fmtV(jual.total_volume)} m³`} />
        <Kpi label="Total Kayu Masuk" value={`${fmtKB(s.total_volume)} m³`} icon={Warehouse}
          color="var(--c-blue)" sub={`${fmtN(s.total_batang)} batang`} />
        <Kpi label="Dokumen SKSHHK" value={fmtN(s.total_skshhk)} icon={FileText}
          color="var(--t-sky-tx)" sub={s.tanggal_terakhir ? `terakhir ${fmtTglSlash(s.tanggal_terakhir)}` : '-'} />
      </div>

      <MonitoringPerTpk tpkList={tpk ? [tpk] : daftar.map(t => t.kode_tpk)} />

      <div className="card p-4">
        <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>
          Kayu Masuk per Kelompok Jenis{tpk ? ` · ${namaTpk(daftar, tpk)}` : ''}
        </div>
        <table className="tbl">
          <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
          <tbody>
            {(d.per_jenis || []).length === 0 ? (
              <tr><td colSpan={3} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada kayu masuk</td></tr>
            ) : (d.per_jenis || []).map((r: Rec, i: number) => (
              <tr key={i}>
                <td>{r.kelompok === 'Meranti'
                  ? <span className="badge badge-teal">Meranti</span>
                  : <span className="badge badge-blue">{r.kelompok === 'RC' ? 'Rimba Campuran' : r.kelompok}</span>}</td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono font-bold">{fmtKB(r.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Cara lama (server sebelum /industri/monitoring-tpk): 4 panggilan per TPK.
function monitoringLama(tpkList: string[]): Promise<Rec[]> {
  return Promise.all(tpkList.map(async (kode: string) => {
    const p = { params: { tpk: kode } }
    const [sm, pr, pj, dk] = await Promise.all([
      api.get('/industri/summary', p),
      api.get('/industri/produksi/ringkasan', p),
      api.get('/industri/penjualan-olahan/ringkasan', p),
      api.get('/industri/dkds/stok', p),
    ])
    return { kode, summary: sm.data, produksi: pr.data, jual: pj.data, dkds: dk.data }
  }))
}

// Monitoring dipisah per TPK, lalu per jenis produksi di dalamnya.
function MonitoringPerTpk({ tpkList }: { tpkList: string[] }) {
  const { daftar } = useTpk()
  const [data, setData] = useState<Rec | null>(null)

  useEffect(() => {
    if (!tpkList.length) return
    // satu panggilan untuk semua TPK (basis data jauh: dulu 4 panggilan per TPK);
    // server lama tanpa endpoint ini (404) → cara lama
    api.get('/industri/monitoring-tpk', { params: { tpk: tpkList.join(',') }, silent: true })
      .then(r => r.data, e => (e.response?.status === 404 ? monitoringLama(tpkList) : Promise.reject(e)))
      .then(setData)
      .catch(() => toast.error('Gagal memuat monitoring per TPK'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tpkList.join(',')])

  if (!data) return <Loading />
  const th: CSSProperties = { textAlign: 'right' }
  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 font-bold text-sm"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text)' }}>
        Monitoring per TPK &amp; Jenis Produksi
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr>
            <th>TPK</th><th>Jenis Produksi</th>
            <th style={th}>Saldo Awal (m³)</th><th style={th}>Produksi (m³)</th>
            <th style={th}>Terjual (m³)</th><th style={th}>Stok Siap Jual (m³)</th>
            <th style={th}>Dikirim DKDS → Sisa (m³)</th><th style={th}>Rendemen</th>
          </tr></thead>
          <tbody>
            {data.map((t: Rec) => {
              const jenisAda = Object.keys(JENIS_META).filter(j => {
                const r = t.produksi?.[j] || {}
                return (r.saldo_awal || r.volume_olahan || r.stok || t.jual?.[j]?.volume)
              })
              return [
                <tr key={t.kode} style={{ background: 'var(--c-surface2)' }}>
                  <td colSpan={8} className="text-xs">
                    <b style={{ color: 'var(--c-text)' }}>{namaTpk(daftar, t.kode)}</b>
                    <span style={{ color: 'var(--c-text2)' }}>
                      {' · '}stok bahan baku <b className="font-mono">{fmtKB(t.summary?.stok_bahan_baku)} m³</b>
                      {' · '}kayu masuk {fmtKB(t.summary?.summary?.total_volume)} m³
                      {' · '}stok produk <b className="font-mono">{fmtV(t.summary?.stok_produk)} m³</b>
                    </span>
                  </td>
                </tr>,
                ...(jenisAda.length === 0
                  ? [<tr key={t.kode + '-kosong'}><td></td>
                      <td colSpan={7} className="text-xs" style={{ color: 'var(--c-text3)' }}>Belum ada produk olahan di TPK ini</td></tr>]
                  : jenisAda.map(j => {
                      const r = t.produksi?.[j] || {}
                      const jl = t.jual?.[j] || {}
                      const dk = t.dkds?.[j]
                      return (
                        <tr key={t.kode + j}>
                          <td></td>
                          <td style={{ color: JENIS_META[j].color, fontWeight: 600 }}>{JENIS_META[j].label}</td>
                          <td className="num font-mono" style={{ color: 'var(--t-sky-tx)' }}>{r.saldo_awal ? fmtV(r.saldo_awal) : '-'}</td>
                          <td className="num font-mono">{r.volume_olahan ? fmtV(r.volume_olahan) : '-'}</td>
                          <td className="num font-mono">{jl.volume ? fmtV(jl.volume) : '-'}</td>
                          <td className="num font-mono font-bold">{fmtV(r.stok)}</td>
                          <td className="num font-mono">{dk ? fmtV(dk.total) : '-'}</td>
                          <td className="num font-mono">{r.rendemen != null ? `${fmtT(r.rendemen)}%` : '-'}</td>
                        </tr>
                      )
                    })),
              ]
            })}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-2 text-xs" style={{ color: 'var(--c-text3)', borderTop: '1px solid var(--c-border)' }}>
        Stok siap jual = saldo awal + produksi − terjual. Kolom DKDS menunjukkan sisa setelah
        dikurangi pengiriman DKDS (saldo awal + produksi − DKDS).
      </div>
    </div>
  )
}

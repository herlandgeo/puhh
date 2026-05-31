import { useState, useEffect } from 'react'
import { useAuth } from '../hooks/useAuth.jsx'
import api from '../utils/api'
import toast from 'react-hot-toast'
import {
  LogOut, Factory, Package, Layers, FileSpreadsheet, Download,
  RefreshCw, TrendingUp, FileText,
} from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'

const fmtV = n => (n == null ? '—' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 4, maximumFractionDigits: 4 }))
const fmtN = n => (n == null ? '—' : Number(n).toLocaleString('id-ID'))

export default function IndustriPortal() {
  const { user, logout } = useAuth()
  const [tab, setTab] = useState('ringkasan')

  return (
    <div className="min-h-screen" style={{ background: 'var(--c-bg)' }}>
      {/* Header */}
      <header className="flex items-center justify-between px-5 py-3"
        style={{ background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)' }}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{ background: 'var(--c-accent)', color: '#fff' }}>
            <Factory size={20} />
          </div>
          <div>
            <div className="font-display font-bold text-sm" style={{ color: 'var(--c-text)' }}>
              Portal Industri
            </div>
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
              {user?.nama || 'IUI PT. ITCI Kartika Utama'}
            </div>
          </div>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={logout}>
          <LogOut size={14} /> Keluar
        </button>
      </header>

      {/* Tabs */}
      <div className="flex gap-1 p-1 mx-4 mt-4 rounded-xl w-fit"
        style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
        {[
          ['ringkasan', 'Ringkasan', Layers],
          ['kayu', 'Kayu Masuk', Package],
          ['trend', 'Trend', TrendingUp],
        ].map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all flex items-center gap-1.5"
            style={{
              background: tab === key ? 'var(--c-surface)' : 'transparent',
              color: tab === key ? 'var(--c-accent)' : 'var(--c-text2)',
              boxShadow: tab === key ? 'var(--shadow-sm)' : 'none',
            }}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      <main className="p-4 space-y-4">
        {tab === 'ringkasan' && <TabRingkasan />}
        {tab === 'kayu' && <TabKayuMasuk />}
        {tab === 'trend' && <TabTrend />}
      </main>
    </div>
  )
}

function TabRingkasan() {
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.get('/industri/summary')
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat ringkasan'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Loading />
  if (!d) return null
  const s = d.summary || {}

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Total Volume Masuk" value={`${fmtV(s.total_volume)} m³`} icon={Layers} color="var(--c-accent)" />
        <Kpi label="Total Batang" value={fmtN(s.total_batang)} icon={Package} color="#0d9488" />
        <Kpi label="Jumlah SKSHHK" value={fmtN(s.total_skshhk)} icon={FileText} color="#7c3aed" />
        <Kpi label="Penerimaan Terakhir" value={s.tanggal_terakhir ? new Date(s.tanggal_terakhir).toLocaleDateString('id-ID') : '—'} icon={TrendingUp} color="#2563eb" />
      </div>

      <div className="card p-4">
        <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Volume per Kelompok Jenis</div>
        <table className="tbl">
          <thead><tr><th>Kelompok</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
          <tbody>
            {(d.per_jenis || []).map((r, i) => (
              <tr key={i}>
                <td>{r.kelompok === 'Meranti'
                  ? <span className="badge badge-teal">Meranti</span>
                  : <span className="badge badge-blue">{r.kelompok === 'RC' ? 'Rimba Campuran' : r.kelompok}</span>}</td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TabKayuMasuk() {
  const [d, setD] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [dl, setDl] = useState(null)

  const load = (p = page) => {
    setLoading(true)
    api.get('/industri/penjualan', { params: { page: p, per_page: 50 } })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat data'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(page) }, [page])

  const download = async (no) => {
    setDl(no)
    try {
      const res = await api.get(`/industri/skshhk/${encodeURIComponent(no)}/download`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `DKB_${no.replace(/[/\\]/g, '_')}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch {
      toast.error('Gagal mengunduh dokumen')
    } finally { setDl(null) }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination || {}

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
          Kayu Masuk per SKSHHK <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>· {fmtN(pg.total)} dokumen</span>
        </span>
        <span className="text-xs" style={{ color: 'var(--c-text3)' }}>Hal {pg.page}/{pg.total_pages}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>No. SKSHHK</th><th>No. DKB</th><th>Tanggal</th>
              <th className="num">Batang</th><th className="num">Volume (m³)</th><th>Dokumen</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                <Package size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
                Belum ada kayu masuk
              </td></tr>
            ) : rows.map((r, i) => (
              <tr key={i}>
                <td className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>{r.no_skshhk}</td>
                <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{r.no_dkb || '—'}</td>
                <td className="text-xs">{r.tanggal_skshhk ? new Date(r.tanggal_skshhk).toLocaleDateString('id-ID') : '—'}</td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                <td>
                  <button className="btn btn-secondary btn-sm" disabled={dl === r.no_skshhk}
                    onClick={() => download(r.no_skshhk)}>
                    {dl === r.no_skshhk
                      ? <RefreshCw size={13} className="animate-spin" />
                      : <><FileSpreadsheet size={13} /> <Download size={12} /></>}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pg.total_pages > 1 && (
        <div className="flex items-center justify-center gap-2 p-3" style={{ borderTop: '1px solid var(--c-border)' }}>
          <button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Sebelumnya</button>
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>{page} / {pg.total_pages}</span>
          <button className="btn btn-secondary btn-sm" disabled={page >= pg.total_pages} onClick={() => setPage(p => p + 1)}>Berikutnya</button>
        </div>
      )}
    </div>
  )
}

function TabTrend() {
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.get('/industri/trend')
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat trend'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Loading />
  const data = (d || []).map(r => ({ ...r, label: r.bulan }))

  return (
    <div className="card p-4">
      <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Trend Volume Kayu Masuk per Bulan</div>
      {data.length === 0 ? (
        <div className="text-center py-10 text-sm" style={{ color: 'var(--c-text2)' }}>Belum ada data</div>
      ) : (
        <ResponsiveContainer width="100%" height={320}>
          <BarChart data={data} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--c-border)" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => [`${fmtV(v)} m³`, 'Volume']} />
            <Bar dataKey="volume" fill="#2D6A9F" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function Kpi({ label, value, icon: Icon, color }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{label}</div>
        <Icon size={16} style={{ color }} />
      </div>
      <div className="font-bold font-mono text-xl mt-1" style={{ color }}>{value}</div>
    </div>
  )
}

function Loading() {
  return (
    <div className="card p-8 text-center">
      <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
      <div className="text-sm" style={{ color: 'var(--c-text2)' }}>Memuat…</div>
    </div>
  )
}

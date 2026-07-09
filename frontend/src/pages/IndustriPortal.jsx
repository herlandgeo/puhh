import { useState, useEffect } from 'react'
import { useAuth } from '../hooks/useAuth.jsx'
import api from '../utils/api'
import toast from 'react-hot-toast'
import {
  LogOut, Factory, Package, Layers, FileSpreadsheet, Download,
  RefreshCw, TrendingUp, FileText, Hammer, Plus, Trash2, Save, Boxes, Scissors,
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
          ['produksi', 'Produksi', Hammer],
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
        {tab === 'produksi' && <TabProduksi />}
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

// ─── Produksi Kayu Olahan ───────────────────────────────────────────────────
const JENIS_META = {
  gergajian: { label: 'Kayu Gergajian', icon: Hammer,   color: '#b45309', desc: 'Kayu bulat digergaji jadi papan/balok' },
  chipper:   { label: 'Chipper',        icon: Boxes,    color: '#0d9488', desc: 'Kayu diproses mesin chipper jadi serpih' },
  serpih:    { label: 'Serpih Kayu',    icon: Scissors, color: '#7c3aed', desc: 'Produksi serpih kayu' },
}
const fmtT = n => (n == null ? '—' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

function TabProduksi() {
  const [jenis, setJenis] = useState('gergajian')
  const [ringkasan, setRingkasan] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    api.get('/industri/produksi/ringkasan').then(r => setRingkasan(r.data)).catch(() => {})
  }, [refreshKey])

  const onChanged = () => setRefreshKey(k => k + 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.entries(JENIS_META).map(([key, m]) => {
          const r = ringkasan?.[key] || {}
          const Icon = m.icon
          const active = jenis === key
          return (
            <button key={key} onClick={() => setJenis(key)}
              className="card p-4 text-left transition-all"
              style={{ borderColor: active ? m.color : 'var(--c-border)', borderWidth: active ? 2 : 1 }}>
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{m.label}</div>
                <Icon size={16} style={{ color: m.color }} />
              </div>
              <div className="font-bold font-mono text-lg mt-1" style={{ color: m.color }}>{fmtV(r.volume_olahan)} m³</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
                {fmtN(r.batch || 0)} batch · rendemen {r.rendemen != null ? `${r.rendemen}%` : '—'}
                {key !== 'gergajian' && r.berat_ton ? ` · ${fmtT(r.berat_ton)} ton` : ''}
              </div>
            </button>
          )
        })}
      </div>

      <ProduksiForm jenis={jenis} onSaved={onChanged} />
      <ProduksiList jenis={jenis} refreshKey={refreshKey} onChanged={onChanged} />
    </div>
  )
}

function ProduksiForm({ jenis, onSaved }) {
  const m = JENIS_META[jenis]
  const today = new Date().toISOString().slice(0, 10)
  const blank = () => ({
    tanggal: today, no_skshhk: '', bahan_baku_m3: '', jenis_kayu: '',
    tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '',
    volume_olahan_m3: '', berat_ton: '', keterangan: '',
  })
  const [f, setF] = useState(blank)
  const [skshhk, setSkshhk] = useState([])
  const [saving, setSaving] = useState(false)

  useEffect(() => { api.get('/industri/kayu-masuk-list').then(r => setSkshhk(r.data)).catch(() => {}) }, [])
  useEffect(() => { setF(blank()) }, [jenis])  // reset saat ganti jenis produksi

  const set = (k, v) => setF(s => ({ ...s, [k]: v }))
  const pickSkshhk = (no) => {
    const s = skshhk.find(x => x.no_skshhk === no)
    setF(prev => ({ ...prev, no_skshhk: no, bahan_baku_m3: s ? String(s.volume) : prev.bahan_baku_m3 }))
  }

  // Live compute volume olahan & rendemen (mirror logika backend).
  const volGerg = (Number(f.tebal_cm) / 100) * (Number(f.lebar_cm) / 100) * Number(f.panjang_m) * Number(f.jumlah_keping)
  const volOlahan = jenis === 'gergajian'
    ? (isFinite(volGerg) && volGerg > 0 ? volGerg : (Number(f.volume_olahan_m3) || 0))
    : (Number(f.volume_olahan_m3) || 0)
  const bahan = Number(f.bahan_baku_m3) || 0
  const rendemen = bahan > 0 ? (volOlahan / bahan * 100) : null

  const save = async () => {
    if (!f.tanggal) return toast.error('Tanggal wajib diisi')
    if (bahan <= 0) return toast.error('Bahan baku (m³) wajib > 0')
    if (volOlahan <= 0) return toast.error('Volume olahan wajib > 0')
    setSaving(true)
    try {
      await api.post('/industri/produksi', { ...f, jenis_produksi: jenis })
      toast.success(`Produksi ${m.label} tersimpan`)
      setF(blank()); onSaved()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }

  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <m.icon size={16} style={{ color: m.color }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Input Produksi {m.label}</span>
        <span className="text-xs" style={{ color: 'var(--c-text3)' }}>· {m.desc}</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label style={lbl}>Tanggal *</label>
          <input type="date" className="input" value={f.tanggal} onChange={e => set('tanggal', e.target.value)} />
        </div>
        <div className="col-span-2">
          <label style={lbl}>Bahan Baku — SKSHHK Kayu Masuk</label>
          <select className="input" value={f.no_skshhk} onChange={e => pickSkshhk(e.target.value)}>
            <option value="">— Pilih SKSHHK (opsional) —</option>
            {skshhk.map(s => (
              <option key={s.no_skshhk} value={s.no_skshhk}>
                {s.no_skshhk} · {fmtV(s.volume)} m³
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={lbl}>Bahan Baku (m³) *</label>
          <input type="number" step="0.0001" className="input font-mono" value={f.bahan_baku_m3}
            onChange={e => set('bahan_baku_m3', e.target.value)} placeholder="0" />
        </div>
      </div>

      {jenis === 'gergajian' ? (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-3">
          <div>
            <label style={lbl}>Jenis Kayu</label>
            <input className="input" value={f.jenis_kayu} onChange={e => set('jenis_kayu', e.target.value)} placeholder="Meranti…" />
          </div>
          <div>
            <label style={lbl}>Tebal (cm)</label>
            <input type="number" step="0.01" className="input font-mono" value={f.tebal_cm} onChange={e => set('tebal_cm', e.target.value)} />
          </div>
          <div>
            <label style={lbl}>Lebar (cm)</label>
            <input type="number" step="0.01" className="input font-mono" value={f.lebar_cm} onChange={e => set('lebar_cm', e.target.value)} />
          </div>
          <div>
            <label style={lbl}>Panjang (m)</label>
            <input type="number" step="0.01" className="input font-mono" value={f.panjang_m} onChange={e => set('panjang_m', e.target.value)} />
          </div>
          <div>
            <label style={lbl}>Jumlah Keping</label>
            <input type="number" className="input font-mono" value={f.jumlah_keping} onChange={e => set('jumlah_keping', e.target.value)} />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
          <div>
            <label style={lbl}>Volume Serpih (m³ curah) *</label>
            <input type="number" step="0.0001" className="input font-mono" value={f.volume_olahan_m3}
              onChange={e => set('volume_olahan_m3', e.target.value)} placeholder="0" />
          </div>
          <div>
            <label style={lbl}>Berat (ton / BDMT)</label>
            <input type="number" step="0.0001" className="input font-mono" value={f.berat_ton}
              onChange={e => set('berat_ton', e.target.value)} placeholder="0" />
          </div>
          <div className="col-span-2">
            <label style={lbl}>Keterangan</label>
            <input className="input" value={f.keterangan} onChange={e => set('keterangan', e.target.value)} placeholder="Opsional…" />
          </div>
        </div>
      )}

      {jenis === 'gergajian' && (
        <div className="mt-3">
          <label style={lbl}>Keterangan</label>
          <input className="input" value={f.keterangan} onChange={e => set('keterangan', e.target.value)} placeholder="Opsional…" />
        </div>
      )}

      <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
          Volume olahan: <span className="font-mono font-bold" style={{ color: m.color }}>{fmtV(volOlahan)} m³</span>
          <span className="mx-2">·</span>
          Rendemen: <span className="font-mono font-bold" style={{ color: rendemen != null && rendemen <= 100 ? '#0d9488' : '#dc2626' }}>
            {rendemen != null ? `${rendemen.toFixed(2)}%` : '—'}
          </span>
        </div>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
          {saving ? <RefreshCw size={13} className="animate-spin" /> : <><Save size={13} /> Simpan</>}
        </button>
      </div>
    </div>
  )
}

function ProduksiList({ jenis, refreshKey, onChanged }) {
  const [d, setD] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [del, setDel] = useState(null)
  const m = JENIS_META[jenis]

  useEffect(() => { setPage(1) }, [jenis])
  useEffect(() => {
    setLoading(true)
    api.get('/industri/produksi', { params: { jenis, page, per_page: 25 } })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat data produksi'))
      .finally(() => setLoading(false))
  }, [jenis, page, refreshKey])

  const hapus = async (id) => {
    if (!confirm('Hapus data produksi ini?')) return
    setDel(id)
    try {
      await api.delete(`/industri/produksi/${id}`)
      toast.success('Data dihapus'); onChanged()
    } catch { toast.error('Gagal menghapus') }
    finally { setDel(null) }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination || {}
  const isGerg = jenis === 'gergajian'

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
          Riwayat Produksi {m.label} <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>· {fmtN(pg.total)} batch</span>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>SKSHHK</th>
              {isGerg && <th>Jenis Kayu</th>}
              {isGerg && <th>Ukuran (T×L×P)</th>}
              {isGerg && <th className="num">Keping</th>}
              <th className="num">Bahan Baku (m³)</th>
              <th className="num">Vol Olahan (m³)</th>
              {!isGerg && <th className="num">Berat (ton)</th>}
              <th className="num">Rendemen</th>
              {!isGerg && <th>Keterangan</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={isGerg ? 8 : 8} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                <m.icon size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
                Belum ada produksi {m.label}
              </td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="text-xs">{r.tanggal ? new Date(r.tanggal).toLocaleDateString('id-ID') : '—'}</td>
                <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{r.no_skshhk || '—'}</td>
                {isGerg && <td className="text-xs">{r.jenis_kayu || '—'}</td>}
                {isGerg && <td className="font-mono text-xs">
                  {r.tebal_cm != null ? `${fmtT(r.tebal_cm)}×${fmtT(r.lebar_cm)}×${fmtT(r.panjang_m)}` : '—'}
                </td>}
                {isGerg && <td className="num font-mono">{r.jumlah_keping != null ? fmtN(r.jumlah_keping) : '—'}</td>}
                <td className="num font-mono">{fmtV(r.bahan_baku_m3)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume_olahan_m3)}</td>
                {!isGerg && <td className="num font-mono">{r.berat_ton != null ? fmtT(r.berat_ton) : '—'}</td>}
                <td className="num font-mono" style={{ color: r.rendemen != null && r.rendemen <= 100 ? '#0d9488' : '#dc2626' }}>
                  {r.rendemen != null ? `${fmtT(r.rendemen)}%` : '—'}
                </td>
                {!isGerg && <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '—'}</td>}
                <td>
                  <button className="btn btn-secondary btn-sm" disabled={del === r.id} onClick={() => hapus(r.id)}>
                    {del === r.id ? <RefreshCw size={13} className="animate-spin" /> : <Trash2 size={13} />}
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

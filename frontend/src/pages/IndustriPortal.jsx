import { useState, useEffect, createContext, useContext } from 'react'
import { useAuth } from '../hooks/useAuth.jsx'
import api from '../utils/api'
import toast from 'react-hot-toast'
import {
  LogOut, Factory, Package, Layers, FileSpreadsheet, Download,
  RefreshCw, TrendingUp, FileText, Hammer, Plus, Trash2, Save, Boxes, Scissors,
  Warehouse, ShoppingCart, X, Sparkles, Edit2, Upload, MapPin, ArrowRightLeft,
} from 'lucide-react'
import {
  ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip,
  CartesianGrid, Legend,
} from 'recharts'
import { tahunOptions } from '../utils/tahun'
import TombolPratinjau from '../components/TombolPratinjau'
import TabBAPIndustri from './industri/TabBAPIndustri'

const fmtV = n => (n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 4, maximumFractionDigits: 4 }))
const fmtN = n => (n == null ? '-' : Number(n).toLocaleString('id-ID'))

// ── TPK ────────────────────────────────────────────────────────────────────
// Satu pilihan TPK berlaku untuk seluruh tab. Kosong = semua TPK.
const TpkCtx = createContext({ tpk: '', daftar: [] })
const useTpk = () => useContext(TpkCtx)
const TPK_SIMPAN = 'sipuhh_industri_tpk'
// TPK bawaan menurut jenis produk: gergajian di TPK Industri, serpih/chipper di TPKO.
const tpkBawaan = (jenis) => (jenis === 'gergajian' ? 'TPK-IND-KM41' : 'TPKO-KM1')
const namaTpk = (daftar, kode) => daftar.find(t => t.kode_tpk === kode)?.nama_tpk || kode || '-'
// parameter permintaan: tpk hanya dikirim bila dipilih
const pTpk = (tpk, lain = {}) => (tpk ? { ...lain, tpk } : lain)

/** Sisipkan tgl_dari/tgl_ke ke parameter permintaan, yang kosong dibuang. */
const pTgl = (rentang = {}, lain = {}) => ({
  ...lain,
  ...(rentang.dari ? { tgl_dari: rentang.dari } : {}),
  ...(rentang.ke ? { tgl_ke: rentang.ke } : {}),
})

/** Pilihan rentang tanggal dengan pintasan bulan ini / 3 bulan / tahun ini. */
function FilterTanggal({ nilai, onUbah, label = 'Periode' }) {
  const hariIni = new Date()
  const iso = d => d.toISOString().slice(0, 10)
  const pintasan = [
    ['Bulan ini', () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth(), 1)), ke: iso(hariIni) })],
    ['3 bulan',   () => ({ dari: iso(new Date(hariIni.getFullYear(), hariIni.getMonth() - 2, 1)), ke: iso(hariIni) })],
    ['Tahun ini', () => ({ dari: `${hariIni.getFullYear()}-01-01`, ke: iso(hariIni) })],
  ]
  const aktif = nilai.dari || nilai.ke
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="label">{label} — dari</label>
        <input type="date" className="input" value={nilai.dari || ''}
          onChange={e => onUbah({ ...nilai, dari: e.target.value })} />
      </div>
      <div>
        <label className="label">sampai</label>
        <input type="date" className="input" value={nilai.ke || ''}
          onChange={e => onUbah({ ...nilai, ke: e.target.value })} />
      </div>
      {pintasan.map(([teks, buat]) => (
        <button key={teks} type="button" className="btn btn-secondary btn-sm"
          onClick={() => onUbah(buat())}>{teks}</button>
      ))}
      {aktif && (
        <button type="button" className="btn btn-secondary btn-sm"
          onClick={() => onUbah({ dari: '', ke: '' })}>Semua tanggal</button>
      )}
    </div>
  )
}

export default function IndustriPortal() {
  const { user, logout } = useAuth()
  const [tab, setTab] = useState('ringkasan')
  const [tpk, setTpkState] = useState(() => {
    try { return localStorage.getItem(TPK_SIMPAN) || '' } catch { return '' }
  })
  const [daftarTpk, setDaftarTpk] = useState([])
  useEffect(() => {
    api.get('/industri/tpk-list').then(r => setDaftarTpk(r.data || [])).catch(() => {})
  }, [])
  const setTpk = (v) => {
    setTpkState(v)
    try { localStorage.setItem(TPK_SIMPAN, v) } catch { /* abaikan */ }
  }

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
        <div className="flex items-center gap-2">
          <MapPin size={15} style={{ color: 'var(--c-accent)' }} />
          <select className="input text-sm" style={{ width: 200 }} value={tpk}
            onChange={e => setTpk(e.target.value)} title="Tampilkan data untuk TPK tertentu">
            <option value="">Semua TPK</option>
            {daftarTpk.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
          <button className="btn btn-secondary btn-sm" onClick={logout}>
            <LogOut size={14} /> Keluar
          </button>
        </div>
      </header>

      {/* Tabs */}
      <div className="flex gap-1 p-1 mx-4 mt-4 rounded-xl w-fit"
        style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
        {[
          ['ringkasan', 'Monitoring', Layers],
          ['kayu', 'Kayu Masuk', Package],
          ['produksi', 'Produksi', Hammer],
          ['penjualan', 'Penjualan', ShoppingCart],
          ['rekap', 'Rekap', Warehouse],
          ['dkds', 'DKDS Olahan', FileText],
          ['lmkb', 'LMKB', FileSpreadsheet],
          ['bap', 'BAP Olahan', FileText],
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

      <TpkCtx.Provider value={{ tpk, daftar: daftarTpk }}>
      {tpk && (
        <div className="mx-4 mt-3 rounded-lg px-3 py-2 text-xs flex items-center gap-2"
          style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', color: '#0369a1' }}>
          <MapPin size={13} />
          Menampilkan data <b>{namaTpk(daftarTpk, tpk)}</b> saja.
          <button className="ml-auto underline" onClick={() => setTpk('')}>Tampilkan semua TPK</button>
        </div>
      )}
      {/* key: tab dipasang ulang saat TPK diganti supaya tak ada angka lama tertinggal */}
      <main key={tpk || 'semua'} className="p-4 space-y-4">
        {tab === 'ringkasan' && <TabMonitoring />}
        {tab === 'kayu' && <TabKayuMasuk />}
        {tab === 'produksi' && <TabProduksi />}
        {tab === 'penjualan' && <TabPenjualan />}
        {tab === 'rekap' && <TabRekap />}
        {tab === 'dkds' && <TabDKDS />}
        {tab === 'lmkb' && <TabLMKB />}
        {tab === 'bap' && <TabBAPIndustri />}
        {tab === 'trend' && <TabTrend />}
      </main>
      </TpkCtx.Provider>
    </div>
  )
}

function TabMonitoring() {
  const { tpk, daftar } = useTpk()
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.get('/industri/summary', { params: pTpk(tpk) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat monitoring'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Loading />
  if (!d) return null
  const s = d.summary || {}
  const prod = d.produksi || {}, jual = d.penjualan || {}
  const namaBulan = BULAN_NAMA[d.bulan || new Date().getMonth() + 1]
  const rp = n => (n ? `Rp ${fmtN(Math.round(n))}` : 'Rp 0')

  return (
    <div className="space-y-4">
      {/* Stok & produksi */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Stok Bahan Baku" value={`${fmtV(d.stok_bahan_baku)} m³`} icon={Package}
          color="var(--c-accent)" sub="kayu bulat siap olah" />
        <Kpi label="Stok Produk Olahan" value={`${fmtV(d.stok_produk)} m³`} icon={Boxes}
          color="#0d9488" sub="siap jual, termasuk saldo awal" />
        <Kpi label="Produksi Bulan Ini" value={`${fmtV(prod.bulan_ini)} m³`} icon={Hammer}
          color="#b45309" sub={namaBulan} />
        <Kpi label="Total Produksi" value={`${fmtV(prod.total)} m³`} icon={Layers}
          color="#7c3aed" sub={prod.rendemen != null ? `rendemen ${fmtT(prod.rendemen)}%` : 'rendemen -'} />
      </div>

      {/* Penjualan & kayu masuk */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Penjualan Bulan Ini" value={`${fmtV(jual.bulan_ini)} m³`} icon={ShoppingCart}
          color="#dc2626" sub={namaBulan} />
        <Kpi label="Nilai Penjualan" value={rp(jual.total_nilai)} icon={TrendingUp}
          color="#059669" sub={`total ${fmtV(jual.total_volume)} m³`} />
        <Kpi label="Total Kayu Masuk" value={`${fmtV(s.total_volume)} m³`} icon={Warehouse}
          color="#2563eb" sub={`${fmtN(s.total_batang)} batang`} />
        <Kpi label="Dokumen SKSHHK" value={fmtN(s.total_skshhk)} icon={FileText}
          color="#0369a1" sub={s.tanggal_terakhir ? `terakhir ${new Date(s.tanggal_terakhir).toLocaleDateString('id-ID')}` : '-'} />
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
            ) : (d.per_jenis || []).map((r, i) => (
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

// Monitoring dipisah per TPK, lalu per jenis produksi di dalamnya.
function MonitoringPerTpk({ tpkList }) {
  const { daftar } = useTpk()
  const [data, setData] = useState(null)

  useEffect(() => {
    if (!tpkList.length) return
    Promise.all(tpkList.map(async kode => {
      const p = { params: { tpk: kode } }
      const [sm, pr, pj, dk] = await Promise.all([
        api.get('/industri/summary', p),
        api.get('/industri/produksi/ringkasan', p),
        api.get('/industri/penjualan-olahan/ringkasan', p),
        api.get('/industri/dkds/stok', p),
      ])
      return { kode, summary: sm.data, produksi: pr.data, jual: pj.data, dkds: dk.data }
    }))
      .then(setData)
      .catch(() => toast.error('Gagal memuat monitoring per TPK'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tpkList.join(',')])

  if (!data) return <Loading />
  const th = { textAlign: 'right' }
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
            {data.map(t => {
              const jenisAda = Object.keys(JENIS_META).filter(j => {
                const r = t.produksi?.[j] || {}
                return (r.saldo_awal || r.volume_olahan || r.stok || t.jual?.[j]?.volume)
              })
              return [
                <tr key={t.kode} style={{ background: 'var(--c-surface2)' }}>
                  <td colSpan={8} className="text-xs">
                    <b style={{ color: 'var(--c-text)' }}>{namaTpk(daftar, t.kode)}</b>
                    <span style={{ color: 'var(--c-text2)' }}>
                      {' · '}stok bahan baku <b className="font-mono">{fmtV(t.summary?.stok_bahan_baku)} m³</b>
                      {' · '}kayu masuk {fmtV(t.summary?.summary?.total_volume)} m³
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
                          <td className="num font-mono" style={{ color: '#0369a1' }}>{r.saldo_awal ? fmtV(r.saldo_awal) : '-'}</td>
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

function TabKayuMasuk() {
  const { tpk, daftar } = useTpk()
  const [d, setD] = useState(null)
  const [pindahSk, setPindahSk] = useState(null)   // no. SKSHHK yang akan dipindah
  const [refresh, setRefresh] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [dl, setDl] = useState(null)

  const load = (p = page) => {
    setLoading(true)
    api.get('/industri/penjualan', { params: pTpk(tpk, { page: p, per_page: 50 }) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat data'))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(page) }, [page, refresh])

  const download = async (no) => {
    setDl(no)
    try {
      const res = await api.get(`/industri/skshhk/${encodeURIComponent(no)}/download`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `PUHH_DKB_${no.replace(/[/\\]/g, '_')}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch {
      toast.error('Gagal mengunduh dokumen')
    } finally { setDl(null) }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination || {}

  return (
    <div className="space-y-4">
    <PindahTpkPanel skshhk={pindahSk} onBatal={() => setPindahSk(null)}
      onSelesai={() => { setPindahSk(null); setRefresh(x => x + 1) }} />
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
              <th className="num">Batang</th><th className="num">Volume (m³)</th>
              <th>Lokasi TPK</th><th>Dokumen</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                <Package size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
                Belum ada kayu masuk
              </td></tr>
            ) : rows.map((r, i) => (
              <tr key={i}>
                <td className="font-mono font-bold text-xs" style={{ color: 'var(--c-accent)' }}>{r.no_skshhk}</td>
                <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{r.no_dkb || '-'}</td>
                <td className="text-xs">{r.tanggal_skshhk ? new Date(r.tanggal_skshhk).toLocaleDateString('id-ID') : '-'}</td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                <td className="text-xs">
                  {Object.entries(r.per_tpk || {}).map(([k, n]) => (
                    <div key={k} style={{ whiteSpace: 'nowrap' }}>
                      {namaTpk(daftar, k)} <span className="font-mono" style={{ color: 'var(--c-text3)' }}>· {n} btg</span>
                    </div>
                  ))}
                </td>
                <td className="flex gap-1">
                  <button className="btn btn-secondary btn-sm" onClick={() => setPindahSk(r.no_skshhk)}
                    title="Pindahkan seluruh batang SKSHHK ini ke TPK lain">
                    <ArrowRightLeft size={13} />
                  </button>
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
    <RiwayatMutasiBahan refresh={refresh} />
    </div>
  )
}

// Pindah kayu masuk (bahan baku) antar TPK: per SKSHHK atau per ID batang.
function PindahTpkPanel({ skshhk, onBatal, onSelesai }) {
  const { daftar } = useTpk()
  const today = new Date().toISOString().slice(0, 10)
  const [buka, setBuka] = useState(false)
  const [ids, setIds] = useState('')
  const [ke, setKe] = useState('TPKO-KM1')
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet] = useState('')
  const [proses, setProses] = useState(false)
  const [hasil, setHasil] = useState(null)

  useEffect(() => { if (skshhk) { setBuka(true); setIds(''); setHasil(null) } }, [skshhk])

  const kirim = async () => {
    const daftarId = ids.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean)
    if (!skshhk && !daftarId.length) return toast.error('Isi ID batang atau pilih SKSHHK dari tabel')
    setProses(true)
    try {
      const { data } = await api.post('/industri/bahan-baku/pindah', {
        ids: daftarId, no_skshhk: skshhk ? [skshhk] : [],
        ke_tpk: ke, tanggal, keterangan: ket,
      })
      setHasil(data)
      if (data.dipindah) {
        toast.success(`${data.dipindah} batang (${fmtV(data.volume)} m³) dipindah ke ${data.ke_nama}`)
        setIds(''); setKet(''); onSelesai()
      } else {
        toast.error('Tidak ada batang yang dipindah — lihat rinciannya')
      }
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memindahkan') }
    finally { setProses(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  if (!buka) {
    return (
      <div className="flex justify-end">
        <button className="btn btn-secondary btn-sm" onClick={() => setBuka(true)}>
          <ArrowRightLeft size={13} /> Pindah Kayu Masuk antar TPK
        </button>
      </div>
    )
  }
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3">
        <ArrowRightLeft size={16} style={{ color: 'var(--c-accent)' }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Pindah Kayu Masuk antar TPK</span>
        <button className="btn btn-secondary btn-sm ml-auto" onClick={() => { setBuka(false); setHasil(null); onBatal() }}>
          <X size={13} />
        </button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="md:col-span-2">
          <label style={lbl}>{skshhk ? 'SKSHHK dipindah seluruhnya' : 'ID Batang / ID Barcode'}</label>
          {skshhk ? (
            <div className="input font-mono font-bold flex items-center justify-between">
              {skshhk}
              <button className="text-xs underline" onClick={onBatal}>ganti ke ID batang</button>
            </div>
          ) : (
            <textarea className="input font-mono" rows={3} value={ids} onChange={e => setIds(e.target.value)}
              placeholder="Tempel / scan beberapa ID — pisahkan spasi, koma, atau baris baru…" />
          )}
        </div>
        <div className="space-y-2">
          <div><label style={lbl}>Ke TPK *</label>
            <select className="input" value={ke} onChange={e => setKe(e.target.value)}>
              {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
            </select></div>
          <div><label style={lbl}>Tanggal *</label>
            <input type="date" className="input" value={tanggal} onChange={e => setTanggal(e.target.value)} /></div>
        </div>
        <div className="space-y-2">
          <div><label style={lbl}>Keterangan</label>
            <input className="input" value={ket} onChange={e => setKet(e.target.value)} placeholder="Opsional…" /></div>
          <button className="btn btn-primary btn-sm w-full" onClick={kirim} disabled={proses}>
            {proses ? <RefreshCw size={13} className="animate-spin" /> : <><ArrowRightLeft size={13} /> Pindahkan</>}
          </button>
        </div>
      </div>
      {hasil?.lewat?.length > 0 && (
        <div className="rounded-lg p-2.5 mt-3 text-xs"
          style={{ background: '#fef3c7', border: '1px solid #fcd34d', color: '#92400e' }}>
          <div className="font-bold">{hasil.dipindah} dipindah · {hasil.lewat.length} dilewati</div>
          <ul className="mt-1 space-y-0.5">
            {hasil.lewat.slice(0, 30).map((x, i) => <li key={i}>• {x.id}: {x.alasan}</li>)}
            {hasil.lewat.length > 30 && <li>• … {hasil.lewat.length - 30} lainnya</li>}
          </ul>
        </div>
      )}
    </div>
  )
}

function RiwayatMutasiBahan({ refresh }) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    api.get('/industri/bahan-baku/mutasi').then(r => setRows(r.data || [])).catch(() => {})
  }, [refresh])
  if (!rows.length) return null
  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 font-bold text-sm"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text)' }}>
        Riwayat Pindah TPK
      </div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr>
            <th>Tanggal</th><th>Dari</th><th>Ke</th>
            <th className="num">Batang</th><th className="num">Volume (m³)</th>
            <th>Keterangan</th><th>Oleh</th>
          </tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="text-xs">{r.tanggal ? new Date(r.tanggal).toLocaleDateString('id-ID') : '-'}</td>
                <td className="text-xs">{r.dari_nama || r.dari_tpk}</td>
                <td className="text-xs font-semibold">{r.ke_nama || r.ke_tpk}</td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume)}</td>
                <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.created_by || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Rincian satu dokumen penjualan: kepala dokumen + seluruh set ukurannya.
function PenjualanDetailModal({ d, onClose }) {
  const { daftar } = useTpk()
  const h = d.header || {}
  const items = d.items || []
  const isGerg = h.jenis_produksi === 'gergajian'
  const totalVol = items.reduce((a, x) => a + (Number(x.volume_m3) || 0), 0)
  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  const val = { fontSize: 13, color: 'var(--c-text)' }

  const tgl = (v) => (v ? new Date(v).toLocaleDateString('id-ID') : '-')
  const waktu = (v) => (v ? new Date(v).toLocaleString('id-ID') : '-')

  // Seluruh keterangan dokumen, dikelompokkan supaya mudah dibaca.
  const bagian = [
    ['Dokumen', [
      ['Tanggal', tgl(h.tanggal)],
      ['No. Dokumen', h.no_dokumen || '-'],
      ['No. DKDS', h.no_dkds || '-'],
      ['TPK', namaTpk(daftar, h.kode_tpk)],
      ['Jenis Produk', JENIS_META[h.jenis_produksi]?.label || h.jenis_produksi || '-'],
      ['Kelompok Jenis', h.kelompok_jenis
        ? (h.kelompok_jenis === 'RC' ? 'Rimba Campuran' : h.kelompok_jenis)
        : (items.length > 1 ? 'Campuran' : '-')],
    ]],
    ['Pembeli & Pengiriman', [
      ['Pembeli', h.pembeli || '-'],
      ['Kode Pembeli', h.kode_pembeli || '-'],
      ['Tujuan / Loka Bongkar', h.tujuan_bongkar || '-'],
      ['Alamat Loka Bongkar', h.alamat_bongkar || '-'],
      ['Alat Angkut', h.alat_angkut || '-'],
      ['Jenis Kendaraan', h.jenis_kendaraan || '-'],
    ]],
    ['Volume & Nilai', [
      ['Volume Dokumen', h.volume_m3 != null ? `${fmtV(h.volume_m3)} m³` : '-'],
      ['Berat', h.berat_ton ? `${fmtT(h.berat_ton)} ton` : '-'],
      ['Harga Satuan', h.harga_satuan ? `Rp ${fmtN(Math.round(h.harga_satuan))} / m³` : '-'],
      ['Nilai', h.nilai ? `Rp ${fmtN(Math.round(h.nilai))}` : '-'],
    ]],
    ['Pencatatan', [
      ['Keterangan', h.keterangan || '-'],
      ['Diinput oleh', h.created_by || '-'],
      ['Waktu Input', waktu(h.created_at)],
      ['ID Penjualan', (d.ids || [h.id]).join(', ')],
    ]],
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-4xl w-full max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
            Detail Penjualan #{h.id}
          </span>
          <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        {bagian.map(([judul, isi]) => (
          <div key={judul} className="mb-3">
            <div className="text-xs font-bold uppercase tracking-wide mb-1.5"
              style={{ color: 'var(--c-text3)' }}>{judul}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {isi.map(([k, v]) => (
                <div key={k}>
                  <div style={lbl}>{k}</div>
                  <div style={val}
                    className={['Nilai', 'Volume Dokumen', 'Harga Satuan'].includes(k)
                      ? 'font-mono font-bold' : ''}>{v}</div>
                </div>
              ))}
            </div>
          </div>
        ))}

        {d.jml_dokumen > 1 && (
          <div className="rounded-lg p-2.5 mb-3 text-xs"
            style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)',
                     color: 'var(--c-text2)' }}>
            Nomor dokumen ini tercatat pada {d.jml_dokumen} baris penjualan
            {' '}(id {(d.ids || []).join(', ')}) dan ditampilkan menyatu di sini.
          </div>
        )}

        {(d.per_kelompok || []).length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            {d.per_kelompok.map(g => (
              <div key={g.kelompok_jenis} className="rounded-lg p-2.5"
                style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text2)' }}>
                  {g.kelompok_jenis === 'RC' ? 'Rimba Campuran' : g.kelompok_jenis}
                </div>
                <div className="font-mono font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
                  {fmtV(g.volume_m3)} m³
                </div>
                <div style={{ fontSize: 10, color: 'var(--c-text3)' }}>
                  {g.jml} set ukuran{g.berat_ton ? ` · ${fmtT(g.berat_ton)} ton` : ''}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--c-border)' }}>
          <div className="px-3 py-2 font-bold text-xs uppercase tracking-wide"
            style={{ background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Set Ukuran · {items.length} baris
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                {isGerg ? (
                  <tr>
                    <th>Kelompok</th><th>Jenis Kayu</th><th>No. Po.KO</th>
                    <th>Ukuran (T×L×P)</th><th className="num">Keping</th>
                    <th className="num">Volume (m³)</th><th>Keterangan</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Kelompok</th><th>No. Po.KO</th>
                    <th className="num">Berat (ton)</th><th className="num">Volume (m³)</th>
                    <th>Keterangan</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr><td colSpan={isGerg ? 7 : 5} className="text-center py-6"
                    style={{ color: 'var(--c-text2)' }}>
                    Penjualan ini belum punya rincian volume.
                  </td></tr>
                ) : items.map(x => isGerg ? (
                  <tr key={x.id}>
                    <td className="text-xs">{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                    <td className="text-xs">{x.jenis_kayu || '-'}</td>
                    <td className="font-mono text-xs">{x.no_po_ko || '-'}</td>
                    <td className="font-mono text-xs" style={{ color: x.tanpa_rincian ? 'var(--c-text3)' : undefined }}>
                      {x.tebal_cm != null
                        ? `${fmtT(x.tebal_cm)}×${fmtT(x.lebar_cm)}×${fmtT(x.panjang_m)}`
                        : (x.tanpa_rincian ? 'tanpa set ukuran' : '-')}
                    </td>
                    <td className="num font-mono">{x.jumlah_keping != null ? fmtN(x.jumlah_keping) : '-'}</td>
                    <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                    <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{x.keterangan || '-'}</td>
                  </tr>
                ) : (
                  <tr key={x.id}>
                    <td className="text-xs">{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                    <td className="font-mono text-xs">{x.no_po_ko || '-'}</td>
                    <td className="num font-mono">{x.berat_ton != null ? fmtT(x.berat_ton) : '-'}</td>
                    <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                    <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{x.keterangan || '-'}</td>
                  </tr>
                ))}
                {items.length > 0 && (
                  <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                    <td colSpan={isGerg ? 5 : 3} className="text-xs text-right">Total</td>
                    <td className="num font-mono font-bold">{fmtV(totalVol)}</td>
                    <td></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {items.length > 0 && Math.abs(totalVol - (Number(h.volume_m3) || 0)) > 1e-4 && (
          <div className="mt-3 rounded-lg p-2.5 text-xs"
            style={{ background: '#fef3c7', border: '1px solid #fcd34d', color: '#92400e' }}>
            Volume pada dokumen {fmtV(h.volume_m3)} m³ berbeda dengan jumlah set ukurannya
            {' '}({fmtV(totalVol)} m³).
          </div>
        )}
      </div>
    </div>
  )
}

// Tiga kegiatan pada satu sumbu bulan supaya alurnya terbaca berurutan:
// bahan baku masuk -> diolah -> produknya dijual.
const SERI_TREND = [
  { key: 'masuk',    nama: 'Kayu Masuk',       warna: '#2D6A9F' },
  { key: 'produksi', nama: 'Hasil Produksi',   warna: '#0d9488' },
  { key: 'jual',     nama: 'Penjualan Olahan', warna: '#b45309' },
]

function TabTrend() {
  const { tpk } = useTpk()
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)
  const [seri, setSeri] = useState(() => SERI_TREND.map(s => s.key))

  useEffect(() => {
    api.get('/industri/trend', { params: pTpk(tpk) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat trend'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Loading />
  const data = (d || []).map(r => ({ ...r, label: r.bulan }))
  const jml = k => data.reduce((a, r) => a + (Number(r[k]) || 0), 0)
  const nilai = jml('jual_nilai')
  const toggle = k => setSeri(v => v.includes(k) ? v.filter(x => x !== k) : [...v, k])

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
                formatter={(v, n) => [`${fmtT(v)} m³`, n]}
                labelFormatter={l => `Bulan ${l}`} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {seri.includes('masuk') && (
                <Bar dataKey="masuk" name="Kayu Masuk" fill="#2D6A9F" radius={[4, 4, 0, 0]} />
              )}
              {seri.includes('produksi') && (
                <Bar dataKey="produksi" name="Hasil Produksi" fill="#0d9488" radius={[4, 4, 0, 0]} />
              )}
              {seri.includes('jual') && (
                <Line type="monotone" dataKey="jual" name="Penjualan Olahan"
                  stroke="#b45309" strokeWidth={2.2} dot={{ r: 3 }} />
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
              {' · '}nilai penjualan Rp {Number(nilai).toLocaleString('id-ID')}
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
              ) : data.map(r => (
                <tr key={r.bulan}>
                  <td className="font-mono text-xs font-semibold">{r.bulan}</td>
                  <td className="num font-mono">{r.masuk ? fmtT(r.masuk) : '-'}</td>
                  <td className="num font-mono">{r.skshhk || '-'}</td>
                  <td className="num font-mono" style={{ color: '#0d9488' }}>
                    {r.produksi ? fmtT(r.produksi) : '-'}
                  </td>
                  <td className="num font-mono">{r.produksi_kali || '-'}</td>
                  <td className="num font-mono" style={{ color: '#b45309' }}>
                    {r.jual ? fmtT(r.jual) : '-'}
                  </td>
                  <td className="num font-mono">
                    {r.jual_nilai ? Number(r.jual_nilai).toLocaleString('id-ID') : '-'}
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

// ─── Produksi Kayu Olahan ───────────────────────────────────────────────────
const JENIS_META = {
  gergajian: { label: 'Kayu Gergajian', icon: Hammer,   color: '#b45309', desc: 'Kayu bulat digergaji jadi papan/balok' },
  chipper:   { label: 'Chipper',        icon: Boxes,    color: '#0d9488', desc: 'Kayu diproses mesin chipper jadi serpih' },
  serpih:    { label: 'Serpih Kayu',    icon: Scissors, color: '#7c3aed', desc: 'Produksi serpih kayu' },
}
const fmtT = n => (n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

function TabProduksi() {
  const { tpk } = useTpk()
  const [jenis, setJenis] = useState('gergajian')
  const [ringkasan, setRingkasan] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rentang, setRentang] = useState({ dari: '', ke: '' })

  useEffect(() => {
    api.get('/industri/produksi/ringkasan', { params: pTpk(tpk) }).then(r => setRingkasan(r.data)).catch(() => {})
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
              <div className="font-bold font-mono text-lg mt-1" style={{ color: m.color }}>
                {fmtV(r.stok)} m³ <span className="text-xs font-normal" style={{ color: 'var(--c-text3)' }}>stok</span>
              </div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
                Produksi {fmtV(r.volume_olahan)} m³ · {fmtN(r.batch || 0)} batch · rendemen {r.rendemen != null ? `${r.rendemen}%` : '-'}
                {key !== 'gergajian' && r.berat_ton ? ` · ${fmtT(r.berat_ton)} ton` : ''}
              </div>
              {r.saldo_awal > 0 && (
                <div className="text-xs mt-0.5" style={{ color: '#0369a1' }}>
                  termasuk saldo awal {fmtV(r.saldo_awal)} m³
                </div>
              )}
            </button>
          )
        })}
      </div>

      <ProduksiForm jenis={jenis} onSaved={onChanged} />
      <ProduksiList jenis={jenis} refreshKey={refreshKey} onChanged={onChanged}
        rentang={rentang} onRentang={setRentang} />
    </div>
  )
}

const KELOMPOK_OPT = ['Meranti', 'RC']

function ProduksiForm({ jenis, onSaved }) {
  const { tpk, daftar } = useTpk()
  const m = JENIS_META[jenis]
  // TPK produksi: ikut pilihan portal bila ada, selain itu bawaan jenisnya
  const [kodeTpk, setKodeTpk] = useState(tpk || tpkBawaan(jenis))
  const today = new Date().toISOString().slice(0, 10)
  const [tanggal, setTanggal] = useState(today)
  const [keterangan, setKeterangan] = useState('')
  const [bahanText, setBahanText] = useState('')
  const [groups, setGroups] = useState(null)   // hasil resolve per kelompok
  const [invalid, setInvalid] = useState([])
  const [resolving, setResolving] = useState(false)
  const [hasil, setHasil] = useState([])
  const [saving, setSaving] = useState(false)

  const blankHasil = () => (jenis === 'gergajian'
    ? { no_po_ko: '', kelompok_jenis: 'Meranti', jenis_kayu: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_olahan_m3: '', keterangan: '' }
    : { no_po_ko: '', volume_olahan_m3: '', berat_ton: '', keterangan: '' })

  // Reset semua saat ganti jenis produksi.
  useEffect(() => {
    setTanggal(today); setKeterangan(''); setBahanText('')
    setGroups(null); setInvalid([]); setHasil([blankHasil()])
    setKodeTpk(tpk || tpkBawaan(jenis))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jenis])

  const generate = async () => {
    const ids = bahanText.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang')
    setResolving(true)
    try {
      const r = await api.post('/industri/bahan-baku/resolve', { ids, kode_tpk: kodeTpk })
      setGroups(r.data.groups || [])
      setInvalid(r.data.invalid || [])
      const valid = (r.data.groups || []).reduce((a, g) => a + g.count, 0)
      if (valid) toast.success(`${valid} batang valid`)
      else toast.error('Tidak ada batang valid')
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memproses ID batang') }
    finally { setResolving(false) }
  }

  const bahanList = (groups || []).flatMap(g => g.batang.map(b => ({ id_kayu: b.id_kayu, is_bucking: b.is_bucking })))
  const totalBahan = (groups || []).reduce((a, g) => a + (g.total_volume || 0), 0)

  const [bacaFile, setBacaFile] = useState(false)
  const [lewat, setLewat] = useState(null)   // baris berkas yang tidak terbaca

  const unduhTemplateHasil = async () => {
    try {
      const res = await api.get('/industri/produksi/template-hasil',
        { params: { jenis }, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `PUHH_Template_Set_Ukuran_${jenis}.xlsx`; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  // Berkas hanya dibaca lalu masuk ke daftar di layar; penyimpanan tetap lewat
  // tombol Simpan Produksi supaya isinya bisa diperiksa dulu.
  const pilihBerkasHasil = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBacaFile(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const { data } = await api.post('/industri/produksi/baca-hasil', fd,
        { params: { jenis }, headers: { 'Content-Type': 'multipart/form-data' } })
      const masuk = (data.rows || []).map(r => ({ ...blankHasil(), ...r }))
      setHasil(hs => {
        const adaIsi = hs.some(h => rowVol(h) > 0 || h.jenis_kayu || h.keterangan)
        return adaIsi ? [...hs, ...masuk] : masuk
      })
      // Rincian baris bermasalah ditahan di layar, bukan lewat toast yang
      // keburu hilang sebelum sempat dibaca.
      setLewat({ dibaca: data.dibaca, kosong: data.kosong || 0, baris: data.lewat || [] })
      toast.success(`${data.dibaca} set ukuran terbaca`
        + (data.dilewati ? ` · ${data.dilewati} baris dilewati` : ''), { duration: 5000 })
    } catch (e2) {
      const d = e2.response?.data
      setLewat(d?.lewat ? { dibaca: 0, kosong: d.kosong || 0, baris: d.lewat } : null)
      toast.error(d?.error || 'Gagal membaca berkas')
    } finally { setBacaFile(false) }
  }

  const setH = (i, k, v) => setHasil(hs => hs.map((h, idx) => idx === i ? { ...h, [k]: v } : h))
  const addH = () => setHasil(hs => [...hs, blankHasil()])
  const rmH = (i) => setHasil(hs => hs.filter((_, idx) => idx !== i))

  // Volume auto dari dimensi; bila user isi override manual, pakai itu.
  const autoVol = (h) => {
    const v = (Number(h.tebal_cm) / 100) * (Number(h.lebar_cm) / 100) * Number(h.panjang_m) * Number(h.jumlah_keping)
    return isFinite(v) && v > 0 ? v : 0
  }
  const rowVol = (h) => {
    if (jenis === 'gergajian') {
      const man = String(h.volume_olahan_m3 ?? '').trim()
      const v = man !== '' ? Number(h.volume_olahan_m3) : autoVol(h)
      return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
    }
    return Math.round((Number(h.volume_olahan_m3) || 0) * 1e4) / 1e4
  }
  // Total = penjumlahan volume tiap baris yg SUDAH dibulatkan 4 desimal.
  const totalOlahan = Math.round(hasil.reduce((a, h) => a + rowVol(h), 0) * 1e4) / 1e4
  const rendemen = totalBahan > 0 ? (totalOlahan / totalBahan * 100) : null

  const save = async () => {
    if (!tanggal) return toast.error('Tanggal wajib diisi')
    if (!bahanList.length) return toast.error('Generate bahan baku (ID batang) dulu')
    if (totalOlahan <= 0) return toast.error('Isi minimal 1 set ukuran hasil')
    setSaving(true)
    try {
      const payload = {
        jenis_produksi: jenis, tanggal, keterangan, kode_tpk: kodeTpk,
        bahan_baku: bahanList,
        hasil: hasil.map(h => {
          if (jenis !== 'gergajian') return { ...h, volume_olahan_m3: h.volume_olahan_m3 }
          // gergajian: kirim override manual bila diisi, else biar backend hitung dari dimensi
          const man = String(h.volume_olahan_m3 ?? '').trim()
          return { ...h, volume_olahan_m3: man !== '' ? Number(h.volume_olahan_m3) : undefined }
        }),
      }
      await api.post('/industri/produksi', payload)
      toast.success(`Produksi ${m.label} tersimpan`)
      setBahanText(''); setGroups(null); setInvalid([]); setHasil([blankHasil()]); setKeterangan('')
      onSaved()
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

      {/* Header */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label style={lbl}>Tanggal *</label>
          <input type="date" className="input" value={tanggal} onChange={e => setTanggal(e.target.value)} />
        </div>
        <div>
          <label style={lbl}>TPK *</label>
          <select className="input" value={kodeTpk} onChange={e => {
            // bahan baku yang sudah dicek berlaku untuk TPK lama, jadi dikosongkan
            setKodeTpk(e.target.value); setGroups(null); setInvalid([])
          }}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
        </div>
        <div className="col-span-2 md:col-span-2">
          <label style={lbl}>Keterangan</label>
          <input className="input" value={keterangan} onChange={e => setKeterangan(e.target.value)} placeholder="Opsional…" />
        </div>
      </div>

      {/* Bahan baku - input ID batang */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center gap-2 mb-2">
          <Package size={14} style={{ color: 'var(--c-accent)' }} />
          <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>Bahan Baku - ID Batang / ID Barcode (Kayu Masuk)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <textarea className="input font-mono" rows={3} value={bahanText}
              onChange={e => setBahanText(e.target.value)}
              placeholder="Tempel / scan ID batang ATAU ID barcode QR - pisahkan spasi, koma, atau baris baru…" />
          </div>
          <div className="flex flex-col justify-start">
            <button className="btn btn-secondary btn-sm" onClick={generate} disabled={resolving}>
              {resolving ? <RefreshCw size={13} className="animate-spin" /> : <><Sparkles size={13} /> Generate</>}
            </button>
            {groups && (
              <div className="text-xs mt-2" style={{ color: 'var(--c-text2)' }}>
                {bahanList.length} batang · <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtV(totalBahan)} m³</span>
              </div>
            )}
          </div>
        </div>

        {groups && groups.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
            {groups.map(g => (
              <div key={g.kelompok_jenis} className="rounded-lg p-3" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
                <div className="flex items-center justify-between mb-1">
                  {g.kelompok_jenis === 'Meranti'
                    ? <span className="badge badge-teal">Meranti</span>
                    : <span className="badge badge-blue">{g.kelompok_jenis === 'RC' ? 'Rimba Campuran' : g.kelompok_jenis}</span>}
                  <span className="text-xs font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtV(g.total_volume)} m³</span>
                </div>
                <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{fmtN(g.count)} batang</div>
              </div>
            ))}
          </div>
        )}
        {invalid.length > 0 && (
          <div className="rounded-lg p-3 mt-3" style={{ background: 'rgba(220,38,38,.08)', border: '1px solid rgba(220,38,38,.3)' }}>
            <div className="text-xs font-bold mb-1" style={{ color: '#dc2626' }}>{invalid.length} ID tidak dipakai:</div>
            <div className="text-xs font-mono" style={{ color: 'var(--c-text2)' }}>
              {invalid.map((v, i) => <div key={i}>{v.id} - {v.reason}</div>)}
            </div>
          </div>
        )}
      </div>

      {/* Hasil - set ukuran (multi) */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <m.icon size={14} style={{ color: m.color }} />
            <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>Hasil Produksi - Set Ukuran</span>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={unduhTemplateHasil}
              title="Unduh template Excel set ukuran untuk diisi lalu diunggah">
              <Download size={13} /> Template
            </button>
            <label className="btn btn-secondary btn-sm"
              style={{ cursor: bacaFile ? 'wait' : 'pointer' }}
              title="Unggah Excel; isinya mengisi daftar set ukuran di bawah untuk diperiksa dulu">
              {bacaFile ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
              {bacaFile ? 'Membaca…' : 'Upload'}
              <input type="file" accept=".xlsx" hidden disabled={bacaFile} onChange={pilihBerkasHasil} />
            </label>
            <button className="btn btn-secondary btn-sm" onClick={addH}><Plus size={13} /> Tambah Ukuran</button>
          </div>
        </div>

        {lewat && (lewat.baris.length > 0 || lewat.kosong > 0) && (
          <div className="rounded-lg p-3 mb-2 text-xs"
            style={{ background: '#fef3c7', border: '1px solid #fcd34d', color: '#92400e' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="font-bold">
                {lewat.dibaca} baris terbaca · {lewat.baris.length + lewat.kosong} dilewati
              </div>
              <button onClick={() => setLewat(null)} title="Tutup"
                style={{ lineHeight: 1 }}><X size={13} /></button>
            </div>
            <ul className="mt-1.5 space-y-0.5">
              {lewat.baris.map((x, i) => (
                <li key={i}>• Baris {x.baris}: {x.alasan}</li>
              ))}
              {lewat.kosong > 0 && <li>• {lewat.kosong} baris kosong dilewati</li>}
            </ul>
          </div>
        )}

        <div className="space-y-2">
          {hasil.map((h, i) => (
            <div key={i} className="rounded-lg p-2" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              {jenis === 'gergajian' ? (
                <div className="grid grid-cols-2 md:grid-cols-9 gap-2 items-end">
                  <div>
                    <label style={lbl}>No. Po.KO</label>
                    <input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                      onChange={e => setH(i, 'no_po_ko', e.target.value)} /></div>
                  <div>
                    <label style={lbl}>Kelompok</label>
                    <select className="input" value={h.kelompok_jenis} onChange={e => setH(i, 'kelompok_jenis', e.target.value)}>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={lbl}>Jenis Kayu</label>
                    <input className="input" value={h.jenis_kayu} onChange={e => setH(i, 'jenis_kayu', e.target.value)} placeholder="Meranti…" />
                  </div>
                  <div><label style={lbl}>Tebal (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.tebal_cm} onChange={e => setH(i, 'tebal_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Lebar (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.lebar_cm} onChange={e => setH(i, 'lebar_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Panjang (m)</label>
                    <input type="number" step="0.01" className="input font-mono" value={h.panjang_m} onChange={e => setH(i, 'panjang_m', e.target.value)} /></div>
                  <div><label style={lbl}>Keping</label>
                    <input type="number" className="input font-mono" value={h.jumlah_keping} onChange={e => setH(i, 'jumlah_keping', e.target.value)} /></div>
                  <div><label style={lbl}>Vol (m³)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3}
                      onChange={e => setH(i, 'volume_olahan_m3', e.target.value)}
                      placeholder={autoVol(h) ? fmtV(autoVol(h)) : 'auto'} title="Kosongkan = otomatis dari dimensi" /></div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-mono font-bold flex-1" style={{ color: m.color }}>{fmtV(rowVol(h))}</span>
                    <button className="btn btn-secondary btn-sm" onClick={() => rmH(i)} disabled={hasil.length <= 1}><X size={13} /></button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
                  <div><label style={lbl}>No. Po.KO</label>
                    <input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                      onChange={e => setH(i, 'no_po_ko', e.target.value)} /></div>
                  <div><label style={lbl}>Volume (m³ curah) *</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3} onChange={e => setH(i, 'volume_olahan_m3', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Berat (ton/BDMT)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={h.berat_ton} onChange={e => setH(i, 'berat_ton', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Keterangan</label>
                    <input className="input" value={h.keterangan} onChange={e => setH(i, 'keterangan', e.target.value)} placeholder="Opsional…" /></div>
                  <div className="flex justify-end">
                    <button className="btn btn-secondary btn-sm" onClick={() => rmH(i)} disabled={hasil.length <= 1}><X size={13} /> Hapus</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
          Vol olahan: <span className="font-mono font-bold" style={{ color: m.color }}>{fmtV(totalOlahan)} m³</span>
          <span className="mx-2">·</span>
          Rendemen: <span className="font-mono font-bold" style={{ color: rendemen != null && rendemen <= 100 ? '#0d9488' : '#dc2626' }}>
            {rendemen != null ? `${rendemen.toFixed(2)}%` : '-'}
          </span>
        </div>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
          {saving ? <RefreshCw size={13} className="animate-spin" /> : <><Save size={13} /> Simpan Produksi</>}
        </button>
      </div>
    </div>
  )
}

function ProduksiList({ jenis, refreshKey, onChanged, rentang = {}, onRentang }) {
  const { tpk, daftar } = useTpk()
  const [d, setD] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [del, setDel] = useState(null)
  const [detail, setDetail] = useState(null)   // {id, header, bahan, hasil}
  const m = JENIS_META[jenis]

  useEffect(() => { setPage(1) }, [jenis])
  useEffect(() => {
    setLoading(true)
    api.get('/industri/produksi', { params: pTgl(rentang, pTpk(tpk, { jenis, page, per_page: 25 })) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat data produksi'))
      .finally(() => setLoading(false))
  }, [jenis, page, refreshKey, rentang.dari, rentang.ke])

  // kembali ke halaman pertama saat rentang tanggal diganti
  useEffect(() => { setPage(1) }, [rentang.dari, rentang.ke])

  const hapus = async (id) => {
    if (!confirm('Hapus produksi ini? Batang bahan baku akan bebas kembali.')) return
    setDel(id)
    try {
      await api.delete(`/industri/produksi/${id}`)
      toast.success('Data dihapus'); onChanged()
    } catch { toast.error('Gagal menghapus') }
    finally { setDel(null) }
  }

  const lihat = async (id) => {
    try {
      const r = await api.get(`/industri/produksi/${id}`)
      setDetail({ id, ...r.data })
    } catch { toast.error('Gagal memuat detail') }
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
      {onRentang && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <FilterTanggal nilai={rentang} onUbah={onRentang} label="Tanggal produksi" />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Lokasi TPK</th>
              <th className="num">Batang</th>
              <th className="num">Bahan Baku (m³)</th>
              <th className="num">Set Ukuran</th>
              <th className="num">Vol Olahan (m³)</th>
              {!isGerg && <th className="num">Berat (ton)</th>}
              <th className="num">Rendemen</th>
              <th>Keterangan</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={10} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                <m.icon size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
                Belum ada produksi {m.label}
              </td></tr>
            ) : rows.map(r => (
              <tr key={r.id} className="cursor-pointer" onClick={() => lihat(r.id)}>
                <td className="text-xs">
                  {r.tanggal ? new Date(r.tanggal).toLocaleDateString('id-ID') : '-'}
                  {/* catatan stok awal, bukan kegiatan produksi */}
                  {r.saldo_awal && (
                    <span className="badge text-xs ml-1.5"
                      style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc' }}
                      title="Stok awal; dihitung sebagai stok, tidak dihitung sebagai hasil produksi maupun rendemen">
                      Saldo Awal
                    </span>
                  )}
                </td>
                <td className="text-xs">
                  <span className="badge text-xs" style={r.kode_tpk === 'TPKO-KM1'
                    ? { background: '#ede9fe', color: '#6d28d9', border: '1px solid #c4b5fd' }
                    : { background: '#ecfdf5', color: '#047857', border: '1px solid #6ee7b7' }}>
                    {namaTpk(daftar, r.kode_tpk)}
                  </span>
                </td>
                <td className="num font-mono">{fmtN(r.batang)}</td>
                <td className="num font-mono">{fmtV(r.bahan_baku_m3)}</td>
                <td className="num font-mono">{fmtN(r.hasil_count)}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume_olahan_m3)}</td>
                {!isGerg && <td className="num font-mono">{r.berat_ton ? fmtT(r.berat_ton) : '-'}</td>}
                <td className="num font-mono" style={{ color: r.rendemen != null && r.rendemen <= 100 ? '#0d9488' : '#dc2626' }}>
                  {r.rendemen != null ? `${fmtT(r.rendemen)}%` : '-'}
                </td>
                <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                <td onClick={e => e.stopPropagation()}>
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

      {detail && <ProduksiDetailModal jenis={jenis} d={detail}
        onClose={() => setDetail(null)}
        onSaved={() => { setDetail(null); onChanged() }} />}
    </div>
  )
}

function ProduksiDetailModal({ jenis, d, onClose, onSaved }) {
  const isGerg = jenis === 'gergajian'
  const { user } = useAuth()
  const isSuper = user?.role === 'superadmin'
  const [edit, setEdit] = useState(false)
  const [rows, setRows] = useState(() => (d.hasil || []).map(h => ({ ...h })))
  // header.tanggal dari jsonify = string GMT ("Thu, 23 Jul 2026…") → normalisasi YYYY-MM-DD.
  const toYMD = (v) => {
    if (!v) return ''
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return String(v).slice(0, 10)
    const dt = new Date(v)
    return isNaN(dt) ? '' : dt.toISOString().slice(0, 10)
  }
  const [tanggal, setTanggal] = useState(toYMD(d.header?.tanggal))
  const [keterangan, setKeterangan] = useState(d.header?.keterangan || '')
  const [saving, setSaving] = useState(false)

  const setR = (i, k, v) => setRows(rs => rs.map((r, idx) => idx === i ? { ...r, [k]: v } : r))
  const rmR = (i) => setRows(rs => rs.filter((_, idx) => idx !== i))
  // Tambah set ukuran hasil baru saat edit (ikut kelompok baris terakhir).
  const addR = () => setRows(rs => [...rs, isGerg
    ? { kelompok_jenis: rs[rs.length - 1]?.kelompok_jenis || 'Meranti', jenis_kayu: '',
        no_po_ko: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_olahan_m3: '', keterangan: '' }
    : { no_po_ko: '', volume_olahan_m3: '', berat_ton: '', keterangan: '' }])

  // Vol per baris (override manual > dimensi utk gergajian), dibulatkan 4 desimal.
  const rowVol = (h) => {
    if (isGerg) {
      const man = String(h.volume_olahan_m3 ?? '').trim()
      let v
      if (man !== '') v = Number(h.volume_olahan_m3)
      else v = (Number(h.tebal_cm) / 100) * (Number(h.lebar_cm) / 100) * Number(h.panjang_m) * Number(h.jumlah_keping)
      return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
    }
    return Math.round((Number(h.volume_olahan_m3) || 0) * 1e4) / 1e4
  }
  const totalVol = Math.round(rows.reduce((a, h) => a + rowVol(h), 0) * 1e4) / 1e4

  const simpan = async () => {
    if (!rows.length) return toast.error('Minimal 1 set ukuran hasil')
    setSaving(true)
    try {
      const hasil = rows.map(h => isGerg
        ? { kelompok_jenis: h.kelompok_jenis, jenis_kayu: h.jenis_kayu, tebal_cm: h.tebal_cm,
            lebar_cm: h.lebar_cm, panjang_m: h.panjang_m, jumlah_keping: h.jumlah_keping,
            volume_olahan_m3: String(h.volume_olahan_m3 ?? '').trim() !== '' ? Number(h.volume_olahan_m3) : undefined,
            keterangan: h.keterangan }
        : { volume_olahan_m3: h.volume_olahan_m3, berat_ton: h.berat_ton, keterangan: h.keterangan })
      await api.put(`/industri/produksi/${d.id}`, { tanggal, keterangan, hasil })
      toast.success('Produksi diperbarui'); onSaved()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-3xl w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Detail Produksi #{d.id}</span>
          <div className="flex items-center gap-2">
            {isSuper && isGerg && !edit && (
              <button className="btn btn-secondary btn-sm" onClick={() => setEdit(true)}><Edit2 size={13} /> Edit</button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
          </div>
        </div>

        {edit && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
            <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Tanggal</label>
              <input type="date" className="input" value={tanggal} onChange={e => setTanggal(e.target.value)} /></div>
            <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Keterangan</label>
              <input className="input" value={keterangan} onChange={e => setKeterangan(e.target.value)} placeholder="Opsional…" /></div>
          </div>
        )}

        <div className="text-xs mb-2" style={{ color: 'var(--c-text2)' }}>
          Bahan Baku ({d.bahan?.length || 0} batang)
        </div>
        <div className="overflow-x-auto mb-4">
          <table className="tbl">
            <thead><tr><th>ID Kayu</th><th>Kelompok</th><th>Jenis</th><th>SKSHHK</th><th className="num">Volume (m³)</th></tr></thead>
            <tbody>
              {(d.bahan || []).map(b => (
                <tr key={b.id}>
                  <td className="font-mono text-xs">{b.id_kayu}{b.is_bucking ? ' (potongan)' : ''}</td>
                  <td className="text-xs">{b.kelompok_jenis || '-'}</td>
                  <td className="text-xs">{b.jenis || '-'}</td>
                  <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{b.no_skshhk || '-'}</td>
                  <td className="num font-mono">{fmtV(b.volume_m3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="text-xs mb-2 flex items-center justify-between" style={{ color: 'var(--c-text2)' }}>
          <span>Hasil Produksi ({rows.length} set)</span>
          <span>Vol olahan: <span className="font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtV(totalVol)} m³</span></span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              {isGerg
                ? <tr><th>No. Po.KO</th><th>Kelompok</th><th>Jenis Kayu</th>{edit ? <><th className="num">T</th><th className="num">L</th><th className="num">P</th></> : <th>Ukuran (T×L×P)</th>}<th className="num">Keping</th><th className="num">Vol (m³)</th>{edit && <th></th>}</tr>
                : <tr><th>No. Po.KO</th><th className="num">Vol (m³)</th><th className="num">Berat (ton)</th><th>Keterangan</th></tr>}
            </thead>
            <tbody>
              {rows.map((h, i) => isGerg ? (
                <tr key={h.id ?? i}>
                  {edit ? (
                    <>
                      <td><input className="input" value={h.no_po_ko || ''} placeholder="Po-KO/001"
                        onChange={e => setR(i, 'no_po_ko', e.target.value)} /></td>
                      <td><select className="input" value={h.kelompok_jenis || ''} onChange={e => setR(i, 'kelompok_jenis', e.target.value)}>
                        {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                      </select></td>
                      <td><input className="input" value={h.jenis_kayu || ''} onChange={e => setR(i, 'jenis_kayu', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.tebal_cm ?? ''} onChange={e => setR(i, 'tebal_cm', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.lebar_cm ?? ''} onChange={e => setR(i, 'lebar_cm', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="input font-mono" value={h.panjang_m ?? ''} onChange={e => setR(i, 'panjang_m', e.target.value)} /></td>
                      <td><input type="number" className="input font-mono" value={h.jumlah_keping ?? ''} onChange={e => setR(i, 'jumlah_keping', e.target.value)} /></td>
                      <td><input type="number" step="0.0001" className="input font-mono" value={h.volume_olahan_m3 ?? ''} onChange={e => setR(i, 'volume_olahan_m3', e.target.value)} placeholder="auto" title="Kosongkan = otomatis dari dimensi" /></td>
                      <td><button className="btn btn-secondary btn-sm" onClick={() => rmR(i)} disabled={rows.length <= 1}><X size={13} /></button></td>
                    </>
                  ) : (
                    <>
                      <td className="font-mono text-xs">{h.no_po_ko || '-'}</td>
                      <td className="text-xs">{h.kelompok_jenis || '-'}</td>
                      <td className="text-xs">{h.jenis_kayu || '-'}</td>
                      <td className="font-mono text-xs">{h.tebal_cm != null ? `${fmtT(h.tebal_cm)}×${fmtT(h.lebar_cm)}×${fmtT(h.panjang_m)}` : '-'}</td>
                      <td className="num font-mono">{h.jumlah_keping != null ? fmtN(h.jumlah_keping) : '-'}</td>
                      <td className="num font-mono font-bold">{fmtV(rowVol(h))}</td>
                    </>
                  )}
                </tr>
              ) : (
                <tr key={h.id ?? i}>
                  <td className="font-mono text-xs">{h.no_po_ko || '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(h.volume_olahan_m3)}</td>
                  <td className="num font-mono">{h.berat_ton != null ? fmtT(h.berat_ton) : '-'}</td>
                  <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{h.keterangan || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {edit && (
          <button className="btn btn-secondary btn-sm mt-2 w-full" onClick={addR} disabled={saving}>
            <Plus size={13} /> Tambah Set Ukuran Hasil
          </button>
        )}

        {edit && (
          <div className="flex items-center justify-end gap-2 mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => { setEdit(false); setRows((d.hasil || []).map(h => ({ ...h }))) }} disabled={saving}>Batal</button>
            <button className="btn btn-primary btn-sm" onClick={simpan} disabled={saving}>
              {saving ? <><RefreshCw size={13} className="animate-spin" /> Menyimpan…</> : <><Save size={13} /> Simpan</>}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Rekap ───────────────────────────────────────────────────────────────────
const BULAN_NAMA = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function TabRekap() {
  const { tpk, daftar } = useTpk()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [rentang, setRentang] = useState({ dari: '', ke: '' })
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

function RekapTpk({ kode, nama, tahun, bulan, rentang = {} }) {
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get('/industri/rekap', { params: pTgl(rentang, { tpk: kode, tahun, bulan }) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat rekap ' + nama))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kode, tahun, bulan, rentang.dari, rentang.ke])

  const kelLabel = k => k === 'Meranti' ? 'Meranti' : k === 'RC' ? 'Rimba Campuran' : k
  const totBahan = (d?.stok_bahan_baku || []).reduce((a, r) => a + (r.stok || 0), 0)
  const totProd = (d?.stok_produk || []).reduce((a, r) => a + (r.stok || 0), 0)

  return (
    <div className="space-y-4 rounded-xl p-3" style={{ border: '2px solid var(--c-border)' }}>
      <div className="flex flex-wrap items-center gap-2 font-bold" style={{ color: 'var(--c-accent)' }}>
        <MapPin size={16} /> {nama}
        {d?.periode && (
          <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>
            · {d.periode.dari} s/d {d.periode.sampai}
            {d.periode.mode === 'rentang'
              ? ` (pembanding ${d.periode.pembanding_dari} s/d ${d.periode.pembanding_sampai})`
              : ''}
          </span>
        )}
      </div>
      {loading && !d ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi label="Stok Bahan Baku" value={`${fmtV(totBahan)} m³`} icon={Package} color="var(--c-accent)" />
            <Kpi label="Stok Produk Olahan" value={`${fmtV(totProd)} m³`} icon={Boxes} color="#0d9488" />
          </div>

          {/* Stok bahan baku per kelompok */}
          <div className="card p-4">
            <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Stok Bahan Baku per Kelompok Jenis</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Kelompok</th><th className="num">Kayu Masuk (m³)</th><th className="num">Dipakai Produksi (m³)</th><th className="num">Stok (m³)</th></tr></thead>
                <tbody>
                  {(d?.stok_bahan_baku || []).length === 0 ? (
                    <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (d.stok_bahan_baku).map((r, i) => (
                    <tr key={i}>
                      <td>{kelLabel(r.kelompok)}</td>
                      <td className="num font-mono">{fmtV(r.masuk)}</td>
                      <td className="num font-mono">{fmtV(r.dipakai)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.stok)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stok produk per jenis + kelompok */}
          <div className="card p-4">
            <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Stok Produk Olahan (per Jenis + Kelompok)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis Produksi</th><th>Kelompok</th><th className="num">Diproduksi (m³)</th><th className="num">Terjual (m³)</th><th className="num">Stok (m³)</th><th className="num">Stok Berat (ton)</th></tr></thead>
                <tbody>
                  {(d?.stok_produk || []).length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada data</td></tr>
                  ) : (d.stok_produk).map((r, i) => (
                    <tr key={i}>
                      <td className="capitalize">{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="text-xs">{r.kelompok === '-' ? '-' : kelLabel(r.kelompok)}</td>
                      <td className="num font-mono">{fmtV(r.produksi)}</td>
                      <td className="num font-mono">{fmtV(r.terjual)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.stok)}</td>
                      <td className="num font-mono">{r.berat_stok ? fmtT(r.berat_stok) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Produksi periode */}
          <div className="card p-4">
            <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Produksi (Volume Olahan m³)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis</th><th className="num">Bulan Lalu</th><th className="num">Bulan Ini ({BULAN_NAMA[bulan]})</th><th className="num">s.d Bulan Ini</th></tr></thead>
                <tbody>
                  {(d?.produksi_periode || []).map((r, i) => (
                    <tr key={i}>
                      <td>{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="num font-mono">{fmtV(r.bulan_lalu)}</td>
                      <td className="num font-mono font-bold">{fmtV(r.bulan_ini)}</td>
                      <td className="num font-mono">{fmtV(r.sd_bulan_ini)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Penjualan periode */}
          <div className="card p-4">
            <div className="font-bold text-sm mb-3" style={{ color: 'var(--c-text)' }}>Penjualan Produk (Volume m³)</div>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Jenis</th><th className="num">Bulan Lalu</th><th className="num">Bulan Ini</th><th className="num">s.d Bulan Ini</th><th className="num">Nilai s.d Bulan Ini</th></tr></thead>
                <tbody>
                  {(d?.penjualan_periode || []).map((r, i) => (
                    <tr key={i}>
                      <td>{JENIS_META[r.jenis]?.label || r.jenis}</td>
                      <td className="num font-mono">{fmtV(r.bulan_lalu)}</td>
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

// ─── Penjualan Produk Olahan ─────────────────────────────────────────────────
function TabPenjualan() {
  const { tpk } = useTpk()
  const [ringkasan, setRingkasan] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rentang, setRentang] = useState({ dari: '', ke: '' })
  useEffect(() => {
    api.get('/industri/penjualan-olahan/ringkasan', { params: pTpk(tpk) }).then(r => setRingkasan(r.data)).catch(() => {})
  }, [refreshKey])
  const onChanged = () => setRefreshKey(k => k + 1)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.entries(JENIS_META).map(([key, meta]) => {
          const r = ringkasan?.[key] || {}
          const Icon = meta.icon
          return (
            <div key={key} className="card p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{meta.label}</div>
                <Icon size={16} style={{ color: meta.color }} />
              </div>
              <div className="font-bold font-mono text-lg mt-1" style={{ color: meta.color }}>{fmtV(r.volume)} m³</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>
                {fmtN(r.n || 0)} transaksi{r.nilai ? ` · Rp ${fmtN(Math.round(r.nilai))}` : ''}
              </div>
            </div>
          )
        })}
      </div>
      <PenjualanForm onSaved={onChanged} />
      <PenjualanList refreshKey={refreshKey} onChanged={onChanged}
        rentang={rentang} onRentang={setRentang} />
    </div>
  )
}

// Draf penjualan ditahan per peramban; dihapus begitu penjualan tersimpan.
const DRAF_JUAL = 'sipuhh_industri_draf_jual'

function PenjualanForm({ onSaved }) {
  const { tpk, daftar } = useTpk()
  const today = new Date().toISOString().slice(0, 10)
  const blank = () => ({
    tanggal: today, jenis_produksi: 'gergajian', kode_pembeli: '',
    kode_tpk: tpk || tpkBawaan('gergajian'),
    no_dokumen: '', harga_satuan: '',
    tujuan_bongkar: '', alamat_bongkar: '', keterangan: '',
  })
  // Satu dokumen boleh memuat beberapa kelompok jenis & set ukuran.
  const blankItem = () => ({
    kelompok_jenis: 'Meranti', jenis_kayu: '', no_po_ko: '',
    tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '',
    volume_m3: '', berat_ton: '', keterangan: '',
  })
  const [f, setF] = useState(blank)
  const [items, setItems] = useState([blankItem()])
  const [pembeli, setPembeli] = useState([])
  const [saving, setSaving] = useState(false)
  const [draf, setDraf] = useState(null)        // {waktu} bila ada draf tertahan

  // Draf ditahan di peramban ini saja; isinya belum masuk basis data sampai
  // tombol Simpan ditekan. Semua akses dibungkus try/catch karena penyimpanan
  // peramban bisa ditolak (mode privat, setelan situs).
  const bacaDraf = () => {
    try {
      const t = localStorage.getItem(DRAF_JUAL)
      return t ? JSON.parse(t) : null
    } catch { return null }
  }
  const tulisDraf = (isi) => {
    try { localStorage.setItem(DRAF_JUAL, JSON.stringify(isi)); return true }
    catch { return false }
  }
  const buangDraf = () => {
    try { localStorage.removeItem(DRAF_JUAL) } catch { /* abaikan */ }
    setDraf(null)
  }

  const simpanDraf = () => {
    const isi = { f, items, waktu: new Date().toISOString() }
    if (!tulisDraf(isi)) return toast.error('Peramban menolak menyimpan draf')
    setDraf({ waktu: isi.waktu })
    toast.success(`Draf ditahan · ${items.filter(x => volItem(x) > 0).length} set ukuran`)
  }

  // Pulihkan draf sekali saat form dibuka.
  useEffect(() => {
    const d = bacaDraf()
    if (!d) return
    if (d.f) setF(s => ({ ...s, ...d.f }))
    if (Array.isArray(d.items) && d.items.length) setItems(d.items)
    setDraf({ waktu: d.waktu })
  }, [])
  const set = (k, v) => setF(s => ({ ...s, [k]: v }))
  const setI = (i, k, v) => setItems(xs => xs.map((x, idx) => idx === i ? { ...x, [k]: v } : x))
  const addI = () => setItems(xs => [...xs, blankItem()])
  const rmI  = (i) => setItems(xs => xs.filter((_, idx) => idx !== i))

  const [stok, setStok] = useState({})
  // stok yang ditampilkan & diperiksa adalah stok di TPK penjualan ini
  const loadStok = (kode = f.kode_tpk) => api.get('/industri/stok-produk', { params: pTpk(kode) })
    .then(r => setStok(r.data || {})).catch(() => {})
  useEffect(() => {
    api.get('/industri/pembeli-list').then(r => setPembeli(r.data)).catch(() => {})
    loadStok()
  }, [])

  const isGerg = f.jenis_produksi === 'gergajian'

  // Volume tiap set ukuran: gergajian dihitung dari dimensi, kecuali diisi
  // manual. Rumusnya sama dengan hasil produksi.
  const volItem = (x) => {
    const man = Number(x.volume_m3)
    if (man > 0) return man
    if (!isGerg) return 0
    const v = (Number(x.tebal_cm) / 100) * (Number(x.lebar_cm) / 100)
            * Number(x.panjang_m) * Number(x.jumlah_keping)
    return Number.isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
  }
  const totalVol = Math.round(items.reduce((a, x) => a + volItem(x), 0) * 1e4) / 1e4
  const nilai = totalVol * (Number(f.harga_satuan) || 0)

  // Stok diperiksa per kelompok, sesuai isi set ukuran.
  const sj = stok[f.jenis_produksi] || { per_kelompok: {}, total: 0 }
  const perKel = items.reduce((a, x) => {
    const k = x.kelompok_jenis || ''
    a[k] = Math.round(((a[k] || 0) + volItem(x)) * 1e4) / 1e4
    return a
  }, {})
  const kurang = Object.entries(perKel).filter(([k, v]) => {
    if (v <= 0) return false
    const ada = k ? (sj.per_kelompok?.[k] ?? 0) : (sj.total ?? 0)
    return v > ada + 1e-6
  })
  const stokKurang = kurang.length > 0
  const stokTersedia = sj.total ?? 0

  const save = async () => {
    if (!f.tanggal) return toast.error('Tanggal wajib diisi')
    if (!f.kode_pembeli) return toast.error('Pilih pembeli')
    const isi = items.filter(x => volItem(x) > 0)
    if (!isi.length) return toast.error('Isi minimal 1 set ukuran dengan volume > 0')
    setSaving(true)
    try {
      await api.post('/industri/penjualan-olahan', {
        ...f,
        items: isi.map(x => ({ ...x, volume_m3: volItem(x) })),
      })
      toast.success(`Penjualan tersimpan · ${isi.length} set ukuran`)
      setF(blank()); setItems([blankItem()]); buangDraf(); loadStok(); onSaved()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <ShoppingCart size={16} style={{ color: 'var(--c-accent)' }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Input Penjualan Produk Olahan</span>
        <button className="btn btn-secondary btn-sm ml-auto" onClick={loadStok} title="Muat ulang stok">
          <RefreshCw size={12} /> Stok
        </button>
      </div>

      {/* Stok siap jual — cegah bingung "stok tidak cukup" */}
      <div className="rounded-lg p-2.5 mb-3 flex items-center gap-3 flex-wrap"
        style={{ background: stokKurang ? 'var(--c-danger-bg,#fee2e2)' : 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text2)' }}>STOK SIAP JUAL</span>
        <span className="font-mono font-bold text-sm" style={{ color: stokKurang ? 'var(--c-danger)' : 'var(--c-accent)' }}>
          {fmtV(stokTersedia)} m³
        </span>
        <span style={{ fontSize: 11, color: 'var(--c-text2)' }}>
          ({JENIS_META[f.jenis_produksi]?.label || f.jenis_produksi} · {namaTpk(daftar, f.kode_tpk)})
        </span>
        {isGerg && Object.keys(sj.per_kelompok || {}).length > 0 && (
          <span style={{ fontSize: 11, color: 'var(--c-text3)' }}>
            Rincian: {Object.entries(sj.per_kelompok).map(([k, v]) =>
              `${k === 'RC' ? 'Rimba Campuran' : k} ${fmtV(v)}`).join(' · ')} m³
          </span>
        )}
        {stokKurang && (
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-danger)' }}>
            ⚠ Melebihi stok: {kurang.map(([k, v]) =>
              `${k || 'tanpa kelompok'} ${fmtV(v)} m³`).join(' · ')}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div>
          <label style={lbl}>Tanggal *</label>
          <input type="date" className="input" value={f.tanggal} onChange={e => set('tanggal', e.target.value)} />
        </div>
        <div>
          <label style={lbl}>TPK *</label>
          <select className="input" value={f.kode_tpk} onChange={e => {
            set('kode_tpk', e.target.value); loadStok(e.target.value)
          }}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
        </div>
        <div>
          <label style={lbl}>Jenis Produk *</label>
          <select className="input" value={f.jenis_produksi} onChange={e => {
            const j = e.target.value
            // tanpa pilihan TPK di portal, TPK ikut bawaan jenis produknya
            setF(x => ({ ...x, jenis_produksi: j, kode_tpk: tpk || tpkBawaan(j) }))
            if (!tpk) loadStok(tpkBawaan(j))
          }}>
            {Object.entries(JENIS_META).map(([k, meta]) => <option key={k} value={k}>{meta.label}</option>)}
          </select>
        </div>
        <div className="md:col-span-2">
          <label style={lbl}>Pembeli *</label>
          <select className="input" value={f.kode_pembeli} onChange={e => set('kode_pembeli', e.target.value)}>
            <option value="">- Pilih Pembeli -</option>
            {pembeli.map(p => <option key={p.kode_pembeli} value={p.kode_pembeli}>{p.nama_pembeli}</option>)}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mt-3">
        <div><label style={lbl}>No. Dokumen</label>
          <input className="input" value={f.no_dokumen} onChange={e => set('no_dokumen', e.target.value)} placeholder="Nota/Faktur…" /></div>
        <div><label style={lbl}>Harga Satuan (Rp/m³)</label>
          <input type="number" step="1" className="input font-mono" value={f.harga_satuan} onChange={e => set('harga_satuan', e.target.value)} placeholder="0" /></div>
        <div><label style={lbl}>Keterangan</label>
          <input className="input" value={f.keterangan} onChange={e => set('keterangan', e.target.value)} placeholder="Opsional…" /></div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
        <div><label style={lbl}>Tujuan / Loka Bongkar</label>
          <input className="input" value={f.tujuan_bongkar} onChange={e => set('tujuan_bongkar', e.target.value)} placeholder="Nama tujuan / lokasi bongkar…" /></div>
        <div className="md:col-span-2"><label style={lbl}>Alamat Loka Bongkar</label>
          <input className="input" value={f.alamat_bongkar} onChange={e => set('alamat_bongkar', e.target.value)} placeholder="Alamat lengkap lokasi bongkar…" /></div>
      </div>
      {/* Set ukuran: boleh beberapa kelompok jenis dalam satu dokumen */}
      <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <span className="font-bold text-xs uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>
            Set Ukuran yang Dijual
          </span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={simpanDraf}
              title="Tahan dulu isian ini; belum masuk basis data sampai penjualan disimpan">
              <Save size={13} /> Simpan Sementara
            </button>
            <button className="btn btn-secondary btn-sm" onClick={addI}>
              <Plus size={13} /> Tambah Set Ukuran
            </button>
          </div>
        </div>

        {draf && (
          <div className="rounded-lg p-2.5 mb-2 flex items-center gap-3 flex-wrap text-xs"
            style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', color: '#0369a1' }}>
            <span className="font-bold">Draf tertahan</span>
            <span>disimpan {new Date(draf.waktu).toLocaleString('id-ID')} · belum masuk basis data</span>
            <button className="btn btn-secondary btn-sm ml-auto" onClick={() => {
              buangDraf(); setF(blank()); setItems([blankItem()])
            }}>
              <Trash2 size={13} /> Buang Draf
            </button>
          </div>
        )}

        <div className="space-y-2">
          {items.map((x, i) => (
            <div key={i} className="rounded-lg p-2"
              style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              {isGerg ? (
                <div className="grid grid-cols-2 md:grid-cols-9 gap-2 items-end">
                  <div><label style={lbl}>Kelompok</label>
                    <select className="input" value={x.kelompok_jenis}
                      onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></div>
                  <div><label style={lbl}>Jenis Kayu</label>
                    <input className="input" value={x.jenis_kayu}
                      onChange={e => setI(i, 'jenis_kayu', e.target.value)} placeholder="Meranti…" /></div>
                  <div><label style={lbl}>No. Po.KO</label>
                    <input className="input" value={x.no_po_ko}
                      onChange={e => setI(i, 'no_po_ko', e.target.value)} placeholder="Po-KO/001" /></div>
                  <div><label style={lbl}>Tebal (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.tebal_cm}
                      onChange={e => setI(i, 'tebal_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Lebar (cm)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.lebar_cm}
                      onChange={e => setI(i, 'lebar_cm', e.target.value)} /></div>
                  <div><label style={lbl}>Panjang (m)</label>
                    <input type="number" step="0.01" className="input font-mono" value={x.panjang_m}
                      onChange={e => setI(i, 'panjang_m', e.target.value)} /></div>
                  <div><label style={lbl}>Keping</label>
                    <input type="number" className="input font-mono" value={x.jumlah_keping}
                      onChange={e => setI(i, 'jumlah_keping', e.target.value)} /></div>
                  <div><label style={lbl}>Volume (m³)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.volume_m3}
                      onChange={e => setI(i, 'volume_m3', e.target.value)}
                      placeholder={volItem(x) ? fmtV(volItem(x)) : 'auto'}
                      title="Kosongkan = otomatis dari dimensi" /></div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-mono font-bold flex-1" style={{ color: 'var(--c-accent)' }}>
                      {fmtV(volItem(x))}
                    </span>
                    <button className="btn btn-secondary btn-sm" onClick={() => rmI(i)}
                      disabled={items.length <= 1}><X size={13} /></button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
                  <div><label style={lbl}>Kelompok</label>
                    <select className="input" value={x.kelompok_jenis}
                      onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      <option value="">- Semua -</option>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></div>
                  <div><label style={lbl}>No. Po.KO</label>
                    <input className="input" value={x.no_po_ko}
                      onChange={e => setI(i, 'no_po_ko', e.target.value)} placeholder="Po-KO/001" /></div>
                  <div><label style={lbl}>Berat (ton)</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.berat_ton}
                      onChange={e => setI(i, 'berat_ton', e.target.value)} placeholder="0" /></div>
                  <div><label style={lbl}>Volume (m³) *</label>
                    <input type="number" step="0.0001" className="input font-mono" value={x.volume_m3}
                      onChange={e => setI(i, 'volume_m3', e.target.value)} placeholder="0" /></div>
                  <div className="flex justify-end">
                    <button className="btn btn-secondary btn-sm" onClick={() => rmI(i)}
                      disabled={items.length <= 1}><X size={13} /> Hapus</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="text-xs flex gap-4 flex-wrap" style={{ color: 'var(--c-text2)' }}>
          <span>Total Volume: <span className="font-mono font-bold" style={{ color: 'var(--c-text)' }}>{fmtV(totalVol)} m³</span></span>
          <span>Nilai: <span className="font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{nilai > 0 ? `Rp ${fmtN(Math.round(nilai))}` : '-'}</span></span>
        </div>
        <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
          {saving ? <RefreshCw size={13} className="animate-spin" /> : <><Save size={13} /> Simpan</>}
        </button>
      </div>
    </div>
  )
}

function PenjualanList({ refreshKey, onChanged, rentang = {}, onRentang }) {
  const { tpk } = useTpk()
  const [d, setD] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [del, setDel] = useState(null)
  const [rinci, setRinci] = useState(null)      // {header, items}
  const [muatRinci, setMuatRinci] = useState(false)

  const buka = async (id) => {
    setMuatRinci(true)
    try {
      const { data } = await api.get(`/industri/penjualan-olahan/${id}`)
      setRinci(data)
    } catch { toast.error('Gagal memuat rincian penjualan') }
    finally { setMuatRinci(false) }
  }

  useEffect(() => {
    setLoading(true)
    api.get('/industri/penjualan-olahan', { params: pTgl(rentang, pTpk(tpk, { page, per_page: 25 })) })
      .then(r => setD(r.data))
      .catch(() => toast.error('Gagal memuat penjualan'))
      .finally(() => setLoading(false))
  }, [page, refreshKey, rentang.dari, rentang.ke])

  useEffect(() => { setPage(1) }, [rentang.dari, rentang.ke])

  const hapus = async (id) => {
    if (!confirm('Hapus penjualan ini?')) return
    setDel(id)
    try {
      await api.delete(`/industri/penjualan-olahan/${id}`)
      toast.success('Data dihapus'); onChanged()
    } catch { toast.error('Gagal menghapus') }
    finally { setDel(null) }
  }

  if (loading && !d) return <Loading />
  const rows = d?.data || []
  const pg = d?.pagination || {}

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
          Riwayat Penjualan <span className="text-xs font-normal" style={{ color: 'var(--c-text2)' }}>· {fmtN(pg.total)} transaksi</span>
        </span>
      </div>
      {onRentang && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <FilterTanggal nilai={rentang} onUbah={onRentang} label="Tanggal penjualan" />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Tanggal</th><th>Jenis</th><th>No. Dok</th><th>Pembeli</th>
              <th>Tujuan Bongkar</th>
              <th className="num">Volume (m³)</th><th></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                <ShoppingCart size={32} className="mx-auto mb-2" style={{ color: 'var(--c-text3)' }} />
                Belum ada penjualan produk
              </td></tr>
            ) : rows.map(r => (
              <tr key={r.id} onClick={() => buka(r.id)} style={{ cursor: 'pointer' }}
                title="Klik untuk melihat rincian set ukuran">
                <td className="text-xs">{r.tanggal ? new Date(r.tanggal).toLocaleDateString('id-ID') : '-'}</td>
                <td className="text-xs">{JENIS_META[r.jenis_produksi]?.label || r.jenis_produksi}</td>
                <td className="font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{r.no_dokumen || '-'}</td>
                <td className="text-xs">{r.pembeli || r.kode_pembeli || '-'}</td>
                <td className="text-xs" title={r.alamat_bongkar || ''}>{r.tujuan_bongkar || '-'}</td>
                <td className="num font-mono font-bold">{fmtV(r.volume_m3)}</td>
                <td onClick={e => e.stopPropagation()}>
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
      {muatRinci && (
        <div className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,.35)' }}>
          <RefreshCw size={22} className="animate-spin" style={{ color: '#fff' }} />
        </div>
      )}
      {rinci && <PenjualanDetailModal d={rinci} onClose={() => setRinci(null)} />}
    </div>
  )
}

// ─── LMKB / LMHHOK ───────────────────────────────────────────────────────────
const DOKUMEN = [
  ['kb',    'LMKB - Mutasi Kayu Bulat',        'TPK Industri · per kelompok jenis & kelas diameter'],
  ['hhok',  'LMHHOK - TPK Industri',           'Mutasi hasil hutan olahan (pcs / m³ / ton)'],
  ['tpko',  'LMHHOK - TP-KO',                  'Mutasi hasil olahan di TP-KO'],
  ['surat', 'Surat Pengantar (Word)',          'Pengantar pengiriman LMKB & LMHHOK'],
]

// ─── DKDS Kayu Olahan — dokumen tersendiri, mengurangi stok produksi ─────────
const DKDS_BLN = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function TabDKDS() {
  const { tpk, daftar } = useTpk()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [docs, setDocs] = useState([])
  const [mut, setMut] = useState(null)
  const [stok, setStok] = useState({})
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState(false)
  const [detail, setDetail] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      const [d, m, s] = await Promise.all([
        api.get('/industri/dkds', { params: pTpk(tpk, { tahun, bulan }) }),
        api.get('/industri/mutasi-olahan', { params: pTpk(tpk, { tahun, bulan }) }),
        api.get('/industri/dkds/stok', { params: pTpk(tpk) }),
      ])
      setDocs(d.data || []); setMut(m.data); setStok(s.data || {})
    } catch { toast.error('Gagal memuat DKDS') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() /* eslint-disable-next-line */ }, [tahun, bulan])

  const dl = async (url, nama, params) => {
    try {
      const res = await api.get(url, { params, responseType: 'blob' })
      const u = URL.createObjectURL(res.data); const a = document.createElement('a')
      a.href = u; a.download = nama; a.click(); URL.revokeObjectURL(u)
    } catch { toast.error('Gagal mengunduh') }
  }
  const hapus = async (d) => {
    if (!window.confirm('Hapus DKDS ' + d.no_dkds + '? Stok produk akan dikembalikan.')) return
    try { await api.delete('/industri/dkds/' + d.id); toast.success('DKDS dihapus'); load() }
    catch (e) { toast.error((e.response && e.response.data && e.response.data.error) || 'Gagal hapus') }
  }
  const buka = async (d) => {
    try { const { data } = await api.get('/industri/dkds/' + d.id); setDetail(data) }
    catch { toast.error('Gagal memuat detail') }
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Tahun</label>
          <select className="input" value={tahun} onChange={e => setTahun(+e.target.value)}>
            {tahunOptions().map(y => <option key={y}>{y}</option>)}
          </select></div>
        <div><label style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }}>Bulan</label>
          <select className="input" value={bulan} onChange={e => setBulan(+e.target.value)}>
            {DKDS_BLN.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
          </select></div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat
        </button>
        <div className="flex-1" />
        <button className="btn btn-primary btn-sm" onClick={() => setForm(true)}>
          <Plus size={13} /> Buat DKDS
        </button>
        <TombolPratinjau
          judul="Pratinjau & cetak LMKO (tab baru)"
          target={() => `/api/industri/mutasi-olahan/download?${new URLSearchParams(
            Object.entries(pTpk(tpk, { tahun, bulan })).filter(([, v]) => v !== '' && v != null))}`}/>
      </div>

      {/* Stok siap kirim */}
      <div className="card p-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs" style={{ color: 'var(--c-text2)' }}>
        <span style={{ fontWeight: 700 }}>STOK PRODUK SIAP KIRIM{tpk ? ' · ' + namaTpk(daftar, tpk).toUpperCase() : ' · SEMUA TPK'}</span>
        {Object.keys(stok).length === 0 ? <span>Belum ada stok produksi</span>
          : Object.entries(stok).map(([j, v]) => (
            <span key={j}>
              {(JENIS_META[j] && JENIS_META[j].label) || j}: <b style={{ color: 'var(--c-accent)' }}>{fmtV(v.total)} m³</b>
              {Object.keys(v.per_kelompok || {}).length > 0 && (
                <span style={{ color: 'var(--c-text3)' }}> ({Object.entries(v.per_kelompok).map(([k, x]) =>
                  (k === 'RC' ? 'Rimba Campuran' : k) + ' ' + fmtV(x)).join(' · ')})</span>
              )}
            </span>
          ))}
        <span style={{ color: 'var(--c-text3)' }}>· DKDS mengurangi stok ini</span>
      </div>

      {/* Mutasi LMKO */}
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm" style={{ background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)', color: 'var(--c-accent)' }}>
          Mutasi Kayu Olahan (LMKO) — {DKDS_BLN[bulan]} {tahun}
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th>
              <th className="num">Saldo Awal (m³)</th><th className="num">Produksi / Masuk (m³)</th>
              <th className="num">DKDS / Keluar (m³)</th><th className="num">Saldo Akhir (m³)</th>
              <th className="num">Jml DKDS</th>
            </tr></thead>
            <tbody>
              {!mut || mut.rows.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-6" style={{ color: 'var(--c-text3)' }}>Belum ada data</td></tr>
              ) : mut.rows.map((r, i) => (
                <tr key={i}>
                  <td className="font-semibold">{r.jenis_label}</td>
                  <td>{r.kelompok === 'RC' ? 'Rimba Campuran' : r.kelompok}</td>
                  <td className="num font-mono">{fmtV(r.saldo_awal)}</td>
                  <td className="num font-mono" style={{ color: '#16a34a' }}>{fmtV(r.masuk)}</td>
                  <td className="num font-mono" style={{ color: '#dc2626' }}>{fmtV(r.keluar)}</td>
                  <td className="num font-mono font-bold">{fmtV(r.saldo_akhir)}</td>
                  <td className="num font-mono">{r.n_dkds}</td>
                </tr>
              ))}
              {mut && mut.rows.length > 0 && (
                <tr style={{ background: '#e0f2f1', fontWeight: 700 }}>
                  <td>TOTAL</td><td></td>
                  <td className="num font-mono">{fmtV(mut.total.awal)}</td>
                  <td className="num font-mono">{fmtV(mut.total.masuk)}</td>
                  <td className="num font-mono">{fmtV(mut.total.keluar)}</td>
                  <td className="num font-mono">{fmtV(mut.total.akhir)}</td>
                  <td></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daftar DKDS */}
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm" style={{ background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)', color: 'var(--c-accent)' }}>
          Daftar DKDS — {docs.length} dokumen
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>No. DKDS</th><th>Tanggal</th><th>TPK</th><th>Penerima</th><th>Tujuan</th><th>Jenis Produk</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th></th>
            </tr></thead>
            <tbody>
              {docs.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-6" style={{ color: 'var(--c-text3)' }}>
                  Belum ada DKDS pada periode ini. Klik <b>Buat DKDS</b> untuk menerbitkan dokumen.
                </td></tr>
              ) : docs.map(d => (
                <tr key={d.id}>
                  <td className="font-mono font-semibold">{d.no_dkds}</td>
                  <td>{d.tanggal ? new Date(d.tanggal).toLocaleDateString('id-ID') : '-'}</td>
                  <td>{namaTpk(daftar, d.kode_tpk)}</td>
                  <td>{d.penerima || '-'}</td>
                  <td>{d.tujuan || '-'}</td>
                  <td>{(d.jenis || '').split(', ').filter(Boolean).map(j => (JENIS_META[j] && JENIS_META[j].label) || j).join(' · ') || '-'}</td>
                  <td className="num font-mono">{d.keping ? fmtN(d.keping) : '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(d.volume_m3)}</td>
                  <td>
                    <div className="flex gap-1 justify-end">
                      <button className="btn btn-secondary btn-sm" onClick={() => buka(d)}>Detail</button>
                      <TombolPratinjau
                        label={null}
                        judul="Pratinjau & cetak DKDS (tab baru)"
                        target={`/api/industri/dkds/${d.id}/download`}/>
                      <button className="btn btn-secondary btn-sm" onClick={() => hapus(d)}><Trash2 size={12} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs" style={{ color: 'var(--c-text3)' }}>
        DKDS = dokumen angkutan produk olahan (kayu gergajian, serpih, chipper) — <b>terpisah dari penjualan</b>.
        Setiap DKDS <b>mengurangi stok hasil produksi</b>. Mutasi LMKO mengikuti pola LMKB:
        <b> Saldo Awal + Produksi − DKDS = Saldo Akhir</b>.
      </p>

      {form && <DKDSForm stok={stok} onClose={() => setForm(false)} onSaved={() => { setForm(false); load() }} />}
      {detail && <DKDSDetail d={detail} onClose={() => setDetail(null)} onSaved={() => { setDetail(null); load() }} />}
    </div>
  )
}

function _itemBaru(jenis) {
  return jenis === 'gergajian'
    ? { jenis_produksi: 'gergajian', kelompok_jenis: 'Meranti', jenis_kayu: '', tebal_cm: '', lebar_cm: '', panjang_m: '', jumlah_keping: '', volume_m3: '', keterangan: '' }
    : { jenis_produksi: jenis, kelompok_jenis: '', volume_m3: '', berat_ton: '', keterangan: '' }
}

function _volItem(it) {
  if (it.jenis_produksi === 'gergajian') {
    const man = String(it.volume_m3 == null ? '' : it.volume_m3).trim()
    if (man !== '') return Math.round(Number(it.volume_m3) * 1e4) / 1e4 || 0
    const v = (Number(it.tebal_cm) / 100) * (Number(it.lebar_cm) / 100) * Number(it.panjang_m) * Number(it.jumlah_keping)
    return isFinite(v) && v > 0 ? Math.round(v * 1e4) / 1e4 : 0
  }
  return Math.round((Number(it.volume_m3) || 0) * 1e4) / 1e4
}

function DKDSForm({ stok, onClose, onSaved, edit }) {
  const { tpk, daftar } = useTpk()
  const today = new Date().toISOString().slice(0, 10)
  const [h, setH] = useState(() => edit ? { ...edit.header, tanggal: String(edit.header.tanggal || '').slice(0, 10) } : {
    no_dkds: '', tanggal: today, penerima: '', tujuan: '', alamat_tujuan: '',
    alat_angkut: '', jenis_kendaraan: '', no_skshhk: '', keterangan: '',
    kode_tpk: tpk || tpkBawaan('gergajian'),
  })
  // stok di TPK asal pengiriman, supaya terlihat sebelum disimpan
  const [stokTpk, setStokTpk] = useState({})
  useEffect(() => {
    if (!h.kode_tpk) return
    api.get('/industri/dkds/stok', { params: { tpk: h.kode_tpk } })
      .then(r => setStokTpk(r.data || {})).catch(() => setStokTpk({}))
  }, [h.kode_tpk])
  const [items, setItems] = useState(() => edit ? (edit.items || []).map(x => ({ ...x })) : [_itemBaru('gergajian')])
  const [saving, setSaving] = useState(false)
  const set = (k, v) => setH(s => ({ ...s, [k]: v }))
  const setI = (i, k, v) => setItems(rs => rs.map((r, idx) => idx === i ? { ...r, [k]: v } : r))
  const addI = (jenis) => setItems(rs => [...rs, _itemBaru(jenis)])
  const rmI = (i) => setItems(rs => rs.filter((_, idx) => idx !== i))
  const total = Math.round(items.reduce((a, x) => a + _volItem(x), 0) * 1e4) / 1e4

  const simpan = async () => {
    if (!h.no_dkds || !h.no_dkds.trim()) return toast.error('No. DKDS wajib diisi')
    if (!h.tanggal) return toast.error('Tanggal wajib diisi')
    if (!items.length) return toast.error('Minimal 1 rincian produk')
    setSaving(true)
    try {
      const payload = { ...h, items }
      if (edit) await api.put('/industri/dkds/' + edit.header.id, payload)
      else await api.post('/industri/dkds', payload)
      toast.success(edit ? 'DKDS diperbarui' : 'DKDS tersimpan'); onSaved()
    } catch (e) { toast.error((e.response && e.response.data && e.response.data.error) || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-5xl w-full max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
            {edit ? 'Edit DKDS' : 'Buat DKDS Kayu Olahan'}
          </span>
          <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div className="rounded-lg p-2.5 mb-3 flex flex-wrap items-center gap-3 text-xs"
          style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)', color: 'var(--c-text2)' }}>
          <label style={lbl}>TPK Asal *</label>
          <select className="input text-sm" style={{ width: 200 }} value={h.kode_tpk || ''}
            onChange={e => set('kode_tpk', e.target.value)}>
            {daftar.map(t => <option key={t.kode_tpk} value={t.kode_tpk}>{t.nama_tpk}</option>)}
          </select>
          <span>Stok siap kirim di TPK ini:</span>
          {Object.keys(stokTpk).length === 0 ? <b>kosong</b>
            : Object.entries(stokTpk).map(([j, v]) => (
              <span key={j}>{(JENIS_META[j] && JENIS_META[j].label) || j}{' '}
                <b className="font-mono" style={{ color: 'var(--c-accent)' }}>{fmtV(v.total)} m³</b></span>
            ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div><label style={lbl}>No. DKDS *</label>
            <input className="input font-mono" value={h.no_dkds || ''} onChange={e => set('no_dkds', e.target.value)} placeholder="mis. 01/DKDS/ITCI/2026" /></div>
          <div><label style={lbl}>Tanggal *</label>
            <input type="date" className="input" value={h.tanggal || ''} onChange={e => set('tanggal', e.target.value)} /></div>
          <div><label style={lbl}>No. SKSHHK</label>
            <input className="input font-mono" value={h.no_skshhk || ''} onChange={e => set('no_skshhk', e.target.value)} /></div>
          <div><label style={lbl}>Penerima</label>
            <input className="input" value={h.penerima || ''} onChange={e => set('penerima', e.target.value)} /></div>
          <div><label style={lbl}>Tujuan</label>
            <input className="input" value={h.tujuan || ''} onChange={e => set('tujuan', e.target.value)} /></div>
          <div><label style={lbl}>Alamat Tujuan</label>
            <input className="input" value={h.alamat_tujuan || ''} onChange={e => set('alamat_tujuan', e.target.value)} /></div>
          <div><label style={lbl}>Identitas Alat Angkut</label>
            <input className="input" value={h.alat_angkut || ''} onChange={e => set('alat_angkut', e.target.value.toUpperCase())} placeholder="No. polisi…" /></div>
          <div><label style={lbl}>Jenis Kendaraan</label>
            <select className="input" value={h.jenis_kendaraan || ''} onChange={e => set('jenis_kendaraan', e.target.value)}>
              <option value="">- Pilih -</option>
              {['TRUCK', 'TRUCK FUSO', 'LOGGING', 'PONTON', 'TONGKANG'].map(k => <option key={k} value={k}>{k}</option>)}
            </select></div>
        </div>

        <div className="flex items-center justify-between mt-4 mb-2">
          <span className="text-xs font-bold" style={{ color: 'var(--c-text2)' }}>Rincian Produk ({items.length})</span>
          <div className="flex gap-1">
            {['gergajian', 'serpih', 'chipper'].map(j => (
              <button key={j} className="btn btn-secondary btn-sm" onClick={() => addI(j)}>
                <Plus size={12} /> {(JENIS_META[j] && JENIS_META[j].label) || j}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th><th>Jenis Kayu</th>
              <th className="num">T (cm)</th><th className="num">L (cm)</th><th className="num">P (m)</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th className="num">Berat (ton)</th><th></th>
            </tr></thead>
            <tbody>
              {items.map((it, i) => {
                const gerg = it.jenis_produksi === 'gergajian'
                return (
                  <tr key={i}>
                    <td className="font-semibold">{(JENIS_META[it.jenis_produksi] && JENIS_META[it.jenis_produksi].label) || it.jenis_produksi}</td>
                    <td><select className="input" value={it.kelompok_jenis || ''} onChange={e => setI(i, 'kelompok_jenis', e.target.value)}>
                      <option value="">-</option>
                      {KELOMPOK_OPT.map(k => <option key={k} value={k}>{k === 'RC' ? 'Rimba Campuran' : k}</option>)}
                    </select></td>
                    <td>{gerg ? <input className="input" value={it.jenis_kayu || ''} onChange={e => setI(i, 'jenis_kayu', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.tebal_cm ?? ''} onChange={e => setI(i, 'tebal_cm', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.lebar_cm ?? ''} onChange={e => setI(i, 'lebar_cm', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" step="0.01" className="input font-mono" value={it.panjang_m ?? ''} onChange={e => setI(i, 'panjang_m', e.target.value)} /> : '-'}</td>
                    <td>{gerg ? <input type="number" className="input font-mono" value={it.jumlah_keping ?? ''} onChange={e => setI(i, 'jumlah_keping', e.target.value)} /> : '-'}</td>
                    <td><input type="number" step="0.0001" className="input font-mono" value={it.volume_m3 ?? ''}
                      onChange={e => setI(i, 'volume_m3', e.target.value)} placeholder={gerg ? 'auto' : '0'} title={gerg ? 'Kosongkan = hitung dari dimensi' : ''} /></td>
                    <td>{gerg ? '-' : <input type="number" step="0.0001" className="input font-mono" value={it.berat_ton ?? ''} onChange={e => setI(i, 'berat_ton', e.target.value)} />}</td>
                    <td><button className="btn btn-secondary btn-sm" onClick={() => rmI(i)} disabled={items.length <= 1}><X size={12} /></button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--c-border)' }}>
          <span className="text-xs" style={{ color: 'var(--c-text2)' }}>
            Total volume DKDS: <b className="font-mono" style={{ color: 'var(--c-text)' }}>{fmtV(total)} m³</b>
          </span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={saving}>Batal</button>
            <button className="btn btn-primary btn-sm" onClick={simpan} disabled={saving}>
              {saving ? <><RefreshCw size={13} className="animate-spin" /> Menyimpan…</> : <><Save size={13} /> Simpan DKDS</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function DKDSDetail({ d, onClose, onSaved }) {
  const { daftar } = useTpk()
  const [edit, setEdit] = useState(false)
  if (edit) return <DKDSForm edit={d} onClose={() => setEdit(false)} onSaved={onSaved} />
  const h = d.header || {}
  const total = (d.items || []).reduce((a, x) => a + Number(x.volume_m3 || 0), 0)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-4xl w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>DKDS {h.no_dkds}</span>
          <div className="flex gap-2">
            <button className="btn btn-secondary btn-sm" onClick={() => setEdit(true)}><Edit2 size={13} /> Edit</button>
            <button className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
          <div>Tanggal: <b style={{ color: 'var(--c-text)' }}>{h.tanggal ? new Date(h.tanggal).toLocaleDateString('id-ID') : '-'}</b></div>
          <div>TPK Asal: <b style={{ color: 'var(--c-text)' }}>{namaTpk(daftar, h.kode_tpk)}</b></div>
          <div>No. SKSHHK: <b style={{ color: 'var(--c-text)' }}>{h.no_skshhk || '-'}</b></div>
          <div>Penerima: <b style={{ color: 'var(--c-text)' }}>{h.penerima || '-'}</b></div>
          <div>Tujuan: <b style={{ color: 'var(--c-text)' }}>{h.tujuan || '-'}</b></div>
          <div>Alat Angkut: <b style={{ color: 'var(--c-text)' }}>{[h.jenis_kendaraan, h.alat_angkut].filter(Boolean).join(' · ') || '-'}</b></div>
          <div>Total Volume: <b style={{ color: 'var(--c-accent)' }}>{fmtV(total)} m³</b></div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead><tr>
              <th>Jenis Produk</th><th>Kelompok</th><th>Jenis Kayu</th><th>Ukuran (T×L×P)</th>
              <th className="num">Keping</th><th className="num">Volume (m³)</th><th className="num">Berat (ton)</th>
            </tr></thead>
            <tbody>
              {(d.items || []).map(x => (
                <tr key={x.id}>
                  <td className="font-semibold">{(JENIS_META[x.jenis_produksi] && JENIS_META[x.jenis_produksi].label) || x.jenis_produksi}</td>
                  <td>{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                  <td>{x.jenis_kayu || '-'}</td>
                  <td className="font-mono">{x.tebal_cm != null ? `${fmtT(x.tebal_cm)}×${fmtT(x.lebar_cm)}×${fmtT(x.panjang_m)}` : '-'}</td>
                  <td className="num font-mono">{x.jumlah_keping != null ? fmtN(x.jumlah_keping) : '-'}</td>
                  <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                  <td className="num font-mono">{x.berat_ton != null ? fmtT(x.berat_ton) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function TabLMKB() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [petugas, setPetugas] = useState([])
  const [ttd, setTtd] = useState({ ganis: '', ganis2: '', kasie: '' })
  const [dl, setDl] = useState(null)

  useEffect(() => {
    api.get('/industri/petugas-list').then(r => setPetugas(r.data)).catch(() => {})
  }, [])

  const unduh = async (jenis, label) => {
    setDl(jenis)
    try {
      const res = await api.get('/industri/lmkb/download', {
        params: {
          tahun, bulan, jenis,
          ttd_ganis_id: ttd.ganis || undefined,
          ttd_ganis2_id: ttd.ganis2 || undefined,
          ttd_kasie_id: ttd.kasie || undefined,
        },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${label.replace(/[^\w-]+/g, '_')}_${BULAN_NAMA[bulan]}_${tahun}.${jenis === 'surat' ? 'docx' : 'xlsx'}`
      a.click(); URL.revokeObjectURL(url)
    } catch (e) { toast.error('Gagal mengunduh dokumen') }
    finally { setDl(null) }
  }

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex items-center gap-2 mb-3">
          <FileSpreadsheet size={16} style={{ color: 'var(--c-accent)' }} />
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Laporan Mutasi Bulanan</span>
          <span className="text-xs" style={{ color: 'var(--c-text3)' }}>· data ditarik otomatis dari kayu masuk, produksi & penjualan</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div>
            <label style={lbl}>Bulan</label>
            <select className="input" value={bulan} onChange={e => setBulan(Number(e.target.value))}>
              {BULAN_NAMA.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Tahun</label>
            <select className="input" value={tahun} onChange={e => setTahun(Number(e.target.value))}>
              {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>GANISPH (PKB/PKG)</label>
            <select className="input" value={ttd.ganis} onChange={e => setTtd(s => ({ ...s, ganis: e.target.value }))}>
              <option value="">- Pilih -</option>
              {petugas.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>GANISPH Pchip</label>
            <select className="input" value={ttd.ganis2} onChange={e => setTtd(s => ({ ...s, ganis2: e.target.value }))}>
              <option value="">- Pilih -</option>
              {petugas.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Kasie. PUHH</label>
            <select className="input" value={ttd.kasie} onChange={e => setTtd(s => ({ ...s, kasie: e.target.value }))}>
              <option value="">- Pilih -</option>
              {petugas.map(p => <option key={p.id} value={p.id}>{p.nama}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {DOKUMEN.map(([jenis, judul, desc]) => (
          <div key={jenis} className="card p-4 flex items-center justify-between gap-3">
            <div>
              <div className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>{judul}</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>{desc}</div>
              <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>{BULAN_NAMA[bulan]} {tahun}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
            <TombolPratinjau
              target={() => `/api/industri/lmkb/download?${new URLSearchParams(
                Object.entries({ tahun, bulan, jenis,
                  ttd_ganis_id: ttd.ganis, ttd_ganis2_id: ttd.ganis2, ttd_kasie_id: ttd.kasie
                }).filter(([, v]) => v !== '' && v != null))}`}/>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Kpi({ label, value, icon: Icon, color, sub }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--c-text2)' }}>{label}</div>
        <Icon size={16} style={{ color }} />
      </div>
      <div className="font-bold font-mono text-xl mt-1" style={{ color }}>{value}</div>
      {sub && <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>{sub}</div>}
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

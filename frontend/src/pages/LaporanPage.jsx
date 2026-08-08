import React, { useEffect, useState } from 'react'
import { Download, FileText, ClipboardList, Receipt, Plus, RefreshCw, Eye, FileSpreadsheet, Trash2, Mail, Send, Settings, AlertCircle, CheckCircle2, X, BarChart2, Layers, Target, FileBarChart, Wallet, Upload } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtRp, fmtTgl, fmtAngka } from '../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../components/Spinner'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'

const TABS = [
  { id:'lmkb',          label:'LMKB',             icon: FileText       },
  { id:'rekap',         label:'Rekap Penjualan',   icon: Download       },
  { id:'nominal',       label:'Nominal Penjualan', icon: Wallet         },
  { id:'rekap_bulanan', label:'Rekap Bulanan',     icon: FileBarChart    },
  { id:'sipashut',      label:'SIPASHUT',          icon: BarChart2      },
  { id:'bap',           label:'BAP',              icon: ClipboardList   },
  { id:'psdh',          label:'PSDH/DR',          icon: Receipt         },
  { id:'sasaran_mutu',  label:'Sasaran Mutu',      icon: Target         },
  { id:'email',         label:'Kirim Email',       icon: Mail            },
  { id:'stapel',        label:'Stapel Meter',      icon: Layers          },
]

export default function LaporanPage() {
  const [tab, setTab] = useState('lmkb')

  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide">LAPORAN</h1>
        <p className="text-xs text-[var(--c-text2)]">LMKB · BAP · PSDH/DR</p>
      </div>

      {/* Tab Nav */}
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {TABS.map(({id, label, icon:Icon}) => (
          <button key={id}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors
              ${tab===id
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
            onClick={() => setTab(id)}
          >
            <Icon size={14}/> {label}
          </button>
        ))}
      </div>

      {tab === 'lmkb'          && <TabLMKB  />}
      {tab === 'rekap'         && <TabRekapPenjualan />}
      {tab === 'nominal'       && <TabNominal />}
      {tab === 'rekap_bulanan' && <TabRekapBulanan />}
      {tab === 'sipashut'      && <TabSIPASHUT />}
      {tab === 'bap'      && <TabBAP   />}
      {tab === 'psdh'         && <TabPSDH  />}
      {tab === 'sasaran_mutu' && <TabSasaranMutu />}
      {tab === 'email'        && <TabKirimEmail />}
      {tab === 'stapel'       && <TabStapelMeter />}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB LMKB
// ════════════════════════════════════════════════════════
function TabLMKB() {
  const now   = new Date()
  const [tahun,      setTahun]      = useState(now.getFullYear())
  const [bulan,      setBulan]      = useState(now.getMonth() + 1)
  const [data,       setData]       = useState(null)
  const [loading,    setLoading]    = useState(false)
  const [tpk,        setTpk]        = useState('')
  const [petugas,    setPetugas]    = useState([])
  const [ttdKasie,   setTtdKasie]   = useState('')
  const [ttdManager, setTtdManager] = useState('')

  const BULAN_NM = ['','Januari','Februari','Maret','April','Mei','Juni',
                    'Juli','Agustus','September','Oktober','November','Desember']

  useEffect(() => {
    api.get('/laporan/petugas', { params: { jenis: 'pimpinan' } })
      .then(r => setPetugas(r.data || []))
      .catch(() => {})
  }, [])

  const load = async () => {
    setLoading(true)
    try {
      const params = { tahun, bulan }
      if (tpk) params.tpk = tpk
      const { data } = await api.get('/laporan/lmkb', { params })
      setData(data)
    } catch { toast.error('Gagal memuat LMKB') }
    finally  { setLoading(false) }
  }

  const [dlLoading, setDlLoading] = useState('')

  const dl = async (url) => {
    if (dlLoading) return
    setDlLoading(url)
    try {
      const path = url.startsWith('/api') ? url.slice(4) : url
      const resp = await api.get(path, { responseType: 'blob' })
      const cd   = resp.headers?.['content-disposition'] || ''
      const m    = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
      const fname = m ? m[1].trim() : 'laporan_sipuhh'
      const blobUrl = URL.createObjectURL(resp.data)
      const a = document.createElement('a')
      a.href = blobUrl; a.download = fname; a.click()
      URL.revokeObjectURL(blobUrl)
      toast.success(`Berhasil diunduh: ${fname}`)
    } catch { /* toast ditampilkan oleh api.js */ }
    finally { setDlLoading('') }
  }

  const ttdQ = `${ttdKasie ? `&ttd_kasie_id=${ttdKasie}` : ''}${ttdManager ? `&ttd_manager_id=${ttdManager}` : ''}`
  const p    = `tahun=${tahun}&bulan=${bulan}${ttdQ}`

  const DOKUMEN = [
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Hutan KM 41',
      sub:   'ITCI.FRM.PUH.01.03.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-HTN-KM41`,
      color: 'btn-primary',
    },
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Hutan KM 88',
      sub:   'ITCI.FRM.PUH.01.03.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-HTN-KM88`,
      color: 'btn-primary',
    },
    {
      label: 'Laporan Mutasi Kayu Bulat TPK Antara KM 0',
      sub:   'ITCI.FRM.PUH.01.05.00 · Excel',
      url:   () => `/api/laporan/lmkb/download?${p}&tpk=TPK-ANT-KM0`,
      color: 'btn-primary',
    },
    {
      label: 'Daftar dan Rekapitulasi Mutasi Kayu Bulat',
      sub:   'ITCI.FRM.PUH.01.14.00 · Excel',
      url:   () => `/api/laporan/lmkb/rekap-download?${p}`,
      color: 'btn-secondary',
    },
    {
      label: `Surat Pengantar LMKB - ${BULAN_NM[bulan]} ${tahun}`,
      sub:   'TQ · Word (.docx)',
      url:   () => `/api/laporan/lmkb/surat-download?tahun=${tahun}&bulan=${bulan}`,
      color: 'btn-secondary',
    },
  ]

  return (
    <div className="space-y-4">
      {/* Filter + Download */}
      <div className="card p-3 space-y-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tahun</label>
            <select className="input w-24" value={tahun} onChange={e=>setTahun(+e.target.value)}>
              {[2024,2025,2026].map(y=><option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Bulan</label>
            <select className="input w-36" value={bulan} onChange={e=>setBulan(+e.target.value)}>
              {BULAN_NM.slice(1).map((n,i)=><option key={i+1} value={i+1}>{n}</option>)}
            </select>
          </div>
          <div>
            <label className="label">TPK (preview)</label>
            <select className="input w-40" value={tpk} onChange={e=>setTpk(e.target.value)}>
              <option value="">Semua TPK</option>
              <option value="TPK-HTN-KM41">TPK Hutan KM 41</option>
              <option value="TPK-HTN-KM88">TPK Hutan KM 88</option>
              <option value="TPK-ANT-KM0">TPK Antara KM 0</option>
            </select>
          </div>
          <button className="btn btn-primary btn-sm" onClick={load} disabled={loading}>
            {loading?<><Spinner size={14}/> Hitung…</>:<><RefreshCw size={13}/> Hitung LMKB</>}
          </button>
        </div>

        {/* TTD Selector */}
        {petugas.length > 0 && (
          <div className="border-t border-[var(--c-border)] pt-3">
            <p className="label mb-2 text-[10px] uppercase tracking-wide">Tanda Tangan (opsional)</p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label text-[10px]">Kasie. PUHH & PHH</label>
                <select className="input text-xs" value={ttdKasie} onChange={e=>setTtdKasie(e.target.value)}>
                  <option value="">- Pilih -</option>
                  {petugas.map(p=><option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` (${p.jabatan})` : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="label text-[10px]">Manager</label>
                <select className="input text-xs" value={ttdManager} onChange={e=>setTtdManager(e.target.value)}>
                  <option value="">- Pilih -</option>
                  {petugas.map(p=><option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` (${p.jabatan})` : ''}</option>)}
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Download panel */}
        <div className="border-t border-[var(--c-border)] pt-3">
          <p className="label mb-2 flex items-center gap-1"><Download size={12}/> Download Dokumen LMKB - {BULAN_NM[bulan]} {tahun}</p>
          <div className="flex flex-col gap-1.5">
            {DOKUMEN.map((d,i) => (
              <button key={i} onClick={() => dl(d.url())}
                disabled={!!dlLoading}
                className={`btn ${d.color} btn-sm justify-start text-left gap-2`}>
                {dlLoading === d.url() ? <Spinner size={12}/> : <Download size={12} className="flex-shrink-0"/>}
                <span className="flex flex-col leading-tight">
                  <span className="font-medium">{d.label}</span>
                  <span className="text-[10px] opacity-70 font-normal">{d.sub}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {data && (
        <div className="space-y-3">
          {/* Summary header */}
          <div className="card p-4 border-amber-500/30">
            <div className="font-display font-bold text-lg text-amber-400 mb-1">
              LMKB - {BULAN_NM[data.header.bulan]} {data.header.tahun}
            </div>
            <div className="text-xs text-[var(--c-text2)]">{data.header.periode} · {data.header.kode_tpk}</div>
          </div>

          {/* Table */}
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="tbl text-xs">
                <thead>
                  <tr>
                    <th rowSpan={2} className="ctr w-6">#</th>
                    <th rowSpan={2}>Kelompok / Kelas Diameter</th>
                    <th colSpan={2} className="ctr bg-forest-800/60">Saldo Awal</th>
                    <th colSpan={2} className="ctr bg-green-900/30 text-green-400">Masuk</th>
                    <th colSpan={2} className="ctr bg-amber-900/30 text-amber-400">Keluar</th>
                    <th colSpan={2} className="ctr bg-forest-800/60">Saldo Akhir</th>
                  </tr>
                  <tr>
                    <th className="num bg-forest-800/40">Batang</th>
                    <th className="num bg-forest-800/40">m³</th>
                    <th className="num bg-green-900/20 text-green-400">Batang</th>
                    <th className="num bg-green-900/20 text-green-400">m³</th>
                    <th className="num bg-amber-900/20 text-amber-400">Batang</th>
                    <th className="num bg-amber-900/20 text-amber-400">m³</th>
                    <th className="num bg-forest-800/40">Batang</th>
                    <th className="num bg-forest-800/40">m³</th>
                  </tr>
                </thead>
                <tbody>
                  {data.detail.map((grp, gi) => {
                    const badgeCls = grp.kelompok_jenis==='Meranti'
                      ? 'badge-green' : grp.kelompok_jenis==='RC'
                      ? 'badge-amber' : 'badge-gray'
                    const rowNo = data.detail.slice(0,gi).reduce((s,g)=>s+g.baris.length,0)
                    return [
                      /* sub-header kelompok */
                      <tr key={`hdr-${gi}`} className="bg-forest-800/70">
                        <td colSpan={10} className="py-1 px-3 font-semibold text-[11px] uppercase tracking-widest">
                          <span className={`badge ${badgeCls} mr-2`}>{grp.kelompok_jenis}</span>
                          {grp.kelompok_jenis === 'Meranti' && 'Kelompok Meranti'}
                          {grp.kelompok_jenis === 'RC'      && 'Rimba Campuran (RC)'}
                          {grp.kelompok_jenis === 'KI'      && 'Kayu Indah (KI)'}
                        </td>
                      </tr>,
                      /* baris detail per kelas_diam */
                      ...grp.baris.map((r, di) => (
                        <tr key={`${gi}-${di}`} className={di%2===0?'':'bg-forest-900/20'}>
                          <td className="ctr text-[var(--c-text2)]">{rowNo+di+1}</td>
                          <td className="pl-4 text-[var(--c-text2)]">{r.kelas_diam_label}</td>
                          <td className="num font-mono">{fmtInt(r.saldo_awal_batang)}</td>
                          <td className="num font-mono">{fmtVol(r.saldo_awal_volume)}</td>
                          <td className="num font-mono text-green-400">{fmtInt(r.masuk_batang)}</td>
                          <td className="num font-mono text-green-400">{fmtVol(r.masuk_volume)}</td>
                          <td className="num font-mono text-amber-400">{fmtInt(r.keluar_batang)}</td>
                          <td className="num font-mono text-amber-400">{fmtVol(r.keluar_volume)}</td>
                          <td className="num font-mono font-semibold">{fmtInt(r.saldo_akhir_batang)}</td>
                          <td className="num font-mono font-semibold">{fmtVol(r.saldo_akhir_volume)}</td>
                        </tr>
                      )),
                      /* subtotal per kelompok */
                      <tr key={`sub-${gi}`} className="bg-forest-800/50 font-semibold border-t border-[var(--c-border)]">
                        <td colSpan={2} className="text-right text-[10px] uppercase tracking-wider text-[var(--c-text2)] pr-3">
                          Jumlah {grp.kelompok_jenis}
                        </td>
                        <td className="num font-mono">{fmtInt(grp.subtotal.saldo_awal_b)}</td>
                        <td className="num font-mono">{fmtVol(grp.subtotal.saldo_awal_v)}</td>
                        <td className="num font-mono text-green-400">{fmtInt(grp.subtotal.masuk_b)}</td>
                        <td className="num font-mono text-green-400">{fmtVol(grp.subtotal.masuk_v)}</td>
                        <td className="num font-mono text-amber-400">{fmtInt(grp.subtotal.keluar_b)}</td>
                        <td className="num font-mono text-amber-400">{fmtVol(grp.subtotal.keluar_v)}</td>
                        <td className="num font-mono">{fmtInt(grp.subtotal.saldo_akhir_b)}</td>
                        <td className="num font-mono">{fmtVol(grp.subtotal.saldo_akhir_v)}</td>
                      </tr>,
                    ]
                  })}
                  {/* Grand Total */}
                  <tr className="bg-amber-900/30 font-bold text-sm border-t-2 border-amber-500/40">
                    <td colSpan={2} className="text-right uppercase tracking-wider text-amber-400 pr-3">
                      GRAND TOTAL
                    </td>
                    <td className="num font-mono">{fmtInt(data.total.saldo_awal_b)}</td>
                    <td className="num font-mono">{fmtVol(data.total.saldo_awal_v)}</td>
                    <td className="num font-mono text-green-400">{fmtInt(data.total.masuk_b)}</td>
                    <td className="num font-mono text-green-400">{fmtVol(data.total.masuk_v)}</td>
                    <td className="num font-mono text-amber-400">{fmtInt(data.total.keluar_b)}</td>
                    <td className="num font-mono text-amber-400">{fmtVol(data.total.keluar_v)}</td>
                    <td className="num font-mono">{fmtInt(data.total.saldo_akhir_b)}</td>
                    <td className="num font-mono">{fmtVol(data.total.saldo_akhir_v)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {!data && !loading && (
        <div className="card flex items-center justify-center py-20 text-[var(--c-text2)]">
          <div className="text-center">
            <FileText size={40} className="mx-auto mb-3 opacity-20"/>
            <p className="text-sm">Pilih periode dan klik "Hitung LMKB"</p>
          </div>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB REKAP PENJUALAN
// ════════════════════════════════════════════════════════
function TabRekapPenjualan() {
  const now = new Date()
  const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`
  const today = now.toISOString().slice(0,10)

  const [tglDari,      setTglDari]      = useState(firstOfMonth)
  const [tglKe,        setTglKe]        = useState(today)
  const [pembeli,      setPembeli]      = useState('')
  const [pembelihList, setPembeliList]  = useState([])
  const [ganisphList,  setGanisphList]  = useState([])
  const [pimpinanList, setPimpinanList] = useState([])
  const [ttd,          setTtd]          = useState({ ttd_ganisph_id: '', ttd_kasie_id: '' })
  const [loading,      setLoading]      = useState(false)

  useEffect(() => {
    api.get('/laporan/rekap-penjualan/pembeli').then(r => setPembeliList(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisphList(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'pimpinan' } }).then(r => setPimpinanList(r.data)).catch(() => {})
  }, [])

  const download = async () => {
    if (!tglDari || !tglKe) return toast.error('Pilih periode terlebih dahulu')
    setLoading(true)
    try {
      const params = new URLSearchParams({ tgl_dari: tglDari, tgl_ke: tglKe })
      if (pembeli)            params.set('pembeli', pembeli)
      if (ttd.ttd_ganisph_id) params.set('ttd_ganisph_id', ttd.ttd_ganisph_id)
      if (ttd.ttd_kasie_id)   params.set('ttd_kasie_id',   ttd.ttd_kasie_id)
      const res = await api.get(`/laporan/rekap-penjualan/download?${params}`, {
        responseType: 'blob'
      })
      const url  = URL.createObjectURL(res.data)
      const safe = (pembeli || 'Semua').replace(/[/\\. ]/g,'-').slice(0,30)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `Rekap_Penjualan_${safe}_${tglKe.replace(/-/g,'')}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch {
      toast.error('Gagal mengunduh rekap penjualan')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4 space-y-3">
        <div className="text-sm font-semibold text-[var(--c-text2)] uppercase tracking-wider">
          Filter Rekap Penjualan
        </div>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tanggal Dari</label>
            <input type="date" className="input w-36"
              value={tglDari} onChange={e => setTglDari(e.target.value)} />
          </div>
          <div>
            <label className="label">Tanggal Sampai</label>
            <input type="date" className="input w-36"
              value={tglKe} onChange={e => setTglKe(e.target.value)} />
          </div>
          <div>
            <label className="label">Pembeli</label>
            <select className="input w-56" value={pembeli} onChange={e => setPembeli(e.target.value)}>
              <option value="">- Semua Pembeli -</option>
              {pembelihList.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Penandatangan */}
        <div className="flex flex-wrap gap-3 items-end pt-3 mt-1"
          style={{ borderTop: '1px solid var(--c-border)' }}>
          <span className="text-xs font-semibold self-center" style={{ color: 'var(--c-text2)' }}>
            Penandatangan:
          </span>
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--c-text3)' }}>GANISPH</div>
            <select className="input w-auto text-xs" value={ttd.ttd_ganisph_id}
              onChange={e => setTtd(t => ({ ...t, ttd_ganisph_id: e.target.value }))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {ganisphList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--c-text3)' }}>Kasie / Pimpinan</div>
            <select className="input w-auto text-xs" value={ttd.ttd_kasie_id}
              onChange={e => setTtd(t => ({ ...t, ttd_kasie_id: e.target.value }))}>
              <option value="">- Otomatis (pertama aktif) -</option>
              {pimpinanList.map(p => (
                <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}</option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-amber btn-sm"
            onClick={download}
            disabled={loading}
          >
            {loading
              ? <><Spinner size={14}/> Membuat…</>
              : <><Download size={13}/> Download Excel</>}
          </button>
        </div>

        <TtdSignatureUpload />
      </div>

      {/* Info card */}
      <div className="card p-4 border-amber-500/20 bg-amber-900/10">
        <div className="flex gap-3 items-start">
          <FileText size={28} className="text-amber-400 mt-0.5 shrink-0"/>
          <div>
            <div className="font-semibold text-amber-400 mb-1">Format Rekap Penjualan</div>
            <ul className="text-xs text-[var(--c-text2)] space-y-0.5 list-disc list-inside">
              <li>Per baris: 1 SKSHHK × Kelompok Jenis (Meranti / RC)</li>
              <li>Kolom diameter: ≤19, 20-29, 30-39, 40-49, 50-59, ≥60 cm (Batang + m³)</li>
              <li>Subtotal per kelompok jenis + Grand Total</li>
              <li>Output: Excel (.xlsx) siap cetak landscape</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB NOMINAL PENJUALAN (per Customer & PO/Kontrak)
// ════════════════════════════════════════════════════════
function TabNominal() {
  const now = new Date()
  const [tahun, setTahun] = useState('')          // '' = semua tahun (filter opsional)
  const [bulan, setBulan] = useState('')          // '' = setahun
  const [data, setData]   = useState(null)
  const [loading, setLoading] = useState(false)
  const [dl, setDl]       = useState(false)

  const BULAN_N = ['Semua Bulan','Januari','Februari','Maret','April','Mei','Juni',
    'Juli','Agustus','September','Oktober','November','Desember']
  const TAHUN_OPT = Array.from({length:7}, (_,i)=>now.getFullYear()-i)

  const _params = () => ({ ...(tahun ? { tahun } : {}), ...(tahun && bulan ? { bulan } : {}) })

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/nominal-penjualan', { params: _params() })
      setData(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() /* eslint-disable-next-line */ }, [tahun, bulan])

  const download = async () => {
    setDl(true)
    try {
      const res = await api.get('/laporan/nominal-penjualan/download',
        { params: _params(), responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      const per = tahun ? `${tahun}${bulan ? '_'+String(bulan).padStart(2,'0') : ''}` : 'Semua'
      a.href = url; a.download = `Nominal_Penjualan_${per}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch {} finally { setDl(false) }
  }

  const KEL_LBL = { Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah' }

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Tahun <span className="font-normal" style={{color:'var(--c-text3)'}}>(opsional)</span></label>
          <select className="input" value={tahun} onChange={e=>setTahun(e.target.value)}>
            <option value="">Semua Tahun</option>
            {TAHUN_OPT.map(y=><option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Bulan</label>
          <select className="input" value={bulan} onChange={e=>setBulan(e.target.value)} disabled={!tahun}>
            {BULAN_N.map((n,i)=><option key={i} value={i===0?'':i}>{n}</option>)}
          </select>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
        </button>
        <div className="flex-1" />
        <button className="btn btn-primary btn-sm" onClick={download} disabled={dl || !data}>
          <FileSpreadsheet size={13}/> {dl?'Menyiapkan…':'Download Excel'}
        </button>
      </div>

      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
      : !data || data.customers.length===0 ? (
        <EmptyState icon={Wallet} title="Belum ada penjualan" desc="Tidak ada data pada periode ini" />
      ) : (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between" style={{borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)'}}>
            <span className="font-bold text-sm">Nominal Penjualan per Customer &amp; PO/Kontrak</span>
            <span className="text-sm font-mono font-bold" style={{color:'var(--c-accent)'}}>
              Total: Rp {fmtRp(data.grand_total_nominal)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Customer / PO</th><th>Kelompok</th>
                <th className="num">Rencana (m³)</th><th className="num">Realisasi (m³)</th>
                <th className="num">Harga (Rp/m³)</th><th className="num">Nominal (Rp)</th>
              </tr></thead>
              <tbody>
                {data.customers.map((c,ci)=>(
                  <React.Fragment key={ci}>
                    <tr style={{background:'var(--c-surface2)'}}>
                      <td className="font-bold" colSpan={2}>{c.customer}</td>
                      <td className="num font-bold font-mono">{fmtVol(c.total_rencana)}</td>
                      <td className="num font-bold font-mono">{fmtVol(c.total_vol)}</td>
                      <td></td>
                      <td className="num font-bold font-mono">{fmtRp(c.total_nominal)}</td>
                    </tr>
                    {c.pos.map((po,pi)=>(
                      <React.Fragment key={pi}>
                        <tr>
                          <td className="text-xs" style={{paddingLeft:20, fontStyle:'italic', color: po.matched?'var(--c-text2)':'#dc2626'}} colSpan={2}>
                            {po.no_po}
                            {po.status && po.status!=='-' && (
                              <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] not-italic font-semibold" style={{
                                background: po.status==='Aktif'?'#dcfce7':po.status==='Selesai'?'#e0e7ff':'#f1f5f9',
                                color: po.status==='Aktif'?'#166534':po.status==='Selesai'?'#3730a3':'#64748b'
                              }}>{po.status}</span>
                            )}
                          </td>
                          <td className="num font-mono text-xs">{fmtVol(po.total_rencana)}</td>
                          <td className="num font-mono text-xs">{fmtVol(po.total_vol)}</td>
                          <td></td>
                          <td className="num font-mono text-xs font-semibold">{fmtRp(po.total_nominal)}</td>
                        </tr>
                        {po.items.map((it,ii)=>(
                          <tr key={ii} style={{color:'var(--c-text2)'}}>
                            <td style={{paddingLeft:36}} className="text-xs">{KEL_LBL[it.kelompok]||it.kelompok}</td>
                            <td className="text-xs">{it.kelompok}</td>
                            <td className="num font-mono text-xs">{it.rencana?fmtVol(it.rencana):'-'}</td>
                            <td className="num font-mono text-xs">{fmtVol(it.volume)}</td>
                            <td className="num font-mono text-xs">{it.harga?fmtRp(it.harga):'-'}</td>
                            <td className="num font-mono text-xs">{it.nominal?fmtRp(it.nominal):'-'}</td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </React.Fragment>
                ))}
                <tr style={{background:'var(--c-accent-bg, #e0f2f1)'}}>
                  <td className="font-bold" colSpan={2}>GRAND TOTAL</td>
                  <td className="num font-bold font-mono">{fmtVol(data.grand_total_rencana)}</td>
                  <td className="num font-bold font-mono">{fmtVol(data.grand_total_vol)}</td>
                  <td></td>
                  <td className="num font-bold font-mono">{fmtRp(data.grand_total_nominal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="text-xs" style={{color:'var(--c-text3)'}}>
        Nominal = volume terjual per kelompok × harga PO. Atur harga di <b>Customer → PO/Kontrak</b>.
        Penjualan yang PO-nya tak cocok masuk baris <b>"(PO tidak terdaftar)"</b>.
      </p>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB REKAP BULANAN (8 sheet: Penjualan + Stok Kayu)
// ════════════════════════════════════════════════════════
// Kontrol upload gambar tanda tangan (dipakai bersama config global rekap_ttd_signature).
function TtdSignatureUpload() {
  const [sigUrl,  setSigUrl]  = useState('')
  const [sigBusy, setSigBusy] = useState(false)
  useEffect(() => {
    api.get('/admin/rekap-ttd-signature').then(r => setSigUrl(r.data?.url || '')).catch(() => {})
  }, [])
  const uploadSig = async (e) => {
    const file = e.target.files?.[0]; if (!file) return
    setSigBusy(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const { data } = await api.post('/admin/rekap-ttd-signature', fd)
      setSigUrl(data.url || ''); toast.success('Gambar tanda tangan tersimpan')
    } catch { toast.error('Gagal upload tanda tangan') }
    finally { setSigBusy(false); e.target.value = '' }
  }
  const removeSig = async () => {
    setSigBusy(true)
    try { await api.delete('/admin/rekap-ttd-signature'); setSigUrl(''); toast.success('Gambar tanda tangan dihapus') }
    catch { toast.error('Gagal hapus') }
    finally { setSigBusy(false) }
  }
  return (
    <div className="flex items-center gap-3 pt-2 border-t border-[var(--c-border)]">
      <span className="label mb-0">Gambar Tanda Tangan (ditempel di laporan):</span>
      {sigUrl
        ? <img src={sigUrl} alt="ttd" style={{ height: 40 }}
               className="border border-[var(--c-border)] rounded bg-white p-1" />
        : <span className="text-xs text-[var(--c-text2)] italic">belum ada</span>}
      <label className="btn btn-secondary btn-sm cursor-pointer">
        {sigBusy ? <Spinner size={14}/> : <Upload size={13}/>} Upload
        <input type="file" accept="image/*" className="hidden" onChange={uploadSig} disabled={sigBusy} />
      </label>
      {sigUrl && (
        <button className="btn btn-secondary btn-sm" onClick={removeSig} disabled={sigBusy}>
          <Trash2 size={13}/> Hapus
        </button>
      )}
    </div>
  )
}

function TabRekapBulanan() {
  const now = new Date()
  const [tahun,    setTahun]   = useState(now.getFullYear())
  const [bulan,    setBulan]   = useState(now.getMonth() + 1)
  const [ttdId,    setTtdId]   = useState('')
  const [petugas,  setPetugas] = useState([])
  const [loading,  setLoading] = useState(false)
  const [prev,     setPrev]    = useState(null)   // {sheets:[{name,rows}]}
  const [prevLoad, setPrevLoad] = useState(false)
  const [prevSheet, setPrevSheet] = useState(0)

  const BULAN_NM = ['','Januari','Februari','Maret','April','Mei','Juni',
                    'Juli','Agustus','September','Oktober','November','Desember']

  useEffect(() => {
    api.get('/laporan/petugas').then(r => setPetugas(r.data || [])).catch(() => {})
  }, [])

  const preview = async () => {
    setPrevLoad(true)
    try {
      const params = new URLSearchParams({ tahun, bulan })
      if (ttdId) params.set('ttd_id', ttdId)
      const { data } = await api.get(`/laporan/rekap-bulanan/preview?${params}`)
      setPrev(data); setPrevSheet(0)
    } catch { toast.error('Gagal memuat preview') }
    finally { setPrevLoad(false) }
  }

  const download = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ tahun, bulan })
      if (ttdId) params.set('ttd_id', ttdId)
      const res = await api.get(`/laporan/rekap-bulanan/download?${params}`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href    = url
      a.download = `Laporan Penjualan & Stok Kayu (Bulan ${BULAN_NM[bulan]} ${tahun}).xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch {
      toast.error('Gagal generate rekap bulanan')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-3">
        <div className="text-sm font-semibold text-[var(--c-text2)] uppercase tracking-wider">
          Rekap Penjualan & Stok Kayu Bulanan (11 Sheet)
        </div>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="label">Tahun</label>
            <select className="input w-24" value={tahun} onChange={e => setTahun(+e.target.value)}>
              {[2024, 2025, 2026, 2027].map(y => <option key={y}>{y}</option>)}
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
              <option value="">- Default: Subrata / Plt Manager Pemasaran -</option>
              {petugas.map(p => (
                <option key={p.id} value={p.id}>
                  {p.nama}{p.jabatan ? ` · ${p.jabatan}` : ''}
                </option>
              ))}
            </select>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={preview} disabled={prevLoad}>
            {prevLoad ? <><Spinner size={14}/> Memuat…</> : <><Eye size={13}/> Preview</>}
          </button>
          <button className="btn btn-amber btn-sm" onClick={download} disabled={loading}>
            {loading
              ? <><Spinner size={14}/> Membuat…</>
              : <><Download size={13}/> Download Excel (11 Sheet)</>}
          </button>
        </div>

        <TtdSignatureUpload />
      </div>

      {prev && (
        <Modal open title={`Preview Rekap ${BULAN_NM[prev.bulan]} ${prev.tahun}`} onClose={() => setPrev(null)} width="max-w-5xl">
          <div className="flex gap-1 flex-wrap mb-3">
            {prev.sheets.map((s, i) => (
              <button key={i} onClick={() => setPrevSheet(i)}
                className="px-2 py-1 rounded text-xs font-medium"
                style={{
                  background: prevSheet === i ? 'var(--c-accent)' : 'var(--c-surface2)',
                  color: prevSheet === i ? '#fff' : 'var(--c-text2)',
                  border: '1px solid var(--c-border)',
                }}>
                {i + 1}. {s.name}
              </button>
            ))}
          </div>
          <div className="overflow-auto" style={{ maxHeight: '62vh' }}>
            {(() => {
              const rows = prev.sheets[prevSheet]?.rows || []
              // baris pertama non-kosong = judul; baris ke-2/3 header kolom.
              return (
                <table className="text-sm" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    {rows.map((row, ri) => {
                      const isTitle = ri === 0
                      const isTotal = row.some(c => typeof c === 'string' && /grand total|sub total|total/i.test(c))
                      return (
                        <tr key={ri} style={{
                          borderBottom: '1px solid var(--c-border)',
                          background: isTotal ? 'var(--c-surface2)' : undefined,
                          fontWeight: isTitle || isTotal ? 700 : 400,
                        }}>
                          {row.map((c, ci) => {
                            const isFormula = typeof c === 'string' && c.startsWith('=')
                            const isNum = typeof c === 'number'
                            return (
                              <td key={ci} style={{
                                padding: isTitle ? '8px 8px' : '5px 8px',
                                whiteSpace: 'nowrap',
                                textAlign: isNum ? 'right' : 'left',
                                fontFamily: isNum ? 'monospace' : undefined,
                                color: isFormula ? 'var(--c-text3)' : (isTitle ? 'var(--c-accent)' : 'var(--c-text)'),
                                fontSize: isTitle ? 14 : 13,
                              }}>
                                {isNum ? c.toLocaleString('id-ID', { minimumFractionDigits: c % 1 !== 0 ? 2 : 0, maximumFractionDigits: 2 })
                                  : isFormula ? '—' : String(c)}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )
            })()}
          </div>
          <div className="text-[11px] mt-2" style={{ color: 'var(--c-text3)' }}>
            Preview data — subtotal/total sudah dihitung. Baris tanda tangan & format persis di file Excel.
          </div>
        </Modal>
      )}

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
            <div className="text-[10px] text-[var(--c-text3)] mt-2">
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
function TabBAP() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [modal,   setModal]   = useState(false)
  const [detail,  setDetail]  = useState(null)
  const [savedBa, setSavedBa] = useState(null)
  const [q,       setQ]       = useState('')
  const [page,    setPage]    = useState(1)
  const PER = 20

  const filtered = React.useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return rows
    return rows.filter(r => `${r.id_ba} ${r.perihal||''} ${r.pihak_kedua||''} ${r.pihak_pertama||''}`.toLowerCase().includes(kw))
  }, [rows, q])
  const totalPages = Math.max(1, Math.ceil(filtered.length / PER))
  const pageRows = filtered.slice((page-1)*PER, page*PER)
  useEffect(() => { setPage(1) }, [q, rows.length])

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/bap')
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const openDetail = async (id_ba) => {
    try {
      const { data } = await api.get(`/laporan/bap/${encodeURIComponent(id_ba)}`)
      setDetail(data)
    } catch { toast.error('Gagal memuat detail BAP') }
  }

  const downloadFile = async (path) => {
    try {
      const resp = await api.get(path, { responseType: 'blob' })
      const cd   = resp.headers?.['content-disposition'] || ''
      const m    = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
      const fname = m ? m[1].trim() : 'bap_sipuhh'
      const blobUrl = URL.createObjectURL(resp.data)
      const a = document.createElement('a')
      a.href = blobUrl; a.download = fname; a.click()
      URL.revokeObjectURL(blobUrl)
      toast.success(`Berhasil diunduh: ${fname}`)
    } catch { /* toast ditampilkan oleh api.js */ }
  }

  const deleteBap = async (id_ba) => {
    if (!(await confirmDialog({
      title: 'Hapus BAP',
      message: `Hapus BAP ${id_ba}?\nTindakan ini tidak bisa dibatalkan.`,
      confirmText: 'Ya, Hapus',
    }))) return
    try {
      await api.delete(`/laporan/bap/${encodeURIComponent(id_ba)}`)
      toast.success('BAP berhasil dihapus')
      load()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal hapus BAP') }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="relative">
            <input className="input pl-8 text-sm" style={{width:260}} placeholder="Cari No. BA / perihal / pembeli…"
              value={q} onChange={e=>setQ(e.target.value)} />
            <span style={{position:'absolute',left:9,top:'50%',transform:'translateY(-50%)',color:'var(--c-text3)'}}>🔍</span>
          </div>
          <span className="text-xs" style={{color:'var(--c-text2)'}}>
            {loading ? 'Memuat…' : <><b style={{color:'var(--c-text)'}}>{filtered.length}</b>{q?` / ${rows.length}`:''} BAP</>}
          </span>
        </div>
        {hasRole('operator') && (
          <button className="btn btn-primary btn-sm" onClick={() => setModal(true)}>
            <Plus size={14}/> Buat BAP
          </button>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. BA</th>
                <th>Tanggal</th>
                <th>Perihal</th>
                <th className="num">Batang</th>
                <th className="num">Volume (m³)</th>
                <th>Status</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7}><EmptyState msg={q?'Tidak ada BAP cocok':'Belum ada BAP'}/></td></tr>
              ) : pageRows.map(r => (
                <tr key={r.id_ba} className="hover:bg-forest-800/30 cursor-pointer"
                    onClick={() => openDetail(r.id_ba)}>
                  <td className="font-mono text-xs text-amber-400">{r.id_ba}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_ba)}</td>
                  <td className="text-xs max-w-48 truncate">{r.perihal}</td>
                  <td className="num font-mono">{fmtInt(r.jumlah_batang)}</td>
                  <td className="num font-mono">{fmtVol(r.total_volume_m3)}</td>
                  <td><span className={`badge ${r.status==='Final'?'badge-green':'badge-gray'}`}>{r.status}</span></td>
                  <td className="ctr" onClick={e => e.stopPropagation()}>
                    <div className="flex gap-1 justify-center">
                      <button
                        title="Download BASTK Word (.docx)"
                        className="btn btn-amber btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/download`)}>
                        <Download size={12}/>
                      </button>
                      <button
                        title="Download BAPB Word (.docx)"
                        className="btn btn-secondary btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/bapb`)}>
                        <FileText size={12}/>
                      </button>
                      <button
                        title="Download Lampiran Excel (.xlsx)"
                        className="btn btn-primary btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/lampiran`)}>
                        <FileSpreadsheet size={12}/>
                      </button>
                      {hasRole('superadmin') && r.status === 'Draft' && (
                        <button
                          title="Hapus BAP"
                          className="btn btn-sm p-1.5 bg-red-900/40 hover:bg-red-800/60 text-red-400 border border-red-700/40"
                          onClick={() => deleteBap(r.id_ba)}>
                          <Trash2 size={12}/>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 p-3" style={{borderTop:'1px solid var(--c-border)'}}>
            <button className="btn btn-secondary btn-sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Sebelumnya</button>
            <span className="text-xs" style={{color:'var(--c-text2)'}}>Hal {page} / {totalPages}</span>
            <button className="btn btn-secondary btn-sm" disabled={page>=totalPages} onClick={()=>setPage(p=>p+1)}>Berikutnya</button>
          </div>
        )}
      </div>

      {modal && <BAPFormModal onClose={() => setModal(false)} onSaved={(ba) => { setModal(false); setSavedBa(ba); load() }} />}
      {savedBa && <BAPSuccessPanel ba={savedBa} onClose={() => setSavedBa(null)} />}
      {detail && <BAPDetailModal ba={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}

function BAPFormModal({ onClose, onSaved }) {
  const [form, setForm] = useState({
    no_skshhk:       '',
    nomor_urut:      '',
    tanggal_ba:      new Date().toISOString().slice(0,10),
    kode_tpk:        'TPK-ANT-KM0',
    pihak_pertama:   '',
    pihak_kedua:     '',
    no_reg_ganisph:  '',
    alamat_pembeli:  '',
    lokasi_bongkar:  '',
    tujuan_pembeli:  '',
  })
  const [saving, setSaving]         = useState(false)
  const [customers, setCustomers]   = useState([])
  const [selCust, setSelCust]       = useState(null)   // customer object terpilih
  const [ganisphList, setGanisphList] = useState([])
  const [customFields, setCustomFields] = useState({})  // field mana yang mode isi-manual

  useEffect(() => {
    api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisphList(r.data)).catch(() => {})
  }, [])

  const lokasiByJenis = (jenis) =>
    (selCust?.lokasi_list || []).filter(l => l.jenis === jenis)

  const handleCustChange = (e) => {
    const id = parseInt(e.target.value)
    const c  = customers.find(x => x.value === id) || null
    setSelCust(c)
    setCustomFields({})
    setForm(f => ({
      ...f,
      pihak_kedua:    c ? c.label : '',
      alamat_pembeli: '',
      lokasi_bongkar: '',
      tujuan_pembeli: '',
    }))
  }

  const previewNoBA = () => {
    const tgl = form.tanggal_ba ? new Date(form.tanggal_ba + 'T00:00:00') : new Date()
    const dd   = String(tgl.getDate()).padStart(2,'0')
    const mm   = String(tgl.getMonth()+1).padStart(2,'0')
    const yyyy = tgl.getFullYear()
    const num  = form.nomor_urut || '___'
    return `${num}-BA-${dd}${mm}${yyyy}`
  }

  const previewNomor = (prefix) => {
    const tgl = form.tanggal_ba ? new Date(form.tanggal_ba + 'T00:00:00') : new Date()
    const dd   = String(tgl.getDate()).padStart(2,'0')
    const mm   = String(tgl.getMonth()+1).padStart(2,'0')
    const yyyy = tgl.getFullYear()
    const num  = form.nomor_urut || '___'
    return `${num}/${prefix}/${dd}${mm}/${yyyy}`
  }

  const handleSave = async () => {
    if (!form.no_skshhk || !form.pihak_pertama || !form.pihak_kedua || !form.nomor_urut)
      return toast.error('SKSHHK, Nomor Urut, Pihak 1 dan Pihak 2 wajib diisi')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/bap', form)
      toast.success('BAP berhasil dibuat')
      onSaved(data.ba)
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal buat BAP') }
    finally { setSaving(false) }
  }

  // Helper: dropdown lokasi atau input teks jika tidak ada opsi.
  // Dipanggil sebagai fungsi (bukan <LokasiSelect/>) supaya tidak remount tiap
  // ketik → input tidak kehilangan fokus. Mode manual dilacak di customFields,
  // BUKAN di form[field] (dulu sentinel '__custom__' ketimpa saat ketik char pertama).
  const renderLokasi = (jenis, label, field) => {
    const opts     = lokasiByJenis(jenis)
    const isCustom = customFields[field] || opts.length === 0
    return (
      <Field label={label} key={field}>
        {!isCustom ? (
          <select className="input" value={form[field]}
            onChange={e => {
              if (e.target.value === '__custom__') {
                setCustomFields(c => ({ ...c, [field]: true }))
                setForm(f => ({ ...f, [field]: '' }))
              } else {
                setForm(f => ({ ...f, [field]: e.target.value }))
              }
            }}>
            <option value="">- Pilih -</option>
            {opts.map(o => (
              <option key={o.id} value={o.nilai}>{o.nilai}{o.label && o.label !== o.nilai ? ` (${o.label})` : ''}</option>
            ))}
            <option value="__custom__">✏ Isi manual…</option>
          </select>
        ) : (
          <input className="input" placeholder={`Ketik ${label}…`}
            value={form[field]}
            onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} />
        )}
        {customFields[field] && opts.length > 0 && (
          <button type="button" className="mt-1 text-xs text-[var(--c-text2)] hover:text-[var(--c-text)]"
            onClick={() => {
              setCustomFields(c => ({ ...c, [field]: false }))
              setForm(f => ({ ...f, [field]: '' }))
            }}>
            ← kembali ke pilihan
          </button>
        )}
      </Field>
    )
  }

  return (
    <Modal open title="Buat Berita Acara" onClose={onClose} width="max-w-xl">
      <div className="space-y-3">
        <Field label="No. SKSHHK *" hint="Semua batang dalam SKSHHK ini dimasukkan ke BAP">
          <input className="input font-mono" placeholder="KB.C.XXXXXXX"
            value={form.no_skshhk} onChange={e=>setForm(f=>({...f,no_skshhk:e.target.value}))} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Tanggal BAP *">
            <input type="date" className="input" value={form.tanggal_ba}
              onChange={e=>setForm(f=>({...f,tanggal_ba:e.target.value}))} />
          </Field>
          <Field label="Kode TPK">
            <select className="input" value={form.kode_tpk}
              onChange={e=>setForm(f=>({...f,kode_tpk:e.target.value}))}>
              <option value="TPK-ANT-KM0">TPK Antara KM 0</option>
              <option value="TPK-HTN-KM88">TPK Hutan KM88</option>
              <option value="TPK-HTN-KM41">TPK Hutan KM41</option>
            </select>
          </Field>
        </div>

        <Field label="Nomor Urut *" hint="Angka urut BA, contoh: 125, 126, 127 …">
          <input className="input font-mono" placeholder="125"
            value={form.nomor_urut} onChange={e=>setForm(f=>({...f,nomor_urut:e.target.value}))} />
          {form.nomor_urut && (
            <div className="mt-1 space-y-0.5 text-xs text-[var(--c-text2)]">
              <div>No. BA: <span className="text-green-400 font-mono font-semibold">{previewNoBA()}</span></div>
              <div>BASTK: <span className="text-amber-400 font-mono">{previewNomor('BASTK-KB')}</span></div>
              <div>BAPB: <span className="text-amber-400 font-mono">{previewNomor('BAPB-KB')}</span></div>
            </div>
          )}
        </Field>

        <Field label="Pihak Pertama - GANISPH PKB/Kepala TPK *">
          {ganisphList.length > 0 && (
            <select className="input mb-1"
              value={ganisphList.find(g=>g.nama===form.pihak_pertama)?.id || ''}
              onChange={e => {
                const g = ganisphList.find(x => x.id === parseInt(e.target.value))
                if (g) setForm(f=>({...f, pihak_pertama: g.nama, no_reg_ganisph: g.no_reg||''}))
                else   setForm(f=>({...f, pihak_pertama: '', no_reg_ganisph: ''}))
              }}>
              <option value="">- Pilih dari Master GANISPH -</option>
              {ganisphList.map(g => (
                <option key={g.id} value={g.id}>{g.nama} ({g.jabatan})</option>
              ))}
            </select>
          )}
          <input className="input" placeholder="Nama GANISPH PKB / Kepala TPK"
            value={form.pihak_pertama} onChange={e=>setForm(f=>({...f,pihak_pertama:e.target.value}))} />
        </Field>

        <Field label="No. Reg GANISPH">
          <input className="input font-mono" placeholder="23250016453"
            value={form.no_reg_ganisph} onChange={e=>setForm(f=>({...f,no_reg_ganisph:e.target.value}))} />
        </Field>

        <Field label="Pihak Kedua - Pembeli/Penerima *">
          <div className="space-y-1">
            <select className="input" value={selCust?.value || ''} onChange={handleCustChange}>
              <option value="">- Pilih dari Master Customer -</option>
              {customers.map(c => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <input className="input text-sm" placeholder="Atau ketik nama pihak kedua langsung…"
              value={form.pihak_kedua}
              onChange={e => setForm(f => ({ ...f, pihak_kedua: e.target.value }))} />
          </div>
        </Field>

        {/* Lokasi Lampiran - selalu tampil */}
        <div className="border border-[var(--c-border)] rounded p-3 space-y-2">
          <div className="text-xs text-[var(--c-text2)] font-semibold uppercase tracking-wide mb-1">
            Info Lokasi Lampiran
          </div>
          {renderLokasi('alamat',         'Alamat Tujuan',  'alamat_pembeli')}
          {renderLokasi('tujuan',         'Tujuan',         'tujuan_pembeli')}
          {renderLokasi('lokasi_bongkar', 'Lokasi Bongkar', 'lokasi_bongkar')}
        </div>

        <div className="bg-amber-900/20 border border-amber-500/30 rounded p-3 text-xs text-amber-300">
          BAP akan menghasilkan 3 dokumen:
          <br/>• <strong>BA Serah Terima Kayu (.docx)</strong> - BASTK format resmi
          <br/>• <strong>BA Pengukuran Bersama (.docx)</strong> - BAPB format resmi
          <br/>• <strong>Lampiran Daftar Kayu (.xlsx)</strong> - daftar batang per batang
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <><Spinner size={14}/> Membuat…</> : 'Buat BAP'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function BAPSuccessPanel({ ba, onClose }) {
  return (
    <Modal open title="BAP Berhasil Dibuat" onClose={onClose} width="max-w-md">
      <div className="space-y-4">
        <div className="bg-green-900/20 border border-green-500/30 rounded p-3 text-sm text-green-300">
          BAP <strong>{ba?.no_ba}</strong> berhasil dibuat. Unduh dokumen di bawah:
        </div>
        <div className="space-y-2">
          <button className="btn btn-amber w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/download`)}>
            <Download size={15}/> BA Serah Terima Kayu (.docx)
          </button>
          <button className="btn btn-secondary w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/bapb`)}>
            <Download size={15}/> BA Pengukuran Bersama (.docx)
          </button>
          <button className="btn btn-primary w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/lampiran`)}>
            <FileSpreadsheet size={15}/> Lampiran Daftar Kayu (.xlsx)
          </button>
        </div>
        <div className="flex justify-end">
          <button className="btn btn-secondary" onClick={onClose}>Tutup</button>
        </div>
      </div>
    </Modal>
  )
}

function BAPDetailModal({ ba, onClose }) {
  const batang = ba.batang || []
  const isBAPB = ba.jenis_ba === 'PENGUKURAN_BERSAMA'

  return (
    <Modal open title={`Detail BAP - ${ba.nomor_ba || ba.no_ba}`} onClose={onClose} width="max-w-5xl">
      <div className="space-y-4">
        {/* Info header */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {[
            ['No. BA',     ba.no_ba],
            ['Tanggal',    fmtTgl(ba.tanggal_ba)],
            ['Pihak 1',    ba.pihak_pertama],
            ['Pihak 2',    ba.pihak_kedua],
            ['Jenis',      isBAPB ? 'BA Pengukuran Bersama' : 'BA Serah Terima Kayu'],
            ['Total Batang', fmtInt(ba.total_batang)],
            ['Total Volume', fmtVol(ba.total_volume) + ' m³'],
            ['Status',     ba.status],
          ].map(([l,v]) => (
            <div key={l} className="bg-forest-900/40 rounded p-2">
              <div className="text-[10px] uppercase tracking-wider text-[var(--c-text2)]">{l}</div>
              <div className="font-medium mt-0.5 truncate">{v}</div>
            </div>
          ))}
        </div>

        {/* Tabel batang */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl text-xs">
              <thead>
                <tr>
                  <th className="ctr w-6">#</th>
                  <th>ID Barcode</th>
                  <th>Jenis</th>
                  <th>Kelompok</th>
                  {isBAPB && <><th className="num">Ø Pan</th><th className="num">Ø Ujg</th></>}
                  <th className="num">Ø Rata (cm)</th>
                  <th className="num">Panjang (m)</th>
                  <th className="num">Volume (m³)</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {batang.map((b, i) => (
                  <tr key={i} className={i%2===0?'':'bg-forest-900/20'}>
                    <td className="ctr text-[var(--c-text2)]">{i+1}</td>
                    <td className="font-mono text-[11px]">{b.id_barcode || b.id_kayu}</td>
                    <td>{b.jenis}</td>
                    <td>
                      <span className={`badge ${b.kelompok_jenis==='Meranti'?'badge-green':'badge-amber'}`}>
                        {b.kelompok_jenis}
                      </span>
                    </td>
                    {isBAPB && (
                      <>
                        <td className="num font-mono">{fmtAngka(b.diameter_pangkal_cm, 0)}</td>
                        <td className="num font-mono">{fmtAngka(b.diameter_ujung_cm, 0)}</td>
                      </>
                    )}
                    <td className="num font-mono">{fmtAngka(b.diameter_rata_cm, 0)}</td>
                    <td className="num font-mono">{fmtAngka(b.panjang_m, 0)}</td>
                    <td className="num font-mono font-semibold">{fmtVol(b.volume_m3)}</td>
                    <td className="text-[var(--c-text2)]">{b.keterangan}</td>
                  </tr>
                ))}
                <tr className="bg-amber-900/20 font-bold">
                  <td colSpan={isBAPB ? 8 : 6} className="text-right pr-3 text-amber-400">
                    TOTAL {batang.length} Batang
                  </td>
                  <td className="num font-mono text-amber-400">
                    {fmtVol(batang.reduce((s, b) => s + parseFloat(b.volume_m3 || 0), 0))}
                  </td>
                  <td/>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ════════════════════════════════════════════════════════
// TAB PSDH/DR
// ════════════════════════════════════════════════════════
function TabPSDH() {
  const { hasRole } = useAuth()
  const [mode,    setMode]    = useState('lhp')   // 'lhp' (produksi) | 'skshhk' (penjualan)
  const [data,    setData]    = useState(null)
  const [lhp,     setLhp]     = useState(null)
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState({ status: '' })
  const [lhpModal, setLhpModal] = useState(null)  // null | true | no_lhp string

  const load = async () => {
    setLoading(true)
    try {
      if (mode === 'skshhk') {
        const { data } = await api.get('/laporan/psdh', { params: filter })
        setData(data)
      } else {
        const { data } = await api.get('/laporan/psdh/lhp-list')
        setLhp(data)
      }
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [mode, filter])

  // Baris LHP terfilter status (client-side).
  const lhpRows = (lhp || []).filter(r =>
    !filter.status || (filter.status === 'Belum'
      ? (r.status_psdh === 'Belum' || r.status_dr === 'Belum')
      : (r.status_psdh === 'Bayar' && r.status_dr === 'Bayar')))
  const lhpSum = lhpRows.reduce((a, r) => ({
    vol: a.vol + (r.volume_m3 || 0), psdh: a.psdh + (r.estimasi_psdh || 0),
    dr: a.dr + (r.estimasi_dr || 0),
    belum: a.belum + (r.status_psdh === 'Belum' ? 1 : 0),
  }), { vol: 0, psdh: 0, dr: 0, belum: 0 })
  const lhpUnverified = (lhp || []).some(r => r.tarif_lengkap === false)

  const isLhp = mode === 'lhp'
  const sum = isLhp
    ? { belum: lhpSum.belum, total_volume: lhpSum.vol, estimasi_psdh: lhpSum.psdh, estimasi_dr: lhpSum.dr }
    : data?.summary
  const unverified = isLhp
    ? (lhpUnverified ? ['- sebagian jenis/sortimen'] : [])
    : (data?.summary?.tarif_unverified_kelompok || [])

  return (
    <div className="space-y-4">
      {/* Mode: per LHP (produksi) atau per SKSHHK (penjualan) */}
      <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[['lhp','Per No. LHP (Produksi)'],['skshhk','Per SKSHHK (Penjualan)']].map(([k,l]) => (
          <button key={k} onClick={() => setMode(k)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
            style={{ background: mode===k?'var(--c-surface)':'transparent',
                     color: mode===k?'var(--c-accent)':'var(--c-text2)',
                     boxShadow: mode===k?'var(--shadow-sm)':'none' }}>{l}</button>
        ))}
      </div>

      {/* Summary */}
      {sum && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            ['Belum Bayar',    sum.belum_bayar ?? sum.belum,   true],
            ['Total Volume',   fmtVol(sum.total_volume)+' m³', false],
            ['Est. PSDH',      fmtRp(sum.estimasi_psdh), false],
            ['Est. DR',        fmtRp(sum.estimasi_dr), false],
          ].map(([l,v,warn]) => (
            <div key={l} className={`card p-3 ${warn?'border-amber-500/40':''}`}>
              <div className="text-[10px] uppercase tracking-widest text-[var(--c-text2)]">{l}</div>
              <div className={`font-display font-bold text-lg mt-0.5 ${warn?'text-amber-400':''}`}>{v}</div>
            </div>
          ))}
        </div>
      )}

      {/* Peringatan tarif belum terverifikasi */}
      {unverified.length > 0 && (
        <div className="card p-3 border-amber-500/50 bg-amber-500/10 flex items-start gap-2">
          <span className="text-amber-400 text-lg leading-none">⚠</span>
          <div className="text-xs text-amber-300">
            <b>Tarif PSDH/DR belum terverifikasi</b> ({unverified.join(', ')}). Estimasi pakai
            tarif fallback - <b>jangan dipakai untuk pembayaran PNBP</b> sebelum tarif resmi
            diisi di <b>Master → Tarif PSDH/DR</b>.
          </div>
        </div>
      )}

      {/* Filter */}
      <div className="card p-3 flex gap-3 items-center">
        <label className="label mb-0">Status:</label>
        {['','Belum','Bayar'].map(s => (
          <button key={s}
            className={`btn btn-sm ${filter.status===s?'btn-primary':'btn-secondary'}`}
            onClick={() => setFilter(f=>({...f, status:s}))}>
            {s||'Semua'}
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          {hasRole('operator') && (
            <button className="btn btn-primary btn-sm" onClick={() => setLhpModal(true)}>
              <Receipt size={13}/> Input per LHP
            </button>
          )}
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
          </button>
        </div>
      </div>

      {/* Tabel - per LHP */}
      {isLhp ? (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>No. LHP</th><th>Tanggal</th><th className="num">Batang</th>
                  <th className="num">Vol (m³)</th><th className="num">Est. PSDH (Rp)</th>
                  <th className="num">Est. DR (Rp)</th><th>PSDH</th><th>DR</th>
                  {hasRole('operator') && <th className="ctr">Input</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={9} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
                ) : !lhpRows.length ? (
                  <tr><td colSpan={9}><EmptyState/></td></tr>
                ) : lhpRows.map((r,i) => (
                  <tr key={i}>
                    <td className="font-mono text-xs max-w-64 truncate" title={r.no_lhp}>
                      {r.no_lhp}
                      {r.tarif_lengkap === false && <span className="ml-1 text-amber-400" title="Sebagian jenis/sortimen pakai tarif fallback">*</span>}
                    </td>
                    <td className="text-xs">{fmtTgl(r.tanggal_lhp)}</td>
                    <td className="num font-mono text-xs">{r.batang}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh)}</td>
                    <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr)}</td>
                    <td><span className={`badge ${r.status_psdh==='Bayar'?'badge-green':'badge-red'}`}>{r.status_psdh}</span></td>
                    <td><span className={`badge ${r.status_dr==='Bayar'?'badge-green':'badge-red'}`}>{r.status_dr}</span></td>
                    {hasRole('operator') && (
                      <td className="ctr">
                        <button className="btn btn-secondary btn-sm p-1.5" onClick={() => setLhpModal(r.no_lhp)}>
                          <Receipt size={12}/>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <div className="card overflow-hidden">
        <div className="px-4 py-2 text-[11px] flex items-center gap-1.5"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
          <Receipt size={12}/> Status PSDH/DR di sini <b>otomatis</b> mengikuti pembayaran per No. LHP (batang yang sama). Input dilakukan di mode <b>Per No. LHP</b>.
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. SKSHHK</th>
                <th>Tanggal</th>
                <th>Pembeli</th>
                <th>Kel.</th>
                <th className="num">Vol (m³)</th>
                <th className="num">Est. PSDH (Rp)</th>
                <th className="num">Est. DR (Rp)</th>
                <th>PSDH</th>
                <th>DR</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
              ) : !data?.rows?.length ? (
                <tr><td colSpan={9}><EmptyState/></td></tr>
              ) : data.rows.map((r,i) => (
                <tr key={i}>
                  <td className="font-mono text-xs">{r.no_skshhk}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_skshhk)}</td>
                  <td className="text-sm max-w-36 truncate">{r.pembeli}</td>
                  <td><span className={`badge ${r.kelompok_jenis==='Meranti'?'badge-green':'badge-amber'}`}>
                    {r.kelompok_jenis==='RC'?'RC':'Mer'}
                  </span></td>
                  <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh_idr)}</td>
                  <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr_idr)}</td>
                  <td>
                    <span className={`badge ${r.status_psdh==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_psdh}
                    </span>
                  </td>
                  <td>
                    <span className={`badge ${r.status_dr==='Bayar'?'badge-green':'badge-red'}`}>
                      {r.status_dr}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {lhpModal && <InputLHPModal
                  initialLhp={typeof lhpModal === 'string' ? lhpModal : ''}
                  onClose={()=>setLhpModal(null)} onSaved={()=>{setLhpModal(null);load()}} />}
    </div>
  )
}

function InputLHPModal({ onClose, onSaved, initialLhp = '' }) {
  const [lhpList, setLhpList] = useState([])
  const [noLhp,   setNoLhp]   = useState('')
  const [detail,  setDetail]  = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [saving,  setSaving]  = useState(false)
  const [form, setForm] = useState({
    kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
    kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
  })

  useEffect(() => {
    api.get('/laporan/psdh/lhp-list').then(r => setLhpList(r.data)).catch(() => {})
    if (initialLhp) pickLhp(initialLhp)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickLhp = async (no) => {
    setNoLhp(no); setDetail(null)
    if (!no) return
    setLoadingDetail(true)
    try {
      const { data } = await api.get('/laporan/psdh/lhp-detail', { params: { no_lhp: no } })
      setDetail(data)
      const b = data.billing || {}
      setForm({
        kode_billing_psdh: b.kode_billing_psdh || '', ntpn_psdh: b.ntpn_psdh || '',
        tanggal_psdh: b.tanggal_psdh ? String(b.tanggal_psdh).slice(0,10) : '',
        kode_billing_dr: b.kode_billing_dr || '', ntpn_dr: b.ntpn_dr || '',
        tanggal_dr: b.tanggal_dr ? String(b.tanggal_dr).slice(0,10) : '',
      })
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memuat detail LHP') }
    finally { setLoadingDetail(false) }
  }

  const handleSave = async () => {
    if (!noLhp) return toast.error('Pilih No. LHP dulu')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/psdh/input-lhp', { no_lhp: noLhp, ...form })
      toast.success(`PSDH/DR tersimpan untuk ${data.updated} batang LHP`)
      onSaved()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal simpan') }
    finally { setSaving(false) }
  }

  const s = detail?.summary
  return (
    <Modal open title="Input PSDH/DR per No. LHP" onClose={onClose} width="max-w-5xl">
      <div className="space-y-3">
        <Field label="No. LHP *">
          <select className="input font-mono text-sm" value={noLhp} onChange={e => pickLhp(e.target.value)}>
            <option value="">- Pilih No. LHP - (data batang, volume & estimasi ditarik otomatis)</option>
            {lhpList.map(l => (
              <option key={l.no_lhp} value={l.no_lhp}>
                {l.no_lhp} · {l.batang} btg · {fmtVol(l.volume_m3)} m³ · PSDH {l.status_psdh}
              </option>
            ))}
          </select>
        </Field>

        {loadingDetail && <div className="flex justify-center py-4"><Spinner/></div>}

        {detail && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Kiri - rekap estimasi (scroll internal bila grup banyak) */}
            <div className="space-y-2">
              <div className="border border-[var(--c-border)] rounded overflow-hidden">
                <div className="overflow-y-auto max-h-[32vh] overflow-x-auto">
                  <table className="tbl">
                    <thead className="sticky top-0" style={{ background:'var(--c-surface2)' }}>
                      <tr>
                        <th>Jenis</th><th>Srt</th><th className="num">Btg</th>
                        <th className="num">Vol (m³)</th><th className="num">Est. PSDH</th><th className="num">Est. DR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.rows.map((r,i) => (
                        <tr key={i}>
                          <td className="text-xs">
                            {r.jenis}
                            {r.tarif_source !== 'master' && (
                              <span className="ml-1 text-amber-400" title="Tarif master belum diisi utk jenis/sortimen ini - pakai estimasi fallback">*</span>
                            )}
                          </td>
                          <td className="text-xs font-mono">{r.sortimen}</td>
                          <td className="num font-mono text-xs">{r.jumlah_batang}</td>
                          <td className="num font-mono text-xs">{fmtVol(r.volume_m3)}</td>
                          <td className="num font-mono text-xs">{fmtRp(r.estimasi_psdh_idr)}</td>
                          <td className="num font-mono text-xs">{fmtRp(r.estimasi_dr_idr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <table className="tbl">
                  <tbody>
                    <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                      <td className="text-xs">TOTAL · {s.jumlah_batang} btg</td>
                      <td className="num font-mono text-xs">{fmtVol(s.total_volume)} m³</td>
                      <td className="num font-mono text-xs">{fmtRp(s.estimasi_psdh)}</td>
                      <td className="num font-mono text-xs">{fmtRp(s.estimasi_dr)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {detail.rows.some(r => r.tarif_source !== 'master') && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded p-2">
                  ⚠ Baris bertanda <b>*</b> memakai tarif fallback - tarif master (Master → Tarif PSDH/DR)
                  belum diisi utk jenis × sortimen × tahun tsb. Isi master agar estimasi pakai tarif resmi.
                </div>
              )}
              {s.tarif_unverified_kelompok?.length > 0 && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/40 rounded p-2">
                  ⚠ Tarif belum terverifikasi utk: {s.tarif_unverified_kelompok.join(', ')} - estimasi pakai fallback.
                </div>
              )}
            </div>

            {/* Kanan - form billing PSDH + DR (kompak, 3 field sebaris) */}
            <div className="space-y-2">
              <div>
                <div className="text-xs font-semibold text-green-400 mb-1 uppercase tracking-wider">PSDH</div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Kode Billing">
                    <input className="input font-mono text-xs" value={form.kode_billing_psdh}
                      onChange={e=>setForm(f=>({...f,kode_billing_psdh:e.target.value}))} />
                  </Field>
                  <Field label="NTPN">
                    <input className="input font-mono text-xs" value={form.ntpn_psdh}
                      onChange={e=>setForm(f=>({...f,ntpn_psdh:e.target.value}))} />
                  </Field>
                  <Field label="Tgl Bayar">
                    <input type="date" className="input text-xs" value={form.tanggal_psdh}
                      onChange={e=>setForm(f=>({...f,tanggal_psdh:e.target.value}))} />
                  </Field>
                </div>
              </div>
              <div className="border-t border-[var(--c-border)] pt-2">
                <div className="text-xs font-semibold text-amber-400 mb-1 uppercase tracking-wider">Dana Reboisasi (DR)</div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Kode Billing">
                    <input className="input font-mono text-xs" value={form.kode_billing_dr}
                      onChange={e=>setForm(f=>({...f,kode_billing_dr:e.target.value}))} />
                  </Field>
                  <Field label="NTPN">
                    <input className="input font-mono text-xs" value={form.ntpn_dr}
                      onChange={e=>setForm(f=>({...f,ntpn_dr:e.target.value}))} />
                  </Field>
                  <Field label="Tgl Bayar">
                    <input type="date" className="input text-xs" value={form.tanggal_dr}
                      onChange={e=>setForm(f=>({...f,tanggal_dr:e.target.value}))} />
                  </Field>
                </div>
              </div>
              <div className="text-[11px] text-[var(--c-text2)]">
                Billing/NTPN tersimpan ke semua batang LHP ini.
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving || !detail}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan PSDH/DR'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function InputPSDHModal({ no_skshhk, onClose, onSaved }) {
  const [form, setForm] = useState({
    no_skshhk,
    kode_billing_psdh:'', ntpn_psdh:'', tanggal_psdh:'',
    kode_billing_dr:'',   ntpn_dr:'',   tanggal_dr:'',
    nomor_elhp:'',
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post('/laporan/psdh/input', form)
      toast.success('Data PSDH/DR berhasil disimpan')
      onSaved()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal simpan') }
    finally { setSaving(false) }
  }

  return (
    <Modal open title={`Input PSDH/DR - ${no_skshhk}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-xs text-[var(--c-text2)] bg-forest-900/50 p-3 rounded border border-[var(--c-border)]">
          Masukkan nomor billing dan NTPN dari SIPNBP/SIMPONI.
        </div>
        <Field label="No. eLHP">
          <input className="input font-mono text-sm" placeholder="001/ITCIKU/LHP-KBS/2024"
            value={form.nomor_elhp} onChange={e=>setForm(f=>({...f,nomor_elhp:e.target.value}))} />
        </Field>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-green-400 mb-2 uppercase tracking-wider">PSDH</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing PSDH">
              <input className="input font-mono text-xs" value={form.kode_billing_psdh}
                onChange={e=>setForm(f=>({...f,kode_billing_psdh:e.target.value}))} />
            </Field>
            <Field label="NTPN PSDH">
              <input className="input font-mono text-xs" value={form.ntpn_psdh}
                onChange={e=>setForm(f=>({...f,ntpn_psdh:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar PSDH">
              <input type="date" className="input" value={form.tanggal_psdh}
                onChange={e=>setForm(f=>({...f,tanggal_psdh:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="border-t border-[var(--c-border)] pt-3">
          <div className="text-xs font-semibold text-amber-400 mb-2 uppercase tracking-wider">Dana Reboisasi (DR)</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kode Billing DR">
              <input className="input font-mono text-xs" value={form.kode_billing_dr}
                onChange={e=>setForm(f=>({...f,kode_billing_dr:e.target.value}))} />
            </Field>
            <Field label="NTPN DR">
              <input className="input font-mono text-xs" value={form.ntpn_dr}
                onChange={e=>setForm(f=>({...f,ntpn_dr:e.target.value}))} />
            </Field>
            <Field label="Tanggal Bayar DR">
              <input type="date" className="input" value={form.tanggal_dr}
                onChange={e=>setForm(f=>({...f,tanggal_dr:e.target.value}))} />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <><Spinner size={14}/> Menyimpan…</> : 'Simpan PSDH/DR'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ════════════════════════════════════════════════════════
// TAB KIRIM EMAIL
// ════════════════════════════════════════════════════════
const now0 = new Date()
const BULAN_NM2 = ['','Januari','Februari','Maret','April','Mei','Juni',
                   'Juli','Agustus','September','Oktober','November','Desember']
const JENIS_OPTS = [
  { value:'lmkb',            label:'LMKB',              sub:'Laporan Mutasi Kayu Bulat', ext:'xlsx' },
  { value:'rekap-penjualan', label:'Rekap Penjualan',   sub:'Per periode & pembeli',     ext:'xlsx' },
  { value:'bap',             label:'Berita Acara (BAP)',sub:'Pilih No. BA',               ext:'docx' },
  { value:'rekap-skshhk',    label:'Rekap SKSHHK',      sub:'Pilih No. SKSHHK',          ext:'docx' },
]

function TabKirimEmail() {
  const { hasRole } = useAuth()
  const [emailStatus, setEmailStatus] = useState(null)
  const [jenis,     setJenis]     = useState('lmkb')
  const [email,     setEmail]     = useState('')
  const [catatan,   setCatatan]   = useState('')
  const [sending,   setSending]   = useState(false)
  const [msg,       setMsg]       = useState(null)
  const [showCfg,   setShowCfg]   = useState(false)

  const [tahun,     setTahun]     = useState(now0.getFullYear())
  const [bulan,     setBulan]     = useState(now0.getMonth()+1)
  const [tpk,       setTpk]       = useState('TPK-ANT-KM0')
  const [tglDari,   setTglDari]   = useState(`${now0.getFullYear()}-${String(now0.getMonth()+1).padStart(2,'0')}-01`)
  const [tglKe,     setTglKe]     = useState(now0.toISOString().slice(0,10))
  const [pembeli,   setPembeli]   = useState('')
  const [pembeliList,setPembeliList]=useState([])
  const [noBA,      setNoBA]      = useState('')
  const [baList,    setBAList]    = useState([])
  const [noSKSHHK,  setNoSKSHHK] = useState('')
  const [skshhkList,setSkshhkList]=useState([])

  const refreshStatus = () =>
    api.get('/laporan/email-status').then(r=>setEmailStatus(r.data.tersedia)).catch(()=>setEmailStatus(false))

  useEffect(() => {
    refreshStatus()
    api.get('/laporan/rekap-penjualan/pembeli').then(r=>setPembeliList(r.data)).catch(()=>{})
    api.get('/laporan/bap').then(r=>setBAList(r.data||[])).catch(()=>{})
    api.get('/penjualan?per_page=100&sort=tanggal_skshhk&dir=desc')
      .then(r=>setSkshhkList([...new Set((r.data.data||[]).map(x=>x.no_skshhk))]))
      .catch(()=>{})
  }, [])

  const buildParams = () => {
    if (jenis==='lmkb')            return {tahun,bulan,tpk}
    if (jenis==='rekap-penjualan') return {tgl_dari:tglDari,tgl_ke:tglKe,pembeli:pembeli||undefined}
    if (jenis==='bap')             return {no_ba:noBA}
    if (jenis==='rekap-skshhk')    return {no_skshhk:noSKSHHK}
    return {}
  }

  const handleKirim = async () => {
    if (!email.trim()) { setMsg({ok:false,text:'Email tujuan wajib diisi'}); return }
    setSending(true); setMsg(null)
    try {
      const {data} = await api.post('/laporan/kirim-email', {jenis,email:email.trim(),catatan,...buildParams()})
      setMsg({ok:true,text:data.pesan})
    } catch(e) {
      setMsg({ok:false,text:e.response?.data?.error||'Gagal mengirim email'})
    } finally { setSending(false) }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      {/* Status konfigurasi */}
      {emailStatus===false && (
        <div className="card p-4 flex items-center justify-between gap-3"
          style={{background:'var(--c-danger-bg)',border:'1px solid #fca5a5'}}>
          <div className="flex items-center gap-2 text-sm" style={{color:'var(--c-danger)'}}>
            <AlertCircle size={15}/> Konfigurasi email belum diatur. Email tidak dapat dikirim.
          </div>
          {hasRole('admin') && (
            <button onClick={()=>setShowCfg(true)} className="btn btn-sm flex-shrink-0"
              style={{background:'var(--c-danger)',color:'#fff'}}>
              <Settings size={12}/> Konfigurasi
            </button>
          )}
        </div>
      )}
      {emailStatus===true && (
        <div className="flex justify-between items-center card p-3">
          <div className="flex items-center gap-2 text-sm" style={{color:'var(--c-success)'}}>
            <CheckCircle2 size={14}/> Konfigurasi email aktif
          </div>
          {hasRole('admin') && (
            <button onClick={()=>setShowCfg(true)} className="btn btn-secondary btn-sm">
              <Settings size={12}/> Ubah Konfigurasi
            </button>
          )}
        </div>
      )}

      <div className="card p-5 space-y-4">
        <div className="font-display font-bold text-sm uppercase tracking-widest" style={{color:'var(--c-text2)'}}>
          Pilih Jenis Laporan
        </div>
        <div className="grid grid-cols-2 gap-2">
          {JENIS_OPTS.map(opt=>(
            <button key={opt.value} onClick={()=>{setJenis(opt.value);setMsg(null)}}
              className="p-3 rounded-xl text-left transition-all"
              style={{
                background: jenis===opt.value?'var(--c-accent3)':'var(--c-surface2)',
                border:`2px solid ${jenis===opt.value?'var(--c-accent)':'var(--c-border)'}`,
              }}>
              <div className="font-semibold text-sm" style={{color:jenis===opt.value?'var(--c-accent)':'var(--c-text)'}}>{opt.label}</div>
              <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>{opt.sub} · .{opt.ext}</div>
            </button>
          ))}
        </div>

        {/* Parameter */}
        {jenis==='lmkb' && (
          <div className="grid grid-cols-3 gap-3">
            <div><label className="label">Tahun</label>
              <select className="input" value={tahun} onChange={e=>setTahun(+e.target.value)}>
                {[2024,2025,2026].map(y=><option key={y}>{y}</option>)}</select></div>
            <div><label className="label">Bulan</label>
              <select className="input" value={bulan} onChange={e=>setBulan(+e.target.value)}>
                {BULAN_NM2.slice(1).map((n,i)=><option key={i+1} value={i+1}>{n}</option>)}</select></div>
            <div><label className="label">TPK</label>
              <select className="input" value={tpk} onChange={e=>setTpk(e.target.value)}>
                <option>TPK-ANT-KM0</option><option>TPK-HTN-KM88</option></select></div>
          </div>
        )}
        {jenis==='rekap-penjualan' && (
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Dari Tanggal</label>
              <input type="date" className="input" value={tglDari} onChange={e=>setTglDari(e.target.value)}/></div>
            <div><label className="label">Sampai Tanggal</label>
              <input type="date" className="input" value={tglKe} onChange={e=>setTglKe(e.target.value)}/></div>
            <div className="col-span-2"><label className="label">Pembeli <span style={{color:'var(--c-text3)',fontWeight:400}}>(kosong = semua)</span></label>
              <select className="input" value={pembeli} onChange={e=>setPembeli(e.target.value)}>
                <option value="">- Semua Pembeli -</option>
                {pembeliList.map(p=><option key={p} value={p}>{p}</option>)}</select></div>
          </div>
        )}
        {jenis==='bap' && (
          <div><label className="label">No. Berita Acara</label>
            <select className="input font-mono" value={noBA} onChange={e=>setNoBA(e.target.value)}>
              <option value="">- Pilih No. BA -</option>
              {baList.map(b=>(
                <option key={b.no_ba} value={b.no_ba}>{b.no_ba} · {b.pihak_kedua||'-'} · {b.tanggal_ba?.slice(0,10)||''}</option>
              ))}</select></div>
        )}
        {jenis==='rekap-skshhk' && (
          <div className="space-y-2">
            <label className="label">No. SKSHHK</label>
            <select className="input font-mono" value={noSKSHHK} onChange={e=>setNoSKSHHK(e.target.value)}>
              <option value="">- Pilih dari daftar -</option>
              {skshhkList.map(s=><option key={s} value={s}>{s}</option>)}
            </select>
            <input className="input font-mono text-sm" placeholder="atau ketik langsung…"
              value={noSKSHHK} onChange={e=>setNoSKSHHK(e.target.value.toUpperCase())}/>
          </div>
        )}

        <div><label className="label">Email Tujuan *</label>
          <input type="email" className="input" placeholder="penerima@email.com"
            value={email} onChange={e=>setEmail(e.target.value)}/></div>

        <div><label className="label">Catatan <span style={{color:'var(--c-text3)',fontWeight:400}}>(opsional)</span></label>
          <textarea className="input resize-none" rows={2} placeholder="Pesan tambahan dalam email…"
            value={catatan} onChange={e=>setCatatan(e.target.value)}/></div>

        {msg && (
          <div className="px-3 py-2.5 rounded-xl text-sm flex items-start gap-2"
            style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                    color:msg.ok?'var(--c-success)':'var(--c-danger)',
                    border:`1px solid ${msg.ok?'#86efac':'#fca5a5'}`}}>
            {msg.ok?<CheckCircle2 size={14} className="flex-shrink-0 mt-0.5"/>:<AlertCircle size={14} className="flex-shrink-0 mt-0.5"/>}
            {msg.text}
          </div>
        )}

        <button onClick={handleKirim} disabled={sending||emailStatus===false||!email.trim()} className="btn btn-primary w-full">
          {sending?<><RefreshCw size={14} className="animate-spin"/> Mengirim…</>:<><Send size={14}/> Kirim Laporan via Email</>}
        </button>
      </div>

      {showCfg && <EmailConfigModal onClose={()=>{setShowCfg(false);refreshStatus()}}/>}
    </div>
  )
}

function EmailConfigModal({ onClose }) {
  const [cfg,setCfg]=useState({smtp_host:'',smtp_port:587,smtp_user:'',smtp_pass:'',from_name:'PUHH ITCI',from_email:'',use_tls:true,aktif:true,keterangan:''})
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [testing,setTesting]=useState(false)
  const [testEmail,setTestEmail]=useState('')
  const [msg,setMsg]=useState(null)

  useEffect(()=>{
    api.get('/penjualan/email-config')
      .then(r=>{if(r.data?.smtp_host)setCfg(c=>({...c,...r.data,smtp_pass:''}))})
      .catch(()=>{}).finally(()=>setLoading(false))
  },[])

  const handleSave=async()=>{
    if(!cfg.smtp_host||!cfg.smtp_user||!cfg.from_email){
      setMsg({ok:false,text:'SMTP Host, Username, dan Email Pengirim wajib diisi'});return
    }
    setSaving(true);setMsg(null)
    try{
      const payload={...cfg};if(!payload.smtp_pass)delete payload.smtp_pass
      await api.put('/penjualan/email-config',payload)
      setMsg({ok:true,text:'Konfigurasi disimpan'})
    }catch(e){setMsg({ok:false,text:e.response?.data?.error||'Gagal simpan'})}
    finally{setSaving(false)}
  }
  const handleTest=async()=>{
    if(!testEmail.trim())return;setTesting(true);setMsg(null)
    try{
      const{data}=await api.post('/penjualan/email-test',{email:testEmail.trim()})
      setMsg({ok:data.ok,text:data.ok?`Test berhasil dikirim ke ${testEmail}`:data.error})
    }catch(e){setMsg({ok:false,text:e.response?.data?.error||'Gagal test'})}
    finally{setTesting(false)}
  }

  return(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(4px)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Settings size={16} style={{color:'var(--c-accent)'}}/>
            <span className="font-display font-bold" style={{color:'var(--c-text)'}}>Konfigurasi Email SMTP</span>
          </div>
          <button onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading?<div className="text-center py-8"><Spinner size={20}/></div>:(<>
            {/* Quick-fill preset */}
            <div>
              <div className="text-xs font-semibold mb-1.5 uppercase tracking-wide" style={{color:'var(--c-text2)'}}>
                Preset Provider
              </div>
              <div className="flex gap-2 flex-wrap">
                {[
                  {label:'Gmail',    host:'smtp.gmail.com',      port:587, tls:true,  hint:'Gunakan App Password (bukan password biasa)'},
                  {label:'Outlook',  host:'smtp.office365.com',  port:587, tls:true,  hint:'Login dengan email & password Outlook'},
                  {label:'Yahoo',    host:'smtp.mail.yahoo.com', port:587, tls:true,  hint:'Gunakan App Password Yahoo'},
                ].map(p=>(
                  <button key={p.label} type="button"
                    onClick={()=>setCfg(c=>({...c,smtp_host:p.host,smtp_port:p.port,use_tls:p.tls}))}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
                    style={{
                      background: cfg.smtp_host===p.host ? 'var(--c-accent3)' : 'var(--c-surface2)',
                      border: `1px solid ${cfg.smtp_host===p.host ? 'var(--c-accent)' : 'var(--c-border)'}`,
                      color: cfg.smtp_host===p.host ? 'var(--c-accent)' : 'var(--c-text2)',
                    }}>
                    {p.label}
                  </button>
                ))}
              </div>
              {cfg.smtp_host==='smtp.gmail.com' && (
                <div className="text-xs mt-1.5 px-2 py-1.5 rounded-lg" style={{background:'var(--c-accent3)',color:'var(--c-accent)'}}>
                  Gmail: wajib gunakan <b>App Password</b>, bukan password biasa.
                  Aktifkan di <b>myaccount.google.com → Keamanan → App Password</b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="SMTP Host (server, bukan email) *">
                <input className="input font-mono text-sm" placeholder="smtp.gmail.com"
                  value={cfg.smtp_host}
                  onChange={e=>setCfg(c=>({...c,smtp_host:e.target.value.trim()}))}/>
                {cfg.smtp_host.includes('@') && (
                  <div className="text-xs mt-1" style={{color:'var(--c-danger)'}}>
                    ⚠ Ini terlihat seperti email, bukan server SMTP. Gunakan tombol preset di atas.
                  </div>
                )}
              </Field>
              <Field label="Port">
                <input type="number" className="input font-mono text-sm"
                  value={cfg.smtp_port} onChange={e=>setCfg(c=>({...c,smtp_port:+e.target.value}))}/>
              </Field>
            </div>
            <Field label="Username (alamat email lengkap) *">
              <input type="email" className="input text-sm" placeholder="nama@gmail.com"
                value={cfg.smtp_user} onChange={e=>setCfg(c=>({...c,smtp_user:e.target.value}))}/>
            </Field>
            <Field label="Password / App Password *">
              <input type="password" className="input text-sm" placeholder="Kosongkan jika tidak diubah"
                value={cfg.smtp_pass} onChange={e=>setCfg(c=>({...c,smtp_pass:e.target.value}))}
                autoComplete="new-password"/>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Nama Pengirim">
                <input className="input text-sm" value={cfg.from_name} onChange={e=>setCfg(c=>({...c,from_name:e.target.value}))}/>
              </Field>
              <Field label="Email Pengirim *">
                <input type="email" className="input text-sm" value={cfg.from_email} onChange={e=>setCfg(c=>({...c,from_email:e.target.value}))}/>
              </Field>
            </div>
            <div className="flex gap-4 text-sm" style={{color:'var(--c-text)'}}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cfg.use_tls} onChange={e=>setCfg(c=>({...c,use_tls:e.target.checked}))}/>
                Gunakan STARTTLS (port 587)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cfg.aktif} onChange={e=>setCfg(c=>({...c,aktif:e.target.checked}))}/>
                Aktif
              </label>
            </div>
            <Field label="Keterangan">
              <input className="input text-sm" value={cfg.keterangan||''} onChange={e=>setCfg(c=>({...c,keterangan:e.target.value}))}/>
            </Field>
            <div className="rounded-xl p-3 space-y-2" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
              <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Test Kirim Email</div>
              <div className="flex gap-2">
                <input type="email" className="input text-sm flex-1" placeholder="Email tujuan test"
                  value={testEmail} onChange={e=>setTestEmail(e.target.value)}/>
                <button onClick={handleTest} disabled={testing||!testEmail.trim()} className="btn btn-secondary btn-sm flex-shrink-0">
                  {testing?<Spinner size={13}/>:<><Send size={13}/> Test</>}
                </button>
              </div>
            </div>
            {msg&&(
              <div className="px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                        color:msg.ok?'var(--c-success)':'var(--c-danger)',
                        border:`1px solid ${msg.ok?'#86efac':'#fca5a5'}`}}>
                {msg.ok?<CheckCircle2 size={14}/>:<AlertCircle size={14}/>} {msg.text}
              </div>
            )}
          </>)}
        </div>
        <div className="flex justify-between px-5 py-3 flex-shrink-0"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">Tutup</button>
          <button onClick={handleSave} disabled={saving||loading} className="btn btn-primary btn-sm">
            {saving?<><Spinner size={13}/> Menyimpan…</>:'Simpan Konfigurasi'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB SIPASHUT
// ════════════════════════════════════════════════════════
const BULAN_NM_SP = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']

const KELAS_SP     = ['KBK','KBS','KB30','KB40','KB50','KB60']
const JENIS_LBL_SP = { jumlah:'Jumlah', Meranti:'Meranti', RC:'Rimba Campuran', KI:'Kayu Indah' }

function n0(v) { return Number(v || 0) }
function fmtSB(v) { const n = n0(v); return n === 0 ? '' : n.toLocaleString('id-ID') }
function fmtSV(v) { const n = n0(v); return n === 0 ? '' : n.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2}) }
function fmtSBz(v) { return n0(v).toLocaleString('id-ID') }
function fmtSVz(v) { return n0(v).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2}) }

// ── Shared table header untuk SIPASHUT ─────────────────────────────────────────
function SipashutTableHead() {
  const bdr = 'border-b border-r border-[var(--c-border)]'
  const th  = `px-1 py-1.5 text-center text-[10px] font-semibold ${bdr}`
  const thG = `px-1 py-1.5 text-center text-[10px] font-semibold border-b border-[var(--c-border)]`
  return (
    <thead>
      <tr style={{background:'#1e3a5f', color:'#fff'}}>
        <th className={`px-2 py-2 text-left text-xs font-semibold border-b border-r border-[var(--c-border)]`}
          style={{minWidth:200}} rowSpan={2}>Uraian</th>
        <th className={`px-2 py-2 text-center text-xs font-semibold ${bdr}`}
          style={{minWidth:100}} rowSpan={2}>Jenis Kayu</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KBK ≤19 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KBS 20-29 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB30 30-39 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB40 40-49 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB50 50-59 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}>KB60 ≥60 cm</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold ${bdr}`} colSpan={2}
          style={{background:'rgba(255,200,50,0.25)'}}>Total (KB30-KB60)</th>
        <th className={`px-2 py-1.5 text-center text-xs font-semibold border-b border-[var(--c-border)]`} colSpan={2}
          style={{background:'rgba(100,180,255,0.18)'}}>Grand Total (KBS-KB60)</th>
      </tr>
      <tr style={{background:'#2a4a7f', color:'#dde'}}>
        {['KBK','KBS','KB30','KB40','KB50','KB60'].map(k => (
          <React.Fragment key={k}>
            <th className={th}>Btg</th>
            <th className={th}>m³</th>
          </React.Fragment>
        ))}
        <th className={th} style={{background:'rgba(255,200,50,0.18)'}}>Btg</th>
        <th className={th} style={{background:'rgba(255,200,50,0.18)'}}>m³</th>
        <th className={th} style={{background:'rgba(100,180,255,0.12)'}}>Btg</th>
        <th className={thG} style={{background:'rgba(100,180,255,0.12)'}}>m³</th>
      </tr>
    </thead>
  )
}

// ── Baris data per kategori (4 sub-baris: Jumlah + 3 jenis) ────────────────────
function SipashutKatRows({ kat, isTotal }) {
  const TIPE_BG = {
    lhp:       '#dbeeff',
    penjualan: '#fff0f0',
    bucking:   '#fff8ed',
  }
  const TIPE_BADGE = {
    lhp:       { bg:'#1a6bb5', label:'LHP' },
    penjualan: { bg:'#b51a1a', label:'PENJ' },
    bucking:   { bg:'#b56a00', label:'BUCK' },
  }
  const bdr = 'border-b border-r border-[var(--c-border)]'

  const badge = TIPE_BADGE[kat.tipe] || { bg:'#444', label:kat.tipe }
  const katBg = isTotal ? '#fef9ec' : (TIPE_BG[kat.tipe] || '#fff')

  return (
    <>
      {['jumlah','Meranti','RC','KI'].map((jenis, ji) => {
        const diam      = kat.rows[jenis] || {}
        const isJumlah  = ji === 0
        const rowBg     = isJumlah ? katBg : 'transparent'
        const fw        = isJumlah ? 'font-semibold' : 'font-normal'

        return (
          <tr key={jenis} style={{background: rowBg, borderBottom:'1px solid var(--c-border)'}}>
            {/* Uraian - merge 4 baris */}
            {isJumlah && (
              <td rowSpan={4} className={`px-2 py-1.5 ${bdr} align-middle`}
                style={{background: katBg, verticalAlign:'middle'}}>
                <div className="flex flex-col gap-0.5">
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[9px] px-1.5 py-0.5 rounded text-white font-bold leading-none"
                      style={{background: badge.bg}}>{badge.label}</span>
                    <span className="text-xs font-semibold leading-snug">{kat.label}</span>
                  </span>
                </div>
              </td>
            )}
            {/* Jenis */}
            <td className={`px-2 py-1 text-xs ${bdr} ${fw}`}
              style={{background: isJumlah ? 'rgba(0,0,0,0.04)' : 'transparent'}}>
              {JENIS_LBL_SP[jenis]}
            </td>
            {/* Kelas diameter */}
            {KELAS_SP.map(k => (
              <React.Fragment key={k}>
                <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} ${fw}`}>
                  {fmtSB(diam[k]?.btg)}
                </td>
                <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} ${fw}`}>
                  {fmtSV(diam[k]?.vol)}
                </td>
              </React.Fragment>
            ))}
            {/* Total KB30-KB60 */}
            <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} font-semibold`}
              style={{background:'rgba(255,210,60,0.12)'}}>
              {fmtSBz(diam.total_btg)}
            </td>
            <td className={`px-1 py-1 text-right text-xs tabular-nums ${bdr} font-semibold`}
              style={{background:'rgba(255,210,60,0.12)'}}>
              {fmtSVz(diam.total_vol)}
            </td>
            {/* Grand Total KBS-KB60 */}
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-r border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(46,117,181,0.08)'}}>
              {fmtSBz(diam.grand_btg)}
            </td>
            <td className={`px-1 py-1 text-right text-xs tabular-nums border-b border-[var(--c-border)] ${isJumlah?'font-bold':'font-semibold'}`}
              style={{background:'rgba(46,117,181,0.08)'}}>
              {fmtSVz(diam.grand_vol)}
            </td>
          </tr>
        )
      })}
    </>
  )
}

// ── Tabel satu bulan atau total ─────────────────────────────────────────────────
function SipashutSection({ label, kategori, isTotal = false, labelStyle = {} }) {
  return (
    <div className="card overflow-hidden mb-3">
      <div className="px-4 py-2 text-sm font-bold flex items-center gap-2"
        style={{ borderBottom:'1px solid var(--c-border)', ...labelStyle }}>
        {!isTotal && <span className="text-amber-400">◆</span>}
        {label}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs" style={{minWidth:1000}}>
          <SipashutTableHead />
          <tbody>
            {kategori.map((kat, ki) => (
              <SipashutKatRows key={ki} kat={kat} isTotal={isTotal} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TabSIPASHUT ─────────────────────────────────────────────────────────────────
function TabSIPASHUT() {
  const [sub, setSub] = useState('sipashut')
  return (
    <div className="space-y-3">
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {[
          {id:'sipashut',  label:'SIPASHUT (Produksi & Penjualan)'},
          {id:'pemanenan', label:'Pemanenan (LHC vs LHP)'},
          {id:'realisasipetak', label:'Realisasi per Petak'},
          {id:'pelaporan', label:'Pelaporan per Batang'},
          {id:'luaspetak', label:'Luasan per Petak'},
        ].map(t => (
          <button key={t.id}
            onClick={() => setSub(t.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors
              ${sub===t.id
                ? 'border-amber-400 text-amber-400'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {sub === 'sipashut'  && <TabSIPASHUTMain />}
      {sub === 'pemanenan' && <TabPemanenan />}
      {sub === 'realisasipetak' && <RealisasiPerPetak />}
      {sub === 'pelaporan' && <SipashutPelaporan />}
      {sub === 'luaspetak' && <LuasanPerPetak />}
    </div>
  )
}

// ── Realisasi Pengukuran & LHP per Petak (matriks bulanan) ──────────────────
const BLN_ABBR = ['','Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des']
function RealisasiPerPetak() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [data, setData]   = useState(null)
  const [loading, setLoading] = useState(false)
  const [dl, setDl]       = useState(false)
  const TAHUN_OPT = Array.from({length:7}, (_,i)=>now.getFullYear()-i)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/laporan/realisasi-petak', { params: { tahun } }); setData(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() /* eslint-disable-next-line */ }, [tahun])

  const download = async () => {
    setDl(true)
    try {
      const res = await api.get('/laporan/realisasi-petak/download', { params: { tahun }, responseType:'blob' })
      const url = URL.createObjectURL(res.data); const a = document.createElement('a')
      a.href = url; a.download = `Realisasi_Petak_${tahun}.xlsx`; a.click(); URL.revokeObjectURL(url)
    } catch {} finally { setDl(false) }
  }

  const Section = ({ title, sec, color }) => (
    <div className="card overflow-hidden">
      <div className="px-4 py-2.5 font-bold text-sm" style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)', color }}>
        {title}
      </div>
      <div className="overflow-x-auto">
        <table className="tbl text-xs" style={{ whiteSpace:'nowrap' }}>
          <thead><tr>
            <th style={{position:'sticky',left:0,background:'var(--c-surface2)'}}>Blok</th>
            <th>Petak</th>
            {BLN_ABBR.slice(1).map((b,i)=><th key={i} className="num">{b}</th>)}
            <th className="num" style={{background:'#fef9c3'}}>Bln Lalu</th>
            <th className="num" style={{background:'#dcfce7'}}>Bln Ini</th>
            <th className="num" style={{background:'#e0f2fe'}}>s.d Bln Ini</th>
          </tr></thead>
          <tbody>
            {sec.rows.length===0 ? (
              <tr><td colSpan={17} className="text-center py-6" style={{color:'var(--c-text3)'}}>Tidak ada data</td></tr>
            ) : sec.rows.map((p,i)=>(
              <tr key={i}>
                <td style={{position:'sticky',left:0,background:'var(--c-surface)'}} className="text-xs">{p.kode_blok}</td>
                <td className="font-mono text-xs font-semibold">{p.petak}</td>
                {Array.from({length:12},(_,m)=>(
                  <td key={m} className="num font-mono">
                    {(p.bulan[m+1]||p.batang[m+1])
                      ? <>{fmtVol(p.bulan[m+1])} <span style={{color:'var(--c-text3)',fontWeight:400}}>({fmtInt(p.batang[m+1])})</span></>
                      : '-'}
                  </td>
                ))}
                <td className="num font-mono" style={{background:'#fefce8'}}>{p.bln_lalu?fmtVol(p.bln_lalu):'-'} <span style={{color:'var(--c-text3)'}}>({fmtInt(p.bln_lalu_btg)})</span></td>
                <td className="num font-mono font-semibold" style={{background:'#f0fdf4'}}>{p.bln_ini?fmtVol(p.bln_ini):'-'} <span style={{color:'var(--c-text3)',fontWeight:400}}>({fmtInt(p.bln_ini_btg)})</span></td>
                <td className="num font-mono font-bold" style={{background:'#f0f9ff'}}>{p.sd?fmtVol(p.sd):'-'} <span style={{color:'var(--c-text3)',fontWeight:400}}>({fmtInt(p.sd_btg)})</span></td>
              </tr>
            ))}
            {sec.rows.length>0 && (
              <tr style={{background:'#e0f2f1', fontWeight:700}}>
                <td style={{position:'sticky',left:0,background:'#e0f2f1'}}>TOTAL</td><td></td>
                {Array.from({length:12},(_,m)=>(
                  <td key={m} className="num font-mono">
                    {(sec.total.bulan[m+1]||sec.total.batang[m+1])
                      ? <>{fmtVol(sec.total.bulan[m+1])} ({fmtInt(sec.total.batang[m+1])})</>
                      : '-'}
                  </td>
                ))}
                <td className="num font-mono">{fmtVol(sec.total.bln_lalu)} ({fmtInt(sec.total.bln_lalu_btg)})</td>
                <td className="num font-mono">{fmtVol(sec.total.bln_ini)} ({fmtInt(sec.total.bln_ini_btg)})</td>
                <td className="num font-mono">{fmtVol(sec.total.sd)} ({fmtInt(sec.total.sd_btg)})</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Tahun</label>
          <select className="input" value={tahun} onChange={e=>setTahun(e.target.value)}>
            {TAHUN_OPT.map(y=><option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        {data && <div className="text-xs" style={{color:'var(--c-text2)'}}>
          Bulan acuan: <b>{BLN_ABBR[data.bulan_acuan]}</b> (bulan berjalan)
        </div>}
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat
        </button>
        <div className="flex-1" />
        <button className="btn btn-primary btn-sm" onClick={download} disabled={dl || !data}>
          <FileSpreadsheet size={13}/> {dl?'Menyiapkan…':'Download Excel'}
        </button>
      </div>
      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
      : !data ? null : (
        <>
          <Section title={`A1. Realisasi Pengukuran — Ø ≥ 20 cm (m³) — ${data.tahun}`}  sec={data.pengukuran.k20}   color="#0d7a6e" />
          <Section title={`A2. Realisasi Pengukuran — Ø 10-19 cm (m³) — ${data.tahun}`} sec={data.pengukuran.k1019} color="#b45309" />
          <Section title={`B1. Realisasi LHP — Ø ≥ 20 cm (m³) — ${data.tahun}`}          sec={data.lhp.k20}          color="#2563eb" />
          <Section title={`B2. Realisasi LHP — Ø 10-19 cm (m³) — ${data.tahun}`}         sec={data.lhp.k1019}        color="#b45309" />
        </>
      )}
      <p className="text-xs" style={{color:'var(--c-text3)'}}>
        Tabel dipisah kelas diameter: <b>Ø ≥ 20 cm</b> dan <b>Ø 10-19 cm</b>. Baris = petak, kolom = bulan.
        <b> Bln Ini</b> = bulan berjalan, <b>s.d Bln Ini</b> = akumulasi Jan s.d bulan berjalan.
        Sumber: Pengukuran (t_lhc_pengukuran) · LHP (t_lhp_batang).
      </p>
    </div>
  )
}

// ── Luasan per Petak (rencana master vs realisasi + alert) ──────────────────
function LuasanPerPetak() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const now = new Date()
  const today = now.toISOString().slice(0, 10)

  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [rows, setRows]   = useState([])
  const [nMelebihi, setN] = useState(0)
  const [loading, setLoading] = useState(false)
  const [blokList, setBlokList] = useState([])

  // form realisasi (rencana di-set di Master Data)
  const [fRl, setFRl] = useState({ kode_blok:'', petak:'', tanggal: today, luas_ha:'' })

  const loadRekap = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/sipashut/luas-petak/rekap', { params: { tahun, bulan } })
      setRows(data.rows || []); setN(data.jumlah_melebihi || 0)
    } catch { toast.error('Gagal memuat rekap luas') } finally { setLoading(false) }
  }
  useEffect(() => { loadRekap() }, [tahun, bulan])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const tambahRealisasi = async () => {
    if (!fRl.kode_blok || !fRl.petak) return toast.error('Blok & petak wajib diisi')
    if (!(Number(fRl.luas_ha) > 0)) return toast.error('Luas realisasi harus > 0')
    try {
      await api.post('/laporan/sipashut/luas-petak/realisasi', fRl)
      toast.success('Realisasi ditambahkan'); setFRl({ kode_blok:'', petak:'', tanggal: today, luas_ha:'' }); loadRekap()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const tot = rows.reduce((a, r) => ({
    ren: a.ren + (r.luas_rencana||0), lalu: a.lalu + (r.r_lalu||0),
    ini: a.ini + (r.r_ini||0), sd: a.sd + (r.r_sd||0), sisa: a.sisa + (r.sisa||0),
  }), { ren:0, lalu:0, ini:0, sd:0, sisa:0 })

  const lbl = { fontSize:11, fontWeight:600, color:'var(--c-text2)' }
  const blokOpts = (blokList || []).map(b => b.kode_blok || b)

  return (
    <div className="space-y-4">
      {nMelebihi > 0 && (
        <div className="card p-3 border-l-4 flex items-start gap-2" style={{ borderColor:'#dc2626', background:'rgba(220,38,38,.06)' }}>
          <AlertCircle size={16} className="text-red-600 mt-0.5" />
          <div className="text-xs text-red-700"><b>{nMelebihi} petak melebihi luas rencana</b> - realisasi s.d bulan ini &gt; rencana. Cek baris merah di tabel.</div>
        </div>
      )}

      {/* Input realisasi (luas rencana di-set di Master Data) */}
      {canEdit && (
        <div className="card p-4 space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="font-bold text-sm">Tambah Realisasi Luas</div>
            <span className="text-xs text-[var(--c-text3)]">Luas rencana di-set di <b>Pengaturan → Master Data → Luas Petak</b></span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <div><label style={lbl}>Blok</label>
              <select className="input text-sm" value={fRl.kode_blok} onChange={e => setFRl(s=>({...s,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>{blokOpts.map(b => <option key={b}>{b}</option>)}
              </select></div>
            <div><label style={lbl}>Petak</label><input className="input text-sm" value={fRl.petak} onChange={e => setFRl(s=>({...s,petak:e.target.value}))} placeholder="Petak" /></div>
            <div><label style={lbl}>Tanggal</label><input type="date" className="input text-sm" value={fRl.tanggal} onChange={e => setFRl(s=>({...s,tanggal:e.target.value}))} /></div>
            <div><label style={lbl}>Luas (ha)</label><input type="number" step="0.0001" className="input text-sm font-mono" value={fRl.luas_ha} onChange={e => setFRl(s=>({...s,luas_ha:e.target.value}))} placeholder="0" /></div>
          </div>
          <div className="flex justify-end"><button className="btn btn-primary btn-sm" onClick={tambahRealisasi}>+ Tambah Realisasi</button></div>
        </div>
      )}

      {/* Rekap */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2" style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">Rekap Luasan per Petak</span>
          <div className="flex gap-2 items-center">
            <select className="input text-sm" style={{ width:120 }} value={bulan} onChange={e => setBulan(+e.target.value)}>
              {BULAN_NM_SP.slice(1).map((b, i) => <option key={i+1} value={i+1}>{b}</option>)}
            </select>
            <select className="input text-sm" style={{ width:90 }} value={tahun} onChange={e => setTahun(+e.target.value)}>
              {Array.from({ length: 5 }, (_, i) => now.getFullYear() - i).map(y => <option key={y}>{y}</option>)}
            </select>
            <button className="btn btn-secondary btn-sm" onClick={loadRekap} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>Blok</th><th>Petak</th><th className="num">Rencana (ha)</th>
              <th className="num">Real. Bln Lalu</th><th className="num">Real. Bln Ini</th>
              <th className="num">Real. s.d</th><th className="num">Sisa</th><th>Status</th>
            </tr></thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8 text-[var(--c-text2)]">Belum ada data luasan.</td></tr>
              ) : <>
                {rows.map((r, i) => (
                  <tr key={i} style={r.melebihi ? { background:'#fff5f5' } : undefined}>
                    <td className="text-xs">{r.kode_blok}</td>
                    <td className="text-xs">{r.petak}</td>
                    <td className="num font-mono text-xs">{r.luas_rencana ? fmtVol(r.luas_rencana) : '-'}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_lalu)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtVol(r.r_ini)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.r_sd)}</td>
                    <td className="num font-mono text-xs" style={{ color: r.sisa < 0 ? '#dc2626' : 'var(--c-text)' }}>{r.luas_rencana ? fmtVol(r.sisa) : '-'}</td>
                    <td>{r.melebihi
                      ? <span className="badge" style={{ background:'#fee2e2', color:'#b91c1c' }}>Melebihi Rencana</span>
                      : (r.luas_rencana ? <span className="badge" style={{ background:'#dcfce7', color:'#15803d' }}>Dalam Rencana</span>
                          : <span className="badge" style={{ background:'#f1f5f9', color:'#64748b' }}>Rencana belum di-set</span>)}</td>
                  </tr>
                ))}
                <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                  <td colSpan={2} className="text-xs">TOTAL</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.ren)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.lalu)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.ini)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.sd)}</td>
                  <td className="num font-mono text-xs">{fmtVol(tot.sisa)}</td>
                  <td></td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── Pelaporan per Batang (sudah/belum) + rekap per petak ────────────────────
function SipashutPelaporan() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const now = new Date()
  const today = now.toISOString().slice(0, 10)

  const [teks, setTeks]       = useState('')
  const [hasil, setHasil]     = useState(null)
  const [resolving, setResolving] = useState(false)
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet]         = useState('')
  const [saving, setSaving]   = useState(false)

  const [list, setList]       = useState([])
  const [totVol, setTotVol]   = useState(0)
  const [fq, setFq]           = useState('')
  const [loading, setLoading] = useState(false)

  const [tahun, setTahun]     = useState(now.getFullYear())
  const [bulan, setBulan]     = useState(now.getMonth() + 1)
  const [rekap, setRekap]     = useState([])

  const loadList = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/sipashut/lapor', { params: { q: fq } })
      setList(data.data || []); setTotVol(data.total_volume || 0)
    } catch { toast.error('Gagal memuat daftar') } finally { setLoading(false) }
  }
  const loadRekap = async () => {
    try {
      const { data } = await api.get('/laporan/sipashut/rekap-petak', { params: { tahun, bulan } })
      setRekap(data.rows || [])
    } catch {}
  }
  useEffect(() => { loadList() }, [])
  useEffect(() => { loadRekap() }, [tahun, bulan])

  const parseIds = () => teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)

  const generate = async () => {
    const ids = parseIds()
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang / barcode')
    setResolving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor/resolve', { ids })
      setHasil(data.data || [])
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memproses') }
    finally { setResolving(false) }
  }

  const belum = (hasil || []).filter(r => r.found && r.status === 'belum')

  const lapor = async () => {
    if (!belum.length) return toast.error('Tidak ada batang "belum" untuk dilaporkan')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/sipashut/lapor',
        { ids: belum.map(r => r.id_kayu), tanggal_lapor: tanggal, keterangan: ket })
      toast.success(`${data.tersimpan} batang ditandai sudah dilaporkan`)
      setTeks(''); setHasil(null); setKet(''); loadList(); loadRekap()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const batal = async (r) => {
    if (!(await confirm({ title:'Batalkan Pelaporan', message:`Batalkan pelaporan batang ${r.id_kayu}?`, confirmText:'Ya', danger:true }))) return
    try { await api.delete(`/laporan/sipashut/lapor/${encodeURIComponent(r.id_kayu)}`); loadList(); loadRekap() } catch {}
  }

  const Badge = ({ s }) => s === 'sudah'
    ? <span className="badge" style={{ background:'#dcfce7', color:'#15803d' }}>Sudah Dilaporkan</span>
    : s === 'belum'
      ? <span className="badge" style={{ background:'#fef3c7', color:'#b45309' }}>Belum Dilaporkan</span>
      : <span className="badge" style={{ background:'#fee2e2', color:'#b91c1c' }}>Tidak Ditemukan</span>

  const totR = rekap.reduce((a, r) => ({
    bl: a.bl + r.btg_lalu, vbl: a.vbl + r.vol_lalu,
    bi: a.bi + r.btg_ini,  vbi: a.vbi + r.vol_ini,
    bs: a.bs + r.btg_sd,   vbs: a.vbs + r.vol_sd,
  }), { bl:0, vbl:0, bi:0, vbi:0, bs:0, vbs:0 })

  return (
    <div className="space-y-4">
      {/* Input generate */}
      {canEdit && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-amber-500" />
            <span className="font-bold text-sm">Pelaporan Sipashut - Input ID Batang / ID Barcode</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <textarea className="input font-mono" rows={3} value={teks} onChange={e => setTeks(e.target.value)}
                placeholder="Tempel / scan ID batang atau ID barcode - pisahkan spasi, koma, atau baris baru…" />
            </div>
            <div className="flex flex-col justify-start">
              <button className="btn btn-secondary btn-sm" onClick={generate} disabled={resolving}>
                {resolving ? <RefreshCw size={13} className="animate-spin" /> : <>Generate</>}
              </button>
              {hasil && <div className="text-xs mt-2 text-[var(--c-text2)]">{hasil.length} baris · <b className="text-amber-600">{belum.length} belum</b></div>}
            </div>
          </div>

          {hasil && hasil.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-lg border border-[var(--c-border)]">
                <table className="tbl">
                  <thead><tr><th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th><th className="num">Vol (m³)</th><th>Status</th></tr></thead>
                  <tbody>
                    {hasil.map((r, i) => (
                      <tr key={i}>
                        <td className="font-mono text-xs">{r.id_kayu || r.input}</td>
                        <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                        <td className="text-xs">{r.jenis || '-'}</td>
                        <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                        <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                        <td><Badge s={r.found ? r.status : null} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div><label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Lapor</label>
                  <input type="date" className="input text-sm" value={tanggal} onChange={e => setTanggal(e.target.value)} /></div>
                <div className="flex-1 min-w-[180px]"><label className="text-xs text-[var(--c-text2)] block mb-1">Keterangan</label>
                  <input className="input text-sm" value={ket} onChange={e => setKet(e.target.value)} placeholder="Opsional…" /></div>
                <button className="btn btn-primary btn-sm" onClick={lapor} disabled={saving || !belum.length}>
                  {saving ? <RefreshCw size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} Tandai Sudah Dilaporkan ({belum.length})
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Rekap per petak */}
      <div className="card p-4">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <span className="font-bold text-sm">Rekapitulasi per Petak <span className="text-xs font-normal text-[var(--c-text2)]">· yang sudah dilaporkan</span></span>
          <div className="flex gap-2 items-center">
            <select className="input text-sm" style={{ width:130 }} value={bulan} onChange={e => setBulan(+e.target.value)}>
              {BULAN_NM_SP.slice(1).map((b, i) => <option key={i+1} value={i+1}>{b}</option>)}
            </select>
            <select className="input text-sm" style={{ width:90 }} value={tahun} onChange={e => setTahun(+e.target.value)}>
              {Array.from({ length: 5 }, (_, i) => now.getFullYear() - i).map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th rowSpan={2}>Blok</th><th rowSpan={2}>Petak</th>
                <th colSpan={2} className="ctr">Bulan Lalu</th>
                <th colSpan={2} className="ctr">Bulan Ini ({BULAN_NM_SP[bulan]})</th>
                <th colSpan={2} className="ctr">s.d Bulan Ini</th>
              </tr>
              <tr>
                <th className="num">Btg</th><th className="num">Vol</th>
                <th className="num">Btg</th><th className="num">Vol</th>
                <th className="num">Btg</th><th className="num">Vol</th>
              </tr>
            </thead>
            <tbody>
              {rekap.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8 text-[var(--c-text2)]">Belum ada batang dilaporkan.</td></tr>
              ) : <>
                {rekap.map((r, i) => (
                  <tr key={i}>
                    <td className="text-xs">{r.kode_blok}</td>
                    <td className="text-xs">{r.petak}</td>
                    <td className="num font-mono text-xs">{fmtInt(r.btg_lalu)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.vol_lalu)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtInt(r.btg_ini)}</td>
                    <td className="num font-mono text-xs font-bold">{fmtVol(r.vol_ini)}</td>
                    <td className="num font-mono text-xs">{fmtInt(r.btg_sd)}</td>
                    <td className="num font-mono text-xs">{fmtVol(r.vol_sd)}</td>
                  </tr>
                ))}
                <tr className="font-bold" style={{ background:'var(--c-surface2)' }}>
                  <td colSpan={2} className="text-xs">TOTAL</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bl)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbl)}</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bi)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbi)}</td>
                  <td className="num font-mono text-xs">{fmtInt(totR.bs)}</td><td className="num font-mono text-xs">{fmtVol(totR.vbs)}</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daftar sudah dilaporkan */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2" style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">Batang Sudah Dilaporkan <span className="text-xs font-normal text-[var(--c-text2)]">· {list.length} batang · {fmtVol(totVol)} m³</span></span>
          <div className="flex gap-2 items-center">
            <input className="input text-sm" style={{ width:170 }} placeholder="Cari ID/jenis…" value={fq}
              onChange={e => setFq(e.target.value)} onKeyDown={e => e.key==='Enter' && loadList()} />
            <button className="btn btn-secondary btn-sm" onClick={loadList} disabled={loading}><RefreshCw size={13} className={loading?'animate-spin':''} /></button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th><th className="num">Vol (m³)</th><th>Tgl Lapor</th><th>Ket.</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={canEdit?8:7} className="text-center py-8 text-[var(--c-text2)]">Belum ada batang dilaporkan.</td></tr>
              ) : list.map(r => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.id_kayu}</td>
                  <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_lapor)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && <td><button className="btn btn-secondary btn-sm px-2" onClick={() => batal(r)}><Trash2 size={13} /></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function TabSIPASHUTMain() {
  const now   = new Date()
  const [tahun,     setTahun]     = useState(now.getFullYear())
  const [bulan,     setBulan]     = useState(now.getMonth() + 1)
  const [data,      setData]      = useState(null)
  const [loading,   setLoading]   = useState(false)
  const [dlLoading, setDlLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    setData(null)
    try {
      const { data: d } = await api.get('/laporan/sipashut', { params: { tahun, bulan } })
      setData(d)
    } catch { toast.error('Gagal memuat data SIPASHUT') }
    finally  { setLoading(false) }
  }

  const download = async () => {
    setDlLoading(true)
    try {
      const resp = await api.get('/laporan/sipashut/download',
        { params: { tahun, bulan }, responseType: 'blob' })
      const url  = URL.createObjectURL(resp.data)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `SIPASHUT_${tahun}_sd_${BULAN_NM_SP[bulan]}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal download SIPASHUT') }
    finally  { setDlLoading(false) }
  }

  const hasAnyData = data && (data.bulan?.length > 0 || data.total?.kategori?.length > 0)

  return (
    <div className="space-y-4">
      {/* ── Filter - sama seperti LMKB ── */}
      <div className="card p-3 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Tahun</label>
          <input type="number" className="input w-24" value={tahun}
            onChange={e => setTahun(Number(e.target.value))} min={2020} max={2099}/>
        </div>
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">s.d Bulan</label>
          <select className="input w-36" value={bulan}
            onChange={e => setBulan(Number(e.target.value))}>
            {BULAN_NM_SP.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
        </div>
        <button onClick={load} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? <><Spinner size={13}/> Memuat…</> : <><RefreshCw size={13}/> Tampilkan</>}
        </button>
        {hasAnyData && (
          <button onClick={download} disabled={dlLoading} className="btn btn-secondary btn-sm ml-auto">
            {dlLoading
              ? <><Spinner size={13}/> Mengunduh…</>
              : <><FileSpreadsheet size={13}/> Download Excel</>}
          </button>
        )}
      </div>

      {/* ── Loading ── */}
      {loading && <div className="card p-10 flex justify-center"><Spinner size={28}/></div>}

      {/* ── Hasil ── */}
      {!loading && data && (
        <div>
          {/* Judul laporan */}
          <div className="card mb-3 px-5 py-3"
            style={{background:'var(--c-surface2)', borderLeft:'4px solid var(--c-primary)'}}>
            <p className="font-bold text-base tracking-wide">
              LAPORAN SIPASHUT - PRODUKSI &amp; PENJUALAN KAYU BULAT
            </p>
            <p className="text-xs text-[var(--c-text2)] mt-0.5">
              PT. ITCI Kartika Utama &nbsp;·&nbsp; Tahun {data.tahun}
              &nbsp;s.d&nbsp; <span className="font-semibold text-amber-400">{data.bulan_akhir_label}</span>
            </p>
          </div>

          {/* Tidak ada data */}
          {!hasAnyData && (
            <EmptyState msg={`Tidak ada data produksi / penjualan untuk periode ini`}/>
          )}

          {/* Per-bulan sections */}
          {(data.bulan || []).map(bul => (
            <SipashutSection
              key={bul.bulan}
              label={`${bul.label} ${data.tahun}`}
              kategori={bul.kategori}
              labelStyle={{background:'var(--c-surface2)', color:'var(--c-text)'}}
            />
          ))}

          {/* Total Keseluruhan */}
          {data.total?.kategori?.length > 0 && (
            <SipashutSection
              label={data.total.label}
              kategori={data.total.kategori}
              isTotal={true}
              labelStyle={{background:'#1e3a5f', color:'#fff'}}
            />
          )}
        </div>
      )}

      {/* ── Belum dimuat ── */}
      {!loading && !data && (
        <div className="card p-10">
          <EmptyState msg="Pilih Tahun dan s.d Bulan, lalu klik Tampilkan"/>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB PEMANENAN - LHC vs LHP per blok/petak/jenis
// ════════════════════════════════════════════════════════
function TabPemanenan() {
  const now = new Date()
  const BULAN_PMN = ['','Januari','Februari','Maret','April','Mei','Juni',
                     'Juli','Agustus','September','Oktober','November','Desember']
  const [tahun,     setTahun]     = useState(now.getFullYear())
  const [bulan,     setBulan]     = useState(0)
  const [data,      setData]      = useState(null)
  const [loading,   setLoading]   = useState(false)
  const [dlLoading, setDlLoading] = useState(false)

  const buildParams = () => {
    const p = { tahun }
    if (bulan) p.bulan = bulan
    return p
  }

  const load = async () => {
    setLoading(true); setData(null)
    try {
      const { data: d } = await api.get('/laporan/pemanenan', { params: buildParams() })
      setData(d)
    } catch { toast.error('Gagal memuat data Pemanenan') }
    finally  { setLoading(false) }
  }

  const download = async () => {
    setDlLoading(true)
    try {
      const resp = await api.get('/laporan/pemanenan/download',
        { params: buildParams(), responseType: 'blob' })
      const url = URL.createObjectURL(resp.data)
      const a   = document.createElement('a')
      a.href     = url
      const suf = bulan ? `_${BULAN_PMN[bulan]}` : ''
      a.download = `Laporan_Pemanenan_${tahun}${suf}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal download Pemanenan') }
    finally  { setDlLoading(false) }
  }

  const pct = v => v == null ? '-' : `${Number(v).toFixed(2)}%`
  const fmtTglRange = (a, b) => {
    if (!a && !b) return '-'
    const f = s => s ? s.split('-').reverse().join('-') : ''
    const fa = f(a), fb = f(b)
    return fa === fb ? fa : `${fa} s.d ${fb}`
  }
  const hasRows = data?.rows?.length > 0

  return (
    <div className="space-y-4">
      <div className="card p-3 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Tahun</label>
          <input type="number" className="input w-24" value={tahun}
            onChange={e => setTahun(Number(e.target.value))} min={2020} max={2099}/>
        </div>
        <div>
          <label className="block text-xs text-[var(--c-text2)] mb-1">Bulan</label>
          <select className="input w-36" value={bulan}
            onChange={e => setBulan(Number(e.target.value))}>
            <option value={0}>Semua Bulan</option>
            {BULAN_PMN.slice(1).map((nm, i) => (
              <option key={i+1} value={i+1}>{nm}</option>
            ))}
          </select>
        </div>
        <button onClick={load} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? <><Spinner size={13}/> Memuat…</> : <><RefreshCw size={13}/> Tampilkan</>}
        </button>
        {hasRows && (
          <button onClick={download} disabled={dlLoading} className="btn btn-secondary btn-sm ml-auto">
            {dlLoading ? <><Spinner size={13}/> Mengunduh…</> : <><FileSpreadsheet size={13}/> Download Excel</>}
          </button>
        )}
      </div>

      {loading && <div className="card p-10 flex justify-center"><Spinner size={28}/></div>}

      {!loading && data && (
        <>
          <div className="card mb-3 px-5 py-3"
            style={{background:'var(--c-surface2)', borderLeft:'4px solid var(--c-primary)'}}>
            <p className="font-bold text-base tracking-wide">LAPORAN PEMANENAN - LHC vs LHP</p>
            <p className="text-xs text-[var(--c-text2)] mt-0.5">
              PT. ITCI Kartika Utama &nbsp;·&nbsp; Tahun <span className="font-semibold text-amber-400">{data.tahun || 'Semua'}</span>
            </p>
          </div>

          {!hasRows && <EmptyState msg="Tidak ada data pemanenan untuk periode ini"/>}

          {hasRows && (
            <div className="card overflow-x-auto">
              <table className="tbl w-full text-xs">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>ID Barcode</th>
                    <th>Kode Blok</th>
                    <th>Nama Blok</th>
                    <th>Petak</th>
                    <th>No Pohon</th>
                    <th>Jenis</th>
                    <th>Kelompok</th>
                    <th className="text-right">Ø (cm)</th>
                    <th className="text-right">T (m)</th>
                    <th className="text-right">LHC Vol (m³)</th>
                    <th className="text-right">LHP Batang</th>
                    <th className="text-right">LHP Vol (m³)</th>
                    <th>Tanggal LHP</th>
                    <th className="text-right">% Vol</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{i+1}</td>
                      <td className="font-mono text-[10px]">{r.id_barcode}</td>
                      <td>{r.kode_blok}</td>
                      <td>{r.nama_blok}</td>
                      <td>{r.id_petak}</td>
                      <td>{r.no_pohon}</td>
                      <td>{r.jenis}</td>
                      <td>{r.kelompok_jenis}</td>
                      <td className="num">{fmtAngka(r.diameter_cm, 1)}</td>
                      <td className="num">{fmtAngka(r.tinggi_m, 1)}</td>
                      <td className="num">{fmtVol(r.lhc_vol)}</td>
                      <td className="num">{fmtInt(r.lhp_batang)}</td>
                      <td className="num">{fmtVol(r.lhp_vol)}</td>
                      <td>{fmtTglRange(r.tgl_lhp_min, r.tgl_lhp_max)}</td>
                      <td className="num">{pct(r.persen_vol)}</td>
                    </tr>
                  ))}
                  {data.grand && (
                    <tr style={{background:'#1E3A5F', color:'#fff', fontWeight:700}}>
                      <td colSpan={11} className="text-center">GRAND TOTAL LHP</td>
                      <td className="num">{fmtInt(data.grand.lhp_batang)}</td>
                      <td className="num">{fmtVol(data.grand.lhp_vol)}</td>
                      <td colSpan={2}></td>
                    </tr>
                  )}
                  {(data.unmatched || []).length > 0 && (
                    <>
                      <tr style={{background:'#FFF4CE', fontWeight:600}}>
                        <td colSpan={15} style={{color:'#996600'}}>
                          LHP Tanpa Match LHC ({data.unmatched.length} barcode)
                        </td>
                      </tr>
                      {data.unmatched.map((u, i) => (
                        <tr key={`u-${i}`} style={{background:'#FFF4CE'}}>
                          <td>{i+1}</td>
                          <td className="font-mono text-[10px]">{u.id_barcode}</td>
                          <td colSpan={9}></td>
                          <td className="num">{fmtInt(u.lhp_batang)}</td>
                          <td className="num">{fmtVol(u.lhp_vol)}</td>
                          <td>{fmtTglRange(u.tgl_lhp_min, u.tgl_lhp_max)}</td>
                          <td></td>
                        </tr>
                      ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {!loading && !data && (
        <div className="card p-10">
          <EmptyState msg="Pilih Tahun lalu klik Tampilkan"/>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB STAPEL METER - Laporan Non-Batang
// ════════════════════════════════════════════════════════
function TabStapelMeter() {
  const fmtV2  = n => n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits:2, maximumFractionDigits:2 })
  const fmtTgl2 = s => { if (!s) return '-'; try { const d = new Date(s); return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}` } catch { return s } }

  const [tabSub,     setTabSub]     = useState('pengukuran')
  const [pengukuran, setPengukuran] = useState(null)
  const [lhpData,    setLhpData]    = useState(null)
  const [penjualan,  setPenjualan]  = useState(null)
  const [rekap,      setRekap]      = useState(null)
  const [loading,    setLoading]    = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const [r1, r2, r3, r4] = await Promise.all([
        api.get('/stapel-meter', { params: { per_page: 200 } }),
        api.get('/stapel-meter/lhp', { params: { per_page: 200 } }),
        api.get('/stapel-meter/penjualan', { params: { per_page: 200 } }),
        api.get('/stapel-meter/rekap'),
      ])
      setPengukuran(r1.data); setLhpData(r2.data)
      setPenjualan(r3.data);  setRekap(r4.data)
    } catch { toast.error('Gagal memuat data Stapel Meter') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      {/* KPI */}
      {rekap && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { l:'Total Volume SM',        v: fmtV2(rekap.summary?.total_volume_sm)       + ' m³', c:'var(--c-accent)' },
            { l:'Volume Setelah Konversi', v: fmtV2(rekap.summary?.total_volume_konversi) + ' m³', c:'var(--c-blue)' },
            { l:'Volume LHP Stapel',      v: fmtV2(rekap.summary?.total_lhp_volume)      + ' m³', c:'#d97706' },
            { l:'Volume Terjual Stapel',  v: fmtV2(rekap.summary?.total_jual_volume)     + ' m³', c:'#22c55e' },
          ].map(({ l, v, c }) => (
            <div key={l} className="card p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                style={{ background: c + '18', color: c }}>
                <BarChart2 size={15}/>
              </div>
              <div>
                <div className="font-bold text-sm font-mono" style={{ color:'var(--c-text)' }}>{v}</div>
                <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Info */}
      <div className="rounded-xl p-3 flex items-center gap-3" style={{ background:'#f0f9ff', border:'1px solid #bae6fd' }}>
        <Layers size={18} style={{ color:'#0284c7' }} className="flex-shrink-0"/>
        <div className="text-sm" style={{ color:'#0c4a6e' }}>
          <strong>Stapel Meter</strong> - Volume dihitung dari dimensi tumpukan (P×L×T).
          Konversi default: <strong>0,63</strong>.
        </div>
      </div>

      {/* Sub-tab */}
      <div className="flex flex-wrap gap-1 items-center justify-between">
        <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
          {[
            { key:'pengukuran', label:'Pengukuran Stapel' },
            { key:'lhp',        label:'LHP Stapel' },
            { key:'penjualan',  label:'Penjualan Stapel' },
            { key:'rekap_jenis',label:'Rekap Per Jenis' },
          ].map(({ key, label }) => (
            <button key={key} onClick={() => setTabSub(key)}
              className="px-4 py-2 rounded-lg text-sm font-semibold transition-all"
              style={{ background:tabSub===key?'var(--c-surface)':'transparent',
                       color:tabSub===key?'var(--c-accent)':'var(--c-text2)',
                       boxShadow:tabSub===key?'var(--shadow-sm)':'none' }}>
              {label}
            </button>
          ))}
        </div>
        <button onClick={load} disabled={loading} className="btn btn-secondary btn-sm">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Refresh
        </button>
      </div>

      {/* Pengukuran Stapel */}
      {tabSub === 'pengukuran' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Data Pengukuran Stapel Meter
            <span className="ml-2 text-xs font-normal">({pengukuran?.pagination?.total || 0} data)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Tanggal</th><th>Jenis</th>
                <th className="num">P (m)</th><th className="num">L (m)</th><th className="num">T (m)</th>
                <th className="num">Vol. SM (m³)</th><th className="num">Konversi</th>
                <th className="num">Vol. Konversi (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={8} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !pengukuran?.data?.length ? <tr><td colSpan={8} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
                : <>
                  {pengukuran.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs font-medium">{r.jenis}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.panjang)}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.lebar)}</td>
                      <td className="num font-mono text-xs">{fmtV2(r.tinggi)}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(r.volume_sm)}</td>
                      <td className="num font-mono text-xs">{r.konversi}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.volume_konversi)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={5} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(pengukuran.data.reduce((a,r)=>a+Number(r.volume_sm||0),0))}</td>
                    <td></td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(pengukuran.data.reduce((a,r)=>a+Number(r.volume_konversi||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* LHP Stapel */}
      {tabSub === 'lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            LHP Stapel Meter
            <span className="ml-2 text-xs font-normal">({lhpData?.pagination?.total || 0} data)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>No. LHP</th><th>Tanggal</th><th>Tumpukkan</th>
                <th>Lokasi / Petak</th><th className="num">Total Volume (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={5} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !lhpData?.data?.length ? <tr><td colSpan={5} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada LHP Stapel</td></tr>
                : <>
                  {lhpData.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_lhp}</td>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs">{r.tumpukkan || '-'}</td>
                      <td className="text-xs">{r.lokasi_petak || '-'}</td>
                      <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.total_volume)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={4} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(lhpData.data.reduce((a,r)=>a+Number(r.total_volume||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Penjualan Stapel */}
      {tabSub === 'penjualan' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Penjualan Stapel Meter
            <span className="ml-2 text-xs font-normal">({penjualan?.pagination?.total || 0} transaksi)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>No. SKSHHK</th><th>No. DKB</th><th>Tanggal</th>
                <th>Tujuan</th><th>Jenis</th><th className="num">Volume (m³)</th>
              </tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={6} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
                : !penjualan?.data?.length ? <tr><td colSpan={6} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada penjualan stapel</td></tr>
                : <>
                  {penjualan.data.map(r => (
                    <tr key={r.id}>
                      <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_skshhk}</td>
                      <td className="font-mono text-xs">{r.no_dkb || '-'}</td>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs">{r.tujuan || '-'}</td>
                      <td className="text-xs font-medium">{r.jenis}</td>
                      <td className="num font-mono font-bold" style={{ color:'#22c55e' }}>{fmtV2(r.volume)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                    <td colSpan={5} className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                    <td className="num font-mono font-bold" style={{ color:'#22c55e' }}>{fmtV2(penjualan.data.reduce((a,r)=>a+Number(r.volume||0),0))}</td>
                  </tr>
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Rekap per jenis ── */}
      {tabSub === 'rekap_jenis' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>
            Rekapitulasi Stapel Meter Per Jenis
          </div>
          <table className="tbl">
            <thead><tr>
              <th>Jenis Kayu</th><th className="num">Cacah</th>
              <th className="num">Volume SM (m³)</th><th className="num">Vol. Setelah Konversi (m³)</th>
            </tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={4} className="text-center py-10"><RefreshCw size={18} className="animate-spin mx-auto" style={{ color:'var(--c-text3)' }}/></td></tr>
              : !rekap?.per_jenis?.length ? <tr><td colSpan={4} className="text-center py-8" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
              : <>
                {rekap.per_jenis.map((r, i) => (
                  <tr key={i}>
                    <td className="font-medium text-xs">{r.jenis}</td>
                    <td className="num font-mono">{r.cacah}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(r.volume_sm)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(r.volume_konversi)}</td>
                  </tr>
                ))}
                <tr style={{ background:'var(--c-surface2)', fontWeight:700 }}>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>Total</td>
                  <td className="num font-mono">{rekap.per_jenis.reduce((a,r)=>a+Number(r.cacah||0),0)}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-accent)' }}>{fmtV2(rekap.per_jenis.reduce((a,r)=>a+Number(r.volume_sm||0),0))}</td>
                  <td className="num font-mono font-bold" style={{ color:'var(--c-blue)' }}>{fmtV2(rekap.per_jenis.reduce((a,r)=>a+Number(r.volume_konversi||0),0))}</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB SASARAN MUTU
// ════════════════════════════════════════════════════════
function TabSasaranMutu() {
  const now = new Date()
  const [tahun,   setTahun]   = useState(now.getFullYear())
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(false)
  const [sub,     setSub]     = useState('penarikan_vs_lhc')

  function fmtN2(v) {
    const n = parseFloat(v)
    if (isNaN(n) || v === null || v === undefined) return '-'
    return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  function fmtPct(v) {
    if (v === null || v === undefined) return '-'
    const n = parseFloat(v)
    return isNaN(n) ? '-' : `${n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
  }
  function pctColor(v) {
    if (v === null || v === undefined) return 'var(--c-text2)'
    const n = parseFloat(v)
    if (isNaN(n)) return 'var(--c-text2)'
    if (n >= 90) return '#22c55e'
    if (n >= 70) return '#f59e0b'
    return '#ef4444'
  }

  const load = async () => {
    setLoading(true)
    try {
      const { data: d } = await api.get('/laporan/sasaran-mutu', { params: { tahun } })
      setData(d)
    } catch { toast.error('Gagal memuat data sasaran mutu') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [tahun])

  const SUB_TABS = [
    { id: 'penarikan_vs_lhc',       label: 'Penarikan vs LHC' },
    { id: 'lhc_vs_lhp',             label: 'LHC vs LHP' },
    { id: 'penarikan_vs_pengukuran', label: 'Penarikan vs Pengukuran' },
    { id: 'pengukuran_vs_lhp',       label: 'Pengukuran vs LHP' },
    { id: 'lhc_vs_lhp_petak',        label: 'LHC vs LHP (Petak)' },
  ]

  const handleDownloadExcel = async () => {
    try {
      const res = await api.get('/laporan/sasaran-mutu/excel', {
        params: { tahun },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `SasaranMutu_${tahun || 'Semua'}_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('File Excel berhasil diunduh')
    } catch { toast.error('Gagal mengunduh Excel') }
  }

  return (
    <div className="space-y-4">
      {/* Header filter */}
      <div className="card p-4 flex items-end gap-4 flex-wrap">
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Tahun</label>
          <select className="input text-sm" style={{ width: 100 }}
            value={tahun} onChange={e => setTahun(e.target.value)}>
            {[2024, 2025, 2026, 2027].map(y => <option key={y}>{y}</option>)}
          </select>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat Ulang
        </button>
        <button className="btn btn-secondary btn-sm" onClick={handleDownloadExcel} disabled={loading || !data}>
          <FileSpreadsheet size={13} /> Download Excel (5 Sheet)
        </button>
      </div>

      {/* Sub tabs */}
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {SUB_TABS.map(st => (
          <button key={st.id}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors
              ${sub === st.id
                ? 'border-teal-400 text-teal-400'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
            onClick={() => setSub(st.id)}>
            {st.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="text-center py-12">
          <RefreshCw size={24} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }} />
        </div>
      )}

      {/* ── Perbandingan 1: Penarikan vs LHC ── */}
      {!loading && sub === 'penarikan_vs_lhc' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Penarikan Kayu vs Data LHC (Cruising)
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi penarikan terhadap potensi inventarisasi
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th rowSpan={2} className="num">Luas (ha)</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Penarikan Kayu</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband1?.length ? (
                  <tr><td colSpan={9} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband1.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.luas_ha ? fmtN2(r.luas_ha) : '-'}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono">{r.tarik_pohon ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>{fmtN2(r.tarik_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {/* Total row */}
                  {(() => {
                    const tot = data.perband1.reduce((a, r) => ({
                      lhc_pohon:   a.lhc_pohon   + (r.lhc_pohon || 0),
                      lhc_vol:     a.lhc_vol     + parseFloat(r.lhc_vol   || 0),
                      tarik_pohon: a.tarik_pohon + (r.tarik_pohon || 0),
                      tarik_vol:   a.tarik_vol   + parseFloat(r.tarik_vol || 0),
                    }), { lhc_pohon: 0, lhc_vol: 0, tarik_pohon: 0, tarik_vol: 0 })
                    const pPhn = tot.lhc_pohon ? +(tot.tarik_pohon / tot.lhc_pohon * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol   ? +(tot.tarik_vol   / tot.lhc_vol   * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={3} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_pohon}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono">{tot.tarik_pohon}</td>
                        <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>{fmtN2(tot.tarik_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 2: LHC vs LHP ── */}
      {!loading && sub === 'lhc_vs_lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data LHC (Cruising) vs LHP (Produksi)
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi produksi terhadap potensi inventarisasi
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband2?.length ? (
                  <tr><td colSpan={7} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband2.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_pohon ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {/* Total row */}
                  {(() => {
                    const tot = data.perband2.reduce((a, r) => ({
                      lhc_pohon: a.lhc_pohon + (r.lhc_pohon || 0),
                      lhc_vol:   a.lhc_vol   + parseFloat(r.lhc_vol  || 0),
                      lhp_pohon: a.lhp_pohon + (r.lhp_pohon || 0),
                      lhp_vol:   a.lhp_vol   + parseFloat(r.lhp_vol  || 0),
                    }), { lhc_pohon: 0, lhc_vol: 0, lhp_pohon: 0, lhp_vol: 0 })
                    const pPhn = tot.lhc_pohon ? +(tot.lhp_pohon / tot.lhc_pohon * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol   ? +(tot.lhp_vol   / tot.lhc_vol   * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_pohon}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.lhp_pohon}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.lhp_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 3: Penarikan vs Pengukuran (per petak) ── */}
      {!loading && sub === 'penarikan_vs_pengukuran' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Penarikan Kayu vs Pengukuran
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang terukur terhadap pohon yang ditarik, per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Penarikan Kayu</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Pengukuran</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang/Pohon</th>
                  <th className="num">Volume</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband3?.length ? (
                  <tr><td colSpan={8} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband3.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.tarik_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.tarik_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.ukur_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.ukur_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband3.reduce((a, r) => ({
                      t_phn: a.t_phn + (r.tarik_pohon || 0),
                      t_vol: a.t_vol + parseFloat(r.tarik_vol || 0),
                      u_btg: a.u_btg + (r.ukur_batang || 0),
                      u_vol: a.u_vol + parseFloat(r.ukur_vol  || 0),
                    }), { t_phn: 0, t_vol: 0, u_btg: 0, u_vol: 0 })
                    const pPhn = tot.t_phn ? +(tot.u_btg / tot.t_phn * 100).toFixed(2) : null
                    const pVol = tot.t_vol ? +(tot.u_vol / tot.t_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={2} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.t_phn}</td>
                        <td className="num font-mono">{fmtN2(tot.t_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.u_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.u_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 4: Pengukuran vs LHP per petak ── */}
      {!loading && sub === 'pengukuran_vs_lhp' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan Data Pengukuran vs LHP (Produksi) - Per Petak
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang LHP terhadap batang yang diukur, per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Pengukuran</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang (%)</th>
                  <th className="num">Volume (%)</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband4?.length ? (
                  <tr><td colSpan={8} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband4.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.ukur_batang ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.ukur_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_batang) }}>
                        {fmtPct(r.persen_batang)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband4.reduce((a, r) => ({
                      u_btg: a.u_btg + (r.ukur_batang || 0),
                      u_vol: a.u_vol + parseFloat(r.ukur_vol || 0),
                      h_btg: a.h_btg + (r.lhp_batang  || 0),
                      h_vol: a.h_vol + parseFloat(r.lhp_vol  || 0),
                    }), { u_btg: 0, u_vol: 0, h_btg: 0, h_vol: 0 })
                    const pBtg = tot.u_btg ? +(tot.h_btg / tot.u_btg * 100).toFixed(2) : null
                    const pVol = tot.u_vol ? +(tot.h_vol / tot.u_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={2} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.u_btg}</td>
                        <td className="num font-mono">{fmtN2(tot.u_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.h_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.h_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pBtg) }}>{fmtPct(pBtg)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Perbandingan 5: LHC vs LHP per petak ── */}
      {!loading && sub === 'lhc_vs_lhp_petak' && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
            style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Perbandingan LHC (Cruising) vs LHP (Produksi) - Per Petak
            <span className="ml-2 font-normal text-xs normal-case">
              - Realisasi batang LHP terhadap pohon LHC per petak
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th rowSpan={2}>Blok RKT</th>
                  <th rowSpan={2}>Petak</th>
                  <th rowSpan={2} className="num">Luas (ha)</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHC</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface3)' }}>Data LHP</th>
                  <th colSpan={2} className="text-center" style={{ background: 'var(--c-surface2)' }}>% Realisasi</th>
                </tr>
                <tr>
                  <th className="num">Pohon</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Batang</th>
                  <th className="num">Volume (m³)</th>
                  <th className="num">Pohon/Batang</th>
                  <th className="num">Volume</th>
                </tr>
              </thead>
              <tbody>
                {!data?.perband5?.length ? (
                  <tr><td colSpan={9} className="text-center py-10" style={{ color: 'var(--c-text2)' }}>
                    Belum ada data
                  </td></tr>
                ) : <>
                  {data.perband5.map((r, i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.nama_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.luas_ha ? fmtN2(r.luas_ha) : '-'}</td>
                      <td className="num font-mono">{r.lhc_pohon ?? '-'}</td>
                      <td className="num font-mono">{fmtN2(r.lhc_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{r.lhp_batang ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(r.lhp_vol)}</td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_pohon) }}>
                        {fmtPct(r.persen_pohon)}
                      </td>
                      <td className="num font-mono font-bold" style={{ color: pctColor(r.persen_vol) }}>
                        {fmtPct(r.persen_vol)}
                      </td>
                    </tr>
                  ))}
                  {(() => {
                    const tot = data.perband5.reduce((a, r) => ({
                      lhc_phn: a.lhc_phn + (r.lhc_pohon || 0),
                      lhc_vol: a.lhc_vol + parseFloat(r.lhc_vol || 0),
                      lhp_btg: a.lhp_btg + (r.lhp_batang || 0),
                      lhp_vol: a.lhp_vol + parseFloat(r.lhp_vol || 0),
                    }), { lhc_phn: 0, lhc_vol: 0, lhp_btg: 0, lhp_vol: 0 })
                    const pPhn = tot.lhc_phn ? +(tot.lhp_btg / tot.lhc_phn * 100).toFixed(2) : null
                    const pVol = tot.lhc_vol ? +(tot.lhp_vol / tot.lhc_vol * 100).toFixed(2) : null
                    return (
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td colSpan={3} className="text-xs text-right" style={{ color: 'var(--c-text2)' }}>Total</td>
                        <td className="num font-mono">{tot.lhc_phn}</td>
                        <td className="num font-mono">{fmtN2(tot.lhc_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{tot.lhp_btg}</td>
                        <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>{fmtN2(tot.lhp_vol)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pPhn) }}>{fmtPct(pPhn)}</td>
                        <td className="num font-mono font-bold" style={{ color: pctColor(pVol) }}>{fmtPct(pVol)}</td>
                      </tr>
                    )
                  })()}
                </>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Legend */}
      {!loading && data && (
        <div className="card p-3">
          <div className="text-xs text-[var(--c-text2)] mb-2 font-semibold">Keterangan Warna %</div>
          <div className="flex gap-4 text-xs flex-wrap">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#22c55e' }}></span>
              ≥ 90% (Baik)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#f59e0b' }}></span>
              70-89% (Cukup)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full inline-block" style={{ background: '#ef4444' }}></span>
              &lt; 70% (Kurang)
            </span>
            <span className="text-[var(--c-text3)] ml-2">
              Alur data: LHC → Penarikan → Pengukuran → LHP
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

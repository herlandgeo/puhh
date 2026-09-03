import React, { useEffect, useState, useCallback } from 'react'
import { Plus, Trash2, Download, RefreshCw, Tractor, FileSpreadsheet, X, Edit2, History, ChevronDown, ChevronRight, Sparkles, CheckCircle2, Wallet } from 'lucide-react'
import api from '../utils/api'
import toast from 'react-hot-toast'
import { fmtTgl, fmtVol, fmtInt } from '../utils/fmt'
import Spinner, { Modal, EmptyState } from '../components/Spinner'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'
import { tahunOptions } from '../utils/tahun'

const BULAN_NM = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function fmtTgl2(v) {
  if (!v) return '-'
  const d = new Date(v)
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function fmtN2(v) {
  const n = parseFloat(v)
  if (isNaN(n)) return '-'
  return n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function PenarikanPage() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const [tab, setTab] = useState('data')   // 'data' | 'klaim'

  const now = new Date()
  const [tahun,    setTahun]    = useState(now.getFullYear())
  const [bulan,    setBulan]    = useState('')
  const [blok,     setBlok]     = useState('')
  const [petak,    setPetak]    = useState('')
  const [tglDari,  setTglDari]  = useState('')
  const [tglKe,    setTglKe]    = useState('')

  const [rows,           setRows]           = useState([])
  const [total,          setTotal]          = useState(0)
  const [loading,        setLoading]        = useState(false)
  const [blokList,       setBlokList]       = useState([])
  const [petakList,      setPetakList]      = useState([])
  const [kontraktorList, setKontraktorList] = useState([])

  const [showForm,    setShowForm]    = useState(false)
  const [editRec,     setEditRec]     = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRec,  setHistoryRec]  = useState(null)

  // ── Load blok list + kontraktor list ─────────────────────────────
  useEffect(() => {
    api.get('/lhc/blok-list').then(r => setBlokList(r.data || [])).catch(() => {})
    api.get('/master/kontraktor').then(r => setKontraktorList(r.data || [])).catch(() => {})
  }, [])

  // ── Load petak list ketika blok berubah ───────────────────────────
  useEffect(() => {
    if (!blok) { setPetakList([]); setPetak(''); return }
    api.get('/penarikan/petak-list', { params: { kode_blok: blok } })
      .then(r => setPetakList(r.data || []))
      .catch(() => {})
    setPetak('')
  }, [blok])

  // ── Load data ──────────────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan', {
        params: { kode_blok: blok, id_petak: petak,
                  tgl_dari: tglDari, tgl_ke: tglKe,
                  bulan, tahun, per_page: 200 }
      })
      setRows(data.data || [])
      setTotal(data.total || 0)
    } catch (e) {
      toast.error('Gagal memuat data penarikan')
    } finally {
      setLoading(false)
    }
  }, [blok, petak, tglDari, tglKe, bulan, tahun])

  useEffect(() => { load() }, [load])

  // ── Summary totals ─────────────────────────────────────────────────
  const totalPohon = rows.reduce((a, r) => a + (r.jumlah_pohon || 0), 0)
  const totalVol   = rows.reduce((a, r) => a + parseFloat(r.volume_m3 || 0), 0)

  // ── Delete ─────────────────────────────────────────────────────────
  const handleDelete = async (r) => {
    const ok = await confirm({
      title: 'Hapus Penarikan',
      message: `Hapus data penarikan petak ${r.id_petak} tanggal ${fmtTgl2(r.tanggal)}?`,
      confirmText: 'Hapus', danger: true,
    })
    if (!ok) return
    try {
      await api.delete(`/penarikan/${r.id}`)
      toast.success('Data dihapus')
      load()
    } catch { toast.error('Gagal menghapus') }
  }

  // ── Download BAP ──────────────────────────────────────────────────
  const handleDownloadBAP = async () => {
    try {
      const res = await api.get('/penarikan/bap-excel', {
        params: { kode_blok: blok, id_petak: petak,
                  tgl_dari: tglDari, tgl_ke: tglKe, bulan, tahun },
        responseType: 'blob',
      })
      const url  = URL.createObjectURL(res.data)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `BAP_Penarikan_${blok || 'semua'}_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('BAP berhasil diunduh')
    } catch { toast.error('Gagal mengunduh BAP') }
  }

  return (
    <div className="page-enter space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide">PENARIKAN KAYU</h1>
          <p className="text-xs text-[var(--c-text2)]">Pencatatan penarikan kayu dari petak LHC · Generate BAP</p>
        </div>
        {tab === 'data' && (
          <div className="flex gap-2">
            {canEdit && (
              <button className="btn btn-primary btn-sm"
                onClick={() => { setEditRec(null); setShowForm(true) }}>
                <Plus size={13} /> Tambah
              </button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={handleDownloadBAP}>
              <FileSpreadsheet size={13} /> Generate BAP
            </button>
            <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        )}
      </div>

      {/* Tab switcher */}
      <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[["data","Data Penarikan",Tractor],['klaim','Klaim Pembayaran',Wallet]].map(([k,l,Icon]) => (
          <button key={k} onClick={() => setTab(k)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all flex items-center gap-1.5"
            style={{ background: tab===k?'var(--c-surface)':'transparent',
                     color: tab===k?'var(--c-accent)':'var(--c-text2)',
                     boxShadow: tab===k?'var(--shadow-sm)':'none' }}>
            <Icon size={14}/> {l}
          </button>
        ))}
      </div>

      {tab === 'klaim' && <KlaimPenarikan canEdit={canEdit} blokList={blokList} confirm={confirm} />}

      {tab === 'data' && <>
      {/* Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Tahun</label>
            <select className="input text-sm" style={{ width: 90 }}
              value={tahun} onChange={e => setTahun(e.target.value)}>
              <option value="">Semua</option>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Bulan</label>
            <select className="input text-sm" style={{ width: 130 }}
              value={bulan} onChange={e => setBulan(e.target.value)}>
              <option value="">Semua Bulan</option>
              {BULAN_NM.slice(1).map((nm, i) => <option key={i+1} value={i+1}>{nm}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Blok RKT</label>
            <select className="input text-sm" style={{ width: 220 }}
              value={blok} onChange={e => setBlok(e.target.value)}>
              <option value="">Semua Blok</option>
              {blokList.map(b => <option key={b.kode_blok}>{b.kode_blok}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Petak</label>
            <select className="input text-sm" style={{ width: 120 }}
              value={petak} onChange={e => setPetak(e.target.value)}
              disabled={!blok}>
              <option value="">Semua Petak</option>
              {petakList.map(p => <option key={p.id_petak}>{p.id_petak}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Tgl. Dari</label>
            <input type="date" className="input text-sm" style={{ width: 135 }}
              value={tglDari} onChange={e => setTglDari(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Tgl. Ke</label>
            <input type="date" className="input text-sm" style={{ width: 135 }}
              value={tglKe} onChange={e => setTglKe(e.target.value)} />
          </div>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Total Record', val: total, color: 'var(--c-accent)' },
          { label: 'Total Pohon',  val: fmtInt(totalPohon), color: 'var(--c-blue)' },
          { label: 'Total Volume (m³)', val: fmtN2(totalVol), color: '#22c55e' },
        ].map(s => (
          <div key={s.label} className="card p-3 text-center">
            <div className="text-xs text-[var(--c-text2)]">{s.label}</div>
            <div className="font-mono font-bold text-xl mt-1" style={{ color: s.color }}>{s.val}</div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No.</th>
                <th>Tanggal</th>
                <th>Blok RKT</th>
                <th>Petak</th>
                <th className="num">Luas (ha)</th>
                <th className="num">Jml. Pohon</th>
                <th className="num">Volume (m³)</th>
                <th>No. BAP</th>
                <th>Kontraktor</th>
                <th>Keterangan</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={11} className="text-center py-10">
                  <RefreshCw size={18} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }} />
                </td></tr>
              ) : !rows.length ? (
                <tr><td colSpan={11} className="text-center py-10">
                  <EmptyState icon={Tractor} title="Belum ada data penarikan"
                    subtitle={canEdit ? "Klik Tambah untuk memasukkan data." : "Belum ada catatan penarikan."} />
                </td></tr>
              ) : (
                <>
                  {rows.map((r, i) => (
                    <tr key={r.id}>
                      <td className="num text-[var(--c-text2)]">{i + 1}</td>
                      <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                      <td className="text-xs font-medium">{r.nama_blok || r.kode_blok}</td>
                      <td className="font-mono text-xs text-center">{r.id_petak}</td>
                      <td className="num font-mono">{r.luas_ha ? fmtN2(r.luas_ha) : '-'}</td>
                      <td className="num font-mono">{r.jumlah_pohon ?? '-'}</td>
                      <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>
                        {r.volume_m3 ? fmtN2(r.volume_m3) : '-'}
                      </td>
                      <td className="font-mono text-xs">{r.no_bap || '-'}</td>
                      <td className="text-xs">{r.nama_kontraktor || '-'}</td>
                      <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                      <td>
                        <div className="flex gap-1">
                          <button className="btn btn-secondary btn-sm" title="Riwayat"
                            onClick={() => { setHistoryRec(r); setShowHistory(true) }}>
                            <History size={13} />
                          </button>
                          {canEdit && (<>
                            <button className="btn btn-secondary btn-sm" title="Edit"
                              onClick={() => { setEditRec(r); setShowForm(true) }}>
                              <Edit2 size={13} />
                            </button>
                            <button className="btn btn-sm" style={{ color: 'var(--c-danger)' }}
                              title="Hapus" onClick={() => handleDelete(r)}>
                              <Trash2 size={13} />
                            </button>
                          </>)}
                        </div>
                      </td>
                    </tr>
                  ))}
                  <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                    <td colSpan={5} className="text-xs text-right text-[var(--c-text2)]">Total</td>
                    <td className="num font-mono font-bold" style={{ color: 'var(--c-blue)' }}>
                      {fmtInt(totalPohon)}
                    </td>
                    <td className="num font-mono font-bold" style={{ color: '#22c55e' }}>
                      {fmtN2(totalVol)}
                    </td>
                    <td colSpan={4}></td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>}

      {showForm && (
        <FormModal
          rec={editRec}
          blokList={blokList}
          kontraktorList={kontraktorList}
          onClose={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load() }}
        />
      )}

      {showHistory && historyRec && (
        <HistoryModal rec={historyRec} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════
// KLAIM PEMBAYARAN PENARIKAN (per batang kayu)
// ════════════════════════════════════════════════════════
function KlaimPenarikan({ canEdit, blokList, confirm }) {
  const today = new Date().toISOString().slice(0, 10)
  const [teks, setTeks]       = useState('')
  const [hasil, setHasil]     = useState(null)   // hasil resolve
  const [resolving, setResolving] = useState(false)
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet]         = useState('')
  const [saving, setSaving]   = useState(false)

  const [list, setList]       = useState([])
  const [totVol, setTotVol]   = useState(0)
  const [fBlok, setFBlok]     = useState('')
  const [fq, setFq]           = useState('')
  const [loading, setLoading] = useState(false)

  const loadList = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan/klaim', { params: { kode_blok: fBlok, q: fq } })
      setList(data.data || []); setTotVol(data.total_volume || 0)
    } catch { toast.error('Gagal memuat daftar klaim') }
    finally { setLoading(false) }
  }
  useEffect(() => { loadList() }, [fBlok])

  const parseIds = () => teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)

  const generate = async () => {
    const ids = parseIds()
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang / barcode')
    setResolving(true)
    try {
      const { data } = await api.post('/penarikan/klaim/resolve', { ids })
      setHasil(data.data || [])
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memproses') }
    finally { setResolving(false) }
  }

  const belum = (hasil || []).filter(r => r.found && r.status === 'belum')

  const klaim = async () => {
    if (!belum.length) return toast.error('Tidak ada batang "belum klaim" untuk diklaim')
    setSaving(true)
    try {
      const ids = belum.map(r => r.id_kayu)
      const { data } = await api.post('/penarikan/klaim', { ids, tanggal_klaim: tanggal, keterangan: ket })
      toast.success(`${data.tersimpan} batang ditandai sudah klaim`)
      setTeks(''); setHasil(null); setKet(''); loadList()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan klaim') }
    finally { setSaving(false) }
  }

  const batal = async (r) => {
    if (!(await confirm({ title:'Batalkan Klaim', message:`Batalkan klaim penarikan batang ${r.id_kayu}?`, confirmText:'Ya, Batalkan', danger:true }))) return
    try { await api.delete(`/penarikan/klaim/${encodeURIComponent(r.id_kayu)}`); loadList() } catch {}
  }

  const StatusBadge = ({ s }) => s === 'sudah'
    ? <span className="badge" style={{ background:'#dcfce7', color:'#15803d' }}>Sudah Klaim Penarikan</span>
    : s === 'belum'
      ? <span className="badge" style={{ background:'#fef3c7', color:'#b45309' }}>Belum Klaim Penarikan</span>
      : <span className="badge" style={{ background:'#fee2e2', color:'#b91c1c' }}>Tidak Ditemukan</span>

  return (
    <div className="space-y-4">
      {/* Input generate */}
      {canEdit && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Wallet size={16} style={{ color:'var(--c-accent)' }} />
            <span className="font-bold text-sm">Klaim Pembayaran Penarikan - Input ID Batang / ID Barcode</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <textarea className="input font-mono" rows={3} value={teks} onChange={e => setTeks(e.target.value)}
                placeholder="Tempel / scan ID batang atau ID barcode - pisahkan spasi, koma, atau baris baru…" />
            </div>
            <div className="flex flex-col justify-start">
              <button className="btn btn-secondary btn-sm" onClick={generate} disabled={resolving}>
                {resolving ? <RefreshCw size={13} className="animate-spin" /> : <><Sparkles size={13} /> Generate</>}
              </button>
              {hasil && (
                <div className="text-xs mt-2 text-[var(--c-text2)]">
                  {hasil.length} baris · <b style={{ color:'#b45309' }}>{belum.length} belum klaim</b>
                </div>
              )}
            </div>
          </div>

          {hasil && hasil.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-lg" style={{ border:'1px solid var(--c-border)' }}>
                <table className="tbl">
                  <thead><tr>
                    <th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th>
                    <th>Kontraktor</th><th className="num">Vol (m³)</th><th>Status</th>
                  </tr></thead>
                  <tbody>
                    {hasil.map((r, i) => (
                      <tr key={i}>
                        <td className="font-mono text-xs">{r.id_kayu || r.input}</td>
                        <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                        <td className="text-xs">{r.jenis || '-'}</td>
                        <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                        <td className="text-xs">{r.kontraktor || '-'}</td>
                        <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                        <td><StatusBadge s={r.found ? r.status : null} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-end gap-3 pt-1">
                <div>
                  <label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Klaim</label>
                  <input type="date" className="input text-sm" value={tanggal} onChange={e => setTanggal(e.target.value)} />
                </div>
                <div className="flex-1 min-w-[180px]">
                  <label className="text-xs text-[var(--c-text2)] block mb-1">Keterangan</label>
                  <input className="input text-sm" value={ket} onChange={e => setKet(e.target.value)} placeholder="Opsional…" />
                </div>
                <button className="btn btn-primary btn-sm" onClick={klaim} disabled={saving || !belum.length}>
                  {saving ? <RefreshCw size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                  {' '}Tandai Sudah Klaim ({belum.length})
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Daftar sudah klaim */}
      <div className="card overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="font-bold text-sm">
            Kayu Sudah Klaim Penarikan
            <span className="text-xs font-normal text-[var(--c-text2)]"> · {list.length} batang · {fmtVol(totVol)} m³</span>
          </span>
          <div className="flex gap-2 items-center">
            <select className="input text-sm" style={{ width:180 }} value={fBlok} onChange={e => setFBlok(e.target.value)}>
              <option value="">Semua Blok</option>
              {(blokList || []).map(b => <option key={b.kode_blok}>{b.kode_blok}</option>)}
            </select>
            <input className="input text-sm" style={{ width:170 }} placeholder="Cari ID/jenis…"
              value={fq} onChange={e => setFq(e.target.value)} onKeyDown={e => e.key==='Enter' && loadList()} />
            <button className="btn btn-secondary btn-sm" onClick={loadList} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>ID Batang</th><th>ID Barcode</th><th>Jenis</th><th>Blok/Petak</th>
              <th>Kontraktor</th><th className="num">Vol (m³)</th><th>Tgl Klaim</th><th>Keterangan</th>
              {canEdit && <th></th>}
            </tr></thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={canEdit?9:8} className="text-center py-8 text-[var(--c-text2)]">Belum ada kayu yang diklaim.</td></tr>
              ) : list.map(r => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.id_kayu}</td>
                  <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="text-xs">{r.kontraktor || '-'}</td>
                  <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_klaim)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && (
                    <td><button className="btn btn-secondary btn-sm px-2" onClick={() => batal(r)}><Trash2 size={13} /></button></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// HISTORY MODAL
// ════════════════════════════════════════════════════════
const FIELD_LABELS = {
  kode_blok: 'Blok RKT', id_petak: 'Petak', tanggal: 'Tanggal',
  luas_ha: 'Luas (ha)', jumlah_pohon: 'Jml. Pohon', volume_m3: 'Volume (m³)',
  keterangan: 'Keterangan', no_bap: 'No. BAP', kode_kontraktor: 'Kontraktor',
}
const AKSI_STYLE = {
  INSERT: { label: 'Dibuat',     bg: '#dcfce7', color: '#15803d', border: '#86efac' },
  UPDATE: { label: 'Diperbarui', bg: '#dbeafe', color: '#1d4ed8', border: '#93c5fd' },
  DELETE: { label: 'Dihapus',   bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
}

function HistoryEntry({ log }) {
  const [open, setOpen] = useState(false)
  const st = AKSI_STYLE[log.aksi] || AKSI_STYLE.UPDATE
  const ts = log.created_at
    ? new Date(log.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : '-'

  const changes = []
  if (log.aksi === 'UPDATE' && log.data_lama && log.data_baru) {
    const lama = typeof log.data_lama === 'string' ? JSON.parse(log.data_lama) : log.data_lama
    const baru = typeof log.data_baru === 'string' ? JSON.parse(log.data_baru) : log.data_baru
    for (const k of Object.keys(FIELD_LABELS)) {
      const vLama = lama[k] ?? null
      const vBaru = baru[k] ?? null
      if (String(vLama) !== String(vBaru) && vBaru !== undefined) {
        changes.push({ field: FIELD_LABELS[k], lama: vLama ?? '-', baru: vBaru ?? '-' })
      }
    }
  }

  return (
    <div className="rounded border" style={{ borderColor: st.border, background: st.bg + '66' }}>
      <div className="flex items-center gap-2 px-3 py-2 cursor-pointer select-none"
        onClick={() => changes.length > 0 && setOpen(o => !o)}>
        <span className="text-xs font-bold px-2 py-0.5 rounded"
          style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
          {st.label}
        </span>
        <span className="text-xs font-medium flex-1" style={{ color: 'var(--c-text)' }}>
          {log.user_nama || log.username || 'Sistem'}
        </span>
        <span className="text-xs font-mono" style={{ color: 'var(--c-text2)' }}>{ts}</span>
        {changes.length > 0 && (
          <span style={{ color: 'var(--c-text2)' }}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        )}
      </div>
      {open && changes.length > 0 && (
        <div className="border-t px-3 py-2 space-y-1" style={{ borderColor: st.border }}>
          {changes.map(c => (
            <div key={c.field} className="grid text-xs" style={{ gridTemplateColumns: '120px 1fr 16px 1fr' }}>
              <span className="font-medium" style={{ color: 'var(--c-text2)' }}>{c.field}</span>
              <span className="font-mono line-through" style={{ color: '#dc2626' }}>{String(c.lama)}</span>
              <span className="text-center" style={{ color: 'var(--c-text2)' }}>→</span>
              <span className="font-mono font-bold" style={{ color: '#16a34a' }}>{String(c.baru)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function HistoryModal({ rec, onClose }) {
  const [logs,    setLogs]    = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get(`/penarikan/${rec.id}/history`)
      .then(r => setLogs(r.data || []))
      .catch(() => toast.error('Gagal memuat riwayat'))
      .finally(() => setLoading(false))
  }, [rec.id])

  return (
    <Modal open onClose={onClose}
      title={`Riwayat - Petak ${rec.id_petak} · ${rec.nama_blok || rec.kode_blok}`}>
      <div className="p-4 space-y-2" style={{ minWidth: 480, maxHeight: '70vh', overflowY: 'auto' }}>
        {loading ? (
          <div className="text-center py-8">
            <RefreshCw size={20} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }} />
          </div>
        ) : !logs.length ? (
          <p className="text-center text-xs py-6" style={{ color: 'var(--c-text2)' }}>
            Belum ada riwayat perubahan untuk record ini.
          </p>
        ) : (
          <>
            <p className="text-xs mb-3" style={{ color: 'var(--c-text2)' }}>
              {logs.length} entri riwayat · Klik baris UPDATE untuk melihat detail perubahan.
            </p>
            {logs.map(log => <HistoryEntry key={log.id} log={log} />)}
          </>
        )}
      </div>
    </Modal>
  )
}


// ════════════════════════════════════════════════════════
// FORM MODAL
// ════════════════════════════════════════════════════════
function FormModal({ rec, blokList, kontraktorList, onClose, onSaved }) {
  const isEdit = !!rec
  const [saving, setSaving] = useState(false)
  const [lhcData, setLhcData] = useState([])
  const [loadingLhc, setLoadingLhc] = useState(false)

  const [form, setForm] = useState({
    kode_blok:       rec?.kode_blok       || '',
    id_petak:        rec?.id_petak        || '',
    tanggal:         rec?.tanggal         ? rec.tanggal.slice(0, 10) : new Date().toISOString().slice(0, 10),
    luas_ha:         rec?.luas_ha         ?? '',
    jumlah_pohon:    rec?.jumlah_pohon    ?? '',
    volume_m3:       rec?.volume_m3       ?? '',
    keterangan:      rec?.keterangan      || '',
    no_bap:          rec?.no_bap          || '',
    kode_kontraktor: rec?.kode_kontraktor || '',
  })

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // Load LHC summary untuk blok yang dipilih
  useEffect(() => {
    if (!form.kode_blok) { setLhcData([]); return }
    setLoadingLhc(true)
    api.get('/penarikan/lhc-summary', { params: { kode_blok: form.kode_blok } })
      .then(r => setLhcData(r.data || []))
      .catch(() => {})
      .finally(() => setLoadingLhc(false))
  }, [form.kode_blok])

  // Saat petak dipilih, isi otomatis dari LHC
  const handlePetakChange = (id_petak) => {
    set('id_petak', id_petak)
    const found = lhcData.find(r => r.id_petak === id_petak)
    if (found) {
      set('luas_ha',      found.luas_ha      ?? '')
      set('jumlah_pohon', found.jumlah_pohon ?? '')
      set('volume_m3',    found.volume_m3    ?? '')
    }
  }

  const petakOptions = lhcData.map(r => r.id_petak).filter(Boolean)

  const handleSave = async () => {
    if (!form.kode_blok || !form.id_petak || !form.tanggal) {
      toast.error('Blok, Petak, dan Tanggal wajib diisi')
      return
    }
    setSaving(true)
    try {
      if (isEdit) {
        await api.put(`/penarikan/${rec.id}`, form)
        toast.success('Data diperbarui')
      } else {
        await api.post('/penarikan', form)
        toast.success('Data disimpan')
      }
      onSaved()
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Gagal menyimpan')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={isEdit ? 'Edit Penarikan Kayu' : 'Tambah Penarikan Kayu'}>
      <div className="space-y-3 p-4">
        {/* Blok */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Blok RKT <span className="text-red-400">*</span></label>
            <select className="input text-sm w-full"
              value={form.kode_blok} onChange={e => { set('kode_blok', e.target.value); set('id_petak', '') }}>
              <option value="">- Pilih Blok -</option>
              {blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">
              Petak <span className="text-red-400">*</span>
              {loadingLhc && <span className="ml-1 text-[var(--c-text3)]">(loading...)</span>}
            </label>
            <select className="input text-sm w-full"
              value={form.id_petak}
              onChange={e => handlePetakChange(e.target.value)}
              disabled={!form.kode_blok}>
              <option value="">- Pilih Petak -</option>
              {petakOptions.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>

        {/* Tanggal & No BAP */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Penarikan <span className="text-red-400">*</span></label>
            <input type="date" className="input text-sm w-full"
              value={form.tanggal} onChange={e => set('tanggal', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">No. BAP</label>
            <input className="input text-sm w-full" placeholder="Opsional"
              value={form.no_bap} onChange={e => set('no_bap', e.target.value)} />
          </div>
        </div>

        {/* Kontraktor */}
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Kontraktor</label>
          <select className="input text-sm w-full"
            value={form.kode_kontraktor} onChange={e => set('kode_kontraktor', e.target.value)}>
            <option value="">- Pilih Kontraktor -</option>
            {(kontraktorList || []).filter(k => k.status === 'Aktif').map(k => (
              <option key={k.kode_kontraktor} value={k.kode_kontraktor}>
                {k.nama_kontraktor}
              </option>
            ))}
          </select>
        </div>

        {/* Data dari LHC */}
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Luas (ha)</label>
            <input type="number" step="0.01" className="input text-sm w-full"
              value={form.luas_ha} onChange={e => set('luas_ha', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Jumlah Pohon</label>
            <input type="number" className="input text-sm w-full"
              value={form.jumlah_pohon} onChange={e => set('jumlah_pohon', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Volume (m³)</label>
            <input type="number" step="0.0001" className="input text-sm w-full"
              value={form.volume_m3} onChange={e => set('volume_m3', e.target.value)} />
          </div>
        </div>

        {/* LHC suggestion hint */}
        {form.kode_blok && !form.id_petak && lhcData.length > 0 && (
          <div className="text-xs text-[var(--c-text2)] bg-[var(--c-surface2)] rounded px-3 py-2">
            Pilih petak untuk mengisi otomatis data dari LHC.
          </div>
        )}

        {/* Keterangan */}
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Keterangan</label>
          <textarea className="input text-sm w-full" rows={2}
            value={form.keterangan} onChange={e => set('keterangan', e.target.value)}
            placeholder="Opsional" />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={saving}>
            Batal
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? <RefreshCw size={13} className="animate-spin" /> : null}
            {isEdit ? 'Simpan Perubahan' : 'Simpan'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

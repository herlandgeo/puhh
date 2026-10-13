/**
 * Portal Industri - tab Kayu Masuk: kayu bulat yang masuk industri, pindah TPK,
 * riwayat mutasi bahan baku.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { Package, FileSpreadsheet, Download, RefreshCw, X, ArrowRightLeft, ClipboardCheck } from 'lucide-react'
import { fmtVol4 as fmtV, fmtInt as fmtN } from '../../utils/fmt'
import { useTpk, namaTpk, pTpk, Loading } from './kerangka'
import DaftarKayuDiterima from './DaftarKayuDiterima'

export default function TabKayuMasuk() {
  const { tpk, daftar } = useTpk()
  const [d, setD] = useState(null)
  const [pindahSk, setPindahSk] = useState(null)   // no. SKSHHK yang akan dipindah
  const [daftarSk, setDaftarSk] = useState(null)   // no. SKSHHK yang daftar terimanya dibuka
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
                  <button className="btn btn-secondary btn-sm" onClick={() => setDaftarSk(r.no_skshhk)}
                    title="Daftar Kayu Diterima dan Diperiksa (ITCI.FRM.IND.01.07.00)">
                    <ClipboardCheck size={13} />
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
    <DaftarKayuDiterima noSkshhk={daftarSk} onClose={() => setDaftarSk(null)} />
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

/**
 * ScanPage.jsx - QR & Scan TPK
 * Proses scan masuk/keluar, riwayat, generate QR
 */
import { useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  QrCode, Send, RefreshCw, Download, X,
  CheckCircle2, XCircle, ChevronLeft, ChevronRight, Wifi,
  ShoppingCart, AlertCircle, DownloadCloud, Layers, Save, Clock,
  Trash2, ChevronDown, ChevronUp, Edit2, Check, FileSpreadsheet
} from 'lucide-react'
import api, { tampilGalat, pesanGalat } from '../utils/api'
import toast from 'react-hot-toast'
import { useAuth, type Pengguna } from '../hooks/useAuth'
import { useRingkasVolume, type RingkasVolume } from '../hooks/useRingkasVolume'
import { usePitaHalaman, TombolBesar } from '../components/PitaPerintah'
import { useStatusHalaman } from '../components/BarStatus'

import { fmtVol as fmtV, fmtTglSlashJam as fmtTgl } from '../utils/fmt'


import type { Rec } from '../types/data'
import Spinner from '../components/Spinner'
export default function ScanPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState('scan')
  usePitaHalaman([
    { label: 'Tampilan',
      render: (
        <div style={{ display: 'flex', gap: 2 }}>
          <TombolBesar ikon={Send} teks={'Proses\nscan'} aktif={tab === 'scan'} aksi={() => setTab('scan')} />
          <TombolBesar ikon={QrCode} teks={'Buat\nQR'} aktif={tab === 'qr'} aksi={() => setTab('qr')} />
        </div>
      ) },
  ], [tab])
  useStatusHalaman(tab === 'scan' ? 'Perpindahan TPK lewat scan' : 'Buat QR batang', [tab])

  return (
    <div className="page-enter space-y-3">
      {tab==='scan' && <TabScan user={user}/>}
      {tab==='qr'   && <TabGenerateQR/>}
    </div>
  )
}

// ── Garis total volume dari ID yang sedang diketik ──────────────────────────
function InfoVolume({ ringkas, memuat }: { ringkas: RingkasVolume | null; memuat: boolean }) {
  if (!ringkas && !memuat) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs mt-1" aria-live="polite">
      <span style={{ color: 'var(--c-text2)' }}>Total volume</span>
      <span className="font-bold font-mono text-sm" style={{ color: 'var(--c-text)', opacity: memuat ? 0.5 : 1 }}>
        {ringkas ? fmtV(ringkas.total_volume) : '…'} m³
      </span>
      {ringkas && <span style={{ color: 'var(--c-text3)' }}>{ringkas.ditemukan} ditemukan</span>}
      {ringkas && ringkas.tidak_ditemukan.length > 0 && (
        <span style={{ color: 'var(--c-danger)' }} title={ringkas.tidak_ditemukan.join(', ')}>
          {ringkas.tidak_ditemukan.length} tidak ditemukan
        </span>
      )}
    </div>
  )
}

// ── Tab Scan: perpindahan TPK untuk banyak batang sekaligus ──────────────────
function TabScan({ user }: { user: Pengguna | null }) {
  const [teks, setTeks]       = useState('')
  const [tpkList, setTpkList] = useState<Rec[]>([])
  const [tujuan, setTujuan]   = useState('')
  const [petugas, setPetugas] = useState(user?.nama || '')
  const [ket, setKet]         = useState('')
  const [hasil, setHasil]     = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    api.get('/qr/tpk-list')
      .then(({ data }) => {
        setTpkList(data || [])
        if (data?.length) setTujuan(t => t || data[0].kode_tpk)
      })
      .catch(() => setTpkList([]))
    inputRef.current?.focus()
  }, [])

  const daftarId = teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
  const { ringkas, memuat } = useRingkasVolume(daftarId, 'pindah')
  const tpkNama  = (k: string) => tpkList.find(t => t.kode_tpk === k)?.nama_tpk || k || '-'

  const proses = async () => {
    if (!daftarId.length) return toast.error('Isi minimal satu ID batang / barcode')
    if (!tujuan)          return toast.error('Pilih TPK tujuan')
    setLoading(true); setHasil(null)
    try {
      const { data } = await api.post('/qr/pindah-tpk', {
        ids: daftarId, kode_tpk: tujuan, petugas, keterangan: ket,
      })
      setHasil(data)
      const r = data.ringkas
      if (r.berhasil) toast.success(`${r.berhasil} batang pindah ke ${data.nama_tujuan}`)
      else            toast.error('Tidak ada batang yang berpindah')
      if (r.berhasil) setTeks('')
    } catch (e) {
      tampilGalat(e, 'Gagal memproses perpindahan')
    } finally { setLoading(false) }
  }

  const Baris = ({ judul, data, warna }: { judul: string; data?: Rec[]; warna: string }) => !data?.length ? null : (
    <div>
      <div className="text-xs font-bold mb-1" style={{ color: warna }}>
        {judul} ({data.length})
      </div>
      <div style={{ maxHeight: 190, overflowY: 'auto' }}>
        <table className="tbl text-xs">
          <tbody>
            {data.map((x: Rec, i: number) => (
              <tr key={i}>
                <td className="font-mono">{x.id_kayu || x.input}</td>
                <td style={{ color: 'var(--c-text2)' }}>
                  {x.alasan
                    ? x.alasan
                    : <>{tpkNama(x.asal)} → <b style={{ color: 'var(--c-accent)' }}>{tpkNama(x.tujuan)}</b>
                        {x.catatan ? <span style={{ color: 'var(--c-text3)' }}> · {x.catatan}</span> : null}</>}
                </td>
                <td className="num font-mono">{x.volume_m3 != null ? fmtV(x.volume_m3) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Input */}
      <div className="card p-5 space-y-4">
        <div className="font-display font-bold text-sm uppercase tracking-widest"
          style={{ color: 'var(--c-text2)' }}>
          Perpindahan TPK
        </div>

        <div>
          <label className="label">ID Barcode / ID Kayu</label>
          <textarea ref={inputRef} className="input font-mono" rows={7}
            placeholder="Tempel atau scan banyak ID sekaligus, dipisah baris/spasi/koma…"
            value={teks} onChange={e => setTeks(e.target.value.toUpperCase())} />
          <div className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>
            {daftarId.length} ID siap diproses · potongan bucking ikut lewat batang induknya
          </div>
          <InfoVolume ringkas={ringkas} memuat={memuat} />
        </div>

        <div>
          <label className="label">Pindahkan ke TPK</label>
          <select className="input" value={tujuan} onChange={e => setTujuan(e.target.value)}>
            {tpkList.map(t => (
              <option key={t.kode_tpk} value={t.kode_tpk}>
                {t.nama_tpk}{t.lokasi ? ` — ${t.lokasi}` : ''}
              </option>
            ))}
          </select>
          <div className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>
            TPK asal terbaca sendiri dari lokasi batang saat ini
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Petugas</label>
            <input className="input" value={petugas} onChange={e => setPetugas(e.target.value)} />
          </div>
          <div>
            <label className="label">Keterangan</label>
            <input className="input" value={ket} onChange={e => setKet(e.target.value)}
              placeholder="Opsional…" />
          </div>
        </div>

        <button onClick={proses} disabled={loading || !daftarId.length} className="btn btn-primary w-full">
          {loading
            ? <><RefreshCw size={14} className="animate-spin" /> Memproses…</>
            : <><Send size={14} /> Pindahkan {daftarId.length || ''} Batang{ringkas ? ` · ${fmtV(ringkas.total_volume)} m³` : ''}</>}
        </button>
      </div>

      {/* Hasil */}
      <div className="card p-5 flex flex-col gap-3">
        <div className="font-display font-bold text-sm uppercase tracking-widest"
          style={{ color: 'var(--c-text2)' }}>
          Hasil Perpindahan
        </div>

        {!hasil ? (
          <div className="flex-1 flex items-center justify-center text-center text-sm"
            style={{ color: 'var(--c-text3)' }}>
            Belum ada proses. Isi ID lalu tekan Pindahkan.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[['Berpindah', hasil.ringkas.berhasil, 'var(--t-hijau-tx2)'],
                ['Dilewati',  hasil.ringkas.dilewati, 'var(--t-oranye-tx2)'],
                ['Gagal',     hasil.ringkas.gagal,    'var(--t-merah-tx)']].map(([l, n, c]) => (
                <div key={l} className="card p-2">
                  <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{l}</div>
                  <div className="font-bold text-lg" style={{ color: c }}>{n}</div>
                </div>
              ))}
            </div>
            <div className="text-xs" style={{ color: 'var(--c-text2)' }}>
              Tujuan: <b style={{ color: 'var(--c-accent)' }}>{hasil.nama_tujuan}</b>
              {' · '}Volume berpindah: <b>{fmtV(hasil.ringkas.volume_m3)}</b> m³
            </div>
            <Baris judul="Berpindah" data={hasil.berhasil} warna="var(--t-hijau-tx2)" />
            <Baris judul="Dilewati"  data={hasil.dilewati} warna="var(--t-oranye-tx2)" />
            <Baris judul="Gagal"     data={hasil.gagal}    warna="var(--t-merah-tx)" />
          </>
        )}
      </div>
    </div>
  )
}

// ── Format tanggal ringkas ────────────────────────────────

// ── Grid QR Cards (reusable) ─────────────────────────────
function QRGrid({ results, onDownloadOne, onDownloadSemua, onKirimPenjualan, onSimpanPending, saving }: {
  results: Rec[]
  onDownloadOne: (item: Rec) => void
  onDownloadSemua: () => void
  onKirimPenjualan: () => void
  onSimpanPending?: () => void
  saving?: boolean
}) {
  const validCount = results.filter((r: Rec) => r.qr_base64).length
  const errorCount = results.filter((r: Rec) => r.error).length
  const valid = results.filter((r: Rec) => r.qr_base64)
  const totalVol = valid.reduce((a: number, r: Rec) => a + Number(r.batang?.volume_m3 || 0), 0)
  const volAktif = valid.filter((r: Rec) => r.batang?.status_baris === 'AKTIF')
    .reduce((a: number, r: Rec) => a + Number(r.batang?.volume_m3 || 0), 0)
  if (!results.length) return null
  return (
    <div className="space-y-3">
      {/* Action bar */}
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-sm">
          <span className="flex items-center gap-1.5 font-semibold" style={{color:'var(--c-success)'}}>
            <CheckCircle2 size={15}/> {validCount} berhasil
          </span>
          {errorCount > 0 && (
            <span className="flex items-center gap-1.5 font-semibold" style={{color:'var(--c-danger)'}}>
              <XCircle size={15}/> {errorCount} tidak ditemukan
            </span>
          )}
          {validCount > 0 && (
            <span className="font-semibold" style={{color:'var(--c-text)'}}>
              Total volume <span className="font-mono">{fmtV(totalVol)} m³</span>
              {Math.abs(volAktif - totalVol) > 0.00005 && (
                <span className="font-normal" style={{color:'var(--c-text3)'}}> (aktif {fmtV(volAktif)} m³)</span>
              )}
            </span>
          )}
        </div>
        {validCount > 0 && (
          <div className="flex flex-wrap gap-2">
            <button onClick={onDownloadSemua} className="btn btn-secondary btn-sm">
              <DownloadCloud size={13}/> Unduh Semua
            </button>
            {onSimpanPending && (
              <button onClick={onSimpanPending} disabled={saving} className="btn btn-secondary btn-sm"
                style={{color:'var(--c-accent)',borderColor:'var(--c-accent2)'}}>
                {saving ? <><RefreshCw size={12} className="animate-spin"/> Menyimpan…</> : <><Save size={13}/> Simpan Pending · {fmtV(totalVol)} m³</>}
              </button>
            )}
            <button onClick={onKirimPenjualan} className="btn btn-primary btn-sm">
              <ShoppingCart size={13}/> Kirim ke Penjualan
            </button>
          </div>
        )}
      </div>
      {/* Grid kartu */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        {results.map((item: Rec) => (
          <div key={item.id_kayu} className="card p-3 flex flex-col items-center gap-2"
            style={{border: item.error ? '1px solid var(--t-merah-garis)' : '1px solid var(--c-border)'}}>
            {item.error ? (
              <>
                <div className="w-full h-24 rounded-lg flex items-center justify-center"
                  style={{background:'var(--c-danger-bg)'}}>
                  <XCircle size={28} style={{color:'var(--c-danger)',opacity:0.7}}/>
                </div>
                <div className="text-center w-full">
                  <div className="font-mono font-bold text-xs truncate w-full" style={{color:'var(--c-danger)'}}>{item.id_kayu}</div>
                  <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>{item.error}</div>
                </div>
              </>
            ) : (
              <>
                <img src={item.qr_base64} alt={item.id_kayu} className="w-24 h-24 rounded-lg"
                  style={{border:'2px solid var(--c-border)'}}/>
                <div className="text-center w-full space-y-0.5">
                  <div className="font-mono font-bold text-xs truncate" style={{color:'var(--c-accent)'}}>{item.id_kayu}</div>
                  {item.batang?.id_barcode && (
                    <div className="font-mono truncate" style={{color:'var(--c-text3)',fontSize:'10px'}}>{item.batang.id_barcode}</div>
                  )}
                  <div className="text-xs" style={{color:'var(--c-text2)'}}>{item.batang?.jenis||'-'}</div>
                  <div className="text-xs font-mono" style={{color:'var(--c-text3)'}}>
                    {fmtV(item.batang?.volume_m3)} m³
                  </div>
                  {item.batang?.status_baris && (
                    <span style={{
                      display:'inline-block',padding:'1px 7px',borderRadius:'99px',fontSize:'10px',fontWeight:700,
                      // TERJUAL dibedakan dengan biru; hijau teal terlalu mirip
                      // dengan hijau AKTIF saat dilihat sekilas di daftar QR.
                      background: item.batang.status_baris==='AKTIF'?'var(--c-success-bg)':
                                  item.batang.status_baris==='TERJUAL'?'var(--c-blue3)':
                                  item.batang.status_baris==='DIBUCKING'?'var(--c-warn-bg)':
                                  'var(--c-danger-bg)',
                      color: item.batang.status_baris==='AKTIF'?'var(--c-success)':
                             item.batang.status_baris==='TERJUAL'?'var(--c-blue)':
                             item.batang.status_baris==='DIBUCKING'?'var(--c-warn)':
                             'var(--c-danger)'
                    }}>
                      {item.batang.status_baris}
                    </span>
                  )}
                </div>
                <button onClick={() => onDownloadOne(item)} className="btn btn-secondary btn-sm w-full text-xs py-1">
                  <Download size={11}/> Simpan
                </button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Panel Daftar Pending ──────────────────────────────────
function PanelPending({ refreshSignal }: { refreshSignal: number }) {
  const navigate = useNavigate()
  const [list,    setList]    = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [openId,  setOpenId]  = useState<string | null>(null)   // batch yang dibuka
  const [detail,  setDetail]  = useState<Rec | null>(null)   // {batch, items}
  const [loadDet, setLoadDet] = useState(false)
  const [editId,  setEditId]  = useState<string | null>(null)
  const [editNama,setEditNama]= useState('')
  const [konfirm, setKonfirm] = useState<string | null>(null)   // id batch yang mau dihapus

  const load = () => {
    setLoading(true)
    api.get('/qr/batch-pending').then(r=>setList(r.data)).catch(()=>{}).finally(()=>setLoading(false))
  }
  useEffect(() => { load() }, [refreshSignal])

  const openDetail = async (id: string) => {
    if (openId === id) { setOpenId(null); setDetail(null); return }
    setOpenId(id); setDetail(null); setLoadDet(true)
    try {
      const {data} = await api.get(`/qr/batch-pending/${id}`)
      setDetail(data)
    } catch {} finally { setLoadDet(false) }
  }

  const downloadOne = (item: Rec) => {
    if (!item.qr_base64) return
    const a = document.createElement('a')
    a.href = item.qr_base64; a.download = `QR_${item.id_kayu}.png`; a.click()
  }
  const downloadSemua = (items: Rec[]) => {
    items.filter((r: Rec)=>r.qr_base64).forEach((item: Rec,i: number) => setTimeout(()=>downloadOne(item), i*200))
  }
  const kirimPenjualan = async (batch: Rec) => {
    const items = detail?.items || []
    const ids = items.length
      ? items.flatMap((r: Rec) => {
          if (r.batang?.status_baris === 'DIBUCKING' && r.potongan_aktif?.length)
            return r.potongan_aktif.map((p: Rec) => p.id)
          return r.qr_base64 ? [r.id_kayu] : []
        })
      : (batch.ids_kayu || [])
    await api.post(`/qr/batch-pending/${batch.id}/kirim`).catch(()=>{})
    sessionStorage.setItem('sipuhh_qr_ids', ids.join('\n'))
    sessionStorage.setItem('sipuhh_qr_extra', JSON.stringify({
      pembeli: batch.pembeli||'', tujuan: batch.tujuan||'',
      alat_angkut: batch.alat_angkut||'', jenis_kendaraan: batch.jenis_kendaraan||'',
    }))
    navigate('/penjualan')
  }
  const simpanNama = async (id: string) => {
    await api.put(`/qr/batch-pending/${id}`, {nama: editNama}).catch(()=>{})
    setEditId(null)
    load()
  }
  const hapus = async (id: string) => {
    await api.delete(`/qr/batch-pending/${id}`).catch(()=>{})
    setKonfirm(null)
    if (openId === id) { setOpenId(null); setDetail(null) }
    load()
  }

  if (loading) return (
    <div className="card p-6 text-center"><Spinner size={26} className="ld-tengah" /></div>
  )
  if (!list.length) return (
    <div className="card p-8 text-center" style={{color:'var(--c-text3)'}}>
      <Clock size={36} className="mx-auto mb-2 opacity-20"/>
      <div className="text-sm">Belum ada batch pending tersimpan</div>
    </div>
  )

  return (
    <div className="space-y-2">
      {list.map(b => (
        <div key={b.id} className="card overflow-hidden">
          {/* Header baris */}
          <div className="flex items-center gap-3 p-3 cursor-pointer select-none"
            onClick={() => openDetail(b.id)}
            style={{borderBottom: openId===b.id ? '1px solid var(--c-border)' : 'none'}}>
            <div className="flex-1 min-w-0">
              {editId===b.id ? (
                <div className="flex items-center gap-2" onClick={e=>e.stopPropagation()}>
                  <input className="input text-sm py-1 flex-1" value={editNama}
                    onChange={e=>setEditNama(e.target.value)}
                    onKeyDown={e=>e.key==='Enter'&&simpanNama(b.id)}
                    autoFocus/>
                  <button aria-label="Simpan" title="Simpan" onClick={()=>simpanNama(b.id)} className="btn btn-primary btn-sm px-2"><Check size={13}/></button>
                  <button aria-label="Batal" title="Batal" onClick={()=>setEditId(null)} className="btn btn-secondary btn-sm px-2"><X size={13}/></button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm truncate" style={{color:'var(--c-text)'}}>{b.nama}</span>
                  <button aria-label="Ubah" title="Ubah" onClick={e=>{e.stopPropagation();setEditId(b.id);setEditNama(b.nama)}}
                    className="p-1 rounded opacity-40 hover:opacity-100 flex-shrink-0" style={{color:'var(--c-text2)'}}>
                    <Edit2 size={11}/>
                  </button>
                </div>
              )}
              <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>
                {b.jumlah} ID · {fmtV(b.total_volume)} m³ · {fmtTgl(b.created_at)} · oleh {b.created_by_nama||'-'}
              </div>
              {(b.pembeli || b.tujuan || b.alat_angkut || b.jenis_kendaraan) && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {b.pembeli && <span className="badge badge-blue text-[11px]">🧑 {b.pembeli}</span>}
                  {b.tujuan && <span className="badge text-[11px]">📍 {b.tujuan}</span>}
                  {b.jenis_kendaraan && <span className="badge badge-teal text-[11px]">🚚 {b.jenis_kendaraan}</span>}
                  {b.alat_angkut && <span className="badge text-[11px]">{b.alat_angkut}</span>}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className="text-xs px-2 py-0.5 rounded-full font-bold"
                style={{background:'var(--c-accent3)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)'}}>
                PENDING
              </span>
              {konfirm===b.id ? (
                <div className="flex gap-1" onClick={e=>e.stopPropagation()}>
                  <button onClick={()=>hapus(b.id)} className="btn btn-sm px-2"
                    style={{background:'var(--c-danger)',color:'#fff'}}>Hapus</button>
                  <button onClick={()=>setKonfirm(null)} className="btn btn-secondary btn-sm px-2">Batal</button>
                </div>
              ) : (
                <button aria-label="Hapus" title="Hapus" onClick={e=>{e.stopPropagation();setKonfirm(b.id)}}
                  className="p-1.5 rounded-lg opacity-40 hover:opacity-100" style={{color:'var(--c-danger)'}}>
                  <Trash2 size={14}/>
                </button>
              )}
              {openId===b.id ? <ChevronUp size={16} style={{color:'var(--c-text3)'}}/> : <ChevronDown size={16} style={{color:'var(--c-text3)'}}/>}
            </div>
          </div>

          {/* Detail yang dibuka */}
          {openId===b.id && (
            <div className="p-3 space-y-3">
              {loadDet ? (
                <div className="text-center py-6"><Spinner size={24} className="ld-tengah" /></div>
              ) : detail ? (
                <QRGrid
                  results={detail.items}
                  onDownloadOne={downloadOne}
                  onDownloadSemua={() => downloadSemua(detail.items)}
                  onKirimPenjualan={() => kirimPenjualan(detail.batch)}
                />
              ) : null}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ── Tab Generate QR (Bulk) ───────────────────────────────
function TabGenerateQR() {
  const navigate  = useNavigate()
  const [rawInput,  setRawInput]  = useState('')
  const [results,   setResults]   = useState<Rec[]>([])
  const [loading,   setLoading]   = useState(false)
  const [error,     setError]     = useState('')
  const [saving,    setSaving]    = useState(false)
  const [savedMsg,  setSavedMsg]  = useState('')
  const [pendingRefresh, setPendingRefresh] = useState(0)
  const [ang, setAng] = useState({ pembeli:'', tujuan:'', alat_angkut:'', jenis_kendaraan:'' })
  const [pembeliList, setPembeliList] = useState<string[]>([])
  const [dlBc, setDlBc] = useState(false)
  const KENDARAAN = ['TRUCK','TRUCK FUSO','LOGGING']

  useEffect(() => {
    api.get('/master/dropdown').then(r=>setPembeliList((r.data?.pembeli||[]).map((p: Rec)=>p.label).filter(Boolean))).catch(()=>{})
  }, [])

  const parsedIds = rawInput.split(/[\n,;\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
  const uniqueIds = [...new Set(parsedIds)]
  const { ringkas, memuat } = useRingkasVolume(uniqueIds, 'qr')

  const handleGenerate = async () => {
    if (!uniqueIds.length) return
    setLoading(true); setError(''); setResults([]); setSavedMsg('')
    try {
      const {data} = await api.post('/qr/generate-batch', {ids: uniqueIds})
      setResults(data)
    } catch(e) {
      setError(pesanGalat(e, 'Gagal generate QR'))
    } finally { setLoading(false) }
  }

  const downloadOne = (item: Rec) => {
    if (!item.qr_base64) return
    const a = document.createElement('a')
    a.href = item.qr_base64; a.download = `QR_${item.id_kayu}.png`; a.click()
  }
  const downloadSemua = () => {
    results.filter(r=>r.qr_base64).forEach((item,i) => setTimeout(()=>downloadOne(item), i*200))
  }
  const kirimPenjualan = () => {
    const ids = results.filter(r=>r.qr_base64).flatMap(r => {
      if (r.batang?.status_baris === 'DIBUCKING' && r.potongan_aktif?.length)
        return r.potongan_aktif.map((p: Rec) => p.id)
      return [r.id_kayu]
    })
    if (!ids.length) return
    sessionStorage.setItem('sipuhh_qr_ids', ids.join('\n'))
    sessionStorage.setItem('sipuhh_qr_extra', JSON.stringify(ang))
    navigate('/penjualan')
  }
  const simpanPending = async () => {
    const ids = results.filter(r=>r.qr_base64).map(r=>r.id_kayu)
    if (!ids.length) return
    setSaving(true)
    try {
      await api.post('/qr/batch-pending', {ids, ...ang})
      const totalVol = results.filter(r=>r.qr_base64)
        .reduce((a, r) => a + Number(r.batang?.volume_m3 || 0), 0)
      setSavedMsg(`${ids.length} ID (${fmtV(totalVol)} m³) disimpan sebagai Pending`)
      setResults([]); setRawInput('')
      setPendingRefresh(v => v+1)
    } catch(e) {
      setError(pesanGalat(e, 'Gagal menyimpan'))
    } finally { setSaving(false) }
  }
  const downloadBarcode = async () => {
    if (!uniqueIds.length) return
    setDlBc(true)
    try {
      const res = await api.get(`/qr/barcode-excel?ids=${encodeURIComponent(uniqueIds.join(','))}`, { responseType:'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a'); a.href=url; a.download='PUHH_Barcode_Batang.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch(e) { setError(pesanGalat(e, 'Gagal download barcode')) }
    finally { setDlBc(false) }
  }

  return (
    <div className="space-y-4">
      {/* Input panel */}
      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="font-display font-bold text-sm uppercase tracking-widest" style={{color:'var(--c-text2)'}}>
            Buat QR Code - Massal
          </div>
          {uniqueIds.length > 0 && (
            <span className="text-xs px-2.5 py-1 rounded-full font-bold"
              style={{background:'var(--c-accent3)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)'}}>
              {uniqueIds.length} ID terdeteksi
            </span>
          )}
        </div>
        <div>
          <label className="label">ID Kayu / ID Potongan / ID Stapel <span style={{color:'var(--c-text3)',fontWeight:400}}>(pisahkan dengan Enter, koma, atau spasi)</span></label>
          <textarea className="input font-mono resize-none" rows={4}
            placeholder={"Kayu: K448 A3166\nPotongan: K448.01 A3166.02\nStapel: SM260001"}
            value={rawInput} onChange={e=>setRawInput(e.target.value.toUpperCase())}
            style={{lineHeight:'1.6'}}/>
          <InfoVolume ringkas={ringkas} memuat={memuat} />
        </div>

        {/* Identitas angkutan — auto-isi ke penjualan / batch pending */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Pembeli</label>
            <input className="input" list="gq-pembeli" value={ang.pembeli}
              onChange={e=>setAng(a=>({...a,pembeli:e.target.value}))} placeholder="Pilih / ketik pembeli"/>
            <datalist id="gq-pembeli">{pembeliList.map(p=><option key={p} value={p}/>)}</datalist>
          </div>
          <div>
            <label className="label">Tujuan</label>
            <input className="input" value={ang.tujuan}
              onChange={e=>setAng(a=>({...a,tujuan:e.target.value}))} placeholder="Tujuan SKSHHK"/>
          </div>
          <div>
            <label className="label">Identitas Alat Angkut</label>
            <input className="input" value={ang.alat_angkut}
              onChange={e=>setAng(a=>({...a,alat_angkut:e.target.value.toUpperCase()}))} placeholder="No. polisi / nama alat angkut"/>
          </div>
          <div>
            <label className="label">Jenis Kendaraan</label>
            <div className="flex gap-2">
              {KENDARAAN.map(k=>(
                <button key={k} type="button"
                  onClick={()=>setAng(a=>({...a,jenis_kendaraan: a.jenis_kendaraan===k?'':k}))}
                  className="btn btn-sm flex-1"
                  style={ang.jenis_kendaraan===k
                    ? {background:'var(--c-accent)',color:'#fff',border:'1px solid var(--c-accent)'}
                    : {background:'var(--c-surface2)',color:'var(--c-text2)',border:'1px solid var(--c-border)'}}>
                  {k}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button onClick={downloadBarcode} disabled={dlBc||!uniqueIds.length}
          className="btn btn-secondary btn-sm w-full">
          {dlBc ? <><RefreshCw size={13} className="animate-spin"/> Menyiapkan…</>
                : <><FileSpreadsheet size={13}/> Unduh Barcode (Excel: ID Batang + ID Barcode)</>}
        </button>
        {error && (
          <div className="text-sm px-3 py-2 rounded-xl flex items-center gap-2"
            style={{background:'var(--c-danger-bg)',color:'var(--c-danger)'}}>
            <AlertCircle size={14}/>{error}
          </div>
        )}
        {savedMsg && (
          <div className="text-sm px-3 py-2 rounded-xl flex items-center gap-2"
            style={{background:'var(--c-success-bg)',color:'var(--c-success)'}}>
            <CheckCircle2 size={14}/>{savedMsg}
          </div>
        )}
        <div className="flex gap-2">
          <button onClick={handleGenerate} disabled={loading||!uniqueIds.length} className="btn btn-primary flex-1">
            {loading
              ? <><RefreshCw size={14} className="animate-spin"/> Memuat…</>
              : <><Layers size={14}/> Buat {uniqueIds.length>0?`${uniqueIds.length} QR`:'QR'}</>}
          </button>
          {results.length > 0 && (
            <button aria-label="Bersihkan hasil" title="Bersihkan hasil" onClick={()=>{setResults([]);setRawInput('');setSavedMsg('')}} className="btn btn-secondary px-3">
              <X size={14}/>
            </button>
          )}
        </div>
      </div>

      {/* Grid hasil generate */}
      <QRGrid
        results={results}
        onDownloadOne={downloadOne}
        onDownloadSemua={downloadSemua}
        onKirimPenjualan={kirimPenjualan}
        onSimpanPending={simpanPending}
        saving={saving}
      />

      {/* Panel daftar pending */}
      <div>
        <div className="flex items-center gap-2 mb-2 px-1">
          <Clock size={14} style={{color:'var(--c-text3)'}}/>
          <span className="font-display font-bold text-sm uppercase tracking-widest" style={{color:'var(--c-text2)'}}>
            Batch Pending Tersimpan
          </span>
        </div>
        <PanelPending refreshSignal={pendingRefresh}/>
      </div>

      {/* Empty state (hanya saat hasil kosong) */}
      {results.length===0 && !loading && (
        <div className="card p-8 text-center" style={{color:'var(--c-text3)'}}>
          <QrCode size={40} className="mx-auto mb-2 opacity-20"/>
          <div className="text-sm">Masukkan ID Kayu di atas lalu klik Buat</div>
        </div>
      )}
    </div>
  )
}

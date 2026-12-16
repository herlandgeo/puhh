import React, { useEffect, useState, useCallback, useRef, type CSSProperties, type ChangeEvent } from 'react'
import { useTabUrl } from '../hooks/useTabUrl'
import { Plus, Trash2, Download, Upload, RefreshCw, Tractor, FileSpreadsheet, Edit2, History, ChevronDown, ChevronRight, Sparkles, CheckCircle2, Wallet, Save, Scale, TrendingUp, type LucideIcon } from 'lucide-react'
import api, { tampilGalat } from '../utils/api'
import toast from 'react-hot-toast'
import { fmtTgl, fmtVol, fmtInt, tglLokal, fmtTglSlash, fmtTglJam } from '../utils/fmt'
import Spinner, { Modal, EmptyState } from '../components/Spinner'
import KpiStrip from '../components/KpiStrip'
import KartuRekap, { persen, jumlahKolom } from '../components/KartuRekap'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import { tahunOptions } from '../utils/tahun'
import TombolPratinjau from '../components/TombolPratinjau'
import { usePitaHalaman, TombolBesar } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { PilihSaring, RentangTanggal, TombolBersihkan } from '../components/Saring'
import { useStatusHalaman } from '../components/BarStatus'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'
import ChipFilter from '../components/ChipFilter'

import type { Rec } from '../types/data'
import type { DaftarDatar, PenarikanRow } from '../types/entities'
import { tinggiVh } from '../utils/tinggi'
const BULAN_NM = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function fmtTgl2(v: any) {
  if (!v) return '-'
  return fmtTglSlash(v)
}

// angka bisa datang sebagai teks dari backend → parse dulu, aturan desimal
// tetap dari utils/fmt.js
function fmtN2(v: any) {
  const n = parseFloat(v)
  return isNaN(n) ? '-' : fmtVol(n)
}

export default function PenarikanPage() {
  const { hasRole } = useAuth()
  const confirm = useConfirm()
  const canEdit = hasRole('operator')
  const [tab, setTab] = useTabUrl('data', ['data','perpetak','klaim','neraca','rekap','tracking'])   // tersimpan di ?tab=

  const now = new Date()
  const [tahun,    setTahun]    = useState<number | string>(now.getFullYear())
  const [bulan,    setBulan]    = useState('')
  const [blok,     setBlok]     = useState('')
  const [petak,    setPetak]    = useState('')
  const [tglDari,  setTglDari]  = useState('')
  const [tglKe,    setTglKe]    = useState('')

  const [rows,           setRows]           = useState<PenarikanRow[]>([])
  const [total,          setTotal]          = useState(0)
  const [totalPohonSrv,  setTotalPohonSrv]  = useState<number | null>(null)  // seluruh hasil penyaring, dari server
  const [loading,        setLoading]        = useState(false)
  const [blokList,       setBlokList]       = useState<Rec[]>([])
  const [petakList,      setPetakList]      = useState<string[]>([])
  const [kontraktorList, setKontraktorList] = useState<Rec[]>([])
  const [unggah, setUnggah] = useState(false)
  const inputBerkas = useRef<HTMLInputElement>(null)

  const unduhTemplate = async () => {
    try {
      const res = await api.get('/penarikan/template', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_Penarikan_Kayu.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const pilihBerkas = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''            // supaya berkas sama bisa dipilih lagi
    if (!file) return
    setUnggah(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const { data } = await api.post('/penarikan/upload', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success(`${data.baru} baris baru · ${data.diperbarui} diperbarui`
        + (data.dilewati ? ` · ${data.dilewati} dilewati` : ''), { duration: 5000 })
      if (data.galat?.length) toast.error(data.galat.join(' | '), { duration: 9000 })
      load()
    } catch (e2) {
      toast.error(e2.response?.data?.error || 'Gagal mengunggah')
    } finally { setUnggah(false) }
  }

  const [showForm,    setShowForm]    = useState(false)
  const [editRec,     setEditRec]     = useState<PenarikanRow | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyRec,  setHistoryRec]  = useState<Rec | null>(null)

  // ── Load blok list + kontraktor list ─────────────────────────────
  useEffect(() => {
    api.get('/lhc/blok-list').then(r => setBlokList(r.data || [])).catch(() => {})
    api.get('/master/kontraktor').then(r => setKontraktorList(r.data || [])).catch(() => {})
  }, [])

  // ── Load petak list ketika blok berubah ───────────────────────────
  useEffect(() => {
    // Daftar petak dari Rencana Operasional. Tidak memakai t_lhc karena nama
    // blok antar tabel kerap berbeda tanda baca, sehingga daftarnya jadi kosong.
    api.get('/penarikan/petak-rencana', { params: blok ? { kode_blok: blok } : {} })
      .then(r => setPetakList((r.data?.rows || []).map((x: Rec) => x.petak)))
      .catch(() => setPetakList([]))
  }, [blok])

  // ── Load data ──────────────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get<DaftarDatar<PenarikanRow>>('/penarikan', {
        params: { kode_blok: blok, id_petak: petak,
                  tgl_dari: tglDari, tgl_ke: tglKe,
                  bulan, tahun, per_page: 200 }
      })
      setRows(data.data || [])
      setTotal(data.total || 0)
      setTotalPohonSrv((data as Rec).total_pohon ?? null)
    } catch (e) {
      toast.error('Gagal memuat data penarikan')
    } finally {
      setLoading(false)
    }
  }, [blok, petak, tglDari, tglKe, bulan, tahun])

  useEffect(() => { load() }, [load])

  // ── Summary totals ─────────────────────────────────────────────────
  const totalPohon = totalPohonSrv ?? rows.reduce((a, r) => a + (r.jumlah_pohon || 0), 0)

  // ── Delete ─────────────────────────────────────────────────────────
  const handleDelete = async (r: any) => {
    const ok = await confirm({
      title: 'Hapus Penarikan',
      message: `Hapus data penarikan petak ${r.id_petak} tanggal ${fmtTgl2(r.tanggal)}?`,
      confirmText: 'Hapus', variant: 'danger',
    })
    if (!ok) return
    try {
      await api.delete(`/penarikan/${r.id}`)
      toast.success('Data dihapus')
      load()
    } catch { toast.error('Gagal menghapus') }
  }

  // ── Hapus semua (superadmin): kosongkan sebelum unggah ulang ─────
  const handleHapusSemua = async () => {
    const ok = await confirm({
      title: 'Hapus Semua Data Penarikan',
      message: 'SEMUA data penarikan kayu (semua tahun, blok, dan petak, bukan hanya yang tampil) akan dihapus. Salinannya disimpan di Audit Log. Lanjutkan?',
      confirmText: 'Hapus semua', variant: 'danger',
    })
    if (!ok) return
    try {
      const { data } = await api.post('/penarikan/hapus-semua', { konfirmasi: 'HAPUS' })
      toast.success(`${fmtInt(data.dihapus)} data penarikan dihapus`)
      load()
    } catch (e) { tampilGalat(e, 'Gagal menghapus') }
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
      a.download = `BAP_Penarikan_${blok || 'semua'}_${tglLokal()}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('BAP berhasil diunduh')
    } catch { toast.error('Gagal mengunduh BAP') }
  }

  const TAB_TARIK: [string, string, LucideIcon][] = [
    ['data', 'Data\npenarikan', Tractor], ['perpetak', 'Rekap per\npetak', TrendingUp], ['rekap', 'Rekap tarik\n& ukur', FileSpreadsheet],
    ['neraca', 'Neraca &\nselisih', Scale], ['klaim', 'Klaim\npembayaran', Wallet],
    ['tracking', 'Tracking\nklaim', TrendingUp],
  ]
  usePitaHalaman([
    { label: 'Tampilan',
      render: (
        <div style={{ display: 'flex', gap: 2 }}>
          {TAB_TARIK.map(([k, l, Ikon]) => (
            <TombolBesar key={k} ikon={Ikon} teks={l} aktif={tab === k} aksi={() => setTab(k)} />
          ))}
        </div>
      ) },
    tab === 'data' && { label: 'Data',
      utama: canEdit && { ikon: Plus, teks: 'Tambah\npenarikan', aksi: () => { setEditRec(null); setShowForm(true) } },
      kecil: [
        { ikon: Download, teks: 'Template Excel', aksi: unduhTemplate },
        canEdit && { ikon: Upload, teks: unggah ? 'Mengunggah…' : 'Unggah Excel', aksi: () => inputBerkas.current?.click(), nonaktif: unggah },
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: load },
        hasRole('superadmin') && { ikon: Trash2, teks: 'Hapus semua', aksi: handleHapusSemua },
      ] },
    tab === 'data' && { label: 'Dokumen',
      utama: { ikon: FileSpreadsheet, teks: 'Buat\nBAP', aksi: handleDownloadBAP } },
  ], [tab, canEdit, unggah, load, blok, petak, tglDari, tglKe, bulan, tahun])

  usePanelSamping(tab === 'data' ? (
    <>
      <GrupPanel label="Periode" aktif={[tahun, bulan, tglDari, tglKe].filter(Boolean).length}>
        <PilihSaring label="Tahun" semua="Semua tahun" value={String(tahun ?? "")} onChange={setTahun} opsi={tahunOptions().map(String)} />
        <PilihSaring label="Bulan" semua="Semua bulan" value={bulan} onChange={setBulan}
          opsi={BULAN_NM.slice(1).map((nm, i) => ({ value: String(i + 1), label: nm }))} />
        <RentangTanggal dari={tglDari} sampai={tglKe} onDari={setTglDari} onSampai={setTglKe} />
      </GrupPanel>
      <GrupPanel label="Lokasi" aktif={[blok, petak].filter(Boolean).length}>
        <PilihSaring label="Blok" semua="Semua blok" value={blok} onChange={setBlok} opsi={blokList.map(b => String(b.kode_blok))} />
        <label className="pf-medan">
          <span className="pf-label">Petak</span>
          <input className="input" list="filter-petak-tarik" placeholder="Semua petak"
            value={petak} onChange={e => setPetak(e.target.value.toUpperCase())} />
        </label>
        <datalist id="filter-petak-tarik">
          {petakList.map(p => <option key={p} value={p} />)}
        </datalist>
      </GrupPanel>
      <TombolBersihkan aktif={[tahun, bulan, tglDari || tglKe, blok, petak].filter(Boolean).length}
        onClick={() => { setTahun(''); setBulan(''); setTglDari(''); setTglKe(''); setBlok(''); setPetak('') }} />
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Total record" nilai={fmtInt(total)} />
        <RingkasPanel label="Total pohon" nilai={fmtInt(totalPohon)} tebal />
      </GrupPanel>
    </>
  ) : null, [tab, tahun, bulan, tglDari, tglKe, blok, petak, blokList, petakList, total, totalPohon])

  useStatusHalaman(tab === 'data' ? `${fmtInt(total)} record · ${fmtInt(totalPohon)} pohon ditarik` : 'Penarikan kayu',
    [tab, total, totalPohon])

  const kolom: (Kolom<PenarikanRow> | false)[] = [
    { kunci: 'id_petak', label: 'Petak', lebar: 75 },
    { kunci: 'blok', label: 'Blok RKT', lebar: 170, nilai: (r: any) => r.nama_blok || r.kode_blok },
    { kunci: 'tanggal_tebang', label: 'Tanggal Tebang', lebar: 120, format: (v: any) => v ? fmtTgl2(v) : '' },
    { kunci: 'jumlah_tebangan', label: 'Tebangan', lebar: 80, num: true, nilai: (r: any) => r.jumlah_tebangan ?? null, jumlah: true, format: (v: any) => v == null ? '' : fmtInt(v) },
    { kunci: 'tanggal', label: 'Tanggal Penarikan', lebar: 135, format: (v: any) => fmtTgl2(v) },
    { kunci: 'jumlah_pohon', label: 'Penarikan', lebar: 85, num: true, nilai: (r: any) => r.jumlah_pohon ?? null, jumlah: true, format: (v: any) => v == null ? '' : fmtInt(v) },
    { kunci: 'luas_ha', label: 'Luas (ha)', lebar: 75, num: true, format: (v: any) => v ? fmtN2(v) : '' },
    { kunci: 'no_bap', label: 'No. BAP', lebar: 130 },
    { kunci: 'nama_kontraktor', label: 'Kontraktor', lebar: 170 },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 160 },
    { kunci: 'aksi', label: 'Aksi', lebar: 90, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button className="ta-alat" title="Riwayat" onClick={() => { setHistoryRec(r); setShowHistory(true) }}><History size={12} /></button>
          {canEdit && (<>
            <button className="ta-alat" title="Edit" onClick={() => { setEditRec(r); setShowForm(true) }}><Edit2 size={12} /></button>
            <button className="ta-alat" style={{ color: 'var(--c-danger)' }} title="Hapus" onClick={() => handleDelete(r)}><Trash2 size={12} /></button>
          </>)}
        </span>) },
  ]

  return (
    <div className="page-enter space-y-3">
      <input ref={inputBerkas} type="file" accept=".xlsx" hidden disabled={unggah} onChange={pilihBerkas} />

      {tab === 'perpetak' && <RekapBulananPetak blokList={blokList} />}
      {tab === 'rekap' && <RekapPenarikanPengukuran blokList={blokList} />}
      {tab === 'neraca' && <NeracaPetak blokList={blokList} />}
      {tab === 'tracking' && <TrackingKlaim blokList={blokList} />}
      {tab === 'klaim' && <KlaimPenarikan canEdit={canEdit} blokList={blokList} confirm={confirm} />}

      {tab === 'data' && <>
      <KpiStrip memuat={loading} items={[
        { label: 'Total Record', ikon: Tractor, warna: 'var(--c-accent2)', nilai: fmtInt(total), sub: 'sesuai penyaring' },
        { label: 'Total Pohon Ditarik', warna: 'var(--c-blue)', nilai: fmtInt(totalPohon) },
        { label: 'Total Tebangan', nilai: fmtInt(rows.reduce((a, r) => a + (r.jumlah_tebangan || 0), 0)) },
        { label: 'Luas (ha)', nilai: fmtVol(rows.reduce((a, r) => a + (Number(r.luas_ha) || 0), 0)) },
      ]} />
      <TabelAtribut
        chip={[
          { label: 'Tahun', nilai: tahun, hapus: () => setTahun('') },
          { label: 'Bulan', nilai: bulan && BULAN_NM[+bulan], hapus: () => setBulan('') },
          { label: 'Blok', nilai: blok, hapus: () => setBlok('') },
          { label: 'Petak', nilai: petak, hapus: () => setPetak('') },
          { label: 'Tanggal', nilai: (tglDari || tglKe) && `${tglDari || '…'} s/d ${tglKe || '…'}`, hapus: () => { setTglDari(''); setTglKe('') } },
        ]} bersihkan={() => { setTahun(''); setBulan(''); setBlok(''); setPetak(''); setTglDari(''); setTglKe('') }}
       
        judul="Data penarikan kayu"
        kolom={kolom} baris={rows} kunciBaris="id"
        memuat={loading} kosong={canEdit ? 'Belum ada data penarikan — pakai Tambah di pita' : 'Belum ada catatan penarikan'}
        tinggi={tinggiVh(420)}
        onKlikGanda={r => { if (canEdit) { setEditRec(r); setShowForm(true) } }}
        kaki={<span>{fmtInt(total)} record</span>}
      />
      <PanelTidakDiukur canEdit={canEdit} confirm={confirm} />
      </>}

      {showForm && (
        <FormModal
          rec={editRec}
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
// ── Tracking Klaim ─────────────────────────────────────────────────────────
// Klaim per periode (YYYY-MM) beserta sisa kayu yang belum diklaim, umur kayu
// belum klaim, dan rekap per kontraktor.
//
// Sisa belum klaim dihitung dari total batang terukur dikurangi klaim
// kumulatif, jadi selalu sejalan dengan rekap penarikan & pengukuran.
const WARNA_UMUR: Record<string, Rec> = {
  '0-30 hari':          { background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)', border:'1px solid var(--t-hijau-garis)' },
  '31-60 hari':         { background:'var(--t-kuning-bg)', color:'var(--t-kuning-tx2)', border:'1px solid var(--t-kuning-garis)' },
  '61-90 hari':         { background:'var(--t-oranye-bg3)', color:'var(--t-oranye-tx3)', border:'1px solid var(--t-oranye-garis2)' },
  'Lebih dari 90 hari': { background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)', border:'1px solid var(--t-merah-garis)' },
  'Tanpa tanggal':      { background:'var(--t-netral-bg)', color:'var(--t-netral-tx)', border:'1px solid var(--t-netral-garis)' },
}

function TrackingKlaim({ blokList }: { blokList: any }) {
  const now = new Date()
  const [tahun, setTahun]     = useState<number | string>(now.getFullYear())
  const [blok, setBlok]       = useState('')
  const [data, setData]       = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/penarikan/klaim/tracking',
        { params: { tahun, kode_blok: blok } })
      setData(r.data)
    } catch { toast.error('Gagal memuat tracking klaim') }
    finally { setLoading(false) }
  }, [tahun, blok])
  useEffect(() => { load() }, [load])

  const t = data?.total
  const persen = t && t.ukur_batang ? (t.klaim_batang / t.ukur_batang * 100) : 0

  const grs   = '1px solid var(--c-border)'
  const th: CSSProperties    = { border: grs, padding: '6px 8px', fontSize: 11, fontWeight: 700,
                  textAlign: 'center', background: 'var(--c-surface2)',
                  color: 'var(--c-text2)', whiteSpace: 'nowrap' }
  const td: CSSProperties    = { border: grs, padding: '5px 8px', fontSize: 12, whiteSpace: 'nowrap' }
  const tdNum: CSSProperties = { ...td, textAlign: 'right', fontFamily: "'JetBrains Mono', monospace" }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="bf">
        <ChipFilter chip={[{ label: 'Blok', nilai: blok, hapus: () => setBlok('') }]} />
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="pf-label block mb-1">Tahun</label>
            <select className="input text-sm" style={{ width: 90 }}
              value={tahun} onChange={e => setTahun(e.target.value)}>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="pf-label block mb-1">Blok</label>
            <select className="input text-sm" style={{ width: 220 }}
              value={blok} onChange={e => setBlok(e.target.value)}>
              <option value="">Semua blok</option>
              {blokList.map((b: Rec) => <option key={b.kode_blok}>{b.kode_blok}</option>)}
            </select>
          </div>
          <button aria-label="Muat ulang" title="Muat ulang" className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Ringkasan */}
      {t && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Total Terukur', val: fmtInt(t.ukur_batang),
                sub: `${fmtN2(t.ukur_volume)} m³`, color: 'var(--c-accent)' },
              { label: 'Sudah Klaim', val: fmtInt(t.klaim_batang),
                sub: `${fmtN2(t.klaim_volume)} m³`, color: 'var(--t-hijau-tx2)' },
              { label: 'Belum Klaim', val: fmtInt(t.belum_batang),
                sub: `${fmtN2(t.belum_volume)} m³`, color: 'var(--t-oranye-tx2)' },
              { label: 'Tercapai', val: `${fmtN2(persen)}%`,
                sub: 'dari batang terukur', color: 'var(--c-blue)' },
            ].map(s => (
              <div key={s.label} className="card p-3 text-center">
                <div className="text-xs text-[var(--c-text2)]">{s.label}</div>
                <div className="font-mono font-bold text-xl mt-1" style={{ color: s.color }}>{s.val}</div>
                <div className="text-xs text-[var(--c-text3)] mt-0.5">{s.sub}</div>
              </div>
            ))}
          </div>

          <div className="card p-3">
            <div className="h-3 rounded-full overflow-hidden" style={{ background:'var(--c-surface2)' }}>
              <div style={{ width: `${Math.min(persen, 100)}%`, height: '100%',
                            background:'#15803d', transition:'width .3s' }} />
            </div>
            <div className="text-xs text-[var(--c-text2)] mt-1.5 text-center">
              {fmtInt(t.klaim_batang)} dari {fmtInt(t.ukur_batang)} batang sudah diklaim ·
              sisa {fmtInt(t.belum_batang)} batang ({fmtN2(t.belum_volume)} m³)
            </div>
          </div>
        </>
      )}

      {/* Per periode */}
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 font-bold text-sm"
          style={{ borderBottom: grs, background:'var(--c-surface2)' }}>
          Klaim per Periode
        </div>
        <div className="overflow-x-auto">
          <table style={{ borderCollapse:'collapse', width:'100%' }}>
            <thead><tr>
              <th style={th}>PERIODE</th>
              <th style={th}>BATANG</th>
              <th style={th}>VOLUME (m³)</th>
              <th style={th}>PETAK</th>
              <th style={th}>KUMULATIF<br/>BATANG</th>
              <th style={th}>KUMULATIF<br/>VOLUME</th>
              <th style={th}>SISA BELUM<br/>KLAIM (Btg)</th>
              <th style={th}>SISA BELUM<br/>KLAIM (m³)</th>
              <th style={{ ...th, textAlign:'left' }}>NO. TAGIHAN</th>
            </tr></thead>
            <tbody>
              {!data?.periode?.length ? (
                <tr><td colSpan={9} style={{ ...td, textAlign:'center', padding:24,
                  color:'var(--c-text2)' }}>Belum ada klaim pada tahun ini.</td></tr>
              ) : data.periode.map((p: Rec, i: number) => (
                <tr key={p.periode} style={{ background: i % 2 ? 'var(--c-surface2)' : 'var(--c-surface)' }}>
                  <td style={{ ...td, fontWeight:600 }}>{p.periode}</td>
                  <td style={tdNum}>{fmtInt(p.batang)}</td>
                  <td style={{ ...tdNum, color:'var(--c-accent)' }}>{fmtN2(p.volume)}</td>
                  <td style={tdNum}>{p.petak}</td>
                  <td style={tdNum}>{fmtInt(p.kumulatif_batang)}</td>
                  <td style={tdNum}>{fmtN2(p.kumulatif_volume)}</td>
                  <td style={{ ...tdNum, fontWeight:700, color: p.sisa_batang > 0 ? 'var(--t-oranye-tx2)' : 'var(--t-hijau-tx2)' }}>
                    {fmtInt(p.sisa_batang)}
                  </td>
                  <td style={{ ...tdNum, fontWeight:700 }}>{fmtN2(p.sisa_volume)}</td>
                  <td style={{ ...td, fontSize:11, color:'var(--c-text2)' }}>{p.no_tagihan || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {/* Umur kayu belum klaim */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5 font-bold text-sm"
            style={{ borderBottom: grs, background:'var(--c-surface2)' }}>
            Umur Kayu Belum Klaim
            <span className="text-xs font-normal text-[var(--c-text2)]">
              {' · '}sejak tanggal pengukuran
            </span>
          </div>
          <table style={{ borderCollapse:'collapse', width:'100%' }}>
            <thead><tr>
              <th style={{ ...th, textAlign:'left' }}>KELOMPOK</th>
              <th style={th}>BATANG</th>
              <th style={th}>VOLUME (m³)</th>
              <th style={th}>TERTUA</th>
            </tr></thead>
            <tbody>
              {!data?.umur?.length ? (
                <tr><td colSpan={4} style={{ ...td, textAlign:'center', padding:24,
                  color:'var(--c-text2)' }}>Semua kayu sudah diklaim.</td></tr>
              ) : data.umur.map((u: Rec, i: number) => (
                <tr key={u.kelompok} style={{ background: i % 2 ? 'var(--c-surface2)' : 'var(--c-surface)' }}>
                  <td style={td}>
                    <span className="badge text-xs" style={WARNA_UMUR[u.kelompok]}>{u.kelompok}</span>
                  </td>
                  <td style={tdNum}>{fmtInt(u.batang)}</td>
                  <td style={tdNum}>{fmtN2(u.volume)}</td>
                  <td style={{ ...td, textAlign:'center', fontSize:11 }}>
                    {u.tertua ? fmtTgl2(u.tertua) : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Per kontraktor */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5 font-bold text-sm"
            style={{ borderBottom: grs, background:'var(--c-surface2)' }}>
            Klaim per Kontraktor
          </div>
          <table style={{ borderCollapse:'collapse', width:'100%' }}>
            <thead><tr>
              <th style={{ ...th, textAlign:'left' }}>KONTRAKTOR</th>
              <th style={th}>BATANG</th>
              <th style={th}>VOLUME (m³)</th>
              <th style={th}>PERIODE</th>
            </tr></thead>
            <tbody>
              {!data?.kontraktor?.length ? (
                <tr><td colSpan={4} style={{ ...td, textAlign:'center', padding:24,
                  color:'var(--c-text2)' }}>Belum ada klaim.</td></tr>
              ) : data.kontraktor.map((k: Rec, i: number) => (
                <tr key={k.kontraktor} style={{ background: i % 2 ? 'var(--c-surface2)' : 'var(--c-surface)' }}>
                  <td style={{ ...td, fontWeight:600 }}>{k.kontraktor}</td>
                  <td style={tdNum}>{fmtInt(k.batang)}</td>
                  <td style={{ ...tdNum, color:'var(--c-accent)' }}>{fmtN2(k.volume)}</td>
                  <td style={{ ...td, textAlign:'center' }}>{k.periode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── Neraca & Selisih ───────────────────────────────────────────────────────
// Membandingkan Rencana Operasional, LHC, penarikan, pengukuran, dan kayu
// tidak diukur pada satu baris per petak.
//
// Aturan pencocokan: petak selalu memakai petak data pengukuran; LHC dicocokkan
// lewat ID Barcode (bukan kode petak, karena LHC tanpa anak petak); jumlah
// pohon & volume rencana dari Rencana Operasional yang sudah beranak petak.
const WARNA_STATUS: Record<string, Rec> = {
  'OK':          { background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)', border:'1px solid var(--t-hijau-garis)' },
  'PERIKSA':     { background:'var(--t-kuning-bg3)', color:'var(--t-oranye-tx2)', border:'1px solid var(--t-oranye-garis)' },
  'LEBIH':       { background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)', border:'1px solid var(--t-merah-garis)' },
  'DATA KURANG': { background:'var(--t-netral-bg)', color:'var(--t-netral-tx)', border:'1px solid var(--t-netral-garis)' },
  'BELUM MULAI': { background:'var(--t-sky-bg2)', color:'var(--t-sky-tx)', border:'1px solid var(--t-sky-garis)' },
}

// ─── Rekap per petak × bulan ──────────────────────────────────
const NILAI_REKAP: Record<string, string> = { pohon: 'Penarikan (pohon)', tebangan: 'Tebangan (pohon)', volume: 'Volume (m³)' }

function RekapBulananPetak({ blokList }: { blokList: Rec[] }) {
  const [tahun, setTahun]     = useState<number | string>(new Date().getFullYear())
  const [tglDari, setTglDari] = useState('')
  const [tglKe, setTglKe]     = useState('')
  const [blok, setBlok]       = useState('')
  const [nilai, setNilai]     = useState('pohon')
  const [data, setData]       = useState<Rec[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan/rekap-bulanan',
        { params: { tahun, tgl_dari: tglDari, tgl_ke: tglKe, kode_blok: blok } })
      setData(data.data || [])
    } catch (e) { tampilGalat(e, 'Gagal memuat rekap') }
    finally { setLoading(false) }
  }, [tahun, tglDari, tglKe, blok])
  useEffect(() => { load() }, [load])

  // kolom bulan: satu tahun penuh bila hanya tahun dipilih, selain itu dari bulan awal s/d akhir rentang/data
  const bulan: string[] = (() => {
    const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`
    if (tahun && !tglDari && !tglKe) return Array.from({ length: 12 }, (_, i) => ym(+tahun, i + 1))
    const ada = data.map(r => String(r.bulan)).sort()
    const awal = (tglDari || ada[0] || '').slice(0, 7), akhir = (tglKe || ada[ada.length - 1] || '').slice(0, 7)
    const hasil: string[] = []
    if (!awal || !akhir) return hasil
    let [y, m] = awal.split('-').map(Number)
    while (ym(y, m) <= akhir && hasil.length < 240) {
      hasil.push(ym(y, m))
      if (m === 12) { y++; m = 1 } else m++
    }
    return hasil
  })()
  const satuTahun = new Set(bulan.map(b => b.slice(0, 4))).size <= 1

  const baris: Rec[] = Object.values(data.reduce((acc: Record<string, Rec>, r) => {
    const k = `${r.kode_blok}|${r.id_petak}`
    const b = acc[k] ||= { kode_blok: r.kode_blok, nama_blok: r.nama_blok, id_petak: r.id_petak, total: 0 }
    const v = Number(r[nilai] || 0)
    b[r.bulan] = (b[r.bulan] || 0) + v
    b.total += v
    return acc
  }, {}))
  const fmt = (v: any) => v ? (nilai === 'volume' ? fmtVol(v) : fmtInt(v)) : ''

  const kolom: Kolom<Rec>[] = [
    { kunci: 'kode_blok', label: 'Blok RKT', lebar: 170, nilai: r => r.nama_blok || r.kode_blok },
    { kunci: 'id_petak', label: 'Petak', lebar: 75 },
    ...bulan.map(b => ({ kunci: b, label: `${BULAN_NM[+b.slice(5)].slice(0, 3)}${satuTahun ? '' : ' ' + b.slice(0, 4)}`,
      lebar: 70, num: true, jumlah: true, nilai: (r: Rec) => r[b] ?? null, format: fmt })),
    { kunci: 'total', label: 'Total', lebar: 85, num: true, jumlah: true, format: fmt },
  ]

  return (
    <div className="space-y-3">
      <div className="bf">
        <ChipFilter bersihkan={() => { setTahun(''); setTglDari(''); setTglKe(''); setBlok('') }} chip={[
          { label: 'Tahun', nilai: tahun, hapus: () => setTahun('') },
          { label: 'Tanggal', nilai: (tglDari || tglKe) && `${tglDari || '…'} s/d ${tglKe || '…'}`, hapus: () => { setTglDari(''); setTglKe('') } },
          { label: 'Blok', nilai: blok, hapus: () => setBlok('') },
        ]} />
        <div className="flex flex-wrap gap-3 items-end">
          <PilihSaring label="Tahun" semua="Semua tahun" value={String(tahun ?? '')} onChange={setTahun} opsi={tahunOptions().map(String)} />
          <RentangTanggal dari={tglDari} sampai={tglKe} onDari={setTglDari} onSampai={setTglKe} />
          <PilihSaring label="Blok" semua="Semua blok" value={blok} onChange={setBlok} opsi={blokList.map(b => String(b.kode_blok))} />
          <label className="pf-medan">
            <span className="pf-label">Nilai</span>
            <select className="input" value={nilai} onChange={e => setNilai(e.target.value)}>
              {Object.entries(NILAI_REKAP).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <button className="btn btn-secondary btn-sm" onClick={load}><RefreshCw size={13} /> Muat ulang</button>
        </div>
      </div>
      <TabelAtribut kolom={kolom} baris={baris} memuat={loading} kunciBaris={(r: Rec) => `${r.kode_blok}|${r.id_petak}`} />
    </div>
  )
}

function NeracaPetak({ blokList }: { blokList: any }) {
  const now = new Date()
  const [tahun, setTahun]     = useState<number | string>(now.getFullYear())
  const [blok, setBlok]       = useState('')
  const [petak, setPetak]     = useState('')
  const [status, setStatus]   = useState('')
  const [rows, setRows]       = useState<Rec[]>([])
  const [total, setTotal]     = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan/neraca',
        { params: { tahun, kode_blok: blok, petak } })
      setRows(data.rows || []); setTotal(data.total || null)
    } catch { toast.error('Gagal memuat neraca') }
    finally { setLoading(false) }
  }, [tahun, blok, petak])
  useEffect(() => { load() }, [load])


  const tampil = status ? rows.filter(r => r.status === status) : rows
  const hitung = rows.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a }, {})

  const grs   = '1px solid var(--c-border)'
  const grsTb = '2px solid var(--c-border)'
  const th: CSSProperties    = { border: grs, padding: '6px 8px', fontSize: 11, fontWeight: 700,
                  textAlign: 'center', background: 'var(--c-surface2)',
                  color: 'var(--c-text2)', whiteSpace: 'nowrap' }
  const td: CSSProperties    = { border: grs, padding: '5px 8px', fontSize: 12, whiteSpace: 'nowrap' }
  const tdNum: CSSProperties = { ...td, textAlign: 'right', fontFamily: "'JetBrains Mono', monospace" }
  const sel   = (v: any, lebihBurukBilaPositif = true) => {
    if (v === null || v === undefined) return { ...tdNum }
    if (v === 0) return { ...tdNum, color: 'var(--c-text3)' }
    const buruk = lebihBurukBilaPositif ? v > 0 : v !== 0
    return { ...tdNum, fontWeight: 700, color: buruk ? '#b91c1c' : '#15803d' }
  }
  const angka = (v: any) => (v === null || v === undefined ? '' : fmtInt(v))
  const angka2 = (v: any) => (v === null || v === undefined ? '' : fmtN2(v))

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="bf">
        <ChipFilter bersihkan={() => { setBlok(''); setPetak(''); setStatus('') }} chip={[
          { label: 'Blok', nilai: blok, hapus: () => setBlok('') },
          { label: 'Petak', nilai: petak, hapus: () => setPetak('') },
          { label: 'Status', nilai: status, hapus: () => setStatus('') },
        ]} />
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="pf-label block mb-1">Tahun</label>
            <select className="input text-sm" style={{ width: 90 }}
              value={tahun} onChange={e => setTahun(e.target.value)}>
              {tahunOptions().map(y => <option key={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="pf-label block mb-1">Blok</label>
            <select className="input text-sm" style={{ width: 220 }}
              value={blok} onChange={e => setBlok(e.target.value)}>
              <option value="">Semua blok</option>
              {blokList.map((b: Rec) => <option key={b.kode_blok}>{b.kode_blok}</option>)}
            </select>
          </div>
          <div>
            <label className="pf-label block mb-1">Petak</label>
            <input className="input text-sm" style={{ width: 150 }} placeholder="Semua petak"
              value={petak} onChange={e => setPetak(e.target.value.toUpperCase())} />
          </div>
          <div>
            <label className="pf-label block mb-1">Status</label>
            <select className="input text-sm" style={{ width: 150 }}
              value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">Semua status</option>
              {Object.keys(WARNA_STATUS).map(k =>
                <option key={k} value={k}>{k}{hitung[k] ? ` (${hitung[k]})` : ''}</option>)}
            </select>
          </div>
          <button aria-label="Muat ulang" title="Muat ulang" className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          <TombolPratinjau
            target={() => `/api/penarikan/neraca/download?${new URLSearchParams(
              Object.entries({ tahun, kode_blok: blok, petak, status })
                .filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]))}`}/>
        </div>
      </div>

      {/* Rambu */}
      <div className="flex flex-wrap gap-2">
        {Object.entries(WARNA_STATUS).map(([k, gaya]) => (
          <button key={k} onClick={() => setStatus(status === k ? '' : k)}
            className="badge text-xs" style={{ ...gaya, cursor: 'pointer',
              outline: status === k ? '2px solid var(--c-accent)' : 'none' }}>
            {k} · {hitung[k] || 0}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...th, width: 40 }}>NO</th>
                <th rowSpan={2} style={{ ...th, textAlign: 'left', minWidth: 80 }}>PETAK</th>
                <th colSpan={3} style={{ ...th, borderLeft: grsTb }}>RENCANA OPERASIONAL</th>
                <th colSpan={2} style={{ ...th, borderLeft: grsTb }}>LHC (per barcode)</th>
                <th colSpan={2} style={{ ...th, borderLeft: grsTb }}>LAPANGAN</th>
                <th colSpan={4} style={{ ...th, borderLeft: grsTb }}>PENGUKURAN</th>
                <th rowSpan={2} style={{ ...th, borderLeft: grsTb, minWidth: 70 }}>
                  TIDAK<br />DIUKUR
                </th>
                <th colSpan={4} style={{ ...th, borderLeft: grsTb }}>SELISIH</th>
                <th rowSpan={2} style={{ ...th, borderLeft: grsTb, minWidth: 96 }}>STATUS</th>
              </tr>
              <tr>
                <th style={{ ...th, borderLeft: grsTb }}>Luas (ha)</th>
                <th style={th}>Pohon</th>
                <th style={th}>Volume</th>
                <th style={{ ...th, borderLeft: grsTb }}>Pohon</th>
                <th style={th}>Volume</th>
                <th style={{ ...th, borderLeft: grsTb }}>Tebang</th>
                <th style={th}>Tarik</th>
                <th style={{ ...th, borderLeft: grsTb }}>Batang</th>
                <th style={th}>Pohon</th>
                <th style={th}>Potongan</th>
                <th style={th}>Volume</th>
                <th style={{ ...th, borderLeft: grsTb }} title="Tarik − Pohon ukur − Tidak diukur">
                  Lapangan
                </th>
                <th style={th} title="Tarik − Tebang">Tebang</th>
                <th style={th} title="Tarik − Rencana pohon">Rencana</th>
                <th style={th} title="Volume ukur ÷ Volume rencana">% Vol</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={18} style={{ ...td, textAlign: 'center', padding: 30 }}>
                  <RefreshCw size={18} className="animate-spin" style={{ margin: '0 auto' }} />
                </td></tr>
              ) : !tampil.length ? (
                <tr><td colSpan={18} style={{ ...td, textAlign: 'center', padding: 30,
                  color: 'var(--c-text2)' }}>Tidak ada petak pada penyaringan ini.</td></tr>
              ) : tampil.map((r, i) => (
                <tr key={r.petak + i}
                  style={{ background: i % 2 ? 'var(--c-surface2)' : 'var(--c-surface)' }}>
                  <td style={{ ...td, textAlign: 'center' }}>{i + 1}</td>
                  <td style={{ ...td, fontWeight: 600 }}>{r.petak}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb }}>{angka2(r.luas_ha)}</td>
                  <td style={tdNum}>{angka(r.ren_pohon)}</td>
                  <td style={tdNum}>{angka2(r.ren_vol)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb }}>{r.lhc_pohon || ''}</td>
                  <td style={tdNum}>{r.lhc_vol ? fmtN2(r.lhc_vol) : ''}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb }}>{angka(r.tebang_pohon)}</td>
                  <td style={tdNum}>{angka(r.tarik_pohon)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb }}>{r.ukur_batang || ''}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{r.ukur_pohon || ''}</td>
                  <td style={tdNum}>{r.potongan || ''}</td>
                  <td style={{ ...tdNum, color: 'var(--c-accent)' }}>
                    {r.ukur_vol ? fmtN2(r.ukur_vol) : ''}
                  </td>
                  <td style={{ ...tdNum, borderLeft: grsTb }}>{r.tdk_pohon || ''}</td>
                  <td style={{ ...sel(r.selisih_lapangan, false), borderLeft: grsTb }}>
                    {angka(r.selisih_lapangan)}
                  </td>
                  <td style={sel(r.selisih_tebang)}>{angka(r.selisih_tebang)}</td>
                  <td style={sel(r.selisih_rencana)}>{angka(r.selisih_rencana)}</td>
                  <td style={tdNum}>{r.persen_vol === null || r.persen_vol === undefined
                    ? '' : `${fmtN2(r.persen_vol)}%`}</td>
                  <td style={{ ...td, borderLeft: grsTb, textAlign: 'center' }}>
                    <span className="badge text-xs" style={WARNA_STATUS[r.status]}>{r.status}</span>
                  </td>
                </tr>
              ))}
              {total && tampil.length > 0 && (
                <tr style={{ background: 'var(--t-teal-bg)', fontWeight: 700 }}>
                  <td colSpan={2} style={{ ...td, textAlign: 'center', fontWeight: 700 }}>Total</td>
                  <td style={{ ...tdNum, borderLeft: grsTb, fontWeight: 700 }}>{fmtN2(total.luas_ha)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtInt(total.ren_pohon)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtN2(total.ren_vol)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb, fontWeight: 700 }}>{fmtInt(total.lhc_pohon)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtN2(total.lhc_vol)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb, fontWeight: 700 }}>{fmtInt(total.tebang_pohon)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtInt(total.tarik_pohon)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb, fontWeight: 700 }}>{fmtInt(total.ukur_batang)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtInt(total.ukur_pohon)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtInt(total.potongan)}</td>
                  <td style={{ ...tdNum, fontWeight: 700 }}>{fmtN2(total.ukur_vol)}</td>
                  <td style={{ ...tdNum, borderLeft: grsTb, fontWeight: 700 }}>{fmtInt(total.tdk_pohon)}</td>
                  <td colSpan={5} style={{ ...td, borderLeft: grsTb }}></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="text-xs text-[var(--c-text2)] px-1 leading-relaxed">
        <b>Pohon</b> pada Pengukuran dihitung dari barcode induk yang unik, bukan
        jumlah batang: satu pohon yang dibucking menjadi beberapa batang.
        <b> LHC</b> dicocokkan lewat ID Barcode lalu diikat ke petak data pengukuran.
        <b> Rencana</b> diambil dari Rencana Operasional tahun terpilih; petak yang
        rencananya belum ada bertanda DATA KURANG.
      </div>
    </div>
  )
}

// ── Kayu Tidak Diukur ──────────────────────────────────────────────────────
// Kayu yang sudah ditarik tetapi tidak diukur (gerowong, banir, bengkok,
// patah, gubal). Angkanya mengisi kolom TIDAK DIUKUR pada rekap dan ikut
// mengurangi Balance.
function PanelTidakDiukur({ canEdit, confirm }: { canEdit?: boolean; confirm: any }) {
  const kosong = { tanggal: tglLokal(),
                   id_petak: '', jenis: '', jumlah: '', keterangan: '' }
  const [list, setList]       = useState<Rec[]>([])
  const [total, setTotal]     = useState(0)
  const [loading, setLoading] = useState(false)
  const [form, setForm]       = useState<Rec | null>(null)
  const [petakOpt, setPetak]  = useState<string[]>([])
  const [unggah, setUnggah]   = useState(false)

  const unduhTemplate = async () => {
    try {
      const res = await api.get('/penarikan/tidak-diukur/template', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_Kayu_Tidak_Diukur.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const pilihBerkas = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''            // supaya berkas sama bisa dipilih lagi
    if (!file) return
    setUnggah(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const { data } = await api.post('/penarikan/tidak-diukur/upload', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success(`${data.baru} baris baru · ${data.diperbarui} diperbarui`
        + (data.dilewati ? ` · ${data.dilewati} dilewati` : ''), { duration: 5000 })
      if (data.galat?.length) toast.error(data.galat.join(' | '), { duration: 9000 })
      load()
    } catch (e2) {
      toast.error(e2.response?.data?.error || 'Gagal mengunggah')
    } finally { setUnggah(false) }
  }

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan/tidak-diukur')
      setList(data.data || []); setTotal(data.total_pohon || 0)
    } catch { toast.error('Gagal memuat data tidak diukur') }
    finally { setLoading(false) }
  }
  useEffect(() => {
    load()
    api.get('/penarikan/petak-rencana')
      .then(({ data }) => setPetak((data?.rows || []).map((r: Rec) => r.petak)))
      .catch(() => setPetak([]))
  }, [])

  const simpan = async () => {
    if (!form) return
    if (!form.id_petak?.trim()) return toast.error('Petak wajib diisi')
    if (!form.tanggal)          return toast.error('Tanggal wajib diisi')
    try {
      if (form.id) await api.put(`/penarikan/tidak-diukur/${form.id}`, form)
      else         await api.post('/penarikan/tidak-diukur', form)
      toast.success('Data tidak diukur tersimpan')
      setForm(null); load()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
  }

  const hapus = async (r: any) => {
    if (!(await confirm({ title: 'Hapus Data', variant: 'danger', confirmText: 'Ya, Hapus',
      message: `Hapus catatan tidak diukur petak ${r.id_petak} (${r.jumlah} pohon)?` }))) return
    try { await api.delete(`/penarikan/tidak-diukur/${r.id}`); load() }
    catch { toast.error('Gagal menghapus') }
  }

  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }))

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between flex-wrap gap-2"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <span className="font-bold text-sm">
          Kayu Tidak Diukur
          <span className="text-xs font-normal text-[var(--c-text2)]">
            {' · '}{list.length} catatan · {fmtInt(total)} pohon
          </span>
        </span>
        <div className="flex gap-2">
          <button aria-label="Muat ulang" title="Muat ulang" className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
          <button className="btn btn-secondary btn-sm" onClick={unduhTemplate}
            title="Unduh template Excel untuk diisi lalu diunggah">
            <Download size={13} /> Template
          </button>
          {canEdit && (
            <label className="btn btn-secondary btn-sm"
              style={{ cursor: unggah ? 'wait' : 'pointer' }}
              title="Unggah Excel; baris dengan Tanggal + Petak + Jenis yang sama akan diperbarui">
              {unggah ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
              {unggah ? 'Mengunggah…' : 'Unggah'}
              <input type="file" accept=".xlsx" hidden disabled={unggah} onChange={pilihBerkas} />
            </label>
          )}
          {canEdit && !form && (
            <button className="btn btn-primary btn-sm" onClick={() => setForm(kosong)}>
              <Plus size={13} /> Tambah
            </button>
          )}
        </div>
      </div>

      {form && (
        <div className="px-4 py-3 flex flex-wrap items-end gap-3"
          style={{ borderBottom: '1px solid var(--c-border)' }}>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal</label>
            <input type="date" className="input text-sm" style={{ width: 150 }}
              value={form.tanggal || ''} onChange={e => set('tanggal', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Petak</label>
            <input className="input text-sm" style={{ width: 130 }} list="daftar-petak-tdk"
              value={form.id_petak || ''}
              onChange={e => set('id_petak', e.target.value.toUpperCase())} />
            <datalist id="daftar-petak-tdk">
              {petakOpt.map(p => <option key={p} value={p} />)}
            </datalist>
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Jenis</label>
            <input className="input text-sm" style={{ width: 160 }} placeholder="mis. Meranti Merah"
              value={form.jenis || ''} onChange={e => set('jenis', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Jumlah (pohon)</label>
            <input type="number" className="input text-sm" style={{ width: 120 }}
              value={form.jumlah ?? ''} onChange={e => set('jumlah', e.target.value)} />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <label className="text-xs text-[var(--c-text2)] block mb-1">Keterangan</label>
            <input className="input text-sm w-full" placeholder="Gerowong, Banir, Bengkok, Patah, Gubal"
              value={form.keterangan || ''} onChange={e => set('keterangan', e.target.value)} />
          </div>
          <button className="btn btn-primary btn-sm" onClick={simpan}>
            <Save size={13} /> Simpan
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setForm(null)}>Batal</button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr>
            <th>Tanggal</th><th>Petak</th><th>Jenis</th>
            <th className="num">Jumlah (Pohon)</th><th>Keterangan</th>
            {canEdit && <th></th>}
          </tr></thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={canEdit ? 6 : 5} className="text-center py-8 text-[var(--c-text2)]">
                Belum ada catatan kayu tidak diukur.
              </td></tr>
            ) : list.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                <td className="font-mono text-xs font-semibold">{r.id_petak}</td>
                <td className="text-xs">{r.jenis || '-'}</td>
                <td className="num font-mono font-semibold">{fmtInt(r.jumlah)}</td>
                <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                {canEdit && (
                  <td>
                    <div className="flex gap-1">
                      <button className="btn btn-secondary btn-sm" title="Edit"
                        onClick={() => setForm({ ...r, tanggal: String(r.tanggal || '').slice(0, 10) })}>
                        <Edit2 size={13} />
                      </button>
                      <button className="btn btn-secondary btn-sm" title="Hapus"
                        onClick={() => hapus(r)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Pilih Petak (dropdown centang + pencarian) ─────────────────────────────
// Daftar petak diambil dari Rencana Operasional; bila master itu masih kosong,
// dipakai petak yang sudah ada datanya (ditandai di label).
function PilihPetak({ nilai, onChange, tahun = '', blok = '', lebar = 190 }: { nilai: any; onChange: (...args: any[]) => any; tahun?: string; blok?: string; lebar?: number }) {
  const [opt, setOpt]   = useState<{ sumber: string; rows: Rec[] }>({ sumber: '', rows: [] })
  const [buka, setBuka] = useState(false)
  const [cari, setCari] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const params: Rec = {}
    if (tahun) params.tahun = tahun
    if (blok)  params.kode_blok = blok
    api.get('/penarikan/petak-rencana', { params })
      .then(({ data }) => setOpt(data || { sumber: '', rows: [] }))
      .catch(() => setOpt({ sumber: '', rows: [] }))
  }, [tahun, blok])

  useEffect(() => {
    if (!buka) return
    const onKlik = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) { setBuka(false); setCari('') }
    }
    document.addEventListener('mousedown', onKlik)
    return () => document.removeEventListener('mousedown', onKlik)
  }, [buka])

  const dipilih = (nilai || '').split(',').filter(Boolean)
  const kunci   = cari.trim().toUpperCase()
  const tampil  = kunci
    ? opt.rows.filter(r => `${r.petak} ${r.kode_blok || ''}`.toUpperCase().includes(kunci))
    : opt.rows

  const toggle = (p: any) => {
    const kini = dipilih.includes(p) ? dipilih.filter((x: Rec) => x !== p) : [...dipilih, p]
    const urut = opt.rows.map(r => r.petak).filter(x => kini.includes(x))
    onChange((urut.length ? urut : kini).join(','))
  }

  return (
    <div>
      <label className="text-xs text-[var(--c-text2)] block mb-1">
        Petak
        {opt.sumber === 'data_lapangan' && (
          <span title="Master Rencana Operasional masih kosong, daftar diambil dari petak yang sudah ada datanya"
            style={{ marginLeft: 6, fontSize: 11, color: 'var(--t-oranye-tx2)' }}>• bukan dari Rencana Op.</span>
        )}
      </label>
      <div ref={ref} style={{ position: 'relative' }}>
        <button type="button" className="input text-sm flex items-center gap-2"
          style={{ minWidth: lebar, justifyContent: 'space-between', cursor: 'pointer' }}
          onClick={() => setBuka(o => !o)}>
          <span style={{ color: dipilih.length ? 'var(--c-text)' : 'var(--c-text2)' }}>
            {dipilih.length === 0 ? 'Semua Petak'
              : dipilih.length === 1 ? dipilih[0]
              : `${dipilih.length} petak dipilih`}
          </span>
          <ChevronDown size={13} style={{ opacity: .6, flexShrink: 0 }} />
        </button>

        {buka && (
          <div style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 60,
                        minWidth: 230, maxHeight: 300, overflowY: 'auto', padding: 8,
                        borderRadius: 10, background: 'var(--c-surface)',
                        border: '1px solid var(--c-border)',
                        boxShadow: '0 10px 24px rgba(0,0,0,.14)' }}>
            <input className="input text-sm w-full mb-1.5" autoFocus
              placeholder="Ketik untuk mencari petak…" value={cari}
              onChange={e => setCari(e.target.value)}
              onKeyDown={e => {
                // Enter memilih semua petak yang sedang tampil
                if (e.key === 'Enter' && tampil.length) {
                  e.preventDefault()
                  const nama = tampil.map(x => x.petak)
                  onChange(opt.rows.map(x => x.petak)
                    .filter(x => nama.includes(x) || dipilih.includes(x)).join(','))
                }
              }} />
            <div className="flex items-center justify-between mb-1.5 px-1">
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em',
                             textTransform: 'uppercase', color: 'var(--c-text3)' }}>
                {tampil.length} dari {opt.rows.length} petak
              </span>
              {dipilih.length > 0 && (
                <button type="button" onClick={() => onChange('')}
                  style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-accent)' }}>bersihkan</button>
              )}
            </div>
            {tampil.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--c-text3)', padding: '6px' }}>
                {opt.rows.length ? 'Tidak ada petak yang cocok' : 'Belum ada petak pada filter ini'}
              </div>
            ) : tampil.map((r, i) => {
              const aktif = dipilih.includes(r.petak)
              return (
                <label key={i} className="flex items-center gap-2 cursor-pointer select-none"
                  style={{ padding: '4px 6px', borderRadius: 7, fontSize: 12,
                           background: aktif ? 'var(--c-accent3)' : 'transparent',
                           fontWeight: aktif ? 700 : 500 }}>
                  <input type="checkbox" checked={aktif} style={{ width: 13, height: 13 }}
                    onChange={() => toggle(r.petak)} />
                  <span>{r.petak}</span>
                  {!blok && (
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--c-text3)' }}>
                      {r.kode_blok}
                    </span>
                  )}
                </label>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Pilih Kelas Diameter (dropdown centang) ────────────────────────────────
// Daftar kelasnya diambil dari server supaya sama dengan utils/diameter.py.
function PilihKelasDiameter({ nilai, onChange, lebar = 170 }: { nilai: any; onChange: (...args: any[]) => any; lebar?: number }) {
  const [opt, setOpt]   = useState<string[]>([])
  const [buka, setBuka] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.get('/penarikan/kelas-diameter')
      .then(({ data }) => setOpt(data || []))
      .catch(() => setOpt([]))
  }, [])

  useEffect(() => {
    if (!buka) return
    const onKlik = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setBuka(false)
    }
    document.addEventListener('mousedown', onKlik)
    return () => document.removeEventListener('mousedown', onKlik)
  }, [buka])

  const dipilih = (nilai || '').split(',').filter(Boolean)
  const toggle = (k: string) => {
    const kini = dipilih.includes(k) ? dipilih.filter((x: string) => x !== k) : [...dipilih, k]
    onChange(opt.filter(x => kini.includes(x)).join(','))   // urut mengikuti daftar
  }

  return (
    <div>
      <label className="text-xs text-[var(--c-text2)] block mb-1">Kelas Diameter</label>
      <div ref={ref} style={{ position: 'relative' }}>
        <button type="button" className="input text-sm flex items-center gap-2"
          style={{ minWidth: lebar, justifyContent: 'space-between', cursor: 'pointer' }}
          onClick={() => setBuka(o => !o)}>
          <span style={{ color: dipilih.length ? 'var(--c-text)' : 'var(--c-text2)' }}>
            {dipilih.length === 0 ? 'Semua Kelas'
              : dipilih.length === 1 ? dipilih[0]
              : `${dipilih.length} kelas dipilih`}
          </span>
          <ChevronDown size={13} style={{ opacity: .6, flexShrink: 0 }} />
        </button>

        {buka && (
          <div style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 60,
                        minWidth: 190, padding: 8, borderRadius: 10,
                        background: 'var(--c-surface)', border: '1px solid var(--c-border)',
                        boxShadow: '0 10px 24px rgba(0,0,0,.14)' }}>
            <div className="flex items-center justify-between mb-1.5 px-1">
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em',
                             textTransform: 'uppercase', color: 'var(--c-text3)' }}>
                Pilih kelas
              </span>
              {dipilih.length > 0 && (
                <button type="button" onClick={() => onChange('')}
                  style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-accent)' }}>bersihkan</button>
              )}
            </div>
            {opt.map(k => {
              const aktif = dipilih.includes(k)
              return (
                <label key={k} className="flex items-center gap-2 cursor-pointer select-none"
                  style={{ padding: '4px 6px', borderRadius: 7, fontSize: 12,
                           background: aktif ? 'var(--c-accent3)' : 'transparent',
                           fontWeight: aktif ? 700 : 500 }}>
                  <input type="checkbox" checked={aktif} style={{ width: 13, height: 13 }}
                    onChange={() => toggle(k)} />
                  <span>{k}</span>
                </label>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Rekap Penarikan & Pengukuran ───────────────────────────────────────────
// Lahir dari data KLAIM: hanya batang yang sudah diklaim pembayarannya, disusun
// periode klaim → blok → petak. Laporan Penarikan (pohon) dipakai sebagai
// pembanding, Selisih = penarikan − pohon yang sudah diklaim sampai periode itu.
const BULAN_ID = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
function namaPeriode(p: string) {
  const [t, b] = String(p || '').split('-')
  return BULAN_ID[Number(b)] ? `${BULAN_ID[Number(b)]} ${t}` : String(p || '-')
}

function RekapPenarikanPengukuran({ blokList }: { blokList: any }) {
  const [periode, setPeriode] = useState('')
  const [blok, setBlok]     = useState('')
  const [petak, setPetak]   = useState('')      // dipisah koma
  const [tglDari, setTglDari] = useState('')     // tanggal klaim
  const [tglKe, setTglKe]     = useState('')
  const [data, setData]     = useState<Rec | null>(null)
  const [loading, setLoad]  = useState(false)
  const [dlBelum, setDlBelum] = useState(false)

  const unduhBelumKlaim = async () => {
    setDlBelum(true)
    try {
      const params: Rec = {}
      if (blok)  params.kode_blok = blok
      if (petak) params.petak = petak
      const res = await api.get('/penarikan/rekap-pengukuran/belum-klaim',
                                { params, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `PUHH_Belum_Klaim_Penarikan_${tglLokal()}.xlsx`
      a.click(); URL.revokeObjectURL(url)
      toast.success('Berkas berhasil diunduh')
    } catch { toast.error('Gagal mengunduh daftar belum klaim') }
    finally { setDlBelum(false) }
  }

  const load = useCallback(async () => {
    setLoad(true)
    try {
      const params: Rec = {}
      if (periode) params.periode = periode
      if (blok)    params.kode_blok = blok
      if (petak)   params.petak = petak
      if (tglDari) params.tgl_dari = tglDari
      if (tglKe)   params.tgl_ke = tglKe
      const { data } = await api.get('/penarikan/rekap-pengukuran', { params })
      setData(data)
    } catch { toast.error('Gagal memuat rekap') } finally { setLoad(false) }
  }, [periode, blok, petak, tglDari, tglKe])
  useEffect(() => { load() }, [load])

  // Periode → blok → baris petak; urutan mengikuti data (periode terbaru dulu).
  const grup: Record<string, Record<string, Rec[]>> = {}
  ;(data?.rows || []).forEach((r: Rec) => {
    const per = r.periode || '-'
    const bl  = r.kode_blok || '(Tanpa blok)'
    grup[per] = grup[per] || {}
    ;(grup[per][bl] = grup[per][bl] || []).push(r)
  })

  const jml = (rows: Rec[], key: string) => rows.reduce((a: number, r: Rec) => a + Number(r[key] || 0), 0)

  const grs   = '1px solid var(--c-border)'
  const grsTb = '2px solid var(--c-border)'
  const th: CSSProperties    = { border: grs, padding: '6px 8px', fontSize: 11, fontWeight: 700,
                  textAlign: 'center', background: 'var(--c-surface2)',
                  color: 'var(--c-text2)', whiteSpace: 'nowrap' }
  const td: CSSProperties    = { border: grs, padding: '5px 8px', fontSize: 12, whiteSpace: 'nowrap' }
  const tdNum: CSSProperties = { ...td, textAlign: 'right', fontFamily: "'JetBrains Mono', monospace" }

  const Tabel = ({ nama, rows }: { nama: string; rows: Rec[] }) => {
    const adaTarik = rows.some((r: Rec) => r.tarik_pohon !== null && r.tarik_pohon !== undefined)
    return (
      <div className="card overflow-hidden">
        <div className="px-4 py-2.5 flex items-center justify-between"
          style={{ background:'var(--c-surface2)', borderBottom:'2px solid var(--c-accent)' }}>
          <span className="font-bold text-sm" style={{ color:'var(--c-accent)' }}>{nama}</span>
          <span className="text-xs" style={{ color:'var(--c-text3)' }}>
            {rows.length} petak{!adaTarik && ' · data penarikan belum ada'}
          </span>
        </div>
        <div style={{ overflowX:'auto' }}>
          <table style={{ borderCollapse:'collapse', width:'100%' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...th, width:44 }}>NO</th>
                <th rowSpan={2} style={{ ...th, textAlign:'left', minWidth:90 }}>PETAK</th>
                <th colSpan={4} style={{ ...th, borderLeft:grsTb }}>DIKLAIM</th>
                <th rowSpan={2} style={{ ...th, borderLeft:grsTb, textAlign:'left', minWidth:180 }}>KONTRAKTOR</th>
                <th rowSpan={2} style={{ ...th, borderLeft:grsTb, minWidth:110 }}>
                  LAPORAN PENARIKAN<br/><span style={{fontWeight:500}}>(Pohon)</span>
                </th>
                <th rowSpan={2} style={{ ...th, borderLeft:grsTb, minWidth:90 }}
                  title="Laporan Penarikan − pohon yang sudah diklaim sampai periode ini (kumulatif). Satu pohon dihitung sekali walau dibucking menjadi beberapa batang.">
                  SELISIH<br/><span style={{fontWeight:500}}>(Pohon)</span>
                </th>
              </tr>
              <tr>
                <th style={{ ...th, borderLeft:grsTb }}>(Pohon)</th>
                <th style={th}>(Batang)</th>
                <th style={th}>(m³)</th>
                <th style={th}>Bucking<br/>(Batang)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: Rec, i: number) => (
                <tr key={i} style={{ background: i % 2 ? 'var(--c-surface2)' : 'var(--c-surface)' }}>
                  <td style={{ ...td, textAlign:'center' }}>{i + 1}</td>
                  <td style={{ ...td, fontWeight:600 }}>{r.petak}</td>
                  <td style={{ ...tdNum, borderLeft:grsTb }}>{r.klaim_pohon ? fmtInt(r.klaim_pohon) : ''}</td>
                  <td style={tdNum}>{r.klaim_batang ? fmtInt(r.klaim_batang) : ''}</td>
                  <td style={{ ...tdNum, color:'var(--c-accent)' }}>{r.klaim_volume ? fmtN2(r.klaim_volume) : ''}</td>
                  <td style={tdNum}>{r.bucking_batang ? fmtInt(r.bucking_batang) : ''}</td>
                  <td style={{ ...td, borderLeft:grsTb, fontSize:11, color:'var(--c-text2)' }}>{r.kontraktor || ''}</td>
                  <td style={{ ...tdNum, borderLeft:grsTb }}>
                    {r.tarik_pohon === null || r.tarik_pohon === undefined ? '' : fmtInt(r.tarik_pohon)}
                  </td>
                  <td style={{ ...tdNum, borderLeft:grsTb, fontWeight:700,
                               color: Number(r.selisih_pohon) < 0 ? 'var(--c-danger)' : undefined }}>
                    {r.selisih_pohon === null || r.selisih_pohon === undefined ? '' : fmtInt(r.selisih_pohon)}
                  </td>
                </tr>
              ))}
              <tr style={{ background:'var(--t-teal-bg)', fontWeight:700 }}>
                <td colSpan={2} style={{ ...td, textAlign:'center', fontWeight:700 }}>Total</td>
                <td style={{ ...tdNum, borderLeft:grsTb, fontWeight:700 }}>{fmtInt(jml(rows, 'klaim_pohon'))}</td>
                <td style={{ ...tdNum, fontWeight:700 }}>{fmtInt(jml(rows, 'klaim_batang'))}</td>
                <td style={{ ...tdNum, fontWeight:700 }}>{fmtN2(jml(rows, 'klaim_volume'))}</td>
                <td style={{ ...tdNum, fontWeight:700 }}>{jml(rows, 'bucking_batang') ? fmtInt(jml(rows, 'bucking_batang')) : ''}</td>
                <td style={{ ...td, borderLeft:grsTb }}></td>
                <td style={{ ...tdNum, borderLeft:grsTb, fontWeight:700 }}>{adaTarik ? fmtInt(jml(rows, 'tarik_pohon')) : ''}</td>
                <td style={{ ...tdNum, borderLeft:grsTb, fontWeight:700 }}>{adaTarik ? fmtInt(jml(rows, 'selisih_pohon')) : ''}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="bf">
      <ChipFilter bersihkan={() => { setPeriode(''); setBlok(''); setPetak(''); setTglDari(''); setTglKe('') }} chip={[
        { label: 'Periode klaim', nilai: periode && namaPeriode(periode), hapus: () => setPeriode('') },
        { label: 'Blok', nilai: blok, hapus: () => setBlok('') },
        { label: 'Petak', nilai: petak, hapus: () => setPetak('') },
        { label: 'Tanggal klaim', nilai: (tglDari || tglKe) && `${tglDari || '…'} s/d ${tglKe || '…'}`,
          hapus: () => { setTglDari(''); setTglKe('') } },
      ]} />
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Periode Klaim</label>
          <select className="input text-sm" style={{ minWidth:170 }} value={periode}
            onChange={e => setPeriode(e.target.value)}>
            <option value="">Semua periode</option>
            {(data?.periode || []).map((p: Rec) => (
              <option key={p.periode} value={p.periode}>{namaPeriode(p.periode)} · {fmtInt(p.batang)} batang</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Blok RKT</label>
          <select className="input text-sm" style={{ minWidth:200 }} value={blok}
            onChange={e => setBlok(e.target.value)}>
            <option value="">Semua Blok</option>
            {(blokList || []).map((b: Rec) => (
              <option key={b.kode_blok || b} value={b.kode_blok || b}>{b.kode_blok || b}</option>
            ))}
          </select>
        </div>
        <PilihPetak nilai={petak} onChange={setPetak} blok={blok} />
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Klaim Dari</label>
          <input type="date" className="input text-sm" style={{ width:150 }}
            value={tglDari} onChange={e => setTglDari(e.target.value)} />
        </div>
        <div>
          <label className="text-xs text-[var(--c-text2)] block mb-1">Sampai</label>
          <input type="date" className="input text-sm" style={{ width:150 }}
            value={tglKe} onChange={e => setTglKe(e.target.value)} />
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat
        </button>
        {(periode || blok || petak || tglDari || tglKe) && (
          <button className="btn btn-secondary btn-sm"
            onClick={() => { setPeriode(''); setBlok(''); setPetak(''); setTglDari(''); setTglKe('') }}>Reset</button>
        )}
        <div className="flex-1" />
        <button className="btn btn-secondary btn-sm" onClick={unduhBelumKlaim}
          disabled={dlBelum}
          title="Unduh daftar batang yang belum diklaim, satu baris per batang">
          <FileSpreadsheet size={13} /> {dlBelum ? 'Menyiapkan…' : 'Ekspor Belum Klaim'}
        </button>
        <TombolPratinjau
          target={() => `/api/penarikan/rekap-pengukuran/download?${new URLSearchParams(
            Object.entries({ periode, kode_blok: blok, petak, tgl_dari: tglDari, tgl_ke: tglKe })
              .filter(([, v]) => v !== '' && v != null))}`}/>
      </div>
      </div>

      {loading ? <div className="card p-8 text-center"><Spinner size={28}/></div>
        : !data ? null
        : data.rows.length === 0
          ? <EmptyState msg="Belum ada klaim pada filter ini. Rekap muncul setelah data klaim diinput." />
          : (
            <>
              <div className="card p-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs"
                style={{ color:'var(--c-text2)' }}>
                <span style={{ fontWeight:700 }}>HASIL KLAIM</span>
                <span><b>{data.total.petak || 0}</b> petak</span>
                <span><b>{fmtInt(data.total.klaim_pohon || 0)}</b> pohon</span>
                <span><b>{fmtInt(data.total.klaim_batang || 0)}</b> batang</span>
                <span><b style={{ color:'var(--c-accent)' }}>{fmtN2(data.total.klaim_volume || 0)}</b> m³</span>
              </div>

              {Object.entries(grup).map(([per, perBlok]) => {
                const semua = Object.values(perBlok).flat()
                return (
                  <div key={per} className="space-y-3">
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
                      <span className="font-bold text-sm">Periode klaim {namaPeriode(per)}</span>
                      <span className="text-xs" style={{ color:'var(--c-text3)' }}>
                        {semua.length} petak · {fmtInt(jml(semua, 'klaim_batang'))} batang · {fmtN2(jml(semua, 'klaim_volume'))} m³
                      </span>
                    </div>
                    {Object.entries(perBlok).map(([nama, rows]) => (
                      <Tabel key={per + nama} nama={nama} rows={rows} />
                    ))}
                  </div>
                )
              })}
              <p className="text-xs" style={{ color:'var(--c-text3)' }}>
                Hanya batang yang sudah diklaim pembayarannya. Pohon dihitung sekali walau dibucking
                menjadi beberapa batang. <b>Selisih</b> = Laporan Penarikan − pohon yang sudah diklaim
                sampai periode itu (kumulatif); kosong bila data penarikan petak belum diinput di tab <b>Data Penarikan</b>.
              </p>
            </>
          )}
    </div>
  )
}

function KlaimPenarikan({ canEdit, blokList, confirm }: { canEdit?: boolean; blokList: any; confirm: any }) {
  const today = tglLokal()
  const [teks, setTeks]       = useState('')
  const [hasil, setHasil]     = useState<Rec | null>(null)   // hasil resolve
  const [resolving, setResolving] = useState(false)
  const [tanggal, setTanggal] = useState(today)
  const [ket, setKet]         = useState('')
  const [saving, setSaving]   = useState(false)

  const [list, setList]       = useState<Rec[]>([])
  const [totVol, setTotVol]   = useState(0)
  const [fBlok, setFBlok]     = useState('')
  const [fPetak, setFPetak]   = useState('')      // dipisah koma
  const [fDiam, setFDiam]     = useState('')     // kelas diameter, dipisah koma
  const [fDari, setFDari]     = useState('')
  const [fKe, setFKe]         = useState('')
  const [fq, setFq]           = useState('')      // teks di kotak
  const [cari, setCari]       = useState('')      // kata cari yang diterapkan (Enter / Muat)
  const [loading, setLoading] = useState(false)
  const [rk, setRk] = useState<Rec | null>(null)

  const loadRekap = async () => {
    try {
      const { data } = await api.get('/penarikan/klaim/rekap',
        { params: { kode_blok: fBlok, petak: fPetak, q: cari, tgl_dari: fDari, tgl_ke: fKe, diameter: fDiam }, silent: true })
      setRk(data)
    } catch { setRk(null) }
  }

  const loadList = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/penarikan/klaim',
        { params: { kode_blok: fBlok, petak: fPetak, q: cari,
                    tgl_dari: fDari, tgl_ke: fKe, diameter: fDiam } })
      setList(data.data || []); setTotVol(data.total_volume || 0)
      loadRekap()
    } catch { toast.error('Gagal memuat daftar klaim') }
    finally { setLoading(false) }
  }
  useEffect(() => { loadList()   }, [fBlok, fPetak, fDari, fKe, fDiam, cari]) // eslint-disable-line react-hooks/exhaustive-deps -- loadList hanya membaca nilai di daftar ini
  const terapkanCari = () => { if (fq === cari) loadList(); else setCari(fq) }
  const bersihkanCari = () => { setFq(''); setCari('') }


  const parseIds = () => teks.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)

  const generate = async () => {
    const ids = parseIds()
    if (!ids.length) return toast.error('Masukkan minimal 1 ID batang / barcode')
    setResolving(true)
    try {
      const { data } = await api.post('/penarikan/klaim/resolve', { ids })
      setHasil(data.data || [])
    } catch (e) { tampilGalat(e, 'Gagal memproses') }
    finally { setResolving(false) }
  }

  const belum = (hasil || []).filter((r: Rec) => r.found && r.status === 'belum')

  const klaim = async () => {
    if (!belum.length) return toast.error('Tidak ada batang "belum klaim" untuk diklaim')
    setSaving(true)
    try {
      const ids = belum.map((r: Rec) => r.id_kayu)
      const { data } = await api.post('/penarikan/klaim', { ids, tanggal_klaim: tanggal, keterangan: ket })
      toast.success(`${data.tersimpan} batang ditandai sudah klaim`)
      setTeks(''); setHasil(null); setKet(''); loadList()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan klaim') }
    finally { setSaving(false) }
  }

  const batal = async (r: any) => {
    if (!(await confirm({ title:'Batalkan Klaim', message:`Batalkan klaim penarikan batang ${r.id_kayu}?`, confirmText:'Ya, Batalkan', variant: 'danger' }))) return
    try { await api.delete(`/penarikan/klaim/${encodeURIComponent(r.id_kayu)}`); loadList() } catch {}
  }

  const StatusBadge = ({ s }: { s: string }) => s === 'sudah'
    ? <span className="badge" style={{ background:'var(--t-hijau-bg2)', color:'var(--t-hijau-tx2)' }}>Sudah Klaim Penarikan</span>
    : s === 'belum'
      ? <span className="badge" style={{ background:'var(--t-kuning-bg3)', color:'var(--t-oranye-tx2)' }}>Belum Klaim Penarikan</span>
      : <span className="badge" style={{ background:'var(--t-merah-bg2)', color:'var(--t-merah-tx)' }}>Tidak Ditemukan</span>

  return (
    <div className="space-y-4">
      {/* Rekapitulasi klaim pembayaran: mengikuti penyaring daftar di bawah */}
      {rk?.total && (
        <div className="space-y-4">
          <KpiStrip items={[
            { label: 'Batang diklaim', nilai: fmtInt(rk.total.batang), sub: fmtInt(rk.total.blok) + ' blok · ' + fmtInt(rk.total.petak) + ' petak', warna: 'var(--c-accent)' },
            { label: 'Volume diklaim', nilai: fmtN2(rk.total.volume) + ' m³', sub: 'batang yang sudah diklaim', warna: 'var(--c-accent)' },
            { label: 'Periode klaim', nilai: fmtInt((rk.per_periode || []).length), sub: 'bulan dengan klaim' },
            { label: 'Kontraktor', nilai: fmtInt((rk.per_kontraktor || []).length), sub: 'tercatat pada klaim' },
          ]} />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <KartuRekap judul="Per periode klaim" catatan={fmtInt((rk.per_periode || []).length) + ' bulan'}>
              <div className="overflow-y-auto" style={{ maxHeight: 300 }}>
                <table className="tbl">
                  <thead><tr><th>Periode</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th></tr></thead>
                  <tbody>
                    {(rk.per_periode || []).length === 0
                      ? <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada klaim</td></tr>
                      : (rk.per_periode || []).map((r: Rec) => (
                        <tr key={r.periode}>
                          <td className="text-xs">{namaPeriode(r.periode)}</td>
                          <td className="num font-mono">{fmtInt(r.batang)}</td>
                          <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtN2(r.volume)}</td>
                          <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), jumlahKolom(rk.per_periode || [], 'volume'))}</td>
                        </tr>
                      ))}
                  </tbody>
                  {(rk.per_periode || []).length > 0 && (
                    <tfoot>
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td className="text-xs uppercase">Total</td>
                        <td className="num font-mono">{fmtInt(jumlahKolom(rk.per_periode, 'batang'))}</td>
                        <td className="num font-mono" style={{ color: 'var(--c-accent)' }}>{fmtN2(jumlahKolom(rk.per_periode, 'volume'))}</td>
                        <td className="num font-mono">100%</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </KartuRekap>

            <KartuRekap judul="Per kontraktor" catatan={fmtInt((rk.per_kontraktor || []).length) + ' kontraktor'}>
              <div className="overflow-y-auto" style={{ maxHeight: 300 }}>
                <table className="tbl">
                  <thead><tr><th>Kontraktor</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th></tr></thead>
                  <tbody>
                    {(rk.per_kontraktor || []).length === 0
                      ? <tr><td colSpan={4} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada klaim</td></tr>
                      : (rk.per_kontraktor || []).map((r: Rec) => (
                        <tr key={r.kontraktor}>
                          <td className="text-xs">{r.kontraktor}</td>
                          <td className="num font-mono">{fmtInt(r.batang)}</td>
                          <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtN2(r.volume)}</td>
                          <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), jumlahKolom(rk.per_kontraktor || [], 'volume'))}</td>
                        </tr>
                      ))}
                  </tbody>
                  {(rk.per_kontraktor || []).length > 0 && (
                    <tfoot>
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td className="text-xs uppercase">Total</td>
                        <td className="num font-mono">{fmtInt(jumlahKolom(rk.per_kontraktor, 'batang'))}</td>
                        <td className="num font-mono" style={{ color: 'var(--c-accent)' }}>{fmtN2(jumlahKolom(rk.per_kontraktor, 'volume'))}</td>
                        <td className="num font-mono">100%</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </KartuRekap>

            <KartuRekap judul="Per blok RKT" catatan={fmtInt((rk.per_blok || []).length) + ' blok'}>
              <div className="overflow-y-auto" style={{ maxHeight: 300 }}>
                <table className="tbl">
                  <thead><tr><th>Blok RKT</th><th className="num">Petak</th><th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th></tr></thead>
                  <tbody>
                    {(rk.per_blok || []).length === 0
                      ? <tr><td colSpan={5} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Belum ada klaim</td></tr>
                      : (rk.per_blok || []).map((r: Rec) => (
                        <tr key={r.kode_blok}>
                          <td className="font-mono text-xs font-bold" style={{ color: 'var(--c-accent)' }}>{r.kode_blok}</td>
                          <td className="num font-mono text-xs">{fmtInt(r.petak)}</td>
                          <td className="num font-mono">{fmtInt(r.batang)}</td>
                          <td className="num font-mono font-bold" style={{ color: 'var(--c-accent)' }}>{fmtN2(r.volume)}</td>
                          <td className="num font-mono text-xs" style={{ color: 'var(--c-text2)' }}>{persen(Number(r.volume), jumlahKolom(rk.per_blok || [], 'volume'))}</td>
                        </tr>
                      ))}
                  </tbody>
                  {(rk.per_blok || []).length > 0 && (
                    <tfoot>
                      <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                        <td className="text-xs uppercase">Total</td>
                        <td className="num font-mono">{fmtInt(jumlahKolom(rk.per_blok, 'petak'))}</td>
                        <td className="num font-mono">{fmtInt(jumlahKolom(rk.per_blok, 'batang'))}</td>
                        <td className="num font-mono" style={{ color: 'var(--c-accent)' }}>{fmtN2(jumlahKolom(rk.per_blok, 'volume'))}</td>
                        <td className="num font-mono">100%</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </KartuRekap>
          </div>
        </div>
      )}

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
                {resolving ? <RefreshCw size={13} className="animate-spin" /> : <><Sparkles size={13} /> Buat</>}
              </button>
              {hasil && (
                <div className="text-xs mt-2 text-[var(--c-text2)]">
                  {hasil.length} baris · <b style={{ color:'var(--t-oranye-tx2)' }}>{belum.length} belum klaim</b>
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
                    {hasil.map((r: Rec, i: number) => (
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
        <div className="px-4 py-3"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <span className="font-bold text-sm">
              Kayu Sudah Klaim Penarikan
              <span className="text-xs font-normal text-[var(--c-text2)]"> · {list.length} batang · {fmtVol(totVol)} m³</span>
            </span>
            <TombolPratinjau
              target={() => `/api/penarikan/klaim/export?${new URLSearchParams(
                Object.entries({ kode_blok: fBlok, petak: fPetak, q: cari, tgl_dari: fDari,
                                 tgl_ke: fKe, diameter: fDiam })
                  .filter(([, v]) => v !== '' && v != null))}`}/>
          </div>

          {/* Kolom filter, satu label di atas tiap kotak */}
          <ChipFilter bersihkan={() => { setFBlok(''); setFPetak(''); setFDiam(''); setFDari(''); setFKe(''); bersihkanCari() }} chip={[
            { label: 'Blok', nilai: fBlok, hapus: () => setFBlok('') },
            { label: 'Petak', nilai: fPetak, hapus: () => setFPetak('') },
            { label: 'Diameter', nilai: fDiam, hapus: () => setFDiam('') },
            { label: 'Tanggal klaim', nilai: (fDari || fKe) && `${fDari || '…'} s/d ${fKe || '…'}`, hapus: () => { setFDari(''); setFKe('') } },
            { label: 'Cari', nilai: cari, hapus: bersihkanCari },
          ]} />
          <div className="flex flex-wrap items-end gap-3 bf-isi">
            <div>
              <label className="text-xs text-[var(--c-text2)] block mb-1">Blok RKT</label>
              <select className="input text-sm" style={{ width:190 }} value={fBlok}
                onChange={e => setFBlok(e.target.value)}>
                <option value="">Semua Blok</option>
                {(blokList || []).map((b: Rec) => <option key={b.kode_blok}>{b.kode_blok}</option>)}
              </select>
            </div>
            <PilihPetak nilai={fPetak} onChange={setFPetak} blok={fBlok} lebar={170} />
            <PilihKelasDiameter nilai={fDiam} onChange={setFDiam} lebar={160} />
            <div>
              <label className="text-xs text-[var(--c-text2)] block mb-1">Tanggal Klaim Dari</label>
              <input type="date" className="input text-sm" style={{ width:150 }}
                value={fDari} onChange={e => setFDari(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-[var(--c-text2)] block mb-1">Sampai</label>
              <input type="date" className="input text-sm" style={{ width:150 }}
                value={fKe} onChange={e => setFKe(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-[var(--c-text2)] block mb-1">Cari</label>
              <input className="input text-sm" style={{ width:180 }} placeholder="ID batang / barcode / jenis…"
                value={fq} onChange={e => setFq(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && terapkanCari()} />
            </div>
            <button className="btn btn-secondary btn-sm" onClick={terapkanCari} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Muat
            </button>
            {(fBlok || fPetak || fDiam || fDari || fKe || fq || cari) && (
              <button className="btn btn-secondary btn-sm"
                onClick={() => { setFBlok(''); setFPetak(''); setFDiam(''); setFDari(''); setFKe(''); bersihkanCari() }}>
                Reset
              </button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr>
              <th>ID Batang</th><th>ID Barcode</th><th>No. Pohon</th><th>Jenis</th><th>Blok/Petak</th>
              <th>Kontraktor</th><th className="num">Vol (m³)</th><th>Tanggal Klaim</th><th>Keterangan</th>
              {canEdit && <th></th>}
            </tr></thead>
            <tbody>
              {list.length === 0 ? (
                <tr><td colSpan={canEdit?10:9} className="text-center py-8 text-[var(--c-text2)]">Belum ada kayu yang diklaim.</td></tr>
              ) : list.map(r => (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.id_kayu}</td>
                  <td className="font-mono text-xs text-[var(--c-text2)]">{r.id_barcode || '-'}</td>
                  <td className="num font-mono text-xs">{r.no_pohon ?? '-'}</td>
                  <td className="text-xs">{r.jenis || '-'}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="text-xs">{r.kontraktor || '-'}</td>
                  <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtVol(r.volume_m3) : '-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_klaim)}</td>
                  <td className="text-xs text-[var(--c-text2)]">{r.keterangan || '-'}</td>
                  {canEdit && (
                    <td><button aria-label="Hapus" title="Hapus" className="btn btn-secondary btn-sm px-2" onClick={() => batal(r)}><Trash2 size={13} /></button></td>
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
const FIELD_LABELS: Record<string, string> = {
  kode_blok: 'Blok RKT', id_petak: 'Petak', tanggal: 'Tanggal',
  luas_ha: 'Luas (ha)', jumlah_pohon: 'Jml. Pohon', volume_m3: 'Volume (m³)',
  keterangan: 'Keterangan', no_bap: 'No. BAP', kode_kontraktor: 'Kontraktor',
}
const AKSI_STYLE: Record<string, Rec> = {
  INSERT: { label: 'Dibuat',     bg: 'var(--t-hijau-bg2)', color: 'var(--t-hijau-tx2)', border: 'var(--t-hijau-garis)' },
  UPDATE: { label: 'Diperbarui', bg: 'var(--t-biru-bg2)', color: 'var(--t-biru-tx2)', border: 'var(--t-biru-garis)' },
  DELETE: { label: 'Dihapus',   bg: 'var(--t-merah-bg2)', color: 'var(--t-merah-tx)', border: 'var(--t-merah-garis)' },
}

function HistoryEntry({ log }: { log: any }) {
  const [open, setOpen] = useState(false)
  const st = AKSI_STYLE[log.aksi] || AKSI_STYLE.UPDATE
  const ts = log.created_at
    ? fmtTglJam(log.created_at)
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
    <div className="rounded border" style={{ borderColor: st.border, background:`color-mix(in srgb, ${st.bg} 40%, transparent)` }}>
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
              <span className="font-mono line-through" style={{ color: 'var(--c-danger)' }}>{String(c.lama)}</span>
              <span className="text-center" style={{ color: 'var(--c-text2)' }}>→</span>
              <span className="font-mono font-bold" style={{ color: 'var(--c-success)' }}>{String(c.baru)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function HistoryModal({ rec, onClose }: { rec: Rec; onClose: (...args: any[]) => any }) {
  const [logs,    setLogs]    = useState<Rec[]>([])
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
            <Spinner size={28} className="ld-tengah" />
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
function FormModal({ rec, kontraktorList, onClose, onSaved }: { rec: Rec | null; kontraktorList: Rec[]; onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any }) {
  const isEdit = !!rec
  const [saving, setSaving] = useState(false)
  const [petakOpt, setPetakOpt] = useState<Rec[]>([])
  const [rencana, setRencana] = useState<Rec | null>(null)
  const [cekRencana, setCekRencana] = useState(false)

  // Hanya kolom di bawah ini yang diketik operator. Blok, luas, dan volume
  // mengikuti Rencana Operasional petak yang dipilih.
  const [form, setForm] = useState({
    id_petak:        rec?.id_petak        || '',
    tanggal_tebang:  rec?.tanggal_tebang  ? rec.tanggal_tebang.slice(0, 10) : '',
    jumlah_tebangan: rec?.jumlah_tebangan ?? '',
    tanggal:         rec?.tanggal         ? rec.tanggal.slice(0, 10) : tglLokal(),
    jumlah_pohon:    rec?.jumlah_pohon    ?? '',
    no_bap:          rec?.no_bap          || '',
    kode_kontraktor: rec?.kode_kontraktor || '',
    keterangan:      rec?.keterangan      || '',
  })
  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }))

  // daftar petak untuk saran pengetikan
  useEffect(() => {
    api.get('/penarikan/petak-rencana')
      .then(({ data }) => setPetakOpt(data?.rows || []))
      .catch(() => setPetakOpt([]))
  }, [])

  // Rencana Operasional dicari ulang setiap petak berubah (ditunda sejenak
  // supaya tidak memanggil server tiap ketukan huruf).
  useEffect(() => {
    const p = (form.id_petak || '').trim()
    if (!p) { setRencana(null); return }
    setCekRencana(true)
    const t = setTimeout(() => {
      api.get('/penarikan/rencana-petak', { params: { petak: p } })
        .then(({ data }) => {
          setRencana(data?.ada ? data : null)
          // kontraktor ikut rencana bila operator belum memilih sendiri
          if (data?.ada && data.kode_kontraktor && !form.kode_kontraktor) {
            set('kode_kontraktor', data.kode_kontraktor)
          }
        })
        .catch(() => setRencana(null))
        .finally(() => setCekRencana(false))
    }, 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.id_petak])

  const handleSave = async () => {
    if (!form.id_petak.trim()) return toast.error('Petak wajib diisi')
    if (!form.tanggal)         return toast.error('Tanggal penarikan wajib diisi')
    setSaving(true)
    try {
      const data = { ...form, id_petak: form.id_petak.trim().toUpperCase() }
      if (isEdit) {
        await api.put(`/penarikan/${rec.id}`, data)
        toast.success('Data diperbarui')
      } else {
        await api.post('/penarikan', data)
        toast.success('Data disimpan')
      }
      onSaved()
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Gagal menyimpan')
    } finally {
      setSaving(false)
    }
  }

  const lbl = "text-xs text-[var(--c-text2)] block mb-1"
  const wajib = <span className="text-red-400">*</span>

  return (
    <Modal open onClose={onClose} title={isEdit ? 'Edit Penarikan Kayu' : 'Tambah Penarikan Kayu'}>
      <div className="space-y-3 p-4">
        {/* Petak */}
        <div>
          <label className={lbl}>Petak {wajib}</label>
          <input className="input text-sm w-full" list="daftar-petak-penarikan"
            placeholder="Ketik atau pilih petak, mis. AAB43A"
            value={form.id_petak}
            onChange={e => set('id_petak', e.target.value.toUpperCase())} />
          <datalist id="daftar-petak-penarikan">
            {petakOpt.map((p, i) => <option key={i} value={p.petak}>{p.kode_blok}</option>)}
          </datalist>
        </div>

        {/* Data dari Rencana Operasional */}
        <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
          <div className="text-xs font-bold mb-1.5" style={{ color:'var(--c-text2)' }}>
            Dari Rencana Operasional
            {cekRencana && <RefreshCw size={11} className="animate-spin inline ml-2" />}
          </div>
          {rencana ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              <div>Blok<br/><b style={{ color:'var(--c-text)' }}>{rencana.kode_blok}</b></div>
              <div>Luas<br/><b style={{ color:'var(--c-text)' }}>{rencana.luas_ha != null ? `${fmtN2(rencana.luas_ha)} ha` : '-'}</b></div>
              <div>Rencana Pohon<br/><b style={{ color:'var(--c-text)' }}>{rencana.pohon ?? '-'}</b></div>
              <div>Rencana Volume<br/><b style={{ color:'var(--c-text)' }}>{rencana.volume_m3 != null ? `${fmtN2(rencana.volume_m3)} m³` : '-'}</b></div>
            </div>
          ) : (
            <div className="text-xs" style={{ color: form.id_petak ? 'var(--t-oranye-tx2)' : 'var(--c-text3)' }}>
              {form.id_petak
                ? 'Petak ini belum ada di Rencana Operasional. Isi dulu lewat Master Data → Rencana Operasional agar blok, luas, dan volume terisi sendiri.'
                : 'Pilih petak lebih dulu.'}
            </div>
          )}
        </div>

        {/* Tebangan */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Tanggal Tebang</label>
            <input type="date" className="input text-sm w-full"
              value={form.tanggal_tebang} onChange={e => set('tanggal_tebang', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Tebangan (pohon)</label>
            <input type="number" min="0" className="input text-sm w-full"
              value={form.jumlah_tebangan} onChange={e => set('jumlah_tebangan', e.target.value)} />
          </div>
        </div>

        {/* Penarikan */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Tanggal Penarikan {wajib}</label>
            <input type="date" className="input text-sm w-full"
              value={form.tanggal} onChange={e => set('tanggal', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>Penarikan (pohon)</label>
            <input type="number" min="0" className="input text-sm w-full"
              value={form.jumlah_pohon} onChange={e => set('jumlah_pohon', e.target.value)} />
          </div>
        </div>

        {/* Dokumen & pelaksana */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={lbl}>No. BAP</label>
            <input className="input text-sm w-full"
              value={form.no_bap} onChange={e => set('no_bap', e.target.value)} />
          </div>
          <div>
            <label className={lbl}>
              Kontraktor
              {rencana?.kode_kontraktor && (
                <span style={{ marginLeft:6, fontSize:11, color:'var(--c-text3)' }}>
                  (rencana: {rencana.nama_kontraktor || rencana.kode_kontraktor})
                </span>
              )}
            </label>
            <select className="input text-sm w-full"
              value={form.kode_kontraktor} onChange={e => set('kode_kontraktor', e.target.value)}>
              <option value="">- Pilih Kontraktor -</option>
              {(kontraktorList || []).filter((k: Rec) => k.status === 'Aktif').map((k: Rec) => (
                <option key={k.kode_kontraktor} value={k.kode_kontraktor}>
                  {k.nama_kontraktor}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={lbl}>Keterangan</label>
          <textarea className="input text-sm w-full" rows={2}
            value={form.keterangan} onChange={e => set('keterangan', e.target.value)} />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={saving}>Batal</button>
          <button className="btn btn-primary btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

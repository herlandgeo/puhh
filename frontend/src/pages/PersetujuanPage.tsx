/**
 * Rute `/persetujuan` — antrean & riwayat alur persetujuan input (backend `persetujuan.rs`).
 *  - **Perlu tindakan**: pengajuan yang menunggu saya tinjau / setujui (peninjau & penyetuju diatur
 *    superadmin di Master → Alur Persetujuan).
 *  - **Pengajuan saya**: input saya yang ditahan, beserta statusnya (bisa dibatalkan selama terbuka).
 *  - **Riwayat**: semua pengajuan modul yang saya tangani + milik saya, lengkap dengan jejak
 *    siapa mengajukan, meninjau, dan memutus.
 * Pengajuan dari plugin aplikasi (modul `plugin`, mis. Data Ukur) ikut tampil di Riwayat & Pengajuan
 * saya; rincian & tindakannya ada di menu Plugin → Review pengajuan (klik baris membuka halaman itu).
 */
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ModalReview } from './plugin/PluginLauncher'
import { ClipboardCheck, Inbox, History, RefreshCw, CheckCircle2, XCircle, Eye, Ban, Send, Blocks, FileUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import Spinner, { Modal } from '../components/Spinner'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'
import DaftarLangkah from '../components/DaftarLangkah'
import { useConfirm } from '../components/ConfirmModal'
import { useStatusHalaman } from '../components/BarStatus'
import { fmtTglSlashJam, fmtInt, fmtNum, fmtRp, fmtTgl, fmtVol } from '../utils/fmt'
import KpiStrip, { type ItemKpi } from '../components/KpiStrip'
import { NAMA_MODUL, STATUS_PERSETUJUAN } from '../config/persetujuan'
import type { Rec } from '../types/data'

interface BarisPersetujuan {
  id: number; modul: string; ringkasan: string; metode: string; jalur: string; berkas?: string | null
  status: string; diajukan_oleh?: number; diajukan_nama?: string; diajukan_pada: string
  ditinjau_nama?: string | null; ditinjau_pada?: string | null; diputus_nama?: string | null; diputus_pada?: string | null
  catatan?: string | null; hasil_status?: number | null
}

type Tab = 'tugas' | 'saya' | 'riwayat'
const TABS: [Tab, string, LucideIcon][] = [
  ['tugas', 'Perlu tindakan', Inbox], ['saya', 'Pengajuan saya', Send], ['riwayat', 'Riwayat', History],
]

export const BadgeStatus = ({ s }: { s: string }) => {
  const [k, l] = STATUS_PERSETUJUAN[s] || ['badge-gray', s]
  return <span className={`badge ${k}`}>{l}</span>
}

export default function PersetujuanPage() {
  const [sp, setSp] = useSearchParams()
  const [bukaPlugin, setBukaPlugin] = useState<number | null>(null)
  const tab =(['tugas', 'saya', 'riwayat'].includes(sp.get('tab') || '') ? sp.get('tab') : 'tugas') as Tab
  const buka = Number(sp.get('id')) || null
  const [status, setStatus] = useState('')
  const [modul, setModul] = useState('')
  const [cari, setCari] = useState('')
  const [rows, setRows] = useState<BarisPersetujuan[]>([])
  const [memuat, setMemuat] = useState(true)
  const [peran, setPeran] = useState<{ superadmin: boolean; tinjau: string[]; setuju: string[]; aktif: string[] } | null>(null)

  const atur = (t: Tab, id?: number | null) => {
    const p: Record<string, string> = {}
    if (t !== 'tugas') p.tab = t
    if (id) p.id = String(id)
    setSp(p, { replace: true })
  }

  const muat = useCallback(() => {
    setMemuat(true)
    api.get<{ data: BarisPersetujuan[] }>('/persetujuan', { params: { lingkup: tab, status, modul, cari }, silent: true })
      .then(r => setRows(r.data.data))
      .catch(e => tampilGalat(e, 'Gagal memuat'))
      .finally(() => setMemuat(false))
  }, [tab, status, modul, cari])
  useEffect(() => { muat() }, [muat])
  useEffect(() => { api.get('/persetujuan/peran', { silent: true }).then(r => setPeran(r.data)).catch(() => {}) }, [])

  useStatusHalaman(`Persetujuan · ${rows.length} pengajuan`, [rows.length])

  const kolom: (Kolom<BarisPersetujuan> | false)[] = [
    { kunci: 'id', label: 'No.', lebar: 60, num: true },
    { kunci: 'status', label: 'Status', lebar: 100, render: r => <BadgeStatus s={r.status} /> },
    { kunci: 'modul', label: 'Modul', lebar: 130, format: v => NAMA_MODUL[v] || v },
    { kunci: 'ringkasan', label: 'Isi pengajuan', lebar: 380 },
    { kunci: 'diajukan_nama', label: 'Diajukan oleh', lebar: 140 },
    { kunci: 'diajukan_pada', label: 'Diajukan', lebar: 130, format: v => fmtTglSlashJam(v) },
    { kunci: 'ditinjau_nama', label: 'Ditinjau oleh', lebar: 130 },
    { kunci: 'diputus_nama', label: 'Diputus oleh', lebar: 130 },
    { kunci: 'diputus_pada', label: 'Diputus', lebar: 130, format: v => v ? fmtTglSlashJam(v) : '' },
    { kunci: 'catatan', label: 'Catatan', lebar: 220 },
  ]

  const bisaPlugin = !!peran && (peran.superadmin || peran.tinjau.includes('plugin') || peran.setuju.includes('plugin'))

  return (
    <div className="p-3 space-y-3 page-enter">
      <div className="flex gap-1 border-b items-end" style={{ borderColor: 'var(--c-border)' }}>
        {TABS.map(([k, l, Ikon]) => (
          <button key={k} onClick={() => atur(k)}
            className="px-3 py-1.5 text-xs flex items-center gap-1 -mb-px border-b-2 transition-colors"
            style={{ borderColor: tab === k ? 'var(--c-accent)' : 'transparent', color: tab === k ? 'var(--c-text)' : 'var(--c-text2)', fontWeight: tab === k ? 600 : 400 }}>
            <Ikon size={13} /> {l}
          </button>
        ))}
        <div className="flex-1" />
        {bisaPlugin && (
          <Link to="/plugin?tab=review" className="text-xs flex items-center gap-1 pb-1.5" style={{ color: 'var(--c-accent)' }}>
            <Blocks size={13} /> Pengajuan dari plugin
          </Link>
        )}
      </div>

      {peran && peran.aktif.length === 0 && (
        <div className="card p-2 text-xs" style={{ color: 'var(--c-text2)' }}>
          Belum ada modul yang memakai alur persetujuan. Superadmin mengaturnya di Master Data → Alur Persetujuan.
        </div>
      )}

      <div className="bf flex flex-wrap gap-2 items-center">
        <select className="input text-xs w-auto" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">Semua status</option>
          <option value="terbuka">Terbuka (menunggu/ditinjau/gagal)</option>
          <option value="selesai">Selesai</option>
          {Object.entries(STATUS_PERSETUJUAN).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="input text-xs w-auto" value={modul} onChange={e => setModul(e.target.value)}>
          <option value="">Semua modul</option>
          {Object.entries(NAMA_MODUL).filter(([k]) => k !== 'plugin').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <input className="input text-xs w-56" placeholder="Cari isi / pengaju / nomor" value={cari} onChange={e => setCari(e.target.value)} />
        <button className="btn btn-secondary btn-sm" onClick={muat}><RefreshCw size={13} /> Muat ulang</button>
      </div>

      <TabelAtribut<BarisPersetujuan>
        judul={TABS.find(t => t[0] === tab)?.[1]}
        kolom={kolom} baris={rows} memuat={memuat}
        kosong={tab !== 'tugas' ? 'Belum ada data'
          : peran && !peran.superadmin && peran.tinjau.length === 0 && peran.setuju.length === 0
            ? 'Akun Anda belum ditetapkan sebagai peninjau atau penyetuju modul mana pun, jadi tidak ada tugas. Superadmin mengaturnya di Master Data → Alur Persetujuan.'
            : 'Tidak ada pengajuan yang menunggu tindakan Anda'}
        onKlikGanda={r => r.modul === 'plugin' ? setBukaPlugin(r.id) : atur(tab, r.id)}
        alatTambahan={<span className="text-[11px]" style={{ color: 'var(--c-text3)' }}>Klik ganda baris untuk membuka rincian</span>}
      />

      {buka && <ModalPersetujuan id={buka} onClose={() => atur(tab)} onBerubah={() => { atur(tab); muat() }} />}
      {bukaPlugin !== null && <ModalReview id={bukaPlugin} onClose={() => setBukaPlugin(null)} onBerubah={() => { setBukaPlugin(null); muat() }} />}
    </div>
  )
}

const TAHAP = [
  { kunci: 'diajukan', label: 'Diajukan' },
  { kunci: 'ditinjau', label: 'Ditinjau', ket: 'peninjau' },
  { kunci: 'disetujui', label: 'Disetujui', ket: 'masuk data' },
]

function aktifTahap(status: string, perluTinjau: boolean): number {
  if (status === 'disetujui') return 3
  if (status === 'ditinjau' || status === 'gagal') return 2
  if (status === 'menunggu') return 1
  return perluTinjau ? 1 : 1
}

const LABEL_AKSI: Record<string, string> = {
  diajukan: 'Diajukan', ditinjau: 'Ditinjau', disetujui: 'Disetujui & dimasukkan', ditolak: 'Ditolak',
  dibatalkan: 'Dibatalkan pengaju', gagal: 'Disetujui, tetapi gagal dimasukkan',
}

const LABEL_KOLOM: Record<string, string> = {
  nama_customer: 'Nama Pembeli', kode_customer: 'Kode Pembeli', id_customer: 'ID Pembeli', alamat: 'Alamat', email: 'Email',
  telepon: 'Telepon', npwp: 'NPWP', kontak: 'Kontak', no_po_kontrak: 'No. PO/Kontrak', no_po: 'No. PO/Kontrak',
  tgl_mulai: 'Tanggal Mulai', tgl_berakhir: 'Tanggal Berakhir', status: 'Status', keterangan: 'Keterangan',
  kode_blok: 'Blok', nama_blok: 'Nama Blok', blok: 'Rincian per Blok',
  harga_meranti_rp: 'Harga Kel. Meranti (Rp.)', harga_rc_rp: 'Harga Kel. Rimba Campuran (Rp.)', harga_ki_rp: 'Harga Kel. Kayu Indah (Rp.)',
  volume_meranti_m3: 'Volume Kel. Meranti (m³)', volume_rc_m3: 'Volume Kel. Rimba Campuran (m³)', volume_ki_m3: 'Volume Kel. Kayu Indah (m³)',
  volume_stapel_meranti_m3: 'Volume Stapel Meranti (m³)', volume_stapel_rc_m3: 'Volume Stapel Rimba Campuran (m³)',
  volume_m3: 'Volume (m³)', total_volume_m3: 'Total Volume (m³)',
}
/** Nama kolom data → judul baku; kolom yang belum dikenal dirapikan dari namanya (harga_x_rp → Harga X (Rp.)). */
function labelKolom(k: string): string {
  if (LABEL_KOLOM[k]) return LABEL_KOLOM[k]
  const satuan = k.endsWith('_rp') ? ' (Rp.)' : k.endsWith('_m3') ? ' (m³)' : ''
  const kata = k.replace(/_(rp|m3)$/, '').split('_').filter(Boolean)
    .map(w => ({ tgl: 'Tanggal', no: 'No.', id: 'ID', rc: 'Rimba Campuran', ki: 'Kayu Indah' } as Record<string, string>)[w] ?? w[0].toUpperCase() + w.slice(1))
  return kata.join(' ') + satuan
}

/** Isi badan JSON: objek → tabel kunci/nilai; daftar objek → tabel baris. */
function IsiData({ data }: { data: unknown }) {
  if (data == null) return <div style={{ color: 'var(--c-text3)' }}>Tanpa isi</div>
  const teks = (v: unknown) => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  const daftar = Array.isArray(data) ? data
    : Object.values(data as Rec).find(v => Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') as Rec[] | undefined
  const kepala = Array.isArray(data) ? null : Object.entries(data as Rec).filter(([, v]) => !(Array.isArray(v) && v.length > 0 && typeof v[0] === 'object'))
  const kolom = daftar ? [...new Set(daftar.slice(0, 200).flatMap(r => typeof r === 'object' && r ? Object.keys(r) : []))] : []
  return (
    <div className="space-y-2">
      {kepala && kepala.length > 0 && (
        <table className="tbl"><tbody>
          {kepala.map(([k, v]) => <tr key={k}><td style={{ width: 240 }}>{labelKolom(k)}</td><td>{teks(v)}</td></tr>)}
        </tbody></table>
      )}
      {daftar && (
        <div className="max-h-72 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
          <table className="tbl">
            <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
              <tr><th>#</th>{kolom.map(k => <th key={k}>{labelKolom(k)}</th>)}</tr>
            </thead>
            <tbody>{daftar.slice(0, 500).map((r, i) => (
              <tr key={i}><td>{i + 1}</td>{kolom.map(k => <td key={k}>{teks((r as Rec)?.[k])}</td>)}</tr>
            ))}</tbody>
          </table>
          {daftar.length > 500 && <div className="p-1 text-[11px]">… {daftar.length - 500} baris lagi</div>}
        </div>
      )}
    </div>
  )
}

/** Pratinjau isi berkas Excel/CSV yang ditahan (backend `pratinjau_berkas`): judul kolom + baris teks. */
function IsiBerkas({ isi, cek, statusP, hasil }: { isi: { judul: string[]; baris: string[][]; total: number }; cek?: Rec | null; statusP?: string; hasil?: Rec | null }) {
  // status per baris dari telaah unggah Pengukuran (`?uji=1`): baris Excel = urutan + 2 (judul di baris 1)
  const galat = new Map<number, string>((cek?.detail_error || []).map((e: Rec) => [Number(e.baris), (e.error || []).join('; ')]))
  const sudahAda = new Set<string>(cek?.id_sudah_ada || [])
  const kolId = isi.judul.findIndex(h => /^id\s*batang$/i.test(h.trim()))
  const masuk = statusP === 'disetujui'
  // berkas ditolak utuh (mis. tak cocok LHC): baris bergalat ditandai, sisanya tidak diproses
  const perBaris = !!cek && (!cek.galat || galat.size > 0)
  const status = (i: number, r: string[]): [string, string, string?] => {
    const g = galat.get(i + 2)
    if (g) return ['badge-red', 'Galat', g]
    if (kolId >= 0 && sudahAda.has(r[kolId])) return ['badge-amber', 'Sudah ada']
    if (cek?.galat) return ['', 'Tidak diproses']
    return masuk ? ['badge-teal', 'Masuk Pengukuran'] : ['badge-blue', 'Lolos periksa']
  }
  return (
    <div className="space-y-1">
      {cek && !cek.galat && (
        <div className="font-semibold" style={{ color: cek.gagal || sudahAda.size ? 'var(--t-merah-tx)' : 'var(--t-hijau-tx2)' }}>
          {fmtInt(cek.valid)} baris lolos periksa{cek.gagal ? ` · ${fmtInt(cek.gagal)} galat` : ''}{sudahAda.size ? ` · ${fmtInt(sudahAda.size)} ID sudah ada di Pengukuran` : ''}
        </div>
      )}
      {cek?.galat && <div style={{ color: 'var(--t-merah-tx)' }}>Berkas tidak lolos periksa{galat.size ? ` (${fmtInt(galat.size)} baris bergalat)` : ''}: {typeof cek.galat === 'string' ? cek.galat : JSON.stringify(cek.galat)}</div>}
      {masuk && hasil?.pesan && <div className="font-semibold" style={{ color: 'var(--t-hijau-tx2)' }}>{hasil.pesan}</div>}
      <div style={{ color: 'var(--c-text2)' }}>
        {isi.total} baris{isi.total > isi.baris.length ? ` — ${isi.baris.length} pertama ditampilkan` : ''}
      </div>
      <div className="max-h-72 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
        <table className="tbl">
          <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
            <tr><th>#</th>{perBaris && <th>Status</th>}{isi.judul.map((h, i) => <th key={i}>{h}</th>)}</tr>
          </thead>
          <tbody>{isi.baris.map((r, i) => {
            const [kelas, label, ket] = perBaris ? status(i, r) : ['', '']
            return (
              <tr key={i}><td>{i + 1}</td>
                {perBaris && <td title={ket}><span className={`badge whitespace-nowrap ${kelas}`}>{label}</span>{ket && <div style={{ color: 'var(--t-merah-tx)', maxWidth: 260 }}>{ket}</div>}</td>}
                {r.map((v, j) => <td key={j}>{v}</td>)}</tr>
            )
          })}</tbody>
        </table>
      </div>
    </div>
  )
}

const WARNA_STATUS: Record<string, string> = { baru: 'badge-teal', ubah: 'badge-blue', sama: '', hapus: '' }
const tarifTeks = (t: Rec | null | undefined) => !t ? '—'
  : `PSDH ${fmtRp(t.psdh_rp)} · DR ${t.dr_mata_uang === 'USD' ? `US$ ${fmtNum(t.dr_nilai, 2)}${t.kurs_usd ? ` × ${fmtRp(t.kurs_usd)}` : ''}` : fmtRp(t.dr_nilai)}`

/** Telaah tarif PSDH/DR (backend `?uji=1`, tanpa tulis): angka yang dicocokkan dengan dokumen LHP lapangan. */
function TelaahTarif({ t }: { t: Rec }) {
  if (t.galat) return <div className="p-2 rounded" style={{ background: 'var(--c-surface2)', color: 'var(--t-merah-tx)' }}>
    Pemeriksaan gagal: {typeof t.galat === 'string' ? t.galat : JSON.stringify(t.galat)}</div>
  const r: Rec = t.ringkas || {}
  const baris: Rec[] = t.baris || []
  const galat: Rec[] = t.errors || []
  const bayar: Rec[] = t.bayar || []
  const kpi: ItemKpi[] = [
    { label: 'No. LHP', nilai: fmtInt(r.lhp), sub: r.tanggal_lhp ? fmtTgl(r.tanggal_lhp) : undefined },
    { label: 'Batang', nilai: fmtInt(r.batang), sub: r.lhp_batang != null ? `isi LHP ${fmtInt(r.lhp_batang)}` : undefined },
    { label: 'Volume (m³)', nilai: fmtVol(r.volume_m3), sub: r.lhp_volume_m3 != null ? `isi LHP ${fmtVol(r.lhp_volume_m3)}` : undefined },
    { label: 'Estimasi PSDH', nilai: fmtRp(r.estimasi_psdh), sub: r.estimasi_psdh_lama != null ? `sebelumnya ${fmtRp(r.estimasi_psdh_lama)}` : undefined },
    { label: 'Estimasi DR', nilai: fmtRp(r.estimasi_dr), sub: r.estimasi_dr_lama != null ? `sebelumnya ${fmtRp(r.estimasi_dr_lama)}` : undefined },
    { label: 'Total PSDH + DR', nilai: fmtRp(Number(r.estimasi_psdh || 0) + Number(r.estimasi_dr || 0)) },
    { label: 'Baris', nilai: `${fmtInt(r.baru)} baru · ${fmtInt(r.ubah)} ubah`,
      sub: `${fmtInt(r.sama)} sama${r.dihapus ? ` · ${fmtInt(r.dihapus)} dihapus` : ''}${r.dilewati ? ` · ${fmtInt(r.dilewati)} dilewati` : ''}${galat.length ? ` · ${galat.length} galat` : ''}` },
  ]
  return (
    <div className="space-y-2">
      <KpiStrip items={kpi} />
      {galat.length > 0 && (
        <div className="p-2 rounded space-y-0.5" style={{ background: 'var(--c-surface2)', color: 'var(--t-merah-tx)' }}>
          <b>{galat.length} baris bermasalah — bila disetujui, tidak ada yang disimpan:</b>
          {galat.slice(0, 50).map((g, i) => <div key={i}>Baris {g.row ?? '-'} · {g.no_lhp} {g.jenis}: {g.error}</div>)}
        </div>
      )}
      <div className="max-h-80 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
        <table className="tbl">
          <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
            <tr><th>#</th><th>No. LHP</th><th>Jenis</th><th>Sortimen</th><th className="num">Batang</th><th className="num">Volume (m³)</th>
              <th>Tarif diajukan</th><th>Tarif sebelumnya</th><th className="num">Estimasi PSDH</th><th className="num">Estimasi DR</th>
              <th className="num">Jumlah</th><th>Status</th></tr>
          </thead>
          <tbody>
            {baris.map((b, i) => (
              <tr key={i}>
                <td>{i + 1}</td><td>{b.no_lhp}</td><td>{b.jenis}</td><td>{b.sortimen}</td>
                <td className="num">{fmtInt(b.batang)}</td><td className="num">{fmtVol(b.volume_m3)}</td>
                <td>{b.status === 'hapus' ? 'dihapus' : tarifTeks(b)}</td><td>{tarifTeks(b.lama)}</td>
                <td className="num">{fmtRp(b.estimasi_psdh)}</td><td className="num">{fmtRp(b.estimasi_dr)}</td>
                <td className="num">{fmtRp(Number(b.estimasi_psdh || 0) + Number(b.estimasi_dr || 0))}</td>
                <td><span className={`badge ${WARNA_STATUS[b.status] || ''}`}>{b.status}</span></td>
              </tr>
            ))}
            {baris.length === 0 && <tr><td colSpan={12}>Belum ada data</td></tr>}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td colSpan={4}>Total</td><td className="num">{fmtInt(r.batang)}</td><td className="num">{fmtVol(r.volume_m3)}</td>
              <td colSpan={2} /><td className="num">{fmtRp(r.estimasi_psdh)}</td><td className="num">{fmtRp(r.estimasi_dr)}</td>
              <td className="num">{fmtRp(Number(r.estimasi_psdh || 0) + Number(r.estimasi_dr || 0))}</td><td />
            </tr>
          </tfoot>
        </table>
      </div>
      {bayar.length > 0 && (
        <table className="tbl">
          <thead><tr><th>No. LHP</th><th>NTPN PSDH</th><th>Tanggal bayar PSDH</th><th>NTPN DR</th><th>Tanggal bayar DR</th><th>Status</th></tr></thead>
          <tbody>{bayar.map((b, i) => (
            <tr key={i}><td>{b.no_lhp}</td><td>{b.baru?.ntpn_psdh || '—'}</td><td>{b.baru?.tanggal_psdh ? fmtTgl(b.baru.tanggal_psdh) : '—'}</td>
              <td>{b.baru?.ntpn_dr || '—'}</td><td>{b.baru?.tanggal_dr ? fmtTgl(b.baru.tanggal_dr) : '—'}</td><td>{b.status}</td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  )
}

function ModalPersetujuan({ id, onClose, onBerubah }: { id: number; onClose: () => void; onBerubah: () => void }) {
  const [d, setD] = useState<Rec | null>(null)
  const [catatan, setCatatan] = useState('')
  const [sibuk, setSibuk] = useState('')
  const konfirmasi = useConfirm()
  const muat = useCallback(() => {
    api.get(`/persetujuan/${id}`).then(r => setD(r.data)).catch(() => onClose())
  }, [id, onClose])
  useEffect(() => { muat() }, [muat])

  const aksi = async (jenis: 'tinjau' | 'setujui' | 'tolak' | 'batal') => {
    if (jenis === 'setujui' && !await konfirmasi({ title: 'Setujui pengajuan?', message: 'Data akan dimasukkan sekarang atas nama pengaju.', confirmText: 'Setujui' })) return
    if (jenis === 'batal' && !await konfirmasi({ title: 'Batalkan pengajuan?', message: 'Pengajuan ini tidak akan diproses.', confirmText: 'Batalkan', variant: 'danger' })) return
    setSibuk(jenis)
    try {
      // pemutaran ulang data besar bisa lama: batas 60 dtk bawaan memberi kesan "gagal" padahal tetap masuk
      await api.post(`/persetujuan/${id}/${jenis}`, { catatan }, { timeout: 300000 })
      toast.success({ tinjau: 'Ditandai sudah ditinjau', setujui: 'Disetujui — data sudah masuk', tolak: 'Pengajuan ditolak', batal: 'Pengajuan dibatalkan' }[jenis])
      onBerubah()
    } catch {
      // baca ulang status sebenarnya (jawaban bisa terputus walau server sudah menyetujui)
      muat()
    } finally { setSibuk('') }
  }

  const p: Rec | undefined = d?.data
  const riwayat: Rec[] = p?.riwayat || []
  return (
    <Modal open onClose={onClose} title={p ? `Pengajuan No. ${p.id} — ${NAMA_MODUL[p.modul] || p.modul}` : 'Pengajuan'} width="max-w-5xl">
      {!p ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <div className="space-y-3 text-xs">
          <DaftarLangkah langkah={d!.perlu_tinjau ? TAHAP : TAHAP.filter(t => t.kunci !== 'ditinjau')}
            aktif={d!.perlu_tinjau ? aktifTahap(p.status, true) : Math.min(aktifTahap(p.status, false), p.status === 'disetujui' ? 2 : 1)}
            gagal={['ditolak', 'gagal', 'dibatalkan'].includes(p.status)} labelGagal={STATUS_PERSETUJUAN[p.status]?.[1]} />
          <div className="flex flex-wrap gap-2 items-center">
            <BadgeStatus s={p.status} />
            <b>{p.ringkasan}</b>
          </div>
          <div style={{ color: 'var(--c-text2)' }}>
            {p.berkas && <span className="inline-flex items-center gap-1"><FileUp size={12} /> {p.berkas}{p.ukuran ? ` (${Math.max(1, Math.round(p.ukuran / 1024))} KB)` : ''}</span>}
          </div>

          {d!.telaah && !d!.telaah.uji && !(d!.telaah.galat && p.jalur?.startsWith('/api/pengukuran')) && (
            <div>
              <div className="font-semibold mb-1">Review tarif PSDH/DR {['menunggu', 'ditinjau', 'gagal'].includes(p.status) ? '(dihitung dari data LHP saat ini, belum disimpan)' : '(keadaan saat diputus)'}</div>
              <TelaahTarif t={d!.telaah} />
            </div>
          )}

          <div>
            <div className="font-semibold mb-1">Isi data yang diajukan</div>
            {p.badan_json != null ? <IsiData data={p.badan_json} />
              : d!.isi_berkas ? <IsiBerkas isi={d!.isi_berkas} cek={p.jalur?.startsWith('/api/pengukuran') ? d!.telaah : null} statusP={p.status} hasil={p.hasil} />
              : p.berkas ? <div>
                  Unggahan berkas <b>{p.berkas}</b> — {p.status === 'disetujui' ? 'isi berkasnya tidak tersimpan (diajukan sebelum fitur rincian ada).' : 'isinya diproses saat disetujui (aturan unggah biasa berlaku).'}
                  {p.status === 'disetujui' && p.hasil?.pesan && <div className="font-semibold mt-1" style={{ color: 'var(--t-hijau-tx2)' }}>{p.hasil.pesan}</div>}
                </div>
              : <div style={{ color: 'var(--c-text3)' }}>Tanpa isi (mis. permintaan hapus)</div>}
          </div>

          <div>
            <div className="font-semibold mb-1">Riwayat</div>
            <ol className="space-y-1">
              {riwayat.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span style={{ color: 'var(--c-text3)', minWidth: 120 }}>{fmtTglSlashJam(r.waktu)}</span>
                  <span><b>{LABEL_AKSI[r.aksi] || r.aksi}</b> oleh {r.oleh || '-'}{r.catatan ? ` — ${r.catatan}` : ''}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* jawaban mentah server tidak ditampilkan: hanya pesan galat saat gagal dimasukkan */}
          {p.status === 'gagal' && p.hasil != null && (
            <div className="border rounded p-2" style={{ borderColor: 'var(--c-danger)' }}>
              <div className="font-semibold">Gagal dimasukkan</div>
              <div className="break-all">{p.hasil.error || p.hasil.message || p.hasil.pesan || 'Server menolak data ini.'}</div>
            </div>
          )}

          {(d!.boleh_tinjau || d!.boleh_setuju || d!.boleh_tolak || d!.boleh_batal) && (
            <div className="space-y-2 border-t pt-2" style={{ borderColor: 'var(--c-border)' }}>
              <input className="input text-xs w-full" value={catatan} onChange={e => setCatatan(e.target.value)}
                placeholder="Catatan (wajib untuk menolak)" />
              <div className="flex gap-2 flex-wrap">
                {d!.boleh_tinjau && (
                  <button className="btn btn-secondary" disabled={!!sibuk} onClick={() => aksi('tinjau')}>
                    {sibuk === 'tinjau' ? <Spinner size={13} /> : <ClipboardCheck size={13} />} Tandai sudah ditinjau
                  </button>
                )}
                {d!.boleh_setuju && (
                  <button className="btn btn-primary" disabled={!!sibuk} onClick={() => aksi('setujui')}>
                    {sibuk === 'setujui' ? <Spinner size={13} /> : <CheckCircle2 size={13} />} {p.status === 'gagal' ? 'Coba masukkan lagi' : 'Setujui & masukkan'}
                  </button>
                )}
                {d!.boleh_tolak && (
                  <button className="btn btn-secondary" disabled={!!sibuk || !catatan.trim()} onClick={() => aksi('tolak')}
                    title={!catatan.trim() ? 'Tulis alasan penolakan dulu' : ''}>
                    <XCircle size={13} /> Tolak
                  </button>
                )}
                {d!.boleh_batal && (
                  <button className="btn btn-secondary" disabled={!!sibuk} onClick={() => aksi('batal')}>
                    <Ban size={13} /> Batalkan pengajuan saya
                  </button>
                )}
              </div>
              {d!.milik_sendiri && !d!.boleh_setuju && (d!.boleh_tinjau === false) && (
                <div style={{ color: 'var(--c-text3)' }}>Pengajuan Anda sendiri ditinjau & disetujui orang lain.</div>
              )}
            </div>
          )}
          {!(d!.boleh_tinjau || d!.boleh_setuju || d!.boleh_tolak || d!.boleh_batal) && ['menunggu', 'ditinjau'].includes(p.status) && (
            <div className="flex items-center gap-1" style={{ color: 'var(--c-text3)' }}><Eye size={12} /> Menunggu {p.status === 'menunggu' && d!.perlu_tinjau ? 'peninjau' : 'penyetuju'}.</div>
          )}
        </div>
      )}
    </Modal>
  )
}

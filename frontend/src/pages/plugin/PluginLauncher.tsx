/**
 * Rute `/plugin`: satu tempat untuk semua urusan plugin aplikasi.
 *  - **Plugin saya** — plugin yang boleh dipakai user ini. Daftar dibaca dari salinan di perangkat
 *    bila server tidak terjangkau (plugin otomatis dipasang ke perangkat saat online).
 *  - **Review pengajuan** (superadmin) — Periksa → Setujui (masuk tabel tujuan) / Tolak.
 *  - **Kelola plugin** (superadmin) — tambah dari berkas .puhhplugin, perbarui, copot, izin user
 *    (dulu di Pengaturan → Plugin Aplikasi).
 * Backend: plugin_app.rs (daftar, pasang) & plugin_host.rs (`/api/plugin-pengajuan*`).
 */
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Blocks, ClipboardCheck, CheckCircle2, XCircle, Eye, RefreshCw, WifiOff, Settings2, HardDriveDownload, Undo2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import Spinner, { Modal } from '../../components/Spinner'
import { useConfirm } from '../../components/ConfirmModal'
import { useAuth } from '../../hooks/useAuth'
import DaftarLangkah from '../../components/DaftarLangkah'
import PengaturanPluginApp from '../../components/PengaturanPluginApp'
import { fmtVol, fmtNum, fmtTglSlashJam } from '../../utils/fmt'
import type { Rec } from '../../types/data'

// ── tahap proses pengajuan ───────────────────────────────────

const TAHAP = [
  { kunci: 'draf', label: 'Draf', ket: 'di perangkat' },
  { kunci: 'diajukan', label: 'Diajukan', ket: 'menunggu review' },
  { kunci: 'ditinjau', label: 'Direview', ket: 'peninjau' },
  { kunci: 'disetujui', label: 'Disetujui', ket: 'masuk tujuan' },
]

export function BarProses({ status, ringkas }: { status: string; ringkas?: boolean }) {
  const ditolak = status === 'ditolak'
  // ditolak = gagal pada tahap keputusan (4); disetujui = semua selesai
  const aktif = ditolak ? 3 : status === 'disetujui' ? TAHAP.length : Math.max(0, TAHAP.findIndex(t => t.kunci === status))
  return <DaftarLangkah langkah={TAHAP} aktif={aktif} gagal={ditolak} labelGagal="Ditolak" ringkas={ringkas} />
}

const LABEL_STATUS: Record<string, [string, string]> = {
  diajukan: ['badge-blue', 'Diajukan'], ditinjau: ['badge-amber', 'Direview'],
  disetujui: ['badge-green', 'Disetujui'], ditolak: ['badge-red', 'Ditolak'],
}
const BadgeStatus = ({ s }: { s: string }) => {
  const [k, l] = LABEL_STATUS[s] || ['badge-gray', s]
  return <span className={`badge ${k}`}>{l}</span>
}

// ── halaman ──────────────────────────────────────────────────

interface PluginRingkas {
  id: string; nama: string; versi: string; deskripsi?: string; pembuat?: string; ikon?: string | null; boleh: boolean
  di_perangkat?: boolean
}

type Tab = 'saya' | 'review' | 'kelola'
const TABS: [Tab, string, LucideIcon][] = [
  ['saya', 'Plugin saya', Blocks], ['review', 'Review pengajuan', ClipboardCheck], ['kelola', 'Kelola plugin', Settings2],
]

export default function PluginLauncher() {
  const { hasRole } = useAuth()
  const sa = hasRole('superadmin')
  // peninjau/penyetuju pengajuan plugin (Master → Alur Persetujuan) juga boleh membuka Review
  const [reviewer, setReviewer] = useState(false)
  useEffect(() => {
    if (sa) return
    api.get('/persetujuan/peran', { silent: true })
      .then(r => setReviewer(r.data.tinjau.includes('plugin') || r.data.setuju.includes('plugin'))).catch(() => {})
  }, [sa])
  const [sp, setSp] = useSearchParams()
  const minta = sp.get('tab')
  const tab: Tab = (sa && minta === 'kelola') ? 'kelola' : ((sa || reviewer) && minta === 'review') ? 'review' : 'saya'
  const pilihTab = (t: Tab) => setSp(t === 'saya' ? {} : { tab: t }, { replace: true })
  const tabs = TABS.filter(([k]) => sa || k !== 'kelola')
  return (
    <div className="p-3 space-y-3">
      {(sa || reviewer) && (
        <div className="flex gap-1 border-b" style={{ borderColor: 'var(--c-border)' }}>
          {tabs.map(([k, l, Ikon]) => (
            <button key={k} onClick={() => pilihTab(k)}
              className="px-3 py-1.5 text-xs flex items-center gap-1 -mb-px border-b-2 transition-colors"
              style={{ borderColor: tab === k ? 'var(--c-accent)' : 'transparent', color: tab === k ? 'var(--c-text)' : 'var(--c-text2)', fontWeight: tab === k ? 600 : 400 }}>
              <Ikon size={13} /> {l}
            </button>
          ))}
        </div>
      )}
      {tab === 'saya' && <PluginSaya />}
      {tab === 'review' && <ReviewPengajuan />}
      {tab === 'kelola' && <PengaturanPluginApp />}
    </div>
  )
}

function PluginSaya() {
  const [daftar, setDaftar] = useState<PluginRingkas[] | null>(null)
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    api.get<{ plugins: PluginRingkas[]; offline?: boolean }>('/plugin-app', { silent: true })
      .then(r => { setDaftar(r.data.plugins); setOffline(!!r.data.offline) })
      .catch(() => { setDaftar([]); setOffline(true) })
  }, [])
  const milik = (daftar || []).filter(p => p.boleh)
  return (
    <div>
      <h2 className="font-semibold text-sm mb-2 flex items-center gap-1"><Blocks size={15} /> Plugin saya
        {offline && <span className="badge badge-amber ml-1 inline-flex items-center gap-1"><WifiOff size={11} /> Offline — dari perangkat ini</span>}
      </h2>
      {!daftar ? <Spinner /> : milik.length === 0
        ? <div className="card p-3 text-xs" style={{ color: 'var(--c-text2)' }}>
            {offline ? 'Server tidak terjangkau dan belum ada plugin yang terpasang di perangkat ini. Buka halaman ini sekali saat online supaya plugin terpasang ke perangkat.'
              : 'Belum ada plugin yang diizinkan untuk Anda.'}
          </div>
        : (
          <div className="flex flex-wrap gap-3">
            {milik.map(p => (
              <Link key={p.id} to={`/plugin/${p.id}`} title={p.deskripsi || p.nama}
                className="card p-3 hover:shadow-md flex flex-col items-center text-center gap-1.5" style={{ width: 168 }}>
                {p.ikon
                  ? <img src={p.ikon} alt="" style={{ width: 56, height: 56, objectFit: 'contain' }} />
                  : <div className="flex items-center justify-center rounded-xl" style={{ width: 56, height: 56, background: 'var(--c-surface2)' }}>
                      <Blocks size={28} style={{ color: 'var(--c-accent)' }} /></div>}
                <div className="font-semibold text-xs leading-tight">{p.nama}</div>
                <div className="text-[11px]" style={{ color: 'var(--c-text2)' }}>v{p.versi}{p.pembuat ? ` · ${p.pembuat}` : ''}</div>
                {p.deskripsi && <div className="text-[11px] leading-snug line-clamp-2" style={{ color: 'var(--c-text2)' }}>{p.deskripsi}</div>}
                {p.di_perangkat === false
                  ? <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--c-text3)' }}><HardDriveDownload size={11} /> Sedang dipasang ke perangkat…</div>
                  : <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--c-success)' }}><CheckCircle2 size={11} /> Terpasang di perangkat · bisa offline</div>}
              </Link>
            ))}
          </div>
        )}
    </div>
  )
}

// ── review superadmin ────────────────────────────────────────

function ReviewPengajuan() {
  const [rows, setRows] = useState<Rec[] | null>(null)
  // semua (yang terbuka tetap di atas): dulu bawaan 'terbuka' sehingga layar tampak kosong bila tak ada yang menunggu
  const [filter, setFilter] = useState('')
  const [buka, setBuka] = useState<number | null>(null)
  const muat = useCallback(() => {
    setRows(null)
    api.get('/plugin-pengajuan', { params: { status: filter }, silent: true })
      .then(r => setRows(r.data.pengajuan)).catch(e => { tampilGalat(e, 'Gagal memuat'); setRows([]) })
  }, [filter])
  useEffect(() => { muat() }, [muat])
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-sm flex items-center gap-1"><ClipboardCheck size={15} /> Review pengajuan dari plugin</h2>
        <select className="input text-xs w-auto" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="terbuka">Menunggu keputusan</option>
          <option value="">Semua</option>
          <option value="disetujui">Disetujui</option>
          <option value="ditolak">Ditolak</option>
        </select>
        <button className="btn btn-secondary btn-sm" onClick={muat}><RefreshCw size={13} /> Muat ulang</button>
      </div>
      {!rows ? <Spinner /> : rows.length === 0
        ? <div className="card p-3 text-xs" style={{ color: 'var(--c-text2)' }}>Belum ada data</div>
        : rows.map(p => (
          <div key={p.id} className="card p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <b className="font-mono">{p.no_pengajuan}</b>
              <BadgeStatus s={p.status} />
              <span>{p.plugin_nama || p.plugin_id} → {p.tujuan}</span>
              <span>{fmtNum(p.jumlah, 0)} baris · {fmtVol(p.volume)} m³</span>
              <span style={{ color: 'var(--c-text2)' }}>oleh {p.diajukan_nama || '-'} · {fmtTglSlashJam(p.diajukan_pada)}</span>
              <div className="flex-1" />
              <button className="btn btn-secondary btn-sm" onClick={() => setBuka(p.id)}>
                {['diajukan', 'ditinjau'].includes(p.status) ? <><ClipboardCheck size={13} /> Review</> : <><Eye size={13} /> Rincian</>}
              </button>
            </div>
            <BarProses status={p.status} ringkas />
            <RiwayatPengajuan p={p} />
            {p.catatan && <div className="text-xs" style={{ color: 'var(--c-danger, var(--c-danger))' }}>Catatan: {p.catatan}</div>}
            {p.hasil_pesan && <div className="text-xs" style={{ color: 'var(--c-text2)' }}>{p.hasil_pesan}</div>}
          </div>
        ))}
      {buka !== null && <ModalReview id={buka} onClose={() => setBuka(null)} onBerubah={() => { setBuka(null); muat() }} />}
    </div>
  )
}

/** Jejak siapa mengajukan, memeriksa, dan memutus sebuah pengajuan plugin. */
function RiwayatPengajuan({ p }: { p: Rec }) {
  const langkah: [string, string | null | undefined, string | null | undefined][] = [
    ['Diajukan', p.diajukan_nama, p.diajukan_pada],
    ['Diperiksa', p.ditinjau_nama, p.ditinjau_pada],
    [p.status === 'ditolak' ? 'Ditolak' : 'Disetujui', p.diputus_nama, p.diputus_pada],
  ]
  return (
    <div className="text-[11px] flex flex-wrap gap-x-4 gap-y-0.5" style={{ color: 'var(--c-text2)' }}>
      {langkah.filter(([, , w]) => !!w).map(([l, n, w]) => (
        <span key={l}><b>{l}</b> {n ? `oleh ${n}` : ''} · {fmtTglSlashJam(w)}</span>
      ))}
    </div>
  )
}

/** Status pemakaian pohon dari basis data (backend `cek_pemakaian`). */
function StatusPohon({ c }: { c?: Rec }) {
  if (!c) return null
  const rinci = [...(c.pengukuran || []).map((x: string) => `Pengukuran: ${x}`), ...(c.lhp || []).map((x: string) => `LHP: ${x}`)].join('\n')
  const [kls, teks] = c.status === 'bentrok'
    ? ['badge-red', c.barcode_sama ? 'Barcode sudah ada' : 'No. batang sudah ada']
    : c.status === 'lhp' ? ['badge-amber', `Pohon sudah di LHP (${c.lhp.length})`]
    : c.status === 'pengukuran' ? ['badge-amber', `Pohon sudah diukur (${c.pengukuran.length})`]
    : ['badge-green', 'Belum digunakan']
  return <span className="inline-flex gap-1">
    <span className={`badge ${kls} whitespace-nowrap`} title={rinci || 'Belum ada di Pengukuran maupun LHP'}>{teks}</span>
    {c.jenis_salah && <span className="badge badge-red whitespace-nowrap"
      title="Jenis harus persis sama dengan Master > Jenis Kayu (huruf besar/kecil)">
      {c.jenis_saran ? `Jenis → ${c.jenis_saran}` : 'Jenis tak ada di master'}</span>}
  </span>
}

const JUDUL_KOLOM: Record<string, string> = {
  id_batang: 'ID Batang', tanggal_pengukuran: 'Tanggal', blok_rkt: 'Blok', petak: 'Petak', kode_tpn: 'TPn', jenis: 'Jenis',
  id_barcode: 'ID Barcode', no_pohon: 'Pohon', panjang: 'P (m)', diameter_pangkal: 'D pangkal', diameter_ujung: 'D ujung',
  diameter_rata: 'D rata', volume: 'Volume (m³)', keterangan: 'Ket.', kontraktor: 'Kontraktor', gr: 'Gr', pct_gr: '% Gr', vol_gr: 'Vol Gr',
}

export function ModalReview({ id, onClose, onBerubah }: { id: number; onClose: () => void; onBerubah: () => void }) {
  const [d, setD] = useState<Rec | null>(null)
  const [periksa, setPeriksa] = useState<Rec | null>(null)
  const [catatan, setCatatan] = useState('')
  const [sibuk, setSibuk] = useState('')
  const konfirmasi = useConfirm()
  const { user } = useAuth()
  const muat = useCallback(() => {
    api.get(`/plugin-pengajuan/${id}`).then(r => setD(r.data)).catch(() => onClose())
  }, [id, onClose])
  useEffect(() => { muat() }, [muat])

  const status = d?.pengajuan?.status as string | undefined
  const terbuka = status === 'diajukan' || status === 'ditinjau'
  const kolom: string[] = (d?.kolom || []).filter((k: string) => (d?.baris || []).some((b: Rec) => b[k] !== undefined && b[k] !== ''))

  const jalankanPeriksa = async () => {
    setSibuk('periksa')
    try { const { data } = await api.post(`/plugin-pengajuan/${id}/periksa`); setPeriksa(data.periksa); muat() }
    catch (e) { tampilGalat(e, 'Gagal memeriksa') }
    finally { setSibuk('') }
  }
  const setujui = async () => {
    if (!await konfirmasi({ title: 'Setujui pengajuan?', message: `${d?.pengajuan?.jumlah} baris akan ditulis ke ${d?.pengajuan?.tujuan}.`, confirmText: 'Setujui' })) return
    setSibuk('setujui')
    try { const { data } = await api.post(`/plugin-pengajuan/${id}/setujui`); toast.success(data.hasil?.pesan || 'Disetujui'); onBerubah() }
    catch (e) { tampilGalat(e, 'Gagal menyetujui'); if (e.response?.data?.periksa) setPeriksa(e.response.data.periksa) }
    finally { setSibuk('') }
  }
  const tolak = async () => {
    setSibuk('tolak')
    try { await api.post(`/plugin-pengajuan/${id}/tolak`, { catatan }); toast.success('Pengajuan ditolak'); onBerubah() }
    catch (e) { tampilGalat(e, 'Gagal menolak') }
    finally { setSibuk('') }
  }
  const kembalikan = async () => {
    if (!await konfirmasi({ title: 'Kembalikan ke draf?', variant: 'danger', confirmText: 'Kembalikan',
      message: `${d?.pengajuan?.jumlah} batang dari pengajuan ini akan DIHAPUS dari Pengukuran dan kembali menjadi draf di plugin pengaju. Pengaju memperbaiki lalu mengajukan ulang untuk review & persetujuan.` })) return
    setSibuk('kembalikan')
    try { const { data } = await api.post(`/plugin-pengajuan/${id}/kembalikan`, { catatan }); toast.success(data.pesan || 'Dikembalikan ke draf'); onBerubah() }
    catch (e) { tampilGalat(e, 'Gagal mengembalikan') }
    finally { setSibuk('') }
  }
  const lolos = periksa?.ok === true
  const galatPeriksa: Rec[] = periksa?.detail_error || []

  return (
    <Modal open onClose={onClose} title={d ? `Pengajuan ${d.pengajuan.no_pengajuan} — ${d.pengajuan.plugin_nama || d.pengajuan.plugin_id}` : 'Pengajuan'} width="max-w-6xl">
      {!d ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <div className="space-y-3 text-xs">
          <BarProses status={status || ''} />
          <div className="text-[11px]" style={{ color: 'var(--c-text2)' }}>
            Tujuan <b>{d.pengajuan.tujuan}</b> · {fmtNum(Number(d.pengajuan.jumlah) || 0, 0)} baris · {fmtVol(Number(d.pengajuan.volume) || 0)} m³
          </div>
          <RiwayatPengajuan p={d.pengajuan} />
          {d.pengajuan.catatan && (
            <div className="text-xs p-2 rounded" style={{ color: 'var(--c-danger, var(--c-danger))', background: 'var(--c-surface2)' }}>
              <b>Catatan:</b> {d.pengajuan.catatan}
            </div>
          )}
          {d.pengajuan.hasil?.pesan && <div className="text-xs" style={{ color: 'var(--c-text2)' }}>{d.pengajuan.hasil.pesan}</div>}
          {terbuka && (() => {
            const cek: Rec[] = d.cek || []
            const n = (s: string) => cek.filter(c => c.status === s).length
            return (
              <div className="flex gap-2 flex-wrap items-center">
                <span>Kesesuaian dengan data saat ini:</span>
                <span className="badge badge-green">{n('belum')} belum digunakan</span>
                {n('pengukuran') > 0 && <span className="badge badge-amber">{n('pengukuran')} pohon sudah diukur (potongan lain?)</span>}
                {n('lhp') > 0 && <span className="badge badge-amber">{n('lhp')} pohon sudah di LHP</span>}
                {n('bentrok') > 0 && <span className="badge badge-red">{n('bentrok')} bentrok — tidak bisa masuk</span>}
                {cek.some(c => c.jenis_salah) && <span className="badge badge-red">
                  {cek.filter(c => c.jenis_salah).length} jenis tidak sesuai master — tidak bisa masuk</span>}
              </div>
            )
          })()}
          <div className="max-h-80 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
            <table className="tbl">
              <thead className="sticky top-0" style={{ background: 'var(--c-surface2)' }}>
                <tr><th>#</th><th>{terbuka ? 'Status pohon (saat ini)' : 'Status'}</th>{kolom.map(k => <th key={k}>{JUDUL_KOLOM[k] || k}</th>)}</tr>
              </thead>
              <tbody>{(d.baris as Rec[]).map((b, i) => (
                <tr key={i}><td>{i + 1}</td><td>{terbuka ? <StatusPohon c={d.cek?.[i]} />
                  : status === 'disetujui' ? <span className="badge badge-green whitespace-nowrap">Masuk Pengukuran</span>
                  : <span className="badge whitespace-nowrap">{status === 'ditolak' ? 'Tidak dimasukkan' : status}</span>}</td>
                  {kolom.map(k => <td key={k} className={k === 'id_barcode' ? 'font-mono' : ''}>{String(b[k] ?? '')}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
          {periksa && (
            <div className="border rounded p-2 space-y-1" style={{ borderColor: lolos ? 'var(--c-success, #16a34a)' : 'var(--c-danger, #dc2626)' }}>
              <div className="font-semibold flex items-center gap-1">
                {lolos ? <><CheckCircle2 size={14} /> Lolos pemeriksaan: {periksa.valid} baris siap masuk</>
                  : <><XCircle size={14} /> Belum lolos: {periksa.error || `${periksa.gagal ?? 0} baris bermasalah`}</>}
              </div>
              {periksa.id_sudah_ada?.length > 0 && <div>ID sudah ada di tujuan: {periksa.id_sudah_ada.join(', ')}</div>}
              {galatPeriksa.map((g, i) => <div key={i}>{g.id_batang}: {[].concat(g.error).join('; ')}</div>)}
              {periksa.tip && <div style={{ color: 'var(--c-text2)' }}>{periksa.tip}</div>}
            </div>
          )}
          {terbuka && d?.boleh_tindak !== false && (
            <div className="space-y-2 border-t border-[var(--c-border)] pt-2">
              <div className="flex gap-2 flex-wrap">
                <button className="btn btn-secondary" onClick={jalankanPeriksa} disabled={!!sibuk}>
                  {sibuk === 'periksa' ? <Spinner size={13} /> : <ClipboardCheck size={13} />} Periksa (review)
                </button>
                <button className="btn btn-primary" onClick={setujui} disabled={!!sibuk || status !== 'ditinjau' || !lolos}
                  title={status !== 'ditinjau' || !lolos ? 'Jalankan Periksa dulu dan pastikan lolos' : ''}>
                  {sibuk === 'setujui' ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Setujui &amp; masukkan
                </button>
              </div>
              <div className="flex gap-2">
                <input className="input text-xs flex-1" value={catatan} onChange={e => setCatatan(e.target.value)} placeholder="Alasan penolakan (wajib untuk menolak)" />
                <button className="btn btn-secondary" onClick={tolak} disabled={!!sibuk || !catatan.trim()}><XCircle size={13} /> Tolak</button>
              </div>
            </div>
          )}
          {status === 'disetujui' && user?.role === 'superadmin' && (
            <div className="space-y-1 border-t border-[var(--c-border)] pt-2">
              <div style={{ color: 'var(--c-text2)' }}>Salah input? Kembalikan ke pengaju sebagai draf: batangnya dihapus dari Pengukuran, lalu pengajuan perbaikan direview & disetujui ulang.</div>
              <div className="flex gap-2">
                <input className="input text-xs flex-1" value={catatan} onChange={e => setCatatan(e.target.value)} placeholder="Alasan pengembalian (wajib)" />
                <button className="btn btn-secondary" onClick={kembalikan} disabled={!!sibuk || !catatan.trim()}>
                  {sibuk === 'kembalikan' ? <Spinner size={13} /> : <Undo2 size={13} />} Kembalikan ke draf
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

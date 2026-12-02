/**
 * Panel Asisten AI (hanya baca + membuat berkas unduhan Excel/CSV). Dibuka dari tombol ✦ di bar judul (Layout.tsx).
 *
 * Asisten menjawab pertanyaan tentang data lewat server (`POST /api/asisten/chat`): server yang
 * menjalankan kueri SELECT di transaksi READ ONLY, jadi asisten tidak bisa menambah, mengubah, atau
 * menghapus data maupun pengaturan. Plugin (dipasang superadmin di Pengaturan) menambah kueri siap
 * pakai, panduan, dan saran pertanyaan.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Sparkles, X, Send, RotateCcw, Lock, Database, ChevronDown, ChevronRight, Puzzle, FileSpreadsheet } from 'lucide-react'
import { unduhBerkas } from '../utils/preview'
import api from '../utils/api'
import Spinner from './Spinner'

type Langkah = { alat: string; alasan?: string | null; sql?: string | null; baris?: number | null; galat?: string | null }
type BerkasAI = { id: string; nama: string; ukuran: number; lembar: string[] }
type Pesan = { role: 'user' | 'assistant'; teks: string; langkah?: Langkah[]; berkas?: BerkasAI[]; galat?: boolean }
type Status = { aktif: boolean; siap: boolean; boleh: boolean; model: string; provider_nama?: string; plugins: { id: string; nama: string; saran: string[] }[] }

const KUNCI_SIMPAN = 'sipuhh_asisten_percakapan'
const SARAN_BAWAAN = [
  'Berapa stok batang aktif per kelompok jenis?',
  'Rekap penjualan bulan ini per pembeli (batang & volume)',
  'No. LHP mana yang tarif PSDH/DR-nya belum diisi?',
  'Buat berkas Excel daftar SKSHHK bulan ini beserta volumenya',
  'Bagaimana cara menambah data penjualan?',
]

// ── Markdown ringan (tanpa HTML mentah): paragraf, **tebal**, `kode`, daftar, tabel ──
function inline(t: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((b, i) =>
    b.startsWith('**') && b.endsWith('**') && b.length > 4 ? <b key={i}>{b.slice(2, -2)}</b>
      : b.startsWith('`') && b.endsWith('`') && b.length > 2
        ? <code key={i} className="font-mono text-[11px] px-1 rounded" style={{ background: 'var(--c-surface2)' }}>{b.slice(1, -1)}</code>
        : b)
}

function Markdown({ teks }: { teks: string }) {
  const baris = teks.replace(/\r/g, '').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < baris.length) {
    const b = baris[i]
    if (/^\s*\|.*\|\s*$/.test(b) && i + 1 < baris.length && /^\s*\|[\s:|-]+\|\s*$/.test(baris[i + 1])) {
      const sel = (x: string) => x.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
      const kepala = sel(b)
      const isi: string[][] = []
      i += 2
      while (i < baris.length && /^\s*\|.*\|\s*$/.test(baris[i])) isi.push(sel(baris[i++]))
      out.push(
        <div key={out.length} className="overflow-x-auto my-1">
          <table className="tbl text-[11px]">
            <thead><tr>{kepala.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr></thead>
            <tbody>{isi.map((r, k) => <tr key={k}>{r.map((c, j) =>
              <td key={j} className={/^[-\d.,\s%Rp()m³]+$/.test(c) ? 'num' : ''}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>)
      continue
    }
    if (/^\s*([-*•]|\d+\.)\s+/.test(b)) {
      const urut = /^\s*\d+\./.test(b)
      const item: string[] = []
      while (i < baris.length && /^\s*([-*•]|\d+\.)\s+/.test(baris[i])) item.push(baris[i++].replace(/^\s*([-*•]|\d+\.)\s+/, ''))
      const L = urut ? 'ol' : 'ul'
      out.push(<L key={out.length} className={`${urut ? 'list-decimal' : 'list-disc'} pl-5 my-1`}>{item.map((x, j) => <li key={j}>{inline(x)}</li>)}</L>)
      continue
    }
    if (/^#{1,4}\s/.test(b)) { out.push(<div key={out.length} className="font-semibold mt-2">{inline(b.replace(/^#+\s/, ''))}</div>); i++; continue }
    if (b.trim() === '') { i++; continue }
    out.push(<p key={out.length} className="my-1">{inline(b)}</p>)
    i++
  }
  return <div className="text-[12.5px] leading-relaxed">{out}</div>
}

function DaftarLangkah({ langkah }: { langkah: Langkah[] }) {
  const [buka, setBuka] = useState(false)
  if (!langkah.length) return null
  return (
    <div className="mt-1.5 text-[11px]" style={{ color: 'var(--c-text2)' }}>
      <button className="flex items-center gap-1" onClick={() => setBuka(b => !b)}>
        {buka ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Database size={11} /> {langkah.length} kueri hanya-baca dijalankan
      </button>
      {buka && langkah.map((l, i) => (
        <div key={i} className="mt-1 p-1.5 rounded" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
          <div><b>{l.alat}</b>{l.alasan ? ` — ${l.alasan}` : ''}
            {l.baris != null && <span> · {l.baris} baris</span>}
            {l.galat && <span className="text-red-500"> · gagal: {l.galat}</span>}</div>
          {l.sql && <pre className="font-mono whitespace-pre-wrap break-all mt-0.5" style={{ fontSize: 10.5 }}>{l.sql}</pre>}
        </div>
      ))}
    </div>
  )
}

export default function AsistenAI({ onClose, atas = 36 }: { onClose: () => void; atas?: number }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [pesan, setPesan] = useState<Pesan[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(KUNCI_SIMPAN) || '[]') } catch { return [] }
  })
  const [teks, setTeks] = useState('')
  const [sibuk, setSibuk] = useState(false)
  const bawah = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.get<Status>('/asisten/status', { silent: true }).then(r => setStatus(r.data))
      .catch(() => setStatus({ aktif: false, siap: false, boleh: false, model: '', plugins: [] }))
  }, [])
  useEffect(() => {
    try { sessionStorage.setItem(KUNCI_SIMPAN, JSON.stringify(pesan.slice(-40))) } catch { /* penyimpanan diblokir */ }
    bawah.current?.scrollIntoView({ block: 'end' })
  }, [pesan, sibuk])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  const kirim = async (isi?: string) => {
    const t = (isi ?? teks).trim()
    if (!t || sibuk) return
    const riwayat: Pesan[] = [...pesan, { role: 'user', teks: t }]
    setPesan(riwayat); setTeks(''); setSibuk(true)
    try {
      const { data } = await api.post('/asisten/chat',
        { pesan: riwayat.filter(p => !p.galat).map(p => ({ role: p.role, teks: p.teks })) }, { silent: true })
      const jawab = [data.jawaban, data.catatan ? `_${data.catatan}_` : ''].filter(Boolean).join('\n\n') || '(tidak ada jawaban)'
      setPesan(p => [...p, { role: 'assistant', teks: jawab, langkah: data.langkah || [], berkas: data.berkas || [] }])
    } catch (e) {
      setPesan(p => [...p, { role: 'assistant', teks: e.response?.data?.error || 'Gagal menghubungi asisten.', galat: true }])
    } finally { setSibuk(false) }
  }

  const saran = [...(status?.plugins || []).flatMap(p => p.saran), ...SARAN_BAWAAN].slice(0, 6)
  const siap = status?.siap && status?.boleh

  return (
    <div style={{ position: 'fixed', top: atas, right: 0, bottom: 24, width: 'min(440px, 100vw)', zIndex: 60,
                  background: 'var(--c-surface)', borderLeft: '1px solid var(--c-border)',
                  boxShadow: '-6px 0 18px rgba(0,0,0,.12)', display: 'flex', flexDirection: 'column' }}>
      <div className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid var(--c-border)' }}>
        <Sparkles size={16} style={{ color: 'var(--c-accent)' }} />
        <b className="text-sm">Asisten AI</b>
        <span className="badge badge-blue flex items-center gap-1" title="Asisten tidak dapat menambah, mengubah, atau menghapus data">
          <Lock size={10} /> Hanya baca · bisa ekspor
        </span>
        <div className="flex-1" />
        <button className="btn btn-secondary btn-sm p-1.5" title="Percakapan baru" onClick={() => setPesan([])} disabled={sibuk}>
          <RotateCcw size={13} />
        </button>
        <button className="btn btn-secondary btn-sm p-1.5" title="Tutup (Esc)" onClick={onClose}><X size={13} /></button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        {!status ? <div className="flex justify-center py-8"><Spinner /></div>
          : !status.boleh ? <div className="text-xs p-3" style={{ color: 'var(--c-text2)' }}>Akun Anda belum diberi akses Asisten AI.</div>
          : !status.siap ? (
            <div className="text-xs p-3 rounded" style={{ background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
              Asisten AI belum diaktifkan. Superadmin dapat mengisi kunci API dan memasang plugin di
              <b> Pengaturan → Asisten AI & Plugin</b>.
            </div>
          ) : pesan.length === 0 ? (
            <div className="text-xs space-y-2" style={{ color: 'var(--c-text2)' }}>
              <p>Tanyakan apa saja tentang data PUHH&amp;IN: stok, LHP, penjualan, PSDH/DR, stapel, dan lainnya.
                Asisten membaca data langsung dari basis data (hanya baca) dan menampilkan kueri yang dipakainya.</p>
              {status.plugins.length > 0 && (
                <div className="flex flex-wrap gap-1 items-center"><Puzzle size={12} /> Plugin aktif:
                  {status.plugins.map(p => <span key={p.id} className="badge badge-teal">{p.nama}</span>)}</div>
              )}
              <div className="flex flex-col gap-1 pt-1">
                {saran.map(s => (
                  <button key={s} className="text-left px-2 py-1.5 rounded text-[12px]"
                    style={{ border: '1px solid var(--c-border)', background: 'var(--c-surface2)', color: 'var(--c-text)' }}
                    onClick={() => kirim(s)}>{s}</button>
                ))}
              </div>
            </div>
          ) : pesan.map((p, i) => (
            <div key={i} className={p.role === 'user' ? 'flex justify-end' : ''}>
              <div className="rounded-md px-2.5 py-1.5" style={{
                maxWidth: p.role === 'user' ? '85%' : '100%',
                background: p.role === 'user' ? 'var(--c-accent)' : p.galat ? 'rgba(220,38,38,.08)' : 'var(--c-surface2)',
                color: p.role === 'user' ? '#fff' : p.galat ? 'var(--c-danger)' : 'var(--c-text)',
                border: p.role === 'user' ? 'none' : '1px solid var(--c-border)' }}>
                {p.role === 'user' ? <div className="text-[12.5px] whitespace-pre-wrap">{p.teks}</div> : <Markdown teks={p.teks} />}
                {!!p.berkas?.length && (
                  <div className="mt-2 flex flex-col gap-1">
                    {p.berkas.map(b => (
                      <button key={b.id} className="btn btn-secondary btn-sm justify-start text-left"
                        title={`${b.lembar.join(' · ')} — tersedia 1 jam`} onClick={() => unduhBerkas(`/asisten/berkas/${b.id}`)}>
                        <FileSpreadsheet size={13} /> Unduh {b.nama}
                        <span style={{ color: 'var(--c-text2)' }}>({Math.max(1, Math.round(b.ukuran / 1024))} KB)</span>
                      </button>
                    ))}
                  </div>
                )}
                {p.langkah && <DaftarLangkah langkah={p.langkah} />}
              </div>
            </div>
          ))}
        {sibuk && <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--c-text2)' }}><Spinner size={14} /> Membaca data…</div>}
        <div ref={bawah} />
      </div>

      <div className="p-2" style={{ borderTop: '1px solid var(--c-border)' }}>
        <div className="flex gap-1.5 items-end">
          <textarea className="input text-[12.5px] flex-1" rows={2} value={teks} disabled={!siap || sibuk}
            placeholder={siap ? 'Tulis pertanyaan… (Enter kirim, Shift+Enter baris baru)' : 'Asisten belum aktif'}
            style={{ resize: 'none' }}
            onChange={e => setTeks(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); kirim() } }} />
          <button className="btn btn-primary btn-sm" onClick={() => kirim()} disabled={!siap || sibuk || !teks.trim()} title="Kirim">
            <Send size={13} />
          </button>
        </div>
        <div className="text-[10px] mt-1" style={{ color: 'var(--c-text2)' }}>
          Jawaban AI bisa keliru — periksa angka penting di laporan resmi. {status?.model && <>Model: {status.provider_nama ? `${status.provider_nama} · ` : ''}{status.model}</>}
        </div>
      </div>
    </div>
  )
}

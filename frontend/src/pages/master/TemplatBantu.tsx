/**
 * Bantuan templat Word: unggah → periksa → pratinjau (data sungguhan) → simpan,
 * riwayat versi (unduh / pulihkan), dan unduhan "Daftar Penanda".
 * Endpoint: /template/files/<k>/periksa|pratinjau-uji|riwayat, /template/penanda/unduh (Rust).
 */
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle, Download, FileSearch, RefreshCw, RotateCcw, Save, Upload, X, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { fmtTglSlashJam } from '../../utils/fmt'
import { useConfirm } from '../../components/ConfirmModal'
import type { Rec } from '../../types/data'
import { usePopupTutup } from '../../hooks/usePopupTutup'

/** Templat Word yang diisi otomatis (bisa diperiksa & diuji). */
export const BISA_DIPERIKSA = ['bap/BAP_BASTK.docx', 'bap/BAP_BAPB.docx', 'rekap/Rekap_SKSHHK.docx']

interface Saran { nama: string; saran: string[] }
interface Laporan {
  ok: boolean
  konversi: { paragraphs: number; cells: number; loop_rows: number } | null
  dipakai: string[]
  tak_dikenal: Saran[]
  field_tak_dikenal: Saran[]
  penanda_tak_dikenal: { teks: string; saran: string[] }[]
  galat: { bagian: string; pesan: string; konteks: string }[]
}
interface Versi { id: string; waktu: string; oleh: string; ukuran_kb: number }
interface BaRingkas { id_ba?: string; nomor_ba?: string; perihal?: string }

const kode = (k: string) => k.replace('/', '__')

function Kerangka({ judul, onClose, children, lebar = 'max-w-6xl' }: { judul: string; onClose: () => void; children: React.ReactNode; lebar?: string }) {
  usePopupTutup(onClose)
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className={`relative card w-full ${lebar} shadow-2xl flex flex-col`} style={{ maxHeight: '92vh' }}>
        <div className="flex items-center gap-2 px-4 py-2" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <h3 className="font-semibold text-sm flex-1">{judul}</h3>
          <button onClick={onClose} className="btn btn-secondary btn-sm px-2" title="Tutup"><X size={13} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

function DaftarSaran({ judul, isi }: { judul: string; isi: { label: string; saran: string[] }[] }) {
  if (!isi.length) return null
  return (
    <div className="mb-3">
      <div className="text-xs font-semibold mb-1" style={{ color: 'var(--t-oranye-tx2)' }}>{judul}</div>
      <ul className="text-xs space-y-1">
        {isi.map(x => (
          <li key={x.label}>
            <code className="px-1 rounded" style={{ background: 'var(--t-kuning-bg3)' }}>{x.label}</code>
            {x.saran.length > 0
              ? <span style={{ color: 'var(--c-text2)' }}> → maksudnya {x.saran.map((s, i) => <span key={s}>{i ? ' / ' : ''}<code>{s}</code></span>)}?</span>
              : <span style={{ color: 'var(--c-text2)' }}> — tidak ada nama yang mirip</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function PanelLaporan({ lap }: { lap: Laporan }) {
  return (
    <div className="text-xs">
      <div className="flex items-center gap-2 mb-3 p-2 rounded"
        style={{ background: lap.ok ? 'var(--t-hijau-bg2)' : 'var(--t-merah-bg2)', color: lap.ok ? 'var(--t-hijau-tx2)' : 'var(--t-merah-tx)' }}>
        {lap.ok ? <CheckCircle size={16} /> : <XCircle size={16} />}
        <b>{lap.ok ? 'Templat siap dipakai' : 'Ada yang perlu diperbaiki'}</b>
      </div>
      {lap.konversi && (lap.konversi.paragraphs + lap.konversi.cells + lap.konversi.loop_rows > 0) && (
        <div className="mb-3" style={{ color: 'var(--c-text2)' }}>
          Penanda [ … ] dikonversi otomatis: {lap.konversi.paragraphs} paragraf, {lap.konversi.cells} sel tabel
          {lap.konversi.loop_rows > 0 && <>, {lap.konversi.loop_rows} baris tabel diulang per batang</>}.
        </div>
      )}
      {lap.galat.length > 0 && (
        <div className="mb-3">
          <div className="font-semibold mb-1" style={{ color: 'var(--t-merah-tx)' }}>Galat penulisan</div>
          {lap.galat.map((g, i) => (
            <div key={i} className="mb-1 p-2 rounded" style={{ background: 'var(--t-merah-bg)', border: '1px solid var(--t-merah-garis)' }}>
              <div><b>{g.bagian}:</b> {g.pesan}</div>
              {g.konteks && <div className="mt-1 font-mono" style={{ color: 'var(--c-text2)' }}>“{g.konteks}”</div>}
            </div>
          ))}
        </div>
      )}
      <DaftarSaran judul="Variabel tidak dikenal (akan kosong saat dicetak)"
        isi={lap.tak_dikenal.map(x => ({ label: `{{ ${x.nama} }}`, saran: x.saran }))} />
      <DaftarSaran judul="Kolom baris batang tidak dikenal"
        isi={lap.field_tak_dikenal.map(x => ({ label: x.nama, saran: x.saran }))} />
      <DaftarSaran judul="Penanda tidak dikenali (dibiarkan apa adanya)"
        isi={lap.penanda_tak_dikenal.map(x => ({ label: x.teks, saran: x.saran }))} />
      {lap.dipakai.length > 0 && (
        <div>
          <div className="font-semibold mb-1" style={{ color: 'var(--c-text2)' }}>Variabel dipakai ({lap.dipakai.length})</div>
          <div className="flex flex-wrap gap-1">
            {lap.dipakai.map(v => (
              <code key={v} className="px-1 rounded"
                style={{ background: lap.tak_dikenal.some(t => t.nama === v) ? 'var(--t-merah-bg2)' : 'var(--c-surface2)' }}>{v}</code>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Unggah (atau periksa berkas tersimpan) → laporan + pratinjau berdampingan → Simpan. */
export function UnggahPeriksaModal({ file, tersimpan, onClose, onSaved }: {
  file: Rec; tersimpan?: boolean; onClose: () => void; onSaved: () => void
}) {
  const bisaPeriksa = BISA_DIPERIKSA.includes(file.key)
  const rekap = file.key === 'rekap/Rekap_SKSHHK.docx'
  const [berkas, setBerkas] = useState<File | null>(null)
  const [lap, setLap] = useState<Laporan | null>(null)
  const [html, setHtml] = useState('')
  const [galatPratinjau, setGalatPratinjau] = useState('')
  const [proses, setProses] = useState(false)
  const [simpan, setSimpan] = useState(false)
  const [daftarBa, setDaftarBa] = useState<BaRingkas[]>([])
  const [sumberData, setSumberData] = useState('')
  const pilih = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (bisaPeriksa && !rekap) {
      api.get<BaRingkas[]>('/laporan/bap', { silent: true }).then(({ data }) => setDaftarBa((data || []).slice(0, 50))).catch(() => {})
    }
  }, [bisaPeriksa, rekap])

  const periksa = async (f: File | null) => {
    if (!bisaPeriksa) return
    setProses(true); setGalatPratinjau('')
    const bentuk = () => { const fd = new FormData(); if (f) fd.append('file', f); return fd }
    const q = sumberData ? `?${rekap ? 'no_skshhk' : 'no_ba'}=${encodeURIComponent(sumberData)}` : ''
    const k = kode(file.key)
    const [a, b] = await Promise.allSettled([
      api.post<Laporan>(`/template/files/${k}/periksa`, bentuk(), { silent: true }),
      api.post<string>(`/template/files/${k}/pratinjau-uji${q}`, bentuk(), { silent: true, responseType: 'text' }),
    ])
    if (a.status === 'fulfilled') setLap(a.value.data)
    else { setLap(null); toast.error(a.reason?.response?.data?.error || 'Pemeriksaan gagal') }
    if (b.status === 'fulfilled') setHtml(b.value.data)
    else {
      setHtml('')
      let m = b.reason?.response?.data
      try { m = JSON.parse(m).error } catch { /* teks biasa */ }
      setGalatPratinjau(typeof m === 'string' && m ? m : 'Pratinjau gagal dibuat')
    }
    setProses(false)
  }

  useEffect(() => { if (tersimpan) periksa(null) }, [tersimpan]) // eslint-disable-line react-hooks/exhaustive-deps

  const pilihBerkas = (f: File | undefined) => {
    if (!f) return
    const ext = f.name.split('.').pop()?.toLowerCase()
    if (ext !== file.tipe) { toast.error(`Ekstensi harus .${file.tipe}, Anda memilih .${ext}`); return }
    setBerkas(f)
    if (bisaPeriksa) periksa(f)
  }

  const simpanBerkas = async () => {
    if (!berkas) return
    setSimpan(true)
    try {
      const fd = new FormData(); fd.append('file', berkas)
      const { data } = await api.post(`/template/files/${kode(file.key)}/upload`, fd, { noSuccessToast: true })
      toast.success(data?.pesan || `Template '${file.label}' berhasil diperbarui`)
      onSaved(); onClose()
    } catch { /* toast dari api */ } finally { setSimpan(false) }
  }

  return (
    <Kerangka judul={`${tersimpan ? 'Periksa' : 'Unggah'} templat — ${file.label}`} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-xs" style={{ borderBottom: '1px solid var(--c-border)' }}>
        {!tersimpan && (
          <>
            <input ref={pilih} type="file" accept={`.${file.tipe}`} className="hidden"
              onChange={e => { pilihBerkas(e.target.files?.[0]); e.target.value = '' }} />
            <button className="btn btn-secondary btn-sm flex items-center gap-1" onClick={() => pilih.current?.click()}>
              <Upload size={13} /> {berkas ? 'Ganti berkas' : 'Pilih berkas'}
            </button>
            <span className="font-mono" style={{ color: 'var(--c-text2)' }}>{berkas?.name || 'belum ada berkas dipilih'}</span>
          </>
        )}
        {bisaPeriksa && (
          <div className="flex items-center gap-1 ml-auto">
            <span style={{ color: 'var(--c-text2)' }}>Contoh data:</span>
            {rekap ? (
              <input className="input" style={{ width: 170, height: 26 }} placeholder="No. SKSHHK (kosong = terbaru)"
                value={sumberData} onChange={e => setSumberData(e.target.value)} />
            ) : (
              <select className="input" style={{ width: 260, height: 26 }} value={sumberData} onChange={e => setSumberData(e.target.value)}>
                <option value="">BA terbaru</option>
                {daftarBa.map(b => <option key={b.id_ba} value={b.id_ba}>{b.nomor_ba || b.id_ba} — {b.perihal}</option>)}
              </select>
            )}
            <button className="btn btn-secondary btn-sm flex items-center gap-1" disabled={proses || (!berkas && !tersimpan)}
              onClick={() => periksa(berkas)}>
              {proses ? <RefreshCw size={13} className="animate-spin" /> : <FileSearch size={13} />} Periksa ulang
            </button>
          </div>
        )}
      </div>

      {!bisaPeriksa ? (
        <div className="p-4 text-xs" style={{ color: 'var(--c-text2)' }}>
          Templat ini tidak diisi variabel otomatis, jadi tidak perlu diperiksa. Pilih berkas lalu klik <b>Simpan</b>.
        </div>
      ) : !berkas && !tersimpan ? (
        <div className="p-6 text-sm text-center" style={{ color: 'var(--c-text2)' }}>
          Pilih berkas Word dari komputer. Sistem akan memeriksanya dan menampilkan hasil cetak dengan data sungguhan
          <b> sebelum</b> templat diganti.
          <div className="mt-3 text-xs">
            Tulis penanda dalam kurung siku, huruf & spasi bebas: <code>[Nama Pembeli]</code>, <code>[Tanggal]</code>,{' '}
            <code>[Volume Meranti 30-39]</code>. Baris tabel daftar batang: satu baris berisi <code>[B No]</code>,{' '}
            <code>[B Jenis]</code>, <code>[B Volume]</code> — diulang otomatis per batang.
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0" style={{ height: '70vh' }}>
          <div className="p-3 overflow-auto" style={{ width: 340, borderRight: '1px solid var(--c-border)' }}>
            {proses && !lap ? <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Memeriksa…</div>
              : lap ? <PanelLaporan lap={lap} /> : null}
          </div>
          <div className="flex-1 min-w-0 relative" style={{ background: 'var(--c-surface2)' }}>
            {proses && <div className="absolute top-2 right-3 text-xs flex items-center gap-1"><RefreshCw size={12} className="animate-spin" /> Membuat pratinjau…</div>}
            {galatPratinjau ? (
              <div className="p-4 text-xs flex items-start gap-2" style={{ color: 'var(--t-merah-tx)' }}>
                <AlertTriangle size={16} /> <span>{galatPratinjau}</span>
              </div>
            ) : html ? (
              <iframe title="Pratinjau templat" srcDoc={html} className="w-full h-full" style={{ border: 0 }} />
            ) : null}
          </div>
        </div>
      )}

      {!tersimpan && (
        <div className="flex items-center gap-2 px-4 py-2 justify-end" style={{ borderTop: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
          {lap && !lap.ok && <span className="text-xs mr-auto" style={{ color: 'var(--t-oranye-tx2)' }}>Masih ada catatan — tetap bisa disimpan, tapi periksa hasil cetaknya.</span>}
          <button className="btn btn-secondary btn-sm" onClick={onClose}>Batal</button>
          <button className="btn btn-primary btn-sm flex items-center gap-1" disabled={!berkas || simpan} onClick={simpanBerkas}>
            {simpan ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />} Simpan sebagai templat
          </button>
        </div>
      )}
    </Kerangka>
  )
}

/** Riwayat versi templat: unduh / kembalikan. */
export function RiwayatModal({ file, onClose, onRestored }: { file: Rec; onClose: () => void; onRestored: () => void }) {
  const confirmDialog = useConfirm()
  const [daftar, setDaftar] = useState<Versi[] | null>(null)
  const [kerja, setKerja] = useState<string | null>(null)
  const k = kode(file.key)

  const muat = () => api.get<Versi[]>(`/template/files/${k}/riwayat`, { silent: true }).then(({ data }) => setDaftar(data || [])).catch(() => setDaftar([]))
  useEffect(() => { muat() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const unduh = async (v: Versi) => {
    try {
      const res = await api.get(`/template/files/${k}/riwayat/${encodeURIComponent(v.id)}/download`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a'); a.href = url
      a.download = `${file.nama_file.replace(/\.\w+$/, '')} (versi ${v.id.split('__')[0]}).${file.tipe}`
      a.click(); URL.revokeObjectURL(url)
    } catch { /* toast dari api */ }
  }

  const pulihkan = async (v: Versi) => {
    if (!(await confirmDialog({
      title: 'Kembalikan versi ini?',
      message: `Templat '${file.label}' akan diganti dengan versi ${fmtTglSlashJam(v.waktu)}.\nVersi yang sekarang disimpan dulu ke riwayat, jadi bisa dikembalikan lagi.`,
      confirmText: 'Ya, Kembalikan',
      variant: 'warn',
    }))) return
    setKerja(v.id)
    try {
      const { data } = await api.post(`/template/files/${k}/riwayat/${encodeURIComponent(v.id)}/pulihkan`, {}, { noSuccessToast: true })
      toast.success(data?.pesan || 'Templat dikembalikan')
      onRestored(); muat()
    } catch { /* toast dari api */ } finally { setKerja(null) }
  }

  return (
    <Kerangka judul={`Riwayat versi — ${file.label}`} onClose={onClose} lebar="max-w-2xl">
      <div className="p-3 overflow-auto">
        <p className="text-xs mb-2" style={{ color: 'var(--c-text2)' }}>
          Setiap kali templat diganti (unggah, editor, buat ulang, konversi, kembalikan), versi sebelumnya disimpan di sini — 30 terakhir.
        </p>
        {daftar === null ? <div className="text-xs">Memuat…</div> : daftar.length === 0 ? (
          <div className="text-xs py-6 text-center" style={{ color: 'var(--c-text2)' }}>Belum ada data</div>
        ) : (
          <table className="tbl">
            <thead><tr><th>Waktu disimpan</th><th>Oleh</th><th className="num">Ukuran</th><th className="ctr">Aksi</th></tr></thead>
            <tbody>
              {daftar.map(v => (
                <tr key={v.id}>
                  <td className="text-xs">{v.waktu ? fmtTglSlashJam(v.waktu) : v.id}</td>
                  <td className="text-xs">{v.oleh || '-'}</td>
                  <td className="num text-xs">{v.ukuran_kb} KB</td>
                  <td className="ctr">
                    <div className="flex gap-1 justify-center">
                      <button className="btn btn-secondary btn-sm px-2" title="Unduh versi ini" onClick={() => unduh(v)}><Download size={13} /></button>
                      <button className="btn btn-sm px-2 flex items-center gap-1" style={{ background: 'var(--t-oranye-tx2)', color: '#fff', border: 'none', fontSize: 11 }}
                        disabled={kerja === v.id} onClick={() => pulihkan(v)} title="Jadikan templat aktif">
                        {kerja === v.id ? <RefreshCw size={12} className="animate-spin" /> : <RotateCcw size={12} />} Kembalikan
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Kerangka>
  )
}

/** Unduh "Daftar Penanda Templat.docx". */
export function TombolDaftarPenanda() {
  const [kerja, setKerja] = useState(false)
  const unduh = async () => {
    setKerja(true)
    try {
      const res = await api.get('/template/penanda/unduh', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a'); a.href = url; a.download = 'Daftar Penanda Templat.docx'; a.click()
      URL.revokeObjectURL(url)
    } catch { /* toast dari api */ } finally { setKerja(false) }
  }
  return (
    <button onClick={unduh} disabled={kerja} className="btn btn-secondary btn-sm flex items-center gap-1.5 px-3" style={{ fontSize: 12 }}
      title="Daftar semua penanda [ … ] yang bisa diketik di Word, beserta contoh isinya">
      {kerja ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />} Daftar Penanda (Word)
    </button>
  )
}


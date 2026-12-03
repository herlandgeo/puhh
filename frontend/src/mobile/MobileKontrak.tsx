import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import api from '../utils/api'
import { metaGet, metaSet } from './store'
import { fmtVol, fmtInt, fmtTgl } from '../utils/fmt'

/** Satu baris /customer/po-alerts (realisasi PO aktif per kelompok Meranti/RC). */
interface Kontrak {
  id: number
  nama_customer: string
  no_po_kontrak: string
  /** blok khusus perpanjangan (kuota sendiri); null = PO induk */
  blok?: string | null
  tgl_mulai?: string | null
  tgl_berakhir: string | null
  hari_tersisa: number | null
  volume_kontrak_meranti: number | null
  volume_kontrak_rc: number | null
  volume_terjual_meranti: number
  volume_terjual_rc: number
}

const KUNCI = 'kontrak_cache'
const AMBANG = 85          // % terpakai yang dianggap hampir habis (sama dengan peringatan PO desktop)
const HARI_DEKAT = 14      // hari tersisa yang dianggap hampir berakhir
type Saring = 'semua' | 'hampir' | 'berakhir'

const pct = (jual: number, kontrak: number | null) => (kontrak ? (jual / kontrak) * 100 : 0)
const pctMaks = (k: Kontrak) => Math.max(pct(k.volume_terjual_meranti, k.volume_kontrak_meranti), pct(k.volume_terjual_rc, k.volume_kontrak_rc))

/** Menu Kontrak: realisasi PO/Kontrak aktif (terjual vs kuota) supaya termonitor dari HP. */
export default function MobileKontrak({ online }: { online: boolean }) {
  const [isi, setIsi] = useState<Kontrak[] | null>(null)
  const [waktu, setWaktu] = useState('')
  const [galat, setGalat] = useState(false)
  const [saring, setSaring] = useState<Saring>('semua')
  const [q, setQ] = useState('')

  const ambil = useCallback(async () => {
    try {
      // semua=1: termasuk PO yang sudah penuh; pct=0 & days besar: backend lama yang belum mengenal `semua` tetap mengirim semua PO.
      const r = await api.get<{ alerts: Kontrak[] }>('/customer/po-alerts', { params: { semua: 1, pct: 0, days: 100000 }, silent: true, timeout: 20000 })
      const ts = new Date().toISOString()
      setIsi(r.data.alerts || []); setWaktu(ts); setGalat(false)
      metaSet(KUNCI, { isi: r.data.alerts || [], ts }).catch(() => {})
    } catch { setGalat(true) }
  }, [])

  useEffect(() => {
    metaGet(KUNCI).then((c: { isi: Kontrak[]; ts: string } | null) => {
      if (c) { setIsi(v => v || c.isi); setWaktu(w => w || c.ts) }
    }).catch(() => {})
  }, [])
  useEffect(() => { if (online) ambil() }, [online, ambil])

  const tampil = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return (isi || [])
      .filter(k => saring === 'semua' || (saring === 'hampir' ? pctMaks(k) >= AMBANG
        : k.hari_tersisa != null && k.hari_tersisa <= HARI_DEKAT))
      .filter(k => !kw || `${k.nama_customer} ${k.no_po_kontrak} ${k.blok || ''}`.toLowerCase().includes(kw))
      .sort((a, b) => a.nama_customer.localeCompare(b.nama_customer) || a.no_po_kontrak.localeCompare(b.no_po_kontrak) || (a.blok || '').localeCompare(b.blok || ''))
  }, [isi, saring, q])

  if (!isi) return (
    <div className="hp-kosong" role="status">
      {online ? (galat ? 'Gagal memuat kontrak. Periksa sinyal lalu buka lagi menu ini.' : 'Memuat kontrak…') : 'Offline - belum ada data kontrak tersimpan.'}
    </div>
  )

  const jml = (f: (k: Kontrak) => number | null) => isi.reduce((a, k) => a + (Number(f(k)) || 0), 0)
  const kM = jml(k => k.volume_kontrak_meranti), jM = jml(k => k.volume_terjual_meranti)
  const kR = jml(k => k.volume_kontrak_rc), jR = jml(k => k.volume_terjual_rc)
  const nHampir = isi.filter(k => pctMaks(k) >= AMBANG).length
  const nBerakhir = isi.filter(k => k.hari_tersisa != null && k.hari_tersisa <= HARI_DEKAT).length

  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      <div className="hp-k-sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{waktu ? `Diperbarui ${fmtTgl(waktu)} ${new Date(waktu).toTimeString().slice(0, 5)}` : ''}{!online && ' · offline'}</span>
        {galat && <span style={{ color: 'var(--t-oranye-tx2)' }}>Gagal memperbarui</span>}
      </div>

      <div className="hp-kartu">
        <div className="hp-judul">Realisasi {fmtInt(isi.length)} kontrak aktif</div>
        <Realisasi label="Meranti" jual={jM} kontrak={kM} />
        <Realisasi label="Rimba Campuran" jual={jR} kontrak={kR} />
      </div>

      <div className="hp-cari">
        <Search size={16} aria-hidden />
        <input type="search" enterKeyHint="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Cari pembeli atau No. PO…" aria-label="Cari kontrak" />
        {q && <button type="button" aria-label="Hapus pencarian" onClick={() => setQ('')}><X size={16} /></button>}
      </div>
      <div className="hp-chip" role="group" aria-label="Saring kontrak">
        <button type="button" aria-pressed={saring === 'semua'} onClick={() => setSaring('semua')}>Semua ({isi.length})</button>
        <button type="button" aria-pressed={saring === 'hampir'} onClick={() => setSaring('hampir')}>≥ {AMBANG}% ({nHampir})</button>
        <button type="button" aria-pressed={saring === 'berakhir'} onClick={() => setSaring('berakhir')}>≤ {HARI_DEKAT} hari ({nBerakhir})</button>
      </div>

      {tampil.map(k => (
        <div key={`${k.id}-${k.blok || ''}`} className="hp-kartu">
          <div className="hp-judul" style={{ marginBottom: 2 }}>
            <b style={{ fontSize: 14, minWidth: 0, overflowWrap: 'anywhere' }}>{k.nama_customer}</b>
            <SisaHari n={k.hari_tersisa} />
          </div>
          <div className="hp-k-sub" style={{ marginTop: 0, marginBottom: 8 }}>
            {k.blok && <div style={{ color: 'var(--t-sky-tx)', fontWeight: 600 }}>Blok {k.blok} · perpanjangan (kuota sendiri)</div>}
            {k.no_po_kontrak} · {k.tgl_mulai ? `${fmtTgl(k.tgl_mulai)} – ` : 's/d '}{k.tgl_berakhir ? fmtTgl(k.tgl_berakhir) : '-'}
          </div>
          {k.volume_kontrak_meranti ? <Realisasi label="Meranti" jual={k.volume_terjual_meranti} kontrak={k.volume_kontrak_meranti} /> : null}
          {k.volume_kontrak_rc ? <Realisasi label="Rimba Campuran" jual={k.volume_terjual_rc} kontrak={k.volume_kontrak_rc} /> : null}
          {!k.volume_kontrak_meranti && !k.volume_kontrak_rc && (
            <div className="hp-k-sub">Tanpa kuota volume · terjual {fmtVol(k.volume_terjual_meranti + k.volume_terjual_rc)} m³</div>
          )}
        </div>
      ))}
      {!tampil.length && <div className="hp-kosong">Tidak ada kontrak yang cocok.</div>}
    </div>
  )
}

function Realisasi({ label, jual, kontrak }: { label: string; jual: number; kontrak: number }) {
  const p = pct(jual, kontrak)
  const warna = p >= 95 ? '#dc2626' : p >= AMBANG ? '#d97706' : 'var(--c-blue)'
  return (
    <div className="hp-batang">
      <div><b>{label}</b><span>{fmtVol(jual)} / {fmtVol(kontrak)} m³ · <b style={{ display: 'inline', color: warna }}>{fmtVol(p)}%</b></span></div>
      <i style={{ width: `${Math.min(100, p)}%`, background: warna }} />
      <div className="hp-k-sub" style={{ marginTop: 3 }}>Sisa {fmtVol(kontrak - jual)} m³</div>
    </div>
  )
}

function SisaHari({ n }: { n: number | null }) {
  if (n == null) return null
  const [teks, warna] = n < 0 ? [`Lewat ${-n} hari`, '#dc2626'] : n <= HARI_DEKAT ? [`${n} hari lagi`, '#d97706'] : [`${n} hari lagi`, 'var(--t-abu-tx2)']
  return <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 700, color: warna }}>{teks}</span>
}

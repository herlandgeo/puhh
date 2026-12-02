import { useEffect, useState, useCallback, type CSSProperties } from 'react'
import api from '../utils/api'
import { metaGet, metaSet } from './store'
import { fmtVol, fmtInt } from '../utils/fmt'
import type { SkshhkRingkas } from './notifikasi'

export interface DataBeranda {
  stok_batang: number
  stok_volume: number
  dibucking_batang: number
  bucking_hari_ini: number
  skshhk_hari_ini: number
  jual_hari_ini: number
  jual_bulan_ini: number
  skshhk_bulan_ini: number
  trend7: { tgl: string; vol: number }[]
  terbaru: SkshhkRingkas[]
}

const KUNCI = 'beranda_cache'

/** Beranda dimuat sekali per kali dibuka + tiap 60 dtk saat online; hasil terakhir disimpan supaya
 *  tetap tampil tanpa sinyal (dengan keterangan kapan diperbarui). */
export function useBeranda(online: boolean) {
  const [data, setData] = useState<DataBeranda | null>(null)
  const [waktu, setWaktu] = useState<string>('')
  const [galat, setGalat] = useState(false)
  const [muat, setMuat] = useState(false)

  const ambil = useCallback(async () => {
    setMuat(true)
    try {
      const r = await api.get<DataBeranda>('/mobile/beranda', { silent: true, timeout: 15000 })
      setData(r.data); setGalat(false)
      const ts = new Date().toISOString(); setWaktu(ts)
      metaSet(KUNCI, { data: r.data, ts }).catch(() => {})
    } catch { setGalat(true) }
    finally { setMuat(false) }
  }, [])

  useEffect(() => {      // tampilkan cache dulu supaya layar tak kosong
    metaGet(KUNCI).then((c: { data: DataBeranda; ts: string } | null) => {
      if (c) { setData(d => d || c.data); setWaktu(w => w || c.ts) }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!online) return
    ambil()
    const iv = setInterval(ambil, 60000)
    return () => clearInterval(iv)
  }, [online, ambil])

  return { data, waktu, galat, muat, ambil }
}

function Kartu({ label, nilai, sub, warna }: { label: string; nilai: string; sub?: string; warna?: string }) {
  return (
    <div style={S.kartu}>
      <div style={S.kLabel}>{label}</div>
      <div style={{ ...S.kNilai, color: warna || '#0f172a' }}>{nilai}</div>
      {sub && <div style={S.kSub}>{sub}</div>}
    </div>
  )
}

/** Batang 7 hari terakhir (volume jual per hari). Hari tanpa penjualan tetap digambar setinggi 0. */
function Tren({ titik }: { titik: { tgl: string; vol: number }[] }) {
  const hari: { tgl: string; vol: number }[] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i)
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    hari.push({ tgl: k, vol: titik.find(t => t.tgl === k)?.vol || 0 })
  }
  const maks = Math.max(1, ...hari.map(h => h.vol))
  const nama = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 96 }}>
      {hari.map(h => (
        <div key={h.tgl} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <div style={{ fontSize: 9, color: 'var(--t-abu-tx2)', height: 11 }}>{h.vol ? fmtVol(h.vol) : ''}</div>
          <div style={{ width: '100%', height: Math.max(3, (h.vol / maks) * 56), borderRadius: 4,
                        background: h.vol ? 'linear-gradient(180deg,#2d6a9f,#16294a)' : '#e2e8f0' }} />
          <div style={{ fontSize: 10, color: 'var(--t-abu-tx3)' }}>{nama[new Date(h.tgl + 'T00:00:00').getDay()]}</div>
        </div>
      ))}
    </div>
  )
}

function umur(ts: string) {
  if (!ts) return ''
  const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000)
  if (m < 1) return 'baru saja'
  if (m < 60) return `${m} menit lalu`
  const j = Math.round(m / 60)
  return j < 24 ? `${j} jam lalu` : `${Math.round(j / 24)} hari lalu`
}

export default function MobileBeranda({ data, waktu, galat, muat, online, antrean, onSinkron, onBuka }: {
  data: DataBeranda | null; waktu: string; galat: boolean; muat: boolean; online: boolean
  antrean: number; onSinkron: () => void; onBuka: (tab: string) => void
}) {
  if (!data) {
    return (
      <div style={{ padding: 14, display: 'grid', gap: 10 }} role="status" aria-live="polite">
        {[0, 1, 2].map(i => <div key={i} className="ld-baris" style={{ height: 86, borderRadius: 12 }} />)}
        <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--t-abu-tx2)' }}>
          {online ? (galat ? 'Gagal memuat. Tarik ke bawah atau ketuk Sinkron.' : 'Memuat ringkasan…') : 'Offline - belum ada ringkasan tersimpan.'}
        </div>
      </div>
    )
  }
  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      <div style={S.status}>
        <span>{muat ? 'Memperbarui…' : waktu ? `Diperbarui ${umur(waktu)}` : ''}{!online && ' · offline'}</span>
        {galat && <span style={{ color: 'var(--t-oranye-tx2)' }}>Gagal memperbarui</span>}
      </div>

      <div style={S.grid}>
        <Kartu label="Stok batang" nilai={fmtInt(data.stok_batang)} sub={`${fmtVol(data.stok_volume)} m³`} />
        <Kartu label="Jual hari ini" nilai={`${fmtVol(data.jual_hari_ini)} m³`} sub={`${data.skshhk_hari_ini} SKSHHK`} warna="#0a7566" />
        <Kartu label="Jual bulan ini" nilai={`${fmtVol(data.jual_bulan_ini)} m³`} sub={`${data.skshhk_bulan_ini} SKSHHK`} />
        <Kartu label="Bucking hari ini" nilai={fmtInt(data.bucking_hari_ini)} sub={`${fmtInt(data.dibucking_batang)} batang dibucking`} />
      </div>

      <div style={S.blok}>
        <div style={S.bJudul}>Penjualan 7 hari (m³)</div>
        <Tren titik={data.trend7 || []} />
      </div>

      {antrean > 0 && (
        <button style={S.antre} onClick={onSinkron}>
          {antrean} kiriman menunggu · {online ? 'ketuk untuk kirim' : 'menunggu sinyal'}
        </button>
      )}

      <div style={S.blok}>
        <div style={S.bJudul}>SKSHHK terbaru</div>
        {(data.terbaru || []).length === 0 && <div style={{ fontSize: 12, color: 'var(--t-abu-tx3)' }}>Belum ada penjualan.</div>}
        {(data.terbaru || []).map(s => (
          <div key={s.no_skshhk} style={S.baris}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{s.no_skshhk}</div>
              <div style={S.ellips}>{s.pembeli || '-'}</div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{fmtVol(s.vol)} m³</div>
              <div style={{ fontSize: 11, color: 'var(--t-abu-tx3)' }}>{s.batang} batang · {s.tgl.slice(5).split('-').reverse().join('/')}</div>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button style={S.aksi} onClick={() => onBuka('bucking')}>🪓 Bucking</button>
        <button style={S.aksi} onClick={() => onBuka('penjualan')}>📦 Kirim jual</button>
        <button style={S.aksi} onClick={() => onBuka('peta')}>🗺️ Peta</button>
      </div>
    </div>
  )
}

const S: Record<string, CSSProperties> = {
  status: { display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--t-abu-tx2)' },
  grid:   { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 },
  kartu:  { background: '#fff', borderRadius: 12, padding: '12px 12px 10px', border: '1px solid #e2e8f0' },
  kLabel: { fontSize: 11, color: 'var(--t-abu-tx2)', fontWeight: 600, letterSpacing: '.02em' },
  kNilai: { fontSize: 22, fontWeight: 800, marginTop: 4, lineHeight: 1.1 },
  kSub:   { fontSize: 11, color: 'var(--t-abu-tx3)', marginTop: 3 },
  blok:   { background: '#fff', borderRadius: 12, padding: 12, border: '1px solid #e2e8f0' },
  bJudul: { fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 10 },
  baris:  { display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderTop: '1px solid #f1f5f9' },
  ellips: { fontSize: 11, color: 'var(--t-abu-tx2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '58vw' },
  antre:  { padding: '11px 12px', borderRadius: 12, border: '1px solid #fcd34d', background: '#fffbeb', color: '#92400e',
            fontSize: 12, fontWeight: 600, textAlign: 'left' },
  aksi:   { flex: 1, padding: '12px 4px', borderRadius: 12, border: '1px solid #cbd5e1', background: '#fff',
            fontSize: 12, fontWeight: 600, color: '#16294a' },
}

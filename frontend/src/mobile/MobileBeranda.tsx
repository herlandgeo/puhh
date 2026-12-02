import { useEffect, useState, useCallback } from 'react'
import { Boxes, Scissors, ShoppingCart, Map as IkonPeta } from 'lucide-react'
import api, { API_ORIGIN } from '../utils/api'
import { metaGet, metaSet } from './store'
import { fmtVol, fmtInt, fmtTgl } from '../utils/fmt'
import type { SkshhkRingkas } from './notifikasi'
import type { SubKayu } from './MobileKayu'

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
  stok_kelompok?: { kelompok: string; batang: number; vol: number }[]
  /** SKSHHK bulan ini + 7 hari terakhir, terbaru dulu. */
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
    <div className="hp-kartu">
      <div className="hp-k-label">{label}</div>
      <div className="hp-k-nilai" style={warna ? { color: warna } : undefined}>{nilai}</div>
      {sub && <div className="hp-k-sub">{sub}</div>}
    </div>
  )
}

const tglKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Batang 7 hari terakhir; ketuk batang = tampilkan SKSHHK hari itu. */
function Tren({ titik, pilih, onPilih }: { titik: { tgl: string; vol: number }[]; pilih: string; onPilih: (t: string) => void }) {
  const hari: { tgl: string; vol: number }[] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i)
    const k = tglKey(d)
    hari.push({ tgl: k, vol: titik.find(t => t.tgl === k)?.vol || 0 })
  }
  const maks = Math.max(1, ...hari.map(h => h.vol))
  const nama = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
  return (
    <div className="hp-tren">
      {hari.map(h => (
        <button key={h.tgl} type="button" aria-pressed={pilih === h.tgl} onClick={() => onPilih(pilih === h.tgl ? '' : h.tgl)}
          aria-label={`${fmtTgl(h.tgl)}: ${fmtVol(h.vol)} m³`}>
          <span className="hp-tren-n">{h.vol ? fmtVol(h.vol) : ''}</span>
          <span className="hp-tren-b" style={{ height: Math.max(3, (h.vol / maks) * 56) }} data-isi={h.vol ? '1' : undefined} />
          <span className="hp-tren-h">{nama[new Date(h.tgl + 'T00:00:00').getDay()]}</span>
        </button>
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

function DaftarSkshhk({ isi }: { isi: SkshhkRingkas[] }) {
  if (!isi.length) return <div className="hp-k-sub">Belum ada penjualan.</div>
  return (
    <div className="hp-daftar">
      {isi.map(s => (
        <div key={s.no_skshhk} className="hp-baris">
          <div style={{ minWidth: 0 }}>
            <b>{s.no_skshhk}</b>
            <span>{s.pembeli || '-'}</span>
          </div>
          <div className="num" style={{ flexShrink: 0 }}>
            <b>{fmtVol(s.vol)} m³</b>
            <span>{fmtInt(s.batang)} batang · {s.tgl.slice(5).split('-').reverse().join('/')}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

const AWAL_TAMPIL = 20

function Ringkasan({ data, waktu, galat, muat, online, antrean, onSinkron }: {
  data: DataBeranda | null; waktu: string; galat: boolean; muat: boolean; online: boolean
  antrean: number; onSinkron: () => void
}) {
  const [hari, setHari] = useState('')
  const [cara, setCara] = useState<'daftar' | 'pembeli'>('daftar')
  const [semua, setSemua] = useState(false)
  if (!data) {
    return (
      <div style={{ padding: 14, display: 'grid', gap: 10 }} role="status" aria-live="polite">
        {[0, 1, 2].map(i => <div key={i} className="ld-baris" style={{ height: 86, borderRadius: 12 }} />)}
        <div className="hp-k-sub" style={{ textAlign: 'center' }}>
          {online ? (galat ? 'Gagal memuat. Ketuk Sinkron untuk mencoba lagi.' : 'Memuat ringkasan…') : 'Offline - belum ada ringkasan tersimpan.'}
        </div>
      </div>
    )
  }
  const awalBulan = tglKey(new Date()).slice(0, 8) + '01'
  const jual = data.terbaru || []
  const bulanIni = jual.filter(s => s.tgl >= awalBulan)
  const perHari = hari ? jual.filter(s => s.tgl === hari) : []
  const perPembeli = Object.values(bulanIni.reduce((a: Record<string, { nama: string; n: number; batang: number; vol: number }>, s) => {
    const k = s.pembeli || '-'
    a[k] ??= { nama: k, n: 0, batang: 0, vol: 0 }
    a[k].n++; a[k].batang += Number(s.batang) || 0; a[k].vol += Number(s.vol) || 0
    return a
  }, {})).sort((x, y) => y.vol - x.vol)
  const kel = data.stok_kelompok || []
  const maksKel = Math.max(1, ...kel.map(k => k.vol))

  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      <div className="hp-k-sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{muat ? 'Memperbarui…' : waktu ? `Diperbarui ${umur(waktu)}` : ''}{!online && ' · offline'}</span>
        {galat && <span style={{ color: 'var(--t-oranye-tx2)' }}>Gagal memperbarui</span>}
      </div>

      <div className="hp-grid2">
        <Kartu label="Stok batang" nilai={fmtInt(data.stok_batang)} sub={`${fmtVol(data.stok_volume)} m³`} />
        <Kartu label="Jual hari ini" nilai={`${fmtVol(data.jual_hari_ini)} m³`} sub={`${data.skshhk_hari_ini} SKSHHK`} warna="var(--t-teal-kuat)" />
        <Kartu label="Jual bulan ini" nilai={`${fmtVol(data.jual_bulan_ini)} m³`} sub={`${data.skshhk_bulan_ini} SKSHHK`} />
        <Kartu label="Bucking hari ini" nilai={fmtInt(data.bucking_hari_ini)} sub={`${fmtInt(data.dibucking_batang)} batang dibucking`} />
      </div>

      {antrean > 0 && (
        <button type="button" className="hp-antre" onClick={onSinkron}>
          {antrean} kiriman menunggu · {online ? 'ketuk untuk kirim' : 'menunggu sinyal'}
        </button>
      )}

      {kel.length > 0 && (
        <div className="hp-kartu">
          <div className="hp-judul">Stok per kelompok jenis</div>
          {kel.map(k => (
            <div key={k.kelompok} className="hp-batang">
              <div><b>{k.kelompok}</b><span>{fmtVol(k.vol)} m³ · {fmtInt(k.batang)} batang</span></div>
              <i style={{ width: `${(k.vol / maksKel) * 100}%` }} />
            </div>
          ))}
        </div>
      )}

      <div className="hp-kartu">
        <div className="hp-judul">Penjualan 7 hari (m³) <span>ketuk batang untuk SKSHHK</span></div>
        <Tren titik={data.trend7 || []} pilih={hari} onPilih={setHari} />
        {hari && (
          <div style={{ marginTop: 10 }} aria-live="polite">
            <div className="hp-judul">SKSHHK {fmtTgl(hari)} · {perHari.length}</div>
            <DaftarSkshhk isi={perHari} />
          </div>
        )}
      </div>

      <div className="hp-kartu">
        <div className="hp-judul">
          SKSHHK bulan ini · {bulanIni.length}
          <span>{fmtVol(bulanIni.reduce((a, s) => a + (Number(s.vol) || 0), 0))} m³</span>
        </div>
        <div className="hp-chip" role="group" aria-label="Tampilan SKSHHK" style={{ marginBottom: 8 }}>
          <button type="button" aria-pressed={cara === 'daftar'} onClick={() => setCara('daftar')}>Daftar</button>
          <button type="button" aria-pressed={cara === 'pembeli'} onClick={() => setCara('pembeli')}>Per pembeli</button>
        </div>
        {cara === 'daftar' ? (
          <>
            <DaftarSkshhk isi={semua ? bulanIni : bulanIni.slice(0, AWAL_TAMPIL)} />
            {!semua && bulanIni.length > AWAL_TAMPIL && (
              <button type="button" className="hp-tautan" onClick={() => setSemua(true)}>Tampilkan semua ({bulanIni.length})</button>
            )}
          </>
        ) : (
          <div className="hp-daftar">
            {perPembeli.map(p => (
              <div key={p.nama} className="hp-baris">
                <div style={{ minWidth: 0 }}><b>{p.nama}</b><span>{p.n} SKSHHK</span></div>
                <div className="num" style={{ flexShrink: 0 }}><b>{fmtVol(p.vol)} m³</b><span>{fmtInt(p.batang)} batang</span></div>
              </div>
            ))}
            {!perPembeli.length && <div className="hp-k-sub">Belum ada penjualan.</div>}
          </div>
        )}
      </div>
    </div>
  )
}

export type TabHp = 'beranda' | 'kayu' | 'kontrak' | 'peta'

/** Foto latar halaman depan (Pengaturan Landing), disimpan supaya hero tetap berfoto saat offline. */
function useFotoLanding(online: boolean) {
  const [foto, setFoto] = useState('')
  useEffect(() => { metaGet('landing_foto').then((f: string | null) => f && setFoto(f)).catch(() => {}) }, [])
  useEffect(() => {
    if (!online) return
    api.get('/admin/landing-config', { silent: true }).then(r => {
      const u: string = r.data?.photo_url || ''
      const penuh = u && u.startsWith('/') ? API_ORIGIN + u : u
      setFoto(penuh); metaSet('landing_foto', penuh).catch(() => {})
    }).catch(() => {})
  }, [online])
  return foto
}

const PINTAS: { tab: TabHp; sub?: SubKayu; label: string; Icon: typeof Scissors }[] = [
  { tab: 'kayu', sub: 'stok',      label: 'Stok',      Icon: Boxes },
  { tab: 'kayu', sub: 'bucking',   label: 'Bucking',   Icon: Scissors },
  { tab: 'kayu', sub: 'penjualan', label: 'Penjualan', Icon: ShoppingCart },
  { tab: 'peta',                   label: 'Peta',      Icon: IkonPeta },
]

export default function MobileBeranda(p: {
  data: DataBeranda | null; waktu: string; galat: boolean; muat: boolean; ambil?: () => void
  online: boolean; antrean: number; onSinkron: () => void; onBuka: (tab: TabHp, sub?: SubKayu) => void; nama: string
}) {
  const foto = useFotoLanding(p.online)
  return (
    <div>
      <section className="hp-hero" style={foto ? { backgroundImage:
        `linear-gradient(180deg, rgba(15,33,56,.55) 0%, rgba(15,33,56,.92) 100%), url("${foto}")` } : undefined}>
        <div className="hp-hero-sapa">Selamat datang, {p.nama}</div>
        <h1>Setiap batang punya jejak, <em>setiap petak punya data.</em></h1>
        <div className="hp-pintas">
          {PINTAS.map(({ tab, sub, label, Icon }) => (
            <button key={label} type="button" onClick={() => p.onBuka(tab, sub)}><Icon size={20} aria-hidden />{label}</button>
          ))}
        </div>
      </section>
      <Ringkasan data={p.data} waktu={p.waktu} galat={p.galat} muat={p.muat} online={p.online}
        antrean={p.antrean} onSinkron={p.onSinkron} />
    </div>
  )
}

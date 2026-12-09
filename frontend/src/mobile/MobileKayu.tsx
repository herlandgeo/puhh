import { useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { batangAll, metaGet } from './store'
import { fmtVol, fmtInt, fmtTglSlashJam } from '../utils/fmt'
import MobileBucking from './MobileBucking'
import MobileKirimPenjualan from './MobileKirimPenjualan'
import type { Rec } from '../types/data'

export type SubKayu = 'stok' | 'bucking' | 'penjualan'
const SUB: [SubKayu, string][] = [['stok', 'Stok'], ['bucking', 'Bucking'], ['penjualan', 'Penjualan']]

/** Menu Kayu: stok kayu bulat, bucking, dan kirim penjualan dalam satu layar ber-sub-tab. */
export default function MobileKayu({ online, afterQueue, sub, onSub }: {
  online: boolean; afterQueue: () => void; sub: SubKayu; onSub: (s: SubKayu) => void
}) {
  return (
    <div>
      <div className="hp-tabs" role="tablist" aria-label="Menu kayu">
        {SUB.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={sub === k} onClick={() => onSub(k)}>{l}</button>
        ))}
      </div>
      <div role="tabpanel">
        {sub === 'stok'      && <Stok onBucking={() => onSub('bucking')} />}
        {sub === 'bucking'   && <MobileBucking online={online} afterQueue={afterQueue} />}
        {sub === 'penjualan' && <MobileKirimPenjualan online={online} afterQueue={afterQueue} />}
      </div>
    </div>
  )
}

const SORTIMEN = ['KB', 'KBS', 'KBK'] as const
// Sama dengan backend diameter.rs: ≤19 KBK, ≤29 KBS, selebihnya KB (19,5 cm = KBS).
const sortimenDari = (d: unknown) => { const n = Number(d) || 0; return n > 29 ? 'KB' : n > 19 ? 'KBS' : 'KBK' }
const MAKS_BARIS = 100

/** Stok dari cache lapangan (batang AKTIF + potongan bucking belum terjual); tetap jalan tanpa sinyal. */
function Stok({ onBucking }: { onBucking: () => void }) {
  const [semua, setSemua] = useState<Rec[] | null>(null)
  const [waktu, setWaktu] = useState('')
  const [kel, setKel] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    batangAll().then(setSemua).catch(() => setSemua([]))
    metaGet('batang_synced_at').then((t: string | null) => setWaktu(t || '')).catch(() => {})
  }, [])

  // Batang induk DIBUCKING keluar dari stok; potongannya yang menggantikan.
  const stok = useMemo(() => (semua || []).filter(b =>
    b.status_baris === 'AKTIF' || (b.status_baris === 'POTONGAN' && !b.terjual)), [semua])
  const kelompok = useMemo(() => [...new Set(stok.map(b => b.kelompok_jenis || '-'))].sort(), [stok])

  const rekap = useMemo(() => {
    const r: Record<string, Record<string, { n: number; v: number }>> = {}
    stok.forEach(b => {
      const k = b.kelompok_jenis || '-', s = sortimenDari(b.diameter_rata_cm)
      r[k] ??= {}; r[k][s] ??= { n: 0, v: 0 }
      r[k][s].n++; r[k][s].v += Number(b.volume_m3) || 0
    })
    return r
  }, [stok])
  const total = stok.reduce((a, b) => a + (Number(b.volume_m3) || 0), 0)

  const tampil = useMemo(() => {
    const kw = q.trim().toUpperCase()
    return stok.filter(b => (!kel || (b.kelompok_jenis || '-') === kel) &&
      (!kw || `${b.id_kayu} ${b.id_barcode || ''} ${b.no_lhp || ''} ${b.kode_blok || ''} ${b.jenis || ''}`.toUpperCase().includes(kw)))
  }, [stok, kel, q])

  if (semua === null) return <div style={{ padding: 14 }}><div className="ld-baris" style={{ height: 120, borderRadius: 12 }} /></div>
  if (!semua.length) return (
    <div className="hp-kosong">Data stok belum diunduh. Ketuk <b>Sinkron</b> di atas saat ada sinyal.</div>
  )

  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      <div className="hp-kartu">
        <div className="hp-k-label">Stok kayu bulat</div>
        <div className="hp-k-nilai">{fmtVol(total)} m³</div>
        <div className="hp-k-sub">{fmtInt(stok.length)} batang · data {waktu ? fmtTglSlashJam(waktu) : '-'}</div>
        <table className="hp-tabel">
          <thead><tr><th>Kelompok</th>{SORTIMEN.map(s => <th key={s} className="num">{s}</th>)}<th className="num">Jumlah</th></tr></thead>
          <tbody>
            {kelompok.map(k => {
              const baris = rekap[k] || {}
              const jml = SORTIMEN.reduce((a, s) => a + (baris[s]?.v || 0), 0)
              return (
                <tr key={k}>
                  <td>{k}</td>
                  {SORTIMEN.map(s => <td key={s} className="num">{baris[s] ? fmtVol(baris[s].v) : '-'}</td>)}
                  <td className="num"><b>{fmtVol(jml)}</b></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="hp-cari">
        <Search size={16} aria-hidden />
        <input type="search" enterKeyHint="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Cari ID, barcode, No. LHP, blok…"
          aria-label="Cari stok" autoCapitalize="characters" />
        {q && <button type="button" aria-label="Hapus pencarian" onClick={() => setQ('')}><X size={16} /></button>}
      </div>
      <div className="hp-chip" role="group" aria-label="Kelompok jenis">
        {['', ...kelompok].map(k => (
          <button key={k || 'semua'} type="button" aria-pressed={kel === k} onClick={() => setKel(k)}>{k || 'Semua'}</button>
        ))}
      </div>

      <div className="hp-k-sub">{fmtInt(tampil.length)} batang{tampil.length > MAKS_BARIS ? ` · ${MAKS_BARIS} pertama ditampilkan, persempit dengan pencarian` : ''}</div>
      <div className="hp-daftar">
        {tampil.slice(0, MAKS_BARIS).map(b => (
          <div key={b.id_kayu} className="hp-baris">
            <div style={{ minWidth: 0 }}>
              <b>{b.id_kayu}{b.status_baris === 'POTONGAN' && <span className="hp-lencana">Potongan</span>}</b>
              <span>{b.jenis || b.kelompok_jenis} · Ø {b.diameter_rata_cm ?? '-'} · {b.panjang_m ?? '-'} m</span>
              <span>{b.kode_blok || '-'} · {b.no_lhp || '-'}</span>
            </div>
            <div className="num" style={{ flexShrink: 0 }}>
              <b>{fmtVol(b.volume_m3)}</b><span>m³ · {sortimenDari(b.diameter_rata_cm)}</span>
            </div>
          </div>
        ))}
        {!tampil.length && <div className="hp-kosong">Tidak ada batang yang cocok.</div>}
      </div>
      <button type="button" className="hp-tombol" onClick={onBucking}>Bucking batang</button>
    </div>
  )
}

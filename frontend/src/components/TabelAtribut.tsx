/**
 * Tabel atribut — kisi data bergaya ArcGIS Pro (Attribute Table) dengan
 * sentuhan lembar kerja: kolom nomor baris, judul kolom menempel, urut per
 * kolom, lebar kolom bisa digeser, dan pemilihan baris (klik, Ctrl, Shift).
 *
 * Bilah alat atas meniru ArcGIS: tampilkan semua / hanya terpilih, balik
 * pilihan, hapus pilihan, salin terpilih (format tab — tempel langsung ke
 * Excel/Word), dan cari cepat. Bilah bawah menghitung baris & jumlah kolom
 * angka untuk pilihan (kalau tidak ada pilihan: untuk semua baris tampil).
 *
 *   <TabelAtribut judul="Petak" kolom={[
 *       { kunci: 'petak', label: 'Petak', lebar: 90 },
 *       { kunci: 'vol', label: 'Volume (m³)', num: true, format: fmtVol, jumlah: true },
 *     ]}
 *     baris={rows} kunciBaris="petak"
 *     terpilih={sel} onPilih={setSel} onKlikGanda={r => …} />
 *
 * `terpilih` adalah Set kunci baris; boleh dikendalikan dari luar (peta) atau
 * dibiarkan dikelola sendiri bila `onPilih` tidak diberikan.
 */
import { useEffect, useMemo, useRef, useState,
         type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, ListChecks, Rows3, Repeat, Search, X, Table2,
  type LucideIcon,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { fmtInt } from '../utils/fmt'
import ChipFilter, { type Chip } from './ChipFilter'
import { tinggiVh } from '../utils/tinggi'
import SorotBatang from './KartuBatang'
import SorotLhp from './KartuLhp'
import SorotPo from './KartuPo'

// Baris data datang dari API apa adanya; kolom membacanya lewat `kunci` atau `nilai`.
type Baris = Record<string, any>
type Kunci = string | number

interface KolomDasar<R> {
  label: string
  lebar?: number
  num?: boolean
  tengah?: boolean
  /** Σ kolom di kaki tabel */
  jumlah?: boolean
  labelJumlah?: string
  judul?: string
  /** false = tidak bisa diurutkan */
  urut?: boolean
  /** false = tidak ikut disalin */
  salin?: boolean
  format?: (v: any) => ReactNode
  render?: (r: R) => ReactNode
  /** nilai sel disorot → kartu ringkasan: 'batang' = ID batang/potongan/barcode, 'lhp' = No. LHP, 'po' = No. PO/Kontrak */
  sorot?: 'batang' | 'lhp' | 'po'
}

/**
 * Kolom: `kunci` harus nama kolom baris (dicek terhadap tipe baris), kecuali
 * kolom turunan yang memberi `nilai(r)` sendiri - bebas bernama apa pun.
 */
export type Kolom<R = Baris> = KolomDasar<R> & (
  | { kunci: string; nilai: (r: R) => unknown }
  | { kunci: Extract<keyof R, string>; nilai?: undefined }
)

const nilaiDari = (k: Kolom<any>, r: Baris): unknown => (k.nilai ? k.nilai(r) : r[k.kunci])

function banding(a: unknown, b: unknown): number {
  if (a == null || a === '') return b == null || b === '' ? 0 : 1
  if (b == null || b === '') return -1
  const na = Number(a), nb = Number(b)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return String(a).localeCompare(String(b), 'id', { numeric: true })
}

function TombolAlat({ ikon: Ikon, judul, aksi, aktif, nonaktif, teks }: {
  ikon: LucideIcon; judul: string; aksi: () => void; aktif?: boolean; nonaktif?: boolean; teks?: string
}) {
  return (
    <button onClick={aksi} title={judul} disabled={nonaktif} className="ta-alat"
      data-aktif={aktif ? '1' : undefined}>
      <Ikon size={14} />{teks && <span>{teks}</span>}
    </button>
  )
}

export default function TabelAtribut<R extends object = Baris, K extends Kunci = Kunci>({
  judul = 'Tabel atribut', kolom: kolomMasuk, baris = [], kunciBaris = 'id' as Extract<keyof R, string>,
  terpilih: terpilihLuar, onPilih, onKlikGanda,
  memuat = false, kosong = 'Belum ada data', tinggi = tinggiVh(300),
  alatTambahan = null, kaki = null, keteranganKaki = null,
  gayaBaris = null, nomorAwal = 0, className = '', chip = null, bersihkan = null,
}: {
  judul?: ReactNode
  /** entri false/null diabaikan: kolom bergantung hak akses cukup `bisa && { … }` */
  kolom: (Kolom<NoInfer<R>> | false | null | undefined)[]
  baris?: R[]
  kunciBaris?: NoInfer<Extract<keyof R, string>> | ((r: R) => K)
  terpilih?: Set<K>
  onPilih?: (s: Set<K>) => void
  onKlikGanda?: (r: R) => void
  memuat?: boolean
  kosong?: ReactNode
  tinggi?: CSSProperties['height']
  alatTambahan?: ReactNode
  kaki?: ReactNode
  keteranganKaki?: ReactNode
  gayaBaris?: ((r: R) => CSSProperties | undefined) | null
  nomorAwal?: number
  className?: string
  chip?: (Chip | false | null | undefined)[] | null
  bersihkan?: (() => void) | null
}) {
  const kolom = (kolomMasuk as (Kolom<any> | false | null | undefined)[]).filter((k): k is Kolom<any> => !!k)
  const kunciDari = (typeof kunciBaris === 'function' ? kunciBaris : (r: Baris) => r[kunciBaris as string]) as (r: Baris) => K
  const [terpilihSendiri, setTerpilihSendiri] = useState<Set<K>>(() => new Set())
  const terpilih = terpilihLuar ?? terpilihSendiri
  const setTerpilih = onPilih ?? setTerpilihSendiri

  const [urut, setUrut] = useState<{ kunci: string | null; arah: 1 | -1 }>({ kunci: null, arah: 1 })
  const [hanyaPilih, setHanyaPilih] = useState(false)
  const [cari, setCari] = useState('')
  const [lebar, setLebar] = useState<Record<string, number>>({})
  const jangkar = useRef<number | null>(null)

  // Pilihan yang dikelola sendiri ikut bersih saat data berganti (pindah halaman).
  useEffect(() => {
    if (!terpilihLuar) setTerpilihSendiri(new Set())
    jangkar.current = null
  }, [baris, terpilihLuar])

  const tampil = useMemo(() => {
    let out = baris
    const kw = cari.trim().toLowerCase()
    if (kw) out = out.filter(r => kolom.some(k => String(nilaiDari(k, r) ?? '').toLowerCase().includes(kw)))
    if (hanyaPilih) out = out.filter(r => terpilih.has(kunciDari(r)))
    if (urut.kunci) {
      const k = kolom.find(c => c.kunci === urut.kunci)
      if (k) out = [...out].sort((a, b) => banding(nilaiDari(k, a), nilaiDari(k, b)) * urut.arah)
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baris, kolom, cari, hanyaPilih, terpilih, urut])

  const klikBaris = (e: ReactMouseEvent, r: Baris, i: number) => {
    const kunci = kunciDari(r)
    if (e.shiftKey && jangkar.current != null) {
      const a = Math.min(jangkar.current, i), b = Math.max(jangkar.current, i)
      const baru = new Set<K>(e.ctrlKey || e.metaKey ? terpilih : [])
      tampil.slice(a, b + 1).forEach(x => baru.add(kunciDari(x)))
      setTerpilih(baru)
      return
    }
    jangkar.current = i
    if (e.ctrlKey || e.metaKey) {
      const baru = new Set(terpilih)
      if (baru.has(kunci)) baru.delete(kunci); else baru.add(kunci)
      setTerpilih(baru)
    } else {
      setTerpilih(terpilih.size === 1 && terpilih.has(kunci) ? new Set() : new Set([kunci]))
    }
  }

  const klikJudul = (k: Kolom) => {
    if (k.urut === false) return
    setUrut(u => u.kunci !== k.kunci ? { kunci: k.kunci, arah: 1 }
      : u.arah === 1 ? { kunci: k.kunci, arah: -1 } : { kunci: null, arah: 1 })
  }

  const mulaiGeser = (e: ReactMouseEvent, k: Kolom) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX
    const w0 = lebar[k.kunci] ?? k.lebar ?? 120
    const gerak = (ev: MouseEvent) => setLebar(l => ({ ...l, [k.kunci]: Math.max(40, w0 + ev.clientX - x0) }))
    const lepas = () => { window.removeEventListener('mousemove', gerak); window.removeEventListener('mouseup', lepas) }
    window.addEventListener('mousemove', gerak)
    window.addEventListener('mouseup', lepas)
  }

  const balik = () => {
    const baru = new Set<K>()
    baris.forEach(r => { const k = kunciDari(r); if (!terpilih.has(k)) baru.add(k) })
    setTerpilih(baru)
  }

  const salin = async () => {
    const sumber = terpilih.size ? tampil.filter(r => terpilih.has(kunciDari(r))) : tampil
    const kol = kolom.filter(k => k.salin !== false)
    const tsv = [kol.map(k => k.label).join('\t'),
      ...sumber.map(r => kol.map(k => String(nilaiDari(k, r) ?? '').replace(/[\t\n]/g, ' ')).join('\t'))].join('\n')
    try {
      await navigator.clipboard.writeText(tsv)
      toast.success(`${fmtInt(sumber.length)} baris disalin — tempel ke Excel/Word`)
    } catch { toast.error('Peramban menolak akses papan klip') }
  }

  // Jumlah kolom angka: atas pilihan kalau ada, kalau tidak atas semua baris tampil.
  const dasarJumlah = terpilih.size ? tampil.filter(r => terpilih.has(kunciDari(r))) : tampil
  const jumlah = kolom.filter(k => k.jumlah).map(k => ({
    k, n: dasarJumlah.reduce((s, r) => s + (Number(nilaiDari(k, r)) || 0), 0),
  }))
  const totalLebar = 44 + kolom.reduce((s, k) => s + (lebar[k.kunci] ?? k.lebar ?? 120), 0)

  return (
    <div className={`ta ${className}`}>
      {/* Tab judul + bilah alat */}
      <div className="ta-kepala">
        <div className="ta-tab"><Table2 size={13} /> {judul}</div>
        <div className="ta-bilah">
          <span className="ta-ket">Bidang: {kolom.length}</span>
          <span className="ta-sekat" />
          <TombolAlat ikon={Rows3} judul="Tampilkan semua baris" teks="Semua"
            aktif={!hanyaPilih} aksi={() => setHanyaPilih(false)} />
          <TombolAlat ikon={ListChecks} judul="Hanya baris terpilih" teks="Terpilih"
            aktif={hanyaPilih} aksi={() => setHanyaPilih(true)} nonaktif={!terpilih.size && !hanyaPilih} />
          <span className="ta-sekat" />
          <TombolAlat ikon={Repeat} judul="Balik pilihan" aksi={balik} nonaktif={!baris.length} />
          <TombolAlat ikon={X} judul="Hapus pilihan" aksi={() => setTerpilih(new Set())} nonaktif={!terpilih.size} />
          <TombolAlat ikon={Copy} judul="Salin baris (terpilih atau semua) ke papan klip" aksi={salin} nonaktif={!tampil.length} />
          {alatTambahan && <><span className="ta-sekat" />{alatTambahan}</>}
          <div className="ta-cari">
            <Search size={12} />
            <input value={cari} onChange={e => setCari(e.target.value)} placeholder="Cari di tabel…" />
            {cari && <button onClick={() => setCari('')} title="Bersihkan"><X size={12} /></button>}
          </div>
        </div>
      </div>

      {chip && <ChipFilter chip={chip} bersihkan={bersihkan} />}

      {/* Kisi */}
      <div className="ta-kisi" style={{ height: tinggi }}>
        <table style={{ width: totalLebar }}>
          <colgroup>
            <col style={{ width: 44 }} />
            {kolom.map(k => <col key={k.kunci} style={{ width: lebar[k.kunci] ?? k.lebar ?? 120 }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="ta-nomor" />
              {kolom.map(k => (
                <th key={k.kunci} className={k.num ? 'num' : ''} onClick={() => klikJudul(k)}
                  title={k.judul || k.label}>
                  <span className="ta-label">{k.label}</span>
                  {urut.kunci === k.kunci && (urut.arah === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  <span className="ta-geser" onMouseDown={e => mulaiGeser(e, k)} onClick={e => e.stopPropagation()} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {memuat ? (
              [0, 1, 2, 3, 4].map(i => (
                <tr key={i}><td className="ta-nomor" />{kolom.map(k => (
                  <td key={k.kunci}><span className="ld-baris" style={{ width: `${55 + ((i * 17 + k.kunci.length * 7) % 40)}%`, display: 'block' }} /></td>))}</tr>
              ))
            ) : tampil.length === 0 ? (
              <tr><td colSpan={kolom.length + 1} className="ta-kosong">{kosong}</td></tr>
            ) : tampil.map((r, i) => {
              const kunci = kunciDari(r)
              const pilih = terpilih.has(kunci)
              return (
                <tr key={kunci} data-pilih={pilih ? '1' : undefined} style={gayaBaris?.(r)}
                  onClick={e => klikBaris(e, r, i)}
                  onDoubleClick={() => onKlikGanda?.(r)}>
                  <td className="ta-nomor">{nomorAwal + i + 1}</td>
                  {kolom.map(k => {
                    const v = nilaiDari(k, r)
                    const isi = k.render ? k.render(r) : k.format ? k.format(v) : ((v as ReactNode) ?? '')
                    return (
                      <td key={k.kunci} className={k.num ? 'num' : k.tengah ? 'ctr' : ''}>
                        {k.sorot === 'batang' ? <SorotBatang id={v}>{isi}</SorotBatang>
                          : k.sorot === 'lhp' ? <SorotLhp no={v}>{isi}</SorotLhp>
                          : k.sorot === 'po' ? <SorotPo no={v}>{isi}</SorotPo> : isi}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Bilah bawah: hitungan & jumlah */}
      <div className="ta-kaki">
        <span>
          <b>{fmtInt(terpilih.size)}</b> dari <b>{fmtInt(baris.length)}</b> terpilih
          {tampil.length !== baris.length && <> · {fmtInt(tampil.length)} tampil</>}
        </span>
        {jumlah.map(({ k, n }) => (
          <span key={k.kunci}>Σ {k.labelJumlah || k.label}: <b>{k.format ? k.format(n) : n}</b></span>
        ))}
        {keteranganKaki}
        <span style={{ marginLeft: 'auto' }}>{kaki}</span>
      </div>
    </div>
  )
}

/**
 * Halaman untuk data yang dimuat per halaman dari server — ditaruh di `kaki`
 * TabelAtribut: `<Halaman hal={page} jumlahHal={pages} total={total} onHal={setPage}
 * perHal={per} onPerHal={setPer} />`. `onPerHal` boleh kosong.
 */
export function Halaman({ hal, jumlahHal, total, onHal, perHal, onPerHal, pilihanPerHal = [25, 50, 100, 200] }: {
  hal: number
  jumlahHal?: number
  total?: number | null
  onHal: (h: number) => void
  perHal?: number
  onPerHal?: (n: number) => void
  pilihanPerHal?: number[]
}) {
  const n = jumlahHal || 1
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      {onPerHal && (
        <select className="input" style={{ width: 'auto', padding: '1px 6px', fontSize: 11 }}
          value={perHal} onChange={e => onPerHal(Number(e.target.value))}>
          {pilihanPerHal.map(x => <option key={x} value={x}>{x}/hal</option>)}
        </select>
      )}
      {total != null && <span>{fmtInt(total)} total</span>}
      <button className="ta-alat" disabled={hal <= 1} onClick={() => onHal(1)} title="Halaman pertama">«</button>
      <button className="ta-alat" disabled={hal <= 1} onClick={() => onHal(hal - 1)} title="Halaman sebelumnya"><ChevronLeft size={14} /></button>
      <span>Hal <b>{hal}</b> / {n}</span>
      <button className="ta-alat" disabled={hal >= n} onClick={() => onHal(hal + 1)} title="Halaman berikutnya"><ChevronRight size={14} /></button>
      <button className="ta-alat" disabled={hal >= n} onClick={() => onHal(n)} title="Halaman terakhir">»</button>
    </span>
  )
}

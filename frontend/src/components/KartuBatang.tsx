/**
 * Isi kartu sorot untuk ID batang / potongan / barcode: ukuran, status, dan perjalanan
 * singkat LHC → Ukur → LHP → Bucking → Jual/Afkir + PSDH. Data = `/api/lacak-kayu`
 * (satu kueri), disimpan 2 menit (`ambilSimpan`).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import api from '../utils/api'
import { fmtDiam, fmtNum, fmtTgl, fmtVol } from '../utils/fmt'
import Sorot, { ambilSimpan } from './KartuSorot'
import type { Rec } from '../types/data'

type Lacak = Record<'lhc' | 'pengukuran' | 'lhp' | 'bucking' | 'penjualan' | 'afkir' | 'psdh', Rec[]>

const ambil = (id: string) => ambilSimpan(`batang:${id.trim().toUpperCase()}`,
  () => api.get<Lacak>('/lacak-kayu', { params: { q: id.trim() }, silent: true }).then(r => r.data))

const WARNA_STATUS: Record<string, string> = { AKTIF: 'badge-teal', TERJUAL: 'badge-blue' }
const sama = (a: unknown, b: string) => String(a ?? '').trim().toUpperCase() === b

function Langkah({ judul, isi, tgl, aktif = true }: { judul: string; isi?: ReactNode; tgl?: string; aktif?: boolean }) {
  return (
    <li className="ks-langkah" data-aktif={aktif ? '1' : undefined}>
      <span className="ks-titik" />
      <span className="ks-judul">{judul}</span>
      <span className="ks-isi">{aktif ? isi : 'belum'}</span>
      {aktif && tgl && <span className="ks-tgl">{fmtTgl(tgl)}</span>}
    </li>
  )
}

export function KartuBatang({ id }: { id: string }) {
  const navigate = useNavigate()
  const [data, setData] = useState<Lacak | null>(null)
  const [galat, setGalat] = useState<string | null>(null)
  useEffect(() => {
    let hidup = true
    ambil(id).then(d => { if (hidup) setData(d) })
      .catch(e => { if (hidup) setGalat(e?.response?.status === 403 ? 'Tidak punya akses ke data LHP' : 'Gagal memuat ringkasan') })
    return () => { hidup = false }
  }, [id])

  const kunci = id.trim().toUpperCase()
  const buka = <button className="btn btn-secondary btn-sm ks-buka" onClick={() => navigate(`/lacak-kayu?q=${encodeURIComponent(id.trim())}`)}>
    Buka Lacak Kayu <ArrowRight size={13} />
  </button>

  if (galat) return <div className="ks-kosong">{galat}</div>
  if (!data) return (
    <div aria-busy="true">
      <span className="ld-baris" style={{ display: 'block', width: '45%', marginBottom: 10 }} />
      {[80, 65, 72, 55].map(w => <span key={w} className="ld-baris" style={{ display: 'block', width: `${w}%`, marginBottom: 6 }} />)}
    </div>
  )

  // potongan bucking yang disorot langsung, atau batang LHP (ID / barcode)
  const potongan = data.bucking.find(b => sama(b.id_potongan, kunci) || sama(b.id_barcode_potongan, kunci))
  const induk = data.lhp.find(l => sama(l.id_kayu, potongan?.id_batang_induk ?? kunci) || sama(l.id_barcode, kunci)) ?? data.lhp[0]
  const ukur = data.pengukuran.find(p => sama(p.id_kayu, induk?.id_kayu ?? kunci)) ?? data.pengukuran[0]
  const utama: Rec | undefined = potongan ?? induk ?? ukur
  if (!utama) return <div><div className="ks-kepala"><b className="font-mono">{id}</b></div><div className="ks-kosong">Belum ada data untuk ID ini</div>{buka}</div>

  const status: string = potongan ? potongan.status : induk ? induk.status_baris : ukur?.status_lhp === 'BELUM_LHP' ? 'BELUM LHP' : 'DIUKUR'
  const idTampil: string = potongan ? potongan.id_potongan : (induk ?? ukur)?.id_kayu ?? id
  const ids = new Set([potongan?.id_potongan, induk?.id_kayu, ukur?.id_kayu].filter(Boolean).map(x => String(x).toUpperCase()))
  const jual = data.penjualan.find(j => ids.has(String(j.id_kayu).toUpperCase())) ?? (potongan ? undefined : data.penjualan[0])
  const afkir = data.afkir.find(a => ids.has(String(a.id_kayu).toUpperCase()))
  const lhc = data.lhc[0]
  const psdh = data.psdh.find(p => p.ntpn_psdh)
  const jmlPotong = potongan ? 0 : data.bucking.length

  const sel: [string, ReactNode][] = [
    ['Diameter', utama.diameter_rata_cm != null ? `${fmtDiam(utama.diameter_rata_cm)} cm` : '-'],
    ['Panjang', utama.panjang_m != null ? `${fmtNum(utama.panjang_m, 2)} m` : '-'],
    ['Volume', utama.volume_m3 != null ? `${fmtVol(utama.volume_m3)} m³` : '-'],
    ['Sortimen', induk?.sortimen ?? '-'],
    ['Petak', induk?.petak ?? ukur?.petak ?? '-'],
    ['TPK', induk?.tpk_hutan ?? '-'],
  ]
  const blok = induk?.kode_blok ?? ukur?.kode_blok

  return (
    <div>
      <div className="ks-kepala">
        <b className="font-mono">{idTampil}</b>
        <span className={`badge ${WARNA_STATUS[status] ?? ''}`}>{status}</span>
      </div>
      <div className="ks-sub">
        {[(induk ?? ukur)?.jenis, induk?.kelompok_jenis].filter(Boolean).join(' · ') || '-'}
        {potongan && <> · potongan dari <span className="font-mono">{potongan.id_batang_induk}</span></>}
        {blok && <div className="ks-blok" title={blok}>{blok}</div>}
      </div>
      <dl className="ks-sel">
        {sel.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <ol className="ks-jalur" aria-label="Perjalanan kayu">
        <Langkah judul="LHC" aktif={!!lhc} isi={lhc ? `Pohon ${lhc.no_pohon ?? '-'}` : null} tgl={lhc?.tanggal_lhc} />
        <Langkah judul="Ukur" aktif={!!ukur} isi={ukur?.kode_tpn ? `TPn ${ukur.kode_tpn}` : ukur?.kontraktor} tgl={ukur?.tanggal_pengukuran} />
        <Langkah judul="LHP" aktif={!!induk} isi={induk?.no_lhp} tgl={induk?.tanggal_lhp} />
        {(potongan || jmlPotong > 0) && (
          <Langkah judul="Bucking" isi={potongan ? `dipotong dari ${potongan.id_batang_induk}` : `${jmlPotong} potongan`}
            tgl={(potongan ?? data.bucking[0])?.tanggal_bucking} />
        )}
        {afkir
          ? <Langkah judul={afkir.jenis_dokumen ?? 'Afkir'} isi={afkir.no_dokumen} tgl={afkir.tanggal} />
          : <Langkah judul="Jual" aktif={!!jual} isi={jual ? `${jual.no_skshhk} · ${jual.pembeli ?? ''}` : null} tgl={jual?.tanggal_skshhk} />}
        <Langkah judul="PSDH" aktif={!!psdh} isi={psdh ? `NTPN ${psdh.ntpn_psdh}` : null} tgl={psdh?.tanggal_psdh} />
      </ol>
      {buka}
    </div>
  )
}

/** ID batang yang bisa disorot. Kosong = tampil apa adanya. */
export default function SorotBatang({ id, children }: { id: unknown; children?: ReactNode }) {
  const teks = id == null ? '' : String(id).trim()
  if (!teks) return <>{children}</>
  return <Sorot label={`Ringkasan batang ${teks}`} isi={() => <KartuBatang id={teks} />}>{children ?? teks}</Sorot>
}

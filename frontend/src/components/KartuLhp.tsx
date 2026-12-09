/**
 * Isi kartu sorot untuk No. LHP: tabel kelompok × sortimen, status batang, kelengkapan
 * tarif PSDH/DR, dan pembayaran (NTPN). Data = `/api/lhp/ringkas` (satu kueri), disimpan 2 menit.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import api from '../utils/api'
import { fmtInt, fmtTgl, fmtVol } from '../utils/fmt'
import Sorot, { ambilSimpan } from './KartuSorot'

interface Ringkas {
  no_lhp: string; tanggal: string | null; batang: number; volume: number
  blok: string[]; tpk: string[]; kontraktor: string[]
  grup: { kelompok: string; sortimen: string; batang: number; volume: number }[]
  status: Record<string, number>
  tarif_grup: number; tarif_terisi: number; ntpn_psdh: number; ntpn_dr: number
  stapel: { baris: number; volume: number } | null
}

const ambil = (no: string) => ambilSimpan(`lhp:${no}`,
  () => api.get<Ringkas>('/lhp/ringkas', { params: { no }, silent: true }).then(r => r.data))

const NAMA_KELOMPOK: Record<string, string> = { RC: 'Rimba Campuran', KI: 'Kayu Indah' }
const URUT_STATUS = ['AKTIF', 'TERJUAL', 'DIBUCKING', 'AFKIR']
const WARNA_STATUS: Record<string, string> = { AKTIF: 'badge-teal', TERJUAL: 'badge-blue', AFKIR: 'badge-amber' }

/** Lunas = semua batang ber-NTPN; sebagian = ada yang belum. */
function Bayar({ judul, n, total }: { judul: string; n: number; total: number }) {
  const [kelas, teks] = n >= total && total > 0 ? ['badge-teal', 'Lunas']
    : n > 0 ? ['badge-amber', `${fmtInt(n)}/${fmtInt(total)} batang`] : ['', 'Belum bayar']
  // keadaan netral = teks biasa; pil hanya untuk keadaan yang perlu menonjol
  return <div><dt>{judul}</dt><dd>{kelas ? <span className={`badge ${kelas}`}>{teks}</span> : teks}</dd></div>
}

export function KartuLhp({ no }: { no: string }) {
  const navigate = useNavigate()
  const [d, setD] = useState<Ringkas | null>(null)
  const [galat, setGalat] = useState<string | null>(null)
  useEffect(() => {
    let hidup = true
    ambil(no).then(x => { if (hidup) setD(x) })
      .catch(e => { if (hidup) setGalat(e?.response?.status === 403 ? 'Tidak punya akses ke data LHP' : 'Gagal memuat ringkasan') })
    return () => { hidup = false }
  }, [no])

  if (galat) return <div className="ks-kosong">{galat}</div>
  if (!d) return (
    <div aria-busy="true">
      <span className="ld-baris" style={{ display: 'block', width: '70%', marginBottom: 10 }} />
      {[80, 60, 75, 50].map(w => <span key={w} className="ld-baris" style={{ display: 'block', width: `${w}%`, marginBottom: 6 }} />)}
    </div>
  )

  const kepala = (
    <>
      <div className="ks-kepala"><b className="font-mono ks-potong" title={d.no_lhp}>{d.no_lhp}</b></div>
      <div className="ks-sub">
        {[d.tanggal && fmtTgl(d.tanggal), d.tpk.join(', ')].filter(Boolean).join(' · ') || '-'}
        {d.blok.length > 0 && <div className="ks-blok" title={d.blok.join(', ')}>{d.blok.join(', ')}</div>}
      </div>
    </>
  )
  const keLaporan = <button className="btn btn-secondary btn-sm" onClick={() => navigate('/laporan?tab=psdh')}>PSDH/DR <ArrowRight size={13} /></button>

  if (!d.batang) {
    return d.stapel ? (
      <div>
        {kepala}
        <dl className="ks-sel">
          <div><dt>Jenis</dt><dd>Stapel</dd></div>
          <div><dt>Baris</dt><dd>{fmtInt(d.stapel.baris)}</dd></div>
          <div><dt>Volume</dt><dd>{fmtVol(d.stapel.volume)} m³</dd></div>
        </dl>
        <div className="ks-tombol">{keLaporan}</div>
      </div>
    ) : <div>{kepala}<div className="ks-kosong">Belum ada batang untuk No. LHP ini</div></div>
  }

  const status = URUT_STATUS.filter(s => d.status[s]).concat(Object.keys(d.status).filter(s => !URUT_STATUS.includes(s)))
  const tarifLengkap = d.tarif_grup > 0 && d.tarif_terisi >= d.tarif_grup

  return (
    <div>
      {kepala}
      <div className="ks-status">
        {status.map(s => <span key={s} className={`badge ${WARNA_STATUS[s] ?? ''}`}>{s} {fmtInt(d.status[s])}</span>)}
      </div>
      <table className="ks-tabel">
        <thead><tr><th>Kelompok</th><th>Sortimen</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
        <tbody>
          {d.grup.map(g => (
            <tr key={`${g.kelompok}-${g.sortimen}`}>
              <td>{NAMA_KELOMPOK[g.kelompok] ?? g.kelompok}</td><td>{g.sortimen || '-'}</td>
              <td className="num">{fmtInt(g.batang)}</td><td className="num">{fmtVol(g.volume)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={2}>Jumlah</td><td className="num">{fmtInt(d.batang)}</td><td className="num">{fmtVol(d.volume)}</td></tr></tfoot>
      </table>
      <dl className="ks-sel">
        <div><dt>Tarif PSDH/DR</dt><dd><span className={`badge ${tarifLengkap ? 'badge-teal' : 'badge-amber'}`}>
          {tarifLengkap ? 'Lengkap' : `${d.tarif_terisi}/${d.tarif_grup} terisi`}</span></dd></div>
        <Bayar judul="PSDH" n={d.ntpn_psdh} total={d.batang} />
        <Bayar judul="DR" n={d.ntpn_dr} total={d.batang} />
      </dl>
      <div className="ks-tombol">
        <button className="btn btn-secondary btn-sm" onClick={() => navigate(`/lhp?q=${encodeURIComponent(d.no_lhp)}`)}>Lihat batang <ArrowRight size={13} /></button>
        {keLaporan}
      </div>
    </div>
  )
}

/** No. LHP yang bisa disorot. Kosong / "-" = tampil apa adanya. */
export default function SorotLhp({ no, children }: { no: unknown; children?: ReactNode }) {
  const teks = no == null ? '' : String(no).trim()
  if (!teks || teks === '-') return <>{children ?? teks}</>
  return <Sorot label={`Ringkasan LHP ${teks}`} isi={() => <KartuLhp no={teks} />}>{children ?? teks}</Sorot>
}

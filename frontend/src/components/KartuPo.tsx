/**
 * Isi kartu sorot untuk No. PO/Kontrak: realisasi Meranti & RC terhadap kuota, sisa, masa
 * berlaku, dan peringatan. Data = `/api/customer/po-alerts?semua=1` (semua PO aktif dalam satu
 * panggilan, sama dengan menu Kontrak app HP), diambil sekali lalu disimpan 2 menit.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import api from '../utils/api'
import { fmtInt, fmtNum, fmtTgl, fmtVol } from '../utils/fmt'
import Sorot, { ambilSimpan } from './KartuSorot'

interface Po {
  id: number; id_customer: number; nama_customer: string; no_po_kontrak: string; blok: string | null
  tgl_mulai: string | null; tgl_berakhir: string | null; hari_tersisa: number | null
  pct_meranti: number; pct_rc: number
  volume_kontrak_meranti: number | null; volume_kontrak_rc: number | null
  volume_terjual_meranti: number; volume_terjual_rc: number
  level: 'danger' | 'warning' | null; reasons: string[]
}

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase()
const ambilSemua = () => ambilSimpan('po:semua',
  () => api.get<{ alerts: Po[] }>('/customer/po-alerts', { params: { semua: 1 }, silent: true }).then(r => r.data.alerts))

/** Bilah realisasi satu kelompok; kuota kosong = kelompok itu tidak dikontrakkan. */
function Realisasi({ judul, terjual, kuota, pct }: { judul: string; terjual: number; kuota: number | null; pct: number }) {
  if (!kuota) return null
  const sisa = kuota - terjual
  const warna = pct >= 95 ? 'var(--c-danger)' : pct >= 85 ? 'var(--c-warn)' : 'var(--c-accent)'
  return (
    <div className="ks-real">
      <div className="ks-real-kepala">
        <b>{judul}</b>
        <span>{fmtVol(terjual)} / {fmtVol(kuota)} m³ · <b style={{ color: warna }}>{fmtNum(pct, 1)}%</b></span>
      </div>
      <div className="ks-bilah" role="progressbar" aria-label={`Realisasi ${judul}`} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: warna }} />
      </div>
      <div className="ks-real-sisa">{sisa >= 0 ? `Sisa ${fmtVol(sisa)} m³` : `Melebihi kuota ${fmtVol(-sisa)} m³`}</div>
    </div>
  )
}

function Masa({ po }: { po: Po }) {
  const h = po.hari_tersisa
  const [kelas, teks] = h == null ? ['', 'Tanpa tanggal berakhir']
    : h < 0 ? ['badge-red', `Lewat ${fmtInt(-h)} hari`]
    : h <= 30 ? ['badge-amber', `${fmtInt(h)} hari lagi`] : ['badge-teal', `${fmtInt(h)} hari lagi`]
  return kelas ? <span className={`badge ${kelas}`}>{teks}</span> : <span className="ks-tgl">{teks}</span>
}

export function KartuPo({ no }: { no: string }) {
  const navigate = useNavigate()
  const [daftar, setDaftar] = useState<Po[] | null>(null)
  const [galat, setGalat] = useState<string | null>(null)
  useEffect(() => {
    let hidup = true
    ambilSemua().then(x => { if (hidup) setDaftar(x) })
      .catch(e => { if (hidup) setGalat(e?.response?.status === 403 ? 'Tidak punya akses ke data Pembeli' : 'Gagal memuat ringkasan') })
    return () => { hidup = false }
  }, [])

  if (galat) return <div className="ks-kosong">{galat}</div>
  if (!daftar) return (
    <div aria-busy="true">
      <span className="ld-baris" style={{ display: 'block', width: '55%', marginBottom: 10 }} />
      {[85, 70, 85, 60].map((w, i) => <span key={i} className="ld-baris" style={{ display: 'block', width: `${w}%`, marginBottom: 6 }} />)}
    </div>
  )

  const cocok = daftar.filter(p => norm(p.no_po_kontrak) === norm(no))
  const po = cocok.find(p => !p.blok) ?? cocok[0]
  if (!po) return (
    <div>
      <div className="ks-kepala"><b className="font-mono ks-potong">{no}</b></div>
      <div className="ks-kosong">PO tidak aktif atau belum terdaftar di menu Pembeli</div>
    </div>
  )
  const blokPp = cocok.filter(p => p.blok)

  return (
    <div>
      <div className="ks-kepala">
        <b className="font-mono ks-potong">{po.no_po_kontrak}</b>
        <Masa po={po} />
      </div>
      <div className="ks-sub">
        {po.nama_customer}
        <div className="ks-blok">{[po.tgl_mulai && fmtTgl(po.tgl_mulai), po.tgl_berakhir && fmtTgl(po.tgl_berakhir)].filter(Boolean).join(' – ') || '-'}</div>
      </div>
      <Realisasi judul="Meranti" terjual={po.volume_terjual_meranti} kuota={po.volume_kontrak_meranti} pct={po.pct_meranti} />
      <Realisasi judul="Rimba Campuran" terjual={po.volume_terjual_rc} kuota={po.volume_kontrak_rc} pct={po.pct_rc} />
      {!po.volume_kontrak_meranti && !po.volume_kontrak_rc && <div className="ks-kosong">Kuota kayu bulat belum diisi</div>}
      {blokPp.length > 0 && (
        <table className="ks-tabel">
          <thead><tr><th>Blok perpanjangan</th><th className="num">Meranti %</th><th className="num">RC %</th></tr></thead>
          <tbody>{blokPp.map(b => (
            <tr key={b.blok!}><td>{b.blok}</td>
              <td className="num">{b.volume_kontrak_meranti ? fmtNum(b.pct_meranti, 1) : '-'}</td>
              <td className="num">{b.volume_kontrak_rc ? fmtNum(b.pct_rc, 1) : '-'}</td></tr>
          ))}</tbody>
        </table>
      )}
      {po.reasons.length > 0 && (
        <ul className={`ks-alasan ${po.level === 'danger' ? 'ks-bahaya' : ''}`}>
          {po.reasons.map(r => <li key={r}>{r}</li>)}
        </ul>
      )}
      <div className="ks-tombol">
        <button className="btn btn-secondary btn-sm" onClick={() => navigate(`/customer?cust=${po.id_customer}&po=${po.id}`)}>
          Buka kontrak <ArrowRight size={13} />
        </button>
      </div>
    </div>
  )
}

/** No. PO/Kontrak yang bisa disorot. Kosong / "-" = tampil apa adanya. */
export default function SorotPo({ no, children }: { no: unknown; children?: ReactNode }) {
  const teks = no == null ? '' : String(no).trim()
  if (!teks || teks === '-') return <>{children ?? teks}</>
  return <Sorot label={`Ringkasan PO ${teks}`} isi={() => <KartuPo no={teks} />}>{children ?? teks}</Sorot>
}

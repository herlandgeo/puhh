/**
 * Rute `/lacak-kayu` — riwayat satu kayu dari pohon LHC sampai terjual/diolah
 * (backend `lacak.rs`, satu kueri). `?q=` diisi otomatis supaya layar lain bisa menautkan.
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import api, { tampilGalat } from '../utils/api'
import Spinner from '../components/Spinner'
import SorotLhp from '../components/KartuLhp'
import SorotPo from '../components/KartuPo'
import { useStatusHalaman } from '../components/BarStatus'
import { fmtTgl, fmtTglSlashJam, fmtVol, fmtDiam } from '../utils/fmt'
import type { Rec } from '../types/data'

type Hasil = Record<'lhc' | 'pengukuran' | 'buku_ukur' | 'klaim' | 'lhp' | 'bucking' | 'penjualan' | 'afkir' | 'produksi' | 'psdh' | 'scan', Rec[]>

type Kol = [kunci: string, label: string, jenis?: 'tgl' | 'jam' | 'vol' | 'diam']
const TAHAP: { k: keyof Hasil; judul: string; kol: Kol[] }[] = [
  { k: 'lhc', judul: 'LHC (cruising)', kol: [['id_barcode', 'Barcode'], ['tanggal_lhc', 'Tanggal', 'tgl'], ['kode_blok', 'Blok'], ['id_petak', 'Petak'], ['no_pohon', 'No. Pohon'], ['jenis', 'Jenis'], ['diameter_cm', 'Diameter', 'diam'], ['volume_m3', 'Volume (m³)', 'vol']] },
  { k: 'pengukuran', judul: 'Pengukuran', kol: [['id_kayu', 'ID Batang'], ['id_barcode', 'Barcode'], ['tanggal_pengukuran', 'Tanggal', 'tgl'], ['kode_blok', 'Blok'], ['petak', 'Petak'], ['kode_tpn', 'TPn'], ['kontraktor', 'Kontraktor'], ['volume_m3', 'Volume (m³)', 'vol'], ['status_lhp', 'Status']] },
  { k: 'buku_ukur', judul: 'Buku Ukur', kol: [['id_batang', 'ID Batang'], ['no_buku_ukur', 'No. Buku Ukur'], ['tanggal', 'Tanggal', 'tgl'], ['status', 'Status']] },
  { k: 'klaim', judul: 'Klaim Penarikan', kol: [['id_kayu', 'ID Batang'], ['tanggal_klaim', 'Tanggal', 'tgl'], ['periode_klaim', 'Periode'], ['kontraktor', 'Kontraktor'], ['no_tagihan', 'No. Tagihan'], ['volume_m3', 'Volume (m³)', 'vol']] },
  { k: 'lhp', judul: 'LHP', kol: [['id_kayu', 'ID Batang'], ['no_lhp', 'No. LHP'], ['tanggal_lhp', 'Tanggal', 'tgl'], ['jenis', 'Jenis'], ['sortimen', 'Sortimen'], ['diameter_rata_cm', 'Diameter', 'diam'], ['volume_m3', 'Volume (m³)', 'vol'], ['tpk_hutan', 'TPK'], ['status_baris', 'Status']] },
  { k: 'psdh', judul: 'PSDH/DR', kol: [['nomor_elhp', 'No. e-LHP'], ['ntpn_psdh', 'NTPN PSDH'], ['tanggal_psdh', 'Tanggal PSDH', 'tgl'], ['ntpn_dr', 'NTPN DR'], ['tanggal_dr', 'Tanggal DR', 'tgl']] },
  { k: 'bucking', judul: 'Bucking', kol: [['id_batang_induk', 'Induk'], ['id_potongan', 'Potongan'], ['tanggal_bucking', 'Tanggal', 'tgl'], ['panjang_m', 'Panjang (m)'], ['diameter_rata_cm', 'Diameter', 'diam'], ['volume_m3', 'Volume (m³)', 'vol'], ['status', 'Status']] },
  { k: 'scan', judul: 'Scan / Pindah TPK', kol: [['id_kayu', 'ID'], ['aksi', 'Aksi'], ['kode_tpk', 'TPK'], ['no_skshhk', 'SKSHHK'], ['petugas', 'Petugas'], ['scan_at', 'Waktu', 'jam']] },
  { k: 'penjualan', judul: 'Penjualan (SKSHHK)', kol: [['id_kayu', 'ID'], ['no_skshhk', 'No. SKSHHK'], ['tanggal_skshhk', 'Tanggal', 'tgl'], ['pembeli', 'Pembeli'], ['tujuan_skshhk', 'Tujuan'], ['po_perjanjian', 'PO'], ['volume_jual', 'Volume (m³)', 'vol']] },
  { k: 'afkir', judul: 'DKDS / Afkir', kol: [['id_kayu', 'ID'], ['jenis_dokumen', 'Jenis'], ['no_dokumen', 'No. Dokumen'], ['tanggal', 'Tanggal', 'tgl'], ['alasan', 'Alasan'], ['volume_m3', 'Volume (m³)', 'vol']] },
  { k: 'produksi', judul: 'Produksi Industri', kol: [['id_kayu', 'ID'], ['industri_nama', 'Industri'], ['jenis_produksi', 'Produksi'], ['tanggal', 'Tanggal', 'tgl'], ['volume_m3', 'Volume (m³)', 'vol']] },
]

const tampil = (v: unknown, j?: Kol[2]) =>
  v == null || v === '' ? '-' : j === 'tgl' ? fmtTgl(v as string) : j === 'jam' ? fmtTglSlashJam(v as string)
    : j === 'vol' ? fmtVol(v as number) : j === 'diam' ? fmtDiam(v as number) : String(v)

export default function LacakKayuPage() {
  const [sp, setSp] = useSearchParams()
  const q = sp.get('q') ?? ''
  const [ketik, setKetik] = useState(q)
  const [hasil, setHasil] = useState<Hasil | null>(null)
  const [memuat, setMemuat] = useState(false)

  useEffect(() => {
    if (!q) { setHasil(null); return }
    setMemuat(true)
    api.get<Hasil>('/lacak-kayu', { params: { q }, silent: true })
      .then(r => setHasil(r.data)).catch(e => tampilGalat(e, 'Gagal melacak')).finally(() => setMemuat(false))
  }, [q])

  const ada = hasil ? TAHAP.filter(t => hasil[t.k]?.length) : []
  useStatusHalaman(hasil ? `${q} · ${ada.length} tahap tercatat` : 'Lacak Kayu', [q, hasil])

  return (
    <div className="space-y-3">
      <form className="card flex gap-2 items-center" onSubmit={e => { e.preventDefault(); setSp(ketik.trim() ? { q: ketik.trim() } : {}) }}>
        <input className="input flex-1" autoFocus value={ketik} onChange={e => setKetik(e.target.value)}
          placeholder="ID batang, barcode, ID potongan, atau barcode pohon LHC" />
        <button className="btn btn-primary" type="submit"><Search size={13} /> Lacak</button>
      </form>

      {memuat && <Spinner />}
      {!memuat && hasil && !ada.length && <div className="card text-center">Belum ada data untuk "{q}"</div>}
      {!memuat && ada.map((t, i) => (
        <div key={t.k} className="card">
          <div className="font-semibold mb-2">{i + 1}. {t.judul} <span className="badge">{hasil![t.k].length}</span></div>
          <div className="overflow-x-auto">
            <table className="tbl whitespace-nowrap">
              <thead><tr>{t.kol.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
              <tbody>{hasil![t.k].map((r, n) => (
                <tr key={n}>{t.kol.map(([k, , j]) => <td key={k} className={j === 'vol' || j === 'diam' ? 'num' : ''}>
                  {k === 'no_lhp' ? <SorotLhp no={r[k]}>{tampil(r[k], j)}</SorotLhp>
                    : k === 'po_perjanjian' ? <SorotPo no={r[k]}>{tampil(r[k], j)}</SorotPo> : tampil(r[k], j)}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  )
}

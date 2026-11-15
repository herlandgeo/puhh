/**
 * Portal Industri - tab LMKB/LMHHOK: unduhan laporan mutasi.
 */
import { useState, useEffect } from 'react'
import api from '../../utils/api'
import { FileSpreadsheet } from 'lucide-react'
import { tahunOptions } from '../../utils/tahun'
import TombolPratinjau from '../../components/TombolPratinjau'
import { usePitaHalaman } from '../../components/PitaPerintah'
import { BULAN_NAMA } from './kerangka'
import type { Petugas } from '../../types/entities'
import type { Rec } from '../../types/data'

// ─── LMKB / LMHHOK ───────────────────────────────────────────────────────────
const DOKUMEN = [
  ['kb',    'LMKB - Mutasi Kayu Bulat',        'TPK Industri · per kelompok jenis & kelas diameter'],
  ['hhok',  'LMHHOK - TPK Industri',           'Mutasi hasil hutan olahan (pcs / m³ / ton)'],
  ['tpko',  'LMHHOK - TP-KO',                  'Mutasi hasil olahan di TP-KO'],
  ['surat', 'Surat Pengantar (Word)',          'Pengantar pengiriman LMKB & LMHHOK'],
]

export default function TabLMKB() {
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [bulan, setBulan] = useState(now.getMonth() + 1)
  const [petugas, setPetugas] = useState<Petugas[]>([])
  const [muatPetugas, setMuatPetugas] = useState<'memuat' | 'ok' | 'gagal'>('memuat')
  const [ttd, setTtd] = useState({ ganis: '', ganis2: '', kasie: '' })

  // Penanda tangan menurut data master (m_petugas): GANISPH = jenis ganisph;
  // Kasie. PUHH = jenis pimpinan, terpilih otomatis (yang pertama, sama dengan
  // aturan BAP/LHP di aplikasi utama) dan masih bisa diganti.
  const daftarGanis = petugas.filter(p => p.jenis === 'ganisph')
  const daftarKasie = petugas.filter(p => p.jenis === 'pimpinan')
  useEffect(() => {
    api.get<Petugas[]>('/industri/petugas-list', { silent: true }).then(r => {
      setPetugas(r.data)
      setMuatPetugas('ok')
      const kasie = r.data.find(p => p.jenis === 'pimpinan')
      if (kasie) setTtd(s => (s.kasie ? s : { ...s, kasie: String(kasie.id) }))
    }).catch(() => setMuatPetugas('gagal'))
  }, [])


  const urlDok = (jenis: string) => `/api/industri/lmkb/download?${new URLSearchParams(
    Object.entries<string | number>({ tahun, bulan, jenis,
      ttd_ganis_id: ttd.ganis, ttd_ganis2_id: ttd.ganis2, ttd_kasie_id: ttd.kasie
    }).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]))}`

  // Pita tab ini: menu cetak semua dokumen mutasi bulan terpilih
  usePitaHalaman([{
    label: 'Laporan Mutasi',
    render: (
      <TombolPratinjau label="Cetak laporan" judul={`Pratinjau & cetak laporan ${BULAN_NAMA[bulan]} ${tahun}`}
        pilihan={DOKUMEN.map(([jenis, judul, desc]) => ({ label: judul, judul: desc, target: () => urlDok(jenis) }))} />
    ),
  }], [tahun, bulan, ttd.ganis, ttd.ganis2, ttd.kasie])

  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex items-center gap-2 mb-3">
          <FileSpreadsheet size={16} style={{ color: 'var(--c-accent)' }} />
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Laporan Mutasi Bulanan</span>
          <span className="text-xs" style={{ color: 'var(--c-text3)' }}>· data ditarik otomatis dari kayu masuk, produksi & penjualan</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div>
            <label style={lbl}>Bulan</label>
            <select className="input" value={bulan} onChange={e => setBulan(Number(e.target.value))}>
              {BULAN_NAMA.slice(1).map((b, i) => <option key={i + 1} value={i + 1}>{b}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Tahun</label>
            <select className="input" value={tahun} onChange={e => setTahun(Number(e.target.value))}>
              {tahunOptions().map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>GANISPH (PKB/PKG)</label>
            <select className="input" value={ttd.ganis} onChange={e => setTtd(s => ({ ...s, ganis: e.target.value }))}>
              <option value="">{muatPetugas === 'memuat' ? 'Memuat daftar petugas…' : muatPetugas === 'gagal' ? 'Daftar petugas gagal dimuat' : '- Pilih -'}</option>
              {daftarGanis.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>GANISPH Pchip</label>
            <select className="input" value={ttd.ganis2} onChange={e => setTtd(s => ({ ...s, ganis2: e.target.value }))}>
              <option value="">{muatPetugas === 'memuat' ? 'Memuat daftar petugas…' : muatPetugas === 'gagal' ? 'Daftar petugas gagal dimuat' : '- Pilih -'}</option>
              {daftarGanis.map(p => <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>Kasie. PUHH &amp; PHH</label>
            <select className="input" value={ttd.kasie} onChange={e => setTtd(s => ({ ...s, kasie: e.target.value }))}>
              <option value="">{muatPetugas === 'memuat' ? 'Memuat daftar petugas…' : muatPetugas === 'gagal' ? 'Daftar petugas gagal dimuat' : '- Pilih -'}</option>
              {daftarKasie.map(p => <option key={p.id} value={p.id}>{p.nama}{p.jabatan ? ` (${p.jabatan})` : ''}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {DOKUMEN.map(([jenis, judul, desc]) => (
          <div key={jenis} className="card p-4 flex items-center justify-between gap-3">
            <div>
              <div className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>{judul}</div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--c-text3)' }}>{desc}</div>
              <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>{BULAN_NAMA[bulan]} {tahun}</div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
            <TombolPratinjau target={() => urlDok(jenis)} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

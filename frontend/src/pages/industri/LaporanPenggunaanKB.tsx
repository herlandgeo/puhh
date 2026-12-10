/**
 * Laporan Harian Penggunaan Kayu Bulat (ITCI.FRM.IND.01.09.00).
 *
 * Isinya batang yang dipakai produksi pada satu tanggal — diambil dari bahan
 * baku tiap produksi, bukan diketik ulang. Cetakannya mengikuti formulir
 * resmi: dua kolom berdampingan, 76 baris per halaman.
 */
import { useEffect, useState } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { ClipboardList, Download, RefreshCw, Save, Trash2, FileText } from 'lucide-react'
import TombolPratinjau from '../../components/TombolPratinjau'
// angka di kartu ini mengikuti formulir cetaknya: volume 2 desimal
import { fmtVol as fmtV, fmtInt as fmtN, tglLokal } from '../../utils/fmt'
import { useConfirm } from '../../components/ConfirmModal'
import { useTpk, pTpk, useBisaTulis } from './kerangka'
import type { Rec } from '../../types/data'

export default function LaporanPenggunaanKB() {
  const bisaTulis = useBisaTulis()
  const { tpk } = useTpk()
  const hariIni = tglLokal()
  const [tanggal, setTanggal] = useState(hariIni)
  const [ttdId, setTtdId] = useState('')
  const [petugas, setPetugas] = useState<Rec[]>([])
  const [d, setD] = useState<Rec | null>(null)
  const [loading, setLoading] = useState(false)
  const [dl, setDl] = useState(false)
  const [simpan, setSimpan] = useState(false)
  const [tersimpan, setTersimpan] = useState<Rec[]>([])
  const konfirmasi = useConfirm()

  useEffect(() => {
    api.get('/industri/petugas-list').then(r => setPetugas(r.data || [])).catch(() => {})
  }, [])

  const muatDaftar = () => {
    api.get('/industri/penggunaan-kb/tersimpan', { params: pTpk(tpk) })
      .then(r => setTersimpan(r.data?.data || []))
      .catch(() => {})
  }
  useEffect(() => { muatDaftar() }, [tpk]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  useEffect(() => {
    if (!tanggal) return
    setLoading(true)
    api.get('/industri/penggunaan-kb', { params: pTpk(tpk, { tanggal }) })
      .then(r => {
        setD(r.data)
        // penanda tangan yang pernah disimpan untuk tanggal ini
        const k = r.data?.dokumen
        if (k?.ttd_id) setTtdId(String(k.ttd_id))
      })
      .catch(() => toast.error('Gagal memuat penggunaan kayu bulat'))
      .finally(() => setLoading(false))
  }, [tanggal, tpk])

  // URL unduhan dipakai bersama tombol pratinjau supaya isinya pasti sama
  const urlUnduh = () => {
    const p = new URLSearchParams({ tanggal })
    if (tpk) p.set('tpk', tpk)
    if (ttdId) p.set('ttd_id', ttdId)
    return `/api/industri/penggunaan-kb/download?${p}`
  }

  // Penanda tangan disimpan per tanggal, jadi tak perlu dipilih ulang tiap
  // laporan tanggal yang sama dicetak.
  const simpanKet = async () => {
    setSimpan(true)
    try {
      await api.post('/industri/penggunaan-kb',
        { tanggal, tpk: tpk || null, ttd_id: ttdId || null })
      toast.success('Laporan tanggal ini disimpan')
      muatDaftar()
    } catch { /* toast dari api.js */ } finally { setSimpan(false) }
  }

  const unduh = async () => {
    setDl(true)
    try {
      const res = await api.get('/industri/penggunaan-kb/download',
        { params: pTpk(tpk, { tanggal, ...(ttdId ? { ttd_id: ttdId } : {}) }),
          responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `Penggunaan_Kayu_Bulat_${tanggal}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch { /* toast dari api.js */ } finally { setDl(false) }
  }

  const rows = d?.data || []
  const rk = d?.ringkasan || {}

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-end gap-3"
        style={{ borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)' }}>
        <div className="flex items-center gap-2 mr-auto">
          <ClipboardList size={16} style={{ color: 'var(--c-accent)' }} />
          <div>
            <div className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
              Laporan Harian Penggunaan Kayu Bulat
            </div>
            <div className="text-xs" style={{ color: 'var(--c-text3)' }}>
              ITCI.FRM.IND.01.09.00 · batang yang dipakai produksi pada tanggal ini
            </div>
          </div>
        </div>
        <div>
          <label className="label">Tanggal</label>
          <input type="date" className="input" value={tanggal}
            onChange={e => setTanggal(e.target.value)} />
        </div>
        <div>
          <label className="label">Tanda tangan (GANISPH)</label>
          <select className="input" style={{ minWidth: 190 }} value={ttdId}
            onChange={e => setTtdId(e.target.value)}>
            <option value="">— Pilih petugas —</option>
            {petugas.map(p => (
              <option key={p.id} value={p.id}>{p.nama}{p.no_reg ? ` · ${p.no_reg}` : ''}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={simpanKet} disabled={simpan || !bisaTulis}>
          {simpan ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />} Simpan
        </button>
        <TombolPratinjau target={urlUnduh} judul="Pratinjau & cetak laporan harian" />
        <button className="btn btn-primary btn-sm" onClick={unduh} disabled={dl || !rows.length}>
          {dl ? <RefreshCw size={13} className="animate-spin" /> : <Download size={13} />} Unduh
        </button>
      </div>

      <div className="px-4 py-2 text-xs flex flex-wrap gap-4"
        style={{ borderBottom: '1px solid var(--c-border)', color: 'var(--c-text2)' }}>
        <span><b style={{ color: 'var(--c-text)' }}>{fmtN(rk.batang || 0)}</b> batang</span>
        <span><b style={{ color: 'var(--c-text)' }}>{fmtV(rk.volume_m3 || 0)}</b> m³</span>
        {(rk.per_jenis || []).map((j: Rec) => (
          <span key={j.jenis_produksi} style={{ textTransform: 'capitalize' }}>
            {j.jenis_produksi}: {fmtN(j.batang)} batang · {fmtV(j.volume_m3)} m³
          </span>
        ))}
      </div>

      {tersimpan.length > 0 && (
        <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <div className="text-xs font-bold mb-2" style={{ color: 'var(--c-text2)' }}>
            Laporan tersimpan — klik untuk membuka tanggalnya
          </div>
          <div className="flex flex-wrap gap-2">
            {tersimpan.map(t => (
              <div key={t.id}
                className="flex items-center gap-2 px-2 py-1 rounded-lg text-xs"
                style={{
                  border: '1px solid var(--c-border)',
                  background: t.tanggal === tanggal ? 'var(--c-surface2)' : 'transparent',
                }}>
                <button className="flex items-center gap-1.5"
                  onClick={() => setTanggal(t.tanggal)} title="Buka tanggal ini">
                  <FileText size={12} style={{ color: 'var(--c-accent)' }} />
                  <b>{t.tanggal}</b>
                  <span style={{ color: 'var(--c-text3)' }}>
                    {fmtN(t.batang)} batang · {fmtV(t.volume_m3)} m³
                    {t.ttd_nama ? ` · ${t.ttd_nama}` : ''}
                  </span>
                </button>
                <button title="Hapus keterangan tersimpan (data produksinya tetap)" disabled={!bisaTulis}
                  onClick={async () => {
                    const ok = await konfirmasi({
                      title: 'Hapus keterangan laporan',
                      message: `Hapus keterangan tersimpan untuk ${t.tanggal}? Data produksinya tidak terhapus.`,
                      confirmText: 'Ya, Hapus', variant: 'danger',
                    })
                    if (!ok) return
                    try {
                      await api.delete(`/industri/penggunaan-kb/tersimpan/${t.id}`)
                      muatDaftar()
                    } catch { /* toast dari api.js */ }
                  }}>
                  <Trash2 size={12} style={{ color: 'var(--t-merah-tx)' }} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto" style={{ maxHeight: 320 }}>
        <table className="tbl">
          <thead>
            <tr><th>No.</th><th>ID Batang</th><th>Jenis Kayu</th>
              <th className="num">Volume (m³)</th><th>Produksi</th><th>No. SKSHHK</th></tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-6" style={{ color: 'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-8" style={{ color: 'var(--c-text2)' }}>
                Tidak ada kayu bulat yang dipakai pada tanggal ini
              </td></tr>
            ) : rows.map((r: Rec, i: number) => (
              <tr key={i}>
                <td className="num">{i + 1}</td>
                <td className="font-mono text-xs">
                  {r.nomor_kayu || r.no_pohon}
                  {r.id_barcode && (
                    <div style={{ color: 'var(--c-text3)' }}>{r.id_barcode}</div>
                  )}
                </td>
                <td className="text-xs">{r.jenis || '-'}</td>
                <td className="num font-mono">{fmtV(r.volume_m3)}</td>
                <td className="text-xs" style={{ textTransform: 'capitalize' }}>{r.jenis_produksi}</td>
                <td className="font-mono text-xs" style={{ color: 'var(--c-text3)' }}>{r.no_skshhk || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/**
 * Rincian satu dokumen penjualan produk olahan: kepala dokumen + set ukuran.
 */
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../hooks/useAuth'
import { fmtVol4 as fmtV, fmtInt as fmtN, fmtVol as fmtT } from '../../utils/fmt'
import { useTpk, namaTpk, JENIS_META } from './kerangka'

import type { Rec } from '../../types/data'
import type { ReactNode } from 'react'
import { usePopupTutup } from '../../hooks/usePopupTutup'
// Rincian satu dokumen penjualan: kepala dokumen + seluruh set ukurannya.
export default function PenjualanDetailModal({ d, onClose, onChanged }: { d: Rec; onClose: () => void; onChanged: () => void }) {
  usePopupTutup(onClose)
  const { daftar } = useTpk()
  const h = d.header || {}
  const items = d.items || []
  const isGerg = h.jenis_produksi === 'gergajian'
  const totalVol = items.reduce((a: number, x: Rec) => a + (Number(x.volume_m3) || 0), 0)
  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }
  const val = { fontSize: 13, color: 'var(--c-text)' }

  const tgl = (v: any) => (v ? new Date(v).toLocaleDateString('id-ID') : '-')
  const waktu = (v: any) => (v ? new Date(v).toLocaleString('id-ID') : '-')

  const superadmin = useAuth().hasRole('superadmin')
  const [daftarPo, setDaftarPo] = useState<Rec[]>([])
  const [idPo, setIdPo] = useState<string>(String(h.id_po_customer || ''))
  const [menyimpan, setMenyimpan] = useState(false)
  useEffect(() => {
    if (!superadmin || !h.kode_pembeli) return
    api.get('/industri/po-pembeli', { params: { kode_pembeli: h.kode_pembeli } })
      .then(r => setDaftarPo(r.data || [])).catch(() => {})
  }, [superadmin, h.kode_pembeli])
  const simpanPo = async () => {
    setMenyimpan(true)
    try {
      await api.put('/industri/penjualan-olahan/po', { ids: d.ids || [h.id], id_po_customer: idPo ? Number(idPo) : null })
      toast.success('No. PO/Kontrak disimpan'); onChanged(); onClose()
    } catch { /* pesan galat sudah ditampilkan api.ts */ } finally { setMenyimpan(false) }
  }
  const ubahPo = () => (
    <div className="flex gap-1">
      <select className="input" aria-label="No. PO/Kontrak" value={idPo} onChange={e => setIdPo(e.target.value)}>
        <option value="">— Tanpa PO —</option>
        {daftarPo.map(p => <option key={p.id} value={p.id}>{p.no_po_kontrak} ({p.status})</option>)}
      </select>
      <button className="btn btn-primary btn-sm" onClick={simpanPo}
        disabled={menyimpan || idPo === String(h.id_po_customer || '')}>Simpan</button>
    </div>
  )

  // Seluruh keterangan dokumen, dikelompokkan supaya mudah dibaca.
  const bagian: [string, [string, ReactNode][]][] = [
    ['Dokumen', [
      ['Tanggal', tgl(h.tanggal)],
      ['No. Dokumen', h.no_dokumen || '-'],
      ['No. DKDS', h.no_dkds || '-'],
      ['No. DKO', h.no_dko || '-'],
      ['No. PO/Kontrak', superadmin && h.kode_pembeli ? ubahPo() : (h.no_po_customer || '-')],
      ['TPK', namaTpk(daftar, h.kode_tpk)],
      ['Jenis Produk', JENIS_META[h.jenis_produksi]?.label || h.jenis_produksi || '-'],
      ['Kelompok Jenis', h.kelompok_jenis
        ? (h.kelompok_jenis === 'RC' ? 'Rimba Campuran' : h.kelompok_jenis)
        : (items.length > 1 ? 'Campuran' : '-')],
    ]],
    ['Pembeli & Pengiriman', [
      ['Pembeli', h.pembeli || '-'],
      ['Kode Pembeli', h.kode_pembeli || '-'],
      ['Tujuan / Loka Bongkar', h.tujuan_bongkar || '-'],
      ['Alamat Loka Bongkar', h.alamat_bongkar || '-'],
      ['Alat Angkut', h.alat_angkut || '-'],
      ['Jenis Kendaraan', h.jenis_kendaraan || '-'],
      ['Identitas Alat Angkut', h.identitas_alat_angkut || '-'],
      ['Nama Pengemudi', h.nama_driver || '-'],
    ]],
    ['Volume & Nilai', [
      ['Volume Dokumen', h.volume_m3 != null ? `${fmtV(h.volume_m3)} m³` : '-'],
      ['Berat', h.berat_ton ? `${fmtT(h.berat_ton)} ton` : '-'],
      ['Harga Satuan', h.harga_satuan ? `Rp ${fmtN(Math.round(h.harga_satuan))} / m³` : '-'],
      ['Nilai', h.nilai ? `Rp ${fmtN(Math.round(h.nilai))}` : '-'],
    ]],
    ['Pencatatan', [
      ['Keterangan', h.keterangan || '-'],
      ['Diinput oleh', h.created_by || '-'],
      ['Waktu Input', waktu(h.created_at)],
      ['ID Penjualan', (d.ids || [h.id]).join(', ')],
    ]],
  ]

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,.5)' }} onClick={onClose}>
      <div className="card p-4 max-w-4xl w-full max-h-[85vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>
            Detail Penjualan #{h.id}
          </span>
          <button aria-label="Tutup" title="Tutup" className="btn btn-secondary btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        {bagian.map(([judul, isi]) => (
          <div key={judul} className="mb-3">
            <div className="text-xs font-bold uppercase tracking-wide mb-1.5"
              style={{ color: 'var(--c-text3)' }}>{judul}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {isi.map(([k, v]) => (
                <div key={k}>
                  <div style={lbl}>{k}</div>
                  <div style={val}
                    className={['Nilai', 'Volume Dokumen', 'Harga Satuan'].includes(k)
                      ? 'font-mono font-bold' : ''}>{v}</div>
                </div>
              ))}
            </div>
          </div>
        ))}

        {d.jml_dokumen > 1 && (
          <div className="rounded-lg p-2.5 mb-3 text-xs"
            style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)',
                     color: 'var(--c-text2)' }}>
            Nomor dokumen ini tercatat pada {d.jml_dokumen} baris penjualan
            {' '}(id {(d.ids || []).join(', ')}) dan ditampilkan menyatu di sini.
          </div>
        )}

        {(d.per_kelompok || []).length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            {d.per_kelompok.map((g: Rec) => (
              <div key={g.kelompok_jenis} className="rounded-lg p-2.5"
                style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text2)' }}>
                  {g.kelompok_jenis === 'RC' ? 'Rimba Campuran' : g.kelompok_jenis}
                </div>
                <div className="font-mono font-bold text-sm" style={{ color: 'var(--c-accent)' }}>
                  {fmtV(g.volume_m3)} m³
                </div>
                <div style={{ fontSize: 10, color: 'var(--c-text3)' }}>
                  {g.jml} set ukuran{g.berat_ton ? ` · ${fmtT(g.berat_ton)} ton` : ''}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--c-border)' }}>
          <div className="px-3 py-2 font-bold text-xs uppercase tracking-wide"
            style={{ background: 'var(--c-surface2)', color: 'var(--c-text2)' }}>
            Set Ukuran · {items.length} baris
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                {isGerg ? (
                  <tr>
                    <th>Kelompok</th><th>Jenis Kayu</th><th>No. Po.KO</th>
                    <th>Ukuran (T×L×P)</th><th className="num">Keping</th>
                    <th className="num">Volume (m³)</th><th>Keterangan</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Kelompok</th><th>No. Po.KO</th>
                    <th className="num">Berat (ton)</th><th className="num">Volume (m³)</th>
                    <th>Keterangan</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr><td colSpan={isGerg ? 7 : 5} className="text-center py-6"
                    style={{ color: 'var(--c-text2)' }}>
                    Penjualan ini belum punya rincian volume.
                  </td></tr>
                ) : items.map((x: Rec) => isGerg ? (
                  <tr key={x.id}>
                    <td className="text-xs">{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                    <td className="text-xs">{x.jenis_kayu || '-'}</td>
                    <td className="font-mono text-xs">{x.no_po_ko || '-'}</td>
                    <td className="font-mono text-xs" style={{ color: x.tanpa_rincian ? 'var(--c-text3)' : undefined }}>
                      {x.tebal_cm != null
                        ? `${fmtT(x.tebal_cm)}×${fmtT(x.lebar_cm)}×${fmtT(x.panjang_m)}`
                        : (x.tanpa_rincian ? 'tanpa set ukuran' : '-')}
                    </td>
                    <td className="num font-mono">{x.jumlah_keping != null ? fmtN(x.jumlah_keping) : '-'}</td>
                    <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                    <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{x.keterangan || '-'}</td>
                  </tr>
                ) : (
                  <tr key={x.id}>
                    <td className="text-xs">{x.kelompok_jenis === 'RC' ? 'Rimba Campuran' : (x.kelompok_jenis || '-')}</td>
                    <td className="font-mono text-xs">{x.no_po_ko || '-'}</td>
                    <td className="num font-mono">{x.berat_ton != null ? fmtT(x.berat_ton) : '-'}</td>
                    <td className="num font-mono font-bold">{fmtV(x.volume_m3)}</td>
                    <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{x.keterangan || '-'}</td>
                  </tr>
                ))}
                {items.length > 0 && (
                  <tr style={{ background: 'var(--c-surface2)', fontWeight: 700 }}>
                    <td colSpan={isGerg ? 5 : 3} className="text-xs text-right">Total</td>
                    <td className="num font-mono font-bold">{fmtV(totalVol)}</td>
                    <td></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {items.length > 0 && Math.abs(totalVol - (Number(h.volume_m3) || 0)) > 1e-4 && (
          <div className="mt-3 rounded-lg p-2.5 text-xs"
            style={{ background: 'var(--t-kuning-bg3)', border: '1px solid #fcd34d', color: '#92400e' }}>
            Volume pada dokumen {fmtV(h.volume_m3)} m³ berbeda dengan jumlah set ukurannya
            {' '}({fmtV(totalVol)} m³).
          </div>
        )}
      </div>
    </div>
  )
}

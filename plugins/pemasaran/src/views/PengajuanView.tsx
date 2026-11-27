/** Pengajuan saya (modul Pemasaran): status persetujuan tiap kiriman buyers, PO, dan harga. */
import { api, type PengajuanSaya } from '../api'
import { fmtTgl } from '../domain/pemasaran'
import { Kosong, Lencana, Pesan, useMuat } from '../ui'

export default function PengajuanView() {
  const { data, galat, memuat, muatUlang } = useMuat(() => api.pengajuan(), [])
  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat…</Kosong> : null
  const rows: PengajuanSaya[] = data.data
  if (rows.length === 0) return <Kosong>Belum ada pengajuan. Input buyer, PO, atau harga dari menu Pembeli & Kontrak.</Kosong>
  return (
    <div className="tampil">
      <div className="baris-alat">
        <p className="redup">Pengajuan menjadi data resmi hanya setelah disetujui. Yang ditolak bisa diajukan ulang dengan perbaikan.</p>
        <div className="dorong" />
        <button className="btn" onClick={muatUlang}>Muat ulang</button>
      </div>
      <div className="tabel-wadah">
        <table className="tabel">
          <thead><tr><th>No.</th><th>Diajukan</th><th>Permintaan</th><th>Status</th><th>Diputus oleh</th><th>Catatan</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td className="mono">{r.id}</td>
                <td>{fmtTgl(r.diajukan_pada)}</td>
                <td>{r.ringkasan}</td>
                <td><Lencana status={r.status} /></td>
                <td>{r.diputus_nama ?? '—'}</td>
                <td className="redup">{r.catatan ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

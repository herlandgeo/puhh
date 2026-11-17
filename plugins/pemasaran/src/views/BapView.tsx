/** Berita Acara (BAP) draft: klik baris untuk melihat detail BA di pop-up. */
import { useMemo, useState } from 'react'
import { ambilPratinjauHtml, api, type BapRow } from '../api'
import { bersihkanHtml } from '../html'
import { fmtAngka, fmtTgl } from '../domain/pemasaran'
import { Kosong, Modal, Pesan, useMuat } from '../ui'

export default function BapView() {
  const { data, galat, memuat, muatUlang } = useMuat(() => api.bap(), [])
  const [cari, setCari] = useState('')
  const [detail, setDetail] = useState<{ judul: string; html: string } | null>(null)
  const [sibuk, setSibuk] = useState<string | null>(null)
  const [kabar, setKabar] = useState<string | null>(null)

  const baris = useMemo(() => {
    const q = cari.trim().toLowerCase()
    const semua = data ?? []
    return q ? semua.filter(b => `${b.nomor_ba ?? ''} ${b.id_ba} ${b.pihak_kedua ?? ''}`.toLowerCase().includes(q)) : semua
  }, [data, cari])

  async function bukaDetail(b: BapRow) {
    setSibuk(b.id_ba); setKabar(null)
    try {
      const html = await ambilPratinjauHtml(`/api/laporan/bap/${encodeURIComponent(b.id_ba)}/preview`)
      setDetail({ judul: b.nomor_ba ?? b.id_ba, html: bersihkanHtml(html) })
    } catch (e) {
      setKabar(e instanceof Error ? e.message : 'Detail BA gagal dibuka')
    } finally {
      setSibuk(null)
    }
  }

  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data && memuat) return <Kosong>Memuat BAP…</Kosong>
  if (!data || data.length === 0) return <Kosong>Belum ada Berita Acara.</Kosong>

  return (
    <div className="tampil">
      <div className="baris-alat">
        <input className="input" placeholder="Cari nomor BA atau pembeli" value={cari} onChange={e => setCari(e.target.value)} />
        <div className="dorong" />
        <span className="redup">{baris.length} dari {data.length} BA · klik baris untuk detail</span>
      </div>
      {kabar && <Pesan jenis="galat">{kabar}</Pesan>}
      <div className="tabel-wadah">
        <table className="tabel bebas tabel-klik">
          <thead>
            <tr>
              <th>No. BA</th><th>Jenis</th><th>Tanggal</th><th>Pihak pertama</th><th>Pihak kedua</th>
              <th className="num">Batang</th><th className="num">Volume (m³)</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {baris.map(b => (
              <tr key={b.id_ba} onClick={() => bukaDetail(b)} className={sibuk === b.id_ba ? 'sedang-buka' : ''}>
                <td className="mono">{b.nomor_ba ?? b.id_ba}</td>
                <td>{b.jenis_ba ?? '—'}</td>
                <td>{fmtTgl(b.tanggal_ba)}</td>
                <td>{b.pihak_pertama ?? '—'}</td>
                <td>{b.pihak_kedua ?? '—'}</td>
                <td className="num">{fmtAngka(b.jumlah_batang, 0)}</td>
                <td className="num">{fmtAngka(b.total_volume_m3)}</td>
                <td><span className={`lencana ${b.status === 'Draft' ? 'l-ditinjau' : 'l-disetujui'}`}>{b.status ?? '—'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <Modal judul={`Detail BA ${detail.judul}`} onTutup={() => setDetail(null)}>
          <div className="pratinjau-html" dangerouslySetInnerHTML={{ __html: detail.html }} />
        </Modal>
      )}
    </div>
  )
}

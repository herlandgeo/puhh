/** Berita Acara (BAP): daftar & detail diambil dari hasil Laporan BAP (JSON), bukan dirender ulang
 *  dari dokumen Word. Pratinjau cetak hanya dibuka bila diminta. */
import { useMemo, useState } from 'react'
import { api, bukaPratinjauDiTab, type BapDetail, type BapRow } from '../api'
import { fmtAngka, fmtTgl } from '../domain/pemasaran'
import { Kosong, Modal, Pesan, useMuat } from '../ui'

export default function BapView() {
  const { data, galat, memuat, muatUlang } = useMuat(() => api.bap(), [])
  const [cari, setCari] = useState('')
  const [detail, setDetail] = useState<BapDetail | null>(null)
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
      setDetail(await api.bapDetail(b.id_ba))
    } catch (e) {
      setKabar(e instanceof Error ? e.message : 'Detail BA gagal dibuka')
    } finally {
      setSibuk(null)
    }
  }

  async function pratinjau(idBa: string) {
    setKabar(null)
    try {
      await bukaPratinjauDiTab(`/api/laporan/bap/${encodeURIComponent(idBa)}/preview`)
    } catch (e) {
      setKabar(e instanceof Error ? e.message : 'Pratinjau gagal dibuka')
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
        <Modal judul={`Detail BA ${detail.nomor_ba ?? detail.no_ba}`} onTutup={() => setDetail(null)}>
          <DetailBa ba={detail} onPratinjau={() => pratinjau(detail.no_ba)} />
        </Modal>
      )}
    </div>
  )
}

function DetailBa({ ba, onPratinjau }: { ba: BapDetail; onPratinjau: () => void }) {
  const bapb = ba.jenis_ba === 'PENGUKURAN_BERSAMA'
  const info: [string, string | null][] = [
    ['No. BA', ba.no_ba], ['Nomor dokumen', ba.nomor_ba], ['Tanggal', fmtTgl(ba.tanggal_ba)],
    ['Jenis', bapb ? 'BA Pengukuran Bersama' : 'BA Serah Terima Kayu'], ['Status', ba.status],
    ['Pihak 1 (GANISPH)', ba.pihak_pertama], ['Pihak 2 (Penerima)', ba.pihak_kedua], ['Pembeli', ba.pembeli],
    ['No. SKSHHK', ba.no_skshhk], ['Total batang', fmtAngka(ba.total_batang, 0)],
    ['Total volume', `${fmtAngka(ba.total_volume)} m³`], ['Perihal', ba.perihal],
    ['Alamat tujuan', ba.alamat_pembeli], ['Tujuan', ba.tujuan_pembeli], ['Lokasi bongkar', ba.lokasi_bongkar],
  ]
  return (
    <div className="tampil">
      <div className="baris-alat">
        <div className="dorong" />
        <button className="btn tipis" onClick={onPratinjau}>Pratinjau &amp; cetak</button>
      </div>
      <div className="tabel-wadah">
        <table className="tabel bebas">
          <tbody>
            {info.map(([l, v]) => <tr key={l}><th>{l}</th><td>{v || '—'}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="tabel-wadah">
        <table className="tabel">
          <thead>
            <tr>
              <th className="num">#</th><th>ID Barcode</th><th>Jenis</th><th>Kelompok</th>
              {bapb && <><th className="num">Ø pangkal</th><th className="num">Ø ujung</th></>}
              <th className="num">Ø rata (cm)</th><th className="num">Panjang (m)</th><th className="num">Volume (m³)</th><th>Keterangan</th>
            </tr>
          </thead>
          <tbody>
            {ba.batang.map((b, i) => (
              <tr key={i}>
                <td className="num">{i + 1}</td>
                <td className="mono">{b.id_barcode || b.id_kayu || '—'}</td>
                <td>{b.jenis ?? '—'}</td>
                <td>{b.kelompok_jenis ?? '—'}</td>
                {bapb && <><td className="num">{fmtAngka(b.diameter_pangkal_cm, 0)}</td><td className="num">{fmtAngka(b.diameter_ujung_cm, 0)}</td></>}
                <td className="num">{fmtAngka(b.diameter_rata_cm, 0)}</td>
                <td className="num">{fmtAngka(b.panjang_m, 0)}</td>
                <td className="num">{fmtAngka(b.volume_m3)}</td>
                <td>{b.keterangan ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

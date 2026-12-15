/** Informasi laporan untuk pemasaran: BAP, PSDH/DR, rekap penjualan, dan nominal penjualan. Hanya baca. */
import { useState } from 'react'
import { api, type BapRow, type NominalData, type PsdhData, type RekapData } from '../api'
import { angka, daftarTahun, fmtAngka, fmtRp, fmtTgl } from '../domain/pemasaran'
import { Kartu, Kosong, Pesan, useMuat } from '../ui'
import RekapBulananView from './RekapBulananView'
import BapView from './BapView'

type Sub = 'nominal' | 'rekap' | 'rekapbulan' | 'psdh' | 'bap'
const SUB: { kunci: Sub; label: string }[] = [
  { kunci: 'nominal', label: 'Nominal penjualan' },
  { kunci: 'rekap', label: 'Rekap penjualan' },
  { kunci: 'rekapbulan', label: 'Rekap bulanan' },
  { kunci: 'psdh', label: 'PSDH / DR' },
  { kunci: 'bap', label: 'BAP' },
]

export default function LaporanView() {
  const [sub, setSub] = useState<Sub>('nominal')
  const tahun = new Date().getFullYear()
  const [pilihTahun, setPilihTahun] = useState(tahun)
  const tahunList = daftarTahun(tahun)

  return (
    <div className="tampil">
      <div className="baris-alat">
        <div className="tab-sub">
          {SUB.map(s => (
            <button key={s.kunci} className={sub === s.kunci ? 'aktif' : ''} onClick={() => setSub(s.kunci)}>{s.label}</button>
          ))}
        </div>
        <div className="dorong" />
        {sub !== 'bap' && (
          <label className="pilih-tahun">Tahun
            <select className="input" value={pilihTahun} onChange={e => setPilihTahun(Number(e.target.value))}>
              {tahunList.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
      </div>
      {sub === 'nominal' && <Nominal tahun={pilihTahun} />}
      {sub === 'rekap' && <Rekap tahun={pilihTahun} />}
      {sub === 'psdh' && <Psdh tahun={pilihTahun} />}
      {sub === 'rekapbulan' && <RekapBulananView tahun={pilihTahun} />}
      {sub === 'bap' && <BapView />}
    </div>
  )
}

function Nominal({ tahun }: { tahun: number }) {
  const { data, galat, memuat, muatUlang } = useMuat<NominalData>(() => api.nominal(tahun), [tahun])
  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat…</Kosong> : null
  return (
    <>
      <div className="kartu-baris">
        <Kartu label="Volume terjual" nilai={`${fmtAngka(data.grand_total_vol)} m³`} />
        <Kartu label="Nominal penjualan" nilai={fmtRp(data.grand_total_nominal)} />
        <Kartu label="Kuota kontrak" nilai={`${fmtAngka(data.grand_total_rencana)} m³`} sub="seluruh PO (awal + perpanjangan)" />
      </div>
      {data.customers.length === 0 ? <Kosong>Belum ada penjualan tahun {tahun}.</Kosong> : (
        <div className="tabel-wadah">
          <table className="tabel">
            <thead><tr><th>Buyer</th><th className="num">Volume (m³)</th><th className="num">Nominal</th><th className="num">Rencana</th></tr></thead>
            <tbody>
              {data.customers.map(c => (
                <tr key={c.id_customer}>
                  <td>{c.customer ?? '—'}</td>
                  <td className="num">{fmtAngka(c.total_vol)}</td>
                  <td className="num">{fmtRp(c.total_nominal)}</td>
                  <td className="num">{fmtRp(c.total_rencana)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function Rekap({ tahun }: { tahun: number }) {
  const { data, galat, memuat, muatUlang } = useMuat<RekapData>(() => api.rekap(tahun), [tahun])
  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat…</Kosong> : null
  return (
    <>
      <h3>Per pembeli</h3>
      {data.per_pembeli.length === 0 ? <Kosong>Belum ada penjualan tahun {tahun}.</Kosong> : (
        <div className="tabel-wadah">
          <table className="tabel">
            <thead><tr><th>Pembeli</th><th className="num">SKSHHK</th><th className="num">Batang</th><th className="num">Meranti (m³)</th><th className="num">RC (m³)</th><th className="num">Total (m³)</th></tr></thead>
            <tbody>
              {data.per_pembeli.map((p, i) => (
                <tr key={`${p.pembeli}-${i}`}>
                  <td>{p.pembeli ?? '—'}</td>
                  <td className="num">{fmtAngka(p.jml_skshhk, 0)}</td>
                  <td className="num">{fmtAngka(p.batang, 0)}</td>
                  <td className="num">{fmtAngka(p.meranti_volume)}</td>
                  <td className="num">{fmtAngka(p.rc_volume)}</td>
                  <td className="num">{fmtAngka(p.volume)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>Per bulan</h3>
      <div className="tabel-wadah">
        <table className="tabel">
          <thead><tr><th>Bulan</th><th className="num">SKSHHK</th><th className="num">Batang</th><th className="num">Volume (m³)</th></tr></thead>
          <tbody>
            {data.per_bulan.map(b => (
              <tr key={b.bulan}>
                <td className="mono">{b.bulan}</td>
                <td className="num">{fmtAngka(b.jml_skshhk, 0)}</td>
                <td className="num">{fmtAngka(b.batang, 0)}</td>
                <td className="num">{fmtAngka(b.volume)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="redup">Total tahun ini: {fmtAngka(data.summary.volume ?? data.summary.total_volume ?? 0)} m³</p>
    </>
  )
}

function Psdh({ tahun }: { tahun: number }) {
  const dari = `${tahun}-01-01`
  const ke = `${tahun}-12-31`
  const { data, galat, memuat, muatUlang } = useMuat<PsdhData>(() => api.psdh(dari, ke), [tahun])
  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat…</Kosong> : null
  const estPsdh = data.rows.reduce((s, r) => s + angka(r.estimasi_psdh_idr), 0)
  const estDr = data.rows.reduce((s, r) => s + angka(r.estimasi_dr_idr), 0)
  return (
    <>
      <div className="kartu-baris">
        <Kartu label="Estimasi PSDH" nilai={fmtRp(estPsdh)} />
        <Kartu label="Estimasi DR" nilai={fmtRp(estDr)} />
        <Kartu label="SKSHHK" nilai={fmtAngka(data.rows.length, 0)} />
      </div>
      {data.rows.length === 0 ? <Kosong>Belum ada data PSDH/DR tahun {tahun}.</Kosong> : (
        <div className="tabel-wadah">
          <table className="tabel">
            <thead><tr><th>No. SKSHHK</th><th>Tanggal</th><th>Pembeli</th><th>Jenis</th><th>Sortimen</th><th className="num">Volume (m³)</th><th className="num">PSDH (Rp)</th><th className="num">DR (Rp)</th><th>Status PSDH</th><th>Status DR</th></tr></thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={`${r.no_skshhk}-${i}`}>
                  <td className="mono">{r.no_skshhk ?? '—'}</td>
                  <td>{fmtTgl(r.tanggal_skshhk)}</td>
                  <td>{r.pembeli ?? '—'}</td>
                  <td>{r.jenis ?? '—'}</td>
                  <td>{r.sortimen ?? '—'}</td>
                  <td className="num">{fmtAngka(r.volume_m3)}</td>
                  <td className="num">{fmtRp(r.estimasi_psdh_idr)}</td>
                  <td className="num">{fmtRp(r.estimasi_dr_idr)}</td>
                  <td>{r.status_psdh ?? '—'}</td>
                  <td>{r.status_dr ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="redup">Estimasi memakai tarif per No. LHP. Yang belum bertarif tampil kosong pada laporan aplikasi.</p>
    </>
  )
}


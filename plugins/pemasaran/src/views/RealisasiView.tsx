/** Realisasi & rencana penjualan per kontrak (PO) untuk satu buyer. Hanya baca. */
import { Fragment, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type Buyer } from '../api'
import { angka, fmtAngka, fmtRp, fmtTgl, pecahKontrak, persenTercapai, realisasiPo, rencanaBaris, ringkasKontrak, sisaKontrak, type BarisKontrak, type PoRealisasi } from '../domain/pemasaran'
import { Kartu, Kosong, Pesan, useMuat } from '../ui'

export default function RealisasiView() {
  const buyers = useMuat(() => api.buyers(), [])
  const [idBuyer, setIdBuyer] = useState<number | null>(null)
  const pilih = idBuyer ?? buyers.data?.[0]?.id ?? null

  return (
    <div className="tampil">
      <div className="baris-alat">
        <label className="pilih-tahun">Buyer
          <select className="input" value={pilih ?? ''} onChange={e => setIdBuyer(Number(e.target.value))} disabled={!buyers.data?.length}>
            {(buyers.data ?? []).map((b: Buyer) => <option key={b.id} value={b.id}>{b.nama_customer}</option>)}
          </select>
        </label>
      </div>
      {buyers.galat && <Pesan jenis="galat">{buyers.galat}</Pesan>}
      {!buyers.data && buyers.memuat && <Kosong>Memuat buyer…</Kosong>}
      {pilih !== null && <Kontrak key={pilih} idBuyer={pilih} />}
    </div>
  )
}

function Kontrak({ idBuyer }: { idBuyer: number }) {
  const { data, galat, memuat, muatUlang } = useMuat(async () => {
    const r = await api.rekapPo(idBuyer)
    const pp = await Promise.all(r.per_po.map(p => api.perpanjangan(idBuyer, p.id).catch(() => [])))
    return { per_po: r.per_po, pp }
  }, [idBuyer])
  // tiap PO = baris kontrak awal + baris tiap perpanjangan (sama dengan daftar di menu Kontrak)
  const kelompok = useMemo(() => (data?.per_po ?? []).map((p, i) => ({
    po: realisasiPo([p])[0], baris: pecahKontrak(p, data?.pp[i] ?? []),
  })), [data])
  const semua = useMemo(() => kelompok.flatMap(k => k.baris), [kelompok])
  const ringkas = useMemo(() => ringkasKontrak(semua, kelompok.reduce((s, k) => s + angka(k.po.pemasukan_blok), 0)), [semua, kelompok])
  // realisasi yang memuat kayu olahan ditulis 4 desimal
  const desimal = kelompok.some(k => angka(k.po.olahan_volume)) ? 4 : 2
  const grafik = useMemo(() => kelompok.map(({ po, baris }) => ({
    po: po.no_po_kontrak,
    kontrak: baris.reduce((s, b) => s + b.kontrak_meranti + b.kontrak_rc, 0),
    realisasi: angka(po.volume_meranti) + angka(po.volume_rc),
  })), [kelompok])

  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat kontrak…</Kosong> : null
  if (kelompok.length === 0) return <Kosong>Belum ada PO/kontrak untuk buyer ini.</Kosong>

  const sel = (b: BarisKontrak, d: number) => (
    <>
      <td>{fmtTgl(b.tgl_mulai)} – {fmtTgl(b.tgl_berakhir)}</td>
      <td className="num">{b.awal ? '' : '+'}{fmtAngka(b.kontrak_meranti)} / {b.awal ? '' : '+'}{fmtAngka(b.kontrak_rc)}</td>
      <td className="num">{fmtAngka(b.realisasi_meranti, d)} / {fmtAngka(b.realisasi_rc, d)}</td>
      <td className="num">{fmtAngka(sisaKontrak(b.kontrak_meranti, b.realisasi_meranti), d)} / {fmtAngka(sisaKontrak(b.kontrak_rc, b.realisasi_rc), d)}</td>
      <td className="num">{fmtAngka(persenTercapai(b.realisasi_meranti + b.realisasi_rc, b.kontrak_meranti + b.kontrak_rc), 1)}%</td>
      <td className="num">{fmtRp(b.harga_meranti)} / {fmtRp(b.harga_rc)}</td>
      <td className="num">{fmtRp(rencanaBaris(b))}</td>
    </>
  )

  return (
    <>
      <div className="kartu-baris">
        <Kartu label="Kontrak" nilai={`${fmtAngka(ringkas.kontrak)} m³`} sub={`${kelompok.length} PO/kontrak (awal + perpanjangan)`} />
        <Kartu label="Realisasi" nilai={`${fmtAngka(ringkas.realisasi, desimal)} m³`} sub={`${fmtAngka(ringkas.persen, 1)}% tercapai`} />
        <Kartu label="Sisa kontrak" nilai={`${fmtAngka(ringkas.sisa, desimal)} m³`} sub="belum terjual" />
        <Kartu label="Pemasukan" nilai={fmtRp(ringkas.pemasukan)} sub="dari penjualan kontrak" />
        <Kartu label="Rencana" nilai={fmtRp(ringkas.rencana)} sub="nilai sisa × harga kontrak" />
      </div>

      <section className="kartu-grafik">
        <h3>Kontrak vs realisasi per PO (m³)</h3>
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={grafik} margin={{ top: 8, right: 12, left: 0, bottom: 40 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="po" fontSize={10} interval={0} angle={-20} textAnchor="end" height={70} />
            <YAxis fontSize={11} />
            <Tooltip formatter={(v: number) => `${fmtAngka(v, desimal)} m³`} />
            <Legend />
            <Bar dataKey="kontrak" name="Kontrak" fill="#94a3b8" />
            <Bar dataKey="realisasi" name="Realisasi" fill="#2563eb" />
          </BarChart>
        </ResponsiveContainer>
      </section>

      <div className="tabel-wadah">
        <table className="tabel">
          <thead>
            <tr>
              <th>No. PO/Kontrak</th><th>Status</th><th>Masa berlaku</th>
              <th className="num">Kontrak M/RC (m³)</th><th className="num">Realisasi M/RC (m³)</th>
              <th className="num">Sisa M/RC (m³)</th><th className="num">% tercapai</th>
              <th className="num">Harga M/RC (Rp/m³)</th><th className="num">Rencana (Rp)</th><th className="num">Pemasukan</th>
              <th className="num">Kayu olahan (m³)</th>
            </tr>
          </thead>
          <tbody>
            {kelompok.map(({ po, baris }) => {
              const d = angka(po.olahan_volume) ? 4 : 2
              const jumlah = ringkasKontrak(baris, angka(po.pemasukan_blok))
              const km = baris.reduce((s, b) => s + b.kontrak_meranti, 0)
              const kr = baris.reduce((s, b) => s + b.kontrak_rc, 0)
              return (
                <Fragment key={po.id}>
                  {baris.map(b => (
                    <tr key={b.kunci}>
                      <td className={b.awal ? 'mono' : ''}>{b.awal ? <b>{b.label}</b> : b.label}</td>
                      <td>{b.awal ? po.status_po ?? '—' : ''}</td>
                      {sel(b, d)}
                      <td className="num">{b.awal && baris.length === 1 ? fmtRp(po.pemasukan_blok) : ''}</td>
                      <td className="num">{b.awal && baris.length === 1 && angka(po.olahan_volume) ? fmtAngka(po.olahan_volume, 4) : ''}</td>
                    </tr>
                  ))}
                  {baris.length > 1 && (
                    <tr className="redup">
                      <td colSpan={3}>Total kontrak (awal + perpanjangan)</td>
                      <td className="num"><b>{fmtAngka(km)} / {fmtAngka(kr)}</b></td>
                      <td className="num"><b>{fmtAngka(po.volume_meranti, d)} / {fmtAngka(po.volume_rc, d)}</b></td>
                      <td className="num"><b>{fmtAngka(sisaKontrak(km, po.volume_meranti), d)} / {fmtAngka(sisaKontrak(kr, po.volume_rc), d)}</b></td>
                      <td className="num"><b>{fmtAngka(jumlah.persen, 1)}%</b></td>
                      <td></td>
                      <td className="num"><b>{fmtRp(jumlah.rencana)}</b></td>
                      <td className="num"><b>{fmtRp(po.pemasukan_blok)}</b></td>
                      <td className="num">{angka(po.olahan_volume) ? fmtAngka(po.olahan_volume, 4) : '—'}</td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="redup">Kontrak = volume awal PO ditambah volume tiap perpanjangan, sama dengan daftar di menu Kontrak. Realisasi PO diisikan berurutan: kontrak awal dulu, lalu tiap perpanjangan; kelebihan di atas seluruh kuota tercatat di baris terakhir. Rencana = sisa volume baris itu × harganya (harga perpanjangan kosong = harga PO). Pemasukan = nominal seluruh penjualan PO ini, termasuk kayu olahan Portal Industri (Meranti/RC) yang memilih PO ini.</p>
    </>
  )
}

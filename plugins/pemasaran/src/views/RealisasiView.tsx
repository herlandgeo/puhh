/** Realisasi & rencana penjualan per kontrak (PO) untuk satu buyer. Hanya baca. */
import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type Buyer } from '../api'
import { angka, fmtAngka, fmtRp, fmtTgl, nilaiRencana, persenTercapai, pisahBlokPerpanjangan, ringkasKontrak, sisaKontrak, type PoRealisasi } from '../domain/pemasaran'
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
  const { data, galat, memuat, muatUlang } = useMuat(() => api.rekapPo(idBuyer), [idBuyer])
  const po = useMemo(() => pisahBlokPerpanjangan(data?.per_po ?? []), [data])
  const ringkas = useMemo(() => ringkasKontrak(po), [po])
  // realisasi yang memuat kayu olahan ditulis 4 desimal
  const des = (p: PoRealisasi) => (angka(p.olahan_volume) ? 4 : 2)
  const desimal = po.some(p => angka(p.olahan_volume)) ? 4 : 2
  const grafik = useMemo(() => po.map((p: PoRealisasi) => ({
    po: p.no_po_kontrak,
    kontrak: angka(p.volume_kontrak_meranti) + angka(p.volume_kontrak_rc),
    realisasi: angka(p.volume_meranti) + angka(p.volume_rc),
  })), [po])

  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (!data) return memuat ? <Kosong>Memuat kontrak…</Kosong> : null
  if (po.length === 0) return <Kosong>Belum ada PO/kontrak untuk buyer ini.</Kosong>

  return (
    <>
      <div className="kartu-baris">
        <Kartu label="Kontrak" nilai={`${fmtAngka(ringkas.kontrak)} m³`} sub={`${po.length} PO/kontrak`} />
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
              <th>No. PO/Kontrak</th><th>Masa berlaku</th><th>Status</th>
              <th className="num">Kontrak M/RC (m³)</th><th className="num">Realisasi M/RC (m³)</th>
              <th className="num">Sisa M/RC (m³)</th><th className="num">% tercapai</th>
              <th className="num">Harga M/RC (Rp/m³)</th><th className="num">Rencana (Rp)</th><th className="num">Pemasukan</th>
              <th className="num">Kayu olahan (m³)</th>
            </tr>
          </thead>
          <tbody>
            {po.map((p: PoRealisasi) => (
              <tr key={p.id}>
                <td className="mono">{p.no_po_kontrak}</td>
                <td>{fmtTgl(p.tgl_mulai)} – {fmtTgl(p.tgl_berakhir)}</td>
                <td>{p.status_po ?? '—'}</td>
                <td className="num">{fmtAngka(p.volume_kontrak_meranti)} / {fmtAngka(p.volume_kontrak_rc)}</td>
                <td className="num">{fmtAngka(p.volume_meranti, des(p))} / {fmtAngka(p.volume_rc, des(p))}</td>
                <td className="num">{fmtAngka(sisaKontrak(p.volume_kontrak_meranti, p.volume_meranti), des(p))} / {fmtAngka(sisaKontrak(p.volume_kontrak_rc, p.volume_rc), des(p))}</td>
                <td className="num">{fmtAngka(persenTercapai(angka(p.volume_meranti) + angka(p.volume_rc), angka(p.volume_kontrak_meranti) + angka(p.volume_kontrak_rc)), 1)}%</td>
                <td className="num">{fmtRp(p.harga_meranti_rp)} / {fmtRp(p.harga_rc_rp)}</td>
                <td className="num">{fmtRp(nilaiRencana(p))}</td>
                <td className="num">{fmtRp(p.pemasukan_blok)}</td>
                <td className="num">{angka(p.olahan_volume) ? fmtAngka(p.olahan_volume, 4) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="redup">Realisasi dihitung dari penjualan yang tercatat terhadap PO ini; blok yang hanya ada di perpanjangan punya baris kuota sendiri. Rencana = volume kontrak yang belum terjual × harga yang berlaku. Pemasukan = nominal seluruh penjualan PO ini. Realisasi sudah termasuk kayu olahan Portal Industri (Meranti/RC) yang memilih PO ini; kolom Kayu olahan menunjukkan volumenya.</p>
    </>
  )
}

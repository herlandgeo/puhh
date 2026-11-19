/** Stok kayu: total ≥ 40 cm (utama) dan stok 30–39 cm (terpisah). Batang utuh AKTIF + potongan bucking AKTIF bila induknya masuk rentang. */
import { useMemo, useState } from 'react'
import { api } from '../api'
import {
  angka, DIAMETER_MIN, fmtAngka, lengkapiKelas, ringkasPerKelompok, saringBatang,
  type StokKelas, type StokKelompok, type StokTotal,
} from '../domain/pemasaran'
import { Kartu, Kosong, Pesan, useMuat } from '../ui'

type Mulai = 30 | 40

export default function StokView() {
  const [cari, setCari] = useState('')
  // filter diameter: 40 cm up (bawaan, dengan 30–39 cm terpisah) atau 30 cm up (gabungan)
  const [min, setMin] = useState<Mulai>(DIAMETER_MIN)
  const { data, galat, memuat, muatUlang } = useMuat(() => api.stok(500, min), [min])
  const batang = useMemo(() => (data ? saringBatang(data.batang, cari) : []), [data, cari])

  if (galat) return <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>
  if (memuat && !data) return <Kosong>Memuat stok…</Kosong>
  if (!data) return null

  return (
    <div className="tampil">
      <div className="baris-alat">
        <label className="pilih-tahun">Mulai diameter
          <select className="input" value={min} onChange={e => setMin(Number(e.target.value) === 30 ? 30 : 40)}>
            <option value={40}>{DIAMETER_MIN} cm up</option>
            <option value={30}>30 cm up</option>
          </select>
        </label>
        {memuat && <span className="redup">Memuat…</span>}
      </div>

      <section className="blok">
        <h3>Stok {min} cm up</h3>
        <p className="catatan">Potongan bucking ikut stok bila diameter induknya ≥ {min} cm.</p>
        <StokBagian total={data.total} kelas={lengkapiKelas(data.per_kelas)} kelompok={data.per_kelompok} />
      </section>

      {min === DIAMETER_MIN && (
        <section className="blok">
          <h3>Stok 30–39 cm <span className="redup">(terpisah dari total {DIAMETER_MIN} cm up)</span></h3>
          <StokBagian total={data.kelas_30.total} kelas={data.kelas_30.per_kelas} kelompok={data.kelas_30.per_kelompok} />
        </section>
      )}

      <section className="blok">
        <div className="baris-alat">
          <h3>Daftar batang {min} cm up <span className="redup">({data.batang.length} dari {fmtAngka(data.total.batang, 0)}, urut volume)</span></h3>
          <div className="dorong" />
          <input className="input" placeholder="Cari ID, barcode, No. LHP" value={cari} onChange={e => setCari(e.target.value)} />
          <button className="btn" onClick={muatUlang}>Muat ulang</button>
        </div>
        {batang.length === 0 ? <Kosong>Tidak ada batang yang cocok.</Kosong> : (
          <div className="tabel-wadah">
            <table className="tabel">
              <thead>
                <tr>
                  <th>ID</th><th>Asal</th><th>Kelompok</th><th>No. LHP</th><th>Barcode</th>
                  <th className="num">Diameter (cm)</th><th className="num">Volume (m³)</th>
                </tr>
              </thead>
              <tbody>
                {batang.map(b => (
                  <tr key={`${b.asal}-${b.id}`}>
                    <td className="mono">{b.id}</td>
                    <td>{b.asal === 'bucking' ? 'Bucking' : 'Batang'}</td>
                    <td>{b.kelompok_jenis ?? '—'}</td>
                    <td className="mono">{b.no_lhp ?? '—'}</td>
                    <td className="mono">{b.id_barcode ?? '—'}</td>
                    <td className="num">{fmtAngka(b.diameter, 1)}</td>
                    <td className="num">{fmtAngka(angka(b.volume))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

/** Satu rentang diameter: strip KPI, lalu tabel per kelompok jenis dengan baris jumlah. */
function StokBagian({ total, kelas, kelompok }: { total: StokTotal; kelas: StokKelas[] | { kelas: string; batang: number; volume: number }[]; kelompok: StokKelompok[] }) {
  const rk = useMemo(() => ringkasPerKelompok(kelompok), [kelompok])
  const jumlah = useMemo(() => rk.reduce(
    (t, k) => ({ batang: t.batang + k.batang, utuh: t.utuh + k.batangUtuh, bucking: t.bucking + k.dariBucking, volume: t.volume + k.volume }),
    { batang: 0, utuh: 0, bucking: 0, volume: 0 }), [rk])

  return (
    <>
      <div className="kartu-baris">
        <Kartu label="Batang" nilai={fmtAngka(total.batang, 0)} sub={`${fmtAngka(total.dari_bucking, 0)} dari bucking`} />
        <Kartu label="Volume" nilai={`${fmtAngka(total.volume)} m³`} />
        {kelas.map(k => <Kartu key={k.kelas} label={k.kelas} nilai={`${fmtAngka(k.volume)} m³`} sub={`${fmtAngka(k.batang, 0)} batang`} />)}
      </div>
      {rk.length === 0 ? <Kosong>Belum ada stok di rentang ini.</Kosong> : (
        <div className="tabel-wadah">
          <table className="tabel rapi">
            <thead>
              <tr>
                <th>Kelompok jenis</th>
                <th className="num">Batang utuh</th>
                <th className="num">Dari bucking</th>
                <th className="num">Total batang</th>
                <th className="num">Volume (m³)</th>
                <th className="num">Porsi</th>
              </tr>
            </thead>
            <tbody>
              {rk.map(k => {
                const porsi = jumlah.volume > 0 ? (k.volume / jumlah.volume) * 100 : 0
                return (
                  <tr key={k.kelompok}>
                    <td className="nama-kelompok">{k.kelompok}</td>
                    <td className="num">{fmtAngka(k.batangUtuh, 0)}</td>
                    <td className="num">{fmtAngka(k.dariBucking, 0)}</td>
                    <td className="num">{fmtAngka(k.batang, 0)}</td>
                    <td className="num tebal">{fmtAngka(k.volume)}</td>
                    <td className="num porsi">
                      <span className="porsi-batang"><span style={{ width: `${porsi.toFixed(1)}%` }} /></span>
                      {fmtAngka(porsi, 1)}%
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Jumlah</td>
                <td className="num">{fmtAngka(jumlah.utuh, 0)}</td>
                <td className="num">{fmtAngka(jumlah.bucking, 0)}</td>
                <td className="num">{fmtAngka(jumlah.batang, 0)}</td>
                <td className="num tebal">{fmtAngka(jumlah.volume)}</td>
                <td className="num">100,0%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  )
}


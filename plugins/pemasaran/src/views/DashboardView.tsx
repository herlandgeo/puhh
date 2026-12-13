/** Dashboard pemasaran: stok, penjualan per bulan, nominal per buyer, mutasi stok. PDF & Excel dibuat dari data yang sama. */
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, bukaPdfLaporan, unduhPdfLaporan, type MutasiData, type NominalData, type RekapData } from '../api'
import { angka, bangunLaporan, daftarTahun, DIAMETER_MIN, fmtAngka, fmtRp, lengkapiKelas, mutasiBulanan, nominalPerBuyer, rencanaBuyer, type StokData } from '../domain/pemasaran'
import { buatExcelBase64 } from '../ekspor'
import { unduhBiner } from '../puhh'
import { Kartu, Kosong, Pesan, useMuat } from '../ui'

const WARNA = { navy: '#1e3a5f', biru: '#2563eb', kuning: '#f59e0b', hijau: '#16a34a', abu: '#94a3b8' }

interface Ringkas { stok: StokData; rekap: RekapData; nominal: NominalData; mutasi: MutasiData }

async function muatRingkas(tahun: number): Promise<Ringkas> {
  const [stok, rekap, nominal, mutasi] = await Promise.all([api.stok(1), api.rekap(tahun), api.nominal(tahun), api.mutasi(tahun)])
  return { stok, rekap, nominal, mutasi }
}

export default function DashboardView() {
  const sekarang = new Date()
  const [tahun, setTahun] = useState(sekarang.getFullYear())
  const [sibuk, setSibuk] = useState<string | null>(null)
  const [kabar, setKabar] = useState<string | null>(null)
  const { data, galat, memuat, muatUlang } = useMuat(() => muatRingkas(tahun), [tahun])

  /** Laporan dibangun dari data yang sedang tampil (bukan kueri ulang). */
  function laporan(r: Ringkas) {
    return bangunLaporan({
      tahun,
      dibuat: new Date().toLocaleString('id-ID'),
      stok: r.stok,
      bulan: r.rekap.per_bulan,
      nominal: r.nominal,
      pembeli: r.rekap.per_pembeli,
      mutasi: r.mutasi.bulan,
    })
  }

  async function kerjakan(kunci: string, tugas: () => Promise<void>, sukses: string) {
    setSibuk(kunci); setKabar(null)
    try { await tugas(); setKabar(sukses) }
    catch (e) { setKabar(e instanceof Error ? e.message : 'Gagal membuat laporan') }
    finally { setSibuk(null) }
  }

  return (
    <div className="tampil">
      <div className="baris-alat">
        <label className="pilih-tahun">Tahun
          <select className="input" value={tahun} onChange={e => setTahun(Number(e.target.value))}>
            {daftarTahun(sekarang.getFullYear()).map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <div className="dorong" />
        <button className="btn" disabled={!!sibuk || !data}
          onClick={() => data && kerjakan('pdf', () => bukaPdfLaporan(laporan(data)), 'PDF dibuka di tab baru.')}>
          {sibuk === 'pdf' ? 'Menyiapkan…' : 'Pratinjau PDF'}
        </button>
        <button className="btn" disabled={!!sibuk || !data}
          onClick={() => data && kerjakan('unduh-pdf', () => unduhPdfLaporan(laporan(data)), 'PDF diunduh.')}>Unduh PDF</button>
        <button className="btn utama" disabled={!!sibuk || !data}
          onClick={() => data && kerjakan('xlsx', async () => {
            const l = laporan(data)
            unduhBiner(`laporan-pemasaran-${tahun}.xlsx`, buatExcelBase64(l), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          }, 'Excel diunduh.')}>Unduh Excel</button>
      </div>
      {kabar && <Pesan jenis="kabar">{kabar}</Pesan>}

      {galat && <Pesan jenis="galat">{galat} <button className="btn tipis" onClick={muatUlang}>Muat ulang</button></Pesan>}
      {!data && memuat && <Kosong>Memuat dashboard…</Kosong>}
      {data && <Isi r={data} tahun={tahun} />}
    </div>
  )
}

function Isi({ r, tahun }: { r: Ringkas; tahun: number }) {
  const kelas = lengkapiKelas(r.stok.per_kelas)
  const total = r.stok.total
  const kelas30 = r.stok.kelas_30.total
  const bulanLabel = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const perBulan = bulanLabel.map((label, k) => {
    const kunci = `${tahun}-${String(k + 1).padStart(2, '0')}`
    return { bulan: label, volume: angka(r.rekap.per_bulan.find(b => b.bulan === kunci)?.volume) }
  })
  const perBuyer = nominalPerBuyer(r.nominal.customers, tahun).map(b => ({ buyer: b.buyer, nominal: b.nominal_jt, rencana: b.rencana_jt }))
  const nilaiKontrak = r.nominal.customers.reduce((s, c) => s + rencanaBuyer(c, tahun), 0)
  const mutasi = mutasiBulanan(r.mutasi.bulan)
  const jm = mutasi.reduce((t, m) => ({ masuk: t.masuk + m.masuk, bucking: t.bucking + m.bucking, jual: t.jual + m.jual, afkir: t.afkir + m.afkir }),
    { masuk: 0, bucking: 0, jual: 0, afkir: 0 })
  const perPembeli = [...r.rekap.per_pembeli]
    .sort((a, b) => angka(b.volume) - angka(a.volume))
    .slice(0, 8)
    .map(p => ({ pembeli: p.pembeli ?? '—', meranti: angka(p.meranti_volume), rc: angka(p.rc_volume) }))

  return (
    <>
      <div className="kartu-baris">
        <Kartu label={`Stok ${DIAMETER_MIN} cm up`} nilai={`${fmtAngka(total.volume)} m³`} sub={`${fmtAngka(total.batang, 0)} batang`} />
        <Kartu label="Stok 30–39 cm" nilai={`${fmtAngka(kelas30.volume)} m³`} sub={`${fmtAngka(kelas30.batang, 0)} batang`} />
        <Kartu label={`Penjualan ${tahun}`} nilai={`${fmtAngka(r.nominal.grand_total_vol)} m³`} sub="volume terjual" />
        <Kartu label="Nominal penjualan" nilai={fmtRp(r.nominal.grand_total_nominal)} sub="sesuai harga kontrak" />
        <Kartu label="Nilai kontrak" nilai={fmtRp(nilaiKontrak)} sub={`kuota × harga, PO berlaku ${tahun}`} />
      </div>

      <div className="grid-grafik">
        <section className="kartu-grafik">
          <h3>Stok {DIAMETER_MIN} cm up per kelas diameter</h3>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={kelas} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="kelas" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip formatter={(v: number) => `${fmtAngka(v)} m³`} />
              <Bar dataKey="volume" name="Volume (m³)" fill={WARNA.biru} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </section>

        <section className="kartu-grafik">
          <h3>Penjualan per bulan ({tahun})</h3>
          {perBulan.every(b => b.volume === 0) ? <Kosong>Belum ada penjualan tahun {tahun}.</Kosong> : (
            <ResponsiveContainer width="100%" height={230}>
              <BarChart data={perBulan} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="bulan" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip formatter={(v: number) => `${fmtAngka(v)} m³`} />
                <Bar dataKey="volume" name="Volume (m³)" fill={WARNA.navy} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>

        <section className="kartu-grafik">
          <h3>Nominal per buyer (juta Rp)</h3>
          {perBuyer.length === 0 ? <Kosong>Belum ada nominal.</Kosong> : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={perBuyer} layout="vertical" margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" fontSize={11} />
                <YAxis type="category" dataKey="buyer" width={120} fontSize={10} />
                <Tooltip formatter={(v: number) => `Rp ${fmtAngka(v)} jt`} />
                <Legend />
                <Bar dataKey="nominal" name="Nominal" fill={WARNA.hijau} radius={[0, 4, 4, 0]} />
                <Bar dataKey="rencana" name="Rencana (nilai kontrak)" fill={WARNA.kuning} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
          <p className="redup">Rencana = kuota kontrak × harganya (awal & tiap perpanjangan) untuk PO yang berlaku pada {tahun}.</p>
        </section>

        <section className="kartu-grafik">
          <h3>Volume per pembeli (Meranti & RC)</h3>
          {perPembeli.length === 0 ? <Kosong>Belum ada penjualan.</Kosong> : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={perPembeli} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="pembeli" fontSize={10} interval={0} angle={-20} textAnchor="end" height={60} />
                <YAxis fontSize={11} />
                <Tooltip formatter={(v: number) => `${fmtAngka(v)} m³`} />
                <Legend />
                <Bar dataKey="meranti" name="Meranti" fill={WARNA.navy} radius={[4, 4, 0, 0]} />
                <Bar dataKey="rc" name="RC" fill={WARNA.abu} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>

      <section className="kartu-grafik">
        <h3>Mutasi stok {DIAMETER_MIN} cm up ({tahun}, m³)</h3>
        {mutasi.length === 0 ? <Kosong>Belum ada data mutasi tahun {tahun}.</Kosong> : (
          <>
            <ResponsiveContainer width="100%" height={250}>
              <ComposedChart data={mutasi} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip formatter={(v: number) => `${fmtAngka(v)} m³`} />
                <Legend />
                <Bar dataKey="masuk" name="Masuk (LHP)" fill={WARNA.hijau} radius={[4, 4, 0, 0]} />
                <Bar dataKey="jual" name="Terjual" fill={WARNA.kuning} radius={[4, 4, 0, 0]} />
                <Line dataKey="akhir" name="Stok akhir" stroke={WARNA.navy} strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
            <div className="tabel-wadah">
              <table className="tabel">
                <thead>
                  <tr>
                    <th>Bulan</th><th className="num">Stok awal</th><th className="num">Masuk (LHP)</th>
                    <th className="num">Bucking (±)</th><th className="num">Terjual</th><th className="num">Afkir/DKDS</th><th className="num">Stok akhir</th>
                  </tr>
                </thead>
                <tbody>
                  {mutasi.map(m => (
                    <tr key={m.bulan}>
                      <td>{m.label}</td><td className="num">{fmtAngka(m.awal)}</td><td className="num">{fmtAngka(m.masuk)}</td>
                      <td className="num">{fmtAngka(m.bucking)}</td><td className="num">{fmtAngka(m.jual)}</td>
                      <td className="num">{fmtAngka(m.afkir)}</td><td className="num">{fmtAngka(m.akhir)}</td>
                    </tr>
                  ))}
                  <tr className="redup">
                    <td><b>Jumlah</b></td><td className="num"><b>{fmtAngka(mutasi[0].awal)}</b></td>
                    <td className="num"><b>{fmtAngka(jm.masuk)}</b></td><td className="num"><b>{fmtAngka(jm.bucking)}</b></td>
                    <td className="num"><b>{fmtAngka(jm.jual)}</b></td><td className="num"><b>{fmtAngka(jm.afkir)}</b></td>
                    <td className="num"><b>{fmtAngka(mutasi[mutasi.length - 1].akhir)}</b></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="redup">Stok awal + masuk ± bucking − terjual − afkir = stok akhir. Bucking = volume potongan masuk dikurangi batang induk yang dipotong. Terjual menurut tanggal SKSHHK; kayu {DIAMETER_MIN} cm up menurut diameter batang/potongannya sendiri.</p>
          </>
        )}
      </section>
    </>
  )
}

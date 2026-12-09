/** Akses per bagian (akses.rs): matriks modul × bagian. Berlaku untuk user yang tidak dibatasi sendiri. */
import { useEffect, useState } from 'react'
import api, { tampilGalat } from '../utils/api'

interface Bagian { nama: string; terbatas: boolean; modul: string[]; jumlah_user: number }
interface Data { bagian: Bagian[]; pilihan: { kunci: string; nama: string }[] }

export default function AksesBagian() {
  const [data, setData] = useState<Data | null>(null)
  const [kirim, setKirim] = useState(false)
  const muat = () => api.get<Data>('/bagian').then(r => setData(r.data)).catch(e => tampilGalat(e, 'Gagal memuat bagian'))
  useEffect(() => { muat() }, [])

  async function simpan(b: Pick<Bagian, 'nama' | 'terbatas' | 'modul'>) {
    setKirim(true)
    try {
      await api.put('/bagian', { nama: b.nama, terbatas: b.terbatas, modul: b.modul })
      await muat()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan bagian') } finally { setKirim(false) }
  }

  if (!data) return null
  return (
    <div className="card p-5 space-y-3">
      <h3 className="font-display font-bold text-sm" style={{ color: 'var(--c-text2)' }}>AKSES PER BAGIAN</h3>
      <p className="text-xs" style={{ color: 'var(--c-text2)' }}>
        Centang <b>Batasi</b> lalu modul yang boleh dibuka bagian itu. Daftar bagian ditambah/diubah di Master Data → Bagian; bagian tiap user dipilih di form user.
        Tombol input/ubah/hapus tetap mengikuti role.
      </p>
      <div className="overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Modul</th>
              {data.bagian.map(b => <th key={b.nama}>{b.nama}<div className="font-normal">{b.jumlah_user} user</div></th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>Batasi</b></td>
              {data.bagian.map(b => (
                <td key={b.nama} className="text-center">
                  <input type="checkbox" aria-label={`Batasi ${b.nama}`} disabled={kirim} checked={b.terbatas}
                    onChange={e => simpan({
                      ...b, terbatas: e.target.checked,
                      // mulai dari semua modul tercentang: anggota bagian tidak langsung terkunci dari semuanya
                      modul: e.target.checked && b.modul.length === 0 ? data.pilihan.map(p => p.kunci) : b.modul,
                    })} />
                </td>
              ))}
            </tr>
            {data.pilihan.map(p => (
              <tr key={p.kunci}>
                <td>{p.nama}</td>
                {data.bagian.map(b => (
                  <td key={b.nama} className="text-center">
                    <input type="checkbox" aria-label={`${p.nama} untuk ${b.nama}`} disabled={kirim || !b.terbatas}
                      checked={!b.terbatas || b.modul.includes(p.kunci)}
                      onChange={e => simpan({ ...b, modul: e.target.checked ? [...b.modul, p.kunci] : b.modul.filter(k => k !== p.kunci) })} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

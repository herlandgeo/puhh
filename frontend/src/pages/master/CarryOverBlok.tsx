/**
 * Pindahkan sisa pohon LHC per petak ke blok Carry Over, atau kembali dari blok CO ke blok asalnya.
 */
import { useState } from 'react'
import toast from 'react-hot-toast'
import api, { menungguPersetujuan } from '../../utils/api'
import { useConfirm } from '../../components/ConfirmModal'
import { fmtInt } from '../../utils/fmt'
import { FormCard } from './shared'
import type { Rec } from '../../types/data'

export function CarryOverBlok({ blok, onClose, onSelesai }: { blok: Rec[]; onClose: () => void; onSelesai: () => void }) {
  const konfirmasi = useConfirm()
  const [asal, setAsal] = useState('')
  const [info, setInfo] = useState<Rec | null>(null)
  const [pilih, setPilih] = useState<string[]>([])
  const [sibuk, setSibuk] = useState(false)
  const url = (k: string) => `/master/blok/${encodeURIComponent(k)}/carry-over`

  const muat = async (kode: string) => {
    setAsal(kode); setInfo(null); setPilih([])
    if (!kode) return
    try { const { data } = await api.get(url(kode)); setInfo(data) } catch {}
  }

  const bisa = (p: Rec) => !p.terkunci && Number(p.pindah) > 0
  // yang bisa dipindahkan tampil paling atas
  const petak: Rec[] = [...(info?.petak ?? [])].sort((a: Rec, b: Rec) => Number(bisa(b)) - Number(bisa(a)))
  const bisaDipilih = petak.filter(bisa).map(p => String(p.petak))
  const jumlah = petak.filter(p => pilih.includes(p.petak)).reduce((n, p) => n + Number(p.pindah), 0)

  const proses = async () => {
    const pesan = `${fmtInt(jumlah)} pohon di petak ${pilih.join(', ')} dipindahkan dari ${asal} ke ${info?.tujuan} (Tahun RKT ${info?.tahun_rkt}).`
    if (!(await konfirmasi({ title: 'Pindahkan Petak', message: pesan, confirmText: 'Ya, Pindahkan' }))) return
    setSibuk(true)
    try {
      const res = await api.post(url(asal), { petak: pilih })
      if (!menungguPersetujuan(res)) toast.success(`${fmtInt(res.data.jumlah)} pohon pindah ke ${res.data.tujuan}`)
      onSelesai()
    } catch {} finally { setSibuk(false) }
  }

  return (
    <FormCard title="Carry Over Petak" onClose={onClose}>
      <label className="label" htmlFor="co-asal">Blok asal (pilih blok CO untuk memindahkan balik)</label>
      <select id="co-asal" className="input" value={asal} onChange={e => muat(e.target.value)}>
        <option value="">— Pilih blok —</option>
        {blok.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
      </select>

      {info && (
        <>
          <p className="my-2 text-sm">Tujuan: <b className="font-mono">{info.tujuan}</b> · Tahun RKT {info.tahun_rkt}.
            Petak yang sudah ada di Buku Ukur/LHP tidak bisa dipindahkan; pohon yang sudah diukur tetap di blok asal.</p>
          <div className="overflow-auto" style={{ maxHeight: 280 }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Pilih semua petak" disabled={!bisaDipilih.length}
                    checked={!!bisaDipilih.length && pilih.length === bisaDipilih.length}
                    onChange={e => setPilih(e.target.checked ? bisaDipilih : [])}/></th>
                  <th>Petak</th><th className="num">Pohon pindah</th><th className="num">Sudah diukur</th><th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {petak.map(p => (
                  <tr key={p.petak}>
                    <td><input type="checkbox" aria-label={`Pilih petak ${p.petak}`} disabled={!bisa(p)} checked={pilih.includes(p.petak)}
                      onChange={e => setPilih(s => e.target.checked ? [...s, p.petak] : s.filter(x => x !== p.petak))}/></td>
                    <td>{p.petak}</td>
                    <td className="num">{fmtInt(bisa(p) ? p.pindah : 0)}</td>
                    <td className="num">{fmtInt(p.tinggal)}</td>
                    <td>{p.terkunci ? 'Sudah ada di Buku Ukur/LHP' : Number(p.pindah) ? '' : 'Tidak ada sisa pohon'}</td>
                  </tr>
                ))}
                {!petak.length && <tr><td colSpan={5}>Belum ada data</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex justify-end gap-2 mt-3">
        <button onClick={onClose} className="btn btn-secondary btn-sm">Batal</button>
        <button onClick={proses} disabled={sibuk || !pilih.length} className="btn btn-primary btn-sm">
          {sibuk ? 'Memindahkan…' : `Pindahkan ${fmtInt(jumlah)} pohon`}
        </button>
      </div>
    </FormCard>
  )
}

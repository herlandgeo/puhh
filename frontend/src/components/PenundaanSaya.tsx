import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import { NAMA_MODUL } from '../config/persetujuan'
import type { Rec } from '../types/data'

/** Id pengajuan yang sudah ditutup pengguna (tetap tertutup setelah aplikasi dibuka ulang). */
const KUNCI_TUTUP = 'sipuhh_tahan_tutup'
function bacaTutup(): number[] {
  try { return JSON.parse(localStorage.getItem(KUNCI_TUTUP) || '[]') } catch { return [] }
}

/**
 * Input saya yang masih menunggu persetujuan (lingkup=saya, status terbuka). Tampil di atas
 * halaman sampai diputus atau ditutup (X). Pengajuan baru selalu tampil lagi. Pengajuan plugin
 * tidak ditampilkan (id-nya dari tabel lain, dibatalkan lewat menu Plugin).
 */
export default function PenundaanSaya() {
  const [daftar, setDaftar] = useState<Rec[]>([])
  const [tutup, setTutup] = useState<number[]>(bacaTutup)
  const [sibuk, setSibuk] = useState<number | null>(null)
  const muat = useCallback(() => {
    api.get('/persetujuan', { params: { lingkup: 'saya', status: 'terbuka' }, silent: true })
      .then(r => setDaftar(((r.data?.data || []) as Rec[]).filter(p => p.modul !== 'plugin')))
      .catch(() => {})
  }, [])
  // basis data jauh: tidak dimuat ulang tiap pindah layar; pengajuan baru memicu 'sipuhh:tahan', sisanya tiap menit
  useEffect(() => { muat() }, [muat])
  useEffect(() => {
    window.addEventListener('sipuhh:tahan', muat)
    const t = setInterval(muat, 60000)
    return () => { window.removeEventListener('sipuhh:tahan', muat); clearInterval(t) }
  }, [muat])

  const tampil = daftar.filter(r => !tutup.includes(r.id))
  const tutupBanner = () => {
    const n = [...new Set([...tutup, ...tampil.map(r => r.id as number)])]
    localStorage.setItem(KUNCI_TUTUP, JSON.stringify(n))
    setTutup(n)
  }

  const batal = async (r: Rec) => {
    setSibuk(r.id)
    try {
      await api.post('/persetujuan/' + r.id + '/batal')
      toast.success('Pengajuan dibatalkan')
      muat()
    } catch (e) { tampilGalat(e, 'Gagal membatalkan pengajuan') }
    finally { setSibuk(null) }
  }

  if (!tampil.length) return null
  return (
    <div className="card p-2 mb-2 border-amber-500/50 bg-amber-500/10 text-xs text-amber-300 space-y-1">
      <div className="font-semibold flex items-center gap-1">
        <Clock size={12} />
        <span className="flex-1">{tampil.length} input Anda menunggu persetujuan. Data belum tersimpan sampai disetujui.</span>
        <button type="button" onClick={tutupBanner} title="Tutup" aria-label="Tutup pemberitahuan"
          className="p-0.5 rounded hover:bg-amber-500/20"><X size={13} /></button>
      </div>
      {tampil.slice(0, 5).map(r => (
        <div key={r.id} className="flex items-center gap-2">
          <span className="flex-1 truncate" title={String(r.ringkasan || '')}>
            {NAMA_MODUL[r.modul] || r.modul} · {r.ringkasan}
          </span>
          <button className="btn btn-secondary btn-sm" disabled={sibuk === r.id} onClick={() => batal(r)}>Batalkan</button>
        </div>
      ))}
      {tampil.length > 5 && <div>dan {tampil.length - 5} lainnya</div>}
      <Link to="/persetujuan" className="underline">Lihat semua di Persetujuan</Link>
    </div>
  )
}

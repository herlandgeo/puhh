/**
 * Pembatasan akses per user (akses.rs): superadmin menentukan modul & plugin yang boleh dibuka.
 * Dicentang = boleh. Jika "Batasi akses" dimatikan, user kembali mengikuti matriks role (tanpa batas).
 */
import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'

interface Pilihan { kunci: string; nama: string }
interface AksesUser { terbatas: boolean; modul: string[]; pilihan: Pilihan[]; bagian: string | null; daftar_bagian: string[] }

export default function AksesModulForm({ userId, username, onClose }: { userId: number; username: string; onClose: () => void }) {
  const [data, setData] = useState<AksesUser | null>(null)
  const [terbatas, setTerbatas] = useState(false)
  const [pilih, setPilih] = useState<Set<string>>(new Set())
  const [kirim, setKirim] = useState(false)
  const [bagian, setBagian] = useState('')

  useEffect(() => {
    api.get<AksesUser>(`/user/${userId}/akses`)
      .then(r => { setData(r.data); setTerbatas(r.data.terbatas); setPilih(new Set(r.data.modul)); setBagian(r.data.bagian ?? '') })
      .catch(e => { tampilGalat(e, 'Gagal memuat akses user'); onClose() })
  }, [userId, onClose])

  const plugin = useMemo(() => (data?.pilihan ?? []).filter(p => p.kunci.startsWith('plugin:')), [data])
  const inti = useMemo(() => (data?.pilihan ?? []).filter(p => !p.kunci.startsWith('plugin:')), [data])

  function ubah(kunci: string, on: boolean) {
    setPilih(prev => {
      const n = new Set(prev)
      if (on) n.add(kunci); else n.delete(kunci)
      return n
    })
  }

  async function simpan() {
    setKirim(true)
    try {
      await api.put(`/user/${userId}/akses`, { terbatas, modul: [...pilih], bagian })
      toast.success(terbatas ? `Akses ${username} dibatasi (${pilih.size} modul)` : bagian ? `${username} mengikuti akses bagian ${bagian}` : `Akses ${username} tanpa batas`)
      onClose()
    } catch (e) {
      tampilGalat(e, 'Gagal menyimpan akses')
    } finally {
      setKirim(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="card p-5 w-full max-w-xl space-y-3 max-h-[85vh] overflow-auto" onClick={e => e.stopPropagation()}>
        <div className="font-semibold text-sm">Akses modul — <span className="font-mono">{username}</span></div>
        {!data ? <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Memuat…</div> : (
          <>
            <div>
              <label className="label">Bagian</label>
              <select className="input" value={bagian} onChange={e => setBagian(e.target.value)}>
                <option value="">— Tanpa bagian —</option>
                {data.daftar_bagian.map(b => <option key={b}>{b}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={terbatas} onChange={e => setTerbatas(e.target.checked)} />
              Batasi khusus user ini (menggantikan akses bagiannya)
            </label>
            <p className="text-xs" style={{ color: 'var(--c-text2)' }}>
              Batasan ini tambahan dari hak role: user tetap hanya bisa melakukan yang diizinkan Hak Akses. Jika dimatikan, user mengikuti akses bagiannya (tanpa bagian = tanpa batas).
            </p>
            <div className={terbatas ? '' : 'opacity-50 pointer-events-none'}>
              <div className="text-xs font-semibold mb-1">Modul aplikasi</div>
              <div className="grid grid-cols-2 gap-1 text-sm">
                {inti.map(p => (
                  <label key={p.kunci} className="flex items-center gap-2">
                    <input type="checkbox" checked={pilih.has(p.kunci)} onChange={e => ubah(p.kunci, e.target.checked)} />
                    {p.nama}
                  </label>
                ))}
              </div>
              {plugin.length > 0 && (
                <>
                  <div className="text-xs font-semibold mt-3 mb-1">Plugin</div>
                  <div className="grid grid-cols-2 gap-1 text-sm">
                    {plugin.map(p => (
                      <label key={p.kunci} className="flex items-center gap-2">
                        <input type="checkbox" checked={pilih.has(p.kunci)} onChange={e => ubah(p.kunci, e.target.checked)} />
                        {p.nama}
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="btn btn-secondary btn-sm">Batal</button>
          <button onClick={simpan} disabled={kirim || !data} className="btn btn-primary btn-sm">
            {kirim ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </div>
    </div>
  )
}

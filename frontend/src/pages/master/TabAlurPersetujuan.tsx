/**
 * Master Data → Alur Persetujuan (superadmin saja; backend `GET/PUT /api/persetujuan/alur`).
 * Per modul: aktif atau tidak, PENINJAU (review, boleh kosong) dan PENYETUJU (approval, wajib bila
 * aktif). Saat aktif, input selain superadmin pada modul itu ditahan sampai disetujui.
 */
import { useEffect, useState } from 'react'
import { ShieldCheck, Save, RefreshCw, X } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import Spinner from '../../components/Spinner'

interface AlurModul { modul: string; nama: string; cakupan: string; aktif: boolean; peninjau: number[]; penyetuju: number[] }
interface Akun { id: number; username: string; nama?: string; role: string }

function PilihUser({ users, nilai, onUbah, placeholder }: { users: Akun[]; nilai: number[]; onUbah: (v: number[]) => void; placeholder: string }) {
  const sisa = users.filter(u => !nilai.includes(u.id))
  const nama = (id: number) => { const u = users.find(x => x.id === id); return u ? (u.nama || u.username) : `#${id}` }
  return (
    <div className="flex flex-wrap gap-1 items-center">
      {nilai.map(id => (
        <span key={id} className="badge badge-blue inline-flex items-center gap-1">
          {nama(id)}
          <button onClick={() => onUbah(nilai.filter(x => x !== id))} title="Hapus"><X size={11} /></button>
        </span>
      ))}
      <select className="input text-xs w-auto" value="" onChange={e => e.target.value && onUbah([...nilai, Number(e.target.value)])}>
        <option value="">{placeholder}</option>
        {sisa.map(u => <option key={u.id} value={u.id}>{u.nama || u.username} ({u.role})</option>)}
      </select>
    </div>
  )
}

export function TabAlurPersetujuan() {
  const [data, setData] = useState<AlurModul[] | null>(null)
  const [users, setUsers] = useState<Akun[]>([])
  const [ubah, setUbah] = useState(false)
  const [simpan, setSimpan] = useState(false)

  const muat = () => {
    setData(null)
    api.get<{ data: AlurModul[]; users: Akun[] }>('/persetujuan/alur')
      .then(r => { setData(r.data.data); setUsers(r.data.users); setUbah(false) })
      .catch(() => setData([]))
  }
  useEffect(() => { muat() }, [])

  const set = (modul: string, k: Partial<AlurModul>) => {
    setData(d => (d || []).map(x => x.modul === modul ? { ...x, ...k } : x)); setUbah(true)
  }

  const kirim = async () => {
    setSimpan(true)
    try {
      await api.put('/persetujuan/alur', { data })
      toast.success('Alur persetujuan disimpan')
      muat()
    } catch { /* toast dari api */ } finally { setSimpan(false) }
  }

  return (
    <div className="card p-3 space-y-3">
      <div className="flex items-center gap-2">
        <ShieldCheck size={16} style={{ color: 'var(--c-accent)' }} />
        <h3 className="font-semibold text-sm flex-1">Alur Persetujuan Input</h3>
        <button className="btn btn-secondary btn-sm" onClick={muat}><RefreshCw size={13} /> Muat ulang</button>
        <button className="btn btn-primary btn-sm" onClick={kirim} disabled={!ubah || simpan}>
          {simpan ? <Spinner size={13} /> : <Save size={13} />} Simpan
        </button>
      </div>
      <div className="text-xs space-y-1" style={{ color: 'var(--c-text2)' }}>
        <p>Modul yang <b>aktif</b>: setiap input (tambah, ubah, hapus, unggah) oleh selain superadmin tidak langsung masuk, melainkan
          menunggu di menu <b>Persetujuan</b>. <b>Peninjau</b> memeriksa lebih dulu (boleh dikosongkan), lalu <b>penyetuju</b> menyetujui
          — saat itu data dimasukkan dengan aturan pemeriksaan yang sama seperti input langsung — atau menolak dengan catatan.</p>
        <p>Pengaju tidak bisa meninjau/menyetujui pengajuannya sendiri. Superadmin selalu bisa meninjau &amp; menyetujui semua modul, dan
          inputnya sendiri tidak ditahan. Modul Plugin memakai antrean di menu Plugin → Review pengajuan; daftar di sini menentukan siapa
          yang boleh memeriksa dan memutusnya.</p>
      </div>
      {!data ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <table className="tbl">
          <thead><tr><th style={{ width: 70 }}>Aktif</th><th>Modul</th><th>Peninjau (review)</th><th>Penyetuju (approval)</th></tr></thead>
          <tbody>{data.map(m => (
            <tr key={m.modul}>
              <td className="text-center">
                {m.modul === 'plugin'
                  ? <span className="text-[11px]" style={{ color: 'var(--c-text3)' }}>selalu</span>
                  : <input type="checkbox" checked={m.aktif} onChange={e => set(m.modul, { aktif: e.target.checked })} />}
              </td>
              <td><div className="font-semibold">{m.nama}</div><div className="text-[11px]" style={{ color: 'var(--c-text3)' }}>{m.cakupan}</div></td>
              <td><PilihUser users={users} nilai={m.peninjau} onUbah={v => set(m.modul, { peninjau: v })} placeholder="+ peninjau" /></td>
              <td><PilihUser users={users} nilai={m.penyetuju} onUbah={v => set(m.modul, { penyetuju: v })} placeholder="+ penyetuju" /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  )
}

/**
 * Pengaturan → Plugin Aplikasi (superadmin): tambah plugin dari berkas paket `.puhhplugin`,
 * perbarui, copot, dan atur user yang boleh memakainya. Sebelum dipasang, layanan yang diminta
 * plugin (manifest.layanan) ditampilkan untuk disetujui. Backend: backend-rs/src/plugin_app.rs.
 */
import { useEffect, useRef, useState } from 'react'
import { Blocks, Upload, Trash2, Users, Search, ShieldCheck, Download, PackageCheck } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import toast from 'react-hot-toast'
import api from '../utils/api'
import Spinner, { Modal } from './Spinner'
import { useConfirm } from './ConfirmModal'
import { fmtTglSlashJam } from '../utils/fmt'
import type { Rec } from '../types/data'

interface Layanan { kunci: string; keterangan: string | null }
interface PluginApp {
  id: string; nama: string; versi: string; pembuat?: string; deskripsi?: string; layanan: Layanan[]
  ukuran: number; dipasang_pada: string | null; diperbarui_pada: string | null; jumlah_user: number | null
}
interface PratinjauPaket {
  id: string; nama: string; versi: string; pembuat?: string; deskripsi?: string; layanan: Layanan[]
  ukuran: number; versi_terpasang: string | null
}

export default function PengaturanPluginApp() {
  const [daftar, setDaftar] = useState<PluginApp[] | null>(null)
  const [akses, setAkses] = useState<PluginApp | null>(null)
  const [paket, setPaket] = useState<{ berkas?: File; bawaan?: string; info: PratinjauPaket } | null>(null)
  const [tersedia, setTersedia] = useState<PratinjauPaket[]>([])
  const [izinSemua, setIzinSemua] = useState(true)
  const { segarkan } = useAuth()
  const [sibuk, setSibuk] = useState(false)
  const pilih = useRef<HTMLInputElement>(null)
  const konfirmasi = useConfirm()
  const muat = () => api.get<{ plugins: PluginApp[]; tersedia: PratinjauPaket[] }>('/plugin-app')
    .then(r => { setDaftar(r.data.plugins); setTersedia(r.data.tersedia || []) }).catch(() => setDaftar([]))
  useEffect(() => { muat() }, [])

  const kirimBerkas = async (berkas: File, uji: boolean) => {
    const fd = new FormData()
    fd.append('file', berkas)
    const q = uji ? '?uji=1' : izinSemua ? '?izin_semua=1' : ''
    return (await api.post(`/plugin-app/unggah${q}`, fd, { silent: true })).data
  }
  const periksa = async (berkas: File) => {
    try { const d = await kirimBerkas(berkas, true); setPaket({ berkas, info: d.paket }) }
    catch (e) { toast.error(e.response?.data?.error || 'Paket tidak dapat dibaca') }
  }
  const pasang = async () => {
    if (!paket) return
    setSibuk(true)
    try {
      const d = paket.bawaan
        ? (await api.post(`/plugin-app/bawaan/${paket.bawaan}/pasang`, { izin_semua: izinSemua }, { silent: true })).data
        : await kirimBerkas(paket.berkas!, false)
      toast.success(d.diperbarui ? `${d.paket.nama} diperbarui ke v${d.paket.versi}`
        : `${d.paket.nama} terpasang${d.user_diberi_izin ? ` — ${d.user_diberi_izin} user diberi izin` : ''}. Buka lewat menu Plugin.`)
      setPaket(null); muat(); segarkan()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal memasang') }
    finally { setSibuk(false) }
  }
  const copot = async (p: PluginApp) => {
    if (!await konfirmasi({ title: 'Copot plugin?', message: `Menu ${p.nama} hilang untuk semua user dan izin user dihapus. Pengajuan yang sudah dikirim tetap tersimpan.`, confirmText: 'Copot', variant: 'danger' })) return
    try { await api.delete(`/plugin-app/${p.id}`); toast.success('Plugin dicopot'); muat() }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal mencopot') }
  }

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Blocks size={16} style={{ color: 'var(--c-accent)' }} />
        <h2 className="font-semibold">Plugin Aplikasi</h2>
        <div className="flex-1" />
        <button className="btn btn-primary btn-sm" onClick={() => pilih.current?.click()}><Upload size={13} /> Tambah dari berkas</button>
        <input ref={pilih} type="file" accept=".puhhplugin,.zip" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) periksa(f) }} />
      </div>
      <p className="text-xs" style={{ color: 'var(--c-text2)' }}>
        Plugin = berkas <code>.puhhplugin</code>. Plugin berjalan terkurung: tidak bisa mengakses basis data atau jaringan
        langsung, hanya memakai layanan bawaan aplikasi yang tercantum di manifest-nya. Menu plugin hanya tampil untuk user
        yang diberi izin (user perlu memuat ulang aplikasi setelah izin berubah).
      </p>
      {tersedia.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-semibold flex items-center gap-1"><PackageCheck size={13} /> Plugin siap pasang (bawaan aplikasi)</div>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
            {tersedia.map(t => {
              const sama = t.versi_terpasang === t.versi
              return (
                <div key={t.id} className="border rounded p-2 text-xs space-y-1" style={{ borderColor: 'var(--c-border)' }}>
                  <div><b>{t.nama}</b> <span style={{ color: 'var(--c-text2)' }}>v{t.versi}</span></div>
                  {t.deskripsi && <div style={{ color: 'var(--c-text2)' }}>{t.deskripsi}</div>}
                  {sama ? <span className="badge badge-green">Sudah terpasang</span>
                    : <button className="btn btn-primary btn-sm" onClick={() => setPaket({ bawaan: t.id, info: t })}>
                        <Download size={13} /> {t.versi_terpasang ? `Perbarui (terpasang v${t.versi_terpasang})` : 'Pasang'}
                      </button>}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {!daftar ? <div className="flex justify-center py-3"><Spinner /></div> : daftar.length === 0
        ? <div className="text-xs" style={{ color: 'var(--c-text2)' }}>Belum ada plugin terpasang.</div>
        : (
          <table className="tbl text-xs">
            <thead><tr><th>Plugin</th><th>Layanan dipakai</th><th>Dipasang</th><th className="num">User berizin</th><th /></tr></thead>
            <tbody>
              {daftar.map(p => (
                <tr key={p.id}>
                  <td><b>{p.nama}</b> <span className="font-mono" style={{ color: 'var(--c-text2)' }}>{p.id} v{p.versi}</span>
                    {p.pembuat && <div style={{ color: 'var(--c-text2)' }}>oleh {p.pembuat}</div>}
                    {p.deskripsi && <div style={{ color: 'var(--c-text2)' }}>{p.deskripsi}</div>}</td>
                  <td>{p.layanan.map(l => <div key={l.kunci} title={l.keterangan || ''}><code>{l.kunci}</code></div>)}</td>
                  <td>{fmtTglSlashJam(p.diperbarui_pada || p.dipasang_pada)}</td>
                  <td className="num">{p.jumlah_user ?? 0}</td>
                  <td className="whitespace-nowrap">
                    <button className="btn btn-secondary btn-sm mr-1" onClick={() => setAkses(p)}><Users size={13} /> Izin user</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => copot(p)}><Trash2 size={13} /> Copot</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

      {paket && (
        <Modal open onClose={() => setPaket(null)} title={paket.info.versi_terpasang ? 'Perbarui plugin' : 'Pasang plugin'} width="max-w-lg">
          <div className="space-y-2 text-xs">
            <div><b className="text-sm">{paket.info.nama}</b> <span className="font-mono">{paket.info.id} v{paket.info.versi}</span>
              {paket.info.versi_terpasang && <span className="badge badge-amber ml-1">terpasang v{paket.info.versi_terpasang}</span>}</div>
            {paket.info.pembuat && <div>Pembuat: {paket.info.pembuat}</div>}
            {paket.info.deskripsi && <div style={{ color: 'var(--c-text2)' }}>{paket.info.deskripsi}</div>}
            <div className="border rounded p-2 space-y-1" style={{ borderColor: 'var(--c-border)' }}>
              <div className="font-semibold flex items-center gap-1"><ShieldCheck size={13} /> Layanan yang diminta plugin</div>
              {paket.info.layanan.length === 0 ? <div style={{ color: 'var(--c-text2)' }}>Tidak meminta layanan apa pun.</div>
                : paket.info.layanan.map(l => <div key={l.kunci}><code>{l.kunci}</code> — {l.keterangan}</div>)}
              <div style={{ color: 'var(--c-text2)' }}>Plugin tidak bisa menambah, mengubah, atau menghapus data utama secara langsung.</div>
            </div>
            {!paket.info.versi_terpasang && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={izinSemua} onChange={e => setIzinSemua(e.target.checked)} />
                Izinkan semua user aktif memakai plugin ini (bisa diubah lewat Izin user)
              </label>
            )}
            <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
              <button className="btn btn-secondary" onClick={() => setPaket(null)}>Batal</button>
              <button className="btn btn-primary" onClick={pasang} disabled={sibuk}>{sibuk && <Spinner size={13} />} {paket.info.versi_terpasang ? 'Perbarui' : 'Pasang'}</button>
            </div>
          </div>
        </Modal>
      )}
      {akses && <ModalAkses plugin={akses} onClose={() => setAkses(null)} onSaved={() => { setAkses(null); muat() }} />}
    </div>
  )
}

function ModalAkses({ plugin, onClose, onSaved }: { plugin: PluginApp; onClose: () => void; onSaved: () => void }) {
  const [users, setUsers] = useState<Rec[] | null>(null)
  const [pilih, setPilih] = useState<Set<number>>(() => new Set())
  const [cari, setCari] = useState('')
  const [sibuk, setSibuk] = useState(false)
  useEffect(() => {
    api.get(`/plugin-app/${plugin.id}/akses`).then(r => {
      setUsers(r.data.users)
      setPilih(new Set((r.data.users as Rec[]).filter(u => u.berizin).map(u => u.id)))
    }).catch(() => setUsers([]))
  }, [plugin.id])
  const simpan = async () => {
    setSibuk(true)
    try { await api.put(`/plugin-app/${plugin.id}/akses`, { user_ids: [...pilih] }); toast.success('Izin disimpan'); onSaved() }
    catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSibuk(false) }
  }
  const tampil = (users || []).filter(u => !cari || `${u.nama} ${u.username}`.toLowerCase().includes(cari.toLowerCase()))
  return (
    <Modal open onClose={onClose} title={`Izin user — ${plugin.nama}`} width="max-w-lg">
      <div className="space-y-2 text-xs">
        <div style={{ color: 'var(--c-text2)' }}>Superadmin selalu bisa memakai plugin yang terpasang.</div>
        <div className="relative"><Search size={12} className="absolute left-2 top-2.5 opacity-50" />
          <input className="input text-xs pl-6" placeholder="Cari user" value={cari} onChange={e => setCari(e.target.value)} /></div>
        {!users ? <div className="flex justify-center py-3"><Spinner /></div> : (
          <div className="max-h-80 overflow-auto border rounded" style={{ borderColor: 'var(--c-border)' }}>
            <table className="tbl"><tbody>
              {tampil.map(u => (
                <tr key={u.id}>
                  <td style={{ width: 28 }}><input type="checkbox" checked={pilih.has(u.id)} disabled={u.role === 'superadmin'}
                    onChange={e => setPilih(p => { const n = new Set(p); if (e.target.checked) n.add(u.id); else n.delete(u.id); return n })} /></td>
                  <td><b>{u.nama}</b> <span style={{ color: 'var(--c-text2)' }}>{u.username}</span></td>
                  <td>{u.role}</td><td>{u.status}</td>
                </tr>))}
            </tbody></table>
          </div>
        )}
        <div className="flex justify-between items-center pt-1 border-t border-[var(--c-border)]">
          <span>{pilih.size} user berizin</span>
          <span className="flex gap-2">
            <button className="btn btn-secondary" onClick={onClose}>Batal</button>
            <button className="btn btn-primary" onClick={simpan} disabled={sibuk}>{sibuk && <Spinner size={13} />} Simpan</button>
          </span>
        </div>
      </div>
    </Modal>
  )
}

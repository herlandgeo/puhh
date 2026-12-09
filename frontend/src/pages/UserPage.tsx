/**
 * UserPage.jsx - Manajemen User (admin+ view, superadmin CRUD)
 * Tabs: Pengguna | Hak Akses
 */
import { useState, useEffect } from 'react'
import {
  Plus, Edit2, Trash2, Key, Search, RefreshCw,
  Users, Shield, ChevronDown, Check, Minus, Lock,
  Activity, Clock, UserCheck, UserX, Eye, EyeOff, AlertCircle, Wifi } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import AksesModulForm from '../components/AksesModulForm'
import AksesBagian from '../components/AksesBagian'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../components/ConfirmModal'
import KpiStrip from '../components/KpiStrip'
import { usePitaHalaman, TombolBesar } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { KotakCari, PilihSaring, TombolBersihkan } from '../components/Saring'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'

import type { Rec } from '../types/data'
import type { AkunUser, UserOnline } from '../types/entities'
import { ALL_NAV } from '../config/nav'
import Spinner from '../components/Spinner'
/* ─── Constants ──────────────────────────────────────────── */
const ROLES = ['viewer', 'monitor', 'operator', 'admin', 'superadmin', 'industri']
// Kolom matriks Hak Akses (monitor = kolom sendiri di m_role_permission, migrasi 0067)
const MATRIX_ROLES = ['viewer', 'monitor', 'operator', 'admin', 'superadmin']

const ROLE_CFG: Record<string, { bg: string; color: string; border: string; label: string; level: number }> = {
  viewer:     { bg:'var(--t-abu-bg)', color:'var(--t-abu-tx)', border:'var(--t-abu-garis)', label:'Viewer',     level:1 },
  monitor:    { bg:'var(--t-cyan-bg)', color:'var(--t-cyan-tx)', border:'var(--t-cyan-garis)', label:'Viewer/Monitor', level:1 },
  operator:   { bg:'var(--t-biru-bg)', color:'var(--t-biru-tx)', border:'var(--t-biru-garis)', label:'Operator',   level:2 },
  admin:      { bg:'var(--t-kuning-bg2)', color:'var(--t-kuning-tx)', border:'var(--t-kuning-garis)', label:'Admin',      level:3 },
  superadmin: { bg:'var(--t-merah-bg)', color:'var(--t-merah-tx2)', border:'var(--t-merah-garis)', label:'Superadmin', level:4 },
  industri:   { bg:'var(--t-hijau-bg)', color:'var(--t-hijau-tx)', border:'var(--t-hijau-garis)', label:'Industri',   level:0 },
}

const PERMISSIONS: { group: string; rows: { label: string; viewer: boolean; operator: boolean; admin: boolean; superadmin: boolean; note?: string }[] }[] = [
  { group: 'Data & Stok',
    rows: [
      { label: 'Lihat Dashboard & Stok',      viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Lihat Data LHC / LHP / BCK',  viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Lihat Data Penjualan',         viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Input LHC (Unggah / Manual)',  viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Input LHP & Bucking',          viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Input Penjualan',              viewer:false, operator:true,  admin:true,  superadmin:true  },
    ]
  },
  { group: 'Edit & Hapus',
    rows: [
      { label: 'Edit Data LHC / LHP / BCK',   viewer:false, operator:true,  admin:false, superadmin:true },
      { label: 'Edit / Batal Penjualan',       viewer:false, operator:true,  admin:false, superadmin:true },
      { label: 'Hapus Potongan Bucking',       viewer:false, operator:true,  admin:false, superadmin:true  },
      { label: 'Void Batang LHP',              viewer:false, operator:true,  admin:false, superadmin:true  },
    ]
  },
  { group: 'Laporan & Master',
    rows: [
      { label: 'Buat LMKB / BAP / SIPASHUT', viewer:false, operator:true, admin:true, superadmin:true },
      { label: 'Unduh PSDH / DR',           viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Kirim Email Laporan',          viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Master Data (Jenis, Blok…)',   viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Master Pembeli',              viewer:false, operator:false, admin:true,  superadmin:true  },
    ]
  },
  { group: 'Administrasi',
    rows: [
      { label: 'Lihat Audit Log',              viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Ekspor Audit Log',             viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Lihat Daftar User',            viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Tambah / Edit User',           viewer:false, operator:false, admin:false, superadmin:true  },
      { label: 'Reset Password User',          viewer:false, operator:false, admin:false, superadmin:true  },
      { label: 'Nonaktifkan User',             viewer:false, operator:false, admin:false, superadmin:true  },
    ]
  },
]

/* ─── Helpers ────────────────────────────────────────────── */
function timeAgo(dateStr: any) {
  if (!dateStr) return '-'
  const diff = Date.now() - new Date(dateStr).getTime()
  const min  = Math.floor(diff / 60000)
  if (min < 2)   return 'Baru saja'
  if (min < 60)  return `${min} mnt lalu`
  const hr = Math.floor(min / 60)
  if (hr  < 24)  return `${hr} jam lalu`
  const day = Math.floor(hr / 24)
  if (day < 30)  return `${day} hari lalu`
  return new Date(dateStr).toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric' })
}

function Avatar({ name, role, size = 36 }: { name: string; role: string; size?: number }) {
  const initials = (name || '?').split(' ').map((w: string) => w[0]).slice(0,2).join('').toUpperCase()
  const cfg = ROLE_CFG[role] || ROLE_CFG.viewer
  return (
    <div className="rounded-full flex items-center justify-center font-bold flex-shrink-0 select-none"
      style={{ width:size, height:size, fontSize:size*0.38, background:cfg.bg, color:cfg.color, border:`2px solid ${cfg.border}` }}>
      {initials}
    </div>
  )
}

function RoleBadge({ role }: { role: string }) {
  const cfg = ROLE_CFG[role] || ROLE_CFG.viewer
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wide"
      style={{ background:cfg.bg, color:cfg.color, border:`1px solid ${cfg.border}` }}>
      {cfg.label}
    </span>
  )
}

/* ─── Sub-components ─────────────────────────────────────── */
function UserForm({ initial, isSuper, onSave, onClose }: { initial: Rec | null; isSuper: boolean; onSave: (d: Rec) => Promise<void>; onClose: () => void }) {
  const isEdit = !!initial?.id
  const [form, setForm] = useState(initial ? { ...initial, password:'', bagian:initial.bagian || '' } : {
    username:'', nama:'', jabatan:'', no_hp:'', password:'', role:'operator', status:'Aktif', bagian:''
  })
  const [daftarBagian, setDaftarBagian] = useState<string[]>([])
  useEffect(() => {
    if (!isSuper) return
    api.get<{ bagian: { nama: string }[] }>('/bagian')
      .then(r => setDaftarBagian(r.data.bagian.map(b => b.nama)))
      .catch(e => tampilGalat(e, 'Gagal memuat daftar bagian'))
  }, [isSuper])
  const [loading, setLoading]   = useState(false)
  const [showPw, setShowPw]     = useState(false)
  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]:v }))

  const pwStrength = (pw: any) => {
    if (!pw) return 0
    let s = 0
    if (pw.length >= 8) s++
    if (/[A-Z]/.test(pw)) s++
    if (/[0-9]/.test(pw)) s++
    if (/[^A-Za-z0-9]/.test(pw)) s++
    return s
  }
  const strength = pwStrength(form.password)
  const strengthLabel = ['', 'Lemah', 'Cukup', 'Kuat', 'Sangat Kuat'][strength]
  const strengthColor = ['', '#ef4444', '#f59e0b', '#22c55e', 'var(--c-success)'][strength]

  const submit = async () => {
    if (!isEdit && (!form.username || !form.password || !form.nama))
      return toast.error('Username, Nama, dan Password wajib diisi')
    if (!isEdit && form.password.length < 8)
      return toast.error('Password minimal 8 karakter')
    setLoading(true)
    try { await onSave(form); onClose() }
    catch {} finally { setLoading(false) }
  }

  return (
    <div className="card p-5" style={{ border:'2px solid var(--c-accent2)', borderRadius:12 }}>
      <div className="flex items-center justify-between mb-5">
        <h3 className="font-display font-bold text-base flex items-center gap-2" style={{ color:'var(--c-accent)' }}>
          {isEdit ? <Edit2 size={16}/> : <Plus size={16}/>}
          {isEdit ? `Edit User: ${initial.username}` : 'Tambah User Baru'}
        </h3>
        <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-text2)' }}>
          ✕
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="label">Username *</label>
          <input className="input font-mono" value={form.username} disabled={isEdit}
            placeholder="huruf kecil, tanpa spasi"
            onChange={e => set('username', e.target.value.toLowerCase().replace(/\s/g,''))} />
        </div>
        <div>
          <label className="label">Nama Lengkap *</label>
          <input className="input" value={form.nama} placeholder="Nama sesuai ID"
            onChange={e => set('nama', e.target.value)} />
        </div>
        <div>
          <label className="label">Jabatan</label>
          <input className="input" value={form.jabatan || ''} placeholder="Operator Lapangan…"
            onChange={e => set('jabatan', e.target.value)} />
        </div>
        <div>
          <label className="label">No. HP / WA</label>
          <input className="input" value={form.no_hp || ''} placeholder="08xx…"
            onChange={e => set('no_hp', e.target.value)} />
        </div>

        {!isEdit && (
          <div className="sm:col-span-2">
            <label className="label">Password * (min 8 karakter)</label>
            <div className="relative">
              <input type={showPw ? 'text' : 'password'} className="input font-mono pr-10"
                value={form.password} onChange={e => set('password', e.target.value)} />
              <button type="button" onClick={() => setShowPw(v => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}>
                {showPw ? <EyeOff size={14}/> : <Eye size={14}/>}
              </button>
            </div>
            {form.password && (
              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex-1 h-1.5 rounded-full bg-[var(--c-border)] overflow-hidden">
                  <div className="h-full rounded-full transition-all duration-300"
                    style={{ width:`${strength*25}%`, background:strengthColor }}/>
                </div>
                <span className="text-xs font-medium" style={{ color:strengthColor }}>{strengthLabel}</span>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="label">Role *</label>
          <select className="input" value={form.role} disabled={isEdit && !isSuper}
            onChange={e => set('role', e.target.value)}>
            {ROLES.map(r => <option key={r} value={r}>{ROLE_CFG[r].label}</option>)}
          </select>
          <p className="text-xs mt-1" style={{ color:'var(--c-text3)' }}>
            {form.role === 'operator' && 'Dapat input data, tidak bisa edit/hapus'}
            {form.role === 'admin'    && 'Dapat lihat semua, tidak bisa edit/hapus (audit trail)'}
            {form.role === 'viewer'   && 'Hanya bisa melihat data, tidak bisa input'}
            {form.role === 'monitor'  && 'Bisa melihat semua data dan riwayat (audit log, daftar user), tidak bisa input, ubah, atau hapus'}
            {form.role === 'superadmin' && 'Akses penuh ke semua fitur termasuk edit/hapus'}
          </p>
        </div>

        {isSuper && (
          <div>
            <label className="label" htmlFor="user-bagian">Bagian</label>
            <select id="user-bagian" className="input" value={form.bagian} onChange={e => set('bagian', e.target.value)}>
              <option value="">— Tanpa bagian —</option>
              {/* bagian lama yang sudah tak ada di master tetap tampil supaya tidak terhapus diam-diam */}
              {form.bagian && !daftarBagian.includes(form.bagian) && <option value={form.bagian}>{form.bagian}</option>}
              {daftarBagian.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
            <p className="text-xs mt-1" style={{ color:'var(--c-text3)' }}>Daftar bagian diatur di Master Data → Bagian.</p>
          </div>
        )}

        {isEdit && (
          <div>
            <label className="label">Status</label>
            <select className="input" value={form.status} onChange={e => set('status', e.target.value)}>
              <option>Aktif</option>
              <option>Nonaktif</option>
            </select>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 mt-5 pt-4" style={{ borderTop:'1px solid var(--c-border)' }}>
        <button onClick={onClose} className="btn btn-secondary btn-sm">Batal</button>
        <button onClick={submit} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? 'Menyimpan…' : isEdit ? 'Simpan Perubahan' : 'Buat User'}
        </button>
      </div>
    </div>
  )
}

function PasswordForm({ user, onClose }: { user: Rec; onClose: () => void }) {
  const [pw, setPw]             = useState('')
  const [showPw, setShowPw]     = useState(false)
  const [loading, setLoading]   = useState(false)

  const submit = async () => {
    if (!pw || pw.length < 8) return toast.error('Password minimal 8 karakter')
    setLoading(true)
    try {
      await api.put(`/auth/user/${user.id}/password`, { password_baru: pw })
      toast.success(`Password ${user.username} berhasil direset`)
      onClose()
    } catch {} finally { setLoading(false) }
  }

  return (
    <div className="card p-5" style={{ border:'2px solid var(--c-warn)', borderRadius:12 }}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display font-bold text-base flex items-center gap-2" style={{ color:'var(--c-warn)' }}>
          <Key size={15}/> Reset Password - <span className="font-mono">{user.username}</span>
        </h3>
        <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-text2)' }}>✕</button>
      </div>
      <div>
        <label className="label">Password Baru (min 8 karakter)</label>
        <div className="relative">
          <input type={showPw ? 'text' : 'password'} className="input font-mono pr-10"
            value={pw} onChange={e => setPw(e.target.value)} autoFocus />
          <button type="button" onClick={() => setShowPw(v => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}>
            {showPw ? <EyeOff size={14}/> : <Eye size={14}/>}
          </button>
        </div>
      </div>
      <div className="flex justify-end gap-2 mt-4">
        <button onClick={onClose} className="btn btn-secondary btn-sm">Batal</button>
        <button onClick={submit} disabled={loading} className="btn btn-primary btn-sm">
          {loading ? 'Menyimpan…' : 'Reset Password'}
        </button>
      </div>
    </div>
  )
}

/* ─── Permissions Matrix Tab ─────────────────────────────── */
function TabHakAkses() {
  const { user } = useAuth()
  const isSuper  = user?.role === 'superadmin'

  const [perms, setPerms]     = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState<string | null>(null)
  const [isStatic, setIsStatic] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/admin/permissions')
      if (data && data.length > 0) {
        setPerms(data)
      } else {
        throw new Error('empty')
      }
    } catch {
      // Fallback static - migration belum dijalankan atau API tidak tersedia
      const staticPerms = PERMISSIONS.flatMap(({ group, rows }) =>
        rows.map((r: Rec, i: number) => ({
          feature_key:   group.replace(/[^a-z0-9]/gi, '_').toLowerCase() + '_' + i,
          feature_label: r.label,
          feature_group: group,
          viewer:        r.viewer,
          operator:      r.operator,
          admin_role:    r.admin,
          superadmin:    r.superadmin,
          is_locked:     !!r.note,
          lock_note:     r.note || null,
        }))
      )
      setPerms(staticPerms)
      setIsStatic(true)
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const toggle = async (featureKey: any, col: any, cur: any) => {
    if (!isSuper) return
    setSaving(featureKey + col)
    try {
      await api.put(`/admin/permissions/${featureKey}`, { [col]: !cur })
      setPerms(p => p.map(r => r.feature_key === featureKey ? { ...r, [col]: !cur } : r))
      toast.success('Hak akses diperbarui')
    } catch (e) {
      tampilGalat(e, 'Gagal menyimpan')
    } finally { setSaving(null) }
  }

  // Kelompokkan per group
  const groups = perms.reduce((acc, r) => {
    if (!acc[r.feature_group]) acc[r.feature_group] = []
    acc[r.feature_group].push(r)
    return acc
  }, {})

  const DB_COLS = ['viewer', 'operator', 'admin_role', 'superadmin']

  const Cell = ({ row, col }: { row: Rec; col: string }) => {
    const val     = row[col]
    const key     = row.feature_key + col
    const isSaving = saving === key

    if (!isSuper || isStatic) {
      return (
        <td className="text-center py-2.5 px-3">
          {val
            ? <Check size={15} style={{ color: 'var(--c-success)', margin: '0 auto' }}/>
            : <Minus size={13} style={{ color: '#cbd5e1', margin: '0 auto' }}/>
          }
        </td>
      )
    }

    return (
      <td className="text-center py-2 px-3">
        <button
          onClick={() => toggle(row.feature_key, col, val)}
          disabled={!!isSaving}
          title={val ? 'Klik untuk cabut akses' : 'Klik untuk beri akses'}
          style={{
            width: 22, height: 22, borderRadius: 5, border: '2px solid',
            borderColor: val ? 'var(--c-success)' : 'var(--t-abu-garis)',
            background: val ? 'var(--t-hijau-bg2)' : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto', cursor: 'pointer', transition: 'all 0.15s',
          }}>
          {isSaving
            ? <RefreshCw size={10} style={{ color: 'var(--c-text3)', animation: 'spin 1s linear infinite' }}/>
            : val
              ? <Check size={11} style={{ color: 'var(--c-success)' }}/>
              : null
          }
        </button>
      </td>
    )
  }

  return (
    <div className="space-y-6">
      {/* Role Hierarchy Diagram */}
      <div className="card p-5">
        <h3 className="font-display font-bold text-sm mb-4" style={{ color: 'var(--c-text2)' }}>
          HIERARKI ROLE
        </h3>
        <div className="flex flex-col items-center gap-2">
          {[
            { role: 'superadmin', width: 'w-48',   label: 'Superadmin', desc: 'Akses penuh + manajemen user'          },
            { role: 'admin',      width: 'w-64',   label: 'Admin',      desc: 'Pantau data, tidak bisa edit/hapus'    },
            { role: 'operator',   width: 'w-80',   label: 'Operator',   desc: 'Input + edit/hapus data operasional'   },
            { role: 'monitor',    width: 'w-full', label: 'Viewer/Monitor', desc: 'Lihat semua data + riwayat (audit log, daftar user), tanpa input/ubah/hapus' },
            { role: 'viewer',     width: 'w-full', label: 'Viewer',     desc: 'Hanya lihat data (read-only)'          },
          ].map(({ role, width, label, desc }) => {
            const cfg = ROLE_CFG[role]
            return (
              <div key={role} className={`${width} flex items-center justify-between px-4 py-2.5 rounded-lg border`}
                style={{ background: cfg.bg, borderColor: cfg.border }}>
                <div className="flex items-center gap-2">
                  <Shield size={14} style={{ color: cfg.color }}/>
                  <span className="font-bold text-sm" style={{ color: cfg.color }}>{label}</span>
                </div>
                <span className="text-xs" style={{ color: cfg.color, opacity: 0.75 }}>{desc}</span>
              </div>
            )
          })}
        </div>
        <p className="text-xs mt-3 text-center" style={{ color: 'var(--c-text3)' }}>
          * Admin sengaja diblokir dari edit/hapus untuk menjaga integritas audit trail produksi
        </p>
      </div>

      {/* Permissions Matrix */}
      <div className="card overflow-hidden">
        {isStatic && isSuper && (
          <div className="px-4 py-2.5 text-xs flex items-center gap-2 font-medium"
            style={{ background: 'var(--c-warn-bg)', color: 'var(--c-warn)', borderBottom: '1px solid var(--c-warn)' }}>
            <AlertCircle size={12}/> Mode baca saja - jalankan <code className="font-mono">flask db upgrade</code> (migrasi 0008) lalu muat ulang untuk mengaktifkan toggle
          </div>
        )}
        {!isStatic && isSuper && (
          <div className="px-4 py-2.5 text-xs flex items-center gap-2 font-medium"
            style={{ background: 'var(--c-accent3)', color: 'var(--c-accent)', borderBottom: '1px solid var(--c-accent2)' }}>
            <Shield size={12}/> Mode Superadmin - klik centang untuk ubah hak akses per role
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead>
              <tr>
                <th className="text-left py-3 px-4 w-64">Fitur / Aksi</th>
                {MATRIX_ROLES.map(r => (
                  <th key={r} className="text-center py-3 px-3 min-w-[90px]">
                    <RoleBadge role={r}/>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={MATRIX_ROLES.length + 1} className="text-center py-10">
                  <Spinner size={24} className="ld-tengah" />
                </td></tr>
              ) : Object.entries(groups).map(([group, groupRows]) => (
                <>
                  <tr key={group} style={{ background: 'var(--c-surface2)' }}>
                    <td colSpan={MATRIX_ROLES.length + 1} className="py-2 px-4 font-display font-bold text-xs uppercase tracking-widest"
                      style={{ color: 'var(--c-text2)' }}>
                      {group}
                    </td>
                  </tr>
                  {groupRows.map((row: Rec) => (
                    <tr key={row.feature_key} className="hover:bg-[var(--c-surface2)]">
                      <td className="py-2 px-4">
                        {row.feature_label}
                      </td>
                      <Cell row={row} col="viewer"/>
                      <Cell row={row} col="monitor"/>
                      <Cell row={row} col="operator"/>
                      <Cell row={row} col="admin_role"/>
                      <Cell row={row} col="superadmin"/>
                    </tr>
                  ))}
                </>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 text-xs flex items-center gap-3" style={{ color: 'var(--c-text3)', borderTop: '1px solid var(--c-border)' }}>
          {isSuper && <span className="flex items-center gap-1"><Check size={11} style={{ color: 'var(--c-success)' }}/> = Klik untuk toggle akses (semua kolom dapat diubah)</span>}
        </div>
      </div>
    </div>
  )
}

/* ─── Main UserPage ──────────────────────────────────────── */
export default function UserPage() {
  const { user }              = useAuth()
  const confirmDialog          = useConfirm()
  const isSuper                = user?.role === 'superadmin'

  const [rows, setRows]         = useState<AkunUser[]>([])
  const [loading, setLoading]   = useState(true)
  const [q, setQ]               = useState('')
  const [form, setForm]         = useState<(Partial<AkunUser> & { password?: string }) | null>(null)
  const [pwUser, setPwUser]     = useState<AkunUser | null>(null)
  const [aksesUser, setAksesUser] = useState<AkunUser | null>(null)
  // Siapa yang sedang online (superadmin saja): diperbarui tiap 30 detik
  const [online, setOnline]     = useState<Record<number, UserOnline>>({})
  useEffect(() => {
    if (!isSuper) return
    const muat = () => api.get<{ online: UserOnline[] }>('/auth/online', { silent: true })
      .then(r => setOnline(Object.fromEntries(r.data.online.map(u => [u.id, u]))))
      .catch(() => {})
    muat()
    const t = setInterval(muat, 30_000)
    return () => clearInterval(t)
  }, [isSuper])
  const namaLayar = (path?: string | null) => {
    if (!path) return ''
    const n = ALL_NAV.filter(i => path === i.to || path.startsWith(i.to + '/')).sort((a, b) => b.to.length - a.to.length)[0]
    return n?.label || path
  }
  const [filterStatus, setFilterStatus] = useState('semua')
  const [filterRole, setFilterRole]     = useState('')
  const [tab, setTab]           = useState('pengguna')

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get<AkunUser[]>('/auth/users')
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d: Rec) => {
    if (d.id) {
      const payload: Rec = { nama:d.nama, jabatan:d.jabatan, no_hp:d.no_hp, status:d.status }
      if (isSuper) { payload.role = d.role; payload.bagian = d.bagian || null }
      await api.put(`/auth/user/${d.id}`, payload)
      toast.success('User berhasil diubah')
    } else {
      await api.post('/auth/user', {
        username:d.username, nama:d.nama, jabatan:d.jabatan,
        no_hp:d.no_hp, password:d.password, role:d.role, bagian:d.bagian || null,
      })
      toast.success('User baru berhasil dibuat')
    }
    load()
  }

  const handleDelete = async (u: Rec) => {
    if (u.id === user?.id) return toast.error('Tidak bisa menonaktifkan diri sendiri')
    if (!await confirmDialog({
      title: 'Nonaktifkan User',
      message: `User "${u.username}" akan ditandai Nonaktif.\nMereka tidak bisa login sampai diaktifkan kembali.`,
      confirmText: 'Ya, Nonaktifkan',
      variant: 'warn',
    })) return
    try {
      await api.delete(`/auth/user/${u.id}`)
      toast.success('User dinonaktifkan')
      load()
    } catch {}
  }

  const filtered = rows.filter(r => {
    if (filterStatus === 'aktif'    && r.status !== 'Aktif')    return false
    if (filterStatus === 'nonaktif' && r.status !== 'Nonaktif') return false
    if (filterRole && r.role !== filterRole) return false
    if (q) {
      const s = q.toLowerCase()
      return (r.username||'').toLowerCase().includes(s)
          || (r.nama||'').toLowerCase().includes(s)
          || (r.jabatan||'').toLowerCase().includes(s)
    }
    return true
  })

  const stats = {
    total:      rows.length,
    aktif:      rows.filter(r => r.status === 'Aktif').length,
    nonaktif:   rows.filter(r => r.status !== 'Aktif').length,
    byRole:     ROLES.map(r => ({ role:r, count: rows.filter(u => u.role === r && u.status === 'Aktif').length })),
  }

  usePitaHalaman([
    { label: 'Tampilan',
      render: (
        <div style={{ display: 'flex', gap: 2 }}>
          <TombolBesar ikon={Users} teks={'Daftar\npengguna'} aktif={tab === 'pengguna'} aksi={() => setTab('pengguna')} />
          <TombolBesar ikon={Shield} teks={'Hak akses\n& role'} aktif={tab === 'hakakses'} aksi={() => setTab('hakakses')} />
        </div>
      ) },
    tab === 'pengguna' && { label: 'Data',
      utama: isSuper && !form && { ikon: Plus, teks: 'Tambah\nuser', aksi: () => setForm({}) },
      kecil: [{ ikon: RefreshCw, teks: 'Muat ulang', aksi: load }] },
  ], [tab, isSuper, form])

  usePanelSamping(tab === 'pengguna' ? (
    <>
      <GrupPanel label="Pencarian" aktif={q ? 1 : 0}>
        <KotakCari value={q} onCari={setQ} placeholder="Username, nama, jabatan…" tunda={150} />
      </GrupPanel>
      <GrupPanel label="Status" aktif={(filterStatus !== 'semua' ? 1 : 0) + (filterRole ? 1 : 0)}>
        <PilihSaring label="Status akun" semua="Semua status" value={filterStatus === 'semua' ? '' : filterStatus}
          onChange={v => setFilterStatus(v || 'semua')} opsi={[{ value: 'aktif', label: 'Aktif' }, { value: 'nonaktif', label: 'Nonaktif' }]} />
        <PilihSaring label="Role" semua="Semua role" value={filterRole} onChange={setFilterRole}
          opsi={ROLES.map(r => ({ value: r, label: ROLE_CFG[r].label }))} />
      </GrupPanel>
      <TombolBersihkan aktif={[q, filterStatus !== 'semua', filterRole].filter(Boolean).length}
        onClick={() => { setQ(''); setFilterStatus('semua'); setFilterRole('') }} />
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Total user" nilai={stats.total} />
        <RingkasPanel label="Aktif" nilai={stats.aktif} tebal />
        <RingkasPanel label="Nonaktif" nilai={stats.nonaktif} />
        {stats.byRole.map(b => <RingkasPanel key={b.role} label={`${ROLE_CFG[b.role].label} aktif`} nilai={b.count} />)}
      </GrupPanel>
    </>
  ) : null, [tab, q, filterStatus, filterRole, rows])

  useStatusHalaman(`${stats.aktif} user aktif dari ${stats.total}`, [stats.aktif, stats.total])

  const kolom: (Kolom<AkunUser> | false)[] = [
    { kunci: 'nama', label: 'Pengguna', lebar: 220,
      render: (r: AkunUser) => (
        <span className="flex items-center gap-2">
          <Avatar name={r.nama} role={r.role} size={20}/>
          <b>{r.nama}</b> <span className="font-mono" style={{ color:'var(--c-text3)' }}>@{r.username}</span>
        </span>) },
    { kunci: 'username', label: 'Username', lebar: 110 },
    { kunci: 'jabatan', label: 'Jabatan', lebar: 170 },
    { kunci: 'bagian', label: 'Bagian', lebar: 160 },
    { kunci: 'role', label: 'Role', lebar: 110, render: (r: AkunUser) => <RoleBadge role={r.role}/> },
    { kunci: 'status', label: 'Status', lebar: 85,
      render: (r: AkunUser) => (
        <span className={`badge ${r.status === 'Aktif' ? 'badge-green' : ''}`}
          style={r.status !== 'Aktif' ? { background:'var(--t-abu-bg)', color:'var(--t-abu-tx)', border:'1px solid var(--t-abu-garis)' } : {}}>
          {r.status}
        </span>) },
    isSuper && { kunci: 'online', label: 'Online', lebar: 150, urut: false,
      nilai: (r: AkunUser) => online[r.id] ? 'ya' : '',
      render: (r: AkunUser) => online[r.id] ? (
        <span className="flex items-center gap-1.5" title={`Denyut terakhir ${online[r.id].detik_lalu} dtk lalu`}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--c-success)', boxShadow: '0 0 0 3px rgba(22,163,74,.22)' }} />
          <b style={{ color: 'var(--c-success)', fontSize: 11.5 }}>Online</b>
          <span style={{ color: 'var(--c-text3)', fontSize: 11 }}>{namaLayar(online[r.id].last_halaman)}</span>
        </span>
      ) : <span style={{ color: 'var(--c-text3)', fontSize: 11 }}>—</span> },
    { kunci: 'last_login', label: 'Login Terakhir', lebar: 130, format: (v: any) => timeAgo(v) },
    isSuper && { kunci: 'aksi', label: 'Aksi', lebar: 90, urut: false, salin: false, nilai: () => '',
      render: (r: AkunUser) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={() => setForm(r)} title="Edit user" className="ta-alat"><Edit2 size={12}/></button>
          {r.role !== 'superadmin' && <button onClick={() => setAksesUser(r)} title="Bagian & akses modul" className="ta-alat"><Shield size={12}/></button>}
          <button onClick={() => setPwUser(r)} title="Reset password" className="ta-alat" style={{ color:'#f59e0b' }}><Key size={12}/></button>
          {r.status === 'Aktif' && r.id !== user?.id && (
            <button onClick={() => handleDelete(r)} title="Nonaktifkan" className="ta-alat" style={{ color:'#ef4444' }}><Trash2 size={12}/></button>
          )}
        </span>) },
  ]

  return (
    <div className="page-enter space-y-3">
      <KpiStrip items={[
        { label: 'User Aktif', ikon: Users, warna: 'var(--c-success)', nilai: stats.aktif, sub: `dari ${stats.total} user` },
        isSuper && { label: 'Online Sekarang', ikon: Wifi, warna: 'var(--c-success)', nilai: Object.keys(online).length, sub: 'aktif dalam 3 menit' },
        { label: 'Nonaktif', nilai: stats.nonaktif },
        { label: 'Admin Aktif', warna: ROLE_CFG.admin.color, nilai: stats.byRole.find(b => b.role === 'admin')?.count || 0 },
        { label: 'Superadmin Aktif', warna: ROLE_CFG.superadmin.color, nilai: stats.byRole.find(b => b.role === 'superadmin')?.count || 0 },
      ]} />
      {tab === 'hakakses' && <>{isSuper && <AksesBagian />}<TabHakAkses /></>}

      {tab === 'pengguna' && (
        <>
          {/* Form */}
          {form   && <UserForm initial={form.id ? form : null} isSuper={isSuper} onSave={handleSave} onClose={() => setForm(null)}/>}
          {pwUser && <PasswordForm user={pwUser} onClose={() => setPwUser(null)}/>}
          {aksesUser && <AksesModulForm userId={aksesUser.id} username={aksesUser.username} onClose={() => setAksesUser(null)}/>}

          <TabelAtribut
            chip={[
              { label: 'Cari', nilai: q, hapus: () => setQ('') },
              { label: 'Status', nilai: filterStatus !== 'semua' && filterStatus, hapus: () => setFilterStatus('semua') },
              { label: 'Role', nilai: filterRole && ROLE_CFG[filterRole]?.label, hapus: () => setFilterRole('') },
            ]} bersihkan={() => { setQ(''); setFilterStatus('semua'); setFilterRole('') }}
           
            judul="Pengguna"
            kolom={kolom} baris={filtered} kunciBaris="id"
            memuat={loading} kosong="Tidak ada user ditemukan"
            gayaBaris={r => r.status === 'Nonaktif' ? { opacity: .5 } : undefined}
            onKlikGanda={r => { if (isSuper) setForm(r) }}
          />
        </>
      )}
    </div>
  )
}

/**
 * UserPage.jsx — Manajemen User (admin+ view, superadmin CRUD)
 * Tabs: Pengguna | Hak Akses
 */
import { useState, useEffect } from 'react'
import {
  Plus, Edit2, Trash2, Key, Search, RefreshCw,
  Users, Shield, ChevronDown, Check, Minus, Lock,
  Activity, Clock, UserCheck, UserX, Eye, EyeOff, AlertCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'

/* ─── Constants ──────────────────────────────────────────── */
const ROLES = ['viewer', 'operator', 'admin', 'superadmin']

const ROLE_CFG = {
  viewer:     { bg:'#f1f5f9', color:'#475569', border:'#cbd5e1', label:'Viewer',     level:1 },
  operator:   { bg:'#eff6ff', color:'#1e40af', border:'#93c5fd', label:'Operator',   level:2 },
  admin:      { bg:'#fefce8', color:'#854d0e', border:'#fde047', label:'Admin',      level:3 },
  superadmin: { bg:'#fef2f2', color:'#991b1b', border:'#fca5a5', label:'Superadmin', level:4 },
}

const PERMISSIONS = [
  { group: 'Data & Stok',
    rows: [
      { label: 'Lihat Dashboard & Stok',      viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Lihat Data LHC / LHP / BCK',  viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Lihat Data Penjualan',         viewer:true,  operator:true,  admin:true,  superadmin:true  },
      { label: 'Input LHC (Upload / Manual)',  viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Input LHP & Bucking',          viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Input Penjualan',              viewer:false, operator:true,  admin:true,  superadmin:true  },
    ]
  },
  { group: 'Edit & Hapus',
    rows: [
      { label: 'Edit Data LHC / LHP / BCK',   viewer:false, operator:true,  admin:false, superadmin:true, note:'Admin sengaja diblokir (audit trail)' },
      { label: 'Edit / Batal Penjualan',       viewer:false, operator:true,  admin:false, superadmin:true, note:'Admin sengaja diblokir (audit trail)' },
      { label: 'Hapus Potongan Bucking',       viewer:false, operator:true,  admin:false, superadmin:true  },
      { label: 'Void Batang LHP',              viewer:false, operator:true,  admin:false, superadmin:true  },
    ]
  },
  { group: 'Laporan & Master',
    rows: [
      { label: 'Generate LMKB / BAP / SIPASHUT', viewer:false, operator:true, admin:true, superadmin:true },
      { label: 'Download PSDH / DR',           viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Kirim Email Laporan',          viewer:false, operator:true,  admin:true,  superadmin:true  },
      { label: 'Master Data (Jenis, Blok…)',   viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Master Customer',              viewer:false, operator:false, admin:true,  superadmin:true  },
    ]
  },
  { group: 'Administrasi',
    rows: [
      { label: 'Lihat Audit Log',              viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Export Audit Log',             viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Lihat Daftar User',            viewer:false, operator:false, admin:true,  superadmin:true  },
      { label: 'Tambah / Edit User',           viewer:false, operator:false, admin:false, superadmin:true  },
      { label: 'Reset Password User',          viewer:false, operator:false, admin:false, superadmin:true  },
      { label: 'Nonaktifkan User',             viewer:false, operator:false, admin:false, superadmin:true  },
    ]
  },
]

/* ─── Helpers ────────────────────────────────────────────── */
function timeAgo(dateStr) {
  if (!dateStr) return '—'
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

function Avatar({ name, role, size = 36 }) {
  const initials = (name || '?').split(' ').map(w => w[0]).slice(0,2).join('').toUpperCase()
  const cfg = ROLE_CFG[role] || ROLE_CFG.viewer
  return (
    <div className="rounded-full flex items-center justify-center font-bold flex-shrink-0 select-none"
      style={{ width:size, height:size, fontSize:size*0.38, background:cfg.bg, color:cfg.color, border:`2px solid ${cfg.border}` }}>
      {initials}
    </div>
  )
}

function RoleBadge({ role }) {
  const cfg = ROLE_CFG[role] || ROLE_CFG.viewer
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wide"
      style={{ background:cfg.bg, color:cfg.color, border:`1px solid ${cfg.border}` }}>
      {cfg.label}
    </span>
  )
}

/* ─── Sub-components ─────────────────────────────────────── */
function UserForm({ initial, isSuper, onSave, onClose }) {
  const isEdit = !!initial?.id
  const [form, setForm] = useState(initial ? { ...initial, password:'' } : {
    username:'', nama:'', jabatan:'', no_hp:'', password:'', role:'operator', status:'Aktif'
  })
  const [loading, setLoading]   = useState(false)
  const [showPw, setShowPw]     = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]:v }))

  const pwStrength = pw => {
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
  const strengthColor = ['', '#ef4444', '#f59e0b', '#22c55e', '#16a34a'][strength]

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
            {form.role === 'superadmin' && 'Akses penuh ke semua fitur termasuk edit/hapus'}
          </p>
        </div>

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

function PasswordForm({ user, onClose }) {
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
          <Key size={15}/> Reset Password — <span className="font-mono">{user.username}</span>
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

  const [perms, setPerms]     = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(null)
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
      // Fallback static — migration belum dijalankan atau API tidak tersedia
      const staticPerms = PERMISSIONS.flatMap(({ group, rows }) =>
        rows.map((r, i) => ({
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

  const toggle = async (featureKey, col, cur) => {
    if (!isSuper) return
    setSaving(featureKey + col)
    try {
      await api.put(`/admin/permissions/${featureKey}`, { [col]: !cur })
      setPerms(p => p.map(r => r.feature_key === featureKey ? { ...r, [col]: !cur } : r))
      toast.success('Hak akses diperbarui')
    } catch (e) {
      toast.error(e.response?.data?.error || 'Gagal menyimpan')
    } finally { setSaving(null) }
  }

  // Kelompokkan per group
  const groups = perms.reduce((acc, r) => {
    if (!acc[r.feature_group]) acc[r.feature_group] = []
    acc[r.feature_group].push(r)
    return acc
  }, {})

  const DB_COLS = ['viewer', 'operator', 'admin_role', 'superadmin']

  const Cell = ({ row, col }) => {
    const val     = row[col]
    const locked  = row.is_locked || col === 'superadmin'
    const key     = row.feature_key + col
    const isSaving = saving === key

    if (!isSuper || locked || isStatic) {
      return (
        <td className="text-center py-2.5 px-3" title={row.lock_note || (col === 'superadmin' ? 'Superadmin selalu punya akses penuh' : '')}>
          {val
            ? <Check size={15} style={{ color: '#16a34a', margin: '0 auto' }}/>
            : <Minus size={13} style={{ color: '#cbd5e1', margin: '0 auto' }}/>
          }
          {row.lock_note && val && <span style={{ fontSize: 9, color: '#f59e0b', display: 'block' }}>*</span>}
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
            borderColor: val ? '#16a34a' : '#cbd5e1',
            background: val ? '#dcfce7' : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto', cursor: 'pointer', transition: 'all 0.15s',
          }}>
          {isSaving
            ? <RefreshCw size={10} style={{ color: 'var(--c-text3)', animation: 'spin 1s linear infinite' }}/>
            : val
              ? <Check size={11} style={{ color: '#16a34a' }}/>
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
            <AlertCircle size={12}/> Mode baca saja — jalankan migrasi <code className="font-mono">migrate_stapel_kelompok.sql</code> lalu muat ulang untuk mengaktifkan toggle
          </div>
        )}
        {!isStatic && isSuper && (
          <div className="px-4 py-2.5 text-xs flex items-center gap-2 font-medium"
            style={{ background: 'var(--c-accent3)', color: 'var(--c-accent)', borderBottom: '1px solid var(--c-accent2)' }}>
            <Shield size={12}/> Mode Superadmin — klik centang untuk ubah hak akses per role
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="tbl text-xs">
            <thead>
              <tr>
                <th className="text-left py-3 px-4 w-64">Fitur / Aksi</th>
                {ROLES.map(r => (
                  <th key={r} className="text-center py-3 px-3 min-w-[90px]">
                    <RoleBadge role={r}/>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="text-center py-10">
                  <RefreshCw size={16} className="animate-spin mx-auto" style={{ color: 'var(--c-text3)' }}/>
                </td></tr>
              ) : Object.entries(groups).map(([group, groupRows]) => (
                <>
                  <tr key={group} style={{ background: 'var(--c-surface2)' }}>
                    <td colSpan={5} className="py-2 px-4 font-display font-bold text-xs uppercase tracking-widest"
                      style={{ color: 'var(--c-text2)' }}>
                      {group}
                    </td>
                  </tr>
                  {groupRows.map(row => (
                    <tr key={row.feature_key} className="hover:bg-[var(--c-surface2)]">
                      <td className="py-2 px-4" title={row.lock_note || ''}>
                        {row.feature_label}
                        {row.is_locked && <Lock size={10} className="inline ml-1" style={{ color: '#f59e0b' }}/>}
                      </td>
                      <Cell row={row} col="viewer"/>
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
          <span className="flex items-center gap-1"><Lock size={11} style={{ color: '#f59e0b' }}/> = Dikunci (tidak dapat diubah)</span>
          {isSuper && <span className="flex items-center gap-1"><Check size={11} style={{ color: '#16a34a' }}/> = Klik untuk toggle akses</span>}
        </div>
      </div>
    </div>
  )
}

/* ─── Main UserPage ──────────────────────────────────────── */
export default function UserPage() {
  const { user, hasRole }     = useAuth()
  const confirmDialog          = useConfirm()
  const isSuper                = user?.role === 'superadmin'

  const [rows, setRows]         = useState([])
  const [loading, setLoading]   = useState(true)
  const [q, setQ]               = useState('')
  const [form, setForm]         = useState(null)
  const [pwUser, setPwUser]     = useState(null)
  const [filterStatus, setFilterStatus] = useState('semua')
  const [filterRole, setFilterRole]     = useState('')
  const [tab, setTab]           = useState('pengguna')

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/auth/users')
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    if (d.id) {
      const payload = { nama:d.nama, jabatan:d.jabatan, no_hp:d.no_hp, status:d.status }
      if (isSuper) payload.role = d.role
      await api.put(`/auth/user/${d.id}`, payload)
      toast.success('User berhasil diubah')
    } else {
      await api.post('/auth/user', {
        username:d.username, nama:d.nama, jabatan:d.jabatan,
        no_hp:d.no_hp, password:d.password, role:d.role,
      })
      toast.success('User baru berhasil dibuat')
    }
    load()
  }

  const handleDelete = async (u) => {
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

  return (
    <div className="page-enter space-y-5">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2" style={{ color:'var(--c-text)' }}>
            <Users size={22}/> Manajemen User
          </h1>
          <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>
            Kelola akses pengguna sistem PUHH · {stats.aktif} aktif dari {stats.total} user
          </p>
        </div>
        {isSuper && tab === 'pengguna' && !form && (
          <button onClick={() => setForm({})} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah User
          </button>
        )}
      </div>

      {/* ── Stats strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {/* Total aktif */}
        <div className="card p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
            style={{ background:'#dcfce7', color:'#16a34a' }}>
            <UserCheck size={17}/>
          </div>
          <div>
            <div className="font-display font-bold text-xl leading-none" style={{ color:'#16a34a' }}>{stats.aktif}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Aktif</div>
          </div>
        </div>
        {/* Nonaktif */}
        <div className="card p-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
            style={{ background:'#f1f5f9', color:'#94a3b8' }}>
            <UserX size={17}/>
          </div>
          <div>
            <div className="font-display font-bold text-xl leading-none" style={{ color:'var(--c-text)' }}>{stats.nonaktif}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Nonaktif</div>
          </div>
        </div>
        {/* Role distribution */}
        {[{r:'admin', label:'Admin'}, {r:'superadmin', label:'Superadmin'}].map(({ r, label }) => {
          const cfg = ROLE_CFG[r]
          const cnt = stats.byRole.find(b => b.role === r)?.count || 0
          return (
            <div key={r} className="card p-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ background:cfg.bg, color:cfg.color }}>
                <Shield size={17}/>
              </div>
              <div>
                <div className="font-display font-bold text-xl leading-none" style={{ color:cfg.color }}>{cnt}</div>
                <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>{label} Aktif</div>
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Tab nav ── */}
      <div className="flex gap-1 border-b border-[var(--c-border)]">
        {[
          { id:'pengguna',  label:'Daftar Pengguna', icon: Users  },
          { id:'hakakses',  label:'Hak Akses & Role', icon: Shield },
        ].map(({ id, label, icon: Icon }) => (
          <button key={id}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors
              ${tab === id
                ? 'border-[var(--c-accent)] text-[var(--c-accent)]'
                : 'border-transparent text-[var(--c-text2)] hover:text-[var(--c-text)]'}`}
            onClick={() => setTab(id)}>
            <Icon size={14}/> {label}
          </button>
        ))}
      </div>

      {tab === 'hakakses' && <TabHakAkses />}

      {tab === 'pengguna' && (
        <>
          {/* Form */}
          {form   && <UserForm initial={form.id ? form : null} isSuper={isSuper} onSave={handleSave} onClose={() => setForm(null)}/>}
          {pwUser && <PasswordForm user={pwUser} onClose={() => setPwUser(null)}/>}

          {/* Filter bar */}
          <div className="card p-3 flex flex-wrap items-center gap-2">
            {/* Status filter */}
            <div className="flex gap-1 rounded-lg overflow-hidden" style={{ border:'1px solid var(--c-border)' }}>
              {['semua','aktif','nonaktif'].map(f => (
                <button key={f} onClick={() => setFilterStatus(f)}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    filterStatus === f
                      ? 'bg-[var(--c-accent)] text-white'
                      : 'text-[var(--c-text2)] hover:text-[var(--c-text)]'
                  }`}>
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>

            {/* Role filter */}
            <select className="input text-xs py-1.5 w-36" value={filterRole} onChange={e => setFilterRole(e.target.value)}>
              <option value="">Semua Role</option>
              {ROLES.map(r => <option key={r} value={r}>{ROLE_CFG[r].label}</option>)}
            </select>

            {/* Search */}
            <div className="flex-1 min-w-[180px] relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
              <input className="input pl-8 text-sm" placeholder="Cari username, nama, jabatan…"
                value={q} onChange={e => setQ(e.target.value)} />
            </div>

            <button onClick={load} className="btn btn-secondary btn-sm" disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Muat
            </button>

            <span className="text-xs ml-auto" style={{ color:'var(--c-text3)' }}>
              {filtered.length} dari {rows.length}
            </span>
          </div>

          {/* User table */}
          <div className="card overflow-hidden">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Jabatan</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Login Terakhir</th>
                  {isSuper && <th className="ctr">Aksi</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={6} className="text-center py-10 text-sm" style={{ color:'var(--c-text2)' }}>
                    <RefreshCw size={16} className="animate-spin mx-auto mb-2"/>Memuat…
                  </td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={6} className="text-center py-10 text-sm" style={{ color:'var(--c-text2)' }}>
                    Tidak ada user ditemukan
                  </td></tr>
                ) : filtered.map(r => (
                  <tr key={r.id} className={r.status === 'Nonaktif' ? 'opacity-50' : ''}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <Avatar name={r.nama} role={r.role} size={34}/>
                        <div>
                          <div className="font-medium text-sm">{r.nama}</div>
                          <div className="font-mono text-xs" style={{ color:'var(--c-text3)' }}>@{r.username}</div>
                        </div>
                      </div>
                    </td>
                    <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.jabatan || '—'}</td>
                    <td><RoleBadge role={r.role}/></td>
                    <td>
                      <span className={`badge text-xs ${r.status === 'Aktif' ? 'badge-green' : ''}`}
                        style={r.status !== 'Aktif' ? { background:'#f1f5f9', color:'#475569', border:'1px solid #cbd5e1' } : {}}>
                        {r.status}
                      </span>
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5 text-xs" style={{ color:'var(--c-text2)' }}>
                        <Clock size={11}/>
                        <span title={r.last_login ? new Date(r.last_login).toLocaleString('id-ID') : ''}>
                          {timeAgo(r.last_login)}
                        </span>
                      </div>
                    </td>
                    {isSuper && (
                      <td>
                        <div className="flex gap-1 justify-center">
                          <button onClick={() => setForm(r)} title="Edit user"
                            className="p-1.5 rounded hover:bg-[var(--c-surface2)] transition-colors"
                            style={{ color:'var(--c-accent)' }}>
                            <Edit2 size={13}/>
                          </button>
                          <button onClick={() => setPwUser(r)} title="Reset password"
                            className="p-1.5 rounded hover:bg-[var(--c-surface2)] transition-colors"
                            style={{ color:'#f59e0b' }}>
                            <Key size={13}/>
                          </button>
                          {r.status === 'Aktif' && r.id !== user?.id && (
                            <button onClick={() => handleDelete(r)} title="Nonaktifkan"
                              className="p-1.5 rounded hover:bg-[var(--c-surface2)] transition-colors"
                              style={{ color:'#ef4444' }}>
                              <Trash2 size={13}/>
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.jsx'
import {
  LayoutDashboard, TreePine, ShoppingCart, FileText,
  QrCode, Database, LogOut, Bell, Ruler, Users, ClipboardList,
  BarChart3, UserCog, History, Search, Package, Building2,
  ChevronDown, X, Menu, Settings, Leaf, Terminal, Image, Map, Layers, Tractor,
  WifiOff, Factory, Moon, Sun, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react'
import { useTheme } from '../hooks/useTheme'
import { useState, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import useUpdateCheck from '../hooks/useUpdateCheck'
import UpdateBanner from './UpdateBanner'
import ErrorBoundary from './ErrorBoundary'

/* ── Search Modal ───────────────────────────────────────────── */
function SearchModal({ onClose }) {
  const [q, setQ]             = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const inputRef              = useRef()
  const navigate              = useNavigate()

  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 50) }, [])

  useEffect(() => {
    if (q.length < 2) { setResults(null); return }
    const t = setTimeout(async () => {
      setLoading(true)
      try {
        const { data } = await api.get('/dashboard/search', { params: { q } })
        setResults(data)
      } catch {} finally { setLoading(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    const fn = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [onClose])

  const go = path => { navigate(path); onClose() }
  const total = results
    ? (results.lhp?.length || 0) + (results.penjualan?.length || 0) + (results.customer?.length || 0)
    : 0

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center pt-24 px-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg card-glass flex flex-col fade-in"
        style={{ maxHeight: '68vh', boxShadow: '0 30px 80px rgba(0,0,0,0.25)' }}>

        <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--c-border)' }}>
          <Search size={15} style={{ color: 'var(--c-text3)', flexShrink: 0 }} />
          <input ref={inputRef}
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: 'var(--c-text)' }}
            placeholder="Cari batang kayu, penjualan, customer…"
            value={q} onChange={e => setQ(e.target.value)} />
          {loading && (
            <div className="w-4 h-4 border-2 rounded-full animate-spin"
              style={{ borderColor: 'var(--c-accent)', borderTopColor: 'transparent' }} />
          )}
          <button onClick={onClose}
            className="p-1 rounded-lg hover:bg-[var(--c-surface3)]"
            style={{ color: 'var(--c-text3)' }}>
            <X size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {!results && q.length < 2 && (
            <div className="text-center py-10 text-xs" style={{ color: 'var(--c-text3)' }}>
              Ketik minimal 2 karakter untuk mencari…
            </div>
          )}
          {results && total === 0 && (
            <div className="text-center py-10 text-xs" style={{ color: 'var(--c-text3)' }}>
              Tidak ada hasil untuk "<strong style={{ color: 'var(--c-text2)' }}>{q}</strong>"
            </div>
          )}
          {results?.lhp?.length > 0 && (
            <div className="mb-1">
              <div className="dropdown-section">LHP</div>
              {results.lhp.map(r => (
                <button key={r.id_kayu} onClick={() => go('/lhp')}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left hover:bg-[var(--c-surface2)] transition-colors">
                  <Package size={13} style={{ color: 'var(--c-accent)', flexShrink: 0 }} />
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--c-text)' }}>{r.id_kayu}</div>
                    <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{r.jenis} · {r.status_baris}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
          {results?.penjualan?.length > 0 && (
            <div className="mb-1">
              <div className="dropdown-section">Penjualan</div>
              {results.penjualan.map(r => (
                <button key={r.id} onClick={() => go('/penjualan')}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left hover:bg-[var(--c-surface2)] transition-colors">
                  <ShoppingCart size={13} style={{ color: 'var(--c-blue)', flexShrink: 0 }} />
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--c-text)' }}>{r.no_skshhk || r.id_kayu}</div>
                    <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{r.pembeli || '-'}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
          {results?.customer?.length > 0 && (
            <div>
              <div className="dropdown-section">Customer</div>
              {results.customer.map(r => (
                <button key={r.id} onClick={() => go('/customer')}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left hover:bg-[var(--c-surface2)] transition-colors">
                  <Building2 size={13} style={{ color: 'var(--c-warn)', flexShrink: 0 }} />
                  <div>
                    <div className="text-sm font-medium" style={{ color: 'var(--c-text)' }}>{r.nama}</div>
                    <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{r.kode_customer} · {r.kota}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 py-2 text-xs flex gap-4"
          style={{ borderTop: '1px solid var(--c-border)', color: 'var(--c-text3)' }}>
          <span>
            <kbd className="px-1.5 py-0.5 rounded font-mono text-[10px]"
              style={{ background: 'var(--c-surface3)', border: '1px solid var(--c-border2)' }}>Esc</kbd> tutup
          </span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded font-mono text-[10px]"
              style={{ background: 'var(--c-surface3)', border: '1px solid var(--c-border2)' }}>/</kbd> buka
          </span>
        </div>
      </div>
    </div>
  )
}

/* ── Viewport width hook ───────────────────────────────────── */
function useViewportWidth() {
  const [w, setW] = useState(typeof window !== 'undefined' ? window.innerWidth : 1400)
  useEffect(() => {
    const fn = () => setW(window.innerWidth)
    window.addEventListener('resize', fn)
    return () => window.removeEventListener('resize', fn)
  }, [])
  return w
}

/* ── Primary nav (responsive priority) ─────────────────────── */
const PRIMARY_NAV = [
  { to: '/dashboard',  icon: LayoutDashboard, label: 'Dashboard',  end: true, priority: 1 },
  { to: '/lhc',        icon: TreePine,        label: 'LHC',        priority: 1 },
  { to: '/lhp',        icon: Package,         label: 'LHP & Stok', priority: 1 },
  { to: '/penjualan',  icon: ShoppingCart,    label: 'Penjualan',  priority: 1 },
  { to: '/pengukuran', icon: Ruler,           label: 'Pengukuran', priority: 2 },
  { to: '/laporan',    icon: FileText,        label: 'Laporan',    minRole: 'operator', priority: 2 },
  { to: '/stapel',     icon: Layers,          label: 'Stapel',     priority: 3 },
  { to: '/penarikan',  icon: Tractor,         label: 'Penarikan',  priority: 3 },
  { to: '/map',        icon: Map,             label: 'WebGIS',     priority: 4 },
]

/* Max priority visible by width */
function maxPriority(w) {
  if (w >= 1400) return 4
  if (w >= 1200) return 3
  if (w >= 1024) return 2
  return 1   // 768..1023 → essentials only
}

/* ── Admin Dropdown ─────────────────────────────────────────── */
const ADMIN_ITEMS = [
  { to: '/scan',             icon: QrCode,    label: 'QR & Scan',         onlyRoles: ['operator','superadmin'] },
  { to: '/customer',         icon: Building2, label: 'Customer',          perm:'master_customer'      },
  { to: '/master',           icon: Database,  label: 'Master Data',       perm:'master_data'      },
  { to: '/users',            icon: UserCog,   label: 'Manajemen User',    perm:'lihat_users'      },
  { to: '/audit-log',        icon: History,   label: 'Audit Log',         perm:'lihat_audit'      },
  { to: '/pengaturan',       icon: Settings,  label: 'Pengaturan Sistem', perm:'view_app_config'      },
  { to: '/query-editor',     icon: Terminal,  label: 'Query Editor',      perm:'view_query_editor' },
  { to: '/landing-settings', icon: Image,     label: 'Landing Page',      perm:'view_landing_settings' },
  { to: '/industri',         icon: Factory,   label: 'Portal Industri',   onlyRoles: ['superadmin'] },
]

function AdminDropdown({ overflowItems = [] }) {
  const { hasRole, can, user } = useAuth()
  const [open, setOpen]   = useState(false)
  const ref               = useRef()
  const location          = useLocation()

  /* close on outside click */
  useEffect(() => {
    if (!open) return
    const fn = e => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [open])

  const anyActive = [...ADMIN_ITEMS, ...overflowItems].some(it => location.pathname.startsWith(it.to))

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        className={`nav-tab ${anyActive || open ? 'active' : ''}`}
        onClick={() => setOpen(o => !o)}>
        <Settings size={13} />
        Pengaturan
        <ChevronDown size={11}
          style={{ transition: 'transform 0.15s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>

      {open && (
        <div className="dropdown-menu">
          {overflowItems.length > 0 && (
            <>
              <div className="dropdown-section">Menu Utama</div>
              {overflowItems.map(item => {
                if (item.onlyRoles && !item.onlyRoles.includes(user?.role)) return null
                if (item.perm ? !can(item.perm) : (item.minRole && !hasRole(item.minRole))) return null
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}>
                    <item.icon size={14} />
                    {item.label}
                  </NavLink>
                )
              })}
              <div className="dropdown-section">Administrasi</div>
            </>
          )}
          {ADMIN_ITEMS.map(item => {
            if (item.onlyRoles && !item.onlyRoles.includes(user?.role)) return null
            if (item.perm ? !can(item.perm) : (item.minRole && !hasRole(item.minRole))) return null
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}>
                <item.icon size={14} />
                {item.label}
                {(item.minRole === 'superadmin' || item.perm === 'view_query_editor' || item.perm === 'view_landing_settings') && (
                  <span className="ml-auto text-[9px] px-1 rounded"
                    style={{ background: '#fef2f2', color: '#991b1b' }}>SA</span>
                )}
              </NavLink>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ── Mobile Drawer ──────────────────────────────────────────── */
const ALL_NAV = [
  { to: '/dashboard',   icon: LayoutDashboard, label: 'Dashboard',      end: true           },
  { to: '/lhc',         icon: TreePine,        label: 'Data LHC'                            },
  { to: '/pengukuran',  icon: Ruler,           label: 'Pengukuran'                          },
  { to: '/lhp',         icon: Package,         label: 'LHP & Stok'                          },
  { to: '/penjualan',   icon: ShoppingCart,    label: 'Penjualan'                           },
  { to: '/stapel',      icon: Layers,          label: 'Stapel Meter'                        },
  { to: '/penarikan',   icon: Tractor,         label: 'Penarikan Kayu'                      },
  { to: '/laporan',     icon: FileText,        label: 'Laporan',       minRole: 'operator'  },
  { to: '/scan',        icon: QrCode,          label: 'QR & Scan',     onlyRoles: ['operator','superadmin'] },
  { to: '/map',         icon: Map,             label: 'WebGIS'                              },
  { to: '/customer',    icon: Building2,       label: 'Customer',      perm:'master_customer'     },
  { to: '/master',      icon: Database,        label: 'Master Data',   perm:'master_data'     },
  { to: '/users',            icon: UserCog,   label: 'Manajemen User',   perm:'lihat_users'      },
  { to: '/audit-log',        icon: History,   label: 'Audit Log',        perm:'lihat_audit'      },
  { to: '/pengaturan',       icon: Settings,  label: 'Pengaturan Sistem',perm:'view_app_config'      },
  { to: '/query-editor',     icon: Terminal,  label: 'Query Editor',     perm:'view_query_editor' },
  { to: '/landing-settings', icon: Image,     label: 'Landing Settings', perm:'view_landing_settings' },
  { to: '/industri',         icon: Factory,   label: 'Portal Industri',  onlyRoles: ['superadmin'] },
]

function MobileDrawer({ onClose, hasRole, can, userRole }) {
  const location = useLocation()
  return (
    <div className="fixed inset-0 z-[150]">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="absolute top-0 left-0 bottom-0 w-72 flex flex-col"
        style={{ background: 'var(--c-nav-bg)', borderRight: '1px solid rgba(255,255,255,0.06)' }}>

        <div className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full flex items-center justify-center overflow-hidden">
              <img src="/puhh-logo-v4.png" alt="PUHH" className="w-8 h-8 object-contain" />
            </div>
            <span className="font-display font-bold text-base tracking-widest text-white">PUHH</span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg"
            style={{ color: 'rgba(255,255,255,0.50)' }}>
            <X size={16} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {ALL_NAV.map(item => {
            if (item.perm ? !can(item.perm) : (item.minRole && !hasRole(item.minRole))) return null
            if (item.onlyRoles && !item.onlyRoles.includes(userRole)) return null
            const active = item.end
              ? location.pathname === item.to
              : location.pathname.startsWith(item.to)
            return (
              <NavLink key={item.to} to={item.to} onClick={onClose}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '9px 12px', borderRadius: 8,
                  fontSize: 13, fontWeight: 500, textDecoration: 'none',
                  color: active ? '#fff' : 'rgba(255,255,255,0.55)',
                  background: active ? 'rgba(255,255,255,0.14)' : 'transparent',
                  transition: 'all 0.12s',
                }}>
                <item.icon size={15} />
                {item.label}
              </NavLink>
            )
          })}
        </nav>

        <div className="p-4" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 text-xs font-mono"
            style={{ color: 'rgba(255,255,255,0.25)' }}>
            <Leaf size={10} />
            PUHH &copy; {new Date().getFullYear()}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ── Live Clock ─────────────────────────────────────────────── */
function LiveClock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <span className="font-mono text-xs hidden xl:block"
      style={{ color: 'rgba(255,255,255,0.35)' }}>
      {now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
    </span>
  )
}

/* ── Sidebar nav (grouped) ──────────────────────────────────── */
const NAV_GROUPS = [
  { title: null, items: [
    { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard', end: true },
  ]},
  { title: 'Produksi', items: [
    { to: '/lhc',        icon: TreePine,     label: 'LHC' },
    { to: '/pengukuran', icon: Ruler,        label: 'Pengukuran' },
    { to: '/lhp',        icon: Package,      label: 'LHP & Stok' },
    { to: '/stapel',     icon: Layers,       label: 'Stapel' },
    { to: '/penarikan',  icon: Tractor,      label: 'Penarikan' },
  ]},
  { title: 'Penjualan', items: [
    { to: '/penjualan',  icon: ShoppingCart, label: 'Penjualan' },
    { to: '/scan',       icon: QrCode,       label: 'QR & Scan', onlyRoles: ['operator','superadmin'] },
  ]},
  { title: 'Laporan & Peta', items: [
    { to: '/laporan',    icon: FileText,     label: 'Laporan', minRole: 'viewer' },
    { to: '/map',        icon: Map,          label: 'WebGIS' },
  ]},
  { title: 'Data Master', items: [
    { to: '/customer',   icon: Building2,    label: 'Customer', perm: 'master_customer' },
    { to: '/master',     icon: Database,     label: 'Master Data', perm: 'master_data' },
  ]},
  { title: 'Administrasi', items: [
    { to: '/industri',   icon: Factory,      label: 'Portal Industri', onlyRoles: ['superadmin'] },
    { to: '/users',      icon: UserCog,      label: 'Manajemen User', perm: 'lihat_users' },
    { to: '/audit-log',  icon: History,      label: 'Audit Log', perm: 'lihat_audit' },
    { to: '/pengaturan', icon: Settings,     label: 'Pengaturan', perm: 'view_app_config' },
    { to: '/query-editor', icon: Terminal,   label: 'Query Editor', perm: 'view_query_editor' },
    { to: '/landing-settings', icon: Image,  label: 'Landing Page', perm: 'view_landing_settings' },
  ]},
]

function SidebarNav({ collapsed, onNavigate }) {
  const { hasRole, can, user } = useAuth()
  const location = useLocation()
  const allow = (it) =>
    (it.onlyRoles ? it.onlyRoles.includes(user?.role)
      : it.perm ? can(it.perm) : (!it.minRole || hasRole(it.minRole)))

  return (
    <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
      {NAV_GROUPS.map((g, gi) => {
        const items = g.items.filter(allow)
        if (!items.length) return null
        return (
          <div key={gi}>
            {g.title && !collapsed && (
              <div className="px-2.5 mb-1 text-[10px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--c-text3)' }}>{g.title}</div>
            )}
            <div className="space-y-0.5">
              {items.map(it => {
                const active = it.end ? location.pathname === it.to : location.pathname.startsWith(it.to)
                return (
                  <NavLink key={it.to} to={it.to} onClick={onNavigate} title={collapsed ? it.label : undefined}
                    className="flex items-center rounded-lg transition-colors"
                    style={{
                      gap: 11, padding: collapsed ? '9px 0' : '8px 10px',
                      justifyContent: collapsed ? 'center' : 'flex-start',
                      fontSize: 13.5, fontWeight: active ? 600 : 500,
                      color: active ? 'var(--c-side-active-text)' : 'var(--c-side-text)',
                      background: active ? 'var(--c-side-active)' : 'transparent',
                    }}
                    onMouseEnter={e => { if (!active) e.currentTarget.style.background = 'var(--c-side-hover)' }}
                    onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
                    <it.icon size={17} style={{ flexShrink: 0 }} />
                    {!collapsed && <span className="truncate">{it.label}</span>}
                  </NavLink>
                )
              })}
            </div>
          </div>
        )
      })}
    </nav>
  )
}

/* ── Main Layout ────────────────────────────────────────────── */
export default function Layout() {
  const { user, logout, hasRole, can } = useAuth()
  const { theme, toggle: toggleTheme } = useTheme()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sipuhh_sidebar') === '1')
  useEffect(() => { localStorage.setItem('sipuhh_sidebar', collapsed ? '1' : '0') }, [collapsed])
  const navigate = useNavigate()
  const location = useLocation()

  const [alertCount,   setAlertCount]   = useState(0)
  const [poAlerts,     setPoAlerts]     = useState([])
  const [showAlerts,   setShowAlerts]   = useState(false)
  const [showSearch,   setShowSearch]   = useState(false)
  const [showMobile,   setShowMobile]   = useState(false)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const [isOnline,     setIsOnline]     = useState(navigator.onLine)
  const userMenuRef  = useRef()
  const alertMenuRef = useRef()

  useEffect(() => {
    const goOn  = () => setIsOnline(true)
    const goOff = () => setIsOnline(false)
    window.addEventListener('online',  goOn)
    window.addEventListener('offline', goOff)
    return () => { window.removeEventListener('online', goOn); window.removeEventListener('offline', goOff) }
  }, [])

  useEffect(() => {
    let stokN = 0, poN = 0
    Promise.all([
      api.get('/dashboard/alert').then(r => {
        stokN = (r.data?.alerts || []).filter(a => a.level === 'warning').length
      }).catch(() => {}),
      api.get('/customer/po-alerts').then(r => {
        const list = r.data?.alerts || []
        setPoAlerts(list)
        poN = list.length
        const danger = list.filter(a => a.level === 'danger')
        if (danger.length > 0) {
          toast.error(`${danger.length} Kontrak/PO kritis: deadline/volume hampir habis`, { duration: 6000 })
        }
      }).catch(() => {}),
    ]).then(() => setAlertCount(stokN + poN))
  }, [])

  useEffect(() => {
    if (!showAlerts) return
    const fn = e => { if (!alertMenuRef.current?.contains(e.target)) setShowAlerts(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [showAlerts])

  useEffect(() => {
    const fn = e => {
      if (e.key === '/' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
        e.preventDefault(); setShowSearch(true)
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [])

  useEffect(() => {
    if (!showUserMenu) return
    const fn = e => { if (!userMenuRef.current?.contains(e.target)) setShowUserMenu(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [showUserMenu])

  const { updateInfo, dismiss: dismissUpdate } = useUpdateCheck()
  const vw = useViewportWidth()
  const maxPrio = maxPriority(vw)
  const visibleNav  = PRIMARY_NAV.filter(it => it.priority <= maxPrio && (!it.minRole || hasRole(it.minRole)))
  const overflowNav = PRIMARY_NAV.filter(it => it.priority >  maxPrio && (!it.minRole || hasRole(it.minRole)))

  const ROLE_LABEL = { viewer: 'Viewer', operator: 'Operator', admin: 'Admin', superadmin: 'Superadmin' }
  const initial = user?.nama?.charAt(0)?.toUpperCase() || '?'

  const sw = collapsed ? 64 : 240
  const topbarIcon = {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: 36, height: 36, borderRadius: 10, border: 'none', cursor: 'pointer',
    background: 'transparent', color: 'var(--c-text2)',
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', backgroundImage: 'var(--c-bg-grad)', backgroundAttachment: 'fixed' }}>

      {/* ── Offline Banner ── */}
      {!isOnline && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
          background: '#b45309', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 6, fontSize: 12, fontWeight: 600, padding: '5px 0',
          letterSpacing: '0.04em',
        }}>
          <WifiOff size={13} />
          OFFLINE - Menampilkan data cache terakhir. Penyimpanan diblokir hingga koneksi pulih.
        </div>
      )}

      {/* ── Sidebar (desktop) ── */}
      <aside className="hidden md:flex flex-col" style={{
        position: 'fixed', top: !isOnline ? 30 : 0, left: 0, bottom: 0, width: sw, zIndex: 40,
        background: 'var(--c-side-bg)', borderRight: '1px solid var(--c-side-border)', transition: 'width .18s',
      }}>
        <NavLink to="/" className="flex items-center gap-2.5 shrink-0"
          style={{ height: 58, padding: '0 15px', borderBottom: '1px solid var(--c-side-border)', textDecoration: 'none' }}>
          <img src="/puhh-logo-v4.png" alt="PUHH" className="w-8 h-8 object-contain shrink-0" />
          {!collapsed && <span className="font-display font-bold text-base tracking-widest" style={{ color: 'var(--c-text)' }}>PUHH</span>}
        </NavLink>
        <SidebarNav collapsed={collapsed} />
        <div style={{ borderTop: '1px solid var(--c-side-border)', padding: 8 }}>
          <button onClick={() => setCollapsed(c => !c)} className="flex items-center rounded-lg w-full transition-colors"
            style={{ gap: 11, padding: collapsed ? '9px 0' : '8px 10px', justifyContent: collapsed ? 'center' : 'flex-start',
              color: 'var(--c-side-text)', fontSize: 13, background: 'transparent', border: 'none', cursor: 'pointer' }}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--c-side-hover)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            {!collapsed && <span>Ciutkan</span>}
          </button>
        </div>
      </aside>

      {/* ── Main column ── */}
      <div style={{ marginLeft: vw >= 768 ? sw : 0, transition: 'margin .18s' }}>

        {/* Topbar (fixed — tetap tampil saat scroll) */}
        <header className="flex items-center gap-1.5 px-4" style={{
          position: 'fixed', top: !isOnline ? 30 : 0, left: vw >= 768 ? sw : 0, right: 0,
          zIndex: 30, height: 58, transition: 'left .18s',
          background: 'var(--c-surface)', borderBottom: '1px solid var(--c-border)',
        }}>
          <button className="md:hidden" style={topbarIcon} onClick={() => setShowMobile(true)} title="Menu"><Menu size={19} /></button>
          <div className="flex-1" />

          {/* Search */}
          <button onClick={() => setShowSearch(true)} title="Cari (/)"
            className="flex items-center gap-2 rounded-lg"
            style={{ padding: '7px 12px', color: 'var(--c-text2)', background: 'var(--c-surface2)', border: '1px solid var(--c-border)', fontSize: 13, cursor: 'pointer' }}>
            <Search size={15} /><span className="hidden lg:inline">Cari…</span>
            <kbd className="hidden xl:inline text-[10px] px-1 rounded font-mono" style={{ background: 'var(--c-surface3)', color: 'var(--c-text3)' }}>/</kbd>
          </button>

          {/* Theme toggle */}
          <button onClick={toggleTheme} style={topbarIcon} title={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}
            onMouseEnter={e => e.currentTarget.style.background = 'var(--c-surface2)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          {/* Bell */}
          <div ref={alertMenuRef} style={{ position: 'relative' }}>
              <button className="relative" style={topbarIcon} onClick={() => setShowAlerts(o=>!o)} title="Alert"
                onMouseEnter={e => e.currentTarget.style.background = 'var(--c-surface2)'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                <Bell size={17} />
                {alertCount > 0 && (
                  <span className="absolute top-0 right-0 w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center"
                    style={{ background: '#dc2626', color: '#fff', transform: 'translate(30%, -30%)' }}>
                    {alertCount > 9 ? '9+' : alertCount}
                  </span>
                )}
              </button>
              {showAlerts && (
                <div style={{
                  position:'absolute', top:'100%', right:0, marginTop:6, width:380, maxHeight:480,
                  overflowY:'auto', background:'var(--c-surface)', border:'1px solid var(--c-border)',
                  borderRadius:10, boxShadow:'0 10px 40px rgba(0,0,0,0.25)', zIndex:1000,
                }}>
                  <div style={{ padding:'10px 12px', borderBottom:'1px solid var(--c-border)',
                    fontSize:12, fontWeight:600, color:'var(--c-text)' }}>
                    Peringatan Kontrak/PO ({poAlerts.length})
                  </div>
                  {poAlerts.length === 0 && (
                    <div style={{ padding:16, fontSize:12, color:'var(--c-text3)', textAlign:'center' }}>
                      Tidak ada Kontrak/PO yang mendekati deadline/limit.
                    </div>
                  )}
                  {poAlerts.map(a => (
                    <button key={a.id}
                      onClick={() => { setShowAlerts(false); navigate(`/customer?cust=${a.id_customer}&po=${a.id}`) }}
                      style={{
                        display:'block', width:'100%', textAlign:'left', padding:'10px 12px',
                        borderBottom:'1px solid var(--c-border)', background:'transparent',
                        border:'none', cursor:'pointer', borderLeft:`3px solid ${a.level==='danger'?'#dc2626':'#d97706'}`,
                      }}
                      onMouseEnter={e=>e.currentTarget.style.background='var(--c-hover)'}
                      onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                      <div style={{ fontSize:12, fontWeight:600, color:'var(--c-text)' }}>
                        {a.nama_customer}
                      </div>
                      <div style={{ fontSize:11, color:'var(--c-text2)', marginTop:2 }}>
                        {a.no_po_kontrak}
                        {a.tgl_berakhir && (
                          <span style={{ color:'var(--c-text3)' }}>
                            {' '}s/d {new Date(a.tgl_berakhir).toLocaleDateString('id-ID')}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize:11, color:a.level==='danger'?'#dc2626':'#d97706', marginTop:3 }}>
                        {a.reasons.join(' · ')}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

          {/* User menu */}
          <div ref={userMenuRef} style={{ position: 'relative', marginLeft: 2 }}>
              <button
                onClick={() => setShowUserMenu(o => !o)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '4px 6px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  background: showUserMenu ? 'var(--c-surface2)' : 'transparent',
                  transition: 'background 0.15s',
                }}>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white"
                  style={{ background: 'linear-gradient(135deg, #0a7566, #0d9a86)' }}>
                  {initial}
                </div>
                <div className="hidden sm:block text-left">
                  <div className="text-xs font-semibold leading-none" style={{ color: 'var(--c-text)' }}>
                    {user?.nama?.split(' ')[0] || user?.username}
                  </div>
                  <div className="text-[10px] mt-0.5" style={{ color: 'var(--c-text3)' }}>
                    {ROLE_LABEL[user?.role] || user?.role}
                  </div>
                </div>
                <ChevronDown size={12}
                  style={{ color: 'var(--c-text3)', transition: 'transform 0.15s', transform: showUserMenu ? 'rotate(180deg)' : 'none' }} />
              </button>

              {showUserMenu && (
                <div className="dropdown-menu" style={{ right: 0, left: 'auto', minWidth: 210 }}>
                  <div className="px-3 py-2.5 mb-1" style={{ borderBottom: '1px solid var(--c-border)' }}>
                    <div className="text-sm font-semibold" style={{ color: 'var(--c-text)' }}>{user?.nama}</div>
                    <div className="text-xs mt-0.5 font-mono" style={{ color: 'var(--c-text3)' }}>@{user?.username}</div>
                    <span className="badge badge-teal mt-2" style={{ fontSize: 10 }}>
                      {ROLE_LABEL[user?.role]}
                    </span>
                  </div>
                  <button
                    className="dropdown-item"
                    style={{ color: 'var(--c-danger)' }}
                    onClick={() => { setShowUserMenu(false); logout() }}>
                    <LogOut size={14} /> Keluar dari Sistem
                  </button>
                </div>
              )}
            </div>

        </header>

        {/* ── Page Content (offset header fixed) ── */}
        <main style={{ paddingTop: (!isOnline ? 30 : 0) + 58, minHeight: '100vh' }}>
        <UpdateBanner updateInfo={updateInfo} onDismiss={dismissUpdate} />
        <div key={location?.pathname || 'page'} className="page-enter app-main">
          <ErrorBoundary level="page">
            <Outlet />
          </ErrorBoundary>
        </div>
        </main>
      </div>

      {showSearch && <SearchModal onClose={() => setShowSearch(false)} />}
      {showMobile && <MobileDrawer onClose={() => setShowMobile(false)} hasRole={hasRole} can={can} userRole={user?.role} />}
    </div>
  )
}

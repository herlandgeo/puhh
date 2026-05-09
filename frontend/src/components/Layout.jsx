import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.jsx'
import {
  LayoutDashboard, TreePine, ShoppingCart, FileText,
  QrCode, Database, LogOut, Bell, Ruler, Users, ClipboardList,
  BarChart3, UserCog, History, Search, Package, Building2,
  ChevronDown, X, Menu, Settings, Leaf, Terminal, Image, Map, Layers, Truck,
  WifiOff,
} from 'lucide-react'
import { useState, useEffect, useRef } from 'react'
import api from '../utils/api'
import useUpdateCheck from '../hooks/useUpdateCheck'
import UpdateBanner from './UpdateBanner'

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
      <div className="relative w-full max-w-lg card flex flex-col"
        style={{ maxHeight: '68vh', boxShadow: '0 20px 60px rgba(0,0,0,0.18)' }}>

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
                    <div className="text-xs" style={{ color: 'var(--c-text3)' }}>{r.pembeli || '—'}</div>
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

/* ── Admin Dropdown ─────────────────────────────────────────── */
const ADMIN_ITEMS = [
  { to: '/scan',             icon: QrCode,    label: 'QR & Scan',         onlyRoles: ['operator','superadmin'] },
  { to: '/customer',         icon: Building2, label: 'Customer',          minRole: 'admin'      },
  { to: '/master',           icon: Database,  label: 'Master Data',       minRole: 'admin'      },
  { to: '/users',            icon: UserCog,   label: 'Manajemen User',    minRole: 'admin'      },
  { to: '/audit-log',        icon: History,   label: 'Audit Log',         minRole: 'admin'      },
  { to: '/pengaturan',       icon: Settings,  label: 'Pengaturan Sistem', minRole: 'admin'      },
  { to: '/query-editor',     icon: Terminal,  label: 'Query Editor',      minRole: 'superadmin' },
  { to: '/landing-settings', icon: Image,     label: 'Landing Page',      minRole: 'superadmin' },
]

function AdminDropdown() {
  const { hasRole, user } = useAuth()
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

  const anyActive = ADMIN_ITEMS.some(it => location.pathname.startsWith(it.to))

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
          {ADMIN_ITEMS.map(item => {
            if (item.onlyRoles && !item.onlyRoles.includes(user?.role)) return null
            if (item.minRole && !hasRole(item.minRole)) return null
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}>
                <item.icon size={14} />
                {item.label}
                {item.minRole === 'superadmin' && (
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
  { to: '/penarikan',   icon: Truck,           label: 'Penarikan Kayu'                      },
  { to: '/laporan',     icon: FileText,        label: 'Laporan',       minRole: 'operator'  },
  { to: '/scan',        icon: QrCode,          label: 'QR & Scan',     onlyRoles: ['operator','superadmin'] },
  { to: '/map',         icon: Map,             label: 'WebGIS'                              },
  { to: '/customer',    icon: Building2,       label: 'Customer',      minRole: 'admin'     },
  { to: '/master',      icon: Database,        label: 'Master Data',   minRole: 'admin'     },
  { to: '/users',            icon: UserCog,   label: 'Manajemen User',   minRole: 'admin'      },
  { to: '/audit-log',        icon: History,   label: 'Audit Log',        minRole: 'admin'      },
  { to: '/pengaturan',       icon: Settings,  label: 'Pengaturan Sistem',minRole: 'admin'      },
  { to: '/query-editor',     icon: Terminal,  label: 'Query Editor',     minRole: 'superadmin' },
  { to: '/landing-settings', icon: Image,     label: 'Landing Settings', minRole: 'superadmin' },
]

function MobileDrawer({ onClose, hasRole, userRole }) {
  const location = useLocation()
  return (
    <div className="fixed inset-0 z-[150]">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="absolute top-0 left-0 bottom-0 w-72 flex flex-col"
        style={{ background: 'var(--c-nav-bg)', borderRight: '1px solid rgba(255,255,255,0.06)' }}>

        <div className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center overflow-hidden"
              style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.15)' }}>
              <img src="/puhh-logo.png" alt="PUHH" className="w-7 h-7 object-contain" />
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
            if (item.minRole && !hasRole(item.minRole)) return null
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

/* ── Main Layout ────────────────────────────────────────────── */
export default function Layout() {
  const { user, logout, hasRole } = useAuth()
  const navigate = useNavigate()

  const [alertCount,   setAlertCount]   = useState(0)
  const [showSearch,   setShowSearch]   = useState(false)
  const [showMobile,   setShowMobile]   = useState(false)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const [isOnline,     setIsOnline]     = useState(navigator.onLine)
  const userMenuRef = useRef()

  useEffect(() => {
    const goOn  = () => setIsOnline(true)
    const goOff = () => setIsOnline(false)
    window.addEventListener('online',  goOn)
    window.addEventListener('offline', goOff)
    return () => { window.removeEventListener('online', goOn); window.removeEventListener('offline', goOff) }
  }, [])

  useEffect(() => {
    api.get('/dashboard/alert').then(r => {
      setAlertCount((r.data?.alerts || []).filter(a => a.level === 'warning').length)
    }).catch(() => {})
  }, [])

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

  const ROLE_LABEL = { viewer: 'Viewer', operator: 'Operator', admin: 'Admin', superadmin: 'Superadmin' }
  const initial = user?.nama?.charAt(0)?.toUpperCase() || '?'

  return (
    <div style={{ background: 'var(--c-bg)' }}>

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
          OFFLINE — Menampilkan data cache terakhir. Penyimpanan diblokir hingga koneksi pulih.
        </div>
      )}

      {/* ── Top Navigation ── */}
      <nav className="topnav" style={{ marginTop: !isOnline ? 30 : 0 }}>
        <div className="topnav-inner">

          {/* Logo / brand */}
          <NavLink to="/" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 10, marginRight: 12, flexShrink: 0 }}>
            <div className="w-8 h-8 rounded-xl flex items-center justify-center overflow-hidden"
              style={{ background: 'linear-gradient(135deg, #0a7566, #0d9a86)' }}>
              <img src="/puhh-logo.png" alt="PUHH" className="w-7 h-7 object-contain" />
            </div>
            <span className="font-display font-bold text-base tracking-widest text-white hidden sm:block">PUHH</span>
          </NavLink>

          {/* ── Primary nav (desktop) ── */}
          <div className="hidden md:flex items-center gap-0.5 flex-1 min-w-0 overflow-hidden">
            <NavLink to="/dashboard" end className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <LayoutDashboard size={13} /> Dashboard
            </NavLink>
            <NavLink to="/lhc" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <TreePine size={13} /> LHC
            </NavLink>
            <NavLink to="/pengukuran" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <Ruler size={13} /> Pengukuran
            </NavLink>
            <NavLink to="/lhp" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <Package size={13} /> LHP &amp; Stok
            </NavLink>
            <NavLink to="/penjualan" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <ShoppingCart size={13} /> Penjualan
            </NavLink>
            <NavLink to="/stapel" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <Layers size={13} /> Stapel
            </NavLink>
            <NavLink to="/penarikan" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <Truck size={13} /> Penarikan
            </NavLink>
            {hasRole('operator') && (
              <NavLink to="/laporan" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
                <FileText size={13} /> Laporan
              </NavLink>
            )}
            <NavLink to="/map" className={({ isActive }) => `nav-tab${isActive ? ' active' : ''}`}>
              <Map size={13} /> WebGIS
            </NavLink>
          </div>

          {/* Pengaturan dropdown — tampil untuk operator+ agar QR & Scan bisa diakses */}
          {hasRole('operator') && (
            <div className="hidden md:block shrink-0">
              <AdminDropdown />
            </div>
          )}

          {/* Spacer mobile */}
          <div className="flex-1 md:hidden" />

          {/* ── Actions ── */}
          <div className="flex items-center gap-1 shrink-0 ml-1">

            {/* Search */}
            <button className="nav-tab" onClick={() => setShowSearch(true)} title="Cari (/)">
              <Search size={14} />
              <span className="hidden lg:inline">Cari</span>
              <kbd className="hidden xl:inline text-[10px] px-1 rounded font-mono ml-0.5"
                style={{
                  background: 'rgba(255,255,255,0.07)',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: 'rgba(255,255,255,0.35)',
                }}>/</kbd>
            </button>

            {/* Bell */}
            <button className="nav-tab relative" onClick={() => navigate('/')} title="Alert">
              <Bell size={14} />
              {alertCount > 0 && (
                <span className="absolute top-0 right-0 w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center"
                  style={{ background: '#dc2626', color: '#fff', transform: 'translate(30%, -30%)' }}>
                  {alertCount > 9 ? '9+' : alertCount}
                </span>
              )}
            </button>

            {/* User menu */}
            <div ref={userMenuRef} style={{ position: 'relative', marginLeft: 4 }}>
              <button
                onClick={() => setShowUserMenu(o => !o)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '5px 8px', borderRadius: 8, border: 'none', cursor: 'pointer',
                  background: showUserMenu ? 'rgba(255,255,255,0.10)' : 'transparent',
                  transition: 'background 0.15s',
                }}>
                <div className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold text-white"
                  style={{ background: 'linear-gradient(135deg, #0a7566, #0d9a86)' }}>
                  {initial}
                </div>
                <div className="hidden sm:block text-left">
                  <div className="text-xs font-semibold leading-none text-white">
                    {user?.nama?.split(' ')[0] || user?.username}
                  </div>
                  <div className="text-[10px] mt-0.5"
                    style={{ color: 'rgba(255,255,255,0.42)' }}>
                    {ROLE_LABEL[user?.role] || user?.role}
                  </div>
                </div>
                <ChevronDown size={11}
                  style={{ color: 'rgba(255,255,255,0.38)', transition: 'transform 0.15s', transform: showUserMenu ? 'rotate(180deg)' : 'none' }} />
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

            {/* Mobile hamburger */}
            <button className="nav-tab md:hidden" onClick={() => setShowMobile(true)}>
              <Menu size={16} />
            </button>
          </div>
        </div>
      </nav>

      {/* ── Page Content ── */}
      <main style={{ paddingTop: isOnline ? 58 : 88, minHeight: '100vh' }}>
        <UpdateBanner updateInfo={updateInfo} onDismiss={dismissUpdate} />
        <div style={{ maxWidth: 1400, margin: '0 auto', padding: '24px 20px' }}>
          <Outlet />
        </div>
      </main>

      {showSearch && <SearchModal onClose={() => setShowSearch(false)} />}
      {showMobile && <MobileDrawer onClose={() => setShowMobile(false)} hasRole={hasRole} userRole={user?.role} />}
    </div>
  )
}

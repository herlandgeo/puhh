import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { PRIMARY_NAV, ADMIN_ITEMS, ALL_NAV, NAV_GROUPS, canSeeNav, bolehMasuk, type ItemNav } from '../config/nav'
import { ruangKerja } from '../config/bagian'
import { t } from '../utils/bahasa'
import type { NilaiAuth } from '../hooks/useAuth'
import {
  LayoutDashboard, TreePine, ShoppingCart, FileText,
  QrCode, Database, LogOut, Bell, Ruler, Users, ClipboardList,
  BarChart3, UserCog, History, Search, Package, Building2,
  ChevronDown, X, Menu, Settings, Leaf, Terminal, Image, Map, Layers, Tractor,
  WifiOff, Factory, Moon, Sun, PanelLeftClose, PanelLeftOpen, Clock, Lock, Sparkles, Volume2, VolumeX,
  ChevronUp,
} from 'lucide-react'
import { useTheme } from '../hooks/useTheme'
import { useState, useEffect, useRef, lazy, Suspense, type ReactNode, type CSSProperties } from 'react'
// panel Asisten AI dimuat hanya saat dibuka
const AsistenAI = lazy(() => import('./AsistenAI'))
import toast from 'react-hot-toast'
import api, { pantauDataTersimpan } from '../utils/api'
import useUpdateCheck from '../hooks/useUpdateCheck'
import { useNotifikasi } from '../hooks/useNotifikasi'
import { suaraAktif, aturSuara, playNotifSound } from '../utils/sound'
import { fmtTglSlashJam } from '../utils/fmt'
import UpdateBanner from './UpdateBanner'
import ErrorBoundary from './ErrorBoundary'
import CariPerintah from './CariPerintah'
import BarStatus, { StatusProvider } from './BarStatus'
import PenundaanSaya from './PenundaanSaya'
import KontrolZoom from './KontrolZoom'
import { useZoom } from '../hooks/useZoom'
import { PanelProvider, useIsiPanel, useResetPanel } from './PanelSamping'
import { PitaProvider, useGrupHalaman, useResetPita, GrupPita, type Grup } from './PitaPerintah'

/** Jawaban /dashboard/search. */
interface HasilCari {
  lhp?: { id_kayu: string; jenis?: string; status_baris?: string }[]
  penjualan?: { id: number; no_skshhk?: string; id_kayu?: string; pembeli?: string }[]
  customer?: { id: number; nama: string; kode_customer?: string; kota?: string }[]
}
/** Satu peringatan dari /customer/po-alerts. */
interface PeringatanPo {
  id: number
  id_customer: number
  nama_customer: string
  no_po_kontrak: string
  /** blok khusus perpanjangan (kuota sendiri); null = PO induk */
  blok?: string | null
  tgl_berakhir?: string | null
  level: 'danger' | 'warning'
  reasons: string[]
}

/* ── Search Modal ───────────────────────────────────────────── */
function SearchModal({ onClose }: { onClose: () => void }) {
  const [q, setQ]             = useState('')
  const [results, setResults] = useState<HasilCari | null>(null)
  const [loading, setLoading] = useState(false)
  const inputRef              = useRef<HTMLInputElement>(null)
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
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [onClose])

  const go = (path: string) => { navigate(path); onClose() }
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
            placeholder="Cari batang kayu, penjualan, pembeli…"
            value={q} onChange={e => setQ(e.target.value)} />
          {loading && (
            <div className="w-4 h-4 border-2 rounded-full animate-spin"
              style={{ borderColor: 'var(--c-accent)', borderTopColor: 'transparent' }} />
          )}
          <button aria-label="Tutup" title="Tutup" onClick={onClose}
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
          {!!results?.lhp?.length && (
            <div className="mb-1">
              <div className="dropdown-section">{t('LHP')}</div>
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
          {!!results?.penjualan?.length && (
            <div className="mb-1">
              <div className="dropdown-section">{t('Penjualan')}</div>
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
          {!!results?.customer?.length && (
            <div>
              <div className="dropdown-section">{t('Pembeli')}</div>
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
            <kbd className="px-1.5 py-0.5 rounded font-mono text-[11px]"
              style={{ background: 'var(--c-surface3)', border: '1px solid var(--c-border2)' }}>Esc</kbd> tutup
          </span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded font-mono text-[11px]"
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

/* ── Admin Dropdown ─────────────────────────────────────────── */
function AdminDropdown({ overflowItems = [] }: { overflowItems?: ItemNav[] }) {
  const { hasRole, can, user } = useAuth()
  const [open, setOpen]   = useState(false)
  const ref               = useRef<HTMLDivElement>(null)
  const location          = useLocation()

  /* close on outside click */
  useEffect(() => {
    if (!open) return
    const fn = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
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
              <div className="dropdown-section">{t('Menu Utama')}</div>
              {overflowItems.map(item => {
                if (item.onlyRoles && !item.onlyRoles.includes(user?.role ?? '')) return null
                if (item.perm ? !can(item.perm) : (item.minRole && !hasRole(item.minRole))) return null
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}>
                    <item.icon size={14} />
                    {t(item.label)}
                  </NavLink>
                )
              })}
              <div className="dropdown-section">{t('Pengaturan')}</div>
            </>
          )}
          {ADMIN_ITEMS.map(item => {
            if (!canSeeNav(item, { user, can, hasRole })) return null
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className={({ isActive }) => `dropdown-item${isActive ? ' active' : ''}`}>
                <item.icon size={14} />
                {t(item.label)}
                {item.badge && (
                  <span className="ml-auto text-[11px] px-1 rounded"
                    style={{ background: 'var(--t-merah-bg)', color: 'var(--t-merah-tx2)' }}>{item.badge}</span>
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
function MobileDrawer({ onClose, hasRole, can, userRole }: {
  onClose: () => void
  hasRole: NilaiAuth['hasRole']
  can: NilaiAuth['can']
  userRole?: string
}) {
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
            <span className="font-display font-bold text-base tracking-widest text-white">PUHH&amp;IN</span>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1.5 rounded-lg"
            style={{ color: 'rgba(255,255,255,0.50)' }}>
            <X size={16} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {ALL_NAV.map(item => {
            // canSeeNav hanya membaca role; pengguna lengkap tak diperlukan di sini
            const user = { role: userRole } as NilaiAuth['user']
            if (!canSeeNav(item, { user, can, hasRole })) return null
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
                {t(item.label)}
              </NavLink>
            )
          })}
        </nav>

        <div className="p-4" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="flex items-center gap-2 text-xs font-mono"
            style={{ color: 'rgba(255,255,255,0.25)' }}>
            <Leaf size={10} />
            PUHH&amp;IN &copy; {new Date().getFullYear()}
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
/**
 * Pita navigasi — kelompok menu jadi tab di atas, isinya tombol berikon.
 *
 * Menggantikan sidebar: perintah berpindah layar ada di satu tempat yang
 * sama tingginya untuk semua halaman, dan ruang kiri bebas dipakai panel
 * penyaring. Sumbernya tetap config/nav.js beserta aturan hak aksesnya.
 */
function PitaNavigasi({ tugas }: { tugas: number }) {
  const { hasRole, can, user } = useAuth()
  const location = useLocation()
  const grupHalaman = useGrupHalaman().filter((g): g is Grup => !!g)
  const allow = (it: ItemNav) => canSeeNav(it, { user, can, hasRole })

  // tab pertama = ruang kerja bagian user; tab lain tetap ada
  const grup = [
    { judul: user?.bagian || '', items: ruangKerja(user?.bagian).filter(allow) },
    ...NAV_GROUPS.map(g => ({ judul: g.title || 'Dashboard', items: g.items.filter(allow) })),
  ].filter(g => g.items.length)

  // tab yang terbuka mengikuti layar yang sedang dibuka, sampai diganti sendiri
  const grupAktif = grup.findIndex(g =>
    g.items.some(it => (it.end ? location.pathname === it.to
                               : location.pathname.startsWith(it.to))))
  const [tab, setTab] = useState(grupAktif < 0 ? 0 : grupAktif)
  useEffect(() => { if (grupAktif >= 0) setTab(grupAktif) }, [grupAktif])

  // Pita ringkas (seperti "Ciutkan Pita" di Word): hanya baris tab yang tampil; klik tab
  // memunculkan isi pita sebagai lapisan di atas halaman (tinggi kepala tidak berubah).
  const [ringkas, setRingkas] = useState(() => localStorage.getItem('sipuhh_pita_ringkas') === '1')
  const [intip, setIntip] = useState(false)
  const kotak = useRef<HTMLDivElement>(null)
  const ubahRingkas = () => setRingkas(v => {
    try { localStorage.setItem('sipuhh_pita_ringkas', v ? '0' : '1') } catch { /* diblokir */ }
    return !v
  })
  useEffect(() => setIntip(false), [location.pathname, ringkas])
  useEffect(() => {
    const tekan = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'F1') { e.preventDefault(); ubahRingkas() }
      if (e.key === 'Escape') setIntip(false)
    }
    window.addEventListener('keydown', tekan)
    return () => window.removeEventListener('keydown', tekan)
  }, [])
  useEffect(() => {
    if (!intip) return
    const luar = (e: MouseEvent) => { if (!kotak.current?.contains(e.target as Node)) setIntip(false) }
    document.addEventListener('mousedown', luar)
    return () => document.removeEventListener('mousedown', luar)
  }, [intip])

  if (!grup.length) return null
  const isi = grup[Math.min(tab, grup.length - 1)]
  const pilihTab = (i: number) => {
    if (ringkas) setIntip(v => !(v && i === tab))
    setTab(i)
  }
  const tampilIsi = !ringkas || intip

  return (
    <div ref={kotak} style={{ position: 'relative' }}>
      {/* baris tab kelompok, dengan tombol Berkas di ujung kiri */}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 28,
                    padding: '0 8px', background: 'var(--c-surface2)' }}>
        {/* Beranda = halaman depan aplikasi, seperti tombol Project di
            RustGIS yang membuka halaman awal. Dashboard ada di tab pita. */}
        <NavLink to="/" title="Beranda — halaman depan"
          style={{ background: '#b84a2c', color: '#fff', height: 24, padding: '0 13px',
                   borderRadius: 4, fontWeight: 700, fontSize: 12, marginRight: 8,
                   display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
          Beranda
        </NavLink>
        {grup.map((g, i) => (
          <button key={t(g.judul)} onClick={() => pilihTab(i)} onDoubleClick={ubahRingkas}
            aria-expanded={ringkas ? intip && i === tab : undefined}
            style={{ height: 24, padding: '0 13px', fontSize: 12.5,
                     fontWeight: i === tab ? 700 : 500,
                     color: i === tab ? 'var(--c-accent)' : 'var(--c-text2)',
                     background: i === tab ? 'var(--c-surface)' : 'transparent',
                     border: `1px solid ${i === tab ? 'var(--c-border)' : 'transparent'}`,
                     borderBottom: `1px solid ${i === tab ? 'var(--c-surface)' : 'transparent'}`,
                     borderRadius: '5px 5px 0 0', cursor: 'pointer' }}>
            {t(g.judul)}
          </button>
        ))}
        <button onClick={ubahRingkas} aria-pressed={ringkas}
          title={ringkas ? 'Sematkan pita (Ctrl+F1)' : 'Ciutkan pita (Ctrl+F1)'}
          aria-label={ringkas ? 'Sematkan pita' : 'Ciutkan pita'}
          style={{ marginLeft: 'auto', alignSelf: 'center', width: 24, height: 24, borderRadius: 4,
                   display: 'flex', alignItems: 'center', justifyContent: 'center',
                   color: 'var(--c-text2)', background: 'transparent', cursor: 'pointer' }}>
          {ringkas ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>

      {/* isi pita: grup "Buka layar" lalu grup perintah milik halaman */}
      {tampilIsi && <div style={{ display: 'flex', alignItems: 'stretch', minHeight: 80,
                    padding: '4px 6px 0', background: 'var(--c-surface)',
                    borderBottom: '1px solid var(--c-border)',
                    // mode ringkas: melayang di bawah baris tab, tidak mendorong isi halaman
                    ...(ringkas ? { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40,
                                    boxShadow: 'var(--shadow-lg)' } : {}),
                    // menu tombol (mis. pilihan pratinjau) muncul ke bawah pita:
                    // jangan dipotong, tombolnya sudah menyusut agar muat
                    overflow: 'visible' }}>
        <div style={{ display: 'flex', flexDirection: 'column', padding: '0 8px',
                      minWidth: 0, borderRight: '1px solid var(--c-border)' }}>
          <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 0 }}>
            {isi.items.map(it => {
              const aktif = it.end ? location.pathname === it.to
                                   : location.pathname.startsWith(it.to)
              return (
                <NavLink key={it.to} to={it.to}
                  title={bolehMasuk(it, { user, can }) ? it.label : `${t(it.label)} — belum diberi akses (Pengaturan → Hak Akses)`}
                  style={{
                    width: 72, minWidth: 60, height: 54, flexShrink: 1,
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center', gap: 2,
                    borderRadius: 6, fontSize: 11, lineHeight: 1.1, textAlign: 'center',
                    textDecoration: 'none', overflow: 'hidden',
                    color: aktif ? 'var(--c-side-active-text)' : 'var(--c-text)',
                    background: aktif ? 'var(--c-side-active)' : 'transparent',
                    border: `1px solid ${aktif ? 'var(--c-border)' : 'transparent'}`,
                  }}
                  onMouseEnter={e => { if (!aktif) e.currentTarget.style.background = 'var(--c-side-hover)' }}
                  onMouseLeave={e => { if (!aktif) e.currentTarget.style.background = 'transparent' }}>
                  <span style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
                    <it.icon size={19} style={{ color: 'var(--c-accent)', opacity: bolehMasuk(it, { user, can }) ? 1 : 0.45 }} />
                    {!bolehMasuk(it, { user, can }) && (
                      <Lock size={10} style={{ position: 'absolute', right: -6, bottom: -3, color: 'var(--c-text2)' }} />
                    )}
                    {it.to === '/persetujuan' && tugas > 0 && (
                      <span title={`${tugas} pengajuan menunggu tindakan Anda`}
                        style={{ position: 'absolute', top: -7, right: -9, minWidth: 17, height: 17, padding: '0 4px',
                                 borderRadius: 8, background: 'var(--c-danger)', color: '#fff', fontSize: 11,
                                 fontWeight: 700, lineHeight: '17px', textAlign: 'center' }}>
                        {tugas > 9 ? '9+' : tugas}
                      </span>
                    )}
                  </span>
                  <span style={{ padding: '0 2px', width: '100%', overflow: 'hidden',
                                 display: '-webkit-box', WebkitLineClamp: 2,
                                 WebkitBoxOrient: 'vertical' }}>{t(it.label)}</span>
                </NavLink>
              )
            })}
          </div>
          <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--c-text3)',
                        padding: '1px 0 3px' }}>
            {t(isi.judul)}
          </div>
        </div>

        {grupHalaman.map((g, i) => (
          <GrupPita key={g.label || i} grup={g} akhir={i === grupHalaman.length - 1} />
        ))}
      </div>}
    </div>
  )
}

/** Isi panel bawaan: keterangan layar + pintasan ke layar sekelompok. */
function KeteranganLayar({ layar }: { layar: string }) {
  const { hasRole, can, user } = useAuth()
  const location = useLocation()
  const allow = (it: ItemNav) => canSeeNav(it, { user, can, hasRole })
  const kelompok = NAV_GROUPS.find(g =>
    g.items.some(it => location.pathname.startsWith(it.to)))
  const tetangga = (kelompok?.items || []).filter(allow)

  return (
    <>
      <div style={{ fontSize: 12, color: 'var(--c-text2)', lineHeight: 1.5 }}>
        Penyaring untuk tampilan <b style={{ color: 'var(--c-text)' }}>{layar}</b> ini
        ada di atas tabel, bukan di panel.
      </div>
      {tetangga.length > 1 && (
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--c-text)', margin: '2px 0 4px' }}>
            {t(kelompok?.title || 'Layar lain')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {tetangga.map(it => (
              <NavLink key={it.to} to={it.to}
                style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '4px 6px',
                         borderRadius: 5, fontSize: 12, textDecoration: 'none',
                         color: location.pathname.startsWith(it.to)
                           ? 'var(--c-side-active-text)' : 'var(--c-text)',
                         background: location.pathname.startsWith(it.to)
                           ? 'var(--c-side-active)' : 'transparent' }}>
                <it.icon size={14} style={{ color: 'var(--c-accent)' }} /> {t(it.label)}
              </NavLink>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

/** Panel penyaring dok kiri; isinya dari halaman, atau keterangan bawaan. */
function PanelPenyaring({ atas, buka, onTutup, judul = 'Penyaring', bawaan = null }: {
  atas: number
  buka: boolean
  onTutup: () => void
  judul?: string
  bawaan?: ReactNode
}) {
  const isi = useIsiPanel()
  if (!buka) return null
  return (
    <aside className="hidden md:flex flex-col" aria-label={judul} style={{
      position: 'fixed', top: atas, left: 0, bottom: 24, width: 250, zIndex: 35,
      background: 'var(--c-side-bg)', borderRight: '1px solid var(--c-border)',
    }}>
      <div style={{ height: 26, display: 'flex', alignItems: 'center', gap: 6,
                    padding: '0 8px', borderBottom: '1px solid var(--c-border)' }}>
        <b style={{ fontSize: 11.5, color: 'var(--c-text)' }}>{judul}</b>
        <button type="button" onClick={onTutup} title="Tutup panel" aria-label="Tutup panel penyaring"
          style={{ marginLeft: 'auto', color: 'var(--c-text3)', background: 'transparent',
                   width: 24, height: 24, display: 'grid', placeItems: 'center', borderRadius: 4 }}>
          <X size={13} />
        </button>
      </div>
      {/* ps-isi: anak tidak boleh menyusut, kalau tidak tombol terpotong saat isi lebih tinggi dari panel */}
      <div className="ps-isi" style={{ flex: 1, overflow: 'auto', padding: 8, display: 'flex',
                    flexDirection: 'column', gap: 10 }}>
        {isi || bawaan}
      </div>
    </aside>
  )
}

/* ── Main Layout ────────────────────────────────────────────── */
export default function Layout() {
  // StatusProvider melingkupi seluruh isi: halaman memakai useStatusHalaman()
  // untuk menaruh angka yang sedang dilihat di bar status bawah.
  return (
    <StatusProvider>
      <PanelProvider>
        <PitaProvider>
          <IsiLayout />
        </PitaProvider>
      </PanelProvider>
    </StatusProvider>
  )
}

// tinggi kepala: bar judul 36 + tab kelompok 28 + isi pita 80 + tab dokumen 26
const ATAS_ISI = 170

function IsiLayout() {
  const { user, logout, hasRole, can } = useAuth()
  const { theme, toggle: toggleTheme } = useTheme()
  const [panelBuka, setPanelBuka] = useState(
    () => localStorage.getItem('sipuhh_panel') !== '0')
  useEffect(() => { localStorage.setItem('sipuhh_panel', panelBuka ? '1' : '0') }, [panelBuka])
  const navigate = useNavigate()
  const location = useLocation()

  const [alertCount,   setAlertCount]   = useState(0)
  const [poAlerts,     setPoAlerts]     = useState<PeringatanPo[]>([])
  const [showAlerts,   setShowAlerts]   = useState(false)
  const [showSearch,   setShowSearch]   = useState(false)
  const [showAsisten,  setShowAsisten]  = useState(false)
  const [showMobile,   setShowMobile]   = useState(false)
  const [showUserMenu, setShowUserMenu] = useState(false)
  const [isOnline,     setIsOnline]     = useState(navigator.onLine)
  // Waktu data bila yang tampil berasal dari simpanan peramban (lihat api.js)
  const [dataTersimpan, setDataTersimpan] = useState<Date | null>(null)
  const userMenuRef  = useRef<HTMLDivElement>(null)
  const alertMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const goOn  = () => setIsOnline(true)
    const goOff = () => setIsOnline(false)
    window.addEventListener('online',  goOn)
    window.addEventListener('offline', goOff)
    return () => { window.removeEventListener('online', goOn); window.removeEventListener('offline', goOff) }
  }, [])

  useEffect(() => pantauDataTersimpan(setDataTersimpan), [])

  useEffect(() => {
    let stokN = 0, poN = 0
    Promise.all([
      api.get('/dashboard/alert').then(r => {
        stokN = ((r.data?.alerts || []) as { level?: string }[]).filter(a => a.level === 'warning').length
      }).catch(() => {}),
      api.get('/customer/po-alerts').then(r => {
        const list: PeringatanPo[] = r.data?.alerts || []
        setPoAlerts(list)
        poN = list.length
        // toast hanya saat ada PO kritis yang BELUM pernah diberitahukan (bukan tiap buka/refresh);
        // lonceng tetap menampilkan jumlahnya. Bila sudah tidak ada yang kritis, pengingat direset.
        const danger = list.filter(a => a.level === 'danger')
        const sig = danger.map(a => a.id).sort((x, y) => x - y).join(',')
        if (!danger.length) localStorage.removeItem('sipuhh_po_kritis')
        else if (localStorage.getItem('sipuhh_po_kritis') !== sig) {
          localStorage.setItem('sipuhh_po_kritis', sig)
          toast.error(`${danger.length} Kontrak/PO kritis: deadline/volume hampir habis`, { duration: 6000 })
        }
      }).catch(() => {}),
    ]).then(() => setAlertCount(stokN + poN))
  }, [])

  // pengajuan plugin & pengingat data (GET /api/notifikasi, tiap 2 menit)
  const notif = useNotifikasi(!!user)
  const [suara, setSuara] = useState(suaraAktif)
  const jumlahLonceng = alertCount + notif.belum

  useEffect(() => {
    if (!showAlerts) return
    const fn = (e: MouseEvent) => { if (!alertMenuRef.current?.contains(e.target as Node)) setShowAlerts(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [showAlerts])

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault(); setShowSearch(true)
      }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [])

  useEffect(() => {
    if (!showUserMenu) return
    const fn = (e: MouseEvent) => { if (!userMenuRef.current?.contains(e.target as Node)) setShowUserMenu(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [showUserMenu])

  const { updateInfo, dismiss: dismissUpdate } = useUpdateCheck()
  const vw = useViewportWidth()

  const ROLE_LABEL: Record<string, string> = { viewer: 'Viewer', monitor: 'Viewer/Monitor', operator: 'Operator', admin: 'Admin', superadmin: 'Superadmin' }
  const initial = user?.nama?.charAt(0)?.toUpperCase() || '?'

  const bannerH = (!isOnline || dataTersimpan) ? 30 : 0
  // Tinggi kepala diukur dari elemennya sendiri: pita bisa berubah tinggi
  // (teks tombol membungkus, grup halaman bertambah), dan angka tetap membuat
  // isi halaman tertutup atau menyisakan celah.
  const kepalaRef = useRef<HTMLDivElement>(null)
  const [tinggiKepala, setTinggiKepala] = useState(ATAS_ISI)
  // Zoom isi halaman (sama dengan Portal Industri); Ctrl + roda tetikus di area isi ikut mengubahnya
  const mainRef = useRef<HTMLElement>(null)
  const { zoom, setZoom } = useZoom(mainRef)
  const isiPanel = useIsiPanel()
  const resetPita = useResetPita()
  const resetPanel = useResetPanel()
  // Perintah dan penyaring milik satu layar tidak boleh tertinggal di layar
  // berikutnya. Pengosongan ditaruh di pembersih efek: React menjalankan
  // seluruh pembersih pohon lama SEBELUM efek halaman baru, jadi isian baru
  // tidak ikut terhapus. (Kalau dikosongkan di badan efek, efek induk berjalan
  // setelah efek anak dan pita halaman baru jadi kosong.)
  useEffect(() => () => {
    resetPita([])
    resetPanel(null)
  }, [location.pathname, resetPita, resetPanel])
  // layar yang sedang dibuka: dipakai judul dokumen dan tab dokumen
  const itemLayar = ALL_NAV
    .filter(i => location.pathname === i.to || location.pathname.startsWith(i.to + '/'))
    .sort((a, b) => b.to.length - a.to.length)[0]
  const layarAktif = itemLayar?.label || 'Beranda'
  const IkonLayar = itemLayar?.icon
  useEffect(() => {
    const el = kepalaRef.current
    if (!el) return
    const ukur = () => setTinggiKepala(Math.round(el.getBoundingClientRect().height))
    ukur()
    const pengamat = new ResizeObserver(ukur)
    pengamat.observe(el)
    window.addEventListener('resize', ukur)
    return () => { pengamat.disconnect(); window.removeEventListener('resize', ukur) }
  })

  const topbarIcon = {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: 28, height: 28, borderRadius: 5, border: 'none', cursor: 'pointer',
    background: 'transparent', color: 'var(--c-text2)',
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-bg)', backgroundImage: 'var(--c-bg-grad)', backgroundAttachment: 'fixed' }}>

      {/* ── Pita status koneksi / data tersimpan ──
          Satu pita saja: offline lebih penting daripada "data tersimpan",
          jadi yang offline menang bila keduanya terjadi. Tinggi pita dipakai
          sebagai offset sidebar, topbar, dan isi halaman (bannerH). */}
      {!isOnline && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
          background: 'var(--t-oranye-tx2)', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 6, fontSize: 12, fontWeight: 600, padding: '5px 0',
          letterSpacing: '0.04em',
        }}>
          <WifiOff size={13} />
          OFFLINE - Menampilkan data cache terakhir. Penyimpanan diblokir hingga koneksi pulih.
        </div>
      )}
      {isOnline && dataTersimpan && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
          background: '#92400e', color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 6, fontSize: 12, fontWeight: 600, padding: '5px 0',
          letterSpacing: '0.04em',
        }}>
          <Clock size={13} />
          DATA TERSIMPAN - terakhir diperbarui {dataTersimpan.toLocaleString('id-ID', {
            day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.
          Muat ulang halaman setelah jaringan pulih.
        </div>
      )}

      {/* ── Kepala layar: bar judul + pita + tab dokumen ── */}
      <div ref={kepalaRef} style={{
        position: 'fixed', top: bannerH, left: 0, right: 0, zIndex: 40,
        background: 'var(--c-surface)',
      }}>
      <header className="flex items-center gap-1.5" style={{
        height: 36, padding: '0 10px', background: 'var(--c-surface2)',
        borderBottom: '1px solid var(--c-border)',
      }}>
        {vw < 768 && (
          <button style={topbarIcon} onClick={() => setShowMobile(true)} title="Menu">
            <Menu size={18} />
          </button>
        )}
        <NavLink to="/" className="flex items-center gap-2" style={{ textDecoration: 'none' }}>
          <img src="/puhh-logo-v4.png" alt="PUHH" style={{ width: 20, height: 20, objectFit: 'contain' }} />
          <span className="font-display font-bold tracking-widest"
            style={{ color: 'var(--c-text)', fontSize: 13 }}>PUHH&amp;IN</span>
        </NavLink>

        {vw >= 768 && (
          <button type="button" onClick={() => setPanelBuka(b => !b)} style={topbarIcon}
            title={panelBuka ? 'Tutup panel penyaring' : 'Buka panel penyaring'}
            aria-label={panelBuka ? 'Tutup panel penyaring' : 'Buka panel penyaring'} aria-expanded={panelBuka}>
            {panelBuka ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
        )}

        <div className="flex-1" />
        {/* judul dokumen: layar yang sedang dibuka */}
        <div className="hidden md:block" style={{ fontSize: 12.5, color: 'var(--c-text2)' }}>
          {layarAktif}
        </div>
        <div className="flex-1" />

        {/* Cari perintah — jalur yang sama dengan Ctrl+K */}
        <button onClick={() => window.dispatchEvent(new Event('puhh:cari-perintah'))}
          title="Cari perintah (Ctrl+K)" className="flex items-center gap-2"
          style={{ padding: '3px 9px', minHeight: 24, borderRadius: 5, color: 'var(--c-text2)',
                   background: 'var(--c-surface)', border: '1px solid var(--c-border)', fontSize: 12 }}>
          <Search size={14} /><span className="hidden lg:inline">Cari perintah</span>
          <kbd className="hidden xl:inline" style={{ border: '1px solid var(--c-border)',
               borderRadius: 4, padding: '0 4px', fontSize: 11 }}>Ctrl+K</kbd>
        </button>

        {/* Asisten AI (hanya baca) */}
        <button onClick={() => setShowAsisten(o => !o)} title="Asisten AI (hanya baca)"
          style={{ ...topbarIcon, color: showAsisten ? 'var(--c-accent)' : topbarIcon.color }}>
          <Sparkles size={15} />
        </button>

        {/* Pencarian isi data (dokumen, batang, SKSHHK) */}
        <button onClick={() => setShowSearch(true)} title="Cari data (/)" style={topbarIcon}>
          <Database size={15} />
        </button>

        <button onClick={toggleTheme} style={topbarIcon} title={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}>
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        {/* Lonceng peringatan kontrak/PO */}
        <div ref={alertMenuRef} style={{ position: 'relative' }}>
          <button className="relative" style={topbarIcon} onClick={() => setShowAlerts(o => !o)} title="Notifikasi">
            <Bell size={16} />
            {jumlahLonceng > 0 && (
              <span className="absolute top-0 right-0 w-4 h-4 rounded-full text-[11px] font-bold flex items-center justify-center"
                style={{ background: 'var(--c-danger)', color: '#fff', transform: 'translate(30%, -30%)' }}>
                {jumlahLonceng > 9 ? '9+' : jumlahLonceng}
              </span>
            )}
          </button>
          {showAlerts && (
            <div style={{
              position: 'absolute', top: '100%', right: 0, marginTop: 6, width: 380, maxHeight: 480,
              overflowY: 'auto', background: 'var(--c-surface)', border: '1px solid var(--c-border)',
              borderRadius: 6, boxShadow: 'var(--shadow-md)', zIndex: 1000,
            }}>
              <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--c-border)', display: 'flex', alignItems: 'center',
                            fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                <span style={{ flex: 1 }}>Notifikasi ({notif.daftar.length})</span>
                <button onClick={() => { const v = !suara; aturSuara(v); setSuara(v); if (v) playNotifSound() }}
                  title={suara ? 'Matikan suara notifikasi & input' : 'Hidupkan suara notifikasi & input'}
                  style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 400, marginRight: 8,
                           color: suara ? 'var(--c-accent)' : 'var(--c-text3)', background: 'none', border: 'none', cursor: 'pointer' }}>
                  {suara ? <Volume2 size={13} /> : <VolumeX size={13} />} Suara
                </button>
                {notif.belum > 0 && (
                  <button onClick={() => notif.tandaiDibaca(notif.daftar.map(n => n.id))}
                    style={{ fontSize: 11, fontWeight: 400, color: 'var(--c-accent)', background: 'none', border: 'none', cursor: 'pointer' }}>
                    Tandai semua dibaca
                  </button>
                )}
              </div>
              {notif.daftar.length === 0 && (
                <div style={{ padding: 12, fontSize: 12, color: 'var(--c-text3)', textAlign: 'center' }}>
                  Tidak ada notifikasi baru.
                </div>
              )}
              {notif.daftar.map(n => {
                const warna = { info: 'var(--c-blue)', warning: 'var(--c-warn)', danger: 'var(--c-danger)', success: 'var(--c-success)' }[n.level]
                const baru = !notif.dibaca.has(n.id)
                return (
                  <button key={n.id}
                    onClick={() => { notif.tandaiDibaca([n.id]); setShowAlerts(false); navigate(n.ke) }}
                    style={{
                      display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px',
                      background: baru ? 'var(--c-surface2)' : 'transparent', border: 'none',
                      borderBottom: '1px solid var(--c-border)', cursor: 'pointer', borderLeft: `3px solid ${warna}`,
                    }}>
                    <div style={{ fontSize: 12, fontWeight: baru ? 600 : 500, color: 'var(--c-text)', display: 'flex', gap: 6, alignItems: 'center' }}>
                      {baru && <span style={{ width: 6, height: 6, borderRadius: 3, background: warna, flexShrink: 0 }} />}
                      {n.judul}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--c-text2)', marginTop: 2 }}>{n.isi}</div>
                    {n.waktu && <div style={{ fontSize: 11, color: 'var(--c-text3)', marginTop: 2 }}>{fmtTglSlashJam(n.waktu)}</div>}
                  </button>
                )
              })}
              <div style={{ padding: '8px 10px', borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface2)',
                            fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                Peringatan Kontrak/PO ({poAlerts.length})
              </div>
              {poAlerts.length === 0 && (
                <div style={{ padding: 14, fontSize: 12, color: 'var(--c-text3)', textAlign: 'center' }}>
                  Tidak ada Kontrak/PO yang mendekati deadline/limit.
                </div>
              )}
              {poAlerts.map(a => (
                <button key={`${a.id}-${a.blok ?? ''}`}
                  onClick={() => { setShowAlerts(false); navigate(`/customer?cust=${a.id_customer}&po=${a.id}`) }}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px',
                    borderBottom: '1px solid var(--c-border)', background: 'transparent',
                    border: 'none', cursor: 'pointer',
                    borderLeft: `3px solid ${a.level === 'danger' ? 'var(--c-danger)' : 'var(--c-warn)'}`,
                  }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>{a.nama_customer}</div>
                  <div style={{ fontSize: 11, color: 'var(--c-text2)', marginTop: 2 }}>
                    {a.no_po_kontrak}{a.blok ? ` · Blok ${a.blok}` : ''}
                    {a.tgl_berakhir && (
                      <span style={{ color: 'var(--c-text3)' }}>
                        {' '}s/d {new Date(a.tgl_berakhir).toLocaleDateString('id-ID')}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: a.level === 'danger' ? 'var(--c-danger)' : 'var(--c-warn)', marginTop: 3 }}>
                    {a.reasons.join(' · ')}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Akun */}
        <div ref={userMenuRef} style={{ position: 'relative' }}>
          <button onClick={() => setShowUserMenu(o => !o)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 5px',
                     borderRadius: 5, border: 'none', cursor: 'pointer',
                     background: showUserMenu ? 'var(--c-surface)' : 'transparent' }}>
            <div className="w-6 h-6 rounded flex items-center justify-center text-[11px] font-bold text-white"
              style={{ background: 'var(--c-accent)' }}>{initial}</div>
            <div className="hidden sm:block text-left">
              <div className="text-[11px] font-semibold leading-none" style={{ color: 'var(--c-text)' }}>
                {user?.nama?.split(' ')[0] || user?.username}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--c-text3)' }}>
                {ROLE_LABEL[user?.role ?? ''] || user?.role}
              </div>
            </div>
            <ChevronDown size={11} style={{ color: 'var(--c-text3)' }} />
          </button>
          {showUserMenu && (
            <div className="dropdown-menu" style={{ right: 0, left: 'auto', minWidth: 210 }}>
              <div className="px-3 py-2.5 mb-1" style={{ borderBottom: '1px solid var(--c-border)' }}>
                <div className="text-sm font-semibold" style={{ color: 'var(--c-text)' }}>{user?.nama}</div>
                <div className="text-xs mt-0.5 font-mono" style={{ color: 'var(--c-text3)' }}>@{user?.username}</div>
                <span className="badge badge-teal mt-2" style={{ fontSize: 11 }}>{ROLE_LABEL[user?.role ?? '']}</span>
              </div>
              <button className="dropdown-item" style={{ color: 'var(--c-danger)' }}
                onClick={() => { setShowUserMenu(false); logout() }}>
                <LogOut size={14} /> Keluar dari Sistem
              </button>
            </div>
          )}
        </div>
      </header>

      {/* ── Pita navigasi (desktop) ── */}
      {vw >= 768 && <PitaNavigasi tugas={notif.tugas} />}

      {/* ── Panel penyaring dok kiri ── */}
      <PanelPenyaring atas={bannerH + tinggiKepala} buka={panelBuka && vw >= 768}
        onTutup={() => setPanelBuka(false)}
        judul={isiPanel ? 'Penyaring' : 'Layar ini'}
        bawaan={<KeteranganLayar layar={layarAktif} />} />

      {/* ── Tab dokumen: layar yang sedang terbuka ── */}
      {vw >= 768 && (
        <div style={{
          height: 26, display: 'flex', alignItems: 'center',
          gap: 4, padding: '0 6px', background: 'var(--c-surface2)',
          borderBottom: '1px solid var(--c-border)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 21,
                        padding: '0 10px', background: 'var(--c-surface)',
                        border: '1px solid var(--c-border)', borderBottom: 'none',
                        borderRadius: '5px 5px 0 0', fontSize: 12, fontWeight: 600,
                        color: 'var(--c-text)' }}>
            {IkonLayar && <IkonLayar size={12} style={{ color: 'var(--c-accent)' }} />}
            {layarAktif}
          </div>
        </div>
      )}
      </div>

      {/* ── Isi halaman ── */}
      <main ref={mainRef} style={{
        paddingTop: bannerH + tinggiKepala,
        paddingBottom: 24,
        marginLeft: (panelBuka && vw >= 768) ? 250 : 0,
        minHeight: '100vh', transition: 'margin .15s',
        // dipakai tinggiVh() (utils/tinggi.ts): area gulir mengisi sisa layar pada zoom berapa pun
        '--kepala': `${bannerH + tinggiKepala}px`,
        '--zm': zoom / 100,
      } as CSSProperties}>
        <UpdateBanner updateInfo={updateInfo} onDismiss={dismissUpdate} />
        <div key={location?.pathname || 'page'} className="page-enter app-main"
          style={zoom !== 100 ? {
            zoom: zoom / 100,
            // max-width 1400 ikut di-zoom: dibagi faktor zoom supaya lebar tampilnya tetap,
            // jadi zoom out = tabel lebih lebar (lebih banyak kolom terlihat)
            maxWidth: 1400 / (zoom / 100),
          } : undefined}>
          <ErrorBoundary level="page">
            <PenundaanSaya />
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>

      <CariPerintah />
      {showAsisten && (
        <Suspense fallback={null}>
          <AsistenAI atas={bannerH + 36} onClose={() => setShowAsisten(false)} />
        </Suspense>
      )}
      <BarStatus kanan={<KontrolZoom zoom={zoom} setZoom={setZoom} />} />
      {showSearch && <SearchModal onClose={() => setShowSearch(false)} />}
      {showMobile && <MobileDrawer onClose={() => setShowMobile(false)} hasRole={hasRole} can={can} userRole={user?.role} />}
    </div>
  )
}

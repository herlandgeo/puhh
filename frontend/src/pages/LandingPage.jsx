import { Link } from 'react-router-dom'
import { useEffect, useState, useMemo } from 'react'
import {
  LogIn, LayoutDashboard, Search, X, Leaf, ChevronRight,
  TreePine, Ruler, Package, Scissors, ShoppingCart, Layers, Tractor,
  FileText, Map, Factory, Database, Building2, QrCode, History, UserCog,
} from 'lucide-react'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'

/* ── Kategori (facet) ─────────────────────────────────────── */
const CATS = [
  { id: 'produksi',  label: 'Produksi & Inventaris', color: '#16A34A' },
  { id: 'penjualan', label: 'Penjualan & Distribusi', color: '#E0961C' },
  { id: 'laporan',   label: 'Laporan & Pajak',        color: '#2563EB' },
  { id: 'peta',      label: 'Peta & Spasial',         color: '#0D9488' },
  { id: 'industri',  label: 'Portal Industri',        color: '#7C3AED' },
  { id: 'admin',     label: 'Administrasi',           color: '#475569' },
]
const CAT = Object.fromEntries(CATS.map(c => [c.id, c]))

/* ── Modul (kartu) ────────────────────────────────────────── */
const MODULES = [
  { to: '/lhc',        icon: TreePine,     cat: 'produksi',  title: 'LHC - Cruising',        desc: 'Inventarisasi pohon (Laporan Hasil Cruising), koordinat & impor CSV.' },
  { to: '/pengukuran', icon: Ruler,        cat: 'produksi',  title: 'Pengukuran',            desc: 'Pengukuran batang, buku ukur, linking LHC → LHP.' },
  { to: '/lhp',        icon: Package,      cat: 'produksi',  title: 'LHP & Stok',            desc: 'Laporan Hasil Produksi, stok kayu bulat aktif per petak.' },
  { to: '/bucking',    icon: Scissors,     cat: 'produksi',  title: 'Bucking',               desc: 'Pemotongan batang menjadi potongan, konversi volume.' },
  { to: '/penjualan',  icon: ShoppingCart, cat: 'penjualan', title: 'Penjualan SKSHHK',      desc: 'Penjualan kayu bulat multi-batang, DKB, expand bucking.' },
  { to: '/stapel',     icon: Layers,       cat: 'penjualan', title: 'Stapel Meter',          desc: 'Kayu tumpukan (stacked wood), pengukuran & penjualan.' },
  { to: '/penarikan',  icon: Tractor,      cat: 'penjualan', title: 'Penarikan Kayu',        desc: 'Klaim pembayaran per batang, filter pengukuran.' },
  { to: '/laporan',    icon: FileText,     cat: 'laporan',   title: 'Laporan & Pajak',       desc: 'LMKB, BAPB, PSDH/DR, rekap penjualan & stok bulanan.' },
  { to: '/map',        icon: Map,          cat: 'peta',      title: 'Monitoring Spasial',    desc: 'Peta Leaflet: koordinat pohon, blok RKT, filter spasial.' },
  { to: '/industri',   icon: Factory,      cat: 'industri',  title: 'Portal Industri',       desc: 'Kayu masuk IUI, produksi olahan, rendemen, penjualan produk.' },
  { to: '/master',     icon: Database,     cat: 'admin',     title: 'Master Data',           desc: 'Jenis kayu, blok, pembeli, petugas, TPK, tarif PSDH/DR.' },
  { to: '/customer',   icon: Building2,    cat: 'admin',     title: 'Customer & PO',         desc: 'Data customer, PO, kontrak & perpanjangan.' },
  { to: '/scan',       icon: QrCode,       cat: 'admin',     title: 'QR & Scan',             desc: 'Generate QR batang, scan lapangan, notifikasi WhatsApp.' },
  { to: '/audit-log',  icon: History,      cat: 'admin',     title: 'Audit Log',             desc: 'Jejak aktivitas sistem, filter & ekspor.' },
  { to: '/users',      icon: UserCog,      cat: 'admin',     title: 'Manajemen User',        desc: 'Akun, peran (superadmin/admin/operator/viewer), hak akses.' },
]

/* ── Ilustrasi lanskap hutan (thumbnail kartu), tinted per kategori ── */
function CardScene({ color }) {
  const pines = [22, 46, 68, 158, 182, 208, 226]
  return (
    <svg viewBox="0 0 240 96" preserveAspectRatio="xMidYMax slice"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden>
      {/* matahari */}
      <circle cx="196" cy="30" r="15" fill="#fff" opacity="0.22" />
      {/* bukit belakang */}
      <path d="M0 62 Q60 44 120 58 T240 52 V96 H0 Z" fill={color} opacity="0.16" />
      {/* deretan pinus */}
      {pines.map((x, i) => (
        <polygon key={i} points={`${x},68 ${x - 7},86 ${x + 7},86`} fill={color} opacity="0.30" />
      ))}
      {/* bukit depan */}
      <path d="M0 80 Q80 64 160 78 T240 76 V96 H0 Z" fill={color} opacity="0.26" />
    </svg>
  )
}

/* ── Kartu modul ──────────────────────────────────────────── */
function ModuleCard({ m, href }) {
  const c = CAT[m.cat]
  const Icon = m.icon
  return (
    <Link to={href}
      className="la-card group"
      style={{
        display: 'flex', flexDirection: 'column',
        background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12,
        overflow: 'hidden', textDecoration: 'none', transition: 'box-shadow .15s, transform .15s, border-color .15s',
      }}
      onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 10px 28px rgba(15,23,42,.12)'; e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.borderColor = c.color }}
      onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'none'; e.currentTarget.style.borderColor = '#e2e8f0' }}>
      {/* thumbnail - ilustrasi lanskap + ikon */}
      <div style={{
        height: 104, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: `linear-gradient(135deg, ${c.color}30, ${c.color}12)`,
        borderBottom: `1px solid ${c.color}22`, position: 'relative', overflow: 'hidden',
      }}>
        <CardScene color={c.color} />
        <div style={{
          position: 'relative', zIndex: 1,
          width: 54, height: 54, borderRadius: 15, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: `linear-gradient(135deg, ${c.color}, ${c.color}cc)`, color: '#fff',
          boxShadow: `0 8px 20px ${c.color}55`, border: '2px solid rgba(255,255,255,.55)',
        }}>
          <Icon size={26} />
        </div>
        <span style={{
          position: 'absolute', zIndex: 1, top: 8, right: 8, fontSize: 10, fontWeight: 700,
          padding: '3px 8px', borderRadius: 999, background: '#fff', color: c.color,
          border: `1px solid ${c.color}33`, letterSpacing: '.02em', boxShadow: '0 1px 3px rgba(15,23,42,.1)',
        }}>{c.label.split(' ')[0]}</span>
      </div>
      {/* body */}
      <div style={{ padding: '12px 14px', flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a', marginBottom: 4 }}>{m.title}</div>
        <p style={{ fontSize: 12, color: '#64748b', lineHeight: 1.5, flex: 1, margin: 0 }}>{m.desc}</p>
        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: c.color }}>
          Buka <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
        </div>
      </div>
    </Link>
  )
}

export default function LandingPage() {
  const { user } = useAuth()
  const [config, setConfig] = useState({ photo_url: '' })
  const [q, setQ]           = useState('')
  const [sel, setSel]       = useState(new Set())   // kategori terpilih

  useEffect(() => {
    api.get('/admin/landing-config').then(r => setConfig(r.data)).catch(() => {})
  }, [])

  const toggleCat = (id) => setSel(s => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n
  })

  const counts = useMemo(() => {
    const c = {}; MODULES.forEach(m => { c[m.cat] = (c[m.cat] || 0) + 1 }); return c
  }, [])

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return MODULES.filter(m => {
      if (sel.size && !sel.has(m.cat)) return false
      if (kw && !(`${m.title} ${m.desc} ${CAT[m.cat].label}`.toLowerCase().includes(kw))) return false
      return true
    })
  }, [q, sel])

  const hrefFor = (m) => user ? m.to : '/login'

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', color: '#0f172a' }}>
      {/* ── Top nav ── */}
      <header style={{
        position: 'sticky', top: 0, zIndex: 30, background: '#fff',
        borderBottom: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(15,23,42,.04)',
      }}>
        <div style={{ maxWidth: 1280, margin: '0 auto', padding: '0 20px', height: 60, display: 'flex', alignItems: 'center', gap: 14 }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none' }}>
            <img src="/puhh-logo-v4.png" alt="PUHH" style={{ width: 34, height: 34, objectFit: 'contain', borderRadius: '50%' }} />
            <div style={{ lineHeight: 1.1 }}>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '.08em', color: '#0f172a' }}>PUHH&amp;IN v.3</div>
              <div style={{ fontSize: 10, color: '#64748b' }}>Penatausahaan Hasil Hutan</div>
            </div>
          </Link>
          <div style={{ flex: 1 }} />
          {user ? (
            <Link to="/dashboard" className="la-btn-primary" style={laBtnPrimary}>
              <LayoutDashboard size={16} /> Dashboard
            </Link>
          ) : (
            <Link to="/login" className="la-btn-primary" style={laBtnPrimary}>
              <LogIn size={16} /> Masuk
            </Link>
          )}
        </div>
      </header>

      {/* ── Hero + search ── */}
      <section style={{
        background: config.photo_url
          ? `linear-gradient(rgba(6,40,28,.72), rgba(6,40,28,.82)), url(${config.photo_url}) center/cover`
          : 'linear-gradient(135deg, #0a5f3c 0%, #0d7a6e 55%, #16a34a 100%)',
        color: '#fff',
      }}>
        <div style={{ maxWidth: 1280, margin: '0 auto', padding: '54px 20px 46px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 600,
            background: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.25)',
            padding: '5px 12px', borderRadius: 999, marginBottom: 18, letterSpacing: '.04em' }}>
            <Leaf size={13} /> PT. ITCI Kartika Utama · TPK Antara KM 0
          </div>
          <h1 style={{ fontSize: 'clamp(2rem, 4.5vw, 3.2rem)', fontWeight: 800, lineHeight: 1.1, margin: '0 0 12px', letterSpacing: '-.01em' }}>
            Atlas Modul Penatausahaan<br />Hasil Hutan
          </h1>
          <p style={{ fontSize: 15, color: 'rgba(255,255,255,.75)', maxWidth: 620, margin: '0 0 26px', lineHeight: 1.6 }}>
            Jelajahi seluruh modul PUHH&amp;IN - dari cruising hutan, produksi, penjualan SKSHHK,
            laporan pajak, hingga peta spasial. Pilih modul untuk mulai.
          </p>
          {/* search */}
          <div style={{ position: 'relative', maxWidth: 560 }}>
            <Search size={18} style={{ position: 'absolute', left: 15, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
              value={q} onChange={e => setQ(e.target.value)}
              placeholder="Cari modul… (mis. LHP, penjualan, laporan)"
              style={{
                width: '100%', padding: '13px 42px 13px 44px', borderRadius: 12, border: 'none',
                fontSize: 14, color: '#0f172a', background: '#fff', boxShadow: '0 8px 24px rgba(0,0,0,.18)',
              }} />
            {q && (
              <button onClick={() => setQ('')} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ── Browse: sidebar + grid ── */}
      <div style={{ maxWidth: 1280, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', gap: 28, alignItems: 'flex-start' }}>
        {/* sidebar facet */}
        <aside className="la-side" style={{ width: 240, flexShrink: 0, position: 'sticky', top: 84 }}>
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>Kategori</span>
              {sel.size > 0 && (
                <button onClick={() => setSel(new Set())} style={{ fontSize: 11, color: '#0d7a6e', fontWeight: 600 }}>Reset</button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {CATS.map(c => {
                const on = sel.has(c.id)
                return (
                  <button key={c.id} onClick={() => toggleCat(c.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 9, padding: '8px 9px', borderRadius: 8,
                      background: on ? `${c.color}12` : 'transparent', textAlign: 'left', transition: 'background .12s',
                    }}
                    onMouseEnter={e => { if (!on) e.currentTarget.style.background = '#f8fafc' }}
                    onMouseLeave={e => { if (!on) e.currentTarget.style.background = 'transparent' }}>
                    <span style={{
                      width: 16, height: 16, borderRadius: 5, flexShrink: 0,
                      border: `2px solid ${on ? c.color : '#cbd5e1'}`, background: on ? c.color : '#fff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {on && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4"><path d="M5 12l5 5L20 6" /></svg>}
                    </span>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: on ? 700 : 500, color: on ? c.color : '#334155' }}>{c.label}</span>
                    <span style={{ fontSize: 11, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>{counts[c.id] || 0}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <div style={{ marginTop: 14, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
            <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>Butuh akses?</div>
            Masuk dengan akun Anda untuk membuka modul.
            <Link to="/login" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 10, color: '#0d7a6e', fontWeight: 700 }}>
              <LogIn size={13} /> Masuk ke Sistem
            </Link>
          </div>
        </aside>

        {/* grid */}
        <main style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 16 }}>
            <span style={{ fontSize: 13, color: '#64748b' }}>
              <strong style={{ color: '#0f172a' }}>{shown.length}</strong> modul
              {sel.size > 0 && ` · ${sel.size} filter`}
            </span>
          </div>
          {shown.length === 0 ? (
            <div style={{ padding: '60px 20px', textAlign: 'center', color: '#94a3b8', background: '#fff', border: '1px dashed #cbd5e1', borderRadius: 12 }}>
              <Search size={30} style={{ margin: '0 auto 10px', opacity: .5 }} />
              Tidak ada modul cocok "{q}"
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 18 }}>
              {shown.map(m => <ModuleCard key={m.to} m={m} href={hrefFor(m)} />)}
            </div>
          )}
        </main>
      </div>

      {/* ── Footer ── */}
      <footer style={{ borderTop: '1px solid #e2e8f0', background: '#fff' }}>
        <div style={{ maxWidth: 1280, margin: '0 auto', padding: '20px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#94a3b8', fontFamily: 'monospace' }}>
          <Leaf size={12} /> PUHH &copy; {new Date().getFullYear()} · PT. ITCI Kartika Utama · Kalimantan Timur
        </div>
      </footer>

      <style>{`
        @media (max-width: 860px) { .la-side { display: none !important; } }
      `}</style>
    </div>
  )
}

const laBtnPrimary = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 18px',
  borderRadius: 10, background: '#0d7a6e', color: '#fff', fontWeight: 700, fontSize: 14,
  textDecoration: 'none', boxShadow: '0 2px 8px rgba(13,122,110,.3)',
}

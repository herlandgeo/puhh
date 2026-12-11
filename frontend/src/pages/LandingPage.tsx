import { Link } from 'react-router-dom'
import { useEffect, useState, useMemo, type CSSProperties } from 'react'
import {
  LogIn, LayoutDashboard, Search, X, Leaf, ChevronDown,
  TreePine, Ruler, Package, Scissors, ShoppingCart, Layers, Tractor,
  FileText, Map, Factory, Database, Building2, QrCode, History, UserCog,
} from 'lucide-react'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { ALL_NAV, canSeeNav, bolehMasuk } from '../config/nav'

import type { Rec } from '../types/data'
/* ── Kategori (facet) ─────────────────────────────────────── */
const CATS = [
  { id: 'produksi',  label: 'Produksi & Inventaris', tag: 'Produksi', color: 'var(--c-success)' },
  { id: 'penjualan', label: 'Penjualan & Distribusi', tag: 'Penjualan', color: 'var(--c-warn)' },
  { id: 'laporan',   label: 'Laporan & Pajak', tag: 'Laporan',        color: 'var(--c-blue)' },
  { id: 'peta',      label: 'Peta & Spasial', tag: 'Spasial',         color: 'var(--t-teal-kuat)' },
  { id: 'industri',  label: 'Portal Industri', tag: 'Industri',        color: 'var(--t-ungu-kuat)' },
  { id: 'admin',     label: 'Administrasi', tag: 'Admin',           color: 'var(--t-abu-tx2)' },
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
  { to: '/customer',   icon: Building2,    cat: 'admin',     title: 'Pembeli & PO',         desc: 'Data pembeli, PO, kontrak & perpanjangan.' },
  { to: '/scan',       icon: QrCode,       cat: 'admin',     title: 'QR & Scan',             desc: 'Buat QR batang, scan lapangan, notifikasi WhatsApp.' },
  { to: '/audit-log',  icon: History,      cat: 'admin',     title: 'Audit Log',             desc: 'Jejak aktivitas sistem, filter & ekspor.' },
  { to: '/users',      icon: UserCog,      cat: 'admin',     title: 'Manajemen User',        desc: 'Akun pengguna dan hak akses.' },
]

/* ── Ubin modul: datar, bersudut kecil, ikon di kotak berwarna kategori ── */
function ModuleCard({ m, href }: { m: Rec; href: string }) {
  const c = CAT[m.cat]
  const Icon = m.icon
  return (
    <Link to={href} className="st-ubin">
      <span className="ik" style={{ background: `color-mix(in srgb, ${c.color} 12%, transparent)`, color: c.color }}><Icon size={17} /></span>
      <span style={{ minWidth: 0 }}>
        <span className="jd">{m.title} <span className="tg">{c.tag}</span></span>
        <span className="ds" style={{ display: 'block' }}>{m.desc}</span>
      </span>
    </Link>
  )
}

/* Bucking tak punya menu sendiri (tertanam di LHP), jadi ikut aturan LHP. */
const navUntuk = (to: string) => ALL_NAV.find(n => n.to === (to === '/bucking' ? '/lhp' : to))

export default function LandingPage() {
  const auth = useAuth()
  const { user } = auth
  const [config, setConfig] = useState({ photo_url: '' })
  const [q, setQ]           = useState('')
  const [sel, setSel]       = useState(new Set<string>())   // kategori terpilih

  useEffect(() => {
    api.get('/admin/landing-config').then(r => setConfig(r.data)).catch(() => {})
  }, [])

  const toggleCat = (id: string) => setSel(s => {
    const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n
  })

  // Belum masuk: tampilkan semua (katalog). Sudah masuk: hanya modul yang boleh dibuka akun ini.
  const boleh = useMemo(() => !user ? MODULES : MODULES.filter(m => {
    const n = navUntuk(m.to)
    return !n || (canSeeNav(n, auth) && bolehMasuk(n, auth))
  }), [user, auth])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}; boleh.forEach(m => { c[m.cat] = (c[m.cat] || 0) + 1 }); return c
  }, [boleh])

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return boleh.filter(m => {
      if (sel.size && !sel.has(m.cat)) return false
      if (kw && !(`${m.title} ${m.desc} ${CAT[m.cat].label}`.toLowerCase().includes(kw))) return false
      return true
    })
  }, [q, sel, boleh])

  const kategori = CATS.filter(c => counts[c.id])
  const hrefFor = (m: Rec) => user ? m.to : '/login?ke=' + encodeURIComponent(m.to)
  const keAtlas = () => document.getElementById('atlas')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="st-app">
      {/* Bar judul */}
      <header className="st-judul">
        <img src="/puhh-logo-v4.png" alt="PUHH" />
        <b>PUHH&amp;IN</b>
        <span className="st-sub hidden sm:inline">Penatausahaan Hasil Hutan</span>
        <div style={{ flex: 1 }} />
        {user ? (
          <Link to="/dashboard" className="st-tombol"><LayoutDashboard size={14} /> Dashboard</Link>
        ) : (
          <Link to="/login" className="st-tombol"><LogIn size={14} /> Masuk</Link>
        )}
      </header>
      <div className="st-tabdok"><span><Leaf size={12} style={{ color: 'var(--c-accent2)' }} /> Beranda</span></div>

      {/* Hero satu layar penuh (latar = foto landing dari Pengaturan Landing); atlas modul di bawahnya */}
      <section className="st-layar" data-foto={config.photo_url ? '' : undefined}
        style={config.photo_url ? { '--foto': `url(${JSON.stringify(config.photo_url)})` } as CSSProperties : undefined}>
        <div className="st-layar-isi">
          <div className="st-hero-sapa">{user ? 'Selamat datang kembali, ' + (user.nama || user.username) : 'Selamat datang di PUHH&IN'}</div>
          <h1>Setiap batang punya jejak,<br /><em>setiap petak punya data.</em></h1>
          <p>Penatausahaan hasil hutan PT. ITCI Kartika Utama: cruising, pengukuran dan LHP, penjualan SKSHHK, laporan pajak, hingga peta spasial.</p>
          <div className="st-layar-fakta">{boleh.length} modul · {kategori.length} kategori</div>
          <div className="st-layar-aksi">
            <button type="button" onClick={keAtlas} className="st-layar-utama"><ChevronDown size={18} /> Buka modul</button>
            {user
              ? <Link to="/dashboard" className="st-layar-kedua"><LayoutDashboard size={16} /> Dashboard</Link>
              : <Link to="/login" className="st-layar-kedua"><LogIn size={16} /> Masuk</Link>}
          </div>
        </div>
        <button type="button" onClick={keAtlas} className="st-layar-gulir" aria-label="Gulir ke daftar modul" title="Gulir ke daftar modul"><ChevronDown size={22} /></button>
      </section>

      <div className="st-badan">
        {/* Panel katalog */}
        <aside className="st-panel">
          <div>
            <h4>Kategori {sel.size > 0 && (
              <button onClick={() => setSel(new Set())} style={{ fontSize: 11, color: 'var(--c-accent2)', fontWeight: 600 }}>Reset</button>
            )}</h4>
            {kategori.map(c => {
              const on = sel.has(c.id)
              return (
                <button key={c.id} type="button" onClick={() => toggleCat(c.id)} className="st-kat" data-on={on ? '1' : undefined} aria-pressed={on}>
                  <span className="kotak">
                    {on && <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" aria-hidden="true"><path d="M5 12l5 5L20 6" /></svg>}
                  </span>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: c.color, flexShrink: 0 }} />
                  {c.label}
                  <span className="n">{counts[c.id] || 0}</span>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Isi */}
        <main className="st-utama">
          <div className="st-cari st-cari-atlas" id="atlas">
              <Search size={14} />
              <input value={q} onChange={e => setQ(e.target.value)} aria-label="Cari modul" placeholder="Cari modul… (mis. LHP, penjualan, laporan)" />
              {q && (
                <button aria-label="Bersihkan pencarian" title="Bersihkan pencarian" onClick={() => setQ('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--t-abu-tx3)' }}>
                  <X size={14} />
                </button>
              )}
            </div>

          <div className="st-chips" role="group" aria-label="Kategori">
            {kategori.map(c => {
              const on = sel.has(c.id)
              return (
                <button key={c.id} type="button" onClick={() => toggleCat(c.id)} className="st-chip" data-on={on ? '1' : undefined} aria-pressed={on}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: c.color, flexShrink: 0 }} />
                  {c.label} <span className="n">{counts[c.id] || 0}</span>
                </button>
              )
            })}
          </div>

          <div style={{ fontSize: 12, color: 'var(--c-text2)' }}>
            <b style={{ color: 'var(--c-text)' }}>{shown.length}</b> modul{sel.size > 0 && ` · ${sel.size} filter`}
          </div>

          {shown.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--c-text3)', background: 'var(--c-surface)',
                          border: '1px dashed var(--c-border2)', borderRadius: 6, fontSize: 12.5 }}>
              <Search size={24} style={{ margin: '0 auto 8px', opacity: .5 }} />
              Tidak ada modul cocok "{q}"
            </div>
          ) : (
            <div className="st-grid">
              {shown.map(m => <ModuleCard key={m.to} m={m} href={hrefFor(m)} />)}
            </div>
          )}
        </main>
      </div>

      {/* Bar status */}
      <footer className="st-status">
        <b style={{ color: 'var(--c-text)' }}>Beranda</b>
        <span>{shown.length} dari {boleh.length} modul</span>
        <span style={{ marginLeft: 'auto' }}>{user ? `${user.nama || user.username} · ${user.role}` : 'Belum masuk'}</span>
        <span>PUHH &copy; {new Date().getFullYear()} · Kalimantan Timur</span>
      </footer>
    </div>
  )
}

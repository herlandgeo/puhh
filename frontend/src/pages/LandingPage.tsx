import { Link } from 'react-router-dom'
import { useEffect, useState, useMemo } from 'react'
import {
  LogIn, LayoutDashboard, Search, X, Leaf, ChevronDown,
  TreePine, Ruler, Package, Scissors, ShoppingCart, Layers, Tractor,
  FileText, Map, Factory, Database, Building2, QrCode, History, UserCog,
} from 'lucide-react'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth'

import type { Rec } from '../types/data'
/* ── Kategori (facet) ─────────────────────────────────────── */
const CATS = [
  { id: 'produksi',  label: 'Produksi & Inventaris', color: 'var(--c-success)' },
  { id: 'penjualan', label: 'Penjualan & Distribusi', color: '#E0961C' },
  { id: 'laporan',   label: 'Laporan & Pajak',        color: 'var(--c-blue)' },
  { id: 'peta',      label: 'Peta & Spasial',         color: 'var(--t-teal-kuat)' },
  { id: 'industri',  label: 'Portal Industri',        color: 'var(--t-ungu-kuat)' },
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
        <span className="jd">{m.title} <span className="tg">{c.label.split(' ')[0]}</span></span>
        <span className="ds" style={{ display: 'block' }}>{m.desc}</span>
      </span>
    </Link>
  )
}

export default function LandingPage() {
  const { user } = useAuth()
  const [config, setConfig] = useState({ photo_url: '' })
  const [q, setQ]           = useState('')
  const [sel, setSel]       = useState(new Set<string>())   // kategori terpilih

  // pill navigasi mengecil setelah halaman digulir sedikit
  const [ringkas, setRingkas] = useState(false)
  useEffect(() => {
    const cek = () => setRingkas(window.scrollY > 24)
    cek()
    window.addEventListener('scroll', cek, { passive: true })
    return () => window.removeEventListener('scroll', cek)
  }, [])

  useEffect(() => {
    api.get('/admin/landing-config').then(r => setConfig(r.data)).catch(() => {})
  }, [])

  const toggleCat = (id: string) => setSel(s => {
    const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n
  })

  const counts = useMemo(() => {
    const c: Record<string, number> = {}; MODULES.forEach(m => { c[m.cat] = (c[m.cat] || 0) + 1 }); return c
  }, [])

  const shown = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return MODULES.filter(m => {
      if (sel.size && !sel.has(m.cat)) return false
      if (kw && !(`${m.title} ${m.desc} ${CAT[m.cat].label}`.toLowerCase().includes(kw))) return false
      return true
    })
  }, [q, sel])

  const hrefFor = (m: Rec) => user ? m.to : '/login'
  const keAtlas = () => document.getElementById('atlas')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="st-app">
      {/* Navigasi: kapsul melayang di atas hero, mengecil saat digulir */}
      <header className="st-pill" data-ringkas={ringkas ? '1' : undefined}>
        <Link to="/" className="st-pill-merek" aria-label="PUHH&IN — Beranda">
          <img src="/puhh-logo-v4.png" alt="" />
          <b>PUHH&amp;IN</b>
          <span className="st-pill-sub">Penatausahaan Hasil Hutan</span>
        </Link>
        <button type="button" onClick={keAtlas} className="st-pill-tautan">Modul</button>
        {user ? (
          <Link to="/dashboard" className="st-pill-aksi"><LayoutDashboard size={14} /> Dashboard</Link>
        ) : (
          <Link to="/login" className="st-pill-aksi"><LogIn size={14} /> Masuk</Link>
        )}
      </header>

      {/* Hero satu layar penuh (latar = foto landing dari Pengaturan Landing); atlas modul di bawahnya */}
      <section className="st-layar" style={config.photo_url ? { backgroundImage: 'linear-gradient(90deg, rgba(15,33,56,.92) 0%, rgba(15,33,56,.75) 40%, rgba(15,33,56,0) 70%), url(' + config.photo_url + ')' } : undefined}>
        <div className="st-layar-isi">
          <div className="st-hero-sapa">{user ? 'Selamat datang kembali, ' + (user.nama || user.username) : 'Selamat datang di PUHH&IN'}</div>
          <h1>Setiap batang punya jejak,<br /><em>setiap petak punya data.</em></h1>
          <p>Penatausahaan hasil hutan PT. ITCI Kartika Utama: cruising, pengukuran dan LHP, penjualan SKSHHK, laporan pajak, hingga peta spasial.</p>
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
            {CATS.map(c => {
              const on = sel.has(c.id)
              return (
                <button key={c.id} onClick={() => toggleCat(c.id)} className="st-kat" data-on={on ? '1' : undefined}>
                  <span className="kotak">
                    {on && <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4"><path d="M5 12l5 5L20 6" /></svg>}
                  </span>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: c.color, flexShrink: 0 }} />
                  {c.label}
                  <span className="n">{counts[c.id] || 0}</span>
                </button>
              )
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--c-text2)', lineHeight: 1.5, borderTop: '1px solid var(--c-border)', paddingTop: 8 }}>
            <b style={{ color: 'var(--c-text)' }}>Butuh akses?</b><br />
            Masuk dengan akun Anda untuk membuka modul.
            {!user && (
              <div style={{ marginTop: 6 }}>
                <Link to="/login" style={{ color: 'var(--c-accent2)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <LogIn size={12} /> Masuk ke sistem
                </Link>
              </div>
            )}
          </div>
        </aside>

        {/* Isi */}
        <main className="st-utama">
          <div className="st-cari st-cari-atlas" id="atlas">
              <Search size={14} />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Cari modul… (mis. LHP, penjualan, laporan)" />
              {q && (
                <button aria-label="Bersihkan pencarian" title="Bersihkan pencarian" onClick={() => setQ('')} style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--t-abu-tx3)' }}>
                  <X size={14} />
                </button>
              )}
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
        <span>{shown.length} dari {MODULES.length} modul</span>
        <span style={{ marginLeft: 'auto' }}>{user ? `${user.nama || user.username} · ${user.role}` : 'Belum masuk'}</span>
        <span>PUHH &copy; {new Date().getFullYear()} · Kalimantan Timur</span>
      </footer>
    </div>
  )
}

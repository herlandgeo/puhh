/**
 * config/nav.ts — SUMBER TUNGGAL navigasi aplikasi.
 *
 * Satu rute = satu label = satu aturan akses, dipakai bersama oleh:
 *   · top-nav (desktop, dipangkas menurut `priority`)
 *   · dropdown Administrasi
 *   · drawer HP
 *   · sidebar berkelompok
 *
 * Jangan menulis daftar menu baru di Layout.jsx — tambah entri di sini saja,
 * supaya nama menu tidak berbeda antar tampilan.
 *
 * Field:
 *   to        rute React Router
 *   icon      komponen lucide-react
 *   label     SATU nama, dipakai di semua tampilan
 *   group     judul kelompok pada sidebar
 *   area      'primary' = tampil di top-nav | 'admin' = masuk dropdown Administrasi
 *   priority  ambang lebar layar top-nav (1 = paling penting, 4 = paling dulu disembunyikan)
 *   end       true → status aktif harus sama persis (dipakai Dashboard)
 *   perm      kunci m_role_permission (diprioritaskan di atas minRole)
 *   minRole   level minimum (viewer < operator < admin < superadmin)
 *   onlyRoles daftar role yang boleh (mengabaikan hierarki)
 *   akses     kunci izin untuk MASUK; menu tetap tampil untuk semua pengguna, yang belum
 *             diberi akses melihat gembok dan halaman "belum diberi akses" (lihat bolehMasuk)
 *   badge     penanda kecil di dropdown, mis. 'SA'
 *   plugin    '*' = tampil bila user punya plugin berizin (user.plugins) atau superadmin
 */
import {
  LayoutDashboard, TreePine, Ruler, Package, Layers, Tractor,
  ShoppingCart, QrCode, FileText, Map, Building2, Database,
  Factory, UserCog, History, Settings, Terminal, Image, Blocks, PackageX, ClipboardCheck,
  type LucideIcon,
} from 'lucide-react'
import type { NilaiAuth } from '../hooks/useAuth'

export interface ItemNav {
  to: string
  icon: LucideIcon
  label: string
  group?: string | null
  area: 'primary' | 'admin'
  priority?: number
  end?: boolean
  perm?: string
  minRole?: string
  onlyRoles?: string[]
  akses?: string
  badge?: string
  plugin?: string
}

export const NAV_ITEMS: ItemNav[] = [
  // ── Dashboard ────────────────────────────────────────────────
  { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard',
    group: null, area: 'primary', priority: 1, end: true },

  // ── Produksi ─────────────────────────────────────────────────
  { to: '/lhc',        icon: TreePine, label: 'LHC',
    group: 'Produksi', area: 'primary', priority: 1 },
  { to: '/pengukuran', icon: Ruler,    label: 'Pengukuran',
    group: 'Produksi', area: 'primary', priority: 2 },
  { to: '/lhp',        icon: Package,  label: 'LHP & Stok',
    group: 'Produksi', area: 'primary', priority: 1 },
  { to: '/stapel',     icon: Layers,   label: 'Stapel Meter',
    group: 'Produksi', area: 'primary', priority: 3 },
  { to: '/penarikan',  icon: Tractor,  label: 'Penarikan Kayu',
    group: 'Produksi', area: 'primary', priority: 3 },
  // Plugin aplikasi (paket .puhhplugin, Pengaturan → Plugin Aplikasi): tampil bila user punya
  // minimal satu plugin berizin; superadmin selalu (layar Review Pengajuan ada di sini)
  { to: '/plugin', icon: Blocks, label: 'Plugin',
    group: 'Produksi', area: 'primary', priority: 4, plugin: '*' },

  // ── Penjualan ────────────────────────────────────────────────
  { to: '/penjualan', icon: ShoppingCart, label: 'Penjualan',
    group: 'Penjualan', area: 'primary', priority: 1 },
  // DKDS / Afkir kayu bulat (afkir_kb.rs): batang keluar dari stok tanpa penjualan
  { to: '/afkir-kb',  icon: PackageX,     label: 'DKDS / Afkir Kayu',
    group: 'Penjualan', area: 'primary', priority: 3, minRole: 'viewer' },
  { to: '/scan',      icon: QrCode,       label: 'QR & Scan',
    group: 'Penjualan', area: 'admin', onlyRoles: ['operator', 'superadmin'] },

  // ── Laporan & Peta ───────────────────────────────────────────
  { to: '/laporan', icon: FileText, label: 'Laporan',
    group: 'Laporan & Peta', area: 'primary', priority: 2, perm: 'generate_laporan' },
  { to: '/map',     icon: Map,      label: 'Monitoring Spasial',
    group: 'Laporan & Peta', area: 'primary', priority: 4, perm: 'view_map_gis' },

  // ── Persetujuan ──────────────────────────────────────────────
  // Antrean & riwayat alur persetujuan input (persetujuan.rs). Semua pengguna: pengaju melihat
  // pengajuannya, peninjau/penyetuju (Master → Alur Persetujuan) melihat tugasnya.
  { to: '/persetujuan', icon: ClipboardCheck, label: 'Persetujuan',
    group: 'Persetujuan', area: 'primary', priority: 2, minRole: 'viewer' },

  // ── Industri ─────────────────────────────────────────────────
  // Tampil untuk semua pengguna; masuk hanya akun industri, superadmin, atau role yang
  // diberi izin "Buka Portal Industri" di Hak Akses (migrasi 0056).
  { to: '/industri', icon: Factory, label: 'Portal Industri',
    group: 'Industri', area: 'primary', priority: 4, akses: 'portal_industri' },

  // ── Data Master ──────────────────────────────────────────────
  { to: '/customer', icon: Building2, label: 'Pembeli',
    group: 'Data Master', area: 'admin', perm: 'master_customer' },
  { to: '/master',   icon: Database,  label: 'Master Data',
    group: 'Data Master', area: 'admin', perm: 'master_data' },

  // ── Administrasi ─────────────────────────────────────────────
  { to: '/users',            icon: UserCog,  label: 'Manajemen User',
    group: 'Administrasi', area: 'admin', perm: 'lihat_users' },
  { to: '/audit-log',        icon: History,  label: 'Audit Log',
    group: 'Administrasi', area: 'admin', perm: 'lihat_audit' },
  { to: '/pengaturan',       icon: Settings, label: 'Pengaturan Sistem',
    group: 'Administrasi', area: 'admin', perm: 'view_app_config' },
  { to: '/query-editor',     icon: Terminal, label: 'Query Editor',
    group: 'Administrasi', area: 'admin', perm: 'view_query_editor', badge: 'SA' },
  { to: '/landing-settings', icon: Image,    label: 'Landing Page',
    group: 'Administrasi', area: 'admin', perm: 'view_landing_settings', badge: 'SA' },
]

/** Menu top-nav (dipangkas menurut lebar layar). */
export const PRIMARY_NAV = NAV_ITEMS.filter(i => i.area === 'primary')

/** Menu dropdown Administrasi. */
export const ADMIN_ITEMS = NAV_ITEMS.filter(i => i.area === 'admin')

/** Seluruh menu untuk drawer HP (urutan sama dengan daftar di atas). */
export const ALL_NAV = NAV_ITEMS

/** Menu sidebar, dikelompokkan menurut `group` (urutan mengikuti NAV_ITEMS). */
export const NAV_GROUPS = NAV_ITEMS.reduce<{ title: string | null; items: ItemNav[] }[]>((acc, item) => {
  const last = acc[acc.length - 1]
  if (last && last.title === (item.group || null)) last.items.push(item)
  else acc.push({ title: item.group || null, items: [item] })
  return acc
}, [])

/** Ambang priority yang boleh tampil di top-nav menurut lebar viewport. */
export function maxPriority(w: number): number {
  if (w >= 1400) return 4
  if (w >= 1200) return 3
  if (w >= 1024) return 2
  return 1
}

/**
 * Satu-satunya aturan boleh/tidak sebuah menu tampil.
 * onlyRoles → perm → minRole. Dipakai semua tampilan agar tidak berbeda.
 */
export function bolehMasuk(
  item: ItemNav,
  { user, can }: Pick<NilaiAuth, 'user' | 'can'>,
): boolean {
  if (!item.akses) return true
  return !!user && (user.role === 'industri' || can(item.akses))
}

/**
 * Menu tampil atau tidak (bukan izin masuk: lihat `bolehMasuk`).
 */
export function canSeeNav(
  item: ItemNav,
  { user, can, hasRole }: Pick<NilaiAuth, 'user' | 'can' | 'hasRole'>,
): boolean {
  if (item.plugin)    return !!user && (user.role === 'superadmin' || (user.plugins || []).length > 0)
  if (item.onlyRoles) return !!user && item.onlyRoles.includes(user.role)
  if (item.perm)      return can(item.perm)
  if (item.minRole)   return hasRole(item.minRole)
  return true
}

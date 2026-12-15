/**
 * Bilah tab bawah untuk web di layar < 768 px (pita disembunyikan di sana).
 * Empat tujuan + "Menu" (membuka laci berisi semua layar). Tujuan mengikuti app HP
 * (Dashboard · Kayu · Penjualan · Peta); yang tak boleh dibuka pengguna diganti
 * layar lain yang boleh, urut `ALL_NAV`. Target sentuh 56 px, ikut safe area bawah.
 */
import { NavLink, useLocation } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { ALL_NAV, canSeeNav, bolehMasuk, type ItemNav } from '../config/nav'
import { useAuth } from '../hooks/useAuth'

const UTAMA: [string, string][] = [['/dashboard', 'Dashboard'], ['/lhp', 'Kayu'], ['/penjualan', 'Penjualan'], ['/map', 'Peta']]
export const TINGGI_TAB_BAWAH = 56

/** Pilih paling banyak 4 tujuan: yang utama dulu (bila boleh), sisanya diisi dari `semua`. */
export function pilihTabBawah(semua: ItemNav[], boleh: (it: ItemNav) => boolean): { it: ItemNav; label: string }[] {
  const ada = semua.filter(boleh)
  const utama = UTAMA.flatMap(([to, label]) => {
    const it = ada.find(x => x.to === to)
    return it ? [{ it, label }] : []
  })
  const isi = ada.filter(x => !utama.some(u => u.it.to === x.to)).map(it => ({ it, label: it.label }))
  return [...utama, ...isi].slice(0, 4)
}

export default function TabBawah({ bukaMenu, menuTerbuka }: { bukaMenu: () => void; menuTerbuka: boolean }) {
  const { user, can, hasRole } = useAuth()
  const { pathname } = useLocation()
  const tab = pilihTabBawah(ALL_NAV, it => canSeeNav(it, { user, can, hasRole }) && bolehMasuk(it, { user, can }))

  const gaya = (aktif: boolean) => ({
    flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' as const, alignItems: 'center',
    justifyContent: 'center', gap: 3, fontSize: 11, fontWeight: aktif ? 700 : 500, textDecoration: 'none',
    color: aktif ? 'var(--c-accent)' : 'var(--c-text2)', background: 'transparent',
  })

  return (
    <nav aria-label="Navigasi utama"
      style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 45, display: 'flex',
               height: `calc(${TINGGI_TAB_BAWAH}px + env(safe-area-inset-bottom))`,
               paddingBottom: 'env(safe-area-inset-bottom)',
               background: 'var(--c-surface)', borderTop: '1px solid var(--c-border)' }}>
      {tab.map(({ it, label }) => {
        const aktif = it.end ? pathname === it.to : pathname.startsWith(it.to)
        const Ikon = it.icon
        return (
          <NavLink key={it.to} to={it.to} aria-current={aktif ? 'page' : undefined} style={gaya(aktif)}>
            <Ikon size={20} aria-hidden />
            <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 2px' }}>
              {label}
            </span>
          </NavLink>
        )
      })}
      <button type="button" onClick={bukaMenu} aria-expanded={menuTerbuka} aria-haspopup="dialog" style={gaya(menuTerbuka)}>
        <Menu size={20} aria-hidden />
        <span>Menu</span>
      </button>
    </nav>
  )
}

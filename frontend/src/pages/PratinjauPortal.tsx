/**
 * Pratinjau Portal Industri (/pratinjau-portal): membuka Portal Industri dengan pengguna tiruan
 * tanpa perlu masuk. Dipakai memeriksa tata letak gaya Word; `?tema=terang|gelap` memaksa tema
 * tanpa menyentuh pilihan tersimpan. Tidak menyentuh sesi sungguhan.
 */
import { useEffect } from 'react'
import { AuthCtx, type NilaiAuth } from '../hooks/useAuth'
import IndustriPortal from './IndustriPortal'

const tolak = async (): Promise<never> => { throw new Error('Pratinjau kerangka tidak bisa masuk') }

const PENGGUNA: NilaiAuth = {
  user: { id: 0, nama: 'Pratinjau Kerangka', username: 'pratinjau', role: 'superadmin' },
  loading: false,
  login: tolak,
  quickLogin: tolak,
  segarkan: async () => {},
  logout: async () => {},
  hasRole: () => true,
  can: () => true,
}

/** Portal Industri dengan pengguna tiruan (/pratinjau-portal): memeriksa tata letak gaya Word tanpa masuk. */
export function PratinjauPortal() {
  // ?tema=terang|gelap memaksa tema (untuk memeriksa tampilan tanpa menyentuh pilihan tersimpan)
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tema')
    if (t === 'terang') document.documentElement.setAttribute('data-theme', 'light')
    if (t === 'gelap') document.documentElement.setAttribute('data-theme', 'dark')
  }, [])
  return (
    <AuthCtx.Provider value={{ ...PENGGUNA, user: { ...PENGGUNA.user!, role: 'industri', nama: 'IUI PT. ITCI Kartika Utama' } }}>
      <IndustriPortal />
    </AuthCtx.Provider>
  )
}

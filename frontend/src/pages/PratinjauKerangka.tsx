/**
 * Pratinjau kerangka — membuka Layout (pita navigasi + panel penyaring + bar
 * status) tanpa perlu masuk, dengan pengguna tiruan dan isi halaman contoh.
 *
 * Dipakai untuk memeriksa tampilan kerangka: apa yang terlihat di sini sama
 * persis dengan yang dilihat operator, kecuali datanya. Tidak menyentuh sesi
 * sungguhan dan tidak memanggil API mana pun selain yang dipanggil Layout.
 *
 * Halaman bantu; hapus berkas ini beserta rutenya bila tidak diperlukan lagi.
 */
import { useEffect } from 'react'
import { AuthCtx, type NilaiAuth } from '../hooks/useAuth'
import Layout from '../components/Layout'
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

export default function PratinjauKerangka() {
  return (
    <AuthCtx.Provider value={PENGGUNA}>
      <Layout />
    </AuthCtx.Provider>
  )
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

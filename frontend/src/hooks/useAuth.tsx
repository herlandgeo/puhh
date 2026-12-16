import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react'
import api from '../utils/api'
import { nasibRefresh } from '../utils/sesi'

// Diekspor supaya halaman pratinjau portal (/pratinjau-portal) bisa
// memasang pengguna tiruan tanpa menyentuh sesi sungguhan.
export interface Pengguna {
  id: number
  username: string
  nama: string
  role: 'viewer' | 'monitor' | 'operator' | 'admin' | 'superadmin' | 'industri'
  permissions?: string[]
  /** bagian/departemen: menentukan ruang kerja (config/bagian.ts) */
  bagian?: string | null
  /** plugin aplikasi yang boleh dipakai (Pengaturan → Plugin Aplikasi) */
  plugins?: string[]
  /** pembatasan per user oleh superadmin: null = tanpa batas, daftar = hanya kunci modul ini */
  akses_modul?: string[] | null
  [k: string]: unknown
}
type Remember = { selector?: string; validator?: string } | null | undefined
type HasilLogin = { user: Pengguna; remember: Remember }
export interface NilaiAuth {
  user: Pengguna | null
  loading: boolean
  login: (username: string, password: string) => Promise<HasilLogin>
  quickLogin: (t: { selector: string; validator: string }) => Promise<HasilLogin>
  logout: () => Promise<void>
  hasRole: (...roles: string[]) => boolean
  /** muat ulang data akun (izin, plugin) tanpa memuat ulang halaman */
  segarkan: () => Promise<void>
  can: (featureKey: string) => boolean
}

export const AuthCtx = createContext<NilaiAuth | null>(null)
const TOKEN_KEY = 'sipuhh_token'
const saveToken  = (t?: string) => { try { if (t) localStorage.setItem(TOKEN_KEY, t) } catch {} }
const ME_KEY = 'sipuhh_me'
const clearToken = ()  => { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(ME_KEY) } catch {} }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user,    setUser]    = useState<Pengguna | null>(null)
  const [loading, setLoading] = useState(true)

  const loadMe = useCallback(async () => {
    // Kalau sudah di halaman /login, jangan panggil /auth/me
    // Ini mencegah loop: /login → /auth/me → 401 → redirect /login → dst
    if (window.location.pathname === '/login') {
      setLoading(false)
      return
    }
    // Sesi terakhir yang tersimpan langsung dipakai supaya layar pertama tidak menunggu perjalanan
    // ke basis data (/auth/me 0,5–2,5 dtk ke Supabase); /auth/me tetap dijalankan dan menimpanya.
    // Token tak sah → 401 → user dikosongkan dan diarahkan ke login seperti biasa.
    let tersimpan: Pengguna | null = null
    try { tersimpan = JSON.parse(localStorage.getItem(ME_KEY) || 'null') } catch {}
    if (tersimpan?.id) { setUser(tersimpan); setLoading(false) }
    try {
      const { data } = await api.get('/auth/me', { silent: true })
      setUser(data)
      try { localStorage.setItem(ME_KEY, JSON.stringify(data)) } catch {}
    } catch (e) {
      // Server/DB tak terjangkau (bukan 401) → pakai sesi terakhir supaya plugin offline tetap bisa
      // dibuka; API yang butuh basis data tetap menolak sendiri.
      // `sesiTertahan`: refresh tak terjawab (offline) → sesi tersimpan tetap dipakai
      const kode = e?.response?.status
      let simpan: Pengguna | null = null
      if (e?.sesiTertahan || nasibRefresh(kode) === 'tahan') {
        try { simpan = JSON.parse(localStorage.getItem(ME_KEY) || 'null') } catch {}
      }
      setUser(simpan)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadMe() }, [loadMe])

  // Denyut "saya online": superadmin melihat siapa yang sedang memakai aplikasi
  // (GET /auth/online). Berhenti saat tab tersembunyi; server membatasi tulis
  // ke sekali per ~25 detik per akun.
  useEffect(() => {
    if (!user) return
    const denyut = () => {
      if (document.hidden) return
      api.post('/auth/ping', { halaman: window.location.pathname }, { silent: true }).catch(() => {})
    }
    // denyut pertama ditunda: jangan berebut koneksi dengan kueri layar pertama
    const awal = setTimeout(denyut, 8_000)
    const t = setInterval(denyut, 60_000)
    document.addEventListener('visibilitychange', denyut)
    return () => { clearTimeout(awal); clearInterval(t); document.removeEventListener('visibilitychange', denyut) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- cukup saat akun berganti

  const login = async (username: string, password: string): Promise<HasilLogin> => {
    const { data } = await api.post('/auth/login', { username, password })
    saveToken(data.access_token)   // Bearer disimpan → auth tak rapuh pada cookie/CSRF
    setUser(data.user)
    return { user: data.user, remember: data.remember }
  }

  // Login instan dari akun tersimpan - tukar token perangkat dgn sesi JWT.
  const quickLogin = async ({ selector, validator }: { selector: string; validator: string }): Promise<HasilLogin> => {
    const { data } = await api.post('/auth/quick-login',
      { selector, validator }, { silent: true })
    saveToken(data.access_token)
    setUser(data.user)
    return { user: data.user, remember: data.remember }
  }

  const logout = async () => {
    try { await api.post('/auth/logout', null, { silent: true }) } catch {}
    clearToken()
    setUser(null)
    window.location.href = '/login'
  }

  const hasRole = (...roles: string[]) => {
    if (!user) return false
    const lvl: Record<string, number> = { viewer:1, monitor:1, operator:2, admin:3, superadmin:4 }
    return roles.some(r => (lvl[user.role] || 0) >= (lvl[r] || 99))
  }

  // Izin fitur dari matrix m_role_permission (dikirim /auth/me).
  // Superadmin selalu boleh - tak bisa mengunci dirinya sendiri.
  const can = (featureKey: string) => {
    if (!user) return false
    if (user.role === 'superadmin') return true
    return (user.permissions || []).includes(featureKey)
  }

  return (
    <AuthCtx.Provider value={{ user, loading, login, quickLogin, logout, hasRole, can, segarkan: loadMe }}>
      {children}
    </AuthCtx.Provider>
  )
}

// Selalu di dalam <AuthProvider> (App.jsx) atau penyedia tiruan (/pratinjau-portal).
export const useAuth = () => useContext(AuthCtx) as NilaiAuth

import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '../utils/api'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [user,    setUser]    = useState(null)
  const [loading, setLoading] = useState(true)

  const loadMe = useCallback(async () => {
    // Kalau sudah di halaman /login, jangan panggil /auth/me
    // Ini mencegah loop: /login → /auth/me → 401 → redirect /login → dst
    if (window.location.pathname === '/login') {
      setLoading(false)
      return
    }
    try {
      const { data } = await api.get('/auth/me')
      setUser(data)
    } catch {
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadMe() }, [loadMe])

  const login = async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password })
    setUser(data.user)
    return { user: data.user, remember: data.remember }
  }

  // Login instan dari akun tersimpan - tukar token perangkat dgn sesi JWT.
  const quickLogin = async ({ selector, validator }) => {
    const { data } = await api.post('/auth/quick-login',
      { selector, validator }, { silent: true })
    setUser(data.user)
    return { user: data.user, remember: data.remember }
  }

  const logout = async () => {
    try { await api.post('/auth/logout', null, { silent: true }) } catch {}
    setUser(null)
    window.location.href = '/login'
  }

  const hasRole = (...roles) => {
    if (!user) return false
    const lvl = { viewer:1, operator:2, admin:3, superadmin:4 }
    return roles.some(r => (lvl[user.role] || 0) >= (lvl[r] || 99))
  }

  // Izin fitur dari matrix m_role_permission (dikirim /auth/me).
  // Superadmin selalu boleh - tak bisa mengunci dirinya sendiri.
  const can = (featureKey) => {
    if (!user) return false
    if (user.role === 'superadmin') return true
    return (user.permissions || []).includes(featureKey)
  }

  return (
    <AuthCtx.Provider value={{ user, loading, login, quickLogin, logout, hasRole, can }}>
      {children}
    </AuthCtx.Provider>
  )
}

export const useAuth = () => useContext(AuthCtx)

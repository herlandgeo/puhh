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
    return data.user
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

  return (
    <AuthCtx.Provider value={{ user, loading, login, logout, hasRole }}>
      {children}
    </AuthCtx.Provider>
  )
}

export const useAuth = () => useContext(AuthCtx)

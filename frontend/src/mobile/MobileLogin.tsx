import { useState, type CSSProperties, type FormEvent } from 'react'
import api from '../utils/api'
import { setToken, setUser, setIngat } from './platform'

import type { Rec } from '../types/data'
// Login mobile: simpan access_token (Bearer) + user ke localStorage.
export default function MobileLogin({ onLogin }: { onLogin: (u: Rec) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const { data } = await api.post('/auth/login', { username, password })
      if (!data?.access_token) throw new Error('Token tidak diterima')
      setToken(data.access_token)
      setUser(data.user)
      setIngat(data.remember)
      onLogin(data.user)
    } catch (e2) {
      const detail = e2?.response
        ? `${e2.response.status} ${e2.response.data?.error || ''}`
        : `${e2.code || 'NO_RESP'}: ${e2.message}`
      setErr(detail)
    } finally { setBusy(false) }
  }

  return (
    <div style={styles.wrap}>
      <div style={styles.card}>
        <img src="/puhh-logo.png" alt="PUHH" style={{ height: 64, margin: '0 auto 12px', display: 'block' }} />
        <h1 style={styles.title}>PUHH&amp;IN Mobile</h1>
        <form onSubmit={submit} style={{ marginTop: 20 }}>
          <input style={styles.input} placeholder="Username" aria-label="Username" autoComplete="username" autoCapitalize="none"
            value={username} onChange={e => setUsername(e.target.value)} />
          <input style={styles.input} type="password" placeholder="Password" aria-label="Password" autoComplete="current-password"
            value={password} onChange={e => setPassword(e.target.value)} />
          {err && <div style={styles.err} role="alert">{err}</div>}
          <button style={styles.btn} disabled={busy || !username || !password}>
            {busy ? 'Masuk…' : 'Masuk'}
          </button>
        </form>
      </div>
    </div>
  )
}

const styles: Record<string, CSSProperties> = {
  wrap:  { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
           background: '#0f2038', padding: 20 },
  card:  { width: '100%', maxWidth: 400, background: '#16294a', borderRadius: 16, padding: 28,
           boxShadow: '0 10px 40px rgba(0,0,0,.4)' },
  title: { color: '#fff', fontSize: 22, fontWeight: 700, textAlign: 'center', margin: 0 },
  sub:   { color: '#9db4d4', fontSize: 13, textAlign: 'center', margin: '4px 0 0' },
  input: { width: '100%', boxSizing: 'border-box', marginBottom: 12, padding: '14px 14px',
           fontSize: 16, borderRadius: 10, border: '1px solid #2c4a6b',
           background: '#0f2038', color: '#fff', outline: 'none' },
  btn:   { width: '100%', padding: '15px', fontSize: 17, fontWeight: 700, borderRadius: 10,
           border: 'none', background: '#2d6a9f', color: '#fff', cursor: 'pointer' },
  err:   { color: '#fca5a5', fontSize: 13, marginBottom: 10 },
}

import { useState } from 'react'
import api, { API_ORIGIN } from '../utils/api'
import { setToken, setUser } from './platform'

// Login mobile: simpan access_token (Bearer) + user ke localStorage.
export default function MobileLogin({ onLogin }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const { data } = await api.post('/auth/login', { username, password })
      if (!data?.access_token) throw new Error('Token tidak diterima')
      setToken(data.access_token)
      setUser(data.user)
      onLogin(data.user)
    } catch (e2) {
      const detail = e2?.response
        ? `${e2.response.status} ${e2.response.data?.error || ''}`
        : `${e2.code || 'NO_RESP'}: ${e2.message}`
      setErr(detail)
    } finally { setBusy(false) }
  }

  const [tes, setTes] = useState('')
  const tesServer = async () => {
    setTes('cek…')
    try {
      const r = await api.get('/health', { silent: true })
      setTes(`OK ${JSON.stringify(r.data).slice(0, 80)}`)
    } catch (e) {
      setTes(e?.response ? `HTTP ${e.response.status}` : `${e.code || 'NO_RESP'}: ${e.message}`)
    }
  }

  return (
    <div style={styles.wrap}>
      <div style={styles.card}>
        <img src="/puhh-logo.png" alt="PUHH" style={{ height: 64, margin: '0 auto 12px', display: 'block' }} />
        <h1 style={styles.title}>PUHH Mobile</h1>
        <p style={styles.sub}>PT. ITCI Kartika Utama</p>
        <form onSubmit={submit} style={{ marginTop: 20 }}>
          <input style={styles.input} placeholder="Username" autoCapitalize="none"
            value={username} onChange={e => setUsername(e.target.value)} />
          <input style={styles.input} type="password" placeholder="Password"
            value={password} onChange={e => setPassword(e.target.value)} />
          {err && <div style={styles.err}>{err}</div>}
          <button style={styles.btn} disabled={busy || !username || !password}>
            {busy ? 'Masuk…' : 'Masuk'}
          </button>
        </form>
        <div style={{ marginTop: 14, fontSize: 11, color: '#7d97bd', wordBreak: 'break-all' }}>
          Server: {API_ORIGIN || '(same-origin)'}
        </div>
        <button type="button" onClick={tesServer}
          style={{ marginTop: 8, width: '100%', padding: 10, borderRadius: 8, border: '1px solid #2c4a6b',
                   background: 'transparent', color: '#9db4d4', fontSize: 13 }}>
          Tes Koneksi Server
        </button>
        {tes && <div style={{ marginTop: 6, fontSize: 12, color: '#cbd5e1', wordBreak: 'break-all' }}>{tes}</div>}
      </div>
    </div>
  )
}

const styles = {
  wrap:  { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
           background: '#0f2038', padding: 20 },
  card:  { width: '100%', maxWidth: 400, background: '#16294a', borderRadius: 16, padding: 28,
           boxShadow: '0 10px 40px rgba(0,0,0,.4)' },
  title: { color: '#fff', fontSize: 22, fontWeight: 800, textAlign: 'center', margin: 0 },
  sub:   { color: '#9db4d4', fontSize: 13, textAlign: 'center', margin: '4px 0 0' },
  input: { width: '100%', boxSizing: 'border-box', marginBottom: 12, padding: '14px 14px',
           fontSize: 16, borderRadius: 10, border: '1px solid #2c4a6b',
           background: '#0f2038', color: '#fff', outline: 'none' },
  btn:   { width: '100%', padding: '15px', fontSize: 17, fontWeight: 700, borderRadius: 10,
           border: 'none', background: '#2d6a9f', color: '#fff', cursor: 'pointer' },
  err:   { color: '#fca5a5', fontSize: 13, marginBottom: 10 },
}

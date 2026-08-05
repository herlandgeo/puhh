import { useEffect, useState, useCallback } from 'react'
import MobileLogin from './MobileLogin'
import { getUser, getToken, clearAuth, IS_MOBILE } from './platform'
import { syncAll } from './sync'
import { outboxPendingCount } from './store'
import MobileBucking from './MobileBucking'
import MobileKirimPenjualan from './MobileKirimPenjualan'
import MobilePeta from './MobilePeta'

const TABS = [
  { key: 'bucking',   label: 'Bucking',    icon: '🪓' },
  { key: 'penjualan', label: 'Kirim Jual', icon: '📦' },
  { key: 'peta',      label: 'Peta',       icon: '🗺️' },
]

export default function MobileApp() {
  const [user, setUser]   = useState(() => (getToken() ? getUser() : null))
  const [tab, setTab]     = useState('bucking')
  // navigator.onLine tak andal di Android WebView → di mobile default true.
  const [online, setOnline] = useState(IS_MOBILE ? true : navigator.onLine)
  const [queue, setQueue] = useState(0)     // jumlah antrean outbox (diisi fase sync)
  const [syncing, setSyncing] = useState(false)

  const refreshQueue = useCallback(() => {
    outboxPendingCount().then(setQueue).catch(() => {})
  }, [])

  useEffect(() => {
    const on  = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    // Di mobile jangan percaya event 'offline' (WebView kerap salah) → biarkan true.
    if (!IS_MOBILE) window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  useEffect(() => { if (user) refreshQueue() }, [user, refreshQueue])
  // Auto-sinkron saat kembali online & ada antrean
  useEffect(() => { if (online && user && queue > 0) doSync() /* eslint-disable-line */ }, [online]) // eslint-disable-line

  const logout = () => { clearAuth(); setUser(null) }

  const doSync = useCallback(async () => {
    if (!online || syncing) return
    setSyncing(true)
    try {
      const r = await syncAll()
      refreshQueue()
      const parts = []
      if (r.flush) parts.push(`terkirim ${r.flush.sent}${r.flush.failed ? `, gagal ${r.flush.failed}` : ''}`)
      if (r.pull && !r.pull.error) parts.push(`batang ${r.pull.batang}`)
      alert('Sinkron selesai: ' + (parts.join(' · ') || 'tidak ada antrean'))
    } catch (e) {
      alert('Sinkron gagal: ' + (e?.message || 'error'))
    } finally { setSyncing(false) }
  }, [online, syncing, refreshQueue])

  // Dipanggil layar setelah menaruh item ke outbox: refresh badge + kirim bila online.
  const afterQueue = useCallback(() => {
    refreshQueue()
    if (online) doSync()
  }, [online, doSync, refreshQueue])

  if (!user) return <MobileLogin onLogin={setUser} />

  return (
    <div style={S.app}>
      <header style={S.header}>
        <div>
          <div style={S.hTitle}>PUHH Mobile</div>
          <div style={S.hUser}>{user.nama || user.username} · {user.role}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ ...S.dot, background: online ? '#22c55e' : '#ef4444' }} />
          <span style={S.hStatus}>{online ? 'Online' : 'Offline'}</span>
          <button style={S.syncBtn} onClick={doSync} disabled={!online || syncing}>
            {syncing ? '…' : `Sinkron${queue ? ` (${queue})` : ''}`}
          </button>
          <button style={S.logout} onClick={logout}>Keluar</button>
        </div>
      </header>

      <main style={{ ...S.main, ...(tab === 'peta' ? { position: 'relative' } : {}) }}>
        {tab === 'bucking'   && <MobileBucking online={online} afterQueue={afterQueue} />}
        {tab === 'penjualan' && <MobileKirimPenjualan online={online} afterQueue={afterQueue} />}
        {tab === 'peta'      && <MobilePeta online={online} />}
      </main>

      <nav style={S.nav}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ ...S.navBtn, color: tab === t.key ? '#2d6a9f' : '#64748b',
                     fontWeight: tab === t.key ? 700 : 500 }}>
            <span style={{ fontSize: 22 }}>{t.icon}</span>
            <span style={{ fontSize: 11 }}>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

const S = {
  app:    { minHeight: '100vh', height: '100vh', display: 'flex', flexDirection: 'column', background: '#f1f5f9', overflowX: 'hidden' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '10px 14px', paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)',
            background: '#16294a', color: '#fff', flexShrink: 0 },
  hTitle: { fontSize: 15, fontWeight: 800 },
  hUser:  { fontSize: 11, color: '#9db4d4' },
  hStatus:{ fontSize: 11, color: '#cbd5e1' },
  dot:    { width: 9, height: 9, borderRadius: '50%', display: 'inline-block' },
  syncBtn:{ fontSize: 12, padding: '6px 10px', borderRadius: 8, border: 'none',
            background: '#2d6a9f', color: '#fff' },
  logout: { fontSize: 12, padding: '6px 8px', borderRadius: 8, border: '1px solid #33507a',
            background: 'transparent', color: '#cbd5e1' },
  main:   { flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' },
  nav:    { display: 'flex', borderTop: '1px solid #e2e8f0', background: '#fff',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)', flexShrink: 0 },
  navBtn: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
            padding: '10px 0', border: 'none', background: 'transparent' },
}

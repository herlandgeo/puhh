import { useEffect, useState, useCallback, type CSSProperties } from 'react'
import MobileLogin from './MobileLogin'
import { getUser, getToken, clearAuth, IS_MOBILE } from './platform'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { syncAll } from './sync'
import { outboxPendingCount } from './store'
import MobileBucking from './MobileBucking'
import MobileKirimPenjualan from './MobileKirimPenjualan'
import MobilePeta from './MobilePeta'
import MobileBeranda, { useBeranda } from './MobileBeranda'
import { susunNotifikasi, waktuDibaca, tandaiDibaca, type Notifikasi } from './notifikasi'
import useUpdateCheck from '../hooks/useUpdateCheck'

const TABS = [
  { key: 'beranda',   label: 'Beranda',    icon: '🏠' },
  { key: 'bucking',   label: 'Bucking',    icon: '🪓' },
  { key: 'penjualan', label: 'Kirim Jual', icon: '📦' },
  { key: 'peta',      label: 'Peta',       icon: '🗺️' },
]

export default function MobileApp() {
  const [user, setUser]   = useState(() => (getToken() ? getUser() : null))
  const [tab, setTab]     = useState('beranda')
  // navigator.onLine tak andal di Android WebView → di mobile default true.
  const [online, setOnline] = useState(IS_MOBILE ? true : navigator.onLine)
  const [queue, setQueue] = useState(0)     // jumlah antrean outbox (diisi fase sync)
  const [syncing, setSyncing] = useState(false)
  const beranda = useBeranda(online && !!user)
  const { updateInfo, dismiss: tutupPembaruan } = useUpdateCheck()
  const [notif, setNotif]   = useState<Notifikasi[]>([])
  const [panel, setPanel]   = useState(false)
  const [dibaca, setDibaca] = useState('')
  useEffect(() => { waktuDibaca().then(setDibaca).catch(() => {}) }, [])
  // Susun ulang daftar tiap ada perubahan yang memengaruhinya (antrean, status, data baru, pembaruan)
  useEffect(() => {
    if (!user) return
    susunNotifikasi({ online, pembaruan: updateInfo, terbaru: beranda.data?.terbaru || [], hariDibaca: dibaca })
      .then(setNotif).catch(() => {})
  }, [user, online, queue, updateInfo, beranda.data, dibaca, syncing])
  const jumlahBaru = notif.filter(n => n.baru).length
  const bacaSemua = () => { const ts = new Date().toISOString(); tandaiDibaca(ts).catch(() => {}); setDibaca(ts) }

  const refreshQueue = useCallback(() => {
    outboxPendingCount().then(setQueue).catch(() => {})
  }, [])

  useEffect(() => {
    if (!IS_MOBILE) {
      const on = () => setOnline(true), off = () => setOnline(false)
      window.addEventListener('online', on); window.addEventListener('offline', off)
      return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
    }
    // Mobile: navigator.onLine tak andal (WebView) → tentukan status dari reachability
    // server nyata (cek /health). Airplane/offline langsung set offline; online → probe.
    let alive = true
    const probe = async () => {
      try { await api.get('/health', { silent: true, timeout: 8000 }); if (alive) setOnline(true) }
      catch { if (alive) setOnline(false) }
    }
    probe()
    const off = () => { if (alive) setOnline(false) }
    const on  = () => probe()
    window.addEventListener('offline', off)
    window.addEventListener('online', on)
    const iv = setInterval(probe, 20000)
    return () => { alive = false; clearInterval(iv); window.removeEventListener('offline', off); window.removeEventListener('online', on) }
  }, [])

  useEffect(() => { if (user) refreshQueue() }, [user, refreshQueue])
  // Auto-sinkron saat kembali online & ada antrean
  useEffect(() => { if (online && user && queue > 0) doSync()   }, [online]) // eslint-disable-line

  const logout = () => { clearAuth(); setUser(null) }

  const doSync = useCallback(async () => {
    if (!online || syncing) return
    setSyncing(true)
    try {
      const r = await syncAll()
      refreshQueue()
      const parts = []
      if (r.flush) parts.push(`terkirim ${r.flush.sent}${r.flush.failed ? `, gagal ${r.flush.failed}` : ''}`)
      if (r.pull && !('error' in r.pull)) parts.push(`batang ${r.pull.batang}`)
      toast.success('Sinkron selesai: ' + (parts.join(' · ') || 'tidak ada antrean'))
    } catch (e) {
      toast.error('Sinkron gagal: ' + (e?.message || 'error'))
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
          <div style={S.hTitle}>PUHH&amp;IN</div>
          <div style={S.hUser}>{user.nama || user.username} · {user.role}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ ...S.dot, background: online ? '#22c55e' : '#ef4444' }} />
          <span style={S.hStatus}>{online ? 'Online' : 'Offline'}</span>
          <button style={S.bel} onClick={() => setPanel(true)} aria-label={`Notifikasi${jumlahBaru ? `, ${jumlahBaru} baru` : ''}`}>
            🔔{jumlahBaru > 0 && <span style={S.lencana}>{jumlahBaru > 9 ? '9+' : jumlahBaru}</span>}
          </button>
          <button style={S.syncBtn} onClick={doSync} disabled={!online || syncing}>
            {syncing ? '…' : `Sinkron${queue ? ` (${queue})` : ''}`}
          </button>
          <button style={S.logout} onClick={logout}>Keluar</button>
        </div>
      </header>

      <main style={{ ...S.main, ...(tab === 'peta' ? { position: 'relative' } : {}) }}>
        {tab === 'beranda'   && <MobileBeranda {...beranda} online={online} antrean={queue} onSinkron={doSync} onBuka={setTab} />}
        {tab === 'bucking'   && <MobileBucking online={online} afterQueue={afterQueue} />}
        {tab === 'penjualan' && <MobileKirimPenjualan online={online} afterQueue={afterQueue} />}
        {tab === 'peta'      && <MobilePeta online={online} />}
      </main>

      {panel && (
        <div style={S.tirai} onClick={() => setPanel(false)}>
          <div style={S.lembar} onClick={e => e.stopPropagation()} role="dialog" aria-label="Notifikasi">
            <div style={S.lHead}>
              <b style={{ fontSize: 15 }}>Notifikasi</b>
              <span style={{ display: 'flex', gap: 14 }}>
                {jumlahBaru > 0 && <button style={S.tautan} onClick={bacaSemua}>Tandai dibaca</button>}
                <button style={S.tautan} onClick={() => setPanel(false)}>Tutup</button>
              </span>
            </div>
            {notif.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--t-abu-tx3)', fontSize: 13 }}>Tidak ada notifikasi.</div>}
            {notif.map(n => (
              <button key={n.id} style={{ ...S.item, opacity: n.baru ? 1 : .6 }}
                onClick={() => {
                  setPanel(false)
                  if (n.id.startsWith('pembaruan-') && updateInfo) window.open(updateInfo.unduh || updateInfo.url, '_blank')
                  else if (n.buka) setTab(n.buka)
                }}>
                <span style={{ ...S.titik, background: n.tingkat === 'galat' ? '#ef4444' : n.tingkat === 'peringatan' ? '#f59e0b' : '#2d6a9f' }} />
                <span style={{ minWidth: 0, textAlign: 'left' }}>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>{n.judul}</span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--t-abu-tx2)' }}>{n.isi}</span>
                </span>
              </button>
            ))}
            {updateInfo && <button style={S.tautan} onClick={tutupPembaruan}>Sembunyikan info pembaruan</button>}
          </div>
        </div>
      )}

      <nav style={S.nav}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ ...S.navBtn, color: tab === t.key ? '#2d6a9f' : 'var(--t-abu-tx2)',
                     fontWeight: tab === t.key ? 700 : 500 }}>
            <span style={{ fontSize: 22 }}>{t.icon}</span>
            <span style={{ fontSize: 11 }}>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

const S: Record<string, CSSProperties> = {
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
  bel:    { position: 'relative', fontSize: 16, padding: '4px 6px', border: 'none', background: 'transparent', lineHeight: 1 },
  lencana:{ position: 'absolute', top: -3, right: -4, minWidth: 16, height: 16, borderRadius: 8, background: '#ef4444',
            color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' },
  tirai:  { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 50, display: 'flex', alignItems: 'flex-end' },
  lembar: { width: '100%', maxHeight: '75vh', overflowY: 'auto', background: '#fff', borderRadius: '16px 16px 0 0',
            padding: '14px 14px calc(env(safe-area-inset-bottom, 0px) + 14px)' },
  lHead:  { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  item:   { display: 'flex', gap: 10, width: '100%', padding: '10px 4px', border: 'none', borderTop: '1px solid #f1f5f9', background: 'transparent' },
  titik:  { width: 9, height: 9, borderRadius: '50%', marginTop: 5, flexShrink: 0 },
  tautan: { border: 'none', background: 'transparent', color: '#2d6a9f', fontSize: 12, fontWeight: 600, padding: '8px 0' },
  navBtn: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
            padding: '10px 0', border: 'none', background: 'transparent' },
}

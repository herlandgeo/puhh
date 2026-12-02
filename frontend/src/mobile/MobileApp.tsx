import { useEffect, useState, useCallback, type CSSProperties } from 'react'
import MobileLogin from './MobileLogin'
import { getUser, getToken, getIngat, clearAuth, IS_MOBILE } from './platform'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { syncAll, type Progres } from './sync'
import { outboxPendingCount } from './store'
import MobileKayu, { type SubKayu } from './MobileKayu'
import MobilePeta from './MobilePeta'
import MobileKontrak from './MobileKontrak'
import MobileBeranda, { useBeranda, type TabHp } from './MobileBeranda'
import { Home, Boxes, Handshake, Map as IkonPeta, Bell, RefreshCw, LogOut, type LucideIcon } from 'lucide-react'
import { susunNotifikasi, waktuDibaca, tandaiDibaca, type Notifikasi } from './notifikasi'
import useUpdateCheck from '../hooks/useUpdateCheck'

// Nama & ikon sama dengan desktop (config/nav.ts) supaya pengguna mengenali menunya.
const TABS: { key: TabHp; label: string; Icon: LucideIcon }[] = [
  { key: 'beranda',   label: 'Beranda',   Icon: Home },
  { key: 'kayu',      label: 'Kayu',      Icon: Boxes },
  { key: 'kontrak',   label: 'Kontrak',   Icon: Handshake },
  { key: 'peta',      label: 'Peta',      Icon: IkonPeta },
]

export default function MobileApp() {
  const [user, setUser]   = useState(() => (getToken() ? getUser() : null))
  const [tab, setTab]     = useState<TabHp>('beranda')
  const [sub, setSub]     = useState<SubKayu>('stok')
  const buka = useCallback((t: TabHp, s?: SubKayu) => { setTab(t); if (s) setSub(s) }, [])
  // navigator.onLine tak andal di Android WebView → di mobile default true.
  const [online, setOnline] = useState(IS_MOBILE ? true : navigator.onLine)
  const [queue, setQueue] = useState(0)     // jumlah antrean outbox (diisi fase sync)
  const [syncing, setSyncing] = useState(false)
  const [progres, setProgres] = useState<Progres | null>(null)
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

  const logout = () => {
    // Cabut token perangkat di server (tanpa menunggu: offline pun tetap keluar).
    const ingat = getIngat()
    if (ingat) api.post('/auth/forget-device', { selector: ingat.selector }, { silent: true }).catch(() => {})
    clearAuth(); setUser(null)
  }

  const doSync = useCallback(async () => {
    if (!online || syncing) return
    setSyncing(true)
    try {
      const r = await syncAll(setProgres)
      refreshQueue()
      const parts = []
      if (r.flush) parts.push(`terkirim ${r.flush.sent}${r.flush.failed ? `, gagal ${r.flush.failed}` : ''}`)
      if (r.pull && !('error' in r.pull)) parts.push(`batang ${r.pull.batang}`)
      toast.success('Sinkron selesai: ' + (parts.join(' · ') || 'tidak ada antrean'))
    } catch (e) {
      toast.error('Sinkron gagal: ' + (e?.message || 'error'))
    } finally { setSyncing(false); setProgres(null) }
  }, [online, syncing, refreshQueue])

  // Dipanggil layar setelah menaruh item ke outbox: refresh badge + kirim bila online.
  const afterQueue = useCallback(() => {
    refreshQueue()
    if (online) doSync()
  }, [online, doSync, refreshQueue])

  if (!user) return <MobileLogin onLogin={setUser} />

  return (
    <div style={S.app}>
      <header className="hp-kepala">
        <img src="/puhh-logo.png" alt="" />
        <div style={{ minWidth: 0, flex: 1 }}>
          <b>PUHH&amp;IN</b>
          <span>{user.nama || user.username} · {user.role}</span>
        </div>
        <span className="hp-titik" style={{ background: online ? '#22c55e' : '#ef4444' }} role="img" aria-label={online ? 'Online' : 'Offline'} />
        <button className="hp-ikon" onClick={() => setPanel(true)} aria-label={`Notifikasi${jumlahBaru ? `, ${jumlahBaru} baru` : ''}`}>
          <Bell size={20} aria-hidden />{jumlahBaru > 0 && <span className="hp-angka">{jumlahBaru > 9 ? '9+' : jumlahBaru}</span>}
        </button>
        <button className="hp-ikon" onClick={doSync} disabled={!online || syncing}
          aria-label={`Sinkron${queue ? `, ${queue} antrean` : ''}`} title="Sinkron">
          <RefreshCw size={20} aria-hidden className={syncing ? 'hp-putar' : undefined} />
          {queue > 0 && <span className="hp-angka">{queue > 9 ? '9+' : queue}</span>}
        </button>
        <button className="hp-ikon" onClick={logout} aria-label="Keluar" title="Keluar"><LogOut size={20} aria-hidden /></button>
      </header>
      {progres && <BilahProgres p={progres} />}

      <main style={{ ...S.main, ...(tab === 'peta' ? { position: 'relative' } : {}) }}>
        {tab === 'beranda'   && <MobileBeranda {...beranda} online={online} antrean={queue} onSinkron={doSync} onBuka={buka} nama={user.nama || user.username} />}
        {tab === 'kayu'      && <MobileKayu online={online} afterQueue={afterQueue} sub={sub} onSub={setSub} />}
        {tab === 'kontrak'   && <MobileKontrak online={online} />}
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
                  else if (n.buka === 'beranda') buka('beranda')
                  else if (n.buka) buka('kayu', n.buka)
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

      <nav className="hp-nav" aria-label="Menu utama">
        {TABS.map(({ key, label, Icon }) => (
          <button key={key} onClick={() => setTab(key)} aria-current={tab === key ? 'page' : undefined}>
            <Icon size={22} aria-hidden strokeWidth={tab === key ? 2.4 : 1.8} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

/** Kemajuan sinkron/unduh: batang + persen + langkah yang sedang berjalan. */
export function BilahProgres({ p }: { p: Progres }) {
  return (
    <div className="hp-progres" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.pct} aria-valuetext={`${p.pct}% · ${p.teks}`}>
      <div className="hp-progres-tx"><b>{p.pct}%</b><span>{p.teks}</span></div>
      <i><i style={{ width: `${p.pct}%` }} /></i>
    </div>
  )
}

const S: Record<string, CSSProperties> = {
  app:    { minHeight: '100vh', height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--c-bg)', color: 'var(--c-text)', overflowX: 'hidden' },
  main:   { flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' },
  tirai:  { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 50, display: 'flex', alignItems: 'flex-end' },
  lembar: { width: '100%', maxHeight: '75vh', overflowY: 'auto', background: 'var(--c-surface)', borderRadius: '16px 16px 0 0',
            padding: '14px 14px calc(env(safe-area-inset-bottom, 0px) + 14px)' },
  lHead:  { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  item:   { display: 'flex', gap: 10, width: '100%', padding: '10px 4px', border: 'none', borderTop: '1px solid var(--t-abu-bg)', background: 'transparent' },
  titik:  { width: 9, height: 9, borderRadius: '50%', marginTop: 5, flexShrink: 0 },
  tautan: { border: 'none', background: 'transparent', color: 'var(--c-blue)', fontSize: 12, fontWeight: 600, padding: '8px 0' },
}

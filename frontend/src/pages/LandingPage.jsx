import { Link } from 'react-router-dom'
import { LogIn, Leaf, TreePine, Play, Pause, Volume2, VolumeX, Music, LayoutDashboard } from 'lucide-react'
import { useEffect, useState, useRef } from 'react'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'

/* ── Mini Music Player ────────────────────────────────────── */
function MusicPlayer({ audioUrl, enabled }) {
  const audioRef  = useRef(null)
  const [playing, setPlaying]  = useState(false)
  const [muted,   setMuted]    = useState(false)
  const [ready,   setReady]    = useState(false)

  useEffect(() => {
    if (!audioUrl || !enabled) return
    const audio = new Audio(audioUrl)
    audio.loop  = true
    audio.volume = 0.45
    audioRef.current = audio
    audio.addEventListener('canplay', () => setReady(true))
    audio.addEventListener('play',    () => setPlaying(true))
    audio.addEventListener('pause',   () => setPlaying(false))

    // Try autoplay
    audio.play().catch(() => {})

    return () => { audio.pause(); audio.src = '' }
  }, [audioUrl, enabled])

  if (!audioUrl || !enabled) return null

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (playing) a.pause()
    else a.play()
  }

  const toggleMute = () => {
    const a = audioRef.current
    if (!a) return
    a.muted = !a.muted
    setMuted(m => !m)
  }

  return (
    <div className="fixed bottom-5 right-5 z-20 flex items-center gap-2 px-3 py-2 rounded-2xl"
      style={{
        background: 'rgba(255,255,255,0.12)',
        backdropFilter: 'blur(16px)',
        border: '1px solid rgba(255,255,255,0.20)',
        boxShadow: '0 4px 20px rgba(0,0,0,0.25)',
      }}>
      <div className="flex items-center gap-1.5">
        <Music size={12} className="text-white opacity-60"/>
        <span className="text-white text-xs opacity-70 max-w-[140px] truncate hidden sm:block">
          BSB — Shape Of My Heart
        </span>
      </div>
      <div className="flex items-center gap-1">
        <button onClick={toggleMute}
          className="w-7 h-7 rounded-full flex items-center justify-center text-white"
          style={{ background: 'rgba(255,255,255,0.12)' }}>
          {muted ? <VolumeX size={12}/> : <Volume2 size={12}/>}
        </button>
        <button onClick={toggle}
          className="w-7 h-7 rounded-full flex items-center justify-center text-white"
          style={{ background: playing ? 'rgba(255,255,255,0.25)' : 'rgba(13,122,110,0.7)' }}>
          {playing ? <Pause size={12}/> : <Play size={12}/>}
        </button>
      </div>
      {playing && (
        <div className="flex gap-px items-end h-4 ml-1">
          {[1,2,3,4].map(i => (
            <div key={i} className="w-0.5 rounded-full bg-white"
              style={{
                animation: `eq-bar ${0.4 + i * 0.1}s ease-in-out infinite alternate`,
                height: `${25 + i * 12}%`,
                opacity: 0.7,
              }}/>
          ))}
        </div>
      )}
    </div>
  )
}

export default function LandingPage() {
  const { user } = useAuth()
  const [config, setConfig] = useState({ photo_url: '', audio_url: '', audio_enabled: true })

  useEffect(() => {
    api.get('/admin/landing-config').then(r => setConfig(r.data)).catch(() => {})
  }, [])

  const bgStyle = config.photo_url
    ? { backgroundImage: `url(${config.photo_url})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : {}

  return (
    <div className="landing-wrap" style={bgStyle}>
      {/* Forest background (dipakai jika tidak ada foto custom) */}
      {!config.photo_url && <div className="landing-bg" />}
      <div className="landing-overlay" />
      {!config.photo_url && <div className="landing-trees" />}

      {/* Icon + nama kecil kiri atas */}
      <div className="absolute top-6 left-7 z-10 flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl flex items-center justify-center"
          style={{ background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.20)' }}>
          <TreePine size={18} className="text-white" />
        </div>
        <span className="font-display font-bold text-base tracking-widest text-white opacity-80">PUHH</span>
      </div>

      {/* Konten tengah */}
      <div className="relative z-10 flex flex-col items-center text-center px-6" style={{ maxWidth: 760 }}>

        {/* Icon besar */}
        <div className="mb-8 w-20 h-20 rounded-3xl flex items-center justify-center"
          style={{ background: 'rgba(255,255,255,0.12)', backdropFilter: 'blur(12px)', border: '1px solid rgba(255,255,255,0.20)' }}>
          <TreePine size={40} className="text-white" />
        </div>

        {/* Judul utama */}
        <h1
          className="font-display font-bold leading-tight mb-4"
          style={{
            fontSize: 'clamp(2.4rem, 6vw, 4.5rem)',
            color: '#ffffff',
            textShadow: '0 3px 24px rgba(0,0,0,0.55)',
            letterSpacing: '0.02em',
          }}>
          Penatausahaan<br />Hasil Hutan
        </h1>

        {/* Garis pemisah */}
        <div className="mb-5 w-24 h-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.30)' }} />

        {/* Sub */}
        <p className="text-sm font-medium mb-1"
          style={{ color: 'rgba(255,255,255,0.65)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          PT. ITCI Kartika Utama
        </p>
        <p className="text-xs mb-10"
          style={{ color: 'rgba(255,255,255,0.40)' }}>
          TPK Antara KM88 · Kutai Kartanegara, Kalimantan Timur
        </p>

        {/* CTA */}
        {user ? (
          <Link
            to="/dashboard"
            className="btn"
            style={{
              padding: '13px 40px',
              fontSize: '15px',
              borderRadius: 10,
              background: 'rgba(13,122,110,0.75)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.30)',
              color: '#fff',
              boxShadow: '0 4px 20px rgba(0,0,0,0.25)',
              transition: 'all 0.2s',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(13,122,110,0.95)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(13,122,110,0.75)'}>
            <LayoutDashboard size={16} />
            Buka Dashboard
          </Link>
        ) : (
          <Link
            to="/login"
            className="btn"
            style={{
              padding: '13px 40px',
              fontSize: '15px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.15)',
              backdropFilter: 'blur(12px)',
              border: '1px solid rgba(255,255,255,0.30)',
              color: '#fff',
              boxShadow: '0 4px 20px rgba(0,0,0,0.25)',
              transition: 'all 0.2s',
            }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.25)'}
            onMouseLeave={e => e.currentTarget.style.background = 'rgba(255,255,255,0.15)'}>
            <LogIn size={16} />
            Masuk ke Sistem
          </Link>
        )}
      </div>

      {/* Footer */}
      <div className="absolute bottom-5 w-full flex justify-center z-10" style={{ paddingBottom: config.audio_url ? '3.5rem' : 0 }}>
        <div className="flex items-center gap-2 text-xs font-mono"
          style={{ color: 'rgba(255,255,255,0.28)' }}>
          <Leaf size={10} />
          PUHH &copy; {new Date().getFullYear()} · Kalimantan Timur
        </div>
      </div>

      {/* Music Player */}
      <MusicPlayer audioUrl={config.audio_url} enabled={config.audio_enabled}/>

      <style>{`
        @keyframes eq-bar {
          from { transform: scaleY(0.4); }
          to   { transform: scaleY(1); }
        }
      `}</style>
    </div>
  )
}

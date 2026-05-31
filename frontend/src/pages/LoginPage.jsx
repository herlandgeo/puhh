import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.jsx'
import toast from 'react-hot-toast'
import { LogIn, Eye, EyeOff, ArrowLeft, Leaf, TreePine } from 'lucide-react'
import Spinner from '../components/Spinner'

export default function LoginPage() {
  const { login }  = useAuth()
  const navigate   = useNavigate()
  const [form, setForm]       = useState({ username: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [showPw,  setShowPw]  = useState(false)
  const [shake,   setShake]   = useState(false)

  const handleSubmit = async e => {
    e.preventDefault()
    if (!form.username || !form.password) { toast.error('Username dan password wajib diisi'); return }
    setLoading(true)
    try {
      const u = await login(form.username, form.password)
      toast.success('Selamat datang!')
      navigate(u?.role === 'industri' ? '/industri' : '/', { replace: true })
    } catch (err) {
      const msg = err.response?.data?.error || 'Login gagal'
      toast.error(msg)
      setShake(true)
      setTimeout(() => setShake(false), 500)
    } finally { setLoading(false) }
  }

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--c-bg)' }}>

      {/* Left panel — forest visual */}
      <div className="hidden lg:flex flex-col justify-between w-5/12 relative overflow-hidden p-10"
        style={{ background: 'linear-gradient(175deg, #0a2a1a 0%, #0d3d24 40%, #1a5e35 100%)' }}>
        <div className="landing-trees" />
        <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.18)' }} />

        {/* Top icon */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.20)' }}>
            <TreePine size={20} className="text-white" />
          </div>
          <span className="font-display font-bold text-lg tracking-widest text-white">PUHH</span>
        </div>

        {/* Center text */}
        <div className="relative z-10">
          <h1 className="font-display font-bold text-4xl text-white leading-snug mb-4">
            Penatausahaan<br />Hasil Hutan
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.50)' }} className="text-sm leading-relaxed">
            PT. ITCI Kartika Utama<br />
            TPK Antara KM 0 · Kutai Kartanegara<br />
            Kalimantan Timur
          </p>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center gap-2 text-xs font-mono"
          style={{ color: 'rgba(255,255,255,0.28)' }}>
          <Leaf size={11} />
          PUHH &copy; {new Date().getFullYear()}
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex-1 flex flex-col items-center justify-center p-8 relative">

        <Link to="/" className="absolute top-5 left-5 flex items-center gap-1.5 text-sm font-medium transition-colors"
          style={{ color: 'var(--c-text2)' }}
          onMouseEnter={e => e.currentTarget.style.color = 'var(--c-accent)'}
          onMouseLeave={e => e.currentTarget.style.color = 'var(--c-text2)'}>
          <ArrowLeft size={14} /> Kembali
        </Link>

        <div className="w-full max-w-sm">
          {/* Mobile header */}
          <div className="lg:hidden text-center mb-8">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl mb-3"
              style={{ background: 'linear-gradient(135deg, #0a7566, #0d9a86)' }}>
              <TreePine size={26} className="text-white" />
            </div>
            <h1 className="font-display font-bold text-2xl tracking-wider" style={{ color: 'var(--c-text)' }}>PUHH</h1>
            <p className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>PT. ITCI Kartika Utama</p>
          </div>

          <div className="mb-7">
            <h2 className="font-display font-bold text-2xl mb-1" style={{ color: 'var(--c-text)' }}>
              Selamat Datang
            </h2>
            <p className="text-sm" style={{ color: 'var(--c-text2)' }}>
              Masuk ke akun Anda untuk melanjutkan
            </p>
          </div>

          <form onSubmit={handleSubmit}
            className={`space-y-4 ${shake ? 'animate-[shake_0.4s_ease]' : ''}`}
            style={{ animation: shake ? 'shake 0.4s ease' : undefined }}>
            <style>{`
              @keyframes shake {
                0%,100%{transform:translateX(0)} 20%,60%{transform:translateX(-8px)} 40%,80%{transform:translateX(8px)}
              }
            `}</style>

            <div>
              <label className="label">Username</label>
              <input className="input" placeholder="Masukkan username"
                autoComplete="username" value={form.username} autoFocus
                onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
                disabled={loading} />
            </div>

            <div>
              <label className="label">Password</label>
              <div className="relative">
                <input className="input pr-10"
                  type={showPw ? 'text' : 'password'}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                  value={form.password}
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                  disabled={loading} />
                <button type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 transition-colors"
                  style={{ color: 'var(--c-text3)' }}
                  onClick={() => setShowPw(s => !s)}>
                  {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button type="submit"
              className="btn btn-primary w-full justify-center mt-1"
              style={{ padding: '11px', fontSize: '14px' }}
              disabled={loading}>
              {loading ? <><Spinner size={15} /> Memverifikasi…</> : <><LogIn size={15} /> Masuk ke Sistem</>}
            </button>
          </form>

          <p className="text-center text-xs mt-6 font-mono" style={{ color: 'var(--c-text3)' }}>
            Hubungi administrator jika lupa password
          </p>
        </div>
      </div>
    </div>
  )
}

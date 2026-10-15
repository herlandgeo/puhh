import { useState, useRef, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.jsx'
import toast from 'react-hot-toast'
import { LogIn, Eye, EyeOff, ArrowLeft, Leaf, TreePine, X, UserPlus, ShoppingCart, FileText, Map } from 'lucide-react'
import Spinner from '../components/Spinner'
import api from '../utils/api'
import { getLoginHistory, rememberLogin, forgetLogin, clearToken, inisial, waktuRelatif } from '../utils/loginHistory'

export default function LoginPage() {
  const { login, quickLogin } = useAuth()
  const navigate   = useNavigate()
  const [form, setForm]       = useState({ username: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [showPw,  setShowPw]  = useState(false)
  const [shake,   setShake]   = useState(false)
  const [riwayat, setRiwayat] = useState([])
  // Tampilkan daftar akun dulu bila ada riwayat; "akun lain" → form kosong.
  const [pilihAkun, setPilihAkun] = useState(false)
  const [masukAkun, setMasukAkun] = useState(null)   // username yg sedang login instan
  const pwRef = useRef(null)

  useEffect(() => {
    const h = getLoginHistory()
    setRiwayat(h)
    setPilihAkun(h.length > 0)
  }, [])

  // Minta password (token tak ada / sudah tak berlaku)
  const mintaPassword = (u, pesan) => {
    setForm({ username: u.username, password: '' })
    setPilihAkun(false)
    if (pesan) toast(pesan, { icon: '🔒' })
    setTimeout(() => pwRef.current?.focus(), 50)
  }

  // Klik akun → masuk instan pakai token perangkat; gagal → jatuh ke password.
  const pakaiAkun = async (u) => {
    if (!u.selector || !u.validator) return mintaPassword(u)
    setMasukAkun(u.username)
    try {
      const { user, remember } = await quickLogin(u)
      rememberLogin(user, remember)
      toast.success(`Selamat datang, ${user?.nama || u.nama}!`)
      navigate(user?.role === 'industri' ? '/industri' : '/', { replace: true })
    } catch {
      clearToken(u.username)
      setRiwayat(getLoginHistory())
      mintaPassword(u, 'Sesi tersimpan sudah berakhir - masukkan password')
    } finally { setMasukAkun(null) }
  }

  const hapusAkun = async (e, u) => {
    e.stopPropagation()
    if (u.selector) {
      try { await api.post('/auth/forget-device', { selector: u.selector }, { silent: true }) } catch {}
    }
    forgetLogin(u.username)
    const sisa = getLoginHistory()
    setRiwayat(sisa)
    if (!sisa.length) setPilihAkun(false)
  }

  const handleSubmit = async e => {
    e.preventDefault()
    if (!form.username || !form.password) { toast.error('Username dan password wajib diisi'); return }
    setLoading(true)
    try {
      const { user: u, remember } = await login(form.username, form.password)
      rememberLogin(u, remember)       // identitas + token perangkat (BUKAN password)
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

      {/* Left panel - forest visual */}
      <div className="hidden lg:flex flex-col justify-between w-5/12 relative overflow-hidden p-10"
        style={{ background: 'linear-gradient(175deg, #0a2a1a 0%, #0d3d24 40%, #1a5e35 100%)' }}>
        <div className="landing-trees" />
        <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.18)' }} />

        {/* Top icon */}
        <div className="relative z-10 flex items-center gap-3">
          <img src="/puhh-logo-v4.png" alt="PUHH" className="w-10 h-10 object-contain" />
          <span className="font-display font-bold text-lg tracking-widest text-white">PUHH&amp;IN</span>
        </div>

        {/* Center text + highlight fitur */}
        <div className="relative z-10">
          <div className="inline-flex items-center gap-2 mb-5 px-3 py-1.5 rounded-full text-xs font-semibold"
            style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.20)', color: 'rgba(255,255,255,0.85)', letterSpacing: '.04em' }}>
            <Leaf size={12} /> Sistem Penatausahaan Hasil Hutan
          </div>
          <h1 className="font-display font-bold text-4xl text-white leading-snug mb-6">
            Penatausahaan<br />Hasil Hutan
          </h1>
          <div className="space-y-3">
            {[
              { icon: TreePine,     t: 'Cruising, LHP & stok kayu bulat' },
              { icon: ShoppingCart, t: 'Penjualan SKSHHK & stapel meter' },
              { icon: FileText,     t: 'Laporan LMKB, PSDH/DR & rekap' },
              { icon: Map,          t: 'Monitoring spasial & pelacakan batang QR' },
            ].map((f, i) => (
              <div key={i} className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.18)' }}>
                  <f.icon size={15} className="text-white" style={{ opacity: 0.9 }} />
                </div>
                <span className="text-sm" style={{ color: 'rgba(255,255,255,0.72)' }}>{f.t}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center gap-2 text-xs font-mono"
          style={{ color: 'rgba(255,255,255,0.28)' }}>
          <Leaf size={11} />
          PUHH&amp;IN &copy; {new Date().getFullYear()}
        </div>
      </div>

      {/* Right panel - form */}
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
            <img src="/puhh-logo-v4.png" alt="PUHH" className="w-16 h-16 object-contain mx-auto mb-3" />
            <h1 className="font-display font-bold text-2xl tracking-wider" style={{ color: 'var(--c-text)' }}>PUHH&amp;IN</h1>
            <p className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>Penatausahaan Hasil Hutan</p>
          </div>

          <div className="mb-7">
            <h2 className="font-display font-bold text-2xl mb-1" style={{ color: 'var(--c-text)' }}>
              {pilihAkun ? 'Pilih Akun' : 'Selamat Datang'}
            </h2>
            <p className="text-sm" style={{ color: 'var(--c-text2)' }}>
              {pilihAkun ? 'Akun yang pernah masuk di perangkat ini' : 'Masuk ke akun Anda untuk melanjutkan'}
            </p>
          </div>

          {/* Daftar akun tersimpan - klik = masuk instan via token perangkat.
              Password tidak pernah disimpan; token bisa dicabut lewat tombol ✕. */}
          {pilihAkun ? (
            <div className="space-y-2">
              {riwayat.map(u => (
                <button key={u.username} type="button" onClick={() => pakaiAkun(u)} disabled={!!masukAkun}
                  className="w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all"
                  style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}
                  onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--c-accent)'}
                  onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--c-border)'}>
                  <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0"
                    style={{ background: 'linear-gradient(135deg, #0a7566, #0d9a86)', color: '#fff' }}>
                    {inisial(u.nama)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm truncate" style={{ color: 'var(--c-text)' }}>{u.nama}</div>
                    <div className="text-xs truncate" style={{ color: 'var(--c-text3)' }}>
                      {u.username}{u.role ? ` · ${u.role}` : ''} · {waktuRelatif(u.last_login)}{u.selector ? '' : ' · perlu password'}
                    </div>
                  </div>
                  {masukAkun === u.username
                    ? <Spinner size={16} />
                    : <span onClick={e => hapusAkun(e, u)} title="Hapus akun & cabut login instan"
                        className="p-1 rounded transition-colors shrink-0" style={{ color: 'var(--c-text3)' }}>
                        <X size={14} />
                      </span>}
                </button>
              ))}
              <button type="button" onClick={() => { setForm({ username: '', password: '' }); setPilihAkun(false) }}
                className="w-full flex items-center gap-2 p-3 rounded-xl text-sm font-medium transition-all"
                style={{ border: '1px dashed var(--c-border)', color: 'var(--c-text2)' }}>
                <UserPlus size={15} /> Masuk dengan akun lain
              </button>
            </div>
          ) : (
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
                  ref={pwRef}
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

            {riwayat.length > 0 && (
              <button type="button" onClick={() => setPilihAkun(true)} disabled={loading}
                className="w-full text-center text-xs mt-1 transition-colors"
                style={{ color: 'var(--c-text2)' }}>
                ← Pilih dari akun tersimpan
              </button>
            )}
          </form>
          )}

          <p className="text-center text-xs mt-6 font-mono" style={{ color: 'var(--c-text3)' }}>
            Hubungi administrator jika lupa password
          </p>
        </div>
      </div>
    </div>
  )
}

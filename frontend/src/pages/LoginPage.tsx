import { useState, useRef, useEffect, type MouseEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import toast from 'react-hot-toast'
import { LogIn, Eye, EyeOff, ArrowLeft, Leaf, TreePine, X, UserPlus, ShoppingCart, FileText, Map } from 'lucide-react'
import api from '../utils/api'
import { getLoginHistory, rememberLogin, forgetLogin, clearToken, inisial, waktuRelatif } from '../utils/loginHistory'
import type { Rec } from '../types/data'

import Spinner from '../components/Spinner'
export default function LoginPage() {
  const { login, quickLogin } = useAuth()
  const navigate   = useNavigate()
  // ?ke=/lhp dari halaman depan: kembali ke modul yang diklik. Hanya jalur internal (bukan //host).
  const ke = useSearchParams()[0].get('ke')
  const tujuan = (role?: string) => role === 'industri' ? '/industri' : (ke && /^\/(?![/\\])/.test(ke) ? ke : '/')
  const [form, setForm]       = useState({ username: '', password: '' })
  const [loading, setLoading] = useState(false)
  const [showPw,  setShowPw]  = useState(false)
  const [shake,   setShake]   = useState(false)
  const [riwayat, setRiwayat] = useState<Rec[]>([])
  // Tampilkan daftar akun dulu bila ada riwayat; "akun lain" → form kosong.
  const [pilihAkun, setPilihAkun] = useState(false)
  const [masukAkun, setMasukAkun] = useState<Rec | null>(null)   // username yg sedang login instan
  const pwRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const h = getLoginHistory()
    setRiwayat(h)
    setPilihAkun(h.length > 0)
  }, [])

  // Minta password (token tak ada / sudah tak berlaku)
  const mintaPassword = (u: Rec, pesan?: string) => {
    setForm({ username: u.username, password: '' })
    setPilihAkun(false)
    if (pesan) toast(pesan, { icon: '🔒' })
    setTimeout(() => pwRef.current?.focus(), 50)
  }

  // Klik akun → masuk instan pakai token perangkat; gagal → jatuh ke password.
  const pakaiAkun = async (u: Rec) => {
    if (!u.selector || !u.validator) return mintaPassword(u)
    setMasukAkun(u.username)
    try {
      const { user, remember } = await quickLogin({ selector: u.selector, validator: u.validator })
      rememberLogin(user, remember)
      toast.success(`Selamat datang, ${user?.nama || u.nama}!`)
      navigate(tujuan(user?.role), { replace: true })
    } catch {
      clearToken(u.username)
      setRiwayat(getLoginHistory())
      mintaPassword(u, 'Sesi tersimpan sudah berakhir - masukkan password')
    } finally { setMasukAkun(null) }
  }

  const hapusAkun = async (e: MouseEvent, u: Rec) => {
    e.stopPropagation()
    if (u.selector) {
      try { await api.post('/auth/forget-device', { selector: u.selector }, { silent: true }) } catch {}
    }
    forgetLogin(u.username)
    const sisa = getLoginHistory()
    setRiwayat(sisa)
    if (!sisa.length) setPilihAkun(false)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.username || !form.password) { toast.error('Username dan password wajib diisi'); return }
    setLoading(true)
    try {
      const { user: u, remember } = await login(form.username, form.password)
      rememberLogin(u, remember)       // identitas + token perangkat (BUKAN password)
      toast.success('Selamat datang!')
      navigate(tujuan(u?.role), { replace: true })
    } catch (err) {
      const msg = err.response?.data?.error || 'Login gagal'
      toast.error(msg)
      setShake(true)
      setTimeout(() => setShake(false), 500)
    } finally { setLoading(false) }
  }

  return (
    <div className="st-app">
      {/* Bar judul */}
      <header className="st-judul">
        <img src="/puhh-logo-v4.png" alt="PUHH" />
        <b>PUHH&amp;IN</b>
        <span className="st-sub hidden sm:inline">Penatausahaan Hasil Hutan</span>
        <div style={{ flex: 1 }} />
        <Link to="/" className="ta-alat" title="Kembali ke Beranda"><ArrowLeft size={13} /> <span>Beranda</span></Link>
      </header>

      <div className="st-masuk">
        <div className="st-jendela">
          <div className="bar"><LogIn size={13} style={{ color: 'var(--c-accent2)' }} /> Masuk — PUHH&amp;IN</div>
          <div className="isi">
            {/* Info */}
            <div className="st-info">
              <div className="flex items-center gap-2" style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.04em', opacity: .8 }}>
                <Leaf size={12} /> PT. ITCI KARTIKA UTAMA
              </div>
              <h2>Penatausahaan<br />Hasil Hutan</h2>
              <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {[
                  { icon: TreePine,     t: 'Cruising, LHP & stok kayu bulat' },
                  { icon: ShoppingCart, t: 'Penjualan SKSHHK & stapel meter' },
                  { icon: FileText,     t: 'Laporan LMKB, PSDH/DR & rekap' },
                  { icon: Map,          t: 'Monitoring spasial & pelacakan batang QR' },
                ].map((f, i) => (
                  <li key={i}><span className="ik"><f.icon size={13} /></span>{f.t}</li>
                ))}
              </ul>
            </div>

            {/* Form */}
            <div className="st-form">
              <div style={{ marginBottom: 14 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--c-text)' }}>
                  {pilihAkun ? 'Pilih akun' : 'Selamat datang'}
                </h3>
                <p style={{ fontSize: 12, margin: '2px 0 0', color: 'var(--c-text2)' }}>
                  {pilihAkun ? 'Akun yang pernah masuk di perangkat ini' : 'Masuk ke akun Anda untuk melanjutkan'}
                </p>
              </div>

              {/* Daftar akun tersimpan - klik = masuk instan via token perangkat.
                  Password tidak pernah disimpan; token bisa dicabut lewat tombol ✕. */}
              {pilihAkun ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {riwayat.map(u => (
                    <button key={u.username} type="button" onClick={() => pakaiAkun(u)} disabled={!!masukAkun} className="st-akun">
                      <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0"
                        style={{ background: 'var(--c-accent)', color: '#fff' }}>
                        {inisial(u.nama)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold truncate" style={{ fontSize: 12.5, color: 'var(--c-text)' }}>{u.nama}</div>
                        <div className="truncate" style={{ fontSize: 11, color: 'var(--c-text3)' }}>
                          {u.username}{u.role ? ` · ${u.role}` : ''} · {waktuRelatif(u.last_login)}{u.selector ? '' : ' · perlu password'}
                        </div>
                      </div>
                      {masukAkun === u.username
                        ? <Spinner size={16} />
                        : <span onClick={e => hapusAkun(e, u)} title="Hapus akun & cabut login instan"
                            className="p-1 rounded shrink-0" style={{ color: 'var(--c-text3)' }}>
                            <X size={13} />
                          </span>}
                    </button>
                  ))}
                  <button type="button" onClick={() => { setForm({ username: '', password: '' }); setPilihAkun(false) }}
                    className="st-akun" style={{ borderStyle: 'dashed', color: 'var(--c-text2)', fontSize: 12.5 }}>
                    <UserPlus size={14} /> Masuk dengan akun lain
                  </button>
                </div>
              ) : (
              <form onSubmit={handleSubmit} className="space-y-3"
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
                    <input className="input pr-9"
                      ref={pwRef}
                      type={showPw ? 'text' : 'password'}
                      placeholder="Masukkan password"
                      autoComplete="current-password"
                      value={form.password}
                      onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                      disabled={loading} />
                    <button type="button"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--c-text3)' }}
                      onClick={() => setShowPw(s => !s)}>
                      {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>

                <button type="submit" className="btn btn-primary w-full justify-center" style={{ padding: '7px' }} disabled={loading}>
                  {loading ? <><Spinner size={14} /> Memverifikasi…</> : <><LogIn size={14} /> Masuk ke sistem</>}
                </button>

                {riwayat.length > 0 && (
                  <button type="button" onClick={() => setPilihAkun(true)} disabled={loading}
                    className="w-full text-center" style={{ fontSize: 11.5, color: 'var(--c-text2)' }}>
                    ← Pilih dari akun tersimpan
                  </button>
                )}
              </form>
              )}

              <p style={{ fontSize: 11, marginTop: 14, color: 'var(--c-text3)', textAlign: 'center' }}>
                Hubungi administrator jika lupa password
              </p>
            </div>
          </div>
        </div>
      </div>

      <footer className="st-status">
        <b style={{ color: 'var(--c-text)' }}>Masuk</b>
        <span>Autentikasi aman · password tidak disimpan di perangkat</span>
        <span style={{ marginLeft: 'auto' }}>PUHH&amp;IN &copy; {new Date().getFullYear()}</span>
      </footer>
    </div>
  )
}

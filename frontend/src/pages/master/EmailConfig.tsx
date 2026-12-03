/**
 * Konfigurasi pengiriman email (SMTP).
 */
import { useState, useEffect, type ReactNode } from 'react'
import { RefreshCw, CheckCircle, Upload, Save, Settings, AlertCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../utils/api'
import type { Rec } from '../../types/data'

/** Satu isian berlabel. Di luar komponen supaya input tidak dibuat ulang tiap ketikan. */
function F({ label, children, span2 = false }: { label: string; children: ReactNode; span2?: boolean }) {
  return (
    <div className={span2 ? 'md:col-span-2' : ''}>
      <label className="label">{label}</label>
      {children}
    </div>
  )
}

export function TabEmailConfig() {
  const EMPTY = {
    smtp_host:'', smtp_port:'587', smtp_user:'', smtp_pass:'',
    from_name:'PUHH&IN ITCI', from_email:'', use_tls:true, aktif:true, keterangan:''
  }
  const [form, setForm]     = useState(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [testing, setTesting] = useState(false)
  const [testEmail, setTestEmail] = useState('')
  const [saved, setSaved]     = useState(false)
  const [testMsg, setTestMsg] = useState<Rec | null>(null)

  useEffect(() => {
    api.get('/template/email-config')
      .then(({data}) => {
        if (data && Object.keys(data).length > 0) {
          setForm(f => ({...f, ...data, smtp_pass:''}))
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.put('/template/email-config', form)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {} finally { setSaving(false) }
  }

  const handleTest = async () => {
    if (!testEmail) { toast.error('Masukkan alamat email tujuan test'); return }
    setTesting(true); setTestMsg(null)
    try {
      const {data} = await api.post('/template/email-config/test', { to_email: testEmail }, { silent: true })
      setTestMsg({ ok: true, text: data.pesan })
    } catch(e) {
      setTestMsg({ ok: false, text: e.response?.data?.error || 'Gagal kirim test email' })
    } finally { setTesting(false) }
  }


  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid var(--t-cyan-kuat)' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Konfigurasi server SMTP untuk pengiriman email laporan (LMKB, BAP, Rekap Penjualan).
          Password tidak ditampilkan - kosongkan jika tidak ingin mengubah password.
        </p>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-sm mb-4 flex items-center gap-2" style={{ color:'var(--t-cyan-kuat)' }}>
          <Settings size={14}/> Server SMTP
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <F label="SMTP Host *">
            <input className="input" value={form.smtp_host}
              onChange={e=>setForm(f=>({...f,smtp_host:e.target.value}))}
              placeholder="smtp.gmail.com"/>
          </F>
          <F label="Port *">
            <input className="input" type="number" value={form.smtp_port}
              onChange={e=>setForm(f=>({...f,smtp_port:e.target.value}))}
              placeholder="587"/>
          </F>
          <F label="Username / Email SMTP *">
            <input className="input" value={form.smtp_user}
              onChange={e=>setForm(f=>({...f,smtp_user:e.target.value}))}
              placeholder="email@perusahaan.com"/>
          </F>
          <F label="Password SMTP (kosong = tidak ubah)">
            <input className="input" type="password" value={form.smtp_pass}
              onChange={e=>setForm(f=>({...f,smtp_pass:e.target.value}))}
              placeholder="••••••••"/>
          </F>
          <F label="Nama Pengirim">
            <input className="input" value={form.from_name}
              onChange={e=>setForm(f=>({...f,from_name:e.target.value}))}
              placeholder="PUHH&amp;IN ITCI"/>
          </F>
          <F label="Email Pengirim (From) *">
            <input className="input" value={form.from_email}
              onChange={e=>setForm(f=>({...f,from_email:e.target.value}))}
              placeholder="noreply@perusahaan.com"/>
          </F>
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 cursor-pointer text-sm">
              <input type="checkbox" checked={form.use_tls}
                onChange={e=>setForm(f=>({...f,use_tls:e.target.checked}))}
                className="rounded"/>
              Gunakan TLS/STARTTLS (Port 587)
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-sm">
              <input type="checkbox" checked={form.aktif}
                onChange={e=>setForm(f=>({...f,aktif:e.target.checked}))}
                className="rounded"/>
              Aktif
            </label>
          </div>
          <F label="Keterangan">
            <input className="input" value={form.keterangan}
              onChange={e=>setForm(f=>({...f,keterangan:e.target.value}))}
              placeholder="Opsional…"/>
          </F>
        </div>
        <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop:'1px solid var(--c-border)' }}>
          {saved
            ? <span className="flex items-center gap-1.5 text-sm" style={{ color:'var(--c-success)' }}><CheckCircle size={14}/>Tersimpan</span>
            : <span/>
          }
          <button onClick={handleSave} disabled={saving} className="btn btn-primary flex items-center gap-2">
            {saving ? <><RefreshCw size={14} className="animate-spin"/>Menyimpan…</> : <><Save size={14}/>Simpan Konfigurasi</>}
          </button>
        </div>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-sm mb-3 flex items-center gap-2" style={{ color:'var(--t-cyan-kuat)' }}>
          <Upload size={14}/> Test Kirim Email
        </h4>
        <div className="flex gap-2">
          <input className="input flex-1" value={testEmail}
            onChange={e=>setTestEmail(e.target.value)}
            placeholder="email-tujuan-test@domain.com" type="email"/>
          <button onClick={handleTest} disabled={testing}
            className="btn btn-secondary flex items-center gap-2 whitespace-nowrap">
            {testing ? <><RefreshCw size={13} className="animate-spin"/>Mengirim…</> : <>Kirim Test Email</>}
          </button>
        </div>
        {testMsg && (
          <div className="mt-2 flex items-center gap-2 text-sm"
            style={{ color: testMsg.ok ? 'var(--c-success)' : 'var(--c-danger)' }}>
            {testMsg.ok ? <CheckCircle size={14}/> : <AlertCircle size={14}/>}
            {testMsg.text}
          </div>
        )}
        <p className="text-xs mt-2" style={{ color:'var(--c-text2)' }}>
          Pastikan konfigurasi sudah disimpan sebelum test. Email test tidak memerlukan data laporan.
        </p>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-xs mb-2" style={{ color:'var(--c-text2)' }}>PANDUAN KONFIGURASI SMTP</h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs" style={{ color:'var(--c-text2)' }}>
          <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
            <div className="font-semibold mb-1">Gmail</div>
            <div>Host: smtp.gmail.com</div>
            <div>Port: 587 (TLS)</div>
            <div className="mt-1" style={{ color:'var(--c-warn)' }}>Aktifkan App Password di Google Account</div>
          </div>
          <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
            <div className="font-semibold mb-1">Outlook / Office 365</div>
            <div>Host: smtp.office365.com</div>
            <div>Port: 587 (TLS)</div>
            <div className="mt-1" style={{ color:'var(--c-warn)' }}>Gunakan email & password Office 365</div>
          </div>
          <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
            <div className="font-semibold mb-1">Server Custom</div>
            <div>Host: mail.domain.com</div>
            <div>Port: 465 (SSL) atau 587 (TLS)</div>
            <div className="mt-1" style={{ color:'var(--c-warn)' }}>Tanyakan ke IT/hosting provider</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── TEMPLATE EMAIL (body/subject per jenis laporan) ──────

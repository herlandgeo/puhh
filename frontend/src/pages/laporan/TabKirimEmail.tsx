/**
 * Kirim laporan ke pembeli lewat email (lainnya).
 */
import { useState, useEffect } from 'react'
import { RefreshCw, Send, Settings, AlertCircle, CheckCircle2, X } from 'lucide-react'
import api from '../../utils/api'
import Spinner, { Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth'
import { tahunOptions } from '../../utils/tahun'

import type { Rec } from '../../types/data'
import { usePopupTutup } from '../../hooks/usePopupTutup'
import { tglLokal } from '../../utils/fmt'
const now0 = new Date()
const BULAN_NM2 = ['','Januari','Februari','Maret','April','Mei','Juni',
                   'Juli','Agustus','September','Oktober','November','Desember']
const JENIS_OPTS = [
  { value:'lmkb',            label:'LMKB',              sub:'Laporan Mutasi Kayu Bulat', ext:'xlsx' },
  { value:'rekap-penjualan', label:'Rekap Penjualan',   sub:'Per periode & pembeli',     ext:'xlsx' },
  { value:'bap',             label:'Berita Acara (BAP)',sub:'Pilih No. BA',               ext:'docx' },
  { value:'rekap-skshhk',    label:'Rekap SKSHHK',      sub:'Pilih No. SKSHHK',          ext:'docx' },
]
export function TabKirimEmail() {
  const { hasRole } = useAuth()
  const [emailStatus, setEmailStatus] = useState<boolean | null>(null)
  const [jenis,     setJenis]     = useState('lmkb')
  const [email,     setEmail]     = useState('')
  const [catatan,   setCatatan]   = useState('')
  const [sending,   setSending]   = useState(false)
  const [msg,       setMsg]       = useState<Rec | null>(null)
  const [showCfg,   setShowCfg]   = useState(false)

  const [tahun,     setTahun]     = useState(now0.getFullYear())
  const [bulan,     setBulan]     = useState(now0.getMonth()+1)
  const [tpk,       setTpk]       = useState('TPK-ANT-KM0')
  const [tglDari,   setTglDari]   = useState(`${now0.getFullYear()}-${String(now0.getMonth()+1).padStart(2,'0')}-01`)
  const [tglKe,     setTglKe]     = useState(tglLokal(now0))
  const [pembeli,   setPembeli]   = useState('')
  const [pembeliList,setPembeliList]=useState<string[]>([])
  const [noBA,      setNoBA]      = useState('')
  const [baList,    setBAList]    = useState<Rec[]>([])
  const [noSKSHHK,  setNoSKSHHK] = useState('')
  const [skshhkList,setSkshhkList]=useState<string[]>([])

  const refreshStatus = () =>
    api.get('/laporan/email-status').then(r=>setEmailStatus(r.data.tersedia)).catch(()=>setEmailStatus(false))

  useEffect(() => {
    refreshStatus()
    api.get('/laporan/rekap-penjualan/pembeli').then(r=>setPembeliList(r.data)).catch(()=>{})
    api.get('/laporan/bap').then(r=>setBAList(r.data||[])).catch(()=>{})
    api.get('/penjualan?per_page=100&sort=tanggal_skshhk&dir=desc')
      .then(r=>setSkshhkList([...new Set<string>((r.data.data||[]).map((x: Rec)=>x.no_skshhk))]))
      .catch(()=>{})
  }, [])

  const buildParams = () => {
    if (jenis==='lmkb')            return {tahun,bulan,tpk}
    if (jenis==='rekap-penjualan') return {tgl_dari:tglDari,tgl_ke:tglKe,pembeli:pembeli||undefined}
    if (jenis==='bap')             return {no_ba:noBA}
    if (jenis==='rekap-skshhk')    return {no_skshhk:noSKSHHK}
    return {}
  }

  const handleKirim = async () => {
    if (!email.trim()) { setMsg({ok:false,text:'Email tujuan wajib diisi'}); return }
    setSending(true); setMsg(null)
    try {
      const {data} = await api.post('/laporan/kirim-email', {jenis,email:email.trim(),catatan,...buildParams()})
      setMsg({ok:true,text:data.pesan})
    } catch(e) {
      setMsg({ok:false,text:e.response?.data?.error||'Gagal mengirim email'})
    } finally { setSending(false) }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      {/* Status konfigurasi */}
      {emailStatus===false && (
        <div className="card p-4 flex items-center justify-between gap-3"
          style={{background:'var(--c-danger-bg)',border:'1px solid var(--t-merah-garis)'}}>
          <div className="flex items-center gap-2 text-sm" style={{color:'var(--c-danger)'}}>
            <AlertCircle size={15}/> Konfigurasi email belum diatur. Email tidak dapat dikirim.
          </div>
          {hasRole('admin') && (
            <button onClick={()=>setShowCfg(true)} className="btn btn-sm flex-shrink-0"
              style={{background:'var(--c-danger)',color:'#fff'}}>
              <Settings size={12}/> Konfigurasi
            </button>
          )}
        </div>
      )}
      {emailStatus===true && (
        <div className="flex justify-between items-center card p-3">
          <div className="flex items-center gap-2 text-sm" style={{color:'var(--c-success)'}}>
            <CheckCircle2 size={14}/> Konfigurasi email aktif
          </div>
          {hasRole('admin') && (
            <button onClick={()=>setShowCfg(true)} className="btn btn-secondary btn-sm">
              <Settings size={12}/> Ubah Konfigurasi
            </button>
          )}
        </div>
      )}

      <div className="card p-5 space-y-4">
        <div className="font-display font-bold text-sm uppercase tracking-widest" style={{color:'var(--c-text2)'}}>
          Pilih Jenis Laporan
        </div>
        <div className="grid grid-cols-2 gap-2">
          {JENIS_OPTS.map(opt=>(
            <button key={opt.value} onClick={()=>{setJenis(opt.value);setMsg(null)}}
              className="p-3 rounded-xl text-left transition-all"
              style={{
                background: jenis===opt.value?'var(--c-accent3)':'var(--c-surface2)',
                border:`2px solid ${jenis===opt.value?'var(--c-accent)':'var(--c-border)'}`,
              }}>
              <div className="font-semibold text-sm" style={{color:jenis===opt.value?'var(--c-accent)':'var(--c-text)'}}>{opt.label}</div>
              <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>{opt.sub} · .{opt.ext}</div>
            </button>
          ))}
        </div>

        {/* Parameter */}
        {jenis==='lmkb' && (
          <div className="grid grid-cols-3 gap-3">
            <div><label className="label">Tahun</label>
              <select className="input" value={tahun} onChange={e=>setTahun(+e.target.value)}>
                {tahunOptions().map(y=><option key={y}>{y}</option>)}</select></div>
            <div><label className="label">Bulan</label>
              <select className="input" value={bulan} onChange={e=>setBulan(+e.target.value)}>
                {BULAN_NM2.slice(1).map((n,i)=><option key={i+1} value={i+1}>{n}</option>)}</select></div>
            <div><label className="label">TPK</label>
              <select className="input" value={tpk} onChange={e=>setTpk(e.target.value)}>
                <option>TPK-ANT-KM0</option><option>TPK-HTN-KM88</option></select></div>
          </div>
        )}
        {jenis==='rekap-penjualan' && (
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Dari Tanggal</label>
              <input type="date" className="input" value={tglDari} onChange={e=>setTglDari(e.target.value)}/></div>
            <div><label className="label">Sampai Tanggal</label>
              <input type="date" className="input" value={tglKe} onChange={e=>setTglKe(e.target.value)}/></div>
            <div className="col-span-2"><label className="label">Pembeli <span style={{color:'var(--c-text3)',fontWeight:400}}>(kosong = semua)</span></label>
              <select className="input" value={pembeli} onChange={e=>setPembeli(e.target.value)}>
                <option value="">Semua pembeli</option>
                {pembeliList.map(p=><option key={p} value={p}>{p}</option>)}</select></div>
          </div>
        )}
        {jenis==='bap' && (
          <div><label className="label">No. Berita Acara</label>
            <select className="input font-mono" value={noBA} onChange={e=>setNoBA(e.target.value)}>
              <option value="">— Pilih No. BA —</option>
              {baList.map(b=>(
                <option key={b.no_ba} value={b.no_ba}>{b.no_ba} · {b.pihak_kedua||'-'} · {b.tanggal_ba?.slice(0,10)||''}</option>
              ))}</select></div>
        )}
        {jenis==='rekap-skshhk' && (
          <div className="space-y-2">
            <label className="label">No. SKSHHK</label>
            <select className="input font-mono" value={noSKSHHK} onChange={e=>setNoSKSHHK(e.target.value)}>
              <option value="">— Pilih dari daftar —</option>
              {skshhkList.map(s=><option key={s} value={s}>{s}</option>)}
            </select>
            <input className="input font-mono text-sm" placeholder="atau ketik langsung…"
              value={noSKSHHK} onChange={e=>setNoSKSHHK(e.target.value.toUpperCase())}/>
          </div>
        )}

        <div><label className="label">Email Tujuan *</label>
          <input type="email" className="input" placeholder="penerima@email.com"
            value={email} onChange={e=>setEmail(e.target.value)}/></div>

        <div><label className="label">Catatan <span style={{color:'var(--c-text3)',fontWeight:400}}>(opsional)</span></label>
          <textarea className="input resize-none" rows={2} placeholder="Pesan tambahan dalam email…"
            value={catatan} onChange={e=>setCatatan(e.target.value)}/></div>

        {msg && (
          <div className="px-3 py-2.5 rounded-xl text-sm flex items-start gap-2"
            style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                    color:msg.ok?'var(--c-success)':'var(--c-danger)',
                    border:`1px solid ${msg.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}`}}>
            {msg.ok?<CheckCircle2 size={14} className="flex-shrink-0 mt-0.5"/>:<AlertCircle size={14} className="flex-shrink-0 mt-0.5"/>}
            {msg.text}
          </div>
        )}

        <button onClick={handleKirim} disabled={sending||emailStatus===false||!email.trim()} className="btn btn-primary w-full">
          {sending?<><RefreshCw size={14} className="animate-spin"/> Mengirim…</>:<><Send size={14}/> Kirim Laporan via Email</>}
        </button>
      </div>

      {showCfg && <EmailConfigModal onClose={()=>{setShowCfg(false);refreshStatus()}}/>}
    </div>
  )
}
function EmailConfigModal({ onClose }: { onClose: () => void }) {
  usePopupTutup(onClose)
  const [cfg,setCfg]=useState({smtp_host:'',smtp_port:587,smtp_user:'',smtp_pass:'',from_name:'PUHH ITCI',from_email:'',use_tls:true,aktif:true,keterangan:''})
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [testing,setTesting]=useState(false)
  const [testEmail,setTestEmail]=useState('')
  const [msg,setMsg]=useState<Rec | null>(null)

  useEffect(()=>{
    api.get('/penjualan/email-config')
      .then(r=>{if(r.data?.smtp_host)setCfg(c=>({...c,...r.data,smtp_pass:''}))})
      .catch(()=>{}).finally(()=>setLoading(false))
  },[])

  const handleSave=async()=>{
    if(!cfg.smtp_host||!cfg.smtp_user||!cfg.from_email){
      setMsg({ok:false,text:'SMTP Host, Username, dan Email Pengirim wajib diisi'});return
    }
    setSaving(true);setMsg(null)
    try{
      const payload: Rec={...cfg};if(!payload.smtp_pass)delete payload.smtp_pass
      await api.put('/penjualan/email-config',payload)
      setMsg({ok:true,text:'Konfigurasi disimpan'})
    }catch(e){setMsg({ok:false,text:e.response?.data?.error||'Gagal simpan'})}
    finally{setSaving(false)}
  }
  const handleTest=async()=>{
    if(!testEmail.trim())return;setTesting(true);setMsg(null)
    try{
      const{data}=await api.post('/penjualan/email-test',{email:testEmail.trim()})
      setMsg({ok:data.ok,text:data.ok?`Test berhasil dikirim ke ${testEmail}`:data.error})
    }catch(e){setMsg({ok:false,text:e.response?.data?.error||'Gagal test'})}
    finally{setTesting(false)}
  }

  return(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(4px)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Settings size={16} style={{color:'var(--c-accent)'}}/>
            <span className="font-display font-bold" style={{color:'var(--c-text)'}}>Konfigurasi Email SMTP</span>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading?<div className="text-center py-8"><Spinner size={20}/></div>:(<>
            {/* Quick-fill preset */}
            <div>
              <div className="text-xs font-semibold mb-1.5 uppercase tracking-wide" style={{color:'var(--c-text2)'}}>
                Preset Provider
              </div>
              <div className="flex gap-2 flex-wrap">
                {[
                  {label:'Gmail',    host:'smtp.gmail.com',      port:587, tls:true,  hint:'Gunakan App Password (bukan password biasa)'},
                  {label:'Outlook',  host:'smtp.office365.com',  port:587, tls:true,  hint:'Login dengan email & password Outlook'},
                  {label:'Yahoo',    host:'smtp.mail.yahoo.com', port:587, tls:true,  hint:'Gunakan App Password Yahoo'},
                ].map(p=>(
                  <button key={p.label} type="button"
                    onClick={()=>setCfg(c=>({...c,smtp_host:p.host,smtp_port:p.port,use_tls:p.tls}))}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
                    style={{
                      background: cfg.smtp_host===p.host ? 'var(--c-accent3)' : 'var(--c-surface2)',
                      border: `1px solid ${cfg.smtp_host===p.host ? 'var(--c-accent)' : 'var(--c-border)'}`,
                      color: cfg.smtp_host===p.host ? 'var(--c-accent)' : 'var(--c-text2)',
                    }}>
                    {p.label}
                  </button>
                ))}
              </div>
              {cfg.smtp_host==='smtp.gmail.com' && (
                <div className="text-xs mt-1.5 px-2 py-1.5 rounded-lg" style={{background:'var(--c-accent3)',color:'var(--c-accent)'}}>
                  Gmail: wajib gunakan <b>App Password</b>, bukan password biasa.
                  Aktifkan di <b>myaccount.google.com → Keamanan → App Password</b>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="SMTP Host (server, bukan email) *">
                <input className="input font-mono text-sm" placeholder="smtp.gmail.com"
                  value={cfg.smtp_host}
                  onChange={e=>setCfg(c=>({...c,smtp_host:e.target.value.trim()}))}/>
                {cfg.smtp_host.includes('@') && (
                  <div className="text-xs mt-1" style={{color:'var(--c-danger)'}}>
                    ⚠ Ini terlihat seperti email, bukan server SMTP. Gunakan tombol preset di atas.
                  </div>
                )}
              </Field>
              <Field label="Port">
                <input type="number" className="input font-mono text-sm"
                  value={cfg.smtp_port} onChange={e=>setCfg(c=>({...c,smtp_port:+e.target.value}))}/>
              </Field>
            </div>
            <Field label="Username (alamat email lengkap) *">
              <input type="email" className="input text-sm" placeholder="nama@gmail.com"
                value={cfg.smtp_user} onChange={e=>setCfg(c=>({...c,smtp_user:e.target.value}))}/>
            </Field>
            <Field label="Password / App Password *">
              <input type="password" className="input text-sm" placeholder="Kosongkan jika tidak diubah"
                value={cfg.smtp_pass} onChange={e=>setCfg(c=>({...c,smtp_pass:e.target.value}))}
                autoComplete="new-password"/>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Nama Pengirim">
                <input className="input text-sm" value={cfg.from_name} onChange={e=>setCfg(c=>({...c,from_name:e.target.value}))}/>
              </Field>
              <Field label="Email Pengirim *">
                <input type="email" className="input text-sm" value={cfg.from_email} onChange={e=>setCfg(c=>({...c,from_email:e.target.value}))}/>
              </Field>
            </div>
            <div className="flex gap-4 text-sm" style={{color:'var(--c-text)'}}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cfg.use_tls} onChange={e=>setCfg(c=>({...c,use_tls:e.target.checked}))}/>
                Gunakan STARTTLS (port 587)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={cfg.aktif} onChange={e=>setCfg(c=>({...c,aktif:e.target.checked}))}/>
                Aktif
              </label>
            </div>
            <Field label="Keterangan">
              <input className="input text-sm" value={cfg.keterangan||''} onChange={e=>setCfg(c=>({...c,keterangan:e.target.value}))}/>
            </Field>
            <div className="rounded-xl p-3 space-y-2" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
              <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Test Kirim Email</div>
              <div className="flex gap-2">
                <input type="email" className="input text-sm flex-1" placeholder="Email tujuan test"
                  value={testEmail} onChange={e=>setTestEmail(e.target.value)}/>
                <button onClick={handleTest} disabled={testing||!testEmail.trim()} className="btn btn-secondary btn-sm flex-shrink-0">
                  {testing?<Spinner size={13}/>:<><Send size={13}/> Test</>}
                </button>
              </div>
            </div>
            {msg&&(
              <div className="px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                        color:msg.ok?'var(--c-success)':'var(--c-danger)',
                        border:`1px solid ${msg.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}`}}>
                {msg.ok?<CheckCircle2 size={14}/>:<AlertCircle size={14}/>} {msg.text}
              </div>
            )}
          </>)}
        </div>
        <div className="flex justify-between px-5 py-3 flex-shrink-0"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">Tutup</button>
          <button onClick={handleSave} disabled={saving||loading} className="btn btn-primary btn-sm">
            {saving?<><Spinner size={13}/> Menyimpan…</>:'Simpan Konfigurasi'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════
// TAB SIPASHUT
// ════════════════════════════════════════════════════════

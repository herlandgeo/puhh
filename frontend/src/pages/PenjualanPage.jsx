/**
 * PenjualanPage.jsx - Transaksi Penjualan Kayu Bulat
 * Terintegrasi dengan m_customer (no kontrak, PO)
 */
import React, { useEffect, useState, useCallback, useRef } from 'react'
import {
  Search, Plus, Download, RefreshCw, Eye, Trash2,
  CheckCircle2, XCircle, ChevronLeft, ChevronRight, X,
  ShoppingCart, BarChart2, FileText, ArrowRight, Package, Upload,
  Mail, Send, Settings, AlertCircle, Layers, Edit2, Save, FileSpreadsheet, History, Scissors
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import HistoryModal from '../components/HistoryModal'
import TombolPratinjau from '../components/TombolPratinjau'

// ── Format ──────────────────────────────────────────────
const fmtV  = n => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
const fmtN  = (n,d=0) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})
const fmtTgl = s => { if(!s)return'-'; try{const d=new Date(s);return`${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}`}catch{return s} }

// ── Toast helper ────────────────────────────────────────
function useToast() {
  const [msg, setMsg] = useState(null)
  const show = (text, type='success') => { setMsg({text,type}); setTimeout(()=>setMsg(null),4000) }
  const Toast = () => msg ? (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl font-semibold text-sm shadow-xl"
      style={{background:msg.type==='success'?'var(--c-success)':'var(--c-danger)',color:'#fff'}}>
      {msg.type==='success'?'✓':'✗'} {msg.text}
    </div>
  ) : null
  return { show, Toast }
}

// ── Modal Kirim Email ─────────────────────────────────────
function KirimEmailModal({ no_skshhk, defaultEmail='', onClose }) {
  const [email,   setEmail]   = useState(defaultEmail)
  const [catatan, setCatatan] = useState('')
  const [loading, setLoading] = useState(false)
  const [msg,     setMsg]     = useState(null) // {ok, text}

  const handleKirim = async () => {
    if (!email.trim()) return
    setLoading(true); setMsg(null)
    try {
      const {data} = await api.post('/penjualan/kirim-email', {
        no_skshhk, email: email.trim(), catatan
      })
      setMsg({ok:true, text: data.pesan})
    } catch(e) {
      setMsg({ok:false, text: e.response?.data?.error || 'Gagal mengirim email'})
    } finally { setLoading(false) }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(4px)'}}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Mail size={16} style={{color:'var(--c-accent)'}}/>
            <span className="font-display font-bold" style={{color:'var(--c-text)'}}>Kirim Laporan via Email</span>
          </div>
          <button onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="text-xs px-3 py-2 rounded-lg font-mono font-bold"
            style={{background:'var(--c-accent3)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)'}}>
            {no_skshhk}
          </div>
          <div>
            <label className="label">Email Tujuan *</label>
            <input type="email" className="input" placeholder="contoh@email.com"
              value={email} onChange={e=>setEmail(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&handleKirim()}/>
          </div>
          <div>
            <label className="label">Catatan <span style={{color:'var(--c-text3)',fontWeight:400}}>(opsional)</span></label>
            <textarea className="input resize-none" rows={3}
              placeholder="Catatan tambahan dalam email…"
              value={catatan} onChange={e=>setCatatan(e.target.value)}/>
          </div>
          {msg && (
            <div className={`px-3 py-2.5 rounded-xl text-sm flex items-start gap-2 ${msg.ok?'':'font-medium'}`}
              style={{
                background: msg.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                color:      msg.ok ? 'var(--c-success)'    : 'var(--c-danger)',
                border:     `1px solid ${msg.ok ? '#86efac' : '#fca5a5'}`,
              }}>
              {msg.ok ? <CheckCircle2 size={15} className="flex-shrink-0 mt-0.5"/> : <AlertCircle size={15} className="flex-shrink-0 mt-0.5"/>}
              {msg.text}
            </div>
          )}
        </div>
        <div className="flex justify-between px-5 py-3"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">
            {msg?.ok ? 'Tutup' : 'Batal'}
          </button>
          {!msg?.ok && (
            <button onClick={handleKirim} disabled={loading||!email.trim()} className="btn btn-primary btn-sm">
              {loading ? <><RefreshCw size={13} className="animate-spin"/> Mengirim…</> : <><Send size={13}/> Kirim Email</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Modal Konfigurasi Email (superadmin) ──────────────────
function EmailConfigModal({ onClose }) {
  const [cfg,     setCfg]     = useState({smtp_host:'',smtp_port:587,smtp_user:'',smtp_pass:'',from_name:'PUHH ITCI',from_email:'',use_tls:true,aktif:true,keterangan:''})
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [testing, setTesting] = useState(false)
  const [testEmail,setTestEmail]= useState('')
  const [msg,     setMsg]     = useState(null)

  useEffect(() => {
    api.get('/penjualan/email-config')
      .then(r => { if(r.data?.smtp_host) setCfg(c=>({...c,...r.data,smtp_pass:''})) })
      .catch(()=>{}).finally(()=>setLoading(false))
  }, [])

  const handleSave = async () => {
    if (!cfg.smtp_host || !cfg.smtp_user || !cfg.from_email) {
      setMsg({ok:false, text:'SMTP Host, Username, dan Email Pengirim wajib diisi'}); return
    }
    setSaving(true); setMsg(null)
    try {
      // Jangan kirim smtp_pass jika kosong (tidak diubah)
      const payload = {...cfg}
      if (!payload.smtp_pass) delete payload.smtp_pass
      await api.put('/penjualan/email-config', payload)
      setMsg({ok:true, text:'Konfigurasi disimpan'})
    } catch(e) {
      setMsg({ok:false, text: e.response?.data?.error||'Gagal simpan'})
    } finally { setSaving(false) }
  }

  const handleTest = async () => {
    if (!testEmail.trim()) return
    setTesting(true); setMsg(null)
    try {
      const {data} = await api.post('/penjualan/email-test', {email: testEmail.trim()})
      setMsg({ok: data.ok, text: data.ok ? `Test berhasil dikirim ke ${testEmail}` : data.error})
    } catch(e) {
      setMsg({ok:false, text: e.response?.data?.error||'Gagal test'})
    } finally { setTesting(false) }
  }

  const F = ({label, children}) => (
    <div><label className="label">{label}</label>{children}</div>
  )

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)',backdropFilter:'blur(4px)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Settings size={16} style={{color:'var(--c-accent)'}}/>
            <span className="font-display font-bold" style={{color:'var(--c-text)'}}>Konfigurasi Email SMTP</span>
          </div>
          <button onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading ? (
            <div className="text-center py-8"><RefreshCw size={20} className="animate-spin mx-auto" style={{color:'var(--c-text3)'}}/></div>
          ) : (
            <>
              {/* Preset provider */}
              <div>
                <div className="text-xs font-semibold mb-1.5 uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Preset Provider</div>
                <div className="flex gap-2">
                  {[{label:'Gmail',host:'smtp.gmail.com',port:587},{label:'Outlook',host:'smtp.office365.com',port:587},{label:'Yahoo',host:'smtp.mail.yahoo.com',port:587}].map(p=>(
                    <button key={p.label} type="button"
                      onClick={()=>setCfg(c=>({...c,smtp_host:p.host,smtp_port:p.port,use_tls:true}))}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                      style={{background:cfg.smtp_host===p.host?'var(--c-accent3)':'var(--c-surface2)',
                              border:`1px solid ${cfg.smtp_host===p.host?'var(--c-accent)':'var(--c-border)'}`,
                              color:cfg.smtp_host===p.host?'var(--c-accent)':'var(--c-text2)'}}>
                      {p.label}
                    </button>
                  ))}
                </div>
                {cfg.smtp_host==='smtp.gmail.com'&&(
                  <div className="text-xs mt-1.5 px-2 py-1 rounded-lg" style={{background:'var(--c-accent3)',color:'var(--c-accent)'}}>
                    Gmail: gunakan <b>App Password</b> (myaccount.google.com → Keamanan → App Password)
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <F label="SMTP Host (server, bukan email) *">
                  <input className="input font-mono text-sm" placeholder="smtp.gmail.com"
                    value={cfg.smtp_host} onChange={e=>setCfg(c=>({...c,smtp_host:e.target.value.trim()}))}/>
                  {cfg.smtp_host.includes('@')&&(
                    <div className="text-xs mt-1" style={{color:'var(--c-danger)'}}>⚠ Ini email, bukan server SMTP</div>
                  )}
                </F>
                <F label="Port">
                  <input type="number" className="input font-mono text-sm"
                    value={cfg.smtp_port} onChange={e=>setCfg(c=>({...c,smtp_port:+e.target.value}))}/>
                </F>
              </div>
              <F label="Username (alamat email lengkap) *">
                <input type="email" className="input text-sm" placeholder="nama@gmail.com"
                  value={cfg.smtp_user} onChange={e=>setCfg(c=>({...c,smtp_user:e.target.value}))}/>
              </F>
              <F label="Password / App Password *">
                <input type="password" className="input text-sm" placeholder="Kosongkan jika tidak diubah"
                  value={cfg.smtp_pass} onChange={e=>setCfg(c=>({...c,smtp_pass:e.target.value}))}
                  autoComplete="new-password"/>
              </F>
              <div className="grid grid-cols-2 gap-3">
                <F label="Nama Pengirim">
                  <input className="input text-sm" value={cfg.from_name} onChange={e=>setCfg(c=>({...c,from_name:e.target.value}))}/>
                </F>
                <F label="Email Pengirim *">
                  <input type="email" className="input text-sm" value={cfg.from_email} onChange={e=>setCfg(c=>({...c,from_email:e.target.value}))}/>
                </F>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-sm" style={{color:'var(--c-text)'}}>
                  <input type="checkbox" checked={cfg.use_tls} onChange={e=>setCfg(c=>({...c,use_tls:e.target.checked}))}/>
                  Gunakan STARTTLS (port 587)
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-sm" style={{color:'var(--c-text)'}}>
                  <input type="checkbox" checked={cfg.aktif} onChange={e=>setCfg(c=>({...c,aktif:e.target.checked}))}/>
                  Aktif
                </label>
              </div>
              <F label="Keterangan">
                <input className="input text-sm" value={cfg.keterangan||''} onChange={e=>setCfg(c=>({...c,keterangan:e.target.value}))}/>
              </F>
              {/* Test kirim */}
              <div className="rounded-xl p-3 space-y-2" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
                <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Test Kirim Email</div>
                <div className="flex gap-2">
                  <input type="email" className="input text-sm flex-1" placeholder="Email tujuan test"
                    value={testEmail} onChange={e=>setTestEmail(e.target.value)}/>
                  <button onClick={handleTest} disabled={testing||!testEmail.trim()} className="btn btn-secondary btn-sm flex-shrink-0">
                    {testing ? <RefreshCw size={13} className="animate-spin"/> : <><Send size={13}/> Test</>}
                  </button>
                </div>
              </div>
              {msg && (
                <div className="px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                  style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                          color:msg.ok?'var(--c-success)':'var(--c-danger)',
                          border:`1px solid ${msg.ok?'#86efac':'#fca5a5'}`}}>
                  {msg.ok ? <CheckCircle2 size={14}/> : <AlertCircle size={14}/>} {msg.text}
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex justify-between px-5 py-3 flex-shrink-0"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <button onClick={onClose} className="btn btn-secondary btn-sm">Tutup</button>
          <button onClick={handleSave} disabled={saving||loading} className="btn btn-primary btn-sm">
            {saving ? <><RefreshCw size={13} className="animate-spin"/> Menyimpan…</> : 'Simpan Konfigurasi'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── SKSHHK Detail Modal ──────────────────────────────────
function SKSHHKDetailModal({ no_skshhk, onClose }) {
  const [data, setData]         = useState(null)
  const [loading, setLoading]   = useState(true)
  const [showEmail, setShowEmail] = useState(false)
  useEffect(() => {
    api.get(`/penjualan/skshhk/${encodeURIComponent(no_skshhk)}`)
      .then(r=>setData(r.data)).catch(()=>{}).finally(()=>setLoading(false))
  }, [no_skshhk])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)',backdropFilter:'blur(6px)'}}>
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>Detail SKSHHK</h2>
            <p className="font-mono text-xs mt-0.5" style={{color:'var(--c-accent)'}}>{no_skshhk}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="text-center py-12"><RefreshCw size={22} className="animate-spin mx-auto" style={{color:'var(--c-text3)'}}/></div>
          ) : !data ? (
            <div className="text-center py-12 text-sm" style={{color:'var(--c-text2)'}}>Data tidak ditemukan</div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 mb-5">
                {[
                  ['Pembeli',    data.pembeli],
                  ['Tanggal',    fmtTgl(data.tanggal)],
                  ['No. DKB',    data.no_dkb||'-'],
                  ['Total',      `${fmtN(data.total_batang)} batang · ${fmtV(data.total_volume)} m³`],
                ].map(([l,v])=>(
                  <div key={l} className="card p-3">
                    <div className="text-xs" style={{color:'var(--c-text2)'}}>{l}</div>
                    <div className="font-semibold text-sm mt-0.5" style={{color:'var(--c-text)'}}>{v}</div>
                  </div>
                ))}
              </div>
              {/* Volume highlight */}
              <div className="card p-3 mb-4" style={{background:'var(--c-accent3)',border:'1px solid var(--c-accent2)'}}>
                <div className="text-xs font-bold uppercase tracking-wide mb-1" style={{color:'var(--c-accent)'}}>Total Volume</div>
                <div className="font-bold font-mono" style={{fontSize:'1.8rem',color:'var(--c-accent)'}}>{fmtV(data.total_volume)}</div>
                <div className="text-xs" style={{color:'var(--c-text3)'}}>m³</div>
              </div>
              <div className="card overflow-hidden">
                <table className="tbl">
                  <thead>
                    <tr><th>#</th><th>ID Batang</th><th>Jenis</th><th className="num">Volume M3</th><th>Blok</th></tr>
                  </thead>
                  <tbody>
                    {data.batang?.map((b,i)=>(
                      <tr key={b.id_kayu}>
                        <td className="text-xs" style={{color:'var(--c-text3)'}}>{i+1}</td>
                        <td className="font-mono font-bold text-xs" style={{color:'var(--c-accent)'}}>{b.id_kayu}</td>
                        <td className="text-sm">{b.jenis}</td>
                        <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(b.volume_m3)}</td>
                        <td className="text-xs font-mono" style={{color:'var(--c-text2)'}}>
                          {(b.kode_blok||'')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <div className="flex justify-between px-6 py-4 flex-shrink-0" style={{borderTop:'1px solid var(--c-border)'}}>
          <button onClick={onClose} className="btn btn-secondary">Tutup</button>
          {data && (
            <div className="flex gap-2">
              <button onClick={()=>setShowEmail(true)}
                className="btn btn-secondary btn-sm">
                <Mail size={13}/> Kirim Email
              </button>
              <button onClick={()=>window.open(`/api/laporan/rekap-skshhk/${encodeURIComponent(no_skshhk)}/download`,'_blank')}
                className="btn btn-primary btn-sm">
                <Download size={13}/> Download .docx
              </button>
            </div>
          )}
        </div>
      </div>
      {showEmail && (
        <KirimEmailModal
          no_skshhk={no_skshhk}
          defaultEmail={data?.pembeli_email || ''}
          onClose={()=>setShowEmail(false)}
        />
      )}
    </div>
  )
}

// ── Input SKSHHK Modal ───────────────────────────────────
// ── PO Select - dropdown PO berdasarkan customer terpilih ─
function POSelect({ customer, value, onChange }) {
  const [manual, setManual] = useState(false)

  // Kumpulkan semua opsi PO dari customer
  const options = []
  if (customer) {
    if (customer.no_kontrak) options.push(customer.no_kontrak)
    if (customer.no_po && customer.no_po !== customer.no_kontrak) options.push(customer.no_po)
    ;(customer.po_list || []).forEach(p => {
      if (p.no && !options.includes(p.no)) options.push(p.no)
    })
  }

  // Jika tidak ada opsi, tampilkan input biasa
  if (!customer || options.length === 0) {
    return (
      <input className="input font-mono" placeholder="Isi manual jika ada"
        value={value} onChange={e=>onChange(e.target.value)}/>
    )
  }

  if (manual) {
    return (
      <div className="flex gap-2">
        <input className="input font-mono flex-1" placeholder="Ketik No. PO…"
          value={value} onChange={e=>onChange(e.target.value)} autoFocus/>
        <button type="button" className="btn btn-secondary btn-sm px-3 flex-shrink-0"
          onClick={()=>setManual(false)}>
          ↩ Pilih list
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <select className="input font-mono"
        value={options.includes(value) ? value : ''}
        onChange={e => {
          if (e.target.value === '__manual__') { setManual(true); onChange('') }
          else onChange(e.target.value)
        }}>
        <option value="">- Pilih No. PO / Perjanjian -</option>
        {options.map(op => (
          <option key={op} value={op}>{op}</option>
        ))}
        <option value="__manual__">✏ Ketik manual…</option>
      </select>
      {value && !options.includes(value) && (
        <div className="text-xs px-1" style={{color:'var(--c-text3)'}}>
          Input manual: <span className="font-mono font-semibold" style={{color:'var(--c-text)'}}>{value}</span>
        </div>
      )}
    </div>
  )
}

function InputSKSHHKModal({ onClose, onSaved, initialIds='', initialExtra=null }) {
  const KENDARAAN = ['TRUCK','TRUCK FUSO','LOGGING']
  const [step,     setStep]     = useState(1)
  const [header,   setHeader]   = useState({
    no_skshhk:'', no_dkb:'',
    tanggal_skshhk: new Date().toISOString().slice(0,10),
    pembeli: initialExtra?.pembeli || '',
    tujuan_skshhk: initialExtra?.tujuan || '',
    alat_angkut: initialExtra?.alat_angkut || '',
    jenis_kendaraan: initialExtra?.jenis_kendaraan || '',
    po_perjanjian:'',
    id_customer: null,
  })
  const [customers, setCustomers] = useState([])
  const [batangInput, setBatangInput] = useState(initialIds)
  const [checked,    setChecked]    = useState([])
  const [checking,   setChecking]   = useState(false)
  const [saving,     setSaving]     = useState(false)
  const [errMsg,     setErrMsg]     = useState('')
  const { show: toast } = useToast()

  useEffect(() => {
    api.get('/customer/dropdown').then(r=>setCustomers(r.data)).catch(()=>{})
  }, [])

  const selectedCust = customers.find(c=>c.value===header.id_customer)

  const handleCust = (id) => {
    const c = customers.find(x=>x.value===+id)
    if (c) {
      setHeader(h=>({...h, id_customer:+id, pembeli:c.label,
        tujuan_skshhk:c.label,
        po_perjanjian: h.po_perjanjian || c.no_po || '',
      }))
    } else {
      setHeader(h=>({...h, id_customer:null, pembeli:'', tujuan_skshhk:''}))
    }
  }

  const handleCek = async () => {
    const ids = batangInput.split(/[\n,\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
    if (!ids.length) { setErrMsg('Masukkan minimal 1 ID kayu'); return }
    setChecking(true); setErrMsg('')
    try {
      const results = await Promise.all(ids.map(id =>
        api.get(`/penjualan/cek-stok/${encodeURIComponent(id)}`, {silent:true})
          .then(r => ({...r.data, id_kayu:id}))
          .catch(e => ({
            id_kayu:id, tersedia:false,
            status: e.response?.status===404?'TIDAK_ADA':'ERROR',
            pesan:  e.response?.data?.pesan||'ID tidak ditemukan',
            potongan_aktif: e.response?.data?.potongan_aktif||null,
          }))
      ))
      setChecked(results); setStep(2)
    } finally { setChecking(false) }
  }

  const handleGantiPotongan = (dibuckingId, potongan) => {
    const lines = batangInput.split(/[\n,\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
    const newLines = lines.flatMap(id =>
      id === dibuckingId.toUpperCase() ? potongan.map(p=>p.id) : [id]
    )
    setBatangInput(newLines.join('\n'))
    setChecked([])
    setStep(1)
  }

  const handleSimpan = async () => {
    // Auto-expand DIBUCKING batang ke potongan aktifnya
    const batangList = checked.flatMap(r => {
      if (r.tersedia) return [{id_kayu: r.id_kayu}]
      if (r.status === 'DIBUCKING' && r.potongan_aktif?.length > 0)
        return r.potongan_aktif.map(p => ({id_kayu: p.id}))
      return []
    })
    if (!batangList.length) { setErrMsg('Tidak ada batang yang tersedia'); return }
    if (!header.no_skshhk) { setErrMsg('No. SKSHHK wajib diisi'); return }
    if (!header.pembeli)   { setErrMsg('Pembeli wajib diisi'); return }
    setSaving(true); setErrMsg('')
    try {
      const {data} = await api.post('/penjualan', {
        ...header,
        tujuan_skshhk: header.tujuan_skshhk || header.pembeli,
        batang: batangList,
      })
      if (data.errors > 0) {
        const detail = (data.error_detail || []).map(e => `${e.id_kayu}: ${e.error}`).join('\n')
        setErrMsg(`${data.inserted} berhasil, ${data.errors} gagal:\n${detail}`)
        if (data.inserted > 0) {
          onSaved(`${data.inserted} batang dijual - SKSHHK: ${header.no_skshhk} (${data.errors} gagal)`)
          onClose()
        }
        return
      }
      onSaved(`${data.inserted} batang berhasil dijual - SKSHHK: ${header.no_skshhk}`)
      onClose()
    } catch(e) {
      const errData = e.response?.data
      if (errData?.error_detail?.length) {
        const detail = errData.error_detail.map(x => `${x.id_kayu}: ${x.error}`).join('\n')
        setErrMsg(`Semua gagal tersimpan:\n${detail}`)
      } else {
        setErrMsg(errData?.error || 'Gagal simpan')
      }
    } finally { setSaving(false) }
  }

  const tersedia = checked.filter(r => r.tersedia || (r.status === 'DIBUCKING' && r.potongan_aktif?.length > 0))
  const totalVol = checked.reduce((a,r) => {
    if (r.tersedia) return a + Number(r.batang?.volume_m3 || 0)
    if (r.status === 'DIBUCKING' && r.potongan_aktif?.length)
      return a + r.potongan_aktif.reduce((s,p) => s + Number(p.vol || 0), 0)
    return a
  }, 0)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)',backdropFilter:'blur(6px)'}}>
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>Input Penjualan - SKSHHK</h2>
            <div className="flex items-center gap-2 mt-1">
              {['Header SKSHHK','Cek & Konfirmasi'].map((s,i)=>(
                <div key={i} className="flex items-center gap-1.5 text-xs">
                  <div className="w-5 h-5 rounded-full flex items-center justify-center font-bold"
                    style={{background:step===i+1?'var(--c-accent)':'var(--c-border)',
                            color:step===i+1?'#fff':'var(--c-text3)'}}>
                    {step>i+1?'✓':i+1}
                  </div>
                  <span style={{color:step===i+1?'var(--c-accent)':'var(--c-text3)'}}>{s}</span>
                  {i===0&&<ArrowRight size={12} style={{color:'var(--c-text3)'}}/>}
                </div>
              ))}
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errMsg && (
            <div className="rounded-xl p-3 text-sm font-semibold" style={{background:'var(--c-danger-bg)',color:'var(--c-danger)',border:'1px solid #fca5a5'}}>
              ✗ {errMsg}
            </div>
          )}

          {/* ── Step 1: Header ── */}
          {step===1 && (
            <div className="space-y-4">
              {/* Customer */}
              <div>
                <label className="label">Customer / Pembeli *</label>
                <select className="input" value={header.id_customer||''} onChange={e=>handleCust(e.target.value)}>
                  <option value="">- Pilih customer -</option>
                  {customers.map(c=>(
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              {/* Info customer terpilih */}
              {selectedCust && (
                <div className="rounded-xl p-3 text-xs space-y-1" style={{background:'var(--c-accent3)',border:'1px solid var(--c-accent2)'}}>
                  {selectedCust.no_kontrak&&<div><span style={{color:'var(--c-text2)'}}>Kontrak: </span><span className="font-mono font-bold">{selectedCust.no_kontrak}</span></div>}
                  {selectedCust.no_po&&<div><span style={{color:'var(--c-text2)'}}>PO: </span><span className="font-mono font-bold">{selectedCust.no_po}</span></div>}
                  {selectedCust.no_iui&&<div><span style={{color:'var(--c-text2)'}}>IUI: </span><span className="font-mono">{selectedCust.no_iui}</span></div>}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">No. SKSHHK *</label>
                  <input className="input font-mono" placeholder="KB.C.XXXXXXX"
                    value={header.no_skshhk} onChange={e=>setHeader(h=>({...h,no_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">No. DKB</label>
                  <input className="input font-mono" value={header.no_dkb} onChange={e=>setHeader(h=>({...h,no_dkb:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Tanggal SKSHHK *</label>
                  <input type="date" className="input" value={header.tanggal_skshhk} onChange={e=>setHeader(h=>({...h,tanggal_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">No. PO / Perjanjian</label>
                  <POSelect
                    customer={customers.find(c=>c.value===header.id_customer)}
                    value={header.po_perjanjian}
                    onChange={v=>setHeader(h=>({...h,po_perjanjian:v}))}
                  />
                </div>
                <div className="col-span-2">
                  <label className="label">Tujuan SKSHHK</label>
                  <input className="input" value={header.tujuan_skshhk} onChange={e=>setHeader(h=>({...h,tujuan_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label">Identitas Alat Angkut</label>
                  <input className="input" value={header.alat_angkut}
                    onChange={e=>setHeader(h=>({...h,alat_angkut:e.target.value.toUpperCase()}))}
                    placeholder="No. polisi / nama alat angkut"/>
                </div>
                <div>
                  <label className="label">Jenis Kendaraan</label>
                  <div className="flex gap-2">
                    {KENDARAAN.map(k=>(
                      <button key={k} type="button"
                        onClick={()=>setHeader(h=>({...h,jenis_kendaraan: h.jenis_kendaraan===k?'':k}))}
                        className="btn btn-sm flex-1"
                        style={header.jenis_kendaraan===k
                          ? {background:'var(--c-accent)',color:'#fff',border:'1px solid var(--c-accent)'}
                          : {background:'var(--c-surface2)',color:'var(--c-text2)',border:'1px solid var(--c-border)'}}>
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <label className="label">ID Batang - satu per baris atau pisah spasi/koma</label>
                <textarea className="input font-mono text-xs h-28 resize-none"
                  placeholder={'K2025001\nK2025002\nK2025003\n...'}
                  value={batangInput} onChange={e=>setBatangInput(e.target.value)}/>
              </div>
            </div>
          )}

          {/* ── Step 2: Konfirmasi ── */}
          {step===2 && (
            <div className="space-y-4">
              {/* Summary */}
              <div className="grid grid-cols-3 gap-3">
                <div className="card p-3 text-center">
                  <div className="font-bold text-2xl font-mono" style={{color:'var(--c-success)'}}>{tersedia.length}</div>
                  <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>Tersedia</div>
                </div>
                <div className="card p-3 text-center">
                  <div className="font-bold text-2xl font-mono" style={{color:'var(--c-danger)'}}>{checked.length-tersedia.length}</div>
                  <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>Tidak Tersedia</div>
                </div>
                <div className="card p-3 text-center" style={{background:'var(--c-accent3)'}}>
                  <div className="font-bold font-mono leading-tight" style={{color:'var(--c-accent)',fontSize:'1.15rem'}}>{fmtV(totalVol)}</div>
                  <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>Total m³</div>
                </div>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1 rounded-xl p-2" style={{border:'1px solid var(--c-border)'}}>
                {checked.map((r,i)=>{
                  const isDibucking = r.status==='DIBUCKING' && r.potongan_aktif?.length>0
                  const rowBg = r.tersedia ? 'var(--c-success-bg)' : isDibucking ? 'var(--c-accent3)' : 'var(--c-danger-bg)'
                  return (
                  <div key={i} className="px-3 py-2 rounded-lg text-sm" style={{background:rowBg}}>
                    <div className="flex items-center gap-3">
                      {r.tersedia
                        ? <CheckCircle2 size={14} style={{color:'var(--c-success)'}} className="flex-shrink-0"/>
                        : isDibucking
                          ? <Scissors    size={14} style={{color:'var(--c-accent)'}} className="flex-shrink-0"/>
                          : <XCircle     size={14} style={{color:'var(--c-danger)'}} className="flex-shrink-0"/>}
                      <span className="font-mono font-bold text-xs" style={{color:'var(--c-text)'}}>{r.id_kayu}</span>
                      <span className="text-xs flex-1" style={{color: isDibucking?'var(--c-accent)':'var(--c-text2)'}}>
                        {r.tersedia
                          ? `${r.batang?.jenis||''} · ${fmtV(r.batang?.volume_m3)} m³`
                          : isDibucking
                            ? `Dibucking - ${r.potongan_aktif.length} potongan aktif (akan dijual otomatis)`
                            : r.pesan}
                      </span>
                    </div>
                    {isDibucking && (
                      <div className="mt-1.5 pl-6 space-y-1">
                        <div className="text-xs flex flex-wrap gap-1">
                          {r.potongan_aktif.map(p=>(
                            <span key={p.id} className="px-1.5 py-0.5 rounded font-mono"
                              style={{background:'var(--c-surface)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)',fontSize:'11px'}}>
                              {p.id} <span style={{color:'var(--c-text3)'}}>{fmtV(p.vol)}m³</span>
                            </span>
                          ))}
                        </div>
                        <button onClick={()=>handleGantiPotongan(r.id_kayu, r.potongan_aktif)}
                          className="text-xs"
                          style={{color:'var(--c-text3)'}}>
                          Atau: ganti input dengan ID potongan →
                        </button>
                      </div>
                    )}
                  </div>
                )})}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-between px-6 py-4 flex-shrink-0"
          style={{borderTop:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          {step===2
            ? <button onClick={()=>setStep(1)} className="btn btn-secondary">← Kembali</button>
            : <button onClick={onClose} className="btn btn-secondary">Batal</button>}
          {step===1 && (
            <button onClick={handleCek} disabled={checking||!batangInput.trim()} className="btn btn-primary">
              {checking?<><RefreshCw size={14} className="animate-spin"/> Mengecek…</>:<>Cek Stok <ArrowRight size={14}/></>}
            </button>
          )}
          {step===2 && (
            <button onClick={handleSimpan} disabled={saving||!tersedia.length} className="btn btn-primary">
              {saving?<><RefreshCw size={14} className="animate-spin"/> Menyimpan…</>
                     :<><ShoppingCart size={14}/> Simpan ({
                        checked.reduce((n,r)=>
                          r.tersedia ? n+1 :
                          (r.status==='DIBUCKING'&&r.potongan_aktif?.length) ? n+r.potongan_aktif.length : n
                        , 0)
                      } item)</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════
// MAIN PAGE
// ══════════════════════════════════════════════════════════
// MODAL UPLOAD EXCEL PENJUALAN
// ══════════════════════════════════════════════════════════
function UploadSKSHHKModal({ onClose, onSaved }) {
  const [file,    setFile]    = useState(null)
  const [loading, setLoading] = useState(false)
  const [result,  setResult]  = useState(null)
  const inputRef = React.useRef()

  const doTemplate = async () => {
    const res = await api.get('/penjualan/template', { responseType:'blob' })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a'); a.href=url; a.download='PUHH_Template_Penjualan.xlsx'; a.click()
    URL.revokeObjectURL(url)
  }

  const doUpload = async () => {
    if (!file) return
    setLoading(true)
    const fd = new FormData(); fd.append('file', file)
    try {
      const { data } = await api.post('/penjualan/upload', fd, {
        headers: { 'Content-Type':'multipart/form-data' },
        validateStatus: s => s < 500,
      })
      setResult(data)
    } catch (e) {
      setResult({ ok:false, msg: e.response?.data?.error||'Upload gagal', error_detail:[] })
    } finally { setLoading(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)', backdropFilter:'blur(6px)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Upload Excel Penjualan</h2>
            <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Batch input penjualan dari file Excel</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>
        <div className="p-6 space-y-4">
          <button onClick={doTemplate}
            className="w-full flex items-center gap-3 p-3.5 rounded-xl transition-all text-left"
            style={{ background:'var(--c-accent3)', border:'2px dashed var(--c-accent2)', color:'var(--c-accent)' }}>
            <Download size={20} className="flex-shrink-0"/>
            <div>
              <div className="font-bold text-sm">Download Template Excel Penjualan (.xlsx)</div>
              <div className="text-xs opacity-75 mt-0.5">7 kolom: ID Batang · No.SKSHHK · No.DKB · Tanggal · Pembeli · Tujuan · No.PO</div>
            </div>
          </button>
          <div className="rounded-xl p-3 text-xs space-y-1"
            style={{ background:'#fef9c3', border:'1px solid #fde047', color:'#854d0e' }}>
            <div className="font-bold">⚠️ Aturan:</div>
            <div>• Kolom wajib: <strong>ID Batang, No.SKSHHK, Tanggal, Pembeli</strong></div>
            <div>• Batang harus berstatus AKTIF di Data LHP</div>
            <div>• Volume diambil otomatis dari data LHP</div>
            <div>• Batang yang sudah terjual akan dilewati</div>
          </div>
          {!result && (
            <div onClick={() => inputRef.current?.click()}
              className="rounded-xl border-2 border-dashed p-8 text-center cursor-pointer"
              style={{ borderColor:file?'var(--c-success)':'var(--c-border)', background:file?'var(--c-success-bg)':'var(--c-surface2)' }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden"
                onChange={e => { setFile(e.target.files[0]); setResult(null) }}/>
              {file ? (
                <><CheckCircle2 size={36} className="mx-auto mb-2" style={{ color:'var(--c-success)' }}/>
                <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{file.name}</div>
                <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>{(file.size/1024).toFixed(1)} KB · Klik untuk ganti</div></>
              ) : (
                <><Upload size={36} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih file Excel</div>
                <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>.xlsx saja</div></>
              )}
            </div>
          )}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{ background:result.ok?'var(--c-success-bg)':'var(--c-danger-bg)', border:`1px solid ${result.ok?'#86efac':'#fca5a5'}` }}>
              <div className="flex items-center gap-2">
                {result.ok ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/> : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color:result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.ok ? `Upload berhasil! ${result.inserted} batang dijual` : result.msg||'Upload gagal'}
                </span>
              </div>
              {result.ok && (
                <div className="grid grid-cols-3 gap-2">
                  {[['Berhasil',result.inserted,'var(--c-success)'],['Dilewati',result.skipped||0,'#d97706'],['Error',result.errors,'var(--c-danger)']].map(([l,v,c])=>(
                    <div key={l} className="text-center p-2 rounded-lg" style={{ background:'rgba(255,255,255,0.7)' }}>
                      <div className="font-bold text-lg font-mono" style={{ color:c }}>{v}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {result.skipped_detail?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1" style={{ color:'#d97706' }}>Dilewati ({result.skipped_detail.length} ditampilkan):</div>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {result.skipped_detail.map((e,i) => (
                      <div key={i} className="text-xs px-2 py-1 rounded"
                        style={{ background:'rgba(217,119,6,0.08)', color:'#92400e' }}>
                        <span className="font-bold">{e.id_kayu}:</span> {e.alasan}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {result.error_detail?.length > 0 && (
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {result.error_detail.map((e,i) => (
                    <div key={i} className="text-xs px-2 py-1.5 rounded"
                      style={{ background:'rgba(239,68,68,0.08)', color:'var(--c-danger)' }}>
                      <span className="font-bold">Baris {e.baris} [{e.id_kayu}]:</span> {e.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-3 px-6 py-4" style={{ borderTop:'1px solid var(--c-border)' }}>
          {result ? (
            <>
              <button onClick={()=>{ setResult(null); setFile(null) }} className="btn btn-secondary">Upload Lagi</button>
              <button onClick={()=>{ onSaved(`${result.inserted||0} batang berhasil dijual${result.skipped>0?' ('+result.skipped+' dilewati)':''}`); onClose() }} className="btn btn-primary">Selesai</button>
            </>
          ) : (
            <>
              <button onClick={onClose} className="btn btn-secondary">Tutup</button>
              <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
                {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Upload size={14}/> Upload Sekarang</>}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}


// ══════════════════════════════════════════════════════════
// REKAP PENJUALAN
// ══════════════════════════════════════════════════════════
function RekapPenjualan() {
  const [rekap,    setRekap]    = useState(null)
  const [loading,  setLoading]  = useState(true)
  const [filters,  setFilters]  = useState({ tgl_dari:'', tgl_ke:'', pembeli:'', bulan:'' })

  const load = async (f=filters) => {
    setLoading(true)
    try {
      const { data } = await api.get('/penjualan/rekap', { params: f })
      setRekap(data)
    } catch {} finally { setLoading(false) }
  }

  React.useEffect(() => { load() }, [])

  const TH = ({title}) => (
    <div className="px-4 py-3 font-display font-bold text-sm uppercase tracking-wider"
      style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)', color:'var(--c-text2)' }}>{title}</div>
  )

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-3">
          <input className="input w-auto" type="month" placeholder="Bulan" value={filters.bulan}
            onChange={e => setFilters(f=>({...f,bulan:e.target.value}))}/>
          <input className="input w-auto" type="date" placeholder="Dari" value={filters.tgl_dari}
            onChange={e => setFilters(f=>({...f,tgl_dari:e.target.value}))}/>
          <input className="input w-auto" type="date" placeholder="Sampai" value={filters.tgl_ke}
            onChange={e => setFilters(f=>({...f,tgl_ke:e.target.value}))}/>
          <input className="input" style={{maxWidth:200}} placeholder="Filter pembeli…" value={filters.pembeli}
            onChange={e => setFilters(f=>({...f,pembeli:e.target.value}))}/>
          <button className="btn btn-primary btn-sm" onClick={() => load(filters)}><Search size={13}/> Terapkan</button>
          <button className="btn btn-secondary btn-sm" onClick={() => { const f={tgl_dari:'',tgl_ke:'',pembeli:'',bulan:''}; setFilters(f); load(f) }}>Reset</button>
        </div>
      </div>

      {loading ? (
        <div className="card p-8 text-center">
          <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
          <div className="text-sm" style={{ color:'var(--c-text2)' }}>Memuat rekapitulasi…</div>
        </div>
      ) : !rekap ? null : (<>

        {/* Rekap Kelompok Jenis x Diameter */}
        <div className="card overflow-hidden">
          <TH title="Rekapitulasi Per Kelompok Jenis & Kelompok Diameter"/>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Kelompok Jenis</th><th>Kelompok Diameter</th>
                <th className="num">Batang</th><th className="num">Volume (m³)</th><th className="num">%</th>
              </tr></thead>
              <tbody>{(() => {
                const data = rekap.per_kelompok_diameter || []
                if (!data.length) return <tr><td colSpan={5} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                const groups = {}
                data.forEach(r => { if (!groups[r.kelompok_jenis]) groups[r.kelompok_jenis]=[]; groups[r.kelompok_jenis].push(r) })
                const totalVol = data.reduce((a,r)=>a+Number(r.volume),0)
                const rows = []
                Object.entries(groups).forEach(([kel, items]) => {
                  const subtotBtg = items.reduce((a,r)=>a+Number(r.batang),0)
                  const subtotVol = items.reduce((a,r)=>a+Number(r.volume),0)
                  items.forEach((r, i) => rows.push(
                    <tr key={`${kel}-${r.kel_diam}`} style={{ borderTop:i===0?'2px solid var(--c-border)':undefined }}>
                      {i===0 && <td rowSpan={items.length+1} className="align-middle font-bold"
                        style={{ borderRight:'1px solid var(--c-border)', verticalAlign:'middle' }}>
                        {kel==='Meranti'?<span className="badge badge-teal">Meranti</span>:<span className="badge badge-blue">RC</span>}
                      </td>}
                      <td className="text-xs font-mono" style={{color:'var(--c-text2)'}}>{r.kel_diam}</td>
                      <td className="num font-mono">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                      <td className="num text-xs font-mono" style={{color:'var(--c-text2)'}}>
                        {totalVol>0?((r.volume/totalVol)*100).toFixed(1)+'%':'-'}
                      </td>
                    </tr>
                  ))
                  rows.push(<tr key={`${kel}-sub`} style={{background:'var(--c-surface2)',fontWeight:700,borderTop:'1px solid var(--c-border)'}}>
                    <td className="text-xs uppercase font-bold" style={{color:'var(--c-text2)'}}>Total {kel}</td>
                    <td className="num font-mono font-bold">{fmtN(subtotBtg)}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(subtotVol)}</td>
                    <td className="num font-mono" style={{color:'var(--c-text2)'}}>{totalVol>0?((subtotVol/totalVol)*100).toFixed(1)+'%':'-'}</td>
                  </tr>)
                })
                const gt = data.reduce((a,r)=>({batang:a.batang+Number(r.batang),vol:a.vol+Number(r.volume)}),{batang:0,vol:0})
                rows.push(<tr key="gt" style={{background:'var(--c-accent3)',fontWeight:700,borderTop:'2px solid var(--c-accent2)'}}>
                  <td className="font-bold text-xs uppercase" style={{color:'var(--c-accent)'}}>TOTAL</td>
                  <td className="font-bold text-xs uppercase" style={{color:'var(--c-accent)'}}>KESELURUHAN</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtN(gt.batang)}</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(gt.vol)}</td>
                  <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>100%</td>
                </tr>)
                return rows
              })()}</tbody>
            </table>
          </div>
        </div>



        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per Pembeli */}
          <div className="card overflow-hidden">
            <TH title="Per Pembeli - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Pembeli</th>
                    {typeof rekap.per_pembeli?.[0]?.jml_skshhk !== 'undefined' && (
                      <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    )}
                    <th colSpan={2} className="ctr text-xs" style={{background:'#f0fdf4',color:'#166534',borderBottom:'2px solid #86efac'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'#eff6ff',color:'#1e40af',borderBottom:'2px solid #93c5fd'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_pembeli?.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                  ) : rekap.per_pembeli?.map((r,i) => (
                    <tr key={i}>
                      <td className="text-xs font-medium">{r.pembeli}</td>
                      {typeof r.jml_skshhk !== 'undefined' && (
                        <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                      )}
                      <td className="num font-mono text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtN(r.meranti_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtV(r.meranti_volume)}</td>
                      <td className="num font-mono text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtN(r.rc_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtV(r.rc_volume)}</td>
                      <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                  {rekap.per_pembeli?.length > 0 && (
                    <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                      <td className="text-xs uppercase" style={{color:'var(--c-text2)'}}>
                        Total {rekap.per_pembeli?.length} Pembeli
                      </td>
                      {typeof rekap.per_pembeli?.[0]?.jml_skshhk !== 'undefined' && <td/>}
                      <td className="num font-mono text-xs" style={{color:'#166534'}}>{fmtN(rekap.per_pembeli?.reduce((a,r)=>a+(r.meranti_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'#166534'}}>{fmtV(rekap.per_pembeli?.reduce((a,r)=>a+Number(r.meranti_volume||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'#1e40af'}}>{fmtN(rekap.per_pembeli?.reduce((a,r)=>a+(r.rc_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'#1e40af'}}>{fmtV(rekap.per_pembeli?.reduce((a,r)=>a+Number(r.rc_volume||0),0))}</td>
                      <td className="num font-mono font-bold">{fmtN(rekap.per_pembeli?.reduce((a,r)=>a+Number(r.batang||0),0))}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_pembeli?.reduce((a,r)=>a+Number(r.volume||0),0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per Blok */}
          <div className="card overflow-hidden">
            <TH title="Per Blok RKT - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Blok RKT</th>
                    <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'#f0fdf4',color:'#166534',borderBottom:'2px solid #86efac'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'#eff6ff',color:'#1e40af',borderBottom:'2px solid #93c5fd'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_blok?.length === 0 ? (
                    <tr><td colSpan={8} className="text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                  ) : rekap.per_blok?.map((r,i) => {
                    const blokLabel = (r.kode_blok||'-')
                    const totPct = rekap.per_blok?.reduce((a,x)=>a+Number(x.volume||0),0)
                    const pct = totPct > 0 ? ((Number(r.volume||0)/totPct)*100).toFixed(1) : '0.0'
                    return (
                      <tr key={i}>
                        <td>
                          <div className="font-mono font-bold text-xs" style={{color:'var(--c-accent)'}}>{blokLabel}</div>
                          <div className="text-xs" style={{color:'var(--c-text3)'}}>{pct}% dari total</div>
                        </td>
                        <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                        <td className="num font-mono text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtN(r.meranti_batang||0)}</td>
                        <td className="num font-mono font-bold text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtV(r.meranti_volume)}</td>
                        <td className="num font-mono text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtN(r.rc_batang||0)}</td>
                        <td className="num font-mono font-bold text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtV(r.rc_volume)}</td>
                        <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                        <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                      </tr>
                    )
                  })}
                  {rekap.per_blok?.length > 0 && (
                    <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                      <td className="text-xs uppercase" style={{color:'var(--c-text2)'}}>Total {rekap.per_blok?.length} Blok</td>
                      <td className="num font-mono">{fmtN(rekap.per_blok?.reduce((a,r)=>a+Number(r.jml_skshhk||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'#166534'}}>{fmtN(rekap.per_blok?.reduce((a,r)=>a+(r.meranti_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'#166534'}}>{fmtV(rekap.per_blok?.reduce((a,r)=>a+Number(r.meranti_volume||0),0))}</td>
                      <td className="num font-mono text-xs" style={{color:'#1e40af'}}>{fmtN(rekap.per_blok?.reduce((a,r)=>a+(r.rc_batang||0),0))}</td>
                      <td className="num font-mono font-bold text-xs" style={{color:'#1e40af'}}>{fmtV(rekap.per_blok?.reduce((a,r)=>a+Number(r.rc_volume||0),0))}</td>
                      <td className="num font-mono font-bold">{fmtN(rekap.per_blok?.reduce((a,r)=>a+Number(r.batang||0),0))}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_blok?.reduce((a,r)=>a+Number(r.volume||0),0))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per Bulan */}
          <div className="card overflow-hidden">
            <TH title="Per Bulan"/>
            <table className="tbl">
              <thead><tr><th>Bulan</th><th className="num">SKSHHK</th><th className="num">Batang</th><th className="num">Volume</th><th className="num">Meranti</th><th className="num">RC</th></tr></thead>
              <tbody>
                {rekap.per_bulan?.length===0 ? (
                  <tr><td colSpan={6} className="text-center py-4" style={{color:'var(--c-text2)'}}>Belum ada data</td></tr>
                ) : rekap.per_bulan?.map((r,i) => (
                  <tr key={i}>
                    <td className="font-mono text-xs">{r.bulan}</td>
                    <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                    <td className="num font-mono">{fmtN(r.batang)}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.meranti_volume)}</td>
                    <td className="num font-mono text-xs">{fmtV(r.rc_volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Per PO / Perjanjian */}
        {rekap.per_po?.length > 0 && (
          <div className="card overflow-hidden">
            <TH title="Per PO / Nomor Perjanjian - Per Kelompok Jenis"/>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>No. PO / Perjanjian</th>
                    <th rowSpan={2} style={{verticalAlign:'bottom'}}>Pembeli</th>
                    <th rowSpan={2} className="num" style={{verticalAlign:'bottom'}}>SKSHHK</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'#f0fdf4',color:'#166534',borderBottom:'2px solid #86efac'}}>Meranti</th>
                    <th colSpan={2} className="ctr text-xs" style={{background:'#eff6ff',color:'#1e40af',borderBottom:'2px solid #93c5fd'}}>RC</th>
                    <th colSpan={2} className="ctr text-xs" style={{borderBottom:'2px solid var(--c-border)'}}>Total</th>
                  </tr>
                  <tr>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#f0fdf4',color:'#166534'}}>Volume m³</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Batang</th>
                    <th className="num text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>Volume m³</th>
                    <th className="num text-xs">Batang</th>
                    <th className="num text-xs">Volume m³</th>
                  </tr>
                </thead>
                <tbody>
                  {rekap.per_po?.map((r,i) => (
                    <tr key={i}>
                      <td className="text-xs font-mono font-bold" style={{color:'var(--c-accent)',maxWidth:200}}>{r.po_perjanjian||'-'}</td>
                      <td className="text-xs">{r.pembeli}</td>
                      <td className="num font-mono">{fmtN(r.jml_skshhk)}</td>
                      <td className="num font-mono text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtN(r.meranti_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'#f0fdf4',color:'#166534'}}>{fmtV(r.meranti_volume)}</td>
                      <td className="num font-mono text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtN(r.rc_batang||0)}</td>
                      <td className="num font-mono font-bold text-xs" style={{background:'#eff6ff',color:'#1e40af'}}>{fmtV(r.rc_volume)}</td>
                      <td className="num font-mono font-bold">{fmtN(r.batang)}</td>
                      <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(r.volume)}</td>
                    </tr>
                  ))}
                  <tr style={{background:'var(--c-surface2)',fontWeight:700}}>
                    <td colSpan={2} className="text-xs uppercase" style={{color:'var(--c-text2)'}}>
                      Total {rekap.per_po?.length} PO/Perjanjian
                    </td>
                    <td className="num font-mono">{fmtN(rekap.per_po?.reduce((a,r)=>a+Number(r.jml_skshhk||0),0))}</td>
                    <td className="num font-mono text-xs" style={{color:'#166534'}}>{fmtN(rekap.per_po?.reduce((a,r)=>a+(r.meranti_batang||0),0))}</td>
                    <td className="num font-mono font-bold text-xs" style={{color:'#166534'}}>{fmtV(rekap.per_po?.reduce((a,r)=>a+Number(r.meranti_volume||0),0))}</td>
                    <td className="num font-mono text-xs" style={{color:'#1e40af'}}>{fmtN(rekap.per_po?.reduce((a,r)=>a+(r.rc_batang||0),0))}</td>
                    <td className="num font-mono font-bold text-xs" style={{color:'#1e40af'}}>{fmtV(rekap.per_po?.reduce((a,r)=>a+Number(r.rc_volume||0),0))}</td>
                    <td className="num font-mono font-bold">{fmtN(rekap.per_po?.reduce((a,r)=>a+Number(r.batang||0),0))}</td>
                    <td className="num font-mono font-bold" style={{color:'var(--c-accent)'}}>{fmtV(rekap.per_po?.reduce((a,r)=>a+Number(r.volume||0),0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>)}
    </div>
  )
}


// ══════════════════════════════════════════════════════════
// REKAP SKSHHK - Batang & Volume KBS / KBB per Jenis
// ══════════════════════════════════════════════════════════
const fmtV4 = v => v == null ? '-' : Number(v).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function bulanOpts() {
  const now = new Date(), opts = []
  for (let i = 0; i < 36; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const val = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`
    opts.push({ val, lbl: d.toLocaleString('id-ID', { month: 'long', year: 'numeric' }) })
  }
  return opts
}

function RekapSKSHHK() {
  const [fil,      setFil]      = React.useState({ bulan:'', customer:'', kelompok_jenis:'' })
  const [inputCust,setInputCust]= React.useState('')
  const [rows,     setRows]     = React.useState([])
  const [totals,   setTotals]   = React.useState({})
  const [loading,  setLoading]  = React.useState(true)
  const [exporting,setExporting]= React.useState(false)
  const BULAN = bulanOpts()

  const load = React.useCallback(async (f = fil) => {
    setLoading(true)
    try {
      const params = {}
      if (f.bulan)          params.bulan          = f.bulan
      if (f.customer)       params.customer       = f.customer
      if (f.kelompok_jenis) params.kelompok_jenis = f.kelompok_jenis
      const { data } = await api.get('/penjualan/rekap_skshhk', { params })
      setRows(data.rows || [])
      setTotals(data.totals || {})
    } catch { setRows([]); setTotals({}) }
    finally { setLoading(false) }
  }, [])

  React.useEffect(() => { load({ bulan:'', customer:'', kelompok_jenis:'' }) }, [])

  const applyFilter = () => {
    const f = { ...fil, customer: inputCust }
    setFil(f); load(f)
  }
  const resetFilter = () => {
    const f = { bulan:'', customer:'', kelompok_jenis:'' }
    setFil(f); setInputCust(''); load(f)
  }

  // querystring rekap SKSHHK - dipakai tombol pratinjau & unduhan
  const qsRekapSks = () => {
    const p = new URLSearchParams({ format: 'excel' })
    if (fil.bulan)          p.set('bulan',          fil.bulan)
    if (fil.customer)       p.set('customer',       fil.customer)
    if (fil.kelompok_jenis) p.set('kelompok_jenis', fil.kelompok_jenis)
    return p.toString()
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams({ format: 'excel' })
      if (fil.bulan)          params.set('bulan',          fil.bulan)
      if (fil.customer)       params.set('customer',       fil.customer)
      if (fil.kelompok_jenis) params.set('kelompok_jenis', fil.kelompok_jenis)
      const res = await fetch(`/api/penjualan/rekap-skshhk/export?${params}`,
        { credentials: 'include' })
      if (!res.ok) throw new Error()
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a'); a.href=url
      a.download = `PUHH_Rekap_SKSHHK_${fil.bulan||'Semua'}.xlsx`; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal export Excel') }
    finally { setExporting(false) }
  }

  const bulanLabel = BULAN.find(o=>o.val===fil.bulan)?.lbl || 'Semua Bulan'

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <div className="card p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="label">Bulan</label>
            <select className="input" value={fil.bulan}
              onChange={e => setFil(f=>({...f, bulan:e.target.value}))}>
              <option value="">- Semua Bulan -</option>
              {BULAN.map(o=><option key={o.val} value={o.val}>{o.lbl}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Customer</label>
            <input className="input" placeholder="Nama pembeli…"
              value={inputCust} onChange={e=>setInputCust(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&applyFilter()}/>
          </div>
          <div>
            <label className="label">Kelompok Jenis</label>
            <select className="input" value={fil.kelompok_jenis}
              onChange={e=>setFil(f=>({...f,kelompok_jenis:e.target.value}))}>
              <option value="">- Semua -</option>
              <option value="Meranti">Meranti</option>
              <option value="RC">RC</option>
            </select>
          </div>
        </div>
        <div className="flex gap-2 mt-3">
          <button onClick={applyFilter} disabled={loading} className="btn btn-primary btn-sm">
            {loading ? <RefreshCw size={13} className="animate-spin"/> : <Search size={13}/>} Tampilkan
          </button>
          <button onClick={resetFilter} className="btn btn-secondary btn-sm">Reset</button>
          <div className="flex-1"/>
          <button onClick={()=>window.print()} className="btn btn-secondary btn-sm" title="Cetak / PDF">
            <FileText size={13}/> PDF
          </button>
          <TombolPratinjau kelas="btn-primary" label="Excel" disabled={rows.length === 0}
            judul="Pratinjau & cetak Rekap SKSHHK — tombol unduh ada di dalamnya"
            target={() => `/api/penjualan/rekap-skshhk/export?${qsRekapSks()}`}/>
        </div>
      </div>

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3 flex items-center justify-between"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <span className="font-display font-bold text-xs uppercase tracking-widest" style={{color:'var(--c-text2)'}}>
              Rekap SKSHHK - KBS &amp; KBB per Jenis Kayu
            </span>
            <span className="ml-3 text-xs" style={{color:'var(--c-text3)'}}>
              Periode: {bulanLabel}{fil.customer ? ` · ${fil.customer}` : ''}{fil.kelompok_jenis ? ` · ${fil.kelompok_jenis}` : ''}
            </span>
          </div>
          {rows.length>0 && <span className="text-xs" style={{color:'var(--c-text3)'}}>{rows.length} baris</span>}
        </div>

        {loading ? (
          <div className="p-10 text-center">
            <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{color:'var(--c-text3)'}}/>
            <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat data…</div>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm" style={{color:'var(--c-text2)'}}>Tidak ada data untuk filter ini.</div>
        ) : (
          <div className="overflow-x-auto">
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
              <thead>
                <tr style={{background:'#1e3a5f'}}>
                  {[
                    {label:'Tanggal',     cols:1, align:'center'},
                    {label:'Customer',    cols:1, align:'left'},
                    {label:'No. SKSHHK', cols:1, align:'center'},
                    {label:'Kel. Jenis', cols:1, align:'center'},
                    {label:'Jenis Kayu', cols:1, align:'left'},
                    {label:'KBS (Ø 20-29 cm)', cols:2, align:'center'},
                    {label:'KBB (Ø ≥ 30 cm)',  cols:2, align:'center'},
                    {label:'Total',      cols:2, align:'center'},
                  ].map((h,i)=>(
                    <th key={i} colSpan={h.cols} style={{
                      padding:'8px 8px', textAlign:h.align, color:'#fff',
                      fontWeight:700, fontSize:10, whiteSpace:'nowrap',
                      borderRight: i===4||i===5||i===7 ? '1px solid rgba(255,255,255,0.2)' : undefined,
                    }}>{h.label}</th>
                  ))}
                </tr>
                <tr style={{background:'#2d4a6e'}}>
                  {['Tanggal','Customer','No. SKSHHK','Kel. Jenis','Jenis Kayu',
                    'Batang','Vol (m³)','Batang','Vol (m³)',
                    'Batang','Volume (m³)'].map((h,i)=>(
                    <th key={i} style={{
                      padding:'5px 8px', textAlign: i===0||i===2||i===3?'center':i>=5?'right':'left',
                      color:'#cbd5e1', fontWeight:600, fontSize:10, background:'#2d4a6e',
                      borderRight: i===4||i===6||i===8 ? '1px solid rgba(255,255,255,0.15)' : undefined,
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r,i)=>{
                  const bks = Number(r.batang_kbs||0)
                  const vks = Number(r.volume_kbs||0)
                  const bkb = Number(r.batang_kbb||0)
                  const vkb = Number(r.volume_kbb||0)
                  const tb  = Number(r.total_batang||0)
                  const tv  = Number(r.total_volume||0)
                  return (
                    <tr key={i} style={{background:i%2===0?undefined:'var(--c-surface2)',borderTop:'1px solid var(--c-border)'}}>
                      <td style={{padding:'5px 8px',textAlign:'center',fontFamily:'monospace',fontSize:10,color:'var(--c-text2)'}}>{fmtTgl(r.tanggal)}</td>
                      <td style={{padding:'5px 8px',fontWeight:500,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.customer}</td>
                      <td style={{padding:'5px 8px',textAlign:'center',fontFamily:'monospace',fontSize:10,color:'var(--c-accent)'}}>{r.no_skshhk}</td>
                      <td style={{padding:'5px 8px',textAlign:'center'}}>
                        <span style={{display:'inline-block',padding:'1px 6px',borderRadius:9999,fontSize:10,fontWeight:600,
                          background:r.kelompok_jenis==='Meranti'?'#ede9fe':'#e0f2fe',
                          color:r.kelompok_jenis==='Meranti'?'#6d28d9':'#0369a1'}}>
                          {r.kelompok_jenis}
                        </span>
                      </td>
                      <td style={{padding:'5px 8px',borderRight:'1px solid var(--c-border)'}}>{r.jenis_kayu}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',color:bks?'#2563eb':'var(--c-text3)'}}>{bks||'-'}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',fontFamily:'monospace',color:bks?'#2563eb':'var(--c-text3)',borderRight:'1px solid var(--c-border)'}}>{bks?fmtV4(vks):'-'}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',color:bkb?'#1d4ed8':'var(--c-text3)'}}>{bkb||'-'}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',fontFamily:'monospace',color:bkb?'#1d4ed8':'var(--c-text3)',borderRight:'1px solid var(--c-border)'}}>{bkb?fmtV4(vkb):'-'}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',fontWeight:700}}>{tb}</td>
                      <td style={{padding:'5px 8px',textAlign:'right',fontFamily:'monospace',fontWeight:700,color:'var(--c-accent)'}}>{fmtV4(tv)}</td>
                    </tr>
                  )
                })}
                {/* Total row */}
                <tr style={{borderTop:'2px solid #1e3a5f',background:'#f0f4f8',fontWeight:700}}>
                  <td colSpan={5} style={{padding:'6px 10px',fontSize:11,color:'#1e3a5f',textAlign:'center',fontWeight:700}}>
                    TOTAL
                  </td>
                  <td style={{padding:'6px 8px',textAlign:'right',color:'#2563eb'}}>{totals.batang_kbs??0}</td>
                  <td style={{padding:'6px 8px',textAlign:'right',fontFamily:'monospace',color:'#2563eb',borderRight:'1px solid #cbd5e1'}}>{fmtV4(totals.volume_kbs)}</td>
                  <td style={{padding:'6px 8px',textAlign:'right',color:'#1d4ed8'}}>{totals.batang_kbb??0}</td>
                  <td style={{padding:'6px 8px',textAlign:'right',fontFamily:'monospace',color:'#1d4ed8',borderRight:'1px solid #cbd5e1'}}>{fmtV4(totals.volume_kbb)}</td>
                  <td style={{padding:'6px 8px',textAlign:'right'}}>{totals.total_batang??0}</td>
                  <td style={{padding:'6px 8px',textAlign:'right',fontFamily:'monospace',color:'var(--c-accent)'}}>{fmtV4(totals.total_volume)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {rows.length>0 && (
          <div className="px-5 py-2 text-xs" style={{color:'var(--c-text3)',borderTop:'1px solid var(--c-border)'}}>
            KBS = Kayu Bulat Sedang (Ø 20-29 cm) &nbsp;·&nbsp; KBB = Kayu Bulat Besar (Ø ≥ 30 cm)
          </div>
        )}
      </div>
    </div>
  )
}


// ══════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════
// PENJUALAN STAPEL METER PANEL
// ══════════════════════════════════════════════════════════
function PenjualanStapelPanel({ canEdit }) {
  const fmtV2   = n => n == null ? '-' : Number(n).toLocaleString('id-ID', { minimumFractionDigits:2, maximumFractionDigits:2 })
  const fmtTgl2 = s => { if (!s) return '-'; try { const d = new Date(s); return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}` } catch { return s } }

  const [rows,      setRows]      = useState([])
  const [total,     setTotal]     = useState(0)
  const [page,      setPage]      = useState(1)
  const [pages,     setPages]     = useState(1)
  const [loading,   setLoading]   = useState(false)
  const [q,         setQ]         = useState('')
  const [inputQ,    setInputQ]    = useState('')
  const [form,      setForm]      = useState(null)
  const [saving,    setSaving]    = useState(false)
  const [summary,   setSummary]   = useState(null)
  const [customers, setCustomers] = useState([])

  useEffect(() => {
    api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {})
  }, [])

  const selectedCust = form ? customers.find(c => c.value === form.id_customer) : null

  const handleCustStapel = (id) => {
    const c = customers.find(x => x.value === +id)
    if (c) {
      setForm(f => ({
        ...f,
        id_customer: +id,
        tujuan: f.tujuan || c.label,
        no_po: f.no_po || c.no_po || '',
      }))
    } else {
      setForm(f => ({ ...f, id_customer: null }))
    }
  }

  const emptyForm = {
    id_customer: null,
    no_skshhk: '', no_dkb: '', no_po: '',
    tanggal: new Date().toISOString().slice(0, 10),
    tujuan: '', alamat: '', lokasi_bongkar: '',
    jenis: '', volume: '', keterangan: ''
  }

  const loadSummary = useCallback(async () => {
    try {
      const { data } = await api.get('/stapel-meter/penjualan/summary')
      setSummary(data)
    } catch {}
  }, [])

  const load = useCallback(async (pg = page) => {
    setLoading(true)
    try {
      const { data } = await api.get('/stapel-meter/penjualan', { params: { page: pg, q, per_page: 50 } })
      setRows(data.data); setTotal(data.pagination.total); setPages(data.pagination.total_pages)
    } catch {} finally { setLoading(false) }
  }, [page, q])

  useEffect(() => { load(); loadSummary() }, [load, loadSummary])

  const applySearch = (e) => { e.preventDefault(); setQ(inputQ); setPage(1) }

  const doSave = async () => {
    const d = form
    if (!d.no_skshhk || !d.tanggal || !d.jenis) { toast.error('No SKSHHK, Tanggal, dan Jenis wajib diisi'); return }
    if (!(parseFloat(d.volume) > 0)) { toast.error('Volume harus > 0'); return }
    setSaving(true)
    try {
      if (d.id) {
        await api.put(`/stapel-meter/penjualan/${d.id}`, d)
        toast.success('Data berhasil diubah')
      } else {
        await api.post('/stapel-meter/penjualan', d)
        toast.success('Penjualan Stapel berhasil disimpan')
      }
      setForm(null); load(1); loadSummary()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (id) => {
    if (!window.confirm('Hapus data penjualan stapel ini?')) return
    try {
      await api.delete(`/stapel-meter/penjualan/${id}`)
      toast.success('Data dihapus'); load(1); loadSummary()
    } catch (err) { toast.error(err.response?.data?.error || 'Gagal hapus') }
  }

  const sm = summary?.summary
  const COLS = canEdit ? 10 : 9

  return (
    <div className="space-y-4">
      {/* Summary KPI */}
      {sm && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label:'Total Transaksi', val: fmtN(sm.total_transaksi,0),     sub:'transaksi',  c:'var(--c-accent)' },
            { label:'Total SKSHHK',    val: fmtN(sm.total_skshhk,0),        sub:'dokumen',    c:'#0284c7' },
            { label:'Total Volume',    val: fmtV(sm.total_volume),          sub:'m³ terjual', c:'#16a34a' },
            { label:'Total Pembeli',   val: fmtN(sm.total_pembeli,0),       sub:'tujuan',     c:'#d97706' },
          ].map(({ label, val, sub, c }) => (
            <div key={label} className="card p-4">
              <div className="text-xs font-semibold mb-1" style={{ color:'var(--c-text2)' }}>{label}</div>
              <div className="font-bold font-mono text-xl" style={{ color: c }}>{val}</div>
              <div className="text-xs mt-0.5" style={{ color:'var(--c-text3)' }}>{sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Per Jenis */}
      {summary?.per_jenis?.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5 text-xs font-bold uppercase tracking-widest"
            style={{ borderBottom:'1px solid var(--c-border)', color:'var(--c-text2)', background:'var(--c-surface2)' }}>
            Rekap Per Jenis Kayu
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead><tr>
                <th>Jenis</th>
                <th className="num">Transaksi</th>
                <th className="num">Volume (m³)</th>
              </tr></thead>
              <tbody>
                {summary.per_jenis.map((r, i) => (
                  <tr key={i}>
                    <td className="font-medium text-sm">{r.jenis}</td>
                    <td className="num font-mono">{fmtN(r.transaksi,0)}</td>
                    <td className="num font-mono font-bold" style={{ color:'#16a34a' }}>{fmtV(r.volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap gap-2 items-center">
        <form onSubmit={applySearch} className="flex gap-2 flex-1 min-w-48">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color:'var(--c-text3)' }}/>
            <input className="input pl-9 text-sm" placeholder="Cari No SKSHHK, DKB, PO, tujuan…"
              value={inputQ} onChange={e => setInputQ(e.target.value)}/>
          </div>
          <button type="submit" className="btn btn-secondary btn-sm"><Search size={13}/></button>
        </form>
        {canEdit && (
          <button onClick={() => setForm({ ...emptyForm })} className="btn btn-primary btn-sm">
            <Plus size={13}/> Input Penjualan Stapel
          </button>
        )}
      </div>

      {/* Form tambah/edit */}
      {form && (
        <div className="card p-5 space-y-4" style={{ border:'2px solid var(--c-accent2)' }}>
          <div className="flex items-center justify-between">
            <div className="font-display font-bold text-sm" style={{ color:'var(--c-accent)' }}>
              <Layers size={15} className="inline mr-1.5"/>{form.id ? 'Edit' : 'Input'} Penjualan Stapel Meter
            </div>
            <button onClick={() => setForm(null)} className="p-1 rounded" style={{ color:'var(--c-text2)' }}><X size={15}/></button>
          </div>

          {/* Customer */}
          <div>
            <label className="label">Customer / Pembeli</label>
            <select className="input w-full" value={form.id_customer || ''} onChange={e => handleCustStapel(e.target.value)}>
              <option value="">- Pilih customer (opsional) -</option>
              {customers.map(c => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            {selectedCust && (
              <div className="rounded-lg px-3 py-2 mt-1 text-xs space-y-0.5"
                style={{ background:'var(--c-accent3)', border:'1px solid var(--c-accent2)' }}>
                {selectedCust.no_kontrak && <div><span style={{ color:'var(--c-text2)' }}>Kontrak: </span><span className="font-mono font-bold">{selectedCust.no_kontrak}</span></div>}
                {selectedCust.no_iui     && <div><span style={{ color:'var(--c-text2)' }}>IUI: </span><span className="font-mono">{selectedCust.no_iui}</span></div>}
              </div>
            )}
          </div>

          {/* Baris 1: dokumen */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="label">No SKSHHK *</label>
              <input className="input w-full font-mono" placeholder="cth: SKSHHK-2026-001"
                value={form.no_skshhk} onChange={e => setForm(f => ({ ...f, no_skshhk: e.target.value }))}/>
            </div>
            <div>
              <label className="label">No DKB</label>
              <input className="input w-full font-mono" placeholder="Nomor DKB"
                value={form.no_dkb} onChange={e => setForm(f => ({ ...f, no_dkb: e.target.value }))}/>
            </div>
            <div>
              <label className="label">No PO / Kontrak</label>
              <POSelect
                customer={selectedCust}
                value={form.no_po}
                onChange={v => setForm(f => ({ ...f, no_po: v }))}
              />
            </div>
            <div>
              <label className="label">Tanggal *</label>
              <input type="date" className="input w-full" value={form.tanggal}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
          </div>

          {/* Baris 2: tujuan & lokasi */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div>
              <label className="label">Tujuan / Pembeli</label>
              <input className="input w-full" placeholder="Nama perusahaan / pembeli"
                value={form.tujuan} onChange={e => setForm(f => ({ ...f, tujuan: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Alamat</label>
              <input className="input w-full" placeholder="Alamat tujuan"
                value={form.alamat} onChange={e => setForm(f => ({ ...f, alamat: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Lokasi Bongkar</label>
              <input className="input w-full" placeholder="Lokasi / tempat bongkar"
                value={form.lokasi_bongkar} onChange={e => setForm(f => ({ ...f, lokasi_bongkar: e.target.value }))}/>
            </div>
          </div>

          {/* Baris 3: kayu */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="label">Jenis *</label>
              <input className="input w-full" placeholder="cth: Meranti Merah"
                value={form.jenis} onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Volume (m³) *</label>
              <input type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.volume} onChange={e => setForm(f => ({ ...f, volume: e.target.value }))}/>
            </div>
            <div>
              <label className="label">Keterangan</label>
              <input className="input w-full" placeholder="Opsional"
                value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))}/>
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary">Batal</button>
            <button onClick={doSave} disabled={saving} className="btn btn-primary">
              {saving ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</> : <><Save size={14}/> Simpan</>}
            </button>
          </div>
        </div>
      )}

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <span className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>
            {loading ? 'Memuat…' : `${total} transaksi penjualan stapel`}
          </span>
          <span className="text-xs" style={{ color:'var(--c-text3)' }}>Hal {page}/{pages}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. SKSHHK</th>
                <th>No. DKB</th>
                <th>No. PO / Kontrak</th>
                <th>Tanggal</th>
                <th>Tujuan</th>
                <th>Alamat</th>
                <th>Lok. Bongkar</th>
                <th>Jenis</th>
                <th className="num">Volume (m³)</th>
                {canEdit && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={COLS} className="text-center py-10">
                  <RefreshCw size={18} className="animate-spin mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={COLS} className="text-center py-12">
                  <Layers size={32} className="mx-auto mb-2" style={{ color:'var(--c-text3)' }}/>
                  <div className="text-sm" style={{ color:'var(--c-text2)' }}>Belum ada penjualan stapel meter</div>
                </td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="font-mono font-bold text-xs" style={{ color:'var(--c-accent)' }}>{r.no_skshhk}</td>
                  <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.no_dkb || '-'}</td>
                  <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{r.no_po || '-'}</td>
                  <td className="font-mono text-xs">{fmtTgl2(r.tanggal)}</td>
                  <td className="text-xs">{r.tujuan || '-'}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)', maxWidth:120 }}>{r.alamat || '-'}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.lokasi_bongkar || '-'}</td>
                  <td className="text-xs font-medium">{r.jenis}</td>
                  <td className="num font-mono font-bold" style={{ color:'#22c55e' }}>{fmtV2(r.volume)}</td>
                  {canEdit && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r, volume: String(r.volume), no_po: r.no_po||'', alamat: r.alamat||'', lokasi_bongkar: r.lokasi_bongkar||'' })}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-accent)' }}>
                          <Edit2 size={12}/>
                        </button>
                        <button onClick={() => doDelete(r.id)}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-danger)' }}>
                          <Trash2 size={12}/>
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 p-4" style={{ borderTop:'1px solid var(--c-border)' }}>
            <button className="page-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              const tp = pages; const pp = page
              let p = tp <= 7 || pp <= 4 ? i + 1 : pp >= tp - 3 ? tp - 6 + i : pp - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button className="page-btn" disabled={page >= pages} onClick={() => setPage(p => p + 1)}><ChevronRight size={14}/></button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function PenjualanPage() {
  const { hasRole }                   = useAuth()
  const { show: toast, Toast }        = useToast()
  const [rows,    setRows]            = useState([])
  const [pg,      setPg]              = useState({page:1,total:0,total_pages:1})
  const [perPage, setPerPage]         = useState(50)
  const [loading, setLoading]         = useState(true)
  const [stats,   setStats]           = useState(null)
  const [filter,  setFilter]          = useState({q:'',tgl_dari:'',tgl_ke:'',pembeli:'',tujuan:'',sort:'tanggal_skshhk',dir:'desc'})
  const [modal,   setModal]           = useState(null) // null | 'tambah' | 'upload' | {skshhk: no}
  const [initialIds, setInitialIds]   = useState('')
  const [initialExtra, setInitialExtra] = useState(null)
  const [inputQ,  setInputQ]          = useState('')
  const [tab,     setTab]             = useState('data')
  const [showEmailCfg, setShowEmailCfg] = useState(false)
  const [exporting,   setExporting]    = useState(false)
  const [showHistory,  setShowHistory]  = useState(false)
  const [historyRec,   setHistoryRec]   = useState(null)

  const handleExportExcel = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams()
      if (filter.q)        params.set('q',        filter.q)
      if (filter.tgl_dari) params.set('tgl_dari', filter.tgl_dari)
      if (filter.tgl_ke)   params.set('tgl_ke',   filter.tgl_ke)
      if (filter.pembeli)  params.set('pembeli',  filter.pembeli)
      if (filter.tujuan)   params.set('tujuan',   filter.tujuan)
      const res = await api.get(`/penjualan/export-excel?${params}`, { responseType: 'blob' })
      const url  = URL.createObjectURL(res.data)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `PUHH_Penjualan_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch { toast.error('Gagal export Excel') }
    finally  { setExporting(false) }
  }

  // querystring filter penjualan - sama untuk unduh & pratinjau
  const qsJual = (pakaiQ = true) => {
    const p = new URLSearchParams()
    if (pakaiQ && filter.q) p.set('q', filter.q)
    if (filter.tgl_dari)    p.set('tgl_dari', filter.tgl_dari)
    if (filter.tgl_ke)      p.set('tgl_ke',   filter.tgl_ke)
    if (filter.pembeli)     p.set('pembeli',  filter.pembeli)
    if (filter.tujuan)      p.set('tujuan',   filter.tujuan)
    return p.toString()
  }

  const handleDaftarKayuBulat = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams()
      if (filter.tgl_dari) params.set('tgl_dari', filter.tgl_dari)
      if (filter.tgl_ke)   params.set('tgl_ke',   filter.tgl_ke)
      if (filter.pembeli)  params.set('pembeli',  filter.pembeli)
      if (filter.tujuan)   params.set('tujuan',   filter.tujuan)
      const res = await api.get(`/penjualan/daftar-kayu-bulat?${params}`, { responseType: 'blob' })
      const url  = URL.createObjectURL(res.data)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `PUHH_Daftar_Kayu_Bulat_${new Date().toISOString().slice(0,10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('File berhasil diunduh')
    } catch { toast.error('Gagal export Daftar Kayu Bulat') }
    finally  { setExporting(false) }
  }

  const load = useCallback(async (page=1) => {
    setLoading(true)
    try {
      const {data} = await api.get('/penjualan', {params:{page,per_page:perPage,...filter}})
      setRows(data.data); setPg(data.pagination)
    } catch {} finally { setLoading(false) }
  }, [filter, perPage])

  useEffect(() => {
    api.get('/penjualan/stats').then(r=>setStats(r.data)).catch(()=>{})
    // Cek apakah ada ID dari halaman QR
    const qrIds = sessionStorage.getItem('sipuhh_qr_ids')
    if (qrIds) {
      sessionStorage.removeItem('sipuhh_qr_ids')
      setInitialIds(qrIds)
      const ex = sessionStorage.getItem('sipuhh_qr_extra')
      if (ex) { try { setInitialExtra(JSON.parse(ex)) } catch {} ; sessionStorage.removeItem('sipuhh_qr_extra') }
      setModal('tambah')
    }
  }, [])
  useEffect(() => { load(1) }, [load])

  const handleBatal = async (id, id_kayu) => {
    const alasan = window.prompt(`Alasan batal transaksi ${id_kayu}?`)
    if (alasan===null) return
    try {
      await api.delete(`/penjualan/${id}`, {data:{alasan}})
      toast('Transaksi dibatalkan')
      load(pg.page)
    } catch(e) { toast(e.response?.data?.error||'Gagal batal','error') }
  }

  return (
    <div className="page-enter space-y-5">
      <Toast/>
      {showEmailCfg && <EmailConfigModal onClose={()=>setShowEmailCfg(false)}/>}
      {modal==='tambah' && (
        <InputSKSHHKModal
          initialIds={initialIds}
          initialExtra={initialExtra}
          onClose={()=>{ setModal(null); setInitialIds(''); setInitialExtra(null) }}
          onSaved={(msg)=>{ toast(msg); setModal(null); setInitialIds(''); setInitialExtra(null); setStats(null); load(1) }}
        />
      )}
      {modal?.skshhk && (
        <SKSHHKDetailModal no_skshhk={modal.skshhk} onClose={()=>setModal(null)}/>
      )}
      {modal==='upload' && (
        <UploadSKSHHKModal onClose={()=>setModal(null)} onSaved={(msg)=>{ toast(msg); setModal(null); load(1) }}/>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{color:'var(--c-text)'}}>PENJUALAN</h1>
          <p className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>Transaksi kayu bulat per SKSHHK</p>
        </div>
        <div className="flex gap-2">
          <TombolPratinjau
            label="Pratinjau & Cetak"
            judul="Pratinjau & cetak dokumen penjualan — tombol unduh ada di dalam pratinjau"
            pilihan={[
              { label: 'Daftar Kayu Bulat',
                judul: 'Rincian batang per SKSHHK',
                target: () => `/api/penjualan/daftar-kayu-bulat?${qsJual(false)}` },
              { label: 'Data Penjualan',
                judul: 'Tabel penjualan sesuai filter',
                target: () => `/api/penjualan/export-excel?${qsJual()}` },
            ]}/>
          
          {hasRole('admin') && (
            <button onClick={()=>setShowEmailCfg(true)} className="btn btn-secondary btn-sm" title="Konfigurasi Email">
              <Settings size={13}/> Email
            </button>
          )}
          {hasRole('operator') && (<>
            <button onClick={()=>setModal('upload')} className="btn btn-secondary btn-sm">
              <Upload size={13}/> Upload Excel
            </button>
            <button onClick={()=>setModal('tambah')} className="btn btn-primary btn-sm">
              <Plus size={13}/> Input SKSHHK
            </button>
          </>)}
        </div>
      </div>

      {/* KPI - selalu tampil di atas kedua tab */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { l:'Total Volume', v:fmtV(stats?.summary?.total_volume), sub:'m³ terjual', c:'var(--c-accent)', large:true },
          { l:'Total Transaksi', v:fmtN(stats?.summary?.total_transaksi), sub:'batang / potongan', c:'var(--c-blue)' },
          { l:'SKSHHK', v:fmtN(stats?.summary?.total_skshhk), sub:'dokumen', c:'#7c3aed' },
          { l:'Pembeli Aktif', v:fmtN(stats?.summary?.total_pembeli), sub:'customer', c:'#d97706' },
        ].map(({l,v,sub,c,large})=>(
          <div key={l} className="card p-4">
            <div className="text-xs font-bold uppercase tracking-wide mb-1" style={{color:'var(--c-text2)'}}>{l}</div>
            <div className="font-bold font-mono leading-tight"
              style={{color:c,fontSize:large?'1.6rem':'1.3rem'}}>{v||'-'}</div>
            <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>{sub}</div>
          </div>
        ))}
      </div>

      {/* Tab switcher */}
      <div className="flex flex-wrap gap-1 p-1 rounded-xl w-fit"
        style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {[
          { key:'data',        label:'Data Penjualan' },
          { key:'rekap',       label:'Rekapitulasi' },
          { key:'rekap_skshhk',label:'Rekap SKSHHK' },
          { key:'stapel_jual', label:'Stapel Meter' },
        ].map(({ key, label }) => (
          <button key={key} onClick={() => setTab(key)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-all"
            style={{ background:tab===key?'var(--c-surface)':'transparent',
                     color:tab===key?'var(--c-accent)':'var(--c-text2)',
                     boxShadow:tab===key?'var(--shadow-sm)':'none' }}>
            {key === 'stapel_jual' && <Layers size={13}/>}
            {key === 'rekap_skshhk' && <FileSpreadsheet size={13}/>}
            {label}
          </button>
        ))}
      </div>

      {tab === 'rekap'        && <RekapPenjualan />}
      {tab === 'rekap_skshhk' && <RekapSKSHHK />}
      {tab === 'stapel_jual'  && <PenjualanStapelPanel canEdit={hasRole('operator')} />}
      {tab === 'data' && <>

      {/* Filter */}
      <div className="card p-4">
        <form onSubmit={e=>{e.preventDefault();setFilter(f=>({...f,q:inputQ}))}} className="flex flex-wrap gap-3">
          <div className="flex-1 min-w-40 relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{color:'var(--c-text3)'}}/>
            <input className="input pl-9" placeholder="Cari ID Batang, SKSHHK, pembeli…"
              value={inputQ} onChange={e=>setInputQ(e.target.value)}/>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'var(--c-text2)'}}>Dari</div>
            <input type="date" className="input" value={filter.tgl_dari} onChange={e=>setFilter(f=>({...f,tgl_dari:e.target.value}))}/>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'var(--c-text2)'}}>S/d</div>
            <input type="date" className="input" value={filter.tgl_ke} onChange={e=>setFilter(f=>({...f,tgl_ke:e.target.value}))}/>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'var(--c-text2)'}}>Pembeli</div>
            <select className="input w-auto min-w-44" value={filter.pembeli}
              onChange={e=>setFilter(f=>({...f,pembeli:e.target.value}))}>
              <option value="">Semua Pembeli</option>
              {(stats?.per_pembeli||[]).map(p => (
                <option key={p.pembeli} value={p.pembeli}>{p.pembeli}</option>
              ))}
            </select>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'var(--c-text2)'}}>Tujuan SKSHHK</div>
            <input className="input w-auto min-w-44" list="daftar-tujuan-skshhk"
              placeholder="Semua Tujuan" value={filter.tujuan}
              onChange={e=>setFilter(f=>({...f,tujuan:e.target.value}))}/>
            <datalist id="daftar-tujuan-skshhk">
              {(stats?.per_tujuan||[]).map(t => (
                <option key={t.tujuan} value={t.tujuan}>{`${t.batang} btg · ${t.volume} m³`}</option>
              ))}
            </datalist>
          </div>
          <button type="submit" className="btn btn-primary btn-sm self-end">Cari</button>
          <button type="button" onClick={()=>{setFilter({q:'',tgl_dari:'',tgl_ke:'',pembeli:'',tujuan:'',sort:'tanggal_skshhk',dir:'desc'});setInputQ('')}}
            className="btn btn-secondary btn-sm self-end">Reset</button>
        </form>
      </div>

      {/* Tabel */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <span className="text-xs font-semibold" style={{color:'var(--c-text2)'}}>
            {loading?'Memuat…':`${fmtN(pg.total)} transaksi`}
          </span>
          <div className="flex items-center gap-3">
            
            <span className="text-xs" style={{color:'var(--c-text3)'}}>Hal {pg.page}/{pg.total_pages}</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>ID Batang</th>
                <th>Jenis</th>
                <th>No. SKSHHK</th>
                <th>No. DKB</th>
                <th>Tanggal</th>
                <th>Pembeli</th>
                <th className="num" style={{color:'var(--c-accent)'}}>Volume M3</th>
                <th>Blok</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="text-center py-12">
                  <RefreshCw size={22} className="animate-spin mx-auto mb-2" style={{color:'var(--c-text3)'}}/>
                  <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat…</div>
                </td></tr>
              ) : rows.length===0 ? (
                <tr><td colSpan={9} className="text-center py-14">
                  <ShoppingCart size={36} className="mx-auto mb-3" style={{color:'var(--c-text3)'}}/>
                  <div className="font-semibold text-sm" style={{color:'var(--c-text2)'}}>Belum ada transaksi penjualan</div>
                </td></tr>
              ) : rows.map(r=>(
                <tr key={r.id}>
                  <td className="font-mono font-bold text-xs" style={{color:'var(--c-accent)'}}>
                    {r.is_bucking && r.id_kayu_bucking ? r.id_kayu_bucking : r.id_kayu}
                    {r.is_bucking && (
                      <div className="text-xs font-normal mt-0.5" style={{color:'var(--c-text3)'}}>
                        ↳ <span className="font-mono" style={{color:'var(--c-text2)'}}>{r.id_kayu}</span>
                      </div>
                    )}
                  </td>
                  <td className="text-sm font-medium">{r.jenis||'-'}</td>
                  <td className="font-mono text-xs">{r.no_skshhk}</td>
                  <td className="font-mono text-xs" style={{color:'var(--c-text2)'}}>{r.no_dkb||'-'}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_skshhk)}</td>
                  <td className="text-sm max-w-40 truncate">{r.pembeli}</td>
                  <td className="num">
                    <div className="font-bold font-mono" style={{color:'var(--c-accent)'}}>{fmtV(r.volume_jual)}</div>
                    <div className="text-xs" style={{color:'var(--c-text3)'}}>m³</div>
                  </td>
                  <td className="text-xs font-mono" style={{color:'var(--c-text2)'}}>
                    {(r.kode_blok||'')}
                  </td>
                  <td className="ctr">
                    <div className="flex gap-1 justify-center">
                      <button onClick={()=>setModal({skshhk:r.no_skshhk})} className="btn btn-secondary btn-sm px-2" title="Detail">
                        <Eye size={12}/>
                      </button>
                      <button onClick={() => { setHistoryRec(r); setShowHistory(true) }}
                        className="btn btn-secondary btn-sm px-2" title="Riwayat">
                        <History size={12}/>
                      </button>
                      {hasRole('admin') && (
                        <button onClick={()=>handleBatal(r.id,r.id_kayu)} className="btn btn-danger btn-sm px-2" title="Batal">
                          <Trash2 size={12}/>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Pagination */}
        <div className="flex items-center justify-center gap-2 p-4 flex-wrap" style={{borderTop:'1px solid var(--c-border)'}}>
          <select className="input" style={{ width:'auto', padding:'4px 8px' }}
            value={perPage} onChange={e=>setPerPage(Number(e.target.value))}>
            {[25,50,100,200].map(n=><option key={n} value={n}>{n}/hal</option>)}
          </select>
          <span className="text-xs" style={{ color:'var(--c-text2)' }}>{pg.total} total</span>
          {pg.total_pages>1 && <>
            <button className="page-btn" disabled={pg.page<=1} onClick={()=>load(pg.page-1)}><ChevronLeft size={14}/></button>
            {Array.from({length:Math.min(7,pg.total_pages)},(_,i)=>{
              let p=pg.total_pages<=7?i+1:pg.page<=4?i+1:pg.page>=pg.total_pages-3?pg.total_pages-6+i:pg.page-3+i
              return <button key={p} className={`page-btn ${pg.page===p?'active':''}`} onClick={()=>load(p)}>{p}</button>
            })}
            <button className="page-btn" disabled={pg.page>=pg.total_pages} onClick={()=>load(pg.page+1)}><ChevronRight size={14}/></button>
          </>}
        </div>
      </div>

    </> }
      {showHistory && historyRec && (
        <HistoryModal tabel="t_penjualan" recordId={historyRec.id}
          label={historyRec.no_skshhk} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}

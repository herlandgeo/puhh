/**
 * PenjualanPage.jsx - Transaksi Penjualan Kayu Bulat
 * Terintegrasi dengan m_customer (no kontrak, PO)
 */
import React, { useEffect, useState, useCallback, useRef, useId, cloneElement, isValidElement, type ReactElement, type FormEvent, type ReactNode } from 'react'
import { useTabUrl } from '../hooks/useTabUrl'
import {
  Search, Plus, Download, RefreshCw, Eye, Trash2,
  CheckCircle2, XCircle, ChevronLeft, ChevronRight, X,
  ShoppingCart, BarChart2, ArrowRight, Package, Upload,
  Mail, Send, Settings, AlertCircle, RotateCcw, Check, Layers, Edit2, Save, FileSpreadsheet, History, Scissors
} from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat, pesanGalat } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import HistoryModal from '../components/HistoryModal'
import KpiStrip, { rincianBV } from '../components/KpiStrip'
import TombolPratinjau from '../components/TombolPratinjau'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { KotakCari, PilihSaring, RentangTanggal, TombolBersihkan } from '../components/Saring'
import { useConfirm } from '../components/ConfirmModal'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'

// ── Format ──────────────────────────────────────────────
import { fmtVol as fmtV, fmtNum as fmtN, fmtTglSlash as fmtTgl, fmtBulan, tglInput, hariIni } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { DaftarHalaman, PenjualanRow } from '../types/entities'
import Spinner from '../components/Spinner'
import { tinggiVh } from '../utils/tinggi'
import { usePopupTutup } from '../hooks/usePopupTutup'
import { useJebakFokus } from '../hooks/useJebakFokus'
import { TabRekapTransaksi } from './penjualan/TabRekapTransaksi'
import { TabRekapSKSHHK } from './penjualan/TabRekapSKSHHK'

/** Atribut dialog modal: fokus masuk & berputar di dalam, judul dibacakan pembaca layar. */
function useDialog() {
  const ref = useRef<HTMLDivElement>(null)
  const idJudul = useId()
  useJebakFokus(ref, true)
  return { idJudul, kotak: { ref, role: 'dialog', 'aria-modal': true, 'aria-labelledby': idJudul } as const }
}
// ── Modal Kirim Email ─────────────────────────────────────
function KirimEmailModal({ no_skshhk, defaultEmail='', onClose }: { no_skshhk: string; defaultEmail?: string; onClose: (...args: any[]) => any }) {
  const dlg = useDialog()
  usePopupTutup(onClose)
  const [email,   setEmail]   = useState(defaultEmail)
  const [catatan, setCatatan] = useState('')
  const [loading, setLoading] = useState(false)
  const [msg,     setMsg]     = useState<Rec | null>(null) // {ok, text}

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
    <div {...dlg.kotak} className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)'}}>
      <div className="w-full max-w-md rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Mail size={16} style={{color:'var(--c-accent)'}}/>
            <span id={dlg.idJudul} className="font-display font-bold" style={{color:'var(--c-text)'}}>Kirim Laporan via Email</span>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="text-xs px-3 py-2 rounded-lg font-mono font-bold"
            style={{background:'var(--c-accent3)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)'}}>
            {no_skshhk}
          </div>
          <div>
            <label className="label" htmlFor="pj-isian-1">Email Tujuan *</label>
            <input id="pj-isian-1" type="email" className="input" placeholder="contoh@email.com"
              value={email} onChange={e=>setEmail(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&handleKirim()}/>
          </div>
          <div>
            <label className="label" htmlFor="pj-isian-2">Catatan <span style={{color:'var(--c-text3)',fontWeight:400}}>(opsional)</span></label>
            <textarea id="pj-isian-2" className="input resize-none" rows={3}
              placeholder="Catatan tambahan dalam email…"
              value={catatan} onChange={e=>setCatatan(e.target.value)}/>
          </div>
          {msg && (
            <div className={`px-3 py-2.5 rounded-xl text-sm flex items-start gap-2 ${msg.ok?'':'font-medium'}`}
              style={{
                background: msg.ok ? 'var(--c-success-bg)' : 'var(--c-danger-bg)',
                color:      msg.ok ? 'var(--c-success)'    : 'var(--c-danger)',
                border:     `1px solid ${msg.ok ? 'var(--t-hijau-garis)' : 'var(--t-merah-garis)'}`,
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
function EmailConfigModal({ onClose }: { onClose: (...args: any[]) => any }) {
  const dlg = useDialog()
  usePopupTutup(onClose)
  const [cfg,     setCfg]     = useState({smtp_host:'',smtp_port:587,smtp_user:'',smtp_pass:'',from_name:'PUHH ITCI',from_email:'',use_tls:true,aktif:true,keterangan:''})
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [testing, setTesting] = useState(false)
  const [testEmail,setTestEmail]= useState('')
  const [msg,     setMsg]     = useState<Rec | null>(null)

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
      const payload: Rec = {...cfg}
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
      setMsg({ok: data.ok, text: data.ok ? `Email uji berhasil dikirim ke ${testEmail}` : data.error})
    } catch(e) {
      setMsg({ok:false, text: e.response?.data?.error||'Gagal test'})
    } finally { setTesting(false) }
  }

  const F = ({label, children}: { label: ReactNode; children: ReactNode }) => {
    const id = useId()
    return <div><label className="label" htmlFor={id}>{label}</label>
      {React.Children.toArray(children).map((c, i) => i === 0 && isValidElement(c) ? cloneElement(c as ReactElement<{ id?: string }>, { id }) : c)}</div>
  }

  return (
    <div {...dlg.kotak} className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.6)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex items-center gap-2">
            <Settings size={16} style={{color:'var(--c-accent)'}}/>
            <span id={dlg.idJudul} className="font-display font-bold" style={{color:'var(--c-text)'}}>Konfigurasi Email SMTP</span>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1 rounded" style={{color:'var(--c-text2)'}}><X size={16}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {loading ? (
            <div className="text-center py-8"><Spinner size={28} className="ld-tengah" /></div>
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
                    <div className="text-xs mt-1 flex items-center gap-1" style={{color:'var(--c-danger)'}}><AlertCircle size={12}/> Ini alamat email, bukan server SMTP</div>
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
              {/* Uji kirim */}
              <div className="rounded-xl p-3 space-y-2" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
                <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-text2)'}}>Uji kirim email</div>
                <div className="flex gap-2">
                  <input type="email" className="input text-sm flex-1" placeholder="Email tujuan test"
                    value={testEmail} onChange={e=>setTestEmail(e.target.value)}/>
                  <button onClick={handleTest} disabled={testing||!testEmail.trim()} className="btn btn-secondary btn-sm flex-shrink-0">
                    {testing ? <RefreshCw size={13} className="animate-spin"/> : <><Send size={13}/> Kirim uji</>}
                  </button>
                </div>
              </div>
              {msg && (
                <div className="px-3 py-2 rounded-xl text-sm flex items-center gap-2"
                  style={{background:msg.ok?'var(--c-success-bg)':'var(--c-danger-bg)',
                          color:msg.ok?'var(--c-success)':'var(--c-danger)',
                          border:`1px solid ${msg.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}`}}>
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
// ── Koreksi data penjualan yang salah input (superadmin) ─────────
function KoreksiSKSHHK({ data, onBatal, onSimpan }: { data: Rec; onBatal: () => void; onSimpan: (noBaru: string) => void }) {
  const [customers, setCustomers] = useState<Rec[]>([])
  const [f, setF] = useState({
    no_skshhk: data.no_skshhk || '', no_dkb: data.no_dkb || '', tanggal_skshhk: tglInput(data.tanggal),
    id_customer: data.id_customer ?? null as number | null, pembeli: data.pembeli || '', po_perjanjian: data.po_perjanjian || '',
  })
  // kosong = semua baris SKSHHK
  const [pilih, setPilih] = useState<Set<number>>(new Set())
  const [simpan, setSimpan] = useState(false)
  const konfirmasi = useConfirm()
  useEffect(() => { api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {}) }, [])
  const cust = customers.find(c => c.value === f.id_customer)
  const batang: Rec[] = data.batang || []
  const tukar = (id: number) => setPilih(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const kirim = async () => {
    if (!f.no_skshhk.trim() || !f.tanggal_skshhk || !f.pembeli.trim()) { toast.error('No. SKSHHK, tanggal, dan pembeli wajib diisi'); return }
    const lama: Rec = { no_skshhk: data.no_skshhk || '', no_dkb: data.no_dkb || '', tanggal_skshhk: tglInput(data.tanggal),
      pembeli: data.pembeli || '', po_perjanjian: data.po_perjanjian || '' }
    const label: Rec = { no_skshhk: 'No. SKSHHK', no_dkb: 'No. DKB', tanggal_skshhk: 'Tanggal', pembeli: 'Pembeli', po_perjanjian: 'No. PO' }
    const beda = Object.keys(label).filter(k => String((f as Rec)[k] ?? '').trim() !== String(lama[k]).trim())
      .map(k => `${label[k]}: ${lama[k] || '-'} → ${(f as Rec)[k] || '-'}`)
    if (!beda.length) { toast.error('Belum ada yang diubah'); return }
    if (!await konfirmasi({ title: 'Simpan koreksi?',
        message: `${pilih.size || batang.length} baris penjualan diubah:\n${beda.join('\n')}`,
        confirmText: 'Simpan koreksi', variant: 'warn' })) return
    setSimpan(true)
    try {
      const { data: h } = await api.put(`/penjualan/skshhk/${encodeURIComponent(data.no_skshhk)}`, { ...f, ids: [...pilih] })
      toast.success(`${h.diubah} baris penjualan dikoreksi`)
      onSimpan(f.no_skshhk.trim())
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan koreksi') } finally { setSimpan(false) }
  }

  return (
    <div className="space-y-3">
      <div className="text-xs rounded-lg p-2" style={{ background: 'var(--c-warn-bg, var(--c-accent3))', color: 'var(--c-text2)' }}>
        Koreksi superadmin. Perubahan tercatat di Audit Log. Tidak mencentang batang = berlaku untuk semua {batang.length} batang SKSHHK ini.
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="pj-isian-3">No. SKSHHK</label>
          <input id="pj-isian-3" className="input font-mono" value={f.no_skshhk} onChange={e => setF({ ...f, no_skshhk: e.target.value })} /></div>
        <div><label className="label" htmlFor="pj-isian-4">No. DKB</label>
          <input id="pj-isian-4" className="input font-mono" value={f.no_dkb} onChange={e => setF({ ...f, no_dkb: e.target.value })} /></div>
        <div><label className="label" htmlFor="pj-isian-5">Tanggal SKSHHK</label>
          <input id="pj-isian-5" type="date" className="input" value={f.tanggal_skshhk} onChange={e => setF({ ...f, tanggal_skshhk: e.target.value })} /></div>
        <div><label className="label" htmlFor="pj-isian-6">Pembeli</label>
          <select id="pj-isian-6" className="input" value={f.id_customer ?? ''} onChange={e => {
            const c = customers.find(x => x.value === +e.target.value)
            setF({ ...f, id_customer: c ? c.value : null, pembeli: c ? c.label : f.pembeli })
          }}>
            {!cust && <option value="">{f.pembeli || '— Pilih pembeli —'}</option>}
            {customers.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select></div>
        <div className="col-span-2"><label className="label" htmlFor="pj-isian-7">No. PO / Perjanjian</label>
          <input id="pj-isian-7" className="input font-mono" list="koreksi-po" value={f.po_perjanjian} onChange={e => setF({ ...f, po_perjanjian: e.target.value })} />
          <datalist id="koreksi-po">{(cust?.po_list || []).map((p: Rec) => <option key={p.id} value={p.no} />)}</datalist>
          <div className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>Daftar berisi kontrak aktif; nomor kontrak lama boleh diketik.</div></div>
      </div>
      <div className="card overflow-hidden max-h-56 overflow-y-auto">
        <table className="tbl">
          <thead><tr><th style={{ width: 28 }}></th><th>ID Batang</th><th>Blok</th><th>No. PO tersimpan</th><th className="num">Volume (m³)</th></tr></thead>
          <tbody>{batang.map(b => (
            <tr key={b.id} onClick={() => tukar(b.id)} style={{ cursor: 'pointer' }}>
              <td><input type="checkbox" aria-label={`Pilih ${b.id_kayu}`} checked={pilih.has(b.id)} onChange={() => tukar(b.id)} onClick={e => e.stopPropagation()} /></td>
              <td className="font-mono text-xs">{b.id_kayu}</td>
              <td className="font-mono text-xs">{b.kode_blok || '-'}</td>
              <td className="font-mono text-xs">{b.po_perjanjian || '-'}</td>
              <td className="num font-mono">{fmtV(b.volume_jual)}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn btn-secondary btn-sm" onClick={onBatal}>Batal</button>
        <button className="btn btn-primary btn-sm" disabled={simpan} onClick={kirim}>
          {simpan ? 'Menyimpan…' : `Simpan koreksi (${pilih.size || batang.length} batang)`}
        </button>
      </div>
    </div>
  )
}

function SKSHHKDetailModal({ no_skshhk: noAwal, onClose, onUbah }: { no_skshhk: string; onClose: (...args: any[]) => any; onUbah?: () => void }) {
  const dlg = useDialog()
  usePopupTutup(onClose)
  const { hasRole } = useAuth()
  const [no_skshhk, setNo]      = useState(noAwal)
  const [data, setData]         = useState<Rec | null>(null)
  const [loading, setLoading]   = useState(true)
  const [showEmail, setShowEmail] = useState(false)
  const [koreksi, setKoreksi]   = useState(false)
  const [muatUlang, setMuatUlang] = useState(0)
  useEffect(() => {
    api.get(`/penjualan/skshhk/${encodeURIComponent(no_skshhk)}`)
      .then(r=>setData(r.data)).catch(()=>setData(null)).finally(()=>setLoading(false))
  }, [no_skshhk, muatUlang])

  return (
    <div {...dlg.kotak} className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)'}}>
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <h2 id={dlg.idJudul} className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>Detail SKSHHK</h2>
            <p className="font-mono text-xs mt-0.5" style={{color:'var(--c-accent)'}}>{no_skshhk}</p>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="text-center py-12"><Spinner size={30} className="ld-tengah" /></div>
          ) : !data ? (
            <div className="text-center py-12 text-sm" style={{color:'var(--c-text2)'}}>Data tidak ditemukan</div>
          ) : koreksi ? (
            <KoreksiSKSHHK data={data} onBatal={() => setKoreksi(false)}
              onSimpan={noBaru => { setKoreksi(false); setNo(noBaru); setMuatUlang(n => n + 1); onUbah?.() }} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 mb-5">
                {[
                  ['Pembeli',    data.pembeli],
                  ['No. PO / Perjanjian', data.po_perjanjian || '-'],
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
              <div className="card overflow-hidden">
                <table className="tbl">
                  <thead>
                    <tr><th>#</th><th>ID Batang</th><th>Jenis</th><th className="num">Volume (m³)</th><th>Blok</th></tr>
                  </thead>
                  <tbody>
                    {data.batang?.map((b: Rec,i: number)=>(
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
          {data && !koreksi && (
            <div className="flex gap-2">
              {hasRole('superadmin') && (
                <button onClick={() => setKoreksi(true)} className="btn btn-secondary btn-sm">
                  <Edit2 size={13}/> Koreksi data
                </button>
              )}
              <button onClick={()=>setShowEmail(true)}
                className="btn btn-secondary btn-sm">
                <Mail size={13}/> Kirim Email
              </button>
              <button onClick={()=>window.open(`/api/laporan/rekap-skshhk/${encodeURIComponent(no_skshhk)}/download`,'_blank')}
                className="btn btn-primary btn-sm">
                <Download size={13}/> Unduh .docx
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
function POSelect({ id, customer, value, onChange }: { id?: string; customer: Rec | null | undefined; value: any; onChange: (...args: any[]) => any }) {
  const [manual, setManual] = useState(false)

  // hanya PO/Kontrak berstatus Aktif (server sudah menyaring); No. Kontrak/PO lama di kartu pembeli tidak ditawarkan
  const options: string[] = []
  ;(customer?.po_list || []).forEach((p: Rec) => {
    if (p.no && !options.includes(p.no)) options.push(p.no)
  })

  // Jika tidak ada opsi, tampilkan input biasa
  if (!customer || options.length === 0) {
    return (
      <input id={id} className="input font-mono" placeholder="Isi manual jika ada"
        value={value} onChange={e=>onChange(e.target.value)}/>
    )
  }

  if (manual) {
    return (
      <div className="flex gap-2">
        <input id={id} className="input font-mono flex-1" placeholder="Ketik No. PO…"
          value={value} onChange={e=>onChange(e.target.value)} autoFocus/>
        <button type="button" className="btn btn-secondary btn-sm px-3 flex-shrink-0"
          onClick={()=>setManual(false)}>
          <RotateCcw size={13}/> Pilih dari daftar
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <select id={id} className="input font-mono"
        value={options.includes(value) ? value : ''}
        onChange={e => {
          if (e.target.value === '__manual__') { setManual(true); onChange('') }
          else onChange(e.target.value)
        }}>
        <option value="">- Pilih No. PO / Perjanjian -</option>
        {options.map(op => (
          <option key={op} value={op}>{op}</option>
        ))}
        <option value="__manual__">Ketik manual…</option>
      </select>
      {value && !options.includes(value) && (
        <div className="text-xs px-1" style={{color:'var(--c-text3)'}}>
          Input manual: <span className="font-mono font-semibold" style={{color:'var(--c-text)'}}>{value}</span>
        </div>
      )}
    </div>
  )
}

function InputSKSHHKModal({ onClose, onSaved, initialIds='', initialExtra=null }: { onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any; initialIds?: string; initialExtra?: Rec | null }) {
  const dlg = useDialog()
  // Simpan sebagian berhasil: dialog tetap terbuka supaya daftar batang yang gagal terbaca.
  // Menutup dialog dalam keadaan ini tetap memuat ulang daftar (lewat onSaved).
  const [hasilSebagian, setHasilSebagian] = useState<string | null>(null)
  const tutup = () => (hasilSebagian ? onSaved(hasilSebagian) : onClose())
  usePopupTutup(tutup)
  const KENDARAAN = ['TRUCK','TRUCK FUSO','LOGGING']
  const [step,     setStep]     = useState(1)
  const [header,   setHeader]   = useState({
    no_skshhk:'', no_dkb:'',
    tanggal_skshhk: hariIni(),
    pembeli: initialExtra?.pembeli || '',
    tujuan_skshhk: initialExtra?.tujuan || '',
    alat_angkut: initialExtra?.alat_angkut || '',
    jenis_kendaraan: initialExtra?.jenis_kendaraan || '',
    po_perjanjian:'',
    id_customer: null as number | null,
  })
  const [customers, setCustomers] = useState<Rec[]>([])
  const [batangInput, setBatangInput] = useState(initialIds)
  const [checked,    setChecked]    = useState<Rec[]>([])
  const [checking,   setChecking]   = useState(false)
  const [saving,     setSaving]     = useState(false)
  const [errMsg,     setErrMsg]     = useState('')

  useEffect(() => {
    api.get('/customer/dropdown').then(r=>setCustomers(r.data)).catch(()=>{})
  }, [])

  const selectedCust = customers.find(c=>c.value===header.id_customer)

  const handleCust = (id: string) => {
    const c = customers.find(x=>x.value===+id)
    if (c) {
      setHeader(h=>({...h, id_customer:+id, pembeli:c.label,
        tujuan_skshhk:c.label,
        // satu kontrak aktif = bawaan; lebih dari satu = dipilih per batang menurut bloknya
        po_perjanjian: (c.po_list || []).length === 1 ? c.po_list[0].no : '',
      }))
    } else {
      setHeader(h=>({...h, id_customer:null, pembeli:'', tujuan_skshhk:''}))
    }
  }

  const handleCek = async () => {
    const ids = batangInput.split(/[\n,\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
    // kepala dokumen diperiksa di sini, bukan baru saat Simpan di langkah 2
    const kurang = [!header.id_customer && !header.pembeli.trim() && 'Pembeli',
      !header.no_skshhk.trim() && 'No. SKSHHK', !header.tanggal_skshhk && 'Tanggal SKSHHK'].filter(Boolean)
    if (kurang.length) { setErrMsg(`${kurang.join(', ')} wajib diisi sebelum cek stok.`); return }
    if (!ids.length) { setErrMsg('Masukkan minimal 1 ID batang.'); return }
    if (ids.length > 500) { setErrMsg(`Maksimal 500 ID sekaligus (terisi ${ids.length}).`); return }
    const unik = [...new Set(ids)]
    setChecking(true); setErrMsg('')
    try {
      // satu permintaan untuk semua ID (basis data jauh: satu perjalanan per ID terlalu lama)
      const {data} = await api.post<Rec[]>('/penjualan/cek-stok', {ids: unik}, {silent:true})
      const ganda = ids.filter((id, i) => ids.indexOf(id) !== i)
      setChecked([...data, ...[...new Set(ganda)].map(id => ({
        id_kayu: id, tersedia: false, status: 'GANDA', pesan: 'ID ganda di daftar, hanya dihitung sekali',
      }))])
      setStep(2)
    } catch (e) {
      // gangguan jaringan/server ≠ "ID tidak ditemukan": tetap di langkah 1, daftar tidak hilang
      setErrMsg(pesanGalat(e, 'Cek stok gagal. Periksa koneksi lalu coba lagi.'))
    } finally { setChecking(false) }
  }

  const handleGantiPotongan = async (dibuckingId: string, potongan: Rec[]) => {
    const idPot = potongan.map(p => String(p.id))
    setChecking(true); setErrMsg('')
    try {
      const { data } = await api.post<Rec[]>('/penjualan/cek-stok', { ids: idPot }, { silent: true })
      setChecked(c => c.flatMap(r => r.id_kayu === dibuckingId ? data : [r]))
      const lines = batangInput.split(/[\n,\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
      setBatangInput(lines.flatMap(id => id === dibuckingId.toUpperCase() ? idPot : [id]).join('\n'))
    } catch (e) {
      setErrMsg(pesanGalat(e, 'Cek stok potongan gagal. Periksa koneksi lalu coba lagi.'))
    } finally { setChecking(false) }
  }

  // PO bawaan per batang = satu-satunya kontrak aktif pembeli yang memuat blok batang itu; selain itu PO kepala
  const poBatang = (r: Rec): string => {
    const blok = String(r.batang?.kode_blok || '').trim().toLowerCase()
    const cocok = blok ? (selectedCust?.po_list || []).filter((p: Rec) => (p.blok || []).includes(blok)) : []
    return cocok.length === 1 ? cocok[0].no : header.po_perjanjian
  }

  const handleSimpan = async () => {
    // Auto-expand DIBUCKING batang ke potongan aktifnya
    const batangList = checked.flatMap(r => {
      const po_perjanjian = poBatang(r)
      if (r.tersedia) return [{id_kayu: r.id_kayu, po_perjanjian}]
      if (r.status === 'DIBUCKING' && r.potongan_aktif?.length > 0)
        return r.potongan_aktif.map((p: Rec) => ({id_kayu: p.id, po_perjanjian}))
      return []
    })
    const tanpaPo = checked.filter(r => (r.tersedia || r.status === 'DIBUCKING') && !poBatang(r))
    if (tanpaPo.length && (selectedCust?.po_list || []).length > 0) {
      setErrMsg('Blok batang berikut tidak ada di kontrak aktif pembeli ini; pilih No. PO / Perjanjian di langkah 1:\n' +
        tanpaPo.map(r => `${r.id_kayu} (blok ${r.batang?.kode_blok || '-'})`).join('\n')); return
    }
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
        const detail = (data.error_detail || []).map((e: Rec) => `${e.id_kayu}: ${e.error}`).join('\n')
        setErrMsg(`${data.inserted} batang tersimpan, ${data.errors} gagal:\n${detail}`)
        if (data.inserted > 0) setHasilSebagian(`${data.inserted} batang dijual - SKSHHK: ${header.no_skshhk} (${data.errors} gagal)`)
        return
      }
      onSaved(`${data.inserted} batang berhasil dijual - SKSHHK: ${header.no_skshhk}`, header.no_skshhk)
      onClose()
    } catch(e) {
      const errData = e.response?.data
      if (errData?.error_detail?.length) {
        const detail = errData.error_detail.map((x: Rec) => `${x.id_kayu}: ${x.error}`).join('\n')
        setErrMsg(`Semua gagal tersimpan:\n${detail}`)
      } else {
        setErrMsg(errData?.error || 'Gagal simpan')
      }
    } finally { setSaving(false) }
  }

  const daftarId = batangInput.split(/[\n,\s]+/).map(s=>s.trim().toUpperCase()).filter(Boolean)
  const jumlahId = { semua: daftarId.length, unik: new Set(daftarId).size }

  const tersedia = checked.filter(r => r.tersedia || (r.status === 'DIBUCKING' && r.potongan_aktif?.length > 0))
  const totalVol = checked.reduce((a,r) => {
    if (r.tersedia) return a + Number(r.batang?.volume_m3 || 0)
    if (r.status === 'DIBUCKING' && r.potongan_aktif?.length)
      return a + r.potongan_aktif.reduce((s: number,p: Rec) => s + Number(p.vol || 0), 0)
    return a
  }, 0)

  return (
    <div {...dlg.kotak} className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)'}}>
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div>
            <h2 id={dlg.idJudul} className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>Input Penjualan - SKSHHK</h2>
            <div className="flex items-center gap-2 mt-1">
              {['Header SKSHHK','Cek & Konfirmasi'].map((s,i)=>(
                <div key={i} className="flex items-center gap-1.5 text-xs">
                  <div className="w-5 h-5 rounded-full flex items-center justify-center font-bold"
                    style={{background:step===i+1?'var(--c-accent)':'var(--c-border)',
                            color:step===i+1?'#fff':'var(--c-text3)'}}>
                    {step>i+1?<Check size={12}/>:i+1}
                  </div>
                  <span style={{color:step===i+1?'var(--c-accent)':'var(--c-text3)'}}>{s}</span>
                  {i===0&&<ArrowRight size={12} style={{color:'var(--c-text3)'}}/>}
                </div>
              ))}
            </div>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={tutup} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errMsg && (
            <div role="alert" className="rounded-xl p-3 text-sm font-semibold flex gap-2 whitespace-pre-line" style={{background:'var(--c-danger-bg)',color:'var(--c-danger)',border:'1px solid var(--t-merah-garis)'}}>
              <XCircle size={16} className="flex-shrink-0 mt-0.5" aria-hidden="true"/><span>{errMsg}</span>
            </div>
          )}

          {/* ── Step 1: Header ── */}
          {step===1 && (
            <div className="space-y-4">
              {/* Customer */}
              <div>
                <label className="label" htmlFor="pj-isian-8">Pembeli *</label>
                <select id="pj-isian-8" className="input" value={header.id_customer||''} onChange={e=>handleCust(e.target.value)}>
                  <option value="">- Pilih pembeli -</option>
                  {customers.map(c=>(
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
              {/* Info customer terpilih */}
              {selectedCust && (
                <div className="rounded-xl p-3 text-xs space-y-1" style={{background:'var(--c-accent3)',border:'1px solid var(--c-accent2)'}}>
                  <div><span style={{color:'var(--c-text2)'}}>Kontrak aktif: </span>{(selectedCust.po_list || []).length
                    ? (selectedCust.po_list as Rec[]).map(p => <span key={p.id} className="font-mono font-bold mr-2">{p.no}</span>)
                    : <span style={{color:'var(--c-danger)'}}>tidak ada</span>}</div>
                  {selectedCust.no_iui&&<div><span style={{color:'var(--c-text2)'}}>IUI: </span><span className="font-mono">{selectedCust.no_iui}</span></div>}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="pj-isian-9">No. SKSHHK *</label>
                  <input id="pj-isian-9" className="input font-mono" placeholder="KB.C.XXXXXXX"
                    value={header.no_skshhk} onChange={e=>setHeader(h=>({...h,no_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label" htmlFor="pj-isian-10">No. DKB</label>
                  <input id="pj-isian-10" className="input font-mono" value={header.no_dkb} onChange={e=>setHeader(h=>({...h,no_dkb:e.target.value}))}/>
                </div>
                <div>
                  <label className="label" htmlFor="pj-isian-11">Tanggal SKSHHK *</label>
                  <input id="pj-isian-11" type="date" className="input" value={header.tanggal_skshhk} onChange={e=>setHeader(h=>({...h,tanggal_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label" htmlFor="pj-isian-12">No. PO / Perjanjian</label>
                  <POSelect id="pj-isian-12"
                    customer={customers.find(c=>c.value===header.id_customer)}
                    value={header.po_perjanjian}
                    onChange={(v: any)=>setHeader(h=>({...h,po_perjanjian:v}))}
                  />
                  <p className="text-xs mt-1" style={{color:'var(--c-text3)'}}>
                    Batang dari blok yang hanya ada di satu kontrak aktif memakai kontrak itu; selain itu memakai PO ini.
                  </p>
                </div>
                <div className="col-span-2">
                  <label className="label" htmlFor="pj-isian-13">Tujuan SKSHHK</label>
                  <input id="pj-isian-13" className="input" value={header.tujuan_skshhk} onChange={e=>setHeader(h=>({...h,tujuan_skshhk:e.target.value}))}/>
                </div>
                <div>
                  <label className="label" htmlFor="pj-isian-14">Identitas Alat Angkut</label>
                  <input id="pj-isian-14" className="input" value={header.alat_angkut}
                    onChange={e=>setHeader(h=>({...h,alat_angkut:e.target.value.toUpperCase()}))}
                    placeholder="No. polisi / nama alat angkut"/>
                </div>
                <div>
                  <div className="label" id="pj-jenis-kendaraan">Jenis Kendaraan</div>
                  <div className="flex gap-2" role="group" aria-labelledby="pj-jenis-kendaraan">
                    {KENDARAAN.map(k=>(
                      <button key={k} type="button" aria-pressed={header.jenis_kendaraan===k}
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
                <label className="label" htmlFor="pj-isian-15">ID Batang - satu per baris atau pisah spasi/koma</label>
                <textarea id="pj-isian-15" className="input font-mono text-xs h-28 resize-none"
                  placeholder={'K2025001\nK2025002\nK2025003\n...'} aria-describedby="pj-hitung-id"
                  value={batangInput} onChange={e=>setBatangInput(e.target.value)}
                  onKeyDown={e=>{ if (e.key==='Enter' && (e.ctrlKey||e.metaKey) && !checking) { e.preventDefault(); handleCek() } }}/>
                <div id="pj-hitung-id" className="text-xs mt-1 flex justify-between" style={{color:'var(--c-text2)'}}>
                  <span>{jumlahId.semua} ID{jumlahId.semua !== jumlahId.unik && ` (${jumlahId.unik} unik)`}</span>
                  <span>Ctrl+Enter = Cek stok</span>
                </div>
              </div>
            </div>
          )}

          {/* ── Step 2: Konfirmasi ── */}
          {step===2 && (
            <div className="space-y-4">
              {/* Kepala dokumen yang akan disimpan: terlihat tepat sebelum Simpan */}
              <div className="rounded-lg px-3 py-2 flex items-start gap-3 text-xs"
                style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
                <dl className="grid flex-1 gap-x-4 gap-y-1" style={{gridTemplateColumns:'auto 1fr auto 1fr'}}>
                  <dt style={{color:'var(--c-text2)'}}>No. SKSHHK</dt>
                  <dd className="font-mono font-semibold" style={{color:'var(--c-text)'}}>{header.no_skshhk}</dd>
                  <dt style={{color:'var(--c-text2)'}}>Tanggal</dt>
                  <dd style={{color:'var(--c-text)'}}>{fmtTgl(header.tanggal_skshhk)}</dd>
                  <dt style={{color:'var(--c-text2)'}}>Pembeli</dt>
                  <dd className="font-semibold" style={{color:'var(--c-text)'}}>{header.pembeli}</dd>
                  <dt style={{color:'var(--c-text2)'}}>No. PO</dt>
                  <dd style={{color:'var(--c-text)'}}>{header.po_perjanjian || ((selectedCust?.po_list || []).length > 1 ? 'Per batang, menurut blok' : '-')}</dd>
                  {(header.no_dkb || header.alat_angkut) && <>
                    <dt style={{color:'var(--c-text2)'}}>No. DKB</dt>
                    <dd className="font-mono" style={{color:'var(--c-text)'}}>{header.no_dkb || '-'}</dd>
                    <dt style={{color:'var(--c-text2)'}}>Alat angkut</dt>
                    <dd style={{color:'var(--c-text)'}}>{[header.alat_angkut, header.jenis_kendaraan].filter(Boolean).join(' · ') || '-'}</dd>
                  </>}
                </dl>
                {!hasilSebagian && (
                  <button type="button" onClick={()=>setStep(1)} className="btn btn-secondary btn-sm flex-shrink-0">
                    <Edit2 size={13}/> Ubah
                  </button>
                )}
              </div>
              {/* Summary */}
              <KpiStrip items={[
                { label: 'Tersedia', nilai: fmtN(tersedia.length), sub: 'batang', warna: 'var(--c-success)' },
                { label: 'Tidak tersedia', nilai: fmtN(checked.filter(r=>r.status!=='GANDA').length-tersedia.length), sub: 'batang', warna: 'var(--c-danger)' },
                { label: 'Total volume', nilai: fmtV(totalVol), sub: 'm³ akan dijual', warna: 'var(--c-accent)' },
              ]} />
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
                          ? `${r.batang?.jenis||''} · ${fmtV(r.batang?.volume_m3)} m³ · ${r.batang?.kode_blok||'-'} → PO ${poBatang(r)||'(belum dipilih)'}`
                          : isDibucking
                            ? `Dibucking - ${r.potongan_aktif.length} potongan aktif (akan dijual otomatis)`
                            : r.pesan}
                      </span>
                    </div>
                    {isDibucking && (
                      <div className="mt-1.5 pl-6 space-y-1">
                        <div className="text-xs flex flex-wrap gap-1">
                          {r.potongan_aktif.map((p: Rec)=>(
                            <span key={p.id} className="px-1.5 py-0.5 rounded font-mono"
                              style={{background:'var(--c-surface)',color:'var(--c-accent)',border:'1px solid var(--c-accent2)',fontSize:'11px'}}>
                              {p.id} <span style={{color:'var(--c-text3)'}}>{fmtV(p.vol)}m³</span>
                            </span>
                          ))}
                        </div>
                        <div className="text-xs" style={{color:'var(--c-text2)'}}>
                          Batang ini sudah dipotong. Semua potongan aktif di atas ikut dijual saat Simpan; ganti hanya bila ingin melihat tiap potongan sebagai baris sendiri.
                        </div>
                        <button onClick={()=>handleGantiPotongan(r.id_kayu, r.potongan_aktif)} disabled={checking}
                          className="btn btn-secondary btn-sm">
                          Ganti baris ini dengan ID potongannya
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
          {hasilSebagian
            ? <button onClick={tutup} className="btn btn-primary">Selesai</button>
            : step===2
            ? <button onClick={()=>setStep(1)} className="btn btn-secondary"><ChevronLeft size={14}/> Kembali</button>
            : <button onClick={onClose} className="btn btn-secondary">Batal</button>}
          {step===1 && (
            <button onClick={handleCek} disabled={checking||!batangInput.trim()} className="btn btn-primary">
              {checking?<><RefreshCw size={14} className="animate-spin"/> Mengecek {new Set(batangInput.split(/[\n,\s]+/).filter(Boolean).map(x=>x.toUpperCase())).size} ID…</>:<>Cek Stok <ArrowRight size={14}/></>}
            </button>
          )}
          {step===2 && !hasilSebagian && (
            <button onClick={handleSimpan} disabled={saving||!tersedia.length} className="btn btn-primary">
              {saving?<><RefreshCw size={14} className="animate-spin"/> Menyimpan…</>
                     :<><ShoppingCart size={14}/> Simpan {
                        checked.reduce((n,r)=>
                          r.tersedia ? n+1 :
                          (r.status==='DIBUCKING'&&r.potongan_aktif?.length) ? n+r.potongan_aktif.length : n
                        , 0)
                      } batang</>}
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
/** Keadaan galat muat tabel: pesan + Muat ulang (bukan tabel kosong yang menyesatkan). */
function GalatMuat({ pesan, ulang }: { pesan: string; ulang: () => void }) {
  return (
    <span role="alert" className="inline-flex items-center gap-2" style={{ color:'var(--c-danger)' }}>
      <AlertCircle size={14}/> {pesan}
      <button type="button" className="btn btn-secondary btn-sm" onClick={ulang}><RefreshCw size={13}/> Muat ulang</button>
    </span>
  )
}

function UploadSKSHHKModal({ onClose, onSaved }: { onClose: (...args: any[]) => any; onSaved: (...args: any[]) => any }) {
  const dlg = useDialog()
  usePopupTutup(onClose)
  const [file,    setFile]    = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [result,  setResult]  = useState<Rec | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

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
      setResult({ ok:false, msg: e.response?.data?.error||'Unggah gagal', error_detail:[] })
    } finally { setLoading(false) }
  }

  return (
    <div {...dlg.kotak} className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background:'rgba(15,23,42,0.55)' }}>
      <div className="w-full max-w-xl rounded-2xl overflow-hidden"
        style={{ background:'var(--c-surface)', boxShadow:'var(--shadow-lg)' }}>
        <div className="flex items-center justify-between px-6 py-4"
          style={{ borderBottom:'1px solid var(--c-border)', background:'var(--c-surface2)' }}>
          <div>
            <h2 id={dlg.idJudul} className="font-display font-bold text-lg" style={{ color:'var(--c-text)' }}>Unggah Excel Penjualan</h2>
          </div>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1.5 rounded-lg" style={{ color:'var(--c-text2)' }}><X size={18}/></button>
        </div>
        <div className="p-6 space-y-4">
          <div className="flex items-center gap-3">
            <button onClick={doTemplate} className="btn btn-secondary btn-sm flex-shrink-0"><Download size={13}/> Unduh templat</button>
            <span className="text-xs" style={{ color:'var(--c-text2)' }}>7 kolom: ID Batang · No. SKSHHK · No. DKB · Tanggal · Pembeli · Tujuan · No. PO</span>
          </div>
          <div className="rounded-xl p-3 text-xs space-y-1"
            style={{ background:'var(--t-kuning-bg)', border:'1px solid var(--t-kuning-garis)', color:'var(--t-kuning-tx)' }}>
            <div className="font-bold flex items-center gap-1"><AlertCircle size={13}/> Aturan</div>
            <div>• Kolom wajib: <strong>ID Batang, No.SKSHHK, Tanggal, Pembeli</strong></div>
            <div>• Batang harus berstatus AKTIF di Data LHP</div>
            <div>• Volume diambil otomatis dari data LHP</div>
            <div>• Batang yang sudah terjual akan dilewati</div>
          </div>
          {!result && (
            <div onClick={() => inputRef.current?.click()}
              className="rounded-lg border border-dashed p-5 text-center cursor-pointer"
              style={{ borderColor:file?'var(--c-success)':'var(--c-border)', background:file?'var(--c-success-bg)':'var(--c-surface2)' }}>
              <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden"
                onChange={e => { setFile(e.target.files?.[0] ?? null); setResult(null) }}/>
              {file ? (
                <><CheckCircle2 size={22} className="mx-auto mb-1" style={{ color:'var(--c-success)' }}/>
                <div className="font-bold text-sm" style={{ color:'var(--c-success)' }}>{file.name}</div>
                <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>{(file.size/1024).toFixed(1)} KB · Klik untuk ganti</div></>
              ) : (
                <><Upload size={22} className="mx-auto mb-1" style={{ color:'var(--c-text3)' }}/>
                <div className="font-bold text-sm" style={{ color:'var(--c-text)' }}>Klik untuk pilih berkas Excel</div>
                <div className="text-xs mt-1" style={{ color:'var(--c-text2)' }}>.xlsx saja</div></>
              )}
            </div>
          )}
          {result && (
            <div className="rounded-xl p-4 space-y-3"
              style={{ background:result.ok?'var(--c-success-bg)':'var(--c-danger-bg)', border:`1px solid ${result.ok?'var(--t-hijau-garis)':'var(--t-merah-garis)'}` }}>
              <div className="flex items-center gap-2">
                {result.ok ? <CheckCircle2 size={20} style={{ color:'var(--c-success)' }}/> : <XCircle size={20} style={{ color:'var(--c-danger)' }}/>}
                <span className="font-bold text-sm" style={{ color:result.ok?'var(--c-success)':'var(--c-danger)' }}>
                  {result.ok ? `Unggah selesai: ${result.inserted} batang dijual` : result.msg||'Unggah gagal'}
                </span>
              </div>
              {result.ok && (
                <div className="grid grid-cols-3 gap-2">
                  {[['Berhasil',result.inserted,'var(--c-success)'],['Dilewati',result.skipped||0,'var(--c-warn)'],['Gagal',result.errors,'var(--c-danger)']].map(([l,v,c])=>(
                    <div key={l} className="text-center p-2 rounded-lg" style={{ background:'var(--c-surface)' }}>
                      <div className="font-bold text-lg font-mono" style={{ color:c }}>{v}</div>
                      <div className="text-xs" style={{ color:'var(--c-text2)' }}>{l}</div>
                    </div>
                  ))}
                </div>
              )}
              {result.skipped_detail?.length > 0 && (
                <div>
                  <div className="text-xs font-bold mb-1" style={{ color:'var(--c-warn)' }}>Dilewati ({result.skipped_detail.length} ditampilkan):</div>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {result.skipped_detail.map((e: Rec,i: number) => (
                      <div key={i} className="text-xs px-2 py-1 rounded"
                        style={{ background:'rgba(217,119,6,0.08)', color:'var(--t-oranye-tx)' }}>
                        <span className="font-bold">{e.id_kayu}:</span> {e.alasan}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {result.error_detail?.length > 0 && (
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {result.error_detail.map((e: Rec,i: number) => (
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
              <button onClick={()=>{ setResult(null); setFile(null) }} className="btn btn-secondary">Unggah berkas lain</button>
              <button onClick={()=>{ onSaved(`${result.inserted||0} batang berhasil dijual${result.skipped>0?' ('+result.skipped+' dilewati)':''}`); onClose() }} className="btn btn-primary">Selesai</button>
            </>
          ) : (
            <>
              <button onClick={onClose} className="btn btn-secondary">Tutup</button>
              <button onClick={doUpload} disabled={!file||loading} className="btn btn-primary">
                {loading ? <><RefreshCw size={14} className="animate-spin"/> Memproses…</> : <><Upload size={14}/> Unggah</>}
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
// ══════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════
// PENJUALAN STAPEL METER PANEL
// ══════════════════════════════════════════════════════════
function PenjualanStapelPanel({ canEdit }: { canEdit?: boolean }) {
  const konfirmasi = useConfirm()
  const fmtV2   = fmtV
  const fmtTgl2 = fmtTgl

  const [rows,      setRows]      = useState<Rec[]>([])
  const [total,     setTotal]     = useState(0)
  const [page,      setPage]      = useState(1)
  const [pages,     setPages]     = useState(1)
  const [loading,   setLoading]   = useState(false)
  const [q,         setQ]         = useState('')
  const [inputQ,    setInputQ]    = useState('')
  const [form,      setForm]      = useState<Rec | null>(null)
  const [saving,    setSaving]    = useState(false)
  const [summary,   setSummary]   = useState<Rec | null>(null)
  const [customers, setCustomers] = useState<Rec[]>([])

  useEffect(() => {
    api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {})
  }, [])

  const selectedCust = form ? customers.find(c => c.value === form.id_customer) : null

  const handleCustStapel = (id: string) => {
    const c = customers.find(x => x.value === +id)
    if (c) {
      setForm(f => ({
        ...f,
        id_customer: +id,
        tujuan: f?.tujuan || c.label,
        no_po: f?.no_po || c.no_po || '',
      }))
    } else {
      setForm(f => ({ ...f, id_customer: null }))
    }
  }

  const emptyForm = {
    id_customer: null,
    no_skshhk: '', no_dkb: '', no_po: '',
    tanggal: hariIni(),
    tujuan: '', alamat: '', lokasi_bongkar: '',
    jenis: '', volume: '', keterangan: ''
  }

  const [galatMuat, setGalatMuat] = useState('')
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
      setRows(data.data); setTotal(data.pagination.total); setPages(data.pagination.total_pages); setGalatMuat('')
    } catch (e) { setRows([]); setGalatMuat(pesanGalat(e, 'Data penjualan stapel gagal dimuat.')) } finally { setLoading(false) }
  }, [page, q])

  useEffect(() => { load(); loadSummary() }, [load, loadSummary])

  const applySearch = (e: FormEvent) => { e.preventDefault(); setQ(inputQ); setPage(1) }

  const doSave = async () => {
    const d = form
    if (!d) return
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
      tampilGalat(err, 'Gagal menyimpan')
    } finally { setSaving(false) }
  }

  const doDelete = async (r: Rec) => {
    if (!await konfirmasi({ title: 'Hapus penjualan stapel',
        message: `Hapus penjualan stapel ${r.no_skshhk} (${fmtV2(r.volume)} m³ ke ${r.tujuan || '-'})?`,
        confirmText: 'Hapus penjualan', variant: 'danger' })) return
    try {
      await api.delete(`/stapel-meter/penjualan/${r.id}`)
      toast.success('Data dihapus'); load(1); loadSummary()
    } catch (err) { tampilGalat(err, 'Gagal hapus') }
  }

  const sm = summary?.summary
  const COLS = canEdit ? 10 : 9

  return (
    <div className="space-y-4">
      {/* Summary KPI */}
      {sm && (
        <KpiStrip items={[
          { label: 'Total transaksi', nilai: fmtN(sm.total_transaksi,0), sub: 'transaksi', warna: 'var(--c-accent)' },
          { label: 'Total SKSHHK', nilai: fmtN(sm.total_skshhk,0), sub: 'dokumen', warna: 'var(--c-blue)' },
          { label: 'Total volume', nilai: fmtV(sm.total_volume), sub: 'm³ terjual', warna: 'var(--c-success)' },
          { label: 'Total pembeli', nilai: fmtN(sm.total_pembeli,0), sub: 'tujuan', warna: 'var(--c-warn)' },
        ]} />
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
                {(summary?.per_jenis || []).map((r: Rec, i: number) => (
                  <tr key={i}>
                    <td className="font-medium text-sm">{r.jenis}</td>
                    <td className="num font-mono">{fmtN(r.transaksi,0)}</td>
                    <td className="num font-mono font-bold" style={{ color:'var(--c-success)' }}>{fmtV(r.volume)}</td>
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
          <button aria-label="Cari" title="Cari" type="submit" className="btn btn-secondary btn-sm"><Search size={13}/></button>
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
            <button aria-label="Tutup" title="Tutup" onClick={() => setForm(null)} className="p-1 rounded" style={{ color:'var(--c-text2)' }}><X size={15}/></button>
          </div>

          {/* Customer */}
          <div>
            <label className="label" htmlFor="pj-isian-19">Pembeli</label>
            <select id="pj-isian-19" className="input w-full" value={form.id_customer || ''} onChange={e => handleCustStapel(e.target.value)}>
              <option value="">- Pilih pembeli (opsional) -</option>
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
              <label className="label" htmlFor="pj-isian-20">No SKSHHK *</label>
              <input id="pj-isian-20" className="input w-full font-mono" placeholder="cth: SKSHHK-2026-001"
                value={form.no_skshhk} onChange={e => setForm(f => ({ ...f, no_skshhk: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-21">No DKB</label>
              <input id="pj-isian-21" className="input w-full font-mono" placeholder="Nomor DKB"
                value={form.no_dkb} onChange={e => setForm(f => ({ ...f, no_dkb: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-22">No PO / Kontrak</label>
              <POSelect id="pj-isian-22"
                customer={selectedCust}
                value={form.no_po}
                onChange={(v: any) => setForm(f => ({ ...f, no_po: v }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-23">Tanggal *</label>
              <input id="pj-isian-23" type="date" className="input w-full" value={form.tanggal}
                onChange={e => setForm(f => ({ ...f, tanggal: e.target.value }))}/>
            </div>
          </div>

          {/* Baris 2: tujuan & lokasi */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="pj-isian-24">Tujuan / Pembeli</label>
              <input id="pj-isian-24" className="input w-full" placeholder="Nama perusahaan / pembeli"
                value={form.tujuan} onChange={e => setForm(f => ({ ...f, tujuan: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-25">Alamat</label>
              <input id="pj-isian-25" className="input w-full" placeholder="Alamat tujuan"
                value={form.alamat} onChange={e => setForm(f => ({ ...f, alamat: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-26">Lokasi Bongkar</label>
              <input id="pj-isian-26" className="input w-full" placeholder="Lokasi / tempat bongkar"
                value={form.lokasi_bongkar} onChange={e => setForm(f => ({ ...f, lokasi_bongkar: e.target.value }))}/>
            </div>
          </div>

          {/* Baris 3: kayu */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="pj-isian-27">Jenis *</label>
              <input id="pj-isian-27" className="input w-full" placeholder="cth: Meranti Merah"
                value={form.jenis} onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-28">Volume (m³) *</label>
              <input id="pj-isian-28" type="number" step="0.01" className="input w-full" placeholder="0.00"
                value={form.volume} onChange={e => setForm(f => ({ ...f, volume: e.target.value }))}/>
            </div>
            <div>
              <label className="label" htmlFor="pj-isian-29">Keterangan</label>
              <input id="pj-isian-29" className="input w-full" placeholder="Opsional"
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
                  <Spinner size={26} className="ld-tengah mb-2" />
                </td></tr>
              ) : galatMuat ? (
                <tr><td colSpan={COLS} className="text-center py-10"><GalatMuat pesan={galatMuat} ulang={() => load(page)}/></td></tr>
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
                  <td className="num font-mono font-bold" style={{ color:'var(--c-success)' }}>{fmtV2(r.volume)}</td>
                  {canEdit && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button aria-label="Ubah" title="Ubah" onClick={() => setForm({ ...r, volume: String(r.volume), no_po: r.no_po||'', alamat: r.alamat||'', lokasi_bongkar: r.lokasi_bongkar||'' })}
                          className="p-1.5 rounded hover:bg-[var(--c-surface2)]" style={{ color:'var(--c-accent)' }}>
                          <Edit2 size={12}/>
                        </button>
                        <button aria-label="Hapus" title="Hapus" onClick={() => doDelete(r)}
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
            <button aria-label="Halaman sebelumnya" title="Halaman sebelumnya" className="page-btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14}/></button>
            {Array.from({ length: Math.min(7, pages) }, (_, i) => {
              const tp = pages; const pp = page
              let p = tp <= 7 || pp <= 4 ? i + 1 : pp >= tp - 3 ? tp - 6 + i : pp - 3 + i
              return <button key={p} className={`page-btn ${page === p ? 'active' : ''}`} onClick={() => setPage(p)}>{p}</button>
            })}
            <button aria-label="Halaman berikutnya" title="Halaman berikutnya" className="page-btn" disabled={page >= pages} onClick={() => setPage(p => p + 1)}><ChevronRight size={14}/></button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function PenjualanPage() {
  const { hasRole, user }             = useAuth()
  const konfirmasi                    = useConfirm()
  // sama dengan butuh_edit di server: admin = pengawas, tidak boleh mengubah/menghapus transaksi
  const bolehUbah = user?.role === 'operator' || user?.role === 'superadmin'
  const [rows,    setRows]            = useState<PenjualanRow[]>([])
  const [pg,      setPg]              = useState({page:1,total:0,total_pages:1})
  const [perPage, setPerPage]         = useState(50)
  const [loading, setLoading]         = useState(true)
  const [stats,   setStats]           = useState<Rec | null>(null)
  const [filter,  setFilter]          = useState({q:'',tgl_dari:'',tgl_ke:'',pembeli:'',tujuan:'',sort:'tanggal_skshhk',dir:'desc'})
  const [modal,   setModal]           = useState<Rec | 'tambah' | 'upload' | null>(null) // null | 'tambah' | 'upload' | {skshhk: no}
  const [initialIds, setInitialIds]   = useState('')
  const [initialExtra, setInitialExtra] = useState<Rec | null>(null)
  const [tab,     setTab]             = useTabUrl('data', ['data','rekap','rekap_skshhk','stapel_jual'])
  // KPI memakan ruang layar; tabel yang dikerjakan operator lebih dulu.
  const [showEmailCfg, setShowEmailCfg] = useState(false)
  const [showHistory,  setShowHistory]  = useState(false)
  const [historyRec,   setHistoryRec]   = useState<Rec | null>(null)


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


  const urutMuat = useRef(0)
  const [galatMuat, setGalatMuat] = useState('')
  const load = useCallback(async (page=1) => {
    // isian Tujuan memuat ulang tiap ketikan → abaikan jawaban lama yang datang belakangan
    const ke = ++urutMuat.current
    setLoading(true)
    try {
      const {data} = await api.get<DaftarHalaman<PenjualanRow>>('/penjualan', {params:{page,per_page:perPage,...filter}})
      if (ke !== urutMuat.current) return
      setRows(data.data); setPg(data.pagination)
      setGalatMuat('')
    } catch (e) {
      if (ke === urutMuat.current) { setRows([]); setGalatMuat(pesanGalat(e, 'Data penjualan gagal dimuat.')) }
    } finally { if (ke === urutMuat.current) setLoading(false) }
  }, [filter, perPage])

  const muatStats = useCallback(() => { api.get('/penjualan/stats').then(r=>setStats(r.data)).catch(()=>{}) }, [])

  useEffect(() => {
    muatStats()
    // Cek apakah ada ID dari halaman QR
    const qrIds = sessionStorage.getItem('sipuhh_qr_ids')
    if (qrIds) {
      sessionStorage.removeItem('sipuhh_qr_ids')
      setInitialIds(qrIds)
      const ex = sessionStorage.getItem('sipuhh_qr_extra')
      if (ex) { try { setInitialExtra(JSON.parse(ex)) } catch {} ; sessionStorage.removeItem('sipuhh_qr_extra') }
      setModal('tambah')
    }
  }, [muatStats])
  useEffect(() => { load(1) }, [load])

  // Penyaring menetap di panel kiri supaya tabel memakai seluruh lebar layar.
  // panel hanya untuk tab Data: tab rekap & stapel punya penyaringnya sendiri
  usePanelSamping(tab === 'data' ? (
    <>
      <GrupPanel label="Pencarian" aktif={filter.q ? 1 : 0}>
        <KotakCari value={filter.q} onCari={v => setFilter(f => ({ ...f, q: v }))} placeholder="ID batang, SKSHHK, pembeli…" />
      </GrupPanel>

      <GrupPanel label="Periode" aktif={(filter.tgl_dari || filter.tgl_ke) ? 1 : 0}>
        <RentangTanggal dari={filter.tgl_dari} sampai={filter.tgl_ke}
          onDari={v => setFilter(f => ({ ...f, tgl_dari: v }))} onSampai={v => setFilter(f => ({ ...f, tgl_ke: v }))} />
      </GrupPanel>

      <GrupPanel label="Pembeli & tujuan" aktif={[filter.pembeli, filter.tujuan].filter(Boolean).length}>
        <PilihSaring label="Pembeli" semua="Semua pembeli" value={filter.pembeli}
          onChange={v => setFilter(f => ({ ...f, pembeli: v }))}
          opsi={(stats?.per_pembeli || []).map((x: Rec) => String(x.pembeli))} />
        <label className="pf-medan">
          <span className="pf-label">Tujuan</span>
          <input className="input" list="daftar-tujuan-skshhk" placeholder="Semua tujuan"
            value={filter.tujuan} onChange={e => setFilter(f => ({ ...f, tujuan: e.target.value }))} />
        </label>
        <datalist id="daftar-tujuan-skshhk">
          {(stats?.per_tujuan || []).map((t: Rec) => (
            <option key={t.tujuan} value={t.tujuan}>{`${t.batang} batang · ${t.volume} m³`}</option>
          ))}
        </datalist>
      </GrupPanel>
      <TombolBersihkan aktif={[filter.q, filter.tgl_dari || filter.tgl_ke, filter.pembeli, filter.tujuan].filter(Boolean).length}
        onClick={() => setFilter({ q: '', tgl_dari: '', tgl_ke: '', pembeli: '', tujuan: '', sort: 'tanggal_skshhk', dir: 'desc' })} />

      <GrupPanel label="Hasil penyaring">
        <RingkasPanel label="Baris tampil" nilai={fmtN(pg.total)} tebal />
      </GrupPanel>
      <GrupPanel label="Keseluruhan (tanpa penyaring)">
        <RingkasPanel label="Volume" nilai={`${fmtV(stats?.summary?.total_volume)} m³`} />
        <RingkasPanel label="SKSHHK" nilai={fmtN(stats?.summary?.total_skshhk)} />
        <RingkasPanel label="Pembeli" nilai={fmtN(stats?.summary?.total_pembeli)} />
      </GrupPanel>
    </>
  ) : null,
    [tab, filter, stats, pg.total])

  // Perintah halaman dikirim ke pita di kepala layar, bukan digambar sendiri
  // di badan halaman.
  usePitaHalaman([
    { label: 'Navigasi',
      utama: { ikon: ShoppingCart, teks: 'Data\nPenjualan', aktif: tab === 'data',
               aksi: () => setTab('data') },
      kecil: [
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => load(pg.page) },
        { ikon: BarChart2, teks: 'Rekapitulasi', aksi: () => setTab('rekap') },
        { ikon: FileSpreadsheet, teks: 'Rekap SKSHHK', aksi: () => setTab('rekap_skshhk') },
        { ikon: Layers, teks: 'Stapel meter', aksi: () => setTab('stapel_jual') },
      ] },
    hasRole('operator') && { label: 'Tambah',
      utama: { ikon: Plus, teks: 'Input\nSKSHHK', aksi: () => setModal('tambah') },
      kecil: [
        { ikon: Upload, teks: 'Unggah Excel', aksi: () => setModal('upload') },
      ] },
    { label: 'Cetak & Ekspor',
      render: (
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
      ) },
    hasRole('admin') && { label: 'Pengaturan',
      kecil: [
        { ikon: Settings, teks: 'Konfigurasi email', aksi: () => setShowEmailCfg(true) },
      ] },
  ], [tab, pg.page, filter, stats])

  // Angka yang sedang dilihat ditaruh di bar status bawah, supaya tidak perlu
  // dicari lagi di tengah tabel saat menggulir.
  useStatusHalaman(
    `${fmtN(pg.total)} baris · ${fmtV(stats?.summary?.total_volume)} m³ · ` +
    `${fmtN(stats?.summary?.total_skshhk)} SKSHHK`,
    [pg.total, stats])

  const kolomJual: (Kolom<PenjualanRow> | false)[] = [
    { kunci: 'aksi', label: 'Aksi', lebar: 96, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
          <button onClick={()=>setModal({skshhk:r.no_skshhk})} className="ta-alat" title="Detail" aria-label={`Detail SKSHHK ${r.no_skshhk}`}><Eye size={12}/></button>
          <button onClick={() => { setHistoryRec(r); setShowHistory(true) }} className="ta-alat" title="Riwayat" aria-label={`Riwayat ${r.id_kayu}`}><History size={12}/></button>
          {bolehUbah && (
            <button onClick={()=>handleBatal(r.id,r.id_kayu)} className="ta-alat" title="Batal" aria-label={`Batalkan penjualan ${r.id_kayu}`} style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button>
          )}
        </span>) },
    { kunci: 'id_kayu', label: 'ID Batang', lebar: 150, sorot: 'batang',
      nilai: (r: any) => (r.is_bucking && r.id_kayu_bucking ? r.id_kayu_bucking : r.id_kayu),
      render: (r: any) => (
        <span className="font-mono font-bold" style={{color:'var(--c-accent)'}}>
          {r.is_bucking && r.id_kayu_bucking ? r.id_kayu_bucking : r.id_kayu}
          {r.is_bucking && <span className="font-normal" style={{color:'var(--c-text3)'}}> ↳ {r.id_kayu}</span>}
        </span>) },
    { kunci: 'jenis', label: 'Jenis', lebar: 130 },
    { kunci: 'no_skshhk', label: 'No. SKSHHK', lebar: 150 },
    { kunci: 'no_dkb', label: 'No. DKB', lebar: 110 },
    { kunci: 'tanggal_skshhk', label: 'Tanggal', lebar: 95, format: fmtTgl },
    { kunci: 'pembeli', label: 'Pembeli', lebar: 175 },
    { kunci: 'volume_jual', label: 'Volume (m³)', lebar: 105, num: true,
      nilai: (r: any) => Number(r.volume_jual) || 0, format: fmtV, jumlah: true, labelJumlah: 'Volume' },
    { kunci: 'kode_blok', label: 'Blok', lebar: 130 },
  ]

  const handleBatal = async (id: string, id_kayu: any) => {
    const ya = await konfirmasi({
      title: 'Batalkan penjualan?',
      message: `Penjualan batang ${id_kayu} dihapus dan batangnya kembali ke stok.`,
      confirmText: 'Batalkan penjualan', cancelText: 'Kembali', variant: 'danger',
    })
    if (!ya) return
    try {
      await api.delete(`/penjualan/${id}`)
      toast.success('Penjualan dibatalkan')   // diredam api.ts bila ditahan untuk persetujuan
      muatStats(); load(pg.page)
    } catch (e) { tampilGalat(e, 'Gagal membatalkan penjualan') }
  }

  return (
    <div className="page-enter space-y-5">
      {showEmailCfg && <EmailConfigModal onClose={()=>setShowEmailCfg(false)}/>}
      {modal==='tambah' && (
        <InputSKSHHKModal
          initialIds={initialIds}
          initialExtra={initialExtra}
          onClose={()=>{ setModal(null); setInitialIds(''); setInitialExtra(null) }}
          onSaved={(msg: string, no?: string)=>{
            toast.success(t => <span className="flex items-center gap-2">{msg}
              {no && <button className="btn btn-secondary btn-sm" onClick={()=>{ toast.dismiss(t.id); setModal({ skshhk: no }) }}>Lihat</button>}
            </span>, { duration: 8000 })
            setModal(null); setInitialIds(''); setInitialExtra(null); muatStats(); load(1) }}
        />
      )}
      {typeof modal === 'object' && modal?.skshhk && (
        <SKSHHKDetailModal no_skshhk={modal.skshhk} onClose={()=>setModal(null)} onUbah={()=>{ muatStats(); load(1) }}/>
      )}
      {modal==='upload' && (
        <UploadSKSHHKModal onClose={()=>setModal(null)} onSaved={(msg: string)=>{ toast.success(msg); setModal(null); muatStats(); load(1) }}/>
      )}



      {tab === 'data' && <KpiStrip items={[
        { label: 'Total Volume', ikon: ShoppingCart, warna: 'var(--c-accent)',   // bukan accent2: di tema gelap hanya 4,0:1
          nilai: `${fmtV(stats?.summary?.total_volume)} m³`, sub: 'terjual',
          rincian: [rincianBV(stats?.per_jenis, 'jenis', 'Jenis', { judul: (stats?.per_jenis?.length ?? 0) >= 20 ? '20 jenis teratas' : undefined, batas: 8 })] },
        { label: 'Total Transaksi', nilai: fmtN(stats?.summary?.total_transaksi), sub: 'batang / potongan' },
        { label: 'SKSHHK', warna: 'var(--t-ungu-kuat)', nilai: fmtN(stats?.summary?.total_skshhk), sub: 'dokumen',
          rincian: [stats?.per_bulan?.length > 0 && {
            judul: '6 bulan terakhir', kolom: ['Bulan', 'SKSHHK', 'Volume (m³)'],
            baris: (stats?.per_bulan as Rec[]).slice(0, 6).map(r => [fmtBulan(r.bulan), fmtN(r.skshhk), fmtV(r.volume)]),
          }] },
        { label: 'Pembeli Aktif', warna: 'var(--c-warn)', nilai: fmtN(stats?.summary?.total_pembeli), sub: 'pembeli',
          rincian: [rincianBV(stats?.per_pembeli, 'pembeli', 'Pembeli', { batas: 6 })] },
      ]} />}

      {tab === 'rekap'        && <TabRekapTransaksi />}
      {tab === 'rekap_skshhk' && <TabRekapSKSHHK />}
      {tab === 'stapel_jual'  && <PenjualanStapelPanel canEdit={hasRole('operator')} />}
      {tab === 'data' && <>

      {/* Tabel atribut: pilih baris (Ctrl/Shift) → Σ volume di kaki tabel,
          klik ganda → detail SKSHHK, Salin → tempel ke Excel/Word. */}
      <TabelAtribut
        chip={[
          { label: 'Cari', nilai: filter.q, hapus: () => { setFilter(f => ({ ...f, q: '' })) } },
          { label: 'Tanggal', nilai: (filter.tgl_dari || filter.tgl_ke) && `${filter.tgl_dari || '…'} s/d ${filter.tgl_ke || '…'}`,
            hapus: () => setFilter(f => ({ ...f, tgl_dari: '', tgl_ke: '' })) },
          { label: 'Pembeli', nilai: filter.pembeli, hapus: () => setFilter(f => ({ ...f, pembeli: '' })) },
          { label: 'Tujuan', nilai: filter.tujuan, hapus: () => setFilter(f => ({ ...f, tujuan: '' })) },
        ]} bersihkan={() => { setFilter({ q: '', tgl_dari: '', tgl_ke: '', pembeli: '', tujuan: '', sort: 'tanggal_skshhk', dir: 'desc' }) }}
       
        judul={`Penjualan — hal ${pg.page}/${pg.total_pages || 1}`}
        kolom={kolomJual} baris={rows} kunciBaris="id"
        memuat={loading} kosong={galatMuat ? <GalatMuat pesan={galatMuat} ulang={() => load(pg.page)}/> : 'Belum ada transaksi penjualan'}
        tinggi={tinggiVh(330)}
        onKlikGanda={r => setModal({ skshhk: r.no_skshhk })}
        kaki={
          <span className="flex items-center gap-2">
            <select className="input" style={{ width:'auto', padding:'1px 6px', fontSize:11 }}
              value={perPage} onChange={e=>setPerPage(Number(e.target.value))}>
              {[25,50,100,200].map(n=><option key={n} value={n}>{n}/hal</option>)}
            </select>
            <span>{fmtN(pg.total)} total</span>
            <button className="ta-alat" disabled={pg.page<=1} onClick={()=>load(pg.page-1)} title="Halaman sebelumnya"><ChevronLeft size={14}/></button>
            <span>Hal {pg.page}/{pg.total_pages || 1}</span>
            <button className="ta-alat" disabled={pg.page>=pg.total_pages} onClick={()=>load(pg.page+1)} title="Halaman berikutnya"><ChevronRight size={14}/></button>
          </span>
        }
      />

    </> }
      {showHistory && historyRec && (
        <HistoryModal tabel="t_penjualan" recordId={historyRec.id}
          label={historyRec.no_skshhk} onClose={() => setShowHistory(false)} />
      )}
    </div>
  )
}

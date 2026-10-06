/**
 * CustomerPage.jsx - Master Customer
 * Form: Nama, Alamat, Kontak, PIC
 * Rekap PO/Kontrak: dikelola terpisah di expanded section
 */
import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Edit2, Trash2, Search, RefreshCw, Users, X, ChevronDown, ChevronUp, AlertTriangle, AlertCircle, Save, MapPin } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'

const fmtV  = v => v == null ? '-' : Number(v).toLocaleString('id-ID', {minimumFractionDigits:2, maximumFractionDigits:2})
const fmtTgl = s => { if(!s) return '-'; try { const d=new Date(s); return `${d.getDate().toString().padStart(2,'0')}/${(d.getMonth()+1).toString().padStart(2,'0')}/${d.getFullYear()}` } catch { return s } }

// ── Form Customer (hanya info dasar) ─────────────────────
const emptyForm = () => ({
  kode_customer:'', nama_customer:'',
  no_iui:'',
  alamat:'', kota:'', provinsi:'',
  no_hp:'', no_fax:'', email:'',
  nama_pic:'', jabatan_pic:'', hp_pic:'',
  status:'Aktif', keterangan:''
})

function CustomerForm({ initial, onSave, onClose }) {
  const [form, setForm]       = useState(initial ? {...initial} : emptyForm())
  const [loading, setLoading] = useState(false)
  const [tab, setTab]         = useState('identitas')
  const isEdit = !!initial?.id
  const set = (k,v) => setForm(f=>({...f,[k]:v}))

  const handleSave = async () => {
    if (!form.kode_customer) { toast.error('Kode Customer wajib diisi'); return }
    if (!form.nama_customer)  { toast.error('Nama Customer wajib diisi'); return }
    setLoading(true)
    try { await onSave(form) }
    catch {}
    finally { setLoading(false) }
  }

  const TABS = [
    {id:'identitas', label:'Identitas'},
    {id:'kontak',    label:'Alamat & Kontak'},
    {id:'pic',       label:'PIC'},
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)',backdropFilter:'blur(6px)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <h2 className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>
            {isEdit ? 'Edit Customer' : 'Tambah Customer Baru'}
          </h2>
          <button onClick={onClose} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-6 pt-4 flex-shrink-0">
          {TABS.map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
              style={{background:tab===t.id?'var(--c-accent)':'var(--c-surface2)',color:tab===t.id?'#fff':'var(--c-text2)',border:`1px solid ${tab===t.id?'var(--c-accent)':'var(--c-border)'}`}}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">

          {tab === 'identitas' && (
            <>
              <div className={isEdit ? 'opacity-50' : ''}>
                <label className="label">Kode Customer <span className="text-red-400">*</span></label>
                <input className="input" disabled={isEdit} value={form.kode_customer} onChange={e=>set('kode_customer',e.target.value)} placeholder="Contoh: PB-001"/>
              </div>
              <div>
                <label className="label">Nama Customer <span className="text-red-400">*</span></label>
                <input className="input" value={form.nama_customer} onChange={e=>set('nama_customer',e.target.value)}/>
              </div>
              <div>
                <label className="label">No. IUI</label>
                <input className="input" value={form.no_iui||''} onChange={e=>set('no_iui',e.target.value)}/>
              </div>
              <div>
                <label className="label">Status</label>
                <select className="input" value={form.status} onChange={e=>set('status',e.target.value)}>
                  <option>Aktif</option><option>Nonaktif</option>
                </select>
              </div>
              <div>
                <label className="label">Keterangan</label>
                <input className="input" value={form.keterangan||''} onChange={e=>set('keterangan',e.target.value)}/>
              </div>
            </>
          )}

          {tab === 'kontak' && (
            <>
              <div>
                <label className="label">Alamat</label>
                <textarea className="input" rows={3} value={form.alamat||''} onChange={e=>set('alamat',e.target.value)}/>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Kota</label>
                  <input className="input" value={form.kota||''} onChange={e=>set('kota',e.target.value)}/>
                </div>
                <div>
                  <label className="label">Provinsi</label>
                  <input className="input" value={form.provinsi||''} onChange={e=>set('provinsi',e.target.value)}/>
                </div>
                <div>
                  <label className="label">No. HP / WA</label>
                  <input className="input" value={form.no_hp||''} onChange={e=>set('no_hp',e.target.value)}/>
                </div>
                <div>
                  <label className="label">No. Fax</label>
                  <input className="input" value={form.no_fax||''} onChange={e=>set('no_fax',e.target.value)}/>
                </div>
              </div>
              <div>
                <label className="label">Email</label>
                <input className="input" type="email" value={form.email||''} onChange={e=>set('email',e.target.value)}/>
              </div>
            </>
          )}

          {tab === 'pic' && (
            <>
              <div className="rounded-xl p-3 text-xs" style={{background:'#eff6ff',border:'1px solid #bfdbfe',color:'#1e40af'}}>
                PIC = contact person dari pihak pembeli
              </div>
              <div>
                <label className="label">Nama PIC</label>
                <input className="input" value={form.nama_pic||''} onChange={e=>set('nama_pic',e.target.value)}/>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Jabatan</label>
                  <input className="input" value={form.jabatan_pic||''} onChange={e=>set('jabatan_pic',e.target.value)}/>
                </div>
                <div>
                  <label className="label">No. HP PIC</label>
                  <input className="input" value={form.hp_pic||''} onChange={e=>set('hp_pic',e.target.value)}/>
                </div>
              </div>
            </>
          )}

        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 flex-shrink-0" style={{borderTop:'1px solid var(--c-border)'}}>
          <button onClick={onClose} className="btn btn-secondary">Batal</button>
          <button onClick={handleSave} disabled={loading} className="btn btn-primary">
            {loading ? <RefreshCw size={14} className="animate-spin"/> : <Save size={14}/>}
            {' '}{loading ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Perpanjangan Kontrak ──────────────────────────────────
const emptyPerpanjangan = () => ({ judul:'', tgl_mulai:'', tgl_berakhir:'', keterangan:'',
                                   volume_meranti_m3:'', volume_rc_m3:'' })
const fmtM3 = (n => Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

// Setiap perpanjangan boleh menambah volume kontrak kayu batang perbatang.
// Volume kontrak efektif = volume awal PO + jumlah seluruh perpanjangan.
function PerpanjanganManager({ customerId, poId, onChanged, awalMeranti = 0, awalRc = 0 }) {
  const confirm = useConfirm()
  const [rows, setRows]   = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState(null)   // null | {judul,...} (baru/edit)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get(`/customer/${customerId}/po/${poId}/perpanjangan`); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [customerId, poId])

  const set = (k,v) => setForm(f => ({ ...f, [k]: v }))

  const simpan = async () => {
    if (!form.judul?.trim()) { toast.error('Judul wajib diisi'); return }
    setSaving(true)
    try {
      if (form.id) await api.put(`/customer/${customerId}/perpanjangan/${form.id}`, form)
      else         await api.post(`/customer/${customerId}/po/${poId}/perpanjangan`, form)
      toast.success('Perpanjangan tersimpan'); setForm(null); load(); onChanged?.()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const hapus = async (r) => {
    if (!(await confirm({ title:'Hapus Perpanjangan', message:`Hapus "${r.judul}"?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/customer/${customerId}/perpanjangan/${r.id}`); load(); onChanged?.() } catch {}
  }

  const fmtTgl = d => d ? new Date(d).toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}) : '-'
  const sisaHari = d => d ? Math.ceil((new Date(d) - new Date()) / 86400000) : null
  const tambahM = rows.reduce((a, r) => a + (Number(r.volume_meranti_m3) || 0), 0)
  const tambahR = rows.reduce((a, r) => a + (Number(r.volume_rc_m3) || 0), 0)
  const awalM = Number(awalMeranti) || 0, awalR = Number(awalRc) || 0

  return (
    <div className="space-y-3">
      {/* Akumulasi volume kontrak kayu batang perbatang */}
      <div className="rounded-xl p-3 text-xs" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
        <div className="font-semibold uppercase tracking-wide mb-2" style={{color:'#7c3aed'}}>
          Akumulasi Volume Kayu Batang Perbatang
        </div>
        <table className="w-full" style={{fontFamily:'monospace'}}>
          <thead><tr style={{color:'var(--c-text3)'}}>
            <th className="text-left font-normal"></th>
            <th className="text-right font-normal">Meranti (m³)</th>
            <th className="text-right font-normal">RC (m³)</th>
          </tr></thead>
          <tbody>
            <tr><td style={{color:'var(--c-text2)'}}>Kontrak awal</td>
              <td className="text-right">{fmtM3(awalM)}</td><td className="text-right">{fmtM3(awalR)}</td></tr>
            <tr><td style={{color:'var(--c-text2)'}}>+ Perpanjangan ({rows.length})</td>
              <td className="text-right" style={{color:'#0369a1'}}>{fmtM3(tambahM)}</td>
              <td className="text-right" style={{color:'#0369a1'}}>{fmtM3(tambahR)}</td></tr>
            <tr style={{borderTop:'1px solid var(--c-border)',fontWeight:700}}>
              <td style={{color:'var(--c-text)'}}>Total kontrak</td>
              <td className="text-right">{fmtM3(awalM + tambahM)}</td>
              <td className="text-right">{fmtM3(awalR + tambahR)}</td></tr>
          </tbody>
        </table>
      </div>

      {!form && (
        <button onClick={() => setForm(emptyPerpanjangan())} className="btn btn-primary btn-sm">
          <Plus size={13}/> Tambah Perpanjangan
        </button>
      )}

      {form && (
        <div className="rounded-xl p-4 space-y-3" style={{background:'var(--c-surface)',border:'2px solid var(--c-accent)'}}>
          <div className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-accent)'}}>
            {form.id ? 'Edit' : 'Tambah'} Perpanjangan
          </div>
          <div>
            <label className="label">Judul <span className="text-red-400">*</span></label>
            <input className="input" value={form.judul} onChange={e=>set('judul',e.target.value)}
              placeholder="Contoh: Perpanjangan Kontrak Tahap I"/>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Tanggal Mulai</label>
              <input type="date" className="input" value={form.tgl_mulai||''} onChange={e=>set('tgl_mulai',e.target.value)}/>
            </div>
            <div>
              <label className="label">Perpanjangan s/d</label>
              <input type="date" className="input" value={form.tgl_berakhir||''} onChange={e=>set('tgl_berakhir',e.target.value)}/>
            </div>
          </div>
          <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'#7c3aed'}}>
            Volume Kayu Batang Perbatang (tambahan)
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Tambahan Meranti (m³)</label>
              <input className="input" type="number" step="0.0001" min="0" value={form.volume_meranti_m3 ?? ''}
                onChange={e=>set('volume_meranti_m3',e.target.value)} placeholder="0"/>
            </div>
            <div>
              <label className="label">Tambahan RC (m³)</label>
              <input className="input" type="number" step="0.0001" min="0" value={form.volume_rc_m3 ?? ''}
                onChange={e=>set('volume_rc_m3',e.target.value)} placeholder="0"/>
            </div>
          </div>
          <div>
            <label className="label">Keterangan</label>
            <input className="input" value={form.keterangan||''} onChange={e=>set('keterangan',e.target.value)} placeholder="Opsional…"/>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={simpan} disabled={saving} className="btn btn-primary btn-sm">
              {saving ? <RefreshCw size={13} className="animate-spin"/> : <Save size={13}/>} Simpan
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-center py-4" style={{color:'var(--c-text2)'}}>Memuat…</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-center py-6" style={{color:'var(--c-text2)'}}>Belum ada perpanjangan kontrak.</div>
      ) : (
        <div className="space-y-2">
          {rows.map(r => {
            const sisa = sisaHari(r.tgl_berakhir)
            return (
              <div key={r.id} className="rounded-xl p-3 flex items-start justify-between gap-3"
                style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate" style={{color:'var(--c-text)'}}>{r.judul}</div>
                  <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>
                    {fmtTgl(r.tgl_mulai)} - {fmtTgl(r.tgl_berakhir)}
                    {sisa != null && (sisa < 0
                      ? <span className="ml-2 badge" style={{background:'#fee2e2',color:'#b91c1c'}}>Berakhir</span>
                      : sisa <= 30
                        ? <span className="ml-2 badge" style={{background:'#fef3c7',color:'#b45309'}}>{sisa} hari lagi</span>
                        : <span className="ml-2 badge" style={{background:'#dcfce7',color:'#15803d'}}>{sisa} hari lagi</span>)}
                  </div>
                  {(Number(r.volume_meranti_m3) > 0 || Number(r.volume_rc_m3) > 0) && (
                    <div className="text-xs mt-1 font-mono" style={{color:'#7c3aed'}}>
                      + Meranti {fmtM3(r.volume_meranti_m3)} m³ · + RC {fmtM3(r.volume_rc_m3)} m³
                    </div>
                  )}
                  {r.keterangan && <div className="text-xs mt-1" style={{color:'var(--c-text2)'}}>{r.keterangan}</div>}
                </div>
                <div className="flex gap-1 shrink-0">
                  <button onClick={()=>setForm({ ...r, tgl_mulai: r.tgl_mulai?.slice(0,10)||'', tgl_berakhir: r.tgl_berakhir?.slice(0,10)||'',
                                                   volume_meranti_m3: r.volume_meranti_m3 ?? '', volume_rc_m3: r.volume_rc_m3 ?? '' })}
                    className="btn btn-secondary btn-sm px-2"><Edit2 size={11}/></button>
                  <button onClick={()=>hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={11}/></button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Form tambah/edit PO ───────────────────────────────────
const emptyPO = () => ({ no_po_kontrak:'', volume_meranti_m3:'', volume_rc_m3:'', volume_stapel_meranti_m3:'', volume_stapel_rc_m3:'', harga_meranti_rp:'', harga_rc_rp:'', harga_ki_rp:'', tgl_mulai:'', tgl_berakhir:'', status:'Aktif', keterangan:'' })

function POForm({ customerId, initial, onSaved, onClose, onRefresh }) {
  const [form, setForm]   = useState(initial ? {
    ...initial,
    volume_meranti_m3:        initial.volume_meranti_m3        ?? '',
    volume_rc_m3:             initial.volume_rc_m3             ?? '',
    volume_stapel_meranti_m3: initial.volume_stapel_meranti_m3 ?? '',
    volume_stapel_rc_m3:      initial.volume_stapel_rc_m3      ?? '',
    harga_meranti_rp:         initial.harga_meranti_rp         ?? '',
    harga_rc_rp:              initial.harga_rc_rp              ?? '',
    harga_ki_rp:              initial.harga_ki_rp              ?? '',
  } : emptyPO())
  const [saving, setSaving] = useState(false)
  const set = (k,v) => setForm(f=>({...f,[k]:v}))

  const handleSave = async () => {
    if (!form.no_po_kontrak?.trim()) { toast.error('No. PO/Kontrak wajib diisi'); return }
    setSaving(true)
    try {
      if (initial?.id) await api.put(`/customer/${customerId}/po/${initial.id}`, form)
      else             await api.post(`/customer/${customerId}/po`, form)
      onSaved()
    } catch {} finally { setSaving(false) }
  }

  return (
    <div className="rounded-xl p-4 space-y-3" style={{background:'var(--c-surface)',border:'2px solid var(--c-accent)'}}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-accent)'}}>
          {initial?.id ? 'Edit' : 'Tambah'} No. PO / Kontrak
        </span>
        <button onClick={onClose} style={{color:'var(--c-text3)'}}><X size={14}/></button>
      </div>
      <div>
        <label className="label">No. PO / Kontrak <span className="text-red-400">*</span></label>
        <input className="input" value={form.no_po_kontrak} onChange={e=>set('no_po_kontrak',e.target.value)} placeholder="Nomor PO atau Nomor Kontrak"/>
      </div>
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'#7c3aed'}}>
        Volume Kayu Batang Perbatang
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Kontrak Meranti (m³)</label>
          <input className="input" type="number" step="0.0001" min="0" value={form.volume_meranti_m3} onChange={e=>set('volume_meranti_m3',e.target.value)} placeholder="0"/>
        </div>
        <div>
          <label className="label">Kontrak RC (m³)</label>
          <input className="input" type="number" step="0.0001" min="0" value={form.volume_rc_m3} onChange={e=>set('volume_rc_m3',e.target.value)} placeholder="0"/>
        </div>
      </div>
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'#16a34a'}}>
        Volume Stapel Meter
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Kontrak Stapel Meranti (m³)</label>
          <input className="input" type="number" step="0.0001" min="0" value={form.volume_stapel_meranti_m3} onChange={e=>set('volume_stapel_meranti_m3',e.target.value)} placeholder="0"/>
        </div>
        <div>
          <label className="label">Kontrak Stapel RC (m³)</label>
          <input className="input" type="number" step="0.0001" min="0" value={form.volume_stapel_rc_m3} onChange={e=>set('volume_stapel_rc_m3',e.target.value)} placeholder="0"/>
        </div>
      </div>
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'#d97706'}}>
        Harga per Kelompok (Rp/m³)
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label">Meranti</label>
          <input className="input" type="number" step="1" min="0" value={form.harga_meranti_rp} onChange={e=>set('harga_meranti_rp',e.target.value)} placeholder="0"/>
        </div>
        <div>
          <label className="label">RC</label>
          <input className="input" type="number" step="1" min="0" value={form.harga_rc_rp} onChange={e=>set('harga_rc_rp',e.target.value)} placeholder="0"/>
        </div>
        <div>
          <label className="label">KI</label>
          <input className="input" type="number" step="1" min="0" value={form.harga_ki_rp} onChange={e=>set('harga_ki_rp',e.target.value)} placeholder="0"/>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Tgl Mulai</label>
          <input className="input" type="date" value={form.tgl_mulai||''} onChange={e=>set('tgl_mulai',e.target.value)}/>
        </div>
        <div>
          <label className="label">Tgl Berakhir</label>
          <input className="input" type="date" value={form.tgl_berakhir||''} onChange={e=>set('tgl_berakhir',e.target.value)}/>
        </div>
      </div>
      <div>
        <label className="label">Status</label>
        <select className="input" value={form.status} onChange={e=>set('status',e.target.value)}>
          <option value="Aktif">Aktif</option>
          <option value="Selesai">Selesai</option>
          <option value="Nonaktif">Nonaktif</option>
        </select>
      </div>
      <div>
        <label className="label">Keterangan</label>
        <input className="input" value={form.keterangan||''} onChange={e=>set('keterangan',e.target.value)}/>
      </div>

      {/* Perpanjangan kontrak - hanya untuk PO yang sudah tersimpan */}
      {initial?.id ? (
        <div className="pt-3 mt-1" style={{borderTop:'1px dashed var(--c-border)'}}>
          <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{color:'#0369a1'}}>
            Perpanjangan Kontrak
          </div>
          <PerpanjanganManager customerId={customerId} poId={initial.id} onChanged={onRefresh}
            awalMeranti={form.volume_meranti_m3} awalRc={form.volume_rc_m3} />
        </div>
      ) : (
        <div className="pt-3 mt-1 text-xs italic" style={{borderTop:'1px dashed var(--c-border)', color:'var(--c-text3)'}}>
          Simpan PO dulu untuk menambahkan perpanjangan kontrak.
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onClose} className="btn btn-secondary btn-sm">Batal</button>
        <button onClick={handleSave} disabled={saving} className="btn btn-primary btn-sm">
          {saving ? <RefreshCw size={12} className="animate-spin mr-1"/> : null}
          Simpan PO
        </button>
      </div>
    </div>
  )
}

// ── Status badge ──────────────────────────────────────────
function StatusBadge({ warn, pct }) {
  if (warn === 'selesai') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'#e0f2fe',color:'#0369a1'}}>✓ SELESAI</span>
  )
  if (warn === 'kritis') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'#fee2e2',color:'#dc2626'}}>
      <AlertCircle size={10}/> KRITIS {pct != null ? pct+'%' : ''}
    </span>
  )
  if (warn === 'hampir') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'#fef3c7',color:'#d97706'}}>
      <AlertTriangle size={10}/> HAMPIR {pct != null ? pct+'%' : ''}
    </span>
  )
  if (pct != null) return (
    <span className="inline-flex text-xs px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'#d1fae5',color:'#065f46'}}>✓ {pct}%</span>
  )
  return <span className="text-xs" style={{color:'var(--c-text3)'}}>-</span>
}

function Bar({ pct, warn }) {
  const color = warn==='selesai' ? '#0369a1' : warn==='kritis' ? '#dc2626' : warn==='hampir' ? '#f59e0b' : '#10b981'
  return (
    <div style={{background:'var(--c-border)',borderRadius:9999,height:4,marginTop:3,overflow:'hidden'}}>
      <div style={{width:`${Math.min(pct??0,100)}%`,height:'100%',background:color,borderRadius:9999}}/>
    </div>
  )
}

// ── Rekap & Manajemen PO ──────────────────────────────────
// ── Manajemen Lokasi per Customer ────────────────────────
const JENIS_OPTS = [
  { value: 'alamat',         label: 'Alamat' },
  { value: 'tujuan',         label: 'Tujuan' },
  { value: 'lokasi_bongkar', label: 'Lokasi Bongkar' },
]
const JENIS_LABEL = { alamat: 'Alamat', tujuan: 'Tujuan', lokasi_bongkar: 'Lokasi Bongkar' }

function LokasiManager({ customerId, canCreate, canEdit }) {
  const confirmDialog         = useConfirm()
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [form,    setForm]    = useState(null)   // null=tutup, {}=tambah, {...}=edit
  const [saving,  setSaving]  = useState(false)

  const load = () => {
    setLoading(true)
    api.get(`/customer/${customerId}/lokasi`)
      .then(r => setRows(r.data))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [customerId])

  const handleSave = async () => {
    if (!form.label || !form.nilai || !form.jenis)
      return toast.error('Jenis, Label, dan Nilai wajib diisi')
    setSaving(true)
    try {
      if (form.id) {
        await api.put(`/customer/${customerId}/lokasi/${form.id}`, form)
      } else {
        await api.post(`/customer/${customerId}/lokasi`, form)
      }
      setForm(null)
      load()
    } catch {}
    finally { setSaving(false) }
  }

  const handleDelete = async (loc) => {
    if (!await confirmDialog({
      title: 'Hapus Lokasi',
      message: `Hapus "${loc.label}"?`,
      confirmText: 'Ya, Hapus',
    })) return
    try {
      await api.delete(`/customer/${customerId}/lokasi/${loc.id}`)
      load()
    } catch {}
  }

  const byJenis = jenis => rows.filter(r => r.jenis === jenis)

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold uppercase tracking-wide" style={{color:'var(--c-text3)'}}>
          Opsi Lokasi Lampiran BAP
        </span>
        {canCreate && (
          <button className="btn btn-primary btn-sm flex items-center gap-1 text-xs px-2 py-1"
            onClick={() => setForm({ jenis:'alamat', label:'', nilai:'', urutan:0 })}>
            <Plus size={11}/> Tambah Lokasi
          </button>
        )}
      </div>

      {loading ? (
        <div className="text-xs" style={{color:'var(--c-text3)'}}>Memuat…</div>
      ) : rows.length === 0 ? (
        <div className="text-xs italic" style={{color:'var(--c-text3)'}}>
          Belum ada opsi lokasi. Tambahkan alamat, tujuan, atau lokasi bongkar untuk customer ini.
        </div>
      ) : (
        <div className="space-y-2">
          {JENIS_OPTS.map(({ value, label }) => {
            const group = byJenis(value)
            if (group.length === 0) return null
            return (
              <div key={value}>
                <div className="text-xs font-semibold mb-1" style={{color:'var(--c-text2)'}}>{label}</div>
                <div className="space-y-1">
                  {group.map(loc => (
                    <div key={loc.id} className="flex items-start gap-2 rounded p-2"
                      style={{background:'var(--c-bg2)',border:'1px solid var(--c-border)'}}>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold" style={{color:'var(--c-text)'}}>{loc.label}</div>
                        <div className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>{loc.nilai}</div>
                      </div>
                      {canEdit && (
                        <div className="flex gap-1 flex-shrink-0">
                          <button className="btn btn-secondary btn-sm px-1.5 py-0.5"
                            onClick={() => setForm({ ...loc })}>
                            <Edit2 size={10}/>
                          </button>
                          <button className="btn btn-danger btn-sm px-1.5 py-0.5"
                            onClick={() => handleDelete(loc)}>
                            <Trash2 size={10}/>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Form tambah/edit lokasi */}
      {form && (
        <div className="mt-3 rounded p-3 space-y-2"
          style={{background:'var(--c-bg2)',border:'1px solid var(--c-accent)'}}>
          <div className="text-xs font-semibold" style={{color:'var(--c-accent)'}}>
            {form.id ? 'Edit Lokasi' : 'Tambah Lokasi'}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-xs mb-1" style={{color:'var(--c-text3)'}}>Jenis *</div>
              <select className="input text-xs" value={form.jenis}
                onChange={e => setForm(f => ({ ...f, jenis: e.target.value }))}>
                {JENIS_OPTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <div className="text-xs mb-1" style={{color:'var(--c-text3)'}}>Label (nama opsi) *</div>
              <input className="input text-xs" placeholder="Misal: Alamat Kantor, Pelabuhan Semarang…"
                value={form.label}
                onChange={e => setForm(f => ({ ...f, label: e.target.value }))} />
            </div>
          </div>
          <div>
            <div className="text-xs mb-1" style={{color:'var(--c-text3)'}}>Nilai (teks yang akan muncul di dokumen) *</div>
            <textarea className="input text-xs" rows={2}
              placeholder="Teks lengkap alamat / lokasi…"
              value={form.nilai}
              onChange={e => setForm(f => ({ ...f, nilai: e.target.value }))} />
          </div>
          <div className="flex gap-2 justify-end">
            <button className="btn btn-secondary btn-sm text-xs px-2"
              onClick={() => setForm(null)}>Batal</button>
            <button className="btn btn-primary btn-sm text-xs px-2 flex items-center gap-1"
              onClick={handleSave} disabled={saving}>
              {saving ? 'Menyimpan…' : <><Save size={11}/> Simpan</>}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}


function RekapPO({ customerId, canCreate, canEdit }) {
  const confirmDialog         = useConfirm()
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [formPO,  setFormPO]  = useState(null)  // null=tutup, {}=tambah baru, {id,...}=edit

  const load = () => {
    setLoading(true)
    api.get(`/customer/${customerId}/rekap_po`)
      .then(r => setRows(r.data?.per_po || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [customerId])

  const handleDelete = async (po) => {
    if (!await confirmDialog({
      title: 'Hapus PO/Kontrak',
      message: `Hapus "${po.no_po_kontrak}"?`,
      confirmText: 'Ya, Hapus',
    })) return
    try {
      await api.delete(`/customer/${customerId}/po/${po.id}`)
      load()
    } catch {}
  }

  const totalM   = rows.reduce((s,r) => s + (Number(r.volume_meranti)||0),               0)
  const totalR   = rows.reduce((s,r) => s + (Number(r.volume_rc)||0),                    0)
  const totalKM  = rows.reduce((s,r) => s + (Number(r.volume_kontrak_meranti)||0),        0)
  const totalKR  = rows.reduce((s,r) => s + (Number(r.volume_kontrak_rc)||0),             0)
  const totalSM  = rows.reduce((s,r) => s + (Number(r.volume_stapel_meranti)||0),         0)
  const totalSR  = rows.reduce((s,r) => s + (Number(r.volume_stapel_rc)||0),              0)
  const totalKSM = rows.reduce((s,r) => s + (Number(r.volume_kontrak_stapel_meranti)||0), 0)
  const totalKSR = rows.reduce((s,r) => s + (Number(r.volume_kontrak_stapel_rc)||0),      0)

  return (
    <div className="mt-4 pt-4 space-y-3" style={{borderTop:'1px solid var(--c-border)'}}>
      <div className="flex items-center justify-between">
        <span className="font-bold text-xs uppercase tracking-wide" style={{color:'var(--c-accent)'}}>
          No. PO / Kontrak &amp; Rekapitulasi Volume
        </span>
        {canCreate && !formPO && (
          <button onClick={() => setFormPO({})} className="btn btn-primary btn-sm">
            <Plus size={12}/> Tambah PO
          </button>
        )}
      </div>

      {formPO !== null && (
        <POForm
          customerId={customerId}
          initial={formPO.id ? formPO : null}
          onSaved={() => { setFormPO(null); load() }}
          onClose={() => setFormPO(null)}
          onRefresh={load}
        />
      )}

      {loading ? (
        <div className="text-xs py-2" style={{color:'var(--c-text3)'}}>Memuat…</div>
      ) : rows.length === 0 && !formPO ? (
        <div className="text-xs py-2" style={{color:'var(--c-text3)'}}>
          Belum ada No. PO / Kontrak.{canCreate ? ' Klik "+ Tambah PO".' : ''}
        </div>
      ) : rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl" style={{border:'1px solid var(--c-border)'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
            <thead>
              <tr style={{background:'var(--c-surface2)'}}>
                <th style={{padding:'7px 10px',textAlign:'left',color:'var(--c-text2)',fontWeight:600,whiteSpace:'nowrap'}}>No. PO / Kontrak</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'var(--c-text2)',fontWeight:600}}>SKSHHK</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'var(--c-text2)',fontWeight:600}}>Batang</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#7c3aed',fontWeight:600}}>Terjual M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#7c3aed',fontWeight:600}}>Kontrak M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#7c3aed',fontWeight:600}}>Sisa M</th>
                <th style={{padding:'7px 10px',textAlign:'center',color:'#7c3aed',fontWeight:600}}>Status M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#0891b2',fontWeight:600}}>Terjual RC</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#0891b2',fontWeight:600}}>Kontrak RC</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#0891b2',fontWeight:600}}>Sisa RC</th>
                <th style={{padding:'7px 10px',textAlign:'center',color:'#0891b2',fontWeight:600}}>Status RC</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#16a34a',fontWeight:600}}>Stapel M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#16a34a',fontWeight:600}}>K.Stapel M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#16a34a',fontWeight:600}}>Sisa S.M</th>
                <th style={{padding:'7px 10px',textAlign:'center',color:'#16a34a',fontWeight:600}}>Sts S.M</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#059669',fontWeight:600}}>Stapel RC</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#059669',fontWeight:600}}>K.Stapel RC</th>
                <th style={{padding:'7px 10px',textAlign:'right',color:'#059669',fontWeight:600}}>Sisa S.RC</th>
                <th style={{padding:'7px 10px',textAlign:'center',color:'#059669',fontWeight:600}}>Sts S.RC</th>
                {canEdit && <th style={{padding:'7px 10px',textAlign:'center',color:'var(--c-text3)',fontWeight:600}}>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((po, i) => {
                const selesai = po.status_po === 'Nonaktif'
                const vm  = Number(po.volume_meranti)                  || 0
                const vr  = Number(po.volume_rc)                       || 0
                const vsm = Number(po.volume_stapel_meranti)           || 0
                const vsr = Number(po.volume_stapel_rc)                || 0
                const km  = Number(po.volume_kontrak_meranti)          || 0
                const kr  = Number(po.volume_kontrak_rc)               || 0
                const ksm = Number(po.volume_kontrak_stapel_meranti)   || 0
                const ksr = Number(po.volume_kontrak_stapel_rc)        || 0
                const sm  = km  ? km  - vm  : null
                const sr  = kr  ? kr  - vr  : null
                const ssm = ksm ? ksm - vsm : null
                const ssr = ksr ? ksr - vsr : null
                const wm  = po.warning_meranti
                const wr  = po.warning_rc
                const wsm = po.warning_stapel_meranti
                const wsr = po.warning_stapel_rc
                const rowBg = selesai ? 'var(--c-surface2)'
                  : (wm==='kritis'||wr==='kritis') ? '#fff5f5'
                  : (wm==='hampir'||wr==='hampir') ? '#fffdf0' : undefined
                return (
                  <tr key={po.id} id={`po-row-${po.id}`} style={{borderTop:'1px solid var(--c-border)',background:rowBg,opacity:selesai?0.75:1}}>
                    <td style={{padding:'6px 10px',fontFamily:'monospace',color:'var(--c-text)',maxWidth:200}}>
                      <div className="truncate">{po.no_po_kontrak}</div>
                      {selesai && <div className="text-xs" style={{color:'#0369a1'}}>Selesai</div>}
                      {!selesai && po.tgl_perpanjangan
                        ? <div className="text-xs" style={{color:'#0369a1'}}>
                            s/d {fmtTgl(po.tgl_perpanjangan)} <span style={{color:'var(--c-text3)'}}>(perpanjangan)</span>
                          </div>
                        : (po.tgl_berakhir && !selesai &&
                            <div className="text-xs" style={{color:'var(--c-text3)'}}>s/d {fmtTgl(po.tgl_berakhir)}</div>)}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)'}}>{po.jml_skshhk}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)'}}>{po.batang}</td>
                    {/* Meranti */}
                    <td style={{padding:'6px 10px',textAlign:'right',color:'#7c3aed',fontFamily:'monospace',fontWeight:600}}>{fmtV(vm)}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace'}}
                      title={po.tambah_meranti ? `awal ${fmtV(po.volume_kontrak_meranti_awal)} + perpanjangan ${fmtV(po.tambah_meranti)}` : undefined}>
                      {km ? fmtV(km) : '-'}
                      {po.tambah_meranti > 0 && <div style={{fontSize:10,color:'#0369a1'}}>+{fmtV(po.tambah_meranti)} perpanjangan</div>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontWeight:600,color: sm!=null&&sm<0 ? '#dc2626' : 'var(--c-text)'}}>
                      {sm != null ? fmtV(sm) : '-'}
                      {km > 0 && <Bar pct={po.pct_meranti} warn={wm}/>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'center'}}><StatusBadge warn={wm} pct={selesai ? null : po.pct_meranti}/></td>
                    {/* RC */}
                    <td style={{padding:'6px 10px',textAlign:'right',color:'#0891b2',fontFamily:'monospace',fontWeight:600}}>{fmtV(vr)}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace'}}
                      title={po.tambah_rc ? `awal ${fmtV(po.volume_kontrak_rc_awal)} + perpanjangan ${fmtV(po.tambah_rc)}` : undefined}>
                      {kr ? fmtV(kr) : '-'}
                      {po.tambah_rc > 0 && <div style={{fontSize:10,color:'#0369a1'}}>+{fmtV(po.tambah_rc)} perpanjangan</div>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontWeight:600,color: sr!=null&&sr<0 ? '#dc2626' : 'var(--c-text)'}}>
                      {sr != null ? fmtV(sr) : '-'}
                      {kr > 0 && <Bar pct={po.pct_rc} warn={wr}/>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'center'}}><StatusBadge warn={wr} pct={selesai ? null : po.pct_rc}/></td>
                    {/* Stapel Meranti */}
                    <td style={{padding:'6px 10px',textAlign:'right',color:'#16a34a',fontFamily:'monospace',fontWeight:600}}>{vsm > 0 ? fmtV(vsm) : '-'}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace'}}>{ksm ? fmtV(ksm) : '-'}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontWeight:600,color: ssm!=null&&ssm<0 ? '#dc2626' : 'var(--c-text)'}}>
                      {ssm != null ? fmtV(ssm) : '-'}
                      {ksm > 0 && <Bar pct={po.pct_stapel_meranti} warn={wsm}/>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'center'}}><StatusBadge warn={wsm} pct={selesai ? null : po.pct_stapel_meranti}/></td>
                    {/* Stapel RC */}
                    <td style={{padding:'6px 10px',textAlign:'right',color:'#059669',fontFamily:'monospace',fontWeight:600}}>{vsr > 0 ? fmtV(vsr) : '-'}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace'}}>{ksr ? fmtV(ksr) : '-'}</td>
                    <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontWeight:600,color: ssr!=null&&ssr<0 ? '#dc2626' : 'var(--c-text)'}}>
                      {ssr != null ? fmtV(ssr) : '-'}
                      {ksr > 0 && <Bar pct={po.pct_stapel_rc} warn={wsr}/>}
                    </td>
                    <td style={{padding:'6px 10px',textAlign:'center'}}><StatusBadge warn={wsr} pct={selesai ? null : po.pct_stapel_rc}/></td>
                    {canEdit && (
                      <td style={{padding:'6px 10px',textAlign:'center'}}>
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={()=>setFormPO({...po, volume_meranti_m3: po.volume_kontrak_meranti_awal ?? '', volume_rc_m3: po.volume_kontrak_rc_awal ?? '', volume_stapel_meranti_m3: po.volume_kontrak_stapel_meranti ?? '', volume_stapel_rc_m3: po.volume_kontrak_stapel_rc ?? '', harga_meranti_rp: po.harga_meranti_rp || '', harga_rc_rp: po.harga_rc_rp || '', harga_ki_rp: po.harga_ki_rp || ''})} className="btn btn-secondary btn-sm px-1.5"><Edit2 size={11}/></button>
                          <button onClick={()=>handleDelete(po)} className="btn btn-danger btn-sm px-1.5"><Trash2 size={11}/></button>
                        </div>
                      </td>
                    )}
                  </tr>
                )
              })}
              {/* Baris total */}
              <tr style={{borderTop:'2px solid var(--c-border)',background:'var(--c-surface2)',fontWeight:700}}>
                <td colSpan={3} style={{padding:'6px 10px',fontSize:11,color:'var(--c-text2)'}}>TOTAL</td>
                <td style={{padding:'6px 10px',textAlign:'right',color:'#7c3aed',fontFamily:'monospace',fontSize:11}}>{fmtV(totalM)}</td>
                <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace',fontSize:11}}>{totalKM ? fmtV(totalKM) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontSize:11,color:totalKM&&(totalKM-totalM)<0?'#dc2626':'var(--c-text)'}}>
                  {totalKM ? fmtV(totalKM - totalM) : '-'}
                </td>
                <td/>
                <td style={{padding:'6px 10px',textAlign:'right',color:'#0891b2',fontFamily:'monospace',fontSize:11}}>{fmtV(totalR)}</td>
                <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace',fontSize:11}}>{totalKR ? fmtV(totalKR) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontSize:11,color:totalKR&&(totalKR-totalR)<0?'#dc2626':'var(--c-text)'}}>
                  {totalKR ? fmtV(totalKR - totalR) : '-'}
                </td>
                <td/>{/* status RC */}
                <td style={{padding:'6px 10px',textAlign:'right',color:'#16a34a',fontFamily:'monospace',fontSize:11,fontWeight:700}}>{totalSM > 0 ? fmtV(totalSM) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace',fontSize:11}}>{totalKSM ? fmtV(totalKSM) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontSize:11,color:totalKSM&&(totalKSM-totalSM)<0?'#dc2626':'var(--c-text)',fontWeight:700}}>
                  {totalKSM ? fmtV(totalKSM - totalSM) : '-'}
                </td>
                <td/>{/* status SM */}
                <td style={{padding:'6px 10px',textAlign:'right',color:'#059669',fontFamily:'monospace',fontSize:11,fontWeight:700}}>{totalSR > 0 ? fmtV(totalSR) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',color:'var(--c-text2)',fontFamily:'monospace',fontSize:11}}>{totalKSR ? fmtV(totalKSR) : '-'}</td>
                <td style={{padding:'6px 10px',textAlign:'right',fontFamily:'monospace',fontSize:11,color:totalKSR&&(totalKSR-totalSR)<0?'#dc2626':'var(--c-text)',fontWeight:700}}>
                  {totalKSR ? fmtV(totalKSR - totalSR) : '-'}
                </td>
                <td/>{/* status SR */}
                {canEdit && <td/>}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────
export default function CustomerPage() {
  const { hasRole }               = useAuth()
  const confirmDialog             = useConfirm()
  const [rows,     setRows]       = useState([])
  const [loading,  setLoading]    = useState(true)
  const [modal,    setModal]      = useState(null)
  const [inputQ,       setInputQ]     = useState('')
  const [search,       setSearch]     = useState('')
  const [expanded,     setExpanded]   = useState(null)
  const [showNonaktif, setShowNonaktif] = useState(false)

  const load = (q='', nonaktif=showNonaktif) => {
    setLoading(true)
    api.get('/customer', {params:{q, status: nonaktif ? 'semua' : 'Aktif'}})
      .then(r => setRows(r.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(search, showNonaktif) }, [showNonaktif])
  useEffect(() => { load() }, [])

  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const cid = params.get('cust')
    const poid = params.get('po')
    if (!cid || rows.length === 0) return
    const id = Number(cid)
    if (rows.find(r => r.id === id)) {
      setExpanded(id)
      setTimeout(() => {
        const target = poid
          ? document.getElementById(`po-row-${poid}`)
          : document.getElementById(`cust-row-${id}`)
        if (target) {
          target.scrollIntoView({ behavior:'smooth', block:'center' })
          target.style.transition = 'box-shadow 0.3s'
          target.style.boxShadow = '0 0 0 3px #dc2626'
          setTimeout(() => { target.style.boxShadow = '' }, 2500)
        }
      }, 300)
      setParams({}, { replace: true })
    } else if (cid) {
      toast.error('Customer tidak ada di daftar aktif. Aktifkan "Tampilkan Nonaktif".')
      setParams({}, { replace: true })
    }
  }, [rows, params])

  const handleSave = async (form) => {
    if (form.id) await api.put(`/customer/${form.id}`, form)
    else         await api.post('/customer', form)
    setModal(null)
    load(search)
  }

  const handleDelete = async (r) => {
    if (!await confirmDialog({
      title: 'Hapus Customer',
      message: `Hapus customer "${r.nama_customer}"?`,
      confirmText: 'Ya, Hapus',
    })) return
    try {
      const res = await api.delete(`/customer/${r.id}`)
      if (res.data?.pesan) {
        toast(res.data.pesan, { icon: 'ℹ️', duration: 5000 })
      } else {
        toast.success('Customer berhasil dihapus')
      }
      load(search, showNonaktif)
    } catch {}
  }

  const applySearch = e => { e.preventDefault(); setSearch(inputQ); load(inputQ, showNonaktif) }

  return (
    <div className="page-enter space-y-5">
      {modal && (
        <CustomerForm
          initial={modal === 'tambah' ? null : modal}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-wide" style={{color:'var(--c-text)'}}>MASTER CUSTOMER</h1>
          <p className="text-xs mt-0.5" style={{color:'var(--c-text2)'}}>Data pembeli kayu bulat & rekapitulasi PO / Kontrak</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={()=>load(search, showNonaktif)} className="btn btn-secondary btn-sm"><RefreshCw size={13}/></button>
          <button
            onClick={()=>setShowNonaktif(v=>!v)}
            className="btn btn-sm"
            style={{background: showNonaktif ? 'var(--c-surface2)' : 'var(--c-border)', color:'var(--c-text2)', border:'1px solid var(--c-border)'}}>
            {showNonaktif ? 'Sembunyikan Nonaktif' : 'Tampilkan Nonaktif'}
          </button>
          {hasRole('admin') && (
            <button onClick={()=>setModal('tambah')} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Customer</button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="card p-4">
        <form onSubmit={applySearch} className="flex gap-3">
          <div className="flex-1 relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{color:'var(--c-text3)'}}/>
            <input className="input pl-9" placeholder="Cari nama atau kode customer…" value={inputQ} onChange={e=>setInputQ(e.target.value)}/>
          </div>
          <button type="submit" className="btn btn-primary btn-sm">Cari</button>
          <button type="button" onClick={()=>{setInputQ('');setSearch('');load('')}} className="btn btn-secondary btn-sm">Reset</button>
        </form>
      </div>

      {/* List */}
      <div className="space-y-2">
        {loading ? (
          <div className="card p-8 text-center">
            <RefreshCw size={24} className="animate-spin mx-auto mb-2" style={{color:'var(--c-text3)'}}/>
            <div className="text-sm" style={{color:'var(--c-text2)'}}>Memuat…</div>
          </div>
        ) : rows.length === 0 ? (
          <div className="card p-12 text-center">
            <Users size={40} className="mx-auto mb-3" style={{color:'var(--c-text3)'}}/>
            <div className="font-semibold text-sm mb-1" style={{color:'var(--c-text2)'}}>Belum ada data customer</div>
            {hasRole('admin') && (
              <button onClick={()=>setModal('tambah')} className="btn btn-primary btn-sm mt-3"><Plus size={13}/> Tambah Customer</button>
            )}
          </div>
        ) : rows.map(r => (
          <div key={r.id} id={`cust-row-${r.id}`} className="card overflow-hidden"
            style={ expanded===r.id ? { boxShadow:'0 0 0 2px var(--c-accent)' } : undefined }>
            {/* Header baris */}
            <div className="flex items-center gap-4 p-4 cursor-pointer select-none"
              onClick={()=>setExpanded(expanded===r.id ? null : r.id)}>
              <div className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-lg flex-shrink-0"
                style={{background:'var(--c-accent3)',color:'var(--c-accent)'}}>
                {r.nama_customer?.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-sm" style={{color:'var(--c-text)'}}>{r.nama_customer}</span>
                  <span className="font-mono text-xs" style={{color:'var(--c-text3)'}}>{r.kode_customer}</span>
                  {r.status==='Aktif'
                    ? <span className="badge badge-teal text-xs">Aktif</span>
                    : <span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}
                </div>
                <div className="flex gap-4 mt-0.5 flex-wrap">
                  {r.no_iui  && <span className="text-xs" style={{color:'var(--c-text2)'}}>IUI: <span className="font-mono">{r.no_iui}</span></span>}
                  {r.no_hp   && <span className="text-xs" style={{color:'var(--c-text2)'}}>{r.no_hp}</span>}
                  {r.email   && <span className="text-xs" style={{color:'var(--c-text2)'}}>{r.email}</span>}
                  {r.kota    && <span className="text-xs" style={{color:'var(--c-text2)'}}>{r.kota}{r.provinsi?', '+r.provinsi:''}</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {hasRole('superadmin') && (<>
                  <button onClick={e=>{e.stopPropagation();setModal({...r})}} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                  <button onClick={e=>{e.stopPropagation();handleDelete(r)}}  className="btn btn-danger btn-sm px-2"><Trash2 size={12}/></button>
                </>)}
                {expanded===r.id ? <ChevronUp size={16} style={{color:'var(--c-text3)'}}/> : <ChevronDown size={16} style={{color:'var(--c-text3)'}}/>}
              </div>
            </div>

            {/* Expanded */}
            {expanded === r.id && (
              <div className="px-4 pb-4" style={{borderTop:'1px solid var(--c-border)'}}>
                {/* Info dasar */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
                  {[
                    {label:'Alamat', value: r.alamat ? `${r.alamat}${r.kota?', '+r.kota:''}${r.provinsi?', '+r.provinsi:''}` : null},
                    {label:'No. HP', value: r.no_hp},
                    {label:'Email',  value: r.email},
                    {label:'No. IUI',value: r.no_iui},
                  ].filter(x=>x.value).map(({label,value})=>(
                    <div key={label}>
                      <div className="text-xs" style={{color:'var(--c-text3)'}}>{label}</div>
                      <div className="text-sm font-medium" style={{color:'var(--c-text)'}}>{value}</div>
                    </div>
                  ))}
                  {(r.nama_pic||r.jabatan_pic) && (
                    <div className="col-span-2">
                      <div className="text-xs" style={{color:'var(--c-text3)'}}>PIC</div>
                      <div className="text-sm font-medium" style={{color:'var(--c-text)'}}>
                        {r.nama_pic}{r.jabatan_pic ? ` (${r.jabatan_pic})` : ''}{r.hp_pic ? ` - ${r.hp_pic}` : ''}
                      </div>
                    </div>
                  )}
                </div>
                {/* Rekap PO */}
                <RekapPO customerId={r.id} canCreate={hasRole('admin')} canEdit={hasRole('superadmin')}/>
                {/* Opsi Lokasi untuk Lampiran BAP */}
                <LokasiManager customerId={r.id} canCreate={hasRole('admin')} canEdit={hasRole('superadmin')}/>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

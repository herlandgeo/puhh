/**
 * CustomerPage.jsx - Master Customer
 * Form: Nama, Alamat, Kontak, PIC
 * Rekap PO/Kontrak: dikelola terpisah di expanded section
 */
import { useState, useEffect, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Edit2, Trash2, Search, RefreshCw, Users, X, ChevronDown, ChevronUp, AlertTriangle, AlertCircle, Save, ArrowRightLeft } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../utils/api'
import { useAuth } from '../hooks/useAuth'
import { useConfirm, useMintaAlasan } from '../components/ConfirmModal'
import KpiStrip from '../components/KpiStrip'
import { usePitaHalaman } from '../components/PitaPerintah'
import { usePanelSamping, GrupPanel, RingkasPanel } from '../components/PanelSamping'
import { useStatusHalaman } from '../components/BarStatus'
import { KotakCari, TombolBersihkan } from '../components/Saring'
import TabelAtribut, { type Kolom } from '../components/TabelAtribut'

import { fmtVol as fmtV, fmtVol4, fmtRp, fmtTglSlash as fmtTgl, fmtTgl as fmtTglPendek, tglInput, tglLokal } from '../utils/fmt'

import type { Rec } from '../types/data'
import type { Customer, CustomerPo } from '../types/entities'
import { tinggiVh } from '../utils/tinggi'
import { usePopupTutup } from '../hooks/usePopupTutup'
// ── Form Customer (hanya info dasar) ─────────────────────
const emptyForm = () => ({
  kode_customer:'', nama_customer:'',
  no_iui:'',
  alamat:'', kota:'', provinsi:'',
  no_hp:'', no_fax:'', email:'',
  nama_pic:'', jabatan_pic:'', hp_pic:'',
  status:'Aktif', keterangan:''
})

function CustomerForm({ initial, onSave, onClose }: { initial: Rec | null; onSave: (...args: any[]) => any; onClose: (...args: any[]) => any }) {
  usePopupTutup(onClose)
  const [form, setForm]       = useState(initial ? {...initial} : emptyForm())
  const [loading, setLoading] = useState(false)
  const [tab, setTab]         = useState('identitas')
  const isEdit = !!initial?.id
  const set = (k: string,v: any) => setForm((f: any)=>({...f,[k]:v}))

  const handleSave = async () => {
    if (!form) return
    if (!form.kode_customer) { toast.error('Kode Pembeli wajib diisi'); return }
    if (!form.nama_customer)  { toast.error('Nama Pembeli wajib diisi'); return }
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
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{background:'rgba(15,23,42,0.55)',backdropFilter:'blur(6px)'}}>
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl overflow-hidden"
        style={{background:'var(--c-surface)',boxShadow:'var(--shadow-lg)'}}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0"
          style={{borderBottom:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <h2 className="font-display font-bold text-lg" style={{color:'var(--c-text)'}}>
            {isEdit ? 'Edit Pembeli' : 'Tambah Pembeli Baru'}
          </h2>
          <button aria-label="Tutup" title="Tutup" onClick={onClose} className="p-1.5 rounded-lg" style={{color:'var(--c-text2)'}}><X size={18}/></button>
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
                <label className="label">Kode Pembeli <span className="text-red-400">*</span></label>
                <input className="input" disabled={isEdit} value={form.kode_customer} onChange={e=>set('kode_customer',e.target.value)} placeholder="Contoh: PB-001"/>
              </div>
              <div>
                <label className="label">Nama Pembeli <span className="text-red-400">*</span></label>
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
              <div className="rounded-xl p-3 text-xs" style={{background:'var(--t-biru-bg)',border:'1px solid var(--t-biru-garis)',color:'var(--t-biru-tx)'}}>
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
                                   volume_meranti_m3:'', volume_rc_m3:'', blok: [] as Rec[] })
// kuota PO: kosong ditulis 0,00 (bukan '-') karena nol itu angka kuota yang sah
const fmtM3 = (n: any) => fmtV(n || 0)

// Setiap perpanjangan boleh menambah volume kontrak kayu batang perbatang.
// Volume kontrak efektif = volume awal PO + jumlah seluruh perpanjangan.
function PerpanjanganManager({ customerId, poId, onChanged, awalMeranti = 0, awalRc = 0 }: { customerId: any; poId: any; onChanged: (...args: any[]) => any; awalMeranti?: number; awalRc?: number }) {
  const confirm = useConfirm()
  const [rows, setRows]   = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState<Rec | null>(null)   // null | {judul,...} (baru/edit)
  const [saving, setSaving] = useState(false)
  const [opsiBlok, setOpsiBlok] = useState<Rec[]>([])
  useEffect(() => {
    api.get('/master/dropdown').then(r => setOpsiBlok(r.data?.blok || [])).catch(() => {})
  }, [])

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get(`/customer/${customerId}/po/${poId}/perpanjangan`); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [customerId, poId]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const set = (k: string,v: any) => setForm(f => ({ ...f, [k]: v }))

  const simpan = async () => {
    if (!form) return
    if (!form.judul?.trim()) { toast.error('Judul wajib diisi'); return }
    if ((form.blok || []).some((b: Rec) => !b.kode_blok)) { toast.error('Pilih blok pada setiap baris rincian, atau hapus barisnya'); return }
    setSaving(true)
    try {
      if (form.id) await api.put(`/customer/${customerId}/perpanjangan/${form.id}`, form)
      else         await api.post(`/customer/${customerId}/po/${poId}/perpanjangan`, form)
      toast.success('Perpanjangan tersimpan'); setForm(null); load(); onChanged?.()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
    finally { setSaving(false) }
  }

  const hapus = async (r: any) => {
    if (!(await confirm({ title:'Hapus Perpanjangan', message:`Hapus "${r.judul}"?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/customer/${customerId}/perpanjangan/${r.id}`); load(); onChanged?.() } catch {}
  }

  const fmtTgl = fmtTglPendek
  const sisaHari = (d: any) => d ? Math.ceil((new Date(d).getTime() - new Date().getTime()) / 86400000) : null
  const tambahM = rows.reduce((a, r) => a + (Number(r.volume_meranti_m3) || 0), 0)
  const tambahR = rows.reduce((a, r) => a + (Number(r.volume_rc_m3) || 0), 0)
  const awalM = Number(awalMeranti) || 0, awalR = Number(awalRc) || 0

  return (
    <div className="space-y-3">
      {/* Akumulasi volume kontrak kayu batang perbatang */}
      <div className="rounded-xl p-3 text-xs" style={{background:'var(--c-surface2)',border:'1px solid var(--c-border)'}}>
        <div className="font-semibold uppercase tracking-wide mb-2" style={{color:'var(--t-ungu-kuat)'}}>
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
              <td className="text-right" style={{color:'var(--t-sky-tx)'}}>{fmtM3(tambahM)}</td>
              <td className="text-right" style={{color:'var(--t-sky-tx)'}}>{fmtM3(tambahR)}</td></tr>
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
          <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'var(--t-ungu-kuat)'}}>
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
          {!(form.blok || []).length && <div className="grid grid-cols-2 gap-3">
            {([['harga_meranti_rp', 'Meranti'], ['harga_rc_rp', 'RC']] as const).map(([k, nama]) => (
              <div key={k}>
                <label className="label">Harga baru {nama} (Rp/m³)</label>
                <input className="input" type="number" min="0" value={form[k] ?? ''} onChange={e=>set(k,e.target.value)} placeholder="harga awal PO"/>
              </div>
            ))}
          </div>}
          <BlokPO blok={form.blok || []} setBlok={b => set('blok', b)} opsi={opsiBlok}
            kontrak={{ meranti: angka(form.volume_meranti_m3), rc: angka(form.volume_rc_m3) }}
            batasNama="perpanjangan" judul="Rincian Blok Tambahan"
            petunjuk="Pilih blok yang menerima tambahan volume perpanjangan ini (boleh blok yang belum ada di rincian PO). Harga (opsional) hanya untuk volume tambahan ini: volume awal blok dijual dengan harga lamanya sampai habis, baru sesudah itu memakai harga perpanjangan, perpanjangan pertama dulu. Harga kosong = memakai harga awal."
            kosong="Belum ada rincian blok: tambahan volume berlaku untuk PO secara keseluruhan."/>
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
                      ? <span className="ml-2 badge" style={{background:'var(--t-merah-bg2)',color:'var(--t-merah-tx)'}}>Berakhir</span>
                      : sisa <= 30
                        ? <span className="ml-2 badge" style={{background:'var(--t-kuning-bg3)',color:'var(--t-oranye-tx2)'}}>{sisa} hari lagi</span>
                        : <span className="ml-2 badge" style={{background:'var(--t-hijau-bg2)',color:'var(--t-hijau-tx2)'}}>{sisa} hari lagi</span>)}
                  </div>
                  {(Number(r.volume_meranti_m3) > 0 || Number(r.volume_rc_m3) > 0) && (
                    <div className="text-xs mt-1 font-mono" style={{color:'var(--t-ungu-kuat)'}}>
                      + Meranti {fmtM3(r.volume_meranti_m3)} m³{r.harga_meranti_rp > 0 ? ` @${fmtRp(r.harga_meranti_rp)}` : ''} · + RC {fmtM3(r.volume_rc_m3)} m³{r.harga_rc_rp > 0 ? ` @${fmtRp(r.harga_rc_rp)}` : ''}
                    </div>
                  )}
                  {r.blok?.length > 0 && (
                    <div className="text-xs mt-1 flex flex-wrap gap-1.5">
                      {r.blok.map((b: Rec) => (
                        <span key={b.kode_blok} className="badge font-mono" title={b.nama_blok || ''}
                          style={{background:'var(--c-surface)',border:'1px solid var(--c-border)',color:'var(--c-text2)'}}>
                          {b.kode_blok}
                          {Number(b.volume_meranti_m3) > 0 ? ` · M +${fmtM3(b.volume_meranti_m3)}${b.harga_meranti_rp > 0 ? ` @${fmtRp(b.harga_meranti_rp)}` : ''}` : ''}
                          {Number(b.volume_rc_m3) > 0 ? ` · RC +${fmtM3(b.volume_rc_m3)}${b.harga_rc_rp > 0 ? ` @${fmtRp(b.harga_rc_rp)}` : ''}` : ''}
                          {Number(b.volume_ki_m3) > 0 ? ` · KI +${fmtM3(b.volume_ki_m3)}${b.harga_ki_rp > 0 ? ` @${fmtRp(b.harga_ki_rp)}` : ''}` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {r.keterangan && <div className="text-xs mt-1" style={{color:'var(--c-text2)'}}>{r.keterangan}</div>}
                </div>
                <div className="flex gap-1 shrink-0">
                  <button aria-label="Ubah" title="Ubah" onClick={()=>setForm({ ...r, tgl_mulai: tglInput(r.tgl_mulai), tgl_berakhir: tglInput(r.tgl_berakhir),
                                                   volume_meranti_m3: r.volume_meranti_m3 ?? '', volume_rc_m3: r.volume_rc_m3 ?? '',
                                                   blok: (r.blok || []).map((b: Rec) => ({
                                                     kode_blok: b.kode_blok, volume_meranti_m3: b.volume_meranti_m3 ?? '',
                                                     volume_rc_m3: b.volume_rc_m3 ?? '', volume_ki_m3: b.volume_ki_m3 ?? '',
                                                     harga_meranti_rp: b.harga_meranti_rp || '', harga_rc_rp: b.harga_rc_rp || '',
                                                     harga_ki_rp: b.harga_ki_rp || '',
                                                     keterangan: b.keterangan || '' })) })}
                    className="btn btn-secondary btn-sm px-2"><Edit2 size={11}/></button>
                  <button aria-label="Hapus" title="Hapus" onClick={()=>hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={11}/></button>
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

// ── Rincian PO per blok ───────────────────────────────────
// Satu No. PO/Kontrak bisa memuat beberapa blok dengan volume dan harga berbeda. Blok dipilih dari
// master Blok RKT; blok tanpa harga memakai harga PO di formulir.
const emptyBlok = () => ({ kode_blok:'', volume_meranti_m3:'', volume_rc_m3:'', volume_ki_m3:'',
  harga_meranti_rp:'', harga_rc_rp:'', harga_ki_rp:'', keterangan:'' })

const angka = (v: any) => Number(String(v ?? '').replace(',', '.')) || 0

const PETUNJUK_PO = 'Isi bila PO ini terdiri dari beberapa blok dengan volume atau harga berbeda. Setiap blok punya ' +
  'harga sendiri (wajib untuk kelompok yang bervolume) dan dipakai menghitung nominal penjualan dari blok itu.'

function BlokPO({ blok, setBlok, opsi, kontrak, denganHarga = true, batasNama = 'PO', judul = 'Rincian per Blok',
  petunjuk = PETUNJUK_PO, kosong = 'Belum ada rincian blok: volume dan harga di atas berlaku untuk semua blok.' }: {
  blok: Rec[]; setBlok: (b: Rec[]) => void; opsi: Rec[]; kontrak: { meranti: number; rc: number }
  denganHarga?: boolean; batasNama?: string; judul?: string; petunjuk?: string; kosong?: string
}) {
  const dipakai = new Set(blok.map(b => b.kode_blok))
  // blok yang sudah ada di PO tetap bisa dipilih walau kini tidak aktif di master
  const semua = [...opsi, ...blok.filter(b => b.kode_blok && !opsi.some(o => o.value === b.kode_blok))
    .map(b => ({ value: b.kode_blok, label: b.kode_blok }))]
  const ubah = (i: number, k: string, v: any) => setBlok(blok.map((b, j) => j === i ? { ...b, [k]: v } : b))
  const total = (k: string) => blok.reduce((a, b) => a + angka(b[k]), 0)
  const KEL: [string, string][] = [['Meranti', 'meranti'], ['RC', 'rc'], ['KI', 'ki']]

  return (
    <div className="pt-3 mt-1 space-y-2" style={{borderTop:'1px dashed var(--c-border)'}}>
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-wide" style={{color:'var(--t-oranye-tx2)'}}>{judul}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBlok([...blok, emptyBlok()])}>
          <Plus size={12}/> Tambah Blok
        </button>
      </div>
      <div className="text-xs" style={{color:'var(--c-text3)'}}>{petunjuk}</div>
      {blok.length === 0 && (
        <div className="text-xs italic" style={{color:'var(--c-text3)'}}>{kosong}</div>
      )}
      {blok.map((b, i) => (
        <div key={i} className="rounded-lg p-2.5 space-y-2"
          style={{border:'1px solid var(--c-border)',background:'var(--c-surface2)'}}>
          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <label className="label">Blok RKT</label>
              <select className="input" value={b.kode_blok} onChange={e => ubah(i, 'kode_blok', e.target.value)}>
                <option value="">- Pilih blok -</option>
                {semua.map(o => (
                  <option key={o.value} value={o.value} disabled={dipakai.has(o.value) && o.value !== b.kode_blok}>
                    {o.value}{o.label && o.label !== o.value ? ` — ${o.label}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-danger btn-sm px-2 mb-0.5" title="Hapus blok"
              onClick={() => setBlok(blok.filter((_, j) => j !== i))}><Trash2 size={12}/></button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {KEL.map(([lbl, k]) => (
              <div key={k}>
                <label className="label">Volume {lbl} (m³)</label>
                <input className="input" type="number" step="0.0001" min="0" placeholder="0"
                  value={b[`volume_${k}_m3`]} onChange={e => ubah(i, `volume_${k}_m3`, e.target.value)}/>
              </div>
            ))}
          </div>
          {denganHarga && (
            <div className="grid grid-cols-3 gap-2">
              {KEL.map(([lbl, k]) => (
                <div key={k}>
                  <label className="label">Harga {lbl} (Rp/m³)</label>
                  <input className="input" type="number" step="1" min="0" placeholder="0"
                    value={b[`harga_${k}_rp`]} onChange={e => ubah(i, `harga_${k}_rp`, e.target.value)}/>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {blok.length > 0 && (
        <div className="text-xs flex flex-wrap gap-x-4 gap-y-0.5">
          {([['Meranti', 'meranti', kontrak.meranti], ['RC', 'rc', kontrak.rc]] as [string, string, number][]).map(([lbl, k, batas]) => {
            const t = total(`volume_${k}_m3`)
            const lebih = batas > 0 && t > batas + 0.0001
            return (
              <span key={k} style={{color: lebih ? 'var(--c-danger)' : 'var(--c-text2)', fontWeight: lebih ? 700 : 400}}>
                Total {lbl} per blok: <span className="font-mono">{fmtV(t)}</span>
                {batas > 0 ? ` dari ${fmtV(batas)} m³ ${batasNama} (${lebih ? 'LEBIH ' + fmtV(t - batas) : 'sisa ' + fmtV(batas - t)})` : ' m³'}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function POForm({ customerId, initial, onSaved, onClose, onRefresh }: { customerId: any; initial: Rec | null; onSaved: (...args: any[]) => any; onClose: (...args: any[]) => any; onRefresh: (...args: any[]) => any }) {
  const [form, setForm]   = useState<Rec>(initial ? {
    ...initial,
    tgl_mulai:                tglInput(initial.tgl_mulai),
    tgl_berakhir:             tglInput(initial.tgl_berakhir),
    volume_meranti_m3:        initial.volume_meranti_m3        ?? '',
    volume_rc_m3:             initial.volume_rc_m3             ?? '',
    volume_stapel_meranti_m3: initial.volume_stapel_meranti_m3 ?? '',
    volume_stapel_rc_m3:      initial.volume_stapel_rc_m3      ?? '',
    harga_meranti_rp:         initial.harga_meranti_rp         ?? '',
    harga_rc_rp:              initial.harga_rc_rp              ?? '',
    harga_ki_rp:              initial.harga_ki_rp              ?? '',
  } : emptyPO())
  // Rekap mengirim kuota GABUNGAN (awal + perpanjangan) dan blok yang hanya ada di perpanjangan. Form PO hanya
  // mengedit rincian milik PO, dengan volume AWAL; kalau tidak, tambahan perpanjangan ikut tersimpan ke PO.
  const awalBlok = (b: Rec, k: string) => (b[`awal_${k}`] ?? b[`volume_${k}_m3`]) || ''
  const [blok, setBlok] = useState<Rec[]>(() => (initial?.blok || []).filter((b: Rec) => b.ada_di_po !== false).map((b: Rec) => ({
    kode_blok: b.kode_blok,
    volume_meranti_m3: awalBlok(b, 'meranti'), volume_rc_m3: awalBlok(b, 'rc'), volume_ki_m3: awalBlok(b, 'ki'),
    harga_meranti_rp: b.harga_meranti_rp || '', harga_rc_rp: b.harga_rc_rp || '', harga_ki_rp: b.harga_ki_rp || '',
    keterangan: b.keterangan || '',
  })))
  const [opsiBlok, setOpsiBlok] = useState<Rec[]>([])
  useEffect(() => {
    api.get('/master/dropdown').then(r => setOpsiBlok(r.data?.blok || [])).catch(() => {})
  }, [])
  const [saving, setSaving] = useState(false)
  const set = (k: string,v: any) => setForm((f: any)=>({...f,[k]:v}))
  // volume tambahan yang sudah dialokasikan ke blok oleh perpanjangan; tidak ikut jatah rincian blok PO
  const dialokasiPerpanjangan = (k: string) =>
    (initial?.blok || []).reduce((a: number, b: Rec) => a + (Number(b[`tambah_${k}`]) || 0), 0)

  const handleSave = async () => {
    if (!form) return
    if (!form.no_po_kontrak?.trim()) { toast.error('No. PO/Kontrak wajib diisi'); return }
    if (blok.some(b => !b.kode_blok)) { toast.error('Pilih blok pada setiap baris rincian, atau hapus barisnya'); return }
    // harga tiap blok berbeda: blok bervolume wajib punya harga sendiri, tidak memakai harga gabungan PO
    const tanpaHarga = blok.find(b => (['meranti', 'rc', 'ki'] as const)
      .some(k => angka(b[`volume_${k}_m3`]) > 0 && !(angka(b[`harga_${k}_rp`]) > 0)))
    if (tanpaHarga) { toast.error(`Isi harga per kelompok untuk blok ${tanpaHarga.kode_blok}`); return }
    setSaving(true)
    try {
      if (initial?.id) {
        await api.put(`/customer/${customerId}/po/${initial.id}`, form)
        // rincian blok disimpan terpisah; dilewati bila PO memang tidak pernah punya rincian
        if (blok.length > 0 || (initial.blok || []).some((b: Rec) => b.ada_di_po !== false))
          await api.put(`/customer/${customerId}/po/${initial.id}/blok`, { blok })
      } else {
        // PO baru: blok ikut dalam satu permintaan (divalidasi sebelum PO dibuat, tak ada PO setengah jadi)
        await api.post(`/customer/${customerId}/po`, { ...form, blok })
      }
      onSaved()
    } catch {} finally { setSaving(false) }
  }

  return (
    <div className="rounded-xl p-4 space-y-3" style={{background:'var(--c-surface)',border:'2px solid var(--c-accent)'}}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wide" style={{color:'var(--c-accent)'}}>
          {initial?.id ? 'Edit' : 'Tambah'} No. PO / Kontrak
        </span>
        <button aria-label="Tutup" title="Tutup" onClick={onClose} style={{color:'var(--c-text3)'}}><X size={14}/></button>
      </div>
      <div>
        <label className="label">No. PO / Kontrak <span className="text-red-400">*</span></label>
        <input className="input" value={form.no_po_kontrak} onChange={e=>set('no_po_kontrak',e.target.value)} placeholder="Nomor PO atau Nomor Kontrak"/>
      </div>
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'var(--t-ungu-kuat)'}}>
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
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'var(--c-success)'}}>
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
      {/* harga gabungan tetap ada: dipakai penjualan dari blok di luar rincian (dibolehkan) */}
      <>
      <div className="text-xs font-semibold uppercase tracking-wide mt-1" style={{color:'var(--c-warn)'}}>
        Harga per Kelompok (Rp/m³) <span className="font-normal normal-case" style={{color:'var(--c-text3)'}}>{blok.length === 0
          ? '· berlaku bila PO tanpa rincian blok; tambahkan rincian blok bila harga tiap blok berbeda'
          : '· untuk penjualan dari blok di luar rincian; blok yang dirinci memakai harganya sendiri'}</span>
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
      </>
      <BlokPO blok={blok} setBlok={setBlok} opsi={opsiBlok}
        kontrak={{ meranti: angka(form.volume_meranti_m3) + angka(initial?.tambah_meranti) - dialokasiPerpanjangan('meranti'),
                   rc:      angka(form.volume_rc_m3)      + angka(initial?.tambah_rc)      - dialokasiPerpanjangan('rc') }}/>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Tanggal Mulai</label>
          <input className="input" type="date" value={form.tgl_mulai||''} onChange={e=>set('tgl_mulai',e.target.value)}/>
        </div>
        <div>
          <label className="label">Tanggal Berakhir</label>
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
          <div className="text-xs font-semibold uppercase tracking-wide mb-2" style={{color:'var(--t-sky-tx)'}}>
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
/** Baris blok yang hanya ada di perpanjangan PO (mis. TPTJ): kuota & realisasinya terpisah dari PO induk. */
// ── Satu tabel realisasi per kelompok (Meranti / Rimba Campuran / stapel) ──
interface KelompokRealisasi { judul: string; warna: string; vol: string; kon: string; pct: string; warn: string; tambah?: string; awal?: string; mutasi?: string; stapel?: boolean }
const KELOMPOK_REALISASI: KelompokRealisasi[] = [
  { judul: 'Realisasi Meranti', warna: 'var(--t-ungu-kuat)', vol: 'volume_meranti', kon: 'volume_kontrak_meranti', pct: 'pct_meranti', warn: 'warning_meranti', tambah: 'tambah_meranti', awal: 'volume_kontrak_meranti_awal', mutasi: 'mutasi_meranti' },
  { judul: 'Realisasi Rimba Campuran', warna: 'var(--t-cyan-kuat)', vol: 'volume_rc', kon: 'volume_kontrak_rc', pct: 'pct_rc', warn: 'warning_rc', tambah: 'tambah_rc', awal: 'volume_kontrak_rc_awal', mutasi: 'mutasi_rc' },
  { judul: 'Realisasi Stapel Meranti', warna: 'var(--c-success)', vol: 'volume_stapel_meranti', kon: 'volume_kontrak_stapel_meranti', pct: 'pct_stapel_meranti', warn: 'warning_stapel_meranti', stapel: true },
  { judul: 'Realisasi Stapel Rimba Campuran', warna: '#059669', vol: 'volume_stapel_rc', kon: 'volume_kontrak_stapel_rc', pct: 'pct_stapel_rc', warn: 'warning_stapel_rc', stapel: true },
]

function TabelRealisasi({ k, rows, aksi, tandai }: { k: KelompokRealisasi; rows: Rec[]; aksi?: (po: Rec) => ReactNode; tandai?: boolean }) {
  const th = (t: string, rata: 'left' | 'right' | 'center' = 'right') =>
    <th style={{ padding: '7px 10px', textAlign: rata, color: 'var(--c-text2)', fontWeight: 600, whiteSpace: 'nowrap' }}>{t}</th>
  // realisasi yang memuat kayu olahan ditulis 4 desimal (angka olahan berketelitian 4 desimal)
  const fmtK = !k.stapel && rows.some(r => Number(r.olahan_volume) > 0) ? fmtVol4 : fmtV
  const jumlah = (key: string) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0)
  const [tj, tk] = [jumlah(k.vol), jumlah(k.kon)]
  const td = { padding: '6px 10px', textAlign: 'right' as const, fontFamily: 'monospace' }
  return (
    <div className="overflow-x-auto rounded-xl" style={{ border: '1px solid var(--c-border)' }}>
      <div className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide" style={{ color: k.warna, background: 'var(--c-surface2)', borderBottom: '1px solid var(--c-border)' }}>{k.judul}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
        <thead>
          <tr style={{ background: 'var(--c-surface2)' }}>
            {th('No. PO / Kontrak', 'left')}{!k.stapel && th('SKSHHK')}{!k.stapel && th('Batang')}
            {th('Terjual (m³)')}{th('Kontrak (m³)')}{th('Sisa (m³)')}{th('Status', 'center')}{aksi && th('Aksi', 'center')}
          </tr>
        </thead>
        <tbody>
          {rows.map(po => {
            const selesai = po.status_po === 'Nonaktif' || po.status_po === 'Selesai'
            const vol = Number(po[k.vol]) || 0, kon = Number(po[k.kon]) || 0
            const sisa = kon ? kon - vol : null
            const fmtR = !k.stapel && Number(po.olahan_volume) > 0 ? fmtVol4 : fmtV
            const w = po[k.warn]
            const bg = selesai ? 'var(--c-surface2)' : w === 'kritis' ? '#fff5f5' : w === 'hampir' ? '#fffdf0' : undefined
            return (
              <tr key={po.id} id={tandai ? `po-row-${po.id}` : undefined} style={{ borderTop: '1px solid var(--c-border)', background: bg, opacity: selesai ? 0.75 : 1 }}>
                <td style={{ padding: '6px 10px', fontFamily: 'monospace', color: 'var(--c-text)', maxWidth: 260 }}>
                  <div className="truncate" title={po.no_po_kontrak}>{po.no_po_kontrak}</div>
                  {selesai && <div className="text-xs font-sans" style={{ color: 'var(--t-sky-tx)' }}>{po.status_po}</div>}
                  {!k.stapel && Number(po.olahan_volume) > 0 && <div className="text-xs font-sans" style={{ color: 'var(--c-text3)' }} title="Penjualan kayu olahan Portal Industri dengan PO ini">termasuk kayu olahan</div>}
                  {!selesai && (po.tgl_perpanjangan || po.tgl_berakhir) &&
                    <div className="text-xs font-sans" style={{ color: po.tgl_perpanjangan ? 'var(--t-sky-tx)' : 'var(--c-text3)' }}>
                      s/d {fmtTgl(po.tgl_perpanjangan || po.tgl_berakhir)}{po.tgl_perpanjangan ? ' (perpanjangan)' : ''}</div>}
                </td>
                {!k.stapel && <td style={{ ...td, fontFamily: undefined, color: 'var(--c-text2)' }}>{po.jml_skshhk}</td>}
                {!k.stapel && <td style={{ ...td, fontFamily: undefined, color: 'var(--c-text2)' }}>{po.batang}</td>}
                <td style={{ ...td, color: k.warna, fontWeight: 600 }}>{vol > 0 || !k.stapel ? fmtR(vol) : '-'}</td>
                <td style={{ ...td, color: 'var(--c-text2)' }} title={k.tambah && po[k.tambah] ? `awal ${fmtV(po[k.awal!])} + perpanjangan ${fmtV(po[k.tambah])}` : undefined}>
                  {kon ? fmtV(kon) : '-'}
                  {k.tambah && po[k.tambah] > 0 && <div style={{ fontSize: 11, color: 'var(--t-sky-tx)' }}>+{fmtV(po[k.tambah])} perpanjangan</div>}
                  {k.mutasi && Number(po[k.mutasi]) !== 0 && <div style={{ fontSize: 11, color: 'var(--t-sky-tx)' }}>{po[k.mutasi] > 0 ? '+' : '−'}{fmtV(Math.abs(po[k.mutasi]))} mutasi</div>}
                </td>
                <td style={{ ...td, fontWeight: 600, color: sisa != null && sisa < 0 ? 'var(--c-danger)' : 'var(--c-text)' }}>
                  {sisa != null ? fmtR(sisa) : '-'}
                  {kon > 0 && <Bar pct={po[k.pct]} warn={w} />}
                </td>
                <td style={{ padding: '6px 10px', textAlign: 'center' }}><StatusBadge warn={w} pct={selesai ? null : po[k.pct]} /></td>
                {aksi && <td style={{ padding: '6px 10px', textAlign: 'center' }}>{aksi(po)}</td>}
              </tr>
            )
          })}
          <tr style={{ borderTop: '2px solid var(--c-border)', background: 'var(--c-surface2)', fontWeight: 700 }}>
            <td colSpan={k.stapel ? 1 : 3} style={{ padding: '6px 10px', color: 'var(--c-text2)' }}>TOTAL</td>
            <td style={{ ...td, color: k.warna }}>{fmtK(tj)}</td>
            <td style={{ ...td, color: 'var(--c-text2)' }}>{tk ? fmtV(tk) : '-'}</td>
            <td style={{ ...td, color: tk && tk - tj < 0 ? 'var(--c-danger)' : 'var(--c-text)' }}>{tk ? fmtK(tk - tj) : '-'}</td>
            <td />{aksi && <td />}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function StatusBadge({ warn, pct }: { warn?: string; pct: number }) {
  if (warn === 'selesai') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'var(--t-sky-bg2)',color:'var(--t-sky-tx)'}}>✓ SELESAI</span>
  )
  if (warn === 'kritis') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'var(--t-merah-bg2)',color:'var(--c-danger)'}}>
      <AlertCircle size={10}/> KRITIS {pct != null ? pct+'%' : ''}
    </span>
  )
  if (warn === 'hampir') return (
    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'var(--t-kuning-bg3)',color:'var(--c-warn)'}}>
      <AlertTriangle size={10}/> HAMPIR {pct != null ? pct+'%' : ''}
    </span>
  )
  if (pct != null) return (
    <span className="inline-flex text-xs px-2 py-0.5 rounded-full whitespace-nowrap" style={{background:'var(--t-hijau-bg2)',color:'var(--t-hijau-tx4)'}}>✓ {pct}%</span>
  )
  return <span className="text-xs" style={{color:'var(--c-text3)'}}>-</span>
}

function Bar({ pct, warn }: { pct: number; warn?: string }) {
  const color = warn==='selesai' ? 'var(--t-sky-tx)' : warn==='kritis' ? 'var(--c-danger)' : warn==='hampir' ? '#f59e0b' : '#10b981'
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

function LokasiManager({ customerId, canCreate, canEdit }: { customerId: any; canCreate?: boolean; canEdit?: boolean }) {
  const confirmDialog         = useConfirm()
  const [rows,    setRows]    = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form,    setForm]    = useState<Rec | null>(null)   // null=tutup, {}=tambah, {...}=edit
  const [saving,  setSaving]  = useState(false)

  const load = () => {
    setLoading(true)
    api.get(`/customer/${customerId}/lokasi`)
      .then(r => setRows(r.data))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [customerId]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const handleSave = async () => {
    if (!form) return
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

  const handleDelete = async (loc: any) => {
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

  const byJenis = (jenis: string) => rows.filter(r => r.jenis === jenis)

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
                          <button aria-label="Ubah" title="Ubah" className="btn btn-secondary btn-sm px-1.5 py-0.5"
                            onClick={() => setForm({ ...loc })}>
                            <Edit2 size={10}/>
                          </button>
                          <button aria-label="Hapus" title="Hapus" className="btn btn-danger btn-sm px-1.5 py-0.5"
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


function RekapPO({ customerId, canCreate, canEdit }: { customerId: any; canCreate?: boolean; canEdit?: boolean }) {
  const confirmDialog         = useConfirm()
  const [rows,    setRows]    = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [formPO,  setFormPO]  = useState<Partial<CustomerPo> | null>(null)  // null=tutup, {}=tambah baru, {id,...}=edit

  const load = () => {
    setLoading(true)
    api.get(`/customer/${customerId}/rekap_po`)
      .then(r => setRows(r.data?.per_po || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [customerId]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const handleDelete = async (po: any) => {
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
        <div className="space-y-3">
          {KELOMPOK_REALISASI
            .filter(k => !k.stapel || rows.some(r => Number(r[k.kon]) || Number(r[k.vol])))
            .map((k, i) => (
              <TabelRealisasi key={k.vol} k={k} rows={rows} tandai={i === 0}
                aksi={canEdit && i === 0 ? (po: Rec) => (
                  <div className="flex items-center justify-center gap-1">
                    <button aria-label="Ubah" title="Ubah" onClick={()=>setFormPO({...po, volume_meranti_m3: po.volume_kontrak_meranti_awal ?? '', volume_rc_m3: po.volume_kontrak_rc_awal ?? '', volume_stapel_meranti_m3: po.volume_kontrak_stapel_meranti ?? '', volume_stapel_rc_m3: po.volume_kontrak_stapel_rc ?? '', harga_meranti_rp: po.harga_meranti_rp || '', harga_rc_rp: po.harga_rc_rp || '', harga_ki_rp: po.harga_ki_rp || ''})} className="btn btn-secondary btn-sm px-1.5"><Edit2 size={11}/></button>
                    <button aria-label="Hapus" title="Hapus" onClick={()=>handleDelete(po)} className="btn btn-danger btn-sm px-1.5"><Trash2 size={11}/></button>
                  </div>
                ) : undefined} />
            ))}
          {rows.filter(po => po.blok?.length > 0).map(po => (
            <div key={po.id} className="rounded-xl" style={{ border: '1px solid var(--c-border)', background: 'var(--c-surface2)', padding: '6px 10px 10px' }}>
                        <div className="text-xs font-semibold mb-1.5" style={{color:'var(--t-oranye-tx2)'}}>
                          Rincian per blok · <span className="font-mono">{po.no_po_kontrak}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {po.blok.map((b: Rec) => (
                            <div key={b.kode_blok} className="rounded-lg px-2.5 py-1.5"
                              style={{border:'1px solid var(--c-border)',background:'var(--c-surface)',minWidth:240}}>
                              <div className="font-mono font-bold text-xs" title={b.nama_blok || ''}>{b.kode_blok}
                                {b.ada_di_po === false && <span className="ml-1.5 font-sans font-normal" style={{color:'var(--t-sky-tx)'}}>(dari perpanjangan)</span>}
                              </div>
                              {([['Meranti','meranti'],['RC','rc'],['KI','ki']] as [string,string][]).map(([lbl,k]) => {
                                if (!b[`volume_${k}_m3`] && !b[`terjual_${k}`] && !b[`harga_${k}_rp`]) return null
                                return (
                                  <div key={k} className="flex items-baseline justify-between gap-3 text-xs mt-0.5">
                                    <span style={{color:'var(--c-text2)'}}>{lbl}</span>
                                    <span className="font-mono">
                                      {fmtV(b[`terjual_${k}`])}{b[`volume_${k}_m3`] ? ` / ${fmtV(b[`volume_${k}_m3`])}` : ''} m³
                                      {b[`tambah_${k}`] > 0 ? ` (+${fmtV(b[`tambah_${k}`])} perpanj.)` : ''}
                                      {b[`pct_${k}`] != null ? ` (${b[`pct_${k}`]}%)` : ''}
                                    </span>
                                    <span className="font-mono" style={{color:'var(--c-text3)'}}
                                      title="Harga berurutan: awal, lalu tiap perpanjangan">
                                      {(() => {
                                        const t: number[] = (b[`harga_tahap_${k}`] || []).filter((h: number) => h > 0)
                                        if (t.length > 1 || (t.length === 1 && !b[`harga_${k}_rp`])) return t.map(h => fmtRp(h)).join(' → ')
                                        return b[`harga_${k}_rp`] ? fmtRp(b[`harga_${k}_rp`]) : '-'
                                      })()}
                                    </span>
                                  </div>
                                )
                              })}
                              {(b.tahap_jual || []).length > 0 && (
                                <div className="mt-1.5 pt-1.5 space-y-0.5" style={{borderTop:'1px dashed var(--c-border)'}}>
                                  <div className="text-[11px] uppercase tracking-wide" style={{color:'var(--c-text3)'}}>
                                    Penjualan per tahap (menurut tanggal)
                                  </div>
                                  {b.tahap_jual.map((t: Rec, i: number) => (
                                    <div key={i} className="flex items-baseline justify-between gap-2 text-[11px]">
                                      <span className="truncate" style={{color:'var(--c-text2)'}} title={t.label}>
                                        {t.kelompok} · {t.label}
                                      </span>
                                      <span className="font-mono whitespace-nowrap">
                                        {fmtV(t.terjual)}{t.kuota != null ? ` / ${fmtV(t.kuota)}` : ''} m³
                                        {t.sisa != null && (
                                          <span style={{color: t.sisa < 0 ? 'var(--c-danger)' : 'var(--c-text3)', fontWeight: t.sisa < 0 ? 700 : 400}}>
                                            {' '}· sisa {fmtV(t.sisa)}
                                          </span>
                                        )}
                                        {' '}· {fmtRp(t.nominal)}
                                      </span>
                                    </div>
                                  ))}
                                  <div className="flex items-baseline justify-between text-[11px] font-semibold pt-0.5"
                                    style={{borderTop:'1px solid var(--c-border)'}}>
                                    <span>Pemasukan blok</span>
                                    <span className="font-mono" style={{color:'var(--t-hijau-tx2)'}}>{fmtRp(b.pemasukan)}</span>
                                  </div>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        {po.pemasukan_blok > 0 && (
                          <div className="text-xs mt-2 text-right font-semibold" style={{color:'var(--c-text2)'}}>
                            Total pemasukan dari rincian blok: <span className="font-mono" style={{color:'var(--t-hijau-tx2)'}}>{fmtRp(po.pemasukan_blok)}</span>
                          </div>
                        )}
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && <MutasiKontrak customerId={customerId} pos={rows} bolehTulis={!!canCreate} onChanged={load}/>}
    </div>
  )
}

// ── Mutasi sisa kontrak ───────────────────────────────────
// Sisa volume Meranti/RC satu TAHAP kontrak (kontrak awal atau perpanjangan/addendum) dipindah ke tahap lain,
// perpanjangan baru, atau kontrak baru pembeli yang sama; jejaknya tetap (batal = ditandai). Lihat mutasi_kontrak.rs.
const namaTahap = (noPo: string, judul?: string | null) => (judul ? `${noPo} › ${judul}` : noPo)
const kunciTahap = (t: Rec) => `${t.id_po}:${t.id_pp ?? ''}`
const BARU_KOSONG = { nomor: '', tgl_mulai: '', tgl_berakhir: '', harga_meranti_rp: '', harga_rc_rp: '', keterangan: '' }

function MutasiKontrak({ customerId, pos, bolehTulis, onChanged }: { customerId: any; pos: Rec[]; bolehTulis: boolean; onChanged: () => void }) {
  const mintaAlasan = useMintaAlasan()
  const [rows, setRows] = useState<Rec[]>([])
  const [tahap, setTahap] = useState<Rec[] | null>(null)
  const [form, setForm] = useState<Rec | null>(null)
  const [baru, setBaru] = useState(BARU_KOSONG)
  const [simpan, setSimpan] = useState(false)
  const load = () => { api.get(`/customer/${customerId}/mutasi`).then(r => setRows(r.data || [])).catch(() => setRows([])) }
  useEffect(() => { load() }, [customerId]) // eslint-disable-line react-hooks/exhaustive-deps -- muat ulang hanya saat pembeli berganti
  const buka = () => {
    setForm({ asal: '', tujuan: '', jenis: 'ada', po_pp: '', kelompok: 'Meranti', volume_m3: '', tanggal: tglLokal(), keterangan: '' })
    setBaru(BARU_KOSONG); setTahap(null)
    api.get(`/customer/${customerId}/mutasi/tahap`).then(r => setTahap(r.data || [])).catch(() => setTahap([]))
  }

  const k = form?.kelompok === 'RC' ? 'rc' : 'meranti'
  const asal = tahap?.find(t => kunciTahap(t) === form?.asal)
  const sisa = asal ? Math.max(0, Number(asal[`sisa_${k}`] || 0)) : null
  const label = (t: Rec) => `${namaTahap(t.no_po_kontrak, t.judul ?? (t.id_pp ? '' : 'Kontrak awal'))} · sisa ${fmtV(Math.max(0, Number(t[`sisa_${k}`] || 0)))} m³`
  const ubahBaru = (kunci: keyof typeof BARU_KOSONG) => (e: { target: { value: string } }) => setBaru({ ...baru, [kunci]: e.target.value })

  const kirim = async (e: FormEvent) => {
    e.preventDefault()
    if (!form || !asal) return
    const tujuan = tahap?.find(t => kunciTahap(t) === form.tujuan)
    const harga = (x: string) => (x.trim() ? Number(x) : null)
    setSimpan(true)
    try {
      await api.post(`/customer/${customerId}/mutasi`, {
        id_po_asal: asal.id_po, id_pp_asal: asal.id_pp, kelompok: form.kelompok, volume_m3: form.volume_m3,
        tanggal: form.tanggal, keterangan: form.keterangan, tujuan_jenis: form.jenis,
        id_po_tujuan: form.jenis === 'ada' ? tujuan?.id_po : form.jenis === 'perpanjangan_baru' ? Number(form.po_pp) : null,
        id_pp_tujuan: form.jenis === 'ada' ? tujuan?.id_pp ?? null : null,
        baru: form.jenis === 'ada' ? null : { ...baru, nomor: baru.nomor.trim(), harga_meranti_rp: harga(baru.harga_meranti_rp), harga_rc_rp: harga(baru.harga_rc_rp) },
      })
      toast.success('Mutasi kontrak tercatat'); setForm(null); load(); onChanged()
    } catch {} finally { setSimpan(false) }
  }
  const batal = async (m: Rec) => {
    const alasan = await mintaAlasan({ title: 'Batalkan mutasi?', message: `${fmtV(m.volume_m3)} m³ ${m.kelompok === 'RC' ? 'Rimba Campuran' : 'Meranti'} dari ${namaTahap(m.no_po_asal, m.judul_pp_asal)} ke ${namaTahap(m.no_po_tujuan, m.judul_pp_tujuan)}. Riwayatnya tetap tersimpan.`, isian: 'Alasan pembatalan', confirmText: 'Batalkan mutasi' })
    if (!alasan) return
    try { await api.post(`/customer/${customerId}/mutasi/${m.id}/batal`, { alasan }); load(); onChanged() } catch {}
  }
  const keteranganHarga = form?.jenis === 'perpanjangan_baru' ? ' (kosong = harga PO)' : ''

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-bold text-xs uppercase tracking-wide" style={{color:'var(--c-accent)'}}>Mutasi Sisa Kontrak</span>
        {bolehTulis && !form && (
          <button onClick={buka} className="btn btn-secondary btn-sm">
            <ArrowRightLeft size={12}/> Mutasi sisa
          </button>
        )}
      </div>
      {form && (
        <form onSubmit={kirim} className="card p-3 grid grid-cols-2 md:grid-cols-3 gap-2">
          <div><label className="label" htmlFor="mk-kel">Kelompok</label>
            <select id="mk-kel" className="input" value={form.kelompok} onChange={e => setForm({ ...form, kelompok: e.target.value })}>
              <option value="Meranti">Meranti</option><option value="RC">Rimba Campuran</option>
            </select></div>
          <div className="md:col-span-2"><label className="label" htmlFor="mk-asal">Dari kontrak / tahap</label>
            <select id="mk-asal" className="input" required disabled={!tahap} value={form.asal} onChange={e => setForm({ ...form, asal: e.target.value })}>
              <option value="">{tahap ? '— Pilih kontrak / tahap —' : 'Memuat…'}</option>
              {(tahap ?? []).map(t => <option key={kunciTahap(t)} value={kunciTahap(t)}>{label(t)}</option>)}
            </select></div>
          <div><label className="label" htmlFor="mk-vol">Volume (m³)</label>
            <input id="mk-vol" className="input" type="number" step="0.0001" min="0.0001" max={sisa ?? undefined} required value={form.volume_m3}
              onChange={e => setForm({ ...form, volume_m3: e.target.value })}/>
            {sisa != null && <div className="text-xs mt-0.5" style={{color:'var(--c-text3)'}}>Sisa tahap asal: {fmtV(sisa)} m³
              {sisa > 0 && <button type="button" className="ml-1 underline" onClick={() => setForm({ ...form, volume_m3: String(sisa) })}>pakai semua</button>}</div>}</div>
          <div><label className="label" htmlFor="mk-tgl">Tanggal mutasi</label>
            <input id="mk-tgl" className="input" type="date" value={form.tanggal} onChange={e => setForm({ ...form, tanggal: e.target.value })}/></div>
          <div><label className="label" htmlFor="mk-ket">Keterangan mutasi</label>
            <input id="mk-ket" className="input" value={form.keterangan} placeholder="Mis. dasar addendum No. …" onChange={e => setForm({ ...form, keterangan: e.target.value })}/></div>
          <fieldset className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <legend className="label">Pindah ke</legend>
            {([['ada', 'Kontrak / tahap yang ada'], ['perpanjangan_baru', 'Perpanjangan / addendum baru'], ['kontrak_baru', 'Kontrak baru']] as const).map(([n, t]) => (
              <label key={n} className="inline-flex items-center gap-1.5" style={{minHeight: 24}}>
                <input type="radio" name="mk-jenis" checked={form.jenis === n} onChange={() => setForm({ ...form, jenis: n })}/> {t}
              </label>
            ))}
          </fieldset>
          {form.jenis === 'ada' && (
            <div className="md:col-span-2"><label className="label" htmlFor="mk-tujuan">Ke kontrak / tahap</label>
              <select id="mk-tujuan" className="input" required value={form.tujuan} onChange={e => setForm({ ...form, tujuan: e.target.value })}>
                <option value="">— Pilih kontrak / tahap —</option>
                {(tahap ?? []).filter(t => kunciTahap(t) !== form.asal).map(t => <option key={kunciTahap(t)} value={kunciTahap(t)}>{label(t)}</option>)}
              </select></div>
          )}
          {form.jenis === 'perpanjangan_baru' && (
            <div><label className="label" htmlFor="mk-popp">PO yang diperpanjang</label>
              <select id="mk-popp" className="input" required value={form.po_pp} onChange={e => setForm({ ...form, po_pp: e.target.value })}>
                <option value="">— Pilih PO —</option>
                {pos.map(p => <option key={p.id} value={p.id}>{p.no_po_kontrak}</option>)}
              </select></div>
          )}
          {form.jenis !== 'ada' && (<>
            <div><label className="label" htmlFor="mk-nomor">{form.jenis === 'kontrak_baru' ? 'No. PO/Kontrak baru' : 'Judul / No. addendum'}</label>
              <input id="mk-nomor" className="input" required value={baru.nomor} onChange={ubahBaru('nomor')}/></div>
            <div><label className="label" htmlFor="mk-mulai">Tanggal mulai</label>
              <input id="mk-mulai" className="input" type="date" value={baru.tgl_mulai} onChange={ubahBaru('tgl_mulai')}/></div>
            <div><label className="label" htmlFor="mk-akhir">Tanggal berakhir</label>
              <input id="mk-akhir" className="input" type="date" min={baru.tgl_mulai || undefined} value={baru.tgl_berakhir} onChange={ubahBaru('tgl_berakhir')}/></div>
            <div><label className="label" htmlFor="mk-hm">Harga Meranti /m³{keteranganHarga}</label>
              <input id="mk-hm" className="input" type="number" min="0" step="any" value={baru.harga_meranti_rp} onChange={ubahBaru('harga_meranti_rp')}
                required={form.jenis === 'kontrak_baru' && k === 'meranti'}/></div>
            <div><label className="label" htmlFor="mk-hr">Harga RC /m³{keteranganHarga}</label>
              <input id="mk-hr" className="input" type="number" min="0" step="any" value={baru.harga_rc_rp} onChange={ubahBaru('harga_rc_rp')}
                required={form.jenis === 'kontrak_baru' && k === 'rc'}/></div>
            <div><label className="label" htmlFor="mk-ketbaru">Keterangan {form.jenis === 'kontrak_baru' ? 'kontrak' : 'addendum'}</label>
              <input id="mk-ketbaru" className="input" value={baru.keterangan} onChange={ubahBaru('keterangan')}/></div>
          </>)}
          <div className="col-span-full text-xs" style={{color:'var(--c-text2)'}}>
            Hanya sisa yang belum terjual yang dipindah. Volume pindahan dijual dengan harga tahap tujuan; nominal penjualan yang sudah terjadi tidak berubah. Kontrak atau addendum baru dibuat bersama mutasi.
          </div>
          <div className="col-span-full flex gap-2 justify-end">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm(null)}>Batal</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={simpan || !tahap}><Save size={12}/> Simpan mutasi</button>
          </div>
        </form>
      )}
      {rows.length === 0 ? (
        <div className="text-xs" style={{color:'var(--c-text3)'}}>Belum ada mutasi kontrak.</div>
      ) : (
        <table className="tbl text-xs">
          <thead><tr><th>Tanggal</th><th>Dari</th><th>Ke</th><th>Kelompok</th><th className="num">Volume (m³)</th><th>Keterangan</th><th>Dicatat oleh</th><th>Status</th>{bolehTulis && <th><span className="sr-only">Aksi</span></th>}</tr></thead>
          <tbody>
            {rows.map(m => (
              <tr key={m.id} style={m.dibatalkan_pada ? { color: 'var(--c-text3)' } : undefined}>
                <td>{fmtTgl(m.tanggal)}</td><td>{namaTahap(m.no_po_asal, m.judul_pp_asal)}</td><td>{namaTahap(m.no_po_tujuan, m.judul_pp_tujuan)}</td>
                <td>{m.kelompok === 'RC' ? 'Rimba Campuran' : 'Meranti'}</td><td className="num">{fmtV(m.volume_m3)}</td>
                <td>{m.keterangan || '-'}</td><td>{m.dibuat_nama || '-'}</td>
                <td>{m.dibatalkan_pada ? `Dibatalkan ${m.dibatalkan_oleh || ''}${m.alasan_batal ? `: ${m.alasan_batal}` : ''}` : 'Berlaku'}</td>
                {bolehTulis && <td>{!m.dibatalkan_pada && <button className="btn btn-secondary btn-sm" onClick={() => batal(m)}>Batalkan</button>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────
export default function CustomerPage() {
  const { hasRole }               = useAuth()
  const confirmDialog             = useConfirm()
  const [rows,     setRows]       = useState<Customer[]>([])
  const [loading,  setLoading]    = useState(true)
  const [modal,    setModal]      = useState<Rec | 'tambah' | null>(null)
  const [search,       setSearch]     = useState('')
  const [expanded,     setExpanded]   = useState<number | null>(null)
  const [showNonaktif, setShowNonaktif] = useState(false)

  const load = (q='', nonaktif=showNonaktif) => {
    setLoading(true)
    api.get<Customer[]>('/customer', {params:{q, status: nonaktif ? 'semua' : 'Aktif'}})
      .then(r => setRows(r.data))
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  // Juga muatan pertama; pencarian diterapkan lewat Enter/tombol
  useEffect(() => { load(search, showNonaktif) }, [showNonaktif]) // eslint-disable-line react-hooks/exhaustive-deps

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
          target.style.boxShadow = '0 0 0 3px var(--c-danger)'
          setTimeout(() => { target.style.boxShadow = '' }, 2500)
        }
      }, 300)
      setParams({}, { replace: true })
    } else if (cid) {
      toast.error('Pembeli tidak ada di daftar aktif. Aktifkan "Tampilkan Nonaktif".')
      setParams({}, { replace: true })
    }
  }, [rows, params]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini

  const handleSave = async (form: any) => {
    if (form.id) await api.put(`/customer/${form.id}`, form)
    else         await api.post('/customer', form)
    setModal(null)
    load(search)
  }

  const handleDelete = async (r: any) => {
    if (!await confirmDialog({
      title: 'Hapus Pembeli',
      message: `Hapus customer "${r.nama_customer}"?`,
      confirmText: 'Ya, Hapus',
    })) return
    try {
      const res = await api.delete(`/customer/${r.id}`)
      if (res.data?.pesan) {
        toast(res.data.pesan, { icon: 'ℹ️', duration: 5000 })
      } else {
        toast.success('Pembeli berhasil dihapus')
      }
      load(search, showNonaktif)
    } catch {}
  }


  usePitaHalaman([
    { label: 'Data',
      utama: hasRole('admin') && { ikon: Plus, teks: 'Tambah\ncustomer', aksi: () => setModal('tambah') },
      kecil: [
        { ikon: RefreshCw, teks: 'Muat ulang', aksi: () => load(search, showNonaktif) },
        { ikon: Users, teks: showNonaktif ? 'Sembunyikan nonaktif' : 'Tampilkan nonaktif', aksi: () => setShowNonaktif(v => !v) },
      ] },
  ], [search, showNonaktif])

  usePanelSamping(
    <>
      <GrupPanel label="Pencarian" aktif={search ? 1 : 0}>
        <KotakCari value={search} onCari={v => { setSearch(v); load(v, showNonaktif) }} placeholder="Nama atau kode pembeli…" />
      </GrupPanel>
      <GrupPanel label="Status" aktif={showNonaktif ? 1 : 0}>
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color:'var(--c-text2)' }}>
          <input type="checkbox" checked={showNonaktif} onChange={() => setShowNonaktif(v => !v)}/>
          Tampilkan pembeli nonaktif
        </label>
      </GrupPanel>
      <TombolBersihkan aktif={[search, showNonaktif].filter(Boolean).length}
        onClick={() => { setSearch(''); setShowNonaktif(false); load('', false) }} />
      <GrupPanel label="Ringkasan">
        <RingkasPanel label="Pembeli" nilai={rows.length} tebal />
        <RingkasPanel label="Aktif" nilai={rows.filter(r => r.status === 'Aktif').length} />
      </GrupPanel>
    </>,
    [search, rows, showNonaktif])

  useStatusHalaman(`${rows.length} pembeli` + (expanded ? ' · 1 dibuka' : ''), [rows.length, expanded])

  const kolom: (Kolom<Customer> | false)[] = [
    { kunci: 'kode_customer', label: 'Kode', lebar: 90 },
    { kunci: 'nama_customer', label: 'Nama Pembeli', lebar: 240,
      render: (r: any) => <b style={{ color: 'var(--c-text)' }}>{r.nama_customer}</b> },
    { kunci: 'status', label: 'Status', lebar: 80,
      render: (r: any) => r.status === 'Aktif'
        ? <span className="badge badge-teal">Aktif</span>
        : <span className="badge" style={{background:'var(--t-abu-bg)',color:'var(--t-abu-tx2)'}}>Nonaktif</span> },
    { kunci: 'no_iui', label: 'No. IUI', lebar: 150 },
    { kunci: 'no_hp', label: 'No. HP', lebar: 120 },
    { kunci: 'email', label: 'Email', lebar: 180 },
    { kunci: 'kota', label: 'Kota', lebar: 160, nilai: (r: any) => [r.kota, r.provinsi].filter(Boolean).join(', ') },
    { kunci: 'nama_pic', label: 'PIC', lebar: 160, nilai: (r: any) => [r.nama_pic, r.jabatan_pic && `(${r.jabatan_pic})`].filter(Boolean).join(' ') },
    hasRole('superadmin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: (r: any) => (
        <span className="flex gap-1" onClick={e => e.stopPropagation()}>
          <button onClick={()=>setModal({...r})} className="ta-alat" title="Edit"><Edit2 size={12}/></button>
          <button onClick={()=>handleDelete(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button>
        </span>) },
  ]

  const dibuka = rows.find(r => r.id === expanded)

  return (
    <div className="page-enter space-y-3">
      <KpiStrip memuat={loading} items={[
        { label: 'Pembeli', ikon: Users, warna: 'var(--c-accent2)', nilai: rows.length, sub: showNonaktif ? 'termasuk nonaktif' : 'aktif' },
        { label: 'Aktif', warna: 'var(--c-success)', nilai: rows.filter(r => r.status === 'Aktif').length },
        { label: 'Nonaktif', nilai: rows.filter(r => r.status !== 'Aktif').length },
      ]} />
      {modal && (
        <CustomerForm
          initial={modal === 'tambah' ? null : (modal as Rec)}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}

      {/* Tabel atribut customer; baris terpilih dirinci di panel bawah */}
      <TabelAtribut
        chip={[
          { label: 'Cari', nilai: search, hapus: () => { setSearch(''); load('', showNonaktif) } },
          { label: 'Nonaktif', nilai: showNonaktif && 'ikut tampil', hapus: () => setShowNonaktif(false) },
        ]} bersihkan={() => { setSearch(''); setShowNonaktif(false); load('', false) }}
       
        judul="Pembeli"
        kolom={kolom} baris={rows} kunciBaris="id"
        memuat={loading} kosong="Belum ada data pembeli"
        tinggi={dibuka ? 240 : tinggiVh(300)}
        terpilih={new Set<number>(expanded != null ? [expanded] : [])}
        onPilih={(s: Set<number>) => setExpanded(s.size ? [...s][s.size - 1] : null)}
        keteranganKaki={<span style={{ color: 'var(--c-text3)' }}>Pilih satu baris untuk melihat PO / kontrak & lokasi</span>}
      />

      {/* Rincian customer terpilih */}
      <div className="space-y-2">
        {dibuka && [dibuka].map(r => (
          <div key={r.id} id={`cust-row-${r.id}`} className="card overflow-hidden">
            <div className="ta-tab" style={{ borderRight: '1px solid var(--c-border)' }}>
              <Users size={13}/> {r.nama_customer} <span className="font-mono" style={{ color: 'var(--c-text3)' }}>{r.kode_customer}</span>
            </div>
            {(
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

import { useEffect, useState, useRef } from 'react'
import {
  Plus, Edit2, Trash2, RefreshCw, CheckCircle, XCircle,
  Layers, TreePine, Building2, Users, Truck, Database,
  FileText, Download, Upload, Save, Settings, ChevronDown, ChevronRight,
  AlertCircle, File, Wand2, Info, PenLine, Copy, Code, Receipt, MapPin, CalendarDays
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../utils/api'
import { useAuth } from '../hooks/useAuth.jsx'
import { useConfirm } from '../components/ConfirmModal'
import { ExcelEditorModal, WordEditorModal } from '../components/TemplateEditorModals.jsx'

const TABS = [
  { id:'blok',       label:'Blok RKT',        icon:Layers },
  { id:'jenis',      label:'Jenis Kayu',       icon:TreePine },
  { id:'tarif',      label:'Tarif PSDH/DR',    icon:Receipt },
  { id:'luaspetak',  label:'Luas Petak',       icon:Layers },
  { id:'batespetak', label:'Batas Petak (GeoJSON)', icon:MapPin },
  { id:'rencanaop',  label:'Rencana Operasional', icon:CalendarDays },
  { id:'pembeli',    label:'Pembeli',          icon:Users },
  { id:'tpk',        label:'TPK',              icon:Building2 },
  { id:'tpn',        label:'TPn',              icon:MapPin },
  { id:'kontraktor', label:'Kontraktor',       icon:Truck },
  { id:'petugas',    label:'Pimpinan & Petugas', icon:Users },
  { id:'template',   label:'Template Laporan', icon:FileText, minRole:'superadmin' },
]

const fmt  = (n,d=0) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:d,maximumFractionDigits:d})
const fmtV = (n) => n==null?'-':Number(n).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})

export default function MasterPage() {
  const { hasRole } = useAuth()
  const [tab, setTab] = useState('blok')
  const visibleTabs = TABS.filter(t => !t.minRole || hasRole(t.minRole))
  return (
    <div className="page-enter space-y-4">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-wide" style={{ color:'var(--c-text)' }}>MASTER DATA</h1>
        <p className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>Kelola data referensi sistem</p>
      </div>
      <div className="flex flex-col md:flex-row gap-4 items-start">
        {/* Rail vertikal kiri */}
        <div className="card p-2 w-full md:w-56 shrink-0 flex md:flex-col gap-0.5 overflow-x-auto md:overflow-visible md:sticky md:top-[74px]">
          {visibleTabs.map(t => {
            const active = tab === t.id
            return (
              <button key={t.id} onClick={() => setTab(t.id)}
                className="flex items-center gap-2.5 rounded-lg text-sm font-medium transition-colors shrink-0"
                style={{
                  padding: '9px 12px', textAlign: 'left', whiteSpace: 'nowrap',
                  color: active ? 'var(--c-side-active-text)' : 'var(--c-text2)',
                  background: active ? 'var(--c-side-active)' : 'transparent',
                  fontWeight: active ? 600 : 500,
                }}
                onMouseEnter={e => { if (!active) e.currentTarget.style.background = 'var(--c-side-hover)' }}
                onMouseLeave={e => { if (!active) e.currentTarget.style.background = 'transparent' }}>
                <t.icon size={15} style={{ flexShrink: 0 }} /> {t.label}
              </button>
            )
          })}
        </div>

        {/* Konten kanan */}
        <div className="flex-1 min-w-0 w-full">
          {tab === 'blok'       && <TabBlok />}
          {tab === 'jenis'      && <TabJenis />}
          {tab === 'tarif'      && <TabTarif />}
          {tab === 'luaspetak'  && <TabLuasPetak />}
          {tab === 'batespetak' && <TabBatasPetak />}
          {tab === 'rencanaop'  && <TabRencanaOp />}
          {tab === 'pembeli'    && <TabPembeli />}
          {tab === 'tpk'        && <TabTPK />}
          {tab === 'tpn'        && <TabTPn />}
          {tab === 'kontraktor' && <TabKontraktor />}
          {tab === 'petugas'    && <TabPetugas />}
          {tab === 'template'   && <TabTemplate />}
        </div>
      </div>
    </div>
  )
}

// ── BLOK RKT ────────────────────────────────────────────
function TabBlok() {
  const { hasRole } = useAuth()
  const [rows, setRows]   = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/blok'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const {data} = await api.post('/master/blok/sync-dari-pengukuran')
      toast.success(data.jumlah > 0 ? `${data.jumlah} blok baru ditambahkan` : 'Semua blok sudah sinkron')
      load()
    } catch {} finally { setSyncing(false) }
  }

  const handleSave = async (d) => {
    try {
      if (d._edit) { await api.put(`/master/blok/${d.kode_blok}`, d) }
      else         { await api.post('/master/blok', d) }
      setForm(null); load()
    } catch {}
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        {hasRole('admin') && (
          <>
            <button onClick={handleSync} disabled={syncing} className="btn btn-secondary btn-sm">
              <Database size={13}/> {syncing?'Sinkronisasi…':'Sync dari LHC'}
            </button>
            <button onClick={() => setForm({kode_blok:'',nama_blok:'',tahun_rkt:'2025',jenis_hutan:'THPB',luas_ha:''})}
              className="btn btn-primary btn-sm"><Plus size={13}/> Tambah</button>
          </>
        )}
      </div>

      {form && (
        <FormCard title={form._edit ? 'Edit Blok' : 'Tambah Blok'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}>
              <label className="label">Kode Blok *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_blok}
                onChange={e=>setForm(f=>({...f,kode_blok:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama Blok *</label>
              <input className="input" value={form.nama_blok} onChange={e=>setForm(f=>({...f,nama_blok:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Tahun RKT</label>
              <input className="input" value={form.tahun_rkt} onChange={e=>setForm(f=>({...f,tahun_rkt:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Luas (Ha)</label>
              <input className="input" type="number" value={form.luas_ha} onChange={e=>setForm(f=>({...f,luas_ha:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Jenis Hutan</label>
              <select className="input" value={form.jenis_hutan} onChange={e=>setForm(f=>({...f,jenis_hutan:e.target.value}))}>
                <option>THPB</option><option>TPTJ</option><option>HTI</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="card overflow-hidden">
        <table className="tbl">
          <thead>
            <tr>
              <th>Kode Blok</th>
              <th>Nama</th>
              <th>Tahun</th>
              <th>Jenis</th>
              <th className="num">Luas Ha</th>
              <th className="num">LHC</th>
              <th className="num">Belum LHP</th>
              <th className="num">LHP</th>
              <th className="num">Vol LHP (m³)</th>
              <th>Status</th>
              {hasRole('admin') && <th className="ctr">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={11} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.map(r => (
              <tr key={r.kode_blok}>
                <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_blok}</td>
                <td className="text-xs">{r.nama_blok}</td>
                <td className="font-mono">{r.tahun_rkt}</td>
                <td><span className="badge badge-teal text-xs">{r.jenis_hutan||'-'}</span></td>
                <td className="num font-mono">{r.luas_ha ? fmt(r.luas_ha,2) : '-'}</td>
                <td className="num font-mono">{fmt(r.lhc_total)}</td>
                <td className="num font-mono" style={{ color: r.lhc_belum>0?'#d97706':'' }}>{fmt(r.lhc_belum)}</td>
                <td className="num font-mono font-bold">{fmt(r.lhp_total)}</td>
                <td className="num font-mono">{fmtV(r.lhp_volume)}</td>
                <td>
                  {r.status==='Aktif'
                    ? <span className="badge badge-teal text-xs">Aktif</span>
                    : <span className="badge text-xs" style={{ background:'#f1f5f9',color:'#64748b' }}>Nonaktif</span>}
                </td>
                {hasRole('admin') && (
                  <td className="ctr">
                    <button onClick={() => setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2">
                      <Edit2 size={12}/>
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── JENIS KAYU ──────────────────────────────────────────
// ── Rencana Operasional (blok/petak dari LHC + bulan) ────
const BLN_OP = ['-', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const ANAK_OPT = ['', 'A', 'B', 'C', 'D', 'E']

function TabRencanaOp() {
  const { can } = useAuth()
  const canEdit = can('master_data')
  const confirmDialog = useConfirm()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [rows, setRows]   = useState([])
  const [loading, setLoading] = useState(true)
  const [bd, setBd]       = useState({ blok: [], petak_by_blok: {} })
  const [form, setForm]   = useState(null)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/master/rencana-operasional', { params: { tahun } }); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun])
  useEffect(() => { api.get('/master/lhc-petak').then(r => setBd(r.data)).catch(() => {}) }, [])

  const blank = () => ({ tahun, kode_blok: '', petak_base: '', anak: '',
    bulan_penebangan: '', bulan_pengukuran: '', bulan_lhp: '',
    luas_ha: '', pohon: '', volume_m3: '', keterangan: '' })

  const openEdit = (r) => {
    // pisah anak petak (huruf terakhir A-E) dari petak base
    const m = /^(.*?)([A-E])$/.exec(r.petak || '')
    const base = m && bd.petak_by_blok[r.kode_blok]?.includes(m[1]) ? m[1] : r.petak
    const anak = (base !== r.petak) ? m[2] : ''
    setForm({ id: r.id, tahun: r.tahun, kode_blok: r.kode_blok, petak_base: base, anak,
      bulan_penebangan: r.bulan_penebangan || '', bulan_pengukuran: r.bulan_pengukuran || '',
      bulan_lhp: r.bulan_lhp || '', luas_ha: r.luas_ha ?? '', pohon: r.pohon ?? '',
      volume_m3: r.volume_m3 ?? '', keterangan: r.keterangan || '' })
  }

  const save = async () => {
    const f = form
    if (!f.kode_blok || !f.petak_base) return toast.error('Blok & Petak wajib')
    const petak = (f.petak_base + (f.anak || '')).trim()
    const body = { tahun: f.tahun, kode_blok: f.kode_blok, petak,
      bulan_penebangan: f.bulan_penebangan || null, bulan_pengukuran: f.bulan_pengukuran || null,
      bulan_lhp: f.bulan_lhp || null, luas_ha: f.luas_ha, pohon: f.pohon, volume_m3: f.volume_m3,
      keterangan: f.keterangan }
    try {
      if (f.id) await api.put(`/master/rencana-operasional/${f.id}`, body)
      else      await api.post('/master/rencana-operasional', body)
      toast.success('Rencana tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal simpan') }
  }

  const hapus = async (r) => {
    if (!(await confirmDialog({ title: 'Hapus Rencana', message: `Hapus rencana ${r.kode_blok} / ${r.petak}?`, confirmText: 'Hapus' }))) return
    try { await api.delete(`/master/rencana-operasional/${r.id}`); toast.success('Dihapus'); load() } catch {}
  }

  const petakOpt = form ? (bd.petak_by_blok[form.kode_blok] || []) : []
  const lbl = { fontSize: 11, fontWeight: 600, color: 'var(--c-text2)' }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-semibold" style={{ color: 'var(--c-text)' }}>Rencana Operasional</span>
        <span className="text-xs" style={{ color: 'var(--c-text3)' }}>Blok & Petak dari data LHC · anak petak A–E di akhir</span>
        <div className="flex-1" />
        <select className="input w-24" value={tahun} onChange={e => setTahun(+e.target.value)}>
          {[now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2].map(y => <option key={y}>{y}</option>)}
        </select>
        {canEdit && <button className="btn btn-primary btn-sm" onClick={() => setForm(blank())}><Plus size={13} /> Tambah</button>}
      </div>

      {form && (
        <FormCard title={form.id ? 'Edit Rencana' : 'Tambah Rencana'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div><label style={lbl}>Tahun *</label>
              <input type="number" className="input" value={form.tahun} onChange={e => setForm(f => ({ ...f, tahun: +e.target.value }))} /></div>
            <div className="md:col-span-2"><label style={lbl}>Blok *</label>
              <select className="input" value={form.kode_blok} onChange={e => setForm(f => ({ ...f, kode_blok: e.target.value, petak_base: '' }))}>
                <option value="">- Pilih Blok (LHC) -</option>
                {bd.blok.map(b => <option key={b} value={b}>{b}</option>)}
              </select></div>
            <div><label style={lbl}>Petak *</label>
              <select className="input" value={form.petak_base} onChange={e => setForm(f => ({ ...f, petak_base: e.target.value }))} disabled={!form.kode_blok}>
                <option value="">- Petak -</option>
                {petakOpt.map(p => <option key={p} value={p}>{p}</option>)}
              </select></div>
            <div><label style={lbl}>Anak Petak</label>
              <select className="input" value={form.anak} onChange={e => setForm(f => ({ ...f, anak: e.target.value }))}>
                {ANAK_OPT.map(a => <option key={a} value={a}>{a || '- (tanpa) -'}</option>)}
              </select></div>
            <div><label style={lbl}>Bulan Penebangan</label>
              <select className="input" value={form.bulan_penebangan} onChange={e => setForm(f => ({ ...f, bulan_penebangan: e.target.value }))}>
                {BLN_OP.map((n, i) => <option key={i} value={i === 0 ? '' : i}>{n}</option>)}
              </select></div>
            <div><label style={lbl}>Bulan Pengukuran</label>
              <select className="input" value={form.bulan_pengukuran} onChange={e => setForm(f => ({ ...f, bulan_pengukuran: e.target.value }))}>
                {BLN_OP.map((n, i) => <option key={i} value={i === 0 ? '' : i}>{n}</option>)}
              </select></div>
            <div><label style={lbl}>Bulan LHP</label>
              <select className="input" value={form.bulan_lhp} onChange={e => setForm(f => ({ ...f, bulan_lhp: e.target.value }))}>
                {BLN_OP.map((n, i) => <option key={i} value={i === 0 ? '' : i}>{n}</option>)}
              </select></div>
            <div><label style={lbl}>Luas (Ha)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.luas_ha} onChange={e => setForm(f => ({ ...f, luas_ha: e.target.value }))} placeholder="0" /></div>
            <div><label style={lbl}>Pohon</label>
              <input type="number" step="1" className="input font-mono" value={form.pohon} onChange={e => setForm(f => ({ ...f, pohon: e.target.value }))} placeholder="0" /></div>
            <div><label style={lbl}>Volume (m³)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.volume_m3} onChange={e => setForm(f => ({ ...f, volume_m3: e.target.value }))} placeholder="0" /></div>
            <div className="md:col-span-4"><label style={lbl}>Keterangan</label>
              <input className="input" value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))} placeholder="Opsional…" /></div>
          </div>
          {form.petak_base && <div className="text-xs mt-2" style={{ color: 'var(--c-text2)' }}>Petak final: <b>{form.petak_base}{form.anak}</b></div>}
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={save} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="card overflow-hidden">
        <table className="tbl">
          <thead><tr>
            <th>Tahun</th><th>Blok</th><th>Petak</th><th>Penebangan</th><th>Pengukuran</th><th>LHP</th><th className="num">Luas (Ha)</th><th className="num">Pohon</th><th className="num">Vol (m³)</th><th>Keterangan</th>{canEdit && <th className="ctr">Aksi</th>}
          </tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={11} className="text-center py-4 text-sm" style={{ color: 'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.length === 0 ? <tr><td colSpan={11} className="text-center py-6 text-sm" style={{ color: 'var(--c-text3)' }}>Belum ada rencana untuk {tahun}</td></tr>
            : rows.map(r => (
              <tr key={r.id}>
                <td className="text-xs">{r.tahun}</td>
                <td className="text-xs">{r.kode_blok}</td>
                <td className="font-mono text-xs font-semibold">{r.petak}</td>
                <td className="text-xs">{BLN_OP[r.bulan_penebangan] || '-'}</td>
                <td className="text-xs">{BLN_OP[r.bulan_pengukuran] || '-'}</td>
                <td className="text-xs">{BLN_OP[r.bulan_lhp] || '-'}</td>
                <td className="num font-mono text-xs">{r.luas_ha != null ? fmtV(r.luas_ha) : '-'}</td>
                <td className="num font-mono text-xs">{r.pohon != null ? Number(r.pohon).toLocaleString('id-ID') : '-'}</td>
                <td className="num font-mono text-xs">{r.volume_m3 != null ? fmtV(r.volume_m3) : '-'}</td>
                <td className="text-xs" style={{ color: 'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                {canEdit && <td className="ctr"><div className="flex gap-1 justify-center">
                  <button onClick={() => openEdit(r)} className="btn btn-secondary btn-sm px-1.5"><Edit2 size={12} /></button>
                  <button onClick={() => hapus(r)} className="btn btn-danger btn-sm px-1.5"><Trash2 size={12} /></button>
                </div></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Batas Petak (GeoJSON) untuk WebGIS ──────────────────
function TabBatasPetak() {
  const { hasRole } = useAuth()
  const canEdit = hasRole('admin')
  const [info, setInfo] = useState(null)     // {count, petak_key} | null
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [crs, setCrs] = useState('auto')     // sistem koordinat sumber
  const fileRef = useRef(null)

  const CRS_OPT = [
    ['auto',   'Auto-deteksi'],
    ['4326',   'Geographic (WGS84 / lat-long)'],
    ['3857',   'Web Mercator (EPSG:3857)'],
    ['utm50s', 'UTM Zona 50S (Kaltim/PPU/Kukar)'],
    ['utm50n', 'UTM Zona 50N'],
    ['utm49s', 'UTM Zona 49S'],
    ['utm49n', 'UTM Zona 49N'],
    ['utm51s', 'UTM Zona 51S'],
    ['utm51n', 'UTM Zona 51N'],
  ]

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/gis/petak-geojson')
      setInfo(data.geojson ? { count: data.count, layers: data.layers || [] } : null)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const [replace, setReplace] = useState(false)
  const [pending, setPending] = useState([])       // File[] terpilih (belum diupload)
  const [fields, setFields]   = useState([])        // property keys dari file
  const [petakField, setPetakField] = useState('')
  const [luasField, setLuasField]   = useState('')
  const [blokField, setBlokField]   = useState('')

  const pickFiles = async (fileList) => {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setPending(files)
    try {
      const txt = await files[0].text()
      const gj = JSON.parse(txt.replace(/^﻿/, ''))
      const f0 = (gj.features || [])[0] || {}
      const props = f0.properties || f0.attributes || {}
      const keys = Object.keys(props)
      setFields(keys)
      const low = keys.reduce((a, k) => (a[k.toLowerCase()] = k, a), {})
      setPetakField(['petak','no_petak','nama_petak','nama','kode_petak','label'].map(c => low[c]).find(Boolean) || keys[0] || '')
      setLuasField(['luas','luas_ha','luas_m2','area','area_ha','shape_area','shape__area','hektar','ha'].map(c => low[c]).find(Boolean) || '')
      setBlokField(['blok','blok_rkt','kode_blok','nama_blok','rkt'].map(c => low[c]).find(Boolean) || '')
    } catch { setFields([]); setPetakField(''); setLuasField(''); setBlokField('') }
  }

  const doUpload = async () => {
    if (!pending.length) return
    setUploading(true)
    try {
      const fd = new FormData()
      pending.forEach(f => fd.append('file', f))
      fd.append('crs', crs); fd.append('mode', replace ? 'replace' : 'append')
      if (petakField) fd.append('petak_key', petakField)
      if (luasField)  fd.append('luas_key', luasField)
      if (blokField)  fd.append('blok_key', blokField)
      const { data } = await api.post('/gis/petak-geojson', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success(`${data.added} petak dari ${pending.length} file · total ${data.count} (nama: ${data.petak_key || '?'}${data.luas_key ? `, luas: ${data.luas_key}` : ''})`)
      if (data.reprojected && data.reprojected !== 'wgs84')
        toast(`Koordinat ${data.reprojected} → dikonversi ke WGS84`, { icon: '🗺️' })
      setPending([]); setFields([]); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal upload GeoJSON') }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const hapus = async () => {
    if (!confirm('Hapus SEMUA batas petak GeoJSON?')) return
    try { await api.delete('/gis/petak-geojson'); toast.success('Semua batas petak dihapus'); load() } catch {}
  }
  const hapusLayer = async (lid, name) => {
    if (!confirm(`Hapus file "${name}"?`)) return
    try { await api.delete(`/gis/petak-geojson/${lid}`); toast.success('File dihapus'); load() } catch {}
  }

  return (
    <div className="card p-5 max-w-2xl">
      <div className="flex items-center gap-2 mb-1">
        <MapPin size={16} style={{ color: 'var(--c-accent)' }} />
        <span className="font-bold text-sm" style={{ color: 'var(--c-text)' }}>Batas Petak (GeoJSON)</span>
      </div>
      <p className="text-xs mb-4" style={{ color: 'var(--c-text2)' }}>
        Upload file <b>.geojson / .json</b> (FeatureCollection poligon petak). Dipakai di <b>WebGIS</b> untuk peta
        monitoring realisasi Pengukuran / LHP / Penjualan per petak. Properti nama petak dideteksi otomatis
        (petak / no_petak / nama). Nilai properti harus cocok dengan kode petak di data (mis. B01, AAB42).
      </p>

      {loading ? <div className="text-sm py-2" style={{ color:'var(--c-text2)' }}>Memuat…</div> : info ? (
        <div className="rounded-lg p-3 mb-3" style={{ background: 'var(--c-success-bg)', border: '1px solid var(--c-success)' }}>
          <div className="text-sm font-semibold" style={{ color: 'var(--c-success)' }}>✓ Batas petak termuat</div>
          <div className="text-xs mt-1" style={{ color: 'var(--c-text2)' }}>
            <b>{info.count}</b> petak dari <b>{info.layers?.length || 0}</b> file (terpisah)
          </div>

          {info.layers?.length > 0 && (
            <div className="mt-2 space-y-2">
              {info.layers.map(lyr => (
                <div key={lyr.id} className="rounded-lg p-2" style={{ background: 'var(--c-surface)', border: '1px solid var(--c-border)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--c-text)' }}>
                      <FileText size={13} /> {lyr.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono" style={{ color: 'var(--c-text3)' }}>{lyr.count} petak</span>
                      {canEdit && <button onClick={() => hapusLayer(lyr.id, lyr.name)} title="Hapus file ini"
                        className="p-1 rounded" style={{ color: 'var(--c-danger)' }}><Trash2 size={12} /></button>}
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(lyr.fields || []).map(k => {
                      const isNama = k === lyr.petak_key, isLuas = k === lyr.luas_key
                      return (
                        <span key={k} className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                          style={{
                            background: isNama ? 'var(--c-accent3)' : isLuas ? 'var(--c-blue3)' : 'var(--c-surface3)',
                            color: isNama ? 'var(--c-accent)' : isLuas ? 'var(--c-blue)' : 'var(--c-text2)',
                            border: `1px solid ${isNama ? 'var(--c-accent)' : isLuas ? 'var(--c-blue)' : 'var(--c-border)'}`,
                          }}>
                          {k}{isNama ? ' (nama)' : isLuas ? ' (luas)' : ''}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg p-3 mb-3 text-xs" style={{ background: 'var(--c-surface2)', border: '1px dashed var(--c-border)', color: 'var(--c-text2)' }}>
          Belum ada batas petak. Upload GeoJSON untuk mengaktifkan peta monitoring.
        </div>
      )}

      {canEdit && (
        <>
          <div className="mb-3">
            <label className="label">Sistem Koordinat Sumber</label>
            <select className="input" style={{ maxWidth: 340 }} value={crs} onChange={e => setCrs(e.target.value)}>
              {CRS_OPT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <p className="text-xs mt-1" style={{ color: 'var(--c-text3)' }}>
              Pilih sesuai proyeksi file ArcGIS Anda. Kaltim umumnya <b>UTM 50S</b>. Bila ragu, coba <b>Auto</b> lalu cek posisi di peta.
            </p>
          </div>
          <div className="flex gap-2 items-center flex-wrap">
            <input ref={fileRef} type="file" multiple accept=".geojson,.json,application/geo+json,application/json"
              className="hidden" onChange={e => pickFiles(e.target.files)} />
            <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} /> Pilih File (bisa banyak)
            </button>
            {info && <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--c-text2)' }}>
              <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />
              Ganti semua (hapus lama)
            </label>}
            {info && <button className="btn btn-secondary btn-sm" onClick={hapus}><Trash2 size={13} /> Hapus Semua</button>}
          </div>

          {pending.length > 0 && (
            <div className="mt-3 rounded-lg p-3" style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              <div className="text-xs font-semibold mb-2" style={{ color: 'var(--c-text)' }}>
                {pending.length} file dipilih: <span style={{ color: 'var(--c-text2)' }}>{pending.map(f => f.name).join(', ')}</span>
              </div>
              {fields.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="label">Field Nama Petak *</label>
                    <select className="input" value={petakField} onChange={e => setPetakField(e.target.value)}>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Field Luas (opsional)</label>
                    <select className="input" value={luasField} onChange={e => setLuasField(e.target.value)}>
                      <option value="">- Tidak ada -</option>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Field Blok (opsional, untuk filter)</label>
                    <select className="input" value={blokField} onChange={e => setBlokField(e.target.value)}>
                      <option value="">- Tidak ada -</option>
                      {fields.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </div>
                </div>
              ) : (
                <p className="text-xs" style={{ color: 'var(--c-warn)' }}>Tak bisa baca properti file (field akan dideteksi otomatis di server).</p>
              )}
              <div className="flex gap-2 mt-3">
                <button className="btn btn-primary btn-sm" disabled={uploading} onClick={doUpload}>
                  {uploading ? <><RefreshCw size={13} className="animate-spin" /> Mengupload…</> : <><Upload size={13} /> Upload {pending.length} File</>}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => { setPending([]); setFields([]); if (fileRef.current) fileRef.current.value = '' }}>Batal</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function TabJenis() {
  const { hasRole, user } = useAuth()
  const isSuper = user?.role === 'superadmin'
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)
  const [syncing, setSyncing] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/jenis'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const {data} = await api.post('/master/jenis/sync-dari-pengukuran')
      toast.success(data.jumlah > 0
        ? `${data.jumlah} jenis baru ditambahkan`
        : 'Semua jenis kayu sudah sinkron')
      load()
    } catch {} finally { setSyncing(false) }
  }

  const [syncKel, setSyncKel] = useState(false)
  const handleSyncKelompok = async () => {
    setSyncKel(true)
    try {
      const {data} = await api.post('/master/jenis/sync-kelompok')
      toast.success(data.total > 0
        ? `Kelompok diselaraskan ke ${data.total} data transaksi`
        : 'Semua data sudah sesuai master')
    } catch {} finally { setSyncKel(false) }
  }

  const handleSave = async (d) => {
    if (!d.kode_jenis?.trim()) return toast.error('Kode wajib diisi')
    if (!d.nama_jenis?.trim()) return toast.error('Nama jenis wajib diisi')
    try {
      if (d._edit) {
        // Pakai kode LAMA di URL (kode bisa berubah), kirim data baru di body.
        const { data } = await api.put(`/master/jenis/${d._origKode || d.kode_jenis}`, d)
        if (data.propagated_total > 0)
          toast.success(`Kelompok diterapkan ke ${data.propagated_total} data (LHC, pengukuran, dll)`)
      } else {
        await api.post('/master/jenis', d)
      }
      setForm(null); load()
    } catch {}
  }

  const meranti = rows.filter(r=>r.kelompok==='Meranti')
  const rc      = rows.filter(r=>r.kelompok==='RC')

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2">
        {isSuper && (
          <button onClick={handleSyncKelompok} disabled={syncKel} className="btn btn-secondary btn-sm"
            title="Selaraskan kelompok jenis di semua data transaksi ke master">
            <RefreshCw size={13} className={syncKel?'animate-spin':''}/> {syncKel?'Menyelaraskan…':'Sync Kelompok ke Data'}
          </button>
        )}
        {hasRole('admin') && (
          <>
            <button onClick={handleSync} disabled={syncing} className="btn btn-secondary btn-sm">
              <Database size={13}/> {syncing?'Sinkronisasi…':'Sync dari LHC'}
            </button>
            <button onClick={() => setForm({kode_jenis:'',nama_jenis:'',kelompok:'Meranti',tarif_psdh:'',tarif_dr:''})}
              className="btn btn-primary btn-sm"><Plus size={13}/> Tambah</button>
          </>
        )}
      </div>

      {form && (
        <FormCard title={form._edit?'Edit Jenis':'Tambah Jenis'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Kode *</label>
              <input className="input" value={form.kode_jenis}
                onChange={e=>setForm(f=>({...f,kode_jenis:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama Jenis *</label>
              <input className="input" value={form.nama_jenis} onChange={e=>setForm(f=>({...f,nama_jenis:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Kelompok *</label>
              <select className="input" value={form.kelompok} onChange={e=>setForm(f=>({...f,kelompok:e.target.value}))}>
                <option>Meranti</option><option>RC</option><option>KI</option>
              </select>
            </div>
            <div>
              <label className="label">Tarif PSDH</label>
              <input className="input" type="number" value={form.tarif_psdh} onChange={e=>setForm(f=>({...f,tarif_psdh:e.target.value}))}/>
            </div>
          </div>
          {form._edit && (
            <div className="mt-3 text-xs px-3 py-2 rounded-lg" style={{ background:'#fef3c7', color:'#92400e', border:'1px solid #fcd34d' }}>
              ⚠ Mengubah <b>Kelompok</b> akan diterapkan ke <b>semua data</b> (LHC, Pengukuran, LHP, Penjualan, Stapel, dll) untuk jenis ini. Hanya superadmin.
            </div>
          )}
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[['Meranti', meranti, '#0d7a6e'], ['RC', rc, '#1a6fc4']].map(([kel, list, color]) => (
          <div key={kel} className="card overflow-hidden">
            <div className="px-4 py-3 font-bold text-sm" style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)', color }}>
              {kel} - {list.length} jenis
            </div>
            <table className="tbl">
              <thead><tr><th>Kode</th><th>Nama Jenis</th><th>Status</th>{isSuper&&<th className="ctr">Aksi</th>}</tr></thead>
              <tbody>
                {loading ? <tr><td colSpan={4} className="text-center py-4 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
                : list.map(r => (
                  <tr key={r.kode_jenis}>
                    <td className="font-mono text-xs">{r.kode_jenis}</td>
                    <td className="text-sm font-medium">{r.nama_jenis}</td>
                    <td>{r.status==='Aktif'?<CheckCircle size={14} style={{color:'var(--c-success)'}} className="mx-auto"/>:<XCircle size={14} style={{color:'var(--c-danger)'}} className="mx-auto"/>}</td>
                    {isSuper && <td className="ctr"><button onClick={()=>setForm({...r,_edit:true,_origKode:r.kode_jenis})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── TARIF PSDH/DR ───────────────────────────────────────
const SORTIMEN_META = [
  ['KB',  'KB - Kayu Bulat Besar (≥30 cm)'],
  ['KBS', 'KBS - Kayu Bulat Sedang (20-29 cm)'],
  ['KBK', 'KBK - Kayu Bulat Kecil (≤19 cm)'],
]
const SORTIMEN_LBL = { KB:'KB (Besar)', KBS:'KBS (Sedang)', KBK:'KBK (Kecil)' }

function TabTarif() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]     = useState([])
  const [jenisList, setJenis] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]     = useState(null)
  const [tahun, setTahun]   = useState('')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef(null)

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/master/tarif-psdh', { params: tahun ? { tahun } : {} })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun])
  useEffect(() => { api.get('/master/jenis').then(r => setJenis(r.data)).catch(() => {}) }, [])

  const handleSave = async (d) => {
    if (!d.kode_jenis) return toast.error('Pilih jenis kayu')
    if (!d.tahun_berlaku) return toast.error('Isi tahun berlaku')
    try {
      await api.post('/master/tarif-psdh', d)
      toast.success('Tarif tersimpan')
      setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }

  const handleDelete = async (r) => {
    if (!(await confirmDialog({
      title: 'Hapus Tarif',
      message: `Hapus tarif ${r.nama_jenis} · ${r.sortimen} · ${r.tahun_berlaku}?`,
      confirmText: 'Ya, Hapus',
    }))) return
    try { await api.delete(`/master/tarif-psdh/${r.id}`); load() } catch {}
  }

  const thisYear = new Date().getFullYear()
  const blank = () => ({
    kode_jenis:'', sortimen:'KB', tahun_berlaku:thisYear,
    psdh_rp:'', dr_nilai:'', dr_mata_uang:'IDR', kurs_usd:'', keterangan:'',
  })

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/master/tarif-psdh/template', {
        params: tahun ? { tahun } : {}, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `Template_Tarif_PSDH_DR_${tahun || thisYear}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const handleUpload = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData(); fd.append('file', file)
      const { data } = await api.post('/master/tarif-psdh/upload', fd,
        { headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true })
      const nErr = (data.errors || []).length
      toast.success(`${data.tersimpan} tarif tersimpan · ${data.dilewati} baris kosong dilewati${nErr ? ` · ${nErr} error` : ''}`)
      if (nErr) data.errors.slice(0, 3).forEach(x => toast.error(`Baris ${x.row}: ${x.error}`))
      load()
    } catch (err) { toast.error(err.response?.data?.error || 'Gagal upload') }
    finally { setUploading(false) }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <label className="text-xs" style={{ color:'var(--c-text2)' }}>Filter Tahun</label>
          <select className="input w-auto" value={tahun} onChange={e => setTahun(e.target.value)}>
            <option value="">Semua</option>
            {Array.from({ length: 8 }, (_, i) => thisYear - i + 1).map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={downloadTemplate} className="btn btn-secondary btn-sm">
            <Download size={13}/> Template Excel
          </button>
          {hasRole('admin') && (
            <>
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={handleUpload} />
              <button onClick={() => fileRef.current?.click()} disabled={uploading} className="btn btn-secondary btn-sm">
                {uploading ? <RefreshCw size={13} className="animate-spin"/> : <Upload size={13}/>} Upload Excel
              </button>
              <button onClick={() => setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Tarif</button>
            </>
          )}
        </div>
      </div>

      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>Tarif per <b>jenis × sortimen × tahun</b>. Diambil tarif dengan tahun berlaku ≤ tahun transaksi (terbaru). DR: pilih <b>IDR</b> (2025+) atau <b>USD</b> (data lama, diisi kurs). Jenis/sortimen tanpa tarif memakai estimasi fallback lama & ditandai di laporan PSDH.</span>
      </div>

      {form && (
        <FormCard title={'Tambah / Ubah Tarif PSDH-DR'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="label">Jenis Kayu *</label>
              <select className="input" value={form.kode_jenis} onChange={e => setForm(f => ({ ...f, kode_jenis: e.target.value }))}>
                <option value="">- Pilih -</option>
                {jenisList.map(j => <option key={j.kode_jenis} value={j.kode_jenis}>{j.nama_jenis} ({j.kelompok})</option>)}
              </select>
            </div>
            <div>
              <label className="label">Sortimen *</label>
              <select className="input" value={form.sortimen} onChange={e => setForm(f => ({ ...f, sortimen: e.target.value }))}>
                {SORTIMEN_META.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Tahun Berlaku *</label>
              <input type="number" className="input font-mono" value={form.tahun_berlaku}
                onChange={e => setForm(f => ({ ...f, tahun_berlaku: e.target.value }))} />
            </div>
            <div>
              <label className="label">PSDH (Rp/m³)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.psdh_rp}
                onChange={e => setForm(f => ({ ...f, psdh_rp: e.target.value }))} placeholder="0" />
            </div>
            <div>
              <label className="label">DR Mata Uang</label>
              <select className="input" value={form.dr_mata_uang} onChange={e => setForm(f => ({ ...f, dr_mata_uang: e.target.value }))}>
                <option value="IDR">IDR (Rp/m³)</option>
                <option value="USD">USD (US$/m³)</option>
              </select>
            </div>
            <div>
              <label className="label">DR Nilai ({form.dr_mata_uang}/m³)</label>
              <input type="number" step="0.01" className="input font-mono" value={form.dr_nilai}
                onChange={e => setForm(f => ({ ...f, dr_nilai: e.target.value }))} placeholder="0" />
            </div>
            {form.dr_mata_uang === 'USD' && (
              <div>
                <label className="label">Kurs USD→Rp</label>
                <input type="number" step="0.01" className="input font-mono" value={form.kurs_usd}
                  onChange={e => setForm(f => ({ ...f, kurs_usd: e.target.value }))} placeholder="16000 (default)" />
              </div>
            )}
            <div className="md:col-span-2">
              <label className="label">Keterangan</label>
              <input className="input" value={form.keterangan} onChange={e => setForm(f => ({ ...f, keterangan: e.target.value }))} placeholder="No. SK / Permendag…" />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={() => handleSave(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Jenis</th><th>Kelompok</th><th>Sortimen</th><th className="ctr">Tahun</th>
                <th className="num">PSDH (Rp/m³)</th><th className="num">DR</th><th>Ket.</th>
                {hasRole('admin') && <th className="ctr">Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="text-center py-6 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada tarif - klik “Tambah Tarif”.</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="text-sm font-medium">{r.nama_jenis}</td>
                  <td className="text-xs">{r.kelompok}</td>
                  <td><span className="badge">{SORTIMEN_LBL[r.sortimen] || r.sortimen}</span></td>
                  <td className="ctr font-mono text-xs">{r.tahun_berlaku}</td>
                  <td className="num font-mono">{fmt(r.psdh_rp)}</td>
                  <td className="num font-mono">{fmt(r.dr_nilai, r.dr_mata_uang === 'USD' ? 2 : 0)} <span className="text-xs" style={{ color:'var(--c-text3)' }}>{r.dr_mata_uang}{r.dr_mata_uang === 'USD' && r.kurs_usd ? ` @${fmt(r.kurs_usd)}` : ''}</span></td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                  {hasRole('admin') && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r, psdh_rp: r.psdh_rp ?? '', dr_nilai: r.dr_nilai ?? '', kurs_usd: r.kurs_usd ?? '' })} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                        <button onClick={() => handleDelete(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={12}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── LUAS PETAK (rencana) ────────────────────────────────
function TabLuasPetak() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]   = useState([])
  const [blokList, setBlokList] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]   = useState(null)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/master/luas-petak'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const save = async (d) => {
    if (!d.kode_blok || !d.petak) return toast.error('Blok & petak wajib diisi')
    try {
      await api.post('/master/luas-petak', d)
      toast.success('Luas rencana tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r) => {
    if (!(await confirmDialog({ title:'Hapus Luas Petak', message:`Hapus rencana petak ${r.kode_blok} / ${r.petak}?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/master/luas-petak/${r.id}`); load() } catch {}
  }
  const blank = () => ({ kode_blok:'', petak:'', luas_rencana_ha:'', keterangan:'' })

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>Luas <b>rencana</b> per petak. Realisasi & alert (melebihi rencana) ada di <b>Laporan → SIPASHUT → Luasan per Petak</b> yang menarik data rencana dari sini.</span>
      </div>
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={() => setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Luas Petak</button>
        </div>
      )}
      {form && (
        <FormCard title="Set / Ubah Luas Rencana Petak" onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="label">Blok *</label>
              <select className="input" value={form.kode_blok} onChange={e => setForm(f=>({...f,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>
                {blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
              </select>
            </div>
            <div><label className="label">Petak *</label><input className="input" value={form.petak} onChange={e => setForm(f=>({...f,petak:e.target.value}))} placeholder="Kode petak"/></div>
            <div><label className="label">Luas Rencana (ha)</label><input type="number" step="0.0001" className="input font-mono" value={form.luas_rencana_ha} onChange={e => setForm(f=>({...f,luas_rencana_ha:e.target.value}))} placeholder="0"/></div>
            <div><label className="label">Keterangan</label><input className="input" value={form.keterangan||''} onChange={e => setForm(f=>({...f,keterangan:e.target.value}))} placeholder="Opsional…"/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={() => save(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Blok</th><th>Petak</th><th className="num">Luas Rencana (ha)</th><th>Keterangan</th>{hasRole('admin') && <th className="ctr">Aksi</th>}</tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="text-center py-6 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data - klik "Tambah Luas Petak".</td></tr>
              ) : rows.map(r => (
                <tr key={r.id}>
                  <td className="text-sm">{r.kode_blok}</td>
                  <td className="text-sm font-medium">{r.petak}</td>
                  <td className="num font-mono">{fmtV(r.luas_rencana_ha)}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.keterangan || '-'}</td>
                  {hasRole('admin') && (
                    <td className="ctr">
                      <div className="flex gap-1 justify-center">
                        <button onClick={() => setForm({ ...r })} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                        <button onClick={() => hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={12}/></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── PEMBELI ─────────────────────────────────────────────
function TabPembeli() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/pembeli'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/pembeli/${d.kode_pembeli}`, d)
      else         await api.post('/master/pembeli', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (kode, nama) => {
    if (!(await confirmDialog({
      title: 'Nonaktifkan Pembeli',
      message: `Nonaktifkan pembeli "${nama}"?`,
      confirmText: 'Ya, Nonaktifkan',
    }))) return
    try { await api.delete(`/master/pembeli/${kode}`); load() }
    catch {}
  }

  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_pembeli:'',nama_pembeli:'',alamat:'',no_iui:'',no_hp:'',email:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Pembeli</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit Pembeli':'Tambah Pembeli'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}>
              <label className="label">Kode Pembeli *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_pembeli}
                onChange={e=>setForm(f=>({...f,kode_pembeli:e.target.value}))}/>
            </div>
            <div>
              <label className="label">Nama *</label>
              <input className="input" value={form.nama_pembeli} onChange={e=>setForm(f=>({...f,nama_pembeli:e.target.value}))}/>
            </div>
            <div className="col-span-2">
              <label className="label">Alamat</label>
              <input className="input" value={form.alamat} onChange={e=>setForm(f=>({...f,alamat:e.target.value}))}/>
            </div>
            <div>
              <label className="label">No IUI</label>
              <input className="input" value={form.no_iui} onChange={e=>setForm(f=>({...f,no_iui:e.target.value}))}/>
            </div>
            <div>
              <label className="label">No HP</label>
              <input className="input" value={form.no_hp} onChange={e=>setForm(f=>({...f,no_hp:e.target.value}))}/>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama Pembeli</th><th>Alamat</th><th>No IUI</th><th>No HP</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_pembeli}>
                <td className="font-mono text-xs">{r.kode_pembeli}</td>
                <td className="font-medium text-sm">{r.nama_pembeli}</td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.alamat||'-'}</td>
                <td className="text-xs font-mono">{r.no_iui||'-'}</td>
                <td className="text-xs font-mono">{r.no_hp||'-'}</td>
                <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                {hasRole('admin') && (
                  <td className="ctr flex gap-1 justify-center">
                    <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                    <button onClick={()=>handleDelete(r.kode_pembeli,r.nama_pembeli)} className="btn btn-danger btn-sm px-2"><Trash2 size={12}/></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TPK ─────────────────────────────────────────────────
function TabTPK() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpk'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/tpk/${d.kode_tpk}`, d)
      else         await api.post('/master/tpk', d)
      setForm(null); load()
    } catch {}
  }

  // Stats per TPK dari scan log
  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_tpk:'',nama_tpk:'',jenis_tpk:'Antara',lokasi:'',kapasitas_m3:'',no_hp_petugas:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah TPK</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit TPK':'Tambah TPK'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode TPK *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_tpk} onChange={e=>setForm(f=>({...f,kode_tpk:e.target.value}))}/></div>
            <div><label className="label">Nama TPK *</label>
              <input className="input" value={form.nama_tpk} onChange={e=>setForm(f=>({...f,nama_tpk:e.target.value}))}/></div>
            <div><label className="label">Jenis</label>
              <select className="input" value={form.jenis_tpk} onChange={e=>setForm(f=>({...f,jenis_tpk:e.target.value}))}>
                <option>Hutan</option><option>Antara</option><option>Industri</option></select></div>
            <div><label className="label">Kapasitas m³</label>
              <input className="input" type="number" value={form.kapasitas_m3} onChange={e=>setForm(f=>({...f,kapasitas_m3:e.target.value}))}/></div>
            <div className="col-span-2"><label className="label">Lokasi</label>
              <input className="input" value={form.lokasi} onChange={e=>setForm(f=>({...f,lokasi:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama TPK</th><th>Jenis</th><th>Lokasi</th><th className="num">Kapasitas m³</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_tpk}>
                <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_tpk}</td>
                <td className="font-medium text-sm">{r.nama_tpk}</td>
                <td><span className="badge badge-blue text-xs">{r.jenis_tpk}</span></td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.lokasi||'-'}</td>
                <td className="num font-mono">{r.kapasitas_m3 ? fmt(r.kapasitas_m3) : '-'}</td>
                <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                {hasRole('admin') && <td className="ctr"><button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TPn (Tempat Penimbunan) ─────────────────────────────
function TabTPn() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows] = useState([])
  const [blokList, setBlokList] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/tpn'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { api.get('/master/blok').then(r => setBlokList(r.data || [])).catch(() => {}) }, [])

  const handleSave = async (d) => {
    if (!d.kode_tpn || !d.nama_tpn) return toast.error('Kode & Nama TPn wajib diisi')
    try {
      if (d._edit) await api.put(`/master/tpn/${d.kode_tpn}`, d)
      else         await api.post('/master/tpn', d)
      toast.success('TPn tersimpan'); setForm(null); load()
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan') }
  }
  const hapus = async (r) => {
    if (!(await confirmDialog({ title:'Hapus TPn', message:`Hapus "${r.nama_tpn}"?`, confirmText:'Ya, Hapus' }))) return
    try { await api.delete(`/master/tpn/${r.kode_tpn}`); load() } catch {}
  }
  const blank = () => ({ kode_tpn:'', nama_tpn:'', kode_blok:'', petak:'', lokasi:'', koordinat:'', kapasitas_m3:'', no_hp_petugas:'' })

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>TPn = Tempat Penimbunan kayu (biasanya di petak, sebelum ke TPK). Master terpisah dari TPK.</span>
      </div>
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm(blank())} className="btn btn-primary btn-sm"><Plus size={13}/> Tambah TPn</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit TPn':'Tambah TPn'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode TPn *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_tpn} onChange={e=>setForm(f=>({...f,kode_tpn:e.target.value}))} placeholder="Contoh: TPN-01"/></div>
            <div><label className="label">Nama TPn *</label>
              <input className="input" value={form.nama_tpn} onChange={e=>setForm(f=>({...f,nama_tpn:e.target.value}))}/></div>
            <div><label className="label">Blok RKT</label>
              <select className="input" value={form.kode_blok||''} onChange={e=>setForm(f=>({...f,kode_blok:e.target.value}))}>
                <option value="">- Blok -</option>{blokList.map(b => <option key={b.kode_blok} value={b.kode_blok}>{b.kode_blok}</option>)}
              </select></div>
            <div><label className="label">Petak</label>
              <input className="input" value={form.petak||''} onChange={e=>setForm(f=>({...f,petak:e.target.value}))}/></div>
            <div><label className="label">Kapasitas m³</label>
              <input className="input" type="number" value={form.kapasitas_m3||''} onChange={e=>setForm(f=>({...f,kapasitas_m3:e.target.value}))}/></div>
            <div><label className="label">Koordinat</label>
              <input className="input" value={form.koordinat||''} onChange={e=>setForm(f=>({...f,koordinat:e.target.value}))} placeholder="lat, long"/></div>
            <div className="col-span-2 md:col-span-2"><label className="label">Lokasi</label>
              <input className="input" value={form.lokasi||''} onChange={e=>setForm(f=>({...f,lokasi:e.target.value}))}/></div>
            <div><label className="label">No. HP Petugas</label>
              <input className="input" value={form.no_hp_petugas||''} onChange={e=>setForm(f=>({...f,no_hp_petugas:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm"><Save size={13}/> Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Kode</th><th>Nama TPn</th><th>Blok/Petak</th><th>Lokasi</th><th className="num">Kapasitas m³</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
              : rows.length === 0 ? <tr><td colSpan={7} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada TPn - klik "Tambah TPn".</td></tr>
              : rows.map(r => (
                <tr key={r.kode_tpn}>
                  <td className="font-mono text-xs font-bold" style={{ color:'var(--c-accent)' }}>{r.kode_tpn}</td>
                  <td className="font-medium text-sm">{r.nama_tpn}</td>
                  <td className="text-xs">{r.kode_blok ? `${r.kode_blok}${r.petak?' / '+r.petak:''}` : '-'}</td>
                  <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.lokasi||'-'}</td>
                  <td className="num font-mono">{r.kapasitas_m3 ? fmt(r.kapasitas_m3) : '-'}</td>
                  <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                  {hasRole('admin') && <td className="ctr"><div className="flex gap-1 justify-center">
                    <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button>
                    <button onClick={()=>hapus(r)} className="btn btn-secondary btn-sm px-2"><Trash2 size={12}/></button>
                  </div></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── KONTRAKTOR ──────────────────────────────────────────
function TabKontraktor() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/master/kontraktor'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/kontraktor/${d.kode_kontraktor}`, d)
      else         await api.post('/master/kontraktor', d)
      setForm(null); load()
    } catch {}
  }

  return (
    <div className="space-y-3">
      {hasRole('admin') && (
        <div className="flex justify-end">
          <button onClick={()=>setForm({kode_kontraktor:'',nama_kontraktor:'',no_kontrak:''})}
            className="btn btn-primary btn-sm"><Plus size={13}/> Tambah Kontraktor</button>
        </div>
      )}
      {form && (
        <FormCard title={form._edit?'Edit Kontraktor':'Tambah Kontraktor'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className={form._edit?'opacity-50':''}><label className="label">Kode *</label>
              <input className="input" disabled={!!form._edit} value={form.kode_kontraktor} onChange={e=>setForm(f=>({...f,kode_kontraktor:e.target.value}))}/></div>
            <div><label className="label">Nama *</label>
              <input className="input" value={form.nama_kontraktor} onChange={e=>setForm(f=>({...f,nama_kontraktor:e.target.value}))}/></div>
            <div className="col-span-2"><label className="label">No Kontrak</label>
              <input className="input" value={form.no_kontrak} onChange={e=>setForm(f=>({...f,no_kontrak:e.target.value}))}/></div>
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}
      <div className="card overflow-hidden">
        <table className="tbl">
          <thead><tr><th>Kode</th><th>Nama Kontraktor</th><th>No Kontrak</th><th>Status</th>{hasRole('admin')&&<th className="ctr">Aksi</th>}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={5} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            : rows.map(r => (
              <tr key={r.kode_kontraktor}>
                <td className="font-mono text-xs">{r.kode_kontraktor}</td>
                <td className="font-medium">{r.nama_kontraktor}</td>
                <td className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>{r.no_kontrak||'-'}</td>
                <td>{r.status==='Aktif'?<span className="badge badge-teal text-xs">Aktif</span>:<span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}</td>
                {hasRole('admin') && <td className="ctr"><button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2"><Edit2 size={12}/></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── PIMPINAN & PETUGAS ──────────────────────────────────────
const JENIS_OPTS = [
  { value:'pimpinan', label:'Pimpinan' },
  { value:'ganisph',  label:'GANISPH'  },
  { value:'petugas',  label:'Petugas'  },
]

function TabPetugas() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]       = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]       = useState(null)
  const [filter, setFilter]   = useState('semua')

  const load = async () => {
    setLoading(true)
    try {
      const params = filter !== 'semua' ? { jenis: filter } : {}
      const { data } = await api.get('/master/petugas', { params })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [filter])

  const handleSave = async (d) => {
    try {
      if (d._edit) await api.put(`/master/petugas/${d.id}`, d)
      else         await api.post('/master/petugas', d)
      setForm(null); load()
    } catch {}
  }

  const handleDelete = async (id) => {
    if (!(await confirmDialog({
      title: 'Nonaktifkan Petugas',
      message: 'Petugas ini akan ditandai Nonaktif. Lanjutkan?',
      confirmText: 'Ya, Nonaktifkan',
    }))) return
    try { await api.delete(`/master/petugas/${id}`); load() }
    catch {}
  }

  const emptyForm = { nama:'', jabatan:'', jenis:'ganisph', no_reg:'', status:'Aktif' }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1">
          {['semua','pimpinan','ganisph','petugas'].map(j => (
            <button key={j} onClick={()=>setFilter(j)}
              className={`px-3 py-1 text-xs rounded font-medium border transition-colors ${
                filter===j
                  ? 'border-[var(--c-accent)] text-[var(--c-accent)] bg-[var(--c-accent2)]'
                  : 'border-[var(--c-border)] text-[var(--c-text2)] hover:text-[var(--c-text)]'
              }`}>
              {j.charAt(0).toUpperCase()+j.slice(1)}
            </button>
          ))}
        </div>
        {hasRole('admin') && (
          <button onClick={()=>setForm(emptyForm)} className="btn btn-primary btn-sm">
            <Plus size={13}/> Tambah
          </button>
        )}
      </div>

      {form && (
        <FormCard title={form._edit?'Edit Petugas':'Tambah Petugas'} onClose={()=>setForm(null)}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label">Nama *</label>
              <input className="input" value={form.nama}
                onChange={e=>setForm(f=>({...f,nama:e.target.value}))} />
            </div>
            <div>
              <label className="label">Jabatan *</label>
              <input className="input" value={form.jabatan}
                onChange={e=>setForm(f=>({...f,jabatan:e.target.value}))} />
            </div>
            <div>
              <label className="label">Jenis *</label>
              <select className="input" value={form.jenis}
                onChange={e=>setForm(f=>({...f,jenis:e.target.value,no_reg:e.target.value!=='ganisph'?'':f.no_reg}))}>
                {JENIS_OPTS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {form.jenis === 'ganisph' && (
              <div className="col-span-2">
                <label className="label">No. Register GANISPH</label>
                <input className="input font-mono" placeholder="23250016453"
                  value={form.no_reg||''}
                  onChange={e=>setForm(f=>({...f,no_reg:e.target.value}))} />
              </div>
            )}
            {form._edit && (
              <div>
                <label className="label">Status</label>
                <select className="input" value={form.status}
                  onChange={e=>setForm(f=>({...f,status:e.target.value}))}>
                  <option>Aktif</option>
                  <option>Nonaktif</option>
                </select>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 mt-3">
            <button onClick={()=>setForm(null)} className="btn btn-secondary btn-sm">Batal</button>
            <button onClick={()=>handleSave(form)} className="btn btn-primary btn-sm">Simpan</button>
          </div>
        </FormCard>
      )}

      <div className="card overflow-hidden">
        <table className="tbl">
          <thead>
            <tr>
              <th>Nama</th>
              <th>Jabatan</th>
              <th>Jenis</th>
              <th>No. Reg</th>
              <th>Status</th>
              {hasRole('admin') && <th className="ctr">Aksi</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={6} className="text-center py-8 text-sm" style={{ color:'var(--c-text2)' }}>Belum ada data</td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="font-medium">{r.nama}</td>
                <td className="text-xs" style={{ color:'var(--c-text2)' }}>{r.jabatan}</td>
                <td>
                  <span className={`badge text-xs ${
                    r.jenis==='pimpinan' ? 'badge-teal' :
                    r.jenis==='ganisph'  ? 'badge-yellow' : ''
                  }`} style={r.jenis==='petugas'?{background:'#f1f5f9',color:'#64748b'}:{}}>
                    {r.jenis}
                  </span>
                </td>
                <td className="font-mono text-xs">{r.no_reg || '-'}</td>
                <td>{r.status==='Aktif'
                  ? <span className="badge badge-teal text-xs">Aktif</span>
                  : <span className="badge text-xs" style={{background:'#f1f5f9',color:'#64748b'}}>Nonaktif</span>}
                </td>
                {hasRole('admin') && (
                  <td className="ctr">
                    <div className="flex gap-1 justify-center">
                      <button onClick={()=>setForm({...r,_edit:true})} className="btn btn-secondary btn-sm px-2">
                        <Edit2 size={12}/>
                      </button>
                      {r.status==='Aktif' && (
                        <button onClick={()=>handleDelete(r.id)} className="btn btn-secondary btn-sm px-2"
                          style={{ color:'#ef4444' }}>
                          <Trash2 size={12}/>
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TEMPLATE LAPORAN ────────────────────────────────────────
const SUB_TABS = [
  { id:'files',   label:'File Template',       icon:File },
  { id:'style',   label:'Editor Style',        icon:Wand2 },
  { id:'config',  label:'Konfigurasi Laporan', icon:Settings },
  { id:'email',   label:'Konfigurasi Email',   icon:Upload },
  { id:'emailtpl',label:'Template Email',      icon:FileText },
]

function TabTemplate() {
  const [subTab, setSubTab] = useState('files')
  return (
    <div className="space-y-4">
      <div className="flex gap-2 flex-wrap p-1 rounded-lg" style={{ background:'var(--c-surface2)' }}>
        {SUB_TABS.map(t => (
          <button key={t.id} onClick={() => setSubTab(t.id)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors"
            style={{
              background: subTab===t.id ? 'var(--c-accent)' : 'transparent',
              color: subTab===t.id ? '#fff' : 'var(--c-text2)',
            }}>
            <t.icon size={12}/> {t.label}
          </button>
        ))}
      </div>
      {subTab === 'files'    && <TabTemplateFiles />}
      {subTab === 'style'    && <TabTemplateStyle />}
      {subTab === 'config'   && <TabTemplateConfig />}
      {subTab === 'email'    && <TabEmailConfig />}
      {subTab === 'emailtpl' && <TabEmailTemplate />}
    </div>
  )
}

const JENIS_COLOR = {
  LMKB:  { bg:'#dcfce7', color:'#15803d' },
  BAP:   { bg:'#dbeafe', color:'#1d4ed8' },
  Rekap: { bg:'#fef9c3', color:'#854d0e' },
}

// ── Daftar placeholder Jinja2 per jenis template ─────────────
const PLACEHOLDER_GROUPS = [
  {
    id: 'bap',
    label: 'BAP BASTK & BAPB (.docx)',
    note: 'Pakai di file Word template. Ketik {{ var }} dalam satu run (jangan split format).',
    sections: [
      {
        judul: '📅 Tanggal (pilih format)',
        items: [
          { tag: '{{ tanggal_text }}',  desc: 'Tanggal bhs Indonesia',            contoh: '10 April 2026' },
          { tag: '{{ tanggal_angka }}', desc: 'Tanggal angka (DD/MM/YYYY)',        contoh: '10/04/2026' },
          { tag: '{{ tanggal_kata }}',  desc: 'Tanggal terbilang LENGKAP',         contoh: 'Rabu Tanggal Sepuluh Bulan April Tahun Dua Ribu Dua Puluh Enam' },
          { tag: '{{ nama_hari }}',     desc: 'Nama hari',                          contoh: 'Rabu' },
          { tag: '{{ hari_ba }}',       desc: 'Tanggal (angka)',                   contoh: '10' },
          { tag: '{{ bulan_ba }}',      desc: 'Bulan (nama)',                       contoh: 'April' },
          { tag: '{{ tahun_ba }}',      desc: 'Tahun',                              contoh: '2026' },
        ],
      },
      {
        judul: '📄 Nomor & dokumen',
        items: [
          { tag: '{{ nomor_ba }}',       desc: 'Nomor urut BA',                contoh: '125' },
          { tag: '{{ nomor_ba_full }}',  desc: 'Nomor BA lengkap',             contoh: '125/BASTK-KB/0804/2026' },
          { tag: '{{ no_ba }}',          desc: 'ID BA (alternatif format)',     contoh: '125-BA-10042026' },
          { tag: '{{ no_skshhk }}',      desc: 'Nomor SKSHHK',                  contoh: 'KB.B.2641423' },
          { tag: '{{ no_dkb }}',         desc: 'Nomor DKB',                      contoh: 'DKB-2026-0125' },
          { tag: '{{ po_perjanjian }}',  desc: 'Nomor PO / perjanjian',          contoh: '001/PO/2026' },
        ],
      },
      {
        judul: '👤 Pembeli & TPK',
        items: [
          { tag: '{{ pembeli }}',        desc: 'Nama pembeli',                   contoh: 'PT. ABC Sentosa' },
          { tag: '{{ alamat_pembeli }}', desc: 'Alamat pembeli',                  contoh: 'Jln. ...' },
          { tag: '{{ tujuan_pembeli }}', desc: 'Tujuan kirim',                    contoh: 'Surabaya' },
          { tag: '{{ lokasi_bongkar }}', desc: 'Lokasi bongkar',                   contoh: 'TPK Sby' },
          { tag: '{{ kode_tpk }}',       desc: 'Kode TPK',                        contoh: 'TPK-ANT-KM88' },
          { tag: '{{ nama_tpk }}',       desc: 'Nama TPK',                        contoh: 'TPK Antara KM 0' },
        ],
      },
      {
        judul: '✍ Tanda tangan',
        items: [
          { tag: '{{ pihak_pertama }}',  desc: 'Nama GANISPH (TTD kiri)',        contoh: 'Budi Santoso' },
          { tag: '{{ pihak_kedua }}',    desc: 'Nama pembeli (TTD kanan)',       contoh: 'Andi Wijaya' },
          { tag: '{{ no_reg_ganisph }}', desc: 'No. Register GANISPH',           contoh: '00123-13/PKB-R/XX/2024' },
          { tag: '{{ gm_operasi }}',     desc: 'Nama GM Operasi (pimpinan)',     contoh: 'Jurianto' },
          { tag: '{{ gm_jabatan }}',     desc: 'Jabatan pimpinan',                contoh: 'GM Operasi' },
        ],
      },
      {
        judul: '🔢 Total - angka & terbilang',
        items: [
          { tag: '{{ total_batang }}',           desc: 'Jumlah batang (angka)',          contoh: '15' },
          { tag: '{{ total_batang_terbilang }}', desc: 'Jumlah batang (terbilang)',      contoh: 'Lima Belas' },
          { tag: '{{ total_volume }}',           desc: 'Total volume m³ (2 desimal)',    contoh: '12,35' },
          { tag: '{{ total_volume_4d }}',        desc: 'Total volume m³ (4 desimal)',    contoh: '12,3456' },
          { tag: '{{ total_volume_angka }}',     desc: 'Total volume polos',              contoh: '12.35' },
          { tag: '{{ total_volume_terbilang }}', desc: 'Total volume (terbilang)',       contoh: 'Dua Belas Koma ...' },
        ],
      },
      {
        judul: '🌳 Per kelompok jenis (Meranti / RC / KI)',
        items: [
          { tag: '{{ batang_meranti }}',           desc: 'Batang Meranti (angka)',         contoh: '8' },
          { tag: '{{ batang_meranti_terbilang }}', desc: 'Batang Meranti (terbilang)',     contoh: 'Delapan' },
          { tag: '{{ volume_meranti }}',           desc: 'Volume Meranti (m³, 2 desimal)', contoh: '6,12' },
          { tag: '{{ batang_rc }}',                desc: 'Batang Rimba Campuran',           contoh: '5' },
          { tag: '{{ batang_rc_terbilang }}',      desc: 'Batang RC (terbilang)',           contoh: 'Lima' },
          { tag: '{{ volume_rc }}',                desc: 'Volume RC (m³, 2 desimal)',       contoh: '4,12' },
          { tag: '{{ batang_ki }}',                desc: 'Batang Kayu Indah',               contoh: '2' },
          { tag: '{{ batang_ki_terbilang }}',      desc: 'Batang KI (terbilang)',           contoh: 'Dua' },
          { tag: '{{ volume_ki }}',                desc: 'Volume KI (m³, 2 desimal)',       contoh: '2,12' },
        ],
      },
      {
        judul: '📐 Per kelompok diameter (cm)',
        items: [
          { tag: '{{ batang_d10 }}',            desc: 'Batang Ø 10-19 cm',           contoh: '3' },
          { tag: '{{ batang_d10_terbilang }}',  desc: 'Batang Ø 10-19 (terbilang)',  contoh: 'Tiga' },
          { tag: '{{ volume_d10 }}',            desc: 'Volume Ø 10-19 (m³)',         contoh: '0,45' },
          { tag: '{{ batang_d20 }}',            desc: 'Batang Ø 20-29 cm',           contoh: '4' },
          { tag: '{{ batang_d20_terbilang }}',  desc: 'Batang Ø 20-29 (terbilang)',  contoh: 'Empat' },
          { tag: '{{ volume_d20 }}',            desc: 'Volume Ø 20-29 (m³)',         contoh: '1,23' },
          { tag: '{{ batang_d30 }}',            desc: 'Batang Ø 30-39 cm',           contoh: '5' },
          { tag: '{{ batang_d30_terbilang }}',  desc: 'Batang Ø 30-39 (terbilang)',  contoh: 'Lima' },
          { tag: '{{ volume_d30 }}',            desc: 'Volume Ø 30-39 (m³)',         contoh: '2,67' },
          { tag: '{{ batang_d40 }}',            desc: 'Batang Ø 40-49 cm',           contoh: '2' },
          { tag: '{{ batang_d40_terbilang }}',  desc: 'Batang Ø 40-49 (terbilang)',  contoh: 'Dua' },
          { tag: '{{ volume_d40 }}',            desc: 'Volume Ø 40-49 (m³)',         contoh: '3,15' },
          { tag: '{{ batang_d50 }}',            desc: 'Batang Ø 50-59 cm',           contoh: '1' },
          { tag: '{{ batang_d50_terbilang }}',  desc: 'Batang Ø 50-59 (terbilang)',  contoh: 'Satu' },
          { tag: '{{ volume_d50 }}',            desc: 'Volume Ø 50-59 (m³)',         contoh: '2,45' },
          { tag: '{{ batang_d60 }}',            desc: 'Batang Ø ≥ 60 cm (Up)',       contoh: '0' },
          { tag: '{{ batang_d60_terbilang }}',  desc: 'Batang Ø ≥ 60 (terbilang)',   contoh: 'Nol' },
          { tag: '{{ volume_d60 }}',            desc: 'Volume Ø ≥ 60 (m³)',          contoh: '0,00' },
        ],
      },
    ],
    loops: [
      {
        judul: 'Tabel Daftar Batang',
        deskripsi: 'Letakkan {%tr for b in batang %} di sel PALING KIRI baris data, lalu {%tr endfor %} di sel paling kiri baris dummy berikutnya. Sintaks tr = loop seluruh baris tabel.',
        start: '{%tr for b in batang %}',
        end:   '{%tr endfor %}',
        fields: [
          { tag: '{{ b.no }}',         desc: 'No urut (1, 2, 3, ...)' },
          { tag: '{{ b.id_barcode }}', desc: 'ID Barcode / ID Kayu' },
          { tag: '{{ b.jenis }}',      desc: 'Jenis kayu' },
          { tag: '{{ b.kelompok }}',   desc: 'Kelompok (Meranti/RC/KI)' },
          { tag: '{{ b.panjang_m }}',  desc: 'Panjang (m)' },
          { tag: '{{ b.dp }}',         desc: 'Diameter pangkal (cm)' },
          { tag: '{{ b.du }}',         desc: 'Diameter ujung (cm)' },
          { tag: '{{ b.dr }}',         desc: 'Diameter rata-rata (cm)' },
          { tag: '{{ b.volume }}',     desc: 'Volume (m³, 2 desimal)' },
          { tag: '{{ b.volume_4d }}',  desc: 'Volume (m³, 4 desimal)' },
          { tag: '{{ b.keterangan }}', desc: 'Keterangan (BAIK : 0)' },
        ],
      },
    ],
  },
  {
    id: 'rekap_skshhk',
    label: 'Rekap SKSHHK (.docx)',
    note: 'Word template untuk rekap per SKSHHK.',
    items: [
      { tag: '{{ no_skshhk }}',    desc: 'Nomor SKSHHK',           contoh: 'KB.B.2641423' },
      { tag: '{{ pembeli }}',      desc: 'Nama pembeli',           contoh: 'PT. ABC Sentosa' },
      { tag: '{{ tanggal }}',      desc: 'Tanggal bahasa Indonesia', contoh: '10 April 2026' },
      { tag: '{{ no_dkb }}',       desc: 'Nomor DKB',               contoh: 'DKB-2026-0125' },
      { tag: '{{ total_batang }}', desc: 'Jumlah batang',           contoh: '15' },
      { tag: '{{ total_volume }}', desc: 'Total volume m³',         contoh: '12,3456' },
    ],
    loops: [
      {
        judul: 'Tabel Batang',
        deskripsi: 'Sama seperti BAP - pakai {%tr for b in batang %} di sel pertama row.',
        start: '{%tr for b in batang %}',
        end:   '{%tr endfor %}',
        fields: [
          { tag: '{{ b.no }}',        desc: 'No urut' },
          { tag: '{{ b.jenis }}',     desc: 'Jenis kayu' },
          { tag: '{{ b.panjang_m }}', desc: 'Panjang (m)' },
          { tag: '{{ b.dp }}',        desc: 'Diameter pangkal (cm)' },
          { tag: '{{ b.du }}',        desc: 'Diameter ujung (cm)' },
          { tag: '{{ b.dr }}',        desc: 'Diameter rata-rata (cm)' },
          { tag: '{{ b.volume }}',    desc: 'Volume (m³)' },
        ],
      },
    ],
  },
  {
    id: 'rekap_xlsx',
    label: 'Rekap Penjualan & Lampiran BAPB (.xlsx)',
    note: 'Letakkan placeholder di sel header baris 1-6 (di baris atas baris data). Pakai {{ var }} biasa, sistem replace per cell sebelum tulis data.',
    items: [
      { tag: '{{ nama_pembeli }}',     desc: 'Nama pembeli / "Semua Pembeli"', contoh: 'PT. ABC Sentosa' },
      { tag: '{{ periode_label }}',    desc: 'Rentang periode',                contoh: '1 April 2026 s/d 30 April 2026' },
      { tag: '{{ tgl_dari }}',         desc: 'Tanggal mulai (YYYY-MM-DD)',     contoh: '2026-04-01' },
      { tag: '{{ tgl_ke }}',           desc: 'Tanggal akhir (YYYY-MM-DD)',     contoh: '2026-04-30' },
      { tag: '{{ nomor_ba }}',         desc: 'Nomor BA (lampiran BAPB)',       contoh: '125' },
      { tag: '{{ tanggal_ba }}',       desc: 'Tanggal BA bahasa Indonesia',     contoh: '10 April 2026' },
      { tag: '{{ alamat_pembeli }}',   desc: 'Alamat pembeli',                  contoh: 'Jln. ...' },
      { tag: '{{ tujuan_pembeli }}',   desc: 'Tujuan kirim pembeli',            contoh: 'Surabaya' },
      { tag: '{{ lokasi_bongkar }}',   desc: 'Lokasi bongkar',                  contoh: 'TPK Sby' },
      { tag: '{{ nama_tpk }}',         desc: 'Nama TPK sumber',                 contoh: 'TPK Antara KM 0' },
      { tag: '{{ petugas_ganisph }}',  desc: 'Nama GANISPH',                    contoh: 'Budi Santoso' },
      { tag: '{{ no_reg_ganisph }}',   desc: 'No. Reg GANISPH',                 contoh: '00123-13/PKB-R/XX/2024' },
      { tag: '{{ total_batang }}',     desc: 'Total batang',                    contoh: '15' },
      { tag: '{{ total_volume }}',     desc: 'Total volume',                    contoh: '12,3456' },
    ],
    loops: [],
  },
]

function PlaceholderCheatSheet() {
  const [open, setOpen] = useState(false)
  const [activeGroup, setActiveGroup] = useState('bap')

  const handleCopy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast.success(`Disalin: ${text}`) }
    catch { toast.error('Gagal menyalin') }
  }

  const group = PLACEHOLDER_GROUPS.find(g => g.id === activeGroup)

  return (
    <div className="card overflow-hidden" style={{ borderLeft:'3px solid #0891b2' }}>
      <button onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between p-3 text-left hover:bg-opacity-50"
        style={{ background: open ? '#ecfeff' : 'transparent' }}>
        <div className="flex items-center gap-2">
          <Code size={14} style={{ color:'#0891b2' }}/>
          <span className="font-semibold text-sm" style={{ color:'#0e7490' }}>
            Cheat Sheet Placeholder Jinja2
          </span>
          <span className="text-xs px-2 py-0.5 rounded" style={{ background:'#cffafe', color:'#0e7490' }}>
            klik tag untuk salin
          </span>
        </div>
        {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
      </button>

      {open && (
        <div className="p-3 border-t" style={{ borderColor:'#cffafe' }}>
          <div className="flex gap-1 mb-3 flex-wrap">
            {PLACEHOLDER_GROUPS.map(g => (
              <button key={g.id} onClick={() => setActiveGroup(g.id)}
                className="px-3 py-1 rounded text-xs font-medium"
                style={{
                  background: activeGroup === g.id ? '#0891b2' : 'var(--c-surface2)',
                  color:      activeGroup === g.id ? '#fff' : 'var(--c-text2)',
                }}>{g.label}</button>
            ))}
          </div>

          <div className="text-xs mb-2 italic" style={{ color:'var(--c-text2)' }}>{group.note}</div>

          {/* Custom variable builder - hanya untuk grup BAP */}
          {activeGroup === 'bap' && <CustomVarBuilder/>}
          {activeGroup === 'bap' && <AliasManager/>}

          {/* Render items flat ATAU sections (dengan judul sub-grup) */}
          {group.sections ? group.sections.map(sec => (
            <div key={sec.judul} className="mb-3">
              <div className="text-xs font-semibold mb-1 px-1" style={{ color:'#0e7490' }}>{sec.judul}</div>
              <div className="grid grid-cols-2 gap-1">
                {sec.items.map(it => (
                  <button key={it.tag} onClick={() => handleCopy(it.tag)}
                    className="flex items-center gap-2 p-2 rounded text-left hover:bg-opacity-50 transition-colors"
                    style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
                    title={`Klik untuk salin: ${it.tag}`}>
                    <Copy size={11} style={{ color:'#0891b2', flexShrink:0 }}/>
                    <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{it.tag}</code>
                    <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{it.desc}</span>
                    <span className="text-xs font-mono opacity-60 truncate" style={{ maxWidth:140 }}>{it.contoh}</span>
                  </button>
                ))}
              </div>
            </div>
          )) : (
            <div className="grid grid-cols-2 gap-1 mb-3">
              {group.items?.map(it => (
                <button key={it.tag} onClick={() => handleCopy(it.tag)}
                  className="flex items-center gap-2 p-2 rounded text-left hover:bg-opacity-50 transition-colors"
                  style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
                  title={`Klik untuk salin: ${it.tag}`}>
                  <Copy size={11} style={{ color:'#0891b2', flexShrink:0 }}/>
                  <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{it.tag}</code>
                  <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{it.desc}</span>
                  <span className="text-xs font-mono opacity-60 truncate" style={{ maxWidth:120 }}>{it.contoh}</span>
                </button>
              ))}
            </div>
          )}

          {/* Loop blocks */}
          {group.loops.map((lp, idx) => (
            <div key={idx} className="p-3 rounded mb-2" style={{ background:'#fef3c7', border:'1px solid #fcd34d' }}>
              <div className="font-semibold text-xs mb-1" style={{ color:'#92400e' }}>
                🔁 {lp.judul}
              </div>
              <div className="text-xs mb-2" style={{ color:'#78350f' }}>{lp.deskripsi}</div>
              <div className="flex gap-1 mb-2">
                <button onClick={() => handleCopy(lp.start)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'#fff', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {lp.start}
                </button>
                <button onClick={() => handleCopy(lp.end)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'#fff', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {lp.end}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {lp.fields.map(f => (
                  <button key={f.tag} onClick={() => handleCopy(f.tag)}
                    className="flex items-center gap-2 p-1.5 rounded text-left hover:bg-opacity-50"
                    style={{ background:'#fff', border:'1px solid #fcd34d' }}>
                    <Copy size={10} style={{ color:'#92400e', flexShrink:0 }}/>
                    <code className="text-xs font-mono" style={{ color:'#92400e' }}>{f.tag}</code>
                    <span className="text-xs flex-1 truncate" style={{ color:'#78350f' }}>{f.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          <div className="text-xs mt-3 p-2 rounded" style={{ background:'#fee2e2', color:'#991b1b', border:'1px solid #fecaca' }}>
            ⚠ <b>Wajib:</b> Ketik <code>{'{{ var }}'}</code> dalam satu kali ketik di Word. Jika ada bold/italic/font berbeda di tengah <code>{'{{'}</code>...<code>{'}}'}</code>, sistem gagal parse. Solusi: select keseluruhan tag → Format → reset jadi format seragam.
          </div>
        </div>
      )}
    </div>
  )
}

// ── Alias Manager - user define custom variable names ────────────────
function AliasManager() {
  const [aliases, setAliases] = useState({})   // { alias_name: source }
  const [loading, setLoading] = useState(true)
  const [saving,  setSaving]  = useState(false)
  const [newName, setNewName] = useState('')
  const [newSrc,  setNewSrc]  = useState('')
  const [preview, setPreview] = useState(null)
  const [checking, setChecking] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/template/aliases'); setAliases(data || {}) }
    catch { setAliases({}) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const save = async (updated) => {
    setSaving(true)
    try {
      await api.put('/template/aliases', updated)
      setAliases(updated)
      toast.success('Alias disimpan')
    } catch (e) {
      toast.error(e.response?.data?.error || 'Gagal simpan')
    } finally { setSaving(false) }
  }

  const handleAdd = () => {
    const name = newName.trim()
    const src  = newSrc.trim()
    if (!name || !src) { toast.error('Nama & sumber wajib diisi'); return }
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
      toast.error('Nama hanya huruf/angka/underscore, mulai huruf'); return
    }
    save({ ...aliases, [name]: src })
    setNewName(''); setNewSrc('')
  }

  const handleDelete = (name) => {
    const upd = { ...aliases }
    delete upd[name]
    save(upd)
  }

  const handleCek = async () => {
    setChecking(true)
    try {
      const { data } = await api.get('/template/variables/preview')
      setPreview(data)
      toast.success(`Preview BA ${data.no_ba} dimuat`)
    } catch (e) {
      toast.error('Gagal cek data')
    } finally { setChecking(false) }
  }

  const handleCopy = (name) => {
    const tag = `{{ ${name} }}`
    navigator.clipboard.writeText(tag).then(() => toast.success(`Disalin: ${tag}`))
  }

  if (loading) return <div className="text-xs p-2">Memuat alias...</div>

  return (
    <div className="p-3 rounded mb-3" style={{ background:'#fef3c7', border:'1px solid #fcd34d' }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-semibold" style={{ color:'#92400e' }}>
          🏷 Alias Custom - Definisikan nama variable sendiri
        </div>
        <button onClick={handleCek} disabled={checking}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'#92400e', color:'#fff', border:'none', fontSize:11 }}>
          {checking ? <RefreshCw size={11} className="animate-spin"/> : <CheckCircle size={11}/>}
          Cek Data Real
        </button>
      </div>

      <div className="text-xs mb-2 italic" style={{ color:'#78350f' }}>
        Contoh: <b>total_btg_10d</b> → <b>batang_d10</b> (alias dari variabel), atau <b>total_grp_kayu</b> → <b>batang_d50_n + batang_d60_n</b> (ekspresi Jinja2).
      </div>

      {/* Form tambah alias */}
      <div className="grid grid-cols-12 gap-2 mb-2 items-end">
        <div className="col-span-3">
          <label className="text-xs block mb-1" style={{ color:'#92400e' }}>Nama Alias</label>
          <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
            placeholder="total_btg_10d"
            className="input text-xs w-full font-mono"/>
        </div>
        <div className="col-span-7">
          <label className="text-xs block mb-1" style={{ color:'#92400e' }}>Sumber (variable / ekspresi)</label>
          <input type="text" value={newSrc} onChange={e => setNewSrc(e.target.value)}
            placeholder="batang_d10  ATAU  batang_d50_n + batang_d60_n"
            className="input text-xs w-full font-mono"/>
        </div>
        <div className="col-span-2">
          <button onClick={handleAdd} disabled={saving}
            className="btn btn-primary btn-sm w-full flex items-center gap-1 justify-center"
            style={{ background:'#92400e', border:'none', fontSize:11 }}>
            <Plus size={11}/> Tambah
          </button>
        </div>
      </div>

      {/* Daftar alias */}
      {Object.keys(aliases).length === 0 ? (
        <div className="text-xs italic p-2 text-center" style={{ color:'#a16207' }}>
          Belum ada alias. Tambahkan di atas.
        </div>
      ) : (
        <div className="space-y-1">
          {Object.entries(aliases).map(([name, src]) => {
            const val = preview?.values[name]
            const isError = typeof val === 'string' && val.startsWith('<error')
            return (
              <div key={name} className="flex items-center gap-2 p-2 rounded"
                style={{ background:'#fff', border:'1px solid #fcd34d' }}>
                <button onClick={() => handleCopy(name)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs font-mono"
                  style={{ background:'#fef3c7', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={10}/> {`{{ ${name} }}`}
                </button>
                <span className="text-xs opacity-60">←</span>
                <code className="text-xs flex-1 font-mono" style={{ color:'#78350f' }}>{src}</code>
                {preview && (
                  <span className="text-xs px-2 py-0.5 rounded font-mono"
                    style={{
                      background: isError ? '#fee2e2' : '#dcfce7',
                      color: isError ? '#991b1b' : '#166534',
                    }}>
                    = {val === undefined ? '(undefined)' : String(val)}
                  </span>
                )}
                <button onClick={() => handleDelete(name)}
                  className="btn btn-sm px-2"
                  style={{ background:'#fee2e2', color:'#991b1b', border:'1px solid #fca5a5', fontSize:10 }}>
                  <Trash2 size={11}/>
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Variable Builder - generic semua variabel + tombol Cek data ─────
// Vars yang punya _n raw variant (boleh dipakai di Expression Mode)
const MATH_PREFIXES = ['batang_', 'volume_', 'total_batang', 'total_volume']
const isMathable = (name) => MATH_PREFIXES.some(p => name.startsWith(p)) && !name.endsWith('_terbilang')
const toMathName = (name) => {
  // strip _4d / _angka suffixes → tambah _n
  let n = name.replace(/_4d$/, '').replace(/_angka$/, '')
  return n.endsWith('_n') ? n : n + '_n'
}

function CustomVarBuilder() {
  const [meta,    setMeta]    = useState(null)        // { kategori, variables }
  const [kategori, setKategori] = useState('')
  const [varName, setVarName] = useState('')
  const [search,  setSearch]  = useState('')
  const [noBa,    setNoBa]    = useState('')
  const [preview, setPreview] = useState(null)        // { values, no_ba, ... }
  const [checking, setChecking] = useState(false)
  // Expression mode
  const [exprMode, setExprMode] = useState(false)
  const [exprA, setExprA] = useState('')
  const [exprB, setExprB] = useState('')
  const [exprOp, setExprOp] = useState('+')

  useEffect(() => {
    api.get('/template/variables/metadata').then(({data}) => {
      setMeta(data)
      const firstKat = data.kategori[0]
      setKategori(firstKat)
      setVarName(data.variables[firstKat][0]?.name || '')
    }).catch(() => {})
  }, [])

  if (!meta) return <div className="text-xs p-2" style={{ color:'var(--c-text2)' }}>Memuat variabel...</div>

  // Filter berdasarkan search di kategori aktif
  const varsInKat = meta.variables[kategori] || []
  const filtered  = search
    ? varsInKat.filter(v => v.name.toLowerCase().includes(search.toLowerCase())
                          || v.desc.toLowerCase().includes(search.toLowerCase()))
    : varsInKat

  const selectedVar = varsInKat.find(v => v.name === varName) || filtered[0]

  // Tag: mode normal pakai tag standar, mode ekspresi rakit dari A op B
  const tag = exprMode
    ? (exprA && exprB ? `{{ ${toMathName(exprA)} ${exprOp} ${toMathName(exprB)} }}` : '')
    : (selectedVar ? selectedVar.tag : '')

  // Semua var math-able untuk dropdown ekspresi
  const allMathVars = meta
    ? Object.values(meta.variables).flat().filter(v => isMathable(v.name))
    : []

  const handleCopy = async () => {
    if (!tag) return
    try { await navigator.clipboard.writeText(tag); toast.success(`Disalin: ${tag}`) }
    catch { toast.error('Gagal menyalin') }
  }

  const handleCek = async () => {
    setChecking(true)
    try {
      const url = noBa ? `/template/variables/preview?no_ba=${encodeURIComponent(noBa)}`
                       : '/template/variables/preview'
      const { data } = await api.get(url)
      setPreview(data)
      toast.success(`Data BA ${data.no_ba} dimuat`)
    } catch (e) {
      toast.error(e.response?.data?.error || 'Gagal cek data')
      setPreview(null)
    } finally { setChecking(false) }
  }

  // Preview value: mode normal pakai value var langsung, mode ekspresi hitung sendiri
  let previewValue = null
  let dataTersedia = null
  if (preview) {
    if (exprMode && exprA && exprB) {
      const a = Number(preview.values[toMathName(exprA)] ?? 0)
      const b = Number(preview.values[toMathName(exprB)] ?? 0)
      let r = 0
      if      (exprOp === '+') r = a + b
      else if (exprOp === '-') r = a - b
      else if (exprOp === '*') r = a * b
      else if (exprOp === '/') r = b ? a / b : 0
      previewValue = Number.isInteger(r) ? r : Number(r.toFixed(4))
      dataTersedia = r !== 0
    } else if (selectedVar) {
      previewValue = preview.values[selectedVar.name]
      dataTersedia = previewValue !== undefined && previewValue !== null
                  && previewValue !== '' && previewValue !== '-' && previewValue !== 0
    }
  }

  return (
    <div className="p-3 rounded mb-3" style={{ background:'#f0f9ff', border:'1px solid #bae6fd' }}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-semibold" style={{ color:'#0369a1' }}>
          🛠 Variable Builder - Pilih & Cek Data
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs flex items-center gap-1" style={{ color:'#0369a1' }}>
            <input type="checkbox" checked={exprMode} onChange={e => setExprMode(e.target.checked)}/>
            <b>Mode Ekspresi (penjumlahan)</b>
          </label>
        </div>
      </div>

      {!exprMode && (
        <>
          {/* Row 1: kategori + search */}
          <div className="grid grid-cols-2 gap-2 mb-2">
            <div>
              <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Kategori</label>
              <select value={kategori} onChange={e => { setKategori(e.target.value); setVarName(''); setSearch('') }}
                className="input text-xs w-full">
                {meta.kategori.map(k => <option key={k} value={k}>{k} ({meta.variables[k].length})</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Cari variabel</label>
              <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                placeholder="ketik nama/deskripsi..." className="input text-xs w-full"/>
            </div>
          </div>

          {/* Row 2: pilih variabel */}
          <div className="mb-2">
            <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Pilih Variabel ({filtered.length} hasil)</label>
            <select value={varName} onChange={e => setVarName(e.target.value)} size={6}
              className="input text-xs w-full font-mono">
              {filtered.map(v => (
                <option key={v.name} value={v.name}>
                  {v.tag}  -  {v.desc}
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {exprMode && (
        <div className="p-2 rounded mb-2" style={{ background:'#fff', border:'1px dashed #0369a1' }}>
          <div className="text-xs mb-2 italic" style={{ color:'#0369a1' }}>
            Hasil: <code>{`{{ var1 ${exprOp} var2 }}`}</code> - pakai variabel angka (otomatis suffix _n).
            Contoh: batang Ø50-59 + Ø≥60.
          </div>
          <div className="grid grid-cols-7 gap-2 items-end">
            <div className="col-span-3">
              <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Variabel A</label>
              <select value={exprA} onChange={e => setExprA(e.target.value)} className="input text-xs w-full font-mono">
                <option value="">- pilih -</option>
                {allMathVars.map(v => <option key={v.name} value={v.name}>{v.name} ({v.desc})</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Op</label>
              <select value={exprOp} onChange={e => setExprOp(e.target.value)} className="input text-xs w-full">
                <option value="+">+</option>
                <option value="-">−</option>
                <option value="*">×</option>
                <option value="/">÷</option>
              </select>
            </div>
            <div className="col-span-3">
              <label className="text-xs block mb-1" style={{ color:'#0369a1' }}>Variabel B</label>
              <select value={exprB} onChange={e => setExprB(e.target.value)} className="input text-xs w-full font-mono">
                <option value="">- pilih -</option>
                {allMathVars.map(v => <option key={v.name} value={v.name}>{v.name} ({v.desc})</option>)}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Row 3: tag preview + tombol */}
      <div className="flex items-center gap-2 p-2 rounded mb-2" style={{ background:'#fff', border:'1px solid #bae6fd' }}>
        <code className="text-xs font-mono flex-1" style={{ color:'#0c4a6e' }}>{tag || '(pilih variabel)'}</code>
        {selectedVar && <span className="text-xs" style={{ color:'#0369a1' }}>{selectedVar.desc}</span>}
        <button onClick={handleCopy} disabled={!tag}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'#0369a1', color:'#fff', border:'none', fontSize:11 }}>
          <Copy size={11}/> Salin
        </button>
      </div>

      {/* Row 4: cek data real */}
      <div className="flex items-center gap-2 mb-2 p-2 rounded" style={{ background:'#fefce8', border:'1px solid #fde047' }}>
        <label className="text-xs whitespace-nowrap" style={{ color:'#854d0e' }}>No. BA (opsional):</label>
        <input type="text" value={noBa} onChange={e => setNoBa(e.target.value)}
          placeholder="kosongkan = BA terbaru" className="input text-xs flex-1"
          style={{ background:'#fff' }}/>
        <button onClick={handleCek} disabled={checking}
          className="btn btn-sm flex items-center gap-1"
          style={{ background:'#854d0e', color:'#fff', border:'none', fontSize:11 }}>
          {checking ? <RefreshCw size={11} className="animate-spin"/> : <CheckCircle size={11}/>}
          Cek Data
        </button>
      </div>

      {/* Hasil preview */}
      {preview && selectedVar && (
        <div className="p-2 rounded text-xs" style={{
          background: dataTersedia ? '#dcfce7' : '#fee2e2',
          border: `1px solid ${dataTersedia ? '#86efac' : '#fca5a5'}`,
          color:  dataTersedia ? '#166534' : '#991b1b',
        }}>
          <div className="font-semibold mb-1">
            {dataTersedia
              ? <><CheckCircle size={11} style={{ display:'inline', marginRight:4 }}/>Data tersedia di BA {preview.no_ba}</>
              : <><AlertCircle size={11} style={{ display:'inline', marginRight:4 }}/>Data kosong / tidak ada di BA {preview.no_ba}</>}
          </div>
          <div>Nilai: <code className="font-mono">{String(previewValue ?? '(null)')}</code></div>
          <div className="opacity-70 mt-1">
            Tanggal BA: {preview.tanggal_ba} | Jumlah batang: {preview.jumlah_batang}
          </div>
        </div>
      )}

      {/* Loop info */}
      {meta.loops && meta.loops.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer font-semibold" style={{ color:'#0369a1' }}>
            🔁 Loop tabel batang ({meta.loops[0].fields.length} field)
          </summary>
          <div className="mt-2 p-2 rounded" style={{ background:'#fff', border:'1px solid #bae6fd' }}>
            <div className="mb-2">
              Letakkan tag start/end di <b>sel pertama</b> baris tabel:
            </div>
            <div className="flex gap-1 mb-2">
              {[meta.loops[0].syntax_start, meta.loops[0].syntax_end].map(s => (
                <button key={s} onClick={() => navigator.clipboard.writeText(s).then(() => toast.success(`Disalin: ${s}`))}
                  className="px-2 py-1 rounded font-mono text-xs"
                  style={{ background:'#fef3c7', border:'1px solid #fcd34d', color:'#92400e' }}>
                  <Copy size={9} style={{ display:'inline', marginRight:2 }}/>{s}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {meta.loops[0].fields.map(f => (
                <button key={f.tag} onClick={() => navigator.clipboard.writeText(f.tag).then(() => toast.success(`Disalin: ${f.tag}`))}
                  className="flex items-center gap-2 p-1.5 rounded text-left"
                  style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
                  <Copy size={10} style={{ color:'#0891b2' }}/>
                  <code className="text-xs font-mono" style={{ color:'#0e7490' }}>{f.tag}</code>
                  <span className="text-xs flex-1 truncate" style={{ color:'var(--c-text2)' }}>{f.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  )
}

function TabTemplateFiles() {
  const confirmDialog = useConfirm()
  const [files, setFiles]           = useState([])
  const [loading, setLoading]       = useState(true)
  const [uploading, setUploading]   = useState(null)
  const [generating, setGenerating] = useState(null)
  const [filter, setFilter]         = useState('Semua')
  const [editModal, setEditModal]   = useState(null)  // file object being edited
  const fileRefs = useRef({})

  const load = async () => {
    setLoading(true)
    try { const {data} = await api.get('/template/files'); setFiles(data) }
    catch { setFiles([]) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  // Buka editor; auto-generate file default dulu jika belum ada
  const handleEditWithGenerate = async (f) => {
    if (!f.ada && f.generator) {
      setGenerating(f.key)
      try {
        const encoded = f.key.replace('/', '__')
        await api.post(`/template/files/${encoded}/generate`, { overwrite: false }, { silent: true })
        const { data: updated } = await api.get('/template/files')
        setFiles(updated)
        const updatedFile = updated.find(x => x.key === f.key) || f
        setEditModal({ ...updatedFile, ada: true })
      } catch {
        setEditModal(f)
      } finally {
        setGenerating(null)
      }
    } else {
      setEditModal(f)
    }
  }

  // Generate semua template hybrid yang belum punya file
  const handleGenerateAll = async () => {
    const missing = files.filter(f => f.mode === 'hybrid' && !f.ada && f.generator)
    if (!missing.length) { toast.success('Semua template default sudah ada'); return }
    setGenerating('__all__')
    let ok = 0, fail = 0
    for (const f of missing) {
      try {
        const encoded = f.key.replace('/', '__')
        await api.post(`/template/files/${encoded}/generate`, { overwrite: false }, { silent: true })
        ok++
      } catch { fail++ }
    }
    await load()
    setGenerating(null)
    if (ok) toast.success(`${ok} template default berhasil di-generate${fail ? `, ${fail} gagal` : ''}`)
    else toast.error('Gagal generate template default')
  }

  const handleDownload = async (f) => {
    try {
      const encoded = f.key.replace('/', '__')
      const res = await api.get(`/template/files/${encoded}/download`, { responseType:'blob' })
      const url = URL.createObjectURL(res.data)
      const a   = document.createElement('a')
      a.href = url; a.download = f.nama_file; a.click()
      URL.revokeObjectURL(url)
    } catch {}
  }

  const handleUpload = async (f, file) => {
    if (!file) return
    const ext = file.name.split('.').pop().toLowerCase()
    const expected = f.nama_file.split('.').pop().toLowerCase()
    if (ext !== expected) { toast.error(`Ekstensi harus .${expected}, Anda memilih .${ext}`); return }
    setUploading(f.key)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const encoded = f.key.replace('/', '__')
      await api.post(`/template/files/${encoded}/upload`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' }, noSuccessToast: true
      })
      toast.success(`Template '${f.label}' berhasil diperbarui`)
      load()
    } catch {} finally { setUploading(null) }
  }

  const fmtDate = (ts) => {
    if (!ts) return '-'
    return new Date(ts * 1000).toLocaleString('id-ID', {
      day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'
    })
  }

  const handleConvertMarkers = async (f) => {
    if (!(await confirmDialog({
      title: 'Konversi Marker?',
      message: `Sistem akan ubah marker [NOMOR_BA], [PEMBELI], [B_NO], dll di file '${f.label}' menjadi Jinja2 placeholder.\n\nLanjutkan?`,
      confirmText: 'Ya, Konversi',
      variant: 'info',
    }))) return
    try {
      const encoded = f.key.replace('/', '__')
      const { data } = await api.post(`/template/files/${encoded}/convert-markers`)
      toast.success(data.pesan)
      load()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Gagal konversi')
    }
  }

  const handleGenerate = async (f, overwrite = false) => {
    if (overwrite && !(await confirmDialog({
      title: 'Timpa Template?',
      message: `Template '${f.label}' sudah ada.\nTimpa dengan template dasar baru? Perubahan kustom Anda akan hilang.`,
      confirmText: 'Ya, Timpa',
      variant: 'warn',
    }))) return
    setGenerating(f.key)
    try {
      const encoded = f.key.replace('/', '__')
      const {data} = await api.post(`/template/files/${encoded}/generate`, { overwrite, silent: true }, { silent: true })
      toast.success(data.pesan)
      load()
    } catch(e) {
      if (e.response?.status === 409) {
        handleGenerate(f, true)
      } else {
        toast.error(e.response?.data?.error || 'Gagal generate template')
      }
    } finally { setGenerating(null) }
  }

  const jenisKeys = ['Semua', ...new Set(files.map(f => f.jenis))]
  const filtered  = filter === 'Semua' ? files : files.filter(f => f.jenis === filter)

  return (
    <div className="space-y-4">
      {/* WYSIWYG Editor Modals */}
      {editModal && editModal.tipe === 'xlsx' && (
        <ExcelEditorModal
          file={editModal}
          onClose={() => setEditModal(null)}
          onSaved={() => load()}
        />
      )}
      {editModal && editModal.tipe === 'docx' && (
        <WordEditorModal
          file={editModal}
          onClose={() => setEditModal(null)}
          onSaved={() => load()}
        />
      )}

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label:'Total Template',           val: files.length,                                                       color:'var(--c-accent)' },
          { label:'File Aktif (Editable)',     val: files.filter(f=>f.ada).length,                                      color:'#15803d' },
          { label:'Perlu Generate Default',   val: files.filter(f=>f.mode==='hybrid'&&!f.ada).length,                  color:'#b45309' },
          { label:'Pakai Kode Fallback',      val: files.filter(f=>f.mode==='hybrid'&&!f.ada).length,                  color:'#7c3aed' },
        ].map(s => (
          <div key={s.label} className="card p-3 text-center">
            <div className="text-2xl font-bold font-mono" style={{ color: s.color }}>{s.val}</div>
            <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Filter + Generate Semua */}
      <div className="flex gap-2 flex-wrap items-center">
        {jenisKeys.map(k => (
          <button key={k} onClick={() => setFilter(k)}
            className="px-3 py-1 rounded text-xs font-medium transition-colors"
            style={{
              background: filter===k ? 'var(--c-accent)' : 'var(--c-surface2)',
              color: filter===k ? '#fff' : 'var(--c-text2)',
            }}>{k}</button>
        ))}
        <div className="flex-1"/>
        {files.some(f => f.mode==='hybrid' && !f.ada) && (
          <button
            onClick={handleGenerateAll}
            disabled={generating === '__all__'}
            className="btn btn-sm flex items-center gap-1.5 px-3"
            style={{ background:'#b45309', color:'#fff', border:'none', fontSize:12 }}
            title="Generate template default dari kode untuk semua yang belum ada file-nya">
            {generating === '__all__'
              ? <RefreshCw size={12} className="animate-spin"/>
              : <Wand2 size={12}/>}
            Generate Default Semua
          </button>
        )}
      </div>

      <PlaceholderCheatSheet/>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Label / Keterangan</th>
                <th>Nama File</th>
                <th>Jenis</th>
                <th>Tipe</th>
                <th>Mode</th>
                <th className="num">Ukuran</th>
                <th>Diperbarui</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(f => {
                const jc = JENIS_COLOR[f.jenis] || { bg:'#f1f5f9', color:'#64748b' }
                return (
                  <tr key={f.key}>
                    <td>
                      <div className="font-medium text-sm">{f.label}</div>
                      {f.form_no && <div className="text-xs font-mono mt-0.5" style={{ color:'var(--c-text2)' }}>{f.form_no}</div>}
                      <div className="text-xs mt-0.5" style={{ color:'var(--c-text2)', opacity:0.7 }}>{f.keterangan}</div>
                    </td>
                    <td className="font-mono text-xs" style={{ color:'var(--c-text2)' }}>{f.nama_file}</td>
                    <td>
                      <span className="badge text-xs" style={{ background: jc.bg, color: jc.color }}>{f.jenis}</span>
                    </td>
                    <td>
                      {f.tipe === 'xlsx'
                        ? <span className="badge badge-teal text-xs">XLSX</span>
                        : <span className="badge badge-blue text-xs">DOCX</span>}
                    </td>
                    <td>
                      {f.mode === 'file'
                        ? <span className="flex items-center gap-1 text-xs" style={{ color:'#15803d' }}><CheckCircle size={11}/>File</span>
                        : f.mode === 'hybrid'
                          ? <span className="flex items-center gap-1 text-xs" style={{ color:'#b45309' }}>
                              <Wand2 size={11}/>Hybrid
                            </span>
                          : <span className="flex items-center gap-1 text-xs" style={{ color:'#7c3aed' }}>
                              <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                              Kode
                            </span>
                      }
                    </td>
                    <td className="num font-mono text-xs">{f.ukuran_kb ? `${f.ukuran_kb} KB` : '-'}</td>
                    <td className="text-xs" style={{ color:'var(--c-text2)' }}>{fmtDate(f.diperbarui)}</td>
                    <td className="ctr" style={{ minWidth: 160 }}>
                      {f.mode === 'file' ? (
                        <div className="flex flex-col gap-1 items-center">
                          <div className="flex items-center gap-1">
                            {f.ada && (
                              <button onClick={() => handleDownload(f)} title="Download template"
                                className="btn btn-secondary btn-sm px-2">
                                <Download size={12}/>
                              </button>
                            )}
                            {f.ada && (
                              <button
                                onClick={() => setEditModal(f)}
                                title="Edit template langsung di browser"
                                className="btn btn-sm px-2 flex items-center gap-1"
                                style={{ background:'#4f46e5', color:'#fff', border:'none', fontSize:11 }}>
                                <PenLine size={11}/> Edit
                              </button>
                            )}
                          </div>
                          <input ref={el => fileRefs.current[f.key] = el} type="file"
                            accept={`.${f.tipe}`} className="hidden"
                            onChange={e => { handleUpload(f, e.target.files[0]); e.target.value='' }}
                          />
                          <button onClick={() => fileRefs.current[f.key]?.click()}
                            disabled={uploading === f.key}
                            title={f.ada ? 'Ganti template (upload file baru)' : 'Upload template'}
                            className="btn btn-primary btn-sm px-2">
                            {uploading === f.key
                              ? <RefreshCw size={12} className="animate-spin"/>
                              : <Upload size={12}/>}
                          </button>
                        </div>
                      ) : f.mode === 'hybrid' ? (
                        <div className="flex flex-col gap-1 items-center">
                          {/* Baris 1: Generate + Download */}
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleGenerate(f)}
                              disabled={generating === f.key}
                              title={f.ada
                                ? 'Regenerate: buat ulang template dasar (akan menimpa file lama)'
                                : 'Generate template dasar dengan placeholder variabel'}
                              className="btn btn-sm px-2 flex items-center gap-1"
                              style={{ background:'#b45309', color:'#fff', border:'none', fontSize:11 }}>
                              {generating === f.key
                                ? <RefreshCw size={11} className="animate-spin"/>
                                : <Wand2 size={11}/>}
                              {f.ada ? 'Regenerate' : 'Generate'}
                            </button>
                            {f.ada && (
                              <button onClick={() => handleDownload(f)}
                                title="Download template - edit di Word/Excel lalu upload kembali"
                                className="btn btn-secondary btn-sm px-2 flex items-center gap-1"
                                style={{ fontSize:11 }}>
                                <Download size={11}/> DL
                              </button>
                            )}
                            {f.ada && f.tipe === 'docx' && (
                              <button onClick={() => handleConvertMarkers(f)}
                                title="Konversi marker [NAMA] → {{ var }} pada file template yang sudah ada"
                                className="btn btn-sm px-2 flex items-center gap-1"
                                style={{ background:'#0891b2', color:'#fff', border:'none', fontSize:11 }}>
                                <Code size={11}/> Konversi
                              </button>
                            )}
                          </div>
                          {/* Baris 2: Edit (WYSIWYG) + Upload */}
                          <div className="flex items-center gap-1 w-full">
                            <button
                              onClick={() => handleEditWithGenerate(f)}
                              disabled={generating === f.key}
                              title={f.ada
                                ? 'Buka editor WYSIWYG langsung di browser'
                                : 'Generate template default lalu buka editor WYSIWYG'}
                              className="btn btn-sm flex items-center gap-1 flex-1 justify-center"
                              style={{ background:'#4f46e5', color:'#fff', border:'none', fontSize:11 }}>
                              {generating === f.key
                                ? <RefreshCw size={11} className="animate-spin"/>
                                : <PenLine size={11}/>}
                              {f.ada ? 'Edit' : 'Edit (Generate Default)'}
                            </button>
                            <input ref={el => fileRefs.current[f.key] = el} type="file"
                              accept={`.${f.tipe}`} className="hidden"
                              onChange={e => { handleUpload(f, e.target.files[0]); e.target.value='' }}
                            />
                            <button onClick={() => fileRefs.current[f.key]?.click()}
                              disabled={uploading === f.key}
                              title={f.ada
                                ? 'Upload file dari komputer (ganti file yang ada di server)'
                                : 'Upload file template dari komputer'}
                              className="btn btn-primary btn-sm flex items-center gap-1 flex-1 justify-center"
                              style={{ fontSize:11 }}>
                              {uploading === f.key
                                ? <RefreshCw size={11} className="animate-spin"/>
                                : <Upload size={11}/>}
                              Upload
                            </button>
                          </div>
                          <div className="text-xs" style={{ color: f.ada ? '#15803d' : '#b45309', fontSize:10 }}>
                            {f.ada
                              ? <><CheckCircle size={9} style={{ display:'inline', marginRight:2 }}/>Template file aktif</>
                              : <><AlertCircle size={9} style={{ display:'inline', marginRight:2 }}/>Pakai kode (klik Edit untuk set default)</>
                            }
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs px-2 py-1 rounded" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
                          Auto-generate
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Panduan alur edit template */}
      <div className="card p-4" style={{ borderLeft:'3px solid #4f46e5' }}>
        <h4 className="font-semibold text-xs mb-3 flex items-center gap-1" style={{ color:'#4f46e5' }}>
          <PenLine size={13}/> CARA EDIT TEMPLATE
        </h4>
        {/* Primary: WYSIWYG */}
        <div className="mb-3 p-3 rounded text-xs" style={{ background:'#ede9fe', color:'#3730a3', border:'1px solid #c4b5fd' }}>
          <div className="font-semibold mb-1 flex items-center gap-1">
            <PenLine size={11}/> Cara Utama - Edit Langsung di Browser
          </div>
          <div className="flex items-start gap-6" style={{ color:'#4f46e5' }}>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#4f46e5', fontSize:10 }}>1</div>
              <div>
                <div className="font-semibold">Klik Edit</div>
                <div style={{ color:'#6d28d9' }}>Tombol <b style={{ background:'#4f46e5', color:'#fff', padding:'0 4px', borderRadius:2 }}>✏ Edit</b> di baris template.<br/>Jika belum ada file, sistem generate otomatis.</div>
              </div>
            </div>
            <div style={{ color:'#a5b4fc', fontSize:16, alignSelf:'center' }}>→</div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#4f46e5', fontSize:10 }}>2</div>
              <div>
                <div className="font-semibold">Edit di Browser</div>
                <div style={{ color:'#6d28d9' }}>Editor Word (.docx) atau Spreadsheet (.xlsx)<br/>langsung di halaman ini.</div>
              </div>
            </div>
            <div style={{ color:'#a5b4fc', fontSize:16, alignSelf:'center' }}>→</div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <div className="rounded-full w-5 h-5 flex items-center justify-center font-bold text-white flex-shrink-0" style={{ background:'#15803d', fontSize:10 }}>✓</div>
              <div>
                <div className="font-semibold">Simpan</div>
                <div style={{ color:'#6d28d9' }}>Klik <b>Simpan</b> di editor -<br/>template langsung aktif di server.</div>
              </div>
            </div>
          </div>
        </div>
        {/* Secondary: Manual */}
        <div className="p-2 rounded text-xs" style={{ background:'var(--c-surface2)', color:'var(--c-text2)', border:'1px solid var(--c-border)' }}>
          <div className="font-semibold mb-1" style={{ color:'var(--c-text)' }}>Cara Manual (Lanjutan) - untuk edit di Word/Excel desktop:</div>
          <div className="flex items-center gap-2">
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'#b45309', fontSize:10 }}>Generate</span>
            <span style={{ color:'#94a3b8' }}>→</span>
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'#0369a1', fontSize:10 }}>DL</span>
            <span style={{ color:'#94a3b8' }}>→</span>
            <span>Edit di Word/Excel desktop</span>
            <span style={{ color:'#94a3b8' }}>→</span>
            <span className="px-1 py-0 rounded text-white font-bold" style={{ background:'#15803d', fontSize:10 }}>Upload</span>
          </div>
        </div>
        <div className="mt-2 text-xs p-2 rounded" style={{ background:'#fef3c7', color:'#92400e' }}>
          <b>Tips:</b> Jangan hapus/ubah teks <code>{'{{ variabel }}'}</code> - diisi otomatis saat cetak. Ubah hanya format, font, warna, dan tata letak.
        </div>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-xs mb-2" style={{ color:'var(--c-text2)' }}>KETERANGAN MODE</h4>
        <div className="grid grid-cols-3 gap-3 text-xs" style={{ color:'var(--c-text2)' }}>
          <div>
            <span className="font-semibold" style={{ color:'#15803d' }}>File</span> - File fisik disimpan di server.
            Klik <b>Edit</b> untuk buka editor browser, atau <b>Upload</b> untuk ganti file. Contoh: template LMKB Excel.
          </div>
          <div>
            <span className="font-semibold" style={{ color:'#b45309' }}>Hybrid</span> - Sistem generate template dasar otomatis (sekali klik <b>Edit</b>), lalu dapat diedit di browser atau di Word/Excel desktop. File yang diupload/disimpan menjadi template aktif.
          </div>
          <div>
            <span className="font-semibold" style={{ color:'#7c3aed' }}>Kode (Auto-generate)</span> - Dokumen dibuat
            langsung dari kode program. Format diatur via Konfigurasi Laporan.
          </div>
        </div>
      </div>
    </div>
  )
}

// ── TEMPLATE EDITOR - semua template ────────────────────────

const TPL_LIST = [
  { key:'lampiran_bapb',   label:'Lampiran BAPB',    tipe:'xlsx' },
  { key:'rekap_penjualan', label:'Rekap Penjualan',  tipe:'xlsx' },
  { key:'bap_bastk',       label:'BAP BASTK',        tipe:'docx' },
  { key:'bap_bapb',        label:'BAP BAPB',         tipe:'docx' },
  { key:'rekap_skshhk',    label:'Rekap SKSHHK',     tipe:'docx' },
]

const TPL_CONTENT_FIELDS = {
  lampiran_bapb: [
    { key:'judul',         label:'Judul Dokumen',            group:'Judul' },
    { key:'label_meranti', label:'Label Kelompok Meranti',   group:'Label' },
    { key:'label_rimba',   label:'Label Kelompok Rimba',     group:'Label' },
    { key:'label_indah',   label:'Label Kelompok Kayu Indah',group:'Label' },
    { key:'label_total',   label:'Label Baris Total',        group:'Label' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: ID Barcode',        group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis Kayu',        group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Ø Pangkal',         group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Ø Ujung',           group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Ø Rata-rata',       group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  rekap_penjualan: [
    { key:'judul',         label:'Judul Dokumen',            group:'Judul' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_tgl',       label:'Kolom: Tanggal',           group:'Header Kolom' },
    { key:'col_skshhk',    label:'Kolom: No. SKSHHK',        group:'Header Kolom' },
    { key:'col_dkb',       label:'Kolom: No. DKB',           group:'Header Kolom' },
    { key:'col_pembeli',   label:'Kolom: Pembeli',           group:'Header Kolom' },
    { key:'col_kelompok',  label:'Kolom: Kelompok',          group:'Header Kolom' },
    { key:'col_batang',    label:'Kolom: Jumlah Batang',     group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
  ],
  bap_bastk: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'intro',         label:'Paragraf Pembuka',         group:'Teks Dokumen', multi:true },
    { key:'pihak1_sebut',  label:'Sebutan Pihak Pertama',    group:'Teks Dokumen' },
    { key:'pihak2_sebut',  label:'Sebutan Pihak Kedua',      group:'Teks Dokumen' },
    { key:'penutup',       label:'Paragraf Penutup',         group:'Teks Dokumen', multi:true },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode / ID',      group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  bap_bapb: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'intro',         label:'Paragraf Pembuka',         group:'Teks Dokumen', multi:true },
    { key:'pihak1_sebut',  label:'Sebutan Pihak Pertama',    group:'Teks Dokumen' },
    { key:'pihak2_sebut',  label:'Sebutan Pihak Kedua',      group:'Teks Dokumen' },
    { key:'penutup',       label:'Paragraf Penutup',         group:'Teks Dokumen', multi:true },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode / ID',      group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
  rekap_skshhk: [
    { key:'judul',         label:'Judul Dokumen',            group:'Teks Dokumen' },
    { key:'sub_judul',     label:'Sub Judul',                group:'Teks Dokumen' },
    { key:'col_no',        label:'Kolom: No.',               group:'Header Kolom' },
    { key:'col_barcode',   label:'Kolom: Barcode',           group:'Header Kolom' },
    { key:'col_jenis',     label:'Kolom: Jenis',             group:'Header Kolom' },
    { key:'col_panjang',   label:'Kolom: Panjang',           group:'Header Kolom' },
    { key:'col_dp',        label:'Kolom: Dp',                group:'Header Kolom' },
    { key:'col_du',        label:'Kolom: Du',                group:'Header Kolom' },
    { key:'col_dr',        label:'Kolom: Dr',                group:'Header Kolom' },
    { key:'col_vol',       label:'Kolom: Volume',            group:'Header Kolom' },
    { key:'col_ket',       label:'Kolom: Keterangan',        group:'Header Kolom' },
  ],
}

const TPL_STYLE_ROWS = {
  lampiran_bapb: [
    { key:'header',    label:'Header Judul',    desc:'Judul & nomor BA' },
    { key:'kelompok',  label:'Header Kelompok', desc:'Baris KEL. MERANTI / RIMBA / KAYU INDAH' },
    { key:'data',      label:'Data (Ganjil)',   desc:'Baris data batang ganjil' },
    { key:'data_alt',  label:'Data (Genap)',    desc:'Baris data batang genap' },
    { key:'total',     label:'Total Kelompok',  desc:'Baris total per kelompok' },
  ],
  rekap_penjualan: [
    { key:'header',    label:'Header Kolom',   desc:'Judul kolom tabel' },
    { key:'data',      label:'Data (Ganjil)',  desc:'Baris data ganjil' },
    { key:'data_alt',  label:'Data (Genap)',   desc:'Baris data genap' },
    { key:'total',     label:'Grand Total',    desc:'Baris total bawah' },
  ],
  bap_bastk: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom tabel BAP' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data batang' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap (selang-seling)' },
  ],
  bap_bapb: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom tabel BAP' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data batang' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap (selang-seling)' },
  ],
  rekap_skshhk: [
    { key:'table_header',   label:'Header Tabel',  desc:'Judul kolom' },
    { key:'table_data',     label:'Baris Data',    desc:'Baris data' },
    { key:'table_data_alt', label:'Data (Genap)',  desc:'Baris genap' },
  ],
}

const TPL_COLS = {
  lampiran_bapb: [
    {key:'A',label:'No.',        w:5 },{key:'B',label:'ID Barcode', w:30},
    {key:'C',label:'Jenis Kayu', w:16},{key:'D',label:'Panjang',    w:12},
    {key:'E',label:'Ø Pangkal',  w:12},{key:'F',label:'Ø Ujung',    w:12},
    {key:'G',label:'Ø Rata',     w:10},{key:'H',label:'Volume',     w:12},
    {key:'I',label:'Keterangan', w:22},
  ],
}

const TPL_DEFAULT_STYLE = {
  lampiran_bapb: {
    header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9,height:16},
    kelompok: {bg:'C6EFCE',color:'000000',bold:true, size:9,height:14},
    data:     {bg:'FFFFFF',color:'000000',bold:false,size:9,height:13},
    data_alt: {bg:'F0F7EE',color:'000000',bold:false,size:9,height:13},
    total:    {bg:'DEEAF1',color:'000000',bold:true, size:9,height:14},
    font:'Calibri', col_widths:{A:5,B:30,C:16,D:12,E:12,F:12,G:10,H:12,I:22},
  },
  rekap_penjualan: {
    header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    data:     {bg:'FFFFFF',color:'000000',bold:false,size:9,height:14},
    data_alt: {bg:'F4F8FC',color:'000000',bold:false,size:9,height:14},
    total:    {bg:'B8D4E8',color:'000000',bold:true, size:10,height:16},
    font:'Calibri',
  },
  bap_bastk: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
  bap_bapb: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
  rekap_skshhk: {
    table_header:   {bg:'1F3864',color:'FFFFFF',bold:true, size:9},
    table_data:     {bg:'FFFFFF',color:'000000',bold:false,size:9},
    table_data_alt: {bg:'F8FAFC',color:'000000',bold:false,size:9},
    font:'DIN Light', body_size:10, header_size:12, accent_color:'1F3864',
  },
}

const FONT_OPTIONS = ['Calibri','Arial','Times New Roman','DIN Light','Verdana','Tahoma','Garamond']

// ── Color picker ─────────────────────────────────────────────
function ColorSwatch({ value='FFFFFF', onChange }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={`#${value}`}
        onChange={e => onChange(e.target.value.replace('#','').toUpperCase())}
        style={{width:30,height:30,padding:0,border:'1px solid var(--c-border)',borderRadius:4,cursor:'pointer'}}/>
      <input type="text" value={value}
        onChange={e => { const v=e.target.value.replace(/[^0-9A-Fa-f]/g,'').toUpperCase().slice(0,6); onChange(v) }}
        className="input input-sm font-mono" style={{width:88,fontSize:12}} placeholder="RRGGBB"/>
      <span className="rounded px-2 py-0.5 text-xs font-bold border"
        style={{background:`#${value}`,color:'#000',borderColor:'#ccc',minWidth:32,textAlign:'center'}}>
        Aa
      </span>
    </div>
  )
}

// ── HTML Preview ─────────────────────────────────────────────
function TplPreview({ tplKey, style={}, content={} }) {
  const thSt = {
    background: `#${style.table_header?.bg||style.header?.bg||'1F3864'}`,
    color:      `#${style.table_header?.color||style.header?.color||'FFFFFF'}`,
    fontWeight: 700, padding:'4px 7px', border:'1px solid #aaa',
    fontSize: style.table_header?.size||style.header?.size||9,
    fontFamily: style.font||'Calibri', whiteSpace:'nowrap',
  }
  const td = (alt=false) => ({
    background: `#${alt ? (style.table_data_alt?.bg||style.data_alt?.bg||'F8FAFC')
                        : (style.table_data?.bg||style.data?.bg||'FFFFFF')}`,
    color:      `#${alt ? (style.table_data_alt?.color||style.data_alt?.color||'000000')
                        : (style.table_data?.color||style.data?.color||'000000')}`,
    fontWeight: alt ? (style.table_data_alt?.bold||style.data_alt?.bold ? 700:400)
                    : (style.table_data?.bold||style.data?.bold ? 700:400),
    fontSize: style.table_data?.size||style.data?.size||9,
    padding:'3px 6px', border:'1px solid #ddd',
    fontFamily: style.font||'Calibri', whiteSpace:'nowrap',
  })
  const hdrBg   = `#${style.accent_color||style.header?.bg||'1F3864'}`
  const hdrClr  = `#${style.header?.color||'FFFFFF'}`
  const bodyFont= style.font||'Calibri'
  const bodySz  = style.body_size||10

  if (tplKey === 'lampiran_bapb') {
    const kg  = style.kelompok||{}; const tot = style.total||{}
    const grpSt = {background:`#${kg.bg||'C6EFCE'}`,color:`#${kg.color||'000000'}`,
      fontWeight:700,fontSize:kg.size||9,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const totSt = {background:`#${tot.bg||'DEEAF1'}`,color:`#${tot.color||'000000'}`,
      fontWeight:700,fontSize:tot.size||9,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const hds = [content.col_no||'No.',content.col_barcode||'ID Barcode',content.col_jenis||'Jenis Kayu',
      content.col_panjang||'Panjang (m)',content.col_dp||'Ø Pangkal',content.col_du||'Ø Ujung',
      content.col_dr||'Ø Rata',content.col_vol||'Volume (m³)',content.col_ket||'Keterangan']
    return (
      <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)'}}>
        <div style={{background:hdrBg,color:hdrClr,padding:'6px 10px',fontWeight:700,fontSize:12,fontFamily:bodyFont}}>
          {content.judul||'DAFTAR KAYU BULAT - BATANG PER BATANG'}
        </div>
        <div style={{background:'#EBF0F8',color:'#2E4057',padding:'3px 10px',fontSize:9,fontFamily:bodyFont}}>
          Lampiran BA No. BAPB-KB-2026-001 - 11 April 2026 - TPK Antara KM 0
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',width:'100%'}}>
            <thead><tr>{hds.map((h,i)=><th key={i} style={thSt}>{h}</th>)}</tr></thead>
            <tbody>
              <tr><td colSpan={9} style={grpSt}>{content.label_meranti||'KEL. MERANTI'}</td></tr>
              <tr>{['1','ITCI-001','Meranti','6.0','45','38','41','0.8400','BAIK : 0'].map((v,i)=><td key={i} style={td(false)}>{v}</td>)}</tr>
              <tr>{['2','ITCI-002','Meranti','7.0','52','44','48','1.3200','BAIK : 0'].map((v,i)=><td key={i} style={td(true)}>{v}</td>)}</tr>
              <tr><td colSpan={7} style={totSt}>{content.label_total||'Total'}</td>
                <td style={totSt}>2.1600</td><td style={totSt}></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (tplKey === 'rekap_penjualan') {
    const totSt = {background:`#${style.total?.bg||'B8D4E8'}`,color:`#${style.total?.color||'000000'}`,
      fontWeight:700,fontSize:style.total?.size||10,padding:'3px 7px',border:'1px solid #ccc',fontFamily:bodyFont}
    const hds = [content.col_no||'No.',content.col_tgl||'Tanggal',content.col_skshhk||'No. SKSHHK',
      content.col_dkb||'No. DKB',content.col_pembeli||'Pembeli',content.col_kelompok||'Kelompok',
      content.col_batang||'Batang',content.col_vol||'Volume (m³)']
    return (
      <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)'}}>
        <div style={{background:hdrBg,color:hdrClr,padding:'6px 10px',fontWeight:700,fontSize:12,fontFamily:bodyFont}}>
          {content.judul||'REKAP PENJUALAN KAYU BULAT'}
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',width:'100%'}}>
            <thead><tr>{hds.map((h,i)=><th key={i} style={thSt}>{h}</th>)}</tr></thead>
            <tbody>
              <tr>{['1','01/04/2026','SK-001','DKB-001','PT. ABC','Meranti','2','1.84'].map((v,i)=><td key={i} style={td(false)}>{v}</td>)}</tr>
              <tr>{['2','02/04/2026','SK-002','DKB-002','PT. XYZ','RC','1','0.72'].map((v,i)=><td key={i} style={td(true)}>{v}</td>)}</tr>
              <tr><td colSpan={6} style={{...totSt,textAlign:'center'}}>GRAND TOTAL</td>
                <td style={totSt}>3</td><td style={totSt}>2.5600</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  // Word templates (BAP BASTK, BAP BAPB, Rekap SKSHHK)
  const cols = tplKey==='rekap_skshhk'
    ? [content.col_no||'No.',content.col_barcode||'Barcode',content.col_jenis||'Jenis',
       content.col_panjang||'Panjang',content.col_dp||'Dp',content.col_du||'Du',
       content.col_dr||'Dr',content.col_vol||'Volume',content.col_ket||'Ket.']
    : [content.col_no||'No.',content.col_barcode||'Barcode/ID',content.col_jenis||'Jenis',
       content.col_panjang||'P (m)',content.col_dp||'Dp',content.col_du||'Du',
       content.col_dr||'Dr',content.col_vol||'V (m³)',content.col_ket||'Ket.']
  const sampleRows = [
    ['1','ITCI-001','Meranti','6.0','45','38','41','0.8400','BAIK'],
    ['2','ITCI-002','RC','7.0','52','44','48','1.3200','BAIK'],
  ]
  return (
    <div className="rounded border overflow-hidden text-xs" style={{borderColor:'var(--c-border)',fontFamily:bodyFont}}>
      <div style={{background:hdrBg,color:hdrClr,padding:'8px 12px',fontWeight:700,fontSize:style.header_size||12}}>
        {content.judul||'BERITA ACARA'}
      </div>
      {content.sub_judul && (
        <div style={{background:'#f8fafc',padding:'4px 12px',fontSize:9,color:'#555'}}>
          {content.sub_judul}
        </div>
      )}
      {content.intro && (
        <div style={{padding:'6px 12px 2px',fontSize:bodySz,color:'#333'}}>
          {content.intro}
        </div>
      )}
      {(content.pihak1_sebut||content.pihak2_sebut) && (
        <div style={{padding:'2px 12px 4px 24px',fontSize:bodySz}}>
          <div>1. <strong>{content.pihak1_sebut||'Pihak Pertama'}</strong>: [Nama & Jabatan]</div>
          <div>2. <strong>{content.pihak2_sebut||'Pihak Kedua'}</strong>: [Nama & Jabatan]</div>
        </div>
      )}
      <div style={{padding:'4px 12px',overflowX:'auto'}}>
        <table style={{borderCollapse:'collapse',width:'100%'}}>
          <thead><tr>{cols.map((c,i)=><th key={i} style={thSt}>{c}</th>)}</tr></thead>
          <tbody>
            {sampleRows.map((r,ri)=>(
              <tr key={ri}>{r.map((v,ci)=><td key={ci} style={td(ri%2===1)}>{v}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {content.penutup && (
        <div style={{padding:'4px 12px 8px',fontSize:bodySz,color:'#555',fontStyle:'italic'}}>
          {content.penutup}
        </div>
      )}
    </div>
  )
}

// ── Komponen utama ────────────────────────────────────────────
function TabTemplateStyle() {
  const confirmDialog = useConfirm()
  const [selected, setSelected]   = useState('lampiran_bapb')
  const [editorTab, setEditorTab] = useState('konten')
  const [content, setContent]     = useState({})
  const [style, setStyle]         = useState({})
  const [loading, setLoading]     = useState(true)
  const [saving, setSaving]       = useState(false)
  const [saved, setSaved]         = useState(null)
  const [activeRow, setActiveRow] = useState(null)
  const [openGrp, setOpenGrp]     = useState({})

  const tplMeta   = TPL_LIST.find(t => t.key === selected)
  const fields    = TPL_CONTENT_FIELDS[selected] || []
  const styleRows = TPL_STYLE_ROWS[selected] || []
  const cols      = TPL_COLS[selected] || []
  const dflt      = TPL_DEFAULT_STYLE[selected] || {}

  const load = async () => {
    setLoading(true); setSaved(null)
    try {
      const [rc, rs] = await Promise.all([
        api.get(`/template/content/${selected}`).catch(() => ({ data: {} })),
        api.get(`/template/style/${selected}`).catch(() => ({ data: {} })),
      ])
      setContent(rc.data || {})
      // deep merge style dengan default
      const merged = { ...dflt }
      for (const k of Object.keys(dflt)) {
        if (typeof dflt[k] === 'object' && dflt[k] !== null && !Array.isArray(dflt[k]))
          merged[k] = { ...dflt[k], ...(rs.data?.[k] || {}) }
        else
          merged[k] = rs.data?.[k] ?? dflt[k]
      }
      setStyle(merged)
      setActiveRow(styleRows[0]?.key || null)
      const grps = [...new Set(fields.map(f => f.group))]
      setOpenGrp(Object.fromEntries(grps.map(g => [g, true])))
    } catch {
      setContent({}); setStyle({ ...dflt })
    }
    setLoading(false)
  }

  useEffect(() => { load() }, [selected])

  const setRowProp = (rk, prop, val) =>
    setStyle(s => ({ ...s, [rk]: { ...s[rk], [prop]: val } }))
  const setColW = (c, v) =>
    setStyle(s => ({ ...s, col_widths: { ...(s.col_widths || {}), [c]: Number(v) || 0 } }))
  const setField = (k, v) => setContent(s => ({ ...s, [k]: v }))

  const saveContent = async () => {
    setSaving(true)
    try {
      await api.put(`/template/content/${selected}`, content)
      setSaved('konten'); setTimeout(() => setSaved(null), 3000)
    } catch {}
    finally { setSaving(false) }
  }
  const saveStyle = async () => {
    setSaving(true)
    try {
      await api.put(`/template/style/${selected}`, style)
      setSaved('style'); setTimeout(() => setSaved(null), 3000)
    } catch {}
    finally { setSaving(false) }
  }

  const groups = [...new Set(fields.map(f => f.group))]
  const curRow = style[activeRow] || {}

  return (
    <div className="space-y-4">

      {/* Template selector */}
      <div className="card p-3">
        <div className="text-xs font-semibold mb-2" style={{ color:'var(--c-text2)' }}>PILIH TEMPLATE</div>
        <div className="flex flex-wrap gap-2">
          {TPL_LIST.map(t => (
            <button key={t.key} onClick={() => setSelected(t.key)}
              className="btn btn-sm flex items-center gap-1.5"
              style={{
                background: selected === t.key ? 'var(--c-accent)' : 'var(--c-surface2)',
                color:      selected === t.key ? '#fff' : 'var(--c-text)',
                fontWeight: selected === t.key ? 600 : 400,
                border:     `1px solid ${selected === t.key ? 'transparent' : 'var(--c-border)'}`,
              }}>
              {t.label}
              <span className="text-xs rounded px-1" style={{ background:'rgba(255,255,255,.15)', fontSize:10 }}>
                .{t.tipe}
              </span>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="card p-8 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat...</div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns:'360px 1fr' }}>

          {/* ── Panel kiri ── */}
          <div className="space-y-3">

            {/* Tab konten / style */}
            <div className="flex gap-1 p-1 rounded-lg" style={{ background:'var(--c-surface2)' }}>
              {[{ id:'konten', label:'📝  Konten & Teks' }, { id:'style', label:'🎨  Style & Tampilan' }].map(t => (
                <button key={t.id} onClick={() => setEditorTab(t.id)}
                  className="flex-1 px-3 py-1.5 rounded text-xs font-medium transition-colors"
                  style={{
                    background: editorTab === t.id ? 'var(--c-accent)' : 'transparent',
                    color:      editorTab === t.id ? '#fff' : 'var(--c-text2)',
                  }}>{t.label}</button>
              ))}
            </div>

            {/* ── Tab Konten ── */}
            {editorTab === 'konten' && (
              <>
                {groups.map(grp => {
                  const grpFields = fields.filter(f => f.group === grp)
                  const isOpen = openGrp[grp] !== false
                  return (
                    <div key={grp} className="card overflow-hidden">
                      <button
                        className="w-full flex items-center justify-between px-4 py-2.5"
                        onClick={() => setOpenGrp(s => ({ ...s, [grp]: !isOpen }))}
                        style={{ background:'var(--c-surface2)' }}>
                        <span className="text-xs font-semibold">{grp}</span>
                        {isOpen ? <ChevronDown size={12}/> : <ChevronRight size={12}/>}
                      </button>
                      {isOpen && (
                        <div className="p-3 space-y-2.5">
                          {grpFields.map(f => (
                            <div key={f.key}>
                              <label className="label text-xs mb-1">{f.label}</label>
                              {f.multi
                                ? <textarea rows={2} value={content[f.key] || ''}
                                    onChange={e => setField(f.key, e.target.value)}
                                    className="input w-full text-xs" style={{ resize:'vertical', fontSize:11 }}/>
                                : <input value={content[f.key] || ''}
                                    onChange={e => setField(f.key, e.target.value)}
                                    className="input input-sm w-full"/>
                              }
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}

                <button onClick={saveContent} disabled={saving}
                  className="btn btn-primary w-full flex items-center justify-center gap-2">
                  {saving ? <RefreshCw size={13} className="animate-spin"/> : <Save size={13}/>}
                  {saved === 'konten' ? '✓ Tersimpan!' : 'Simpan Konten'}
                </button>
                {tplMeta?.tipe === 'docx' && (
                  <p className="text-xs text-center" style={{ color:'var(--c-text2)' }}>
                    Untuk template Word yang diupload, tambahkan <code>{'{{judul}}'}</code>,&nbsp;
                    <code>{'{{intro}}'}</code>, <code>{'{{col_no}}'}</code> dll. di file .docx agar mengikuti editor ini.
                  </p>
                )}
              </>
            )}

            {/* ── Tab Style ── */}
            {editorTab === 'style' && (
              <>
                {/* Font global */}
                <div className="card p-4 space-y-3">
                  <div className="text-xs font-semibold" style={{ color:'var(--c-text2)' }}>FONT & UKURAN</div>
                  <div>
                    <label className="label text-xs">Jenis Font</label>
                    <select value={style.font || 'Calibri'}
                      onChange={e => setStyle(s => ({ ...s, font: e.target.value }))}
                      className="input input-sm w-full">
                      {FONT_OPTIONS.map(f => <option key={f}>{f}</option>)}
                    </select>
                  </div>
                  {'body_size' in dflt && (
                    <div className="flex gap-3">
                      <div>
                        <label className="label text-xs">Ukuran Body</label>
                        <input type="number" min={8} max={16} value={style.body_size || 10}
                          onChange={e => setStyle(s => ({ ...s, body_size: Number(e.target.value) }))}
                          className="input input-sm" style={{ width:64 }}/>
                      </div>
                      <div>
                        <label className="label text-xs">Ukuran Heading</label>
                        <input type="number" min={10} max={20} value={style.header_size || 12}
                          onChange={e => setStyle(s => ({ ...s, header_size: Number(e.target.value) }))}
                          className="input input-sm" style={{ width:64 }}/>
                      </div>
                    </div>
                  )}
                  {'accent_color' in dflt && (
                    <div>
                      <label className="label text-xs">Warna Header / Aksen</label>
                      <ColorSwatch value={style.accent_color || '1F3864'}
                        onChange={v => setStyle(s => ({ ...s, accent_color: v }))}/>
                    </div>
                  )}
                </div>

                {/* Row style selector */}
                <div className="card p-4">
                  <div className="text-xs font-semibold mb-3" style={{ color:'var(--c-text2)' }}>WARNA BARIS</div>
                  <div className="space-y-1 mb-4">
                    {styleRows.map(r => (
                      <button key={r.key} onClick={() => setActiveRow(r.key)}
                        className="w-full text-left px-3 py-2 rounded text-xs flex items-center justify-between gap-2"
                        style={{
                          background: activeRow === r.key ? 'var(--c-accent)' : 'var(--c-surface2)',
                          color:      activeRow === r.key ? '#fff' : 'var(--c-text)',
                        }}>
                        <div>
                          <div className="font-medium">{r.label}</div>
                          <div style={{ opacity:.65, fontSize:10 }}>{r.desc}</div>
                        </div>
                        <span className="rounded px-2 py-0.5 text-xs font-bold flex-shrink-0 border"
                          style={{ background:`#${style[r.key]?.bg||'FFF'}`, color:`#${style[r.key]?.color||'000'}`, borderColor:'#ccc' }}>
                          Aa
                        </span>
                      </button>
                    ))}
                  </div>

                  {activeRow && (
                    <div className="space-y-3 pt-3" style={{ borderTop:'1px solid var(--c-border)' }}>
                      <div className="text-xs font-semibold" style={{ color:'var(--c-accent)' }}>
                        ✏ {styleRows.find(r => r.key === activeRow)?.label}
                      </div>
                      <div>
                        <label className="label text-xs">Warna Background</label>
                        <ColorSwatch value={curRow.bg || 'FFFFFF'}
                          onChange={v => setRowProp(activeRow, 'bg', v)}/>
                      </div>
                      <div>
                        <label className="label text-xs">Warna Teks</label>
                        <ColorSwatch value={curRow.color || '000000'}
                          onChange={v => setRowProp(activeRow, 'color', v)}/>
                      </div>
                      <div className="flex items-end gap-4">
                        <div className="flex-1">
                          <label className="label text-xs">Ukuran Font - {curRow.size || 9}pt</label>
                          <input type="range" min={7} max={14} step={0.5}
                            value={curRow.size || 9}
                            onChange={e => setRowProp(activeRow, 'size', Number(e.target.value))}
                            className="w-full"/>
                        </div>
                        <div>
                          <label className="label text-xs">Tebal</label>
                          <button onClick={() => setRowProp(activeRow, 'bold', !curRow.bold)}
                            className="btn btn-sm px-3 font-bold"
                            style={{
                              background: curRow.bold ? 'var(--c-accent)' : 'var(--c-surface2)',
                              color:      curRow.bold ? '#fff' : 'var(--c-text)',
                            }}>B</button>
                        </div>
                      </div>
                      {'height' in (curRow) && (
                        <div>
                          <label className="label text-xs">Tinggi Baris (pt)</label>
                          <input type="number" min={10} max={40} value={curRow.height || 13}
                            onChange={e => setRowProp(activeRow, 'height', Number(e.target.value))}
                            className="input input-sm" style={{ width:72 }}/>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Lebar kolom hanya untuk xlsx */}
                {cols.length > 0 && (
                  <div className="card p-4">
                    <div className="text-xs font-semibold mb-3" style={{ color:'var(--c-text2)' }}>LEBAR KOLOM</div>
                    <div className="space-y-1.5">
                      {cols.map(c => (
                        <div key={c.key} className="flex items-center gap-2">
                          <span className="font-mono text-xs w-5" style={{ color:'var(--c-text2)' }}>{c.key}</span>
                          <span className="text-xs flex-1" style={{ color:'var(--c-text)' }}>{c.label}</span>
                          <input type="number" min={3} max={60}
                            value={style.col_widths?.[c.key] ?? c.w}
                            onChange={e => setColW(c.key, e.target.value)}
                            className="input input-sm font-mono text-right" style={{ width:56, fontSize:12 }}/>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <button onClick={saveStyle} disabled={saving}
                    className="btn btn-primary flex-1 flex items-center justify-center gap-2">
                    {saving ? <RefreshCw size={13} className="animate-spin"/> : <Save size={13}/>}
                    {saved === 'style' ? '✓ Tersimpan!' : 'Simpan Style'}
                  </button>
                  <button onClick={async () => { if (await confirmDialog({ title: 'Reset Style', message: 'Reset style ke default?', confirmText: 'Ya, Reset', variant: 'warn' })) setStyle({...dflt}) }}
                    className="btn btn-secondary px-3" title="Reset ke default">
                    <RefreshCw size={13}/>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* ── Panel kanan: preview ── */}
          <div className="space-y-3">
            <div className="card p-4">
              <div className="text-xs font-semibold mb-3 flex items-center gap-2" style={{ color:'var(--c-text2)' }}>
                PREVIEW LANGSUNG
                <span style={{ opacity:.55, fontSize:10 }}>diperbarui otomatis saat mengedit</span>
              </div>
              <TplPreview tplKey={selected} style={style} content={content}/>
            </div>

            <div className="card p-3 text-xs space-y-1" style={{ color:'var(--c-text2)' }}>
              <div className="font-semibold mb-1">CARA KERJA</div>
              {tplMeta?.tipe === 'xlsx' ? (
                <>
                  <div>• Konten &amp; style langsung diterapkan saat cetak/download Excel</div>
                  <div>• Tidak perlu upload file - semua dikontrol dari editor ini</div>
                </>
              ) : (
                <>
                  <div>• Konten teks dimasukkan ke dokumen Word saat generate &amp; cetak</div>
                  <div>• Pada template yang diupload, gunakan <code>{'{{judul}}'}</code> dll. agar mengikuti editor</div>
                  <div>• Style digunakan saat generate template baru</div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}


function TabTemplateConfig() {
  const [grouped, setGrouped]   = useState({})
  const [flat, setFlat]         = useState([])
  const [values, setValues]     = useState({})
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [openGroups, setOpenGroups] = useState({})
  const [saved, setSaved]       = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const {data} = await api.get('/template/config')
      setGrouped(data.grouped)
      setFlat(data.flat)
      const v = {}
      data.flat.forEach(r => { v[r.kunci] = r.nilai || '' })
      setValues(v)
      const og = {}
      Object.keys(data.grouped).forEach(g => { og[g] = true })
      setOpenGroups(og)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.put('/template/config', values)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {} finally { setSaving(false) }
  }

  const toggleGroup = (g) => setOpenGroups(o => ({...o, [g]: !o[g]}))

  const grupColor = {
    'Perusahaan':    'var(--c-accent)',
    'Penandatangan': '#7c3aed',
    'Format':        '#d97706',
    'Template Email':'#0891b2',
  }

  // Tampilkan hanya grup non-email di tab ini
  const visibleGrouped = Object.fromEntries(
    Object.entries(grouped).filter(([g]) => g !== 'Template Email')
  )

  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat konfigurasi…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid var(--c-accent)' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Konfigurasi ini digunakan oleh sistem saat generate laporan (LMKB, BAP, Rekap).
          Perubahan akan langsung berlaku pada laporan yang di-generate berikutnya.
          Template email dikelola di tab <strong>Template Email</strong>.
        </p>
      </div>

      {Object.entries(visibleGrouped).map(([grup, items]) => (
        <div key={grup} className="card overflow-hidden">
          <button
            onClick={() => toggleGroup(grup)}
            className="w-full flex items-center justify-between px-4 py-3"
            style={{ background:'var(--c-surface2)', borderBottom: openGroups[grup] ? '1px solid var(--c-border)' : 'none' }}>
            <span className="font-semibold text-sm flex items-center gap-2">
              <span style={{
                display:'inline-block', width:3, height:14, borderRadius:2,
                background: grupColor[grup] || 'var(--c-accent)',
              }}/>
              {grup}
              <span className="text-xs font-normal" style={{ color:'var(--c-text2)' }}>
                ({items.length} item)
              </span>
            </span>
            {openGroups[grup]
              ? <ChevronDown size={14} style={{ color:'var(--c-text2)' }}/>
              : <ChevronRight size={14} style={{ color:'var(--c-text2)' }}/>
            }
          </button>

          {openGroups[grup] && (
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              {items.map(item => (
                <div key={item.kunci} className={item.tipe === 'textarea' ? 'md:col-span-2' : ''}>
                  <label className="label">{item.label}</label>
                  {item.tipe === 'textarea' ? (
                    <textarea
                      rows={3}
                      className="input resize-none"
                      value={values[item.kunci] || ''}
                      onChange={e => setValues(v => ({...v, [item.kunci]: e.target.value}))}
                      placeholder={`Masukkan ${item.label.toLowerCase()}…`}
                    />
                  ) : (
                    <input
                      className="input"
                      value={values[item.kunci] || ''}
                      onChange={e => setValues(v => ({...v, [item.kunci]: e.target.value}))}
                      placeholder={`Masukkan ${item.label.toLowerCase()}…`}
                    />
                  )}
                  <p className="text-xs mt-0.5 font-mono" style={{ color:'var(--c-text2)', opacity:0.6 }}>{item.kunci}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}

      <div className="flex items-center justify-between pt-2">
        {saved && (
          <span className="flex items-center gap-1.5 text-sm" style={{ color:'var(--c-success)' }}>
            <CheckCircle size={14}/> Konfigurasi berhasil disimpan
          </span>
        )}
        {!saved && <span/>}
        <button
          onClick={handleSave}
          disabled={saving}
          className="btn btn-primary flex items-center gap-2">
          {saving
            ? <><RefreshCw size={14} className="animate-spin"/> Menyimpan…</>
            : <><Save size={14}/> Simpan Konfigurasi</>
          }
        </button>
      </div>
    </div>
  )
}

// ── KONFIGURASI EMAIL (SMTP) ─────────────────────────────
function TabEmailConfig() {
  const EMPTY = {
    smtp_host:'', smtp_port:'587', smtp_user:'', smtp_pass:'',
    from_name:'PUHH ITCI', from_email:'', use_tls:true, aktif:true, keterangan:''
  }
  const [form, setForm]     = useState(EMPTY)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [testing, setTesting] = useState(false)
  const [testEmail, setTestEmail] = useState('')
  const [saved, setSaved]     = useState(false)
  const [testMsg, setTestMsg] = useState(null)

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

  const F = ({label, kids, span2=false}) => (
    <div className={span2 ? 'md:col-span-2':''}>
      <label className="label">{label}</label>
      {kids}
    </div>
  )

  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid #0891b2' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Konfigurasi server SMTP untuk pengiriman email laporan (LMKB, BAP, Rekap Penjualan).
          Password tidak ditampilkan - kosongkan jika tidak ingin mengubah password.
        </p>
      </div>

      <div className="card p-4">
        <h4 className="font-semibold text-sm mb-4 flex items-center gap-2" style={{ color:'#0891b2' }}>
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
              placeholder="PUHH ITCI"/>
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
        <h4 className="font-semibold text-sm mb-3 flex items-center gap-2" style={{ color:'#0891b2' }}>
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
            <div className="mt-1" style={{ color:'#d97706' }}>Aktifkan App Password di Google Account</div>
          </div>
          <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
            <div className="font-semibold mb-1">Outlook / Office 365</div>
            <div>Host: smtp.office365.com</div>
            <div>Port: 587 (TLS)</div>
            <div className="mt-1" style={{ color:'#d97706' }}>Gunakan email & password Office 365</div>
          </div>
          <div className="card p-3" style={{ background:'var(--c-surface2)' }}>
            <div className="font-semibold mb-1">Server Custom</div>
            <div>Host: mail.domain.com</div>
            <div>Port: 465 (SSL) atau 587 (TLS)</div>
            <div className="mt-1" style={{ color:'#d97706' }}>Tanyakan ke IT/hosting provider</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── TEMPLATE EMAIL (body/subject per jenis laporan) ──────
const JENIS_EMAIL_INFO = {
  lmkb:         { label:'LMKB', color:'#15803d', vars:'{bulan} {tahun} {tpk}' },
  bap:          { label:'BAP',  color:'#1d4ed8', vars:'{nomor} {tanggal} {pembeli} {jumlah_batang}' },
  rekap:        { label:'Rekap Penjualan', color:'#854d0e', vars:'{tgl_dari} {tgl_ke} {pembeli}' },
  rekap_skshhk: { label:'Rekap SKSHHK', color:'#7c3aed', vars:'{no_skshhk} {pembeli} {total_vol}' },
}

function TabEmailTemplate() {
  const [grouped, setGrouped] = useState({})
  const [values, setValues]   = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving]   = useState(false)
  const [saved, setSaved]     = useState(false)
  const [preview, setPreview] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      const {data} = await api.get('/template/config')
      const emailItems = data.grouped['Template Email'] || []
      setGrouped({'Template Email': emailItems})
      const v = {}
      emailItems.forEach(r => { v[r.kunci] = r.nilai || '' })
      setValues(v)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.put('/template/config', values)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch {} finally { setSaving(false) }
  }

  const jenisGroups = {
    lmkb:         ['email_subj_lmkb', 'email_body_lmkb'],
    bap:          ['email_subj_bap', 'email_body_bap'],
    rekap:        ['email_subj_rekap', 'email_body_rekap'],
    rekap_skshhk: ['email_subj_rekap_skshhk', 'email_body_rekap_skshhk'],
    footer:       ['email_footer'],
  }

  const allItems = grouped['Template Email'] || []
  const byKey = {}
  allItems.forEach(r => { byKey[r.kunci] = r })

  if (loading) return <div className="py-10 text-center text-sm" style={{ color:'var(--c-text2)' }}>Memuat template email…</div>

  return (
    <div className="space-y-4">
      <div className="card p-4" style={{ borderLeft:'3px solid #0891b2' }}>
        <p className="text-xs" style={{ color:'var(--c-text2)' }}>
          Atur subject dan body email untuk setiap jenis laporan yang dikirim.
          Variabel dalam kurung kurawal <code className="px-1 rounded" style={{ background:'var(--c-surface2)' }}>{'{ }'}</code> akan diganti otomatis oleh sistem saat email dikirim.
        </p>
      </div>

      {/* Per-jenis laporan */}
      {Object.entries(jenisGroups).filter(([jn]) => jn !== 'footer').map(([jenis, keys]) => {
        const info = JENIS_EMAIL_INFO[jenis]
        if (!info) return null
        return (
          <div key={jenis} className="card overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between"
              style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>
              <span className="font-semibold text-sm flex items-center gap-2">
                <span style={{ display:'inline-block', width:10, height:10, borderRadius:'50%', background: info.color }}/>
                {info.label}
              </span>
              <span className="text-xs font-mono" style={{ color:'var(--c-text2)' }}>
                Variabel: <span style={{ color: info.color }}>{info.vars}</span>
              </span>
            </div>
            <div className="p-4 space-y-3">
              {keys.map(kunci => {
                const item = byKey[kunci]
                if (!item) return null
                return (
                  <div key={kunci}>
                    <label className="label">{item.label}</label>
                    {item.tipe === 'textarea' ? (
                      <textarea rows={4} className="input resize-y font-mono text-xs"
                        value={values[kunci] || ''}
                        onChange={e => setValues(v => ({...v, [kunci]: e.target.value}))}/>
                    ) : (
                      <input className="input font-mono text-xs"
                        value={values[kunci] || ''}
                        onChange={e => setValues(v => ({...v, [kunci]: e.target.value}))}/>
                    )}
                  </div>
                )
              })}
            </div>
            {/* Preview button untuk body */}
            {values[keys[1]] && (
              <div className="px-4 pb-3 flex gap-2">
                <button onClick={() => setPreview({ label: info.label, html: values[keys[1]] })}
                  className="btn btn-secondary btn-sm text-xs">
                  Preview Body Email
                </button>
              </div>
            )}
          </div>
        )
      })}

      {/* Footer email */}
      {byKey['email_footer'] && (
        <div className="card overflow-hidden">
          <div className="px-4 py-3 font-semibold text-sm"
            style={{ background:'var(--c-surface2)', borderBottom:'1px solid var(--c-border)' }}>
            Footer Email (berlaku untuk semua jenis)
          </div>
          <div className="p-4">
            <textarea rows={3} className="input resize-y font-mono text-xs w-full"
              value={values['email_footer'] || ''}
              onChange={e => setValues(v => ({...v, email_footer: e.target.value}))}/>
          </div>
        </div>
      )}

      {/* Save */}
      <div className="flex items-center justify-between pt-2">
        {saved
          ? <span className="flex items-center gap-1.5 text-sm" style={{ color:'var(--c-success)' }}><CheckCircle size={14}/>Template berhasil disimpan</span>
          : <span/>
        }
        <button onClick={handleSave} disabled={saving} className="btn btn-primary flex items-center gap-2">
          {saving ? <><RefreshCw size={14} className="animate-spin"/>Menyimpan…</> : <><Save size={14}/>Simpan Semua Template</>}
        </button>
      </div>

      {/* Preview Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background:'rgba(0,0,0,0.5)' }}
          onClick={() => setPreview(null)}>
          <div className="card p-6 max-w-lg w-full mx-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold">Preview - {preview.label}</h3>
              <button onClick={() => setPreview(null)} className="text-xs" style={{ color:'var(--c-text2)' }}>✕ Tutup</button>
            </div>
            <div className="p-3 rounded text-sm" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}
              dangerouslySetInnerHTML={{ __html: preview.html }}/>
            <p className="text-xs mt-3" style={{ color:'var(--c-text2)' }}>
              Variabel {'{ }'} akan diganti dengan nilai aktual saat email dikirim.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

// ── FormCard helper ──────────────────────────────────────
function FormCard({ title, children, onClose }) {
  return (
    <div className="card p-4" style={{ border:'2px solid var(--c-accent2)' }}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display font-bold text-sm" style={{ color:'var(--c-accent)' }}>{title}</h3>
        <button onClick={onClose} className="text-xs" style={{ color:'var(--c-text2)' }}>Batal ✕</button>
      </div>
      {children}
    </div>
  )
}

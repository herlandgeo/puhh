/**
 * Master Rencana Operasional per blok/petak.
 */
import { useState, useEffect, type ChangeEvent } from 'react'
import { Plus, Edit2, Trash2, Download, Upload, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { tahunOptions } from '../../utils/tahun'
import { fmtInt } from '../../utils/fmt'
import { FormCard, fmtV } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'

const BLN_OP = ['-', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const ANAK_OPT = ['', 'A', 'B', 'C', 'D', 'E']
export function TabRencanaOp() {
  const { can } = useAuth()
  const canEdit = can('master_data')
  const confirmDialog = useConfirm()
  const now = new Date()
  const [tahun, setTahun] = useState(now.getFullYear())
  const [rows, setRows]   = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [bd, setBd]       = useState<{ blok: string[]; petak_by_blok: Record<string, string[]> }>({ blok: [], petak_by_blok: {} })
  const [form, setForm]   = useState<Rec | null>(null)

  const [unggah, setUnggah] = useState(false)
  const [kontraktorList, setKontraktorList] = useState<Rec[]>([])

  useEffect(() => {
    api.get('/master/kontraktor')
      .then(({ data }) => setKontraktorList(Array.isArray(data) ? data : (data?.data || [])))
      .catch(() => setKontraktorList([]))
  }, [])

  const unduhTemplate = async () => {
    try {
      const res = await api.get('/master/rencana-operasional/template', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = 'PUHH_Template_Rencana_Operasional.xlsx'; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const ekspor = async () => {
    try {
      const res = await api.get('/master/rencana-operasional/export', { params: { tahun }, responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `PUHH_Rencana_Operasional_${tahun}.xlsx`; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengekspor') }
  }

  const pilihBerkas = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''            // supaya berkas sama bisa dipilih lagi
    if (!file) return
    setUnggah(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const { data } = await api.post('/master/rencana-operasional/upload', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } })
      const pesan = `${data.baru} baris baru · ${data.diperbarui} diperbarui`
        + (data.dilewati ? ` · ${data.dilewati} dilewati` : '')
      toast.success(pesan, { duration: 5000 })
      if (data.galat?.length) toast.error(data.galat.join(', '), { duration: 8000 })
      load()
    } catch (e2) {
      toast.error(e2.response?.data?.error || 'Gagal mengunggah')
    } finally { setUnggah(false) }
  }

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get('/master/rencana-operasional', { params: { tahun } }); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  useEffect(() => { api.get('/master/lhc-petak').then(r => setBd(r.data)).catch(() => {}) }, [])

  const blank = () => ({ tahun, kode_blok: '', petak_base: '', anak: '',
    bulan_penebangan: '', bulan_pengukuran: '', bulan_lhp: '',
    luas_ha: '', pohon: '', volume_m3: '', kode_kontraktor: '', keterangan: '' })

  const openEdit = (r: Rec) => {
    // pisah anak petak (huruf terakhir A-E) dari petak base
    const m = /^(.*?)([A-E])$/.exec(r.petak || '')
    const base = m && bd.petak_by_blok[r.kode_blok]?.includes(m[1]) ? m[1] : r.petak
    const anak = (m && base !== r.petak) ? m[2] : ''
    setForm({ id: r.id, tahun: r.tahun, kode_blok: r.kode_blok, petak_base: base, anak,
      bulan_penebangan: r.bulan_penebangan || '', bulan_pengukuran: r.bulan_pengukuran || '',
      bulan_lhp: r.bulan_lhp || '', luas_ha: r.luas_ha ?? '', pohon: r.pohon ?? '',
      volume_m3: r.volume_m3 ?? '', kode_kontraktor: r.kode_kontraktor || '',
      keterangan: r.keterangan || '' })
  }

  const save = async () => {
    const f = form
    if (!f) return
    if (!f.kode_blok || !f.petak_base) return toast.error('Blok & Petak wajib')
    const petak = (f.petak_base + (f.anak || '')).trim()
    const body = { tahun: f.tahun, kode_blok: f.kode_blok, petak,
      bulan_penebangan: f.bulan_penebangan || null, bulan_pengukuran: f.bulan_pengukuran || null,
      bulan_lhp: f.bulan_lhp || null, luas_ha: f.luas_ha, pohon: f.pohon, volume_m3: f.volume_m3,
      kode_kontraktor: f.kode_kontraktor || null,
      keterangan: f.keterangan }
    try {
      if (f.id) await api.put(`/master/rencana-operasional/${f.id}`, body)
      else      await api.post('/master/rencana-operasional', body)
      toast.success('Rencana tersimpan'); setForm(null); load()
    } catch (e) { tampilGalat(e, 'Gagal simpan') }
  }

  const hapus = async (r: Rec) => {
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
          {tahunOptions().map(y => <option key={y}>{y}</option>)}
        </select>
        <button className="btn btn-secondary btn-sm" onClick={unduhTemplate}
          title="Unduh template Excel untuk diisi lalu diunggah">
          <Download size={13} /> Template
        </button>
        <button className="btn btn-secondary btn-sm" onClick={ekspor}
          title="Ekspor rencana tahun ini ke Excel (bisa diedit lalu diunggah lagi)">
          <Download size={13} /> Ekspor
        </button>
        {canEdit && (
          <label className="btn btn-secondary btn-sm" style={{ cursor: unggah ? 'wait' : 'pointer' }}
            title="Unggah Excel; baris dengan Tahun + Blok + Petak yang sama akan diperbarui">
            {unggah ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
            {unggah ? 'Mengunggah…' : 'Unggah'}
            <input type="file" accept=".xlsx" hidden disabled={unggah} onChange={pilihBerkas} />
          </label>
        )}
        {canEdit && <button className="btn btn-primary btn-sm" onClick={() => setForm(blank())}><Plus size={13} /> Tambah</button>}
      </div>

      {form && (
        <FormCard title={form.id ? 'Edit Rencana' : 'Tambah Rencana'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div><label style={lbl}>Tahun *</label>
              <input type="number" className="input" value={form.tahun} onChange={e => setForm(f => ({ ...f, tahun: +e.target.value }))} /></div>
            <div className="md:col-span-2"><label style={lbl}>Blok *</label>
              <select className="input" value={form.kode_blok} onChange={e => setForm(f => ({ ...f, kode_blok: e.target.value, petak_base: '' }))}>
                <option value="">— Pilih blok (LHC) —</option>
                {bd.blok.map(b => <option key={b} value={b}>{b}</option>)}
              </select></div>
            <div><label style={lbl}>Petak *</label>
              <select className="input" value={form.petak_base} onChange={e => setForm(f => ({ ...f, petak_base: e.target.value }))} disabled={!form.kode_blok}>
                <option value="">— Pilih petak —</option>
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
            <div className="md:col-span-2"><label style={lbl}>Kontraktor</label>
              <select className="input" value={form.kode_kontraktor}
                onChange={e => setForm(f => ({ ...f, kode_kontraktor: e.target.value }))}>
                <option value="">— Pilih kontraktor —</option>
                {kontraktorList.filter(k => k.status !== 'Nonaktif').map(k => (
                  <option key={k.kode_kontraktor} value={k.kode_kontraktor}>{k.nama_kontraktor}</option>
                ))}
              </select></div>
            <div className="md:col-span-2"><label style={lbl}>Keterangan</label>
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
        <TabelAtribut
          judul="Rencana operasional" kunciBaris="id"
          kolom={[
    { kunci: 'tahun', label: 'Tahun', lebar: 60 },
    { kunci: 'kode_blok', label: 'Blok', lebar: 170 },
    { kunci: 'petak', label: 'Petak', lebar: 70 },
    { kunci: 'bulan_penebangan', label: 'Penebangan', lebar: 95, format: v => BLN_OP[v] || '' },
    { kunci: 'bulan_pengukuran', label: 'Pengukuran', lebar: 95, format: v => BLN_OP[v] || '' },
    { kunci: 'bulan_lhp', label: 'LHP', lebar: 90, format: v => BLN_OP[v] || '' },
    { kunci: 'luas_ha', label: 'Luas (Ha)', lebar: 85, num: true, nilai: r => r.luas_ha != null ? Number(r.luas_ha) : null, format: v => v != null ? fmtV(v) : '', jumlah: true, labelJumlah: 'Luas' },
    { kunci: 'pohon', label: 'Pohon', lebar: 75, num: true, nilai: r => r.pohon != null ? Number(r.pohon) : null, format: v => v != null ? fmtInt(v) : '', jumlah: true },
    { kunci: 'volume_m3', label: 'Vol (m³)', lebar: 90, num: true, nilai: r => r.volume_m3 != null ? Number(r.volume_m3) : null, format: v => v != null ? fmtV(v) : '', jumlah: true, labelJumlah: 'Vol' },
    { kunci: 'kontraktor', label: 'Kontraktor', lebar: 170, nilai: r => r.nama_kontraktor || r.kode_kontraktor || '' },
    { kunci: 'keterangan', label: 'Keterangan', lebar: 160 },
    canEdit && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>openEdit(r)} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>hapus(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
          baris={rows} memuat={loading} tinggi={tinggiVh(330)}
        />
      </div>
    </div>
  )
}

// ── Batas Petak (GeoJSON) untuk Monitoring Spasial ──────────────────

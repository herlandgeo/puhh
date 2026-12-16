/**
 * Master Tarif PSDH/DR.
 * - Per No. LHP (dipakai laporan): tarif satuan per spesies × sortimen sesuai dokumen LHP.
 * - Tarif Tahunan (acuan): jenis × sortimen × tahun, hanya untuk membantu mengisi tarif LHP.
 */
import { useState, useEffect, useRef, type ChangeEvent } from 'react'
import { Plus, Edit2, Trash2, RefreshCw, Download, Upload, Save, Info, Receipt, FileSpreadsheet } from 'lucide-react'
import toast from 'react-hot-toast'
import api, { tampilGalat } from '../../utils/api'
import TabelAtribut from '../../components/TabelAtribut'
import { useAuth } from '../../hooks/useAuth'
import { useConfirm } from '../../components/ConfirmModal'
import { FormCard, fmt } from './shared'
import type { Rec } from '../../types/data'
import { tinggiVh } from '../../utils/tinggi'
import Spinner, { Modal } from '../../components/Spinner'
import { fmtRp, fmtTgl, fmtVol } from '../../utils/fmt'
import { TabelTarifLhp, useRincianLhp, tarifBerubah, simpanTarifLhp, ModalUnggahTarif, urlLaporanPsdh } from '../laporan/TarifLhp'
import TombolPratinjau from '../../components/TombolPratinjau'
import { unduhBerkas } from '../../utils/preview'

const SORTIMEN_META = [
  ['KB',  'KB - Kayu Bulat Besar (≥30 cm)'],
  ['KBS', 'KBS - Kayu Bulat Sedang (20-29 cm)'],
  ['KBK', 'KBK - Kayu Bulat Kecil (≤19 cm)'],
]
const SORTIMEN_LBL: Record<string, string> = { KB:'KB (Besar)', KBS:'KBS (Sedang)', KBK:'KBK (Kecil)' }
export function TabTarif() {
  const [mode, setMode] = useState<'lhp' | 'tahunan'>('lhp')
  return (
    <div className="space-y-3">
      <div className="flex gap-1 p-1 rounded-xl w-fit" style={{ background:'var(--c-surface2)', border:'1px solid var(--c-border)' }}>
        {([['lhp', 'Per No. LHP'], ['tahunan', 'Tarif Tahunan (acuan)']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setMode(k)}
            className="px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
            style={{ background: mode===k?'var(--c-surface)':'transparent',
                     color: mode===k?'var(--c-accent)':'var(--c-text2)',
                     boxShadow: mode===k?'var(--shadow-sm)':'none' }}>{l}</button>
        ))}
      </div>
      {mode === 'lhp' ? <TarifPerLhp /> : <TarifTahunan />}
    </div>
  )
}

/** Daftar No. LHP + status tarifnya; klik untuk mengisi tarif satuan per spesies × sortimen. */
function TarifPerLhp() {
  const { hasRole } = useAuth()
  const [rows, setRows] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'' | 'belum' | 'lengkap'>('')
  const [buka, setBuka] = useState('')
  const [tahun, setTahun] = useState('')
  const [unggah, setUnggah] = useState(false)

  const load = async () => {
    setLoading(true)
    try { const { data } = await api.get<Rec[]>('/laporan/psdh/lhp-list'); setRows(data) }
    catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const diTahun = rows.filter(r => !tahun || String(new Date(r.tanggal_lhp).getFullYear()) === tahun)
  const tampil = diTahun.filter(r => !filter || (filter === 'lengkap' ? r.tarif_lengkap : !r.tarif_lengkap))
  const belum = diTahun.filter(r => !r.tarif_lengkap).length

  return (
    <div className="space-y-3">
      <div className="card p-3 text-xs flex items-start gap-2" style={{ background:'var(--c-surface2)', color:'var(--c-text2)' }}>
        <Info size={14} className="mt-0.5 shrink-0"/>
        <span>Harga satuan PSDH/DR <b>diisi per No. LHP</b> untuk tiap <b>spesies × sortimen</b>, sesuai dokumen LHP
          (bisa berbeda antar-LHP walau tahunnya sama). Laporan PSDH/DR hanya memakai tarif ini; LHP yang belum diisi
          estimasinya <b>kosong</b>. Klik dua kali baris atau tombol <Receipt size={11} className="inline"/> untuk mengisi.</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <label className="flex items-center gap-1 text-xs">Tahun LHP
          <select className="input w-auto text-xs py-1" value={tahun} onChange={e => setTahun(e.target.value)}>
            <option value="">Semua tahun</option>
            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        {([['', `Semua (${diTahun.length})`], ['belum', `Belum lengkap (${belum})`], ['lengkap', `Lengkap (${diTahun.length - belum})`]] as const).map(([k, l]) => (
          <button key={k} className={`btn btn-sm ${filter===k?'btn-primary':'btn-secondary'}`} onClick={() => setFilter(k)}>{l}</button>
        ))}
        <div className="ml-auto flex flex-wrap gap-2">
          {hasRole('operator') && (
            <button className="btn btn-primary btn-sm" onClick={() => setUnggah(true)} title="Isi tarif banyak LHP sekaligus lewat Excel">
              <Upload size={13}/> Unggah Excel
            </button>
          )}
          <TombolPratinjau judul="Pratinjau laporan & rekap PSDH/DR per LHP" target={() => urlLaporanPsdh({ tahun })} />
          <button className="btn btn-secondary btn-sm" onClick={() => unduhBerkas(urlLaporanPsdh({ tahun }))}
            title="Ekspor laporan & rekap PSDH/DR per LHP (Excel: rekap, rincian, per spesies)">
            <FileSpreadsheet size={13}/> Ekspor
          </button>
          <button className="btn btn-secondary btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading?'animate-spin':''}/> Muat ulang
          </button>
        </div>
      </div>
      <TabelAtribut
        judul="Tarif PSDH/DR per No. LHP" kunciBaris="no_lhp"
        kolom={[
          { kunci: 'no_lhp', label: 'No. LHP', lebar: 330, sorot: 'lhp' },
          { kunci: 'tanggal_lhp', label: 'Tanggal', lebar: 95, format: v => fmtTgl(v) },
          { kunci: 'batang', label: 'Batang', lebar: 70, num: true, jumlah: true },
          { kunci: 'volume_m3', label: 'Volume (m³)', lebar: 100, num: true, jumlah: true, format: v => fmtVol(v) },
          { kunci: 'tarif_terisi', label: 'Tarif', lebar: 110, render: r => (
            <span className={`badge ${r.tarif_lengkap ? 'badge-green' : r.tarif_terisi > 0 ? 'badge-amber' : 'badge-red'}`}>
              {r.tarif_lengkap ? 'Lengkap' : r.tarif_terisi > 0 ? `${r.tarif_terisi}/${r.tarif_grup} terisi` : 'Belum diisi'}
            </span>) },
          { kunci: 'estimasi_psdh', label: 'Est. PSDH (Rp)', lebar: 130, num: true, jumlah: true, format: v => fmtRp(v) },
          { kunci: 'estimasi_dr', label: 'Est. DR (Rp)', lebar: 130, num: true, jumlah: true, format: v => fmtRp(v) },
          { kunci: 'aksi', label: 'Tarif', lebar: 55, urut: false, salin: false, nilai: () => '',
            render: r => (<button onClick={e => { e.stopPropagation(); setBuka(r.no_lhp) }} className="ta-alat"
              title={hasRole('operator') ? 'Isi / ubah tarif' : 'Lihat tarif'}><Receipt size={12}/></button>) },
        ]}
        baris={tampil} memuat={loading} tinggi={tinggiVh(330)} onKlikGanda={r => setBuka(r.no_lhp)}
      />
      {unggah && <ModalUnggahTarif onClose={() => setUnggah(false)} onSaved={() => { setUnggah(false); load() }} />}
      {buka && <ModalTarifLhp noLhp={buka} lhpList={rows} onClose={() => setBuka('')}
        onSaved={() => { setBuka(''); load() }} />}
    </div>
  )
}

function ModalTarifLhp({ noLhp, lhpList, onClose, onSaved }: { noLhp: string; lhpList: Rec[]; onClose: () => void; onSaved: () => void }) {
  const { hasRole } = useAuth()
  const bisaEdit = hasRole('operator')
  const { detail, tarif, setTarif, awal, memuat } = useRincianLhp(noLhp)
  const [saving, setSaving] = useState(false)
  const berubah = tarifBerubah(awal, tarif)

  const simpan = async () => {
    if (!detail) return
    setSaving(true)
    try {
      const r = await simpanTarifLhp(noLhp, detail.rows, tarif)
      toast.success(`Tarif tersimpan: ${r.disimpan} baris${r.dihapus ? `, ${r.dihapus} dihapus` : ''}`)
      onSaved()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan tarif') }
    finally { setSaving(false) }
  }

  return (
    <Modal open title={<span>Tarif PSDH/DR · <span className="font-mono">{noLhp}</span></span>} onClose={onClose} width="max-w-6xl">
      <div className="space-y-3">
        {memuat && <div className="flex justify-center py-4"><Spinner/></div>}
        {detail && <TabelTarifLhp noLhp={noLhp} rows={detail.rows} tarif={tarif} setTarif={setTarif} bisaEdit={bisaEdit} lhpList={lhpList} />}
        <div className="flex justify-end gap-2 pt-1 border-t border-[var(--c-border)]">
          <button className="btn btn-secondary" onClick={onClose}>{bisaEdit ? 'Batal' : 'Tutup'}</button>
          {bisaEdit && (
            <button className="btn btn-primary" onClick={simpan} disabled={saving || !detail || !berubah}>
              {saving ? <><Spinner size={14}/> Menyimpan…</> : <><Save size={13}/> Simpan tarif</>}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Tarif tahunan jenis × sortimen × tahun: acuan untuk tombol "Isi kosong dari tarif tahunan". */
function TarifTahunan() {
  const { hasRole } = useAuth()
  const confirmDialog = useConfirm()
  const [rows, setRows]     = useState<Rec[]>([])
  const [jenisList, setJenis] = useState<Rec[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm]     = useState<Rec | null>(null)
  const [tahun, setTahun]   = useState('')
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/master/tarif-psdh', { params: tahun ? { tahun } : {} })
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tahun]) // eslint-disable-line react-hooks/exhaustive-deps -- fungsi muat hanya membaca nilai di daftar ini
  useEffect(() => { api.get('/master/jenis').then(r => setJenis(r.data)).catch(() => {}) }, [])

  const handleSave = async (d: Rec) => {
    if (!d.kode_jenis) return toast.error('Pilih jenis kayu')
    if (!d.tahun_berlaku) return toast.error('Isi tahun berlaku')
    try {
      await api.post('/master/tarif-psdh', d)
      toast.success('Tarif tersimpan')
      setForm(null); load()
    } catch (e) { tampilGalat(e, 'Gagal menyimpan') }
  }

  const handleDelete = async (r: Rec) => {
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
      a.href = url; a.download = `PUHH_Template_Tarif_PSDH_DR_${tahun || thisYear}.xlsx`
      a.click(); URL.revokeObjectURL(url)
    } catch { toast.error('Gagal mengunduh template') }
  }

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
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
      if (nErr) data.errors.slice(0, 3).forEach((x: Rec) => toast.error(`Baris ${x.row}: ${x.error}`))
      load()
    } catch (err) { tampilGalat(err, 'Gagal upload') }
    finally { setUploading(false) }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <label className="text-xs" style={{ color:'var(--c-text2)' }}>Tahun</label>
          <select className="input w-auto" value={tahun} onChange={e => setTahun(e.target.value)}>
            <option value="">Semua tahun</option>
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
        <span>Tarif tahunan per <b>jenis × sortimen × tahun</b> hanya <b>acuan</b>: laporan PSDH/DR memakai tarif <b>Per No. LHP</b>.
          Saat mengisi tarif LHP, tombol <b>Isi kosong dari tarif tahunan</b> mengambil tarif dengan tahun berlaku ≤ tahun LHP (terbaru).
          DR: <b>IDR</b> (2025+) atau <b>USD</b> (data lama, diisi kurs).</span>
      </div>

      {form && (
        <FormCard title={'Tambah / Ubah Tarif PSDH-DR'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="label">Jenis Kayu *</label>
              <select className="input" value={form.kode_jenis} onChange={e => setForm(f => ({ ...f, kode_jenis: e.target.value }))}>
                <option value="">— Pilih —</option>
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

      <div>
        <div>
          <TabelAtribut
            judul="Tarif PSDH/DR" kunciBaris="id"
            kolom={[
    { kunci: 'nama_jenis', label: 'Jenis', lebar: 170 },
    { kunci: 'kelompok', label: 'Kelompok', lebar: 90 },
    { kunci: 'sortimen', label: 'Sortimen', lebar: 100, format: v => SORTIMEN_LBL[v] || v },
    { kunci: 'tahun_berlaku', label: 'Tahun', lebar: 60, tengah: true },
    { kunci: 'psdh_rp', label: 'PSDH (Rp/m³)', lebar: 110, num: true, format: v => fmt(v) },
    { kunci: 'dr_nilai', label: 'DR', lebar: 150, num: true, render: r => <>{fmt(r.dr_nilai, r.dr_mata_uang === 'USD' ? 2 : 0)} <span style={{ color:'var(--c-text3)' }}>{r.dr_mata_uang}{r.dr_mata_uang === 'USD' && r.kurs_usd ? ` @${fmt(r.kurs_usd)}` : ''}</span></> },
    { kunci: 'keterangan', label: 'Ket.', lebar: 180 },
    hasRole('admin') && { kunci: 'aksi', label: 'Aksi', lebar: 70, urut: false, salin: false, nilai: () => '',
      render: r => (<span className="flex gap-1" onClick={e => e.stopPropagation()}><button onClick={()=>setForm({ ...r, psdh_rp: r.psdh_rp ?? '', dr_nilai: r.dr_nilai ?? '', kurs_usd: r.kurs_usd ?? '' })} className="ta-alat" title="Edit"><Edit2 size={12}/></button><button onClick={()=>handleDelete(r)} className="ta-alat" title="Hapus" style={{color:'var(--c-danger)'}}><Trash2 size={12}/></button></span>) },
  ]}
            baris={rows} memuat={loading} tinggi={tinggiVh(330)}
          />
        </div>
      </div>
    </div>
  )
}

// ── LUAS PETAK (rencana) ────────────────────────────────

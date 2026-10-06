/**
 * BAP - Berita Acara Pemeriksaan (wajib pemerintah).
 */
import React, { useState, useEffect, useMemo } from 'react'
import { Download, FileText, Plus, FileSpreadsheet, Trash2, Edit2, Save, X, Printer } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtRp, fmtTgl, fmtAngka, fmtVol4 } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'
import { bukaPratinjauLangsung as bukaPratinjau, unduhBerkas as unduhBersama } from '../../utils/preview'

// Unduh berkas lewat api (JWT ikut) lalu picu download dari blob.
async function unduhBerkas(path) {
  try {
    const resp  = await api.get(path, { responseType: 'blob' })
    const cd    = resp.headers?.['content-disposition'] || ''
    const m     = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
    const fname = m ? m[1].trim() : 'bap_sipuhh'
    const blobUrl = URL.createObjectURL(resp.data)
    const a = document.createElement('a')
    a.href = blobUrl; a.download = fname; a.click()
    URL.revokeObjectURL(blobUrl)
    toast.success(`Berhasil diunduh: ${fname}`)
  } catch { /* toast ditampilkan oleh api.js */ }
}

export function TabBAP() {
  const { hasRole, user } = useAuth()
  // BAP Draft boleh dihapus oleh superadmin, atau oleh pembuatnya sendiri
  const bisaHapus = r => r.status === 'Draft'
    && (hasRole('superadmin') || (user && r.created_by === user.id))
  const confirmDialog = useConfirm()
  const [rows,    setRows]    = useState([])
  const [loading, setLoading] = useState(true)
  const [modal,   setModal]   = useState(false)
  const [detail,  setDetail]  = useState(null)
  const [savedBa, setSavedBa] = useState(null)
  const [q,       setQ]       = useState('')
  const [page,    setPage]    = useState(1)
  const PER = 20

  const filtered = React.useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return rows
    return rows.filter(r => `${r.id_ba} ${r.perihal||''} ${r.pihak_kedua||''} ${r.pihak_pertama||''}`.toLowerCase().includes(kw))
  }, [rows, q])
  const totalPages = Math.max(1, Math.ceil(filtered.length / PER))
  const pageRows = filtered.slice((page-1)*PER, page*PER)
  useEffect(() => { setPage(1) }, [q, rows.length])

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/laporan/bap')
      setRows(data)
    } catch {} finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const openDetail = async (id_ba) => {
    try {
      const { data } = await api.get(`/laporan/bap/${encodeURIComponent(id_ba)}`)
      setDetail(data)
    } catch { toast.error('Gagal memuat detail BAP') }
  }

  const downloadFile = unduhBerkas

  const deleteBap = async (id_ba) => {
    if (!(await confirmDialog({
      title: 'Hapus BAP',
      message: `Hapus BAP ${id_ba}?\nTindakan ini tidak bisa dibatalkan.`,
      confirmText: 'Ya, Hapus',
    }))) return
    try {
      await api.delete(`/laporan/bap/${encodeURIComponent(id_ba)}`)
      toast.success('BAP berhasil dihapus')
      load()
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal hapus BAP') }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="relative">
            <input className="input pl-8 text-sm" style={{width:260}} placeholder="Cari No. BA / perihal / pembeli…"
              value={q} onChange={e=>setQ(e.target.value)} />
            <span style={{position:'absolute',left:9,top:'50%',transform:'translateY(-50%)',color:'var(--c-text3)'}}>🔍</span>
          </div>
          <span className="text-xs" style={{color:'var(--c-text2)'}}>
            {loading ? 'Memuat…' : <><b style={{color:'var(--c-text)'}}>{filtered.length}</b>{q?` / ${rows.length}`:''} BAP</>}
          </span>
        </div>
        {hasRole('operator') && (
          <button className="btn btn-primary btn-sm" onClick={() => setModal(true)}>
            <Plus size={14}/> Buat BAP
          </button>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>No. BA</th>
                <th>Tanggal</th>
                <th>Perihal</th>
                <th className="num">Batang</th>
                <th className="num">Volume (m³)</th>
                <th>Status</th>
                <th className="ctr">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center py-10"><div className="flex justify-center"><Spinner/></div></td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7}><EmptyState msg={q?'Tidak ada BAP cocok':'Belum ada BAP'}/></td></tr>
              ) : pageRows.map(r => (
                <tr key={r.id_ba} className="hover:bg-forest-800/30 cursor-pointer"
                    onClick={() => openDetail(r.id_ba)}>
                  <td className="font-mono text-xs text-amber-400">{r.id_ba}</td>
                  <td className="text-xs">{fmtTgl(r.tanggal_ba)}</td>
                  <td className="text-xs max-w-48 truncate">{r.perihal}</td>
                  <td className="num font-mono">{fmtInt(r.jumlah_batang)}</td>
                  <td className="num font-mono">{fmtVol(r.total_volume_m3)}</td>
                  <td><span className={`badge ${r.status==='Final'?'badge-green':'badge-gray'}`}>{r.status}</span></td>
                  <td className="ctr" onClick={e => e.stopPropagation()}>
                    <div className="flex gap-1 justify-center">
                      <button
                        title="Pratinjau & cetak (tab baru)"
                        className="btn btn-secondary btn-sm p-1.5"
                        onClick={() => bukaPratinjau(`/laporan/bap/${encodeURIComponent(r.id_ba)}/preview`)}>
                        <Printer size={12}/>
                      </button>
                      {bisaHapus(r) && (
                        <button
                          title="Hapus BAP"
                          className="btn btn-sm p-1.5 bg-red-900/40 hover:bg-red-800/60 text-red-400 border border-red-700/40"
                          onClick={() => deleteBap(r.id_ba)}>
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
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 p-3" style={{borderTop:'1px solid var(--c-border)'}}>
            <button className="btn btn-secondary btn-sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Sebelumnya</button>
            <span className="text-xs" style={{color:'var(--c-text2)'}}>Hal {page} / {totalPages}</span>
            <button className="btn btn-secondary btn-sm" disabled={page>=totalPages} onClick={()=>setPage(p=>p+1)}>Berikutnya</button>
          </div>
        )}
      </div>

      {modal && <BAPFormModal onClose={() => setModal(false)} onSaved={(ba) => { setModal(false); setSavedBa(ba); load() }} />}
      {savedBa && <BAPSuccessPanel ba={savedBa} onClose={() => setSavedBa(null)} />}
      {detail && <BAPDetailModal ba={detail} canEdit={hasRole('operator')}
        onClose={() => setDetail(null)}
        onSaved={(noBaru) => { load(); openDetail(noBaru) }} />}
    </div>
  )
}
function BAPFormModal({ onClose, onSaved }) {
  const [form, setForm] = useState({
    no_skshhk:       '',
    nomor_urut:      '',
    tanggal_ba:      new Date().toISOString().slice(0,10),
    kode_tpk:        'TPK-ANT-KM0',
    pihak_pertama:   '',
    pihak_kedua:     '',
    no_reg_ganisph:  '',
    alamat_pembeli:  '',
    lokasi_bongkar:  '',
    tujuan_pembeli:  '',
  })
  const [saving, setSaving]         = useState(false)
  const [customers, setCustomers]   = useState([])
  const [selCust, setSelCust]       = useState(null)   // customer object terpilih
  const [ganisphList, setGanisphList] = useState([])
  const [customFields, setCustomFields] = useState({})  // field mana yang mode isi-manual
  const [infoSk, setInfoSk] = useState(null)   // data penjualan SKSHHK
  const [cekSk, setCekSk]   = useState(false)
  const [skDicek, setSkDicek] = useState('')   // SKSHHK terakhir yang dicek

  useEffect(() => {
    api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisphList(r.data)).catch(() => {})
  }, [])

  const lokasiByJenis = (jenis) =>
    (selCust?.lokasi_list || []).filter(l => l.jenis === jenis)

  // Ambil pembeli, tujuan, dan jumlah kayu dari data penjualan SKSHHK.
  const cekSkshhk = async () => {
    const no = form.no_skshhk.trim()
    if (!no || no === skDicek) return
    setCekSk(true); setSkDicek(no)
    try {
      const { data } = await api.get('/laporan/bap/skshhk-info', { params: { no_skshhk: no } })
      setInfoSk(data)
    } catch (e) {
      setInfoSk({ error: e.response?.data?.error || 'SKSHHK tidak ditemukan' })
    } finally { setCekSk(false) }
  }

  // Setelah SKSHHK dicek dan daftar customer tersedia: pilih customer sesuai
  // pembeli penjualan, lalu isi kolom yang MASIH KOSONG saja. Pihak kedua bisa
  // berupa nama orang penerima, jadi isian yang sudah diketik tidak ditimpa.
  useEffect(() => {
    if (!infoSk || infoSk.error || !customers.length) return
    const norm = (t) => String(t || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
    const c = customers.find(x => x.value === infoSk.customer?.id)
      || customers.find(x => norm(x.label) === norm(infoSk.pembeli))
    if (c) { setSelCust(c); setCustomFields({}) }
    const satu = (jenis) => {
      const o = (c?.lokasi_list || []).filter(l => l.jenis === jenis)
      return o.length === 1 ? o[0].nilai : ''
    }
    setForm(f => ({
      ...f,
      pihak_kedua:    f.pihak_kedua    || infoSk.pembeli || '',
      // alamat tujuan = alamat pembeli: pilihan tunggal di master lokasi,
      // lalu alamat utama di master customer
      alamat_pembeli: f.alamat_pembeli || satu('alamat') || infoSk.alamat
                      || infoSk.customer?.alamat || '',
      tujuan_pembeli: f.tujuan_pembeli || satu('tujuan') || infoSk.tujuan_skshhk || '',
      lokasi_bongkar: f.lokasi_bongkar || satu('lokasi_bongkar') || infoSk.lokasi_bongkar || '',
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [infoSk, customers])

  const handleCustChange = (e) => {
    const id = parseInt(e.target.value)
    const c  = customers.find(x => x.value === id) || null
    setSelCust(c)
    setCustomFields({})
    setForm(f => ({
      ...f,
      pihak_kedua:    c ? c.label : '',
      alamat_pembeli: '',
      lokasi_bongkar: '',
      tujuan_pembeli: '',
    }))
  }

  const previewNoBA = () => {
    const tgl = form.tanggal_ba ? new Date(form.tanggal_ba + 'T00:00:00') : new Date()
    const dd   = String(tgl.getDate()).padStart(2,'0')
    const mm   = String(tgl.getMonth()+1).padStart(2,'0')
    const yyyy = tgl.getFullYear()
    const num  = form.nomor_urut || '___'
    return `${num}-BA-${dd}${mm}${yyyy}`
  }

  const previewNomor = (prefix) => {
    const tgl = form.tanggal_ba ? new Date(form.tanggal_ba + 'T00:00:00') : new Date()
    const dd   = String(tgl.getDate()).padStart(2,'0')
    const mm   = String(tgl.getMonth()+1).padStart(2,'0')
    const yyyy = tgl.getFullYear()
    const num  = form.nomor_urut || '___'
    return `${num}/${prefix}/${dd}${mm}/${yyyy}`
  }

  const handleSave = async () => {
    if (!form.no_skshhk || !form.pihak_pertama || !form.pihak_kedua || !form.nomor_urut)
      return toast.error('SKSHHK, Nomor Urut, Pihak 1 dan Pihak 2 wajib diisi')
    setSaving(true)
    try {
      const { data } = await api.post('/laporan/bap', form)
      toast.success('BAP berhasil dibuat')
      onSaved(data.ba)
    } catch(e) { toast.error(e.response?.data?.error || 'Gagal buat BAP') }
    finally { setSaving(false) }
  }

  // Helper: dropdown lokasi atau input teks jika tidak ada opsi.
  // Dipanggil sebagai fungsi (bukan <LokasiSelect/>) supaya tidak remount tiap
  // ketik → input tidak kehilangan fokus. Mode manual dilacak di customFields,
  // BUKAN di form[field] (dulu sentinel '__custom__' ketimpa saat ketik char pertama).
  const renderLokasi = (jenis, label, field) => {
    const opts     = lokasiByJenis(jenis)
    const isCustom = customFields[field] || opts.length === 0
    return (
      <Field label={label} key={field}>
        {!isCustom ? (
          <select className="input" value={form[field]}
            onChange={e => {
              if (e.target.value === '__custom__') {
                setCustomFields(c => ({ ...c, [field]: true }))
                setForm(f => ({ ...f, [field]: '' }))
              } else {
                setForm(f => ({ ...f, [field]: e.target.value }))
              }
            }}>
            <option value="">- Pilih -</option>
            {opts.map(o => (
              <option key={o.id} value={o.nilai}>{o.nilai}{o.label && o.label !== o.nilai ? ` (${o.label})` : ''}</option>
            ))}
            <option value="__custom__">✏ Isi manual…</option>
          </select>
        ) : (
          <input className="input" placeholder={`Ketik ${label}…`}
            value={form[field]}
            onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} />
        )}
        {customFields[field] && opts.length > 0 && (
          <button type="button" className="mt-1 text-xs text-[var(--c-text2)] hover:text-[var(--c-text)]"
            onClick={() => {
              setCustomFields(c => ({ ...c, [field]: false }))
              setForm(f => ({ ...f, [field]: '' }))
            }}>
            ← kembali ke pilihan
          </button>
        )}
      </Field>
    )
  }

  return (
    <Modal open title="Buat Berita Acara" onClose={onClose} width="max-w-xl">
      <div className="space-y-3">
        <Field label="No. SKSHHK *" hint="Semua batang dalam SKSHHK ini dimasukkan ke BAP">
          <div className="flex gap-2">
            <input className="input font-mono flex-1" placeholder="KB.C.XXXXXXX"
              value={form.no_skshhk}
              onChange={e=>{ setForm(f=>({...f,no_skshhk:e.target.value})); setInfoSk(null); setSkDicek('') }}
              onBlur={cekSkshhk}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); cekSkshhk() } }} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={cekSkshhk} disabled={cekSk}>
              {cekSk ? <Spinner size={13}/> : 'Cek'}
            </button>
          </div>
          {infoSk && !infoSk.error && (
            <div className="mt-2 rounded p-2 text-xs space-y-0.5"
              style={{ background: 'var(--c-surface2)', border: '1px solid var(--c-border)' }}>
              <div>Pembeli: <b style={{ color: 'var(--c-text)' }}>{infoSk.pembeli || '-'}</b>
                {infoSk.n_pembeli > 1 && <span className="text-amber-400"> (lebih dari satu pembeli)</span>}</div>
              <div className="text-[var(--c-text2)]">
                {fmtTgl(infoSk.tanggal_skshhk)} · {fmtInt(infoSk.batang)} batang · {fmtVol(infoSk.volume)} m³
                {infoSk.no_dkb ? ` · DKB ${infoSk.no_dkb}` : ''}
              </div>
              {infoSk.customer
                ? <div className="text-green-400">✓ Cocok dengan master customer: {infoSk.customer.nama_customer}</div>
                : <div className="text-amber-400">Pembeli ini belum terdaftar di master customer — isi lokasi secara manual.</div>}
            </div>
          )}
          {infoSk?.error && <div className="mt-1 text-xs text-red-400">{infoSk.error}</div>}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Tanggal BAP *">
            <input type="date" className="input" value={form.tanggal_ba}
              onChange={e=>setForm(f=>({...f,tanggal_ba:e.target.value}))} />
          </Field>
          <Field label="Kode TPK">
            <select className="input" value={form.kode_tpk}
              onChange={e=>setForm(f=>({...f,kode_tpk:e.target.value}))}>
              <option value="TPK-ANT-KM0">TPK Antara KM 0</option>
              <option value="TPK-HTN-KM88">TPK Hutan KM88</option>
              <option value="TPK-HTN-KM41">TPK Hutan KM41</option>
            </select>
          </Field>
        </div>

        <Field label="Nomor Urut *" hint="Angka urut BA, contoh: 125, 126, 127 …">
          <input className="input font-mono" placeholder="125"
            value={form.nomor_urut} onChange={e=>setForm(f=>({...f,nomor_urut:e.target.value}))} />
          {form.nomor_urut && (
            <div className="mt-1 space-y-0.5 text-xs text-[var(--c-text2)]">
              <div>No. BA: <span className="text-green-400 font-mono font-semibold">{previewNoBA()}</span></div>
              <div>BASTK: <span className="text-amber-400 font-mono">{previewNomor('BASTK-KB')}</span></div>
              <div>BAPB: <span className="text-amber-400 font-mono">{previewNomor('BAPB-KB')}</span></div>
            </div>
          )}
        </Field>

        <Field label="Pihak Pertama - GANISPH PKB/Kepala TPK *">
          {ganisphList.length > 0 && (
            <select className="input mb-1"
              value={ganisphList.find(g=>g.nama===form.pihak_pertama)?.id || ''}
              onChange={e => {
                const g = ganisphList.find(x => x.id === parseInt(e.target.value))
                if (g) setForm(f=>({...f, pihak_pertama: g.nama, no_reg_ganisph: g.no_reg||''}))
                else   setForm(f=>({...f, pihak_pertama: '', no_reg_ganisph: ''}))
              }}>
              <option value="">- Pilih dari Master GANISPH -</option>
              {ganisphList.map(g => (
                <option key={g.id} value={g.id}>{g.nama} ({g.jabatan})</option>
              ))}
            </select>
          )}
          <input className="input" placeholder="Nama GANISPH PKB / Kepala TPK"
            value={form.pihak_pertama} onChange={e=>setForm(f=>({...f,pihak_pertama:e.target.value}))} />
        </Field>

        <Field label="No. Reg GANISPH">
          <input className="input font-mono" placeholder="23250016453"
            value={form.no_reg_ganisph} onChange={e=>setForm(f=>({...f,no_reg_ganisph:e.target.value}))} />
        </Field>

        <Field label="Pihak Kedua - Pembeli/Penerima *">
          <div className="space-y-1">
            <select className="input" value={selCust?.value || ''} onChange={handleCustChange}>
              <option value="">- Pilih dari Master Customer -</option>
              {customers.map(c => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <input className="input text-sm" placeholder="Atau ketik nama pihak kedua langsung…"
              value={form.pihak_kedua}
              onChange={e => setForm(f => ({ ...f, pihak_kedua: e.target.value }))} />
          </div>
        </Field>

        {/* Lokasi Lampiran - selalu tampil */}
        <div className="border border-[var(--c-border)] rounded p-3 space-y-2">
          <div className="text-xs text-[var(--c-text2)] font-semibold uppercase tracking-wide mb-1">
            Info Lokasi Lampiran
          </div>
          {renderLokasi('alamat',         'Alamat Tujuan',  'alamat_pembeli')}
          {renderLokasi('tujuan',         'Tujuan',         'tujuan_pembeli')}
          {renderLokasi('lokasi_bongkar', 'Lokasi Bongkar', 'lokasi_bongkar')}
        </div>

        <div className="bg-amber-900/20 border border-amber-500/30 rounded p-3 text-xs text-amber-300">
          BAP akan menghasilkan 3 dokumen:
          <br/>• <strong>BA Serah Terima Kayu (.docx)</strong> - BASTK format resmi
          <br/>• <strong>BA Pengukuran Bersama (.docx)</strong> - BAPB format resmi
          <br/>• <strong>Lampiran Daftar Kayu (.xlsx)</strong> - daftar batang per batang
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button className="btn btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? <><Spinner size={14}/> Membuat…</> : 'Buat BAP'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
function BAPSuccessPanel({ ba, onClose }) {
  return (
    <Modal open title="BAP Berhasil Dibuat" onClose={onClose} width="max-w-md">
      <div className="space-y-4">
        <div className="bg-green-900/20 border border-green-500/30 rounded p-3 text-sm text-green-300">
          BAP <strong>{ba?.no_ba}</strong> berhasil dibuat. Unduh dokumen di bawah:
        </div>
        <div className="space-y-2">
          <button className="btn btn-secondary w-full flex items-center gap-2"
            onClick={() => bukaPratinjau(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/preview`)}>
            <Printer size={15}/> Pratinjau &amp; Cetak (tab baru)
          </button>
        </div>
        <div className="flex justify-end">
          <button className="btn btn-secondary" onClick={onClose}>Tutup</button>
        </div>
      </div>
    </Modal>
  )
}
// Pilihan TPK sama dengan form pembuatan BAP.
const TPK_BAP = [
  ['TPK-ANT-KM0',  'TPK Antara KM 0'],
  ['TPK-HTN-KM88', 'TPK Hutan KM88'],
  ['TPK-HTN-KM41', 'TPK Hutan KM41'],
]

function BAPDetailModal({ ba, onClose, onSaved, canEdit }) {
  const batang = ba.batang || []
  const isBAPB = ba.jenis_ba === 'PENGUKURAN_BERSAMA'
  const bisaEdit = canEdit && ba.status === 'Draft'
  const namaTpk = (k) => (TPK_BAP.find(t => t[0] === k) || [k, k || '-'])[1]

  const awal = () => ({
    tanggal_ba:     String(ba.tanggal_ba || '').slice(0, 10),
    nomor_urut:     ba.nomor_urut || '',
    kode_tpk:       ba.kode_tpk || 'TPK-ANT-KM0',
    perihal:        ba.perihal || '',
    pihak_pertama:  ba.pihak_pertama || '',
    no_reg_ganisph: ba.no_reg_ganisph || '',
    pihak_kedua:    ba.pihak_kedua || '',
    alamat_pembeli: ba.alamat_pembeli || '',
    tujuan_pembeli: ba.tujuan_pembeli || '',
    lokasi_bongkar: ba.lokasi_bongkar || '',
  })
  const [edit, setEdit]       = useState(false)
  const [f, setF]             = useState(awal)
  const [saving, setSaving]   = useState(false)
  const [ganisph, setGanisph] = useState([])
  const [customers, setCustomers] = useState([])
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))

  useEffect(() => {
    if (!edit) return
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisph(r.data || [])).catch(() => {})
    api.get('/customer/dropdown').then(r => setCustomers(r.data || [])).catch(() => {})
  }, [edit])

  // Buka mode sunting langsung dari kotak lokasi di tampilan detail.
  const ubahCepat = () => { setF(awal()); setEdit(true) }

  // Saran alamat/tujuan/lokasi bongkar dari master customer pihak kedua;
  // isian tetap bebas diketik.
  // Pihak kedua bisa nama orang penerima, jadi cocokkan juga lewat pembeli penjualan.
  const norm = (t) => String(t || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const cust = customers.find(c => c.label === f.pihak_kedua)
    || customers.find(c => norm(c.label) === norm(ba.pembeli))
  const saran = (jenis) => (cust?.lokasi_list || []).filter(l => l.jenis === jenis)

  const simpan = async () => {
    if (!f.pihak_pertama.trim() || !f.pihak_kedua.trim())
      return toast.error('Pihak Pertama dan Pihak Kedua wajib diisi')
    setSaving(true)
    try {
      const { data } = await api.put(`/laporan/bap/${encodeURIComponent(ba.no_ba)}`, f)
      toast.success(data.berubah_nomor
        ? `BAP diperbarui · No. BA menjadi ${data.no_ba}` : 'BAP diperbarui')
      setEdit(false)
      onSaved?.(data.no_ba)
    } catch (e) { toast.error(e.response?.data?.error || 'Gagal menyimpan BAP') }
    finally { setSaving(false) }
  }

  const info = [
    ['No. BA', ba.no_ba],
    ['Nomor Dokumen', ba.nomor_ba],
    ['Tanggal', fmtTgl(ba.tanggal_ba)],
    ['Jenis', isBAPB ? 'BA Pengukuran Bersama' : 'BA Serah Terima Kayu'],
    ['TPK', namaTpk(ba.kode_tpk)],
    ['Status', ba.status],
    ['Pihak 1 (GANISPH)', ba.pihak_pertama],
    ['No. Reg GANISPH', ba.no_reg_ganisph],
    ['Pihak 2 (Penerima)', ba.pihak_kedua],
    ['Pembeli (penjualan)', ba.pembeli],
    ['No. SKSHHK', ba.no_skshhk],
    ['Total Batang', fmtInt(ba.total_batang)],
    ['Total Volume', fmtVol(ba.total_volume) + ' m³'],
    ['Dibuat', ba.created_at ? new Date(ba.created_at).toLocaleString('id-ID') : '-'],
  ]
  const lokasi = [
    ['Perihal', ba.perihal],
    ['Alamat Tujuan', ba.alamat_pembeli],
    ['Tujuan', ba.tujuan_pembeli],
    ['Lokasi Bongkar', ba.lokasi_bongkar],
  ]

  // Nilai dari master customer untuk satu jenis lokasi; alamat jatuh ke
  // alamat utama customer bila tidak ada pilihan lokasi berjenis alamat.
  const dariMaster = (jenis) => {
    const o = saran(jenis)
    if (o.length) return o[0].nilai
    return jenis === 'alamat' ? (cust?.alamat || '') : ''
  }

  const isianLokasi = (jenis, label, field) => (
    <Field label={label}>
      <textarea className="input" rows={2} value={f[field]}
        placeholder={`Ketik ${label}…`} onChange={e => set(field, e.target.value)} />
      {saran(jenis).length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {saran(jenis).map(o => (
            <button key={o.id} type="button" className="text-[11px] underline text-[var(--c-accent)]"
              title={o.nilai} onClick={() => set(field, o.nilai)}>
              pakai {o.label || 'master'}
            </button>
          ))}
        </div>
      )}
      {!saran(jenis).length && jenis === 'alamat' && cust?.alamat && (
        <button type="button" className="mt-1 text-[11px] underline text-[var(--c-accent)]"
          title={cust.alamat} onClick={() => set(field, cust.alamat)}>
          pakai alamat master customer
        </button>
      )}
    </Field>
  )

  return (
    <Modal open title={`Detail BAP - ${ba.nomor_ba || ba.no_ba}`} onClose={onClose} width="max-w-5xl">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className={`badge ${ba.status==='Final'?'badge-green':'badge-gray'}`}>{ba.status}</span>
          <button className="btn btn-secondary btn-sm"
            title="Buka pratinjau cetak BASTK, BAPB, dan lampiran di tab baru"
            onClick={() => bukaPratinjau(`/laporan/bap/${encodeURIComponent(ba.no_ba)}/preview`)}>
            <Printer size={13}/> Pratinjau &amp; Cetak
          </button>
          {bisaEdit && !edit && (
            <button className="btn btn-secondary btn-sm" onClick={() => { setF(awal()); setEdit(true) }}>
              <Edit2 size={13}/> Edit BAP
            </button>
          )}
          {!bisaEdit && canEdit && (
            <span className="text-xs text-[var(--c-text3)]">BAP Final tidak dapat disunting</span>
          )}
        </div>

        {edit ? (
          <div className="border border-[var(--c-border)] rounded p-3 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Field label="Tanggal BAP *">
                <input type="date" className="input" value={f.tanggal_ba} onChange={e => set('tanggal_ba', e.target.value)} />
              </Field>
              <Field label="Nomor Urut *">
                <input className="input font-mono" value={f.nomor_urut} onChange={e => set('nomor_urut', e.target.value)} />
              </Field>
              <Field label="Kode TPK">
                <select className="input" value={f.kode_tpk} onChange={e => set('kode_tpk', e.target.value)}>
                  {TPK_BAP.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              </Field>
              <Field label="Perihal">
                <input className="input" value={f.perihal} onChange={e => set('perihal', e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Pihak Pertama - GANISPH *">
                {ganisph.length > 0 && (
                  <select className="input mb-1" value={ganisph.find(g => g.nama === f.pihak_pertama)?.id || ''}
                    onChange={e => {
                      const g = ganisph.find(x => x.id === parseInt(e.target.value))
                      if (g) setF(x => ({ ...x, pihak_pertama: g.nama, no_reg_ganisph: g.no_reg || '' }))
                    }}>
                    <option value="">- Pilih dari Master GANISPH -</option>
                    {ganisph.map(g => <option key={g.id} value={g.id}>{g.nama} ({g.jabatan})</option>)}
                  </select>
                )}
                <input className="input" value={f.pihak_pertama} onChange={e => set('pihak_pertama', e.target.value)} />
              </Field>
              <Field label="No. Reg GANISPH">
                <input className="input font-mono" value={f.no_reg_ganisph} onChange={e => set('no_reg_ganisph', e.target.value)} />
              </Field>
              <Field label="Pihak Kedua - Pembeli *">
                <input className="input" value={f.pihak_kedua} list="saran-pihak-kedua"
                  onChange={e => set('pihak_kedua', e.target.value)} />
                <datalist id="saran-pihak-kedua">
                  {customers.map(c => <option key={c.value} value={c.label} />)}
                </datalist>
              </Field>
            </div>
            <div className="border border-[var(--c-border)] rounded p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs text-[var(--c-text2)] font-semibold uppercase tracking-wide">Info Lokasi Lampiran</div>
                {cust && (
                  <button type="button" className="btn btn-secondary btn-sm"
                    title="Ganti alamat tujuan, tujuan, dan lokasi bongkar dengan data master customer"
                    onClick={() => setF(x => ({
                      ...x,
                      alamat_pembeli: dariMaster('alamat') || x.alamat_pembeli,
                      tujuan_pembeli: dariMaster('tujuan') || x.tujuan_pembeli,
                      lokasi_bongkar: dariMaster('lokasi_bongkar') || x.lokasi_bongkar,
                    }))}>
                    Isi dari master {cust.label}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {isianLokasi('alamat', 'Alamat Tujuan', 'alamat_pembeli')}
                {isianLokasi('tujuan', 'Tujuan', 'tujuan_pembeli')}
                {isianLokasi('lokasi_bongkar', 'Lokasi Bongkar', 'lokasi_bongkar')}
              </div>
            </div>
            <div className="text-xs text-[var(--c-text3)]">
              Mengganti tanggal atau nomor urut akan membentuk ulang No. BA dan nomor dokumen.
              Dokumen BASTK, BAPB, dan lampiran yang diunduh sesudah ini memakai isian baru.
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn btn-secondary btn-sm" onClick={() => setEdit(false)} disabled={saving}>
                <X size={13}/> Batal
              </button>
              <button className="btn btn-primary btn-sm" onClick={simpan} disabled={saving}>
                {saving ? <Spinner size={13}/> : <Save size={13}/>} Simpan
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {info.map(([l, v]) => (
                <div key={l} className="bg-forest-900/40 rounded p-2">
                  <div className="text-[10px] uppercase tracking-wider text-[var(--c-text2)]">{l}</div>
                  <div className="font-medium mt-0.5 break-words">{v || '-'}</div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {lokasi.map(([l, v]) => (
                <div key={l} className="bg-forest-900/40 rounded p-2">
                  <div className="flex items-center justify-between">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--c-text2)]">{l}</div>
                    {bisaEdit && (
                      <button className="text-[10px] underline text-[var(--c-accent)]" onClick={ubahCepat}>
                        ubah
                      </button>
                    )}
                  </div>
                  <div className="font-medium mt-0.5 break-words"
                    style={{ color: v ? undefined : 'var(--c-text3)' }}>{v || 'belum diisi'}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Tabel batang */}
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="tbl text-xs">
              <thead>
                <tr>
                  <th className="ctr w-6">#</th>
                  <th>ID Barcode</th>
                  <th>Jenis</th>
                  <th>Kelompok</th>
                  {isBAPB && <><th className="num">Ø Pan</th><th className="num">Ø Ujg</th></>}
                  <th className="num">Ø Rata (cm)</th>
                  <th className="num">Panjang (m)</th>
                  <th className="num">Volume (m³)</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {batang.map((b, i) => (
                  <tr key={i} className={i%2===0?'':'bg-forest-900/20'}>
                    <td className="ctr text-[var(--c-text2)]">{i+1}</td>
                    <td className="font-mono text-[11px]">{b.id_barcode || b.id_kayu}</td>
                    <td>{b.jenis}</td>
                    <td>
                      <span className={`badge ${b.kelompok_jenis==='Meranti'?'badge-green':'badge-amber'}`}>
                        {b.kelompok_jenis}
                      </span>
                    </td>
                    {isBAPB && (
                      <>
                        <td className="num font-mono">{fmtAngka(b.diameter_pangkal_cm, 0)}</td>
                        <td className="num font-mono">{fmtAngka(b.diameter_ujung_cm, 0)}</td>
                      </>
                    )}
                    <td className="num font-mono">{fmtAngka(b.diameter_rata_cm, 0)}</td>
                    <td className="num font-mono">{fmtAngka(b.panjang_m, 0)}</td>
                    <td className="num font-mono font-semibold">{fmtVol(b.volume_m3)}</td>
                    <td className="text-[var(--c-text2)]">{b.keterangan}</td>
                  </tr>
                ))}
                <tr className="bg-amber-900/20 font-bold">
                  <td colSpan={isBAPB ? 8 : 6} className="text-right pr-3 text-amber-400">
                    TOTAL {batang.length} Batang
                  </td>
                  <td className="num font-mono text-amber-400">
                    {fmtVol(batang.reduce((s, b) => s + parseFloat(b.volume_m3 || 0), 0))}
                  </td>
                  <td/>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ════════════════════════════════════════════════════════
// TAB PSDH/DR
// ════════════════════════════════════════════════════════

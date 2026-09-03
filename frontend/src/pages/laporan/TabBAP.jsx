/**
 * BAP - Berita Acara Pemeriksaan (wajib pemerintah).
 */
import React, { useState, useEffect, useMemo } from 'react'
import { Download, FileText, Plus, FileSpreadsheet, Trash2 } from 'lucide-react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { fmtVol, fmtInt, fmtRp, fmtTgl, fmtAngka, fmtVol4 } from '../../utils/fmt'
import Spinner, { Modal, EmptyState, Field } from '../../components/Spinner'
import { useAuth } from '../../hooks/useAuth.jsx'
import { useConfirm } from '../../components/ConfirmModal'

export function TabBAP() {
  const { hasRole } = useAuth()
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

  const downloadFile = async (path) => {
    try {
      const resp = await api.get(path, { responseType: 'blob' })
      const cd   = resp.headers?.['content-disposition'] || ''
      const m    = cd.match(/filename[^;=\n]*=["']?([^"'\n]+)/)
      const fname = m ? m[1].trim() : 'bap_sipuhh'
      const blobUrl = URL.createObjectURL(resp.data)
      const a = document.createElement('a')
      a.href = blobUrl; a.download = fname; a.click()
      URL.revokeObjectURL(blobUrl)
      toast.success(`Berhasil diunduh: ${fname}`)
    } catch { /* toast ditampilkan oleh api.js */ }
  }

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
                        title="Download BASTK Word (.docx)"
                        className="btn btn-amber btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/download`)}>
                        <Download size={12}/>
                      </button>
                      <button
                        title="Download BAPB Word (.docx)"
                        className="btn btn-secondary btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/bapb`)}>
                        <FileText size={12}/>
                      </button>
                      <button
                        title="Download Lampiran Excel (.xlsx)"
                        className="btn btn-primary btn-sm p-1.5"
                        onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(r.id_ba)}/lampiran`)}>
                        <FileSpreadsheet size={12}/>
                      </button>
                      {hasRole('superadmin') && r.status === 'Draft' && (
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
      {detail && <BAPDetailModal ba={detail} onClose={() => setDetail(null)} />}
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

  useEffect(() => {
    api.get('/customer/dropdown').then(r => setCustomers(r.data)).catch(() => {})
    api.get('/master/petugas', { params: { jenis: 'ganisph' } }).then(r => setGanisphList(r.data)).catch(() => {})
  }, [])

  const lokasiByJenis = (jenis) =>
    (selCust?.lokasi_list || []).filter(l => l.jenis === jenis)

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
          <input className="input font-mono" placeholder="KB.C.XXXXXXX"
            value={form.no_skshhk} onChange={e=>setForm(f=>({...f,no_skshhk:e.target.value}))} />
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
          <button className="btn btn-amber w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/download`)}>
            <Download size={15}/> BA Serah Terima Kayu (.docx)
          </button>
          <button className="btn btn-secondary w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/bapb`)}>
            <Download size={15}/> BA Pengukuran Bersama (.docx)
          </button>
          <button className="btn btn-primary w-full flex items-center gap-2"
            onClick={() => downloadFile(`/laporan/bap/${encodeURIComponent(ba?.no_ba)}/lampiran`)}>
            <FileSpreadsheet size={15}/> Lampiran Daftar Kayu (.xlsx)
          </button>
        </div>
        <div className="flex justify-end">
          <button className="btn btn-secondary" onClick={onClose}>Tutup</button>
        </div>
      </div>
    </Modal>
  )
}
function BAPDetailModal({ ba, onClose }) {
  const batang = ba.batang || []
  const isBAPB = ba.jenis_ba === 'PENGUKURAN_BERSAMA'

  return (
    <Modal open title={`Detail BAP - ${ba.nomor_ba || ba.no_ba}`} onClose={onClose} width="max-w-5xl">
      <div className="space-y-4">
        {/* Info header */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {[
            ['No. BA',     ba.no_ba],
            ['Tanggal',    fmtTgl(ba.tanggal_ba)],
            ['Pihak 1',    ba.pihak_pertama],
            ['Pihak 2',    ba.pihak_kedua],
            ['Jenis',      isBAPB ? 'BA Pengukuran Bersama' : 'BA Serah Terima Kayu'],
            ['Total Batang', fmtInt(ba.total_batang)],
            ['Total Volume', fmtVol(ba.total_volume) + ' m³'],
            ['Status',     ba.status],
          ].map(([l,v]) => (
            <div key={l} className="bg-forest-900/40 rounded p-2">
              <div className="text-[10px] uppercase tracking-wider text-[var(--c-text2)]">{l}</div>
              <div className="font-medium mt-0.5 truncate">{v}</div>
            </div>
          ))}
        </div>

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
